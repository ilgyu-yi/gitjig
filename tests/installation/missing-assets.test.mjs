import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { stageBundle, validateBundle } from '../../dist/installation/transaction.js';
import { copyAssetTree } from '../../dist/installation/tree.js';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { bundleTimeoutMs } from './bundle-timeouts.mjs';

const cases = [
    'payload/dist/controller/capture-worker.js',
    'payload/dist/effects/git-process-child.js',
    'payload/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/dark.json',
    'payload/CONTRACTS.md',
    'bootstrap/child-supervisor.js',
];

test('an omitted payload or bootstrap asset prevents staging before owner home allocation', {
    timeout: bundleTimeoutMs.activation + (cases.length + 1) * bundleTimeoutMs.action,
}, async t => {
    const receipt = process.env.GITJIG_BUNDLE_RECEIPT;
    assert.ok(receipt, 'Actual built bundle receipt required');
    const { destination } = JSON.parse(await fs.readFile(receipt, 'utf8'));
    const root = await temporaryDirectory('missing-assets');
    const bundleRoot = path.join(root, 'copy');
    // Other checks may use the original bundle concurrently. Only move files in this private copy.
    const assets = await copyAssetTree(destination, bundleRoot);
    t.after(async () => {
        if (!t.passed) return t.diagnostic('Retained incomplete staging fixture ' + root);
        await fs.chmod(bundleRoot, 0o700);
        for (const asset of assets) {
            if (asset.kind === 'directory') await fs.chmod(path.join(bundleRoot, asset.path), 0o700);
        }
        await fs.rm(root, { recursive: true, force: true });
    });
    for (const [index, relative] of cases.entries()) {
        const file = path.join(bundleRoot, relative);
        const directory = path.dirname(file);
        const held = path.join(root, 'held-' + index);
        const mode = (await fs.stat(directory)).mode & 0o777;
        const home = path.join(root, 'must-not-allocate-' + index);
        await fs.chmod(directory, 0o700);
        await fs.rename(file, held);
        await fs.chmod(directory, mode);
        const [kind, ...parts] = relative.split('/');
        const label = kind === 'payload' ? 'bundle' : 'bootstrap';
        await assert.rejects(stageBundle({ bundleRoot, installationHome: home }), {
            message: 'Required ' + label + ' asset missing: ' + parts.join('/'),
        });
        await assert.rejects(fs.lstat(home), { code: 'ENOENT' });
        await fs.chmod(directory, 0o700);
        await fs.rename(held, file);
        await fs.chmod(directory, mode);
    }
    await validateBundle(bundleRoot);
});
