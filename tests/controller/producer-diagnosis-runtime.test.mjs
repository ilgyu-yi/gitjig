// Original public Controller/Pi workflow with scripted judgments and actual Docker. No learned model or Native client.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import{createHash}from'node:crypto';
import{createAssistantMessageEventStream}from'@earendil-works/pi-ai/compat';
import{openController}from'../../dist/controller/index.js';import{scripted,withValueCases}from'./effect-fixture.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex'),common={version:1,summary:'Malformed old producer fixture',findings:[],assessedScope:[]};
const material={requirementId:'producer-integrity',severity:'blocking',repair:'substantive',description:'Actual initial BASE exports2 instead of owner required3',evidence:['base:consumer.cjs:1']};
const rawInvocation='<function=bash>node check.cjs</function>',rawMaterial=JSON.stringify({...common,findings:[material]})+'}';
const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const runtimeProfile={dockerBinary:process.env.GITJIG_DOCKER_BINARY??'/opt/homebrew/bin/docker',dockerConfigDirectory:process.env.GITJIG_DOCKER_CONFIG_DIRECTORY,dockerContext:process.env.GITJIG_DOCKER_CONTEXT,image:process.env.GITJIG_RUNTIME_IMAGE};
test('public workflow separates raw diagnosis from ordinary same-label code repair through actual checks and review',{timeout:60000},async()=>{
 assert.ok(runtimeProfile.dockerContext&&runtimeProfile.image,'Explicit owned runtime required; unavailable is not a pass');const parent=process.env.GITJIG_RUNTIME_FIXTURE_ROOT;assert.ok(parent&&path.isAbsolute(parent),'Explicit shared runtime fixture root required');assert.equal(await fs.realpath(parent),parent);const checkout=await fs.realpath('.');assert.ok(parent!==checkout&&!parent.startsWith(checkout+path.sep),'Runtime fixtures must be outside checkout');const root=await fs.realpath(await fs.mkdtemp(path.join(parent,'producer-diagnosis-')));await fs.chmod(root,0o700);const home=path.join(root,'home'),source=path.join(root,'source');await fs.mkdir(source);await fs.writeFile(path.join(source,'consumer.cjs'),'module.exports=2;\n');await fs.writeFile(path.join(source,'check.cjs'),withValueCases("const value=require('./consumer.cjs');console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:value===3}]}));\n"));process.env.TMPDIR=path.join(home,'artifacts');let c,mode='invocation',currentJReceipt,passed=false;const seen=[];
 try{
  c=await openController({installationHome:home,runtimeProfile});await c.registerProject({id:'P',sourceRoot:source});const begun=await c.beginChange({projectId:'P',request:'Consumer exports3; retain original malformed producer history and all material claims',executionLimit:32,resolutionLimit:12}),workId=begun.workId;
  const model=scripted(undefined,({role,body,result})=>{
   seen.push({mode,role});if(role!=='adjudicator')return;if(body.context.stage==='review-adjudication'){const ordinary=body.context.occurrences.find(o=>o.data.finding?.description===material.description);assert.ok(ordinary);result.decisions=[{occurrenceId:ordinary.id,disposition:'upheld',resolution:'repaired',reason:'Ordinary baseline code defect repaired in actual changed candidate with fresh independent review',witnesses:body.context.checks.filter(c=>c.status==='pass').map(c=>c.id)}];return;}
   if(mode==='positive'){
    const id=currentJReceipt.eligible.flatMap(e=>e.materialOccurrenceIds)[0];
    assert.ok(body.context.occurrences.some(o=>o.id===id));
    assert.deepEqual(body.context.producerDiagnosticReceipt?.eligible??[],[]);
    result.decisions=[{occurrenceId:id,disposition:'upheld',
     reason:'Carry the substantive baseline defect into the accepted plan',witnesses:['base:consumer.cjs:1'],
     implementation:{kind:'assign-to-plan',baselineVersion:body.context.baseVersion,requirementIds:['R1']}}];
    return;
   }
   currentJReceipt=structuredClone(body.context.producerDiagnosticReceipt);assert.ok(currentJReceipt.receiptHash);assert.equal(currentJReceipt.eligible.length,2);const d=body.context.producerDiagnostics;assert.ok(d.outputs.some(o=>o.raw===rawInvocation));assert.ok(d.outputs.some(o=>o.raw===rawMaterial));
   const materialIds=currentJReceipt.eligible.flatMap(e=>e.materialOccurrenceIds);assert.equal(materialIds.length,1);const diagnoses=currentJReceipt.eligible.map(e=>({occurrenceId:e.occurrenceId,disposition:'upheld',resolution:'diagnosed',reason:'Exact complete historical native text examined; existing extracted material claim separately accounted; no new semantic claim identified',witnesses:[e.outputId+' exact supplied raw/native origin'],diagnosis:{outputId:e.outputId,rawSha256:e.rawSha256,inputReceiptHash:currentJReceipt.receiptHash,materialOccurrenceIds:e.materialOccurrenceIds}}));
   result.decisions=[...diagnoses,{occurrenceId:materialIds[0],disposition:'upheld',reason:'Initial BASE claim is valid and remains a substantive implementation obligation',witnesses:['base:consumer.cjs:1']}];
   if(mode==='invalid-repair')result.decisions.at(-1).resolution='repaired';
   else{assert.equal(mode,'negative');result.planAccepted=false;delete result.acceptedPlan;}
  });
  const stream=model.definition.streamSimple;model.definition.streamSimple=(m,ctx,options)=>{
   if(mode==='invocation'||mode==='material'){
    const text=mode==='invocation'?rawInvocation:rawMaterial,s=createAssistantMessageEventStream();queueMicrotask(()=>{const message={role:'assistant',content:[{type:'text',text}],api:m.api,provider:m.provider,model:m.id,usage,stopReason:'stop',timestamp:Date.now()};s.push({type:'done',reason:'stop',message});s.end(message);});return s;
   }return stream(m,ctx,options);
  };
  const first=await c.planChange({workId,model});assert.equal(first.occurrences.length,1);assert.equal(first.planVersion,null);mode='material';const second=await c.driveChange({workId,model,maximumSteps:1});assert.equal(second.occurrences.length,3);assert.equal(second.planVersion,null);
  const oldOutputs=c.store.all('SELECT o.* FROM role_outputs o JOIN role_launches l ON l.id=o.launch WHERE l.work=? ORDER BY o.id',workId),oldOccurrences=c.store.all('SELECT * FROM finding_occurrences WHERE work=? ORDER BY id',workId);
  mode='invalid-repair';const invalid=await c.driveChange({workId,model,maximumSteps:1});assert.equal(invalid.planVersion,null);assert.equal(c.store.all('SELECT * FROM finding_dispositions').length,0);assert.ok(oldOccurrences.every(o=>JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',o.id).data).state==='pending'));
  // A usable independent judgment survives a declined plan. Only the two
  // diagnosed producer failures close. The actual defect still requires work.
  mode='negative';
  const negative=await c.driveChange({workId,model,maximumSteps:1});
  assert.equal(negative.planVersion,null);
  assert.equal(negative.candidateVersion,null);
  assert.equal(negative.reviewReady,false);
  const recorded=c.store.all('SELECT * FROM finding_dispositions ORDER BY rowid');
  assert.equal(recorded.length,3);
  assert.deepEqual(recorded.map(row=>row.occurrence).sort(),oldOccurrences.map(row=>row.id).sort());
  assert.ok(recorded.every(row=>row.status==='upheld'&&row.launch===recorded[0].launch));
  const originalDiagnoses=currentJReceipt.eligible.map(({occurrenceId:id})=>{
   const state=JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',id).data);
   assert.equal(state.state,'resolved');
   assert.equal(state.resolution,'diagnosed');
   assert.equal(state.diagnosisWitness.judgeLaunchId,recorded[0].launch);
   assert.equal(state.diagnosisWitness.inputReceiptHash,currentJReceipt.receiptHash);
   return {id,state};
  });
  const pendingMaterial=currentJReceipt.eligible.flatMap(e=>e.materialOccurrenceIds)[0];
  assert.equal(JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',pendingMaterial).data).state,'pending');
  mode='positive';const after=await c.driveChange({workId,model,maximumSteps:1});assert.ok(after.planVersion,after.blocked.join());assert.equal(after.candidateVersion,null);assert.equal(after.occurrences.length,3);
  for(const {id,state} of originalDiagnoses){
   assert.deepEqual(JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',id).data),state);
   assert.equal(c.store.all('SELECT * FROM finding_dispositions WHERE occurrence=?',id).length,1);
  }
  for(const row of recorded)assert.deepEqual(c.store.one('SELECT * FROM finding_dispositions WHERE id=?',row.id),row);
  const diagnosed=currentJReceipt.eligible.map(e=>e.occurrenceId),materialId=currentJReceipt.eligible.flatMap(e=>e.materialOccurrenceIds)[0];for(const id of diagnosed){const state=JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',id).data);assert.equal(state.state,'resolved');assert.equal(state.resolution,'diagnosed');assert.ok(state.diagnosisWitness.judgeOutputId);assert.equal(c.store.one('SELECT status FROM finding_dispositions WHERE occurrence=? ORDER BY rowid DESC LIMIT 1',id).status,'upheld');}assert.equal(JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',materialId).data).state,'pending');const plan=JSON.parse(c.store.one('SELECT data FROM change_versions WHERE id=?',after.planVersion).data);assert.deepEqual(plan.implementationCarries.map(x=>x.occurrenceId),[materialId]);
  for(const old of oldOutputs){assert.deepEqual(c.store.one('SELECT * FROM role_outputs WHERE id=?',old.id),old);assert.equal(old.status,'unusable');}for(const old of oldOccurrences)assert.deepEqual(c.store.one('SELECT * FROM finding_occurrences WHERE id=?',old.id),old);
  assert.equal(after.execution.reserved,0);assert.equal(after.resolution.reserved,0);assert.equal(after.reviewReady,false);
  const ready=await c.driveChange({workId,model,maximumSteps:8});assert.equal(ready.reviewReady,true,ready.blocked.join());assert.ok(ready.candidateVersion);
  const passing=c.store.all('SELECT * FROM check_runs WHERE work=? AND candidate=? AND status=?',workId,ready.candidateVersion,'pass');assert.ok(passing.length);
  const ordinaryState=JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',materialId).data);assert.equal(ordinaryState.state,'resolved');for(const old of oldOutputs)assert.deepEqual(c.store.one('SELECT * FROM role_outputs WHERE id=?',old.id),old);
  const beforeSynthetic=c.store.all('SELECT * FROM finding_dispositions ORDER BY rowid'),beforeDuties=c.store.all('SELECT * FROM obligations ORDER BY id');
  for(const id of diagnosed){const invalid={...common,decisions:[{occurrenceId:id,disposition:'upheld',resolution:'repaired',reason:'Invalid category even with an actual candidate/check/review',witnesses:passing.map(c=>c.id)}]};assert.throws(()=>c.store.tx(()=>c.changeCore.dispositions(workId,plan.decisionLaunch,invalid)),/Synthetic producer diagnosis/);}
  assert.deepEqual(c.store.all('SELECT * FROM finding_dispositions ORDER BY rowid'),beforeSynthetic);assert.deepEqual(c.store.all('SELECT * FROM obligations ORDER BY id'),beforeDuties);
  const receipt=path.join(root,'diagnosis-evidence.json');await fs.writeFile(receipt,JSON.stringify({complete:true,scope:'Original public Controller/Pi workflow with scripted judgments and actual Docker; no learned model, Native client or account operation',root,home,workId,acceptedPlanVersion:after.planVersion,candidateVersion:ready.candidateVersion,reviewReady:ready.reviewReady,actualPassingChecks:passing.map(c=>c.id),syntheticRepairRefusedWithCandidate:true,invalidBatchPlan:null,negativePlan:null,diagnosedIds:diagnosed,materialId,materialStillPendingAfterPlanning:true,ordinaryLabelledMaterialRepaired:true,outputBefore:oldOutputs.map(o=>({id:o.id,launch:o.launch,status:o.status,rawSha256:sha(o.raw??'')})),diagnosisReceipt:currentJReceipt,dispositions:ready.dispositions,execution:ready.execution,resolution:ready.resolution,seen},null,2)+'\n',{mode:0o600,flag:'wx'});passed=true;console.log('RETAINED_DIAGNOSIS_EVIDENCE '+receipt);
 }finally{await c?.close();console.log('RETAINED_DIAGNOSIS_WORLD '+root+' complete='+passed);}
});
