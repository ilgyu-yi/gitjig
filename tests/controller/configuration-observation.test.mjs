import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {openController} from '../../dist/controller/index.js';import {configureOwnedRepositoryConfigurationFixture} from '../../.qualification/controller-testing.js';import {configurationServer,configurationTarget,configurationProfile} from './configuration-fixture.mjs';
import {cancelAtResponseEnd,nativeConfigurationFixture} from '../platform/repository-configuration-fixture.mjs';
import { repositoryAuditText, repositoryPlanText } from '../../dist/ui/repository-presentation.js';

function reviewSummary(preview, locale = 'en') {
    return repositoryPlanText(preview, true, locale).split('Original observation · details')[0];
}

async function fieldAudit(t) {
    const fixture = await configurationServer();
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-field-audit-')));
    const c = await openController({ installationHome: path.join(root, 'home') }, { managementOnly: true });
    t.after(async () => { await c.close(); await fixture.close(); await fs.rm(root, { recursive: true, force: true }); });
    const { targetId } = c.registerRepositoryConfigurationTarget({ target: configurationTarget });
    configureOwnedRepositoryConfigurationFixture(c, { origin: fixture.origin, token: 'fixture-original' });
    return { c, targetId, fixture, writes: () => fixture.requests.filter(r => r.method !== 'GET').length };
}

for (const withRuleset of [false, true]) test('GitHub audit explains drift in a selected merge field that already matched · ' +
    (withRuleset ? 'two steps' : 'one step'), async t => {
    const { c, targetId, fixture, writes } = await fieldAudit(t);
    const { version, ruleset } = configurationProfile();
    const profile = { version, mergeMethods: { merge: true, rebase: true }, ...(withRuleset ? { ruleset } : {}) };
    const preview = await c.previewRepositoryConfiguration({ targetId, profile });
    const summary = reviewSummary(preview);
    assert.match(summary, /allow_rebase_merge: false → true\nUnchanged values included in this step\nallow_merge_commit: true/);
    assert.equal(summary.match(/allow_rebase_merge:/g)?.length, 1);
    assert.doesNotMatch(summary, /allow_squash_merge/);
    assert.match(reviewSummary(preview, 'ko'), /이 단계에서 함께 전송하는 기존 값\nallow_merge_commit: true/);
    assert.equal(writes(), 0);
    const op = { planId: preview.planId }, applied = await c.applyRepositoryConfiguration(op);
    assert.equal(applied.phase, 'CONFIRMED');
    assert.deepEqual(applied.steps.at(-1).observations.map(row => row.path), ['allow_rebase_merge']);
    const before = writes();
    assert.equal(before, withRuleset ? 2 : 1);
    assert.equal((await c.auditRepositoryConfiguration(op)).complete, true);
    fixture.repo.allow_merge_commit = false;
    const audit = await c.auditRepositoryConfiguration(op);
    assert.equal(audit.complete, false);
    const fields = audit.steps.at(-1).result.fieldObservations;
    assert.deepEqual(fields.filter(row => row.path === 'allow_merge_commit'),
        [{ path: 'allow_merge_commit', state: 'conflicting', actual: false }]);
    assert.equal(fields.find(row => row.path === 'allow_rebase_merge').state, 'matching');
    assert.ok(!fields.some(row => row.path === 'allow_squash_merge'));
    assert.match(repositoryAuditText(audit), /allow_merge_commit: "conflicting" · current actual false/);
    assert.deepEqual(audit.view.steps, applied.steps);
    assert.equal(writes(), before);
});

test('GitHub audit identifies untouched ruleset fields on drift and unavailable readback', async t => {
    const { c, targetId, fixture, writes } = await fieldAudit(t);
    const { version, ruleset } = configurationProfile();
    const original = await c.previewRepositoryConfiguration({ targetId, profile: { version, ruleset } });
    assert.equal((await c.applyRepositoryConfiguration({ planId: original.planId })).phase, 'CONFIRMED');
    const rule = [...fixture.rules.values()].find(row => row.id !== 99);
    const preview = await c.previewRepositoryConfiguration({
        targetId, ownedCreationOperationId: original.planId,
        profile: { version, ruleset: { ...ruleset, name: rule.name, nonFastForward: false } },
    });
    const { planId } = preview, summary = reviewSummary(preview);
    assert.match(summary, /Unchanged values included in this step\n[\s\S]*ruleset\.enforcement: "active"/);
    assert.match(summary, /ruleset\.bypass_actors: \[\]/);
    assert.equal(summary.match(/ruleset\.rules:/g)?.length, 1);
    assert.equal(writes(), 1);
    const applied = await c.applyRepositoryConfiguration({ planId });
    assert.equal(applied.phase, 'CONFIRMED');
    assert.deepEqual(applied.steps[0].observations.map(row => row.path), ['ruleset.rules']);
    const before = writes();
    rule.enforcement = 'disabled';
    for (const [state, actual] of [['conflicting', 'disabled'], ['unknown', null]]) {
        if (state === 'unknown') fixture.failNextDetail();
        const audit = await c.auditRepositoryConfiguration({ planId });
        assert.equal(audit.complete, false);
        const fields = audit.steps[0].result.fieldObservations;
        assert.deepEqual(fields.filter(row => row.path === 'ruleset.enforcement'), [{ path: 'ruleset.enforcement', state, actual }]);
        assert.deepEqual(audit.view.steps, applied.steps);
        assert.equal(writes(), before);
    }
});


