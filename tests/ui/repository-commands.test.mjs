import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForStep } from './integration-command-fixture.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import {initTheme} from '@earendil-works/pi-coding-agent';
import {stripTerminalSequences} from '@earendil-works/pi-tui';
import {HostPicker} from '../../dist/ui/host-picker.js';
import {repositoryTlsFixture} from '../platform/repository-tls-fixture.mjs';
import {inspectionFixture, HEAD} from '../platform/repository-inspect-fixture.mjs';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedRepositoryConfigurationFixture} from '../../.qualification/controller-testing.js';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
import {editRepositoryProfile} from '../../dist/ui/repository-profile.js';
import {parseRepositoryConfigurationProfile} from '../../dist/platform/configuration-session.js';
import {nativeConfigurationFixture} from '../platform/repository-configuration-fixture.mjs';
async function world(t,options={}){const server=await nativeConfigurationFixture('gitea',options),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-repo-ui-'))),home=path.join(root,'home'),c=await openController({installationHome:home}),source=c.createConversation().conversationId,file=path.join(root,'credential.json');await fs.writeFile(file,'{"token":"fixture-native-token"}',{mode:0o600});configureOwnedRepositoryConfigurationFixture(c,{origin:server.origin,token:'fixture-native-token'});const registered=c.registerRepositoryConfigurationTarget({target:server.target});
 // Controlled owner transport seam; original controller journal and UI remain in use.
 c.configureRepositoryConfigurationCredential=options=>configureOwnedRepositoryConfigurationFixture(c,{...options,origin:server.origin});
 t.after(async()=>{await c.close();await server.close();await fs.rm(root,{recursive:true,force:true});});return {c,server,source,file,targetId:registered.targetId};}
function command(f,choices,inputs=[],hooks={}){const shown=[],notices=[],activity=[],choose=async(title,labels)=>{const next=choices.shift();if(typeof next==='function')return next(title,labels);if(next===undefined)return;const found=labels.find(label=>label.startsWith(next));assert.ok(found,'Missing '+next+' in '+JSON.stringify({title,labels}));return found;},ui=repositoryCommands({controller:f.c,isCurrent:()=>true,choose,input:async(title,value)=>{const next=inputs.shift();return typeof next==='function'?next(title,value):next;},show:async(title,text,primary)=>{shown.push({title,text,primary:primary?.label});await primary?.run();},notice:text=>notices.push(text),withActivity:async(target,describe,task)=>{assert.equal(target,f.source);activity.push(describe('en'));try{return await task();}finally{activity.push(null);}},...hooks});return {ui,shown,notices,activity,run:()=>ui.commands[0].run('',f.source)};}
const ledger=c=>JSON.stringify(['works','runs','sources','budgets','effect_operations','effect_receipts'].map(table=>c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));
test('unknown repository input points back to the usable localized repository menu without dispatch', async t => {
 const f = await world(t), before = ledger(f.c), requests = f.server.requests.length;
 for (const [locale, label] of [['en', /repository command/], ['ko', /저장소 명령/]]) {
  const h = command(f, [], [], { uiLocale: () => locale });
  const entry = h.ui.commands[0];
  await assert.rejects(entry.run('typo private-value', f.source), error => {
   assert.match(error.message, label);
   assert.match(error.message, /\/repo\b/u);
   assert.doesNotMatch(error.message, /\/help repo|private-value/u);
   return true;
  });
  assert.equal('/' + entry.name, '/repo');
  assert.equal(await h.run(), 'cancelled');
  await h.ui.close();
 }
 assert.equal(ledger(f.c), before);
 assert.equal(f.server.requests.length, requests);
});

function koreanPickerFrame(title,items){
 initTheme('dark',false);
 const picker=new HostPicker(title,items,()=>{},()=>{},()=>18-8,'ko');
 try{return picker.render(40).map(stripTerminalSequences).join('\n');}
 finally{picker.dispose();}
}
test('repository audit requires an attempted step or a no-op preview in this revision', async t => {
    const f = await world(t, {intercept({req, state, relative}) {
        if (relative === '/repos/owner/repo' && req.method === 'PATCH')
            state.protection.required_approvals = 3; // a colleague changes the remaining rule
    }});
    const preview = (profile, continuationPlanId) =>
        f.c.previewRepositoryConfiguration({targetId: f.targetId, profile, continuationPlanId});
    const check = async (plan, audit, locale = 'en') => {
        const before = ledger(f.c), calls = f.server.requests.length;
        let prompts = 0;
        const choices = ['plans', 'plan:' + plan.planId, audit ? 'audit' : 'inspect', 'back', 'back', 'close'];
        const h = command(f, [], [], {
            uiLocale: () => locale, chooseItems: async (title, items) => {
                const next = choices.shift();
                if (next === 'inspect' || next === 'audit') {
                    assert.equal(items.some(row => row.value === 'audit'), audit);
                    if (!audit) {
                        assert.match(title, locale === 'ko' ? /당시 설정/ : /saved preview/);
                        assert.ok(items.some(row => row.value === 'revise'));
                    }
                }
                return next;
            },
            input: async () => { prompts++; return undefined; }
        });
        await h.run();
        await h.ui.close();
        assert.deepEqual(choices, []);
        assert.equal(prompts, audit ? 1 : 0);
        if (!audit) {
            assert.ok(h.shown[0].text.includes(plan.planId));
            assert.match(h.shown[0].text, locale === 'ko' ? /당시 설정/ : /saved preview/);
            const result = await f.c.auditRepositoryConfiguration({planId: plan.planId});
            assert.equal(result.complete, false);
            assert.deepEqual(result.steps, []);
            assert.match(result.unknowns[0], /repo plan.*No current settings were read/);
        }
        assert.equal(ledger(f.c), before);
        assert.equal(f.server.requests.length, calls);
    };
    const original = await preview(f.server.profile);
    assert.equal(original.plan.steps.length, 2);
    await check(original, false);
    const partial = await f.c.applyRepositoryConfiguration({planId: original.planId});
    assert.equal(partial.phase, 'PARTIAL');
    await check(partial, true);
    const revised = await preview(f.server.profile, original.planId);
    assert.equal(revised.revision, 2);
    assert.equal(revised.plan.steps.length, 1);
    await check(revised, false, 'ko');
    const noop = await preview({provider: 'gitea', version: 'already-set', repository: f.server.profile.repository});
    assert.equal(noop.plan.steps.length, 0);
    await check(noop, true);
});

test('same-repository plans and registrations remain identifiable on a compact screen',async t=>{
 const f=await world(t);
 const twin=f.c.registerRepositoryConfigurationTarget({target:{...f.server.target,actorUserId:77}}).targetId;
 const first=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});
 const second=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});
 assert.equal(first.phase,'PREVIEWED');assert.equal(second.phase,'PREVIEWED');
 const before=ledger(f.c),requests=f.server.requests.length;
 initTheme('dark',false);
 for(const locale of ['ko','en']){
  const queue=['targets','back','plans','back','close'];
  const h=command(f,[],[],{uiLocale:()=>locale,choose:()=>assert.fail('Use stable identities'),
   chooseItems:async(title,items)=>{
    const next=queue.shift();
    if(next==='back'){
     const picker=new HostPicker(title,items,()=>{},()=>{},()=>10,locale);
     try{
      for(let index=0;index<2;index++){
       if(index)picker.handleInput('\x1b[B');
       const lines=picker.render(40).map(stripTerminalSequences);
       const plans=items[0].value.startsWith('plan:');
       const id=plans ? [second.planId,first.planId][index] : [twin,f.targetId][index];
       const actor=plans||index ? 7 : 77;
       const frame=lines.join('\n');
       assert.ok(lines.some(line=>line.includes('→ #'+id.slice(0,8))),frame);
       assert.ok(frame.includes('#'+id),frame);
       assert.ok(frame.includes(locale==='ko'?'계정 '+actor+' ·':'actor '+actor+' ·'),frame);
       if(plans)assert.ok(frame.includes(locale==='ko'?'리비전 1':'revision 1'),frame);
       assert.ok(frame.includes(f.server.target.apiBase),frame);

      }
      let value;
      const selected=items[1].value;
      const search=new HostPicker(title,items,v=>{value=v},()=>{},()=>10,locale);
      try{
       for(const ch of selected.split(':')[1])search.handleInput(ch);
       search.handleInput('\r');
       assert.equal(value,selected);
      }finally{search.dispose();}
     }finally{picker.dispose();}
    }
    return next;
   },
  });
  assert.equal(await h.run(),'cancelled');assert.deepEqual(queue,[]);await h.ui.close();
 }
 assert.equal(ledger(f.c),before);assert.equal(f.server.requests.length,requests);
});

