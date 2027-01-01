import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { capture, CaptureCancelled, CaptureTerminationUnconfirmed, validateManifest, type Manifest } from './capture.js';
import { sameCapturePayload } from './change-files.js';
import { privateDirectory } from './ownership.js';
import { type inspectLocalGit, localRoster, prepareLocalGit } from './local-git.js';
import { ControllerError, type Project, type WorkView, type ObservationResult } from './types.js';
import { jsonSha256 } from '../shared/digest.js';
import { sameJson } from '../shared/values.js';
export interface LocalEvidenceSource {
    project: Project;
    work: Omit<WorkView, 'runs'>;
    workGeneration: number;
    pending: boolean;
    capacityReleased: boolean;
    resultRow: {
        id: string;
        work: string;
        run: string;
        data: ObservationResult;
    } | null;
    run: {
        id: string;
        work: string;
        epoch: number;
        generation: number;
        phase: string;
        reservation: string;
        data: Record<string, unknown>;
    } | null;
    observations: {
        id: string;
        data: Record<string, unknown>;
    }[];
}
const unavailable = (message: string) => new ControllerError('LOCAL_EVIDENCE_UNAVAILABLE', message,
    'Inspect the original local work/run and resolve pending or uncertain cleanup. Run an explicit applicable local check for the current source if evidence is missing or stale. This inspection neither executes a check nor grants commit authority.');
export function localEvidenceBinding(before: LocalEvidenceSource) {
    return jsonSha256({
        project: before.project, resultRow: before.resultRow, run: before.run, observations: before.observations,
        capacityReleased: before.capacityReleased
    });
}
/** Historical validation retains original identities without requiring later work to remain current. */
export function originalLocalEvidence(before: LocalEvidenceSource, historical = false) {
    const { work, run, resultRow } = before, result = resultRow?.data;
    if ((!historical && (work.state !== 'DELIVERED' || before.pending || work.obligations.length || work.allowance.reserved !== 0)) ||
        !before.capacityReleased || !run || !resultRow || !result ||
        resultRow.work !== work.workId || resultRow.run !== run.id || result.workId !== work.workId || result.runId !== run.id ||
        run.work !== work.workId || (!historical && (run.epoch !== work.epoch || run.generation !== before.workGeneration)) ||
        run.phase !== 'SETTLED' || run.reservation !== 'consumed' || run.data.resultId !== resultRow.id || run.data.kind !== 'command-observation' ||
        result.kind !== 'command-observation' ||
        result.status !== 'succeeded' || result.exitCode !== 0 || result.cleanup !== 'removed' || run.data.cleanup !== 'removed')
        throw unavailable(historical
            ? 'Retained run has no fully settled successful original local-command evidence'
            : 'Current work has no fully settled successful original local-command evidence');
    if (result.actualCwd !== '/work' || run.data.cwd !== 'work')
        throw unavailable('Scratch-dependent command success does not establish staged-source applicability');
    const runtime = run.data.profile as Record<string, unknown> | null;
    if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime) || typeof runtime.dockerBinary !== 'string' ||
        !path.isAbsolute(runtime.dockerBinary) || typeof runtime.dockerContext !== 'string' || !runtime.dockerContext ||
        typeof runtime.image !== 'string' || !runtime.image)
        throw unavailable('Original execution runtime identity is missing or malformed');
    const observations = before.observations.filter(o => o.data.kind === 'owner-command');
    if (observations.length !== 1)
        throw unavailable('Original owner command observation is missing or ambiguous');
    const observation = observations[0]!, manifest = validateManifest(run.data.manifest), command = run.data.raw;
    if (typeof command !== 'string' || !command || observation.data.command !== command || observation.data.cwd !== '/work' ||
        observation.data.input !== manifest.digest || result.captureRef !== manifest.digest ||
        observation.data.exitCode !== 0 || Object.hasOwn(observation.data, 'termination'))
        throw unavailable('Original command, result and captured-source bindings disagree');
    return { work, run, resultRow, result, observation, manifest, command, runtime };
}
/** Compare the same observed state across capture, cleanup and receipt creation.
 * The index alone does not change when the developer saves another edit. */
export function localGitBinding(git: Awaited<ReturnType<typeof inspectLocalGit>>) {
    const { head, branch, detached, upstream, changes, index, mergePending } = git;
    return jsonSha256([head, branch, detached, upstream, changes, index!.fingerprint, mergePending]);
}

type CaptureEntry = Manifest['files'][number] | Manifest['directories'][number] | NonNullable<Manifest['dependencyLinks']>[number];
function* capturedEntries(manifest: Manifest): Generator<CaptureEntry> {
    yield* manifest.files;
    yield* manifest.directories;
    yield* manifest.dependencyLinks ?? [];
}

/** Explain a stale capture without disclosing file contents or link targets.
 * Consume the staged comparison's lookup and prioritize paths outside .git. */
