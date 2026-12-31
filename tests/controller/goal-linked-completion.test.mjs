import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {getCurrentTools} from '@earendil-works/pi-ai/compat';
import {structuredAssignmentWorld} from './structured-assignment-fixture.mjs';
import {scripted} from './effect-fixture.mjs';
import {hash} from '../../dist/controller/change-files.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {goalCompletionReviewInput} from '../../dist/controller/goal-evidence.js';

// Actual original native goal/assignment/WAIT/review/acceptance. Governed standing is
// an explicit controlled premise, not engine execution or independent model judgment.
async function linkedGoalCompletion(t,rich=false,richBytes=140000){
 const f=await structuredAssignmentWorld(t),c=f.c;
 const goal=c.createGoal({endpoint:'response',conversationId:f.parent,objective:'Inspect one controlled delegated outcome',criteria:['The original assigned result is attributed and independently reviewed'],turnLimit:6});
 const core=c.goalCore;let delegated=false,proposed=false,reviewed=false,richVersions,reviewDispatches=0;
 core.h.evidence=async workId=>{
  const w=c.store.one('SELECT epoch,generation FROM works WHERE id=?',workId),state=c.store.one('SELECT base,data FROM change_state WHERE work=?',workId),contracts=JSON.parse(state.data).contractsVersion;
  if(rich&&!richVersions){const verification={checks:[{id:'required-observation',command:'node controlled-consumer.cjs',cases:[{id:'required',expected:{kind:'return',value:'LARGE_REQUIRED_DECLARATION_'+ 'x'.repeat(richBytes)}}]}],requiredPaths:[],reviewRoles:[]},plan={intent:'Retain every original required declaration',requirements:[],verification};richVersions={plan:randomUUID(),verification:randomUUID()};for(const[id,kind,data,body]of [[richVersions.plan,'plan',{plan},plan],[richVersions.verification,'verification',{verification},verification]])c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',id,workId,kind,null,null,hash(body),JSON.stringify(data));}
  return{workId,epoch:w.epoch,generation:w.generation,versions:{base:state.base,candidate:state.base,plan:richVersions?.plan??state.base,verification:richVersions?.verification??state.base,requirements:null,contracts},candidateDigest:'controlled-procedure-premise',sourceChainDigest:'controlled',selectionDigest:'controlled',checkIds:[],reviewLaunchIds:[],dispositionDigest:'controlled',carryDigest:null,fingerprint:'controlled-standing-'+workId};
 };
 core.h.assertEvidence=value=>{assert.equal(c.store.one('SELECT epoch FROM works WHERE id=?',value.workId).epoch,value.epoch);};
 const model=scripted(context=>{
  if(getCurrentTools(context.messages).some(tool=>tool.name==='goal_review')){
   const prompt=context.messages.find(message=>message.role==='user'),text=typeof prompt.content==='string'?prompt.content:prompt.content.filter(p=>p.type==='text').map(p=>p.text).join(''),capsule=JSON.parse(text.split('Evidence capsule:\n')[1]);assert.equal(capsule.evidencePresentation.version,4);if(richBytes>140000){assert.ok(Buffer.byteLength(JSON.stringify(capsule))>512*1024);assert.ok(Buffer.byteLength(JSON.stringify(capsule))<1024*1024);}else assert.ok(Buffer.byteLength(JSON.stringify(capsule))<256*1024);if(rich){const versions=capsule.governed[0].selectedVersions,plan=versions.find(v=>v.id===richVersions.plan),verification=versions.find(v=>v.id===richVersions.verification);assert.equal(plan.plan.verification.checks[0].cases[0].expected.value.length,richBytes+27);assert.equal(verification.verificationReference.planVersionId,plan.id);assert.equal(JSON.stringify(capsule).split('LARGE_REQUIRED_DECLARATION_').length-1,1);}
   if(reviewed)return{text:'Controlled independent fixture assessment recorded.'};reviewed=true;
   return{tool:{name:'goal_review',arguments:{verdict:'pass',reason:'Controlled original attributed result reviewed',findings:[],resolvedFindingIds:[]}}};
  }
  if(!delegated){delegated=true;return{tool:{name:'conversation_assign',arguments:{projectId:'P',instructions:'Controlled original task',operation:'change',resultDependency:true}}};}
  const a=c.store.one('SELECT * FROM conversation_assignments WHERE source_conversation=? ORDER BY rowid DESC LIMIT 1',f.parent);
  if(a?.state==='COMPLETE'){
   if(proposed)return{text:'The controlled original delegated result is ready for separate assessment.'};proposed=true;
   return{tool:{name:'goal_progress',arguments:{disposition:'propose-completion',plan:'Inspect exact original outcome',nextAction:'Separate independent assessment',reason:'Controlled original assignment settled',resultIds:[JSON.parse(a.data).resultId]}}};
  }
  return{tool:{name:'conversation_wait',arguments:{resultHandles:[a.id]}}};
 });model.provider='linked-goal-'+randomUUID();model.definition.api='linked-goal-api-'+randomUUID();
 if(richBytes>140000)model.definition.models[0].contextWindow=262144; // Explicit controlled profile above the measured full request plus output/margin.
 if(richBytes>140000&&process.env.GITJIG_TEST_GOAL_RESOURCE_CASE==='context-small'){
  const select=core.h.reviewer;core.h.reviewer=async(...args)=>{const selected=await select(...args),stream=selected.definition.streamSimple;return {...selected,provider:selected.provider+'-small-review-context',definition:{...selected.definition,models:selected.definition.models.map(value=>({...value,contextWindow:32000,maxTokens:1024})),streamSimple(...parameters){reviewDispatches++;return stream(...parameters);}}};};
 }
 if(richBytes>140000){
  const raw='x'.repeat(600000),before=c.store.all('SELECT * FROM conversation_inputs ORDER BY rowid');await assert.rejects(c.queueConversationInput({conversationId:f.parent,expectedGeneration:c.inspectConversation(f.parent).generation,text:raw,mode:'idle'}),/512 KiB/);assert.deepEqual(c.store.all('SELECT * FROM conversation_inputs ORDER BY rowid'),before,'Owner input must not acquire the generated review allowance');
  assert.throws(()=>c.interactions.enqueueGenerated({conversationId:f.parent,expectedGeneration:c.inspectConversation(f.parent).generation,text:raw,mode:'idle'},{goalId:goal.goalId,revision:goal.revision}),/512 KiB/);
 }
 c.startGoal({goalId:goal.goalId,expectedRevision:goal.revision,model});const done=await c.waitGoal(goal.goalId);
 if(richBytes>140000&&process.env.GITJIG_TEST_GOAL_RESOURCE_CASE==='context-small'){
  assert.equal(done.state,'BLOCKED',done.reason);const unavailable=done.attempts.filter(value=>value.kind==='reviewer').at(-1);assert.equal(unavailable.state,'UNAVAILABLE');assert.match(unavailable.data.result.failure,/HOST_CONTEXT_GUARD:.*MODEL_CONTEXT_LIMIT.*context 32000/iu);assert.equal(reviewed,false);assert.equal(reviewDispatches,0);assert.ok(!done.acceptedReview);assert.equal(c.store.one('SELECT COUNT(*) n FROM goal_reviews WHERE goal=?',goal.goalId).n,1);f.expectBackgroundFailure();t.diagnostic('Captured high resource selection did not bypass actual reviewer model-context admission; provider0/no acceptedReview');f.pass();return;
 }
 if(richBytes>140000&&process.env.GITJIG_TEST_GOAL_RESOURCE_CASE==='selected-small'){
  assert.equal(done.state,'BLOCKED',done.reason);assert.match(done.reason,/captured 262144-byte resource selection/);assert.equal(reviewed,false);assert.equal(done.startedAttempts,2);assert.equal(c.store.one('SELECT COUNT(*) n FROM goal_reviews WHERE goal=?',goal.goalId).n,0);assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_assignments WHERE source_conversation=?',f.parent).n,1);t.diagnostic('Actual original Goal kept its candidate/result/usage; selected smaller resource stopped before reviewer admission');f.pass();return;
 }
 assert.equal(done.state,'COMPLETED',done.reason);assert.equal(done.startedAttempts,3);assert.ok(done.acceptedReview);assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_assignments WHERE source_conversation=?',f.parent).n,1);
 const review=c.store.one('SELECT * FROM goal_reviews WHERE goal=?',goal.goalId),proof=JSON.parse(review.data);assert.equal(proof.evidenceVersion,4);assert.match(proof.selectedSourceHash,/^[a-f0-9]{64}$/);assert.deepEqual(proof.evidenceAdmission,{version:1,maximumBytes:Number(process.env.GITJIG_GOAL_EVIDENCE_MAX_BYTES??1024*1024)});const input=c.store.one('SELECT * FROM conversation_inputs WHERE id=?',review.input),origin=JSON.parse(c.store.one('SELECT origin FROM sources WHERE id=?',input.source).origin);assert.deepEqual(origin.completionReview.admission,proof.evidenceAdmission);if(richBytes>140000){assert.ok(Buffer.byteLength(input.text)>512*1024);assert.equal(origin.completionReview.capsuleSha256,goalCompletionReviewInput(JSON.parse(input.text.split('Evidence capsule:\n')[1]),proof.evidenceAdmission).completionReview.capsuleSha256);t.diagnostic('Actual >512KiB completion review reached original Native input and separate reviewer without widening owner text');}f.pass();
}
test('original linked native goal completes through the raw-source and selected-evidence final guards',{timeout:20000},t=>linkedGoalCompletion(t));
test('large selected verification reaches fresh independent Goal review and completion without dropping its declaration',{timeout:20000},t=>linkedGoalCompletion(t,true));
test('captured owner resource governs a complete Native Goal review above the ordinary input ceiling',{timeout:30000},t=>linkedGoalCompletion(t,true,600000));
test('an explicit smaller owner evidence choice stops before a Native completion reviewer',{timeout:40000},async()=>{
 const environment={...process.env,GITJIG_GOAL_EVIDENCE_MAX_BYTES:'262144',GITJIG_TEST_GOAL_RESOURCE_CASE:'selected-small'};delete environment.NODE_TEST_CONTEXT;
 const {stdout}=await promisify(execFile)(process.execPath,['--test','--test-name-pattern=^captured owner resource governs','--test-reporter=spec',fileURLToPath(import.meta.url)],{env:environment,timeout:35000,maxBuffer:1024*1024});assert.match(stdout,/fail 0/);assert.match(stdout,/selected smaller resource stopped before reviewer admission/);
});
test('a high capsule resource selection preserves independent reviewer context refusal',{timeout:40000},async()=>{
 const environment={...process.env,GITJIG_GOAL_EVIDENCE_MAX_BYTES:'8388608',GITJIG_TEST_GOAL_RESOURCE_CASE:'context-small'};delete environment.NODE_TEST_CONTEXT;
 const {stdout}=await promisify(execFile)(process.execPath,['--test','--test-name-pattern=^captured owner resource governs','--test-reporter=spec',fileURLToPath(import.meta.url)],{env:environment,timeout:35000,maxBuffer:1024*1024});assert.match(stdout,/fail 0/);assert.match(stdout,/did not bypass actual reviewer model-context admission/);
});
