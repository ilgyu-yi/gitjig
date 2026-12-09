import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {loadCriteria} from '../../dist/controller/criteria.js';
import {nativeCheckpoint} from '../../dist/controller/history.js';
import {hash} from '../../dist/controller/change-files.js';
import {initializePiHost} from '../../dist/pi/index.js';
import {runRole} from '../../dist/workflow/adapter.js';
import {readHistoricalProducers} from '../helpers/historical-census.mjs';
import {restoreFindingBodies} from '../../dist/workflow/finding-body-presentation.js';
const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'historical-operands-'))),state=path.join(root,'state'),artifacts=path.join(root,'artifacts'),workspace=path.join(root,'work');
for(const dir of[state,artifacts,workspace])await fs.mkdir(dir,{mode:0o700});
const previousFetch=globalThis.fetch;let refusedFetch=0;globalThis.fetch=async()=>{refusedFetch++;throw Error('External fetch forbidden in DUMMY historical fixture');};
const previousTemp=process.env.TMPDIR;process.env.TMPDIR=artifacts;const host=await initializePiHost({stateRoot:state,artifactRoot:artifacts});
after(async()=>{if(previousTemp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTemp;await fs.rm(root,{recursive:true,force:true});globalThis.fetch=previousFetch;assert.equal(refusedFetch,0);});
const deny=()=>{throw Error('No engine/project/network execution in this DUMMY native history fixture');};
const operations={workspaceRoot:workspace,validatePath(p){const f=path.resolve(workspace,p);if(f!==workspace&&!f.startsWith(workspace+path.sep))throw Error('outside');return f;},readFile:deny,access:deny,exec:deny,writeFile:deny,mkdir:deny};
const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const common={version:1,summary:'DUMMY historical assessment',findings:[],assessedScope:[]};
const finding=description=>({requirementId:'R1',severity:'blocking',repair:'substantive',description,evidence:['original source']});
const plan={intent:'Preserve requested behavior',requirements:[{id:'R1',text:'Preserve behavior',source:'owner'}],approach:'OLD_DISCARDED_PLAN retained as data',simplerAlternative:'Reuse existing behavior',factualSources:['Only the actual initial scope'],verification:{checks:[{id:'C1',guaranteeIds:['R1'],command:'node /input/check.cjs',assertions:['healthy','adverse'],timeoutMs:1000,fixturePaths:[]}],requiredPaths:[],reviewRoles:[{key:'behavior',kind:'reviewer',purpose:'Independent assessment',requiredPaths:[]}]},ambiguities:[]};
function model(raw,onInput=()=>{}){return {provider:'historical-fixture-'+randomUUID(),modelId:'fixture',definition:{api:'fixture-api',apiKey:'DUMMY',baseUrl:'http://unused.invalid',models:[{id:'fixture',name:'fixture',input:['text'],reasoning:false,contextWindow:500000,maxTokens:1000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}],streamSimple(selected,context){onInput(JSON.stringify(context));const stream=createAssistantMessageEventStream();queueMicrotask(()=>{const message={role:'assistant',content:[{type:'thinking',thinking:'PRIVATE_HISTORICAL_THINKING_MUST_NOT_PROJECT'},{type:'text',text:raw}],api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:'stop',timestamp:Date.now()};stream.push({type:'done',reason:'stop',message});stream.end(message);});return stream;}}};}
async function fixture({censusSize=0,historicalPlan=plan,capturedScopes=false,challengeScope=scope=>scope}={}){
 const plan=historicalPlan;
 const store=new Store(':memory:'),criteria=await loadCriteria(),tuple={contracts:'K',requirements:null,base:'B',candidate:null,plan:null,verification:null};
 store.run('INSERT INTO sources VALUES(?,?,?,?)','S',null,'{}','Original owner intent');store.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)','W',null,'S',null,'W','ACTIVE',1,1,null,'{}');
 store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','K','W','contracts',null,null,criteria.hash,JSON.stringify({text:criteria.text,assets:criteria.assets}));store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','B','W','base',null,workspace,hash('base'),JSON.stringify({manifest:{files:[],directories:[]}}));
 store.run('INSERT INTO change_state VALUES(?,?,?,?,?,?,?,?)','W','BASE_CAPTURED','B',null,null,null,1,JSON.stringify({contractsVersion:'K',ownerRequirements:[],request:'Original owner intent'}));for(const kind of['execution','resolution'])store.run('INSERT INTO budgets VALUES(?,?,?,?,?)','W',kind,32,0,0);
 const core=new ChangeCore({store,sourceImpacts:()=>[],busy:()=>false,assertOpen(){},options:{installationHome:root}});
 async function produce(role,stage,protocol,context={},onInput){
  const launch=randomUUID(),run=randomUUID(),bundle=(await core.bundle('W',{stage,...context},role)).bundle,raw=typeof protocol==='string'?protocol:JSON.stringify(protocol);
  // These receipts deliberately represent pre-profile historical wire bytes.
  // Current bundle defaults must not relabel their canonical requirements as
  // fresh verificationRequirements. Normal fresh receivers remain unchanged.
  delete bundle.context.planningVerificationProfile;
  const epoch=store.one('SELECT epoch FROM works WHERE id=?','W').epoch;
  store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,'W',epoch,1,'CREATED',workspace,'reserved','{}');store.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',launch,'W',run,role,epoch,'CREATED','none',JSON.stringify({stage,inputVersions:tuple,...context}));
  if(capturedScopes&&['planner','challenger'].includes(role))core.captureInputScope('W',launch,bundle);
  const captured=JSON.parse(store.one('SELECT data FROM role_launches WHERE id=?',launch).data);
  const result=await runRole({launchId:launch,role,inputBundle:bundle,operations,host,model:model(raw,onInput),assertEntry(){},beforeModelRequest:async()=>{}}),cp=await nativeCheckpoint(result.historyRef);
  const native={cleanup:'removed',historyRef:result.historyRef,nativeSessionId:cp.sessionId,nativeCheckpoint:cp};store.run('UPDATE runs SET phase=?,reservation=?,data=? WHERE id=?','SETTLED','consumed',JSON.stringify(native),run);store.run('UPDATE role_launches SET status=?,data=? WHERE id=?',result.usable?'COMPLETE':'UNUSABLE',JSON.stringify({...captured,...native}),launch);
  const output=core.collect('W',launch,{...result,nativeEntryId:result.selectedFinalEntryId},result.usable);
  // Historical input identity, including unusable old drafts; this fixture
  // grants no current planning receipt, adoption or standing.
  const scope=capturedScopes&&role==='planner'?{...captured.inputScope,outputId:output}:undefined;
  return{launch,run,output,bundle,result,cp,raw,scope};
 }
 const invalid=await produce('planner','planning','<function=write>never executed</function>');
 if(censusSize)await produce('planner','planning',{...common,plan,findings:Array.from({length:censusSize},(_,i)=>finding('Independent original claim '+i))});
 const planner=await produce('planner','planning',{...common,plan,findings:[finding('Baseline implementation remains a distinct pending concern')]});
 const challenger=await produce('challenger','planning-challenge',{...common,findings:[finding('The earlier planner had fewer visible claims; historical census needs its actual input')]},{planProposal:plan,plannerOutput:JSON.parse(planner.raw),...(capturedScopes?{plannerInputScope:challengeScope(structuredClone(planner.scope))}:{})});
 return{store,core,tuple,invalid,planner,challenger,produce,close(){store.close();}};
}

