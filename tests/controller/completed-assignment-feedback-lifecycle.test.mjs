import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import {readyFixture,toolResult,targetSnapshot,inspectHeldFeedback,requestCorrection} from './completed-assignment-feedback-fixture.mjs';

// The settings blocker covers the entire installation. Run these cases in a
// separate Pi host from the cases that deliberately leave other tasks held.
async function checkTaskFeedback(f,owner){
 const {c,s,assignment:a}=f,coordinatorId=f.f.parent,before=targetSnapshot(f);
 const {reviewConversationInputs}=await import('../../dist/ui/input-commands.js');
 assert.equal(c.isAssignedChangeTarget(a.target,a.work),true);
 await assert.rejects(c.runConversation({conversationId:a.target,initialInputId:owner.inputId,model:f.model}),/Feedback belongs/);
 const [input]=c.inspectConversationInputs(a.target);
 assert.equal(input.inputId,owner.inputId);
 assert.deepEqual(input.assignmentFeedback,{assignmentId:a.id,coordinatorId});
 assert.equal(input.retryEligible,false);
 assert.equal(input.withdrawEligible,false);
 const opened=[];
 const host={controller:c,isCurrent:id=>id===a.target,openCoordinator:async id=>opened.push(id),
  show:async(_title,text,action)=>{
   assert.ok(text.includes(a.id)&&text.includes(coordinatorId));
   assert.equal(action.label,'Open original coordinator');
  }};
 const review=()=>reviewConversationInputs(host,a.target,{originalInput:input});
 assert.equal(await review(),'cancelled');
 assert.deepEqual(opened,[]);
 host.show=async(_title,_text,action)=>action.run();
 assert.equal(await review(),'completed');
 assert.deepEqual(opened,[coordinatorId]);
 const changed={...input,assignmentFeedback:{...input.assignmentFeedback,coordinatorId:a.target}};
 await assert.rejects(reviewConversationInputs(host,a.target,{originalInput:changed}));
 assert.deepEqual(opened,[coordinatorId]);
 assert.equal(targetSnapshot(f),before);
 assert.equal(c.inspectConversation(a.target).workId,a.work);
 assert.deepEqual({...s.one('SELECT work,state FROM conversation_inputs WHERE id=?',owner.inputId)},{work:a.work,state:'QUEUED'});
}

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
 const second=path.join(f.f.root,'second-project');
 await fs.mkdir(second);
 await c.registerProject({id:'Q',sourceRoot:second});
 const select=projectId=>c.changeConversationProject({conversationId:a.target,expectedGeneration:c.inspectConversation(a.target).generation,projectId});
 const owner=await c.queueConversationInputWithContext({conversationId:a.target,expectedGeneration:c.inspectConversation(a.target).generation,
  text:'Change the required export from 3 to value4 on this original work. Update the check and verify again. @consumer.cjs',mode:'idle'});
 await checkTaskFeedback(f,owner);
 await assert.rejects(select('Q'),{code:'LIFECYCLE_HELD'});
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
 // Missing proof keeps the original request pending even after a successful reentry.
 const direction=s.one('SELECT data FROM conversation_directions WHERE source=?',owner.sourceId);
 try{
  s.run("UPDATE conversation_directions SET data=json_remove(data,'$.decision') WHERE source=?",owner.sourceId);
  await assert.rejects(select('Q'),{code:'LIFECYCLE_HELD'});
  assert.equal(c.inspectApplicationMutationBlocker()?.conversationId,a.target);
 }finally{s.run('UPDATE conversation_directions SET data=? WHERE source=?',direction.data,owner.sourceId);}
 assert.deepEqual(c.inspectConversationInputs(a.target),[]);
 assert.equal(c.inspectApplicationMutationBlocker(),undefined);
 assert.equal((await select('Q')).projectId,'Q');
 assert.equal(c.isAssignedChangeTarget(a.target,a.work),false);
 assert.equal(c.inspectConversationInputStatus(a.target),undefined);
 assert.equal((await select('P')).workId,a.work);
 assert.equal(c.isAssignedChangeTarget(a.target,a.work),true);
 assert.deepEqual(c.inspectConversationInputs(a.target),[]);
 assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?',owner.inputId).state,'QUEUED');
 f.f.pass();
});