function describeSourceChanges(original: Manifest, current: Map<string, CaptureEntry>) {
    type Change = { path: string; change: 'added' | 'removed' | 'modified' | 'mode' | 'type' | 'link' };
    const project: Change[] = [], git: Change[] = [];
    let total = 0, gitMetadata = 0;
    const record = (path: string, change: Change['change']) => {
        const metadata = path === '.git' || path.startsWith('.git/');
        total++;
        if (metadata) gitMetadata++;
        const sample = metadata ? git : project;
        if (sample.length < 100) sample.push({ path, change });
    };
    for (const before of capturedEntries(original)) {
        const entry = current.get(before.path);
        if (!entry) {
            record(before.path, 'removed');
            continue;
        }
        current.delete(entry.path);
        if (sameJson(before, entry)) continue;
        if (('target' in entry) !== ('target' in before) || ('sha256' in entry) !== ('sha256' in before))
            record(entry.path, 'type');
        else if ('target' in entry)
            record(entry.path, 'link');
        else if ('mode' in before && entry.mode !== before.mode && (!('sha256' in entry) || 'sha256' in before && entry.sha256 === before.sha256))
            record(entry.path, 'mode');
        else record(entry.path, 'modified');
    }
    for (const path of current.keys()) record(path, 'added');
    const paths = project.concat(git).slice(0, 100);
    return { total, gitMetadata, paths, remaining: total - paths.length };
}

type IndexMismatch = 'missing' | 'type' | 'content' | 'mode' | 'content-and-mode';

function correspondenceAction(currentSource: boolean, mismatches: number, mergePending: boolean) {
    if (mismatches)
        return 'Compare the staged files with the intended working files. For byte differences, check unstaged edits, line endings and Git conversions. ' +
            'Resolve the mismatches before repeating the check. Recheck correspondence after any changes.';
    if (!currentSource)
        return 'Review the changed capture paths, including Git metadata and files outside the index. Run the applicable check again on the intended source.';
    if (mergePending)
        return 'This worktree has a pending merge. Use trusted Git to review it. Candidate recording supports only a normal single-parent commit or an initial commit.';
    return 'Assess command adequacy and review the actual staged diff. Commit separately with trusted Git; this result is not a commit authorization.';
}

