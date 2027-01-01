/** Owner-episode admission through real controller/Pi consumers. The producer
 * and disposable local scope are controlled; this is not engine/live-model QA. */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {copyCriteriaPayload} from './criteria-refresh-fixture.mjs';
import {scripted} from './effect-fixture.mjs';
const root=await temporaryDirectory('development-episodes');
const shim=path.join(root,'scope.mjs');await fs.writeFile(shim,'export async function createScope(options){return globalThis.__developmentEpisodeScope(options)}');
registerHooks({resolve(specifier,context,next){if(context.parentURL?.endsWith('/controller/change-core.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(shim).href,shortCircuit:true};return next(specifier,context);}});
globalThis.__developmentEpisodeScope=async options=>{
 const resolve=p=>{const file=path.resolve(options.workRoot,p);assert.ok(file===options.workRoot||file.startsWith(options.workRoot+path.sep));return file};
 return {workspaceRoot:options.workRoot,containerId:'controlled-owned-development-scope',validatePath:resolve,readFile:p=>fs.readFile(resolve(p),'utf8'),access:p=>fs.access(resolve(p)),
  writeFile:async(p,value)=>{assert.equal(options.readOnlyWork,false);await fs.writeFile(resolve(p),value);},mkdir:async p=>{assert.equal(options.readOnlyWork,false);await fs.mkdir(resolve(p),{recursive:true});},exec:()=>assert.fail('No unrequested model shell command'),
  execute:async(command,settings)=>{const began=performance.now();try{const value=await promisify(execFile)('/bin/bash',['-lc',command],{cwd:options.workRoot,env:{...process.env,GITJIG_EPISODE_INPUT:options.inputRoot},timeout:settings.timeoutMs,maxBuffer:1048576,signal:settings.signal});return{exitCode:0,stdout:value.stdout,stderr:value.stderr,durationMs:performance.now()-began};}catch(error){if(error.killed||error.signal)throw error;return{exitCode:error.code,stdout:error.stdout,stderr:error.stderr,durationMs:performance.now()-began};}},close:async()=>({state:'removed'})};
};
const {openController}=await import('../../dist/controller/index.js');
import {defaultDevelopmentPolicy,evaluateDevelopmentAdmission,reserveDevelopmentEpisode,initialDevelopmentState} from '../../dist/controller/development-allowance.js';
import {delta,effective,hash} from '../../dist/controller/change-files.js';
import {caseDescriptor,compareCases} from '../../dist/controller/check-cases.js';
import {parseCheckOutput} from '../../dist/workflow/protocol.js';
import {changeCommandResult} from '../../dist/cli/change-result.js';
let keep=false;after(async()=>{delete globalThis.__developmentEpisodeScope;if(!keep)await fs.rm(root,{recursive:true,force:true});});
const runtimeProfile={dockerBinary:process.execPath,dockerContext:'controlled-local-test',image:'sha256:'+'a'.repeat(64)};
function withAuthorValue(model,value){const original=model.definition.streamSimple;return{...model,definition:{...model.definition,streamSimple(selected,context,options){const stream=createAssistantMessageEventStream();void(async()=>{const message=await original.call(model.definition,selected,context,options).result();for(const part of message.content)if(part.type==='toolCall'&&part.name==='write')part.arguments.content='module.exports='+value+';\n';stream.push({type:'done',reason:message.stopReason,message});stream.end(message);})();return stream;}}};}
async function world(t,managed=false,isolatedCriteria=false){
 const dir=path.join(root,isolatedCriteria?randomUUID():managed?'managed':randomUUID()),home=path.join(dir,'home'),source=path.join(dir,'source');await fs.mkdir(source,{recursive:true});
 await fs.writeFile(path.join(source,'consumer.cjs'),'module.exports=0;\n');
 await fs.writeFile(path.join(source,'check.cjs'),`const fs=require('fs'),p=require('path');const value=require('./consumer.cjs');const descriptor=JSON.parse(fs.readFileSync(p.join(process.env.GITJIG_EPISODE_INPUT,'verification-cases.json'),'utf8'));console.log(JSON.stringify({version:1,assertions:[{id:'one',passed:value>=1},{id:'two',passed:value>=2},{id:'three',passed:value===3}],cases:descriptor.cases.map(c=>({id:c.id,inputDigest:c.inputDigest,observed:{kind:value===Number(c.declaration.input.literalUtf8)?'return':'rejection',value:String(value)}}))}));\n`);
 let open=openController,payload;
 if(isolatedCriteria){payload=path.join(dir,'payload');await copyCriteriaPayload(payload);({openController:open}=await import(pathToFileURL(path.join(payload,'dist/controller/index.js')).href));}
 const c=await open({installationHome:home,...(managed?{runtimeProfile,interactionDelegation:{projectIds:['P'],maxAssignments:1}}:{})});if(!c.listProjects().some(project=>project.id==='P'))await c.registerProject({id:'P',sourceRoot:source});let passed=false;
 t.after(async()=>{await c.close();if(!passed){keep=true;t.diagnostic('Retained development episode world '+dir);}});
 return {c,home,source,payload,pass(){passed=true;}};
}
test('a delivered candidate accepts an unchanged-plan QA finding through source-fit and actually repairs it',{timeout:30000},async t=>{
 const f=await world(t,true,true),c=f.c,previousTmp=process.env.TMPDIR;process.env.TMPDIR=path.join(f.home,'artifacts');t.after(()=>{if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp;});
 const broken='module.exports=stage=>stage==="implementation";\n',fixed='module.exports=stage=>stage==="implementation"||stage==="source-fit";\n';await fs.writeFile(path.join(f.source,'qa.cjs'),broken);
 const cid=c.createConversation({projectId:'P'}).conversationId,stages=[];let assess=false,repaired=false;
 const model=scripted(()=>assert.fail('No ordinary model'),({role,body,turn,result})=>{
  if(role&&turn===0)stages.push(body.context.stage);
  if(role==='planner'){result.plan.verification.checks[0].assertions=['one','two','three'];result.plan.verification.requiredPaths.push('qa.cjs');result.plan.verification.reviewRoles[0].requiredPaths.push('qa.cjs');}
  if(assess&&role==='adjudicator'&&body.context.stage==='source-fit')result.findings=[{requirementId:'R1',severity:'blocking',repair:'substantive',description:'The QA predicate rejects the legitimate first source-fit producer despite unchanged accepted completion requirements',evidence:['candidate:qa.cjs:1']}];
  if(assess&&role==='adjudicator'&&body.context.stage==='review-adjudication')result.decisions=(body.context.occurrences??[]).map(row=>({occurrenceId:row.id,disposition:'upheld',resolution:repaired?'repaired':'pending',reason:repaired?'Actual qa predicate accepts both legitimate first producers; original value checks and separate review pass':'Actual qa predicate still rejects source-fit and requires a substantive same-plan correction',witnesses:repaired?body.context.checks.filter(check=>check.status==='pass'&&check.candidate===body.context.candidateVersion).map(check=>check.id):['candidate:qa.cjs:1']}));
 });
 const before=await c.startConversationChange({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,expectedModelRevision:c.getConversationModelChoice(cid).revision,projectId:'P',request:'Export3 and accept a complete governed development journey without inventing role-specific completion conditions',model});assert.equal(before.reviewReady,true,JSON.stringify(before.blocked));
 const old=c.changeCore.development(before.workId),oldCandidates=c.store.all("SELECT * FROM change_versions WHERE work=? AND kind='candidate'",before.workId),start=stages.length;
 assert.equal((await promisify(execFile)(process.execPath,['-e','process.stdout.write(String(require(process.argv[1])("source-fit")))',path.join(c.changeCore.version(before.candidateVersion).artifact,'qa.cjs')])).stdout,'false');
 assess=true;await c.queueConversationInput({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,mode:'idle',text:'The accepted task is unchanged. Independently inspect the actual qa.cjs predicate against the allowed first source-fit role, retain the finding and repair that predicate under this same plan.'});
 const fit=await c.driveChange({workId:before.workId,model,maximumSteps:1});assert.equal(fit.planVersion,before.planVersion);assert.equal(fit.candidateVersion,before.candidateVersion);assert.ok(fit.occurrences.some(row=>row.data.finding.description.includes('QA predicate')));assert.equal(c.changeCore.development(before.workId).repairsConsumed,old.repairsConsumed);
 const ordered=fit.phase==='REPAIR_REQUIRED'?fit:await c.resolveChange({workId:before.workId,model});assert.equal(ordered.phase,'REPAIR_REQUIRED',JSON.stringify(ordered.blocked));assert.equal(ordered.planVersion,before.planVersion);
 const streamOriginal=model.definition.streamSimple,repairModel={...model,definition:{...model.definition,streamSimple(selected,context,options){const stream=createAssistantMessageEventStream();void(async()=>{const message=await streamOriginal.call(model.definition,selected,context,options).result();for(const part of message.content)if(part.type==='toolCall'&&part.name==='write'){part.arguments={path:'qa.cjs',content:fixed};repaired=true;}stream.push({type:'done',reason:message.stopReason,message});stream.end(message);})();return stream;}}};
 const changed=await c.repairChange({workId:before.workId,model:repairModel});assert.equal(changed.phase,'CANDIDATE_CAPTURED',JSON.stringify(changed.blocked));assert.notEqual(changed.candidateVersion,before.candidateVersion);assert.equal(changed.planVersion,before.planVersion);assert.equal(c.changeCore.development(before.workId).repairsConsumed,old.repairsConsumed+1);
 const checked=await c.checkChange({workId:before.workId});assert.equal(checked.phase,'CHECKED',JSON.stringify(checked.blocked));const reviewed=await c.reviewChange({workId:before.workId,model});assert.equal(reviewed.phase,'RESOLVING',JSON.stringify(reviewed.blocked));const after=await c.resolveChange({workId:before.workId,model});assert.equal(after.reviewReady,true,JSON.stringify(after.blocked));
 assert.equal(after.planVersion,before.planVersion);assert.equal(after.developmentAllowance.repairs.used,old.repairsConsumed+1);assert.equal(after.developmentAllowance.technicalReentries.used,old.reentries.length);assert.deepEqual(stages.slice(start),['source-fit','review-adjudication','substantive-repair','fresh-review','review-adjudication']);
 for(const row of oldCandidates)assert.deepEqual(c.store.one('SELECT * FROM change_versions WHERE id=?',row.id),row);assert.equal(await fs.readFile(path.join(c.changeCore.version(after.candidateVersion).artifact,'qa.cjs'),'utf8'),fixed);assert.equal((await promisify(execFile)(process.execPath,['-e','process.stdout.write(String(require(process.argv[1])("source-fit")))',path.join(c.changeCore.version(after.candidateVersion).artifact,'qa.cjs')])).stdout,'true');f.pass();
});
for(const impact of ['scope-change','explanation'])test('public criteria refresh then planning '+impact+' judgment accounts for the original produced candidate',{timeout:20000},async t=>{
 const f=await world(t,true,true),c=f.c,previousTmp=process.env.TMPDIR;process.env.TMPDIR=path.join(f.home,'artifacts');t.after(()=>{if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp;});
 const cid=c.createConversation({projectId:'P'}).conversationId,stages=[];let amended=false;
 const model=scripted(()=>assert.fail('No ordinary producer'),({role,body,turn,result})=>{
  if(role&&turn===0)stages.push(body.context.stage);
  if(role==='planner')result.plan.verification.checks[0].assertions=['one','two','three'];
  if(amended&&role==='implementer'&&turn===0){const live=c.changeCore.development(c.inspectConversation(cid).workId),run=c.store.one("SELECT data FROM runs WHERE work=? AND phase='RUNNING' ORDER BY rowid DESC LIMIT 1",c.inspectConversation(cid).workId),reservation=JSON.parse(run.data).developmentEpisode;assert.equal(live.repairsConsumed,impact==='scope-change'?1:0);assert.equal(live.current.kind,impact==='scope-change'?'repair':'development');assert.equal(reservation.episodeId,live.current.id);assert.equal(reservation.kind,live.current.kind);if(impact==='scope-change')assert.equal(live.current.startingCandidate,before.candidateVersion);}
  if(role==='adjudicator'&&body.context.criteriaRefresh){const {sourceId,fromContractsVersion,toContractsVersion}=body.context.criteriaRefresh;result.criteriaDecision={sourceId,fromContractsVersion,toContractsVersion,verdict:'adopt',reason:'Controlled independent adoption of the exact isolated owner-selected criteria'};}
  if(amended&&role==='adjudicator'&&body.context.stage==='planning-adjudication')for(const decision of result.inputDecisions)decision.impact=impact;
 });
 const before=await c.startConversationChange({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,expectedModelRevision:c.getConversationModelChoice(cid).revision,projectId:'P',request:'Consumer exports3 through a governed original task',model});
 assert.equal(before.reviewReady,true,JSON.stringify(before.blocked));assert.equal(before.developmentAllowance.repairs.used,0);
 const id=before.workId,old=c.changeCore.development(id),oldRows=Object.fromEntries(['role_launches','change_versions','check_runs'].map(table=>[table,c.store.all('SELECT * FROM '+table+' WHERE work=?',id)]));
 const design=path.join(f.payload,'DESIGN.md'),text=await fs.readFile(design,'utf8');await fs.writeFile(design,text.replace(/^(## D10\.[^\n]*\n)/mu,'$1\nOwned isolated criteria clarification requires fresh planning.\n'));
 const refresh=c.inspectChangeCriteriaRefresh(id);assert.equal(refresh.eligible,true);const refreshed=await c.refreshChangeCriteria({workId:id,expectedEpoch:before.epoch,expectedFingerprint:refresh.fingerprint,reason:'Owner explicitly adopts the installed selected definitions on the original work'});
 assert.equal(refreshed.planVersion,null);assert.equal(refreshed.candidateVersion,before.candidateVersion);assert.deepEqual(c.changeCore.development(id),old);
 amended=true;const index=stages.length;await c.queueConversationInput({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,mode:'idle',text:'Refactor the original consumer under the newly selected rules while retaining the value3 guarantee.'});
 let negatives=0;
 const core=c.changeCore,prepare=core.prepareInputDecisions;
 core.prepareInputDecisions=function(work,launch,protocol,...rest){
  if(amended&&impact==='scope-change'&&JSON.parse(c.store.one('SELECT data FROM role_launches WHERE id=?',launch).data).stage==='planning-adjudication'){
   const prior=structuredClone(core.development(work));
   for(const mutate of [value=>{value.inputDecisions=[];},value=>{value.inputDecisions[0].inputId='foreign';},value=>{value.inputDecisions[0].requirementIds=['foreign'];},value=>{value.inputDecisions[0].impact='ambiguous';}]){const changed=structuredClone(protocol);mutate(changed);assert.throws(()=>prepare.call(this,work,launch,changed,...rest));assert.deepEqual(core.development(work),prior);negatives++;}
   const rollback=Error('Rollback controlled source and episode guards');
   assert.throws(()=>c.store.tx(()=>{const apply=prepare.call(this,work,launch,protocol,...rest),held=core.h.sourceImpacts(work,true).find(input=>input.data.effectHold);c.store.run('UPDATE conversation_directions SET data=? WHERE conversation=? AND revision=?',JSON.stringify({...held.data,effectHold:false}),held.conversation,held.revision);assert.throws(apply,/Pending source tuple changed/);assert.deepEqual(core.development(work),prior);negatives++;throw rollback;}),error=>error===rollback);
   // Constructed negative episode states check only the apply guard. The
   // successful public journey below retains its actually produced episode.
   for(const producedCandidate of [null,'foreign-candidate'])assert.throws(()=>c.store.tx(()=>{const changed=structuredClone(prior);changed.current.producedCandidate=producedCandidate;core.saveDevelopment(work,changed);prepare.call(this,work,launch,protocol,...rest)();assert.equal(core.development(work).current.needsRepair,false);negatives++;throw rollback;}),error=>error===rollback);
   assert.throws(()=>c.store.tx(()=>{const changed=structuredClone(prior);changed.current.needsRepair=true;core.saveDevelopment(work,changed);prepare.call(this,work,launch,protocol,...rest)();assert.equal(core.development(work).repairsConsumed,prior.repairsConsumed);assert.equal(core.development(work).current.needsRepair,true);negatives++;throw rollback;}),error=>error===rollback);
  }
  return prepare.call(this,work,launch,protocol,...rest);
 };
 const after=await c.driveChange({workId:id,model:withAuthorValue(model,'1+2')});assert.equal(after.reviewReady,true,JSON.stringify(after.blocked));
 assert.notEqual(c.changeCore.version(after.candidateVersion).hash,c.changeCore.version(before.candidateVersion).hash,'The controlled refactor changes actual candidate bytes');
 assert.deepEqual(stages.slice(index),['planning','planning-challenge','planning-adjudication','implementation','fresh-review','review-adjudication']);
 assert.equal(after.developmentAllowance.repairs.used,impact==='scope-change'?1:0,'Only actually adopted new scope reserves a repair');if(impact==='scope-change')assert.notEqual(after.developmentAllowance.current.id,before.developmentAllowance.current.id);else assert.equal(after.developmentAllowance.current.id,before.developmentAllowance.current.id);assert.equal(negatives,impact==='scope-change'?8:0);
 assert.equal(after.developmentAllowance.development.used,1);assert.equal(after.developmentAllowance.technicalReentries.used,0);assert.equal(c.changeCore.development(id).origin,old.origin);assert.ok(after.execution.consumed>before.execution.consumed);
 assert.equal(c.inspectConversationInputCapacity(cid).historicalApplied,1,'Actual planning adoption resolves capacity without consuming its Native input');
 if(impact==='explanation'){
  const s=c.store,plan=JSON.parse(s.one('SELECT data FROM change_versions WHERE id=?',after.planVersion).data),judge=s.one('SELECT * FROM role_launches WHERE id=?',plan.decisionLaunch),jd=JSON.parse(judge.data),run=s.one('SELECT * FROM runs WHERE id=?',judge.run),output=s.one('SELECT * FROM role_outputs WHERE launch=?',judge.id);
  assert.ok(jd.proposalApproval,'Exercise actual bound planner approval');
  const faults=[
   ()=>s.run('DELETE FROM change_versions WHERE id=?',after.planVersion),
   ()=>s.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify({...jd,proposalApproval:{...jd.proposalApproval,plannerOutputHash:'0'.repeat(64)}}),judge.id),
   ()=>s.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify({...jd,plannerInputScope:{...jd.plannerInputScope,workId:'foreign'}}),judge.id),
   ()=>s.run('UPDATE role_launches SET epoch=? WHERE id=?',999,judge.id),
   ()=>s.run('UPDATE role_outputs SET data=? WHERE id=?',JSON.stringify({...JSON.parse(output.data),issues:['Corrupt usable evidence']}),output.id),
   ()=>s.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...JSON.parse(run.data),nativeCheckpoint:{...JSON.parse(run.data).nativeCheckpoint,sha256:'0'.repeat(64)}}),run.id),
  ];
  for(const mutate of faults){const rollback=Error('capacity negative rollback');assert.throws(()=>s.tx(()=>{mutate();assert.equal(c.inspectConversationInputCapacity(cid).historicalApplied,0);throw rollback;}),error=>error===rollback);assert.equal(c.inspectConversationInputCapacity(cid).historicalApplied,1);}
 }
 for(const[table,rows]of Object.entries(oldRows))for(const row of rows)assert.deepEqual(c.store.one('SELECT * FROM '+table+' WHERE id=?',row.id),row,'Original evidence must remain unchanged');f.pass();
});
test('applied historical owner inputs do not exhaust the original governed queue after cold reopen',{timeout:30000},async t=>{
 const f=await world(t,true),c=f.c,oldTmp=process.env.TMPDIR;process.env.TMPDIR=path.join(f.home,'artifacts');t.after(()=>{if(oldTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTmp;});
 const cid=c.createConversation({projectId:'P'}).conversationId,model=scripted(()=>assert.fail('No ordinary provider'),({role,result})=>{if(role==='planner')result.plan.verification.checks[0].assertions=['one','two','three'];});
 const before=await c.startConversationChange({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,expectedModelRevision:c.getConversationModelChoice(cid).revision,projectId:'P',request:'Consumer exports3 through this same original task',model});assert.equal(before.reviewReady,true,JSON.stringify(before.blocked));
 const receipts=[];for(let i=0;i<16;i++)receipts.push(await c.queueConversationInput({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,text:'Preserve the value3 requirement; retained owner clarification '+i,mode:'idle'}));
 const applied=await c.driveChange({workId:before.workId,model});assert.equal(applied.reviewReady,true,JSON.stringify(applied.blocked));
 const originalRows=c.store.all('SELECT * FROM conversation_inputs WHERE conversation=? ORDER BY rowid',cid);assert.equal(originalRows.filter(row=>row.state==='QUEUED').length,16);const spent=applied.execution.consumed;
 await c.close();const cold=await openController({installationHome:f.home,runtimeProfile});try{
  assert.deepEqual(cold.inspectConversationInputCapacity(cid),{conversationId:cid,queued:0,pending:0,historicalApplied:16,limit:1000,source:'default',diagnostic:null});
  assert.equal(cold.inspectConversationInputStatus(cid),undefined);assert.deepEqual(cold.inspectConversationInputs(cid),[]);
  const s=cold.store,first=receipts[0],direction=s.one('SELECT * FROM conversation_directions WHERE conversation=? AND revision=?',cid,first.directionRevision),decision=JSON.parse(direction.data).decision,launch=s.one('SELECT * FROM role_launches WHERE id=?',decision.launch),run=s.one('SELECT * FROM runs WHERE id=?',launch.run),output=s.one('SELECT * FROM role_outputs WHERE launch=?',launch.id);
  const changeData=(table,id,mutate)=>{const row=s.one('SELECT * FROM '+table+' WHERE id=?',id),data=JSON.parse(row.data);mutate(data);s.run('UPDATE '+table+' SET data=? WHERE id=?',JSON.stringify(data),id);};
  const duplicateDirection=()=>s.run(`INSERT INTO conversation_directions
   SELECT ?,MAX(revision)+1,?,? FROM conversation_directions WHERE conversation=?`,cid,first.sourceId,direction.data,cid);
  const changes=[
   duplicateDirection,
   ()=>s.run('UPDATE sources SET raw=? WHERE id=?','Forged owner text',first.sourceId),
   ()=>s.run('UPDATE conversation_inputs SET text=? WHERE id=?','Forged input text',first.inputId),
   ()=>s.run('UPDATE conversation_inputs SET work=? WHERE id=?',null,first.inputId),
   ()=>s.run('UPDATE conversation_directions SET data=? WHERE conversation=? AND revision=?',JSON.stringify({...JSON.parse(direction.data),affectedAssignmentId:'foreign'}),cid,direction.revision),
   ()=>s.run('UPDATE conversation_directions SET data=? WHERE conversation=? AND revision=?',JSON.stringify({...JSON.parse(direction.data),effectHold:true}),cid,direction.revision),
   ()=>s.run('UPDATE conversation_directions SET data=? WHERE conversation=? AND revision=?',JSON.stringify({...JSON.parse(direction.data),decision:{...decision,reason:'Forged decision'}}),cid,direction.revision),
   ()=>s.run("UPDATE role_launches SET status='UNUSABLE' WHERE id=?",launch.id),
   ()=>s.run("UPDATE role_outputs SET status='unusable' WHERE id=?",output.id),
   ()=>s.run('UPDATE role_outputs SET raw=? WHERE id=?','{}',output.id),
   ()=>changeData('runs',run.id,data=>{data.cleanup='unknown';}),
   ()=>changeData('runs',run.id,data=>{data.nativeCheckpoint.sha256='0'.repeat(64);}),
   ()=>changeData('role_launches',launch.id,data=>{data.stage='unknown';}),
  ];
  for(const mutate of changes){const marker=Error('rollback');assert.throws(()=>s.tx(()=>{mutate();assert.ok(cold.inspectConversationInputCapacity(cid).queued>=1,'Changed/unavailable proof remains pending');throw marker;}),error=>error===marker);assert.equal(cold.inspectConversationInputCapacity(cid).historicalApplied,16);}
  const history=JSON.parse(run.data).historyRef,native=await fs.readFile(history);
  try {
   await fs.writeFile(history,Buffer.from('x'.repeat(native.length)));
   assert.equal(cold.inspectConversationInputCapacity(cid).historicalApplied,0,'Mutated Native bytes cannot inherit cached classification');
   assert.equal(cold.inspectGoalCreation(cid).hold?.kind,'inputs');
  } finally { await fs.writeFile(history,native); }
  assert.equal(cold.inspectConversationInputCapacity(cid).historicalApplied,16);
  assert.equal(cold.inspectGoalCreation(cid).hold,null);
  const goal=cold.createGoal({conversationId:cid,endpoint:'response',objective:'Explain the reviewed change.',criteria:['Identify the original check.']});
  assert.deepEqual(cold.pendingGoalInput(goal.goalId),[]);
  const control={goalId:goal.goalId,expectedRevision:goal.revision};
  assert.throws(()=>cold.startGoal({...control,reconcileInputId:first.inputId,model}),/no longer pending/);
  await cold.pauseGoal({...control,cancel:true,reason:'Keep the original work for independent follow-up.'});
  const ledger=()=>JSON.stringify(['conversation_inputs','conversation_directions','sources','conversation_views','runs','budgets'].map(table=>s.all('SELECT * FROM '+table+' ORDER BY rowid'))),priorLedger=ledger();
  for (const change of [duplicateDirection,()=>s.run('UPDATE sources SET raw=? WHERE id=?','Concurrent source drift',first.sourceId)])
   assert.throws(()=>cold.interactions.enqueue({conversationId:cid,expectedGeneration:cold.inspectConversation(cid).generation,text:'Stale prepared capacity must refuse',mode:'idle'},undefined,change),/capacity changed/);
  assert.equal(ledger(),priorLedger,'Actual enqueue transaction rolls back concurrent proof drift and adds no input/source/draft/usage');
  const receipt=await cold.queueConversationInput({conversationId:cid,expectedGeneration:cold.inspectConversation(cid).generation,text:'A new owner request after sixteen actual independently applied directions',mode:'idle'});assert.ok(receipt.inputId);
  for(const row of originalRows)assert.deepEqual(cold.store.one('SELECT * FROM conversation_inputs WHERE id=?',row.id),row);
  assert.equal(cold.inspectChange(before.workId).execution.consumed,spent);
  assert.equal(cold.inspectConversationInputStatus(cid).count,1);assert.equal(cold.inspectConversationInputs(cid).length,1);
  const model2=scripted(()=>assert.fail('No ordinary provider'),({role,body,result})=>{if(role==='planner')result.plan.verification.checks[0].assertions=['one','two','three'];if(body.context.stage==='source-fit')for(const item of result.inputDecisions)item.impact='scope-change';});
  const advanced=await cold.driveChange({workId:before.workId,model:withAuthorValue(model2,'1+2')});assert.equal(advanced.reviewReady,true,JSON.stringify(advanced.blocked));assert.notEqual(advanced.candidateVersion,before.candidateVersion);assert.ok(advanced.execution.consumed>spent);
 }finally{await cold.close();}f.pass();
});
test('source capture alone consumes technical execution but no owner episode; explicit policy remains model-free and preserves history',async t=>{
 const f=await world(t),begun=await f.c.beginChange({projectId:'P',request:'One whole development episode',executionLimit:17});
 assert.equal(begun.developmentAllowance.development.used,0);assert.equal(begun.developmentAllowance.current,null);assert.equal(begun.execution.consumed,1);assert.equal(begun.resolution.limit,17);
 const before=f.c.store.all('SELECT * FROM budgets ORDER BY kind'),inspect=f.c.inspectChangeDevelopmentAllowance(begun.workId);assert.equal(inspect.canConfigure,true);
 const changed=f.c.configureChangeDevelopmentAllowance({workId:begun.workId,expectedFingerprint:inspect.fingerprint,reason:'Owner chooses two base repairs and no conditional slot',policy:{...defaultDevelopmentPolicy,conditionalRepairs:0}});
 assert.equal(changed.developmentAllowance.development.used,0);assert.equal(changed.developmentAllowance.repairs.conditionalLimit,0);assert.deepEqual(f.c.store.all('SELECT * FROM budgets ORDER BY kind'),before);
 assert.throws(()=>f.c.configureChangeDevelopmentAllowance({workId:begun.workId,expectedFingerprint:inspect.fingerprint,reason:'Stale form must not save',policy:{...defaultDevelopmentPolicy}}),/changed/);
 const current=f.c.inspectChangeDevelopmentAllowance(begun.workId);assert.equal(current.allowance.cost,'unavailable');assert.equal(current.allowance.activeTimeMs,null);assert.equal(current.allowance.providerRequests,null);assert.equal(current.allowance.modelDiagnosis,'disabled');
 await f.c.close();const cold=await openController({installationHome:f.home},{managementOnly:true});try{const review=cold.inspectChangeDevelopmentAllowance(begun.workId);assert.equal(review.canConfigure,true);cold.configureChangeDevelopmentAllowance({workId:begun.workId,expectedFingerprint:review.fingerprint,reason:'Explicit owner changes finite cap, never dispatches',policy:{...defaultDevelopmentPolicy,baseRepairs:3}});assert.equal(cold.store.one('SELECT COUNT(*) AS n FROM role_launches').n,0);}finally{await cold.close();}f.pass();
});
test('episode state preserves a failed unproduced attempt and finite technical reentries across recovery',()=>{
 let state=initialDevelopmentState('original-owner-policy',{...defaultDevelopmentPolicy,baseRepairs:2,technicalReentries:2});
 state=reserveDevelopmentEpisode(state,{runId:'P',episodeId:'episode',candidate:null});assert.equal(state.developmentConsumed,1);
 const id=state.current.id;state=reserveDevelopmentEpisode(state,{runId:'retry1',episodeId:'ignored',candidate:null,technicalCheckpoint:'a'.repeat(64)});assert.equal(state.current.id,id);assert.equal(state.repairsConsumed,0);
 assert.throws(()=>reserveDevelopmentEpisode(state,{runId:'same-checkpoint',episodeId:'ignored',candidate:null,technicalCheckpoint:'a'.repeat(64)}),/one qualified/);
 state=reserveDevelopmentEpisode(state,{runId:'retry2',episodeId:'ignored',candidate:null,technicalCheckpoint:'b'.repeat(64)});
 assert.throws(()=>reserveDevelopmentEpisode(state,{runId:'third',episodeId:'ignored',candidate:null,technicalCheckpoint:'c'.repeat(64)}),/ceiling/);assert.equal(state.developmentConsumed,1);
 const repairPending={...state,policy:{...state.policy,baseRepairs:0,conditionalRepairs:0},
  current:{...state.current,producedCandidate:'failed-candidate',needsRepair:true}};
 const readProgress=()=>assert.fail('An exhausted ceiling cannot admit a progress lookup');
 for(const [technicalCheckpoint,reason] of [
  ['a'.repeat(64),'This original failure already used its one qualified technical reentry'],
  ['c'.repeat(64),'Development technical reentry ceiling exhausted'],
  [undefined,'Development repair episode ceiling exhausted'],
 ]){
  assert.equal(evaluateDevelopmentAdmission(repairPending,{technicalCheckpoint,readProgress}).hold,reason);
  assert.throws(()=>reserveDevelopmentEpisode(repairPending,{runId:'third',episodeId:'new',candidate:'failed-candidate',technicalCheckpoint},readProgress),
   error=>error.message===reason);
 }
});
test('prospective owner policy keeps controlled legacy31/10 literal and cannot downgrade a selected new policy to legacy',async t=>{
 const f=await world(t),begun=await f.c.beginChange({projectId:'P',request:'Controlled historical work keeps exact old role accounting'}),id=begun.workId,s=f.c.store;
 // Deliberately constructed pre-policy records, not a claim that ten real
 // executions occurred in this fixture. Actual historical YTF is untouched.
 const selected=JSON.parse(s.one('SELECT data FROM change_state WHERE work=?',id).data),owner=JSON.parse(s.one('SELECT data FROM works WHERE id=?',id).data),policySource=owner.developmentAllowanceSource;
 delete selected.developmentAllowance;delete owner.developmentAllowanceSource;s.run('UPDATE change_state SET data=? WHERE work=?',JSON.stringify(selected),id);s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify(owner),id);s.run('DELETE FROM sources WHERE id=?',policySource);s.run("UPDATE budgets SET lim=31,consumed=10 WHERE lineage=? AND kind='resolution'",id);
 const legacy=f.c.inspectChange(id);assert.equal(legacy.developmentAllowance.format,'legacy-role-allowance');assert.deepEqual({...legacy.resolution},{limit:31,consumed:10,reserved:0});
 const review=f.c.inspectChangeDevelopmentAllowance(id),adopted=f.c.configureChangeDevelopmentAllowance({workId:id,expectedFingerprint:review.fingerprint,reason:'Explicit prospective episode policy; old role units are not cycles',policy:{...defaultDevelopmentPolicy}});assert.equal(adopted.developmentAllowance.development.used,0);assert.deepEqual(adopted.resolution,legacy.resolution);
 const change=s.one('SELECT data FROM change_state WHERE work=?',id),work=s.one('SELECT data FROM works WHERE id=?',id),before=s.all('SELECT * FROM runs WHERE work=?',id);
 const hidden=JSON.parse(change.data),lost=JSON.parse(work.data);delete hidden.developmentAllowance;delete lost.developmentAllowanceSource;s.run('UPDATE change_state SET data=? WHERE work=?',JSON.stringify(hidden),id);s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify(lost),id);
 const held=f.c.inspectChangeDevelopmentAllowance(id);assert.equal(held.canConfigure,false);assert.equal(held.allowance.status,'unavailable');assert.equal(held.allowance.format,'development-episodes-v1');assert.deepEqual(s.all('SELECT * FROM runs WHERE work=?',id),before);
 s.run('UPDATE change_state SET data=? WHERE work=?',change.data,id);s.run('UPDATE works SET data=? WHERE id=?',work.data,id);assert.equal(f.c.inspectChange(id).developmentAllowance.development.used,0);f.pass();
});
test('policy diagnosis preserves original interrupted run and role cleanup uncertainty as one fact',async t=>{
 const f=await world(t),begun=await f.c.beginChange({projectId:'P',request:'Controlled host cutoff before reviewer allocation'}),id=begun.workId,s=f.c.store,run=randomUUID(),launch=randomUUID(),core=f.c.changeCore;
 const selected=f.c.inspectChangeDevelopmentAllowance(id);
 f.c.configureChangeDevelopmentAllowance({workId:id,expectedFingerprint:selected.fingerprint,reason:'Controlled fixture leaves capacity for two distinct reentries',policy:{...selected.policy,technicalReentries:2}});
 const current=core.row(id),state=reserveDevelopmentEpisode(current.data.developmentAllowance,{runId:run,episodeId:randomUUID(),candidate:null}),owner=s.one('SELECT * FROM works WHERE id=?',id);
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,id,owner.epoch,owner.generation,'INTERRUPTED',f.source,'consumed',JSON.stringify({kind:'governed-role',role:'reviewer',launchId:launch,cleanup:'not-allocated',recoveredAt:Date.now(),error:'Controlled host cutoff before native allocation',developmentEpisode:{version:1,policySource:state.source,policyOrigin:state.origin,policyHash:hash(state.policy),episodeId:state.current.id,kind:state.current.kind,ordinal:state.current.ordinal}}));
 const roleData={stage:'fresh-review',inputVersions:{contracts:current.data.contractsVersion,base:current.base,candidate:null,plan:null,verification:null,requirements:null}};
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',launch,id,run,'reviewer',owner.epoch,'INTERRUPTED','consumed',JSON.stringify(roleData));s.run('UPDATE change_state SET data=?,phase=? WHERE work=?',JSON.stringify({...current.data,developmentAllowance:state}),'REVIEWING',id);s.run("UPDATE works SET state='INTERRUPTED' WHERE id=?",id);s.run('UPDATE budgets SET consumed=consumed+1 WHERE lineage=?',id);
 const unknown=f.c.inspectChangeDevelopmentAllowance(id).allowance;assert.equal(unknown.diagnosis.runId,run);assert.equal(unknown.diagnosis.cleanup,null,'Known unallocated run cannot fabricate missing original role cleanup');assert.equal(unknown.diagnosis.failureKind,'producer');
 for(const cleanup of [null,false,'quarantined']){s.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify({...roleData,cleanup}),launch);assert.equal(f.c.inspectChangeDevelopmentAllowance(id).allowance.diagnosis.cleanup,null);}
 s.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify({...roleData,cleanup:'not-allocated'}),launch);assert.equal(f.c.inspectChangeDevelopmentAllowance(id).allowance.diagnosis.cleanup,'not-allocated');assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM role_outputs WHERE launch=?',launch).n,0);
 const checkpoint=hash({work:id,runId:run,launchId:launch,checkId:null});
 const retained=core.row(id).data;
 const alreadyUsed={...state,reentries:[{checkpoint,run:'controlled-prior-reentry'}]};
 s.run('UPDATE change_state SET data=? WHERE work=?',JSON.stringify({...retained,developmentAllowance:alreadyUsed}),id);
 const held=f.c.inspectChangeDevelopmentAllowance(id).allowance;
 assert.deepEqual(held.technicalReentries,{used:1,limit:2});
 assert.equal(held.status,'stopped');
 assert.equal(held.hold,'This original failure already used its one qualified technical reentry');
 assert.equal(held.diagnosis.runId,run);
 f.pass();
});
test('normal public workflow completes one development episode without repair or extra owner prompt',{timeout:20000},async t=>{
 const f=await world(t,true),previousTmp=process.env.TMPDIR;process.env.TMPDIR=path.join(f.home,'artifacts');t.after(()=>{if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp;});
 const begun=await f.c.beginChange({projectId:'P',request:'Export3 through one complete governed development episode',executionLimit:16}),roles=[];
 const model=scripted(()=>assert.fail('No ordinary producer'),({role,turn,result})=>{if(turn===0){
  roles.push(role);const live=f.c.inspectChangeDevelopmentAllowance(begun.workId);
  assert.equal(live.allowance.activity,'owned-operation');assert.equal(live.busy,true);assert.equal(live.canConfigure,false);
  assert.equal(live.allowance.hold,null,'An owned healthy producer must not acquire a stale-owner settlement hold');
  assert.throws(()=>f.c.configureChangeDevelopmentAllowance({workId:begun.workId,expectedFingerprint:live.fingerprint,reason:'Live policy mutation must remain held',policy:{...live.policy,baseRepairs:3}}),/settled|changed/);
 }if(role==='planner')result.plan.verification.checks[0].assertions=['one','two','three'];});
 const ready=await f.c.driveChange({workId:begun.workId,model});assert.equal(ready.reviewReady,true,JSON.stringify(ready.blocked));
 assert.equal(ready.developmentAllowance.development.used,1);assert.equal(ready.developmentAllowance.development.limit,1);assert.equal(ready.developmentAllowance.repairs.used,0);assert.equal(ready.developmentAllowance.technicalReentries.used,0);
 assert.deepEqual(roles,['planner','challenger','adjudicator','implementer','reviewer','adjudicator']);assert.equal(ready.resolution.consumed,4);assert.equal(ready.developmentAllowance.candidateVersion,ready.candidateVersion);
 assert.ok(f.c.inspectChangeResult(begun.workId).checks.entries.some(check=>check.passed));
 // Controlled persisted-state negative after an actual completed workflow.
 // This does not claim that a public API dispatched into delivered work.
 const run=randomUUID(),owner=f.c.store.one('SELECT * FROM works WHERE id=?',begun.workId);
 f.c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,begun.workId,owner.epoch,owner.generation,'CREATED',f.source,'reserved',JSON.stringify({kind:'governed-role',role:'planner',cleanup:null}));
 f.c.store.run("UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind='execution'",owner.lineage);
 const tables=['works','sources','change_state','change_versions','runs','budgets','check_runs'],before=JSON.stringify(tables.map(table=>f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));
 const uncertain=f.c.inspectChange(begun.workId);
 assert.equal(uncertain.state,'DELIVERED');assert.equal(uncertain.recordedPhase,'REVIEW_READY');assert.equal(uncertain.phase,'BLOCKED');
 assert.equal(uncertain.developmentAllowance.activity,'unconfirmed');assert.equal(uncertain.reviewReady,false);
 assert.equal(uncertain.candidateVersion,ready.candidateVersion);
 assert.equal(JSON.stringify(tables.map(table=>f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid'))),before,'Readiness assessment must preserve literal ready history and the original candidate');
 f.pass();
});
test('public exhausted conditional allowance stops before another producer when no comparable progress exists',{timeout:20000},async t=>{
 const f=await world(t,true),previousTmp=process.env.TMPDIR;process.env.TMPDIR=path.join(f.home,'artifacts');t.after(()=>{if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp;});
 const begun=await f.c.beginChange({projectId:'P',request:'Retain failed candidate and stop without invented progress',executionLimit:20}),id=begun.workId,review=f.c.inspectChangeDevelopmentAllowance(id);
 f.c.configureChangeDevelopmentAllowance({workId:id,expectedFingerprint:review.fingerprint,reason:'Controlled owner allows no base repair and only a genuine progress-conditioned slot',policy:{...review.policy,baseRepairs:0}});
 let authorTurns=0;const model=withAuthorValue(scripted(()=>assert.fail('No ordinary producer'),({role,turn,result})=>{if(role==='planner')result.plan.verification.checks[0].assertions=['one','two','three'];if(role==='implementer'&&turn===0)authorTurns++;}),0);
 const stopped=await f.c.driveChange({workId:id,model});assert.equal(stopped.reviewReady,false);assert.equal(stopped.developmentAllowance.status,'stopped');assert.match(stopped.developmentAllowance.hold,/requires new authenticated check improvement/);assert.equal(stopped.developmentAllowance.development.used,1);assert.equal(stopped.developmentAllowance.repairs.used,0);assert.equal(authorTurns,1);assert.ok(stopped.developmentAllowance.candidateVersion);assert.equal(stopped.developmentAllowance.diagnosis.failureKind,'candidate-check');
 const counts=()=>Object.fromEntries(['runs','role_launches','check_runs','budgets'].map(table=>[table,f.c.store.all('SELECT * FROM '+table+' WHERE '+(table==='budgets'?'lineage':'work')+'=? ORDER BY rowid',id)]));const before=counts();
 const again=await f.c.driveChange({workId:id,model});assert.equal(again.developmentAllowance.status,'stopped');assert.deepEqual(counts(),before,'A second explicit call cannot blindly dispatch or grant its own allowance');assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM role_launches WHERE work=? AND role='repairer'",id).n,0);f.pass();
});
test('public Goal continues final adjudication scope change through original planning and charges one new repair', {timeout:25000},async t=>{
 const f=await world(t,true),c=f.c,previousTmp=process.env.TMPDIR;process.env.TMPDIR=path.join(f.home,'artifacts');t.after(()=>{if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp;});
 const parent=c.createConversation().conversationId,goal=c.createGoal({endpoint:'response',conversationId:parent,objective:'Develop and inspect the original consumer through a governed Goal',criteria:['Original task reaches checked independent review after an authorized scope amendment'],turnLimit:8});
 const core=c.changeCore,rebuild=core.selectedReviewEvidence;let fail=true,amend=false,checkpoint,initialNotified=false,readyNotified=false;const stages=[],reentries=[];
 const prepare=core.prepareInputDecisions;let checkpointNegatives=0;
 core.prepareInputDecisions=function(work,launch,protocol,...rest){
  if(amend&&JSON.parse(c.store.one('SELECT data FROM role_launches WHERE id=?',launch).data).stage==='review-adjudication'&&protocol.inputDecisions?.some(value=>value.impact==='scope-change')){
   const state=core.development(work),before=JSON.stringify(state),ownerDecision=protocol.inputDecisions.find(value=>value.impact==='scope-change'),agentDecision=protocol.inputDecisions.find(value=>value!==ownerDecision);assert.ok(agentDecision);
   for(const mutate of [
    value=>{value.inputDecisions=[ownerDecision];},
    value=>{value.inputDecisions=[ownerDecision,{...agentDecision,impact:'ambiguous'}];},
    value=>{value.inputDecisions=[ownerDecision,{...agentDecision,impact:'scope-change'}];},
    value=>{value.inputDecisions=[ownerDecision,{...agentDecision,requirementIds:['foreign-requirement']}];},
    value=>{value.inputDecisions=[ownerDecision,ownerDecision];},
    value=>{value.inputDecisions=[ownerDecision,{...agentDecision,inputId:'foreign-input'}];},
   ]){
    const changed=structuredClone(protocol);mutate(changed);
    assert.throws(()=>prepare.call(this,work,launch,changed,...rest),error=>typeof error.assertCurrent!=='function','Invalid later row must not become a planning checkpoint');checkpointNegatives++;assert.equal(JSON.stringify(core.development(work)),before);
   }
   let signal;try{prepare.call(this,work,launch,protocol,...rest);}catch(error){signal=error;}assert.equal(typeof signal?.assertCurrent,'function');signal.assertCurrent();
   const producer=c.store.one('SELECT * FROM role_launches WHERE id=?',launch),run=c.store.one('SELECT * FROM runs WHERE id=?',producer.run),output=c.store.one("SELECT * FROM role_outputs WHERE launch=? AND status='usable'",launch);
   const mutations=[
    ()=>c.store.run('UPDATE change_state SET candidate=base WHERE work=?',work),
    ()=>c.store.run('UPDATE change_state SET plan=NULL WHERE work=?',work),
    ()=>c.store.run('UPDATE change_state SET data=? WHERE work=?',JSON.stringify({...core.row(work).data,requirementVersion:'foreign-requirements'}),work),
    ()=>c.store.run('UPDATE change_state SET data=? WHERE work=?',JSON.stringify({...core.row(work).data,selection:{}}),work),
    ()=>c.store.run('UPDATE works SET generation=generation+1 WHERE id=?',work),
    ()=>c.store.run("UPDATE role_launches SET status='UNUSABLE' WHERE id=?",launch),
    ()=>c.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...JSON.parse(run.data),historyRef:'/missing-original-history'}),run.id),
    ()=>c.store.run("UPDATE role_outputs SET status='unusable' WHERE id=?",output.id),
    ()=>{const held=core.h.sourceImpacts(work,true).filter(input=>input.data.effectHold).at(-1);c.store.run('UPDATE conversation_directions SET data=? WHERE conversation=? AND revision=?',JSON.stringify({...held.data,effectHold:false}),held.conversation,held.revision);},
   ];
   for(const mutate of mutations){const rollback=Error('rollback controlled checkpoint drift');assert.throws(()=>c.store.tx(()=>{mutate();assert.throws(()=>signal.assertCurrent());checkpointNegatives++;throw rollback;}),error=>error===rollback);assert.equal(JSON.stringify(core.development(work)),before);}
  }
  return prepare.call(this,work,launch,protocol,...rest);
 };
 core.selectedReviewEvidence=async function(work,context){if(fail&&context.stage==='review-adjudication'){fail=false;throw Error('Deliberate J preparation failure after actual usable R');}return rebuild.call(this,work,context);};
 const response=(context,name)=>{const index=context.messages.findLastIndex(message=>message.role==='user'),reply=context.messages.slice(index+1).findLast(message=>message.role==='toolResult'&&message.toolName===name);return reply&&!reply.isError?JSON.parse(reply.content.filter(part=>part.type==='text').map(part=>part.text).join('')):undefined;};
 const model=scripted(context=>{
  if(response(context,'goal_progress'))return{text:'The original stopped or review-ready outcome and its supported next action were reported.'};
  const task=c.store.one('SELECT * FROM conversation_assignments WHERE source_conversation=? ORDER BY rowid DESC LIMIT 1',parent);
  if(!task)return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',resultDependency:true,instructions:'Consumer exports3 on this original task'}}};
  if(response(context,'conversation_assign'))return{tool:{name:'conversation_wait',arguments:{resultHandles:[task.id]}}};
  if(task.state==='COMPLETE'){
   assert.ok(amend);readyNotified=true;
   return{tool:{name:'goal_progress',arguments:{disposition:'need-owner',plan:'Original candidate is checked and independently reviewed',nextAction:'Inspect original candidate before applying it',reason:'The original development task reached review readiness',resultIds:[JSON.parse(task.data).resultId]}}};
  }
  if(task.state!=='UNAVAILABLE')return{tool:{name:'conversation_wait',arguments:{resultHandles:[task.id]}}};
  if(!amend){initialNotified=true;return{tool:{name:'goal_progress',arguments:{disposition:'need-owner',plan:'Retain original candidate and usable R',nextAction:'Inspect the stopped original J preparation',reason:'Execution stopped at deliberate J preparation failure',resultIds:[JSON.parse(task.data).resultId]}}};}
  const status=response(context,'conversation_status');if(!status)return{tool:{name:'conversation_status',arguments:{conversationId:task.target}}};
  const original=status.assignments.find(value=>value.assignmentId===task.id),route=original?.reentry;assert.equal(route?.tool,'conversation_assign',JSON.stringify(original));
  const live=c.inspectChange(task.work),resume=core.row(task.work).data.resumeStage;
  if(reentries.length){assert.equal(resume,'plan');
   assert.ok(live.blocked.some(reason=>/source scope change.*fresh planning/.test(reason)));assert.ok(live.blocked.every(reason=>!reason.includes('planChange')),'Actual C193 must not advertise an internal method');assert.equal(live.recordedBlocked,undefined,'New diagnostic needs no legacy migration');
   for(const[command,details]of [['change resume',false],['change resume',true],['change inspect',false]]){const rendered=changeCommandResult(command,live,details,f.home);assert.deepEqual(rendered.blocked,live.blocked);assert.ok(!rendered.nextAction.includes('planChange'));}
   checkpoint={resultId:JSON.parse(task.data).resultId,phase:live.phase,candidate:live.candidateVersion,held:core.h.sourceImpacts(task.work,true).filter(input=>input.data.effectHold).map(input=>input.input_id)};assert.ok(checkpoint.held.length>=2);}
  const {tool,nextAction,...operands}=route;reentries.push({resultId:JSON.parse(task.data).resultId,resume});assert.ok(reentries.length<=2,'Only initial resolve and distinct C193 planning continuation are authorized');
  return{tool:{name:tool,arguments:{...operands,resultDependency:true,instructions:reentries.length===1?'Continue the changed owner target on this ORIGINAL task. Preserve original candidate and all consumed usage.':'Fresh planning on the same ORIGINAL task after the distinct current J scope-change judgment; preserve every earlier failure and held direction.'}}};
 },({role,body,turn,result})=>{if(role&&turn===0)stages.push(body.context.stage);if(role==='planner')result.plan.verification.checks[0].assertions=['one','two',amend?'four':'three'];});
 c.startGoal({goalId:goal.goalId,expectedRevision:goal.revision,model});const stopped=await c.waitGoal(goal.goalId);assert.equal(stopped.state,'WAITING_INPUT',stopped.reason);assert.equal(initialNotified,true,'Stopped child is explained without another owner question');
 const task=c.store.one('SELECT * FROM conversation_assignments WHERE source_conversation=?',parent),before=c.inspectChange(task.work),rows=Object.fromEntries(['role_launches','role_outputs','change_versions','check_runs'].map(table=>[table,c.store.all('SELECT * FROM '+table+' WHERE '+(table==='role_outputs'?'launch IN (SELECT id FROM role_launches WHERE work=?)':'work=?'),task.work)]));
 assert.equal(core.row(task.work).data.resumeStage,'resolve');assert.equal(before.reviewReady,false);assert.equal(before.developmentAllowance.repairs.used,0);const priorPolicy=structuredClone(core.development(task.work)),priorEpisode=before.developmentAllowance.current.id,priorStages=stages.length;
 amend=true;await c.queueConversationInput({conversationId:task.target,expectedGeneration:c.inspectConversation(task.target).generation,mode:'idle',text:'Consumer exports value4; this explicit owner target supersedes value3 on the original task.'});
 const owner=await c.queueConversationInput({conversationId:parent,expectedGeneration:c.inspectConversation(parent).generation,mode:'idle',text:'Continue this same Goal and original task under the amended owner target; diagnose the published checkpoint and use its supported planning route.'});
 const active=c.inspectGoal(goal.goalId);c.startGoal({goalId:goal.goalId,expectedRevision:active.revision,reconcileInputId:owner.inputId,model});const done=await c.waitGoal(goal.goalId),after=c.inspectChange(task.work);
 assert.equal(done.state,'WAITING_INPUT',JSON.stringify({reason:done.reason,stages,reentries,blocked:after.blocked}));assert.equal(after.reviewReady,true,JSON.stringify(after.blocked));assert.equal(readyNotified,true);assert.equal(reentries.length,2);assert.ok(checkpoint);assert.notEqual(checkpoint.resultId,reentries[0].resultId);assert.equal(checkpoint.candidate,before.candidateVersion);
 assert.equal(after.developmentAllowance.repairs.used,1,'A real changed-candidate planning/implementation cycle must consume one repair');assert.notEqual(after.developmentAllowance.current.id,priorEpisode);assert.equal(after.developmentAllowance.development.used,1);assert.equal(after.developmentAllowance.technicalReentries.used,before.developmentAllowance.technicalReentries.used);
 assert.equal(checkpointNegatives,15);
 assert.deepEqual(stages.slice(priorStages),['review-adjudication','planning','planning-challenge','planning-adjudication','implementation','fresh-review','review-adjudication']);
 for(const[table,entries]of Object.entries(rows))for(const entry of entries)assert.deepEqual(c.store.one('SELECT * FROM '+table+' WHERE id=?',entry.id),entry,'Original evidence changed: '+table+'/'+entry.id);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_assignments WHERE source_conversation=?',parent).n,1);assert.ok(after.execution.consumed>before.execution.consumed);assert.equal(core.h.sourceImpacts(task.work,true).filter(input=>input.data.effectHold).length,0);
 const proof={controlled:true,liveProvider:false,home:f.home,goalId:goal.goalId,assignmentId:task.id,workId:task.work,checkpoint,reentries,checkpointNegatives,before:priorPolicy,after:core.development(task.work),priorCandidate:before.candidateVersion,priorPlan:before.planVersion,repairsBefore:before.developmentAllowance.repairs.used,repairsAfter:after.developmentAllowance.repairs.used,parentNotified:true};
 if(process.env.GITJIG_RETAIN_C193_PROOF==='1'){keep=true;await fs.writeFile(path.join(f.home,'C193-public-journey.json'),JSON.stringify(proof));t.diagnostic('Retained C193 public Goal journey '+path.join(f.home,'C193-public-journey.json'));}
 t.diagnostic(JSON.stringify({controlled:true,liveProvider:false,goalId:goal.goalId,assignmentId:task.id,workId:task.work,checkpointNegatives,repairsBefore:before.developmentAllowance.repairs.used,repairsAfter:after.developmentAllowance.repairs.used,parentNotified:true}));f.pass();
});
test('actual split public workflow admits one development, two repairs and one genuine check-improvement repair then checks/reviews current candidate', {timeout:30000},async t=>{
 const f=await world(t,true),previousTmp=process.env.TMPDIR;process.env.TMPDIR=path.join(f.home,'artifacts');t.after(()=>{if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp;});
 const begun=await f.c.beginChange({projectId:'P',request:'Export3 with actual current checks and independent review',executionLimit:40}),id=begun.workId;
 const selected=f.c.inspectChangeDevelopmentAllowance(id);f.c.configureChangeDevelopmentAllowance({workId:id,expectedFingerprint:selected.fingerprint,reason:'This controlled exhaustion test deliberately selects the original small owner policy',policy:{...selected.policy,baseRepairs:2,technicalReentries:2}});
 let authored=0,conditional=0;const roles=[];
 const base=scripted(()=>assert.fail('No ordinary producer'),({role,body,result})=>{roles.push(role);if(role==='planner')result.plan.verification.checks[0].assertions=['one','two','three'];if(role==='implementer'||role==='repairer')assert.ok(body.context.developmentAllowanceInput);});
 const original=base.definition.streamSimple;
 const model={...base,definition:{...base.definition,streamSimple(selected,context,options){const stream=createAssistantMessageEventStream();void(async()=>{try{const message=await original.call(base.definition,selected,context,options).result();const write=message.content.find(part=>part.type==='toolCall'&&part.name==='write');if(write){const value=authored===3?2:authored>=4?3:authored;authored++;write.arguments.content='module.exports='+value+';\n';}stream.push({type:'done',reason:message.stopReason,message});stream.end(message);}catch(error){stream.push({type:'error',reason:'error',error});stream.end(error);}})();return stream;}}};
 const prefix=await f.c.driveChange({workId:id,model,maximumSteps:1});assert.equal(prefix.phase,'PLAN_READY');assert.equal(prefix.developmentAllowance.development.used,1);assert.equal(prefix.developmentAllowance.repairs.used,0);const firstEpisode=prefix.developmentAllowance.current.id;
 const core=f.c.changeCore,reserve=core.reserve.bind(core);let negativeCount=0;
 core.reserve=function(...args){const [work,role]=args,state=core.development(work);if(role&&state.current?.needsRepair&&state.repairsConsumed===2){conditional++;const proof=core.developmentProgress(work);assert.ok(proof,'Actual partial check improvement must enable conditional slot');
  const after=f.c.store.one('SELECT * FROM check_runs WHERE id=?',proof.after),before=f.c.store.one('SELECT * FROM check_runs WHERE id=?',proof.before),run=f.c.store.one('SELECT * FROM runs WHERE id=?',after.run);
  const mutations=[()=>{const data=JSON.parse(after.data);data.actual.stdout='{}';f.c.store.run('UPDATE check_runs SET data=? WHERE id=?',JSON.stringify(data),after.id);},()=>{const data=JSON.parse(before.data);data.check.command+=' changed';f.c.store.run('UPDATE check_runs SET data=? WHERE id=?',JSON.stringify(data),before.id);},()=>{const data=JSON.parse(after.data);data.expectations=null;f.c.store.run('UPDATE check_runs SET data=? WHERE id=?',JSON.stringify(data),after.id);},()=>f.c.store.run("UPDATE runs SET phase='UNKNOWN' WHERE id=?",run.id)];
  for(const mutate of mutations){const rollback=Error('rollback negative current proof');try{f.c.store.tx(()=>{mutate();assert.throws(()=>core.developmentProgress(work,proof));negativeCount++;throw rollback;});}catch(error){if(error!==rollback)throw error;}}
  const rewrite=(row,check,verification=row.verification,allFail=false)=>{const data=JSON.parse(row.data),candidate=core.version(row.candidate),runtime=JSON.parse(f.c.store.one('SELECT data FROM runs WHERE id=?',row.run).data).runtimeProfile;data.check=structuredClone(check);data.target.digest=candidate.hash;data.boundVersions.verification=verification;data.caseDescriptor=caseDescriptor(check,candidate,data.boundVersions,row.run);const output=JSON.parse(data.actual.stdout);if(allFail){for(const assertion of output.assertions)assertion.passed=false;for(const item of output.cases)item.observed={kind:'rejection',value:'0'};}for(const item of output.cases)item.inputDigest=data.caseDescriptor.cases.find(value=>value.id===item.id).inputDigest;data.actual.stdout=JSON.stringify(output);data.parsed=parseCheckOutput(data.actual.stdout);data.caseResults=compareCases(check,data.caseDescriptor,data.parsed.value);data.inputHash=hash({candidate:candidate.hash,verification,check,runtime});f.c.store.run('UPDATE check_runs SET verification=?,check_id=?,data=? WHERE id=?',verification,check.id,JSON.stringify(data),row.id);};
  const admissionNegatives=[
   // Simulate a variable report on unchanged content across two capture orders.
   // Rebind descriptors and targets so only the effective comparison rules this out.
   ()=>{
    const current=core.version(after.candidate),{digest,passes,...payload}=current.data.manifest;
    payload.files.reverse();
    const manifest={...payload,digest:hash(payload),passes},olderHash=hash(effective(manifest));
    assert.notEqual(olderHash,current.hash);
    const difference=delta(core.version(core.row(work).base).data.manifest,manifest);
    for(const row of f.c.store.all("SELECT * FROM check_runs WHERE work=? AND candidate!=? AND json_extract(data,'$.purpose')='required'",work,after.candidate)){
     const previous=core.version(row.candidate);
     f.c.store.run('UPDATE change_versions SET data=?,hash=? WHERE id=?',JSON.stringify({...previous.data,manifest,delta:difference}),olderHash,previous.id);
     rewrite(row,JSON.parse(row.data).check);
    }
   },
   ()=>{const key=JSON.parse(after.data).boundVersions.requirements,row=f.c.store.one('SELECT * FROM change_versions WHERE id=?',key),data=JSON.parse(row.data);data.requirements[0].text+=' forged before grant';f.c.store.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify(data),key);},
   ()=>{for(const row of f.c.store.all("SELECT * FROM check_runs WHERE work=? AND json_extract(data,'$.purpose')='required'",work)){const check=JSON.parse(row.data).check;check.id='UNDECLARED';rewrite(row,check);}},
   ()=>{const old=f.c.store.one('SELECT * FROM change_versions WHERE id=?',after.verification),other=randomUUID();f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',other,work,'verification',old.id,old.artifact,old.hash,old.data);rewrite(after,JSON.parse(after.data).check,other);},
   ()=>{const newerRun=randomUUID(),newer=randomUUID();f.c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',newerRun,run.work,run.epoch,run.generation,'SETTLED',run.staging,'consumed',run.data);f.c.store.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)',newer,after.work,newerRun,after.candidate,after.verification,after.check_id,'fail',after.data);rewrite({...after,id:newer,run:newerRun},JSON.parse(after.data).check,after.verification,true);},
  ];
  for(const mutate of admissionNegatives){const rollback=Error('rollback unsupported first-grant evidence');try{f.c.store.tx(()=>{mutate();assert.equal(core.developmentProgress(work),undefined,'Unchanged content, malformed requirement, undeclared check or nonselected AFTER cannot mint a conditional slot');negativeCount++;throw rollback;});}catch(error){if(error!==rollback)throw error;}}
 }return reserve(...args);};
 const exhausted=await f.c.driveChange({workId:id,model});assert.equal(exhausted.reviewReady,false);assert.equal(authored,4,JSON.stringify(exhausted.blocked));assert.equal(exhausted.developmentAllowance.status,'stopped');assert.match(exhausted.developmentAllowance.hold,/ceiling/);assert.equal(exhausted.developmentAllowance.diagnosis.failureKind,'candidate-check');assert.ok(exhausted.developmentAllowance.diagnosis.issues.some(issue=>issue.startsWith('Failed assertion:')));
 const oldProof=structuredClone(core.development(id).conditional),oldCounters=f.c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',id),review=f.c.inspectChangeDevelopmentAllowance(id);assert.equal(review.minimumPolicy.baseRepairs,2);assert.equal(review.minimumPolicy.conditionalRepairs,1);
 const extended=f.c.configureChangeDevelopmentAllowance({workId:id,expectedFingerprint:review.fingerprint,reason:'Explicit controlled owner authorizes one additional base repair without technical reentries',policy:{...review.policy,baseRepairs:3,technicalReentries:0}});
 assert.equal(extended.developmentAllowance.repairs.used,3);assert.equal(extended.developmentAllowance.repairs.conditionalUsed,true);assert.deepEqual(core.development(id).conditional,oldProof);assert.deepEqual(f.c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',id),oldCounters);assert.doesNotThrow(()=>core.developmentProgress(id,oldProof));
 const failedReceipt=exhausted.developmentAllowance.diagnosis.receiptId;
 const receipt=f.c.store.one('SELECT data FROM check_runs WHERE id=?',failedReceipt);
 const rollback=Error('Restore controlled failed check receipt');
 assert.throws(()=>f.c.store.tx(()=>{
  const data=JSON.parse(receipt.data);
  data.actual.stdout='{}';
  f.c.store.run('UPDATE check_runs SET data=? WHERE id=?',JSON.stringify(data),failedReceipt);
  const inspected=f.c.inspectChangeDevelopmentAllowance(id).allowance;
  assert.equal(inspected.diagnosis.failureKind,'producer');
  assert.equal(inspected.diagnosis.receiptId,failedReceipt);
  assert.equal(inspected.hold,null,'An unavailable report alone does not identify a technical reentry checkpoint');
  throw rollback;
 }),error=>error===rollback);
 const result=await f.c.driveChange({workId:id,model});assert.equal(result.reviewReady,true,JSON.stringify(result.blocked));assert.equal(authored,5);assert.equal(conditional,1);assert.equal(negativeCount,9);
 assert.equal(result.developmentAllowance.development.used,1);assert.equal(result.developmentAllowance.repairs.used,4);assert.equal(result.developmentAllowance.repairs.conditionalUsed,true);assert.equal(result.developmentAllowance.technicalReentries.used,0);assert.equal(result.developmentAllowance.status,'ready');
 const episodes=f.c.store.all("SELECT DISTINCT json_extract(data,'$.developmentEpisode.episodeId') AS id FROM runs WHERE work=? AND json_extract(data,'$.developmentEpisode.episodeId') IS NOT NULL",id);assert.equal(episodes.length,5);assert.ok(episodes.some(row=>row.id===firstEpisode));
 assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM role_launches WHERE work=? AND role='repairer'",id).n,4);assert.ok(roles.includes('reviewer'));assert.ok(f.c.inspectChangeResult(id).checks.entries.some(row=>row.passed));
 const state=core.development(id),proof=state.conditional;assert.ok(proof);assert.throws(()=>reserveDevelopmentEpisode({...state,current:{...state.current,needsRepair:true}},{runId:'fifth',episodeId:'fifth',candidate:result.candidateVersion,progress:proof}),/ceiling/);
 const other=await f.c.beginChange({projectId:'P',request:'Retain an actual failed planner then continue the same admitted episode',executionLimit:24});
 const broken=scripted(()=>assert.fail('No ordinary producer'),({role,result})=>{if(role==='planner'){result.plan.verification.checks[0].assertions=['one','two','three'];result.plan.verification.checks[0].timeoutMs=-1;}});
 const stopped=await f.c.driveChange({workId:other.workId,model:broken});assert.equal(stopped.phase,'BLOCKED');assert.equal(stopped.developmentAllowance.development.used,1);assert.equal(stopped.developmentAllowance.repairs.used,0);
 assert.equal(stopped.developmentAllowance.diagnosis.kind,'retained-host-evidence');assert.ok(stopped.developmentAllowance.diagnosis.runId);assert.ok(stopped.developmentAllowance.diagnosis.issues.length);assert.match(stopped.developmentAllowance.nextAction,/change allowance --work/);
 const priorEpisode=stopped.developmentAllowance.current.id,spent=stopped.execution.consumed;
 const fixed=scripted(()=>assert.fail('No ordinary producer'),({role,result})=>{if(role==='planner')result.plan.verification.checks[0].assertions=['one','two','three'];});
 const recovered=await f.c.driveChange({workId:other.workId,model:fixed});assert.equal(recovered.reviewReady,true,JSON.stringify(recovered.blocked));
 assert.equal(recovered.developmentAllowance.current.id,priorEpisode);assert.equal(recovered.developmentAllowance.development.used,1);assert.equal(recovered.developmentAllowance.repairs.used,0);assert.equal(recovered.developmentAllowance.technicalReentries.used,1);assert.ok(recovered.execution.consumed>spent);
 assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM role_launches WHERE work=? AND status='UNUSABLE'",other.workId).n,1,'Original producer failure remains after useful supported recovery');
 f.pass();
});
