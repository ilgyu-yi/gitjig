/** Real Controller/SDK assignment admission; governed drive is held/failed without an engine or paid model. */
import test from 'node:test';
import {mkdirSync, renameSync, rmSync, writeFileSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {originalGovernedAssignment} from '../../dist/controller/assignment-recovery-history.js';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {structuredAssignmentWorld} from './structured-assignment-fixture.mjs';
import {scripted} from './effect-fixture.mjs';
import {assignmentDispatchToken,captureGovernedAssignmentInput,consumeGovernedAssignmentInput} from '../../dist/controller/assignment-authority.js';
import {roleFraming,nativeRoleFraming} from '../../dist/workflow/role-framing.js';

async function world(t) {
 const f=await structuredAssignmentWorld(t,{originalGovernedDispatch:true,maxAssignments:1}),s=f.c.store;
 let entered=()=>{},attempt=0;
 f.c.changeCore.drive=async({workId})=>{
  attempt++;const a=s.one('SELECT * FROM conversation_assignments WHERE work=?',workId),data=JSON.parse(a.data);
  const inputId=data.reentries?.at(-1)?.inputId??data.inputId;
  assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?',inputId).state,'CONSUMED','Actual drive sees acknowledged workflow delivery');
  await entered({workId,inputId,attempt});
  return {workId,epoch:f.c.inspectWork(workId).epoch,reviewReady:false,phase:f.c.inspectChange(workId).phase};
 };
 await f.assign();
 const assignment=s.one('SELECT * FROM conversation_assignments WHERE source_conversation=?',f.parent);
 assert.ok(assignment?.work);assert.equal(assignment.state,'UNAVAILABLE');
 let beforeLaunch=async()=>{};
 const launch=f.c.ordinaryCore.h.launchChange;
 f.c.ordinaryCore.h.launchChange=async(...args)=>{await beforeLaunch(...args);return launch(...args);};
 const reenter=async()=>{
  let step=0;
  const model=scripted(()=>step++===0?{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',conversationId:assignment.target,
   observedDirectionRevision:f.c.inspectConversation(assignment.target).directionRevision,instructions:'Continue the same original task; source fit must remain independent'}}}:{text:'Only the original workflow was addressed.'});
  const mode=JSON.parse(s.one('SELECT data FROM conversation_assignments WHERE id=?',assignment.id).data).modelBinding.mode;
  model.provider=mode.provider;model.modelId=mode.modelId;model.definition.api='input-admission-api-'+randomUUID();
  const v=f.c.inspectConversation(f.parent);
  await f.c.queueConversationInput({conversationId:f.parent,expectedGeneration:v.generation,text:'Reenter original task '+randomUUID(),mode:'idle'});
  await f.c.runConversation({conversationId:f.parent,model});await f.c.ordinaryCore.drain();
 };
 return {...f,s,assignment,reenter,onDrive(fn){entered=fn;},beforeLaunch(fn){beforeLaunch=fn;},attempts:()=>attempt};
}

