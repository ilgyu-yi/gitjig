import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWaitWorld} from './original-failed-wait-fixture.mjs';
import {openController} from '../../dist/controller/index.js';

for (const completeChild of [true, false]) test('cancellation before a late delegated result releases only the goal wait · ' +
    (completeChild ? 'completed' : 'unavailable'), { timeout: 20000 }, async t => {
    let followUp = false, calls = 0;
    const f = await failedWaitWorld(t, { goal: true, completeChild, onOwnerPrompt() {
        if (!followUp) return;
        return ++calls === 1 ? { tool: { name: 'goal_progress', arguments: { disposition: 'need-owner',
            plan: 'Keep the original task on record', reason: 'A separate decision is needed',
            nextAction: 'Inspect the follow-up', resultIds: [] } } } : { text: 'Waiting for your next decision.' };
    } });
    const { c, parent, goal: { goalId } } = f;
    const active = c.inspectGoal(goalId), wait = c.inspectConversationWait(parent);
    const child = wait.targets[0];
    const task = () => c.store.one('SELECT * FROM conversation_assignments WHERE id=?', child.assignmentId);
    const obligations = () => c.store.all('SELECT * FROM conversation_dependencies WHERE assignment=?', child.assignmentId);
    const before = { task: task(), obligations: obligations() };
    const cancelled = await c.pauseGoal({ goalId, expectedRevision: active.revision, cancel: true, reason: 'End only this coordination' });
    assert.deepEqual({ task: task(), obligations: obligations() }, before);
    assert.equal(cancelled.state, 'CANCELLED');
    assert.deepEqual(cancelled.attempts, active.attempts);
    await f.settle();
    assert.equal(task().state, completeChild ? 'COMPLETE' : 'UNAVAILABLE');
    assert.equal(f.continuations.length, 0);
    assert.deepEqual(c.inspectConversationInputs(parent), []);
    assert.equal(c.inspectConversation(parent).state, 'IDLE');
    assert.equal(c.inspectGoalCreation(parent).hold, null);
    const stop = c.inspectGoal(goalId).events.find(event => event.kind === 'withdrawn-author-wait');
    assert.equal(stop.data.sourceIdentity.runId, wait.runId);
    assert.deepEqual(stop.data.waitHandles, [child.assignmentId]);
    const original = task();
    followUp = true;
    const next = c.createGoal({ conversationId: parent, endpoint: 'response', objective: 'Consider a separate decision',
        criteria: ['Keep the earlier outcome visible'], turnLimit: 3 });
    c.startGoal({ goalId: next.goalId, expectedRevision: next.revision, model: f.model });
    const settled = await c.waitGoal(next.goalId);
    assert.equal(settled.state, 'WAITING_INPUT', settled.reason);
    assert.equal(settled.startedAttempts, 1);
    assert.deepEqual(task(), original);
    assert.deepEqual(c.inspectGoal(goalId).attempts, active.attempts);
    assert.ok(c.goalRecoveryWorkIds(goalId).includes(child.workId));
    f.pass();
});

async function retained(t,onOwnerPrompt,options){
 const f=await failedWaitWorld(t,{goal:true,onOwnerPrompt,...options});let c;
 const active=f.c.inspectGoal(f.goal.goalId);await f.c.pauseGoal({goalId:active.goalId,expectedRevision:active.revision,reason:'Retain original WAIT for cold explicit resume'});await f.settle();await f.c.close();
 c=await openController({installationHome:f.home,interactionDelegation:{projectIds:['P'],maxAssignments:8}});t.after(()=>c.close());
 const wait=JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?',f.parent).data),run=c.store.one('SELECT * FROM runs WHERE id=?',wait.runId),attempt=c.store.one('SELECT * FROM goal_attempts WHERE run=?',wait.runId);
 const counts=()=>({runs:c.store.one('SELECT COUNT(*) n FROM runs').n,inputs:c.store.one('SELECT COUNT(*) n FROM conversation_inputs').n,budgets:c.store.all('SELECT * FROM budgets ORDER BY rowid'),spent:c.inspectGoal(f.goal.goalId).startedAttempts});
 const start=model=>{const g=c.inspectGoal(f.goal.goalId);return c.startGoal({goalId:g.goalId,expectedRevision:g.revision,model});};
 return{...f,c,run,attempt,counts,start};
}
async function valid(f){f.start(f.model);await f.c.ordinary.drain();const g=f.c.inspectGoal(f.goal.goalId);assert.equal(g.state,'WAITING_INPUT',g.reason);assert.equal(g.startedAttempts,2);assert.equal(f.continuations.length,1);f.pass();}

