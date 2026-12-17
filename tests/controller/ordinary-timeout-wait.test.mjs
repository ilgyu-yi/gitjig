/** Actual Controller/Pi/receipt/publication/continuation; controlled scope and provider, no engine or network. */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {createAssistantMessageEventStream,getCurrentTools,getCurrentSystemMessage} from '@earendil-works/pi-ai/compat';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {taskPresentation} from '../../dist/ui/task-presentation.js';
import {recordedDelegatedResultText} from '../../dist/ui/recorded-delegated-result.js';
import {noticeResultPresentation} from '../../dist/ui/notice-result.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {changeCommands} from '../../dist/ui/change-commands.js';
const root=await temporaryDirectory('ordinary-timeout-wait'),project=path.join(root,'project'),shim=path.join(root,'scope.mjs');
await fs.mkdir(project);await fs.writeFile(path.join(project,'original.txt'),'Original source retained.\n');
await fs.writeFile(shim,'export async function createScope(options){return globalThis.__timeoutWaitScope(options)};export class RuntimeHelperUnavailableError extends Error {}');
const scopeHook=registerHooks({resolve(specifier,context,next){if(context.parentURL?.endsWith('/controller/ordinary.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(shim).href,shortCircuit:true};return next(specifier,context);}});
let allPassed=true;const scopes=[],oldTmp=process.env.TMPDIR;
globalThis.__timeoutWaitScope=async options=>{
 const deny=()=>assert.fail('No project writes or commands in controlled investigation');
 const storage = new AbortController();
 const scope={containerId:'controlled-'+randomUUID(),workspaceRoot:options.workRoot,storage,storageSignal:storage.signal,
  validatePath:p=>path.resolve(options.workRoot,p),readFile:p=>fs.readFile(path.resolve(options.workRoot,p),'utf8'),access:async()=>{},exec:deny,writeFile:deny,mkdir:deny,
  closed:false,async close(){scope.closed=true;return{state:'removed'};}};scopes.push(scope);return scope;
};
const {openController}=await import('../../dist/controller/index.js');
const {originalFailedWaitOutcome}=await import('../../dist/controller/original-wait-outcome.js');
const {ordinaryResponseTimeoutFailure}=await import('../../dist/controller/conversation-results.js');
const ordinaryResponseTimeoutMs=180000;
after(async()=>{scopeHook.deregister();delete globalThis.__timeoutWaitScope;if(oldTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTmp;
 assert.ok(scopes.every(scope=>scope.closed));if(allPassed)await fs.rm(root,{recursive:true,force:true});});
const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function world(t,{mode='timeout',late,dependent=true,noDeadline=false,limitMs=ordinaryResponseTimeoutMs}={}){
 if(noDeadline)t.mock.timers.enable({apis:['setTimeout']});
 const home=path.join(root,'home'),deadlines=[],nativeTimeout=globalThis.setTimeout;
 // Fire only the actual host deadline callback after its assigned provider is held.
 t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{const timer=nativeTimeout(callback,delay,...args);
  if(delay===limitMs)deadlines.push(()=>callback(...args));return timer;});
 const c=await openController({installationHome:home,...(noDeadline?{}:{responseTimeoutMs:limitMs}),runtimeProfile:{dockerBinary:process.execPath,dockerContext:'CONTROLLED_NO_ENGINE',image:'sha256:'+'b'.repeat(64)},
  interactionDelegation:{projectIds:['P'],maxAssignments:1}}),s=c.store;
 process.env.TMPDIR=path.join(home,'artifacts');let passed=false,entered,release;
 const childEntered=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
 t.after(async()=>{release();try{await c.close();}catch(error){passed=false;allPassed=false;throw error;}finally{if(!passed){allPassed=false;t.diagnostic('Retained timeout evidence '+home);}}});
 await c.registerProject({id:'P',sourceRoot:project});const parent=c.createConversation().conversationId;
 let parentCalls=0,childCalls=0,continuations=0,reportCalls=0,lateInjected=false;const requests=[];
 const model={provider:'timeout-'+randomUUID(),modelId:'fixture',definition:{api:'timeout-api-'+randomUUID(),apiKey:'fixture-only',baseUrl:'http://unused.invalid',
  models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:64000,maxTokens:2000,cost:usage.cost}],
  streamSimple(selected,context,options){const stream=createAssistantMessageEventStream();
   const emit=(content,stopReason='stop')=>{const message={role:'assistant',content,api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason,timestamp:Date.now(),
    ...(stopReason==='aborted'?{errorMessage:'Request was aborted'}:{})};stream.push(stopReason==='aborted'?{type:'error',reason:'aborted',error:message}:{type:'done',reason:stopReason,message});stream.end(message);};
   void(async()=>{try{
    const tools=getCurrentTools(context.messages),child=tools.some(tool=>tool.name==='conversation_report');
    requests.push({child,tools:tools.map(tool=>({name:tool.name,schemaSha256:digest(tool.parameters)})),policy:digest(getCurrentSystemMessage(context.messages).sections['gitjig-language'])});
    let tool,text;
    if(child){childCalls++;entered();await gate;
     if(mode==='healthy'&&childCalls===1){reportCalls++;tool={name:'conversation_report',arguments:{text:'Authenticated English finding.'}};}
     else if(mode==='healthy'||mode==='missing')text='사용자에게만 남는 답변';
     else {await new Promise(resolve=>{if(options.signal.aborted)resolve();else options.signal.addEventListener('abort',resolve,{once:true});});
      emit([{type:'toolCall',id:randomUUID(),name:'conversation_report',arguments:{text:'PRIVATE_PARTIAL_REPORT'}}],'aborted');return;}
    }else{parentCalls++;const latest=context.messages.filter(message=>message.role==='user').at(-1),raw=typeof latest.content==='string'?latest.content:latest.content.map(p=>p.text??'').join('');
     const assigned=context.messages.filter(message=>message.role==='toolResult'&&message.toolName==='conversation_assign');
     if(raw.startsWith('Explicitly resumed authorized dependency outcomes')){
      continuations++;const payload=JSON.parse(raw.slice(raw.indexOf(':')+1));tool={name:'conversation_result',arguments:{resultId:payload[0].resultId}};
      if(context.messages.slice(context.messages.lastIndexOf(latest)+1).some(message=>message.role==='toolResult'&&message.toolName==='conversation_result')){
       const result=JSON.parse(context.messages.at(-1).content[0].text).result;
       assert.equal(result.status,mode==='healthy'?'delivered':'unavailable');assert.ok(!JSON.stringify(result).includes('PRIVATE_PARTIAL_REPORT'));
       text=mode==='healthy'?'검증된 조사 보고를 받았습니다.':'조사가 시간 제한 또는 보고 누락으로 종료됐습니다. 자동 재시도하지 않았습니다.';tool=undefined;
      }
     }else if(!assigned.length)tool={name:'conversation_assign',arguments:{projectId:'P',operation:'investigate',instructions:'Inspect the fixed source without changing it and report the finding.',resultDependency:dependent}};
     else tool={name:'conversation_wait',arguments:{resultHandles:[JSON.parse(assigned[0].content[0].text).assignmentId]}};
    }
    emit(tool?[{type:'toolCall',id:randomUUID(),...tool}]:[{type:'text',text}],tool?'toolUse':'stop');
   }catch(error){const message={role:'assistant',content:[],api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:'error',errorMessage:String(error),timestamp:Date.now()};stream.push({type:'error',reason:'error',error:message});stream.end(message);}})();return stream;}}};
 let checkedTimeout=false;
 const observeDependencies=c.goals.observeDependencies.bind(c.goals);
 c.goals.observeDependencies=()=>{
  const a=s.one("SELECT * FROM conversation_assignments WHERE source_conversation=? AND state='UNAVAILABLE'",parent);
  if(mode==='timeout'&&a&&!checkedTimeout){checkedTimeout=true;const data=JSON.parse(a.data),runId=data.result.runId;
   assert.equal(originalFailedWaitOutcome(s,parent,a.id).state,'deliverable');
   const rollback=new Error('Rollback controlled invalid original evidence');
   const mutations=[
    ()=>s.run("UPDATE runs SET data=json_set(data,'$.outcome','interrupted') WHERE id=?",runId),
    ()=>s.run("UPDATE runs SET data=json_remove(data,'$.ordinaryResponseTimeout') WHERE id=?",runId),
    ()=>s.run("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?",data.inputId),
    ()=>s.run("UPDATE observations SET data=json_set(data,'$.inputId','foreign') WHERE run=? AND json_extract(data,'$.kind')='ordinary-response-timeout'",runId),
    ()=>s.run("INSERT INTO observations SELECT ?,run,data FROM observations WHERE run=? AND json_extract(data,'$.kind')='ordinary-response-timeout'",randomUUID(),runId),
   ];
   for(const mutate of mutations){assert.throws(()=>s.tx(()=>{mutate();assert.equal(originalFailedWaitOutcome(s,parent,a.id).state,'held');throw rollback;}),error=>error===rollback);
    assert.equal(originalFailedWaitOutcome(s,parent,a.id).state,'deliverable');}
  }
  return observeDependencies();
 };
 if(late){const beforeFresh=c.completed.beforeFresh.bind(c.completed);c.completed.beforeFresh=async cid=>{await beforeFresh(cid);
  const state=JSON.parse(s.one('SELECT data FROM conversation_state WHERE conversation=?',parent).data);
  if(cid===parent&&state.explicitContinuation?.ordinaryDiagnosticFence&&!lateInjected){lateInjected=true;
   const a=s.one('SELECT data FROM conversation_assignments WHERE source_conversation=?',parent),runId=JSON.parse(a.data).result.runId;
   s.run("UPDATE observations SET data=json_set(data,'$.limitMs',1) WHERE run=? AND json_extract(data,'$.kind')='ordinary-response-timeout'",runId);}};}
 await c.queueConversationInput({conversationId:parent,expectedGeneration:0,text:'조사를 위임하고 원래 결과를 받아 설명해줘.',mode:'idle'});
 assert.equal((await c.runConversation({conversationId:parent,model})).status,'waiting');await childEntered;
 const assignment=s.one('SELECT * FROM conversation_assignments WHERE source_conversation=?',parent);
 if(noDeadline){assert.equal(deadlines.length,0,'No elapsed-time timer on default ordinary path');
  t.mock.timers.tick(180001);assert.equal(c.inspectConversation(assignment.target).state,'RUNNING');
  const run=JSON.parse(s.one('SELECT data FROM runs WHERE work=?',assignment.work).data);assert.equal(run.ordinaryResponsePolicy.timeoutMs,null);}
 assert.equal(c.inspectConversation(parent).state,'WAITING');
 const active=taskPresentation({view:c.inspectConversation(parent),roster:[c.inspectConversation(assignment.target)],wait:c.inspectConversationWait(parent),locale:'ko'});
 assert.match(active.waitingStatus,/결과 대기/);assert.doesNotMatch(active.waitingStatus,/대기 중인 입력 없음|idle/iu);
 release();
 if(mode==='timeout'){assert.equal(deadlines.length,2);deadlines[1]();}
 if(mode==='interrupted')await c.interruptConversation({conversationId:assignment.target,expectedGeneration:c.inspectConversation(assignment.target).generation});
 await c.ordinary.drain();
 const a=s.one('SELECT * FROM conversation_assignments WHERE id=?',assignment.id),data=JSON.parse(a.data),run=s.one('SELECT * FROM runs WHERE work=?',a.work),rd=JSON.parse(run.data);
 const original=JSON.stringify([a,run,s.one('SELECT * FROM conversation_results WHERE id=?',data.resultId)]);
 assert.equal(reportCalls,mode==='healthy'?1:0);assert.equal(childCalls,mode==='healthy'?2:1);assert.equal(run.phase,'SETTLED');assert.equal(run.reservation,'consumed');
 assert.equal(a.state,mode==='healthy'?'COMPLETE':'UNAVAILABLE');assert.equal(data.result.answer,undefined);
 if(mode==='timeout'){
  assert.equal(checkedTimeout,true);
  assert.equal(rd.outcome,'unavailable');assert.deepEqual(data.result.responseTimeout,{limitMs});assert.equal(data.result.failure,ordinaryResponseTimeoutFailure);
  assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?',data.inputId).state,'CONSUMED');
  assert.equal(s.one("SELECT COUNT(*) n FROM observations WHERE run=? AND json_extract(data,'$.kind')='ordinary-response-timeout'",run.id).n,1);
 }else if(mode==='interrupted'){
  assert.equal(rd.outcome,'interrupted');assert.equal(data.result.responseTimeout,undefined);assert.doesNotMatch(data.result.failure,/COORDINATOR_REPORT_REQUIRED/);
  assert.equal(s.one('SELECT state FROM conversation_inputs WHERE id=?',data.inputId).state,'QUEUED');
 }
 const resumed=mode!=='interrupted'&&!late;
 assert.equal(parentCalls,resumed?4:2);assert.equal(continuations,resumed?2:0);
 assert.equal(s.one('SELECT state FROM conversation_dependencies WHERE assignment=?',a.id)?.state,dependent?(mode==='healthy'?'RESOLVED':'PENDING'):undefined);
 for(let n=0;n<2;n++)c.ordinary.resumeAuthorized();await c.ordinary.drain();assert.equal(parentCalls,resumed?4:2);
 assert.equal(JSON.stringify([s.one('SELECT * FROM conversation_assignments WHERE id=?',a.id),s.one('SELECT * FROM runs WHERE id=?',run.id),s.one('SELECT * FROM conversation_results WHERE id=?',data.resultId)]),original);
 if(late){assert.equal(lateInjected,true);await assert.rejects(c.runConversation({conversationId:parent,model}),/Original diagnostic/);}
 const recorded=c.inspectRecordedDelegatedResults(parent);
 if(late){assert.equal(recorded.ordinaryFailures,undefined);assert.equal(recorded.unavailable,true);}
 else if(mode!=='healthy'){
  assert.equal(recorded.ordinaryFailures?.[0].assignmentId,a.id);
  const text=recordedDelegatedResultText(recorded,'ko',40,true);assert.match(text,/조사 (중단|종료)/);assert.match(text,/\/result --delegated/);
 }
 if(mode==='timeout')assert.ok(noticeResultPresentation(c.inspectConversationResult(data.resultId),'ko').text.includes(ordinaryResponseTimeoutFailure));
 if(mode==='timeout'&&!late){
  const rollback=new Error('Rollback controlled corrupt publication');
  for(const mutate of [
   ()=>s.run("UPDATE conversation_results SET data=json_set(data,'$.result.answer.text','PRIVATE_HUMAN') WHERE id=?",data.resultId),
   ()=>s.run("UPDATE conversation_results SET data=json_set(data,'$.result.conversationId','foreign') WHERE id=?",data.resultId),
   ()=>s.run("UPDATE conversation_inputs SET source=? WHERE id=?",s.one('SELECT source FROM works WHERE id=?',data.source.workId).source,data.inputId),
  ]){assert.throws(()=>s.tx(()=>{mutate();const invalid=c.inspectRecordedDelegatedResults(parent);assert.equal(invalid.ordinaryFailures,undefined);assert.equal(invalid.unavailable,true);throw rollback;}),error=>error===rollback);}
  c.setDraft({conversationId:parent,expectedRevision:c.inspectConversation(parent).draft.revision,text:'Retained 한글 draft'});
  let menus=0,shown=0;const sourceBefore=s.one('SELECT raw FROM sources WHERE id=?',data.instructionsSource).raw;
  const host={controller:c,isCurrent:()=>true,locale:()=> 'ko',choose:async()=>assert.fail('Stable choice required'),
   chooseItems:async(_title,items)=>++menus===1?items.find(item=>item.value==='ordinary:'+data.resultId).value:'back',
   show:async(_title,text)=>{shown++;assert.ok(text.includes((limitMs/1000)+'초'));assert.match(text,/자동 재시도하지 않았습니다/);assert.match(text,/새 작업은 기존 결과의 복구가 아닙니다/);assert.ok(!text.includes('PRIVATE_PARTIAL_REPORT'));}};
  assert.equal(await new HostCommands(changeCommands(host)).execute('/result --delegated',parent),'cancelled');assert.equal(shown,1);
  assert.equal(c.inspectConversation(parent).draft.text,'Retained 한글 draft');
  const marker=s.one("SELECT * FROM observations WHERE run=? AND json_extract(data,'$.kind')='ordinary-response-timeout'",run.id);
  for(const change of ['source','timeout']){
   try{await assert.rejects(new HostCommands(changeCommands({...host,chooseItems:async()=>{
     if(change==='source')s.run('UPDATE sources SET raw=? WHERE id=?','Changed original task',data.instructionsSource);
     else s.run("UPDATE observations SET data=json_set(data,'$.limitMs',1) WHERE id=?",marker.id);
     return'ordinary:'+data.resultId;
    },show:async()=>assert.fail('Changed task or timeout opened stale result')})).execute('/result --delegated',parent),/바뀌|changed/u);
   }finally{s.run('UPDATE sources SET raw=? WHERE id=?',sourceBefore,data.instructionsSource);s.run('UPDATE observations SET data=? WHERE id=?',marker.data,marker.id);}
  }
  assert.equal(c.inspectConversation(parent).draft.text,'Retained 한글 draft');
 }
 const observed=s.all("SELECT data FROM observations WHERE run=? AND json_extract(data,'$.kind')='ordinary-request-prepared' ORDER BY rowid",run.id).map(row=>JSON.parse(row.data));
 assert.equal(observed.length,childCalls);for(const [i,observation]of observed.entries()){
  assert.deepEqual(observation.tools,requests.filter(request=>request.child)[i].tools);assert.equal(observation.languagePolicySha256,requests.filter(request=>request.child)[i].policy);
  assert.ok(observation.tools.some(tool=>tool.name==='conversation_report'));assert.equal(observation.ordinal,i+1);
  assert.ok(!JSON.stringify(observation).includes('fixture-only'));assert.ok(!JSON.stringify(observation).includes('Inspect the fixed'));
 }
 assert.ok(s.all('SELECT state FROM capacity_leases').every(row=>row.state==='RELEASED'));assert.equal(s.one('SELECT SUM(reserved) n FROM budgets').n,0);
 assert.equal(await fs.readFile(path.join(project,'original.txt'),'utf8'),'Original source retained.\n');passed=true;
}
for(const mode of ['healthy','missing','timeout','interrupted'])test('original investigation → '+mode+' → parent outcome',{timeout:20000},t=>world(t,{mode}));
test('timeout diagnostic preserves nonblocking assignment semantics',{timeout:20000},t=>world(t,{dependent:false}));
test('changed timeout observation after enqueue refuses parent dispatch',{timeout:20000},t=>world(t,{late:true}));
test('default ordinary investigation uses the existing no-deadline policy',{timeout:20000},t=>world(t,{mode:'healthy',noDeadline:true}));
test('explicit response deadline retains its selected value rather than the old 180-second cutoff',{timeout:20000},t=>world(t,{limitMs:420000}));
test('invalid explicit host deadlines refuse before home creation',async()=>{
 for(const responseTimeoutMs of [0,-1,1.5,NaN,Infinity,2147483648,'180000'])
  await assert.rejects(openController({installationHome:path.join(root,'invalid'),responseTimeoutMs}),/responseTimeoutMs/);
 await assert.rejects(fs.stat(path.join(root,'invalid')),error=>error.code==='ENOENT');
});

test('ordinary project storage failure aborts its current provider and retains the reason after positive scope cleanup', {timeout:10000}, async t => {
 const home = path.join(root,'home');
 process.env.TMPDIR = path.join(home,'artifacts');
 const c = await openController({installationHome:home, runtimeProfile:{dockerBinary:process.execPath,dockerContext:'CONTROLLED_NO_ENGINE',image:'sha256:'+'b'.repeat(64)}});
 t.after(() => c.close());
 await c.registerProject({id:'P',sourceRoot:project});
 const cid = c.createConversation({projectId:'P'}).conversationId;
 const receipt = await c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:'Read the project summary.',mode:'idle'});
 const entered = Promise.withResolvers(), release = Promise.withResolvers();
 let lateReplyReleased = false, calls = 0;
 const model = {provider:'local-storage-'+randomUUID(),modelId:'fixture',definition:{api:'storage-api-'+randomUUID(),apiKey:'fixture-only',baseUrl:'http://unused.invalid',
  models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:64000,maxTokens:2000,cost:usage.cost}],
  streamSimple(selected,_context,options) {
   const stream = createAssistantMessageEventStream();
   calls++;
   options.signal.addEventListener('abort', () => release.resolve(), {once:true});
   entered.resolve();
   void release.promise.then(() => {
    const message={role:'assistant',content:[{type:'text',text:'The source is readable.'}],api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:'stop',timestamp:Date.now()};
    stream.push({type:'done',reason:'stop',message}); stream.end(message);
   });
   return stream;
  }}};
 const running = c.runConversation({conversationId:cid,model});
 await entered.promise;
 const scope = scopes.at(-1);
 const reason = new Error('SCOPE_DISK_LIMIT: staging volume is below its free-space floor');
 scope.storage.abort(reason);
 // A late successful provider reply must not certify a run whose scope already stopped.
 const fallback = setTimeout(() => { lateReplyReleased = true; release.resolve(); }, 1000);
 let result;
 try { result = await running; } finally { clearTimeout(fallback); release.resolve(); }
 assert.equal(lateReplyReleased,false, 'The original provider observed cancellation while its reply was still held');
 assert.equal(calls,1);
 assert.equal(result.status,'unavailable');
 assert.equal(result.failure,String(reason));
 assert.equal(result.answer,undefined);
 assert.equal(result.cleanup,'removed');
 assert.equal(scope.closed,true);
 const run = c.store.one('SELECT phase,reservation,data FROM runs WHERE id=?',result.runId);
 assert.equal(run.phase,'SETTLED'); assert.equal(run.reservation,'consumed');
 assert.equal(JSON.parse(run.data).outcome,'unavailable');
 const saved = JSON.parse(c.store.one('SELECT data FROM conversation_results WHERE work=?',result.workId).data).result;
 assert.equal(saved.failure,String(reason)); assert.equal(saved.status,'unavailable');
 assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?',receipt.inputId).state,'CONSUMED');
 assert.equal(c.store.one('SELECT state FROM capacity_leases WHERE run=?',result.runId).state,'RELEASED');
});
