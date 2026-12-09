import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {operationalDefaults} from '../../dist/app/operational-limits.js';
import {openController} from '../../dist/controller/index.js';
import {freeze} from '../../dist/controller/change-files.js';
import {initializePiHost} from '../../dist/pi/index.js';
import {runRole} from '../../dist/workflow/adapter.js';
import {validateBundle} from '../../dist/workflow/exposure.js';
import {roleInputEvidenceManifests} from '../../dist/workflow/role-input-evidence.js';
import {sourceDeliveryManifests} from '../../dist/workflow/source-delivery.js';
import {freshCriteriaDeliveryVersion} from '../../dist/workflow/criteria-delivery.js';
import {roleFraming,RolePromptSizeError} from '../../dist/workflow/role-framing.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
let serial=0;
const suiteRoot=await temporaryDirectory('source-delivery'),suiteHome=path.join(suiteRoot,'home'),artifactRoot=path.join(suiteHome,'artifacts'),stateRoot=path.join(suiteHome,'state');
const initialController=await openController({installationHome:suiteHome});await initialController.close();
await fs.mkdir(artifactRoot,{recursive:true,mode:0o700});await fs.mkdir(stateRoot,{recursive:true,mode:0o700});
const originalTmp=process.env.TMPDIR;process.env.TMPDIR=artifactRoot;
const suiteHost=await initializePiHost({stateRoot,artifactRoot});let passedWorlds=0;
test.after(async()=>{
 if(originalTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=originalTmp;
 if(passedWorlds===6)await fs.rm(suiteRoot,{recursive:true,force:true});else console.error('Retained source-delivery suite: '+suiteRoot);
});
function producer(raw,steps=[],onRequest=()=>{}) {
 let turn=0;return {provider:'source-delivery-control-'+(++serial),modelId:'fixture',definition:{apiKey:'fixture-only',baseUrl:'http://unused.invalid',api:'fixture-api',
  models:[{id:'fixture',name:'Controlled source delivery',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:2000000,maxTokens:1000}],
  streamSimple(selected,context){onRequest(context);const stream=createAssistantMessageEventStream(),step=steps[turn++];
   queueMicrotask(()=>{const message={role:'assistant',content:step?[{type:'toolCall',id:'read-'+turn,name:'read',arguments:step}]:[{type:'text',text:raw}],
    api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:step?'toolUse':'stop',timestamp:Date.now()};
    stream.push({type:'done',reason:message.stopReason,message});stream.end(message);});return stream;
  }}};
}
async function world(t,additionalContext={},source={}) {
 const root=path.join(suiteRoot,'case-'+(++serial)),project=path.join(root,'project'),home=suiteHome;await fs.mkdir(root,{mode:0o700});await fs.mkdir(project);
 const padding='// Bounded mandatory source custody.\n'.repeat(18000),base=source.base??padding+'export const value = 1;\n',candidate=source.candidate??padding+'export const value = 2;\n';
 await fs.writeFile(path.join(project,'large.ts'),base);
 let c=await openController({installationHome:home}),passed=false;
 t.after(async()=>{await c.close();if(passed)passedWorlds++;else t.diagnostic('Retained source-delivery evidence: '+root);});
 const projectId='large-source-'+serial;await c.registerProject({id:projectId,sourceRoot:project});
 const work=await c.beginChange({projectId,request:'Review the actual changed source on both immutable sides'});
 assert.ok(work.baseVersion,JSON.stringify(work));
 await fs.writeFile(path.join(project,'large.ts'),candidate);
 const artifact=path.join(home,'inputs',randomUUID()),frozen=await freeze(project,artifact,{});
 // Controlled candidate insertion after actual capture. Full governed authoring is
 // covered separately; this fixture observes the real preparation/read boundary.
 const candidateId=c.changeCore.newVersion(work.workId,'candidate',artifact,{manifest:frozen.manifest},frozen.digest,work.baseVersion);
 c.store.run('UPDATE change_state SET candidate=? WHERE work=?',candidateId,work.workId);
 const ledger=()=>({work:c.inspectWork(work.workId),launches:c.store.all('SELECT * FROM role_launches WHERE work=? ORDER BY rowid',work.workId)});
 const inputContext={stage:'fresh-review',sourceScopeInput:{version:2},...additionalContext};
 const core=c.changeCore;
 const prepare=()=>core.bundle(work.workId,inputContext,'reviewer');
 if(source.verifyHold){
  await source.verifyHold({c,core,work,prepare,inputContext});
  passed=true;
  return;
 }
 const prepared=await prepare();
 const host=suiteHost;
 const operations={workspaceRoot:project,
  validatePath(p){const full=path.resolve(project,p),relative=path.relative(project,full);if(relative==='..'||relative.startsWith('../')||path.isAbsolute(relative))throw Error('Outside project');return full;},
  async readFile(p,{maxBytes}){const bytes=await fs.readFile(p);if(bytes.length>maxBytes)throw Error('Read exceeds declared limit');return bytes;},
  async access(p){await fs.access(p);},async exec(){throw Error('No shell exposure or external execution');},async writeFile(){throw Error('Read-only role');},async mkdir(){throw Error('Read-only role');}};
 const manifests=roleInputEvidenceManifests(prepared.bundle.context);
 const persist=async()=>{for(const snapshot of prepared.evidence)await fs.writeFile(snapshot.manifest.path,snapshot.contents,{mode:0o600});};
 const raw=JSON.stringify({version:1,summary:'Controlled exact immutable-source assessment',findings:[],assessedScope:prepared.bundle.requiredScope});
 const run=async(steps=[],extra={})=>{
  const request={launchId:'source-launch-'+(++serial),role:'reviewer',inputBundle:prepared.bundle,operations,host,
   model:producer(raw,steps),assertEntry:prepared.assertCurrent,beforeModelRequest:async()=>{},...extra};
  return runRole({...request,inputEvidence:{launchId:request.launchId,manifests}});
 };
 return {root,source:project,home,work,candidateId,base,candidate,prepared,inputContext,host,operations,manifests,ledger,persist,raw,run,
  get c(){return c;},async reopen(){await c.close();c=await openController({installationHome:home});return c;},pass(){passed=true;}};
}
function chunks(manifest,limit=900) {
 const steps=[];for(let offset=1;offset<=manifest.assessedLineCount;offset+=limit)steps.push({path:manifest.path,offset,limit:Math.min(limit,manifest.assessedLineCount-offset+1)});return steps;
}

const longLine = '// ' + 'x'.repeat(560 * 1024) + '\n';

test('unreadable mandatory sources stop before allocating a role or spending allowance', async t => {
 await world(t,{}, {
  base:longLine+'export const value = 1;\n',candidate:longLine+'export const value = 2;\n',
  async verifyHold({c,core,work,prepare,inputContext}) {
   const reason=/SOURCE_DELIVERY_UNREADABLE:.+base:large\.ts.+physical line 1/;
   await assert.rejects(prepare(),reason);
   let providerCalls=0,capacityCalls=0;
   const snapshot=()=>Object.fromEntries(['runs','role_launches','budgets','capacity_leases'].map(table=>[table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')]));
   const before=snapshot();
   core.h.acquireCapacity=async()=>{capacityCalls++;assert.fail('Unreachable source cannot allocate');};
   const options={workId:work.workId,model:producer('{}',[],()=>{providerCalls++;})};
   const held=await core.operation(options,'review',async()=>{await core.role(options,'reviewer',inputContext);return c.inspectChange(work.workId);});
   assert.match(held.blocked.join(' '),reason);
   assert.equal(providerCalls,0);assert.equal(capacityCalls,0);assert.deepEqual(snapshot(),before);
  },
 });
});

test('deferral keeps an overlong required line inline when another source can be read', async t => {
 const f=await world(t,{}, {base:longLine+'export const value = 1;\n',candidate:'// readable source\n'.repeat(29000)+'export const value = 2;\n'});
 assert.ok(Buffer.byteLength(f.base)>Buffer.byteLength(f.candidate));
 assert.deepEqual(f.manifests.map(manifest=>manifest.sourceSide),['candidate']);
 assert.equal(f.prepared.bundle.sources.find(source=>source.side==='base').exposeInPrompt,true);
 await f.persist();
 const actual=await f.run(chunks(f.manifests[0]));
 assert.equal(actual.usable,true,actual.issues.join());
 f.pass();
});

test('actual large BASE/CANDIDATE preparation keeps every required line and authenticates complete chunked native source reads',async t=>{
 const f=await world(t),before=f.ledger(),{bundle,evidence}=f.prepared;
 assert.ok(Buffer.byteLength(f.base)+Buffer.byteLength(f.candidate)>1024*1024);
 assert.equal(bundle.sources.length,2);assert.equal(bundle.requiredScope.length,2);
 assert.deepEqual(bundle.requiredScope.map(scope=>scope.endLine),[18001,18001]);
 const delivery=sourceDeliveryManifests(bundle.context);assert.equal(delivery.length,1);assert.equal(delivery[0].sourceSide,'base');
 assert.equal(bundle.sources.find(source=>source.id===delivery[0].sourceId).exposeInPrompt,false);
 assert.ok(bundle.sources.filter(source=>source.exposeInPrompt).reduce((n,source)=>n+Buffer.byteLength(source.content),0)<=1024*1024);
 assert.deepEqual(evidence.map(snapshot=>snapshot.manifest),f.manifests);validateBundle(bundle);f.prepared.assertCurrent();
 await assert.rejects(fs.access(delivery[0].path),{code:'ENOENT'},'Read-only assembly does not publish evidence or allocate execution');
 assert.deepEqual(f.ledger(),before);
 await f.persist();
 const missing=await f.run();assert.equal(missing.usable,false);assert.match(missing.issues.join(),/UNEXPOSED_SCOPE:base:large.ts/);
 assert.equal(missing.exposures.some(exposure=>exposure.sourceId===delivery[0].sourceId),false);
 const partial=await f.run(chunks(delivery[0]).slice(0,1));assert.equal(partial.usable,false);
 assert.equal(partial.exposures.find(exposure=>exposure.sourceId===delivery[0].sourceId).endLine,900);
 const actual=await f.run(chunks(delivery[0]));assert.equal(actual.usable,true,actual.issues.join());
 const reads=actual.exposures.filter(exposure=>exposure.sourceId===delivery[0].sourceId);
 assert.equal(reads.length,21);assert.equal(reads[0].startLine,1);assert.equal(reads.at(-1).endLine,18001);
 assert.equal(reads.every(exposure=>exposure.producer==='read'&&exposure.version===f.work.baseVersion),true);
 assert.equal(actual.exposures.filter(exposure=>exposure.producer==='prompt').length,1);
 const entries=(await fs.readFile(actual.historyRef,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
 const user=entries.find(entry=>entry.type==='message'&&entry.message.role==='user').message.content[0].text;
 assert.ok(!user.includes('export const value = 1;'),'Deferred BASE text was not initially supplied');
 assert.ok(user.includes('export const value = 2;'));assert.ok(user.includes(delivery[0].path));
 assert.equal(actual.events.filter(event=>event.type==='tool_execution_end'&&event.toolName==='read').length,21);
 f.pass();
});

test('whole framing source assembly preserves mandatory native evidence when metadata and eager text jointly overflow',{timeout:120000},async t=>{
 const f=await world(t,{sourcePromptInput:{version:1},workflowCriteriaInput:{version:freshCriteriaDeliveryVersion('reviewer','fresh-review'),id:randomUUID()},
  exactMetadata:'x'.repeat(1400*1024)}),before=f.ledger(),legacy={...f.inputContext};delete legacy.sourcePromptInput;
 await assert.rejects(f.c.changeCore.bundle(f.work.workId,legacy,'reviewer'),error=>error instanceof RolePromptSizeError);
 assert.equal(f.prepared.bundle.context.exactMetadata,f.inputContext.exactMetadata);
 assert.deepEqual(f.prepared.bundle.requiredScope.map(s=>s.endLine),[18001,18001]);
 const delivery=sourceDeliveryManifests(f.prepared.bundle.context);assert.equal(delivery.length,2,'The additional candidate source moves to the same authenticated delivery');
 assert.ok(Buffer.byteLength(roleFraming('reviewer',f.prepared.bundle).prompt)<=2*1024*1024);
 const byPath=rows=>[...rows].sort((a,b)=>a.path.localeCompare(b.path));
 assert.deepEqual(byPath(f.prepared.evidence.map(e=>e.manifest)),byPath(f.manifests));assert.deepEqual(f.ledger(),before);
 await f.persist();
 const missing=await f.run();assert.equal(missing.usable,false);assert.ok(missing.issues.some(i=>i.includes('UNEXPOSED_SCOPE')));
 const partial=await f.run(chunks(delivery[0]));assert.equal(partial.usable,false);assert.ok(partial.exposures.some(e=>e.producer==='read'));
 const truncated=await f.run([{path:delivery[1].path}]);assert.equal(truncated.usable,false);assert.equal(truncated.exposures.some(e=>e.sourceId===delivery[1].sourceId),false);
 const saved=await fs.readFile(delivery[1].path);await fs.writeFile(delivery[1].path,Buffer.from(saved.toString().replace('value = 2','value = 9')));
 const mismatched=await f.run(chunks(delivery[1]));assert.equal(mismatched.usable,false);assert.equal(mismatched.exposures.some(e=>e.sourceId===delivery[1].sourceId),false);await fs.writeFile(delivery[1].path,saved);
 const actual=await f.run(delivery.flatMap(m=>chunks(m)));assert.equal(actual.usable,true,actual.issues.join());
 for(const m of delivery){const reads=actual.exposures.filter(e=>e.sourceId===m.sourceId);assert.equal(reads.length,21);assert.equal(reads.at(-1).endLine,18001);assert.ok(reads.every(e=>e.producer==='read'));}
 const original=f.prepared.bundle.context.sourcePromptInput;f.prepared.bundle.context.sourcePromptInput={version:2};assert.throws(f.prepared.assertCurrent,/source delivery/);f.prepared.bundle.context.sourcePromptInput=original;f.prepared.assertCurrent();
 assert.deepEqual(f.ledger(),before);
 const core=f.c.changeCore,run=f.c.inspectWork(f.work.workId).runs[0],state=core.row(f.work.workId),launch=actual.launchId,
  hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex'),view=f.prepared.bundle.context.workflowCriteria;
 const metadata={stage:'fresh-review',sourceScopeInput:{version:2},sourcePromptInput:{version:1},sourceDelivery:f.prepared.bundle.context.sourceDelivery,
  workflowCriteriaInput:f.prepared.bundle.context.workflowCriteriaInput,workflowCriteria:view,
  workflowCriteriaHash:hash({view,operating:f.prepared.bundle.contracts,refresh:f.prepared.bundle.context.criteriaRefresh}),inputEvidenceManifests:f.manifests,
  inputVersions:{contracts:state.data.contractsVersion,requirements:null,base:f.work.baseVersion,candidate:f.candidateId,plan:null,verification:null},
  cleanup:'removed',historyRef:actual.historyRef,nativeSessionId:actual.nativeSessionId};
 f.c.store.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',launch,f.work.workId,run.id,'reviewer',f.work.epoch,'COMPLETE','none',JSON.stringify(metadata));
 f.c.store.run('UPDATE runs SET phase=?,data=? WHERE id=?','SETTLED',JSON.stringify({...JSON.parse(f.c.store.one('SELECT data FROM runs WHERE id=?',run.id).data),kind:'governed-role',launchId:launch,role:'reviewer',cleanup:'removed',historyRef:actual.historyRef,nativeSessionId:actual.nativeSessionId,nativeCheckpoint:actual.nativeCheckpoint}),run.id);
 const output=core.collect(f.work.workId,launch,{...actual,nativeEntryId:actual.selectedFinalEntryId},true);
 const cold=await core.historicalPlanningProducer(f.work.workId,output);cold.assertCurrent();assert.deepEqual(cold.input.context.sourcePromptInput,{version:1});
 const absent={...metadata};delete absent.sourcePromptInput;f.c.store.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify(absent),launch);
 await assert.rejects(core.historicalPlanningProducer(f.work.workId,output),/source prompt assembly|INITIAL_INPUT/);
 f.c.store.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify(metadata),launch);
 const snapshot=()=>Object.fromEntries(['runs','role_launches','role_outputs','budgets','capacity_leases'].map(table=>[table,f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid')])),heldBefore=snapshot();
 let providerCalls=0,capacityCalls=0;core.h.acquireCapacity=async()=>{capacityCalls++;assert.fail('Metadata hold cannot allocate');};
 const options={workId:f.work.workId,model:producer(f.raw,[],()=>{providerCalls++;})},tooLarge={...f.inputContext,exactMetadata:'x'.repeat(operationalDefaults.rolePromptBytes)};
 const held=await core.operation(options,'review',async()=>{await core.role(options,'reviewer',tooLarge);return f.c.inspectChange(f.work.workId);});
 assert.match(held.blocked.join(' '),/exceeding the captured/);assert.equal(providerCalls,0);assert.equal(capacityCalls,0);assert.deepEqual(snapshot(),heldBefore);
 await assert.rejects(core.bundle(f.work.workId,{...f.inputContext,sourcePromptInput:{version:2}},'reviewer'),/source delivery/);
 f.pass();
});

test('source delivery preserves legacy bounds and rejects missing, mismatched, truncated and revoked original reads',async t=>{
 const f=await world(t),delivery=sourceDeliveryManifests(f.prepared.bundle.context),manifest=delivery[0];await f.persist();
 const legacy=structuredClone(f.prepared.bundle);delete legacy.context.sourceDelivery;
 assert.throws(()=>validateBundle(legacy),/1MiB/,'Arbitrary exposeInPrompt:false does not bypass the historical aggregate bound');
 for(const mutate of [bundle=>{bundle.context.sourceDelivery.sources[0].sourceSide='candidate';},bundle=>{bundle.context.sourceDelivery.sources[0].sourceVersion=f.candidateId;},
  bundle=>{bundle.context.sourceDelivery.sources[0].sha256='0'.repeat(64);},bundle=>{bundle.context.sourceDelivery.sources[0].assessedLineCount++;},
  bundle=>{bundle.sources.find(source=>source.id===manifest.sourceId).exposeInPrompt=true;}]){
  const changed=structuredClone(f.prepared.bundle);mutate(changed);assert.throws(()=>validateBundle(changed),/source delivery/);
 }
 const original=await fs.readFile(manifest.path);await fs.writeFile(manifest.path,Buffer.from(original.toString().replace('value = 1','value = 9')));
 const changedBytes=await f.run(chunks(manifest));assert.equal(changedBytes.usable,false);assert.equal(changedBytes.exposures.length,0);
 await fs.writeFile(manifest.path,original);
 const truncated=await f.run([{path:manifest.path}]);assert.equal(truncated.usable,false);
 assert.ok(truncated.events.some(event=>event.type==='tool_execution_end'&&event.result.details?.truncation?.truncated));
 assert.equal(truncated.exposures.some(exposure=>exposure.sourceId===manifest.sourceId),false);
 let revoked=false;const revokedRead=await f.run(chunks(manifest),{assertEntry(){if(revoked)throw Error('Original entry revoked');},onObservation(event){if(event.type==='tool_execution_start')revoked=true;}});
 assert.equal(revokedRead.usable,false);assert.equal(revokedRead.exposures.some(exposure=>exposure.sourceId===manifest.sourceId),false);
 assert.equal(revokedRead.exposures.every(exposure=>exposure.producer==='prompt'),true,'Retain only actual initial prompt delivery; the revoked read certifies nothing');
 const old=structuredClone(f.prepared.bundle.context.sourceDelivery);f.prepared.bundle.context.sourceDelivery.sources[0].bytes--;
 assert.throws(f.prepared.assertCurrent,/presentation changed/);f.prepared.bundle.context.sourceDelivery=old;f.prepared.assertCurrent();f.pass();
});

test('cold original input authentication retains read-bound source identity without granting INITIAL inline exposure',async t=>{
 const f=await world(t),manifest=sourceDeliveryManifests(f.prepared.bundle.context)[0];await f.persist();
 const actual=await f.run(chunks(manifest));assert.equal(actual.usable,true,actual.issues.join());
 const core=f.c.changeCore,run=f.c.inspectWork(f.work.workId).runs[0],state=core.row(f.work.workId),launch=actual.launchId;
 const metadata={stage:'fresh-review',sourceScopeInput:{version:2},sourceDelivery:f.prepared.bundle.context.sourceDelivery,inputEvidenceManifests:f.manifests,
  inputVersions:{contracts:state.data.contractsVersion,requirements:null,base:f.work.baseVersion,candidate:f.candidateId,plan:null,verification:null},
  cleanup:'removed',historyRef:actual.historyRef,nativeSessionId:actual.nativeSessionId};
 f.c.store.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',launch,f.work.workId,run.id,'reviewer',f.work.epoch,'COMPLETE','none',JSON.stringify(metadata));
 f.c.store.run('UPDATE runs SET phase=?,data=? WHERE id=?','SETTLED',JSON.stringify({...JSON.parse(f.c.store.one('SELECT data FROM runs WHERE id=?',run.id).data),kind:'governed-role',launchId:launch,role:'reviewer',cleanup:'removed',historyRef:actual.historyRef,nativeSessionId:actual.nativeSessionId,nativeCheckpoint:actual.nativeCheckpoint}),run.id);
 const output=core.collect(f.work.workId,launch,{...actual,nativeEntryId:actual.selectedFinalEntryId},true);
 const original=await core.historicalPlanningProducer(f.work.workId,output);
 assert.equal(original.witness.initialView.sources.find(source=>source.id===manifest.sourceId).exposeInPrompt,false);original.assertCurrent();
 const reopened=await f.reopen(),cold=await reopened.changeCore.historicalPlanningProducer(f.work.workId,output);
 assert.deepEqual(cold.input.context.sourceDelivery,metadata.sourceDelivery);cold.assertCurrent();
 const originalBytes=await fs.readFile(manifest.path);await fs.writeFile(manifest.path,Buffer.from(originalBytes.toString().replace('value = 1','value = 9')));
 assert.throws(cold.assertCurrent,/SOURCE_DELIVERY/);
 await assert.rejects(reopened.changeCore.historicalPlanningProducer(f.work.workId,output),/SOURCE_DELIVERY/);
 await fs.writeFile(manifest.path,originalBytes);
 const restored=await reopened.changeCore.historicalPlanningProducer(f.work.workId,output);restored.assertCurrent();
 await fs.rename(manifest.path,manifest.path+'.retained');
 await assert.rejects(reopened.changeCore.historicalPlanningProducer(f.work.workId,output),error=>error.code==='ENOENT'||/SOURCE_DELIVERY/.test(error.message));
 await fs.rename(manifest.path+'.retained',manifest.path);
 const row=reopened.store.one('SELECT data FROM role_launches WHERE id=?',launch),changed=JSON.parse(row.data);changed.sourceDelivery.sources[0].sourceVersion=f.candidateId;
 reopened.store.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify(changed),launch);
 await assert.rejects(reopened.changeCore.historicalPlanningProducer(f.work.workId,output),/SOURCE_DELIVERY|SOURCE_METADATA|INITIAL_INPUT/);
 reopened.store.run('UPDATE role_launches SET data=? WHERE id=?',row.data,launch);f.pass();
});
