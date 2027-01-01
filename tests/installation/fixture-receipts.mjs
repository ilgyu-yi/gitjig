import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import fs from 'node:fs/promises';

// Stage beside each destination before committing. A rename is atomic for
// one file. Put the receipt consumed by the next command last.
export async function writeFixtureReceipts(signal, entries) {
    const pending = [];
    try {
        for (const [file, record] of entries) {
            signal.throwIfAborted();
            const staged = file + '.' + randomUUID() + '.pending';
            const handle = await fs.open(staged, 'wx', 0o600);
            pending.push({ staged, file });
            try {
                await handle.writeFile(JSON.stringify(record, null, 2));
            } finally {
                await handle.close();
            }
        }
        // A test can time out during an async write. Do not yield between
        // the final cancellation check and publishing the staged files.
        signal.throwIfAborted();
        for (const { staged, file } of pending) renameSync(staged, file);
    } catch (error) {
        await Promise.allSettled(pending.map(({ staged }) => fs.rm(staged, { force: true })));
        throw error;
    }
}
