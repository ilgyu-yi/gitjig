import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {ApplicationModels} from '../../dist/app/models.js';
import {ApplicationSettings} from '../../dist/app/settings.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {modelCommands} from '../../dist/ui/model-commands.js';
import {modelRouteDetails,orderAccountProviders} from '../../dist/ui/model-route-presentation.js';
import {ApplicationStartup} from '../../dist/app/startup.js';
import {configurationCommands} from '../../dist/ui/configuration-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
async function world(t){const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-model-commands-'))),c=await openController({installationHome:path.join(root,'home')}),accounts=ApplicationAccounts.open(c),models=new ApplicationModels(c),settings=ApplicationSettings.open(c);t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});await accounts.configure({providers:{'picker-fixture':{api:'openai-completions',baseUrl:'http://127.0.0.1:9/v1',models:[{id:'alpha',reasoning:true},{id:'beta',reasoning:true}]}}});const a=await models.newConversation(),b=await models.newConversation();c.setDraft({conversationId:a.conversationId,expectedRevision:0,text:'Retain 한국어 draft'});return {root,c,accounts,models,settings,a,b};}
function host(f,choices=[],extra={}){const shown=[],notices=[],h={hostLanguage:'en',controller:f.c,accounts:f.accounts,models:f.models,isCurrent:()=>true,choose:async(_title,rows)=>{const next=choices.shift();if(typeof next==='function')return next(rows);if(next===undefined)return;assert.ok(rows.includes(next),'Missing '+next);return next;},show:async(title,text)=>shown.push({title,text}),notice:text=>notices.push(text),...extra},ui=modelCommands(h),registry=new HostCommands([...ui.commands,...configurationCommands({...h,settings:f.settings,input:async()=>undefined,apply(){},assertPresentationChange(){},commandKey:'ctrl+g'}).map(command=>({...command,run:(...args)=>ui.track(command.run(...args))}))]);return {h,ui,registry,shown,notices,run:(command='/model')=>registry.execute(command,f.a.conversationId)};}
const choice=(f,id=f.a.conversationId)=>f.c.getConversationModelChoice(id);
test('model diagnostics stay read-only, application-scoped and separate from model references; selection works before login',async t=>{
 const f=await world(t),before=choice(f),h=host(f,['Inspect model routes and application scope','Cancel']);assert.equal(await h.run(),'cancelled');assert.deepEqual(choice(f),before);const detail=h.shown[0].text;assert.match(detail,/Current conversation model · not selected/);assert.match(detail,/claude-bridge.*inactive in this session/);assert.match(detail,/Approved project settings/);assert.doesNotMatch(detail,/relaunch|then restart/);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM works').n,0);assert.equal(f.c.inspectConversation(f.a.conversationId).draft.text,'Retain 한국어 draft');await h.ui.close();
 const select=host(f,['picker-fixture/alpha']);await select.run();assert.equal(choice(f).modelId,'alpha');assert.equal(choice(f,f.b.conversationId).kind,'unbound');assert.equal((await f.models.list()).default.model,null);assert.equal((await f.accounts.status()).some(account=>account.stored),false);await select.ui.close();
});
test('future default picker exposes the same diagnostics and changes no current choice on cancel',async t=>{
 const f=await world(t),before=choice(f),h=host(f,['Inspect model routes and application scope','Cancel']);assert.equal(await h.run('/model-default'),'cancelled');assert.equal(h.shown.length,1);assert.deepEqual(choice(f),before);assert.equal((await f.models.list()).default.model,null);await h.ui.close();
});
test('model pickers rank a locally connected route above a disconnected saved default', async t => {
 const f = await world(t);
 await f.accounts.setDefault('picker-fixture','alpha');
 await f.accounts.configure({providers:{
  'picker-fixture':{api:'openai-completions',baseUrl:'http://127.0.0.1:9/v1',models:[{id:'alpha'}]},
  'connected-fixture':{api:'openai-completions',baseUrl:'http://127.0.0.1:9/v1',apiKey:'fixture-only',models:[{id:'ready'}]},
 }});
 const seen = [];
 const h = host(f, [], { chooseItems: async (title, items) => {
  seen.push(title);
  assert.equal(items[0].value,'model:connected-fixture/ready');
  assert.match(items[0].label,/credentials in app model configuration/);
  assert.match(items.find(item=>item.value==='model:picker-fixture/alpha').label,/no app credentials/);
 } });
 assert.equal(await h.run('/model'),'cancelled');
 assert.equal(await h.run('/model-default'),'cancelled');
 assert.equal(seen.length,2);
 assert.equal((await f.models.list()).default.model,'alpha');
 assert.equal(choice(f).kind,'unbound');
 await h.ui.close();
});
test('navigation during picker or catalogue wait refuses without touching either conversation choice',async t=>{
 const f=await world(t),before=choice(f);let current=true;const h=host(f,[()=>{current=false;return 'picker-fixture/alpha';}],{isCurrent:()=>current});await assert.rejects(h.run(),/source changed/);assert.deepEqual(choice(f),before);await h.ui.close();
 current=true;const list=f.accounts.models.bind(f.accounts);let enter,release;const began=new Promise(r=>enter=r),gate=new Promise(r=>release=r);f.accounts.models=async(...args)=>{const result=await list(...args);enter();await gate;return result;};const delayed=host(f,[],{isCurrent:()=>current}),pending=delayed.run();await began;current=false;release();await assert.rejects(pending,/source changed/);assert.equal(delayed.shown.length,0);assert.deepEqual(choice(f),before);await delayed.ui.close();
});
for(const locale of ['en','ko'])for(const purpose of ['goal','retained-input'])
test(`model selection names only its actual continuation route · ${locale} · ${purpose}`,async t=>{
    const f=await world(t),cid=f.a.conversationId;
    f.c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
    const h=host(f);let checks=0;
    try{
        assert.equal(await h.registry.execute('/model picker-fixture/alpha',cid,{modelSelectionGuard(){checks++;},
            ...(purpose==='goal'?{goalSetupCurrent:()=>true}:{modelSelectionNotice:'retained-input'})}),'completed');
        assert.ok(checks>0);assert.deepEqual(h.notices,[uiText(locale,purpose==='goal'?'model.selected':'input.recoveryModelSelected')]);
        assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);
    }finally{await h.ui.close();}
});
test('a completed retained-request model choice never posts feedback in a changed language', async t => {
    const f = await world(t), cid = f.a.conversationId;
    const h = host(f);
    const select = f.models.select.bind(f.models);
    f.models.select = async (...args) => {
        const receipt = await select(...args);
        f.c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:'ko'});
        return receipt;
    };
    try {
        assert.equal(await h.registry.execute('/model picker-fixture/alpha',cid,{modelSelectionGuard() {},modelSelectionNotice:'retained-input'}),'completed');
        assert.equal(choice(f).modelId,'alpha');
        assert.deepEqual(h.notices,[]);
    } finally {
        await h.ui.close();
    }
});
test('source change during model resolution, controller reclamation or final write refuses before choice mutation',async t=>{
 for(const boundary of ['choice','reclaim','transaction']){const f=await world(t),before=choice(f);let current=true;const h=host(f,[],{isCurrent:()=>current});if(boundary==='choice'){const resolve=f.models.choice.bind(f.models);f.models.choice=async(...args)=>{const result=await resolve(...args);current=false;return result;};}else{const reclaim=f.c.completed.reclaim.bind(f.c.completed);f.c.completed.reclaim=async(...args)=>{await reclaim(...args);if(boundary==='reclaim')current=false;else{const tx=f.c.store.tx.bind(f.c.store);f.c.store.tx=body=>{current=false;return tx(body);};}};}
 await assert.rejects(h.run('/model picker-fixture/alpha'),/source changed/);assert.deepEqual(choice(f),before);assert.equal(f.c.inspectConversation(f.a.conversationId).draft.text,'Retain 한국어 draft');assert.equal(h.notices.length,0);await h.ui.close();}
});
test('close drains a delayed selection and refuses its late write and notice',async t=>{
 const f=await world(t),before=choice(f),resolve=f.models.choice.bind(f.models);let enter,release;const began=new Promise(r=>enter=r),gate=new Promise(r=>release=r);f.models.choice=async(...args)=>{const result=await resolve(...args);enter();await gate;return result;};const h=host(f),pending=h.run('/model picker-fixture/alpha');void pending.catch(()=>{});await began;let closed=false;const closing=h.ui.close().then(()=>closed=true);await new Promise(r=>setImmediate(r));assert.equal(closed,false);release();await closing;await assert.rejects(pending,/source changed/);assert.deepEqual(choice(f),before);assert.equal(h.notices.length,0);
});
test('thinking and next model preserve original source guards and do not retarget siblings',async t=>{
 const f=await world(t),initial=host(f);await initial.run('/model picker-fixture/alpha');await initial.ui.close();const before=choice(f),h=host(f,[()=>{current=false;return 'high';}],{isCurrent:()=>current});let current=true;await assert.rejects(h.run('/thinking'),/source changed/);assert.deepEqual(choice(f),before);await h.ui.close();
 await f.accounts.setScope(['picker-fixture/alpha','picker-fixture/beta']);current=true;const reclaim=f.c.completed.reclaim.bind(f.c.completed);f.c.completed.reclaim=async(...args)=>{await reclaim(...args);current=false;};const cycling=host(f,[],{isCurrent:()=>current});await assert.rejects(cycling.run('/model-next'),/target changed/);assert.deepEqual(choice(f),before);assert.equal(choice(f,f.b.conversationId).kind,'unbound');await cycling.ui.close();
});
test('explicit malformed, missing or unavailable bridge references never alter current choice',async t=>{
 const f=await world(t),h=host(f),before=choice(f);for(const reference of ['invalid','picker-fixture/absent','claude-bridge/absent'])await assert.rejects(h.run('/model '+reference));assert.deepEqual(choice(f),before);await h.ui.close();
});
test('application diagnostic scope remains distinct from approved project defaults and does not gate manual choice',async t=>{
 const f=await world(t),project=path.join(f.root,'project');await fs.mkdir(project);await f.c.registerProject({id:'p',sourceRoot:project});await f.accounts.setDefault('picker-fixture','alpha');await f.accounts.setScope(['picker-fixture/alpha']);f.settings.approveProject('p');await fs.mkdir(path.join(project,'.gitjig'));await fs.writeFile(path.join(project,'.gitjig/settings.json'),JSON.stringify({defaultProvider:'picker-fixture',defaultModel:'beta',enabledModels:['picker-fixture/beta']}));f.a=await f.models.newConversation({projectId:'p'});assert.equal(choice(f).modelId,'beta');const h=host(f,[rows=>{
  assert.ok(rows[0]==='picker-fixture/alpha'||rows[0]==='picker-fixture/beta');
  assert.equal(rows[1],'Inspect model routes and application scope');
  return rows[1];
 },'picker-fixture/alpha']);await h.run();const detail=h.shown[0].text;assert.match(detail,/Current conversation model · picker-fixture\/beta/);assert.match(detail,/Saved application default for new conversations · picker-fixture\/alpha/);assert.match(detail,/Application cycling patterns.*\npicker-fixture\/alpha/);assert.match(detail,/Approved project settings/);assert.equal(choice(f).modelId,'alpha');assert.equal((await f.models.list()).default.model,'alpha');await h.ui.close();
});
test('route details keep current catalogue, saved bridge changes and external account facts distinct', async t => {
 const f = await world(t), catalogue = await f.models.list();
 const startup = await ApplicationStartup.open(f.c).inspect();
 const model = {kind:'managed', provider:'picker-fixture', modelId:'alpha', thinkingLevel:'off', revision:1};
 const oauth = [{provider:'picker-fixture', stored:'oauth', configured:false, verification:'not-checked', methods:[]}];
 const view = (bridgeCatalogue, activation, choice = model, accounts = oauth, external = undefined) =>
  modelRouteDetails({...catalogue, bridgeCatalogue}, choice, accounts, {...startup, activation:{bridge:activation,runtime:'current'}}, 'en', external);
 const pending = view('listed','relaunch');
 assert.match(pending,/catalogue loaded in this session/);
 assert.match(pending,/Saved bridge changes take effect when you reopen/);
 assert.match(pending,/picker-fixture · OAuth sign-in stored/);
 assert.doesNotMatch(pending,/Use \/login/);
 const unavailable = view('unavailable','current',model,[{...oauth[0],stored:null}]);
 assert.match(unavailable,/catalogue unavailable/);
 assert.match(unavailable,/Use \/setup inspect/);
 assert.match(unavailable,/Use \/login to connect this provider/);
 assert.doesNotMatch(unavailable,/relaunch/);
 assert.match(view('unavailable','current',model,[]),/app credential status unavailable/);
 const unlisted = view('listed','current',{...model, modelId:'absent'},[]);
 assert.match(unlisted,/selected model is absent from this catalogue/);
 assert.doesNotMatch(unlisted,/Use \/login/);

 const notConfigured = view('inactive','current');
 assert.match(notConfigured,/existing Claude Code login, open \/bridge/);
 assert.doesNotMatch(notConfigured,/relaunch/);
 const external = view('inactive','relaunch',{kind:'unbound',reason:'opaque',revision:1},[],{provider:'external',modelId:'retained'});
 assert.match(external,/Current conversation model · external\/retained/);
 assert.match(external,/external model profile/);
 assert.doesNotMatch(external,/Use \/login|Saved bridge changes/);
 const claude = view('listed','current',{...model,provider:'claude-bridge'});
 assert.match(claude,/external Claude Code account/);
 assert.doesNotMatch(claude,/OAuth sign-in stored|Use \/login/);
});

