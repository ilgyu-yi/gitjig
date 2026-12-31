import { lstatSync, type BigIntStats } from 'node:fs';
import fs from 'node:fs/promises';
import { AssetReader, sameAsset } from './tree.js';

export function databaseFile(file: string) {
    const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1n || stat.uid !== BigInt(process.getuid?.() ?? -1) ||
        (stat.mode & 0o022n) !== 0n || stat.size >= BigInt(Number.MAX_SAFE_INTEGER)))
        throw Error('Private exclusively owned database required: ' + file);
    return stat;
}

export function requireDatabaseFile(file: string, expected: BigIntStats | undefined) {
    const stat = databaseFile(file);
    if (expected ? !stat || !sameAsset(expected, stat) : !!stat)
        throw Error('Database changed during activation at ' + file + '. Retain the activation journal for inspection.');
}

/** Only checkpointed databases may move. An earlier live WAL can still contain owner work. */
export function requireClosedDatabase(file: string) {
    for (const suffix of ['-wal', '-shm', '-journal'])
        if (lstatSync(file + suffix, { throwIfNoEntry: false }))
            throw Error('Unexpected SQLite sidecar at ' + file + suffix + '. Retain the activation journal and database files for inspection.');
}

/** Database snapshots can be much larger than one installation asset. */
export async function measureDatabase(file: string) {
    const stat = databaseFile(file);
    if (!stat) throw Error('Missing database at ' + file);
    const sha256 = await new AssetReader().digest(file, stat);
    return { stat, sha256 };
}

/** Under the installation owner lock, recheck both names after hashing and journaling. */
export async function moveDatabase(from: string, to: string, stat: BigIntStats) {
    requireClosedDatabase(from);
    requireClosedDatabase(to);
    requireDatabaseFile(from, stat);
    requireDatabaseFile(to, undefined);
    await fs.rename(from, to);
}