test('Korean repository navigation keeps the selected target from the captured page',async t=>{
 const f=await world(t);
 f.c.registerRepositoryConfigurationTarget({target:{...f.server.target,repository:'archive',repositoryId:10}});
 const before=ledger(f.c),inputs=['main',undefined];
 f.c.setDraft({conversationId:f.source,expectedRevision:0,text:'유지할 초안'});
 const selectedTarget='target:'+f.targetId;
 const replies=['targets',selectedTarget,'identity','policy','back','back','close'];
 const shown=[];
 const checkTarget=text=>{
  for(const part of ['owner/repo',f.server.target.apiBase,'계정 7','저장소 ID 9'])assert.ok(text.includes(part),text);
  assert.ok(!text.includes('owner/archive'));
 };
 const h=command(f,[],inputs,{
  uiLocale:()=> 'ko',choose:async()=>assert.fail('Expected stable navigation values'),
  chooseItems:async(title,items,initial)=>{
   const value=replies.shift();
   if(value==='targets'){
    assert.match(title,/저장소 관리/);
    assert.equal(items.find(item=>item.value===value)?.label,'등록된 저장소');
   }
   if(value===selectedTarget){
    assert.match(title,/등록된 저장소 · 대화 프로젝트와 별개/);
    assert.ok(items.find(item=>item.value===value)?.label.includes(f.targetId));
    const frame=koreanPickerFrame(title,items);
    for(const name of ['owner/repo','owner/archive'])assert.ok(frame.includes(name),frame);
   }
   if(value==='policy')checkTarget(koreanPickerFrame(title,items));
   if(value==='identity')assert.equal(items.find(item=>item.value===value)?.label,'저장소 식별 정보 보기');
   if(value==='back'&&title.includes('등록된 저장소 · 대화 프로젝트와 별개'))assert.equal(initial,selectedTarget);
   return value;
  },
  inputSize:()=>({columns:40,rows:18}),
  input:async(_title,_value,description)=>{checkTarget(description);return inputs.shift();},
  show:async(title,body)=>shown.push({title,body}),
 });
 assert.equal(await h.run(),'cancelled');
 assert.deepEqual(replies,[]);
 assert.deepEqual(inputs,[]);
 assert.match(shown[0].title,/등록된 저장소 식별 정보/);
 assert.ok(shown[0].body.includes(f.targetId));
 assert.equal(ledger(f.c),before);
 assert.equal(f.server.requests.length,0);
 assert.equal(f.c.inspectConversation(f.source).draft.text,'유지할 초안');
 await h.ui.close();
});

test('Korean repository settings use stable choices and retain exact native values through review', async t => {
 const f = await world(t), before = ledger(f.c);
 const menu = ['targets','target:'+f.targetId,'preview','edit','update',
  'protection.fields.required_approvals','edit','protection.fields.dismiss_stale_approvals','false',
  'protection.fields.status_check_contexts','edit','add','add','remove:0','save',
  'repository.allow_merge_commits','true','repository.allow_merge_commits','omit','preview','cancel','back','back','close'];
 const fields = ['main','101','0','unused','Save list'];
 let reviewed = 0;
 const h = command(f, [], [], {
  uiLocale:()=> 'ko',
  choose:async()=>assert.fail('Use stable field and action values'),
  chooseItems:async (title, items) => {
   const next = menu.shift(), selected = items.find(item=>item.value===next);
   assert.ok(selected, JSON.stringify({title,next,items}));
   if (next==='update') {
    assert.match(title, /보호 규칙/);
    assert.equal(items[0].value, 'update');
   }
   if (next==='omit') assert.match(selected.label,/관리 대상에서 제외/);
   if (next==='preview'&&items.some(item=>item.value==='cancel')) {
    assert.match(title,/저장소 설정/);
    assert.ok(items.some(item=>item.label==='repository.allow_merge_commits · 관리 안 함'));
    assert.ok(items.some(item=>item.label==='protection.fields.required_approvals · 0'));
   }
   return next;
  },
  input:async(title,value,issue)=>{
   if(fields.length===5)assert.match(title,/브랜치명/);
   if(fields.length===3){assert.equal(value,'101');assert.match(issue,/정수/);}
   if(fields.length<=2)assert.match(title,/상태 검사/);
   return fields.shift();
  },
  show:async(title,text,primary)=>{
   assert.match(title,/편집 중인 설정/);
   assert.equal(primary.label,'미리보기 자격 증명 입력으로 이동');
   assert.match(text,/저장소: "owner\/repo"/);
   assert.match(text,/등록된 계정 ID: 7/);
   const profile = JSON.parse(text.split('원본 설정 · 세부 정보\n')[1]);
   assert.equal(profile.protection.name,'main');
   assert.equal(profile.protection.fields.required_approvals,0);
   assert.equal(profile.protection.fields.dismiss_stale_approvals,false);
   assert.deepEqual(profile.protection.fields.status_check_contexts,['Save list']);
   assert.equal(profile.repository,undefined);
   reviewed++;
  },
 });
 assert.equal(await h.run(), 'cancelled');
 assert.deepEqual([menu,fields,reviewed],[[],[],1]);
 assert.equal(ledger(f.c),before);
 assert.equal(f.server.requests.length,0);
 await h.ui.close();
});
test('Korean plan confirmation distinguishes Back from applying the exact registered destination',async t=>{
 const repository='everyday-developer-experience-and-shared-repository-administration';
 const f=await world(t,{intercept:({relative,req,state,send})=>{
  if(relative!=='/repos/owner/'+repository||req.method!=='GET')return;
  send({...state.repository,id:10,full_name:'owner/'+repository});
  return true;
 }});
 const {targetId}=f.c.registerRepositoryConfigurationTarget({target:{...f.server.target,repository,repositoryId:10}});
 const {provider,version,repository:settings}=f.server.profile;
 const plan=await f.c.previewRepositoryConfiguration({targetId,profile:{provider,version,repository:settings}});
 assert.equal(plan.phase,'PREVIEWED');
 const before=ledger(f.c),requests=f.server.requests.length;
 const selectedPlan='plan:'+plan.planId;
 const replies=['plans',selectedPlan,'apply','back','apply','apply','back','back','close'];
 let credentials=0;
 const h=command(f,[],[],{
  uiLocale:()=> 'ko',choose:async()=>assert.fail('Expected stable consent choices'),
  chooseItems:async(title,items,initial)=>{
   const value=replies.shift();
   if(title.includes('설정 적용 확인')){
    assert.equal(items[0].value,'back');
    const frame=koreanPickerFrame(title,items);
    assert.ok(frame.replace(/\s/gu,'').includes('owner/'+repository),frame);
    for(const value of [plan.planId,'리비전 '+plan.revision,'계정 7','저장소 ID 10',
      f.server.target.apiBase,'적용하지 않고 돌아가기','원래 설정 적용'])
     assert.ok(frame.includes(value),frame);
   }
   if(value==='back'&&items.some(item=>item.value===selectedPlan))assert.equal(initial,selectedPlan);
   return value;
  },
  input:async(title)=>{
   assert.match(title,/저장소 자격 증명 JSON 파일/);
   credentials++;
   return undefined;
  },
 });
 assert.equal(await h.run(),'cancelled');
 assert.equal(credentials,1);
 assert.deepEqual(replies,[]);
 assert.equal(ledger(f.c),before);
 assert.equal(f.server.requests.length,requests);
 await h.ui.close();
});
test('repository field forms preserve false/zero/empty/unmanaged and cancellation without admitting work',async()=>{
 const choices=['protection.fields.required_approvals','Edit value','protection.fields.dismiss_stale_approvals','false','repository.allow_merge_commits','false','repository.allow_merge_commits','Leave unmanaged','protection.fields.status_check_contexts','Edit value','Save list','Use staged profile'];
 const value=await editRepositoryProfile({show:async()=>assert.fail('Unexpected validation error'),guard(){},input:async()=> '0',choose:async(_t,rows)=>{const pick=choices.shift(),found=rows.find(r=>r.startsWith(pick));assert.ok(found,String(pick));return found;}},'gitea','main');assert.equal(value.protection.fields.required_approvals,0);assert.equal(value.protection.fields.dismiss_stale_approvals,false);assert.deepEqual(value.protection.fields.status_check_contexts,[]);assert.equal(value.repository,undefined);
 assert.equal(await editRepositoryProfile({show:async()=>assert.fail('Unexpected validation error'),guard(){},input:async()=>assert.fail(),choose:async()=>undefined},'gitlab','main'),undefined);
 const ghChoices=['ruleset.pullRequest.approvingCount','Edit value','Use staged profile'];const gh=await editRepositoryProfile({show:async()=>assert.fail('Unexpected validation error'),guard(){},input:async()=> '0',choose:async(_t,rows)=>{const pick=ghChoices.shift();return rows.find(r=>r.startsWith(pick));}},'github','main');assert.equal(gh.ruleset.pullRequest.approvingCount,0);
});
test('opening targets/plan inspection is pure and keeps unrelated draft/model/ledger and requests',async t=>{
 const f=await world(t),plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});f.c.setDraft({conversationId:f.source,expectedRevision:0,text:'한국어 original'});const before=ledger(f.c),requests=f.server.requests.length;
 const h=command(f,['Registered targets',(_t,rows)=>rows[0],'Inspect target identity','Back','Back','Retained configuration plans',(_t,rows)=>rows[0],'Inspect original plan','Back','Back','Close']);await h.run();assert.equal(ledger(f.c),before);assert.equal(f.server.requests.length,requests);assert.equal(f.c.inspectConversation(f.source).draft.text,'한국어 original');assert.ok(h.shown.some(v=>v.text.includes(plan.planId)));await h.ui.close();
});

