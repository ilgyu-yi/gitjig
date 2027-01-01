import test from 'node:test';
import assert from 'node:assert/strict';
import { originalFailedWaitOutcome } from '../../dist/controller/original-wait-outcome.js';
import { withRefusedSummary } from './publication-recovery-fixture.mjs';

test('inspection of a refused summary needs the original wait, publication, judgment and software evidence', { timeout: 180_000 }, t =>
    withRefusedSummary(async ({ c, conversationId, first, alias, op, occurrence, agent, server }) => {
        const store = c.store;
        const status = () => originalFailedWaitOutcome(store, conversationId, alias.id, 'direct').state;
        const { source, resultId } = JSON.parse(alias.data);
        const { launchId } = JSON.parse(occurrence.data);
        const { run } = store.one('SELECT run FROM role_launches WHERE id=?', launchId);
        const reading = () => ({
            inputs: store.all('SELECT * FROM conversation_inputs WHERE conversation=? ORDER BY rowid', conversationId),
            parent: c.inspectWork(first.workId),
            child: c.inspectWork(op.work),
            obligations: store.all('SELECT * FROM obligations WHERE work=? ORDER BY rowid', op.work),
            assignments: store.all('SELECT * FROM conversation_assignments ORDER BY rowid'),
            dependencies: store.all('SELECT * FROM conversation_dependencies ORDER BY rowid'),
        });
        const before = reading();
        assert.equal(originalFailedWaitOutcome(store, conversationId, alias.id).state, 'held');
        assert.equal(status(), 'deliverable');
        const review = c.inspectPublicationWait(conversationId);
        assert.equal(review.operationId, op.id);
        const request = { conversationId, model: agent.model };
        c.ordinaryCore.resumeAuthorized();
        await c.ordinaryCore.drain();
        await assert.rejects(c.admitConversation(request, 'goal'), /WAIT continuation/);
        assert.deepEqual(reading(), before);
        assert.equal(c.inspectConversation(conversationId).state, 'WAITING');

        for (const [name, sql, id] of [
            ['forged wait', "UPDATE conversation_state SET data=json_set(data,'$.continuationAuthorized',0) WHERE conversation=?", conversationId],
            ['changed owner direction', 'UPDATE conversation_state SET direction=direction+1 WHERE conversation=?', conversationId],
            ['uncertain cleanup', "UPDATE runs SET data=json_set(data,'$.cleanup','unknown') WHERE id=?", source.runId],
            ['unconsumed wait', "UPDATE conversation_inputs SET state='QUEUED' WHERE id=?", source.initialInputId],
            ['wrong actor', "UPDATE conversation_dependencies SET data=json_set(data,'$.source.generation',99) WHERE assignment=?", alias.id],
            ['missing dependency', 'DELETE FROM conversation_dependencies WHERE assignment=?', alias.id],
            ['already resolved', "UPDATE conversation_dependencies SET state='RESOLVED' WHERE assignment=?", alias.id],
            ['missing audience', "UPDATE conversation_results SET data=json_set(data,'$.audience',json('[]')) WHERE id=?", resultId],
            ['mutated outcome', "UPDATE conversation_results SET data=json_set(data,'$.result.phase','CONFIRMED') WHERE id=?", resultId],
            ['wrong reviewed assignment', "UPDATE effect_operations SET data=json_set(data,'$.reviewedAssignmentId','other') WHERE id=?", op.id],
            ['changed work', 'UPDATE works SET epoch=epoch+1 WHERE id=?', op.work],
            ['withdrawn action', "UPDATE effect_delegations SET data=json_set(data,'$.actions',json('[]')) WHERE id=?", op.grant_id],
            ['changed root epoch', "UPDATE effect_delegations SET data=json_set(data,'$.rootEpoch',99) WHERE id=?", op.grant_id],
            ['changed payload project', "UPDATE effect_delegations SET data=json_set(data,'$.projectIds',json('[]')) WHERE id=?", op.grant_id],
            ['different alias', "UPDATE effect_operations SET data=json_set(data,'$.assignmentId','other') WHERE id=?", op.id],
            ['different target conversation', "UPDATE effect_operations SET data=json_set(data,'$.conversationId','other') WHERE id=?", op.id],
            ['wrong coordinator source', "UPDATE effect_operations SET data=json_set(data,'$.origin.source','other') WHERE id=?", op.id],
            ['unknown send', "UPDATE effect_operations SET phase='UNKNOWN' WHERE id=?", op.id],
            ['durable intent', "UPDATE effect_operations SET data=json_set(data,'$.dispatchIntent',1) WHERE id=?", op.id],
            ['different operation', "UPDATE role_launches SET data=json_set(data,'$.operationId','other') WHERE id=?", launchId],
            ['wrong judgment payload', "UPDATE role_launches SET data=json_set(data,'$.inputVersions.payloadHash',lower(hex(zeroblob(32)))) WHERE id=?", launchId],
            ['missing judgment payload', "UPDATE role_launches SET data=json_remove(data,'$.inputVersions.payloadHash') WHERE id=?", launchId],
            ['different sealed bytes', "UPDATE effect_operations SET data=json_set(data,'$.payloadBase64','e30=') WHERE id=?", op.id],
            ['missing judgment history', "UPDATE runs SET data=json_remove(data,'$.historyRef') WHERE id=?", run],
            ['unsettled capacity', "UPDATE capacity_leases SET state='ADMITTED' WHERE run=?", run],
            ['outstanding spending', "UPDATE budgets SET reserved=1 WHERE lineage=? AND kind='execution'", op.work],
            ['different obligation kind', "UPDATE obligations SET data=json_set(data,'$.kind','control') WHERE id=?", occurrence.id],
            ['different occurrence', "UPDATE obligations SET data=json_set(data,'$.occurrence','other') WHERE id=?", occurrence.id],
            ['unrelated work', "UPDATE obligations SET work='other' WHERE id=?", occurrence.id],
            ['different role output', "UPDATE finding_occurrences SET output=(SELECT id FROM role_outputs WHERE id<>finding_occurrences.output LIMIT 1) WHERE id=?", occurrence.id],
            ['missing obligation', 'DELETE FROM obligations WHERE id=?', occurrence.id],
        ]) {
            store.run('SAVEPOINT refusal');
            try {
                store.run(sql, id);
                assert.equal(status(), 'held', name);
            } finally {
                store.run('ROLLBACK TO refusal');
                store.run('RELEASE refusal');
            }
        }
        assert.deepEqual(reading(), before);

        // A contradictory completion label cannot reclassify a refusal.
        store.run("UPDATE conversation_assignments SET state='COMPLETE' WHERE id=?", alias.id);
        try {
            await assert.rejects(c.runConversation(request), /WAIT continuation/);
        } finally {
            store.run("UPDATE conversation_assignments SET state='UNAVAILABLE' WHERE id=?", alias.id);
        }
        assert.deepEqual(reading(), before);

        const queue = () => c.queuePublicationWait(conversationId, review.fingerprint, () => {});
        await assert.rejects(c.queuePublicationWait(conversationId, 'old review', () => {}), /diagnostic changed/);
        // A recorded review-ready result alone cannot stand in for the current checks.
        const selected = store.one("SELECT id FROM check_runs WHERE work=? AND status='pass'", op.work);
        store.run("UPDATE check_runs SET status='fail' WHERE id=?", selected.id);
        try {
            await assert.rejects(c.runConversation(request), /checks|evidence|diagnostic|WAIT continuation/);
            await assert.rejects(queue(), /checks|evidence|diagnostic/);
        } finally {
            store.run("UPDATE check_runs SET status='pass' WHERE id=?", selected.id);
        }
        assert.deepEqual(reading(), before);
        // Changing both stored parent references leaves the comment bytes unchanged.
        // Only the original judgment input identifies the issue it reviewed.
        store.run("UPDATE effect_operations SET data=json_set(data,'$.action.parent.number',2,'$.requestedAction.parent.number',2) WHERE id=?", op.id);
        try {
            assert.equal(c.inspectPublicationWait(conversationId), undefined);
            await assert.rejects(c.runConversation(request), /judgment input changed/);
        } finally {
            store.run('UPDATE effect_operations SET data=? WHERE id=?', op.data, op.id);
        }
        assert.deepEqual(reading(), before);

        // A direction received while the history is opening takes priority over queueing the refusal.
        const validate = c.validatePredecessor.bind(c);
        t.mock.method(c, 'validatePredecessor', async work => {
            await validate(work);
            await c.queueConversationInput({
                conversationId, mode: 'idle', expectedGeneration: c.inspectConversation(conversationId).generation,
                text: 'Hold the comment. I need to revise the scope.',
            });
        });
        await assert.rejects(queue(), /diagnostic changed/);
        const queued = c.inspectConversationInputs(conversationId);
        assert.equal(queued.length, 1);
        assert.match(queued[0].text, /Hold the comment/);
        assert.equal(c.inspectPublicationWait(conversationId), undefined);
        assert.deepEqual(c.inspectWork(first.workId).allowance, before.parent.allowance);
        assert.equal(agent.judgments, 1);
        assert.equal(server.rows.length, 1);
    }));
