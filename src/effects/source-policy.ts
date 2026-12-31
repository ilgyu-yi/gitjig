import path from 'node:path';
import fs, { constants, type Stats } from 'node:fs';
import type { LocalBareTarget, SourceGitEnvironment, SourcePolicyFile, SourceBranchTarget } from './types.js';
import { jsonSha256, sha256 } from '../shared/digest.js';
import { isLiteralGitRefPath, sameJson } from '../shared/values.js';

/** Default selected operator configuration only. Unsupported redirections are never silently removed. */
export function captureSourceGitEnvironment(source: Readonly<NodeJS.ProcessEnv>): Readonly<SourceGitEnvironment> {
    const redirects = ['GIT_CONFIG', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM',
        'GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
        'GIT_NAMESPACE', 'GIT_SHALLOW_FILE', 'GIT_REPLACE_REF_BASE', 'GIT_EXEC_PATH', 'GIT_PROTOCOL_FROM_USER'];
    if (redirects.some(key => Object.hasOwn(source, key))) throw Error('Source Git configuration/environment redirection is outside this profile');
    if (!source.HOME || !path.isAbsolute(source.HOME) || /[\x00-\x1f\x7f]/u.test(source.HOME)) throw Error('Original operator HOME is required');
    if (Object.hasOwn(source, 'XDG_CONFIG_HOME') && (!source.XDG_CONFIG_HOME || !path.isAbsolute(source.XDG_CONFIG_HOME) ||
        /[\x00-\x1f\x7f]/u.test(source.XDG_CONFIG_HOME)))
        throw Error('Original operator XDG configuration route is unsupported');
    return Object.freeze({ home: source.HOME, ...(Object.hasOwn(source, 'XDG_CONFIG_HOME') ? { xdgConfigHome: source.XDG_CONFIG_HOME! } : {}) });
}

export interface SourceConfigFacts {
    kind: 'source-git-policy-config/v1';
    state: 'observed' | 'unavailable';
    rawSha256: string;
    rawBytes: number;
    origins: string[];
    denyCurrentBranch: string | null;
    unsupported: string[];
}
/** Called inside the existing supervisor BEFORE durable output is written. Raw configuration never enters a journal. */
export function sourceConfigFacts(raw: Buffer, targetPath: string): SourceConfigFacts {
    const facts: SourceConfigFacts = {
        kind: 'source-git-policy-config/v1', state: 'unavailable',
        rawSha256: sha256(raw), rawBytes: raw.length, origins: [], denyCurrentBranch: null, unsupported: []
    };
    try {
        const value = new TextDecoder('utf-8', { fatal: true }).decode(raw);
        if (value && !value.endsWith('\0')) return facts;
        const fields = value ? value.slice(0, -1).split('\0') : [];
        if (fields.length % 3) return facts;
        const unsupported = new Set<string>(), origins = new Set<string>();
        for (let index = 0; index < fields.length; index += 3) {
            const scope = fields[index]!, origin = fields[index + 1]!, record = fields[index + 2]!;
            if (!['system', 'global', 'local', 'worktree', 'command'].includes(scope)) return facts;
            if (origin.startsWith('file:')) origins.add(origin.slice(5));
            else if (scope !== 'command' || origin !== 'command line:') unsupported.add('non-file-configuration');
            const separator = record.indexOf('\n'), key = (separator < 0 ? record : record.slice(0, separator)).toLowerCase();
            const selected = separator < 0 ? '' : record.slice(separator + 1);
            if (key === 'receive.denycurrentbranch')
                facts.denyCurrentBranch = ['true', 'refuse', 'false', 'warn', 'ignore', 'updateinstead'].includes(selected.toLowerCase())
                    ? selected.toLowerCase()
                    : 'unsupported';
            if (key === 'include.path' || /^includeif\..*\.path$/u.test(key)) unsupported.add('included-configuration');
            if ([`remote.${targetPath.toLowerCase()}.url`, `remote.${targetPath.toLowerCase()}.pushurl`,
            `remote.${targetPath.toLowerCase()}.receivepack`, `remote.${targetPath.toLowerCase()}.uploadpack`].includes(key) && selected)
                unsupported.add('literal-target-remote-alias');
            if (/^url\..*\.(?:insteadof|pushinsteadof)$/u.test(key) && selected && targetPath.startsWith(selected)) unsupported.add('local-path-rewrite');
            if ((key === 'extensions.partialclone' || key === 'receive.procreceiverefs' || key === 'uploadpack.packobjectshook' ||
                key === 'core.worktree') && selected)
                unsupported.add('native-route-or-helper');
            if ((/^remote\..*\.promisor$/u.test(key) || key === 'extensions.worktreeconfig') && !['false', 'no', 'off', '0'].includes(selected.toLowerCase()))
                unsupported.add('unsupported-object-or-worktree-profile');
            if (key === 'extensions.refstorage' && selected && selected !== 'files') unsupported.add('unsupported-ref-storage');
        }
        facts.origins = [...origins].sort(); facts.unsupported = [...unsupported].sort(); facts.state = 'observed';
    } catch { /* A fixed unavailable fact, never a private parser/key/value diagnostic. */ }
    return facts;
}