for(const drift of [false,true])test('an interrupted imported preview '+(drift?'refuses a changed original':'reuses the loaded profile and original'),{timeout:5000},async t=>{
 let first=true, enter;
 const entered=new Promise(resolve=>{enter=resolve;});
 const f=await world(t,{intercept({req,relative}){
  if(!first||req.method!=='GET'||relative!=='/user')return false;
  first=false;enter();return true;
 }});
 const file=path.join(path.dirname(f.file),'desired.json'),profile=structuredClone(f.server.profile);
 profile.protection.fields.required_approvals=3;
 await fs.writeFile(file,JSON.stringify(profile),{mode:0o600});
 let stopped, attempts=0, requestsAtStop;
 const retry=async(_title,rows)=>{
  [stopped]=f.c.listRepositoryConfigurationPlans().plans;
  assert.equal(stopped.recordedPhase,'REFUSED');
  requestsAtStop=f.server.requests.length;
  if(drift)f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.nextAction','Changed by another owner view') WHERE id=?",stopped.planId);
  await fs.writeFile(file,JSON.stringify({...profile,protection:{...profile.protection,fields:{required_approvals:7}}}));
  return rows.find(row=>row==='Review settings for another preview');
 };
 const h=command(f,['Registered targets',(_title,rows)=>rows[0],'New configuration preview','Import private profile file',retry,'Back','Back','Back','Close'],[file,f.file,f.file],{
  withActivity:async(_target,_description,task,interrupt)=>{
   const pending=task();
   if(++attempts===1){await waitForStep(pending, entered);interrupt.abort();}
   return pending;
  },
 });
 t.after(()=>h.ui.close());
 if(drift){
  await assert.rejects(h.run(),/Original configuration plan changed/);
  assert.equal(f.server.requests.length,requestsAtStop);
 }else{
  await h.run();
  const resumed=f.c.inspectRepositoryConfiguration(stopped.planId);
  assert.deepEqual([resumed.workId,resumed.revision,resumed.phase],[stopped.workId,2,'PREVIEWED']);
  assert.equal(resumed.plan.profile.protection.fields.required_approvals,3);
 }
 assert.equal(f.c.store.one('SELECT COUNT(*) n FROM works').n,1);
 assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_delegations').n,1);
 assert.ok(f.server.requests.every(request=>request.method==='GET'));
 assert.ok(h.shown.some(item=>item.title==='Settings preview stop requested · original plan retained'&&item.text.includes(stopped.planId)));
});

test('stopping during credential file access keeps the imported settings before preview admission', async t => {
 const f=await world(t),before=ledger(f.c);
 const file=path.join(path.dirname(f.file),'desired.json');
 await fs.writeFile(file,JSON.stringify(f.server.profile),{mode:0o600});
 const retry=async(_title,rows)=>{
  assert.equal(ledger(f.c),before);
  assert.equal(f.server.requests.length,0);
  await fs.unlink(file);
  return rows.find(row=>row==='Review settings for another preview');
 };
 let activities=0;
 const h=command(f,['Registered targets',(_title,rows)=>rows[0],'New configuration preview','Import private profile file',retry,'Back','Back','Back','Close'],
  [file,path.join(path.dirname(f.file),'missing-credential.json'),f.file],{
   withActivity:async(_target,_description,task,interrupt)=>{
    const pending=task();
    if(++activities===1)interrupt.abort();
    return pending;
   },
  });
 t.after(()=>h.ui.close());
 await h.run();
 const [plan]=f.c.listRepositoryConfigurationPlans().plans;
 assert.equal(plan?.recordedPhase,'PREVIEWED');
 assert.equal(f.c.inspectRepositoryConfiguration(plan.planId).revision,1);
 assert.equal(activities,2);
 assert.equal(h.shown.some(item=>item.primary==='Choose another credential file'),false);
});

test('a late stop request preserves the confirmed settings outcome in the terminal', async t => {
 const f = await world(t, {intercept({req, relative, body, state, res}) {
  if (req.method !== 'PATCH' || relative !== '/repos/owner/repo') return false;
  Object.assign(state.repository, body);
  res.destroy();
  return true;
 }});
 const {protection, ...profile} = f.server.profile;
 const plan = await f.c.previewRepositoryConfiguration({targetId:f.targetId, profile});
 const uncertain = await f.c.applyRepositoryConfiguration({planId:plan.planId});
 assert.equal(uncertain.phase,'UNKNOWN');
 assert.equal(f.c.inspectRepositoryRevisionSource(uncertain.planId), undefined);
 const h = command(f,['Retained configuration plans',(_title,rows)=>rows[0],'Reconcile original request','Back','Back','Close'],[f.file],{
  withActivity:async(_target,_describe,task,interrupt)=>{
   const result=await task();
   assert.equal(result.phase,'CONFIRMED');
   interrupt.abort();
   return result;
  },
 });
 t.after(()=>h.ui.close());
 await h.run();
 assert.equal(h.shown.at(-1).title,'Repository outcome · inspect actual scope and next action');
 assert.equal(f.server.requests.filter(request=>request.method==='PATCH').length,1);
});

test('a refused preview reports the retained operation without offering an original preview',async t=>{
 const f=await world(t);f.server.state.actorId=8;
 const h=command(f,['Registered targets',(_t,rows)=>rows[0],'New configuration preview','Edit recommendation fields',
  'Update existing rule','Use staged profile','Back','Back','Close'],['main',f.file]);
 await h.run();
 const [entry]=f.c.listRepositoryConfigurationPlans().plans;
 const result=h.shown.find(item=>item.title==='Retained configuration · preview unavailable');
 assert.equal(result?.primary,undefined);
 assert.match(result?.text??'',/^REFUSED/);
 assert.ok(result.text.includes(entry.planId));
 assert.ok(h.notices.some(notice=>notice.startsWith('Preview unavailable')&&notice.includes(entry.planId)));
 assert.ok(f.server.requests.every(request=>request.method==='GET'));
 await h.ui.close();
});
test('a reopened refused revision previews its own retained settings on the same work', async t => {
 const f = await world(t);
 const first = await f.c.previewRepositoryConfiguration({targetId:f.targetId, profile:f.server.profile});
 const desired = structuredClone(f.server.profile), actor = f.server.state.actorId;
 desired.protection.fields.required_approvals = 3;
 f.server.state.actorId = 8;
 const refused = await f.c.previewRepositoryConfiguration({targetId:f.targetId, profile:desired, continuationPlanId:first.planId});
 assert.equal(refused.phase, 'REFUSED');
 assert.equal(refused.plan, null);
 assert.equal(refused.revision, 2);
 await f.c.close();
 f.server.state.actorId = actor;
 const c = await openController({installationHome:path.join(path.dirname(f.file), 'home')});
 c.configureRepositoryConfigurationCredential = options => configureOwnedRepositoryConfigurationFixture(c, {...options,origin:f.server.origin});
 const requests = f.server.requests.length, inputs = [f.file];
 const h = command({...f, c}, ['Retained configuration plans', (_title, rows) => rows[0]], inputs);
 try {
  await h.run();
  const now = c.inspectRepositoryConfiguration(first.planId);
  assert.deepEqual([now.workId, now.revision, now.phase], [first.workId, 3, 'PREVIEWED']);
  assert.deepEqual(now.plan.profile, desired);
  assert.equal(now.retainedRequest, undefined);
  assert.deepEqual(now.receiptIds.slice(0, first.receiptIds.length), first.receiptIds);
  assert.equal(c.listRepositoryConfigurationPlans().plans.length, 1);
  assert.equal(c.inspectWork(first.workId).allowance.consumed, 3);
  assert.equal(inputs.length, 0);
  assert.equal(h.shown[0].primary, 'Review settings for another preview');
  const review = h.shown.find(view => view.primary === 'Continue to preview credentials');
  assert.ok(review.text.includes(first.planId) && review.text.includes(first.workId));
  assert.match(review.text, /revision 3/);
  assert.ok(f.server.requests.length > requests);
  assert.ok(f.server.requests.every(r => r.method === 'GET'));
 } finally { await h.ui.close(); await c.close(); }
});

for (const action of ['dismiss', 'cancel credential', 'source drift', 'target drift']) {
 test('retained preview retry makes no request after ' + action, async t => {
  const f = await world(t);
  f.server.state.actorId = 8;
  const refused = await f.c.previewRepositoryConfiguration({targetId:f.targetId, profile:f.server.profile});
  const requests = f.server.requests.length;
  let opens = 0, prompts = 0, before = ledger(f.c);
  const h = command(f, ['Retained configuration plans', (_title, rows) => rows[0]], [], {
   show: async (_title, _text, primary) => {
    if (primary?.label === 'Review settings for another preview' && (++opens > 1 || action === 'dismiss')) return;
    await primary?.run();
   },
   input: async () => {
    prompts++;
    if (action === 'cancel credential') return;
    if (action === 'source drift') {
     f.c.store.run("UPDATE sources SET raw='{}' WHERE id=?", refused.retainedRequest.sourceId);
     before = ledger(f.c);
    } else f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);
    return f.file;
   }
  });
  try {
   if (action.endsWith('drift')) {
    await assert.rejects(h.run(), action === 'source drift' ? /Original configuration plan changed/ : /Selected repository target changed/);
    assert.equal(f.c.inspectRepositoryConfiguration(refused.planId).retainedRequest, undefined);
   } else await h.run();
   assert.equal(opens, action === 'cancel credential' ? 2 : 1);
   assert.equal(prompts, action === 'dismiss' ? 0 : 1);
   assert.equal(f.server.requests.length, requests);
   assert.equal(ledger(f.c), before);
  } finally { await h.ui.close(); }
 });
}

test('a retained profile review reaches every selected pattern before opening credentials', async t => {
 const f = await world(t), {configurationTarget, configurationProfile} = await import('../controller/configuration-fixture.mjs');
 const c = f.c, {targetId} = c.registerRepositoryConfigurationTarget({target:configurationTarget});
 const profile = configurationProfile();
 profile.ruleset.include = Array.from({length:34}, (_,n) => 'refs/heads/' + n + '-' + 'x'.repeat(932));
 const failed = await c.previewRepositoryConfiguration({targetId, profile});
 assert.equal(failed.phase, 'REFUSED');
 const before = ledger(c), pages = [];
 let prompted = false, opened = false;
 const h = command(f, ['Retained configuration plans', (_t,rows)=>rows[0]], [], {
  show: async (title,text,primary) => {
   if (primary?.label === 'Review settings for another preview') {
    if (opened) return;
    opened = true;
   } else pages.push(text);
   await primary?.run();
  },
  input: async () => {
   prompted = true;
   assert.ok(pages.length > 1);
   assert.ok(pages.join('').includes(JSON.stringify(profile, null, 2)));
   return undefined;
  }
 });
 try {
  await h.run();
  assert.equal(prompted,true);
  assert.equal(ledger(c),before);
 } finally { await h.ui.close(); }
});

