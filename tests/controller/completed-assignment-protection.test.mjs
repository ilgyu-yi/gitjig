import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {nodePreloads} from '../helpers/node-preloads.mjs';
import {readyFixture,requestCorrection,targetSnapshot,toolResult} from './completed-assignment-feedback-fixture.mjs';
const {openController}=await import('../../dist/controller/index.js');

async function correctionReceipt(f, exact = true) {
 const {assignment:a}=f;
 let step=0,status,receipt;
 f.setAction(context=>{
  if(step++===0)return{tool:{name:'conversation_status',arguments:{conversationId:a.target}}};
  if(step===2){
   status=toolResult(context,'conversation_status').value;
   return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',conversationId:a.target,
    ...(exact?{assignmentId:a.id}:{}),observedDirectionRevision:status.directionRevision,resultDependency:true,
    instructions:'Assess the feedback under the current protection.'}}};
  }
  receipt=toolResult(context,'conversation_assign');
  return{text:'Observed the original assignment.'};
 });
 await f.turn('Continue under the new protection.');
 return {status:status.assignments[0],receipt};
}

test('the original coordinator can assess pending feedback after protection invalidates a completed assignment',async t=>{
 const f=await readyFixture(t),{c,s,assignment:a}=f;
 const prior=s.one('SELECT * FROM conversation_results WHERE id=?',JSON.parse(a.data).resultId);
 const before=c.inspectWorkAllowance(a.work);
 const owner=await c.queueConversationInputWithContext({conversationId:a.target,expectedGeneration:c.inspectConversation(a.target).generation,
  text:'Keep export 3 and the same independent check. Confirm the saved value. @consumer.cjs',mode:'idle'});
 const save=protectedPaths=>c.setProjectProtection({projectId:'P',expectedRevision:c.inspectProjectProtection('P').revision,protectedPaths});
 await save(['consumer.cjs']);
 const expectRefused=async check=>{
  const before=targetSnapshot(f);
  const {status,receipt}=await correctionReceipt(f);
  assert.equal(status.reentry,undefined);
  assert.equal(status.resume,undefined);
  assert.equal(receipt.isError,false);
  assert.equal(receipt.value.accepted,false);
  assert.equal(receipt.value.instructionsAccepted,false);
  assert.equal(receipt.value.wait,undefined);
  check(status.ownerAction);
  assert.deepEqual(receipt.value.ownerAction,status.ownerAction);
  assert.equal(targetSnapshot(f),before);
  assert.equal(s.one("SELECT COUNT(*) n FROM conversation_dependencies WHERE assignment=? AND state='PENDING'",a.id).n,0);
 };
 await expectRefused(action=>assert.equal(action.kind,'project-protection'));
 await save(['file.txt']);
 const damaged=s.one('SELECT * FROM change_state WHERE work=?',a.work);
 s.run('UPDATE change_state SET epoch=epoch+1 WHERE work=?',a.work);
 const [held]=c.inspectConversationInputs(a.target);
 assert.deepEqual(held.assignmentFeedback,{assignmentId:a.id,ownerWorkId:a.work});
 const {reviewConversationInputs}=await import('../../dist/ui/input-commands.js');
 let inspected;
 const ui={controller:c,isCurrent:()=>true,openCoordinator:()=>assert.fail('No verified task reentry'),
  inspectWork:async(_cid,id)=>{inspected=id;return 'completed';},
  show:async(_title,text,action)=>{assert.ok(text.includes('/work '+a.work));return action.run();}};
 assert.equal(await reviewConversationInputs(ui,a.target,{originalInput:held}),'completed');
 assert.equal(inspected,a.work);
 s.run('UPDATE change_state SET epoch=? WHERE work=?',damaged.epoch,a.work);
 await assert.rejects(reviewConversationInputs(ui,a.target,{originalInput:held}));
 for(const kind of ['execution','resolution']){
  s.run('UPDATE budgets SET lim=consumed WHERE lineage=? AND kind=?',a.work,kind);
  await expectRefused(action=>{assert.equal(action.stage,'plan');assert.deepEqual(action.exhausted,[kind]);});
  s.run('UPDATE budgets SET lim=? WHERE lineage=? AND kind=?',before[kind].limit,a.work,kind);
 }
 const snapshot=targetSnapshot(f),implicit=await correctionReceipt(f,false);
 assert.equal(implicit.status.reentry.assignmentId,a.id);
 assert.equal(implicit.receipt.isError,true);
 assert.equal(targetSnapshot(f),snapshot);
 const stopped=c.inspectChange(a.work);
 assert.equal(stopped.state,'INTERRUPTED');
 assert.equal(stopped.reviewReady,false);
 const [input]=c.inspectConversationInputs(a.target);
 assert.deepEqual(input.assignmentFeedback,{assignmentId:a.id,coordinatorId:a.source_conversation});
 await requestCorrection(f,'Assess the pending owner feedback under the current protection. Keep the same task and get fresh checks and independent review.');
 const current=c.inspectChange(a.work);
 assert.equal(current.reviewReady,true,JSON.stringify(current.blocked));
 assert.equal(current.baseVersion,f.ready.baseVersion);
 assert.equal(c.inspectWorkRecovery(a.work).heldDirectionCount,0);
 const inputs=c.interactionCore.impacts(a.work,true);
 assert.deepEqual(inputs.map(i=>[i.sourceOrigin,i.data.decision?.impact]),[
  ['owner-conversation-input','explanation'],['agent-governed-reentry','explanation']]);
 assert.equal(inputs[0].source,owner.sourceId);
 assert.equal(inputs[0].input_id,owner.inputId);
 const assignment=s.one('SELECT * FROM conversation_assignments WHERE id=?',a.id),data=JSON.parse(assignment.data);
 assert.equal(assignment.state,'COMPLETE');
 assert.equal(assignment.work,a.work);
 assert.equal(s.one('SELECT count(*) n FROM conversation_assignments WHERE target=?',a.target).n,1);
 assert.equal(data.reentries.length,1);
 assert.equal(data.publishedForInputId,data.reentries[0].inputId);
 assert.notEqual(data.resultId,prior.id);
 const next=s.one('SELECT * FROM conversation_results WHERE id=?',data.resultId);
 assert.equal(next.previous,prior.id);
 assert.equal(JSON.parse(next.data).result.epoch,current.epoch);
 assert.equal(JSON.parse(next.data).result.reviewReady,true);
 assert.deepEqual(s.one('SELECT * FROM conversation_results WHERE id=?',prior.id),prior);
 const after=c.inspectWorkAllowance(a.work);
 assert.equal(after.execution.limit,before.execution.limit);
 assert.ok(after.execution.consumed>before.execution.consumed);
 assert.ok(current.checks.some(row=>row.status==='pass'&&!f.ready.checks.some(old=>old.id===row.id)));
 assert.ok(current.launches.some(row=>row.role==='reviewer'&&row.status==='COMPLETE'&&!f.ready.launches.some(old=>old.id===row.id)));
 f.f.pass();
});

