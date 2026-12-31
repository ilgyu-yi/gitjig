/** Actual Controller/Pi assignment/result admission; physical execution and model decisions are controlled. */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {scripted,withValueCases} from './effect-fixture.mjs';

const checker=value=>withValueCases(`console.log(JSON.stringify({version:1,assertions:[{id:'${value===4?'four':'three'}',passed:require('./consumer.cjs')===${value}}]}));\n`);

const root=await temporaryDirectory('completed-assignment-feedback'),shim=path.join(root,'scope.mjs'),scopes=[];
await fs.writeFile(shim,'export async function createScope(options){return globalThis.__completedFeedbackScope(options)}');
registerHooks({resolve(specifier,context,next){
 if(context.parentURL?.endsWith('/controller/change-core.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(shim).href,shortCircuit:true};
 return next(specifier,context);
}});
globalThis.__completedFeedbackScope=async options=>{
 const safe=p=>{const full=path.resolve(options.workRoot,p);assert.ok(full===options.workRoot||full.startsWith(options.workRoot+path.sep));return full;};
 const scope={workspaceRoot:options.workRoot,containerId:'controlled-'+randomUUID(),validatePath:safe,
  readFile:p=>fs.readFile(safe(p),'utf8'),access:(p,m)=>fs.access(safe(p),m),writeFile:(p,c)=>fs.writeFile(safe(p),c),mkdir:p=>fs.mkdir(safe(p),{recursive:true}),exec:()=>assert.fail('No host execution of authored code'),closed:false,
  async execute(command){
   assert.equal(command,'node check.cjs');
   const descriptor=JSON.parse(await fs.readFile(path.join(options.inputRoot,'verification-cases.json'),'utf8'));
   const value=Number((await fs.readFile(safe('consumer.cjs'),'utf8')).match(/exports=(\d+)/)[1]);
   const expected=Number(descriptor.cases[0].declaration.expected.value);
   assert.equal(await fs.readFile(safe('check.cjs'),'utf8'),checker(expected));
   const cases=descriptor.cases.map(c=>({id:c.id,inputDigest:c.inputDigest,
    observed:{kind:Number(c.declaration.input.literalUtf8)===value?'return':'rejection',value:String(value)}}));
   return{exitCode:0,stdout:JSON.stringify({version:1,assertions:[{id:expected===4?'four':'three',passed:value===expected}],cases}),stderr:''};
  },
  async close(){scope.closed=true;return{state:'removed'}}};scopes.push(scope);return scope;
};
const {structuredAssignmentWorld}=await import('./structured-assignment-fixture.mjs');
after(async()=>{assert.ok(scopes.every(scope=>scope.closed));delete globalThis.__completedFeedbackScope;await fs.rm(root,{recursive:true,force:true});});
const toolResult=(context,name)=>{const row=context.messages.filter(m=>m.role==='toolResult'&&m.toolName===name).at(-1);assert.ok(row);const text=row.content.filter(p=>p.type==='text').map(p=>p.text).join('');return{isError:!!row.isError,value:row.isError?text:JSON.parse(text)};};

async function readyFixture(t,onRole){
 const f=await structuredAssignmentWorld(t,{originalGovernedDispatch:true,maxAssignments:1,runtimeProfile:{dockerBinary:process.execPath,dockerContext:'controlled',image:'sha256:'+'a'.repeat(64)}}),c=f.c,s=c.store;
 await fs.writeFile(path.join(f.root,'source/consumer.cjs'),'module.exports=2;\n');await fs.writeFile(path.join(f.root,'source/check.cjs'),checker(3));
 let step=0,assignment,action;
 const model=scripted(context=>action(context),onRole);
 action=()=>step++===0?{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',instructions:'Consumer exports3 using its existing checker; obtain checks and independent review.'}}}:{text:'Original task allocated.'};
 // Isolate reentry from the synthetic model's context ceiling; no live capacity claim.
 model.definition.models[0].contextWindow=200000;
 model.provider='completed-feedback-'+randomUUID();model.definition.api='completed-feedback-api-'+randomUUID();
 const turn=async(text,conversationId=f.parent)=>{await c.queueConversationInput({conversationId,expectedGeneration:c.inspectConversation(conversationId).generation,text,mode:'idle'});const result=await c.runConversation({conversationId,model});await c.ordinaryCore.drain();assert.equal(result.status,'delivered');};
 await turn('Delegate one code change through real governed checks and independent review.');
 assignment=s.one('SELECT * FROM conversation_assignments WHERE source_conversation=?',f.parent);assert.equal(assignment.state,'COMPLETE');
 const ready=c.inspectChange(assignment.work);assert.equal(ready.phase,'REVIEW_READY',JSON.stringify(ready.blocked));assert.equal(ready.reviewReady,true);assert.ok(s.one("SELECT id FROM check_runs WHERE work=? AND status='pass'",assignment.work));assert.ok(s.one("SELECT id FROM role_launches WHERE work=? AND role='reviewer' AND status='COMPLETE'",assignment.work));
 return{f,c,s,assignment,ready,model,turn,setAction(fn){action=fn;}};
}

test('completed original accepts explicit corrective feedback through the same assignment at its creation ceiling',async t=>{
 const {f,c,s,assignment,turn,setAction}=await readyFixture(t);let step=0,status,acceptance,drives=0;
 const originalResults=s.all('SELECT * FROM conversation_results WHERE conversation=? ORDER BY rowid',assignment.target),originalChecks=s.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid',assignment.work),originalVersions=s.all('SELECT * FROM change_versions WHERE work=? ORDER BY rowid',assignment.work),budget=s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',assignment.work);
 // Stop only the new procedure after original Controller dispatch acknowledges
 // its exact input. This control proves admission, not corrective task success.
 c.changeCore.drive=async()=>{drives++;throw Error('CONTROLLED_STOP_AFTER_CORRECTIVE_INPUT_ADMISSION');};f.expectBackgroundFailure();
 setAction(context=>{if(step++===0)return{tool:{name:'conversation_status',arguments:{conversationId:assignment.target}}};
  if(step===2){status=toolResult(context,'conversation_status');assert.equal(status.isError,false);assert.equal(status.value.assignments[0].reentry.conversationId,assignment.target);return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',conversationId:assignment.target,assignmentId:status.value.assignments[0].reentry.assignmentId,observedDirectionRevision:status.value.directionRevision,instructions:'Independently assess corrective feedback on this SAME task; retain the prior result and used allowance.'}}};}
  acceptance=toolResult(context,'conversation_assign');return{text:'Feedback admission observed.'};});
 await turn('A subsequent owner review found verification evidence missing. Correct this same existing work, not a replacement.');
 assert.equal(acceptance?.isError,false,JSON.stringify(acceptance));assert.equal(acceptance.value.accepted,true);assert.equal(acceptance.value.reentry,true);assert.equal(acceptance.value.assignmentId,assignment.id);assert.equal(acceptance.value.workId,assignment.work);assert.equal(drives,1);
 assert.equal(s.one('SELECT COUNT(*) n FROM conversation_assignments').n,1);assert.deepEqual(s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',assignment.work),budget);
 for(const row of originalResults)assert.deepEqual(s.one('SELECT * FROM conversation_results WHERE id=?',row.id),row);
 for(const row of originalChecks)assert.deepEqual(s.one('SELECT * FROM check_runs WHERE id=?',row.id),row);
 for(const row of originalVersions)assert.deepEqual(s.one('SELECT * FROM change_versions WHERE id=?',row.id),row);
 const reentry=JSON.parse(s.one('SELECT data FROM conversation_assignments WHERE id=?',assignment.id).data).reentries.at(-1);
 assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?',reentry.inputId).state,'CONSUMED');assert.equal(JSON.parse(s.one('SELECT data FROM conversation_directions WHERE source=?',reentry.source).data).effectHold,true);
 f.pass();
});

function targetSnapshot(f){
 const {s,assignment:a}=f;
 return JSON.stringify({work:s.one('SELECT * FROM works WHERE id=?',a.work),assignment:s.one('SELECT * FROM conversation_assignments WHERE id=?',a.id),
  inputs:s.all('SELECT * FROM conversation_inputs WHERE conversation=? ORDER BY rowid',a.target),sources:s.all('SELECT * FROM sources WHERE conversation=? ORDER BY rowid',a.target),directions:s.all('SELECT * FROM conversation_directions WHERE conversation=? ORDER BY rowid',a.target),
  budgets:s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',a.work),target:s.one('SELECT * FROM conversation_state WHERE conversation=?',a.target),versions:s.all('SELECT * FROM change_versions WHERE work=? ORDER BY rowid',a.work),
  assignmentIds:s.all('SELECT id FROM conversation_assignments ORDER BY rowid')});
}

function inspectHeldFeedback(f){
 const {c,assignment:a}=f,before=targetSnapshot(f);
 const change=c.inspectChange(a.work),work=c.inspectWorkRecovery(a.work),result=c.inspectChangeResult(a.work);
 assert.equal(change.phase,'BLOCKED');
 assert.equal(change.reviewReady,false);
 assert.equal(work.recoveryHold?.kind,'blocked');
 assert.ok(change.blocked[0]);
 assert.equal(work.recoveryHold.blocker,change.blocked[0]);
 assert.equal(result.blocked[0],change.blocked[0]);
 assert.equal(result.reviewReady,false);
 assert.equal(work.heldDirectionCount,1);
 for(const view of [work,result,change]){
  assert.equal(view.nextAction,change.nextAction);
  assert.ok(view.nextAction.includes('/work '+a.work));
  assert.ok(view.nextAction.includes('/result '+a.work));
  assert.doesNotMatch(view.nextAction,/reviewed delivery actions/);
 }
 assert.equal(targetSnapshot(f),before);
 return change;
}

test('cold change inspection distinguishes a held follow-up from the recorded review and preserves stronger holds',async t=>{
 const f=await readyFixture(t),{c,s,assignment:a}=f;
 await c.queueConversationInput({conversationId:a.target,expectedGeneration:c.inspectConversation(a.target).generation,
  text:'Review a possible change to the required export before using the result.',mode:'idle'});
 const pending=inspectHeldFeedback(f);
 // Alter only this fixture inside a savepoint. An earlier review cannot bypass
 // missing rules, unsettled cleanup or an exhausted allowance on the same work.
 for(const [sql,check] of [
  ["UPDATE change_state SET data=json_set(data,'$.contractsVersion','missing-rules') WHERE work=?",
   view=>assert.equal(view.workflowCriteriaHold,'unavailable')],
  ["UPDATE runs SET phase='UNKNOWN' WHERE work=?",
   view=>assert.equal(c.inspectWorkRecovery(view.workId).recoveryHold.kind,'settlement')],
  ["UPDATE budgets SET consumed=lim WHERE kind='execution' AND lineage=?",
   view=>assert.match(view.nextAction,/Extend shared execution allowance/)],
 ]){
  s.run('SAVEPOINT test_hold');
  try{
   s.run(sql,a.work);
   const held=c.inspectChange(a.work);
   assert.equal(held.phase,'BLOCKED');
   assert.equal(held.reviewReady,false);
   assert.equal(held.recordedPhase,'REVIEW_READY');
   assert.notEqual(held.nextAction,pending.nextAction);
   check(held);
  }finally{s.run('ROLLBACK TO test_hold');s.run('RELEASE test_hold');}
 }
 assert.deepEqual(c.inspectChange(a.work),pending);
 await c.close();
 const entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js');
 const inspect=async()=>JSON.parse((await promisify(execFile)(process.execPath,[entry,'change','inspect','--work',a.work,'--home',f.f.home],{
  env:{...process.env,HOME:f.f.root,TMPDIR:f.f.root,NODE_OPTIONS:'',NODE_PATH:''},maxBuffer:8*1024*1024,timeout:15000
 })).stdout);
 const cold=await inspect();
 // Compare the complete public JSON, including checks and original accounting.
 assert.deepEqual(cold,JSON.parse(JSON.stringify(pending)));
 assert.deepEqual(await inspect(),cold);
 f.f.pass();
});
for(const held of ['stale-direction','cancelled','unknown','active-producer','obsolete-target','wrong-assignment','coerced-assignment','wrong-operation','wrong-original-operation','wrong-work-kind','execution','resolution'])test('completed feedback preserves original state on '+held,async t=>{
 const f=await readyFixture(t),{c,s,assignment:a}=f;let step=0,before,answer;
 if(held==='cancelled'){s.run("UPDATE works SET state='CANCELLED' WHERE id=?",a.work);s.run("UPDATE conversation_assignments SET state='CANCELLED' WHERE id=?",a.id);}
 if(held==='unknown')s.run("UPDATE works SET state='UNKNOWN' WHERE id=?",a.work);
 if(held==='wrong-original-operation')s.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify({...JSON.parse(a.data),operation:'investigate'}),a.id);
 if(held==='wrong-work-kind'){const row=s.one('SELECT data FROM works WHERE id=?',a.work);s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({...JSON.parse(row.data),kind:'ordinary-conversation'}),a.work);}
 if(held==='active-producer')s.run("UPDATE runs SET phase='RUNNING' WHERE id=(SELECT id FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1)",a.work);
 if(held==='obsolete-target')s.run('UPDATE conversation_state SET work=? WHERE conversation=?',c.inspectConversation(f.f.parent).workId,a.target);
 if(['execution','resolution'].includes(held))s.run('UPDATE budgets SET consumed=lim WHERE lineage=? AND kind=?',a.work,held);
 const controlledRun=held==='active-producer'?s.one('SELECT id FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1',a.work):null;
 try{
 f.setAction(context=>{if(step++===0){before=targetSnapshot(f);return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:held==='wrong-operation'?'investigate':'change',conversationId:a.target,assignmentId:held==='wrong-assignment'?randomUUID():held==='coerced-assignment'?17:a.id,observedDirectionRevision:c.inspectConversation(a.target).directionRevision+(held==='stale-direction'?1:0),instructions:'Correct this same original result without replacement or allowance extension.'}}};}answer=toolResult(context,'conversation_assign');return{text:'Original refusal observed.'};});
 await f.turn('Owner corrective feedback; preserve every original hold.');
 assert.equal(targetSnapshot(f),before);
 if(['execution','resolution'].includes(held)){assert.equal(answer.isError,false);assert.equal(answer.value.accepted,false);assert.equal(answer.value.instructionsAccepted,false);assert.deepEqual(answer.value.ownerAction.exhausted,[held]);assert.equal(answer.value.wait,undefined);}
 else assert.equal(answer.isError,true,JSON.stringify(answer));
 f.f.pass();
 }finally{if(controlledRun)s.run("UPDATE runs SET phase='SETTLED' WHERE id=?",controlledRun.id);}
});