test('the selected target menu refuses an action if its identity changed while open',async t=>{
 const f=await world(t),before=ledger(f.c);
 const h=command(f,['Registered targets',(_t,rows)=>rows[0],()=>{
  f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);
  return 'Inspect target identity';
 }],[],{show:async()=>assert.fail('Changed target opened an inspection')});
 await assert.rejects(h.run(),/Selected repository target changed/);
 assert.equal(ledger(f.c),before);
 assert.equal(f.server.requests.length,0);
 await h.ui.close();
});
test('staged field preview needs no desired JSON and retains original plan without applying',async t=>{
 const f=await world(t),h=command(f,['Registered targets',(_t,r)=>r[0],'New configuration preview','Edit recommendation fields','Update existing rule','Use staged profile','Back','Back','Back','Close'],['main',f.file]);await h.run();const plans=f.c.listRepositoryConfigurationPlans().plans;assert.equal(plans.length,1);assert.equal(plans[0].recordedPhase,'PREVIEWED');assert.ok(h.notices.some(n=>n.includes(plans[0].planId)));assert.equal(f.server.requests.some(r=>r.method!=='GET'),false);assert.ok(h.shown.some(v=>v.title.startsWith('Staged profile · no work or requests yet')));assert.doesNotMatch(JSON.stringify(h.shown)+JSON.stringify(h.notices),/fixture-native-token/);await h.ui.close();
});
test('imported profile cancellation and target replacement stop before preview',async t=>{
 for(const stage of ['dismiss','cancel-credential','review','credential']){
  const f=await world(t),profile=path.join(path.dirname(f.file),'desired.json');
  await fs.writeFile(profile,JSON.stringify(f.server.profile),{mode:0o600});
  const before=ledger(f.c),requests=f.server.requests.length;
  const replaceTarget=()=>f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);
  const choices=['Registered targets',(_title,rows)=>rows[0],'New configuration preview','Import private profile file','Back','Back','Close'];
  const h=command(f,choices,[profile],{
   input:async title=>{
    if(title.startsWith('Private desired profile'))return profile;
    assert.match(title,/Private repository credential/);
    if(stage==='cancel-credential')return;
    assert.equal(stage,'credential','Credential entry was not selected');
    replaceTarget();
    return f.file;
   },
   show:async(title,text,primary)=>{
    assert.match(title,/Staged profile/);
    assert.match(text,/Repository: "owner\/repo"/);
    assert.match(text,/Registered actor ID: 7/);
    assert.equal(primary?.label,'Continue to preview credentials');
    if(stage==='dismiss')return;
    await primary.run();
    if(stage==='review')replaceTarget();
   },
  });
  if(stage==='dismiss'||stage==='cancel-credential')await h.run();
  else await assert.rejects(h.run(),/Selected repository target changed/);
  assert.equal(ledger(f.c),before);
  assert.equal(f.server.requests.length,requests);
  await h.ui.close();
 }
});

test('preview corrects the literal branch in the selected operation before any credentials', async t => {
 const f = await world(t), before = ledger(f.c);
 const choices = ['Registered targets', (_t,rows)=>rows[0], 'New configuration preview', 'Edit recommendation fields',
  'Create new rule', 'Use staged profile', 'Cancel profile', 'Back', 'Back', 'Close'];
 const entries = [], replies = ['bad..branch', 'line\nbreak', 'topic/preview'];
 let reviews = 0;
 const h = command(f, choices, [], {
  input: async (title, value, issue) => {
   assert.match(title, /Literal branch/);
   entries.push({value, issue});
   return replies.shift();
  },
  show: async (title, text) => {
   assert.match(title, /Staged profile/);
   assert.ok(text.includes('topic/preview'));
   assert.match(text, /"mode": "create"/);
   reviews++;
  },
 });
 assert.equal(await h.run(), 'cancelled');
 assert.deepEqual(entries.map(row=>row.value), ['','bad..branch','bad..branch']);
 assert.match(entries[1].issue, /literal branch/i);
 assert.match(entries[2].issue, /one line/);
 assert.equal(reviews, 1);
 assert.deepEqual(choices, []);
 assert.equal(ledger(f.c), before);
 assert.equal(f.server.requests.length, 0);
 await h.ui.close();
});
test('private preview import keeps only an editable path across corrections and reviews the matching provider', async t => {
 const f = await world(t), before = ledger(f.c);
 const file = name => path.join(path.dirname(f.file), name);
 const wrong = file('other.json'), valid = file('profile.json'), missing = file('missing.json');
 await fs.writeFile(wrong,JSON.stringify({provider:'gitlab',version:'settings',repository:{only_allow_merge_if_pipeline_succeeds:true}}),{mode:0o600});
 await fs.writeFile(valid,JSON.stringify(f.server.profile),{mode:0o600});
 const replies = ['pasted profile text', missing, 'line\nbreak', wrong, valid], entries = [];
 const choices = ['Registered targets', (_t,rows)=>rows[0], 'New configuration preview', 'Import private profile file', 'Back', 'Back', 'Close'];
 let reviews = 0;
 const h = command(f, choices, [], {
  input: async (title, value, issue) => {
   assert.match(title, /Private desired profile/);
   entries.push({value,issue});
   return replies.shift();
  },
  show: async (title, text) => {
   assert.match(title, /Staged profile/);
   assert.match(text, /allow_merge_commits/);
   reviews++;
  },
 });
 assert.equal(await h.run(), 'cancelled');
 assert.equal(reviews, 1);
 assert.deepEqual(entries.map(row=>row.value), ['', '', missing, missing, wrong]);
 assert.ok(entries.slice(1).every(row=>row.issue&&!row.issue.includes('pasted profile text')));
 assert.match(entries[3].issue, /one line/);
 assert.match(entries[4].issue, /gitea/i);
 assert.deepEqual(choices, []);
 assert.equal(ledger(f.c), before);
 assert.equal(f.server.requests.length, 0);
 await h.ui.close();
});
for (const fromFile of [false,true]) test('preview input refuses target drift before correction, import='+fromFile, async t => {
 const f = await world(t), before = ledger(f.c);
 const choices = ['Registered targets', (_t,rows)=>rows[0], 'New configuration preview',
  ...fromFile ? ['Import private profile file'] : ['Edit recommendation fields', 'Update existing rule']];
 let prompts = 0;
 const h = command(f, choices, [], {input: async () => {
  assert.equal(++prompts, 1);
  f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);
  return fromFile ? path.join(path.dirname(f.file),'missing.json') : 'bad..branch';
 }});
 await assert.rejects(h.run(), /Selected repository target changed/);
 assert.equal(prompts, 1);
 assert.equal(ledger(f.c), before);
 assert.equal(f.server.requests.length, 0);
 await h.ui.close();
});
test('preview credential correction prefills the path and checks the original target again',async t=>{
 for(const drift of [false,true]){
  const f=await world(t),missing=path.join(path.dirname(f.file),'missing-credential.json');
  const before=ledger(f.c),requests=f.server.requests.length;
  const choices=['Registered targets',(_title,rows)=>rows[0],'New configuration preview','Edit recommendation fields','Update existing rule','Use staged profile','Back','Back','Close'];
  let corrections=0;
  const h=command(f,choices,['main',missing,(title,value)=>{
   assert.equal(drift,false,'Changed target opened another credential prompt');
   assert.match(title,/Private repository credential/);assert.equal(value,missing);
   return f.file;
  }],{
   show:async(title,text,primary)=>{
    if(title==='Credential file could not be read'){
     corrections++;
     assert.match(text,/still waiting for a credential file/);
     assert.ok(!text.includes(missing));
     assert.equal(ledger(f.c),before);assert.equal(f.server.requests.length,requests);
     assert.equal(primary?.label,'Choose another credential file');
     if(drift)f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);
    }
    if(title.startsWith('Retained preview')){
     assert.equal(primary?.label,'Open original configuration plan');
     return;
    }
    await primary?.run();
   },
  });
  if(drift){
   await assert.rejects(h.run(),/Selected repository target changed/);
   assert.equal(ledger(f.c),before);assert.equal(f.server.requests.length,requests);
  }else{
   await h.run();
   assert.equal(f.c.listRepositoryConfigurationPlans().plans.length,1);
   assert.equal(f.c.listRepositoryConfigurationPlans().plans[0].recordedPhase,'PREVIEWED');
   assert.ok(f.server.requests.every(request=>request.method==='GET'));
  }
  assert.equal(corrections,1);await h.ui.close();
 }
});

test('the preview result cannot open a changed original plan or target',async t=>{
 for(const changed of ['plan','target']){
  const f=await world(t);
  const choices=['Registered targets',(_title,rows)=>rows[0],'New configuration preview','Edit recommendation fields','Update existing rule','Use staged profile',()=>assert.fail('Changed preview opened a plan')];
  let requests, retained;
  const h=command(f,choices,['main',f.file],{show:async(title,_text,primary)=>{
   assert.ok(primary);
   if(title.startsWith('Retained preview')){
    assert.equal(primary.label,'Open original configuration plan');
    const [plan]=f.c.listRepositoryConfigurationPlans().plans;
    if(changed==='plan')
     f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.revision',2) WHERE id=?",plan.planId);
    else
     f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);
    requests=f.server.requests.length;
    retained=ledger(f.c);
   }
   await primary.run();
  }});
  await assert.rejects(h.run(),changed==='plan'?/Retained preview changed/:/Selected repository target changed/);
  assert.equal(ledger(f.c),retained);
  assert.equal(f.server.requests.length,requests);
  await h.ui.close();
 }
});