test('identical later planner content under different bindings cannot erase the original legacy historical pair',async()=>{
 const f=await fixture();try{
  const before=await f.core.historicalPlanningOperands('W',{});assert.equal(before.value.unavailable.length,0);
  const criteria=f.store.one('SELECT * FROM change_versions WHERE id=?','K');f.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','K-next','W','contracts','K',null,criteria.hash,criteria.data);
  const row=f.store.one('SELECT data FROM change_state WHERE work=?','W');f.store.run('UPDATE change_state SET epoch=?,data=? WHERE work=?',2,JSON.stringify({...JSON.parse(row.data),contractsVersion:'K-next'}),'W');f.store.run('UPDATE works SET epoch=? WHERE id=?',2,'W');f.tuple.contracts='K-next';
  await f.produce('planner','planning',JSON.parse(f.planner.raw));
  const after=await f.core.historicalPlanningOperands('W',{});assert.deepEqual(after.value.links,before.value.links);assert.deepEqual(after.value.unavailable,[]);
 }finally{f.close();}
});

test('an unrelated planner stage cannot make an exact original planning pair ambiguous',async()=>{
 const f=await fixture();try{
  const before=await f.core.historicalPlanningOperands('W',{});assert.equal(before.value.unavailable.length,0);
  await f.produce('planner','custom-planning-data',JSON.parse(f.planner.raw));
  const after=await f.core.historicalPlanningOperands('W',{});assert.deepEqual(after.value.links,before.value.links);assert.deepEqual(after.value.unavailable,[]);
 }finally{f.close();}
});

