import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {failedWaitWorld} from './original-failed-wait-fixture.mjs';
import {openController} from '../../dist/controller/index.js';
import {originalFailedWaitOutcome} from '../../dist/controller/original-wait-outcome.js';
import {projectCommands} from '../../dist/ui/project-commands.js';
import {reviewConversationInputs} from '../../dist/ui/input-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

// Exercise the actual WAIT and admission transactions. Interpose only at
// the asynchronous work that separates enqueue, reservation and native prompt.
async function atWaitAdmission(f, reserved, act, drive = () => f.settle()) {
    const {completed, capacity} = f.c.ordinary.h;
    const host = reserved ? capacity : completed, key = reserved ? 'acquire' : 'beforeFresh', original = host[key];
    const {store} = f.c;
    let captured, failure;
    host[key] = async function (...args) {
        const result = await original.apply(this, args);
        const receipt = JSON.parse(store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data).explicitContinuation;
        if (!captured && receipt?.inputId) {
            captured = store.one('SELECT * FROM conversation_inputs WHERE id=?', receipt.inputId);
            try { await act(receipt); }
            catch (error) { failure = error; }
        }
        return result;
    };
    try { await drive(); }
    finally { host[key] = original; }
    if (failure) throw failure;
    assert.equal(captured?.state, reserved ? 'INITIAL_RESERVED' : 'QUEUED');
    return captured;
}

for (const point of ['queued', 'reserved', 'completed work']) test('cancelling the selected dependency before prompt at ' + point,
    {timeout: 20000}, async t => {
        const completed = point === 'completed work', reserved = point === 'reserved';
        const f = await failedWaitWorld(t, {goal: true, mixed: completed});
        const {c, goal: {goalId}} = f, child = f.children[0];
        const stopped = c.waitGoal(goalId);
        const before = await atWaitAdmission(f, reserved, async receipt => {
            assert.ok(receipt.waitHandles.includes(child.assignmentId));
            if (completed) await c.cancelWork({workId: child.workId});
            else await c.cancelAssignment({assignmentId: child.assignmentId, reason: 'Withdraw the selected task before delivery'});
        });
        const input = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', before.id);
        assert.equal(input.state, 'CANCELLED');
        assert.equal(JSON.parse(input.data).cancelledWaitDependency, child.assignmentId);
        assert.equal(input.source, before.source);
        assert.equal(input.text, before.text);
        assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', child.assignmentId).state,
            completed ? 'COMPLETE' : 'CANCELLED');
        assert.equal(c.inspectGoal(goalId).state, 'BLOCKED');
        assert.equal((await stopped).startedAttempts, reserved ? 2 : 1);
        assert.equal(f.continuations.length, 0);
        f.pass();
    });

test('a cancelled sibling cannot replace the selected wait or disappear from completion evidence', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true, mixed: true,
        waitArguments: ({assignments}) => ({resultHandles: [assignments[1].assignmentId]})});
    const {c, goal: {goalId}} = f;
    const [selected] = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data).waitHandles;
    const other = f.children.find(child => child.assignmentId !== selected);
    await c.cancelAssignment({assignmentId: other.assignmentId, reason: 'Withdraw only the other task'});
    assert.equal(c.inspectGoal(goalId).state, 'WAITING_DEPENDENCY');
    await f.settle();
    assert.equal((await c.waitGoal(goalId)).state, 'WAITING_INPUT');
    assert.equal(f.continuations.length, 1);
    assert.ok(f.continuations[0].includes(selected));
    assert.ok(!f.continuations[0].includes(other.assignmentId));
    const author = c.store.one('SELECT * FROM goal_attempts WHERE goal=? ORDER BY ordinal DESC LIMIT 1', goalId);
    await assert.rejects(c.goals.evidence(author), /Required original goal assignment remains CANCELLED/);
    const input = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', author.input);
    assert.equal(input.state, 'CONSUMED');
    await c.cancelAssignment({assignmentId: selected, reason: 'Stop after delivery'});
    assert.deepEqual(c.store.one('SELECT * FROM conversation_inputs WHERE id=?', author.input), input);
    f.pass();
});

test('cancelling a replaced dependency leaves the new owner request intact', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true});
    const {c, parent} = f;
    let owner;
    const prior = await atWaitAdmission(f, false, async () => {
        const next = await c.queueConversationInput({conversationId: parent, expectedGeneration: c.inspectConversation(parent).generation,
            mode: 'idle', text: 'Review this correction before any more work.'});
        owner = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', next.inputId);
        await c.cancelAssignment({assignmentId: f.children[0].assignmentId, reason: 'Owner changed direction'});
    });
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', prior.id).state, 'CONFLICTED');
    assert.equal(owner.state, 'QUEUED');
    assert.deepEqual(c.store.one('SELECT * FROM conversation_inputs WHERE id=?', owner.id), owner);
    assert.equal(f.continuations.length, 0);
    f.pass();
});

async function pauseReservedWait(f, drive) {
    const {c, goal: {goalId}} = f;
    let paused;
    const input = await atWaitAdmission(f, true, () => {
        // Pause joins this same producer. Let acquisition return before joining.
        paused = c.pauseGoal({goalId, expectedRevision: c.inspectGoal(goalId).revision, reason: 'Pause before the next prompt'});
    }, drive);
    assert.equal((await paused).state, 'PAUSED');
    const pending = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', input.id);
    assert.equal(pending.state, 'QUEUED');
    const run = c.store.one('SELECT * FROM runs WHERE id=?', JSON.parse(pending.data).interruptedRun);
    assert.equal(run.phase, 'SETTLED');
    assert.equal(run.reservation, 'consumed');
    assert.equal(JSON.parse(run.data).outcome, 'interrupted');
    assert.equal(JSON.parse(run.data).nativePromptAttempted, undefined);
    return {pending, run};
}

