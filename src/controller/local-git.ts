import fs from 'node:fs/promises';
import path from 'node:path';
import { readLocalGitProcess } from './local-git-process.js';
import { isObservationCancellation, NativeObservationFailure } from '../execution/native-observation.js';
import { ControllerError, type Project } from './types.js';
import { inside } from './ownership.js';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { jsonSha256, sha256 } from '../shared/digest.js';
import { sameJson } from '../shared/values.js';
export interface LocalGitIndex {
    objectFormat: 'sha1' | 'sha256';
    entries: {
        mode: string;
        oid: string;
        stage: number;
        path: string;
    }[];
    fingerprint: string;
    intentToAdd: boolean;
}
interface LocalGitEntry {
    mode: string;
    oid: string;
    path: string;
}
/** Complete semantic tree roster, including directories (and therefore empty directories). */
export function localRoster(entries: readonly LocalGitEntry[], index = false) {
    const rows = entries.map(e => ({ path: e.path, mode: e.mode, oid: e.mode === '040000' ? '' : e.oid }));
    if (index) {
        const directories = new Set<string>();
        for (const e of entries) {
            const parts = e.path.split('/');
            for (let n = 1; n < parts.length; n++)
                directories.add(parts.slice(0, n).join('/'));
        }
        for (const name of directories)
            rows.push({ path: name, mode: '040000', oid: '' });
    }
    rows.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
    if (rows.some((e, n) => !e.path || e.path.split('/').some(p => !p || p === '.' || p === '..') || n > 0 && e.path === rows[n - 1]!.path))
        throw refuse('Invalid or duplicate Git tree paths');
    return { sha256: jsonSha256(rows), entries: rows.filter(e => e.mode !== '040000').length, directories: rows.filter(e => e.mode === '040000').length };
}
export interface LocalGitCommit {
    oid: string;
    tree: string;
    parents: string[];
    messageSha256: string;
    author: string;
    committer: string;
    objectFormat: 'sha1' | 'sha256';
    roster: ReturnType<typeof localRoster>;
}
const decode = (value: Buffer) => {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(value);
    }
    catch {
        throw refuse('Non-UTF-8 Git output cannot be represented losslessly by this entry',
            'Use trusted Git directly to inspect the original path bytes; local git will not substitute replacement characters.');
    }
};
const refuse = (message: string,
    recovery = 'Inspect the registered repository with trusted Git; repair the reported prerequisite and retry local git.') => new ControllerError('LOCAL_GIT_UNAVAILABLE', message, recovery);
export class LocalGitExecutableUnavailable extends ControllerError {
    constructor() {
        super('LOCAL_GIT_UNAVAILABLE', 'Select a trusted executable outside application storage and registered projects.',
            'Check the absolute Git path, file type and execute permission before retrying.');
    }
}
export const maximumLocalCommitRefLength = 1024;
export class LocalCommitReferenceUnavailable extends ControllerError {
    constructor(readonly ambiguous = false) {
        super('LOCAL_GIT_UNAVAILABLE', ambiguous ? 'Git reported an ambiguous commit reference.'
            : 'Git inspection failed while resolving the selected commit reference.',
            ambiguous ? 'Use the full commit ID or a qualified reference such as refs/heads/topic or refs/tags/topic.'
                : 'Check the reference with trusted Git in the original worktree. Select a locally available commit and review it again.');
    }
}

