import { bundleCaseMs, bundleTimeoutMs } from './bundle-timeouts.mjs';
import { readInstalledBundle, readPriorOperation } from './normal-installed-session.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const execute = promisify(execFile);

test('actual compatible bundle update preserves admitted draft/customization and broken installed SDK rolls back before new admission', {
    timeout: bundleCaseMs({ activations: 2, actions: 3, preparation: 2 * bundleTimeoutMs.activation }),
}, async t => {
    const installed = await readInstalledBundle();
    const { receipt: prior } = await readPriorOperation(installed, process.env.GITJIG_LIFECYCLE_RECEIPT);
    const { home, bundleRoot } = installed;
    const { copyAssetTree, inventoryTree, assetIdentity } = await import(pathToFileURL(path.join(bundleRoot, 'payload/dist/installation/tree.js')).href);
    const base = JSON.parse(await fs.readFile(path.join(bundleRoot, 'bundle.json'), 'utf8')),
        fixtureRoot = await temporaryDirectory('installed-update');
    const variant = async (name, change) => {
        const root = path.join(fixtureRoot, name);
        await fs.mkdir(root, { mode: 0o700 });
        await copyAssetTree(path.join(bundleRoot, 'payload'), path.join(root, 'payload'));
        await copyAssetTree(path.join(bundleRoot, 'bootstrap'), path.join(root, 'bootstrap'));
        await fs.copyFile(path.join(bundleRoot, 'install'), path.join(root, 'install'));
        await fs.chmod(path.join(root, 'install'), 0o500);
        await change(root);
        const assets = await inventoryTree(path.join(root, 'payload')),
            manifest = { ...base, assets, payloadId: assetIdentity(assets) };
        await fs.writeFile(path.join(root, 'bundle.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o400 });
        return { root, manifest };
    };
    const replace = async (root, relative, contents) => {
        const file = path.join(root, 'payload', relative);
        await fs.chmod(file, 0o600);
        await fs.writeFile(file, contents);
        await fs.chmod(file, 0o400);
    };
    const healthy = await variant('compatible README change', async root => replace(root, 'README.md', (await fs.readFile(path.join(root, 'payload/README.md'), 'utf8')) + '\nOwned compatible-update discriminator.\n'));
    const cli = async (...args) => JSON.parse((await execute(path.join(home, 'gitjig'), args, { timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 })).stdout);
    const originalBinding = JSON.parse(await fs.readFile(path.join(home, 'binding.json'), 'utf8')),
        custom = await fs.readFile(path.join(home, 'config/owner-customization.txt'));
    const updated = JSON.parse((await execute(path.join(healthy.root, 'install'), ['activate', '--bundle', healthy.root, '--home', home], { timeout: bundleTimeoutMs.activation, maxBuffer: 2 ** 20 })).stdout);
    assert.equal(updated.active, true);
    assert.equal(updated.payloadId, healthy.manifest.payloadId);
    assert.notEqual(updated.payloadId, originalBinding.payloadId);
    const updatedBinding = JSON.parse(await fs.readFile(path.join(home, 'binding.json'), 'utf8'));
    assert.equal(updatedBinding.generation, originalBinding.generation + 1);
    assert.equal(updatedBinding.previous, originalBinding.payloadId);
    assert.equal((await cli('conversation', 'inspect', '--conversation', prior.conversationId)).draft.text, prior.draft.text);
    assert.deepEqual(await fs.readFile(path.join(home, 'config/owner-customization.txt')), custom);
    // These remain valid inventory manifests: the failure must be the real installed SDK import.
    const broken = await variant('actual broken SDK', async root => replace(
        root,
        'node_modules/@earendil-works/pi-coding-agent/dist/index.js',
        (await fs.readFile(path.join(root, 'payload/node_modules/@earendil-works/pi-coding-agent/dist/index.js'), 'utf8')) + '\nthrow new Error("OWNED_BROKEN_INSTALLED_SDK");\n'
    ));
    const beforeDatabase = await fs.readFile(path.join(home, 'state/controller.sqlite'));
    await assert.rejects(execute(path.join(broken.root, 'install'), ['activate', '--bundle', broken.root, '--home', home], { timeout: bundleTimeoutMs.activation, maxBuffer: 2 ** 20 }), e => e.code === 2 && e.stderr.includes('OWNED_BROKEN_INSTALLED_SDK'));
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(home, 'binding.json'), 'utf8')), updatedBinding);
    assert.deepEqual(await fs.readFile(path.join(home, 'state/controller.sqlite')), beforeDatabase);
    await assert.rejects(fs.access(path.join(home, 'activation.json')), { code: 'ENOENT' });
    const health = await cli('health');
    assert.equal(health.payloadId, healthy.manifest.payloadId);
    assert.equal(health.managedState, 'active');
    assert.equal((await cli('conversation', 'inspect', '--conversation', prior.conversationId)).draft.text, prior.draft.text);
    assert.deepEqual(await fs.readFile(path.join(home, 'config/owner-customization.txt')), custom);
    const journals = await fs.readdir(path.join(home, 'activation-history'));
    const rolledBack = [];
    for (const file of journals.filter(f => f.endsWith('-rolled-back.json'))) {
        const j = JSON.parse(await fs.readFile(path.join(home, 'activation-history', file), 'utf8'));
        if (j.payloadId === broken.manifest.payloadId) rolledBack.push(j);
    }
    assert.equal(rolledBack.length, 1);
    assert.equal(rolledBack[0].phase, 'ROLLBACK');
    assert.ok(rolledBack[0].failure.includes('OWNED_BROKEN_INSTALLED_SDK'));
    const namespaces = (await fs.readdir(path.join(home, 'state'))).filter(n => n.startsWith('health-' + rolledBack[0].id));
    assert.ok(namespaces.includes('health-' + rolledBack[0].id + '-rollback'));
    const receipt = JSON.parse(await fs.readFile(path.join(home, 'state', 'health-' + rolledBack[0].id + '-rollback', 'receipt.json'), 'utf8'));
    assert.equal(receipt.roles.length, 7);
    assert.equal(receipt.sdk.packageDir, path.join(home, 'versions', healthy.manifest.payloadId, 'node_modules/@earendil-works/pi-coding-agent'));
    assert.equal(receipt.liveStanding, false);
    const result = {
        home,
        fixtureRoot,
        original: originalBinding.payloadId,
        healthy: healthy.manifest.payloadId,
        broken: broken.manifest.payloadId,
        conversationId: prior.conversationId,
        rollback: 'actual prior installed seven-role handshake passed',
        database: 'byte-identical prior admitted database after failed candidate'
    };
    if (process.env.GITJIG_UPDATE_RECEIPT) await fs.writeFile(process.env.GITJIG_UPDATE_RECEIPT, JSON.stringify(result, null, 2));
    t.diagnostic('Retained update worlds ' + fixtureRoot);
});
