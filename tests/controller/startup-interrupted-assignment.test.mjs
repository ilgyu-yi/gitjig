/** Controlled orphan setup; real normal startup, Pi assignment/WAIT and owner projections.
 * No model request, runtime or original dogfood state is used during recovery. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {nodePreloads} from '../helpers/node-preloads.mjs';
import {uiText} from '../../dist/ui/i18n.js';
import {randomUUID} from 'node:crypto';
import {openController} from '../../dist/controller/index.js';
import {failedWaitWorld} from './original-failed-wait-fixture.mjs';
import {recordedDelegatedResultText,hasRecordedDelegatedStop,matchingDirectStoppedWait} from '../../dist/ui/recorded-delegated-result.js';

async function orphan(t,fault){
 const f=await failedWaitWorld(t,{automatic:false,originalGovernedDispatch:true});await f.settle();
 const c=f.c,child=f.children[0],s=c.store,a=s.one('SELECT * FROM conversation_assignments WHERE id=?',child.assignmentId),ad=JSON.parse(a.data),w=s.one('SELECT * FROM works WHERE id=?',child.workId),change=s.one('SELECT * FROM change_state WHERE work=?',w.id),data=JSON.parse(change.data),base=s.one('SELECT * FROM change_versions WHERE id=?',change.base);
 const candidate=randomUUID(),run=randomUUID(),launch=randomUUID(),staging=path.join(f.home,'startup-controlled-'+run);await fs.mkdir(staging);
 s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',candidate,w.id,'candidate',base.id,base.artifact,base.hash,base.data);
 const versions={contracts:data.contractsVersion,requirements:data.requirementVersion??null,base:change.base,candidate,plan:change.plan,verification:change.verification};
 s.run('UPDATE change_state SET candidate=?,phase=?,data=? WHERE work=?',candidate,'REVIEWING',JSON.stringify({...data,resumeStage:'review'}),w.id);
 s.run('UPDATE works SET state=? WHERE id=?','ACTIVE',w.id);
 s.run('UPDATE conversation_assignments SET state=?,data=? WHERE id=?','RUNNING',JSON.stringify({...ad,error:'Historical producer error must remain retained'}),a.id);
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,w.id,w.epoch,w.generation,'CREATED',staging,'reserved',JSON.stringify({kind:'governed-role',role:'reviewer',launchId:launch,controllerPid:999999}));
 s.run('UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind=?',w.lineage,'execution');s.run('UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind=?',w.lineage,'resolution');
 if(fault==='clean-large-role-history'){
  const metadata=JSON.stringify({cleanup:'removed',controlledRetainedInventory:Array.from({length:4500},(_,index)=>({path:'retained-source-'+index,sourceVersion:base.id,sha256:'a'.repeat(64)}))});
  assert.ok(Buffer.byteLength(metadata)<1024*1024);assert.ok(3*Buffer.byteLength(metadata)>2*1024*1024);
  for(let index=0;index<3;index++){
   const oldRun=randomUUID(),oldLaunch=randomUUID();
   s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',oldRun,w.id,w.epoch,w.generation,'SETTLED',staging,'consumed',JSON.stringify({kind:'governed-role',role:'reviewer',launchId:oldLaunch,cleanup:'removed'}));
   s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',oldLaunch,w.id,oldRun,'reviewer',w.epoch,'COMPLETE','consumed',metadata);
  }
  // The actual interrupted producer remains the latest run as in the corpus.
  s.run('DELETE FROM runs WHERE id=?',run);s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,w.id,w.epoch,w.generation,'CREATED',staging,'reserved',JSON.stringify({kind:'governed-role',role:'reviewer',launchId:launch,controllerPid:999999}));
 }
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',launch,w.id,run,'reviewer',w.epoch,'CREATED','reserved',JSON.stringify({stage:'fresh-review',inputVersions:versions,...(['clean-role','clean-large-role-history'].includes(fault)?{cleanup:'not-allocated'}:{})}));
 if(fault==='queued-input')s.run('UPDATE conversation_inputs SET state=? WHERE id=?','QUEUED',ad.inputId);
 if(fault==='newer-reentry')s.run("UPDATE conversation_assignments SET data=json_set(data,'$.reentries',json(?)) WHERE id=?",JSON.stringify([{inputId:ad.inputId,source:ad.instructionsSource,actor:ad.source}]),a.id);
 if(fault==='foreign-latest-actor'){
  const actor={...ad.source,conversationId:'foreign-caller'},source=randomUUID(),input=randomUUID(),revision=c.inspectConversation(child.conversationId).directionRevision+1;
  s.run('INSERT INTO sources VALUES(?,?,?,?)',source,child.conversationId,JSON.stringify({kind:'agent-governed-reentry',actor,assignmentId:a.id,originalWork:w.id}),'Coupled foreign source');
  s.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)',input,child.conversationId,c.inspectConversation(child.conversationId).generation,w.id,source,'CONSUMED','reentry','Coupled foreign source',JSON.stringify({assignment:a.id,governedWork:w.id}));
  s.run('INSERT INTO conversation_directions VALUES(?,?,?,?)',child.conversationId,revision,source,JSON.stringify({inputId:input,affectedWorkId:w.id,affectedAssignmentId:a.id,affectedGeneration:c.inspectConversation(child.conversationId).generation,effectHold:true}));
  s.run('UPDATE conversation_state SET direction=? WHERE conversation=?',revision,child.conversationId);
  s.run("UPDATE conversation_assignments SET data=json_set(data,'$.reentries',json(?)) WHERE id=?",JSON.stringify([{inputId:input,source,actor}]),a.id);
 }
 if(fault==='candidate-tuple')s.run('UPDATE change_state SET candidate=NULL WHERE work=?',w.id);
 if(fault==='work-epoch')s.run('UPDATE works SET epoch=epoch+1 WHERE id=?',w.id);
 if(fault==='switched-target')s.run('UPDATE conversation_state SET work=? WHERE conversation=?',ad.source.workId,child.conversationId);
 if(fault==='unknown-run')s.run("UPDATE runs SET phase='UNKNOWN' WHERE id=?",run);
 if(fault==='unconsumed-run')s.run("UPDATE runs SET phase='SETTLED',reservation='released',data=json_set(data,'$.cleanup','not-allocated') WHERE id=?",run);
 const historical={resultId:ad.resultId,result:ad.result,error:'Historical producer error must remain retained'},before={publications:s.all('SELECT * FROM conversation_results WHERE work=?',w.id),dependencies:s.all('SELECT * FROM conversation_dependencies WHERE assignment=?',a.id)};
 await c.close();let recovered;try{recovered=await openController({installationHome:f.home});}catch(error){t.diagnostic('Normal open failure '+error);throw error;}
 return{f,c:recovered,child,candidate,run,launch,historical,before};
}

test('normal model-free startup settles exact interrupted assignment and exposes current C2 without a result or retry',async t=>{
 const x=await orphan(t);try{const {c,f,child}=x,a=c.store.one('SELECT * FROM conversation_assignments WHERE id=?',child.assignmentId),data=JSON.parse(a.data);
 assert.equal(a.state,'UNAVAILABLE','Hard host cutoff cannot leave its settled original assignment RUNNING');
 assert.equal(data.error,x.historical.error);assert.equal(data.resultId,x.historical.resultId);assert.deepEqual(data.result,x.historical.result);assert.equal(data.launchResultUnavailable,true);
 assert.equal(c.inspectWork(child.workId).state,'INTERRUPTED');assert.equal(c.inspectChange(child.workId).candidateVersion,x.candidate);
 assert.equal(c.store.one('SELECT cleanup FROM (SELECT json_extract(data,\'$.cleanup\') cleanup FROM runs WHERE id=?)',x.run).cleanup,'not-allocated');
 assert.equal(JSON.parse(c.store.one('SELECT data FROM role_launches WHERE id=?',x.launch).data).cleanup,undefined,'Missing role cleanup is never upgraded');
 const wait=c.inspectConversationWait(f.parent);assert.equal(wait.targets[0].state,'UNAVAILABLE');assert.equal(wait.targets[0].resultId,undefined);assert.equal(wait.targets[0].cleanupUnconfirmed,true);
 const recorded=c.inspectRecordedDelegatedResults(f.parent);assert.equal(hasRecordedDelegatedStop(recorded),true);assert.equal(recorded.entries[0].resultId,x.historical.resultId);assert.equal(recorded.entries[0].candidateVersion,null);
 assert.equal(recorded.directAssignmentStops[0].workId,child.workId);assert.equal(recorded.directAssignmentStops[0].candidate,'present');assert.equal(recorded.directAssignmentStops[0].cleanupUnconfirmed,true);
 const detail=c.inspectDelegatedWaitWork(f.parent,child.assignmentId);assert.equal(detail.workId,child.workId);assert.equal(detail.candidate,'present');assert.equal(detail.cleanupUnconfirmed,true);assert.match(detail.launchDiagnostic.text,/interrupted.*current result/i);assert.match(detail.launchDiagnostic.text,/explicit owner recovery/i);assert.ok(!detail.launchDiagnostic.text.includes(x.historical.error));
 assert.match(recordedDelegatedResultText(recorded,'en',100),/\/result --delegated/);
 assert.deepEqual(c.store.all('SELECT * FROM conversation_results WHERE work=?',child.workId),x.before.publications,'No synthetic result');assert.deepEqual(c.store.all('SELECT * FROM conversation_dependencies WHERE assignment=?',child.assignmentId),x.before.dependencies,'No WAIT resolution');
 const stable=c.store.one('SELECT data FROM conversation_assignments WHERE id=?',child.assignmentId).data;await c.close();x.c=await openController({installationHome:f.home});assert.equal(x.c.store.one('SELECT data FROM conversation_assignments WHERE id=?',child.assignmentId).data,stable,'Repeat open is idempotent');assert.equal(x.c.inspectConversationWait(f.parent).targets[0].state,'UNAVAILABLE');
 f.pass();
 }finally{await x.c.close();}
});
for(const fault of ['queued-input','newer-reentry','foreign-latest-actor','candidate-tuple','work-epoch','switched-target','unknown-run','unconsumed-run'])test('startup does not settle an unproven current assignment: '+fault,async t=>{
 const x=await orphan(t,fault);try{const a=x.c.store.one('SELECT state,data FROM conversation_assignments WHERE id=?',x.child.assignmentId);assert.equal(a.state,'RUNNING');assert.equal(JSON.parse(a.data).recoveredInterruption,undefined);assert.deepEqual(x.c.store.all('SELECT * FROM conversation_results WHERE work=?',x.child.workId),x.before.publications);x.f.pass();}finally{await x.c.close();}
});


for(const clean of [false,true])test('actual cold CLI renders original startup interruption and current candidate with '+(clean?'confirmed':'unconfirmed')+' role cleanup and owner draft preserved',{timeout:15000},async t=>{
 const x=await orphan(t,clean?'clean-role':undefined);try{const {c,f}=x,parent=c.inspectConversation(f.parent),draft='Preserved owner draft after host cutoff';c.setDraft({conversationId:f.parent,expectedRevision:parent.draft.revision,text:draft});
 const expectedInputs=c.store.one('SELECT COUNT(*) n FROM conversation_inputs').n;
 const file=path.join(f.home,'startup-stop-'+x.child.assignmentId+'-pty.json'),output=file+'.terminal',observation=file+'.observation',candidate=uiText('en','delegated.originalCandidate');
 await c.close();
 const stopped=uiText('en',clean?'delegated.executionStopped':'delegated.executionStoppedUnconfirmed');
 const steps=[{wait:candidate,frame:{contains:[candidate,uiText('en','delegated.noPublishedResult'),stopped,draft],excludes:[uiText('en','task.resource.RUNNING'),'INPUT · Waiting for task results'],draft,editorFocused:true},assertDraft:draft,expectedSelected:f.parent,keys:'0771'}];
 await fs.writeFile(file,JSON.stringify({steps,output,observation,database:path.join(f.home,'state/controller.sqlite'),columns:100,rows:30,timeoutSeconds:9,expectedInputs,
 command:[process.execPath,...nodePreloads(),'--import',path.resolve('tests/ui/reopen-no-dispatch.mjs'),'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),'conversation','ui','--home',f.home,'--conversation',f.parent],
 env:{HOME:path.dirname(f.home),TMPDIR:path.dirname(f.home),PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation}}));
 const response=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:13000,maxBuffer:2**20})).stdout);assert.equal(response.exitCode,0);assert.equal(response.stages,steps.length);assert.equal(response.terminalRestored,true);f.pass();
 }finally{await x.c.close();}
});


test('recovered stop inspection binds current cleanup and never borrows old error for present invalid markers',async t=>{
 const x=await orphan(t);try{const {c,f,child}=x,first=c.inspectDelegatedWaitWork(f.parent,child.assignmentId);
 c.store.run("UPDATE role_launches SET data=json_set(data,'$.cleanup','still-unconfirmed') WHERE id=?",x.launch);
 const changed=c.inspectDelegatedWaitWork(f.parent,child.assignmentId);assert.equal(changed.cleanupUnconfirmed,true);assert.notEqual(changed.proof,first.proof,'Changed cleanup invalidates the exact prior inspection proof');
 c.store.run("UPDATE role_launches SET data=json_set(data,'$.cleanup','not-allocated') WHERE id=?",x.launch);
 assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).cleanupUnconfirmed,false);assert.equal(!!c.inspectConversationWait(f.parent).targets[0].cleanupUnconfirmed,false);
 const row=c.store.one('SELECT data FROM conversation_assignments WHERE id=?',child.assignmentId),data=JSON.parse(row.data);
 for(const marker of [null,false,{...data.recoveredInterruption,epoch:data.recoveredInterruption.epoch+1}]){
  c.store.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify({...data,recoveredInterruption:marker}),child.assignmentId);
  assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).launchDiagnostic,undefined,'Present invalid marker cannot borrow historical producer error');
 }
 // Unsupported markers cannot erase independently retained unknown cleanup.
 for(const clean of [false,true]){
  c.store.run("UPDATE role_launches SET data=? WHERE id=?",JSON.stringify({stage:'fresh-review',inputVersions:data.recoveredInterruption.versions,...(clean?{cleanup:'not-allocated'}:{})}),x.launch);
  let previousProof;
  for(const marker of [null,false,{...data.recoveredInterruption,epoch:data.recoveredInterruption.epoch+1}]){
   c.store.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify({...data,recoveredInterruption:marker}),child.assignmentId);
   const wait=c.inspectConversationWait(f.parent),detail=c.inspectDelegatedWaitWork(f.parent,child.assignmentId),stop=c.inspectRecordedDelegatedResults(f.parent).directAssignmentStops[0];
   assert.equal(!!wait.targets[0].cleanupUnconfirmed,!clean);assert.equal(detail.cleanupUnconfirmed,!clean);assert.equal(!!stop.cleanupUnconfirmed,!clean);assert.equal(detail.launchDiagnostic,undefined);
   if(previousProof)assert.notEqual(detail.proof,previousProof,'Unsupported marker changes invalidate inspection proof');previousProof=detail.proof;
  }
 }
 const {recoveredInterruption,...legacy}=data;c.store.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify(legacy),child.assignmentId);
 assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).launchDiagnostic.text,x.historical.error,'Legacy absent marker keeps its original diagnostic semantics');f.pass();
 }finally{await x.c.close();}
});


test('clean current WAIT stop selection rejects unrelated, stale, live and foreign targets',()=>{
 const target={assignmentId:'original-assignment',conversationId:'original-child',workId:'original-work',state:'UNAVAILABLE'},stop={...target,direct:true,candidate:'present'},view={entries:[],omitted:false,unavailable:false,directAssignmentStops:[stop]};
 assert.equal(matchingDirectStoppedWait(view,[target]),target);
 for(const patch of [{assignmentId:'other'},{conversationId:'other'},{workId:'other'},{workId:null},{state:'RUNNING'},{state:'QUEUED'},{resultId:'historical-publication'}])assert.equal(matchingDirectStoppedWait(view,[{...target,...patch}]),undefined);
 for(const patch of [{assignmentId:'other'},{conversationId:'other'},{workId:'other'},{direct:false},{state:'RUNNING'}])assert.equal(matchingDirectStoppedWait({...view,directAssignmentStops:[{...stop,...patch}]},[target]),undefined);
 assert.equal(matchingDirectStoppedWait(view,undefined),undefined);assert.equal(matchingDirectStoppedWait({...view,directAssignmentStops:[]},[target]),undefined);
});


test('typed recovered cleanup stays clean with interrupted terminal run and more than2MiB retained role metadata',async t=>{
 const x=await orphan(t,'clean-large-role-history');try{const {c,f,child}=x;assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?',child.assignmentId).state,'UNAVAILABLE');
 assert.equal(!!c.inspectConversationWait(f.parent).targets[0].cleanupUnconfirmed,false);assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).cleanupUnconfirmed,false);assert.equal(!!c.inspectRecordedDelegatedResults(f.parent).directAssignmentStops[0].cleanupUnconfirmed,false);f.pass();
 }finally{await x.c.close();}
});