test('cancelling a paused goal keeps a newer owner message available to the original conversation', { timeout: 20000 }, async t => {
    const text = 'Keep the original task on record and discuss the next change.';
    const f = await retained(t, (_context, input) => input.includes(text) ? { text: 'Continue in the original conversation.' } : undefined);
    const { c, parent, goal: { goalId } } = f;
    const paused = c.inspectGoal(goalId);
    const owner = await c.queueConversationInput({ conversationId: parent, expectedGeneration: c.inspectConversation(parent).generation,
        text, mode: 'idle' });
    const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', owner.inputId);
    const before = input();
    await c.pauseGoal({ goalId, expectedRevision: paused.revision, cancel: true, reason: 'Continue as an ordinary conversation' });
    assert.equal(c.inspectConversation(parent).state, 'IDLE');
    assert.deepEqual(input(), before);
    assert.equal(c.inspectGoalCreation(parent).hold.kind, 'inputs');
    const result = await c.runConversation({ conversationId: parent, model: f.model, initialInputId: owner.inputId });
    assert.equal(result.status, 'delivered', result.failure);
    assert.equal(input().state, 'CONSUMED');
    assert.equal(f.continuations.length, 0);
    assert.deepEqual(c.inspectGoal(goalId).attempts, paused.attempts);
    f.pass();
});

for (const [fault, cancel] of [['changed', true], ['missing', true], ['input', true], ['changed', false], ['unreadable', false]])
test('unverified ' + (cancel ? 'cancelled' : 'active') + ' wait cannot become ordinary · ' + fault, { timeout: 20000 }, async t => {
    const f = await failedWaitWorld(t, { goal: true, completeChild: true });
    const { c, parent, goal: { goalId } } = f;
    const active = c.inspectGoal(goalId), attempt = active.attempts.at(-1);
    if (fault === 'missing') c.store.run('DELETE FROM goal_attempts WHERE id=?', attempt.attemptId);
    else if (fault === 'input') {
        const other = c.createConversation();
        const request = await c.queueConversationInput({ conversationId: other.conversationId, expectedGeneration: other.generation,
            text: 'Separate request', mode: 'idle' });
        c.store.run('UPDATE goal_attempts SET input=? WHERE id=?', request.inputId, attempt.attemptId);
    }
    else if (fault === 'unreadable') c.store.run("UPDATE goal_attempts SET data='{' WHERE id=?", attempt.attemptId);
    else c.store.run("UPDATE goal_attempts SET data=json_set(data,'$.identity.workId','elsewhere') WHERE id=?", attempt.attemptId);
    const scheduler = () => c.store.one('SELECT resource,data FROM conversation_state WHERE conversation=?', parent);
    const before = scheduler();
    if (cancel) {
        const stopped = await c.pauseGoal({ goalId, expectedRevision: active.revision, cancel: true, reason: 'Close authority without changing unknown delivery' });
        assert.equal(stopped.state, 'CANCELLED');
        assert.deepEqual(scheduler(), before);
    }
    await f.settle();
    assert.equal(c.inspectConversation(parent).state, 'WAITING');
    assert.equal(c.explicitWaitContinuation(parent), null);
    assert.deepEqual(c.inspectConversationInputs(parent), []);
    assert.equal(f.continuations.length, 0);
    const status = cancel ? c.inspectGoal(goalId) : c.conversationGoal(parent);
    assert.equal(status.startedAttempts, active.startedAttempts);
    assert.equal(status.state, cancel ? 'CANCELLED' : 'BLOCKED');
    if (!cancel) assert.match(status.reason, /author cannot be verified/);
    f.pass();
});

