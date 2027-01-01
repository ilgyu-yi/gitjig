import assert from 'node:assert/strict';

export async function interruptQueuedAction(t, c, conversationId, model, kind) {
    const view = c.inspectConversation(conversationId), workId = view.workId;
    const first = c.inspectWork(workId).allowance;
    const queued = Promise.withResolvers();
    t.mock.method(c.capacity, 'pump', () => queued.resolve(), {times: 1});
    const action = {conversationId, expectedGeneration: view.generation, model};
    const active = kind === 'bash'
        ? c.executeConversationBash({...action, command: 'printf PRIVATE_ACTION', excludeFromContext: true})
        : c.compactConversation({...action, instructions: 'PRIVATE_ACTION'});
    await Promise.race([queued.promise, active.then(() => assert.fail('Manual action missed the capacity queue'))]);
    assert.equal(c.inspectWork(workId).allowance.reserved, 1);
    await c.interruptConversation({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation});
    const result = await active;
    assert.equal(result.status, 'interrupted');
    const run = c.store.one('SELECT * FROM runs WHERE id=?', result.runId), data = JSON.parse(run.data);
    assert.equal(run.reservation, 'released');
    assert.equal(data.nativeManualAttempted, undefined);
    assert.equal(data.nativeUserBashAttempted, undefined);
    assert.equal(data.admission, 'never-admitted');
    assert.deepEqual(c.inspectWork(workId).allowance, first);
    const input = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', data.initialInputId);
    assert.equal(input.state, 'CONSUMED');
    const settlement = JSON.parse(input.data).manualSettlement;
    assert.equal(settlement.outcome, 'interrupted');
    assert.equal(settlement.kind, 'cancelled-before-dispatch');
    // A released reservation alone cannot prove that an action was never admitted.
    const rollback = new Error('Restore the original lease');
    assert.throws(() => c.store.tx(() => {
        c.store.run("UPDATE conversation_inputs SET state='INITIAL_RESERVED' WHERE id=?", input.id);
        c.store.run("UPDATE capacity_leases SET data=json_set(data,'$.admitted',json('true')) WHERE run=?", run.id);
        assert.equal(c.interactions.settleManualInput(run.id), false);
        throw rollback;
    }), error => error === rollback);
    assert.deepEqual(c.inspectConversationInputs(conversationId), []);
    await c.queueConversationInput({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        text: 'Continue normally', mode: 'idle'});
    const continued = await c.runConversation({conversationId, model});
    assert.equal(continued.status, 'delivered', continued.failure);
    assert.equal(continued.workId, workId);
}