test('initial and repeated same-task dispatch acknowledge only their original input before held drive',async t=>{
 const f=await world(t),{s,assignment:a}=f;
 const {bundle}=await f.c.changeCore.bundle(a.work,{stage:'planning'},'planner');
 assert.equal(bundle.context.ownerRequest,'Owned delegated task');
 assert.equal(bundle.context.sourceProvenance.kind,'agent-governed-assignment');
 assert.equal(bundle.context.delegatingOwnerSource.raw,'Delegate owned task');
 assert.equal(Object.hasOwn(bundle.context.delegatingOwnerSource,'assignmentInputs'),false,'Initial assignment already carries the exact source');
 assert.notEqual(bundle.context.ownerSource,bundle.context.delegatingOwnerSource.id);
 assert.ok(bundle.context.requirementSourceIds.includes(bundle.context.ownerSource));
 assert.ok(bundle.context.requirementSourceIds.includes(bundle.context.delegatingOwnerSource.id));
 const before=structuredClone(bundle);
 for(const frame of [roleFraming('planner',bundle),nativeRoleFraming('planner',bundle,'authority-input',3)]){
  assert.ok(frame.prompt.includes('Owned delegated task'));assert.ok(frame.prompt.includes('Delegate owned task'));
  assert.match(frame.systemPrompt,/delegated scope/);assert.match(frame.systemPrompt,/recorded provenance/);assert.match(frame.systemPrompt,/within the assigned scope/);
 }
 assert.deepEqual(bundle,before,'Framing preserves received input and original upstream records');
 const initial=JSON.parse(a.data).inputId;assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?',initial).state,'CONSUMED');
 const work=s.one('SELECT * FROM works WHERE id=?',a.work),budgets=s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',work.lineage);
 let prior=[];
 for(let i=0;i<2;i++){
  f.onDrive(({workId,inputId})=>{
   assert.equal(workId,a.work);assert.notEqual(inputId,initial);
   const directions=f.c.interactions.impacts(a.work);assert.ok(directions.some(d=>d.input_id===inputId&&d.data.effectHold),'Delivery does not clear source-fit hold');
   for(const row of prior)assert.deepEqual(s.one('SELECT * FROM conversation_inputs WHERE id=?',row.id),row);
  });
  await f.reenter();
  const row=s.one('SELECT * FROM conversation_assignments WHERE id=?',a.id),data=JSON.parse(row.data),entry=data.reentries.at(-1);
  assert.equal(row.state,'UNAVAILABLE','Held outcome is not promoted to completion');assert.equal(data.reentries.length,i+1);
  const input=s.one('SELECT * FROM conversation_inputs WHERE id=?',entry.inputId);assert.equal(input.state,'CONSUMED');assert.equal(JSON.parse(input.data).governedWork,a.work);prior.push(input);
 }
 assert.equal(f.attempts(),3);assert.equal(s.one('SELECT COUNT(*) n FROM conversation_assignments').n,1);
 assert.deepEqual(s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',work.lineage),budgets);
 assert.equal(s.one('SELECT source FROM works WHERE id=?',a.work).source,work.source);f.pass();
});

test('later drive failure preserves consumed delivery and the independent direction hold',async t=>{
 const f=await world(t);f.onDrive(()=>{throw Error('CONTROLLED_AFTER_WORKFLOW_INPUT_ADMISSION');});await f.reenter();
 const row=f.s.one('SELECT * FROM conversation_assignments WHERE id=?',f.assignment.id),data=JSON.parse(row.data),inputId=data.reentries.at(-1).inputId;
 assert.equal(row.state,'UNAVAILABLE');assert.match(data.error,/CONTROLLED_AFTER_WORKFLOW_INPUT_ADMISSION/);
 assert.equal(f.s.one('SELECT state FROM conversation_inputs WHERE id=?',inputId).state,'CONSUMED');
 assert.ok(f.c.interactions.impacts(f.assignment.work).some(d=>d.input_id===inputId&&d.data.effectHold));f.pass();
});

for(const fault of ['model-route','foreign-source','actor-source','input-generation','direction-input'])test(`preadmission ${fault} refusal preserves exact undelivered input`,async t=>{
 const f=await world(t);let before,inputId;
 f.beforeLaunch((_id,request)=>{
  const data=JSON.parse(f.s.one('SELECT data FROM conversation_assignments WHERE id=?',f.assignment.id).data),entry=data.reentries.at(-1);
  inputId=entry.inputId;
  if(fault==='model-route')delete request.model;
  if(fault==='foreign-source')f.s.run('UPDATE conversation_inputs SET source=? WHERE id=?',JSON.parse(f.assignment.data).instructionsSource,inputId);
  if(fault==='actor-source'){
   const source=f.s.one('SELECT origin FROM sources WHERE id=?',entry.source),origin=JSON.parse(source.origin);origin.actor={...origin.actor,runId:randomUUID()};
   f.s.run('UPDATE sources SET origin=? WHERE id=?',JSON.stringify(origin),entry.source);
  }
  if(fault==='input-generation')f.s.run('UPDATE conversation_inputs SET generation=generation+1 WHERE id=?',inputId);
  if(fault==='direction-input')f.s.run("UPDATE conversation_directions SET data=json_set(data,'$.inputId',?) WHERE source=?",randomUUID(),entry.source);
  before=f.s.one('SELECT * FROM conversation_inputs WHERE id=?',inputId);
 });
 await f.reenter();assert.ok(inputId);assert.equal(before.state,'DISPATCHED_WORKFLOW');
 assert.deepEqual(f.s.one('SELECT * FROM conversation_inputs WHERE id=?',inputId),before);
 assert.equal(f.attempts(),1,'Refused delivery never reaches another governed drive');
 assert.equal(f.s.one('SELECT state FROM conversation_assignments WHERE id=?',f.assignment.id).state,'UNAVAILABLE');f.pass();
});

test('cancellation before owned reentry admission cannot acknowledge its input',async t=>{
 const f=await world(t);let inputId;
 f.beforeLaunch(async()=>{
  inputId=JSON.parse(f.s.one('SELECT data FROM conversation_assignments WHERE id=?',f.assignment.id).data).reentries.at(-1).inputId;
  await f.c.cancelWork({workId:f.assignment.work});
 });
 await f.reenter();assert.ok(inputId);assert.equal(f.attempts(),1);
 assert.equal(f.s.one('SELECT state FROM conversation_inputs WHERE id=?',inputId).state,'CANCELLED');
 assert.equal(f.s.one('SELECT state FROM conversation_assignments WHERE id=?',f.assignment.id).state,'CANCELLED');f.pass();
});

test('old dispatch token cannot consume a newer exact reentry input',async t=>{
 const f=await world(t);await f.reenter();
 const old=captureGovernedAssignmentInput(f.s,f.assignment.id);
 f.beforeLaunch(()=>{
  const before=f.s.all('SELECT * FROM conversation_inputs WHERE conversation=? ORDER BY rowid',f.assignment.target);
  assert.notEqual(assignmentDispatchToken(f.s,f.assignment.id),old.dispatchToken);
  assert.throws(()=>consumeGovernedAssignmentInput(f.s,f.assignment.id,f.assignment.work,old),/input changed before admission/);
  assert.deepEqual(f.s.all('SELECT * FROM conversation_inputs WHERE conversation=? ORDER BY rowid',f.assignment.target),before);
 });
 await f.reenter();assert.equal(f.attempts(),3);f.pass();
});


test('workflow acknowledgment preserves newer direct owner input and its source-fit direction',async t=>{
 const f=await world(t);let newer,before;
 f.beforeLaunch(async()=>{
  const v=f.c.inspectConversation(f.assignment.target);
  newer=await f.c.queueConversationInput({conversationId:v.conversationId,expectedGeneration:v.generation,text:'A later owner condition still requires independent source fit',mode:'idle'});
  before=f.s.one('SELECT * FROM conversation_inputs WHERE id=?',newer.inputId);
 });
 await f.reenter();assert.equal(f.attempts(),2);assert.ok(newer);
 assert.deepEqual(f.s.one('SELECT * FROM conversation_inputs WHERE id=?',newer.inputId),before);
 assert.ok(f.c.interactions.impacts(f.assignment.work).some(d=>d.input_id===newer.inputId&&d.data.effectHold));f.pass();
});

for(const fault of ['dispatch-token','cancellation','source-raw','input-text','delivery-bytes'])test(`actual initial capture await preserves input on ${fault} drift`,async t=>{
 const f=await structuredAssignmentWorld(t,{originalGovernedDispatch:true}),s=f.c.store,begin=f.c.changeCore.begin.bind(f.c.changeCore);
 let inputId,drives=0;
 f.c.changeCore.drive=async()=>{drives++;assert.fail('Changed initial capture cannot reach governed drive');};
 f.c.changeCore.begin=async(...args)=>{
  const begun=await begin(...args),a=s.one('SELECT * FROM conversation_assignments WHERE work=?',begun.workId),data=JSON.parse(a.data);inputId=data.inputId;
  if(fault==='dispatch-token')s.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify({...data,inputId:randomUUID()}),a.id);
  else if(fault==='cancellation')await f.c.cancelWork({workId:begun.workId});
  else{
   if(fault!=='input-text')s.run('UPDATE sources SET raw=? WHERE id=?','Changed after original capture',data.instructionsSource);
   if(fault!=='source-raw')s.run('UPDATE conversation_inputs SET text=? WHERE id=?','Changed after original capture',inputId);
  }
  return begun;
 };
 await f.assign();assert.ok(inputId);assert.equal(drives,0);
 assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?',inputId).state,fault==='cancellation'?'CANCELLED':'QUEUED');f.pass();
});