test('default diagnostic forms retain exact saved-preference byte guards',async t=>{
 const f=await world(t);await f.accounts.setDefault('picker-fixture','alpha');const file=path.join(f.c.applicationHome(),'config/settings.json'),before=await fs.readFile(file,'utf8'),h=host(f,['Inspect model routes and application scope','picker-fixture/beta'],{show:async()=>fs.writeFile(file,before+'\n')});await assert.rejects(h.run('/model-default'),/changed while editing/);assert.equal(await fs.readFile(file,'utf8'),before+'\n');assert.equal((await f.models.list()).default.model,'alpha');await h.ui.close();
});
test('close also joins delayed model completions and discards their late catalogue rows',async t=>{
 const f=await world(t),list=f.accounts.models.bind(f.accounts);let enter,release;const began=new Promise(r=>enter=r),gate=new Promise(r=>release=r);f.accounts.models=async(...args)=>{const result=await list(...args);enter();await gate;return result;};const h=host(f),pending=h.ui.commands.find(command=>command.name==='model').getArgumentCompletions('picker-fixture/');await began;let closed=false;const closing=h.ui.close().then(()=>closed=true);await new Promise(r=>setImmediate(r));assert.equal(closed,false);release();assert.deepEqual(await pending,[]);await closing;
});

test('host quiescence precedes delayed choice release and prevents authorized dependent resumption',async t=>{
 const f=await world(t),before=choice(f),ordinary=f.c.ordinary,resume=ordinary.resumeAuthorized.bind(ordinary);let resumes=0;ordinary.resumeAuthorized=()=>{resumes++;return resume();};ordinary.resumeAuthorized();const baseline=resumes,reclaim=f.c.completed.reclaim.bind(f.c.completed);let enter,release;const began=new Promise(r=>enter=r),gate=new Promise(r=>release=r);f.c.completed.reclaim=async(...args)=>{await reclaim(...args);enter();await gate;};const h=host(f),pending=h.run('/model picker-fixture/alpha');void pending.catch(()=>{});await began;f.c.quiesceInteractionHost();const closing=h.ui.close();release();await closing;await assert.rejects(pending,/source changed/);assert.equal(resumes,baseline,'releasing the model lifecycle must not request any dependent continuation after quiescence');assert.equal(ordinary.quiesced,true);assert.deepEqual(choice(f),before);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM works').n,0);await f.c.settleInteractionHost({identities:[]});
});
test('goal interruption write failure cannot skip immediate aborts or owned host cleanup',async t=>{
 const f=await world(t),goal=f.c.createGoal({endpoint:'response',conversationId:f.a.conversationId,objective:'Observe retained fixture',criteria:['Retain exact original'],turnLimit:2});f.c.store.run("UPDATE goals SET state='ACTIVE' WHERE id=?",goal.goalId);const signal=new AbortController(),handle=new AbortController();f.c.goals.signals.set(goal.goalId,signal);f.c.goals.handles.set(goal.goalId,new Map([['fixture',{abort:handle}]]));const completed=f.c.completed,close=completed.close.bind(completed);let closed=false;completed.close=async()=>{closed=true;return close();};const run=f.c.store.run.bind(f.c.store),failure=Error('CONTROLLED_GOAL_INTERRUPTION_WRITE');f.c.store.run=(sql,...args)=>{if(sql.startsWith('UPDATE goals SET'))throw failure;return run(sql,...args);};try{assert.doesNotThrow(()=>f.c.quiesceInteractionHost());assert.equal(signal.signal.aborted,true);assert.equal(handle.signal.aborted,true);await assert.rejects(f.c.settleInteractionHost({identities:[]}),error=>error===failure);assert.equal(closed,true);assert.equal(f.c.store.one('SELECT state FROM goals WHERE id=?',goal.goalId).state,'ACTIVE');}finally{f.c.store.run=run;}
});