test('the handle limit does not truncate repeated interruptions of one result', {timeout: 60000}, async t => {
    const pauses = 65;
    const f = await failedWaitWorld(t, {goal: true, goalTurnLimit: pauses + 2});
    const {c, goal: {goalId}, model} = f;
    const start = () => c.startGoal({goalId, expectedRevision: c.inspectGoal(goalId).revision, model});
    const resume = async () => { start(); await c.waitGoal(goalId); await c.ordinary.drain(); };
    const {pending, run} = await pauseReservedWait(f);
    for (let n = 1; n < pauses; n++)
        assert.equal((await pauseReservedWait(f, resume)).pending.id, pending.id);
    assert.equal(c.inspectGoal(goalId).startedAttempts, pauses + 1);
    assert.equal(f.continuations.length, 0);
    // Even the oldest delivery is still part of the authorization check.
    c.store.run("UPDATE runs SET data=json_set(data,'$.nativeInputObserved',json('true')) WHERE id=?", run.id);
    assert.throws(start, /continuation is no longer authorized/);
    c.store.run('UPDATE runs SET data=? WHERE id=?', run.data, run.id);
    await resume();
    assert.equal(f.continuations.length, 1);
    assert.equal(c.inspectGoal(goalId).startedAttempts, pauses + 2);
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', pending.id).state, 'CONSUMED');
    f.pass();
});

test('owner cancellation retires an interrupted pre-prompt delivery and keeps the charged attempt', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true});
    const {c, goal: {goalId}} = f;
    const {pending, run} = await pauseReservedWait(f);
    await c.cancelAssignment({assignmentId: f.children[0].assignmentId, reason: 'Do not resume the interrupted delivery'});
    const retired = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', pending.id);
    assert.equal(retired.state, 'CANCELLED');
    assert.equal(JSON.parse(retired.data).interruptedRun, run.id);
    assert.deepEqual(c.store.one('SELECT * FROM runs WHERE id=?', run.id), run);
    assert.equal(c.inspectGoal(goalId).state, 'PAUSED');
    assert.equal(c.inspectGoal(goalId).startedAttempts, 2);
    assert.equal(f.continuations.length, 0);
    f.pass();
});

test('cancelling resolved work before enqueue stops the waiting goal without creating an input', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true, automatic: false, mixed: true});
    const {c, goal: {goalId}} = f;
    await f.settle();
    const child = f.children.find(item => c.store.one('SELECT state FROM conversation_assignments WHERE id=?', item.assignmentId).state === 'COMPLETE');
    assert.equal(c.inspectGoal(goalId).state, 'WAITING_DEPENDENCY');
    const stopped = c.waitGoal(goalId);
    await c.cancelWork({workId: child.workId});
    assert.equal(c.inspectGoal(goalId).state, 'BLOCKED');
    assert.equal((await stopped).startedAttempts, 1);
    assert.equal(c.explicitWaitContinuation(f.parent), null);
    assert.equal(c.inspectConversation(f.parent).state, 'WAITING');
    assert.equal(c.inspectConversationInputs(f.parent).length, 0);
    assert.equal(f.continuations.length, 0);
    f.pass();
});

test('withdrawing an unallocated sibling preserves both the current and the next author wait', {timeout: 20000}, async t => {
    const firstLaunch = Promise.withResolvers();
    let queued, selected, latest, step = 0;
    const f = await failedWaitWorld(t, {goal: true,
        beforeAssignment({c}) {
            const host = c.ordinary.h, launch = host.launchChange.bind(host);
            host.launchChange = (id, ...rest) => {
                if (queued) return launch(id, ...rest);
                queued = id;
                return firstLaunch.promise;
            };
        },
        onOwnerPrompt(context) {
            // Assign two, wait for the second, then assign and wait for a third.
            const turn = step++;
            if ([0, 1, 3].includes(turn)) return {tool: {name: 'conversation_assign', arguments: {
                operation: 'change', projectId: 'P', instructions: 'Independent task ' + turn, resultDependency: true
            }}};
            if (turn === 4) {
                const assigned = context.messages.findLast(message => message.role === 'toolResult' && message.toolName === 'conversation_assign');
                latest = JSON.parse(assigned.content.find(part => part.type === 'text').text).assignmentId;
                return {tool: {name: 'conversation_wait', arguments: {resultHandles: [latest]}}};
            }
        },
        waitArguments({assignments}) {
            selected = assignments.at(-1).assignmentId;
            return {resultHandles: [selected]};
        }
    });
    const {c, goal: {goalId}} = f;
    try {
        assert.notEqual(queued, selected);
        const request = {conversationId: f.parent, expectedGeneration: c.inspectConversation(f.parent).generation, assignmentId: queued};
        const review = c.inspectQueuedAssignmentCancellation(request);
        await c.cancelQueuedAssignment({...request, expectedFingerprint: review.fingerprint, reason: 'Cancel only the unsent sibling'});
        assert.equal(c.inspectGoal(goalId).state, 'WAITING_DEPENDENCY');
    } finally { firstLaunch.resolve({}); }
    await f.settle();
    assert.equal(c.inspectGoal(goalId).state, 'WAITING_INPUT');
    assert.equal(c.inspectGoal(goalId).startedAttempts, 3);
    assert.notEqual(latest, selected);
    assert.equal(f.continuations.length, 1);
    assert.ok(f.continuations[0].includes(latest));
    assert.equal(c.store.one('SELECT work FROM conversation_assignments WHERE id=?', queued).work, null);
    f.pass();
});

