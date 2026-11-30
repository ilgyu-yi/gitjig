// Registered owner command + actual copy IO; fixture controls quality eligibility, not its certification.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {folderCopyWorld} from '../controller/reviewed-folder-copy-fixture.mjs';
import {reviewChangeResult} from '../../dist/ui/change-commands.js';
import {sourceSaveCommands} from '../../dist/ui/source-save-commands.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
for(const locale of ['en','ko'])for(const scenario of ['healthy','cancel-page','cancel-confirm','stale-partial','stale-completed','history'])test(`owner folder-copy consumer · ${locale} · ${scenario}`,async t=>{
 const f=await folderCopyWorld(t);let current=true,menus=0,reviewed=false,copied=false;const notices=[],shown=[],before=f.c.inspectConversation(f.conversation).draft;
 if(scenario==='stale-partial'){
  const mkdir=fs.mkdir;t.mock.method(fs,'mkdir',async(name,...args)=>{const result=await mkdir(name,...args);if(name===f.destination)current=false;return result;});
 }
 if(scenario==='history'){
  const p=await f.c.prepareReviewedFolderCopy({workId:f.workId,destination:f.destination});await p.copy(new AbortController().signal,()=>{});
 }
 const ui=sourceSaveCommands({controller:f.c,isCurrent:()=>current,locale:()=>locale,
  input:async()=>f.destination,choose:async()=>assert.fail('Use stable choices'),
  chooseItems:async(title,items)=>{
   assert.equal(items[0].value,'back');
   if(scenario==='history')return ++menus===1?'history':'back';
   if(title===uiText(locale,'copy.confirm')){assert.ok(reviewed);return scenario==='cancel-confirm'?'back':'copy';}
   return ++menus===1?'new':'back';
  },show:async(title,text,primary)=>{
   shown.push({title,text});
   if(primary){assert.ok(text.includes(f.destination));assert.ok(text.includes('.env.example'));assert.ok(text.includes('binary.dat'));
    reviewed=true;await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});if(scenario!=='cancel-page')await primary.run();}
  },notice:value=>notices.push(value),runPreparation:async(title,task)=>{
   const result=await task(new AbortController().signal,()=>{});
   if(title===uiText(locale,'copy.running')){copied=true;if(scenario==='stale-completed')current=false;}
   return result;
  }});t.after(()=>ui.close());
 const command=new HostCommands(ui.commands),run=()=>command.execute('/save folder '+f.workId,f.conversation);
 if(scenario.startsWith('stale'))await assert.rejects(run(),error=>{assert.ok(error.message.includes(f.destination));assert.ok(error.message.includes(uiText(locale,scenario==='stale-completed'?'copy.complete':'copy.incompleteHelp',{path:JSON.stringify(f.destination)})));return true;});
 else assert.equal(await run(),scenario==='healthy'?'completed':'cancelled');
 assert.deepEqual(f.c.inspectConversation(f.conversation).draft,before);
 const records=f.c.listReviewedFolderCopies(f.workId);
 if(scenario==='healthy'||scenario==='stale-completed'||scenario==='history'){assert.equal(records[0].state,'COPIED');assert.ok((await fs.stat(f.destination)).isDirectory());}
 else if(scenario==='stale-partial'){assert.equal(records[0].state,'INCOMPLETE');assert.equal(copied,false);}
 else {assert.deepEqual(records,[]);await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});}
 assert.equal(notices.length,scenario==='healthy'?1:0);assert.ok(!scenario.startsWith('stale')||!shown.some(row=>row.title===uiText(locale,'copy.completeTitle')));f.pass();
});

for(const locale of ['en','ko'])test('retained copy history stays reachable when current result is unready · '+locale,async t=>{
 const f=await folderCopyWorld(t),prepared=await f.c.prepareReviewedFolderCopy({workId:f.workId,destination:f.destination});
 await prepared.copy(new AbortController().signal,()=>{});assert.equal(f.c.inspectChangeResult(f.workId).reviewReady,false);
 let shown=0;const calls=[],draft=f.c.inspectConversation(f.conversation).draft;
 await reviewChangeResult({controller:f.c,locale:()=>locale,isCurrent:()=>true,
  show:async(_title,_text,primary)=>{if(++shown===1)await primary.run();},
  choose:async()=>assert.fail('Use stable values'),chooseItems:async(_title,items)=>{assert.ok(items.some(item=>item.value==='/save folder-history '+f.workId));assert.ok(!items.some(item=>item.value==='/save folder '+f.workId));return'/save folder-history '+f.workId;},
  execute:async command=>{calls.push(command);return'completed';},
 },f.workId,f.conversation,()=>{});
 assert.deepEqual(calls,['/save folder-history '+f.workId]);assert.deepEqual(f.c.inspectConversation(f.conversation).draft,draft);f.pass();
});

for(const locale of ['en','ko'])test('an existing copy destination explains the cause and next action before technical details · '+locale,async t=>{
 const f=await folderCopyWorld(t);await fs.mkdir(f.destination);await fs.writeFile(path.join(f.destination,'keep.txt'),'Owner content');
 let menus=0;const shown=[],notices=[],inputs=[],draft=f.c.inspectConversation(f.conversation).draft;
 const ui=sourceSaveCommands({controller:f.c,isCurrent:()=>true,locale:()=>locale,input:async(_title,value)=>{
  inputs.push(value);return inputs.length===1?f.destination:undefined;
 },
  choose:async()=>assert.fail('Use stable values'),chooseItems:async()=>++menus<=2?'new':'back',
  show:async(title,text)=>shown.push({title,text}),notice:text=>notices.push(text)});
 try{assert.equal(await new HostCommands(ui.commands).execute('/save folder '+f.workId,f.conversation),'cancelled');}finally{await ui.close();}
 assert.equal(shown.length,1);assert.equal(shown[0].title,uiText(locale,'copy.unavailable'));
 assert.deepEqual(inputs,['',f.destination]);
 const cause=uiText(locale,'copy.refusal.exists'),details=uiText(locale,'copy.diagnostics');
 assert.ok(shown[0].text.includes(cause));assert.ok(shown[0].text.indexOf(cause)<shown[0].text.indexOf(details));
 assert.ok(shown[0].text.includes(uiText(locale,'copy.noEffect')));assert.ok(shown[0].text.includes('Destination already exists'));
 assert.equal(await fs.readFile(path.join(f.destination,'keep.txt'),'utf8'),'Owner content');assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
 assert.deepEqual(f.c.inspectConversation(f.conversation).draft,draft);assert.deepEqual(notices,[]);f.pass();
});