for (const drift of ['before first write', 'after confirmed creation'])
test('GitHub two-step preflight stops on selected drift ' + drift, async t => {
    let changed = false;
    const fixture = await configurationServer({actor() {
        if (drift === 'after confirmed creation') {
            const rule = [...fixture.rules.values()].find(rule => rule.id !== 99);
            if (rule) { changed = true; rule.enforcement = 'disabled'; }
        }
        return {id: 7, type: 'User', login: 'owner'};
    }});
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-ordered-plan-')));
    const c = await openController({installationHome: path.join(root, 'home')}, {managementOnly: true});
    t.after(async () => { await c.close(); await fixture.close(); await fs.rm(root, {recursive: true, force: true}); });
    const {targetId} = c.registerRepositoryConfigurationTarget({target: configurationTarget});
    configureOwnedRepositoryConfigurationFixture(c, {origin: fixture.origin, token: 'fixture-original'});
    const preview = await c.previewRepositoryConfiguration({targetId, profile: configurationProfile()});
    assert.equal(preview.steps.length, 2);
    if (drift === 'before first write') fixture.repo.allow_rebase_merge = true;
    const held = await c.applyRepositoryConfiguration({planId: preview.planId});
    const partial = drift === 'after confirmed creation';
    assert.equal(changed, partial);
    assert.deepEqual(fixture.requests.filter(r => r.method !== 'GET').map(r => r.method), partial ? ['POST'] : []);
    assert.deepEqual(held.steps.map(step => step.state), [partial ? 'CONFIRMED' : 'PENDING', 'PENDING']);
    assert.notEqual(held.phase, 'CONFIRMED');
});

for (const unchanged of ['merge methods', 'owned ruleset']) for (const stage of ['preflight', 'audit'])
test('GitHub ' + stage + ' includes selected ' + unchanged + ' that needed no write', async t => {
    const fixture = await configurationServer();
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-mixed-profile-')));
    const c = await openController({installationHome: path.join(root, 'home')}, {managementOnly: true});
    t.after(async () => { await c.close(); await fixture.close(); await fs.rm(root, {recursive: true, force: true}); });
    const {targetId} = c.registerRepositoryConfigurationTarget({target: configurationTarget});
    configureOwnedRepositoryConfigurationFixture(c, {origin: fixture.origin, token: 'fixture-original'});
    const profile = configurationProfile();
    const writes = () => fixture.requests.filter(r => r.method !== 'GET').length;
    let preview, drift;
    if (unchanged === 'merge methods') {
        profile.mergeMethods.rebase = false;
        preview = await c.previewRepositoryConfiguration({targetId, profile});
        drift = () => { fixture.repo.allow_rebase_merge = true; };
    } else {
        const create = await c.previewRepositoryConfiguration({targetId, profile: {version: profile.version, ruleset: profile.ruleset}});
        assert.equal((await c.applyRepositoryConfiguration({planId: create.planId})).phase, 'CONFIRMED');
        const owned = [...fixture.rules.values()].find(rule => rule.id !== 99);
        profile.ruleset.name = owned.name;
        preview = await c.previewRepositoryConfiguration({targetId, profile, ownedCreationOperationId: create.planId});
        drift = () => { owned.enforcement = 'disabled'; };
    }
    const op = {planId: preview.planId}, before = writes();
    assert.equal(preview.plan.steps.length, 1);
    const match = unchanged === 'merge methods' ? 'allow_rebase_merge: false' : 'profile.ruleset.enforcement: "active"';
    for (const [locale, label] of [['en', 'Selected settings that already matched at preview'], ['ko', '미리보기 당시 이미 일치한 선택 설정']]) {
        assert.ok(reviewSummary(preview, locale).split(label)[1]?.includes(match));
    }
    if (stage === 'preflight') {
        drift();
        const refused = await c.applyRepositoryConfiguration(op);
        assert.equal(writes(), before);
        assert.equal(refused.phase, 'REFUSED');
        return;
    }
    const applied = await c.applyRepositoryConfiguration(op);
    assert.equal(applied.phase, 'CONFIRMED');
    assert.equal((await c.auditRepositoryConfiguration(op)).complete, true);
    drift();
    const audit = await c.auditRepositoryConfiguration(op);
    assert.equal(audit.complete, false);
    assert.ok(audit.steps.some(row => row.result.fieldObservations.some(f => f.state === 'conflicting')));
    assert.deepEqual(audit.view.steps, applied.steps);
    assert.equal(writes(), before + 1);
});