function records(value: Buffer) {
    const text = decode(value);
    if (text && !text.endsWith('\0'))
        throw refuse('Incomplete Git output');
    return text ? text.slice(0, -1).split('\0') : [];
}
const treeType: Record<string, string> = { '040000': 'tree', '100644': 'blob', '100755': 'blob', '120000': 'blob', '160000': 'commit' };
async function verifiedCommitRoster(tree: string, format: LocalGitCommit['objectFormat'], run: (args: string[]) => Promise<Buffer>) {
    const entries: LocalGitEntry[] = [], blobs = new Set<string>();
    const directories = new Map<string, { oid: string; parts: Buffer[]; previous?: Buffer }>();
    directories.set('', { oid: tree, parts: [] });
    for (const record of records(await run(['ls-tree', '-r', '-t', '-z', '--full-tree', tree]))) {
        const match = /^([0-7]{6}) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/u.exec(record);
        if (!match || treeType[match[1]!] !== match[2] || match[3]!.length !== tree.length || /^0+$/.test(match[3]!))
            throw refuse('Invalid commit tree record');
        const mode = match[1]!, oid = match[3]!, file = match[4]!, slash = file.lastIndexOf('/');
        const parent = directories.get(slash < 0 ? '' : file.slice(0, slash)), name = file.slice(slash + 1);
        const directory = mode === '040000', key = Buffer.from(directory ? name + '/' : name);
        if (!parent || name.toLowerCase() === '.git' || parent.previous && Buffer.compare(parent.previous, key) >= 0)
            throw refuse('Invalid or unordered commit tree entry');
        parent.previous = key;
        parent.parts.push(Buffer.from((directory ? '40000' : mode) + ' ' + name + '\0'), Buffer.from(oid, 'hex'));
        if (directory)
            directories.set(file, { oid, parts: [] });
        if (match[2] === 'blob')
            blobs.add(oid);
        entries.push({ mode, oid, path: file });
    }
    // ls-tree normalizes some malformed modes. Rebuild each directory's canonical bytes, including empty trees.
    for (const { oid, parts } of directories.values()) {
        const raw = Buffer.concat(parts);
        if (createHash(format).update(`tree ${raw.length}\0`).update(raw).digest('hex') !== oid)
            throw refuse('Commit tree object identity is invalid');
    }
    const roster = localRoster(entries), ids = [...blobs];
    // Git checks content hashes for explicit objects. A tree walk alone can miss a blob stored under the wrong ID.
    // Bound argv even for SHA-256. Only IDs cross stdout, including for files larger than the native output limit.
    const batchSize = 1024;
    for (let start = 0; start < ids.length; start += batchSize) {
        const batch = ids.slice(start, start + batchSize);
        const output = decode(await run(['rev-list', '--verify-objects', '--no-object-names', ...batch.map(id => id + '^{blob}'), '--']));
        if (!output.endsWith('\n') || !sameJson(output.slice(0, -1).split('\n').sort(), batch.sort()))
            throw refuse('Incomplete commit blob verification');
    }
    return roster;
}
function status(value: Buffer) {
    const entries = records(value), headers: Record<string, string> = {}, changes: {
        kind: string;
        index: string;
        worktree: string;
        path: string;
        originalPath?: string;
    }[] = [];
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        if (entry.startsWith('# ')) {
            const split = entry.indexOf(' ', 2);
            if (split > 2)
                headers[entry.slice(2, split)] = entry.slice(split + 1);
            continue;
        }
        if (entry.startsWith('? ')) {
            changes.push({ kind: 'untracked', index: '?', worktree: '?', path: entry.slice(2) });
            continue;
        }
        const type = entry[0], count = type === '1' ? 8 : type === '2' ? 9 : type === 'u' ? 10 : 0;
        if (!count)
            throw refuse('Unsupported Git status record');
        let offset = 0;
        for (let n = 0; n < count; n++) {
            offset = entry.indexOf(' ', offset) + 1;
            if (!offset)
                throw refuse('Incomplete Git status record');
        }
        const xy = entry.split(' ', 2)[1];
        if (!xy || xy.length !== 2 || !entry.slice(offset))
            throw refuse('Invalid Git status record');
        const row = {
            kind: type === 'u' ? 'unmerged' : type === '2' ? 'renamed-or-copied' : 'tracked', index: xy[0]!, worktree: xy[1]!,
            path: entry.slice(offset)
        };
        if (type === '2') {
            const originalPath = entries[++i];
            if (!originalPath)
                throw refuse('Missing original rename path');
            changes.push({ ...row, originalPath });
        }
        else
            changes.push(row);
    }
    if (!headers['branch.oid'] || !headers['branch.head'])
        throw refuse('Git branch identity unavailable');
    return { head: headers['branch.oid']!, branch: headers['branch.head']!, upstream: headers['branch.upstream'] ?? null, changes };
}
interface LocalGitInput {
    project: Project;
    gitBinary: string;
    projectRoots: readonly string[];
    installationHome: string;
    signal: AbortSignal;
    includeIndex?: boolean;
    commitRef?: string;
}

