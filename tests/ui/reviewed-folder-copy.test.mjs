// Registered owner command + actual copy IO; fixture controls quality eligibility, not its certification.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {initTheme} from '@earendil-works/pi-coding-agent';
import {stripTerminalSequences} from '@earendil-works/pi-tui';
import {HostPicker} from '../../dist/ui/host-picker.js';
import {folderCopyWorld} from '../controller/reviewed-folder-copy-fixture.mjs';
import {reviewChangeResult} from '../../dist/ui/change-commands.js';
import {openCopiedProject} from '../../dist/ui/copied-project.js';
import {newConversationAction, IndependentConversationCreated} from '../../dist/ui/new-conversation.js';
import {ApplicationStartup} from '../../dist/app/startup.js';
import {sourceSaveCommands} from '../../dist/ui/source-save-commands.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

async function deliver(f,destination=f.destination){
 const prepared=await f.c.prepareReviewedFolderCopy({workId:f.workId,destination});
 await prepared.copy(new AbortController().signal,()=>{});
 return f.c.listReviewedFolderCopies(f.workId).find(r=>r.destination===destination);
}

function copiedEntry(f,locale,options={}){
 const {c,conversation,workId}=f,notices=[];
 let current=conversation;
 const host={
  controller:c,locale:()=>locale,isCurrent:id=>id===current,choose:async()=>assert.fail('Use stable choices'),
  chooseItems:options.chooseItems??(async()=>assert.fail('Unexpected menu')),execute:async()=>assert.fail('Unexpected delivery'),
  show:options.show??(async(_title,_text,primary)=>primary.run()),
  copiedProject:{
   copyableDraft:options.copyableDraft,
   notice:value=>notices.push(value),input:options.input??(async(_title,suggested)=>suggested),
   openProject:(target,project,validateSource)=>newConversationAction({
    ...host,ready:()=>true,hostLanguage:locale,notice:host.copiedProject.notice,
    create:async(projectId,guard)=>{guard();return c.createConversation({projectId});},
    activate:options.activate??(async id=>{current=id;}),
   },{project,validateSource},target),
  },
 };
 return {host,notices,selected:()=>current,open:()=>openCopiedProject(host,host.copiedProject,
  conversation,workId,c.listReviewedFolderCopies(workId),locale,options.guard??(()=>{}))};
}

for(const locale of ['en','ko'])for(const reason of ['missing','replaced'])test('lost copy never offers to repair the original project · '+locale+' · '+reason,async t=>{
 const f=await folderCopyWorld(t);await deliver(f);
 const before=f.c.inspectConversation(f.conversation),move=()=>fs.rename(f.destination,f.destination+'-kept');
 if(reason==='missing')await move();
 const h=copiedEntry(f,locale,{show:async(_title,_text,primary)=>{await move();await fs.mkdir(f.destination);await primary.run();}});
 await assert.rejects(h.open(),error=>{
  assert.notEqual(error.code,'PROJECT_SOURCE_UNAVAILABLE');
  assert.equal(error.message,uiText(locale,'copy.projectUnavailable',{path:JSON.stringify(f.destination)}));
  return true;
 });
 assert.deepEqual(f.c.inspectConversation(f.conversation),before);
 assert.equal(f.c.listProjects().length,1);assert.equal(f.c.listConversations().length,1);f.pass();
});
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
 if(scenario==='healthy')assert.ok(notices[0].includes('/result '+f.workId));
 if(scenario==='healthy'||scenario==='stale-completed'||scenario==='history'){assert.equal(records[0].state,'COPIED');assert.ok((await fs.stat(f.destination)).isDirectory());}
 else if(scenario==='stale-partial'){assert.equal(records[0].state,'INCOMPLETE');assert.equal(copied,false);}
 else {assert.deepEqual(records,[]);await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});}
 assert.equal(notices.length,scenario==='healthy'?1:0);assert.ok(!scenario.startsWith('stale')||!shown.some(row=>row.title===uiText(locale,'copy.completeTitle')));f.pass();
});

