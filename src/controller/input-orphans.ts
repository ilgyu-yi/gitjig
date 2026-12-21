import fs from 'node:fs/promises';
import path from 'node:path';
import type { Store } from './store.js';
import { privateDirectory, type OwnerLease } from './ownership.js';

const captureDirectory = /^(?:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|local-evidence-[A-Za-z0-9]{6})$/u;

/** An input copy can outlive its owner before registration. Keep the bytes
 * under the installation's existing inputs custody. Unresolved producers or
 * unreadable path-bearing records leave the original locations intact. */
export async function quarantineUnreferencedInputs(home: string, store: Store, owner: OwnerLease) {
    const witness = owner.assertCurrent();
    const epoch = (await fs.stat(path.join(witness.stateDirectory, 'owner.json'))).mtimeMs;
    const inputs = path.join(home, 'inputs');
    const candidates = new Set((await fs.readdir(inputs, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && captureDirectory.test(entry.name)).map(entry => entry.name));
    if (!candidates.size || store.one("SELECT 1 FROM runs WHERE phase NOT IN ('SETTLED','INTERRUPTED') LIMIT 1") ||
        store.one("SELECT 1 FROM capacity_leases WHERE state NOT IN ('RELEASED','CANCELLED') LIMIT 1")) return;
    for (const row of store.db.prepare("SELECT staging AS location FROM runs UNION ALL SELECT artifact FROM change_versions WHERE artifact IS NOT NULL").iterate()) {
        if (typeof row.location === 'string') candidates.delete(path.relative(inputs, row.location).split(path.sep)[0]!);
    }
    if (!candidates.size) return;
    // The check descriptor and an owner-approved, not-yet-confirmed mechanical
    // candidate live outside the version/staging columns.
    for (const [table, selector] of [['check_runs', '$.caseInputRoot'], ['change_state', '$.pendingNit.artifact']] as const) {
        for (const row of store.db.prepare(`SELECT CASE WHEN json_valid(data) AND json_type(data)='object'
            THEN CASE WHEN json_type(data,?) IS NULL THEN '' WHEN json_type(data,?)='text' THEN json_extract(data,?) END END AS location
            FROM ${table}`).iterate(selector, selector, selector)) {
            if (typeof row.location !== 'string') return;
            if (row.location) candidates.delete(path.relative(inputs, row.location).split(path.sep)[0]!);
        }
    }
    const quarantine = path.join(inputs, '.quarantine');
    for (const name of candidates) {
        const from = path.join(inputs, name), to = path.join(quarantine, name);
        try {
            const stat = await fs.lstat(from);
            if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.ctimeMs >= epoch || stat.mtimeMs >= epoch) continue;
            await privateDirectory(quarantine);
            if (await fs.lstat(to).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return undefined; throw error; })) continue;
            owner.assertCurrent();
            await fs.rename(from, to);
        } catch (error) {
            // An inaccessible legacy entry, an unavailable destination, or a
            // concurrently removed candidate must not stop independent work.
            const code = (error as NodeJS.ErrnoException).code;
            if (!['ENOENT', 'EACCES', 'EPERM', 'ENOTEMPTY', 'EEXIST', 'ENOTDIR', 'ELOOP', 'UNOWNED_STATE'].includes(code ?? '')) throw error;
        }
    }
}