test('loss of the original goal attempt during history validation releases existing observers', { timeout: 20000 }, async t => {
    const f = await retained(t), { c, goal: { goalId } } = f;
    const before = f.counts(), validate = c.validatePredecessor.bind(c);
    c.validatePredecessor = async work => {
        await validate(work);
        c.store.run('DELETE FROM goal_attempts WHERE id=?', f.attempt.id);
    };
    try {
        f.start(f.model);
        const subscriber = c.waitGoal(goalId);
        await c.ordinary.drain();
        await c.goals.drain(goalId);
        assert.deepEqual(f.counts(), before);
        assert.equal(c.inspectGoal(goalId).attempts.length, 0);
        assert.equal(c.inspectConversation(f.parent).state, 'WAITING');
        const observed = await Promise.race([subscriber, new Promise(resolve => setImmediate(resolve))]);
        assert.equal(observed?.state, 'BLOCKED');
        assert.match(observed.reason, /author cannot be verified/);
        assert.equal(f.continuations.length, 0);
        f.pass();
    } finally {
        c.validatePredecessor = validate;
    }
});

for (const cancel of [false, true]) test('owner ' + (cancel ? 'cancellation' : 'pause') +
    ' at the first cold WAIT resume notification wins before scheduling', { timeout: 20000 }, async t => {
    const f = await retained(t), { c, goal: { goalId } } = f, before = f.counts();
    let stopped;
    const unsubscribe = c.subscribeGoals(() => {
        const current = c.inspectGoal(goalId);
        if (!['ACTIVE', 'WAITING_DEPENDENCY'].includes(current.state)) return;
        unsubscribe();
        stopped = c.pauseGoal({ goalId, expectedRevision: current.revision, cancel, reason: 'Stop before dependency resume' });
    });
    let resumed, failure;
    try { resumed = f.start(f.model); } catch (error) { failure = error; }
    assert.ok(stopped);
    const result = await stopped;
    await c.ordinary.drain();
    const state = cancel ? 'CANCELLED' : 'PAUSED';
    assert.equal(c.inspectGoal(goalId).state, state);
    assert.equal(c.inspectGoal(goalId).reason, 'Stop before dependency resume');
    assert.ifError(failure);
    assert.equal(resumed.state, state);
    assert.equal(result.state, state);
    assert.deepEqual(f.counts(), before);
    assert.equal(f.continuations.length, 0);
    if (!cancel) await valid(f);
    else f.pass();
});

for (const stage of ['history', 'queued']) test('a newer explicit WAIT resume survives the paused revision · ' + stage, { timeout: 20000 }, async t => {
    const f = await retained(t), { c, goal: { goalId } } = f, before = f.counts();
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const host = stage === 'history' ? c : c.ordinary.h.completed;
    const action = stage === 'history' ? 'validatePredecessor' : 'beforeFresh';
    const validate = host[action];
    let held = false;
    host[action] = async function (...args) {
        await validate.apply(this, args);
        if (held) return;
        held = true;
        entered.resolve();
        await release.promise;
    };
    let resumed;
    try {
        const first = f.start(f.model);
        await entered.promise;
        const paused = await c.pauseGoal({ goalId, expectedRevision: first.revision, reason: 'Wait for fresh ownership' });
        assert.equal(paused.state, 'PAUSED');
        assert.deepEqual(f.counts(), { ...before, inputs: before.inputs + Number(stage === 'queued') });
        const resolution = t.mock.method(c.ordinary.h, 'resolveOperation');
        resumed = f.start(f.model);
        assert.equal(resumed.state, stage === 'history' ? 'WAITING_DEPENDENCY' : 'ACTIVE');
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(resolution.mock.callCount(), 0, 'The earlier preparation still owns the conversation');
    } finally {
        release.resolve();
        await c.ordinary.drain();
        await c.goalCore.drain(goalId);
        host[action] = validate;
    }
    const done = c.inspectGoal(goalId);
    assert.equal(done.state, 'WAITING_INPUT', done.reason);
    assert.equal(done.revision, resumed.revision);
    assert.equal(done.startedAttempts, before.spent + 1);
    assert.equal(f.continuations.length, 1);
    assert.equal(done.attempts.at(-1).data.ownerContinuation.goalRevision, resumed.revision);
    f.pass();
});

