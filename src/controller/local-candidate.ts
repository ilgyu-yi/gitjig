import { statSync, lstatSync, readdirSync, constants, openSync, writeFileSync, fsyncSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import type { Controller } from './controller.js';
import { ControllerError, LocalCandidateStale } from './types.js';
import { ApplicationLocalConventions, validateLocalConventions, type LocalConventions } from '../app/local-conventions.js';
import { directory, readObjectSnapshot, encodeObject } from '../app/storage.js';
import { parseUniqueJson } from '../workflow/json.js';
import { LocalMessageInputUnavailable, assertLocalMessageCurrent, assessLocalPreparation, messageSnapshot } from './local-preparation.js';
import { inspectLocalEvidence, localEvidenceBinding, localGitBinding, originalLocalEvidence, type LocalEvidenceSource } from './local-evidence.js';
import { inspectLocalGit, localRoster } from './local-git.js';
import { isSha256, jsonSha256, sha256 } from '../shared/digest.js';
import { isPageSize, isUuidV4, sameJson } from '../shared/values.js';
const candidateRecovery = 'Inspect the exact retained candidate and original local check. Reprepare and rerun applicable checks for changed input. Native commits are retained; audit never amends, resets, commits or grants authority.';
const unavailable = (message: string) => new ControllerError('LOCAL_CANDIDATE_UNAVAILABLE', message, candidateRecovery);
export class LocalCandidateReceiptUnavailable extends ControllerError {
    constructor(message: string, readonly candidateId?: string) {
        super('LOCAL_CANDIDATE_UNAVAILABLE', message, 'Inspect the current candidate catalogue or restore the original owned receipt.');
    }
}
type Identity = {
    device: string;
    inode: string;
};
export interface Candidate {
    version: 1 | 2;
    id: string;
    projectId: string;
    createdAt: string;
    home: {
        path: string;
        identity: Identity;
    };
    source: {
        path: string;
        identity: Identity;
    };
    index: {
        objectFormat: 'sha1' | 'sha256';
        roster: ReturnType<typeof localRoster>;
        parent: string | null;
        intendedBranch: string;
    };
    messageSha256: string;
    policy: {
        revision: number;
        hash: string;
        rules: LocalConventions;
    };
    check: {
        workId: string;
        runId: string;
        resultId: string;
        observationId: string;
        capture: string;
        binding: string;
    };
}
const identity = (file: string, privateMode = false) => {
    directory(file, privateMode);
    const st = statSync(file, { bigint: true });
    return { device: st.dev.toString(), inode: st.ino.toString() };
};
function keys(v: unknown, list: string[]): v is Record<string, unknown> {
    return !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === list.length && list.every(k => Object.hasOwn(v, k));
}
function validIdentity(v: unknown) { return keys(v, ['device', 'inode']) && [v.device, v.inode].every(x => typeof x === 'string' && /^\d+$/u.test(x)); }
// Version 1 reserved the porcelain marker, even for an attached branch.
// Only that literal name needs a new encoding. Never reinterpret an old receipt.
const candidateVersion = (namedBranch: string) => namedBranch === '(detached)' ? 2 : 1;
function validate(value: unknown): Candidate {
    if (!keys(value, ['version', 'id', 'projectId', 'createdAt', 'home', 'source', 'index', 'messageSha256', 'policy', 'check']) ||
        !isUuidV4(value.id) || typeof value.projectId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/u.test(value.projectId) ||
        typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) || !isSha256(value.messageSha256))
        throw unavailable('Malformed retained candidate identity');
    for (const name of ['home', 'source']) {
        const root = value[name];
        if (!keys(root, ['path', 'identity']) || typeof root.path !== 'string' || !validIdentity(root.identity))
            throw unavailable('Malformed retained candidate root');
    }
    const index = value.index;
    if (!keys(index, ['objectFormat', 'roster', 'parent', 'intendedBranch']) || !['sha1', 'sha256'].includes(String(index.objectFormat)) ||
        typeof index.intendedBranch !== 'string' || !index.intendedBranch || value.version !== candidateVersion(index.intendedBranch) ||
        !(index.parent === null || typeof index.parent === 'string' && new RegExp('^[a-f0-9]{' + (index.objectFormat === 'sha1' ? 40 : 64) + '}$', 'u').test(index.parent)) ||
        !keys(index.roster, ['sha256', 'entries', 'directories']) || !isSha256(index.roster.sha256) ||
        ![index.roster.entries, index.roster.directories].every(n => Number.isSafeInteger(n) && Number(n) >= 0))
        throw unavailable('Malformed retained full-tree roster');
    const policy = value.policy, check = value.check;
    if (!keys(policy, ['revision', 'hash', 'rules']) || !Number.isSafeInteger(policy.revision) || Number(policy.revision) < 1 ||
        !isSha256(policy.hash) || !sameJson(validateLocalConventions(policy.rules), policy.rules) || jsonSha256(policy.rules) !== policy.hash)
        throw unavailable('Malformed retained convention snapshot');
    if (!keys(check, ['workId', 'runId', 'resultId', 'observationId', 'capture', 'binding']) ||
        !['workId', 'runId', 'resultId', 'observationId'].every(k => typeof check[k] === 'string' && check[k] && String(check[k]).length <= 200) ||
        !isSha256(check.capture) || !isSha256(check.binding))
        throw unavailable('Malformed retained original check binding');
    return value as unknown as Candidate;
}
function storage(controller: Controller, create = false) {
    const home = controller.applicationHome(), folder = join(home, 'local-candidates');
    directory(folder, true, create);
    return {
        home, folder, owner: () => {
            if (controller.applicationHome() !== home)
                throw unavailable('Application home changed');
            directory(folder, true);
        }
    };
}
function readCandidate(file: string) {
    const { bytes, value } = readObjectSnapshot(file, true);
    if (!bytes || !isUtf8(bytes)) throw Error('Invalid UTF-8');
    parseUniqueJson(bytes.toString('utf8'));
    return { bytes, record: validate(value) };
}
function assertCandidateBinding(record: Candidate, id: string, projectId: string, home: string, homeId: Identity, sourceRoot?: string) {
    if (record.id !== id || record.projectId !== projectId || record.home.path !== home ||
        !sameJson(record.home.identity, homeId) || !sourceRoot || sourceRoot !== record.source.path)
        throw new LocalCandidateReceiptUnavailable('Candidate belongs to another home, project or registered source path');
}
function load(controller: Controller, id: string, projectId: string) {
    if (!isUuidV4(id))
        throw unavailable('Select an exact retained candidate UUID');
    let store: ReturnType<typeof storage>, file: string;
    let raw: Buffer, record: Candidate;
    try {
        store = storage(controller);
        file = join(store.folder, id + '.json');
        ({ bytes: raw, record } = readCandidate(file));
    }
    catch (error) {
        throw new LocalCandidateReceiptUnavailable(error instanceof ControllerError
            ? error.message
            : 'Retained candidate is missing, unsafe, malformed or oversized');
    }
    const assertCurrent = () => {
        try { store.owner(); }
        catch (error) {
            const failure = error as NodeJS.ErrnoException;
            if (failure.code !== 'ENOENT' || failure.path !== store.folder) throw error;
            // Losing the catalogue invalidates the open receipt. A missing or
            // replaced application home is a separate failure.
            if (!sameJson(record.home.identity, identity(store.home, true))) throw unavailable('Application home changed');
            throw new LocalCandidateReceiptUnavailable('Local candidate directory disappeared while it was open', id);
        }
        const project = controller.listProjects().find(p => p.id === projectId);
        assertCandidateBinding(record, id, projectId, store.home, identity(store.home, true), project?.sourceRoot);
        let later: Buffer | undefined;
        try {
            later = readObjectSnapshot(file, true).bytes;
        } catch {
            throw new LocalCandidateReceiptUnavailable('Retained candidate is unsafe, malformed or oversized');
        }
        if (!later || !raw.equals(later))
            throw new LocalCandidateReceiptUnavailable('Retained candidate changed or disappeared while it was open');
    };
    const hasSource = () => {
        try { return sameJson(record.source.identity, identity(record.source.path)); }
        catch { return false; }
    };
    const assertSourceCurrent = () => {
        assertCurrent();
        if (!hasSource()) throw unavailable('Original candidate source directory identity changed or is unavailable');
    };
    assertCurrent();
    return { record, assertCurrent, hasSource, assertSourceCurrent, fingerprint: sha256(raw) };
}
/** An unreadable initial selection can be corrected. A reviewed selection must
 * still match when the controller starts recording, including after confirmation. */
