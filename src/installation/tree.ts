import fs from 'node:fs/promises';
import localFs, { constants, type BigIntStats } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
export type Asset = {
    path: string;
    kind: 'directory';
    mode: number;
} | {
    path: string;
    kind: 'file';
    mode: number;
    bytes: number;
    sha256: string;
} | {
    path: string;
    kind: 'symlink';
    mode: number;
    target: string;
};
const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const inside = (root: string, file: string) => file === root || file.startsWith(root + path.sep);
function name(value: string) {
    if (!value || value === '.' || value === '..' || value.normalize('NFC') !== value || /[\x00-\x1f\x7f\\]/u.test(value))
        throw Error('Unsupported installation asset name');
}
export function sameAsset(before: BigIntStats, after: BigIntStats) {
    return sameEntry(before, after) && before.mode === after.mode && before.nlink === after.nlink && before.size === after.size &&
        before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}
const assetSliceMs = 16;
// Keep local descriptor operations together, yielding during both large files and flat directories.
export class AssetReader {
    private readonly buffer = Buffer.alloc(128 * 1024);
    private nextYield = performance.now() + assetSliceMs;

    async yieldIfDue() {
        if (performance.now() < this.nextYield) return;
        await setImmediate();
        this.nextYield = performance.now() + assetSliceMs;
    }

    async digest(file: string, stat: BigIntStats, output?: number) {
        const fd = localFs.openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
            const opened = localFs.fstatSync(fd, { bigint: true });
            if (!sameAsset(stat, opened))
                throw Error('Installation asset changed during inventory');
            const digest = createHash('sha256'), size = Number(stat.size);
            let read = 0;
            while (read <= size) {
                const length = Math.min(this.buffer.length, size + 1 - read);
                const bytesRead = localFs.readSync(fd, this.buffer, 0, length, read);
                if (!bytesRead) break;
                read += bytesRead;
                if (read > size) break;
                const chunk = this.buffer.subarray(0, bytesRead);
                digest.update(chunk);
                if (output !== undefined) {
                    let offset = 0;
                    while (offset < chunk.length) {
                        const n = localFs.writeSync(output, chunk, offset, chunk.length - offset);
                        if (!n) throw Error('Staged installation write made no progress');
                        offset += n;
                    }
                }
                await this.yieldIfDue();
            }
            if (read !== size || !sameAsset(opened, localFs.fstatSync(fd, { bigint: true })) ||
                !sameAsset(opened, localFs.lstatSync(file, { bigint: true })))
                throw Error('Installation asset changed during read');
            return digest.digest('hex');
        } finally {
            localFs.closeSync(fd);
        }
    }
}
/** Bounded full-tree inventory, independent of git tracking. Symlinks must resolve within this tree. */
export async function inventoryTree(root: string, { exclusive = false } = {}): Promise<Asset[]> {
    if (!path.isAbsolute(root) || await fs.realpath(root) !== root)
        throw Error('Canonical asset root required');
    const owner = exclusive ? BigInt(process.getuid?.() ?? -1) : undefined;
    const assets: Asset[] = [];
    const reader = new AssetReader();
    let bytes = 0;
    async function walk(directory: string) {
        const names = (await fs.readdir(directory)).sort();
        const folded = new Set<string>();
        for (const leaf of names) {
            await reader.yieldIfDue();
            name(leaf);
            const key = leaf.toLowerCase();
            if (folded.has(key))
                throw Error('Case-colliding installation asset');
            folded.add(key);
            if (assets.length >= 100000)
                throw Error('Installation asset count limit exceeded');
            const file = path.join(directory, leaf),
                relative = path.relative(root, file).split(path.sep).join('/'),
                stat = localFs.lstatSync(file, { bigint: true }),
                mode = Number(stat.mode & 0o777n);
            if (owner !== undefined && (stat.uid !== owner || !stat.isDirectory() && stat.nlink !== 1n))
                throw Error('Installed asset is not exclusively owned: ' + file);
            if (stat.isSymbolicLink()) {
                const target = await fs.readlink(file);
                if (path.isAbsolute(target) || !inside(root, path.resolve(directory, target)) || !inside(root, await fs.realpath(file)))
                    throw Error('Installation symlink escapes owned tree');
                assets.push({ path: relative, kind: 'symlink', mode, target });
            }
            else if (stat.isDirectory()) {
                assets.push({ path: relative, kind: 'directory', mode });
                await walk(file);
            }
            else if (stat.isFile()) {
                const size = Number(stat.size);
                if (size > 256 * 1024 * 1024)
                    throw Error('Installation single-asset byte limit exceeded');
                bytes += size;
                if (bytes > 1024 * 1024 * 1024)
                    throw Error('Installation asset byte limit exceeded');
                assets.push({ path: relative, kind: 'file', mode, bytes: size, sha256: await reader.digest(file, stat) });
            }
            else
                throw Error('Unsupported installation asset type');
        }
    }
    await walk(root);
    return assets;
}
export const assetIdentity = (assets: readonly Asset[]) => hash(JSON.stringify(assets));