async function requestCorrection(f,instructions){
 const {assignment:a}=f;
 let step=0,accepted;
 f.setAction(context=>{
  if(step++===0)return{tool:{name:'conversation_status',arguments:{conversationId:a.target}}};
  if(step===2){
   const status=toolResult(context,'conversation_status');
   assert.equal(status.isError,false);
   return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',conversationId:a.target,
    assignmentId:a.id,observedDirectionRevision:status.value.directionRevision,instructions}}};
  }
  accepted=toolResult(context,'conversation_assign');
  return{text:'Corrective admission observed.'};
 });
 await f.turn('Continue the original assignment under its recorded owner requirements.');
 assert.equal(accepted.isError,false,JSON.stringify(accepted));
 assert.equal(accepted.value.reentry,true);
 assert.equal(accepted.value.assignmentId,a.id);
 assert.equal(accepted.value.workId,a.work);
}

test('completed feedback cannot amend the original requirement on an agent claim alone',async t=>{
 const f=await readyFixture(t,({body,result})=>{
  if(body?.context.stage!=='source-fit')return;
  // Even an adjudicator calling this a scope change cannot supply owner authority.
  for(const decision of result.inputDecisions)decision.impact='scope-change';
 });
 const {assignment:a,c,s}=f;
 const original=s.all('SELECT * FROM conversation_results WHERE conversation=? ORDER BY rowid',a.target);
 await requestCorrection(f,'Owner now requires value4. Update the original consumer and checker.');
 const current=inspectHeldFeedback(f);
 assert.equal(current.recordedNextAction,'source-fit');
 assert.match(current.nextAction,/owner/i);
 assert.equal(current.reviewReady,false);
 assert.match(current.blocked.join(' '),/Scope change requires a verified owner input/);
 assert.equal(current.candidateVersion,f.ready.candidateVersion);
 assert.deepEqual(current.checks,f.ready.checks);
 const held=c.inspectChangeResult(a.work).heldDirections;
 assert.deepEqual(held.entries.map(row=>row.sourceOrigin),['agent-governed-reentry']);
 for(const row of original)assert.deepEqual(s.one('SELECT * FROM conversation_results WHERE id=?',row.id),row);
 assert.equal(s.one('SELECT COUNT(*) n FROM effect_operations WHERE work=?',a.work).n,0);
 f.f.pass();
});

