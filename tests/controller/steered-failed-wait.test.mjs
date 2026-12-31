import test from 'node:test';
import assert from 'node:assert/strict';
import { failedWaitWorld } from './original-failed-wait-fixture.mjs';
import { scripted } from './effect-fixture.mjs';
import { acceptedWaitDirection, captureWaitDirection } from '../../dist/controller/wait-direction.js';
import { originalFailedWaitOutcome } from '../../dist/controller/original-wait-outcome.js';
import { recordedDelegatedResultText } from '../../dist/ui/recorded-delegated-result.js';
import { openController } from '../../dist/controller/index.js';

const metadata = f => JSON.parse(f.c.store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data);

test('consumed same-run steering preserves original failed-WAIT diagnosis despite an unrelated held goal', {timeout: 20000}, async t => {
    let goalBefore, priorGoal, diagnosedResult;
    const f = await failedWaitWorld(t, {
        originalGovernedDispatch: true,
        steerBeforeWait: 'Operational failure itself also needs repair; retain both obligations.',
        onContinuation(context, _turn, text) {
            const outcome = JSON.parse(text.slice(text.indexOf(': ') + 2))[0];
            const latestUser = context.messages.findLastIndex(message => message.role === 'user');
            const read = context.messages.slice(latestUser + 1).find(message => message.role === 'toolResult' && message.toolName === 'conversation_result');
            if (!read) return {tool: {name: 'conversation_result', arguments: {resultId: outcome.resultId}}};
            assert.equal(read.isError, false);
            diagnosedResult = JSON.parse(read.content.filter(part => part.type === 'text').map(part => part.text).join(''));
            assert.equal(diagnosedResult.result.reviewReady, false);
            assert.equal(diagnosedResult.result.candidateVersion, null);
            assert.ok(diagnosedResult.result.blocked.includes('Controlled original source-fit diagnostic'));
            return {text: 'The original planning work stopped before a candidate. Its retained source-fit diagnostic is available for original-work recovery.'};
        },
        async beforeAssignment({c, parent}) {
            const g = c.createGoal({endpoint:'response',conversationId: parent, objective: 'Keep the original owner goal pending',
                criteria: ['No implicit owner reconciliation'], turnLimit: 6});
            const model = scripted((_context, turn) => turn === 0 ? {tool: {name: 'goal_progress', arguments: {
                disposition: 'need-owner', plan: 'Wait for owner clarification', nextAction: 'Reconcile owner intent',
                reason: 'Controlled retained owner hold', resultIds: [],
            }}} : {text: 'The retained goal needs owner input.'});
            c.startGoal({goalId: g.goalId, expectedRevision: g.revision, model});
            priorGoal = await c.waitGoal(g.goalId);
            await c.goalCore.drain(g.goalId);
            assert.equal(priorGoal.state, 'WAITING_INPUT');
            goalBefore = c.store.all('SELECT * FROM goal_attempts WHERE goal=? ORDER BY ordinal', g.goalId);
        },
    });
    const before = metadata(f), actor = before.sourceIdentity, s = f.c.store;
    assert.equal(before.acceptedWaitDirection.revision, actor.directionRevision + 1);
    assert.equal(f.c.goals.dependencyAdmission(f.parent).kind, 'ordinary', 'The earlier held goal does not own this ordinary WAIT');
    assert.equal(f.c.inspectConversationWait(f.parent).directionRevision, before.acceptedWaitDirection.revision);
    assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?', f.steeringReceipt.inputId).state, 'CONSUMED');
    const childRuns = s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', f.children[0].workId);
    const childBudget = s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY rowid', f.children[0].workId);
    await f.settle();
    assert.equal(f.continuations.length, 1);
    assert.equal(diagnosedResult.resultId, afterResultId(f));
    assert.match(f.continuations[0], /UNAVAILABLE/);
    assert.equal(f.c.inspectConversation(f.parent).state, 'IDLE');
    const after = metadata(f);
    assert.deepEqual(after.explicitContinuation.sourceIdentity, actor, 'Never rewrite the original native actor');
    assert.deepEqual(after.explicitContinuation.acceptedWaitDirection, before.acceptedWaitDirection);
    assert.equal(s.one('SELECT state FROM conversation_assignments WHERE id=?', f.children[0].assignmentId).state, 'UNAVAILABLE');
    assert.deepEqual(s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', f.children[0].workId), childRuns);
    assert.deepEqual(s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY rowid', f.children[0].workId), childBudget);
    assert.deepEqual(s.all('SELECT * FROM goal_attempts WHERE goal=? ORDER BY ordinal', priorGoal.goalId), goalBefore);
    assert.equal(f.c.inspectGoal(priorGoal.goalId).state, 'WAITING_INPUT');
    f.c.ordinary.resumeAuthorized(); await f.c.ordinary.drain();
    assert.equal(f.continuations.length, 1, 'Diagnosis is a single original-parent continuation, never a child retry');
    f.pass();
});

function afterResultId(f) {
    return JSON.parse(f.c.store.one('SELECT data FROM conversation_assignments WHERE id=?', f.children[0].assignmentId).data).resultId;
}

test('changed consumed-input custody and a newer post-WAIT direction cannot inherit continuation', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {originalGovernedDispatch: true, automatic: false, steerBeforeWait: 'Clarify the same original task.'});
    const saved = metadata(f), actor = saved.sourceIdentity, s = f.c.store;
    assert.equal(acceptedWaitDirection(s, actor, saved), f.steeringReceipt.directionRevision);
    const input = s.one('SELECT * FROM conversation_inputs WHERE id=?', f.steeringReceipt.inputId);
    for (const state of ['QUEUED', 'NATIVE_PENDING', 'RECONCILIATION_REQUIRED']) {
        s.run('UPDATE conversation_inputs SET state=? WHERE id=?', state, input.id);
        assert.equal(acceptedWaitDirection(s, actor, saved), undefined);
        assert.throws(() => captureWaitDirection(s, actor, f.steeringReceipt.directionRevision), /consumed owner input/);
    }
    s.run('UPDATE conversation_inputs SET state=? WHERE id=?', input.state, input.id);
    const run = s.one('SELECT data FROM runs WHERE id=?', actor.runId), rd = JSON.parse(run.data);
    s.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({...rd, routedInputs: []}), actor.runId);
    assert.equal(acceptedWaitDirection(s, actor, saved), undefined, 'Another run consuming the input supplies no original route');
    s.run('UPDATE runs SET data=? WHERE id=?', run.data, actor.runId);
    assert.equal(acceptedWaitDirection(s, actor, saved), f.steeringReceipt.directionRevision);
    await f.settle();
    assert.equal(originalFailedWaitOutcome(s, f.parent, f.children[0].assignmentId).state, 'deliverable');
    const {acceptedWaitDirection: _receipt, ...legacy} = saved;
    s.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify(legacy), f.parent);
    assert.equal(originalFailedWaitOutcome(s, f.parent, f.children[0].assignmentId).state, 'held', 'The reproduced original actor-only check loses this legitimate WAIT');
    assert.equal(f.c.inspectConversationWait(f.parent), undefined);
    s.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify(saved), f.parent);
    await f.c.queueConversationInput({conversationId: f.parent, expectedGeneration: f.c.inspectConversation(f.parent).generation,
        text: 'A newer owner direction after WAIT must retain its own hold.', mode: 'idle'});
    assert.equal(originalFailedWaitOutcome(s, f.parent, f.children[0].assignmentId).state, 'held');
    assert.equal(f.c.inspectConversationWait(f.parent), undefined);
    assert.equal(f.continuations.length, 0);
    const text = recordedDelegatedResultText(f.c.inspectRecordedDelegatedResults(f.parent), 'en', 120);
    assert.match(text, /blocked/i);
    assert.match(text, /candidate/i);
    assert.match(text, /\/result --delegated/);
    f.pass();
});

test('reopening retains the same steered WAIT outcome and original explicit-model route', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {originalGovernedDispatch: true, automatic: false, steerBeforeWait: 'Keep the same task and its original evidence.'});
    await f.settle();
    const prior = metadata(f), home = f.c.applicationHome();
    await f.c.close();
    const c = await openController({installationHome: home});
    try {
        assert.equal(c.inspectConversationWait(f.parent).directionRevision, prior.acceptedWaitDirection.revision);
        assert.equal(originalFailedWaitOutcome(c.store, f.parent, f.children[0].assignmentId).state, 'deliverable');
        const recorded = c.inspectRecordedDelegatedResults(f.parent);
        assert.match(recordedDelegatedResultText(recorded, 'en', 100), /blocked/i);
        const originalRuns = c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', f.children[0].workId);
        assert.equal((await c.runConversation({conversationId: f.parent, model: f.model})).status, 'delivered');
        assert.equal(f.continuations.length, 1);
        assert.deepEqual(c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', f.children[0].workId), originalRuns);
        f.pass();
    } finally { await c.close(); }
});