test('cancelled assignment keeps assessed and pending feedback through separate delivery withdrawal and original reentry',async t=>{
 const f=await readyFixture(t),{c,s,assignment:a}=f;
 const {reviewConversationInputs}=await import('../../dist/ui/input-commands.js');
 const target=()=>({conversationId:a.target,expectedGeneration:c.inspectConversation(a.target).generation});
 const feedback=text=>c.queueConversationInputWithContext({...target(),mode:'idle',text});
 const first=await feedback('Keep the existing value3 requirement. @consumer.cjs');
 await requestCorrection(f,'Confirm the original requirement on the same work.');
 assert.equal(c.inspectChange(a.work).reviewReady,true);
 const other=path.join(f.f.root,'other');
 await fs.mkdir(other);
 await c.registerProject({id:'R',sourceRoot:other});
 for(const projectId of ['R','P'])await c.changeConversationProject({...target(),projectId});
 const second=await feedback('Also check the original test contract. @check.cjs');
 await c.cancelAssignment({assignmentId:a.id,reason:'Owner stopped this task before the next assessment.'});
 const rows=c.inspectConversationInputs(a.target);
 assert.deepEqual(rows.map(row=>[row.inputId,row.cancelledAssignment?.assessed]),[[first.inputId,true],[second.inputId,false]]);
 const originals=()=>s.all('SELECT * FROM conversation_directions WHERE conversation=? ORDER BY revision',a.target);
 const directions=originals();
 const selected=rows[0],options={conversationId:a.target,inputId:first.inputId,expectedContext:selected.fingerprint};
 assert.throws(()=>c.recoverConversationInput({...options,action:'retry'}));
 const source=JSON.parse(s.one('SELECT data FROM conversation_assignments WHERE id=?',a.id).data).cancellationSource;
 const marker=Error('rollback');
 assert.throws(()=>s.tx(()=>{
  s.run("UPDATE sources SET raw='' WHERE id=?",source);
  assert.ok(c.inspectConversationInputs(a.target).every(row=>!row.withdrawEligible));
  throw marker;
 }),error=>error===marker);
 for(const row of rows){
  const host={controller:c,isCurrent:id=>id===a.target,
   show:async(_title,text,action)=>{
    assert.ok(text.includes(a.id)&&text.includes(row.text));
    assert.match(text,row.cancelledAssignment.assessed?/its independent assessment/:/for independent assessment/);
    await action.run();
   },
   choose:async(_title,actions)=>{
    assert.deepEqual(actions,['Back without changes','Withdraw conversation delivery only']);
    return actions[1];
   },notice:text=>assert.match(text,/remains on the cancelled task/)};
  assert.equal(await reviewConversationInputs(host,a.target,{originalInput:row}),'completed');
  assert.deepEqual(originals(),directions);
  assert.equal(s.one('SELECT state FROM conversation_assignments WHERE id=?',a.id).state,'CANCELLED');
  const input=s.one('SELECT * FROM conversation_inputs WHERE id=?',row.inputId);
  assert.equal(input.state,'CONFLICTED');
  assert.equal(input.generation,row.inputId===first.inputId?first.generation:second.generation);
  assert.equal(JSON.parse(input.data).ownerRecovery.reviewedGeneration,target().expectedGeneration);
 }
 assert.throws(()=>c.recoverConversationInput({...options,action:'withdraw'}));
 let requested=false,restored;
 f.setAction(context=>{
  if(!requested){
   requested=true;
   return{tool:{name:'conversation_recover_assignment',arguments:{assignmentId:a.id,expectedWorkEpoch:c.inspectWork(a.work).epoch,
    observedDirectionRevision:c.inspectConversation(a.target).directionRevision,reason:'Restore this exact assignment.'}}};
  }
  restored=toolResult(context,'conversation_recover_assignment');
  return{text:'Checked original admission.'};
 });
 await f.turn('Restore the original cancelled assignment.');
 assert.equal(restored.value.state,'RECOVERY_READY',JSON.stringify(restored));
 const direction=()=>JSON.parse(s.one('SELECT data FROM conversation_directions WHERE source=?',second.sourceId).data);
 assert.equal(direction().effectHold,true);
 await requestCorrection(f,'Continue this task and assess all outstanding directions.');
 assert.equal(direction().effectHold,false);
 assert.equal(direction().decision.inputId,second.inputId);
 assert.equal(c.inspectChange(a.work).reviewReady,true);
 f.f.pass();
});