export function candidateMessageSnapshot(file: string, reviewedSha256?: string) {
    let message;
    try { message = messageSnapshot(file); }
    catch (error) {
        if (reviewedSha256 === undefined || !(error instanceof LocalMessageInputUnavailable)) throw error;
    }
    if (!message || reviewedSha256 !== undefined && message.digest !== reviewedSha256)
        throw new ControllerError('LOCAL_CANDIDATE_UNAVAILABLE', 'Reviewed commit message changed or became unavailable',
            'No new candidate was recorded. Reopen the original check and review the current message file.');
    if (!message.text.endsWith('\n') || message.text.includes('\r'))
        throw new LocalMessageInputUnavailable('lineEndings', 'LOCAL_CANDIDATE_UNAVAILABLE',
            'Exact commit message requires LF line endings and a final LF; use native git commit --cleanup=verbatim -F with this same file',
            candidateRecovery);
    return message;
}

/** Native human Git makes the commit; this entry only retains precommit correspondence. */
export async function createLocalCandidate(input: {
    assertCurrent?: () => void;
    controller: Controller;
    projectId: string;
    workId: string;
    gitBinary: string;
    messageFile: string;
    reviewedMessageSha256: string | undefined;
    signal: AbortSignal;
    read: () => LocalEvidenceSource;
}) {
    input.assertCurrent?.();
    const policy = new ApplicationLocalConventions(input.controller).prepare(input.projectId),
        rules = policy.view.rules,
        sourceIdentity = identity(policy.project.sourceRoot);
    const message = candidateMessageSnapshot(input.messageFile, input.reviewedMessageSha256);
    const store = storage(input.controller, true), homeIdentity = identity(store.home, true);
    const common = {
        projectId: input.projectId, gitBinary: input.gitBinary, installationHome: store.home,
        projectRoots: input.controller.listProjects().map(p => p.sourceRoot), signal: input.signal
    };
    const preparationFailed = () => unavailable('Local preparation has failed or unavailable rules; run local prepare and resolve its diagnostics');
    if (!rules) throw preparationFailed();
    const assertPrepared = (git: Awaited<ReturnType<typeof inspectLocalGit>>) => {
        input.signal.throwIfAborted();
        input.assertCurrent?.();
        store.owner();
        policy.assertCurrent();
        assertLocalMessageCurrent(input.messageFile, message.bytes);
        if (!sameJson(homeIdentity, identity(store.home, true)) || !sameJson(sourceIdentity, identity(policy.project.sourceRoot)))
            throw unavailable('Home or source directory changed during candidate preparation');
        if (assessLocalPreparation(rules, message.text, git).status !== 'PASS') throw preparationFailed();
        if (git.mergePending)
            throw new ControllerError('LOCAL_CANDIDATE_UNAVAILABLE', 'A pending merge cannot be recorded as a single-parent candidate.',
                'No candidate was recorded. Inspect the merge in this worktree with trusted Git. For a later ordinary commit, check the intended source again.',
                input.workId);
    };
    const { evidence, gitBinding, readGit } = await inspectLocalEvidence({ ...common, read: input.read, assertPrepared });
    input.signal.throwIfAborted();
    if (evidence.status !== 'CURRENT')
        throw new LocalCandidateStale(evidence);
    const git = await readGit();
    assertPrepared(git);
    const current = input.read();
    originalLocalEvidence(current);
    if (localEvidenceBinding(current) !== evidence.provenanceHash || git.detached || localGitBinding(git) !== gitBinding)
        throw unavailable('Source, worktree status, index, HEAD or original evidence changed during candidate preparation');
    const record: Candidate = {
        version: candidateVersion(git.branch), id: randomUUID(), projectId: input.projectId, createdAt: new Date().toISOString(),
        home: { path: store.home, identity: homeIdentity }, source: { path: policy.project.sourceRoot, identity: sourceIdentity },
        index: {
            objectFormat: git.index!.objectFormat, roster: evidence.index.roster, parent: git.head === '(initial)' ? null : git.head,
            intendedBranch: git.branch
        },
        messageSha256: message.digest,
        policy: { revision: policy.view.revision, hash: policy.view.hash!, rules },
        check: {
            workId: evidence.workId, runId: evidence.runId, resultId: evidence.resultId, observationId: evidence.observationId,
            capture: evidence.originalCapture, binding: evidence.provenanceHash
        }
    };
    validate(record);
    store.owner();
    input.assertCurrent?.();
    assertLocalMessageCurrent(input.messageFile, message.bytes);
    const encoded = encodeObject(record as unknown as Record<string, unknown>);
    // Product-immutable exclusive creation. A crash may leave an unavailable partial record, never a valid overwritten receipt.
    input.signal.throwIfAborted();
    const fd = openSync(join(store.folder, record.id + '.json'), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
        writeFileSync(fd, encoded);
        fsyncSync(fd);
    }
    finally {
        closeSync(fd);
    }
    return {
        status: 'RECORDED', candidate: record, fingerprint: sha256(encoded),
        scope: 'Historical preparation receipt, not a locked reservation, review, test-adequacy judgment, commit approval or repository authority.',
        nextAction: 'Review the intended staged diff and commit separately with trusted Git: git commit --cleanup=verbatim -F MESSAGE_FILE. Then run local audit with this candidate ID and an explicit commit reference. Hooks, signing and their effects belong to native Git.'
    };
}
/** Audit immutable commit content against one retained receipt; later work is not current acceptance. */
function boundCandidateCheck(source: LocalEvidenceSource, check: Candidate['check']) {
    const original = originalLocalEvidence(source, true);
    if (localEvidenceBinding(source) !== check.binding || original.run.id !== check.runId ||
        original.observation.id !== check.observationId || original.manifest.digest !== check.capture)
        throw unavailable('Retained original command evidence no longer matches this candidate');
    return original;
}

