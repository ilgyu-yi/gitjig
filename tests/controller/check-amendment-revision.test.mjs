import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { amendmentModel, correct } from './check-amendment-fixture.mjs';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';

test('actual owner value3→4 AFTER failed check re-admits SAME W and retains old failure with authorized-revision proof', { timeout: 30000 }, async () => {
    const runtimeProfile = configuredRuntimeProfile();
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'check-revision-'));
    const home = path.join(root, 'home');
    const source = path.join(root, 'source');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(path.join(source, 'check.cjs'), correct);
    const c = await openController({ installationHome: home, runtimeProfile });
    process.env.TMPDIR = path.join(home, 'artifacts');
    let passed = false;
    try {
        await c.registerProject({ id: 'P', sourceRoot: source });
        const begin = await c.beginChange({ projectId: 'P', request: 'Consumer exports3', resolutionLimit: 24, executionLimit: 48 });
        const workId = begin.workId;
        const model = amendmentModel({ badInitial: true });
        await c.planChange({ workId, model });
        await c.implementChange({ workId, model });
        const failed = await c.checkChange({ workId });
        assert.equal(failed.phase, 'REPAIR_REQUIRED');
        const old = c.store.all('SELECT * FROM obligations WHERE work=?', workId).find(o => JSON.parse(o.data).kind === 'check');
        const run = failed.launches.find(l => l.role === 'implementer').run;
        const conversation = c.store.one("SELECT conversation FROM conversation_state WHERE json_extract(data,'$.runId')=?", run).conversation;
        const input = await c.queueConversationInput({
            conversationId: conversation,
            expectedGeneration: c.inspectConversation(conversation).generation,
            text: 'Owner changes requirement: now export value4 instead of3.',
            mode: 'idle'
        });
        const ready = await c.driveChange({ workId, model });
        assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
        const resolved = JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?', old.id).data);
        assert.equal(resolved.state, 'resolved');
        assert.equal(resolved.resolution, 'authorized-requirement-revision');
        const plan = c.changeCore.version(ready.planVersion);
        assert.equal(plan.data.amendments[0].ownerInputId, input.inputId);
        assert.equal(plan.data.plan.requirements[0].source, c.store.one('SELECT source FROM conversation_inputs WHERE id=?', input.inputId).source);
        assert.notEqual(ready.candidateVersion, failed.candidateVersion);
        assert.equal(await fs.readFile(path.join(c.changeCore.version(ready.candidateVersion).artifact, 'consumer.cjs'), 'utf8'), 'module.exports=4;\n');
        assert.ok(ready.execution.consumed > failed.execution.consumed);
        assert.equal(ready.execution.reserved, 0);
        assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), 'module.exports=2;\n');
        passed = true;
    } finally {
        await c.close();
        if (passed) await fs.rm(root, { recursive: true, force: true }); else console.error('Preserved ' + root);
    }
});
