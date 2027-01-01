import fsSync, { constants, type Stats } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { createHash, type Hash } from 'node:crypto';
import { validateManifest } from '../controller/capture.js';
import { effective } from '../controller/change-files.js';
import { validateDependencyLinks } from '../controller/capture-links.js';
import type { CapturedTree, ObjectFormat, SourceBasisEntry, SourceSnapshotBlob, SourceWholeFileAddition } from './types.js';
import { jsonSha256 } from '../shared/digest.js';

export const sourceCaptureLimits = Object.freeze({ maxEntries: 100000, maxBytes: 512 * 1024 * 1024 });
export const sourceStat = (s: Stats) => JSON.stringify([s.dev, s.ino, s.uid, s.nlink, s.mode, s.size, s.mtimeMs, s.ctimeMs]);
export const administration = (name: string) => name === '.git' || name.startsWith('.git/');
interface SourceCaptureFile {
    path: string; sha256: string; size: number; effectiveMode: number; opaque: boolean; identity: string;
}
export interface SourceCapture {
    input: CapturedTree;
    files: Map<string, SourceCaptureFile>;
    identities: Map<string, string>;
}
function owned(stat: Stats) {
    if (stat.uid !== process.getuid?.() || stat.isSymbolicLink() || stat.mode & 0o022)
        throw Error('Source capture ownership/type changed');
}
/** Strict original full capture validation, independently of product selection. */
export async function inspectSourceCapture(input: CapturedTree, maxEntries: number, maxBytes: number, signal: AbortSignal): Promise<SourceCapture> {
    validateManifest(input.manifest);
    if (jsonSha256(effective(input.manifest)) !== input.digest || input.manifest.entries > maxEntries || input.manifest.bytes > maxBytes)
        throw Error('Source capture effective identity/limit differs');
    if (!path.isAbsolute(input.root) || await fs.realpath(input.root) !== input.root) throw Error('Canonical source capture required');
    const identities = new Map<string, string>(), files = new Map<string, SourceCaptureFile>();
    const expectedFiles = new Map(input.manifest.files.map(f => [f.path, f]));
    const expectedDirs = new Set(input.manifest.directories.map(d => d.path));
    const links = new Map((input.manifest.dependencyLinks ?? []).map(l => [l.path, l.target]));
    const buffer = Buffer.alloc(64 * 1024);
    const walk = async (relative: string) => {
        signal.throwIfAborted();
        const directory = path.join(input.root, relative), stat = await fs.lstat(directory);
        owned(stat);
        if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700) throw Error('Captured directory type/mode differs');
        const directoryIdentity = sourceStat(stat);
        identities.set(relative, directoryIdentity);
        const iterator = await fs.opendir(directory);
        for await (const entry of iterator) {
            signal.throwIfAborted();
            const name = entry.name;
            const rel = relative ? `${relative}/${name}` : name, file = path.join(input.root, rel);
            const current = expectedDirs.has(rel) ? undefined : await fs.lstat(file);
            if (current === undefined) {
                await walk(rel);
            } else if (links.has(rel)) {
                if (!current.isSymbolicLink() || current.uid !== process.getuid?.() || await fs.readlink(file) !== links.get(rel))
                    throw Error('Captured dependency link differs');
                identities.set(rel, sourceStat(current));
            } else {
                const expected = expectedFiles.get(rel);
                owned(current);
                if (!expected || !current.isFile() || current.nlink !== 1 || (current.mode & 0o777) !== expected.effectiveMode)
                    throw Error('Captured file type/mode differs');
                const identity = sourceStat(current);
                const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
                const hash = createHash('sha256'), decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
                let size = 0, opaque = false;
                try {
                    if (sourceStat(await handle.stat()) !== identity) throw Error('Captured file identity differs');
                    while (true) {
                        signal.throwIfAborted();
                        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
                        if (!bytesRead) break;
                        size += bytesRead;
                        if (size > expected.size || size > maxBytes) throw Error('Captured file grew beyond original bound');
                        const chunk = buffer.subarray(0, bytesRead);
                        hash.update(chunk);
                        if (chunk.includes(0)) opaque = true;
                        if (!opaque) try { decoder.decode(chunk, { stream: true }); } catch { opaque = true; }
                    }
                    if (!opaque) try { decoder.decode(); } catch { opaque = true; }
                    if (sourceStat(await handle.stat()) !== identity || sourceStat(await fs.lstat(file)) !== identity ||
                        size !== expected.size || hash.digest('hex') !== expected.sha256) throw Error('Captured file bytes/identity changed');
                } finally { await handle.close(); }
                identities.set(rel, identity);
                files.set(rel, { ...expected, opaque, identity });
            }
            if (identities.size - 1 > maxEntries) throw Error('Source capture census exceeds bound');
        }
        if (sourceStat(await fs.lstat(directory)) !== directoryIdentity) throw Error('Captured directory changed during inspection');
    };
    await walk('');
    if (identities.size !== input.manifest.entries + 1 || files.size !== expectedFiles.size || [...expectedDirs, ...links.keys()].some(p => !identities.has(p)))
        throw Error('Source capture census incomplete');
    validateDependencyLinks(input.manifest.dependencyLinks ?? [], input.manifest.files, input.manifest.directories);
    return { input, files, identities };
}
export async function assertSourceCapture(capture: SourceCapture, signal: AbortSignal) {
    for (const [relative, identity] of capture.identities) {
        signal.throwIfAborted();
        if (sourceStat(await fs.lstat(path.join(capture.input.root, relative))) !== identity) throw Error('Original source capture changed');
    }
}
/** Final synchronous metadata correspondence after a host callback; bytes were already fully verified. */
export function assertSourceCaptureMetadata(capture: SourceCapture): void {
    for (const [relative, identity] of capture.identities)
        if (sourceStat(fsSync.lstatSync(path.join(capture.input.root, relative))) !== identity) throw Error('Original source capture changed before retention');
}
/** Check the opened file and the approved name together, without yielding before the next effect. */
export function capturedOutputMode(fd: number, target: string, bytes: number): number {
    const opened = fsSync.fstatSync(fd, { bigint: true }), named = fsSync.lstatSync(target, { bigint: true });
    if (!opened.isFile() || !named.isFile() || opened.dev !== named.dev || opened.ino !== named.ino ||
        opened.uid !== BigInt(process.getuid?.() ?? -1) || opened.uid !== named.uid || opened.nlink !== 1n || named.nlink !== 1n ||
        opened.size !== BigInt(bytes) || named.size !== opened.size || opened.mode !== named.mode || (opened.mode & 0o7077n) !== 0n ||
        opened.mtimeNs !== named.mtimeNs || opened.ctimeNs !== named.ctimeNs)
        throw Error('Copy output no longer matches the owned destination');
    return Number(opened.mode & 0o777n);
}