test('a paused delivery needs its original model, source, audience and proof of non-delivery before retry', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true});
    const {goal: {goalId}, model} = f;
    const {pending, run} = await pauseReservedWait(f);
    const original = f.c.inspectGoal(goalId);
    const resume = (controller, selected = model) => controller.startGoal({
        goalId, expectedRevision: controller.inspectGoal(goalId).revision, model: selected
    });
    assert.throws(() => resume(f.c, {...model, definition: {...model.definition, baseUrl: 'http://changed.invalid'}}), /exact original profile/);
    const {store} = f.c;
    const prior = JSON.parse(run.data);
    for (const change of [{nativePromptAttempted: true}, {nativeInputObserved: true}, {modelDispatchAttempted: null},
        {cleanup: 'unknown'}, {waitDeliveryDigest: undefined}, {modelIdentity: undefined}]) {
        store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({...prior, ...change}), run.id);
        try {
            assert.throws(() => resume(f.c), change.cleanup ? /native cleanup remains unavailable/ : /continuation is no longer authorized/,
                Object.keys(change)[0]);
        }
        finally { store.run('UPDATE runs SET data=? WHERE id=?', run.data, run.id); }
    }
    const observation = randomUUID();
    store.run('INSERT INTO observations VALUES(?,?,?)', observation, run.id, JSON.stringify({type: 'native-user-boundary', initialInputId: pending.id}));
    assert.throws(() => resume(f.c), /continuation is no longer authorized/);
    store.run('DELETE FROM observations WHERE id=?', observation);
    assert.deepEqual(f.c.inspectGoal(goalId), original);
    assert.deepEqual(store.one('SELECT * FROM conversation_inputs WHERE id=?', pending.id), pending);
    await f.c.close();

    const open = projectIds => openController({installationHome: f.home, interactionDelegation: {projectIds, maxAssignments: 8}});
    const denied = await open([]);
    try {
        resume(denied);
        const held = await denied.waitGoal(goalId);
        assert.equal(held.state, 'BLOCKED');
        assert.equal(held.startedAttempts, 2);
        assert.equal(f.continuations.length, 0);
        assert.deepEqual(denied.store.one('SELECT * FROM conversation_inputs WHERE id=?', pending.id), pending);
    } finally { await denied.close(); }
    const c = await open(['P']);
    try {
        resume(c);
        const result = await c.waitGoal(goalId);
        assert.equal(result.state, 'WAITING_INPUT', result.reason);
        assert.equal(result.startedAttempts, 3);
        assert.equal(f.continuations.length, 1);
        assert.deepEqual(c.store.one('SELECT * FROM runs WHERE id=?', run.id), run);
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', pending.id).state, 'CONSUMED');
        assert.equal(c.store.one('SELECT count(*) AS n FROM goal_attempts WHERE goal=? AND input=?', goalId, pending.id).n, 2);
        f.pass();
    } finally { await c.close(); }
});

test('an owner correction during reservation survives a pause and becomes the sole resumable request', {timeout: 20000}, async t => {
    const text = 'Hold the earlier result and inspect my correction.';
    let received = 0, fresh, paused;
    const f = await failedWaitWorld(t, {goal: true, onOwnerPrompt(_context, message) {
        if (!message.includes(text)) return;
        if (++received === 1) return {tool: {name: 'goal_progress', arguments: {
            disposition: 'need-owner', plan: 'Apply the correction', nextAction: 'Await owner review', reason: 'Correction received', resultIds: []
        }}};
        return {text: 'Waiting for review.'};
    }});
    const {c, parent, goal: {goalId}} = f;
    const earlier = await atWaitAdmission(f, true, async () => {
        fresh = await c.queueConversationInput({conversationId: parent, expectedGeneration: c.inspectConversation(parent).generation, text, mode: 'idle'});
        paused = c.pauseGoal({goalId, expectedRevision: c.inspectGoal(goalId).revision, reason: 'Review my correction first'});
    });
    const stop = await paused;
    assert.equal(stop.state, 'PAUSED');
    assert.deepEqual(c.inspectConversationInputs(parent).map(row => row.inputId), [fresh.inputId]);
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', earlier.id).state, 'CONFLICTED');
    c.startGoal({goalId, expectedRevision: stop.revision, reconcileInputId: fresh.inputId, model: f.model});
    const result = await c.waitGoal(goalId);
    assert.equal(result.state, 'WAITING_INPUT', result.reason);
    assert.equal(result.startedAttempts, 3);
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', fresh.inputId).state, 'CONSUMED');
    assert.equal(received, 2);
    assert.equal(f.continuations.length, 0);
    f.pass();
});