test('original captured planner identity stays exact when another same-binding planner returns identical bytes',async()=>{
 const f=await fixture({capturedScopes:true});try{
  const before=await f.core.historicalPlanningOperands('W',{});assert.equal(before.value.unavailable.length,0);
  const duplicate=await f.produce('planner','planning',JSON.parse(f.planner.raw));assert.notEqual(duplicate.output,f.planner.output);
  const after=await f.core.historicalPlanningOperands('W',{});assert.deepEqual(after.value.links,before.value.links);assert.equal(after.value.links[0].plannerOutputId,f.planner.output);assert.deepEqual(after.value.unavailable,[]);
 }finally{f.close();}
});

for(const [name,mutate] of [['missing output',scope=>({...scope,outputId:'missing-output'})],['foreign launch',scope=>({...scope,launchId:'foreign-launch'})],['foreign versions',scope=>({...scope,inputVersions:{...scope.inputVersions,base:'foreign-base'}})],['changed census',scope=>({...scope,occurrenceIds:[]})],['null declaration',()=>null],['unknown version',scope=>({...scope,version:2})]])test('declared historical planner scope cannot silently fall back to content equality: '+name,async()=>{
 const f=await fixture({capturedScopes:true,challengeScope:mutate});try{
  const value=(await f.core.historicalPlanningOperands('W',{})).value;assert.equal(value.links.length,0);assert.ok(value.unavailable.some(row=>row.code==='HISTORICAL_PLAN_PAIR_UNAVAILABLE'));
 }finally{f.close();}
});

for(const boundary of ['witness await','later consumer'])test('legacy historical planner uniqueness remains fenced at '+boundary,async()=>{
 const f=await fixture();try{
  if(boundary==='witness await'){
   const original=f.core.historicalPlanningProducer;let inserted=false;
   f.core.historicalPlanningProducer=async function(...args){const value=await original.apply(this,args);if(args[1]===f.planner.output&&!inserted){inserted=true;await f.produce('planner','planning',JSON.parse(f.planner.raw));}return value;};
   await assert.rejects(()=>f.core.historicalPlanningOperands('W',{}),/HISTORICAL_PLAN_PAIR_UNAVAILABLE/);assert.equal(inserted,true);
  }else{
   const captured=await f.core.historicalPlanningOperands('W',{});assert.equal(captured.value.unavailable.length,0);
   await f.produce('planner','planning',JSON.parse(f.planner.raw));assert.throws(captured.assertCurrent,/HISTORICAL_PLAN_PAIR_UNAVAILABLE/);
  }
 }finally{f.close();}
});

test('new unselected identical output does not invalidate a captured historical planner selection',async()=>{
 const f=await fixture({capturedScopes:true});try{
  const captured=await f.core.historicalPlanningOperands('W',{});assert.equal(captured.value.unavailable.length,0);
  await f.produce('planner','planning',JSON.parse(f.planner.raw));assert.doesNotThrow(captured.assertCurrent);
 }finally{f.close();}
});

