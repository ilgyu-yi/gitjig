import { bundleCaseMs, bundleTimeoutMs } from './bundle-timeouts.mjs';
import { readInstalledBundle, readPriorOperation } from './normal-installed-session.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { runAmendmentWorker } from './check-amendment-model.mjs';

const execute = promisify(execFile), hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('actual installed immutable criteria-only upgrade holds prior readiness until explicit owner refresh and fresh same-W proof', {
    timeout: bundleCaseMs({ activations: 1, actions: 9, preparation: bundleTimeoutMs.activation }),
}, async t => {
    const installed = await readInstalledBundle();
    const { receipt: workflow } = await readPriorOperation(installed, process.env.GITJIG_WORKFLOW_RECEIPT);
    const { home, bundleRoot, payload, payloadId } = installed;
    const { workId } = workflow;
    const started = performance.now();
    const env = { ...process.env, TMPDIR: path.join(home, 'artifacts'), NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '' };
    const names = ['MISSION.md', 'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md'],
        canonical = Object.fromEntries(await Promise.all(names.map(async name => [name, hash(await fs.readFile(name))])));
    const root = await temporaryDirectory('installed-criteria-upgrade');
    const baselinePath = path.join(root, 'baseline.json');
    const upgraded = path.join(root, 'upgraded.json');
    t.diagnostic('Retained installed criteria world ' + root);
    const run = (phase, activationFile, extra = {}) => runAmendmentWorker(t, 'criteria-upgrade', {
        phase, workId, baselinePath, outputPath: path.join(root, phase + '.json'), ...extra,
    }, activationFile);
    await run('before', installed.receiptPath);
    const binding = JSON.parse(await fs.readFile(path.join(home, 'binding.json'), 'utf8'));
    const { copyAssetTree, inventoryTree, assetIdentity } = await import(pathToFileURL(path.join(payload, 'dist/installation/tree.js')).href),
        { validateBundle } = await import(pathToFileURL(path.join(payload, 'dist/installation/transaction.js')).href),
        base = JSON.parse(await fs.readFile(path.join(bundleRoot, 'bundle.json'), 'utf8')),
        derivative = path.join(root, 'criteria-only-bundle');
    await fs.mkdir(derivative, { mode: 0o700 });
    await copyAssetTree(path.join(bundleRoot, 'payload'), path.join(derivative, 'payload'));
    await copyAssetTree(path.join(bundleRoot, 'bootstrap'), path.join(derivative, 'bootstrap'));
    await fs.copyFile(path.join(bundleRoot, 'install'), path.join(derivative, 'install'));
    await fs.chmod(path.join(derivative, 'install'), 0o500);
    const file = path.join(derivative, 'payload/PRINCIPLES.md'), old = await fs.readFile(file, 'utf8');
    await fs.chmod(file, 0o600);
    await fs.writeFile(
        file,
        old + '\nOwned installed-composition clarification: preserve observed failures and require current evidence after explicit criteria refresh.\n'
    );
    await fs.chmod(file, 0o400);
    const assets = await inventoryTree(path.join(derivative, 'payload')),
        newId = assetIdentity(assets),
        manifest = {
            ...base,
            assets,
            payloadId: newId,
            source: { ...base.source, criteria: { ...base.source.criteria, 'PRINCIPLES.md': hash(await fs.readFile(file)) } }
        };
    assert.notEqual(newId, payloadId);
    assert.deepEqual(assets.filter(a => a.path !== 'PRINCIPLES.md'), base.assets.filter(a => a.path !== 'PRINCIPLES.md'));
    await fs.writeFile(path.join(derivative, 'bundle.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o400 });
    assert.equal((await validateBundle(derivative)).payloadId, newId);
    const activation = JSON.parse((await execute(path.join(derivative, 'install'), ['activate', '--bundle', derivative, '--home', home], { cwd: root, env, timeout: bundleTimeoutMs.activation, maxBuffer: 2 ** 20 })).stdout);
    assert.equal(activation.active, true);
    assert.equal(activation.payloadId, newId);
    assert.equal(activation.installedHandshake, 'passed');
    const changedBinding = JSON.parse(await fs.readFile(path.join(home, 'binding.json'), 'utf8'));
    assert.equal(changedBinding.generation, binding.generation + 1);
    assert.equal(changedBinding.previous, payloadId);
    await assert.rejects(fs.access(path.join(home, 'activation.json')), { code: 'ENOENT' });
    assert.equal(JSON.parse(await fs.readFile(path.join(home, 'controller.json'), 'utf8')).installation.state, 'active');
    const cli = async (...args) => JSON.parse((await execute(path.join(home, 'gitjig'), args, { cwd: root, env, timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 })).stdout),
        inspection = await cli('change', 'inspect', '--work', workId);
    assert.equal(inspection.reviewReady, false);
    assert.equal(inspection.phase, 'BLOCKED');
    await fs.writeFile(upgraded, JSON.stringify({ ...activation, home, bundleRoot: derivative }), { flag: 'wx', mode: 0o600 });
    const held = await run('held', upgraded);
    assert.equal(held.providerCalls, 0);
    const reason = 'Owner explicitly refreshes installed owned criteria; preserve the actual task and all previous observations.';
    const refreshed = await cli('change', 'refresh-criteria', '--work', workId, '--reason', reason);
    assert.equal(refreshed.workId, workId);
    assert.equal(refreshed.reviewReady, false);
    const after = await run('after', upgraded, { reason });
    assert.equal(after.reopened, true);
    const final = await cli('change', 'inspect', '--work', workId);
    assert.equal(final.reviewReady, true);
    assert.equal(final.candidateVersion, after.view.candidateVersion);
    assert.deepEqual(Object.fromEntries(await Promise.all(names.map(async name => [name, hash(await fs.readFile(name))]))), canonical);
    const result = {
        root, home, workId, basePayloadId: payloadId, derivativePayloadId: newId,
        manifestSha256: hash(await fs.readFile(path.join(derivative, 'bundle.json'))), activation,
        binding: changedBinding, held, after, canonical, durationMs: performance.now() - started,
        scope: 'Actual installed owned-criteria upgrade and explicit same-W re-admission with scripted native producers; no real-model, human-input or hosted-authority claim'
    };
    await fs.writeFile(path.join(root, 'receipt.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
    if (process.env.GITJIG_CRITERIA_UPGRADE_RECEIPT) await fs.writeFile(process.env.GITJIG_CRITERIA_UPGRADE_RECEIPT, JSON.stringify(result, null, 2));
});