/** Both folder delivery and private Git preparation transfer the same verified capture.
 * The caller supplies the destination-specific synchronous guard for each actual write. */
export async function writeCapturedBytes(input: {
    capture: SourceCapture; file: SourceCaptureFile; source: FileHandle; output: FileHandle; destination: string;
    signal: AbortSignal; buffer: Buffer; beforeWrite(): void; blobHash?: Hash;
}) {
    const { capture, file, source, output, destination, signal, buffer } = input;
    const name = path.join(capture.input.root, file.path), hash = createHash('sha256');
    const assertOriginal = () => {
        if (sourceStat(fsSync.fstatSync(source.fd)) !== file.identity || sourceStat(fsSync.lstatSync(name)) !== file.identity)
            throw Error('Original selected file changed');
    };
    let size = 0;
    while (true) {
        signal.throwIfAborted();
        const { bytesRead } = await source.read(buffer, 0, buffer.length, null);
        if (!bytesRead) break;
        if (size + bytesRead > file.size) throw Error('Original selected file grew');
        const chunk = buffer.subarray(0, bytesRead);
        hash.update(chunk);
        input.blobHash?.update(chunk);
        for (let offset = 0; offset < bytesRead;) {
            input.beforeWrite();
            signal.throwIfAborted();
            assertOriginal();
            capturedOutputMode(output.fd, destination, size);
            const { bytesWritten } = await output.write(buffer, offset, bytesRead - offset, null);
            if (!bytesWritten) throw Error('Copy output write made no progress');
            offset += bytesWritten;
            size += bytesWritten;
        }
    }
    assertOriginal();
    if (size !== file.size || hash.digest('hex') !== file.sha256)
        throw Error('Original selected file bytes changed');
}