export type SourceGitRoute = Readonly<{ kind: 'available'; environment: Readonly<SourceGitEnvironment> } | { kind: 'unavailable'; reason: 'unsupported-operator-route' }>;
export function captureSourceGitRoute(env: Readonly<NodeJS.ProcessEnv>): SourceGitRoute {
    try { return Object.freeze({ kind: 'available', environment: captureSourceGitEnvironment(env) }); }
    catch { return Object.freeze({ kind: 'unavailable', reason: 'unsupported-operator-route' }); }
}
export function retainSourceGitRoute(route: SourceGitRoute): SourceGitRoute {
    if (route?.kind === 'unavailable' && Object.keys(route).sort().join() === 'kind,reason' && route.reason === 'unsupported-operator-route')
        return Object.freeze({ ...route });
    if (route?.kind !== 'available' || Object.keys(route).sort().join() !== 'environment,kind' || !route.environment ||
        Object.keys(route.environment).some(k => !['home', 'xdgConfigHome'].includes(k)))
        throw Error('Invalid captured source Git route');
    return Object.freeze({
        kind: 'available',
        environment: captureSourceGitEnvironment({
            HOME: route.environment.home, ...(Object.hasOwn(route.environment, 'xdgConfigHome')
                ? { XDG_CONFIG_HOME: route.environment.xdgConfigHome }
                : {})
        })
    });
}
function policyStat(file: string, configurationAncestor = false): Stats | undefined {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (fs.realpathSync(file) !== file || stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) ||
        stat.uid !== process.getuid?.() && stat.uid !== 0 ||
        stat.mode & (stat.isDirectory() && configurationAncestor ? 0o002 : 0o022))
        throw Error('Source Git policy path has unsupported ownership/type/permissions');
    return stat;
}
function policyBytes(file: string, stat: Stats, limit: number): Buffer {
    const fd = fs.openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const opened = fs.fstatSync(fd);
        if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size > limit)
            throw Error('Source Git policy file changed or exceeds profile');
        const bytes = Buffer.alloc(opened.size + 1), count = fs.readSync(fd, bytes, 0, bytes.length, 0);
        const after = fs.fstatSync(fd);
        if (count !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs)
            throw Error('Source Git policy file changed while reading');
        return bytes.subarray(0, count);
    } finally { fs.closeSync(fd); }
}

/** Shared finite metadata observation. Never invokes Git or changes policy. */
export function sourcePolicyFile(file: string, configurationAncestor = false): SourcePolicyFile {
    const stat = policyStat(file, configurationAncestor);
    if (!stat) return { path: file, kind: 'absent' };
    const common = { path: file, device: String(stat.dev), inode: String(stat.ino), ownerUid: stat.uid, mode: stat.mode };
    if (stat.isDirectory()) return { ...common, kind: 'directory', ...(configurationAncestor ? { configurationAncestor: true as const } : {}) };
    return { ...common, kind: 'file', sha256: sha256(policyBytes(file, stat, 16 * 1024 * 1024)) };
}

