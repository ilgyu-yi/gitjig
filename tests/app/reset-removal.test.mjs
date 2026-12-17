// Reset and backup deletion preserve the staging root's mode and report the
// exact entry and manual action when directory permissions cannot be repaired.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {openController} from '../../dist/controller/index.js';
import {prepareApplicationReset, applyApplicationReset, recoverApplicationReset, removeOwnedTree} from '../../dist/app/reset.js';
import {listResetBackups, deleteResetBackup} from '../../dist/app/reset-backups.js';

async function fixture(t) {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-reset-removal-'))), home = path.join(root, 'app'), project = path.join(root, 'project');
    await fs.mkdir(project);
    const c = await openController({installationHome: home});
    await c.registerProject({id: 'P', sourceRoot: project});
    await c.close();
    await fs.mkdir(path.join(home, 'config'), {mode: 0o700});
    await fs.writeFile(path.join(home, 'config', 'settings.json'), '{"sample":true}', {mode: 0o600});
    t.after(async () => {
        // Restore owner permission so a failed case can still be cleaned up.
        const open = async directory => { await fs.chmod(directory, 0o700).catch(() => {}); for (const entry of await fs.readdir(directory, {withFileTypes: true}).catch(() => [])) if (entry.isDirectory()) await open(path.join(directory, entry.name)); };
        await open(root);
        await fs.rm(root, {recursive: true, force: true});
    });
    return {root, home};
}
const denied = file => Object.assign(new Error(`EACCES: permission denied, rmdir '${file}'`), {code: 'EACCES', path: file});

test('a permission failure in permanent reset removal is repaired and retried once', async t => {
    const f = await fixture(t), preview = await prepareApplicationReset(f.home, 'settings', 'delete'), remove = fs.rm;
    let failures = 0;
    fs.rm = async (file, ...args) => {
        if (String(file).startsWith(path.join(f.home, 'reset-deletions') + path.sep) && failures++ === 0) throw denied(String(file));
        return remove(file, ...args);
    };
    try { assert.equal((await applyApplicationReset(f.home, 'settings', preview.fingerprint, 'delete')).reset, true); }
    finally { fs.rm = remove; }
    assert.equal(failures, 2);
    await assert.rejects(fs.stat(path.join(f.home, 'reset-pending.json')), {code: 'ENOENT'});
    assert.deepEqual(await fs.readdir(path.join(f.home, 'reset-deletions')), []);
});

test('a read-only directory inside the reset data no longer blocks permanent deletion', {skip: process.getuid?.() === 0 && 'root removes read-only directories without the repair'}, async t => {
    const f = await fixture(t), cache = path.join(f.home, 'config', 'module-cache');
    await fs.mkdir(cache, {mode: 0o700});
    await fs.writeFile(path.join(cache, 'module.txt'), 'cached', {mode: 0o600});
    await fs.chmod(cache, 0o555);
    const preview = await prepareApplicationReset(f.home, 'settings', 'delete');
    const result = await applyApplicationReset(f.home, 'settings', preview.fingerprint, 'delete').catch(error => error);
    if (result instanceof Error) {
        // A refusal before deletion (for example the preview rejecting the read-only entry) is not this repair's path.
        assert.doesNotMatch(String(result.message), /EACCES|permission denied/i, 'the removal itself must not fail on the read-only directory');
        await assert.rejects(fs.stat(path.join(f.home, 'reset-pending.json')), {code: 'ENOENT'});
        return;
    }
    assert.equal(result.reset, true);
    await assert.rejects(fs.stat(path.join(f.home, 'reset-pending.json')), {code: 'ENOENT'});
    assert.deepEqual(await fs.readdir(path.join(f.home, 'reset-deletions')), []);
    const reopened = await openController({installationHome: f.home});
    await reopened.close();
});

test('the staging root mode is never changed and an unrepairable entry is named', {skip: process.getuid?.() === 0 && 'root ignores directory permissions'}, async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-owned-tree-')));
    const stage = path.join(root, 'stage');
    await fs.mkdir(stage, {mode: 0o700});
    await fs.writeFile(path.join(stage, 'kept.txt'), 'x');
    await fs.chmod(stage, 0o555);
    t.after(async () => { await fs.chmod(stage, 0o700).catch(() => {}); await fs.rm(root, {recursive: true, force: true}); });
    await assert.rejects(removeOwnedTree(stage), error => /Reset could not remove/.test(error.message) && error.message.includes(stage) && /chmod -R u\+w and rm -rf/.test(error.message) && /No new reset can start/.test(error.message));
    assert.equal((await fs.lstat(stage)).mode & 0o777, 0o555);
});

test('a permission failure in saved backup deletion is repaired and retried once', async t => {
    const f = await fixture(t), preview = await prepareApplicationReset(f.home, 'settings');
    await applyApplicationReset(f.home, 'settings', preview.fingerprint);
    const [backup] = (await listResetBackups(f.home)).backups, remove = fs.rm;
    let failures = 0;
    fs.rm = async (file, ...args) => {
        if (path.dirname(String(file)) === path.join(f.home, 'reset-deletions') && failures++ === 0) throw denied(String(file));
        return remove(file, ...args);
    };
    try { assert.equal((await deleteResetBackup(f.home, backup.backupId, backup.fingerprint)).deleted, true); }
    finally { fs.rm = remove; }
    assert.equal(failures, 2);
    assert.deepEqual((await listResetBackups(f.home)).backups, []);
});

test('recovery of a pending permanent reset uses the same repair', async t => {
    const f = await fixture(t), preview = await prepareApplicationReset(f.home, 'settings', 'delete'), remove = fs.rm;
    fs.rm = async (file, ...args) => {
        if (String(file).startsWith(path.join(f.home, 'reset-deletions') + path.sep)) throw Object.assign(new Error('Controlled deletion interruption'), {code: 'EIO'});
        return remove(file, ...args);
    };
    try { await assert.rejects(applyApplicationReset(f.home, 'settings', preview.fingerprint, 'delete'), /Controlled deletion/); }
    finally { fs.rm = remove; }
    let failures = 0;
    fs.rm = async (file, ...args) => {
        if (String(file).startsWith(path.join(f.home, 'reset-deletions') + path.sep) && failures++ === 0) throw denied(String(file));
        return remove(file, ...args);
    };
    try { assert.equal((await recoverApplicationReset(f.home)).reset, true); }
    finally { fs.rm = remove; }
    assert.equal(failures, 2);
});