/** Copy only original bytes into a newly owned spool FD; no caller path reaches Git. */
export async function copySourceBlob(capture: SourceCapture, file: SourceCaptureFile, destination: string, signal: AbortSignal,
    assertDestination: () => void, buffer: Buffer, format: ObjectFormat) {
    const name = path.join(capture.input.root, file.path), source = await fs.open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let output: Awaited<ReturnType<typeof fs.open>> | undefined, complete = false, failed = false, failure: unknown;
    try {
        if (sourceStat(await source.stat()) !== file.identity) throw Error('Original selected file changed');
        assertDestination();
        signal.throwIfAborted();
        output = await fs.open(destination, 'wx', 0o600);
        assertDestination();
        signal.throwIfAborted();
        capturedOutputMode(output.fd, destination, 0);
        await output.chmod(0o600);
        // Compute the expected Git identity from the selected bytes, independently of the private file Git reads.
        const blobHash = createHash(format).update(`blob ${file.size}\0`);
        await writeCapturedBytes({ capture, file, source, output, destination, signal, buffer, beforeWrite: assertDestination, blobHash });
        // Git reads the closed temporary file in this invocation. Restart
        // recovery joins the original command and never replays its spool.
        assertDestination();
        signal.throwIfAborted();
        if (capturedOutputMode(output.fd, destination, file.size) !== 0o600) throw Error('Owned spool file differs');
        complete = true;
        return { identity: sourceStat(fsSync.fstatSync(output.fd)), expectedId: blobHash.digest('hex') };
    } catch (error) { failed = true; failure = error; throw error; } finally {
        try {
            if (output) {
                let residue: Stats | undefined;
                try {
                    if (!complete) residue = await output.stat();
                } finally { await output.close(); }
                if (residue) {
                    assertDestination();
                    const current = fsSync.lstatSync(destination);
                    if (current.nlink !== 1 || sourceStat(current) !== sourceStat(residue)) throw Error('Failed spool residue identity changed');
                    await fs.unlink(destination);
                }
            }
        } catch (cleanupError) {
            throw new AggregateError(failed ? [failure, cleanupError] : [cleanupError],
                'Owned spool file cleanup failed; ' + (failed ? 'original: ' + String(failure).slice(0, 2048) + '; ' : '') +
                'inert residue: ' + String(cleanupError).slice(0, 2048));
        } finally { await source.close(); }
    }
}
export function parseSourceOids(bytes: Buffer, count: number, format: ObjectFormat): string[] {
    const output = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const rows = output.endsWith('\n') ? output.slice(0, -1).split('\n') : [];
    const pattern = format === 'sha1' ? /^[a-f0-9]{40}$/u : /^[a-f0-9]{64}$/u;
    if (rows.length !== count || rows.some(row => !pattern.test(row))) throw Error('Incomplete or malformed ordered native object response');
    return rows;
}
export function sourcePathAncestors(paths: Iterable<string>): Set<string> {
    const ancestors = new Set<string>();
    for (const name of paths) {
        for (let slash = name.lastIndexOf('/'); slash > 0; slash = name.lastIndexOf('/', slash - 1)) {
            const parent = name.slice(0, slash);
            if (ancestors.has(parent)) break;
            ancestors.add(parent);
        }
    }
    return ancestors;
}

/** All-tree listing detects unsupported empty subtrees and records populated directories. */
export function parseSourceTree(bytes: Buffer, format: ObjectFormat, maxEntries: number) {
    if (bytes.length && bytes.at(-1) !== 0) throw Error('Source tree listing truncated');
    const rows = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).split('\0').slice(0, -1);
    const leaves: SourceBasisEntry[] = [], directories: string[] = [], seen = new Set<string>();
    for (const row of rows) {
        const match = /^(040000|100644|100755|120000|160000) (tree|blob|commit) ([a-f0-9]+) +([0-9]+|-)\t([\s\S]+)$/u.exec(row);
        if (!match || seen.size >= maxEntries) throw Error('Unsupported source tree metadata/limit');
        const [, mode, type, oid, length, name] = match;
        const valid = format === 'sha1' ? /^[a-f0-9]{40}$/u : /^[a-f0-9]{64}$/u;
        if (!valid.test(oid!) || !name || Buffer.byteLength(name) > 4096 || name.includes('\\') ||
            name.split('/').some(p => !p || p === '.' || p === '..') || seen.has(name))
            throw Error('Unsafe/duplicate source tree path');
        seen.add(name);
        if (mode === '040000') {
            if (type !== 'tree' || length !== '-') throw Error('Source directory metadata differs');
            directories.push(name);
        } else {
            const size = length === '-' ? null : Number(length);
            if (mode === '160000' ? type !== 'commit' || size !== null : type !== 'blob' || size === null || !Number.isSafeInteger(size) || size < 0)
                throw Error('Source leaf type/size differs');
            leaves.push({ path: name, mode: mode as SourceBasisEntry['mode'], type: type as SourceBasisEntry['type'], objectId: oid!, size });
        }
    }
    const populated = sourcePathAncestors(leaves.map(leaf => leaf.path));
    if (directories.some(dir => !populated.has(dir))) throw Error('Explicit empty source subtree unsupported');
    return { leaves, populated };
}

