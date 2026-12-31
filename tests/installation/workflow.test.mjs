import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runtimeFixtureRoot } from '../runtime/profile.mjs';
import { runAmendmentWorker } from './check-amendment-model.mjs';
import { bundleTimeoutMs, installedCaseMs } from './bundle-timeouts.mjs';
import { assertCurrentBinding } from './normal-installed-session.mjs';

const execute = promisify(execFile);

test('installed Controller corrects a failing checker and reopens the same verified candidate through the CLI', {
    timeout: installedCaseMs.workflow,
}, async t => {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'installed-workflow-'));
    t.diagnostic('Retained installed workflow ' + root);
    const source = path.join(root, 'source');
    await fs.mkdir(source);
    const receipt = await runAmendmentWorker(t, 'workflow', { source, outputPath: path.join(root, 'receipt.json') });
    assert.equal(receipt.reopened, true);
    const { stdout } = await execute(path.join(receipt.home, 'gitjig'), ['change', 'inspect', '--work', receipt.workId], {
        cwd: root, timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20,
        env: { ...process.env, TMPDIR: path.join(receipt.home, 'artifacts'), NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '' },
    });
    const view = JSON.parse(stdout);
    assert.equal(view.reviewReady, true);
    assert.equal(view.candidateVersion, receipt.candidateVersion);
    await assertCurrentBinding(receipt);
    if (process.env.GITJIG_WORKFLOW_RECEIPT) {
        const evidence = { ...receipt, root, publicInstalledInspect: true };
        await fs.writeFile(process.env.GITJIG_WORKFLOW_RECEIPT, JSON.stringify(evidence, null, 2));
    }
});
