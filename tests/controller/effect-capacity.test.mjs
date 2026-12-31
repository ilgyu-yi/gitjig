import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { localIntegration } from './local-integration-fixture.mjs';
import { scripted, settledRoot } from './effect-fixture.mjs';
import { toolReceipt } from './assignment-steps-fixture.mjs';

test('two parents waiting on integrations release their slots at capacity two', { timeout: 180_000 }, async t => {
    const fixture = await localIntegration(t, { capacityLimit: 2 });
    const targets = [fixture, await fixture.addReceiver('receiver-two.git')];
    const { git, initial, source, dirty } = fixture;
    const c = await fixture.reopen({
        interactionDelegation: { projectIds: ['P'], maxAssignments: 2 },
        effectDelegations: targets.map(({ targetId }) => ({ projectId: 'P', targetId, operationLimit: 1 })),
    });
    const parents = targets.map(() => c.createConversation());
    const model = scripted((context, turn) => {
        const user = context.messages.find(m => m.role === 'user');
        const raw = user.content.filter(x => x.type === 'text').map(x => x.text).join('');
        const { targetId } = targets[raw.includes('ROOT parallel parent 1') ? 1 : 0];
        if (turn === 0) return { tool: { name: 'conversation_assign', arguments: {
            projectId: 'P', instructions: 'Export3 using existing consumer and preserve local user notes',
            operation: 'change', resultDependency: true,
        } } };
        if (turn === 1 || turn === 3) {
            const { assignmentId } = toolReceipt(context, turn === 1 ? 'conversation_assign' : 'conversation_integrate');
            return { tool: { name: 'conversation_wait', arguments: { resultHandles: [assignmentId] } } };
        }
        if (turn === 2) return { tool: { name: 'conversation_integrate', arguments: {
            reviewedAssignmentId: toolReceipt(context, 'conversation_assign').assignmentId, targetId,
        } } };
        return { text: 'The integration finished after both waits.' };
    });
    for (const [i, parent] of parents.entries()) {
        await c.queueConversationInput({
            conversationId: parent.conversationId, expectedGeneration: 0, text: 'ROOT parallel parent ' + i, mode: 'idle',
        });
    }
    const first = await Promise.all(parents.map(({ conversationId }) => c.runConversation({ conversationId, model })));
    assert.ok(first.every(r => r.status === 'waiting'));
    await c.ordinaryCore.drain();
    for (const [i, run] of first.entries()) {
        assert.ok(settledRoot(c, parents[i].conversationId, run.workId, 3));
        assert.equal(c.inspectWork(run.workId).allowance.consumed, 3);
    }
    const ops = c.store.all('SELECT * FROM effect_operations');
    assert.equal(ops.length, 2);
    assert.ok(ops.every(o => o.phase === 'CONFIRMED'), JSON.stringify(ops));
    assert.notEqual(ops[0].work, ops[1].work);
    assert.notEqual(ops[0].grant_id, ops[1].grant_id);
    assert.equal(c.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state IN ('ADMITTED','QUARANTINED')").n, 0);
    for (const { receiver } of targets) {
        assert.equal(await git('--git-dir=' + receiver, 'show', 'refs/heads/main:consumer.cjs'), initial.replace('exports=2', 'exports=3'));
    }
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), dirty);
});