function metadataLine(file: string, stat: Stats) {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(policyBytes(file, stat, 4096)).replace(/\r?\n$/u, '');
}
function branchPointer(file: string, stat: Stats, objectFormat: SourceBranchTarget['objectFormat']): string | null {
    const value = metadataLine(file, stat);
    if (value.length === (objectFormat === 'sha256' ? 64 : 40) && /^[a-f0-9]+$/u.test(value) && !/^0+$/u.test(value))
        return null;
    const branch = /^ref:[ \t]*(refs\/heads\/[\s\S]+)$/u.exec(value)?.[1];
    if (!branch || !isLiteralGitRefPath(branch))
        throw Error('Source worktree or branch reference is malformed or unsupported');
    return branch;
}

/** The supported files backend stores symbolic refs loose. Packed refs are direct and remain Git's responsibility. */
function looseBranchTarget(common: string, branch: string, format: SourceBranchTarget['objectFormat']): string | null {
    const nativeRoot = fs.realpathSync.native(common), leaf = path.join(common, branch);
    let file = common;
    for (const part of branch.split('/')) {
        file = path.join(file, part);
        const stat = policyStat(file);
        if (!stat) return null;
        if (fs.realpathSync.native(file) !== path.join(nativeRoot, path.relative(common, file)))
            throw Error('Local branch spelling differs from the literal reference');
        if (file === leaf) return branchPointer(file, stat, format);
        if (!stat.isDirectory()) throw Error('Local branch parent is not a directory');
    }
    throw Error('Local branch reference unavailable');
}
export function assertLiteralLocalBranch(common: string, destination: string, format: SourceBranchTarget['objectFormat']): void {
    if (!destination.startsWith('refs/heads/') || !isLiteralGitRefPath(destination))
        throw Error('Destination must be a literal branch');
    if (!policyStat(common)?.isDirectory()) throw Error('Local repository metadata unavailable');
    if (looseBranchTarget(common, destination, format))
        throw Error('A symbolic ref cannot identify a literal local branch destination');
}
export function assertSourceReferences(common: string, destination: string, format: SourceBranchTarget['objectFormat'], creating: boolean): void {
    if (Buffer.byteLength(destination) > 1024) throw Error('Destination must be a bounded literal new branch');
    assertLiteralLocalBranch(common, destination, format);
    if (worktreeUsesBranch(common, destination, format, creating ? 'source-create' : 'source-read'))
        throw Error('Destination is attached to an existing or unborn worktree');
}

const receiverBusy = 'The receiver branch is checked out in a linked worktree or reserved during bisect or rebase. Wait for the owner to release it, then review the same send again.';

/** A bare receiver's own HEAD only names its default branch. Its linked
 * worktrees still reserve the branches that contributors have checked out. */
export function assertReceiverBranch(common: string, destination: string, format: LocalBareTarget['objectFormat']) {
    assertLiteralLocalBranch(common, destination, format);
    if (worktreeUsesBranch(common, destination, format, 'receiver-send')) throw Error(receiverBusy);
}

/** Early owner guidance for the exact registered receiver. Registration and
 * readback stay independent of checkout state. The writer repeats the check. */
export function receiverWorktreeHold(target: LocalBareTarget) {
    const common = target.canonicalPath;
    try {
        const stat = fs.lstatSync(common);
        if (!stat.isDirectory() || String(stat.dev) !== target.device || String(stat.ino) !== target.inode ||
            stat.uid !== target.ownerUid || stat.uid !== process.getuid?.() || stat.mode & 0o022 || fs.realpathSync(common) !== common) return;
    } catch { return; }
    try {
        if (worktreeUsesBranch(common, target.ref, target.objectFormat, 'receiver-send'))
            return { kind: 'busy' as const, message: receiverBusy };
    } catch {
        return { kind: 'unavailable' as const, message: 'Cannot verify linked worktrees. Check the receiver’s worktree metadata before reviewing this send again.' };
    }
}