for(const locale of ['en','ko'])for(const stage of ['before','after'])test(locale+' copy cancellation '+stage+' destination creation shows the actual outcome',async t=>{
 const f=await folderCopyWorld(t),abort=new AbortController(),shown=[];
 let started=false,menus=0;
 const mkdir=fs.mkdir,lstat=fs.lstat;
 t.mock.method(fs,'lstat',async(name,...args)=>{
  try{return await lstat(name,...args);}
  finally{if(stage==='before'&&started&&name===f.destination)abort.abort();}
 });
 t.mock.method(fs,'mkdir',async(name,...args)=>{
  const created=await mkdir(name,...args);
  if(stage==='after'&&name===f.destination)abort.abort();
  return created;
 });
 const ui=sourceSaveCommands({controller:f.c,isCurrent:()=>true,locale:()=>locale,
  input:async()=>f.destination,choose:async()=>assert.fail('Use stable choices'),
  chooseItems:async title=>title===uiText(locale,'copy.confirm')?'copy':++menus===1?'new':'back',
  show:async(title,text,primary)=>{if(primary)await primary.run();else shown.push([title,text].join('\n'));},
  notice:()=>assert.fail('No success notice'),runPreparation:async(title,task)=>{
   if(title===uiText(locale,'copy.running'))started=true;
   return task(started?abort.signal:new AbortController().signal,()=>{});
  }});
 t.after(()=>ui.close());
 const command=new HostCommands(ui.commands);
 const outcome=await command.execute('/save folder '+f.workId,f.conversation);
 assert.equal(started,true);
 assert.equal(abort.signal.aborted,true);
 assert.equal(shown.length,1);
 const partial=stage==='after';
 assert.equal(shown[0].includes(uiText(locale,'copy.noEffect')),!partial,shown[0]);
 assert.equal(shown[0].includes(uiText(locale,'copy.incompleteHelp')),partial);
 assert.deepEqual(f.c.listReviewedFolderCopies(f.workId).map(r=>r.state),partial?['INCOMPLETE']:[]);
 assert.equal(outcome,partial?'completed':'cancelled');
 if(partial)assert.deepEqual(await fs.readdir(f.destination),[]);
 else await assert.rejects(fs.stat(f.destination),{code:'ENOENT'});
 f.pass();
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

for(const locale of ['en','ko'])test('result → register a completed copy → back → independent follow-up on current files · '+locale,async t=>{
 const f=await folderCopyWorld(t),{c,workId,conversation}=f;
 const dest=path.join(f.root,'P 한글'),copy=await deliver(f,dest);
 const edit=path.join(dest,'nested','app.cjs');await fs.writeFile(edit,'// edits since delivery');
 const original=c.inspectConversation(conversation),work=c.inspectWork(workId);
 assert.equal(c.inspectChangeResult(workId).reviewReady,false);
 const run=async(registering)=>{
  let inputs=0,reviewed=false;
  const h=copiedEntry(f,locale,{
   copyableDraft:()=>({kind:'request',key:'Ctrl+P'}),
   input:async(_title,suggested,help)=>{
    assert.ok(registering);
    if(++inputs===1){assert.equal(suggested,'');assert.ok(help.includes('"P-2"'));assert.ok(help.includes(dest));return 'P';}
    assert.equal(suggested,'P');
    assert.equal(inputs,2);assert.equal(help,uiText(locale,'project.idTaken',{id:'P'}));return 'next';
   },
   show:async(title,text,primary)=>{
    if(title===uiText(locale,'copy.project')){
     for(const literal of [dest,copy.id,copy.candidateVersion,workId,'next'])assert.ok(text.includes(literal));
     assert.equal(primary.label,uiText(locale,registering?'copy.projectRegister':'copy.projectOpen'));
     if(!registering)assert.ok(text.includes('Ctrl+P N → '+uiText(locale,'newConversation.copyElsewhere')));
     reviewed=true;
    }else assert.equal(title,uiText(locale,'result.title'));
    await primary.run();
   },
   chooseItems:async(_title,items)=>{
    if(items.some(item=>item.value==='copied-project')){
     assert.ok(items.some(item=>item.value==='/save folder-history '+workId));
     assert.ok(!items.some(item=>item.value==='/save folder '+workId));return 'copied-project';
    }
    initTheme('dark',false);
    const picker=new HostPicker(_title,items,()=>{},()=>{},()=>18-8,locale);
    try{
     const frame=picker.render(40).map(stripTerminalSequences).join('').replace(/\s+/gu,'');
     const shortcut='Ctrl+P N → '+uiText(locale,'newConversation.copyElsewhere');
     assert.ok(frame.includes(shortcut.replace(/\s+/gu,'')),frame);
    }finally{picker.dispose();}
    assert.ok(registering&&reviewed);assert.deepEqual(items.map(item=>item.value),['back','open']);return 'back';
   },
  });
  assert.equal(await reviewChangeResult(h.host,workId,conversation,()=>{}),'completed');
  assert.ok(reviewed);assert.equal(inputs,registering?2:0);
  assert.deepEqual(c.inspectConversation(conversation),original);
  assert.deepEqual(c.inspectWork(workId),work);assert.deepEqual(c.listReviewedFolderCopies(workId),[copy]);
  assert.equal(c.listProjects().length,2);assert.equal(c.listProjects().find(p=>p.id==='next').sourceRoot,dest);
  return h;
 };
 const saved=await run(true);assert.equal(saved.selected(),conversation);assert.equal(c.listConversations().length,1);
 assert.ok(saved.notices[0].includes(dest));
 const opened=await run(false);assert.notEqual(opened.selected(),conversation);
 const next=c.inspectConversation(opened.selected());
 assert.equal(next.projectId,'next');assert.equal(next.workId,null);assert.equal(next.draft.text,'');
 assert.equal(c.listConversations().length,2);assert.ok(opened.notices[0].includes('/resume '+conversation));
 assert.equal(await fs.readFile(edit,'utf8'),'// edits since delivery');f.pass();
});

for (const replace of [false, true]) test('copy completion pins the new folder before project entry · ' +
    (replace ? 'replaced' : 'back from registration'), async t => {
    const f = await folderCopyWorld(t), { c, workId, conversation, destination } = f;
    const previous = await deliver(f, path.join(f.root, 'earlier'));
    const before = c.inspectConversation(conversation);
    let prompted = false;
    const { host } = copiedEntry(f, 'en', {
        input: async (_title, suggested, help) => {
            assert.equal(suggested, '');
            assert.ok(help.includes(JSON.stringify(path.basename(destination))));
            prompted = true;
            return undefined;
        },
        chooseItems: async (title, items) => {
            assert.equal(items[0].value, 'back');
            if (title === uiText('en', 'copy.title')) return 'new';
            assert.equal(title, uiText('en', 'copy.confirm'));
            return 'copy';
        },
        show: async (title, _text, primary) => {
            if (title === uiText('en', 'copy.completeTitle')) {
                assert.equal(primary.label, uiText('en', 'copy.projectNow'));
                if (replace) {
                    await fs.rename(destination, destination + '-original');
                    await fs.mkdir(destination);
                }
            } else assert.ok(title.startsWith(uiText('en', 'copy.review')));
            await primary.run();
        },
    });
    const ui = sourceSaveCommands({ ...host, input: async () => destination, notice: host.copiedProject.notice });
    t.after(() => ui.close());
    const run = new HostCommands(ui.commands).execute('/save folder ' + workId, conversation);
    if (replace) await assert.rejects(run, { message: uiText('en', 'copy.projectUnavailable', { path: JSON.stringify(destination) }) });
    else assert.equal(await run, 'completed');
    assert.equal(prompted, !replace);
    assert.deepEqual(c.listReviewedFolderCopies(workId).map(row => [row.state, row.destination]),
        [['COPIED', previous.destination], ['COPIED', destination]]);
    assert.equal(c.listProjects().length, 1);
    assert.equal(c.listConversations().length, 1);
    assert.deepEqual(c.inspectConversation(conversation), before);
    f.pass();
});

test('cancel, stale receipt and competing registration all stop before admitting another project',async t=>{
 const f=await folderCopyWorld(t),{c,workId}=f;
 await deliver(f);const projects=c.listProjects(),before=c.listConversations();
 assert.equal(await copiedEntry(f,'en',{input:async()=>undefined}).open(),'cancelled');
 assert.equal(await copiedEntry(f,'en',{show:async()=>{}}).open(),'cancelled');
 assert.deepEqual(c.listProjects(),projects);
 const row=c.store.one('SELECT data FROM works WHERE id=?',workId);
 const stale=copiedEntry(f,'en',{show:async(_title,_text,primary)=>{
  c.store.run("UPDATE works SET data=json_remove(data,'$.reviewedFolderCopies') WHERE id=?",workId);await primary.run();
 }});
 await assert.rejects(stale.open(),{message:uiText('en','result.changed')});
 assert.deepEqual(c.listProjects(),projects);c.store.run('UPDATE works SET data=? WHERE id=?',row.data,workId);
 const concurrent=copiedEntry(f,'en',{show:async(_title,_text,primary)=>{
  await c.registerProject({id:'other',sourceRoot:f.destination});await primary.run();
 }});
 await assert.rejects(concurrent.open(),{message:uiText('en','project.targetChanged')});
 assert.deepEqual(c.listConversations(),before);assert.equal(c.listProjects().length,2);f.pass();
});

test('choose an exact completed copy and registration, preserving any created conversation on activation failure',async t=>{
 const f=await folderCopyWorld(t),{c}=f;
 await deliver(f);const target=await deliver(f,path.join(f.root,'chosen'));
 for(const id of ['one','two'])await c.registerProject({id,sourceRoot:target.destination});
 const h=copiedEntry(f,'en',{
  input:async()=>assert.fail('Existing registration'),
  chooseItems:async(title,items)=>{
   assert.equal(items[0].value,'back');assert.equal(items.length,3);
   if(title===uiText('en','copy.projectChoose'))return target.id;
   assert.equal(title,uiText('en','copy.projectRegistered'));return 'project:two';
  },
  activate:async()=>{throw Error('Activation interrupted');},
 });
 await assert.rejects(h.open(),error=>{
  assert.ok(error instanceof IndependentConversationCreated);
  assert.equal(c.inspectConversation(error.created.conversationId).projectId,'two');
  assert.ok(error.recovery.includes('/resume '+error.created.conversationId));return true;
 });
 assert.equal(c.listConversations().length,2);assert.equal(c.listProjects().length,3);f.pass();
});

test('a partial delivery is inspectable but unavailable for follow-up',async t=>{
 const f=await folderCopyWorld(t),abort=new AbortController(),mkdir=fs.mkdir;
 const prepared=await f.c.prepareReviewedFolderCopy({workId:f.workId,destination:f.destination});
 t.mock.method(fs,'mkdir',async(name,...args)=>{
  const result=await mkdir(name,...args);if(name===f.destination)abort.abort();return result;
 });
 await assert.rejects(prepared.copy(abort.signal,()=>{}),/did not complete/);
 assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state,'INCOMPLETE');
 let shown=0,checked=false;
 const h=copiedEntry(f,'en',{
  show:async(_title,_text,primary)=>{if(!shown++)await primary.run();},
  chooseItems:async(_title,items)=>{
   assert.ok(items.some(item=>item.value==='/save folder-history '+f.workId));
   assert.ok(!items.some(item=>item.value==='copied-project'));checked=true;return 'back';
  },
 });
 await reviewChangeResult(h.host,f.workId,f.conversation,()=>{});
 assert.ok(checked);assert.equal(f.c.listProjects().length,1);f.pass();
});

test('a completed copy does not override current private runtime separation',async t=>{
 const f=await folderCopyWorld(t);await deliver(f);
 await ApplicationStartup.open(f.c).save({version:1,runtime:{
  dockerBinary:await fs.realpath(process.execPath), dockerContext:'local',
  dockerConfigDirectory:f.destination,image:'sha256:'+'1'.repeat(64),
 }});
 const before=f.c.listProjects();
 await assert.rejects(copiedEntry(f,'en').open(),/disjoint from active startup authority paths and saved setup paths/);
 assert.deepEqual(f.c.listProjects(),before);assert.equal(f.c.listConversations().length,1);f.pass();
});

test('a change of view after registration retains the registration and admits no conversation',async t=>{
 const f=await folderCopyWorld(t);await deliver(f);
 const before=f.c.listConversations();let changed=false;
 const h=copiedEntry(f,'en',{
  guard:()=>{if(changed)throw Error('View changed');},
  chooseItems:async(_title,items)=>{assert.equal(items[0].label,uiText('en','copy.projectKeep'));changed=true;return 'open';},
 });
 await assert.rejects(h.open(),error=>error.code==='PROJECT_REGISTERED_NOT_ATTACHED'&&error.message.includes(f.destination));
 assert.equal(f.c.listProjects().find(p=>p.id==='delivered').sourceRoot,f.destination);
 assert.deepEqual(f.c.listConversations(),before);f.pass();
});
