import fs from 'node:fs/promises';
import { constants, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SourceSaveInputSnapshot } from './effect-types.js';
import { folderCopyCompatibility } from './folder-copy-compatibility.js';
import { inspectSourceCapture, assertSourceCaptureMetadata, sourceCaptureLimits, sourceStat, capturedOutputMode, writeCapturedBytes } from '../effects/source-snapshot-projection.js';
import { jsonSha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';

type FolderCopyRefusalReason = 'path' | 'parent' | 'exists' | 'destination' | 'unsupported' | 'capture-limit' | 'readiness';
export class FolderCopyRefused extends Error {
    constructor(readonly reason: FolderCopyRefusalReason, message: string, options?: ErrorOptions) {
        super(message, options); this.name = 'FolderCopyRefused';
    }
}

export interface FolderCopyReceipt {
    id: string; workId: string; sourceId: string; candidateVersion: string; candidateDigest: string;
    evidenceFingerprint: string; destination: string; rosterDigest: string; files: number; bytes: number;
    state: 'STARTED' | 'COPIED' | 'INCOMPLETE'; detail?: string;
}
interface Host {
    capture(): Promise<SourceSaveInputSnapshot>;
    guardInput(input: SourceSaveInputSnapshot): { assertCurrent(): void; revalidate(): void };
    guard(): void;
    prepareDestination(path: string): Promise<{ assertCurrent(): void; revalidate(): void }>;
    retain(receipt: FolderCopyReceipt): void;
}
const within = (root: string, leaf: string) => leaf === root || leaf.startsWith(root + path.sep);
/**
 * True when an absent destination would be created inside root. The typed spelling is compared first; the
 * on-disk names are then compared so a case or normalization variant of the same directory cannot pass.
 */
export function destinationWithin(root: string, destination: string): boolean {
    if (within(root, destination)) return true;
    const stored = (name: string) => { try { return realpathSync.native(name); } catch { return name; } };
    return within(stored(root), path.join(stored(path.dirname(destination)), path.basename(destination)));
}
/** Historical attribution only; this supplies no current quality or destination-integrity claim. */
export function folderCopyReceipts(value: unknown, workId: string): FolderCopyReceipt[] {
    const required = ['id', 'workId', 'sourceId', 'candidateVersion', 'candidateDigest', 'evidenceFingerprint', 'destination', 'rosterDigest',
        'files', 'bytes', 'state'];
    const identity = (v: unknown) => typeof v === 'string' && v.length > 0 && Buffer.byteLength(v) <= 256 && !/[\x00-\x1f\x7f]/u.test(v);
    const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v);
    const valid = (item: unknown): item is FolderCopyReceipt => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
        const row = item as Record<string, unknown>;
        return required.every(key => Object.hasOwn(row, key)) && Object.keys(row).every(key => required.includes(key) || key === 'detail') &&
            typeof row.id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(row.id) && row.workId === workId && identity(row.workId) &&
            identity(row.sourceId) && identity(row.candidateVersion) && digest(row.candidateDigest) && digest(row.evidenceFingerprint) &&
            digest(row.rosterDigest) &&
            typeof row.destination === 'string' && path.isAbsolute(row.destination) && path.resolve(row.destination) === row.destination &&
            Buffer.byteLength(row.destination) <= 4096 && !/[\x00-\x1f\x7f]/u.test(row.destination) &&
            Number.isSafeInteger(row.files) && Number(row.files) >= 0 && Number(row.files) <= sourceCaptureLimits.maxEntries &&
            Number.isSafeInteger(row.bytes) && Number(row.bytes) >= 0 && Number(row.bytes) <= sourceCaptureLimits.maxBytes &&
            typeof row.state === 'string' && ['STARTED', 'COPIED', 'INCOMPLETE'].includes(row.state) &&
            (row.detail === undefined
                ? row.state !== 'INCOMPLETE'
                : row.state === 'INCOMPLETE' && typeof row.detail === 'string' && Buffer.byteLength(row.detail) <= 6144) &&
            jsonByteLength(row) <= 8192;
    };
    if (!Array.isArray(value) || value.length > 32 || !value.every(valid) || new Set(value.map(row => row.id)).size !== value.length)
        throw Error('Retained folder-copy records unavailable; no completion can be inferred');
    return structuredClone(value);
}
const directoryIdentity = (name: string) => {
    const stat = lstatSync(name, { bigint: true });
    // Match the final capture and project registration, including case on disk.
    if (!stat.isDirectory() || realpathSync.native(name) !== name) throw Error('Copy directory identity unavailable');
    return `${stat.dev}:${stat.ino}:${stat.uid}:${stat.mode}`;
};