export type LocalCheckEvidence = Awaited<ReturnType<typeof inspectLocalEvidence>>['evidence'];
/** Read-only correspondence; lifecycle is owned and joined by the calling controller. */
export async function inspectLocalEvidence(input: {
    read: () => LocalEvidenceSource;
    /** Candidate preparation evaluates the same native observation that owns the index. */
    assertPrepared?: (git: Awaited<ReturnType<typeof inspectLocalGit>>) => void;
    installationHome: string;
    projectRoots: readonly string[];
    gitBinary: string;
    signal: AbortSignal;
}) {
    input.signal.throwIfAborted();
    const before = input.read(), { work, run, resultRow, result, observation, manifest, command, runtime } = originalLocalEvidence(before);
    const token = jsonSha256(before), assertCurrent = () => {
        input.signal.throwIfAborted();
        if (jsonSha256(input.read()) !== token)
            throw unavailable('Original project, work, run or command evidence changed during inspection');
    };
    const source = before.project.sourceRoot, root = await fs.stat(source, { bigint: true });
    const assertRoot = async () => {
        const now = await fs.stat(source, { bigint: true });
        if (!now.isDirectory() || now.dev !== root.dev || now.ino !== root.ino || await fs.realpath(source) !== source)
            throw unavailable('Registered source directory changed during evidence inspection');
    };
    await assertRoot();
    assertCurrent();
    const gitInput = {
        project: before.project, gitBinary: input.gitBinary, projectRoots: input.projectRoots,
        installationHome: input.installationHome, signal: input.signal, includeIndex: true
    };
    const readGit = await prepareLocalGit(gitInput);
    const git = await readGit(), index = git.index!;
    input.assertPrepared?.(git);
    if (index.intentToAdd)
        throw new ControllerError('LOCAL_EVIDENCE_UNAVAILABLE', 'Index contains intent-to-add entries. Git has not staged their contents.',
            'Review the staged diff. Stage the intended files or clear their intent-to-add markers with Git, then check the intended source again.',
            work.workId);
    if (index.entries.some(e => e.stage !== 0 || !['100644', '100755'].includes(e.mode) || /^0+$/u.test(e.oid)))
        throw unavailable('Index contains conflicts, symlinks, gitlinks or unsupported entries. Exact regular-file correspondence is unavailable.');
    const inputs = path.join(input.installationHome, 'inputs');
    await privateDirectory(inputs);
    const temporary = await fs.mkdtemp(path.join(inputs, 'local-evidence-'));
    let quarantine = false;
    let evidence;
    try {
        let current;
        try {
            current = validateManifest(await capture(source, temporary, before.project.captureProfile, input.signal).result);
        }
        catch (error) {
            if (error instanceof CaptureTerminationUnconfirmed) {
                quarantine = true;
                throw new ControllerError('LOCAL_EVIDENCE_CLEANUP_UNKNOWN', 'Evidence capture termination is unconfirmed',
                    'Retain and reconcile the exact private capture tree before maintenance: ' + temporary);
            }
            if (error instanceof CaptureCancelled) input.signal.throwIfAborted();
            throw unavailable('Current source capture failed or was interrupted; no correspondence result is available');
        }
        assertCurrent();
        await assertRoot();
        const entries = new Map<string, CaptureEntry>();
        for (const entry of capturedEntries(current)) entries.set(entry.path, entry);
        // Keep one bounded sample in index order while comparing every entry.
        const mismatches: { path: string; reason: IndexMismatch }[] = [];
        let remainingMismatches = 0;
        const mismatch = (path: string, reason: IndexMismatch) => {
            if (mismatches.length < 100) mismatches.push({ path, reason });
            else remainingMismatches++;
        };
        for (const entry of index.entries) {
            input.signal.throwIfAborted();
            const file = entries.get(entry.path);
            if (!file || !('sha256' in file)) {
                mismatch(entry.path, file ? 'type' : 'missing');
                continue;
            }
            const actualMode = file.mode & 0o100 ? '100755' : '100644';
            const blob = createHash(index.objectFormat).update(`blob ${file.size}\0`), content = createHash('sha256');
            let bytes = 0;
            for await (const chunk of (await fs.open(path.join(temporary, entry.path), 'r')).createReadStream()) {
                input.signal.throwIfAborted();
                bytes += chunk.length;
                content.update(chunk);
                blob.update(chunk);
            }
            if (bytes !== file.size || content.digest('hex') !== file.sha256)
                throw unavailable('Private captured file no longer matches its original worker manifest');
            const contentDiffers = blob.digest('hex') !== entry.oid, modeDiffers = actualMode !== entry.mode;
            if (contentDiffers) mismatch(entry.path, modeDiffers ? 'content-and-mode' : 'content');
            else if (modeDiffers) mismatch(entry.path, 'mode');
        }
        const currentSource = sameCapturePayload(current, manifest), status = currentSource && !mismatches.length ? 'CURRENT' : 'STALE';
        evidence = {
            status, workId: work.workId, runId: run.id, resultId: resultRow.id, observationId: observation.id, command, cwd: result.actualCwd,
            scratchInput: result.scratchInput, runtime,
            provenanceHash: localEvidenceBinding(before), originalCapture: manifest.digest, currentCapture: current.digest,
            sourceMatches: currentSource,
            ...(!currentSource ? { sourceChanges: describeSourceChanges(manifest, entries) } : {}),
            index: {
                roster: localRoster(index.entries, true), fingerprint: index.fingerprint, objectFormat: index.objectFormat,
                entries: index.entries.length, head: git.head, branch: git.branch, detached: git.detached,
                ...(git.mergePending ? { mergePending: true } : {}),
                mismatchedPaths: mismatches.map(item => item.path), mismatchReasons: mismatches.map(item => item.reason), remainingMismatches
            },
            scope: 'Exact successful owner command against captured /work source, with current raw-file/index correspondence. Not test adequacy, review, commit approval or an immutable commit reservation.',
            limitations: [...result.limitations, ...git.limitations,
                'Scratch remains mutable-or-unknown. Correspondence identifies captured source, not all command dependencies or test adequacy.',
                'Capture includes Git metadata inside this worktree, ignored files and untracked files. Changes to captured entries make source evidence stale.',
                'Extra captured non-index files remain execution context and are not claimed as committed product.',
                'Inspection is non-atomic; a future commit action must revalidate original evidence and its actual candidate.'],
            nextAction: correspondenceAction(currentSource, mismatches.length, !!git.mergePending)
        };
    }
    finally {
        if (!quarantine)
            try {
                await fs.rm(temporary, { recursive: true, force: true });
            }
            catch {
                throw new ControllerError('LOCAL_EVIDENCE_CLEANUP_UNKNOWN', 'Temporary evidence capture cleanup failed',
                    'Inspect and reconcile this private capture tree: ' + temporary);
            }
    }
    // Removal can outlast the observation. Validate the source, Git state
    // and original work only after the private tree has been released.
    input.signal.throwIfAborted();
    await assertRoot();
    const later = await readGit();
    await assertRoot();
    assertCurrent();
    const gitBinding = localGitBinding(git);
    if (gitBinding !== localGitBinding(later))
        throw unavailable('Git HEAD, branch, worktree status, merge state or full index changed during evidence inspection');
    return { evidence, gitBinding, readGit };
}