test('the original queued WAIT result can be delivered from retained-input recovery once', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t);
    const completed = f.c.ordinary.h.completed;
    const beforeFresh = completed.beforeFresh;
    completed.beforeFresh = async () => { throw Error('Simulated stop before dispatch'); };
    try { await f.settle(); }
    finally { completed.beforeFresh = beforeFresh; }
    const store = f.c.store;
    const [input] = f.c.inspectConversationInputs(f.parent);
    assert.equal(input.waitDelivery, true);
    assert.equal(input.retryEligible, true);
    assert.equal(input.withdrawEligible, false);
    const recovery = {conversationId: f.parent, inputId: input.inputId, expectedContext: input.fingerprint};
    assert.throws(() => f.c.recoverConversationInput({...recovery, action: 'withdraw'}), /not safe to recover/);
    const saved = store.one('SELECT * FROM conversation_inputs WHERE id=?', input.inputId);
    const state = store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent);
    const incomplete = JSON.parse(state.data);
    delete incomplete.explicitContinuation.sourceIdentity;
    store.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify(incomplete), f.parent);
    await assert.rejects(f.c.runConversation({conversationId: f.parent, initialInputId: input.inputId, model: f.model}), /Retained dependency result changed/);
    store.run('UPDATE conversation_state SET data=? WHERE conversation=?', state.data, f.parent);
    const [result] = store.all('SELECT * FROM conversation_results WHERE conversation=?', f.children[0].conversationId);
    store.run('UPDATE conversation_results SET data=? WHERE id=?', JSON.stringify({...JSON.parse(result.data), recoveryProbe: true}), result.id);
    assert.throws(() => f.c.recoverConversationInput({...recovery, action: 'retry'}), /not safe to recover/);
    store.run('UPDATE conversation_results SET data=? WHERE id=?', result.data, result.id);
    const draft = 'Keep this new draft';
    f.c.setDraft({conversationId: f.parent, expectedRevision: f.c.inspectConversation(f.parent).draft.revision, text: draft});
    const refreshed = f.c.inspectConversationInputs(f.parent)[0];
    const copy = key => uiText('ko', 'input.' + key);
    const outcome = await reviewConversationInputs({controller: f.c, isCurrent: () => true, locale: () => 'ko',
        show: async (_title, detail, advance) => { assert.ok(detail.includes(copy('recoveryWaitDeliveryNext'))); await advance.run(); },
        choose: async (_title, choices) => {
            assert.deepEqual(choices, [copy('recoveryBackUnchanged'), copy('recoveryWaitDeliver')]);
            return choices[1];
        },
        retry: async (conversationId, reviewed) => {
            assert.deepEqual([conversationId, reviewed.inputId], [f.parent, input.inputId]);
            const selected = f.c.recoverConversationInput({...recovery, expectedContext: reviewed.fingerprint, action: 'retry'});
            assert.deepEqual(store.one('SELECT * FROM conversation_inputs WHERE id=?', input.inputId), saved);
            await f.c.runConversation({conversationId, initialInputId: selected.inputId, model: f.model});
        },
        inspectWork: async () => assert.fail('No unrelated work should open'), notice: () => {},
    }, f.parent, {originalInput: refreshed, blockedDraft: true});
    assert.equal(outcome, 'started');
    assert.equal(f.c.inspectConversation(f.parent).draft.text, draft);
    assert.deepEqual(f.continuations, [saved.text]);
    const receipt = JSON.parse(store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data).explicitContinuation;
    assert.equal(receipt.inputId, input.inputId);
    assert.ok(receipt.newRunId);
    assert.equal(store.one('SELECT state FROM conversation_inputs WHERE id=?', input.inputId).state, 'CONSUMED');
    assert.throws(() => f.c.recoverConversationInput({...recovery, action: 'retry'}), /not safe to recover/);
    f.pass();
});

test('accepted WAIT on a default nondependent task delivers its original failure once without creating a dependency', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {resultDependency: false});
    const child = f.children[0], s = f.c.store;
    const runs = s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', child.workId);
    await f.settle();
    assert.equal(f.continuations.length, 1);
    assert.ok(f.continuations[0].includes('UNAVAILABLE'));
    assert.equal(s.one('SELECT state FROM conversation_assignments WHERE id=?', child.assignmentId).state, 'UNAVAILABLE');
    assert.equal(s.one('SELECT COUNT(*) n FROM conversation_dependencies WHERE assignment=?', child.assignmentId).n, 0);
    assert.deepEqual(s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', child.workId), runs);
    assert.equal(s.one("SELECT COUNT(*) n FROM runs WHERE json_extract(data,'$.conversation')=?", f.parent).n, 2);
    const state = JSON.parse(s.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data);
    assert.equal(state.continuationAuthorized, false);
    for (let index = 0; index < 3; index++) f.c.ordinary.resumeAuthorized();
    await f.c.ordinary.drain();
    assert.equal(f.continuations.length, 1);
    f.pass();
});

