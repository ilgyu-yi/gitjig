import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { bundleCaseMs, bundleTimeoutMs } from './bundle-timeouts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const execute = promisify(execFile), digest = data => createHash('sha256').update(data).digest('hex');

test('actual installed core metadata handshake rejects a valid inventory missing a transitive CLI module; complete owned payload then activates and runs', {
    timeout: bundleCaseMs({ activations: 2, actions: 1, preparation: 2 * bundleTimeoutMs.activation }),
}, async t => {
    if (!process.env.GITJIG_BUNDLE_RECEIPT) throw Error('Actual accepted base bundle required');
    const base = JSON.parse(await fs.readFile(process.env.GITJIG_BUNDLE_RECEIPT, 'utf8')).destination,
        emitted = await fs.readFile(process.env.GITJIG_HANDSHAKE_EMISSION ?? path.resolve('dist/installation/handshake.js'));
    const { copyAssetTree, inventoryTree, assetIdentity } = await import(pathToFileURL(path.join(base, 'payload/dist/installation/tree.js')).href),
        baseManifest = JSON.parse(await fs.readFile(path.join(base, 'bundle.json'), 'utf8'));
    const root = await temporaryDirectory('installed-core-handshake'), home = path.join(root, 'owned installation');
    const variant = async (name, missing) => {
        const bundle = path.join(root, name);
        await fs.mkdir(bundle, { mode: 0o700 });
        await copyAssetTree(path.join(base, 'payload'), path.join(bundle, 'payload'));
        await copyAssetTree(path.join(base, 'bootstrap'), path.join(bundle, 'bootstrap'));
        await fs.copyFile(path.join(base, 'install'), path.join(bundle, 'install'));
        await fs.chmod(path.join(bundle, 'install'), 0o500);
        const handshake = path.join(bundle, 'payload/dist/installation/handshake.js');
        await fs.chmod(handshake, 0o600);
        await fs.writeFile(handshake, emitted);
        await fs.chmod(handshake, 0o400);
        if (missing) {
            const file = path.join(bundle, 'payload/dist/controller/ordinary.js');
            await fs.chmod(path.dirname(file), 0o700);
            await fs.unlink(file);
            await fs.chmod(path.dirname(file), 0o500);
        }
        const assets = await inventoryTree(path.join(bundle, 'payload')),
            manifest = { ...baseManifest, assets, payloadId: assetIdentity(assets) };
        await fs.writeFile(path.join(bundle, 'bundle.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o400 });
        return { bundle, manifest };
    };
    const broken = await variant('missing core with real metadata handshake', true);
    await assert.rejects(execute(path.join(broken.bundle, 'install'), ['activate', '--bundle', broken.bundle, '--home', home], { timeout: bundleTimeoutMs.activation, maxBuffer: 2 ** 20 }), e => e.code === 2 && e.stderr.includes('ordinary.js'));
    for (const name of ['binding.json', 'activation.json', 'state/controller.sqlite', 'state/owner.json']) await assert.rejects(fs.access(path.join(home, name)), { code: 'ENOENT' }, name);
    const rolledBack = [];
    for (const file of await fs.readdir(path.join(home, 'activation-history'))) {
        const j = JSON.parse(await fs.readFile(path.join(home, 'activation-history', file), 'utf8'));
        if (j.payloadId === broken.manifest.payloadId) rolledBack.push(j);
    }
    assert.equal(rolledBack.length, 1);
    assert.equal(rolledBack[0].phase, 'ROLLBACK');
    assert.equal(rolledBack[0].databasePromoted, false);
    const healthy = await variant('complete core with real metadata handshake', false),
        activated = JSON.parse((await execute(path.join(healthy.bundle, 'install'), ['activate', '--bundle', healthy.bundle, '--home', home], { timeout: bundleTimeoutMs.activation, maxBuffer: 2 ** 20 })).stdout);
    assert.equal(activated.active, true);
    assert.equal(activated.payloadId, healthy.manifest.payloadId);
    assert.deepEqual(JSON.parse((await execute(path.join(home, 'gitjig'), ['project', 'list'], { timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 })).stdout), []);
    const observed = [];
    for (const name of (await fs.readdir(path.join(home, 'state'))).filter(n => n.startsWith('health-'))) {
        let receipt;
        try { receipt = JSON.parse(await fs.readFile(path.join(home, 'state', name, 'receipt.json'), 'utf8')); } catch (e) {
            if (e.code === 'ENOENT') continue;
            throw e;
        }
        assert.equal(receipt.roles.length, 7);
        assert.equal(receipt.liveStanding, false);
        assert.equal(receipt.controller.workId, null);
        assert.equal(receipt.controller.projectId, null);
        assert.equal(receipt.controller.module, path.join(home, 'versions', healthy.manifest.payloadId, 'dist/controller/index.js'));
        assert.equal(receipt.controller.home, path.join(home, 'state', name, 'controller-metadata'));
        await assert.rejects(fs.access(path.join(receipt.controller.home, 'state/owner.json')), { code: 'ENOENT' });
        observed.push(receipt.controller);
    }
    assert.equal(observed.length, 2);
    const receipt = {
        scope: 'bounded handshake delta on immutable bundle04 ancestry; not a full current P2/P5/P7 installation claim',
        root, home, basePayloadId: baseManifest.payloadId,
        missingCorePayloadId: broken.manifest.payloadId, healthyPayloadId: healthy.manifest.payloadId,
        handshakeSha256: digest(emitted),
        missingCore: 'rejected before binding/database promotion, exact rollback retained',
        actualMetadata: observed, publicCli: 'actual project list passed'
    };
    if (process.env.GITJIG_CORE_HANDSHAKE_RECEIPT) await fs.writeFile(process.env.GITJIG_CORE_HANDSHAKE_RECEIPT, JSON.stringify(receipt, null, 2));
    t.diagnostic('Retained paired core handshake ' + root);
});