test('a pending owner message settles the goal waiter while the completed dependency is being prepared', { timeout: 20000 }, async t => {
    const f = await retained(t, undefined, { completeChild: true });
    const { c, goal: { goalId } } = f, before = f.counts();
    const wait = c.inspectConversationWait(f.parent);
    assert.equal(wait.targets[0].state, 'COMPLETE');
    const validate = c.validatePredecessor.bind(c);
    let pending;
    c.validatePredecessor = async work => {
        await validate(work);
        pending = await c.queueConversationInput({ conversationId: f.parent, expectedGeneration: c.inspectConversation(f.parent).generation,
            mode: 'idle', text: 'Hold the result and check my latest request first.' });
    };
    let waiting;
    try {
        f.start(f.model);
        waiting = c.waitGoal(goalId);
        await c.ordinary.drain();
    } finally { c.validatePredecessor = validate; }
    assert.ok(pending);
    const result = await Promise.race([waiting, new Promise(resolve => setImmediate(() => resolve('unsettled')))]);
    assert.notEqual(result, 'unsettled', c.inspectGoal(goalId).reason);
    assert.equal(result.state, 'WAITING_INPUT', result.reason);
    assert.deepEqual(f.counts(), { ...before, inputs: before.inputs + 1 });
    assert.equal(c.pendingGoalInput(goalId)[0].inputId, pending.inputId);
    assert.equal(f.continuations.length, 0);
    f.pass();
});

for (const stage of ['history', 'queued']) test('a refused WAIT continuation settles goal wait without spending another turn · ' + stage, { timeout: 20000 }, async t => {
    const f = await retained(t), { c, goal: { goalId } } = f, before = f.counts();
    const host = stage === 'history' ? c : c.ordinary.h.completed;
    const action = stage === 'history' ? 'validatePredecessor' : 'beforeFresh';
    const validate = host[action];
    host[action] = async () => { throw Error('Controlled private history detail'); };
    let waiting;
    try {
        f.start(f.model);
        waiting = c.waitGoal(goalId);
        await c.ordinary.drain();
    } finally { host[action] = validate; }
    const result = await Promise.race([waiting, new Promise(resolve => setImmediate(() => resolve('unsettled')))]);
    assert.notEqual(result, 'unsettled', c.inspectGoal(goalId).reason);
    assert.equal(result.state, 'BLOCKED');
    assert.match(result.reason, /continuation/i);
    assert.doesNotMatch(result.reason, /private history detail/);
    assert.equal(c.inspectConversation(f.parent).state, stage === 'history' ? 'WAITING' : 'IDLE');
    c.ordinary.resumeAuthorized();
    await c.ordinary.drain();
    assert.deepEqual(f.counts(), { ...before, inputs: before.inputs + Number(stage === 'queued') });
    assert.equal(f.continuations.length, 0);
    if (stage === 'history') await valid(f);
    else {
        const [input] = c.inspectConversationInputs(f.parent);
        assert.equal(input.state, 'QUEUED');
        assert.equal(input.unfinishedGoalId, goalId);
        assert.ok(input.explanation.includes('gitjig goal inspect --goal ' + goalId));
        assert.equal(input.retryEligible, false, 'An ordinary retry cannot take over delivery');
        assert.equal(input.inputId, c.pendingGoalInput(goalId)[0].inputId);
        c.startGoal({ goalId, expectedRevision: result.revision, model: f.model, reconcileInputId: input.inputId });
        const done = await c.waitGoal(goalId);
        assert.equal(done.state, 'WAITING_INPUT', done.reason);
        assert.equal(done.startedAttempts, before.spent + 1);
        assert.equal(done.attempts.at(-1).inputId, input.inputId);
        assert.equal(f.continuations.length, 1);
        f.pass();
    }
});

