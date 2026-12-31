import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function prepareFixtureRelease(t, root) {
    const owned = await fs.lstat(root, { bigint: true });
    // Register only after the last command, cleanup check and receipt write.
    // A later scenario in the same test can still fail.
    return function releaseOnPass() {
        t.after(async () => {
            if (t.passed !== true || t.signal.aborted || process.env.GITJIG_RETAIN_INSTALLATION_FIXTURE === '1') return;
            await removeManagedFixture(root, owned);
        });
    };
}

export async function removeManagedFixture(root, owned) {
    const current = await fs.lstat(root, { bigint: true });
    assert.ok(current.isDirectory() && current.dev === owned.dev && current.ino === owned.ino,
        'Managed fixture directory changed before cleanup');
    // Activation seals the bootstrap and payload directories with mode 0500.
    // Unlinking their contents needs writable directories, never writable files.
    for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = await fs.open(path.join(entry.parentPath, entry.name),
            constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
        try {
            assert.equal((await dir.stat()).uid, process.getuid());
            await dir.chmod(0o700);
        } finally {
            await dir.close();
        }
    }
    await fs.rm(root, { recursive: true });
}
