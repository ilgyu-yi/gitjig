import test from 'node:test';
import assert from 'node:assert/strict';
import { withRefusedSummary } from './publication-recovery-fixture.mjs';

test('owner input supersedes the queued refusal during history validation without charging another run', { timeout: 180_000 }, t =>
    withRefusedSummary(async ({ c, conversationId, first, agent, op, occurrence, server }) => {
        const model = agent.model;
        const parentRuns = () => c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?', first.workId).n;
        const before = c.inspectWork(first.workId).allowance, runs = parentRuns();
        await assert.rejects(c.runConversation({ conversationId, model, initialInputId: 'not-the-retained-owner-input' }),
            /WAIT input lacks current owner attribution/);
        const state = () => JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId).data);
        assert.equal(state().continuationAuthorized, true);

        const gate = Promise.withResolvers(), entered = Promise.withResolvers();
        const abort = () => gate.resolve();
        t.signal.addEventListener('abort', abort, { once: true });
        const validate = c.validatePredecessor.bind(c);
        t.mock.method(c, 'validatePredecessor', async workId => {
            await validate(workId);
            // Select the validation after the diagnostic input was prepared.
            const receipt = state().explicitContinuation;
            if (workId === first.workId && receipt?.waitHandles?.includes(JSON.parse(op.data).assignmentId)) {
                entered.resolve(receipt.inputId);
                await gate.promise;
            }
        });
        const attempt = c.runConversation({ conversationId, model }).then(value => ({ value }), error => ({ error }));
        let owner, diagnostic;
        try {
            const stage = await Promise.race([entered.promise, attempt]);
            assert.equal(typeof stage, 'string', String(stage?.error ?? 'The history boundary was skipped'));
            diagnostic = stage;
            owner = await c.queueConversationInput({
                conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, mode: 'idle',
                text: 'Stop publication. Preserve the pending finding and wait for my revised scope.',
            });
        } finally {
            gate.resolve();
            t.signal.removeEventListener('abort', abort);
        }
        const outcome = await attempt;
        assert.match(String(outcome.error), /input changed|dependency result changed/i);
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', owner.inputId).state, 'QUEUED');
        const conflicts = c.store.all(`SELECT i.id FROM conversation_inputs i JOIN sources s ON s.id=i.source
            WHERE i.conversation=? AND i.state='CONFLICTED' AND json_extract(s.origin,'$.kind')='agent-conversation-input'`, conversationId);
        assert.deepEqual(conflicts.map(row => row.id), [diagnostic]);
        assert.deepEqual(c.inspectWork(first.workId).allowance, before);
        assert.equal(parentRuns(), runs);
        assert.equal(agent.judgments, 1);
        assert.equal(server.rows.length, 1);
        assert.equal(c.inspectPublication(op.id).phase, 'REFUSED');
        assert.equal(JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?', occurrence.id).data).state, 'pending');
    }));