test('completed feedback reaches a new reviewed publication with a separately reviewed owner allowance extension',async t=>{
 const f=await readyFixture(t,({role,result})=>{
  if(role==='planner')result.plan.intent=result.plan.requirements[0].text;
 });
 const {c,s,assignment:a}=f,oldCandidate=f.ready.candidateVersion;
 const oldResult=s.one('SELECT * FROM conversation_results WHERE conversation=? ORDER BY rowid DESC LIMIT 1',a.target);
 const oldChecks=s.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid',a.work);
 // Extending one allowance preserves the first result. A change of scope
 // requires the owner's exact direction on the original governed work.
 const beforeAllowance=c.inspectWorkAllowance(a.work);
 const extension={expected:beforeAllowance,kind:'resolution',additional:2,reason:'Owner authorizes two more resolutions for this original work.'};
 c.extendWorkAllowance(extension);
 const extended=c.inspectWorkAllowance(a.work);
 assert.deepEqual(extended.execution,beforeAllowance.execution);
 assert.deepEqual(extended.resolution,{...beforeAllowance.resolution,limit:beforeAllowance.resolution.limit+2});
 assert.throws(()=>c.extendWorkAllowance(extension),{code:'WORK_ALLOWANCE_REFUSED'});
 assert.deepEqual(c.inspectWorkAllowance(a.work),extended);
 const owner=await c.queueConversationInput({conversationId:a.target,expectedGeneration:c.inspectConversation(a.target).generation,
  text:'Change the required export from 3 to value4 on this original work. Update the check and verify again.',mode:'idle'});
 const pending=inspectHeldFeedback(f);
 assert.equal(pending.state,'DELIVERED');
 assert.equal(pending.recordedPhase,'REVIEW_READY');
 assert.equal(pending.recordedNextAction,f.ready.recordedNextAction);
 assert.equal(pending.candidateVersion,oldCandidate);
 assert.match(pending.blocked[0],/direction.*review/i);
 assert.deepEqual(c.inspectWorkAllowance(a.work),extended);
 await requestCorrection(f,'Address the owner input already on this task. Retain previous results and obtain fresh checks and independent review.');
 const current=c.inspectChange(a.work);
 assert.equal(current.reviewReady,true,JSON.stringify(current.blocked));
 assert.equal(current.phase,'REVIEW_READY');
 assert.equal(c.inspectWorkRecovery(a.work).heldDirectionCount,0);
 assert.equal(c.inspectWorkRecovery(a.work).recoveryHold,undefined);
 assert.match(current.nextAction,/reviewed delivery actions/);
 assert.notEqual(current.candidateVersion,oldCandidate);
 const updated=current.checks.find(x=>x.check_id==='value4'&&x.status==='pass'&&x.candidate===current.candidateVersion);
 assert.ok(updated?.data.caseResults.complete);
 assert.deepEqual(updated.data.parsed.value.assertions,[{id:'four',passed:true}]);
 const review=current.launches.find(l=>l.role==='reviewer'&&l.status==='COMPLETE'&&l.data.inputVersions.candidate===current.candidateVersion);
 assert.ok(review);
 assert.equal(review.data.inputVersions.requirements,updated.data.boundVersions.requirements);
 const inputs=c.interactionCore.impacts(a.work,true);
 assert.deepEqual(inputs.map(i=>[i.sourceOrigin,i.data.decision?.impact]),[
  ['owner-conversation-input','scope-change'],['agent-governed-reentry','explanation']]);
 assert.equal(inputs[0].source,owner.sourceId);
 assert.equal(inputs[0].input_id,owner.inputId);
 const requirements=JSON.parse(s.one("SELECT data FROM change_versions WHERE work=? AND kind='requirements' AND id=?",a.work,updated.data.boundVersions.requirements).data);
 assert.deepEqual(requirements.requirements,[{id:'R1',text:'Consumer exports value4',source:owner.sourceId}]);
 assert.ok(s.one("SELECT id FROM role_launches WHERE work=? AND json_extract(data,'$.stage')='source-fit' AND status='COMPLETE'",a.work));
 const final=c.inspectWorkAllowance(a.work);
 for(const kind of ['execution','resolution']){
  assert.equal(final[kind].limit,extended[kind].limit);
  assert.ok(final[kind].consumed>extended[kind].consumed);
 }
 const assignment=JSON.parse(s.one("SELECT data FROM conversation_assignments WHERE id=? AND state='COMPLETE'",a.id).data);
 const publication=s.one('SELECT * FROM conversation_results WHERE conversation=? AND id=?',a.target,assignment.resultId);
 assert.notEqual(publication.id,oldResult.id);
 const {assignmentId,result}=JSON.parse(publication.data);
 assert.equal(assignmentId,a.id);
 assert.equal(result.workId,a.work);
 assert.equal(result.reviewReady,true);
 assert.equal(result.recordedResult.candidate.versionId,current.candidateVersion);
 assert.equal(assignment.publishedForInputId,assignment.reentries.at(-1).inputId);
 assert.deepEqual(s.one('SELECT * FROM conversation_results WHERE id=?',oldResult.id),oldResult);
 for(const row of oldChecks)assert.deepEqual(s.one('SELECT * FROM check_runs WHERE id=?',row.id),row);
 assert.equal(s.one('SELECT COUNT(*) n FROM conversation_assignments WHERE source_conversation=?',f.f.parent).n,1);
 assert.equal(s.one('SELECT COUNT(*) n FROM budgets WHERE consumed>lim OR reserved<>0').n,0);
 f.f.pass();
});