test('an explicit owner direction supersedes the original delegated wait before the next external wait', {timeout:20000},async t=>{
 const text='Keep the earlier investigation on record. Wait for the independent deployment window.';
 let calls=0;
 const f=await retained(t,(_context,input)=>{
  if(!input.includes(text))return;
  return ++calls===1?{tool:{name:'goal_progress',arguments:{
   disposition:'wait-external',plan:'Retain both observations',reason:'Deployment window is closed',nextAction:'Wait for owner confirmation',resultIds:[]
  }}}:{text:'Waiting for confirmation of the deployment window.'};
 });
 const {c,model}=f,goalId=f.goal.goalId;
 const before=c.inspectGoal(goalId),owner=c.inspectConversation(f.parent);
 assert.equal(owner.state,'WAITING');
 assert.equal(before.attempts.at(-1).state,'WAITING');
 const queued=await c.queueConversationInput({conversationId:f.parent,expectedGeneration:owner.generation,mode:'idle',text});
 const resume={goalId,expectedRevision:before.revision,model};
 assert.throws(()=>c.startGoal(resume),/Explicit --input/);
 const source=c.store.one('SELECT s.id,s.origin FROM sources s JOIN conversation_inputs i ON i.source=s.id WHERE i.id=?',queued.inputId);
 c.store.run("UPDATE sources SET origin=json_set(origin,'$.uid',-1) WHERE id=?",source.id);
 try{assert.throws(()=>c.startGoal({...resume,reconcileInputId:queued.inputId}),/owner input/);}
 finally{c.store.run('UPDATE sources SET origin=? WHERE id=?',source.origin,source.id);}
 assert.deepEqual(c.inspectGoal(goalId),before);
 const register=c.ordinary.h.register,counts=f.counts();
 c.ordinary.h.register=()=>{throw Error('Controlled reservation refusal');};
 try{
  c.startGoal({...resume,reconcileInputId:queued.inputId});
  const blocked=await c.waitGoal(goalId);
  assert.equal(blocked.state,'BLOCKED');assert.match(blocked.reason,/Controlled reservation refusal/);
  assert.deepEqual(blocked.attempts,before.attempts);
  assert.equal(c.inspectConversation(f.parent).state,'WAITING');
  assert.equal(c.pendingGoalInput(goalId)[0].inputId,queued.inputId);
  assert.deepEqual(f.counts(),counts);assert.equal(calls,0);
 }finally{c.ordinary.h.register=register;}
 c.startGoal({...resume,expectedRevision:c.inspectGoal(goalId).revision,reconcileInputId:queued.inputId});
 await c.goals.drain(goalId);
 const view=c.inspectGoal(goalId);
 assert.equal(view.state,'WAITING_DEPENDENCY',view.reason);
 assert.equal(view.externalWait,true);
 const observed=await Promise.race([c.waitGoal(goalId),new Promise(resolve=>setImmediate(resolve))]);
 assert.deepEqual(observed,view,'The earlier child cannot keep an external wait open');
 c.goals.observeDependencies();
 assert.deepEqual(c.inspectGoal(goalId),view,'An unrelated earlier failure cannot replace the external wait');
 assert.equal(view.startedAttempts,before.startedAttempts+1);
 assert.equal(view.attempts.at(-1).inputId,queued.inputId);
 assert.equal(view.attempts[0].state,'SUPERSEDED');
 assert.deepEqual(view.attempts[0].data,before.attempts[0].data);
 // Older writers kept the superseded attempt as WAITING. Do not rewrite that history on observation.
 c.store.run("UPDATE goal_attempts SET state='WAITING' WHERE id=?",before.attempts[0].attemptId);
 const legacy=c.inspectGoal(goalId);
 c.goals.observeDependencies();
 assert.deepEqual(c.inspectGoal(goalId),legacy);
 assert.deepEqual(await Promise.race([c.waitGoal(goalId),new Promise(resolve=>setImmediate(resolve))]),legacy);
 assert.equal(f.continuations.length,0);assert.equal(calls,2);f.pass();
});