/** Keep the same trusted Git selection for every read in one operation, including across source capture. */
export async function prepareLocalGit(input: LocalGitInput) {
    const selected = input.gitBinary;
    const resolve = () => fs.realpath(selected).catch(() => undefined);
    const binary = path.isAbsolute(selected) ? await resolve() : undefined;
    const identify = (file: string) => fs.lstat(file, { bigint: true }).catch(() => undefined);
    const info = binary && await identify(binary);
    const available = binary && info && info.isFile() && (info.mode & 0o111n) !== 0n &&
        !inside(input.installationHome, binary) && !input.projectRoots.some(p => inside(p, binary)) &&
        await fs.access(binary, fs.constants.X_OK).then(() => true, () => false);
    if (input.signal.aborted) {
        if (input.signal.reason instanceof ControllerError) throw input.signal.reason;
        throw refuse('Git inspection was cancelled before the first read. No complete observation is available.');
    }
    if (!available) throw new LocalGitExecutableUnavailable();
    const assertExecutable = async () => {
        const [current, file] = await Promise.all([resolve(), identify(binary)]);
        if (current !== binary)
            throw refuse('The trusted Git path changed during inspection. Review the original evidence again.');
        if (!file || file.dev !== info.dev || file.ino !== info.ino || file.size !== info.size || file.ctimeNs !== info.ctimeNs)
            throw refuse('The trusted Git executable changed during inspection. Review the original evidence again.');
    };
    return () => observeLocalGit(input, binary, assertExecutable);
}

export async function inspectLocalGit(input: LocalGitInput) {
    const read = await prepareLocalGit(input);
    return read();
}