for(const resultDependency of [false,true])test(`explicit WAIT resume verifies its original result before admission · dependency ${resultDependency}`,{timeout:20000},async t=>{
    const f=await failedWaitWorld(t,{resultDependency,automatic:false});await f.settle();
    const home=f.c.applicationHome(),child=f.children[0];
    await f.c.close();
    const c=await openController({installationHome:home});
    try {
        const s=c.store,original=s.one('SELECT id,data FROM conversation_results WHERE conversation=? ORDER BY rowid DESC LIMIT 1',child.conversationId);
        const changed=JSON.parse(original.data);
        changed.result.blocked=['Changed after the original publication'];
        s.run('UPDATE conversation_results SET data=? WHERE id=?',JSON.stringify(changed),original.id);
        const snapshot=()=>Object.fromEntries(['works','runs','budgets','sources','conversation_directions','conversation_state','conversation_inputs','conversation_results']
            .map(table=>[table,s.all('SELECT * FROM '+table+' ORDER BY rowid')]));
        const before=snapshot();
        assert.equal(originalFailedWaitOutcome(s,f.parent,child.assignmentId).state,'held');
        await assert.rejects(c.runConversation({conversationId:f.parent,model:f.model}),/WAIT continuation unavailable/);
        assert.deepEqual(snapshot(),before);
        assert.equal(f.continuations.length,0);
        s.run('UPDATE conversation_results SET data=? WHERE id=?',original.data,original.id);
        assert.equal(originalFailedWaitOutcome(s,f.parent,child.assignmentId).state,'deliverable');
        const childRuns=s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',child.workId);
        assert.equal((await c.runConversation({conversationId:f.parent,model:f.model})).status,'delivered');
        assert.equal(f.continuations.length,1);
        assert.equal(s.one('SELECT state FROM conversation_assignments WHERE id=?',child.assignmentId).state,'UNAVAILABLE');
        assert.deepEqual(s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',child.workId),childRuns);
        f.pass();
    } finally {await c.close();}
});

for(const resultDependency of [false,true])test(`prepared WAIT result stays bound through asynchronous admission · dependency ${resultDependency}`,{timeout:20000},async t=>{
    const f=await failedWaitWorld(t,{resultDependency,automatic:false});await f.settle();
    const home=f.c.applicationHome(),child=f.children[0];await f.c.close();
    const c=await openController({installationHome:home});
    try {
        const s=c.store,original=s.one('SELECT id,data FROM conversation_results WHERE conversation=? ORDER BY rowid DESC LIMIT 1',child.conversationId);
        const completed=c.ordinary.h.completed,beforeFresh=completed.beforeFresh;
        const runs=s.all('SELECT * FROM runs ORDER BY rowid'),budgets=s.all('SELECT * FROM budgets ORDER BY rowid');
        completed.beforeFresh=async function(...args){
            const value=await beforeFresh.apply(this,args),changed=JSON.parse(original.data);
            changed.result.blocked=['Changed during preparation'];
            s.run('UPDATE conversation_results SET data=? WHERE id=?',JSON.stringify(changed),original.id);
            return value;
        };
        try {
            await assert.rejects(c.runConversation({conversationId:f.parent,model:f.model}),/Retained dependency result changed before dispatch/);
        } finally {completed.beforeFresh=beforeFresh;}
        assert.deepEqual(s.all('SELECT * FROM runs ORDER BY rowid'),runs);
        assert.deepEqual(s.all('SELECT * FROM budgets ORDER BY rowid'),budgets);
        assert.equal(f.continuations.length,0);
        const [queued]=c.inspectConversationInputs(f.parent);
        assert.equal(queued.state,'QUEUED');
        assert.equal(queued.waitDelivery,true);
        s.run('UPDATE conversation_results SET data=? WHERE id=?',original.data,original.id);
        assert.equal((await c.runConversation({conversationId:f.parent,model:f.model})).status,'delivered');
        assert.equal(f.continuations.length,1);
        f.pass();
    } finally {await c.close();}
});

test('nondependent failure still requires exact accepted WAIT and unambiguous dependency provenance', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {resultDependency: false, automatic: false});
    await f.settle();
    const child = f.children[0], s = f.c.store;
    const assignment = s.one('SELECT data FROM conversation_assignments WHERE id=?', child.assignmentId);
    const original = JSON.parse(assignment.data);
    assert.equal(original.resultDependency, false);
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'deliverable');
    for (const flag of [undefined, true, 'false']) {
        s.run('UPDATE conversation_assignments SET data=? WHERE id=?', JSON.stringify({...original, resultDependency: flag}), child.assignmentId);
        assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'held');
    }
    s.run('UPDATE conversation_assignments SET data=? WHERE id=?', assignment.data, child.assignmentId);
    const state = s.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent);
    const data = JSON.parse(state.data);
    s.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify({...data, waitHandles: []}), f.parent);
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'held');
    s.run('UPDATE conversation_state SET data=? WHERE conversation=?', state.data, f.parent);
    const edge = randomUUID();
    s.run('INSERT INTO conversation_dependencies VALUES(?,?,?,?,?,?)', edge, f.parent, child.conversationId, child.assignmentId, 'PENDING', '{}');
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'held');
    s.run('UPDATE conversation_dependencies SET target=?,data=? WHERE id=?', f.parent, JSON.stringify({source: data.sourceIdentity}), edge);
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'held');
    s.run('DELETE FROM conversation_dependencies WHERE id=?', edge);
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'deliverable');
    assert.equal(f.continuations.length, 0);
    f.pass();
});

for (const resultDependency of [false,true]) test('explicit WAIT resume authenticates the original failed publication · dependent=' + resultDependency,
    {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {automatic:false,resultDependency});
    await f.settle();
    await f.c.close();
    const c = await openController({installationHome:f.home});
    try {
        const child = f.children[0], s = c.store, parent = f.parent;
        const proof = originalFailedWaitOutcome(s,parent,child.assignmentId);
        assert.equal(proof.state,'deliverable');
        assert.equal(c.inspectConversation(parent).state,'WAITING');
        const original = s.one('SELECT data FROM conversation_results WHERE id=?',proof.resultId).data;
        const childRuns = s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',child.workId);
        const write = value => s.run('UPDATE conversation_results SET data=? WHERE id=?',value,proof.resultId);
        const changed = JSON.parse(original);
        changed.result.blocked = ['Changed retained failure with original publication hash'];
        write(JSON.stringify(changed));
        assert.equal(originalFailedWaitOutcome(s,parent,child.assignmentId).state,'held');
        const tables = ['conversation_state','conversation_directions','conversation_inputs','conversation_dependencies',
            'conversation_assignments','conversation_results','sources','works','runs','budgets'];
        const snapshot = () => Object.fromEntries(tables.map(table=>[table,s.all('SELECT * FROM '+table+' ORDER BY rowid')]));
        const held = snapshot();
        await assert.rejects(c.runConversation({conversationId:parent,model:f.model}),/WAIT continuation unavailable/);
        assert.deepEqual(snapshot(),held,'A refused original WAIT never queues a successor or charges the parent');
        assert.deepEqual(f.continuations,[]);
        write(original);
        assert.equal(originalFailedWaitOutcome(s,parent,child.assignmentId).state,'deliverable');
        const resumed = await c.runConversation({conversationId:parent,model:f.model});
        assert.equal(resumed.status,'delivered');
        assert.equal(f.continuations.length,1);
        assert.ok(f.continuations[0].includes(proof.resultId));
        assert.ok(f.continuations[0].includes('UNAVAILABLE'));
        const parentWork = c.inspectConversation(parent).workId;
        assert.equal(s.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",parentWork).consumed,2);
        assert.equal(s.one("SELECT COUNT(*) AS count FROM conversation_inputs WHERE conversation=? AND state='CONSUMED'",parent).count,2);
        assert.equal(s.one('SELECT state FROM conversation_assignments WHERE id=?',child.assignmentId).state,'UNAVAILABLE');
        assert.deepEqual(s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',child.workId),childRuns);
        assert.equal(s.one('SELECT state FROM conversation_dependencies WHERE assignment=?',child.assignmentId)?.state,
            resultDependency ? 'PENDING' : undefined);
        f.pass();
    } finally { await c.close(); }
});

for (const mixed of [false, true]) test('accepted original WAIT delivers failed diagnostic once without retry/success; mixed=' + mixed, {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {mixed});
    const childRuns = f.c.store.all('SELECT id FROM runs WHERE work IN (SELECT work FROM conversation_assignments WHERE source_conversation=?)', f.parent);
    await f.settle();
    assert.equal(f.continuations.length, 1);
    assert.ok(f.continuations[0].includes('UNAVAILABLE'));
    assert.ok(f.publications.length > 0);
    const failed = f.children[mixed ? 1 : 0];
    assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?', failed.assignmentId).state, 'UNAVAILABLE');
    assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', failed.assignmentId).state, 'PENDING');
    assert.equal(f.c.inspectWork(failed.workId).state, 'ACTIVE');
    assert.deepEqual(f.c.store.all('SELECT id FROM runs WHERE work IN (SELECT work FROM conversation_assignments WHERE source_conversation=?)', f.parent), childRuns);
    const data = JSON.parse(f.c.store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data);
    assert.equal(data.continuationAuthorized, false); assert.equal(data.waitHandles, undefined);
    assert.ok(data.explicitContinuation.inputId);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM conversation_inputs WHERE conversation=? AND text LIKE 'Explicitly resumed authorized dependency outcomes%'", f.parent).n, 1);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM runs WHERE json_extract(data,'$.conversation')=?", f.parent).n, 2);
    for (let index = 0; index < 3; index++) f.c.ordinary.resumeAuthorized();
    await f.c.ordinary.drain(); assert.equal(f.continuations.length, 1); f.pass();
});