// A detached HEAD can still reserve the branch Git will return to.
function detachedReservations(root: string) {
    const refs: string[] = [];
    const start = path.join(root, 'BISECT_START'), bisect = policyStat(start);
    if (bisect) refs.push('refs/heads/' + metadataLine(start, bisect));
    for (const name of ['rebase-merge', 'rebase-apply']) {
        const directory = path.join(root, name);
        if (!policyStat(directory)) continue;
        if (name === 'rebase-apply' && policyStat(path.join(directory, 'applying'))) continue; // git am
        const file = path.join(directory, 'head-name'), stat = policyStat(file);
        if (!stat) throw Error('Cannot identify the branch being rebased');
        const ref = metadataLine(file, stat);
        if (ref !== 'detached HEAD') refs.push(ref);
    }
    if (refs.some(ref => !ref.startsWith('refs/heads/') || !isLiteralGitRefPath(ref)))
        throw Error('Unsupported worktree operation branch');
    return refs;
}

function worktreeUsesBranch(common: string, destination: string, format: LocalBareTarget['objectFormat'],
    mode: 'source-create' | 'source-read' | 'receiver-send') {
    const roots = mode === 'receiver-send' ? [] : [common], worktrees = path.join(common, 'worktrees');
    if (policyStat(worktrees)) {
        const entries = fs.opendirSync(worktrees);
        let count = 0;
        try {
            for (let entry; (entry = entries.readSync());) {
                if (++count > 128) throw Error('Git worktree census exceeds profile');
                const directory = path.join(worktrees, entry.name);
                if (!policyStat(directory)?.isDirectory()) throw Error('Git worktree metadata unavailable');
                roots.push(directory);
            }
        } finally { entries.closeSync(); }
    }
    if (!roots.length) return false;
    // An unborn branch has no ref file to compare. Observe case folding on the repository volume without creating a probe.
    const headStat = policyStat(path.join(common, 'HEAD')), folded = fs.lstatSync(path.join(common, 'head'), { throwIfNoEntry: false });
    const insensitive = folded && headStat && folded.dev === headStat.dev && folded.ino === headStat.ino;
    const spelling = (ref: string) => {
        const value = insensitive ? ref.toLowerCase() : ref;
        return insensitive || process.platform === 'darwin' ? value.normalize('NFC') : value;
    };
    const reserved = spelling(destination);
    for (const root of roots) {
        const head = path.join(root, 'HEAD'), stat = root === common ? headStat : policyStat(head);
        if (!stat?.isFile()) throw Error('Git worktree HEAD unavailable');
        const attached = branchPointer(head, stat, format);
        if (mode === 'source-read') continue;
        for (const ref of attached ? [attached] : detachedReservations(root)) {
            const seen = new Set<string>();
            let branch: string | null = ref;
            while (branch) {
                if (spelling(branch) === reserved) return true;
                if (seen.has(branch) || seen.size >= 5) throw Error('Git worktree symbolic reference chain is unresolved');
                seen.add(branch);
                branch = looseBranchTarget(common, branch, format);
            }
        }
    }
    return false;
}

export function assertObservedSourcePolicy(target: SourceBranchTarget): void {
    if (target?.kind !== 'source-new-branch' || target.gitDirectory !== path.join(target.canonicalPath, '.git') ||
        target.commonDirectory !== target.gitDirectory || !Array.isArray(target.identity) || target.identity.length > 4096 ||
        !target.identity.some(f => f.path === target.canonicalPath && f.kind === 'directory') ||
        !target.identity.some(f => f.path === target.gitDirectory && f.kind === 'directory') ||
        jsonSha256(target.identity) !== target.policyFingerprint ||
        !sameJson(target.identity.map(f => sourcePolicyFile(f.path, f.configurationAncestor === true)), target.identity))
        throw Error('Observed source policy metadata changed or unavailable');
}
