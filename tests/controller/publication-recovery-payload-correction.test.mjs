import test from 'node:test';
import assert from 'node:assert/strict';
import { settledRoot } from './effect-fixture.mjs';
import { withRefusedSummary } from './publication-recovery-fixture.mjs';

async function checkSoftwareGuards({ c, op, agent, alias, occurrence, initial }) {
    // Each synthetic change is rolled back on the same reviewed work.
    async function refuse(name, mutate) {
        c.store.run('SAVEPOINT publication_guard');
        try {
            mutate();
            const launches = () => c.store.one('SELECT COUNT(*) AS n FROM role_launches WHERE work=?', op.work).n;
            const count = launches(), allowance = c.inspectWork(op.work).allowance;
            await assert.rejects(c.changeCore.tentativePublicationEvidence(op.id), undefined, name);
            const result = await c.publicationEngine.runQueued(alias.id, { workId: op.work, model: agent.model });
            assert.equal(result.phase, 'REFUSED', name);
            assert.equal(launches(), count, name);
            assert.deepEqual(c.inspectWork(op.work).allowance, allowance, name);
        } finally {
            c.store.run('ROLLBACK TO publication_guard');
            c.store.run('RELEASE publication_guard');
        }
    }
    const { launchId } = JSON.parse(occurrence.data);
    await refuse('incomplete raw findings', () => c.store.run('INSERT INTO obligations VALUES(?,?,?)',
        'probe-raw', op.work, JSON.stringify({ kind: 'raw-findings-incomplete', launchId, state: 'pending' })));
    await refuse('software obligation', () => c.store.run(
        "UPDATE finding_occurrences SET data=json_set(data,'$.finding.requirementId','R1') WHERE id=?", occurrence.id));
    await refuse('sibling publication', () => c.store.run(
        "UPDATE role_launches SET data=json_set(data,'$.operationId',?) WHERE id=?", initial.operationId, launchId));
    await refuse('failed selected check', () => c.store.run("UPDATE check_runs SET status='fail' WHERE work=?", op.work));
    assert.ok(await c.changeCore.tentativePublicationEvidence(op.id));
}

test('one explicit continuation reads the pending finding and corrects only the original publication', { timeout: 180_000 }, () =>
    withRefusedSummary(async fixture => {
        const { c, server, op, agent, alias, occurrence, conversationId, first } = fixture;
        const before = c.inspectWork(op.work).allowance.consumed;
        await checkSoftwareGuards(fixture);
        const inputs = () => c.store.all('SELECT i.*,s.origin FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.conversation=? ORDER BY i.rowid', conversationId);
        const previousInputs = inputs().length;
        const resume = () => c.runConversation({ conversationId, model: agent.model });
        const attempts = await Promise.allSettled([resume(), resume()]);
        const admitted = attempts.filter(a => a.status === 'fulfilled');
        assert.equal(admitted.length, 1, JSON.stringify(attempts.map(a => String(a.reason))));
        assert.equal(attempts.filter(a => a.status === 'rejected').length, 1);
        assert.equal(admitted[0].value.workId, first.workId);
        assert.equal(admitted[0].value.status, 'waiting');
        await c.ordinaryCore.drain();
        assert.ok(settledRoot(c, conversationId, first.workId, 4), JSON.stringify(c.inspectPublication(op.id)));
        assert.equal(agent.judgments, 2);
        const final = c.inspectPublication(op.id);
        assert.equal(final.phase, 'CONFIRMED', JSON.stringify(final));
        assert.equal(final.operationId, op.id);
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', op.work).n, 1);
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_delegations WHERE root=?', first.workId).n, 1);
        assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', alias.id).state, 'RESOLVED');
        assert.equal(server.rows.length, 2);
        assert.ok(server.rows[1].body.includes('Consumer exports3 (corrected from actual independent finding ' + occurrence.id));
        assert.equal(JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?', occurrence.id).data).state, 'resolved');
        assert.ok(c.inspectChange(op.work).reviewReady);
        assert.equal(c.inspectWork(op.work).allowance.consumed, before + 3);
        const added = inputs().slice(previousInputs);
        assert.ok(added.length >= 1);
        assert.ok(added.every(i => JSON.parse(i.origin).kind === 'agent-conversation-input'));
    }));