test('model prefix completion opens ordinary selection while explicit repair remains available',async t=>{
 const f=await world(t),h=host(f),before=choice(f),draft=f.c.inspectConversation(f.a.conversationId).draft;
 try{
  for(const text of ['/mod','/ㅡㅐㅇ']){
   const suggestions=await h.registry.autocomplete.getSuggestions([text],0,text.length,{signal:new AbortController().signal});
   assert.equal(suggestions.items[0].value,'model');
   const completed=h.registry.autocomplete.applyCompletion([text],0,text.length,suggestions.items[0],suggestions.prefix);
   assert.deepEqual(completed.lines,['/model ']);
   assert.equal(await h.run(completed.lines[0]),'cancelled');
   assert.deepEqual(h.shown,[],'Ordinary selection must not open configuration repair');
  }
  assert.equal(await h.run('/model-repair'),'completed');
  assert.ok(h.shown.some(view=>view.title==='Model/account recovery · exact files'));
  assert.deepEqual(choice(f),before);
  assert.deepEqual(f.c.inspectConversation(f.a.conversationId).draft,draft);
 }finally{await h.ui.close();}
});

test('account provider choices lead with common sign-in providers and with saved accounts for sign-out',()=>{
 const accounts=['amazon-bedrock','anthropic','azure','google','groq','openai','openrouter','xai'].map(provider=>({provider,stored:provider==='xai'?'api_key':provider==='groq'?'oauth':null}));
 assert.deepEqual(orderAccountProviders(accounts,'login'),['anthropic','openai','google','openrouter','amazon-bedrock','azure','groq','xai']);
 assert.deepEqual(orderAccountProviders(accounts,'logout'),['groq','xai','amazon-bedrock','anthropic','azure','google','openai','openrouter']);
 assert.deepEqual(orderAccountProviders([{provider:'zai'},{provider:'openai'}],'login'),['openai','zai'],'Only listed providers appear');
});