test('public cold explicit Goal resume validates source, membership and missing legacy identity before any admission', {timeout:20000},async t=>{
 const f=await retained(t),c=f.c,before=f.counts(),goalBefore=c.inspectGoal(f.goal.goalId);
 const changed={...f.model,definition:{...f.model.definition,baseUrl:'http://different.invalid'}};
 assert.throws(()=>f.start(changed),/exact original profile/);assert.deepEqual(f.counts(),before);assert.equal(c.inspectGoal(f.goal.goalId).revision,goalBefore.revision);
 assert.throws(()=>f.start({...f.model,runtime:{}}),/identifiable owned explicit profile/);assert.deepEqual(f.counts(),before);
 const data=JSON.parse(f.run.data);delete data.modelIdentity;c.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify(data),f.run.id);
 assert.throws(()=>f.start(f.model),/identity unavailable/);assert.deepEqual(f.counts(),before);c.store.run('UPDATE runs SET data=? WHERE id=?',f.run.data,f.run.id);
 c.store.run('UPDATE goal_attempts SET state=? WHERE id=?','SETTLED',f.attempt.id);assert.throws(()=>f.start(f.model),/does not belong/);assert.deepEqual(f.counts(),before);c.store.run('UPDATE goal_attempts SET state=? WHERE id=?','WAITING',f.attempt.id);
 const other=c.createGoal({endpoint:'response',conversationId:c.createConversation().conversationId,objective:'Unrelated goal',criteria:['Separate source'],turnLimit:2});c.store.run('UPDATE goal_attempts SET goal=? WHERE id=?',other.goalId,f.attempt.id);assert.throws(()=>f.start(f.model),/does not belong/);assert.deepEqual(f.counts(),before);c.store.run('UPDATE goal_attempts SET goal=? WHERE id=?',f.goal.goalId,f.attempt.id);
 // Preserve a retained unavailable label on wrong-profile refusal; an accepted
 // resume must fingerprint the exact WAIT row it commits during activation.
 c.store.run('UPDATE goal_attempts SET state=? WHERE id=?','UNAVAILABLE',f.attempt.id);
 const unavailable=c.inspectGoal(f.goal.goalId);
 assert.throws(()=>f.start(changed),/exact original profile/);
 assert.deepEqual(c.inspectGoal(f.goal.goalId),unavailable);
 assert.deepEqual(f.counts(),before);
 await valid(f);assert.equal(c.inspectGoal(other.goalId).startedAttempts,0);
});

for(const fault of ['definition','runtime'])test('late caller '+fault+' mutation cannot replace the captured original WAIT model',{timeout:20000},async t=>{
 const f=await retained(t),c=f.c,before=f.counts(),original=c.validatePredecessor.bind(c),baseUrl=f.model.definition.baseUrl;
 const identity=JSON.parse(f.run.data).modelIdentity;
 let observed=false;
 c.validatePredecessor=async work=>{await original(work);observed=true;if(fault==='definition')f.model.definition.baseUrl='http://late-drift.invalid';else f.model.runtime={};};
 try{
  f.start(f.model);await c.ordinary.drain();
  assert.equal(observed,true);
  assert.equal(c.inspectGoal(f.goal.goalId).state,'WAITING_INPUT');
  assert.equal(c.inspectGoal(f.goal.goalId).startedAttempts,before.spent+1);
  assert.equal(f.continuations.length,1);
  const runs=c.store.all("SELECT data FROM runs WHERE work=? AND json_extract(data,'$.conversation')=? ORDER BY rowid",f.run.work,f.parent);
  assert.equal(runs.length,2);
  assert.equal(JSON.parse(runs[1].data).modelIdentity,identity);
  for(let index=0;index<3;index++)c.ordinary.resumeAuthorized();
  await c.ordinary.drain();assert.equal(f.continuations.length,1);f.pass();
 }finally{c.validatePredecessor=original;f.model.definition.baseUrl=baseUrl;delete f.model.runtime;}
});

for(const fault of ['model-identity','attempt'])test('late '+fault+' drift before original WAIT enqueue preserves input/run/spend and then valid source resumes once',{timeout:20000},async t=>{
 const f=await retained(t),c=f.c,before=f.counts(),original=c.validatePredecessor.bind(c),baseUrl=f.model.definition.baseUrl;
 c.validatePredecessor=async work=>{await original(work);if(fault==='model-identity')c.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...JSON.parse(f.run.data),modelIdentity:'a'.repeat(64)}),f.run.id);else c.store.run('UPDATE goal_attempts SET data=? WHERE id=?',JSON.stringify({...JSON.parse(f.attempt.data),changedDuringHistory:true}),f.attempt.id);};
 try{f.start(f.model);await c.ordinary.drain();assert.deepEqual(f.counts(),before);assert.equal(c.inspectConversation(f.parent).state,'WAITING');}
 finally{c.validatePredecessor=original;f.model.definition.baseUrl=baseUrl;delete f.model.runtime;c.store.run('UPDATE goal_attempts SET data=? WHERE id=?',f.attempt.data,f.attempt.id);c.store.run('UPDATE runs SET data=? WHERE id=?',f.run.data,f.run.id);}
 await valid(f);
});