test('actual normal J bundle and native consumer receive deduplicated historical plan/original P view without old private history or rehabilitation',async()=>{
 const f=await fixture();try{
  const prior=f.store.all('SELECT * FROM role_outputs ORDER BY id'),launches=f.store.all('SELECT * FROM role_launches ORDER BY id'),beforeObligations=f.store.all('SELECT * FROM obligations ORDER BY id');
  const disputed={planProposal:plan,challenge:JSON.parse(f.challenger.raw)};
  const bundle=(await f.core.bundle('W',{stage:'planning-adjudication',...disputed},'adjudicator')).bundle,projection=bundle.context.historicalPlanningOperands;
  assert.equal(projection.links.length,1);assert.equal(projection.plans.length,1);assert.equal(projection.unavailable.length,0);assert.deepEqual(projection.plans[0].plan,plan);
  const oldP=projection.producers.find(x=>x.outputId===f.planner.output),oldC=projection.producers.find(x=>x.outputId===f.challenger.output);
  assert.equal(oldP.initialView.occurrenceIds.length,1);assert.equal(oldP.initialView.findingBodyOmittedIds.length,1);assert.equal(oldC.initialView.occurrenceIds.length,2);assert.equal(oldC.initialView.findingBodySuppliedIds.length,2);assert.ok(oldP.initialView.textSha256);assert.equal(oldP.checkpoint.sha256,f.planner.cp.sha256);assert.match(projection.links[0].pairSemantics,/not a historical host-assigned pair/);
  const text=JSON.stringify(projection);assert.ok(text.includes('OLD_DISCARDED_PLAN'));assert.ok(!text.includes('PRIVATE_HISTORICAL_THINKING'));assert.ok(!text.includes(f.planner.result.historyRef));assert.ok(!text.includes(criteriaMarker()));assert.ok(Buffer.byteLength(text)<20000);
  const currentP=(await f.core.bundle('W',{stage:'planning'},'planner')).bundle;assert.equal(currentP.context.historicalPlanningOperands,undefined);assert.ok(currentP.context.occurrences.find(x=>x.output===f.invalid.output).findingBodyOmitted);
  for(const [role,stage]of[['challenger','planning-challenge'],['reviewer','fresh-review'],['adjudicator','source-fit']])assert.equal(((await f.core.bundle('W',{stage},role)).bundle).context.historicalPlanningOperands,undefined);
  let nativeInput;const result=await runRole({launchId:'DUMMY-current-J',role:'adjudicator',inputBundle:bundle,operations,host,model:model(JSON.stringify({...common,planAccepted:false,decisions:[]}),x=>nativeInput=x),assertEntry(){},beforeModelRequest:async()=>{}});
  assert.equal(result.usable,true,result.issues.join());assert.equal(result.protocol.planAccepted,false);assert.ok(nativeInput.includes(oldP.initialView.textSha256));assert.ok(nativeInput.includes(projection.plans[0].planHash));assert.ok(!nativeInput.includes('PRIVATE_HISTORICAL_THINKING'));assert.deepEqual(f.store.all('SELECT * FROM role_outputs ORDER BY id'),prior);assert.deepEqual(f.store.all('SELECT * FROM role_launches ORDER BY id'),launches);assert.deepEqual(f.store.all('SELECT * FROM obligations ORDER BY id'),beforeObligations);assert.equal(f.store.all('SELECT * FROM finding_dispositions').length,0);
 }finally{f.close();}
});
function criteriaMarker(){return '# Mission\n\nThe product is named';}

