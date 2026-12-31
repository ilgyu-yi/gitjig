import test from 'node:test';
import assert from 'node:assert/strict';
import { withRefusedSummary } from './publication-recovery-fixture.mjs';

test('reassessing the same incorrect summary charges one judgment and keeps the original finding', { timeout: 180_000 }, () =>
    withRefusedSummary(async ({ c, op, alias, agent, occurrence, server }) => {
        const before = c.inspectWork(op.work).allowance.consumed;
        const refusal = await c.publicationEngine.runQueued(alias.id, { workId: op.work, model: agent.model });
        assert.equal(refusal.phase, 'REFUSED');
        assert.equal(agent.judgments, 2);
        assert.equal(c.inspectWork(op.work).allowance.consumed, before + 1);
        assert.equal(server.rows.length, 1);
        const obligation = JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?', occurrence.id).data);
        assert.equal(obligation.state, 'pending');
    }));