/** Trusted native Git observation, not a sandbox. Repository configuration must remain stable. */
async function observeLocalGit(input: LocalGitInput, binary: string, assertExecutable: () => Promise<void>) {
    const root = input.project.sourceRoot;
    const rootStat = await fs.stat(root);
    const assertRoot = async () => {
        const now = await fs.stat(root);
        if (await fs.realpath(root) !== root || !now.isDirectory() || now.dev !== rootStat.dev || now.ino !== rootStat.ino)
            throw refuse('Registered source changed during Git inspection');
    };
    await assertRoot();
    // Message-only refinements; they never refuse a case that Git accepts.
    const missingGitEntry = () => fs.lstat(path.join(root, '.git')).then(() => false, issue => (issue as NodeJS.ErrnoException).code === 'ENOENT');
    // An ancestor .git means Git could not open an enclosing repository (for example dubious ownership); git init would nest one inside it.
    const enclosingGitEntry = async () => {
        for (let current = path.dirname(root); ; current = path.dirname(current)) {
            if (await fs.lstat(path.join(current, '.git')).then(() => true, () => false)) return true;
            if (path.dirname(current) === current) return false;
        }
    };
    const env: NodeJS.ProcessEnv = {
        PATH: path.dirname(binary) + ':/usr/bin:/bin', LANG: 'C', LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
        GIT_NO_REPLACE_OBJECTS: '1'
    };
    const fixed = ['--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c',
        'submodule.recurse=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'log.showSignature=false', '-c', 'core.quotePath=false'];
    const run = async (args: string[]) => {
        await Promise.all([assertRoot(), assertExecutable()]);
        // Git can resolve a branch/tag collision to the tag and still exit 0.
        // Enable that warning in the fixed C locale even if the repository
        // suppresses it. Unrelated configuration notices can accompany a valid ID.
        const resolveCommit = args[0] === 'rev-parse' && args[1] === '--verify';
        const command = resolveCommit ? [...fixed, '-c', 'core.warnAmbiguousRefs=true', ...args] : [...fixed, ...args];
        try {
            const output = await readLocalGitProcess(binary, command, {
                cwd: root, env, signal: input.signal, ...(resolveCommit && { rejectStderrContaining: "' is ambiguous." })
            });
            await Promise.all([assertRoot(), assertExecutable()]);
            input.signal.throwIfAborted();
            return output;
        }
        catch (error) {
            if (error instanceof ControllerError)
                throw error;
            // Only the fixed subcommand name belongs in a diagnostic. Refs,
            // file paths, configuration and subprocess output can be private.
            const operation = 'git ' + args[0];
            const incomplete = 'No complete observation is available.';
            if (isObservationCancellation(error, input.signal))
                throw refuse(`Git inspection was cancelled during ${operation}. ${incomplete}`,
                    'Repeat the inspection when ready, with stable repository configuration.');
            if (error instanceof NativeObservationFailure && error.failure === 'timeout')
                throw refuse(`${error.message} during ${operation}. ${incomplete}`,
                    'Check local repository performance with trusted Git. Stop competing operations before retrying.');
            if (error instanceof NativeObservationFailure && error.failure === 'output')
                throw refuse(`${error.message} of combined output during ${operation}. ${incomplete}`,
                    'Use trusted Git directly to inspect the repository in smaller parts. A partial result cannot establish correspondence.');
            if (resolveCommit && error instanceof NativeObservationFailure && (error.failure === 'exit' || error.failure === 'diagnostic')) {
                await Promise.all([assertRoot(), assertExecutable()]);
                input.signal.throwIfAborted();
                throw new LocalCommitReferenceUnavailable(error.failure === 'diagnostic');
            }
            if (error instanceof NativeObservationFailure && error.failure === 'exit') {
                if (await missingGitEntry() && !await enclosingGitEntry())
                    throw refuse('Registered project must be the exact Git worktree root; this folder has no .git entry, so it is not a Git working tree.',
                        'To start a repository here, run git init in this folder and retry. Bare repositories are not supported by local git; register a working tree instead.');
                if (args[0] === 'rev-list')
                    throw refuse('Git could not verify the file objects in the selected commit.',
                        'Check the local repository for missing or damaged objects using trusted Git. Retry the audit with a complete copy and stable configuration.');
            }
            const cause = error instanceof NativeObservationFailure && error.failure === 'group'
                ? ' Git exited before its process group could be confirmed stopped.' : '';
            throw refuse(`Git inspection failed during ${operation}.${cause} ${incomplete}`,
                'Inspect the trusted executable and repository configuration, including possible helper effects. Stop configuration-changing tools and retry only with stable trusted configuration.');
        }
    };
    // Read effective includes before content comparison. Values may be private; never echo them.
    const configuration = await run(['config', '--includes', '--null', '--list']);
    for (const record of records(configuration)) {
        const split = record.indexOf('\n'), key = (split < 0 ? record : record.slice(0, split)).toLowerCase(), value = split < 0 ? '' : record.slice(split + 1);
        if (/^filter\..*\.(?:clean|process)$/.test(key) && value.trim())
            throw refuse('Repository clean/process filters require helper execution; this read-only entry does not support them.',
                'Use trusted Git directly for this repository; local git does not execute its configured content filters.');
        if (key === 'extensions.partialclone' || /^remote\..*\.promisor$/.test(key))
            throw refuse('Partial-clone/promisor repositories are unavailable for offline inspection.',
                'Use trusted Git to obtain a complete local repository before retrying; gitjig will not fetch objects.');
    }
    const top = decode(await run(['rev-parse', '--show-toplevel'])).replace(/\n$/u, '');
    if (top !== root) {
        // A repository at or above the home folder (for example dotfiles) is not the owner's project, so it is not suggested.
        const home = await fs.realpath(homedir()).catch(() => undefined);
        const enclosesHome = home !== undefined && path.isAbsolute(top) && inside(top, home);
        throw await missingGitEntry()
            ? refuse(`Registered project must be the exact Git worktree root; this folder is inside the Git working tree at ${JSON.stringify(top)}`,
                enclosesHome
                    ? 'That repository contains your home folder. To give this project its own repository, run git init in this folder and retry. Nested directories and bare repositories are not supported by local git.'
                    : 'Register that repository root instead. Nested directories and bare repositories are not supported by local git.')
            : refuse('Registered project must be the exact Git worktree root',
                'Register the canonical Git worktree root explicitly; nested directories and bare repositories are not supported by local git.');
    }
    const readIndex = async (): Promise<LocalGitIndex> => {
        const objectFormat = decode(await run(['rev-parse', '--show-object-format'])).trim();
        if (objectFormat !== 'sha1' && objectFormat !== 'sha256')
            throw refuse('Unsupported Git object format');
        const raw = await run(['ls-files', '--stage', '-z']), entries = records(raw).map(record => {
            const match = /^([0-7]{6}) ([a-f0-9]+) ([0-3])\t([\s\S]+)$/u.exec(record);
            if (!match || match[2]!.length !== (objectFormat === 'sha1' ? 40 : 64))
                throw refuse('Invalid Git index record');
            return { mode: match[1]!, oid: match[2]!, stage: Number(match[3]), path: match[4]! };
        });
        // Re-adding a tracked deletion with -N can list the same path twice:
        // modified in the visible view, deleted in the commit view.
        const base = ['diff', '--cached', '--name-status', '-z', '--no-ext-diff', '--no-textconv', '--no-renames'];
        const visible = await run([...base, '--ita-visible-in-index']), invisible = await run([...base, '--ita-invisible-in-index']);
        const intentToAdd = !visible.equals(invisible),
            fingerprint = createHash('sha256').update(objectFormat).update(raw).update(visible).update(invisible).digest('hex');
        return { objectFormat, entries, fingerprint, intentToAdd };
    };
    let commit: LocalGitCommit | undefined;
    if (input.commitRef !== undefined) {
        const ref = input.commitRef;
        if (!ref || ref.length > maximumLocalCommitRefLength || /[\u0000-\u001f\u007f]/u.test(ref))
            throw refuse('Select one bounded commit reference without control characters');
        const objectFormat = decode(await run(['rev-parse', '--show-object-format'])).trim();
        if (objectFormat !== 'sha1' && objectFormat !== 'sha256')
            throw refuse('Unsupported Git object format');
        const validOid = (oid: string) => new RegExp('^[a-f0-9]{' + (objectFormat === 'sha1' ? 40 : 64) + '}$', 'u').test(oid);
        // Resolve exactly once. All subsequent reads name immutable object IDs, never the original ref.
        const oid = decode(await run(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])).trim();
        if (!validOid(oid))
            throw refuse('Invalid resolved commit identity');
        const raw = await run(['cat-file', 'commit', oid]), separator = raw.indexOf(Buffer.from('\n\n'));
        if (separator < 0 || createHash(objectFormat).update(`commit ${raw.length}\0`).update(raw).digest('hex') !== oid)
            throw refuse('Raw commit object identity is invalid');
        const headers = decode(raw.subarray(0, separator)).split('\n').filter(line => !line.startsWith(' '));
        const field = (key: string) => headers.filter(line => line.startsWith(key + ' ')).map(line => line.slice(key.length + 1));
        const trees = field('tree'), authors = field('author'), committers = field('committer'), parents = field('parent');
        if (trees.length !== 1 || !validOid(trees[0]!) || authors.length !== 1 || committers.length !== 1 || parents.some(p => !validOid(p)))
            throw refuse('Raw commit headers are incomplete or ambiguous');
        const tree = trees[0]!;
        commit = {
            oid, tree, parents, messageSha256: sha256(raw.subarray(separator + 2)), author: authors[0]!, committer: committers[0]!,
            objectFormat, roster: await verifiedCommitRoster(tree, objectFormat, run)
        };
    }
    const index = input.includeIndex ? await readIndex() : null;
    const readStatus = async () => {
        // Ignore child worktree dirt while retaining parent index gitlink changes.
        const view = status(await run(['status', '--porcelain=v2', '-z', '--branch', '--no-ahead-behind',
            '--untracked-files=all', '--ignore-submodules=dirty', '--renames']));
        // Porcelain spells a detached HEAD exactly like this legal branch name.
        if (view.branch !== '(detached)') return { ...view, detached: false };
        const current = await run(['branch', '--show-current']);
        if (!current.length && view.head !== '(initial)') return { ...view, detached: true };
        if (current.equals(Buffer.from('(detached)\n'))) return { ...view, detached: false };
        throw refuse('Git branch identity changed or is unavailable during inspection');
    };
    const before = await readStatus();
    const commits: {
        commit: string;
        author: string;
        authoredAt: string;
        subject: string;
    }[] = [];
    if (before.head !== '(initial)') {
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(before.head))
            throw refuse('Invalid Git HEAD identity');
        const fields = records(await run(['log', '-10', '--no-show-signature', '--no-notes', '--no-decorate', '--format=%H%x00%an%x00%aI%x00%s',
            '-z', before.head, '--']));
        if (fields.length % 4)
            throw refuse('Incomplete Git commit output');
        for (let i = 0; i < fields.length; i += 4)
            commits.push({ commit: fields[i]!, author: fields[i + 1]!, authoredAt: fields[i + 2]!, subject: fields[i + 3]! });
    }
    const after = await readStatus();
    if (!configuration.equals(await run(['config', '--includes', '--null', '--list'])) || !sameJson(before, after))
        throw refuse('Repository configuration or observed status changed during inspection; no valid observation is available',
            'Stop configuration-changing tools and inspect any configured helpers and their possible effects. This drift refusal does not prove that no helper ran. Retry only with stable trusted configuration.');
    if (index && index.fingerprint !== (await readIndex()).fingerprint)
        throw refuse('Git index changed during inspection; retry with stable source and index');
    // Resolved conflicts disappear from porcelain while the next commit still
    // has merge parents. Linked worktrees keep this marker outside the source.
    let mergePending = false;
    if (index) {
        const marker = decode(await run(['rev-parse', '--git-path', 'MERGE_HEAD'])).replace(/\n$/u, '');
        if (path.basename(marker) !== 'MERGE_HEAD') throw refuse('Cannot identify the current worktree merge state.');
        try {
            await fs.lstat(path.resolve(root, marker));
            mergePending = true;
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw refuse('Cannot inspect the current worktree merge state.');
        }
    }
    return {
        projectId: input.project.id, sourceRoot: root, gitBinary: binary, observedAt: new Date().toISOString(), ...before, commits,
        ...(index ? { index, mergePending } : {}), ...(commit ? { commit } : {}),
        observation: 'Read-oriented, non-atomic local observation; not verification, review or commit approval',
        limitations: ['Native Git is not an execution sandbox. Keep repository configuration stable and stop configuration-changing tools during inspection; preflight cannot prevent a concurrently added helper from running.',
            'A drift refusal does not prove that no helper or external action occurred.', 'Submodule contents and ignored files are not inspected.',
            'Upstream information is local; no remote refresh command is issued.', 'Non-UTF-8 Git output is refused rather than decoded lossily.',
            'Concurrent edits can occur after observation; no action may treat this view as a locked candidate.'],
        nextAction: 'Review staged and unstaged changes with trusted Git; run applicable local checks before committing. Commit conventions and commit/push controls remain separate.'
    };
}