test('original goal WAIT charges its failed-result inspection turn, preserving child and completion holds', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true});
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts, 1);
    await f.settle();
    const goal = f.c.inspectGoal(f.goal.goalId);
    assert.equal(f.continuations.length, 1); assert.equal(goal.startedAttempts, 2); assert.equal(goal.state, 'WAITING_INPUT');
    assert.match(goal.reason, /Actual UNAVAILABLE/);
    assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?', f.children[0].assignmentId).state, 'UNAVAILABLE');
    assert.ok(f.c.goals.links(f.goal.goalId).some(link => link.id === f.children[0].assignmentId && link.state === 'UNAVAILABLE'));
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs WHERE work=?', f.children[0].workId).n, 1);
    f.pass();
});

for (const mutation of ['wrong-row-work-spoof', 'missing-publication', 'stale-epoch', 'foreign-source', 'cancelled', 'unknown', 'quarantined-work', 'ready', 'effect', 'reconciliation', 'wait-input', 'context', 'wait-launch', 'missing-current-dependency', 'wrong-root', 'native-operation', 'capacity-quarantine', 'missing-cleanup']) test('failed WAIT proof holds ' + mutation + ' without changing original records', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {automatic: false}); await f.settle();
    const child = f.children[0], s = f.c.store, row = s.one('SELECT * FROM conversation_assignments WHERE id=?', child.assignmentId), data = JSON.parse(row.data);
    let cleanup = () => {};
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'deliverable');
    if (mutation === 'wrong-row-work-spoof') {
        const raw = s.one('SELECT data FROM conversation_results WHERE id=?', data.resultId);
        const wrongWork = randomUUID();
        s.run('INSERT INTO works SELECT ?,project,source,NULL,?,state,epoch,generation,current_result,data FROM works WHERE id=?', wrongWork, wrongWork, child.workId);
        s.run('UPDATE conversation_results SET work=?,data=? WHERE id=?', wrongWork, JSON.stringify({...JSON.parse(raw.data), workId: child.workId}), data.resultId);
    }
    if (mutation === 'missing-publication') s.run('DELETE FROM conversation_results WHERE id=?', data.resultId);
    if (mutation === 'stale-epoch') s.run('UPDATE works SET epoch=epoch+1 WHERE id=?', child.workId);
    if (mutation === 'foreign-source') s.run('UPDATE conversation_assignments SET source_conversation=? WHERE id=?', f.c.createConversation().conversationId, child.assignmentId);
    if (mutation === 'cancelled') s.run("UPDATE conversation_assignments SET state='CANCELLED' WHERE id=?", child.assignmentId);
    if (mutation === 'unknown') s.run("UPDATE works SET state='UNKNOWN' WHERE id=?", child.workId);
    if (mutation === 'quarantined-work') s.run("UPDATE works SET state='QUARANTINED' WHERE id=?", child.workId);
    if (mutation === 'ready') s.run('UPDATE conversation_assignments SET data=? WHERE id=?', JSON.stringify({...data, result: {...data.result, reviewReady: true}}), child.assignmentId);
    if (mutation === 'effect') s.run('UPDATE conversation_assignments SET data=? WHERE id=?', JSON.stringify({...data, operation: 'effect-integrate'}), child.assignmentId);
    if (mutation === 'reconciliation') s.run("UPDATE conversation_inputs SET state='RECONCILIATION_REQUIRED' WHERE id=?", JSON.parse(s.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data).sourceIdentity.initialInputId);
    if (mutation === 'wait-input') {
        const parent = s.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent), d = JSON.parse(parent.data);
        d.sourceIdentity.initialInputId = randomUUID(); s.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify(d), f.parent);
    }
    if (mutation === 'context') { const work = s.one('SELECT data FROM works WHERE id=?', child.workId); s.run('UPDATE works SET data=? WHERE id=?', JSON.stringify({...JSON.parse(work.data), contextOrigin: {kind: 'fork'}}), child.workId); }
    if (mutation === 'wait-launch') {
        const parent = s.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent), d = JSON.parse(parent.data);
        d.sourceIdentity.launchId = randomUUID(); s.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify(d), f.parent);
    }
    if (mutation === 'missing-current-dependency') s.run("UPDATE conversation_dependencies SET data='{}' WHERE assignment=?", child.assignmentId);
    if (mutation === 'wrong-root') s.run('UPDATE conversation_assignments SET data=? WHERE id=?', JSON.stringify({...data, delegationRoot: randomUUID()}), child.assignmentId);
    if (mutation === 'missing-cleanup') {
        const run = s.one('SELECT id,data FROM runs WHERE work=?', child.workId), d = JSON.parse(run.data); delete d.cleanup;
        s.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify(d), run.id);
    }
    if (mutation === 'native-operation') {
        const target = randomUUID(), grant = randomUUID(), operation = randomUUID();
        s.run('INSERT INTO effect_targets VALUES(?,?,?)', target, 'P', '{}');
        s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)', grant, child.workId, target, 1, '{}');
        s.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)', operation, child.workId, target, grant, 'UNKNOWN', '{}');
        cleanup = () => {s.run('DELETE FROM effect_operations WHERE id=?', operation);s.run('DELETE FROM effect_delegations WHERE id=?', grant);s.run('DELETE FROM effect_targets WHERE id=?', target);};
    }
    if (mutation === 'capacity-quarantine') {
        const id = randomUUID(), run = s.one('SELECT id,epoch FROM runs WHERE work=?', child.workId);
        s.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)', id, child.workId, run.id, run.epoch, s.one('SELECT COALESCE(MAX(sequence),0)+1 AS n FROM capacity_leases').n, 'QUARANTINED', '{}');
        cleanup = () => s.run('DELETE FROM capacity_leases WHERE id=?', id);
    }
    try {
        assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'held');
        if (['wrong-row-work-spoof', 'unknown', 'quarantined-work'].includes(mutation))
            assert.equal(f.c.explicitWaitContinuation(f.parent), null);
        assert.equal(f.continuations.length, 0); f.pass();
    } finally {cleanup();}
});