for(const action of ['preview','apply'])
test('GitHub no-op '+action+' cannot accept a final GET after its deadline',{timeout:5000},async t=>{
 const fixture=await configurationServer();
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-config-noop-end-')));
 const c=await openController({installationHome:path.join(root,'home')});
 t.after(async()=>{await c.close();await fixture.close();await fs.rm(root,{recursive:true,force:true});});
 const {targetId}=c.registerRepositoryConfigurationTarget({target:configurationTarget});
 configureOwnedRepositoryConfigurationFixture(c,{origin:fixture.origin,token:'fixture-original'});
 const preview=()=>c.previewRepositoryConfiguration({targetId,profile:{version:'no-op',mergeMethods:{merge:true}}});
 const plan=action==='apply'?await preview():null;
 const deadline=new AbortController(),timeout=AbortSignal.timeout.bind(AbortSignal);
 let first;
 t.mock.method(AbortSignal,'timeout',ms=>{
  if(first!==undefined)return timeout(ms);
  first=ms;
  return deadline.signal;
 });
 cancelAtResponseEnd(t,deadline,request=>request.method==='GET'&&request.path==='/repos/owner/repo');
 const result=plan?await c.applyRepositoryConfiguration({planId:plan.planId}):await preview();
 assert.ok(deadline.signal.aborted);
 assert.equal(first,Number(process.env.GITJIG_HOSTED_OPERATION_MS??3600000));
 assert.equal(result.phase,'REFUSED');
 assert.doesNotMatch(JSON.stringify(result),/private owner reason/);
 assert.match(result.blocked.join(),/deadline exceeded/);
 assert.equal(c.inspectWork(result.workId).state,'ACTIVE');
 assert.equal(c.inspectWork(result.workId).allowance.reserved,0);
 assert.equal(result.receiptIds.length,plan?.receiptIds.length??0);
 assert.ok(fixture.requests.every(r=>r.method==='GET'));
});

for(const provider of ['gitea','gitlab'])for(const action of ['apply','audit'])
test(provider+' configuration '+action+' shares the original deadline across separately charged steps',{timeout:10000},async t=>{
 const deadline=new AbortController(),entered=new Set();
 let armed=false;
 const fixture=await nativeConfigurationFixture(provider,{intercept({req}){
  if(!armed)return;
  const run=c.store.one("SELECT id FROM runs WHERE phase='RUNNING'");
  if(run&&req.method==='GET')entered.add(run.id);
  if(entered.size===2)deadline.abort(new DOMException('private clock detail','TimeoutError'));
 }});
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-config-clock-')));
 const c=await openController({installationHome:path.join(root,'home')});
 t.after(async()=>{await c.close();await fixture.close();await fs.rm(root,{recursive:true,force:true});});
 const {targetId}=c.registerRepositoryConfigurationTarget({target:fixture.target});
 configureOwnedRepositoryConfigurationFixture(c,{origin:fixture.origin,token:'fixture-native-token'});
 const {planId,workId,steps}=await c.previewRepositoryConfiguration({targetId,profile:fixture.profile});
 assert.equal(steps.length,2);
 const apply=()=>c.applyRepositoryConfiguration({planId});
 const audit=()=>c.auditRepositoryConfiguration({planId});
 const writes=()=>fixture.requests.filter(r=>r.method!=='GET').map(r=>r.path);
 if(action==='audit')assert.equal((await apply()).phase,'CONFIRMED');
 const before=c.inspectWork(workId).allowance;
 const timeout=AbortSignal.timeout.bind(AbortSignal);
 let first;
 const hook=t.mock.method(AbortSignal,'timeout',ms=>{
  if(first!==undefined)return timeout(ms);
  first=ms;
  return deadline.signal;
 });
 armed=true;
 const result=await (action==='apply'?apply():audit());
 armed=false;
 hook.mock.restore();
 assert.equal(first,Number(process.env.GITJIG_HOSTED_OPERATION_MS??3600000));
 assert.equal(entered.size,2);
 assert.deepEqual({...c.inspectWork(workId).allowance},{...before,consumed:before.consumed+2,reserved:0});
 assert.doesNotMatch(JSON.stringify(result),/private clock detail/);
 if(action==='apply'){
  assert.equal(result.phase,'PARTIAL');
  assert.deepEqual(result.steps.map(s=>s.state),['CONFIRMED','PENDING']);
  assert.equal(result.nextAction,'applyRepositoryConfiguration');
  assert.equal(writes().length,1);
  assert.match(result.blocked.join(),/deadline exceeded/);
  assert.equal((await apply()).phase,'CONFIRMED');
 }else{
  assert.equal(result.complete,false);
  assert.equal(result.view.phase,'CONFIRMED');
  assert.deepEqual(result.steps.map(s=>s.journalId),[steps[0].journalId]);
  assert.match(result.unknowns.join(),/deadline exceeded/);
  assert.ok((await audit()).complete);
 }
 assert.equal(writes().length,2);
 assert.equal(new Set(writes()).size,2);
});

