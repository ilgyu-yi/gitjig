import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { localIntegration } from './local-integration-fixture.mjs';
import { scripted, settledRoot } from './effect-fixture.mjs';
import { openNativeGit } from '../../dist/effects/index.js';
import { replanAfterRevision, reviseAssignment, toolReceipt } from './assignment-steps-fixture.mjs';

function integrationAgent(targetId) {
    return scripted((context, turn) => {
        if (turn === 0) return { tool: { name: 'conversation_assign', arguments: {
            projectId: 'P', instructions: 'Export3 and preserve the user edit locally', operation: 'change', resultDependency: true,
        } } };
        if (turn === 1 || turn === 3 || turn === 12) {
            const { assignmentId } = toolReceipt(context, turn === 1 ? 'conversation_assign' : 'conversation_integrate');
            return { tool: { name: 'conversation_wait', arguments: { resultHandles: [assignmentId] } } };
        }
        if (turn === 2 || turn === 11) {
            const { assignmentId } = toolReceipt(context, 'conversation_assign');
            return { tool: { name: 'conversation_integrate', arguments: { reviewedAssignmentId: assignmentId, targetId } } };
        }
        if (turn === 4) return { text: 'The context notes will be preserved. The earlier change of scope still needs review.' };
        if (turn >= 5 && turn <= 10) return reviseAssignment(context, turn - 5);
        if (turn === 13) return { tool: { name: 'effect_inspect', arguments: {
            operationId: toolReceipt(context, 'conversation_integrate').operationId,
        } } };
        return { text: 'The original integration is confirmed after rechecking the revised scope.' };
    });
}

test('two new owner inputs stop the send until the original child replans and passes review', { timeout: 180_000 }, async t => {
    const fixture = await localIntegration(t, { delta: ['consumer.cjs', 'check.cjs'] });
    const { root, source, git, gitBinary, initial, dirty, receiver, basisCommit, targetId } = fixture;
    const c = await fixture.reopen({
        interactionDelegation: { projectIds: ['P'], maxAssignments: 4 },
        effectDelegations: [{ projectId: 'P', targetId, operationLimit: 1 }],
    });
    const probe = await openNativeGit({ gitBinary, ownedClientRoot: path.join(root, 'prototype-client') });
    const proto = Object.getPrototypeOf(probe);
    await probe.close();
    const prepare = proto.prepareForwardSend;
    const entered = Promise.withResolvers(), gate = Promise.withResolvers();
    const abort = () => { gate.resolve(); entered.resolve(); };
    t.signal.addEventListener('abort', abort, { once: true });
    let sendAttempts = 0;
    t.mock.method(proto, 'prepareForwardSend', async function (input, signal) {
        const prepared = await prepare.call(this, input, signal);
        if (input.target.targetId === targetId && ++sendAttempts === 1) {
            entered.resolve(input.operationId);
            signal.addEventListener('abort', gate.resolve, { once: true });
            try { if (!signal.aborted) await gate.promise; }
            finally { signal.removeEventListener('abort', gate.resolve); }
        }
        return prepared;
    });
    const { conversationId } = c.createConversation(), model = integrationAgent(targetId);
    await c.queueConversationInput({ conversationId, expectedGeneration: 0, text: 'Export3, review it and integrate only the agent change', mode: 'idle' });
    let first, operationId, workId, oldChild, oldSource, revision, notes;
    try {
        first = await c.runConversation({ conversationId, model });
        assert.equal(first.status, 'waiting');
        operationId = await Promise.race([entered.promise, c.ordinaryCore.drain()]);
        t.signal.throwIfAborted();
        assert.ok(operationId, 'The parent settled before integration preflight');
        workId = c.inspectEffect(operationId).workId;
        oldChild = c.inspectChange(workId);
        oldSource = c.inspectWork(workId).source;
        c.extendResolutionAllowance({ workId, additional: 12, reason: 'Reassess the owner revision and review the new plan.' });
        const input = { conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, mode: 'idle' };
        revision = await c.queueConversationInput({ ...input, text: 'The consumer must export value4 instead of 3.' });
        notes = await c.queueConversationInput({ ...input, text: 'Also retain the existing context notes unchanged.' });
    } finally {
        gate.resolve();
        t.signal.removeEventListener('abort', abort);
    }
    await c.ordinaryCore.drain();
    const refused = c.inspectEffect(operationId);
    assert.equal(refused.phase, 'REFUSED', JSON.stringify(refused));
    assert.equal((await git('--git-dir=' + receiver, 'rev-parse', 'refs/heads/main')).trim(), basisCommit);
    const sendCount = () => c.store.one("SELECT COUNT(*) AS n FROM effect_receipts WHERE operation=? AND kind='send'", operationId).n;
    assert.equal(sendCount(), 0);
    assert.equal(c.inspectChange(workId).reviewReady, false);
    const inherited = () => c.store.all("SELECT * FROM conversation_inputs WHERE work=? AND json_extract(data,'$.inheritedOwnerSource') IS NOT NULL ORDER BY rowid", workId);
    const held = inherited();
    assert.equal(held.length, 2);
    assert.deepEqual(new Set(held.map(i => i.source)), new Set([revision.sourceId, notes.sourceId]));
    assert.ok(held.every(i => i.state === 'DISPATCHED_WORKFLOW'));
    c.effectsCore.recover();
    assert.deepEqual(inherited(), held);

    // Only the latest input owns the pending wait. The earlier request stays queued.
    const acknowledged = await c.runConversation({ conversationId, model, initialInputId: notes.inputId });
    assert.equal(acknowledged.status, 'delivered');
    assert.equal(c.inspectEffect(operationId).phase, 'REFUSED');
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', notes.inputId).state, 'CONSUMED');
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', revision.inputId).state, 'QUEUED');
    await replanAfterRevision(c, { conversationId, model, workId, revision });
    assert.ok(settledRoot(c, conversationId, first.workId, 7));
    assert.equal(c.inspectEffect(operationId).phase, 'CONFIRMED');
    assert.equal(sendCount(), 1);
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', targetId).n, 1);
    assert.equal(c.store.one("SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=? AND json_extract(data,'$.operation')='change'", conversationId).n, 1);
    assert.deepEqual(c.inspectWork(workId).source, oldSource);
    const current = c.inspectChange(workId);
    assert.ok(current.execution.consumed > oldChild.execution.consumed);
    assert.equal(current.execution.limit, oldChild.execution.limit);
    assert.notEqual(current.planVersion, oldChild.planVersion);
    assert.ok(c.interactionCore.impacts(workId).every(i => !i.data.effectHold));
    assert.ok(c.store.all("SELECT * FROM effect_receipts WHERE operation=? AND kind='source-fit-reentry'", operationId).length);
    assert.equal(await git('--git-dir=' + receiver, 'show', 'refs/heads/main:consumer.cjs'), initial.replace('exports=2', 'exports=4'));
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), dirty);
});
