import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readyFixture,toolResult,targetSnapshot,inspectHeldFeedback,requestCorrection} from './completed-assignment-feedback-fixture.mjs';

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

test('completed feedback cannot amend the original requirement on an agent claim alone',async t=>{
 const raw='Change it to export 3. Keep the existing public interface.',seen=new Set();
 const f=await readyFixture(t,({role,body,result})=>{
  if(role){
   const [turn]=body.context.delegatingOwnerSource.assignmentInputs;
   assert.equal(turn.raw,raw);
   assert.ok(body.context.requirementSourceIds.includes(turn.id));
   seen.add(role);
   if(role==='planner')result.plan.requirements[0].source=turn.id;
  }
  if(body?.context.stage!=='source-fit')return;
  // Even an adjudicator calling this a scope change cannot supply owner authority.
  for(const decision of result.inputDecisions)decision.impact='scope-change';
 },raw);
 const {assignment:a,c,s}=f;
 assert.deepEqual(seen,new Set(['planner','challenger','adjudicator','implementer','reviewer']));
 assert.equal(c.changeCore.version(f.ready.planVersion).data.plan.requirements[0].source,f.request.sourceId);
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