export function matchesAssetInventory(actual: readonly Asset[], expected: readonly Asset[], identity: string): boolean {
    const encoded = JSON.stringify(actual);
    return hash(encoded) === identity && encoded === JSON.stringify(expected);
}
type CreatedAsset = { file: string; stat: BigIntStats };

function recordCreated(created: CreatedAsset[], file: string, kind: Asset['kind'], stat: BigIntStats) {
    const expected = kind === 'directory' ? stat.isDirectory() : kind === 'file' ? stat.isFile() : stat.isSymbolicLink();
    if (!expected || stat.uid !== BigInt(process.getuid?.() ?? -1) ||
        !stat.isSymbolicLink() && (stat.mode & 0o077n) !== 0n || stat.isFile() && stat.nlink !== 1n)
        throw Error('Unable to verify created installation entry: ' + file);
    const asset = { file, stat };
    created.push(asset);
    return asset;
}

function assertCreatedAsset(asset: CreatedAsset, actual: BigIntStats) {
    const { stat } = asset;
    if (!sameEntry(stat, actual) ||
        !actual.isSymbolicLink() && (actual.mode & 0o077n) !== 0n || actual.isFile() && actual.nlink !== 1n)
        throw Error('Staged installation entry changed: ' + asset.file);
}
function sameEntry(expected: BigIntStats, actual: BigIntStats) {
    return expected.dev === actual.dev && expected.ino === actual.ino && expected.uid === actual.uid &&
        (expected.mode & 0o170000n) === (actual.mode & 0o170000n);
}