for (const workState of ['UNKNOWN', 'QUARANTINED']) test(`an accepted WAIT preserves unconfirmed ${workState} owner work`, {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {resultDependency: false});
    const child = f.children[0], workId = f.c.inspectConversation(f.parent).workId;
    f.c.store.run('UPDATE works SET state=? WHERE id=?', workState, workId);
    await f.settle();
    assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?', child.assignmentId).state, 'UNAVAILABLE');
    const destination = 'wait-' + workState.toLowerCase();
    const sourceRoot = await fs.mkdtemp(path.join(f.root, destination + '-'));
    await f.c.registerProject({id: destination, sourceRoot});
    const snapshot = () => ['works', 'runs', 'budgets', 'conversation_state', 'conversation_inputs', 'conversation_results'].map(
        table => f.c.store.all(`SELECT * FROM ${table} ORDER BY rowid`));
    const before = snapshot();
    assert.equal(f.c.inspectConversationWait(f.parent)?.settlementUnconfirmed, true);
    assert.equal(originalFailedWaitOutcome(f.c.store, f.parent, child.assignmentId).state, 'held');
    assert.equal(f.c.explicitWaitContinuation(f.parent), null);
    await assert.rejects(f.c.runConversation({conversationId: f.parent, model: f.model}),
        error => error.code === 'WAIT_SETTLEMENT_UNCONFIRMED' && error.workId === workId);
    const [project] = projectCommands({controller: f.c, isCurrent: () => true,
        notice: () => assert.fail('Held project reported success'), refresh: async () => assert.fail('Held project refreshed'),
        input: async () => undefined, choose: async () => undefined});
    await assert.rejects(project.run(destination, f.parent), error => error.code === 'PROJECT_WORK_PENDING' &&
        error.workId === workId && error.projectTarget.id === destination);
    f.c.ordinary.resumeAuthorized();
    assert.equal(f.continuations.length, 0);
    assert.deepEqual(snapshot(), before);
    f.pass();
});

test('known unfinished cleanup stays pending, quarantined cleanup stays held', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {automatic: false}); await f.settle(); const child = f.children[0], s = f.c.store;
    const run = s.one('SELECT * FROM runs WHERE work=?', child.workId), original = JSON.parse(run.data);
    s.run('UPDATE runs SET phase=?,reservation=?,data=? WHERE id=?', 'SETTLING', 'reserved', JSON.stringify({...original, cleanup: undefined}), run.id);
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'pending');
    s.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({...original, cleanup: 'quarantined'}), run.id);
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'held');
    s.run('UPDATE runs SET phase=?,reservation=?,data=? WHERE id=?', run.phase, run.reservation, run.data, run.id);
    assert.equal(originalFailedWaitOutcome(s, f.parent, child.assignmentId).state, 'deliverable'); f.pass();
});