/** Full retained-C namespace relation. It never repairs or materializes a changed view. */
export function sourceContextRelation(candidate: CapturedTree, product: ReadonlySet<string>, projected: readonly SourceBasisEntry[],
    candidateOids: ReadonlyMap<string, string>) {
    const files = new Map(candidate.manifest.files.map(f => [f.path, f]));
    const dirs = new Set(candidate.manifest.directories.map(d => d.path));
    const links = new Set((candidate.manifest.dependencyLinks ?? []).map(l => l.path));
    const h = new Map(projected.map(f => [f.path, f]));
    const differences: { path: string; reason: string }[] = [];
    let conflict = false;
    for (const entry of projected) {
        if (!product.has(entry.path)) throw Error('Projected leaf outside exact product domain');
        const parents = entry.path.split('/').slice(0, -1);
        let prefix = '';
        for (const part of parents) {
            prefix = prefix ? `${prefix}/${part}` : part;
            if (files.has(prefix) || links.has(prefix)) {
                conflict = true; differences.push({ path: prefix, reason: 'Product parent collides with retained C leaf' });
            } else if (!dirs.has(prefix)) differences.push({ path: prefix, reason: 'Product requires directory absent from C' });
        }
        if (dirs.has(entry.path) || links.has(entry.path)) {
            conflict = true; differences.push({ path: entry.path, reason: 'Product leaf collides with retained C directory/link' });
        }
        const c = files.get(entry.path);
        if (!c || candidateOids.get(entry.path) !== entry.objectId || c.size !== entry.size || !!(c.effectiveMode & 0o111) !== (entry.mode === '100755'))
            differences.push({ path: entry.path, reason: !c ? 'Basis product absent from C' : 'Product bytes or Git executable bit differ from C' });
    }
    for (const name of product) if (files.has(name) && !h.has(name)) differences.push({ path: name, reason: 'Product removes C file' });
    // In the identical case the entire effective D namespace is exactly C, so
    // its original complete graph is the prospective graph, not a partial list.
    if (!differences.length) validateDependencyLinks(candidate.manifest.dependencyLinks ?? [], candidate.manifest.files, candidate.manifest.directories);
    return { kind: conflict ? 'structural-conflict' as const : differences.length ? 'nonidentity' as const : 'identical' as const, differences };
}

/** Publication baseline is not the original capture: absent K paths are new Git files. */
export function sourcePublicationBaseline(product: ReadonlySet<string>, tracked: ReadonlySet<string>, blobs: readonly SourceSnapshotBlob[]) {
    const base = new Map(blobs.filter(blob => blob.side === 'base').map(blob => [blob.path, blob]));
    const candidate = new Map(blobs.filter(blob => blob.side === 'candidate').map(blob => [blob.path, blob]));
    const omittedBasePaths = new Set([...product].filter(name => !tracked.has(name)).sort());
    const wholeFileAdditions: SourceWholeFileAddition[] = [];
    for (const name of omittedBasePaths) {
        const after = candidate.get(name), before = base.get(name);
        if (after) wholeFileAdditions.push({
            path: name, capturedBasePresent: !!before,
            baseBlob: before?.objectId ?? null, baseSha256: before?.sha256 ?? null,
            candidateBlob: after.objectId, candidateSha256: after.sha256, size: after.size, effectiveMode: after.effectiveMode
        });
    }
    return { omittedBasePaths, wholeFileAdditions };
}