for(const related of [false,true])test('completed feedback '+(related?'retains context-clone authority':'refuses an unrelated coordinator'),async t=>{
 const f=await readyFixture(t),{c,s,assignment:a}=f;let step=0,answer,before,drives=0;
 const source=c.inspectConversation(f.f.parent);
 const actor=related?(await c.forkConversation({conversationId:f.f.parent,expectedGeneration:source.generation,expectedModelRevision:c.getConversationModelChoice(f.f.parent).revision,kind:'clone'})).conversationId:c.createConversation().conversationId;
 if(related){c.changeCore.drive=async()=>{drives++;throw Error('CONTROLLED_STOP_AFTER_CORRECTIVE_CONTEXT_ADMISSION');};f.f.expectBackgroundFailure();}
 f.setAction(context=>{if(step++===0){before=targetSnapshot(f);return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',conversationId:a.target,assignmentId:a.id,observedDirectionRevision:c.inspectConversation(a.target).directionRevision,instructions:'Assess corrective feedback on the retained original result, preserving captured authority and allowance.'}}};}answer=toolResult(context,'conversation_assign');return{text:'Only the original feedback boundary was inspected.'};});
 await f.turn('Correct the existing result under the current captured owner scope.',actor);
 if(related){assert.equal(answer.isError,false,JSON.stringify(answer));assert.equal(answer.value.reentry,true);assert.equal(answer.value.assignmentId,a.id);assert.equal(drives,1);}
 else{assert.equal(answer.isError,true);assert.equal(targetSnapshot(f),before);assert.equal(drives,0);}
 f.f.pass();
});

test('exact corrective selector cannot be replaced by a later assignment alias',async t=>{
 const f=await readyFixture(t),{c,s,assignment:a}=f;const alias={...a,id:randomUUID(),data:JSON.stringify({...JSON.parse(a.data),delegationRoot:'different-controlled-root'})};
 s.run('INSERT INTO conversation_assignments VALUES(?,?,?,?,?,?)',alias.id,alias.source_conversation,alias.target,alias.work,alias.state,alias.data);
 const originalAlias=s.one('SELECT * FROM conversation_assignments WHERE id=?',alias.id);
 let step=0,answer,drives=0;c.changeCore.drive=async()=>{drives++;throw Error('CONTROLLED_STOP_AFTER_EXACT_SELECTOR_ADMISSION');};f.f.expectBackgroundFailure();
 f.setAction(context=>{if(step++===0)return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',conversationId:a.target,assignmentId:a.id,observedDirectionRevision:c.inspectConversation(a.target).directionRevision,instructions:'Only correct this exact original assignment; preserve unrelated aliases.'}}};answer=toolResult(context,'conversation_assign');return{text:'Exact identity observed.'};});
 await f.turn('Correct only the originally selected task.');assert.equal(answer.isError,false,JSON.stringify(answer));assert.equal(answer.value.assignmentId,a.id);assert.equal(answer.value.reentry,true);assert.equal(drives,1);assert.deepEqual(s.one('SELECT * FROM conversation_assignments WHERE id=?',alias.id),originalAlias);f.f.pass();
});