for (const boundary of ['accepted', 'capturing'])
test('a directory swap while ' + boundary + ' preserves the only assignment for same-task resume', async t => {
    const f = await structuredAssignmentWorld(t, {originalGovernedDispatch: true, maxAssignments: 1,
        runtimeProfile: {dockerBinary: '/usr/bin/false', dockerContext: 'unused', image: 'sha256:' + '0'.repeat(64)}});
    const {c, parent} = f, s = c.store, root = c.listProjects().find(p => p.id === 'P').sourceRoot;
    const patch = c.patchRun.bind(c), drive = c.changeCore.drive.bind(c.changeCore);
    let replaced = false, drives = 0, launches = 0;
    const replace = () => {
        renameSync(root, root + '.prior');
        replaced = true;
        mkdirSync(root);
        writeFileSync(path.join(root, 'file.txt'), 'replacement');
    };
    const restore = () => {
        assert.equal(replaced, true);
        rmSync(root, {recursive: true});
        renameSync(root + '.prior', root);
        replaced = false;
    };
    const launch = c.ordinary.h.launchChange;
    t.mock.method(c.ordinary.h, 'launchChange', (...args) => {
        if (++launches === 1 && boundary === 'accepted') replace();
        return launch(...args);
    });
    t.mock.method(c, 'patchRun', (run, phase, data) => {
        patch(run, phase, data);
        if (phase === 'CAPTURING' && launches === 1 && boundary === 'capturing') replace();
    });
    t.mock.method(c.changeCore, 'drive', (options, directory) => {
        drives++;
        if (drives === 1) replace();
        return drive({...options, maximumSteps: 1}, directory);
    });
    try { await f.assign(); } finally { restore(); }
    const a = s.one('SELECT * FROM conversation_assignments WHERE source_conversation=?', parent);
    const data = JSON.parse(a.data), held = c.inspectChange(a.work);
    assert.equal(drives, 0);
    assert.equal(held.phase, 'BLOCKED');
    assert.equal(held.baseVersion, null);
    assert.equal(held.execution.consumed, 1);
    assert.equal(a.state, 'UNAVAILABLE');
    assert.ok(data.resultId);
    const initial = () => s.one('SELECT * FROM conversation_inputs WHERE id=?', data.inputId);
    const before = initial(), receipt = JSON.parse(before.data);
    assert.equal(before.state, 'CONFLICTED');
    assert.equal(before.text, 'Owned delegated task');
    assert.equal(receipt.governedWork, undefined);
    assert.deepEqual(receipt.terminalAssignment, {kind: 'initial-capture-failed', runId: c.inspectWork(a.work).runs[0].id});
    assert.equal(originalGovernedAssignment(s, a.id).work.id, a.work);
    for (const field of ['mode', 'text']) {
        s.run('UPDATE conversation_inputs SET ' + field + '=? WHERE id=?', 'changed', before.id);
        assert.throws(() => originalGovernedAssignment(s, a.id), /capture failure/);
        s.run('UPDATE conversation_inputs SET ' + field + '=? WHERE id=?', before[field], before.id);
    }
    assert.deepEqual(c.inspectConversationInputs(a.target), []);
    const mode = data.modelBinding.mode;
    let step = 0, instructions, resumed, probe, stale, refused;
    const model = scripted(context => {
        const result = context.messages.filter(m => m.role === 'toolResult').at(-1);
        if (!step++) return {tool: {name: 'conversation_status', arguments: {conversationId: a.target}}};
        if (probe && step === 4) {
            refused = result.isError;
            return {text: 'Inspect the original request.'};
        }
        const payload = JSON.parse(result.content.find(part => part.type === 'text').text);
        if (step === 2) {
            const status = payload.assignments.find(row => row.assignmentId === a.id);
            instructions = status.resume;
            if (probe) {
                if (boundary === 'accepted')
                    s.run('UPDATE conversation_inputs SET text=? WHERE id=?', 'Different request', before.id);
                else s.run("UPDATE change_state SET data=json_set(data,'$.request',?) WHERE work=?", 'Different request', a.work);
                return {tool: {name: 'conversation_status', arguments: {conversationId: a.target}}};
            }
            return {tool: {name: 'conversation_resume_assignment', arguments: instructions}};
        }
        if (probe) {
            stale = payload.assignments.find(row => row.assignmentId === a.id);
            return boundary === 'accepted' ? {tool: {name: 'conversation_resume_assignment', arguments: instructions}}
                : {tool: {name: 'conversation_assign', arguments: {assignmentId: a.id, conversationId: a.target,
                    projectId: 'P', observedDirectionRevision: instructions.observedDirectionRevision,
                    operation: 'change', instructions: 'Continue the same task'}}};
        }
        resumed = payload;
        return {text: 'The original task has been resumed.'};
    });
    model.provider = mode.provider;
    model.modelId = mode.modelId;
    model.definition.api = 'capture-reentry-' + randomUUID();
    // A legacy or uncertain initial delivery can still be queued. It is never an ordinary prompt.
    s.run("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?", before.id);
    try {
        await assert.rejects(c.runConversation({conversationId: a.target, initialInputId: before.id, model}), /governed assignment/);
        assert.equal(c.inspectConversation(a.target).workId, a.work);
        assert.throws(() => originalGovernedAssignment(s, a.id), /correspondence/);
    } finally { s.run("UPDATE conversation_inputs SET state='CONFLICTED' WHERE id=?", before.id); }
    const resume = async resultId => {
        step = 0;
        instructions = resumed = undefined;
        await c.queueConversationInput({conversationId: parent, expectedGeneration: c.inspectConversation(parent).generation,
            mode: 'idle', text: 'Resume the same task with the original instructions'});
        assert.equal((await c.runConversation({conversationId: parent, model})).status, 'delivered');
        await c.ordinaryCore.drain();
        assert.equal(instructions?.resultId, resultId);
        if (probe) {
            assert.equal(stale.assignmentId, a.id);
            assert.equal(stale.resume, undefined);
            assert.equal(stale.reentry, undefined);
            assert.equal(refused, true);
            assert.deepEqual(s.one('SELECT * FROM conversation_assignments WHERE id=?', a.id), a);
            assert.equal(s.all('SELECT id FROM conversation_inputs WHERE conversation=?', a.target).length, 1);
            assert.equal(launches, 1);
            return;
        }
        assert.equal(resumed?.assignmentId, a.id);
        assert.equal(resumed?.workId, a.work);
    };
    const state = s.one('SELECT data FROM change_state WHERE work=?', a.work);
    probe = true;
    try { await resume(data.resultId); } finally {
        s.run('UPDATE conversation_inputs SET text=? WHERE id=?', before.text, before.id);
        s.run('UPDATE change_state SET data=? WHERE work=?', state.data, a.work);
        probe = false;
    }
    try { await resume(data.resultId); } finally { if (replaced) restore(); }
    const failed = JSON.parse(s.one('SELECT data FROM conversation_assignments WHERE id=?', a.id).data);
    assert.ok(failed.resultId && failed.resultId !== data.resultId);
    assert.equal(c.inspectChange(a.work).baseVersion, null);
    assert.equal(c.inspectChange(a.work).execution.consumed, 1);
    await resume(failed.resultId);
    assert.equal(drives, 2);
    const current = c.inspectChange(a.work);
    assert.equal(current.phase, 'BASE_CAPTURED');
    assert.equal(current.execution.consumed, 2);
    assert.equal(current.execution.reserved, 0);
    const plan = await c.changeCore.bundle(a.work, {stage: 'planning'}, 'planner');
    assert.equal(plan.bundle.context.ownerRequest, before.text);
    const captured = s.one('SELECT data FROM change_state WHERE work=?', a.work);
    s.run("UPDATE change_state SET data=json_set(data,'$.request',?) WHERE work=?", 'Another task', a.work);
    try { assert.throws(() => plan.assertCurrent(), /change request/); }
    finally { s.run('UPDATE change_state SET data=? WHERE work=?', captured.data, a.work); }
    assert.equal(readFileSync(path.join(current.versions.find(v => v.id === current.baseVersion).artifact, 'file.txt'), 'utf8'), 'owned source');
    assert.deepEqual(initial(), before);
    const entries = JSON.parse(s.one('SELECT data FROM conversation_assignments WHERE id=?', a.id).data).reentries;
    assert.equal(entries.length, 2);
    for (const next of entries)
        assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?', next.inputId).state, 'CONSUMED');
    assert.deepEqual(c.inspectConversationInputs(a.target), []);
    f.pass();
});