export function inspectLocalCandidateCheck(input: {
    controller: Controller;
    projectId: string;
    candidateId: string;
    read: (workId: string, resultId: string) => LocalEvidenceSource;
}) {
    const retained = load(input.controller, input.candidateId, input.projectId), { check } = retained.record;
    const { command, result } = boundCandidateCheck(input.read(check.workId, check.resultId), check);
    if (typeof result.stdout !== 'string' || typeof result.stderr !== 'string')
        throw unavailable('Retained original command output is unavailable');
    retained.assertCurrent();
    return { resultId: check.resultId, command, result };
}

export async function auditLocalCommit(input: {
    controller: Controller;
    projectId: string;
    candidateId: string;
    commitRef: string;
    gitBinary: string;
    signal: AbortSignal;
    read: (workId: string, resultId: string) => LocalEvidenceSource;
}) {
    const retained = load(input.controller, input.candidateId, input.projectId), record = retained.record;
    retained.assertSourceCurrent();
    const before = input.read(record.check.workId, record.check.resultId), original = boundCandidateCheck(before, record.check);
    const git = await inspectLocalGit({
        project: before.project, gitBinary: input.gitBinary,
        projectRoots: input.controller.listProjects().map(p => p.sourceRoot), installationHome: input.controller.applicationHome(),
        signal: input.signal, commitRef: input.commitRef
    }),
        commit = git.commit!;
    retained.assertSourceCurrent();
    input.signal.throwIfAborted();
    const now = input.read(record.check.workId, record.check.resultId);
    originalLocalEvidence(now, true);
    if (localEvidenceBinding(now) !== record.check.binding)
        throw unavailable('Original command evidence changed during historical audit');
    const expectedParents = record.index.parent ? [record.index.parent] : [];
    const checks = {
        objectFormat: commit.objectFormat === record.index.objectFormat, wholeTree: sameJson(commit.roster, record.index.roster),
        message: commit.messageSha256 === record.messageSha256, parents: sameJson(commit.parents, expectedParents)
    };
    let currentPolicy: unknown;
    try {
        const view = new ApplicationLocalConventions(input.controller).inspect(input.projectId);
        currentPolicy = {
            state: view.state, revision: view.revision, hash: view.hash,
            matchesOriginal: view.revision === record.policy.revision && view.hash === record.policy.hash
        };
    }
    catch {
        currentPolicy = { state: 'UNAVAILABLE', matchesOriginal: null };
    }
    return {
        status: Object.values(checks).every(Boolean) ? 'MATCH' : 'MISMATCH', candidateId: record.id, createdAt: record.createdAt, checks,
        expected: { index: record.index, messageSha256: record.messageSha256, policy: record.policy, check: record.check }, actual: commit,
        originalCheck: {
            command: original.command, cwd: original.result.actualCwd, runtime: original.runtime,
            scratchInput: original.result.scratchInput, limitations: original.result.limitations
        },
        current: {
            branch: git.branch, detached: git.detached, head: git.head, policy: currentPolicy,
            work: { state: now.work.state, epoch: now.work.epoch, currentResultRunId: now.work.currentResult?.runId ?? null, pending: now.pending }
        },
        scope: 'Historical commit tree, message, parent and original evidence correspondence only. Native author/committer fields are unverified Git metadata. Intended branch is preparation context; a commit object cannot prove its original branch. No current eligibility, test adequacy, independent review, account standing or repository approval is established.',
        limitations: [...git.limitations,
            'Original full capture includes ignored/untracked files and Git metadata as execution context; matching does not claim the committed tree alone reproduces the check.',
            'Native Git performs hooks, signing and commit updates outside this observation. No native commit is rolled back or amended by a mismatch.'],
        nextAction: Object.values(checks).every(Boolean)
            ? 'Keep this correspondence with concise human review/check history; assess test adequacy and actual repository rules separately.'
            : 'Inspect the mismatched tree, message or parent. Review native hook/cleanup effects and run applicable checks for the actual intended candidate; retain this commit and original historical evidence.'
    };
}
interface LocalCandidateSummary {
    candidateId: string;
    fingerprint: string;
    createdAt: string;
    check: Candidate['check'];
    index: Candidate['index'];
    messageSha256: string;
    policy: Pick<Candidate['policy'], 'revision' | 'hash'>;
}
type CatalogueEntry = LocalCandidateSummary | { candidateId: string; status: 'UNAVAILABLE' };

