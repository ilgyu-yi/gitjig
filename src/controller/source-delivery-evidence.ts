import fs from 'node:fs/promises';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { SOURCE_DELIVERY_FILE_LIMIT, type SourceDeliveryManifest } from '../workflow/source-delivery.js';
import { sha256, jsonSha256 } from '../shared/digest.js';

const fingerprint = (stat: { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) =>
    jsonSha256([stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String));
const unavailable = (): never => { throw Error('HISTORICAL_SOURCE_DELIVERY_UNAVAILABLE'); };

/** Authenticate a retained original source artifact without initializing execution. */
export async function authenticateSourceDeliveryArtifact(manifest: SourceDeliveryManifest): Promise<() => void> {
    if (!Number.isSafeInteger(manifest.bytes) || manifest.bytes < 1 || manifest.bytes > SOURCE_DELIVERY_FILE_LIMIT) unavailable();
    const identity = () => {
        const stat = lstatSync(manifest.path, { bigint: true });
        if (!stat.isFile() || stat.nlink !== 1n || stat.uid !== BigInt(process.getuid!()) || (stat.mode & 0o077n) !== 0n ||
            stat.size !== BigInt(manifest.bytes) || realpathSync(manifest.path) !== manifest.path) unavailable();
        return fingerprint(stat);
    };
    const original = identity(), file = await fs.open(manifest.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        if (fingerprint(await file.stat({ bigint: true })) !== original) unavailable();
        const buffer = Buffer.alloc(manifest.bytes + 1); let bytes = 0;
        while (bytes < buffer.length) {
            const read = await file.read(buffer, bytes, buffer.length - bytes, bytes);
            if (!read.bytesRead) break;
            bytes += read.bytesRead;
        }
        if (bytes !== manifest.bytes || sha256(buffer.subarray(0, bytes)) !== manifest.sha256 ||
            fingerprint(await file.stat({ bigint: true })) !== original || identity() !== original)
            unavailable();
    } finally { await file.close(); }
    return () => { if (identity() !== original) unavailable(); };
}