/** Restore write access only on known directories. A foreign child prevents rmdir. */
async function rollbackCopy(created: readonly CreatedAsset[], anchor: CreatedAsset) {
    const directories = new Map(created.filter(asset => asset.stat.isDirectory()).map(asset => [asset.file, asset]));
    async function assertParents(file: string) {
        let parent = path.dirname(file);
        if (await fs.realpath(parent) !== parent || !sameEntry(anchor.stat, await fs.lstat(anchor.file, { bigint: true })))
            throw Error('Staged installation parent changed during cleanup: ' + parent);
        while (parent !== anchor.file) {
            const owned = directories.get(parent);
            if (!owned) throw Error('Unverified staged installation parent: ' + parent);
            assertCreatedAsset(owned, await fs.lstat(parent, { bigint: true }));
            parent = path.dirname(parent);
        }
    }
    for (const asset of created) {
        if (!asset.stat.isDirectory()) continue;
        await assertParents(asset.file);
        const directory = await fs.open(asset.file, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
        try {
            assertCreatedAsset(asset, await directory.stat({ bigint: true }));
            await directory.chmod(0o700);
        } finally {
            await directory.close();
        }
    }
    for (const asset of [...created].reverse()) {
        await assertParents(asset.file);
        assertCreatedAsset(asset, await fs.lstat(asset.file, { bigint: true }));
        if (asset.stat.isDirectory()) await fs.rmdir(asset.file);
        else await fs.unlink(asset.file);
    }
}
/** Copy into a fresh owned tree and optionally promote it under the same parent. */
export async function copyAssetTree(source: string, destination: string, promotion?: {
    destination: string;
    expectedIdentity: string;
}): Promise<Asset[]> {
    const parent = path.dirname(destination);
    if (promotion && (path.resolve(promotion.destination) !== promotion.destination || path.dirname(promotion.destination) !== parent ||
        promotion.destination === destination))
        throw Error('Installation promotion requires a distinct destination under the staging parent');
    const original = await inventoryTree(source);
    if (promotion && assetIdentity(original) !== promotion.expectedIdentity)
        throw Error('Bundle assets changed before copying. Review the bundle and retry staging.');
    const anchor = { file: parent, stat: await fs.lstat(parent, { bigint: true }) };
    if (!anchor.stat.isDirectory() || await fs.realpath(parent) !== parent)
        throw Error('Canonical installation destination parent required');
    await fs.mkdir(destination, { mode: 0o700 });
    const created: CreatedAsset[] = [];
    try {
        const stage = await fs.lstat(destination, { bigint: true });
        recordCreated(created, destination, 'directory', stage);
        const copied = await copyInventoriedAssets(source, destination, original, created);
        if (promotion) {
            if (assetIdentity(copied) !== promotion.expectedIdentity)
                throw Error('Copied bundle assets differ from the verified manifest. Review the bundle and retry staging.');
            try {
                await fs.lstat(promotion.destination);
                throw Error('Installation promotion destination already exists: ' + promotion.destination);
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            }
            if (!sameEntry(anchor.stat, await fs.lstat(parent, { bigint: true })) ||
                !sameEntry(stage, await fs.lstat(destination, { bigint: true })))
                throw Error('Owned installation stage changed before promotion');
            await fs.rename(destination, promotion.destination);
        }
        return copied;
    } catch (error) {
        if (!created.length) throw error;
        try {
            await rollbackCopy(created, anchor);
        } catch (cleanup) {
            throw new AggregateError([error, cleanup],
                'Unable to copy installation assets and clean the unfinished stage. ' + String(error) + ' · ' + String(cleanup), { cause: error });
        }
        throw error;
    }
}

async function copyInventoriedAssets(source: string, destination: string, original: readonly Asset[], created: CreatedAsset[]): Promise<Asset[]> {
    const reader = new AssetReader();
    for (const asset of original) {
        await reader.yieldIfDue();
        const from = path.join(source, asset.path), to = path.join(destination, asset.path);
        if (asset.kind === 'directory') {
            await fs.mkdir(to, { mode: 0o700 });
            recordCreated(created, to, asset.kind, await fs.lstat(to, { bigint: true }));
        }
        else if (asset.kind === 'symlink') {
            await fs.symlink(asset.target, to);
            const link = await fs.lstat(to, { bigint: true });
            recordCreated(created, to, asset.kind, link);
            // On filesystems with mutable symlink modes, creation inherits the caller's umask.
            if ((link.mode & 0o777n) !== BigInt(asset.mode)) {
                await fs.lchmod(to, asset.mode);
                if (!sameEntry(link, await fs.lstat(to, { bigint: true })))
                    throw Error('Staged installation symlink changed while restoring mode: ' + to);
            }
        }
        else {
            const stat = localFs.lstatSync(from, { bigint: true });
            if (!stat.isFile() || stat.size !== BigInt(asset.bytes) || Number(stat.mode & 0o777n) !== asset.mode)
                throw Error('Installation source changed type, mode or size during copy');
            // A partial file stays private and non-executable until its complete digest agrees.
            const output = localFs.openSync(to, 'wx', 0o400);
            try {
                const entry = recordCreated(created, to, asset.kind, localFs.fstatSync(output, { bigint: true }));
                if (await reader.digest(from, stat, output) !== asset.sha256)
                    throw Error('Installation source changed during copy');
                assertCreatedAsset(entry, localFs.fstatSync(output, { bigint: true }));
                assertCreatedAsset(entry, localFs.lstatSync(to, { bigint: true }));
                if (asset.mode & 0o111)
                    localFs.fchmodSync(output, 0o500);
            } finally {
                localFs.closeSync(output);
            }
        }
    }
    // Directories stay writable until every child has been created.
    for (const asset of [...original].reverse())
        if (asset.kind === 'directory')
            await fs.chmod(path.join(destination, asset.path), 0o500);
    await fs.chmod(destination, 0o500);
    const copied = await inventoryTree(destination);
    for (let i = 0; i < original.length; i++) {
        const a = original[i]!, b = copied[i]!;
        if (a.path !== b.path || a.kind !== b.kind || (a.kind === 'file' && (b.kind !== 'file' || a.sha256 !== b.sha256 || a.bytes !== b.bytes)) ||
            (a.kind === 'symlink' && (b.kind !== 'symlink' || a.target !== b.target || a.mode !== b.mode)))
            throw Error('Copied installation assets differ');
    }
    if (copied.length !== original.length)
        throw Error('Copied installation inventory differs');
    return copied;
}