test('pre-adoption delivery falls back for retained adoption or unknown bindings even when current plan pointers are empty',async()=>{
 const f=await fixture({historicalPlan:{...plan,approach:'Original historical alternative. '.repeat(100)}});try{
  const context={stage:'planning-adjudication',historicalPlansInput:{version:2,id:randomUUID()},planProposal:plan};
  const first=await f.core.bundle('W',context,'adjudicator');
  assert.equal(first.bundle.context.historicalPlanningOperands.planBodyEncoding.version,2);
  const originalLaunch=f.store.one('SELECT * FROM role_launches WHERE id=?',f.invalid.launch),metadata=JSON.parse(originalLaunch.data);
  for(const scenario of ['plan','requirements','verification','unknown-version','missing-binding','non-null-binding','author']){
   if(['plan','requirements','verification','unknown-version'].includes(scenario))f.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','past-authority','W',scenario,null,null,hash({plan}),JSON.stringify({plan}));
   else{
    const changed=structuredClone(metadata);
    if(scenario==='missing-binding')delete changed.inputVersions.plan;
    if(scenario==='non-null-binding')changed.inputVersions.plan='missing-old-plan';
    f.store.run('UPDATE role_launches SET role=?,data=? WHERE id=?',scenario==='author'?'implementer':originalLaunch.role,JSON.stringify(changed),originalLaunch.id);
   }
   assert.equal(f.core.preAdoptionHistory('W'),undefined,scenario);
   if(['plan','requirements','verification','unknown-version'].includes(scenario)){
    const fallback=await f.core.bundle('W',{...context,historicalPlansInput:{version:2,id:randomUUID()}},'adjudicator');
    assert.equal(fallback.bundle.context.historicalPlanningOperands.planBodyEncoding.version,1,scenario);
    assert.ok(fallback.bundle.context.historicalPlanningOperands.plans[0].inlinePlan.requirements.length);
   }else if(scenario==='missing-binding')await assert.rejects(f.core.bundle('W',context,'adjudicator'),/Producer diagnostic unavailable/,'Fallback cannot bypass an independent malformed-source hold');
   f.store.run('DELETE FROM change_versions WHERE id=?','past-authority');
   f.store.run('UPDATE role_launches SET role=?,data=? WHERE id=?',originalLaunch.role,originalLaunch.data,originalLaunch.id);
  }
  first.assertCurrent();
  f.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','late-criteria','W','contracts',null,null,hash('late'),'{}');
  assert.throws(()=>first.assertCurrent(),/pre-adoption census changed/,'An already captured v2 view cannot silently downgrade');
 }finally{f.close();}
});

test('shared current J bodies retain exact historical wire provenance and every supplied body identity',async()=>{
 const f=await fixture();try{
  const repeated=finding('Same retained literal concern '+ '한글🙂'.repeat(200));
  await f.produce('planner','planning',{...common,plan,findings:Array.from({length:8},()=>structuredClone(repeated))});
  let supplied;
  const produced=await f.produce('adjudicator','planning-adjudication',{...common,planAccepted:false,decisions:[]},{planProposal:plan,challenge:JSON.parse(f.challenger.raw)},raw=>supplied=raw);
  assert.equal(produced.result.usable,true,produced.result.issues.join());
  const request=JSON.parse(supplied),user=request.messages.find(m=>m.role==='user'),text=typeof user.content==='string'?user.content:user.content.filter(p=>p.type==='text').map(p=>p.text).join('');
  const wire=JSON.parse(text.split('\n')[1]);assert.equal(wire.context.findingBodyEncoding.version,1);
  assert.deepEqual(restoreFindingBodies(wire.context,'adjudicator'),produced.bundle.context);
  const historyBefore=await fs.readFile(produced.result.historyRef),origin=await f.core.historicalPlanningProducer('W',produced.output);
  assert.deepEqual(origin.context,produced.bundle.context);
  assert.deepEqual(origin.witness.initialView.findingBodySuppliedIds,produced.bundle.context.occurrences.map(row=>row.id));
  assert.equal(origin.witness.initialView.textSha256,hash(text));assert.equal(origin.witness.initialView.textUtf8Bytes,Buffer.byteLength(text));
  assert.equal(origin.witness.checkpoint.sha256,produced.cp.sha256);
  assert.deepEqual(await fs.readFile(produced.result.historyRef),historyBefore);
  const old=await f.core.historicalPlanningProducer('W',f.challenger.output);
  assert.deepEqual(old.witness.initialView.findingBodySuppliedIds,f.challenger.bundle.context.occurrences.map(row=>row.id));
 }finally{f.close();}
});

