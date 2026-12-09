/** Actual filesystem/controller/registered-command path; no model, engine, Git or network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {projectCommands} from '../../dist/ui/project-commands.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
async function world(t){
 const root=await temporaryDirectory('project-create'),home=path.join(root,'home'),c=await openController({installationHome:home});let passed=false;
 t.after(async()=>{await c.close();if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained project creation '+root);});
 const conversation=c.createConversation().conversationId;c.setDraft({conversationId:conversation,expectedRevision:0,text:'한글 제품 요구사항 · unsent'});
 return{root,home,c,conversation,pass:()=>passed=true};
}
for(const locale of ['en','ko'])test('create empty product folder → register → attach preserves prompt · '+locale,async t=>{
 const f=await world(t),destination=path.join(f.root,'나의 앱'),notices=[];let menus=0,inputs=0;
 f.c.setConversationLanguage({conversationId:f.conversation,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
 const before=f.c.inspectConversation(f.conversation),host={controller:f.c,hostLanguage:locale,initialDirectory:f.root,isCurrent:()=>true,
  choose:async()=>assert.fail('Use exact values'),chooseItems:async(_title,items)=>{
   if(++menus===1){assert.ok(items.some(item=>item.value==='create'));assert.ok(items.some(item=>item.value==='register'));return'create';}
   assert.deepEqual(items.map(item=>item.value),['back','create','directory']);
   await assert.rejects(fs.stat(destination),error=>error.code==='ENOENT');return'create';},
  input:async(_title,value)=>++inputs===1?'나의 앱':(assert.equal(value,destination),value),
  notice:text=>notices.push(text),refresh:async id=>assert.equal(id,f.conversation),show:async()=>assert.fail('Successful create showed failure')};
 await new HostCommands(projectCommands(host)).execute('/project',f.conversation);
 assert.deepEqual(await fs.readdir(destination),[]);assert.equal((await fs.stat(destination)).mode&0o777,0o700);
 const project=f.c.listProjects()[0];assert.equal(project.sourceRoot,destination);assert.equal(project.id,'project');
 const after=f.c.inspectConversation(f.conversation);assert.equal(after.projectId,project.id);assert.equal(after.draft.text,before.draft.text);
 assert.equal(notices.length,2);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM works').n,0);f.pass();
});
test('cancel before creation allocates no folder or registration',async t=>{
 const f=await world(t),before=f.c.inspectConversation(f.conversation),choices=['create','back',undefined];let input=0;
 const command=new HostCommands(projectCommands({controller:f.c,isCurrent:()=>true,initialDirectory:f.root,choose:async()=>assert.fail(),chooseItems:async()=>choices.shift(),
  input:async(_title,value)=>++input===1?'my-app':value,notice:()=>assert.fail(),refresh:async()=>assert.fail()}));
 assert.equal(await command.execute('/project',f.conversation),'cancelled');
 await assert.rejects(fs.stat(path.join(f.root,'my-app')),error=>error.code==='ENOENT');assert.deepEqual(f.c.listProjects(),[]);assert.deepEqual(f.c.inspectConversation(f.conversation),before);f.pass();
});
test('existing folder, duplicate ID, private root and invalid profile refuse without modifying contents',async t=>{
 const f=await world(t),existing=path.join(f.root,'existing');await fs.mkdir(existing);await fs.writeFile(path.join(existing,'keep.txt'),'original');
 await assert.rejects(f.c.createProject({id:'existing',sourceRoot:existing}),error=>error.code==='EEXIST');
 await f.c.registerProject({id:'taken',sourceRoot:existing});
 await assert.rejects(f.c.createProject({id:'taken',sourceRoot:path.join(f.root,'new')}),error=>error.code==='PROJECT_REBIND');
 await assert.rejects(f.c.createProject({id:'private',sourceRoot:path.join(f.home,'new')}),error=>error.code==='PROJECT_ROOT');
 assert.throws(()=>f.c.createProject({id:'bad',sourceRoot:path.join(f.root,'invalid'),captureProfile:{maxEntries:0}}));
 await assert.rejects(fs.stat(path.join(f.root,'new')),error=>error.code==='ENOENT');await assert.rejects(fs.stat(path.join(f.home,'new')),error=>error.code==='ENOENT');
 assert.equal(await fs.readFile(path.join(existing,'keep.txt'),'utf8'),'original');assert.equal(f.c.listProjects().length,1);f.pass();
});
test('a source refusal before filesystem admission creates nothing',async t=>{
 const f=await world(t),destination=path.join(f.root,'cancelled');
 assert.throws(()=>f.c.createProject({id:'cancelled',sourceRoot:destination},()=>{throw Error('Source changed');}),/Source changed/);
 await assert.rejects(fs.stat(destination),error=>error.code==='ENOENT');assert.deepEqual(f.c.listProjects(),[]);f.pass();
});
test('failed registration retains and names only the new empty folder',async t=>{
 const f=await world(t),destination=path.join(f.root,'retained');
 f.c.registerProject=async()=>{throw Error('Controlled registration failure');};
 await assert.rejects(f.c.createProject({id:'retained',sourceRoot:destination}),error=>{
  assert.equal(error.code,'PROJECT_CREATED_NOT_REGISTERED');assert.ok(error.message.includes(destination));assert.match(error.recovery,/retained/);return true;});
 assert.deepEqual(await fs.readdir(destination),[]);assert.deepEqual(f.c.listProjects(),[]);f.pass();
});
test('attachment refusal preserves created registration, goal, scope and original prompt',async t=>{
 const f=await world(t),goal=f.c.createGoal({endpoint:'response',conversationId:f.conversation,objective:'Keep original scope',criteria:['Keep prompt']}),before=f.c.inspectConversation(f.conversation),goalBefore=f.c.inspectGoal(goal.goalId);
 let menus=0,input=0;const destination=path.join(f.root,'new-product');
 const command=new HostCommands(projectCommands({controller:f.c,isCurrent:()=>true,initialDirectory:f.root,choose:async()=>assert.fail(),chooseItems:async()=>++menus===1?'create':'create',
  input:async(_title,value)=>++input===1?'new-product':value,notice(){},refresh:async()=>assert.fail()}));
 await assert.rejects(command.execute('/project',f.conversation),error=>error.code==='PROJECT_GOAL_PENDING');
 assert.equal(f.c.listProjects()[0].sourceRoot,destination);assert.deepEqual(f.c.inspectConversation(f.conversation),before);assert.deepEqual(f.c.inspectGoal(goal.goalId),goalBefore);f.pass();
});

test('coercible identifiers and trailing-slash destinations refuse before folder creation',async t=>{
 const f=await world(t),destination=path.join(f.root,'absent');
 assert.throws(()=>f.c.createProject({id:{toString:()=> 'valid-looking'},sourceRoot:destination}),/literal string/);
 assert.throws(()=>f.c.createProject({id:'absent',sourceRoot:destination+'/'}),error=>error.code==='PROJECT_CREATE_PATH');
 await assert.rejects(fs.stat(destination),error=>error.code==='ENOENT');assert.deepEqual(f.c.listProjects(),[]);f.pass();
});

test('source change after mkdir preserves its partial outcome without showing another pane',async t=>{
 const f=await world(t),destination=path.join(f.root,'created'),mkdir=fs.mkdir;let current=true,inputs=0,menus=0;
 t.mock.method(fs,'mkdir',async(...args)=>{const result=await mkdir(...args);if(args[0]===destination)current=false;return result;});
 const command=new HostCommands(projectCommands({controller:f.c,isCurrent:()=>current,initialDirectory:f.root,choose:async()=>assert.fail(),
  chooseItems:async()=>++menus===1?'create':'create',input:async(_title,value)=>++inputs===1?'created':value,
  show:async()=>assert.fail('Stale view must not show another pane'),notice:()=>assert.fail('Stale notice'),refresh:async()=>assert.fail()}));
 await assert.rejects(command.execute('/project',f.conversation),error=>{
  assert.equal(error.code,'PROJECT_CREATED_NOT_REGISTERED');assert.ok(error.message.includes(destination));return true;});
 assert.deepEqual(await fs.readdir(destination),[]);assert.deepEqual(f.c.listProjects(),[]);assert.equal(f.c.inspectConversation(f.conversation).draft.text,'한글 제품 요구사항 · unsent');f.pass();
});

test('controller close joins an in-flight mkdir and retains the unregistered folder',async t=>{
 const f=await world(t),destination=path.join(f.root,'closing'),mkdir=fs.mkdir;let closing;
 t.mock.method(fs,'mkdir',async(...args)=>{const result=await mkdir(...args);if(args[0]===destination)closing=f.c.close();return result;});
 await assert.rejects(f.c.createProject({id:'closing',sourceRoot:destination}),error=>error.code==='PROJECT_CREATED_NOT_REGISTERED');
 assert.ok(closing);await closing;assert.deepEqual(await fs.readdir(destination),[]);f.pass();
});

for(const locale of ['en','ko'])for(const stage of ['attachment-entry','attachment-complete','refresh'])test(`created registration remains attributable after a changed view · ${locale} · ${stage}`,async t=>{
 const f=await world(t),destination=path.join(f.root,'new-app'),notices=[];let current=true,inputs=0;
 f.c.setConversationLanguage({conversationId:f.conversation,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
 const before=f.c.inspectConversation(f.conversation),attach=f.c.changeConversationProject.bind(f.c);
 t.mock.method(f.c,'changeConversationProject',async(...args)=>{
  if(stage==='attachment-entry')current=false;
  const result=await attach(...args);if(stage==='attachment-complete')current=false;return result;
 });
 const commands=new HostCommands(projectCommands({controller:f.c,isCurrent:()=>current,initialDirectory:f.root,hostLanguage:locale,
  choose:async()=>assert.fail('Stable values'),chooseItems:async()=> 'create',input:async()=>++inputs===1?'new-app':destination,
  notice:value=>{assert.equal(current,true,'No notice in another pane');notices.push(value);},refresh:async()=>{current=false;throw Error('Controlled refresh unavailable');}}));
 await assert.rejects(commands.execute('/project',f.conversation),error=>{
  assert.equal(error.code,stage==='attachment-entry'?'PROJECT_CREATED_NOT_ATTACHED':'PROJECT_CREATED_ATTACHED_VIEW_CHANGED');
  assert.ok(error.message.includes(destination));assert.ok(error.message.includes('new-app'));assert.ok(error.recovery.includes('/project'));return true;
 });
 assert.deepEqual(await fs.readdir(destination),[]);assert.equal(f.c.listProjects()[0].sourceRoot,destination);
 const after=f.c.inspectConversation(f.conversation);assert.equal(after.projectId,stage==='attachment-entry'?null:'new-app');
 assert.deepEqual(after.draft,before.draft);assert.equal(notices.length,stage==='refresh'?2:1);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM works').n,0);f.pass();
});

for(const stage of ['registration-complete','attachment-entry','attachment-complete'])test('existing-folder registration keeps its partial outcome · '+stage,async t=>{
 const f=await world(t),destination=path.join(f.root,'existing');await fs.mkdir(destination);let current=true,inputs=0;
 const register=f.c.registerProject.bind(f.c),attach=f.c.changeConversationProject.bind(f.c);
 f.c.registerProject=async(...args)=>{const result=await register(...args);if(stage==='registration-complete')current=false;return result;};
 f.c.changeConversationProject=async(...args)=>{if(stage==='attachment-entry')current=false;const result=await attach(...args);if(stage==='attachment-complete')current=false;return result;};
 const commands=new HostCommands(projectCommands({controller:f.c,isCurrent:()=>current,choose:async()=>assert.fail(),chooseItems:async()=> 'register',
  input:async()=>++inputs===1?destination:'existing',notice(){assert.equal(current,true);},refresh:async()=>assert.fail('Changed view refreshed')}));
 await assert.rejects(commands.execute('/project',f.conversation),error=>{assert.equal(error.code,stage==='attachment-complete'?'PROJECT_REGISTERED_ATTACHED_VIEW_CHANGED':'PROJECT_REGISTERED_NOT_ATTACHED');assert.ok(error.message.includes(destination));assert.ok(error.recovery.includes('/project'));return true;});
 assert.equal(f.c.listProjects()[0].sourceRoot,destination);assert.equal(f.c.inspectConversation(f.conversation).projectId,stage==='attachment-complete'?'existing':null);f.pass();
});
