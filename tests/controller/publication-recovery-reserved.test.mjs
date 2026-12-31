import test from 'node:test';
import assert from 'node:assert/strict';
import { withRefusedSummary } from './publication-recovery-fixture.mjs';

test('cancellation withdraws a reserved refusal before the native prompt', { timeout: 180_000 }, t =>
    withRefusedSummary(async ({ c, op, alias, agent, conversationId, server }) => {
        const reached = Promise.withResolvers(), release = Promise.withResolvers();
        const abort = () => release.resolve();
        t.signal.addEventListener('abort', abort, { once: true });
        const deliver = c.interactionCore.deliverNotices.bind(c.interactionCore);
        t.mock.method(c.interactionCore, 'deliverNotices', async id => {
            if (id === conversationId) {
                const state = c.store.one('SELECT data FROM conversation_state WHERE conversation=?', id);
                const receipt = JSON.parse(state.data).explicitContinuation;
                if (receipt?.newRunId && receipt.waitHandles.includes(alias.id)) {
                    reached.resolve(receipt);
                    await release.promise;
                }
            }
            return deliver(id);
        });
        const attempt = c.runConversation({ conversationId, model: agent.model }).then(value => ({ value }), error => ({ error }));
        let receipt;
        try {
            receipt = await Promise.race([reached.promise, attempt]);
            assert.ok(receipt.newRunId, String(receipt.error ?? 'No diagnostic reservation'));
            assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'INITIAL_RESERVED');
            await c.cancelWork({ workId: op.work, expectedEpoch: c.inspectWork(op.work).epoch });
        } finally {
            release.resolve();
            t.signal.removeEventListener('abort', abort);
        }
        await attempt;
        await c.ordinaryCore.drain();
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'CANCELLED');
        assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', alias.id).state, 'CANCELLED');
        assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', alias.id).state, 'CANCELLED');
        const run = c.store.one('SELECT * FROM runs WHERE id=?', receipt.newRunId);
        assert.notEqual(run.reservation, 'reserved');
        assert.ok(!JSON.parse(run.data).modelDispatchAttempted);
        assert.equal(c.store.one("SELECT COUNT(*) AS n FROM observations WHERE run=? AND json_extract(data,'$.type')='native-user-boundary'",
            receipt.newRunId).n, 0);
        assert.equal(agent.judgments, 1);
        assert.equal(server.rows.length, 1);
    }));
