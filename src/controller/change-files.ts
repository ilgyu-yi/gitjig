import fs from 'node:fs/promises';
import path from 'node:path';
import { capture, CaptureTerminationUnconfirmed, validateManifest, type Manifest } from './capture.js';
import { requireProjectDirectory, type ProjectDirectory } from '../shared/project-directory.js';
import { entryOrder, pathOrder } from './capture-links.js';
import { privateDirectory, inside } from './ownership.js';
import type { CaptureProfile } from './types.js';
import type { SourceInput } from '../workflow/types.js';
import { SOURCE_DELIVERY_TOTAL_LIMIT } from '../workflow/source-delivery.js';
import { sha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';
export const hash = (value: unknown) => sha256(typeof value === 'string' ? value : JSON.stringify(value));
export function effective(manifest: Manifest) {
    return {
        files: manifest.files.map(f => ({ path: f.path, sha256: f.sha256, executable: f.effectiveMode & 0o111 })),
        directories: manifest.directories.map(d => d.path), ...(manifest.dependencyLinks?.length
            ? { dependencyLinks: manifest.dependencyLinks }
            : {})
    };
}
/** The effective form with every list in capture (byte) order, whatever order the manifest was stored in. */
function canonicalEffective(manifest: Manifest) {
    const value = effective(manifest);
    return {
        ...value, files: [...value.files].sort(entryOrder), directories: [...value.directories].sort(pathOrder),
        ...(value.dependencyLinks ? { dependencyLinks: [...value.dependencyLinks].sort(entryOrder) } : {})
    };
}
/** Two captures of the same tree, even when one was stored in an older locale-dependent order. */
export function sameEffectiveCapture(a: Manifest, b: Manifest) {
    return hash(canonicalEffective(a)) === hash(canonicalEffective(b));
}
export function verifiedVersionManifest(version: { hash: string; data: Record<string, unknown> }): Manifest {
    const manifest = validateManifest(version.data.manifest);
    if (hash(effective(manifest)) !== version.hash)
        throw Error('Selected snapshot manifest identity differs from its recorded version');
    return manifest;
}
/** The full capture payload (manifest.digest) in capture order. */
function canonicalPayload(manifest: Manifest) {
    return {
        entries: manifest.entries, bytes: manifest.bytes, files: [...manifest.files].sort(entryOrder), directories: [...manifest.directories].sort(entryOrder),
        ...(manifest.dependencyLinks ? { dependencyLinks: [...manifest.dependencyLinks].sort(entryOrder) } : {}), normalization: manifest.normalization
    };
}
/** Same capture payload (manifest.digest identity) regardless of stored order. */
export function sameCapturePayload(a: Manifest, b: Manifest) {
    return a.digest === b.digest || hash(canonicalPayload(a)) === hash(canonicalPayload(b));
}
/**
 * A new capture matches a retained version when the effective digests are
 * equal, or when the retained manifest is consistent with its own digest and
 * holds the same entries in another (legacy, locale-dependent) order.
 */
export function matchesRetained(receipt: { digest: string; manifest: Manifest }, retained: { hash: string; manifest?: Manifest | undefined }) {
    if (receipt.digest === retained.hash) return true;
    return !!retained.manifest && hash(effective(retained.manifest)) === retained.hash && sameEffectiveCapture(receipt.manifest, retained.manifest);
}
export async function freeze(source: string, target: string, profile: CaptureProfile, signal?: AbortSignal, directory?: ProjectDirectory) {
    if (directory) requireProjectDirectory(source, directory);
    const created = await privateDirectory(target);
    try {
        const job = capture(source, target, profile, signal, directory);
        const manifest = await job.result;
        if (directory) requireProjectDirectory(source, directory);
        return { manifest, digest: hash(effective(manifest)) };
    } catch (error) {
        // A failed capture can leave up to the capture byte limit of partial copy. Remove it when
        // this call created the target; keep the capture's own error.
        if (created && !(error instanceof CaptureTerminationUnconfirmed)) {
            const current = await fs.lstat(target).catch(() => undefined);
            if (current?.dev === created.dev && current.ino === created.ino)
                await fs.rm(target, { recursive: true, force: true }).catch(() => {});
        }
        throw error;
    }
}
/** `expected` is the retained version: its digest, and its manifest when the stored order may predate byte order. */
export async function materialize(source: string, target: string, profile: CaptureProfile,
    expected: string | { hash: string; manifest?: Manifest | undefined }, signal?: AbortSignal) {
    const receipt = await freeze(source, target, profile, signal);
    if (!matchesRetained(receipt, typeof expected === 'string' ? { hash: expected } : expected))
        throw new Error('materialized effective input mismatch');
    return receipt;
}
export function delta(before: Manifest, after: Manifest) {
    const a = new Map(before.files.map(f => [f.path, f])), b = new Map(after.files.map(f => [f.path, f]));
    const changes: { path: string; before: string | null; after: string | null; beforeExec: number; afterExec: number }[] = [];
    for (const [path, original] of a) {
        const current = b.get(path);
        b.delete(path);
        const beforeExec = original.effectiveMode & 0o111, afterExec = (current?.effectiveMode ?? 0) & 0o111;
        if (original.sha256 !== current?.sha256 || beforeExec !== afterExec)
            changes.push({ path, before: original.sha256, after: current?.sha256 ?? null, beforeExec, afterExec });
    }
    for (const [path, current] of b)
        changes.push({ path, before: null, after: current.sha256, beforeExec: 0, afterExec: current.effectiveMode & 0o111 });
    // Stored deltas use UTF-16 path order. Unchanged paths need no sorting.
    changes.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    const beforeLinks = new Map((before.dependencyLinks ?? []).map(link => [link.path, link.target])),
        afterLinks = new Map((after.dependencyLinks ?? []).map(link => [link.path, link.target]));
    const dependencyLinks = [...new Set([...beforeLinks.keys(), ...afterLinks.keys()])].sort().filter(name => beforeLinks.get(name) !== afterLinks.get(name)).map(name => ({
        path: name,
        before: beforeLinks.get(name) ?? null, after: afterLinks.get(name) ?? null
    }));
    return {
        files: changes, ...(dependencyLinks.length ? { dependencyLinks } : {}),
        directories: { before: before.directories.map(d => d.path), after: after.directories.map(d => d.path) }
    };
}
export async function sources(version: {
    id: string;
    artifact: string;
    hash: string;
    data: {
        manifest: Manifest;
    };
}, side: 'base' | 'candidate', requiredPaths: string[] = [], selectedOnly = false, optionalPackingBytes = 1024 * 1024, prepareReadBound = false): Promise<SourceInput[]> {
    let total = 0, packed = 0;
    const list: SourceInput[] = [];
    // Reserve the finite input for mandatory paths before optional entry seeds.
    const required = new Set(requiredPaths);
    const files = [...version.data.manifest.files].sort((a, b) => Number(required.has(b.path)) - Number(required.has(a.path)));
    for (const file of files) {
        const forced = required.has(file.path);
        if (selectedOnly && !forced)
            continue;
        if (!forced && (/^(\.git|node_modules|dist|build|vendor)(\/|$)/.test(file.path) || !/(\.(ts|tsx|js|jsx|mjs|cjs|json|md|txt|ya?ml|toml|py|go|rs|sh|html|css|c|h|cc|cpp|java|kt|swift)|(^|\/)(Makefile|Dockerfile|LICENSE))$/.test(file.path)))
            continue;
        const actualPath = path.join(version.artifact, file.path), stat = await fs.stat(actualPath);
        const custodyLimit = prepareReadBound ? SOURCE_DELIVERY_TOTAL_LIMIT : 1024 * 1024;
        if (stat.size > 1024 * 1024 || stat.size + total > custodyLimit) {
            if (forced)
                throw new Error('initial review source text exceeds1MiB');
            continue;
        }
        const metadata = { id: `${side}:${file.path}`, version: version.id, side, path: file.path, sha256: file.sha256, exposeInPrompt: true };
        const overhead = jsonByteLength(metadata) * 2 + 128;
        if (!forced && packed + stat.size + overhead > optionalPackingBytes)
            continue;
        const bytes = await fs.readFile(actualPath);
        if (bytes.length > 1024 * 1024 || total + bytes.length > custodyLimit) {
            if (forced)
                throw new Error('initial review source text exceeds1MiB');
            continue;
        }
        if (!forced && packed + bytes.length + overhead > optionalPackingBytes)
            continue;
        if (bytes.includes(0) && !forced)
            continue;
        if (bytes.includes(0))
            throw new Error('binary review source unsupported');
        let content: string;
        try {
            content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        }
        catch {
            // A text-named file in another encoding (for example EUC-KR) is skipped like other non-text seeds.
            if (forced)
                throw new Error('binary review source unsupported');
            continue;
        }
        if (hash(bytes.toString()) !== file.sha256)
            throw new Error('version artifact changed');
        total += bytes.length;
        packed += bytes.length + overhead;
        list.push({ ...metadata, content });
    }
    return list;
}
export function safePath(root: string, relative: string) {
    const target = path.resolve(root, relative);
    if (!relative || path.isAbsolute(relative) || !inside(root, target) || target === root)
        throw new Error('invalid exact remedy path');
    return target;
}