for (const cut of ['policy-queued','policy-consumed','policy-active']) test('a hard stop preserves delivery and the explicit retry of a correction · '+cut,async t=>{
 const f=await readyFixture(t),{c,assignment:a}=f;
 await c.queueConversationInput({conversationId:a.target,expectedGeneration:c.inspectConversation(a.target).generation,text:'Keep export 3 and the existing checker.',mode:'idle'});
 await c.setProjectProtection({projectId:'P',expectedRevision:c.inspectProjectProtection('P').revision,protectedPaths:['file.txt']});
 await c.close();
 const lost=spawnSync(process.execPath,[...nodePreloads(),fileURLToPath(new URL('./initial-capture-child.mjs',import.meta.url)),f.f.root,cut,a.id],
     {encoding:'utf8',timeout:30000});
 assert.ifError(lost.error);assert.equal(lost.signal,'SIGKILL',lost.stderr.slice(0,700));
 const host=await openController({installationHome:f.f.home,interactionDelegation:{projectIds:['P'],maxAssignments:1},
  runtimeProfile:{dockerBinary:process.execPath,dockerContext:'controlled',image:'sha256:'+'a'.repeat(64)}});
 t.after(()=>host.close());
 const assignment=host.store.one("SELECT * FROM conversation_assignments WHERE id=?",a.id);
 if(cut==='policy-queued')
  await host.setProjectProtection({projectId:'P',expectedRevision:host.inspectProjectProtection('P').revision,protectedPaths:['file.txt']});
 const pending=host.inspectConversationInputs(a.source_conversation);
 assert.equal(host.inspectChange(a.work).state,cut==='policy-active'?'ACTIVE':'INTERRUPTED');
 assert.equal(host.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',a.id).state,'PENDING');
 assert.equal(assignment.state,'UNAVAILABLE');
 assert.equal(pending[0]?.retryEligible,true);
 const caller=a.source_conversation;
 assert.deepEqual(pending[0].stoppedTaskIds,[a.work]);
 assert.equal(pending[0].withdrawEligible,true);
 const stopped=host.inspectDelegatedWaitWork(caller,a.id);
 assert.equal(stopped.workId,a.work);
 assert.equal(stopped.cleanupUnconfirmed,false);
 assert.match(stopped.launchDiagnostic.text,/policy correction stopped/);
 const entry=JSON.parse(assignment.data).reentries[0];
 const old=host.store.one('SELECT * FROM conversation_inputs WHERE id=?',entry.inputId);
 assert.equal(old.state,cut==='policy-queued'?'DISPATCHED_WORKFLOW':'CONSUMED');
 host.recoverConversationInput({conversationId:caller,inputId:pending[0].inputId,expectedContext:pending[0].fingerprint,action:'retry'});
 let step=0,receipt,retry,before;
 const current=()=>targetSnapshot({s:host.store,assignment:a});
 f.setAction(context=>{
  if(step++===0)return{tool:{name:'conversation_status',arguments:{conversationId:a.target}}};
  const tool=context.messages.filter(m=>m.role==='toolResult').at(-1);
  if(step===3&&cut==='policy-active') {
   assert.equal(tool.isError,true);
   assert.equal(current(),before);
   return{tool:{name:'conversation_assign',arguments:retry}};
  }
  const body=JSON.parse(tool.content.find(p=>p.type==='text').text);
  if(step===2) {
   const {assignmentId,conversationId,observedDirectionRevision,projectId,operation}=body.assignments[0].reentry;
   const args={conversationId,observedDirectionRevision,projectId,operation,
     instructions:'Complete the original task using the retained feedback and verify the same requirement.'};
   retry={...args,assignmentId};
   before=current();
   return{tool:{name:'conversation_assign',arguments:cut==='policy-active'?args:retry}};
  }
  receipt=body;
  return{text:'Inspect the new assessment.'};
 });
 const actual=await host.runConversation({conversationId:caller,initialInputId:pending[0].inputId,model:f.model});
 assert.equal(actual.status,'delivered',actual.failure);
 await host.ordinaryCore.drain();
 assert.equal(receipt?.accepted,true,JSON.stringify(receipt));
 const recovered=host.inspectChange(a.work);
 assert.equal(recovered.reviewReady,true,JSON.stringify(recovered.blocked));
 assert.equal(host.inspectWorkRecovery(a.work).heldDirectionCount,0);
 assert.deepEqual(host.store.one('SELECT * FROM conversation_inputs WHERE id=?',entry.inputId),old);
 assert.equal(host.store.one("SELECT state FROM conversation_dependencies WHERE assignment=?",a.id).state,'RESOLVED');
 assert.equal(host.store.one("SELECT state FROM conversation_assignments WHERE id=?",a.id).state,'COMPLETE');
 assert.equal(host.store.one("SELECT count(*) n FROM conversation_results WHERE work=?",a.work).n,2);
 f.f.pass();
});