test('stopping the second audit read preserves only the completed observation', {timeout:5000}, async t=>{
 let hold=false, enter, close;
 const entered=new Promise(resolve=>{enter=resolve;}), closed=new Promise(resolve=>{close=resolve;});
 const fixture=await nativeConfigurationFixture('gitea',{intercept({req,res,relative}){
  if(!hold||req.method!=='GET'||relative!=='/repos/owner/repo/branch_protections/main')return false;
  hold=false;
  res.once('close',close);
  enter();
  return true;
 }});
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-audit-stop-')));
 const c=await openController({installationHome:path.join(root,'home')});
 t.after(async()=>{await c.close();await fixture.close();await fs.rm(root,{recursive:true,force:true});});
 const {targetId}=c.registerRepositoryConfigurationTarget({target:fixture.target});
 configureOwnedRepositoryConfigurationFixture(c,{origin:fixture.origin,token:'fixture-native-token'});
 const prepared=await c.previewRepositoryConfiguration({targetId,profile:fixture.profile});
 const original=await c.applyRepositoryConfiguration({planId:prepared.planId});
 assert.equal(original.phase,'CONFIRMED');
 assert.equal(original.steps.length,2);
 const before=c.inspectWork(original.workId).allowance, requests=fixture.requests.length;
 const refused=await c.auditRepositoryConfiguration({planId:original.planId,signal:AbortSignal.abort(Error('Stopped before audit'))});
 assert.equal(refused.complete,false);
 assert.deepEqual(refused.view,original);
 assert.deepEqual(c.inspectWork(original.workId).allowance,before);
 assert.equal(fixture.requests.length,requests);
 const count=()=>c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='configuration-audit'",original.planId).n;
 const startCount=count(),abort=new AbortController();
 hold=true;
 const pending=c.auditRepositoryConfiguration({planId:original.planId,signal:abort.signal});
 await entered;
 try {assert.equal(count(),startCount+1);} finally {abort.abort();}
 const result=await pending;
 await closed;
 assert.equal(result.complete,false);
 assert.equal(result.steps.length,1);
 assert.equal(result.steps[0].journalId,original.steps[0].journalId);
 assert.equal(result.steps[0].result.outcome,'confirmed');
 assert.equal(count(),startCount+1);
 assert.deepEqual(result.view.steps,original.steps);
 assert.deepEqual([result.view.phase,result.view.workId,result.view.revision],['CONFIRMED',original.workId,original.revision]);
 assert.deepEqual({...c.inspectWork(original.workId).allowance},{...before,consumed:before.consumed+2});
 assert.ok(fixture.requests.slice(requests).every(request=>request.method==='GET'));
});

