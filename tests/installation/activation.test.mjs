import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { bundleTimeoutMs, installedCaseMs } from './bundle-timeouts.mjs';

const execute = promisify(execFile);

test('real clean-target owned activation loads installed SDK roles/criteria, clears preload/package canaries and leaves durable state/customization separate', {
    timeout: installedCaseMs.activation,
}, async t => {
    if (!process.env.GITJIG_BUNDLE_RECEIPT) throw Error('Actual built bundle receipt required');
    const { destination: bundleRoot } = JSON.parse(await fs.readFile(process.env.GITJIG_BUNDLE_RECEIPT, 'utf8'));
    const root = await fs.realpath(await fs.mkdtemp(path.join(process.env.GITJIG_INSTALL_PARENT ?? os.tmpdir(), 'gitjig clean target '))),
        home = path.join(root, 'owned installation'),
        cwd = path.join(root, 'project shadow'),
        marker = path.join(root, 'preloaded');
    await fs.mkdir(cwd);
    await fs.mkdir(path.join(cwd, '.pi/extensions'), { recursive: true });
    const canary = path.join(cwd, '.pi/extensions/canary.mjs');
    await fs.writeFile(canary, 'import fs from "node:fs";fs.writeFileSync(' + JSON.stringify(marker) + ',"ran");');
    let passed = false;
    t.after(() => t.diagnostic((passed ? 'Retained accepted installation ' : 'Retained failed installation ') + home));
    const activationProcess = await execute(path.join(bundleRoot, 'install'), ['activate', '--bundle', bundleRoot, '--home', home], {
        cwd,
        timeout: bundleTimeoutMs.activation,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(canary).href, NODE_PATH: cwd, PI_PACKAGE_DIR: cwd }
    });
    const activated = JSON.parse(activationProcess.stdout);
    assert.equal(activated.active, true);
    assert.equal(activated.installedHandshake, 'passed');
    assert.equal(activated.liveEligibility, 'not-established-by-installation');
    const health = await execute(path.join(home, 'gitjig'), ['health'], {
        cwd,
        timeout: bundleTimeoutMs.action,
        env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(canary).href, NODE_PATH: cwd, PI_PACKAGE_DIR: cwd }
    });
    const observed = JSON.parse(health.stdout);
    assert.equal(observed.installed, 'matching-manifest');
    assert.equal(observed.payloadId, activated.payloadId);
    assert.equal(observed.loaded.sdk, 'not-loaded-by-stable-health');
    await assert.rejects(fs.access(marker), { code: 'ENOENT' });
    // The bundle contains the same pinned executable under a different installation root.
    await assert.rejects(execute(path.join(bundleRoot, 'bootstrap/node'), [
        path.join(home, 'bootstrap/bootstrap.js'), 'health',
    ], {
        cwd, timeout: bundleTimeoutMs.action,
        env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '' }
    }), error => error.code === 2 && /Actual loaded Node differs/.test(JSON.parse(error.stderr).message));
    const list = await execute(path.join(home, 'gitjig'), ['project', 'list', '--home', home], { cwd, timeout: bundleTimeoutMs.action, env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(canary).href, PI_PACKAGE_DIR: cwd } });
    assert.deepEqual(JSON.parse(list.stdout), []);
    await assert.rejects(fs.access(marker), { code: 'ENOENT' });
    const state = path.join(home, 'state'), healthDirectories = (await fs.readdir(state)).filter(n => n.startsWith('health-'));
    assert.equal(healthDirectories.length, 2);
    for (const directory of healthDirectories) {
        const receipt = JSON.parse(await fs.readFile(path.join(state, directory, 'receipt.json'), 'utf8'));
        assert.equal(receipt.sdk.packageDir, path.join(home, 'versions', activated.payloadId, 'node_modules/@earendil-works/pi-coding-agent'));
        assert.equal(receipt.node, path.join(home, 'bootstrap/node'));
        assert.equal(receipt.roles.length, 7);
        assert.equal(new Set(receipt.roles.map(r => r.nativeSessionId)).size, 7);
        assert.equal(Object.keys(receipt.criteria.assets).length, 4);
        assert.equal(receipt.liveStanding, false);
    }
    const loaded = await execute(path.join(home, 'gitjig'), ['health', '--loaded'], {
        cwd,
        timeout: bundleTimeoutMs.action,
        env: { ...process.env, NODE_OPTIONS: '--import=' + pathToFileURL(canary).href, NODE_PATH: cwd, PI_PACKAGE_DIR: cwd }
    });
    const loadedReport = JSON.parse(loaded.stdout);
    assert.equal(loadedReport.loaded.roles.length, 7);
    assert.equal(loadedReport.loaded.liveStanding, false);
    await assert.rejects(fs.access(marker), { code: 'ENOENT' });
    const automaticHome = await execute(path.join(home, 'gitjig'), ['project', 'list'], { cwd, timeout: bundleTimeoutMs.action });
    assert.deepEqual(JSON.parse(automaticHome.stdout), []);
    const localRecommendation = await execute(path.join(home, 'gitjig'), ['local', 'recommend'], { cwd, timeout: bundleTimeoutMs.action });
    assert.equal(JSON.parse(localRecommendation.stdout).subjectMaxLength, 72);
    const repoRecommendation = await execute(path.join(home, 'gitjig'), ['repo', 'recommend', '--branch', 'main'], { cwd, timeout: bundleTimeoutMs.action });
    assert.deepEqual(JSON.parse(repoRecommendation.stdout).ruleset.include, ['refs/heads/main']);
    const foreign = path.join(root, 'foreign');
    await assert.rejects(execute(path.join(home, 'gitjig'), ['project', 'list', '--home', foreign], {
        cwd, timeout: bundleTimeoutMs.action,
    }), error => {
        assert.equal(error.code, 2);
        assert.equal(error.signal, null);
        const refusal = JSON.parse(error.stderr);
        assert.equal(refusal.error, 'INSTALLATION_ENTRY_UNAVAILABLE');
        assert.equal(refusal.message, 'Installed launcher binds --home to its own canonical installation');
        return true;
    });
    await assert.rejects(fs.lstat(foreign), { code: 'ENOENT' });
    await assert.rejects(fs.lstat(path.join(home, 'config')), { code: 'ENOENT' });
    await fs.mkdir(path.join(home, 'config'), { mode: 0o700 });
    await fs.writeFile(path.join(home, 'config/owner-customization.txt'), 'retain exact 한글', { mode: 0o600 });
    assert.equal(await fs.readFile(path.join(home, 'config/owner-customization.txt'), 'utf8'), 'retain exact 한글');
    await assert.rejects(fs.access(path.join(home, 'activation.json')), { code: 'ENOENT' });
    if (process.env.GITJIG_INSTALL_RECEIPT) await fs.writeFile(process.env.GITJIG_INSTALL_RECEIPT, JSON.stringify({ home, bundleRoot, payloadId: activated.payloadId }));
    passed = true;
});