test('a refused admitted preview retains its original once and leaves the staged editor',async t=>{
 const f=await world(t,{intercept:({send})=>{send({message:'Fixture denied preview'},403);return true;}});
 const choices=['Registered targets',(_title,rows)=>rows[0],'New configuration preview','Edit recommendation fields','Update existing rule','Use staged profile','Back','Back','Close'];
 const h=command(f,choices,['main',f.file],{show:async(title,text,primary)=>{
  if(title.startsWith('Retained preview')){
   assert.match(text,/^REFUSED ·/);
   assert.equal(primary,undefined);
  }else await primary?.run();
 }});await h.run();
 const plans=f.c.listRepositoryConfigurationPlans().plans;
 assert.equal(plans.length,1);assert.equal(plans[0].recordedPhase,'REFUSED');
 assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM runs').n,1);
 assert.equal(f.server.requests.length,1);assert.equal(f.server.requests[0].method,'GET');
 assert.equal(choices.length,0);await h.ui.close();
});

for (const changedAfterWrite of [false, true]) test('after concurrent settings change, preview the exact retained profile again · ' +
 (changedAfterWrite ? 'partial' : 'refused'), async t => {
 const f = await world(t, {intercept({req, state}) {
  if (changedAfterWrite && req.method === 'PATCH') state.protection.required_approvals = 2;
 }});
 const desired = structuredClone(f.server.profile);
 desired.repository.allow_rebase = true;
 const first = await f.c.previewRepositoryConfiguration({targetId:f.targetId, profile:desired});
 if (!changedAfterWrite) f.server.state.repository.allow_merge_commits = false;
 const stopped = await f.c.applyRepositoryConfiguration({planId:first.planId, expectedRevision:first.revision});
 assert.equal(stopped.phase, changedAfterWrite ? 'PARTIAL' : 'REFUSED', JSON.stringify(stopped.blocked));
 assert.ok(f.c.inspectRepositoryRevisionSource(stopped.planId));
 assert.equal(f.server.requests.filter(req => req.method !== 'GET').length, Number(changedAfterWrite));
 const previous = f.c.inspectWork(first.workId).allowance;
 await f.c.close();
 const c = await openController({installationHome:path.join(path.dirname(f.file), 'home')});
 c.configureRepositoryConfigurationCredential = opts => configureOwnedRepositoryConfigurationFixture(c, {...opts,origin:f.server.origin});
 const requests = f.server.requests.length;
 const h = command({...f, c}, ['Retained configuration plans', (_title, rows) => rows[0], 'Review settings for another preview',
  'Back','Back','Close'], [f.file]);
 try {
  await h.run();
  const revised = c.inspectRepositoryConfiguration(first.planId);
  assert.deepEqual([revised.workId, revised.revision, revised.phase], [first.workId, 2, 'PREVIEWED']);
  assert.deepEqual(revised.plan.profile, desired);
  assert.deepEqual(revised.plan.target, first.plan.target);
  assert.equal(revised.steps.filter(s => s.revision === 2).length, changedAfterWrite ? 1 : 2);
  assert.deepEqual(revised.receiptIds.slice(0, stopped.receiptIds.length), stopped.receiptIds);
  assert.deepEqual(revised.steps.filter(s => s.revision === 1), stopped.steps);
  assert.equal(c.inspectWork(first.workId).allowance.consumed, previous.consumed + 1);
  assert.equal(c.listRepositoryConfigurationPlans().plans.length, 1);
  assert.ok(f.server.requests.length > requests);
  assert.ok(f.server.requests.slice(requests).every(req => req.method === 'GET'));
  const review = h.shown.find(view => view.primary === 'Continue to preview credentials');
  for (const value of [first.planId, first.workId, 'allow_rebase', 'owner/repo']) assert.ok(review.text.includes(value), value);
  assert.equal(h.shown.at(-1).primary, 'Open original configuration plan');
 } finally {await h.ui.close(); await c.close();}
});

test('same-plan preview requires fresh review after dismissal and rechecks the exact source at credential entry', async t => {
 const f = await world(t), c = f.c;
 const first = await c.previewRepositoryConfiguration({targetId:f.targetId, profile:f.server.profile});
 const requests = f.server.requests.length, action = 'Review settings for another preview';
 let reviews = 0, prompts = 0, before = ledger(c);
 const h = command(f, ['Retained configuration plans', (_title, rows) => rows[0], action, action, action], [], {
  show: async (_title, _text, primary) => {
   assert.equal(primary?.label, 'Continue to preview credentials');
   if (++reviews > 1) await primary.run();
  },
  input: async () => {
   assert.equal(ledger(c), before);
   if (++prompts === 1) return;
   c.store.run("UPDATE sources SET raw='{}' WHERE id=?", c.inspectRepositoryRevisionSource(first.planId));
   before = ledger(c);
   return f.file;
  }
 });
 try {
  await assert.rejects(h.run(), /Original configuration plan changed/);
  assert.equal(reviews, 3);
  assert.equal(prompts, 2);
  assert.equal(f.server.requests.length, requests);
  assert.equal(ledger(c), before);
  assert.equal(c.inspectRepositoryRevisionSource(first.planId), undefined);
  assert.deepEqual(c.inspectRepositoryConfiguration(first.planId), first);
 } finally {await h.ui.close();}
});

test('explicit selected original apply/audit uses existing journal and does not reset allowance',async t=>{
 const f=await world(t),plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});
 const apply=t.mock.method(f.c,'applyRepositoryConfiguration');
 const h=command(f,['Retained configuration plans',(_t,r)=>r[0],'Review changes','Apply original','Audit selected','Back','Back','Close'],[f.file,f.file]);
 await h.run();
 assert.equal(apply.mock.callCount(),1);
 assert.equal(apply.mock.calls[0].arguments[0].expectedRevision,plan.revision);
 assert.equal(f.c.inspectRepositoryConfiguration(plan.planId).phase,'CONFIRMED');
 assert.equal(f.c.inspectWork(plan.workId).allowance.consumed,5);
 assert.equal(f.server.requests.filter(r=>r.method!=='GET').length,2);
 assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM works').n,1);
 const outcomes=h.shown.filter(value=>value.title.startsWith('Repository outcome'));
 assert.match(outcomes[0].text,/^CONFIRMED · Selected settings were observed matching/);
 assert.match(outcomes[1].text,/^AUDIT MATCH · This audit observed all selected settings matching/);
 assert.match(outcomes[1].text,/Historical operation phase \(separate from this audit\): "CONFIRMED"/);
 await h.ui.close();
});

test('valid long native contexts refuse incomplete application review before confirmation or controller dispatch',async t=>{
 const f=await world(t),contexts=prefix=>Array.from({length:100},(_,index)=>(prefix+String(index).padStart(3,'0')).padEnd(256,'x'));
 f.server.state.protection.status_check_contexts=contexts('old-');
 const profile={provider:'gitea',version:'complete-review/v1',protection:{name:'main',fields:{status_check_contexts:contexts('new-')}}};
 const plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile});assert.equal(plan.phase,'PREVIEWED');
 assert.equal(plan.plan.steps[0].fields.find(value=>value.path==='protection.status_check_contexts'||value.path==='status_check_contexts').intended.length,100);
 const before=ledger(f.c),requests=f.server.requests.length;let confirmations=0,dispatches=0;
 const apply=f.c.applyRepositoryConfiguration.bind(f.c);f.c.applyRepositoryConfiguration=(...args)=>{dispatches++;return apply(...args);};
 const h=command(f,['Retained configuration plans',(_t,rows)=>rows[0],'Review changes',()=>{confirmations++;return 'Apply original';}],[()=>assert.fail('Incomplete review must refuse before credentials')]);
 await assert.rejects(h.run(),error=>/Complete repository application review.*36000/u.test(error.message)&&error.message.includes(plan.planId)&&error.message.includes(plan.workId)&&error.message.includes('repo plan --plan'));
 assert.equal(confirmations,0);assert.equal(dispatches,0);assert.equal(ledger(f.c),before);assert.equal(f.server.requests.length,requests);
 assert.equal(f.c.listRepositoryConfigurationPlans().plans[0].planId,plan.planId);assert.equal(f.c.inspectRepositoryConfiguration(plan.planId).phase,'PREVIEWED');await h.ui.close();
});

test('multiple application review pages require the named final action and reject revision drift',async t=>{
 const f=await world(t);
 const contexts=prefix=>Array.from({length:65},(_,index)=>(prefix+index).padEnd(247,'x'));
 f.server.state.protection.status_check_contexts=contexts('old-');
 const plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:{provider:'gitea',version:'paged-review',protection:{name:'main',fields:{status_check_contexts:contexts('new-')}}}});
 const before=ledger(f.c),requests=f.server.requests.length;
 for(const scenario of ['first-dismissal','last-dismissal','revision-drift']){
  const pages=[];
  const choices=['Retained configuration plans',(_title,rows)=>rows[0],'Review changes','Back','Back','Close'];
  const h=command(f,choices,[],{
   input:async()=>assert.fail('Review must not read credentials'),
   show:async(title,_text,primary)=>{
    pages.push(title);
    assert.ok(primary);
    if(pages.length===1){
     assert.equal(primary.label,'Review the next page');
     if(scenario==='first-dismissal')return;
     await primary.run();
     if(scenario==='revision-drift')
      f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.revision',2) WHERE id=?",plan.planId);
    }else{
     assert.equal(primary.label,'Open Apply confirmation');
    }
   },
  });
  if(scenario==='revision-drift')await assert.rejects(h.run(),/Original configuration plan changed/);
  else{
   await h.run();
   assert.equal(choices.length,0);
   assert.equal(ledger(f.c),before);
  }
  assert.equal(pages.length,scenario==='last-dismissal'?2:1);
  assert.equal(f.server.requests.length,requests);
  await h.ui.close();
 }
});