test('a revised goal stays bound to the actual assigning author after later edits and restart',async t=>{
 const f=await structuredAssignmentWorld(t,{originalGovernedDispatch:true,maxAssignments:1}),{c}=f,conversationId=f.parent;
 c.changeCore.drive=async({workId})=>({workId,epoch:c.inspectWork(workId).epoch,reviewReady:false,phase:c.inspectChange(workId).phase});
 const first='Export the original value α.';
 const {goalId}=c.createGoal({conversationId,endpoint:'review-ready-change',objective:first,criteria:['Keep existing imports'],turnLimit:12});
 const wait={tool:{name:'goal_progress',arguments:{disposition:'wait-external',plan:'Check the original request',
  nextAction:'Confirm the public interface',reason:'Awaiting owner input',resultIds:[]}}};
 const steps=[wait,{text:'Awaiting confirmation.'}];
 const model=scripted(()=>steps.shift()??{text:'Done.'});
 model.provider='goal-assignment-'+randomUUID();model.definition.api='goal-assignment-api-'+randomUUID();
 model.definition.models[0].contextWindow=200000;
 const run=async()=>{
  c.startGoal({goalId,expectedRevision:c.inspectGoal(goalId).revision,model});
  const goal=await c.waitGoal(goalId);
  await c.ordinaryCore.drain();
  assert.equal(goal.state,'WAITING_DEPENDENCY',goal.reason);
  return goal.revision;
 };
 // Valid owner text can occupy more than 64 KiB after JSON escaping.
 const criteria=['Preserve the existing locale β2.',...Array.from({length:15},(_,i)=>'Quote sample '+i+' '+ '"'.repeat(2000))];
 const definition={endpoint:'review-ready-change',objective:'Export the revised value β.',criteria};
 c.reviseGoal({goalId,expectedRevision:await run(),...definition,reason:'Owner changed the interface'});
 const instructions='Update the consumer default.';
 steps.push({tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',instructions}}},wait,{text:'Task assigned.'});
 const revision=await run();
 const a=c.store.one('SELECT * FROM conversation_assignments WHERE source_conversation=?',conversationId);
 assert.ok(a?.work);
 const later='A later objective γ for the next task.';
 c.reviseGoal({goalId,expectedRevision:revision,...definition,objective:later,reason:'Update quoting '+ '"'.repeat(3000)});
 await c.close();
 const {openController}=await import('../../dist/controller/index.js');
 const cold=await openController({installationHome:f.home,interactionDelegation:{projectIds:['P'],maxAssignments:1}});
 try{
  const read=()=>cold.changeCore.bundle(a.work,{stage:'planning'},'planner');
  const {bundle,assertCurrent}=await read();
  const owner=bundle.context.delegatingOwnerSource;
  assert.equal(bundle.context.ownerRequest,instructions);
  assert.equal(JSON.parse(owner.raw).objective,first);
  assert.deepEqual(owner.acceptedGoal,{goalId,revision,...definition});
  assert.equal(owner.assignmentInputs,undefined);
  for(const frame of [roleFraming('planner',bundle),nativeRoleFraming('planner',bundle,'goal-assignment',3)]){
   assert.ok(frame.prompt.includes(first)&&frame.prompt.includes(definition.objective)&&frame.prompt.includes(definition.criteria[0]));
   assert.ok(!frame.prompt.includes(later));
   assert.match(frame.systemPrompt,/acceptedGoal/);
  }
  const source=JSON.parse(a.data).instructionsSource;
  const s=cold.store,change=s.one("SELECT id,data FROM goal_events WHERE goal=? AND kind='owner-definition' ORDER BY rowid DESC LIMIT 1",goalId);
  assert.ok(Buffer.byteLength(change.data)>65536);
  const originalGoal=s.one('SELECT data FROM goals WHERE id=?',goalId);
  try{
   // Isolate the size of unrelated historical evidence from the selected definition.
   const history=Array.from({length:512},(_,i)=>({id:'old-'+i,state:'owner-superseded',resolution:'x'.repeat(3072)}));
   s.run("UPDATE goals SET data=json_set(data,'$.findings',json(?)) WHERE id=?",JSON.stringify(history),goalId);
   assert.deepEqual((await read()).bundle.context.delegatingOwnerSource,owner);
  }finally{s.run('UPDATE goals SET data=? WHERE id=?',originalGoal.data,goalId);}
  assertCurrent();
  try{
   s.run("UPDATE goal_events SET data=json_set(data,'$.previous.objective','substituted') WHERE id=?",change.id);
   assert.throws(()=>assertCurrent(),/goal definition/);
   await assert.rejects(read(),/goal definition/);
  }finally{s.run('UPDATE goal_events SET data=? WHERE id=?',change.data,change.id);}
  assertCurrent();
  const original=s.one('SELECT origin FROM sources WHERE id=?',source);
  try{
   s.run("UPDATE sources SET origin=json_remove(origin,'$.ownerGoalHash') WHERE id=?",source);
   await assert.rejects(read(),/goal reference/);
  }finally{s.run('UPDATE sources SET origin=? WHERE id=?',original.origin,source);}
  assertCurrent();
 }finally{await cold.close();}
 f.pass();
});
