import { createHash } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Manifest } from './capture.js';
import { verifiedResultDelta } from './change-result.js';
import type { Store } from './store.js';

const fileBytes = 64 * 1024;
const fileLines = 1024;
type CapturedFile = Manifest['files'][number];
export type RetainedChangeFileSide = { kind: 'absent' | 'directory' } | { kind: 'link'; target: string } |
    { kind: 'file'; mode: number; bytes: number };
export interface RetainedChangeFileRequest {
    workId: string;
    baseVersion: string;
    candidateVersion: string;
    path: string;
}
type Content = { kind: 'text'; before: string; after: string } | { kind: 'metadata' | 'binary' | 'limit' };

const sameDirectory = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino && a.uid === b.uid && a.mode === b.mode;
const sameFile = (a: Stats, b: Stats) => sameDirectory(a, b) && a.nlink === b.nlink && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

async function readCapturedFile(home: string, artifact: unknown, file: CapturedFile, signal: AbortSignal) {
    const inputs = path.join(home, 'inputs');
    if (typeof artifact !== 'string' || path.dirname(artifact) !== inputs || path.normalize(artifact) !== artifact)
        throw Error('Retained capture is outside its original input namespace');
    const parents = [home, inputs, artifact], paths = file.path.split('/');
    const filePath = path.join(artifact, file.path);
    for (const part of paths.slice(0, -1)) parents.push(path.join(parents.at(-1)!, part));
    const namespace: { parent: string; stat: Stats }[] = [];
    for (const parent of parents) {
        signal.throwIfAborted();
        const stat = await fs.lstat(parent);
        if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0 || await fs.realpath(parent) !== parent)
            throw Error('Retained capture directory is not canonical private storage');
        namespace.push({ parent, stat });
    }
    const stable = async () => {
        for (const { parent, stat } of namespace) {
            signal.throwIfAborted();
            if (!sameDirectory(stat, await fs.lstat(parent))) throw Error('Retained capture directory changed');
        }
    };
    const original = await fs.lstat(filePath);
    if (!original.isFile() || original.uid !== process.getuid?.() || original.nlink !== 1 || original.size !== file.size ||
        (original.mode & 0o777) !== file.effectiveMode)
        throw Error('Retained capture file does not match its manifest');
    signal.throwIfAborted();
    const fd = await fs.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        if (!sameFile(original, await fd.stat())) throw Error('Retained capture file changed before read');
        await stable();
        const bytes = Buffer.alloc(file.size + 1);
        let count = 0;
        while (count < bytes.length) {
            signal.throwIfAborted();
            const read = await fd.read(bytes, count, bytes.length - count, count);
            if (!read.bytesRead) break;
            count += read.bytesRead;
        }
        const content = bytes.subarray(0, count);
        if (count !== file.size || !sameFile(original, await fd.stat()) || !sameFile(original, await fs.lstat(filePath)) ||
            createHash('sha256').update(content).digest('hex') !== file.sha256)
            throw Error('Retained capture file bytes or identity changed');
        await stable();
        return content;
    } finally { await fd.close(); }
}

function describeSide(manifest: Manifest, relative: string, file?: CapturedFile): RetainedChangeFileSide {
    if (file) return { kind: 'file', mode: file.effectiveMode, bytes: file.size };
    const link = manifest.dependencyLinks?.find(entry => entry.path === relative);
    if (link) return { kind: 'link', target: link.target };
    return { kind: manifest.directories.some(entry => entry.path === relative) ? 'directory' : 'absent' };
}

function textContent(before: Buffer, after: Buffer): Content {
    if (before.includes(0) || after.includes(0)) return { kind: 'binary' };
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let left: string, right: string;
    try { left = decoder.decode(before); right = decoder.decode(after); }
    catch { return { kind: 'binary' }; }
    if ([left, right].some(text => text.split('\n').length - Number(text.endsWith('\n')) > fileLines))
        return { kind: 'limit' };
    return { kind: 'text', before: left, after: right };
}

/** An owner inspection of one changed path in the selected immutable captures. */
export async function readRetainedChangeFile(store: Store, home: string, input: RetainedChangeFileRequest, signal: AbortSignal) {
    const selected = () => {
        signal.throwIfAborted();
        const row = store.one('SELECT base,candidate FROM change_state WHERE work=?', input.workId);
        if (!row || row.base !== input.baseVersion || row.candidate !== input.candidateVersion)
            throw Error('Selected result versions changed');
        const version = (id: string, kind: string) => {
            const record = store.one('SELECT artifact,hash,data FROM change_versions WHERE id=? AND work=? AND kind=?', id, input.workId, kind);
            if (!record) throw Error('Retained result version unavailable');
            return record;
        };
        return { base: version(input.baseVersion, 'base'), candidate: version(input.candidateVersion, 'candidate') };
    };
    const original = selected(), relative = input.path;
    const {before, after, difference} = verifiedResultDelta(
        {hash:original.base.hash,data:JSON.parse(original.base.data)},
        {hash:original.candidate.hash,data:JSON.parse(original.candidate.data)},
    );
    const fileChange = difference.files.find(entry => entry.path === relative);
    if (!fileChange && !difference.dependencyLinks?.some(entry => entry.path === relative) &&
        difference.directories.before.includes(relative) === difference.directories.after.includes(relative))
        throw Error('Path is outside the retained result changes');
    const oldFile = before.files.find(entry => entry.path === relative), newFile = after.files.find(entry => entry.path === relative);
    const left = describeSide(before, relative, oldFile), right = describeSide(after, relative, newFile);
    let content: Content = { kind: 'metadata' };
    if (fileChange && fileChange.before !== fileChange.after &&
        (left.kind === 'file' || left.kind === 'absent') && (right.kind === 'file' || right.kind === 'absent')) {
        if ((oldFile?.size ?? 0) > fileBytes || (newFile?.size ?? 0) > fileBytes) content = { kind: 'limit' };
        else content = textContent(
            oldFile ? await readCapturedFile(home, original.base.artifact, oldFile, signal) : Buffer.alloc(0),
            newFile ? await readCapturedFile(home, original.candidate.artifact, newFile, signal) : Buffer.alloc(0),
        );
    }
    if (!isDeepStrictEqual(original, selected())) throw Error('Retained result version records changed');
    return { before: left, after: right, content };
}
