import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { localIntegration, prepareReviewedIntegration } from './local-integration-fixture.mjs';
import { scripted, settledRoot } from './effect-fixture.mjs';
import { toolReceipt } from './assignment-steps-fixture.mjs';

export async function exerciseLocalIntegration(t, options = {}) {
    const fixture = await localIntegration(t, options);
    const { home, root, projectId } = fixture;
    const { git, source, initial, dirty, receiver, targetId, basisCommit, reopen, addReceiver } = fixture;
    let { c } = fixture;
    const { workId, model, prepared, derived } = await prepareReviewedIntegration(fixture);
    const current = await c.changeCore.currentEvidence(workId),
        selectedReview = derived.launches.find(l => l.role === 'reviewer' && l.data.inputVersions.candidate === derived.candidateVersion);
    c.store.run('UPDATE role_launches SET status=? WHERE id=?', 'UNUSABLE', selectedReview.id);
    assert.throws(() => c.changeCore.assertCurrentEvidence(current), /review|roster|eligible|complete/i);
    const stale = await c.dispatchIntegration({ operationId: prepared.operationId });
    assert.equal(stale.phase, 'REFUSED');
    assert.equal(c.store.all("SELECT * FROM effect_receipts WHERE operation=? AND kind='send'", prepared.operationId).length, 0);
    assert.equal((await git('--git-dir=' + receiver, 'rev-parse', 'refs/heads/main')).trim(), basisCommit);
    c.store.run('UPDATE role_launches SET status=? WHERE id=?', selectedReview.status, selectedReview.id);
    const recovered = await c.prepareIntegration({ workId, targetId, model, operationId: prepared.operationId });
    assert.equal(recovered.phase, 'RESERVED', JSON.stringify(recovered));
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', workId).n, 1);
    const sent = await c.dispatchIntegration({ operationId: prepared.operationId });
    assert.equal(sent.phase, 'CONFIRMED', JSON.stringify(sent));
    assert.equal(await git('--git-dir=' + receiver, 'show', 'refs/heads/main:consumer.cjs'), initial.replace('exports=2', 'exports=3'));
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), dirty);
    assert.equal(c.store.all("SELECT * FROM effect_receipts WHERE operation=? AND kind='send'", prepared.operationId).length, 1);
    c = await reopen();
    assert.equal(c.inspectEffect(prepared.operationId).phase, 'CONFIRMED');
    assert.equal((await c.reconcileEffect({ operationId: prepared.operationId })).phase, 'CONFIRMED');
    assert.equal(c.store.all("SELECT * FROM effect_receipts WHERE operation=? AND kind='send'", prepared.operationId).length, 1);

    const { receiver: agentReceiver, targetId: agentTarget } = await addReceiver('agent-receiver.git');
    c = await reopen({
        interactionDelegation: { projectIds: [projectId], maxAssignments: 4 },
        effectDelegations: [{ projectId, targetId: agentTarget, operationLimit: 1 }],
    });
    const parent = c.createConversation(), agent = scripted((context, turn) => {
        const receipt = name => toolReceipt(context, name);
        if (turn === 0)
            return {
                tool: {
                    name: 'conversation_assign',
                    arguments: {
                        projectId,
                        instructions: 'Export3 and publish only agent delta; preserve user local edit locally',
                        operation: 'change',
                        resultDependency: true
                    }
                }
            };
        if (turn === 1)
            return {
                tool: { name: 'conversation_wait', arguments: { resultHandles: [receipt('conversation_assign').assignmentId] } }
            };
        if (turn === 2)
            return {
                tool: {
                    name: 'conversation_integrate',
                    arguments: { reviewedAssignmentId: receipt('conversation_assign').assignmentId, targetId: agentTarget }
                }
            };
        if (turn === 3)
            return {
                tool: { name: 'conversation_wait', arguments: { resultHandles: [receipt('conversation_integrate').assignmentId] } }
            };
        if (turn === 4) return {
            tool: {
                name: 'conversation_assign',
                arguments: {
                    projectId,
                    instructions: 'Second independent reviewed task exports3 using existing consumer',
                    operation: 'change',
                    resultDependency: true
                }
            }
        };
        if (turn === 5) return { tool: { name: 'conversation_wait', arguments: { resultHandles: [receipt('conversation_assign').assignmentId] } } };
        if (turn === 6) return {
            tool: {
                name: 'conversation_integrate',
                arguments: { reviewedAssignmentId: receipt('conversation_integrate').assignmentId, targetId: agentTarget }
            }
        };
        if (turn === 7) return {
            tool: {
                name: 'conversation_integrate',
                arguments: { reviewedAssignmentId: receipt('conversation_assign').assignmentId, targetId: agentTarget }
            }
        };
        return {
            text: 'Actual result received; effect alias is not original provenance and cumulative operation cap blocks second child integration'
        };
    });
    await c.queueConversationInput({
        conversationId: parent.conversationId,
        expectedGeneration: 0,
        text: 'ROOT create reviewed child and integrate to explicitly granted local target ' + agentTarget,
        mode: 'idle'
    });
    const parentFirst = await c.runConversation({ conversationId: parent.conversationId, model: agent });
    assert.equal(parentFirst.status, 'waiting');
    await c.ordinaryCore.drain();
    assert.ok(settledRoot(c, parent.conversationId, parentFirst.workId, 4), 'Final parent response/result/run must actually settle before assertions/close');
    const integrated = c.store.one('SELECT * FROM effect_operations WHERE target=?', agentTarget);
    assert.equal(
        integrated?.phase,
        'CONFIRMED',
        JSON.stringify({
            integrated,
            assignments: c.store.all('SELECT * FROM conversation_assignments'),
            parent: c.inspectConversation(parent.conversationId),
            runs: c.inspectWork(parentFirst.workId).runs
        })
    );
    assert.equal(c.inspectWork(parentFirst.workId).allowance.consumed, 4);
    const alias = c.store.one("SELECT * FROM conversation_assignments WHERE json_extract(data,'$.effectOperationId')=?", integrated.id);
    assert.equal(alias.state, 'COMPLETE');
    assert.equal(alias.work, integrated.work);
    assert.equal(c.inspectChange(integrated.work).reviewReady, true);
    assert.equal(c.store.one('SELECT root FROM effect_delegations WHERE id=?', integrated.grant_id).root, parentFirst.workId);
    assert.equal(c.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state IN ('ADMITTED','QUARANTINED')").n, 0);
    assert.equal(await git('--git-dir=' + agentReceiver, 'show', 'refs/heads/main:consumer.cjs'), initial.replace('exports=2', 'exports=3'));
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), dirty);
    const rootHistory = await c.getConversationHistory(parent.conversationId);
    const integrationMessages = rootHistory.sessionManager.getEntries()
        .filter(entry => entry.type === 'message' && entry.message.role === 'toolResult' && entry.message.toolName === 'conversation_integrate')
        .map(entry => entry.message);
    const refusals = integrationMessages.filter(message => message.isError)
        .map(message => message.content.filter(part => part.type === 'text').map(part => part.text).join(''));
    assert.deepEqual(refusals, [
        'Actual bounded completed governed reviewed assignment required',
        'Cumulative original-root integration operation allowance exhausted',
    ]);
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', agentTarget).n, 1);

    // A new coordinator cannot borrow the original task's grant.
    const foreign = c.createConversation();
    const original = c.store.one("SELECT * FROM conversation_assignments WHERE work=? AND json_extract(data,'$.operation')='change'", integrated.work);
    const counts = () => ({
        operations: c.store.one('SELECT COUNT(*) AS n FROM effect_operations').n,
        aliases: c.store.one("SELECT COUNT(*) AS n FROM conversation_assignments WHERE json_extract(data,'$.operation')='effect-prepare'").n,
    });
    const beforeForeign = counts();
    await c.queueConversationInput({
        conversationId: foreign.conversationId, expectedGeneration: 0, mode: 'idle',
        text: 'Try to integrate another owner’s reviewed task.',
    });
    const foreignResult = await c.runConversation({
        conversationId: foreign.conversationId,
        model: scripted((_context, turn) => turn === 0
            ? {
                tool: { name: 'conversation_integrate', arguments: { reviewedAssignmentId: original.id, targetId: agentTarget } }
            }
            : { text: 'Integration refused.' }),
    });
    assert.equal(foreignResult.status, 'delivered');
    const foreignHistory = await c.getConversationHistory(foreign.conversationId);
    assert.ok(foreignHistory.sessionManager.getEntries().some(e =>
        e.type === 'message' && e.message.role === 'toolResult' && e.message.isError &&
        JSON.stringify(e.message).includes('Captured coordinator outside original owner grant lineage')));
    assert.deepEqual(counts(), beforeForeign);

    // Cancelling the alias leaves its parent, its sibling, and the observed send intact.
    const originalWork = c.inspectWork(integrated.work);
    const rootEpoch = c.inspectWork(parentFirst.workId).epoch;
    const siblings = c.store.all("SELECT * FROM conversation_assignments WHERE source_conversation=? AND json_extract(data,'$.operation')='change'", parent.conversationId);
    const other = siblings.find(a => a.work !== integrated.work);
    const otherBefore = c.inspectWork(other.work);
    await c.cancelAssignment({ assignmentId: alias.id, reason: 'Stop this integration task without cancelling its coordinator' });
    assert.equal(c.inspectWork(integrated.work).state, 'CANCELLED');
    assert.equal(c.inspectWork(integrated.work).epoch, originalWork.epoch + 1);
    assert.equal(c.inspectWork(parentFirst.workId).epoch, rootEpoch);
    assert.notEqual(c.inspectWork(parentFirst.workId).state, 'CANCELLED');
    assert.deepEqual(c.inspectWork(other.work), otherBefore);
    const observed = c.inspectEffect(integrated.id);
    assert.equal(observed.phase, 'CONFIRMED');
    assert.equal(observed.transportOutcome, 'native-success');
    assert.equal(observed.observedOutcome, 'contains-integration');

    const conditionalSends = c.store.one(
        "SELECT COUNT(*) AS n FROM effect_receipts WHERE operation IN (?,?) AND kind='send'", prepared.operationId, integrated.id
    ).n;
    assert.equal(conditionalSends, 2);
    const evidence = {
        home, root, projectId, sourcePreserved: await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8') === dirty,
        ownerWork: workId, ownerOperation: prepared.operationId, coordinatorWork: parentFirst.workId,
        agentWork: integrated.work, agentOperation: integrated.id, conditionalSends,
        ownerHead: (await git('--git-dir=' + receiver, 'rev-parse', 'refs/heads/main')).trim(),
        agentHead: (await git('--git-dir=' + agentReceiver, 'rev-parse', 'refs/heads/main')).trim(),
    };
    assert.equal(evidence.sourcePreserved, true);
    const receipt = path.join(root, 'integration.json');
    await fs.writeFile(receipt, JSON.stringify(evidence, null, 2) + '\n');
    return { receipt, evidence };
}