test('indexed historical censuses reach the actual J input while canonical producer proofs and current claims stay literal',async()=>{
 const f=await fixture({censusSize:24});try{
  const before=Object.fromEntries(['role_outputs','role_launches','obligations','finding_occurrences','finding_dispositions'].map(table=>[table,f.store.all('SELECT * FROM '+table+' ORDER BY rowid')]));
  const originalP=await f.core.historicalPlanningProducer('W',f.planner.output),originalC=await f.core.historicalPlanningProducer('W',f.challenger.output);
  const bundle=(await f.core.bundle('W',{stage:'planning-adjudication',planProposal:plan,challenge:JSON.parse(f.challenger.raw)},'adjudicator')).bundle,projection=bundle.context.historicalPlanningOperands;
  assert.equal(projection.censusEncoding.version,1);const decoded=readHistoricalProducers(projection);
  assert.deepEqual(decoded.find(p=>p.outputId===f.planner.output),originalP.witness);
  assert.deepEqual(decoded.find(p=>p.outputId===f.challenger.output),originalC.witness);
  assert.ok(bundle.context.occurrences.every(o=>typeof o.id==='string'));assert.deepEqual(bundle.context.decisionReferences.occurrenceIds,bundle.context.occurrences.map(o=>o.id));
  let supplied;const result=await runRole({launchId:'DUMMY-indexed-J',role:'adjudicator',inputBundle:bundle,operations,host,model:model(JSON.stringify({...common,planAccepted:false,decisions:[]}),raw=>{supplied=raw}),assertEntry(){},beforeModelRequest:async()=>{}});
  assert.equal(result.usable,true,result.issues.join());assert.equal(result.protocol.planAccepted,false);assert.ok(supplied.includes('occurrenceIdDictionary'));
  for(const [table,rows]of Object.entries(before))assert.deepEqual(f.store.all('SELECT * FROM '+table+' ORDER BY rowid'),rows,table);
  assert.deepEqual((await f.core.historicalPlanningProducer('W',f.planner.output)).witness,originalP.witness);
 }finally{f.close();}
});

test('changed native checkpoint, wrong selected raw, foreign provenance and ambiguous P equality refuse historical witness',async()=>{
 const f=await fixture();try{
  const origin=f.store.one('SELECT * FROM role_launches WHERE id=?',f.challenger.launch),producer=f.store.one('SELECT * FROM role_outputs WHERE id=?',f.challenger.output),planner=f.store.one('SELECT * FROM role_outputs WHERE id=?',f.planner.output),run=f.store.one('SELECT * FROM runs WHERE id=?',f.challenger.run);
  f.store.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)','FOREIGN',null,'S',null,'FOREIGN','ACTIVE',1,1,null,'{}');
  for(const mutate of[
   ()=>{const d=JSON.parse(run.data);d.nativeCheckpoint.sha256='a'.repeat(64);f.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify(d),run.id);},
   ()=>f.store.run('UPDATE role_outputs SET raw=? WHERE id=?',JSON.stringify({...JSON.parse(producer.raw),summary:'changed selected raw'}),producer.id),
   ()=>f.store.run('UPDATE role_outputs SET data=? WHERE id=?',JSON.stringify({...JSON.parse(producer.data),protocol:{changed:true}}),producer.id),
   ()=>f.store.run('UPDATE role_launches SET work=? WHERE id=?','FOREIGN',origin.id),
   ()=>f.store.run('UPDATE finding_occurrences SET data=? WHERE output=?',JSON.stringify({finding:finding('wrong origin'),launchId:'foreign',role:'challenger'}),producer.id),
   ()=>f.store.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)','duplicate-P',planner.launch,planner.raw,planner.status,planner.data),
  ]){
   mutate();const result=(await f.core.historicalPlanningOperands('W',{})).value;assert.equal(result.links.length,0);assert.equal(result.unavailable.length,1);assert.match(result.unavailable[0].code,/^HISTORICAL_.*_UNAVAILABLE$/);assert.equal(result.producers.length,0);
   f.store.run('UPDATE role_launches SET work=? WHERE id=?','W',origin.id);f.store.run('UPDATE runs SET data=? WHERE id=?',run.data,run.id);f.store.run('UPDATE role_outputs SET raw=? WHERE id=?',producer.raw,producer.id);f.store.run('UPDATE role_outputs SET data=? WHERE id=?',producer.data,producer.id);f.store.run('UPDATE finding_occurrences SET data=? WHERE output=?',JSON.stringify({finding:JSON.parse(producer.raw).findings[0],launchId:origin.id,role:'challenger'}),producer.id);f.store.run('DELETE FROM role_outputs WHERE id=?','duplicate-P');
  }
 }finally{f.close();}
});

