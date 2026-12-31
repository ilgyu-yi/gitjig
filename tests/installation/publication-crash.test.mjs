import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { publicationServer, target, issue } from '../controller/publication-fixture.mjs';
import { prepareControllerWorker } from './installed-controller-fixture.mjs';
import { bundleTimeoutMs } from './bundle-timeouts.mjs';

async function interruptAfterPost({ target, args, env, root }, server) {
    const hold = server.holdNextPost();
    const child = spawn(target.node, [...args, 'send'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '', timer, failure;
    child.stderr.on('data', bytes => { stderr += bytes; });
    child.on('error', error => { failure = error; });
    const closed = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
    try {
        await Promise.race([
            hold.entered,
            closed.then(({ code, signal }) => {
                throw failure ?? Error('Sender exited before POST (' + (signal ?? code) + ') ' + stderr);
            }),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(Error('Missing installed POST ' + stderr)), bundleTimeoutMs.action);
            }),
        ]);
        assert.equal(server.rows.length, 1);
        assert.equal(child.kill('SIGKILL'), true);
        const exit = await closed;
        assert.deepEqual(exit, { code: null, signal: 'SIGKILL' });
        return exit;
    } finally {
        clearTimeout(timer);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        hold.release();
        await closed;
        await fs.writeFile(path.join(root, 'sender.log'), stderr);
    }
}

test('installed publication interrupted after a local POST keeps the uncertain outcome, spending and draft through read-only reconciliation', {
    timeout: 4 * bundleTimeoutMs.action,
}, async t => {
    const session = await prepareControllerWorker(t, 'publication-crash');
    const { home, payloadId } = session.target;
    const server = await publicationServer();
    t.after(() => server.close());
    const action = issue();
    await session.io.write('options.json', JSON.stringify({ home, payloadId, origin: server.origin, target, action }));
    await session.run('prepare', [...session.args, 'prepare'], bundleTimeoutMs.action);
    const exit = await interruptAfterPost(session, server);
    const requests = server.requests.length;
    await session.run('recover', [...session.args, 'recover'], bundleTimeoutMs.action);
    const recovery = server.requests.slice(requests);
    assert.ok(recovery.length > 0);
    assert.ok(recovery.every(request => request.method === 'GET'));
    const posts = server.requests.filter(request => request.method === 'POST');
    assert.equal(posts.length, 1);
    const operation = JSON.parse(await fs.readFile(path.join(session.root, 'operation.json'), 'utf8'));
    assert.equal(server.rows[0].title, action.title);
    assert.equal(server.rows[0].body, action.body + '\n\n<!-- gitjig-operation: ' + operation.operationId + ' -->');

    // The killed sender has no exit hook. The two clean exits must both resolve installed modules.
    const evidence = await session.verify(2);
    const receipt = JSON.parse(await fs.readFile(path.join(session.root, 'recovery.json'), 'utf8'));
    assert.equal(receipt.operationId, operation.operationId);
    assert.equal(receipt.workId, operation.workId);
    assert.equal(receipt.home, home);
    assert.equal(receipt.payloadId, payloadId);
    await session.retain({
        ...evidence, ...receipt, exit, actualPostCount: posts.length, reconciliationReads: recovery.length,
        authority: 'Owned local HTTP receiver only',
    }, process.env.GITJIG_INSTALLED_CRASH_RECEIPT);
});