/** Owner-local delivery only. No model tool, source overwrite, Git action or success standing. */
export async function prepareReviewedFolderCopy(h: Host, destination: string, signal: AbortSignal) {
    const guard = () => { signal.throwIfAborted(); h.guard(); };
    guard();
    if (typeof destination !== 'string' || !path.isAbsolute(destination) || path.resolve(destination) !== destination ||
        /[\x00-\x1f\x7f]/u.test(destination) || path.dirname(destination) === destination)
        throw new FolderCopyRefused('path', 'Choose one absent folder under an existing canonical absolute parent');
    const destinationGuard = await h.prepareDestination(destination);
    guard(); destinationGuard.assertCurrent();
    const parent = path.dirname(destination);
    let parentIdentity: string;
    try { parentIdentity = directoryIdentity(parent); }
    catch (error) { throw new FolderCopyRefused('parent', 'Destination parent must be an existing canonical directory', { cause: error }); }
    const assertParent = () => {
        guard(); destinationGuard.assertCurrent();
        if (directoryIdentity(parent) !== parentIdentity) throw Error('Destination parent changed');
    };
    const assertAbsent = async () => {
        assertParent();
        try { await fs.lstat(destination); } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') { assertParent(); return; }
            throw error;
        }
        throw new FolderCopyRefused('exists', 'Destination already exists; choose a different new folder');
    };
    await assertAbsent();
    let input: SourceSaveInputSnapshot;
    try { input = await h.capture(); }
    catch (error) {
        guard();
        throw new FolderCopyRefused('readiness', 'Current original source/verification/review evidence is unavailable', { cause: error });
    }
    guard();
    const inputGuard = h.guardInput(input);
    if (destinationWithin(input.projectRoot, destination) || within(destination, input.projectRoot))
        throw new FolderCopyRefused('destination', 'Copy destination must be separate from the original project');
    const manifest = input.candidate.manifest;
    const compatibility = folderCopyCompatibility(manifest, input.candidate.digest);
    if (compatibility === 'unavailable')
        throw new FolderCopyRefused('readiness', 'Nothing was omitted. Complete captured candidate metadata is unavailable');
    if (compatibility === 'capture-limit')
        throw new FolderCopyRefused('capture-limit', 'Complete capture exceeds the folder copy entry or byte limit. Inspect retained files.');
    if (compatibility !== 'supported')
        throw new FolderCopyRefused('unsupported',
            'Folder copy supports complete captured trees without Git administration or dependency links. Nothing was omitted. Use branch-save review for a captured Git project, or inspect the retained files.');
    const capture = await inspectSourceCapture(input.candidate, sourceCaptureLimits.maxEntries, sourceCaptureLimits.maxBytes, signal);
    const current = () => { assertParent(); destinationGuard.revalidate(); inputGuard.assertCurrent(); };
    const full = () => { assertParent(); destinationGuard.revalidate(); inputGuard.revalidate(); assertSourceCaptureMetadata(capture); };
    full();
    const roster = {
        directories: manifest.directories.map(row => row.path).sort(),
        files: [...capture.files.values()].map(({ path, size, sha256, effectiveMode, opaque }) => ({ path, size, sha256, mode: effectiveMode, binary: opaque })).sort((a, b) => a.path.localeCompare(b.path)),
    };
    const receipt: FolderCopyReceipt = {
        id: randomUUID(), workId: input.workId, sourceId: input.sourceId, candidateVersion: input.candidate.versionId,
        candidateDigest: input.candidate.digest, evidenceFingerprint: input.evidence.fingerprint, destination,
        rosterDigest: jsonSha256(roster), files: roster.files.length, bytes: manifest.bytes, state: 'STARTED',
    };
    let attempt: 'ready' | 'checking' | 'admitted' = 'ready';
    return {
        review: structuredClone({ ...receipt, state: 'NOT_STARTED' as const, projectId: input.projectId, originalProject: input.projectRoot, roster }),
        get admitted() { return attempt === 'admitted'; },
        assertCurrent: current,
        async copy(copySignal: AbortSignal, validate: () => void) {
            if (attempt !== 'ready') throw Error('This copy was already attempted; it cannot be replayed');
            const checkOwner = () => {
                copySignal.throwIfAborted();
                if (validate() !== undefined) throw Error('Synchronous copy confirmation check required');
                assertParent();
                copySignal.throwIfAborted();
            };
            const check = () => {
                checkOwner();
                inputGuard.assertCurrent();
            };
            full(); check(); attempt = 'checking'; await assertAbsent(); check(); destinationGuard.revalidate();
            // Retain before the first external mkdir. A crash leaves STARTED, never inferred COPIED.
            h.retain(receipt);
            attempt = 'admitted';
            const directories = new Map<string, string>();
            let created = false;
            // Read-only probes still check cancellation, ownership and every created directory.
            // Recheck quality after the read, immediately before each destination effect.
            const namespace = (leaf = destination, purpose: 'effect' | 'inspect' = 'effect') => {
                if (purpose === 'inspect') checkOwner();
                else check();
                for (let name = leaf; within(destination, name); name = path.dirname(name)) {
                    const identity = directories.get(name);
                    if (identity && directoryIdentity(name) !== identity) throw Error('Created copy directory changed');
                    if (name === destination) break;
                }
            };
            try {
                check(); destinationGuard.revalidate(); await fs.mkdir(destination, { mode: 0o700 }); created = true;
                check(); destinationGuard.revalidate(); directories.set(destination, directoryIdentity(destination));
                for (const relative of [...roster.directories].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))) {
                    const target = path.join(destination, relative); namespace(path.dirname(target));
                    await fs.mkdir(target, { mode: 0o700 }); namespace(path.dirname(target), 'inspect'); directories.set(target, directoryIdentity(target));
                }
                // One bounded transfer buffer per copy. Revalidate each write even on short reads.
                const transferSignal = AbortSignal.any([signal, copySignal]);
                const buffer = Buffer.alloc(Math.min(512 * 1024, Math.max(1, manifest.bytes)));
                for (const file of capture.files.values()) {
                    const target = path.join(destination, file.path), directory = path.dirname(target);
                    namespace(directory, 'inspect');
                    const source = await fs.open(path.join(capture.input.root, file.path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
                    let output: Awaited<ReturnType<typeof fs.open>> | undefined;
                    try {
                        namespace(directory, 'inspect');
                        if (sourceStat(await source.stat()) !== file.identity) throw Error('Original captured file changed');
                        namespace(directory);
                        output = await fs.open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
                        namespace(directory, 'inspect');
                        await writeCapturedBytes({
                            capture, file, source, output, destination: target, signal: transferSignal, buffer,
                            beforeWrite: () => namespace(directory)
                        });
                        namespace(directory);
                        if (capturedOutputMode(output.fd, target, file.size) !== file.effectiveMode) {
                            await output.chmod(file.effectiveMode);
                            namespace(directory);
                            if (capturedOutputMode(output.fd, target, file.size) !== file.effectiveMode) throw Error('Copied file mode differs');
                        }
                        await output.sync();
                        namespace(directory, 'inspect');
                        if (capturedOutputMode(output.fd, target, file.size) !== file.effectiveMode) throw Error('Copied file mode differs');
                    } finally { try { await output?.close(); } finally { await source.close(); } }
                }
                namespace();
                // Full destination census and hashes, including unexpected files, before success.
                const copied = await inspectSourceCapture({ ...input.candidate, root: destination }, sourceCaptureLimits.maxEntries,
                    sourceCaptureLimits.maxBytes, copySignal);
                namespace(); full(); assertSourceCaptureMetadata(copied);
                const complete: FolderCopyReceipt = { ...receipt, state: 'COPIED' }; h.retain(complete);
                return structuredClone(complete);
            } catch (error) {
                const partial: FolderCopyReceipt = {
                    ...receipt, state: 'INCOMPLETE', detail: (created
                        ? 'Folder may contain partial files. '
                        : 'Folder creation was not confirmed. ') + String(error).slice(0, 1500)
                };
                try { h.retain(partial); } catch (retentionError) {
                    throw new AggregateError([error, retentionError], `Copy completion unknown; inspect retained destination ${destination}`);
                }
                throw new Error(`Copy did not complete. Inspect retained destination ${destination}. No automatic retry. ${partial.detail}`, { cause: error });
            }
        },
    };
}