test('missing or changed initial assigned framing yields unavailable, never a later/current roster substitution',async()=>{
 const f=await fixture();try{
  const file=f.challenger.result.historyRef,original=await fs.readFile(file,'utf8'),run=f.store.one('SELECT * FROM runs WHERE id=?',f.challenger.run),rd=JSON.parse(run.data);
  const entries=original.trim().split('\n').map(JSON.parse),user=entries.find(e=>e.message?.role==='user');user.message.content=[{type:'text',text:'A later arbitrary message is not the original assigned role frame'}];await fs.writeFile(file,entries.map(x=>JSON.stringify(x)).join('\n')+'\n');const cp=await nativeCheckpoint(file);f.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...rd,nativeCheckpoint:cp}),run.id);
  const projection=(await f.core.historicalPlanningOperands('W',{})).value;assert.equal(projection.links.length,0);assert.equal(projection.unavailable[0].code,'HISTORICAL_INITIAL_INPUT_UNAVAILABLE');
  await fs.writeFile(file,original);f.store.run('UPDATE runs SET data=? WHERE id=?',run.data,run.id);
  const healthy=(await f.core.historicalPlanningOperands('W',{})).value;assert.equal(healthy.links.length,1);
 }finally{f.close();}
});

test('pending links deduplicate plan data, accounted history stays closed, current selected C is not historical and materiality remains independent',async()=>{
 const f=await fixture();try{
  const second=await f.produce('adjudicator','planning-adjudication',{...common,planAccepted:false,decisions:[],findings:[finding('An accurate old proposal criticism may not block the corrected present plan')]},{planProposal:plan,challenge:JSON.parse(f.challenger.raw)});
  const projection=(await f.core.historicalPlanningOperands('W',{})).value;assert.equal(projection.links.length,2);assert.equal(projection.plans.length,1);
  const scoped=(await f.core.historicalPlanningOperands('W',{challengerInputScope:{launchId:f.challenger.launch}})).value;assert.equal(scoped.links.length,1);assert.equal(scoped.links[0].producerOutputId,second.output);
  const occurrence=f.store.one('SELECT * FROM finding_occurrences WHERE output=?',f.challenger.output);f.store.run('UPDATE obligations SET data=? WHERE id=?',JSON.stringify({kind:'finding',occurrence:occurrence.id,state:'resolved'}),occurrence.id);const current=(await f.core.historicalPlanningOperands('W',{})).value;assert.equal(current.links.length,1);assert.equal(current.links[0].producerOutputId,second.output);assert.match(current.semantics,/present materiality/);
  // A scripted verdict is not semantic proof; unchanged strict protocol still admits both accountable choices.
  const {parseRoleOutput}=await import('../../dist/workflow/protocol.js');for(const disposition of['rejected','upheld'])assert.ok(parseRoleOutput(JSON.stringify({...common,planAccepted:false,decisions:[{occurrenceId:occurrence.id,disposition,reason:'Independent current applicability assessment',witnesses:['actual historical plan and present plan']}]}),'adjudicator').value);
 }finally{f.close();}
});


test('historical plan is data even when its selected whole output fails the current role schema',async()=>{
 const f=await fixture();try{
  const legacyPlan={...plan,approach:'LEGACY_PLAN_DATA_NOT_CURRENT_STANDING'},legacyProtocol={...common,plan:legacyPlan,legacyField:'Historical shape from another protocol version'};
  const p=await f.produce('planner','planning',legacyProtocol);assert.equal(p.result.usable,false);
  const c=await f.produce('challenger','planning-challenge',{...common,findings:[finding('Assess this historical plan as data, not a current adopted plan')]},{planProposal:legacyPlan,plannerOutput:legacyProtocol});
  const before=f.store.one('SELECT * FROM role_outputs WHERE id=?',p.output),projection=(await f.core.historicalPlanningOperands('W',{})).value;
  const link=projection.links.find(x=>x.observationOutputId===c.output);assert.ok(link,JSON.stringify(projection.unavailable));assert.equal(projection.producers.find(x=>x.outputId===p.output).producerStatus,'unusable');assert.deepEqual(projection.plans.find(x=>x.planHash===link.planHash).plan,legacyPlan);assert.deepEqual(f.store.one('SELECT * FROM role_outputs WHERE id=?',p.output),before);
 }finally{f.close();}
});