test('explicit owner resume from retained BLOCKED checkpoint consumes the same WAIT once at a newer goal revision', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true});
    const initial = f.c.inspectGoal(f.goal.goalId);
    await f.c.pauseGoal({goalId: initial.goalId, expectedRevision: initial.revision, reason: 'Owner holds this exact dependency checkpoint'});
    await f.settle(); assert.equal(f.continuations.length, 0);
    // Controlled retained old-observer checkpoint, not a replacement WAIT/input or producer.
    f.c.store.run("UPDATE goals SET state='BLOCKED' WHERE id=?", f.goal.goalId);
    const checkpoint = f.c.inspectGoal(f.goal.goalId), waitingRun = f.c.store.one("SELECT run FROM goal_attempts WHERE goal=? AND state='WAITING'", f.goal.goalId).run;
    f.c.startGoal({goalId: checkpoint.goalId, expectedRevision: checkpoint.revision, model: f.model});
    await f.c.ordinary.drain();
    assert.equal(f.continuations.length, 1);
    const resumed = f.c.inspectGoal(f.goal.goalId);
    assert.equal(resumed.startedAttempts, 2); assert.ok(resumed.revision > initial.revision);
    assert.notEqual(f.c.store.one('SELECT state FROM goal_attempts WHERE run=?', waitingRun).state, 'WAITING');
    assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?', f.children[0].assignmentId).state, 'UNAVAILABLE');
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs WHERE work=?', f.children[0].workId).n, 1); f.pass();
});

test('goal observer waits for a known physical tail, but blocks unknown cleanup', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true, automatic: false}); await f.settle();
    const run = f.c.store.one('SELECT * FROM runs WHERE work=?', f.children[0].workId), data = JSON.parse(run.data);
    f.c.store.run('UPDATE runs SET phase=?,reservation=?,data=? WHERE id=?', 'SETTLING', 'reserved', JSON.stringify({...data, cleanup: undefined}), run.id);
    f.c.goals.observeDependencies(); assert.equal(f.c.inspectGoal(f.goal.goalId).state, 'WAITING_DEPENDENCY');
    f.c.store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({...data, cleanup: 'unknown'}), run.id);
    f.c.goals.observeDependencies(); assert.equal(f.c.inspectGoal(f.goal.goalId).state, 'BLOCKED');
    f.c.store.run('UPDATE runs SET phase=?,reservation=?,data=? WHERE id=?', run.phase, run.reservation, run.data, run.id); f.pass();
});

test('mismatched investigation label holds both WAIT continuations while original work remains inspectable', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {automatic: false}); await f.settle();
    const child = f.children[0], row = f.c.store.one('SELECT data FROM conversation_assignments WHERE id=?', child.assignmentId);
    f.c.store.run('UPDATE conversation_assignments SET data=? WHERE id=?', JSON.stringify({...JSON.parse(row.data), operation: 'investigate'}), child.assignmentId);
    assert.equal(originalFailedWaitOutcome(f.c.store, f.parent, child.assignmentId).state, 'held');
    assert.equal(f.c.explicitWaitContinuation(f.parent),null);
    assert.equal(f.c.inspectWorkRecovery(child.workId).workId,child.workId);
    assert.equal(f.c.inspectConversation(f.parent).state,'WAITING');
    assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?', child.assignmentId).state, 'UNAVAILABLE');
    assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', child.assignmentId).state, 'PENDING');
    assert.equal(f.continuations.length, 0); f.pass();
});

test('a diagnostic delivery cannot bypass an exhausted original goal turn allowance', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true, goalTurnLimit: 1}); await f.settle();
    const current = f.c.inspectGoal(f.goal.goalId);
    assert.equal(current.state, 'BUDGET_EXHAUSTED'); assert.equal(current.startedAttempts, 1); assert.equal(f.continuations.length, 0);
    const child = f.children[0];
    assert.equal(originalFailedWaitOutcome(f.c.store, f.parent, child.assignmentId).state, 'deliverable');
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs WHERE work=?', child.workId).n, 1);
    assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?', child.assignmentId).state, 'UNAVAILABLE');
    assert.equal(JSON.parse(f.c.store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data).continuationAuthorized, true); f.pass();
});

for (const historicalState of ['UNAVAILABLE', 'CANCELLED']) test('historical ' + historicalState + ' stays in goal evidence while current wait retains its own scope', {timeout: 20000}, async t => {
    const f = await failedWaitWorld(t, {goal: true});
    const first = f.c.inspectGoal(f.goal.goalId);
    await f.c.pauseGoal({goalId: first.goalId, expectedRevision: first.revision, reason: 'Owner pauses before observing current publication'});
    await f.settle();
    const source = JSON.parse(f.c.store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent).data).sourceIdentity;
    const historicalId = randomUUID(), historicalTarget = f.c.createConversation({projectId: 'P'}).conversationId;
    // Controlled retained historical link: no result is fabricated or made eligible for delivery.
    f.c.store.run('INSERT INTO conversation_assignments VALUES(?,?,?,?,?,?)', historicalId, f.parent, historicalTarget, null, historicalState, JSON.stringify({source, operation: 'change'}));
    const paused = f.c.inspectGoal(first.goalId);
    f.c.startGoal({goalId: paused.goalId, expectedRevision: paused.revision, model: f.model});
    await f.c.ordinary.drain();
    assert.ok(f.c.goals.links(first.goalId).some(link => link.id === historicalId && link.state === historicalState));
    assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?', historicalId).state, historicalState);
    assert.notEqual(f.c.inspectGoal(first.goalId).state, 'COMPLETED');
    if (historicalState === 'UNAVAILABLE') {
        assert.equal(f.continuations.length, 1); assert.equal(f.c.inspectGoal(first.goalId).startedAttempts, 2);
        const author = f.c.store.one('SELECT * FROM goal_attempts WHERE goal=? ORDER BY ordinal DESC LIMIT 1', first.goalId);
        await assert.rejects(f.c.goals.evidence(author), /Required original goal assignment remains UNAVAILABLE/);
    } else {
        assert.equal(f.continuations.length, 0); assert.equal(f.c.inspectGoal(first.goalId).state, 'BLOCKED');
    }
    f.pass();
});
