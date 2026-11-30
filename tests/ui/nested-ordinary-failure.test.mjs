import test from 'node:test';
import assert from 'node:assert/strict';
import {nestedOrdinaryWorld} from '../controller/nested-ordinary-failure-fixture.mjs';
import {changeCommands} from '../../dist/ui/change-commands.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {recordedDelegatedResultText} from '../../dist/ui/recorded-delegated-result.js';
import {uiText} from '../../dist/ui/i18n.js';

for(const locale of ['en','ko'])test('failed investigation survives four newer healthy ordinary results · '+locale,{timeout:12000},async t=>{
 const f=await nestedOrdinaryWorld(t,{mode:'mixed',locale}),states=f.c.store.all("SELECT state FROM conversation_assignments WHERE json_extract(data,'$.delegationRoot')=?",f.rootWorkId).map(row=>row.state);
 assert.equal(states.filter(state=>state==='COMPLETE').length,4);assert.equal(states.filter(state=>state==='UNAVAILABLE').length,1);
 const recorded=f.c.inspectRecordedDelegatedResults(f.parent);assert.equal(recorded.ordinaryFailures.length,1);
 const failure=recorded.ordinaryFailures[0],healthy={assignmentId:'old-review-ready',resultId:'old-ready',workId:'old-work',conversationId:'old-child',phase:'REVIEW_READY',reviewReady:true,uncertain:false,candidateVersion:'retained',formalChecks:1};
 for(const width of [40,80]){
  const text=recordedDelegatedResultText({...recorded,entries:[healthy]},locale,width,true);
  assert.ok(text.includes(uiText(locale,'delegated.executionUnavailable').slice(0,14)));assert.ok(!text.includes(locale==='ko'?'기록된 검사와 리뷰 통과':'Recorded checks and review passed'));
  const entries=[healthy,{...healthy,assignmentId:'uncertain',uncertain:true},{...healthy,assignmentId:'blocked',phase:'BLOCKED',reviewReady:false}];
  for(const requestFailures of [undefined,[{assignmentId:'request-stop',resultId:'request-result',workId:'request-work',conversationId:'request-child',limit:1,proof:'fixture'}]]){
   const uncertain=recordedDelegatedResultText({...recorded,entries,requestFailures},locale,width,true);
   assert.ok(!uncertain.includes(uiText(locale,'delegated.executionUnavailable').slice(0,14)));assert.ok(uncertain.includes(uiText(locale,'task.resource.UNKNOWN').slice(0,14)));
  }
 }
 assert.equal(failure.assignmentId,f.leaf.id);f.pass();
});

for(const locale of ['en','ko'])for(const action of ['back','coordinator','route-held','stale-route'])test(`original main conversation inspects nested failure without implicit execution · ${locale} · ${action}`,{timeout:12000},async t=>{
 const f=await nestedOrdinaryWorld(t,{locale}),s=f.c.store;
 f.c.setDraft({conversationId:f.parent,expectedRevision:0,text:'Preserve original prompt · 한글'});
 const middleGeneration=s.one('SELECT generation FROM conversations WHERE id=?',f.middle.target).generation;
 if(action==='route-held')s.run("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?",JSON.parse(f.leaf.data).inputId);
 const record=f.c.inspectRecordedDelegatedResults(f.parent),failure=record.ordinaryFailures[0];assert.ok(failure);
 const route=record.descendantCoordinatorRoutes?.[failure.resultId];assert.equal(!!route,action!=='route-held');
 const ledger=()=>JSON.stringify(['runs','budgets','conversation_inputs','conversation_assignments','sources'].map(table=>[table,s.all('SELECT * FROM '+table+' ORDER BY rowid')]));
 const before=ledger(),calls=f.calls,opened=[],executed=[];let menus=0,shown=0,selected=f.parent;
 const commands=new HostCommands(changeCommands({controller:f.c,isCurrent:id=>id===selected,locale:()=>locale,
  controls:{activateSource:async()=>assert.fail('No new source activation'),activateDelegatedReview:async id=>{opened.push(id);selected=id;}},
  choose:async()=>assert.fail('Stable values required'),chooseItems:async(_title,items)=>{
   assert.equal(items[0].value,'back');menus++;
   if(menus===1)return'ordinary:'+failure.resultId;
   if(action==='back')return'back';
   assert.ok(items.some(item=>item.value==='coordinator'));
   if(action==='stale-route')s.run('UPDATE conversations SET generation=generation+1 WHERE id=?',f.middle.target);
   return action==='back'?'back':'coordinator';
  },show:async(_title,text,primary)=>{
   shown++;assert.ok(text.includes(uiText(locale,'delegated.nestedOrdinaryStopped')));assert.ok(text.includes(f.middle.target));
   assert.ok(!text.includes('Controlled backend refused model entitlement'),'An ancestor receives typed stop metadata, never raw descendant output');
   if(action==='route-held')assert.ok(text.includes(uiText(locale,'delegated.coordinatorUnavailable')));
   if(action!=='back')await primary?.run();
  },execute:async command=>{executed.push(command);return'completed';}}));
 const invoke=()=>commands.execute('/result --delegated',f.parent);
 try{
  if(action==='stale-route')await assert.rejects(invoke(),error=>error.message===uiText(locale,'delegated.resultChanged'));
  else assert.equal(await invoke(),action==='back'?'cancelled':'completed');
 }finally{if(action==='stale-route')s.run('UPDATE conversations SET generation=? WHERE id=?',middleGeneration,f.middle.target);}
 assert.deepEqual(opened,action==='coordinator'?[f.middle.target]:[]);assert.deepEqual(executed,action==='route-held'?['/work '+f.leaf.work]:[]);
 if(action==='coordinator'){
  let directMenus=0,directShown=0;
  const directCommands=new HostCommands(changeCommands({controller:f.c,isCurrent:id=>id===f.middle.target,locale:()=>locale,
   choose:async()=>assert.fail('Stable values required'),chooseItems:async()=>++directMenus===1?'ordinary:'+failure.resultId:'back',
   show:async(_title,text)=>{directShown++;assert.ok(text.includes('Controlled backend refused model entitlement'),'The original assigning conversation retains its own detailed failure');}}));
  assert.equal(await directCommands.execute('/result --delegated',f.middle.target),'cancelled');assert.equal(directShown,1);
 }
 assert.equal(shown,1);assert.equal(f.calls,calls);assert.equal(ledger(),before);assert.equal(f.c.inspectConversation(f.parent).draft.text,'Preserve original prompt · 한글');f.pass();
});