test('a fresh native audit conflict is readable while the original confirmed phase stays historical',async t=>{
 const f=await world(t),plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});
 await f.c.applyRepositoryConfiguration({planId:plan.planId});f.server.state.protection.required_approvals=3;
 const writes=f.server.requests.filter(value=>value.method!=='GET').length,h=command(f,['Retained configuration plans',(_t,r)=>r[0],(title,rows)=>{
  assert.match(title,/CONFIRMED/);assert.ok(!rows.includes('Review changes for application'));return 'Audit selected settings (read only)';
 },'Back','Back','Close'],[f.file]);
 const beforeAudit=ledger(f.c),beforeRequests=f.server.requests.length;
 const unavailable=command(f,['Retained configuration plans',(_title,rows)=>rows[0],()=>'Review changes for application'],[],{
  input:async()=>assert.fail('Unlisted Apply choice must refuse before credentials'),
 });
 await assert.rejects(unavailable.run(),/Unknown UI choice label/);
 assert.equal(unavailable.shown.length,0);
 assert.equal(f.server.requests.length,beforeRequests);
 assert.equal(ledger(f.c),beforeAudit);
 await unavailable.ui.close();
 await h.run();const result=h.shown.find(value=>value.title.startsWith('Repository outcome')),outcome=result.text.split('Original observation · details')[0];
 assert.equal(result.primary,undefined);
 assert.match(outcome,/^AUDIT INCOMPLETE/);assert.match(outcome,/Historical operation phase \(separate from this audit\): "CONFIRMED"/);
 assert.match(outcome,/required_approvals: "conflicting" · current actual 3/);
 assert.equal(f.c.inspectRepositoryConfiguration(plan.planId).phase,'CONFIRMED');assert.equal(f.server.requests.filter(value=>value.method!=='GET').length,writes);
 await h.ui.close();
});

for (const drift of ['plan','target']) test('audit guidance refuses '+drift+' drift before dispatch',async t=>{
 const f=await world(t),plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});
 await f.c.applyRepositoryConfiguration({planId:plan.planId});
 let requestsAtAudit;
 const h=command(f,['Retained configuration plans',(_title,rows)=>rows[0],'Audit selected settings'],[
  f.file,
  (title,value)=>{assert.match(title,/Existing branch/);assert.equal(value,'');return 'main';},
  (title,value)=>{
   assert.match(title,/Private repository credential/);
   assert.equal(value,'');
   if(drift==='plan')
    f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.nextAction','Refreshed original observations') WHERE id=?",plan.planId);
   else
    f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);
   return f.file;
  },
 ],{show:async(title,text,primary)=>{
  assert.match(title,/Repository outcome/);
  assert.match(text,/^AUDIT MATCH/);
  assert.equal(primary?.label,'Inspect current branch policy');
  requestsAtAudit=f.server.requests.length;
  await primary.run();
 }});
 await assert.rejects(h.run(), drift==='plan'?/Original configuration plan changed/:/Selected repository target changed/);
 assert.equal(f.server.requests.length,requestsAtAudit);
 await h.ui.close();
});

test('empty target discovery offers existing registration and cancellation returns without effects or lost draft',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-empty-repo-ui-'))),c=await openController({installationHome:path.join(root,'home')}),source=c.createConversation().conversationId;let passed=false;
 t.after(async()=>{await c.close();if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained empty-target command evidence: '+root);});
 c.setDraft({conversationId:source,expectedRevision:0,text:'  Keep original 한국어 draft  '});
 const before=ledger(c),targets=c.listRepositoryConfigurationTargets();let emptyVisits=0;
 c.configureRepositoryConfigurationCredential=()=>assert.fail('Cancelled registration must not configure credentials');
 const h=command({c,source},['Registered targets',(title,labels)=>{emptyVisits++;assert.match(title,/none registered/);assert.deepEqual(labels,['Register repository','Back']);return 'Register repository';},undefined,(title,labels)=>{emptyVisits++;assert.match(title,/none registered/);assert.deepEqual(labels,['Register repository','Back']);return 'Back';},'Close']);
 await h.run();assert.equal(emptyVisits,2);assert.deepEqual(c.listRepositoryConfigurationTargets(),targets);assert.equal(ledger(c),before);
 assert.equal(c.inspectConversation(source).draft.text,'  Keep original 한국어 draft  ');assert.equal(h.shown.length,0);await h.ui.close();passed=true;
});
test('destination corrections preserve the prior fields and the exact credential destination', async t => {
 const f = await world(t), before = ledger(f.c), original = f.c.listRepositoryConfigurationTargets();
 const missing = path.join(path.dirname(f.file), 'missing-credential.json');
 f.c.configureRepositoryConfigurationCredential = () => assert.fail('No credential was supplied');
 for (const [action,provider] of [['register','gitlab'],['register','github'],['inspect','github']]) {
  const gitlab = provider === 'gitlab', inspect = action === 'inspect';
  const base = gitlab ? 'https://code.example.test/tools/api/v4' : 'https://api.github.com';
  const owner = gitlab ? 'tools/group' : 'tools';
  const fields = [
   ...(gitlab ? [
    ['apiBase','','https://code.example.test/tools/api/v1'],
    ['apiBase','https://code.example.test/tools/api/v1',base+'/'],
   ] : []),
   [gitlab?'namespace':'owner','','wrong//owner'], [gitlab?'namespace':'owner','wrong//owner',owner],
   ['name','','tools/repo'], ['name','tools/repo','repo'],
   ...(inspect ? [['branch','','two names'], ['branch','two names','topic/work']] : []),
  ];
  let prompts = 0;
  const h = command(f,[provider],[],{
   uiLocale: () => 'ko',
   input: async (title,value,description) => {
    if (fields.length) {
     const [key,previous,answer] = fields.shift();
     assert.equal(title,uiText('ko',(key==='branch'?'repository.inspection.':'repository.registration.')+key));
     assert.equal(value,previous);
     if (previous) assert.ok(description);
     return answer;
    }
    assert.equal(title,uiText('ko','repository.credentialFilePrompt'));
    assert.ok(description.includes(base) && description.includes(owner+'/repo'),description);
    assert.equal(value,prompts ? missing : '');
    if (++prompts===1) return missing;
   },
  });
  assert.equal(await h.ui.commands[0].run(action,f.source),'cancelled');
  await h.ui.close();
  assert.equal(fields.length,0);
  assert.equal(prompts,2);
  assert.equal(h.shown.at(-1).primary,uiText('ko','repository.correctCredentialFile'));
  if (inspect) assert.ok(h.shown[0].text.includes('topic/work'));
 }
 assert.equal(f.server.requests.length,0);
 assert.deepEqual(f.c.listRepositoryConfigurationTargets(),original);
 assert.equal(ledger(f.c),before);
});

test('a long API path has a complete review before the compact registration form can request a file', async t => {
 const f = await world(t), before = ledger(f.c);
 const base = 'https://code.example.test/'+'product/'.repeat(36)+'api/v4';
 for (const proceed of [false,true]) {
  const fields=[base,'group/subgroup','repo'];
  let reviewed=false,asked=false;
  const h=command(f,['gitlab'],[],{
   inputSize:()=>({columns:40,rows:18}),
   show:async(_title,text,primary)=>{
    assert.ok(text.includes(base) && text.includes('group/subgroup/repo'),text);
    reviewed=true;
    if(proceed)await primary.run();
   },
   input:async(title,value,context)=>{
    if(fields.length)return fields.shift();
    assert.ok(reviewed);
    assert.equal(title,uiText('en','repository.credentialFilePrompt'));
    assert.equal(context,uiText('en','repository.registration.reviewedAddress'));
    asked=true;
   }
  });
  await h.ui.commands[0].run('register',f.source);
  await h.ui.close();
  assert.equal(reviewed,true);
  assert.equal(asked,proceed);
 }
 assert.equal(f.server.requests.length,0);
 assert.equal(ledger(f.c),before);
});
test('late source/profile and original revision changes refuse before credential configuration or requests',async t=>{
 const f=await world(t);let current=true;const cancelled=command(f,['Registered targets',(_t,r)=>r[0],'New configuration preview','Edit recommendation fields','Update existing rule'],[()=>{current=false;return 'main';}],{isCurrent:()=>current});await assert.rejects(cancelled.run(),/source changed/);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM works').n,0);assert.equal(f.server.requests.length,0);await cancelled.ui.close();
 const p=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile}),requests=f.server.requests.length,stale=command(f,['Retained configuration plans',(_t,r)=>r[0],'Review changes','Apply original'],[()=>{f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.revision',2) WHERE id=?",p.planId);return f.file;}]);await assert.rejects(stale.run(),/plan changed/);assert.equal(f.server.requests.length,requests);await stale.ui.close();
});
test('competing UI actions cannot replace an in-flight configuration credential session',async t=>{
 let hold=false,enter,release;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);const f=await world(t,{intercept:async({req})=>{if(hold&&req.method==='GET'){hold=false;enter();await gate;}return false;}}),plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});hold=true;
 const first=command(f,['Retained configuration plans',(_t,r)=>r[0],'Review changes','Apply original','Back','Back','Close'],[f.file]),task=first.run();await waitForStep(task, entered);
 const second=command(f,['Retained configuration plans',(_t,r)=>r[0],'Review changes','Apply original'],[f.file]);try{await assert.rejects(second.run(),/owns the credential session/);}finally{release();await task;}assert.equal(f.c.inspectRepositoryConfiguration(plan.planId).phase,'CONFIRMED');assert.equal(f.server.requests.filter(r=>r.method!=='GET').length,2);await first.ui.close();await second.ui.close();
});
test('UI shutdown after native handoff joins exact original request and retains UNKNOWN without later writes',async t=>{
 let enter;const entered=new Promise(r=>enter=r);const f=await world(t,{intercept:({req,body,state})=>{if(req.method==='PATCH'){Object.assign(state.repository,body);enter();return true;}return false;}}),plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile}),h=command(f,['Retained configuration plans',(_t,r)=>r[0],'Review changes','Apply original'],[f.file]);const task=h.run();await waitForStep(task, entered);await h.ui.close();await assert.rejects(task);assert.equal(f.c.inspectRepositoryConfiguration(plan.planId).phase,'UNKNOWN');assert.equal(f.c.inspectWork(plan.workId).allowance.reserved,0);assert.equal(f.server.requests.filter(r=>r.method!=='GET').length,1);
});
test('source navigation after preview admission preserves discoverable original work and names it in recovery',async t=>{
 let current=true;const f=await world(t,{intercept:()=>{current=false;return false;}}),h=command(f,['Registered targets',(_t,r)=>r[0],'New configuration preview','Edit recommendation fields','Update existing rule','Use staged profile'],['main',f.file],{isCurrent:()=>current});
 await assert.rejects(h.run(),error=>{const original=f.c.listRepositoryConfigurationPlans().plans[0];assert.ok(original);assert.equal(original.recordedPhase,'PREVIEWED');return error.message.includes(original.planId)&&error.message.includes(original.workId);});assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM works').n,1);assert.equal(f.server.requests.some(r=>r.method!=='GET'),false);assert.equal(h.notices.some(n=>n.startsWith('Preview retained')),false);await h.ui.close();
});

