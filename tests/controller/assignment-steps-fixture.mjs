import assert from 'node:assert/strict';

export function toolReceipt(context, name) {
    const result = context.messages.findLast(m => m.role === 'toolResult' && m.toolName === name);
    if (!result) throw new Error('Missing tool result for ' + name);
    const raw = result.content.filter(item => item.type === 'text').map(item => item.text).join('');
    if (result.isError) throw new Error(name + ' failed: ' + raw);
    return JSON.parse(raw);
}

// An owner revision invalidates the review. Its first assessment classifies the
// scope change. A separate instruction then requests a plan against that scope.
export function reviseAssignment(context, step) {
    const assignment = toolReceipt(context, 'conversation_assign');
    const { conversationId, assignmentId } = assignment;
    if (step === 0 || step === 3) {
        return { tool: { name: 'conversation_status', arguments: { conversationId } } };
    }
    if (step === 1) {
        const status = toolReceipt(context, 'conversation_status');
        return { tool: { name: 'conversation_assign', arguments: {
            conversationId, observedDirectionRevision: status.directionRevision, projectId: 'P',
            operation: 'change', resultDependency: true,
            instructions: 'Apply the owner requirement for value4 to the original consumer and its checker. Preserve the context notes.',
        } } };
    }
    if (step === 2) {
        return { tool: { name: 'conversation_wait', arguments: { resultHandles: [assignmentId] } } };
    }
    if (step === 4) {
        const status = toolReceipt(context, 'conversation_status');
        const current = status.assignments.find(a => a.assignmentId === assignmentId);
        const { tool, nextAction, ...identity } = current.reentry;
        assert.equal(tool, 'conversation_assign');
        assert.equal(identity.conversationId, conversationId);
        assert.equal(identity.assignmentId, assignmentId);
        return { tool: { name: tool, arguments: {
            ...identity, resultDependency: true,
            instructions: 'Replan on the original work. Recheck the revised value4 behavior, preserve context notes, and obtain independent review.',
        } } };
    }
    assert.equal(step, 5);
    assert.equal(assignment.reentry, true);
    return { tool: { name: 'conversation_wait', arguments: assignment.wait } };
}

export async function replanAfterRevision(c, { conversationId, model, workId, revision }) {
    const revised = await c.runConversation({ conversationId, model, initialInputId: revision.inputId });
    assert.equal(revised.status, 'waiting');
    await c.ordinaryCore.drain();
    const view = c.inspectChange(workId);
    assert.equal(view.phase, 'BLOCKED', JSON.stringify(view.blocked));
    assert.match(view.blocked.join(), /scope change requires fresh planning/);
    assert.equal(view.reviewReady, false);

    const request = await c.queueConversationInput({
        conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, mode: 'idle',
        text: 'Replan for value4 on the original work. Include a fresh check that the consumer returns 4 and retain existing context notes. Keep the original destination.',
    });
    const retry = await c.runConversation({ conversationId, initialInputId: request.inputId, model });
    assert.equal(retry.status, 'waiting');
    await c.ordinaryCore.drain();
    for (const { inputId, sourceId } of [revision, request]) {
        const input = c.store.one('SELECT source, state FROM conversation_inputs WHERE id=? AND conversation=?', inputId, conversationId);
        assert.equal(input.source, sourceId);
        assert.equal(input.state, 'CONSUMED');
    }
    assert.equal(c.inspectChange(workId).reviewReady, true);
}
