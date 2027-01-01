import { bundleCaseMs, bundleTimeoutMs } from './bundle-timeouts.mjs';
import { once } from 'node:events';
import { readInstalledBundle } from './normal-installed-session.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, fork } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const execute = promisify(execFile);

test('public removal honors actual owner lock, revokes preloaded old admission, preserves state/foreign entries and reinstalls the same owned payload', {
    timeout: bundleCaseMs({ activations: 1, actions: 7 }),
}, async t => {
    const { home, bundleRoot, payloadId, node, payload } = await readInstalledBundle();
    const installer = path.join(bundleRoot, 'install');
    const root = await temporaryDirectory('installed-removal');
    const worker = path.join(root, 'removal-worker.mjs');
    await fs.copyFile(new URL('./removal-worker.mjs', import.meta.url), worker);
    const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '' };
    delete env.NODE_TEST_CONTEXT;
    const cli = async (...args) => JSON.parse((await execute(path.join(home, 'gitjig'), args, { timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 })).stdout);
    const initial = await execute(node, [worker, 'draft', home, payloadId], { cwd: root, env, timeout: bundleTimeoutMs.action });
    const before = JSON.parse(initial.stdout);
    const db = path.join(home, 'state/controller.sqlite'),
        databaseBefore = await fs.readFile(db),
        custom = await fs.readFile(path.join(home, 'config/owner-customization.txt'));
    // A real live owner prevents removal, before the admission marker or any asset changes.
    const { acquireOwner } = await import(pathToFileURL(path.join(bundleRoot, 'payload/dist/controller/ownership.js')).href);
    const release = await acquireOwner(path.join(home, 'state'));
    try {
        await assert.rejects(execute(installer, ['remove', '--home', home], { timeout: bundleTimeoutMs.action }), e => e.code === 2 &&
            JSON.parse(e.stderr).message === 'Application home owner at ' + path.join(home, 'state/owner.json') + ' is live or unresolved');
        assert.equal(JSON.parse(await fs.readFile(path.join(home, 'controller.json'), 'utf8')).installation.state, 'active');
        assert.deepEqual(await fs.readFile(db), databaseBefore);
        await fs.access(node);
    } finally { await release(); }
    const foreign = path.join(home, 'versions', 'owner-keeps-this');
    await fs.mkdir(foreign, { mode: 0o700 });
    await fs.writeFile(path.join(foreign, 'notes'), 'owner data', { mode: 0o600 });
    // Import the old product before removal, then attempt its real inside-lock entry afterwards.
    const old = fork(worker, ['preload', home, payloadId], {
        cwd: root, env, execPath: node, execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let stderr = '', failure;
    old.stderr.on('data', bytes => { stderr += bytes; });
    old.on('error', error => { failure = error; });
    const closed = new Promise(resolve => old.once('close', (code, signal) => resolve({ code, signal })));
    t.after(async () => {
        if (old.exitCode === null && old.signalCode === null) old.kill('SIGKILL');
        await closed;
        if (t.passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained removal probe ' + root + ' ' + stderr);
    });
    const message = async () => {
        const signal = AbortSignal.any([t.signal, AbortSignal.timeout(bundleTimeoutMs.action)]);
        const [value] = await Promise.race([
            once(old, 'message', { signal }),
            closed.then(({ code, signal }) => {
                throw failure ?? Error('Old entry closed before replying (' + (signal ?? code) + ') ' + stderr);
            }),
        ]);
        return value;
    };
    assert.equal(await message(), 'ready');
    const removal = JSON.parse((await execute(installer, ['remove', '--home', home], { timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 })).stdout);
    assert.equal(removal.managedState, 'removed');
    assert.ok(removal.removed.includes(payload));
    assert.ok(removal.removed.includes(path.join(home, 'bootstrap')));
    assert.ok(removal.preserved.some(x => x.path === foreign));
    const rejected = message();
    old.send('attempt');
    assert.equal((await rejected).code, 'INSTALLATION_REMOVED');
    const { code, signal } = await closed;
    assert.deepEqual({ code, signal }, { code: 0, signal: null }, stderr);
    assert.deepEqual(await fs.readFile(db), databaseBefore);
    assert.deepEqual(await fs.readFile(path.join(home, 'config/owner-customization.txt')), custom);
    assert.equal(await fs.readFile(path.join(foreign, 'notes'), 'utf8'), 'owner data');
    await assert.rejects(fs.access(path.join(home, 'gitjig')), { code: 'ENOENT' });
    const reinstalled = JSON.parse((await execute(installer, ['activate', '--bundle', bundleRoot, '--home', home], { timeout: bundleTimeoutMs.activation, maxBuffer: 2 ** 20 })).stdout);
    assert.equal(reinstalled.active, true);
    assert.equal(reinstalled.payloadId, payloadId);
    assert.equal(reinstalled.unchanged, undefined);
    assert.equal(reinstalled.installedHandshake, 'passed');
    const after = await cli('conversation', 'inspect', '--conversation', before.conversationId);
    assert.equal(after.draft.text, before.draft.text);
    assert.equal(after.draft.revision, before.draft.revision);
    assert.equal(await fs.readFile(path.join(foreign, 'notes'), 'utf8'), 'owner data');
    assert.deepEqual(await fs.readFile(path.join(home, 'config/owner-customization.txt')), custom);
    assert.equal(JSON.parse(await fs.readFile(path.join(home, 'controller.json'), 'utf8')).installation.state, 'active');
    await assert.rejects(fs.access(path.join(home, 'activation.json')), { code: 'ENOENT' });
    const receipt = {
        home,
        payloadId,
        conversationId: before.conversationId,
        draft: after.draft,
        removal,
        restoredBy: 'public bundled installer',
        oldPreloadedEntry: 'INSTALLATION_REMOVED',
        ownerBusy: 'refused before mutation'
    };
    if (process.env.GITJIG_LIFECYCLE_RECEIPT) await fs.writeFile(process.env.GITJIG_LIFECYCLE_RECEIPT, JSON.stringify(receipt, null, 2));
    t.diagnostic('Retained installation ' + home);
});
