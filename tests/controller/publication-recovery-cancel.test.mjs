import test from 'node:test';
import assert from 'node:assert/strict';
import { queueDiagnostic, withRefusedSummary } from './publication-recovery-fixture.mjs';

test('cancelling the linked work withdraws the queued refusal before dispatch', { timeout: 180_000 }, t =>
    withRefusedSummary(async fixture => {
        const { c, op, first, agent, server } = fixture;
        const inputId = await queueDiagnostic(t, fixture);
        const parent = c.inspectWork(first.workId);
        await c.cancelWork({ workId: op.work, expectedEpoch: c.inspectWork(op.work).epoch });
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', inputId).state, 'CANCELLED');
        assert.deepEqual(c.inspectWork(first.workId).allowance, parent.allowance);
        assert.notEqual(c.inspectWork(first.workId).state, 'CANCELLED');
        assert.equal(agent.judgments, 1);
        assert.equal(server.rows.length, 1);
    }));
