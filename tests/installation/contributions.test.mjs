import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { contributionServer } from '../contributions/native-server.mjs';
import { repository, resource } from '../contributions/fixture.mjs';
import { prepareControllerWorker } from './installed-controller-fixture.mjs';
import { bundleTimeoutMs } from './bundle-timeouts.mjs';

const execute = promisify(execFile);

test('installed contribution reader and offline summary preserve human intent, checks and reviews without a model or publication', {
    timeout: 3 * bundleTimeoutMs.action,
}, async t => {
    const session = await prepareControllerWorker(t, 'contributions');
    const { home, payloadId } = session.target;
    const server = await contributionServer();
    t.after(() => server.close());
    server.merged.add(1);
    server.merged.add(2);
    await session.io.write('options.json', JSON.stringify({
        home, payloadId, origin: server.origin, resources: [resource(1), resource(2)],
        parent: { repository, kind: 'issue', number: 8 },
    }));
    await session.run('collect', session.args, bundleTimeoutMs.action);
    const receipt = JSON.parse(await fs.readFile(path.join(session.root, 'summary.json'), 'utf8'));
    assert.equal(receipt.home, home);
    assert.equal(receipt.payloadId, payloadId);
    const calls = server.calls;
    assert.ok(calls > 0);
    assert.ok(server.requests.every(request => request.method === 'GET'));
    const { stdout } = await execute(path.join(home, 'gitjig'), ['repo', 'summary', '--resource', receipt.resourceId], {
        cwd: session.root, env: session.env, timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20,
    });
    const rendered = JSON.parse(stdout);
    assert.equal(rendered.body, receipt.summary.body);
    assert.equal(rendered.revisionId, receipt.summary.revisionId);
    assert.equal(rendered.publication, 'not-prepared');
    assert.equal(server.calls, calls);
    await session.retain({
        ...await session.verify(1), ...receipt, publicOfflineExactBytes: true,
        authority: 'Owned HTTP facts only. Historical permissions and independent approvals remain unproved.',
    }, process.env.GITJIG_INSTALLED_CONTRIBUTIONS_RECEIPT);
});