async function policyWorld(t,options={}){
 const f=await world(t,{intercept:async args=>{if(await options.intercept?.(args))return true;if(args.relative==='/repos/owner/repo/branches/main'){args.send({name:'main',commit:{id:'1'.repeat(40)},protected:true,effective_branch_protection_name:'main',required_approvals:0});return true;}return false;}});f.server.state.repository.default_branch='main';return f;
}
const policyChoices=()=>['Registered targets',(_t,r)=>r[0],'Inspect current branch policy','Back','Back','Close'];
test('one-time repository inspection respects the selected native target, credential lease and current view', async t => {
 const f = await policyWorld(t), tls = await repositoryTlsFixture(t);
 const file = path.join(tls.root, 'temporary.json');
 await fs.writeFile(file, '{"token":"one-use-fixture"}', {mode: 0o600});
 const before = ledger(f.c), targets = f.c.listRepositoryConfigurationTargets();
 const view = f.c.inspectConversation(f.source);
 f.c.configureRepositoryConfigurationCredential = () => assert.fail('Transient inspection reconfigured the registered credential');
 let mode, interrupt, active, current;
 const server = await inspectionFixture('gitlab', {tls: tls.tls, intercept({relative, send}) {
  if (relative === '/user' && mode === 'denied') { send({private: 'not-for-display'}, 401); return true; }
  if (relative === '/user' && mode === 'stop') { interrupt.abort(); return true; }
  if (relative.endsWith('/approvals') && mode === 'partial') { send({private: 'not-for-display'}, 403); return true; }
 }});
 t.after(() => server.close());
 const request = https.request;
 t.mock.method(https, 'request', (url, options, callback) => {
  assert.equal(url.origin, new URL(server.apiBase).origin);
  assert.equal(options.rejectUnauthorized, true);
  return request(url, {...options, ca: tls.tls.cert}, callback);
 });
 for (mode of ['cancel', 'read', 'partial', 'denied', 'stop', 'late-stop', 'stale']) {
  current = true;
  active = 0;
  const baseline = server.requests.length, fields = [server.apiBase, server.namespace, 'repo', mode === 'read' ? '' : server.selected, file];
  const pages = [], credentials = [];
  const h = command(f, ['gitlab', 'Close'], [], {
   isCurrent: () => current,
   input: async title => {
    if (title.includes('credential')) credentials.push(title);
    return fields.shift();
   },
   withActivity: async (_source, _describe, task, control, hint) => {
    assert.equal(hint, 'interaction.interruptibleObservation');
    active++;
    interrupt = control;
    const result = await task();
    if (mode === 'stale') current = false;
    if (mode === 'late-stop') control.abort();
    return result;
   },
   show: async (title, text, action) => {
    if (!pages.length) {
     assert.ok(text.includes(server.apiBase) && text.includes(server.namespace + '/repo'));
     assert.equal(credentials.length, 0);
     assert.equal(server.requests.length, baseline);
    }
    pages.push({title, text});
    if (mode !== 'cancel') await action?.run();
   },
  });
  const run = h.ui.commands[0].run('inspect', f.source);
  if (mode === 'denied') await assert.rejects(run, /identity unavailable/);
  else if (mode === 'stale') await assert.rejects(run, /source changed/);
  else assert.equal(await run, ['read','partial'].includes(mode) ? 'completed' : 'cancelled');
  await h.ui.close();
  const dispatched = server.requests.slice(baseline);
  assert.equal(active, mode === 'cancel' ? 0 : 1);
  assert.equal(credentials.length, active);
  assert.ok(dispatched.every(r => r.method === 'GET' && r.privateToken === 'one-use-fixture'));
  if (mode === 'cancel') assert.equal(dispatched.length, 0);
  if (['denied', 'stop'].includes(mode)) assert.equal(dispatched.length, 1);
  if (['read', 'partial'].includes(mode)) {
   const result = pages.slice(1).map(p => p.text).join('');
   for (const fact of [server.apiBase, server.selected, HEAD, 'owner', 'group/subgroup/repo', 'approvalRules',
    mode === 'partial' ? 'PARTIAL' : 'OBSERVED']) assert.ok(result.includes(fact), fact);
  } else assert.equal(pages.length, 1);
  assert.doesNotMatch(JSON.stringify([pages, h.notices]), /one-use-fixture|server-secret|not-for-display/);
  assert.deepEqual(f.c.listRepositoryConfigurationTargets(), targets);
  assert.deepEqual(f.c.inspectConversation(f.source), view);
  assert.equal(ledger(f.c), before);
  await f.c.guideRepositoryConfiguration({targetId:f.targetId, branch:'main'});
  assert.ok(f.server.requests.length && f.server.requests.every(r => r.token === 'token fixture-native-token'));
 }
});
test('current policy UI reads original target and branch without changing a pending write or its allowance',async t=>{
 const f=await policyWorld(t,{intercept:({req,res,body,state})=>{if(req.method==='PATCH'){Object.assign(state.repository,body);res.destroy();return true;}return false;}}),p=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});assert.equal((await f.c.applyRepositoryConfiguration({planId:p.planId})).phase,'UNKNOWN');const before=ledger(f.c),writes=f.server.requests.filter(r=>r.method!=='GET').length,h=command(f,policyChoices(),['main',f.file]);await h.run();assert.equal(ledger(f.c),before);assert.equal(f.server.requests.filter(r=>r.method!=='GET').length,writes);const result=h.shown.find(v=>v.title.startsWith('Current branch policy'));assert.ok(result);assert.match(result.text,new RegExp(f.targetId));assert.match(result.text,/Selected branch: main/);assert.match(result.text,/UNAVAILABLE/);assert.match(result.text,/required_approvals/);assert.match(result.text,/not complete|Visible current observations/);assert.doesNotMatch(result.text,/fixture-native-token|fixture-private-native/);await h.ui.close();
});
test('policy form cancellation sends no requests or credential substitution and pure target inspection allocates nothing',async t=>{
 const f=await policyWorld(t),before=ledger(f.c);let configurations=0;f.c.configureRepositoryConfigurationCredential=()=>configurations++;
 const acceptInitialValue=(_title,seed)=>{
     assert.equal(seed,'');
     return seed;
 };
 const correction=(title,seed)=>{
     assert.match(title,/branch name/);
     assert.equal(seed,'release candidate');
 };
 for(const inputs of [[undefined],['main',undefined],[acceptInitialValue,'x'.repeat(1025),undefined],['release candidate',correction]]){
     const h=command(f,policyChoices(),inputs);
     await h.run();
     assert.deepEqual(h.activity,[]);
     await h.ui.close();
 }
 assert.equal(configurations,0);assert.equal(f.server.requests.length,0);assert.equal(ledger(f.c),before);assert.equal(f.c.inspectRepositoryConfigurationTarget(f.targetId).state,'RETAINED');assert.equal(ledger(f.c),before);assert.throws(()=>f.c.inspectRepositoryConfigurationTarget('missing'),/unavailable/);
});
test('changed selected target refuses before configuring credentials and remote actor substitution cannot yield policy',async t=>{
 const f=await policyWorld(t);let configurations=0;const configure=f.c.configureRepositoryConfigurationCredential;f.c.configureRepositoryConfigurationCredential=options=>{configurations++;configure(options);};
 const row=f.c.store.one('SELECT data FROM effect_targets WHERE id=?',f.targetId),h=command(f,policyChoices(),['main',()=>{f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.target.repositoryId',10) WHERE id=?",f.targetId);return f.file;}]);await assert.rejects(h.run(),/Selected repository target changed/);assert.equal(configurations,0);assert.equal(f.server.requests.length,0);await h.ui.close();f.c.store.run('UPDATE effect_targets SET data=? WHERE id=?',row.data,f.targetId);
 f.server.state.actorId=8;const substituted=command(f,policyChoices(),['main',f.file]);await assert.rejects(substituted.run(),/registered|identity|target/i);assert.equal(substituted.shown.length,0);assert.deepEqual(substituted.activity,['Reading the current branch policy',null]);assert.deepEqual(substituted.notices,[]);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM works').n,0);assert.equal(f.server.requests.some(r=>r.method!=='GET'),false);await substituted.ui.close();
});
test('concurrent policy reads share the configuration credential lease without replacing original request',async t=>{
 let enter,release,hold=true;
 const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
 const f=await policyWorld(t,{intercept:async({req})=>{
  if(hold&&req.method==='GET'){hold=false;enter();await gate;}
  return false;
 }});
 const h=command(f,policyChoices(),['main',f.file]),competing=command(f,policyChoices(),['main',f.file]);
 t.after(()=>Promise.all([h.ui.close(),competing.ui.close()]));
 const task=h.run();
 await waitForStep(task,entered);
 try{
  assert.deepEqual(h.activity,['Reading the current branch policy']);
  await assert.rejects(competing.run(),/owns the credential session/);
 }finally{release();await task;}
 assert.deepEqual(h.activity,['Reading the current branch policy',null]);
 assert.deepEqual(h.notices,[]);assert.equal(h.shown.length,1);assert.equal(competing.shown.length,0);
});
test('navigation during policy observation suppresses results for another view and names original target and branch',async t=>{
 let current=true;const f=await policyWorld(t,{intercept:()=>{current=false;return false;}}),h=command(f,policyChoices(),['main',f.file],{isCurrent:()=>current}),before=ledger(f.c);await assert.rejects(h.run(),error=>error.message.includes(f.targetId)&&error.message.includes('main')&&error.message.includes('source changed'));assert.equal(h.shown.length,0);assert.equal(ledger(f.c),before);assert.equal(f.server.requests.some(r=>r.method!=='GET'),false);await h.ui.close();
});
test('UI shutdown aborts and joins an in-flight read without settling existing ledger or dispatching writes',async t=>{
 let enter;const entered=new Promise(r=>enter=r),f=await policyWorld(t,{intercept:({req})=>{if(req.method==='GET'){enter();return true;}return false;}}),before=ledger(f.c),h=command(f,policyChoices(),['main',f.file]),task=h.run();await waitForStep(task, entered);await h.ui.close();await assert.rejects(task,/Policy read/);assert.equal(ledger(f.c),before);assert.equal(f.server.requests.length,1);assert.equal(h.shown.length,0);
});

test('policy number and unsafe text correction stay in the same field and preserve the rest of the profile',async()=>{
 const choices=['ruleset.pullRequest.approvingCount','Edit value','ruleset.name','Edit value','Use staged profile'];
 const inputs=['11','2','Owned\u2028policy','Corrected policy'];
 let priorName;
 const result=await editRepositoryProfile({
  guard(){},show:async()=>assert.fail('Correction belongs in the field'),
  input:async(title,value,issue)=>{
   if(inputs.length===3){assert.equal(value,'11');assert.match(issue,/whole number from 0 to 10/);}
   if(inputs.length===2)priorName=value;
   if(inputs.length===1){assert.equal(value,priorName);assert.match(issue,/without control characters/);}
   assert.ok(title.startsWith(inputs.length>2?'ruleset.pullRequest.approvingCount':'ruleset.name'));
   return inputs.shift();
  },
  choose:async(_title,rows)=>{
   const next=choices.shift();
   if(next==='Use staged profile')assert.ok(rows.includes('ruleset.pullRequest.approvingCount · 2'));
   const row=rows.find(r=>r.startsWith(next));
   assert.ok(row,next);
   return row;
  },
 },'github','main');
 assert.equal(result.ruleset.name,'Corrected policy');
 assert.equal(result.ruleset.pullRequest.approvingCount,2);
 assert.deepEqual([inputs,choices],[[],[]]);
});

test('profile replacements start empty and blank keeps the last staged value including zero',async()=>{
 const choices=['ruleset.name','Edit value','ruleset.name','Edit value',
  'ruleset.pullRequest.approvingCount','Edit value','ruleset.pullRequest.approvingCount','Edit value','Use staged profile'];
 const inputs=['Team review','','0',''];
 const result=await editRepositoryProfile({
  guard(){},show:async()=>assert.fail('Expected a valid profile'),
  input:async(title,value)=>{
   assert.equal(value,'');
   if(inputs.length===1)assert.match(title,/leave blank to use 0/);
   return inputs.shift();
  },
  choose:async(_title,rows)=>{const next=choices.shift();return rows.find(row=>row.startsWith(next));},
 },'github','topic');
 assert.deepEqual([result.ruleset.name,result.ruleset.pullRequest.approvingCount],['Team review',0]);
 assert.deepEqual([inputs,choices],[[],[]]);
});

test('failed policy preview retains staged values for correction',async()=>{
 const choices=['ruleset.name','Edit value','Use staged profile','ruleset.name','Edit value','Use staged profile'];
 const inputs=['x'.repeat(129),'Corrected policy'];
 let errors=0;
 const result=await editRepositoryProfile({
  guard(){},show:async title=>{errors++;assert.match(title,/retained/);},
  input:async()=>inputs.shift(),choose:async(_title,rows)=>{
   const next=choices.shift();
   return rows.find(row=>row.startsWith(next));
  },
 },'github','main');
 assert.equal(errors,1);
 assert.equal(result.ruleset.name,'Corrected policy');
 assert.throws(()=>parseRepositoryConfigurationProfile({...result,ruleset:{...result.ruleset,name:''}}),/Bounded configuration text/);
});

test('duplicate policy context retains staged list and source failures still escape',async()=>{
 const picks=['protection.fields.status_check_contexts','Edit value','Add context','Add context','Save list','Use staged profile'];
 const inputs=['lint','ci\u0085check','lint',undefined],descriptions=[];
 const forms={guard(){},show:async()=>assert.fail('Correction belongs in the field'),input:async(_title,value,description)=>{
  descriptions.push([value,description]);return inputs.shift();
 },choose:async(_title,rows)=>{const next=picks.shift();assert.ok(next);const value=rows.find(r=>r.startsWith(next));assert.ok(value,next);return value;}};
 const result=await editRepositoryProfile(forms,'gitea','main');assert.deepEqual(result.protection.fields.status_check_contexts,['lint']);
 assert.deepEqual(descriptions.slice(0,2),[['',undefined],['',undefined]]);
 assert.equal(descriptions[2][0],'');assert.match(descriptions[2][1],/without control characters/);
 assert.equal(descriptions[3][0],'lint');assert.match(descriptions[3][1],/distinct printable context/);
 const changed=Error('Source changed');await assert.rejects(editRepositoryProfile({...forms,guard(){throw changed;}},'gitea','main'),e=>e===changed);
});

test('policy credential correction keeps the selected branch and leaves a non-path retry blank',async t=>{
    const f=await policyWorld(t);
    const before=ledger(f.c);
    const h=command(f,policyChoices(),['main','NOT_AN_ABSOLUTE_FILE',(_title,seed)=>{
        assert.equal(seed,'');
        assert.equal(f.server.requests.length,0);
        assert.equal(ledger(f.c),before);
        return f.file;
    }]);
    await h.run();
    const correction=h.shown.find(item=>item.title==='Credential file could not be read');
    assert.ok(correction);
    assert.doesNotMatch(correction.text,/NOT_AN_ABSOLUTE_FILE/);
    assert.ok(h.shown.some(item=>item.text.includes('Selected branch: main')));
    assert.ok(f.server.requests.some(item=>item.path.endsWith('/branches/main')));
    assert.ok(f.server.requests.every(item=>item.method==='GET'));
    assert.equal(ledger(f.c),before);
    await h.ui.close();
});

for (const boundary of ['catalogue', 'unreadable catalogue row', 'detail', 'audit outcome']) test('repository plan refuses changed original after '+boundary, async t=>{
 const f=await world(t);
 const plan=await f.c.previewRepositoryConfiguration({targetId:f.targetId,profile:f.server.profile});
 if(boundary==='audit outcome')await f.c.applyRepositoryConfiguration({planId:plan.planId});
 const fromCatalogue=boundary.includes('catalogue');
 let actions=0, changed;
 const drift=()=>{
  if(boundary==='unreadable catalogue row')f.c.store.run("UPDATE effect_operations SET data='{' WHERE id=?",plan.planId);
  else f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.nextAction','Changed in another view') WHERE id=?",plan.planId);
  changed={ledger:ledger(f.c),requests:f.server.requests.length};
 };
 const h=command(f,['Retained configuration plans',(_title,rows)=>{
  if(fromCatalogue)drift();
  return rows[0];
 },(_title,rows)=>{
  actions++;
  return rows.find(row=>row.startsWith(boundary==='detail'?'Inspect original plan':'Audit selected settings'));
 }], [f.file], {show:async()=>drift()});
 try { await assert.rejects(h.run(), /Original configuration plan changed/); }
 finally { await h.ui.close(); }
 assert.equal(actions,Number(!fromCatalogue));
 assert.deepEqual({ledger:ledger(f.c),requests:f.server.requests.length},changed);
});