// Receipt IDs are random. Use the recorded date, including when a file has
// been restored, with a stable ID order for ties and unreadable entries.
function candidateOrder(a: CatalogueEntry, b: CatalogueEntry) {
    const time = (entry: CatalogueEntry) => 'createdAt' in entry ? Date.parse(entry.createdAt) : -Infinity;
    return time(b) - time(a) || (a.candidateId === b.candidateId ? 0 : a.candidateId < b.candidateId ? -1 : 1);
}

/** Take one read-only snapshot for discovery. An action on an entry still
 * opens and revalidates the exact original bytes through load(). */
export function listLocalCandidates(controller: Controller, projectId: string, options: { before?: string; limit?: number } = {}) {
    const project = controller.listProjects().find(p => p.id === projectId);
    if (!project) throw unavailable('Select a registered project before listing candidates');
    const { before, limit = 1000 } = options;
    if (options.limit !== undefined && !isPageSize(limit)) throw unavailable('Candidate page size must be between 1 and 100');
    const anchor = typeof before === 'string' ? before.slice(0, 36) : undefined;
    const missing = () => new LocalCandidateReceiptUnavailable(
        'Candidate cursor is unavailable for this project or its receipt changed. Reopen the newest records.', anchor);
    if (before !== undefined && !isUuidV4(anchor)) throw missing();
    const folder = join(controller.applicationHome(), 'local-candidates');
    try {
        lstatSync(folder);
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (before) throw missing();
        return {
            projectId, candidates: [], unavailableRecords: [], nextCursor: null,
            scope: 'No retained candidates; inspection created no storage or work.',
            nextAction: 'Record an exact candidate only after applicable current check evidence.'
        };
    }
    const store = storage(controller), homeId = identity(store.home, true);
    const names = readdirSync(store.folder);
    const summary = (id: string): CatalogueEntry | undefined => {
        store.owner();
        try {
            const { bytes, record } = readCandidate(join(store.folder, id + '.json'));
            if (record.projectId !== projectId) return;
            assertCandidateBinding(record, id, projectId, store.home, homeId, project.sourceRoot);
            return {
                candidateId: id, fingerprint: sha256(bytes), createdAt: record.createdAt, check: record.check, index: record.index,
                messageSha256: record.messageSha256, policy: { revision: record.policy.revision, hash: record.policy.hash }
            };
        } catch {
            return { candidateId: id, status: 'UNAVAILABLE' };
        }
    };
    // A corrupt or restored receipt moves between the dated and unavailable
    // groups. Do not silently skip the records between its old and new slots.
    const cursorFor = (entry: CatalogueEntry) => entry.candidateId + '.' +
        jsonSha256([projectId, homeId, 'fingerprint' in entry ? entry.fingerprint : null]);
    const cursor = anchor && names.includes(anchor + '.json') ? summary(anchor) : undefined;
    if (before && (!cursor || cursorFor(cursor) !== before)) throw missing();
    const page: CatalogueEntry[] = [];
    // Bound retained summaries independently of other projects and the age
    // of this home. Keep one extra entry to distinguish a complete page.
    const trim = () => {
        page.sort(candidateOrder);
        if (page.length > limit + 1) page.length = limit + 1;
    };
    for (const name of names) {
        if (!name.endsWith('.json')) continue;
        const id = name.slice(0, -5);
        if (id === anchor || !isUuidV4(id)) continue;
        const entry = summary(id);
        if (!entry || cursor && candidateOrder(entry, cursor) <= 0) continue;
        page.push(entry);
        if (page.length >= 2 * (limit + 1)) trim();
    }
    store.owner();
    if (!sameJson(homeId, identity(store.home, true)) ||
        controller.listProjects().find(p => p.id === projectId)?.sourceRoot !== project.sourceRoot)
        throw unavailable('Candidate home or registered source changed during discovery');
    trim();
    const nextCursor = page.length > limit ? cursorFor(page[limit - 1]!) : null;
    if (nextCursor) page.pop();
    return {
        projectId, candidates: page.filter(entry => 'createdAt' in entry),
        unavailableRecords: page.filter(entry => 'status' in entry), nextCursor,
        scope: 'Retained historical preparation records only; listing does not establish current eligibility or commit acceptance.',
        nextAction: (nextCursor ? 'Use local candidates --before ' + nextCursor + ' for more records. ' : '') +
            'Use the exact candidate ID with local candidate-check to read its original check. Local audit also requires the original worktree and an explicit commit reference. Unavailable records require inspection of their original owned storage; a missing or unreadable receipt does not establish acceptance.'
    };
}
/** Pure exact receipt selection; retain its byte/root guard across UI forms and async dispatch. */
export function prepareLocalCandidate(controller: Controller, projectId: string, candidateId: string) {
    const retained = load(controller, candidateId, projectId);
    return { ...retained, record: structuredClone(retained.record) };
}