test('current independent materiality can reject an obsolete plan objection while real baseline and diagnostic obligations stay pending',async()=>{
 const f=await fixture();try{
  const oldC=f.store.one('SELECT * FROM finding_occurrences WHERE output=?',f.challenger.output),oldP=f.store.one('SELECT * FROM finding_occurrences WHERE output=?',f.planner.output),rawBefore=f.store.all('SELECT * FROM role_outputs ORDER BY id');
  const decisions=f.core.pending('W').filter(x=>x.kind==='finding').map(x=>({occurrenceId:x.id,disposition:x.id===oldC.id?'rejected':x.id===oldP.id?'upheld':'unresolved',reason:x.id===oldC.id?'Historical count difference is genuine but not a current defect in a corrected plan':x.id===oldP.id?'Actual baseline behavior still needs implementation and checks':'Retain the independent diagnosis duty',witnesses:['Actual original input and current independent assessment']}));
  const currentPlan={...plan,requirements:plan.requirements.map(requirement=>({...requirement,source:'S'})),approach:'CURRENT_CORRECTED_PLAN',verification:{...plan.verification,strategies:[{requirementId:'R1',kind:'consumer-cases',checkIds:plan.verification.checks.map(check=>check.id)}]}};
  const j=await f.produce('adjudicator','planning-adjudication',{...common,planAccepted:true,acceptedPlan:currentPlan,decisions},{planProposal:currentPlan,challenge:JSON.parse(f.challenger.raw)});
  assert.equal(j.result.usable,true,j.result.issues.join());f.store.tx(()=>f.core.dispositions('W',j.launch,j.result.protocol));
  assert.equal(JSON.parse(f.store.one('SELECT data FROM obligations WHERE id=?',oldC.id).data).state,'resolved');assert.equal(JSON.parse(f.store.one('SELECT data FROM obligations WHERE id=?',oldP.id).data).state,'pending');
  for(const original of rawBefore)assert.deepEqual(f.store.one('SELECT * FROM role_outputs WHERE id=?',original.id),original);
  assert.equal(f.core.inspect('W').planVersion,null); // Guard unit/native-consumer proof only, not public plan acceptance or task completion.
 }finally{f.close();}
});

test('retained accepted text-only path lists remain readable after stricter fresh schema guidance',async()=>{
 const f=await fixture();try{
  const legacyPlan={...plan,requirements:plan.requirements.map(r=>({...r,source:'S'})),verification:{...plan.verification,
   strategies:[{requirementId:'R1',kind:'consumer-cases',checkIds:['C1']}],
   checks:plan.verification.checks.map(c=>({...c,fixturePaths:['../legacy','../legacy'],cases:['healthy','adverse'].map((kind,i)=>({id:kind,kind,guaranteeIds:['R1'],derivation:'Controlled historical declared case only',consumerPaths:['consumer.cjs'],input:{literalUtf8:String(i),fixturePaths:[]},expected:{kind:'return',value:String(i+1)}}))})),requiredPaths:['/legacy/input'],
   reviewRoles:plan.verification.reviewRoles.map(r=>({...r,requiredPaths:['/legacy/review']}))}};
  const producer=await f.produce('planner','planning',{...common,plan:legacyPlan});
  assert.equal(producer.result.usable,true,producer.result.issues.join('; '));
  const before=f.store.one('SELECT * FROM role_outputs WHERE id=?',producer.output);
  const retained=await f.core.historicalPlanningProducer('W',producer.output);
  assert.equal(retained.output.raw,producer.raw);assert.deepEqual(JSON.parse(retained.output.raw).plan,legacyPlan);
  assert.deepEqual(f.store.one('SELECT * FROM role_outputs WHERE id=?',producer.output),before);
 }finally{f.close();}
});

test('literal historical fixture does not relax the fresh verification-domain receiver',async()=>{
 const f=await fixture();try{
  const bundle=(await f.core.bundle('W',{stage:'planning'},'planner')).bundle;
  assert.equal(bundle.context.planningVerificationProfile.version,10);
  const result=await runRole({launchId:'DUMMY-fresh-domain',role:'planner',inputBundle:bundle,operations,host,model:model(JSON.stringify({...common,plan})),assertEntry(){},beforeModelRequest:async()=>{}});
  assert.equal(result.usable,false);assert.match(result.issues.join('; '),/verificationRequirements/);
 }finally{f.close();}
});