test('stopping a no-op audit creates no new observation receipt', {timeout:5000}, async t=>{
 const fixture=await configurationServer();
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-noop-audit-stop-')));
 const c=await openController({installationHome:path.join(root,'home')});
 t.after(async()=>{await c.close();await fixture.close();await fs.rm(root,{recursive:true,force:true});});
 const {targetId}=c.registerRepositoryConfigurationTarget({target:configurationTarget});
 configureOwnedRepositoryConfigurationFixture(c,{origin:fixture.origin,token:'fixture-original'});
 const plan=await c.previewRepositoryConfiguration({targetId,profile:{version:'no-op',mergeMethods:{merge:true}}});
 assert.equal(plan.plan.steps.length,0);
 const hold=fixture.holdNext('/user','GET'), abort=new AbortController();
 const before=c.inspectWork(plan.workId).allowance,requests=fixture.requests.length;
 const pending=c.auditRepositoryConfiguration({planId:plan.planId,signal:abort.signal});
 await hold.entered;
 let result;
 try {abort.abort(Error('Owner stopped no-op audit'));result=await pending;} finally {hold.release();}
 assert.deepEqual(result.view,plan);
 assert.deepEqual(result.steps,[]);
 assert.equal(result.complete,false);
 assert.deepEqual({...c.inspectWork(plan.workId).allowance},{...before,consumed:before.consumed+1});
 assert.deepEqual(fixture.requests.slice(requests).map(({method,path})=>[method,path]),[['GET','/user']]);
});
test('absent actual preview is never complete and no-op configuration completion requires fresh actual selected values',{timeout:5000},async()=>{const f=await configurationServer(),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-config-observation-'))),c=await openController({installationHome:path.join(root,'home')});let passed=false;try{const t=c.registerRepositoryConfigurationTarget({target:configurationTarget}),profile={version:'desired-noop',mergeMethods:{merge:true}};const unavailable=await c.previewRepositoryConfiguration({targetId:t.targetId,profile});assert.equal(unavailable.phase,'REFUSED');assert.equal(unavailable.plan,null);const audit=await c.auditRepositoryConfiguration({planId:unavailable.planId});assert.equal(audit.complete,false,JSON.stringify(audit));assert.notEqual((await c.reconcileRepositoryConfiguration({planId:unavailable.planId})).phase,'CONFIRMED');configureOwnedRepositoryConfigurationFixture(c,{origin:f.origin,token:'fixture-original'});const p=await c.previewRepositoryConfiguration({targetId:t.targetId,profile,continuationPlanId:unavailable.planId});assert.equal(p.phase,'PREVIEWED');assert.equal(p.plan.steps.length,0);assert.equal((await c.auditRepositoryConfiguration({planId:p.planId})).complete,true);f.repo.allow_merge_commit=false;const drift=await c.auditRepositoryConfiguration({planId:p.planId});assert.equal(drift.complete,false);assert.notEqual((await c.reconcileRepositoryConfiguration({planId:p.planId})).phase,'CONFIRMED');assert.equal(f.requests.filter(r=>r.method!=='GET').length,0);passed=true;}finally{await c.close();await f.close();if(passed)await fs.rm(root,{recursive:true,force:true});else console.error('Retained config observation '+root);}});
test('an unsupported selected owned group remains incomplete even when executable step list is empty',{timeout:5000},async()=>{const f=await configurationServer(),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-config-manual-'))),c=await openController({installationHome:path.join(root,'home')});let passed=false;try{const t=c.registerRepositoryConfigurationTarget({target:configurationTarget});configureOwnedRepositoryConfigurationFixture(c,{origin:f.origin,token:'fixture-original'});const profile={version:'supported-rule',ruleset:{name:'owner-branch',enforcement:'active',include:['refs/heads/main'],exclude:[],nonFastForward:true,deletion:true,bypassUsers:[]}},created=await c.previewRepositoryConfiguration({targetId:t.targetId,profile});assert.equal((await c.applyRepositoryConfiguration({planId:created.planId})).phase,'CONFIRMED');[...f.rules.values()].find(r=>r.id!==99).rules.push({type:'unsupported_future_rule'});const p=await c.previewRepositoryConfiguration({targetId:t.targetId,profile,ownedCreationOperationId:created.planId});assert.equal(p.plan.steps.length,0);assert.ok(p.plan.manual.length);const before=f.requests.filter(r=>r.method!=='GET').length;assert.equal((await c.applyRepositoryConfiguration({planId:p.planId})).phase,'REFUSED');assert.equal((await c.auditRepositoryConfiguration({planId:p.planId})).complete,false);assert.notEqual((await c.reconcileRepositoryConfiguration({planId:p.planId})).phase,'CONFIRMED');assert.equal(f.requests.filter(r=>r.method!=='GET').length,before);passed=true;}finally{await c.close();await f.close();if(passed)await fs.rm(root,{recursive:true,force:true});else console.error('Retained unsupported selected config '+root);}});
