import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {nativeConfigurationFixture,createdProtection} from '../platform/repository-configuration-fixture.mjs';
import {repositoryTlsFixture} from '../platform/repository-tls-fixture.mjs';
const execute=promisify(execFile);
const entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/main.js');
const guard=process.env.GITJIG_UI_MODULE_GUARD?['--import',process.env.GITJIG_UI_MODULE_GUARD]:[];
const startCli=(args,cert)=>execute(process.execPath,[...guard,'--import',path.resolve('tests/cli/no-sdk-loader.mjs'),entry,...args],{timeout:15000,env:{...process.env,NODE_EXTRA_CA_CERTS:cert}});
async function cli(args,cert){try{return {code:0,...await startCli(args,cert)};}catch(e){if(typeof e.code==='number')return {code:e.code,stdout:e.stdout,stderr:e.stderr};throw e;}}

test('a delayed apply can pin the reviewed revision when another preview reuses its plan ID', async t => {
    const tls = await repositoryTlsFixture(t), home = path.join(tls.root, 'home');
    const server = await nativeConfigurationFixture('gitea', { tls: tls.tls });
    t.after(() => server.close());
    const file = async (name, value) => {
        const destination = path.join(tls.root, name + '.json');
        await fs.writeFile(destination, JSON.stringify(value), { mode: 0o600 });
        return destination;
    };
    const call = (...args) => cli(['repo', args[0], '--home', home, ...args.slice(1)], tls.cert);
    const read = async (...args) => {
        const result = await call(...args);
        assert.equal(result.code, 0, result.stderr);
        return JSON.parse(result.stdout);
    };
    const credential = ['--credential-profile', await file('credential', { token: 'fixture-native-token' })];
    const target = await read('register-target', '--target-profile', await file('target', server.target));
    const preview = ['preview', '--target', target.targetId, ...credential, '--profile'];
    const first = await read(...preview, await file('initial', server.profile));
    const apply = ['apply', '--plan', first.planId, ...credential, '--revision'];
    const revised = await read(...preview, await file('updated', { ...server.profile, repository: { allow_rebase: true } }),
        '--continuation-plan', first.planId);
    assert.equal(revised.planId, first.planId);
    assert.equal(revised.revision, first.revision + 1);
    const ledger = () => {
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try {
            return ['works', 'runs', 'budgets', 'effect_operations', 'effect_receipts'].map(
                table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
        } finally { db.close(); }
    };
    const refuseStale = async () => {
        const before = ledger(), requests = server.requests.length;
        const stale = await call(...apply, String(first.revision));
        assert.equal(stale.code, 2);
        assert.match(JSON.parse(stale.stderr).message, /revision changed.*Review the current plan/);
        assert.equal(server.requests.length, requests);
        assert.deepEqual(ledger(), before);
    };
    const requests = server.requests.length;
    for (const value of ['0', '9007199254740992']) {
        const invalid = await call(...apply, value);
        assert.equal(invalid.code, 2);
        assert.equal(JSON.parse(invalid.stderr).error, 'USAGE');
    }
    assert.equal(server.requests.length, requests);
    await refuseStale();
    assert.equal(server.state.repository.allow_rebase, false);
    const applied = await read(...apply, String(revised.revision));
    assert.equal(applied.phase, 'CONFIRMED');
    assert.equal(applied.revision, revised.revision);
    assert.equal(server.state.repository.allow_rebase, true);
    assert.equal(server.state.repository.allow_merge_commits, true);
    await refuseStale();
});

for (const action of ['apply', 'reconcile', 'audit']) test('abrupt '+action+' preserves the validated GitLab protection ID before readback completes', async t => {
    const tls = await repositoryTlsFixture(t), home = path.join(tls.root, 'home');
    let child, created, observed = false;
    const server = await nativeConfigurationFixture('gitlab', {tls:tls.tls, absent:true, intercept({req, res, body, state, relative}) {
        if (req.method === 'POST') {
            created = body;
            if (action !== 'apply') {
                state.protection = createdProtection('gitlab', body);
                res.destroy();
                return true;
            }
        }
        if (!child || !created || req.method !== 'GET') return;
        if (action === 'apply' || observed) {
            child.kill('SIGKILL');
            return true;
        }
        if (relative.endsWith('/protected_branches/main')) observed = true;
    }});
    t.after(() => server.close());
    const save = async (name, value) => {
        const file = path.join(tls.root, name + '.json');
        await fs.writeFile(file, JSON.stringify(value), {mode:0o600});
        return file;
    };
    const credential = ['--credential-profile', await save('credential', {token:'fixture-native-token'})];
    const args = (verb, params) => ['repo', verb, '--home', home, ...params];
    const read = async (verb, params, code=0) => {
        const result = await cli(args(verb, params), tls.cert);
        assert.equal(result.code, code, result.stderr + result.stdout);
        return JSON.parse(result.stdout);
    };
    const recommended = await cli(['repo','recommend','--provider','gitlab','--mode','create','--branch','main'],tls.cert);
    assert.equal(recommended.code, 0, recommended.stderr);
    const desired = JSON.parse(recommended.stdout);
    delete desired.repository;
    const {targetId} = await read('register-target', ['--target-profile', await save('target', server.target)]);
    const plan = await read('preview', ['--target',targetId,'--profile',await save('desired',desired), ...credential]);
    const scope = ['--plan',plan.planId], operation = [...scope, ...credential];
    if (action !== 'apply') assert.equal((await read('apply', operation, 2)).phase, 'UNKNOWN');
    const pending = startCli(args(action, operation), tls.cert);
    child = pending.child;
    await assert.rejects(pending, {signal:'SIGKILL'});
    child = undefined;
    assert.equal(server.state.protection.id, 21);
    const after = await read('plan', scope);
    server.state.protection = createdProtection('gitlab', created, 22);
    assert.equal(after.steps[0].nativeResource?.id, 21);
    assert.equal(after.workId, plan.workId);
    assert.notEqual(after.steps[0].state, 'CONFIRMED');
    const wrong = await read('reconcile', operation, 2);
    assert.equal(wrong.phase, 'UNKNOWN');
    assert.equal(wrong.steps[0].nativeResource.id, 21);
    server.state.protection = createdProtection('gitlab', created, 21);
    const confirmed = await read('reconcile', operation);
    assert.equal(confirmed.phase,'CONFIRMED');
    assert.equal(confirmed.workId, plan.workId);
    assert.equal(confirmed.steps[0].nativeResource.id, 21);
    assert.deepEqual(server.requests.filter(r=>r.method!=='GET').map(r=>r.method), ['POST']);
});

for(const interruption of ['apply','reconcile'])
test('a killed owner during '+interruption+' reconciles the first native write before explicitly applying only the remaining setting over HTTPS',async t=>{
    const tls=await repositoryTlsFixture(t),home=path.join(tls.root,'home');
    let owner,firstWrite;
    const server=await nativeConfigurationFixture('gitlab',{tls:tls.tls,intercept({req,res,body}){
        if(req.method==='PUT'&&!firstWrite){
            firstWrite=body;
            if(interruption==='reconcile'){
                res.destroy();
                return true;
            }
        }
        if(owner&&req.method===(interruption==='apply'?'PUT':'GET')){
            owner.kill('SIGKILL');
            return true;
        }
    }});
    t.after(()=>server.close());
    const save=async(name,value)=>{
        const file=path.join(tls.root,name+'.json');
        await fs.writeFile(file,JSON.stringify(value),{mode:0o600});
        return file;
    };
    const credential=['--credential-profile',await save('credential',{token:'fixture-native-token'})];
    const args=(action,parameters)=>['repo',action,'--home',home,...parameters];
    const read=async(action,parameters,expected=0)=>{
        const result=await cli(args(action,parameters),tls.cert);
        assert.equal(result.code,expected,result.stderr+result.stdout);
        assert.doesNotMatch(result.stdout,/fixture-native-token|fixture-private-native/);
        return JSON.parse(result.stdout);
    };
    const {targetId}=await read('register-target',['--target-profile',await save('target',server.target)]);
    const plan=await read('preview',['--target',targetId,'--profile',await save('profile',server.profile),...credential]);
    const scope=['--plan',plan.planId],operation=[...scope,...credential];
    const writes=()=>server.requests.filter(row=>row.method!=='GET').map(row=>row.method);
    const snapshot=()=>{
        const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});
        try{
            const grant=db.prepare('SELECT * FROM effect_delegations').all();
            const work=db.prepare('SELECT id,state FROM works').all();
            const budget=db.prepare("SELECT consumed,reserved FROM budgets WHERE kind='execution'").get();
            return {grant,work,budget:{...budget}};
        }finally{db.close();}
    };
    const original=snapshot();
    const initial=interruption==='apply'?1:2;
    if(interruption==='reconcile')assert.equal((await read('apply',operation,2)).phase,'UNKNOWN');
    const started=startCli(args(interruption,operation),tls.cert);
    owner=started.child;
    await assert.rejects(started,{signal:'SIGKILL'});
    owner=undefined;
    assert.deepEqual(writes(),['PUT']);
    assert.deepEqual(snapshot().budget,{consumed:initial,reserved:1});
    const unresolved=await read('reconcile',operation,2);
    assert.equal(unresolved.phase,'UNKNOWN');
    if(interruption==='apply')assert.equal(snapshot().work[0].state,'INTERRUPTED');
    const before=server.requests.length;
    assert.equal((await read('apply',operation,2)).phase,'UNKNOWN');
    assert.equal(server.requests.length,before);
    Object.assign(server.state.repository,firstWrite);
    const partial=await read('reconcile',operation,2);
    assert.equal(partial.phase,'PARTIAL');
    assert.deepEqual(partial.steps.map(step=>step.state),['CONFIRMED','PENDING']);
    assert.deepEqual(writes(),['PUT']);
    assert.equal(partial.nextAction,'applyRepositoryConfiguration');
    assert.deepEqual(snapshot(),{...original,budget:{consumed:initial+3,reserved:0}});
    assert.deepEqual(await read('plan',scope),partial);
    const complete=await read('apply',operation);
    assert.equal(complete.phase,'CONFIRMED');
    assert.equal(complete.workId,plan.workId);
    assert.deepEqual(complete.steps[0],partial.steps[0]);
    assert.deepEqual(writes(),['PUT','PATCH']);
    assert.deepEqual(snapshot().grant,original.grant);
    assert.deepEqual(snapshot().budget,{consumed:initial+4,reserved:0});
});
test('original model-free native configuration CLI previews, applies and audits across reopen over owned trusted HTTPS',async t=>{
 const tls=await repositoryTlsFixture(t),credential=path.join(tls.root,'credential.json');await fs.writeFile(credential,'{"token":"fixture-native-token"}',{mode:0o600});
 for(const provider of ['gitea','gitlab']){
  const server=await nativeConfigurationFixture(provider,{tls:tls.tls});try{
   const home=path.join(tls.root,provider),target=path.join(tls.root,provider+'-target.json'),profile=path.join(tls.root,provider+'-profile.json');await fs.writeFile(target,JSON.stringify(server.target),{mode:0o600});await fs.writeFile(profile,JSON.stringify(server.profile),{mode:0o600});
   const call=(action,args=[])=>cli(['repo',action,'--home',home,...args],tls.cert),decode=(result,code=0)=>{assert.equal(result.code,code,result.stderr+result.stdout);assert.doesNotMatch(result.stdout,/fixture-native-token|fixture-private-native/);return JSON.parse(result.stdout);};
   const registered=decode(await call('register-target',['--provider',provider,'--api-base',server.target.apiBase,'--owner',server.target.owner,'--repo',server.target.repository,'--credential-profile',credential]));await fs.mkdir(path.join(home,'config'),{mode:0o700});await fs.writeFile(path.join(home,'config/startup.json'),'{broken',{mode:0o600});
   assert.equal(decode(await call('register-target',['--target-profile',target])).targetId,registered.targetId);assert.deepEqual(registered.target,server.target);assert.equal(server.requests.length,4);assert.equal(decode(await call('targets')).targets[0].targetId,registered.targetId);
   const preview=decode(await call('preview',['--target',registered.targetId,'--profile',profile,'--credential-profile',credential]));assert.equal(preview.phase,'PREVIEWED');assert.equal(decode(await call('plans')).plans[0].planId,preview.planId);assert.equal(preview.activation,'explicit-owner-native/v1');assert.equal(server.requests.some(r=>r.method!=='GET'),false);
   const args=['--plan',preview.planId,'--credential-profile',credential];
   const refuseWithoutTransmission=async (expected,guidance)=>{
    const before=server.requests.length,result=await call('reconcile',args);
    assert.notEqual(result.code,0);
    assert.match(result.stderr,/No unresolved native configuration transmission/);
    assert.ok(result.stderr.includes('repo '+guidance+' --plan '+preview.planId));
    assert.equal(server.requests.length,before);
    assert.deepEqual(decode(await call('plan',['--plan',preview.planId])),expected);
   };
   await refuseWithoutTransmission(preview,'plan');
   const applied=decode(await call('apply',args));assert.equal(applied.phase,'CONFIRMED');assert.equal(applied.workId,preview.workId);assert.equal(server.requests.filter(r=>r.method!=='GET').length,2);
   const matching=decode(await call('audit',args));assert.equal(matching.complete,true);
   if (provider==='gitea') server.state.protection.required_approvals=2;
   else server.state.protection.allow_force_push=true;
   await refuseWithoutTransmission(matching.view,'audit');
   const audit=decode(await call('audit',args),2);
   assert.equal(audit.complete,false);
   assert.equal(audit.view.phase,'CONFIRMED');
   assert.deepEqual(audit.view.steps,applied.steps);
   assert.equal(server.requests.filter(r=>r.method!=='GET').length,2);
   const recommended=decode(await cli(['repo','recommend','--branch','main','--provider',provider],tls.cert));assert.equal(recommended.provider,provider);
   const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT COUNT(*) AS n FROM works').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM role_launches').get().n,0);assert.equal(db.prepare("SELECT consumed FROM budgets WHERE kind='execution'").get().consumed,7);}finally{db.close();}
   if (provider === 'gitlab') {
    const next = decode(await call('preview', ['--target', registered.targetId, '--profile', profile, '--credential-profile', credential]));
    assert.deepEqual(next.steps.map(step => step.kind), ['patch-native-protection']);
    const selected = ['--plan', next.planId, '--credential-profile', credential];
    assert.equal(decode(await call('apply', selected)).phase, 'CONFIRMED');
    server.state.repository.only_allow_merge_if_pipeline_succeeds = false;
    const drift = decode(await call('audit', selected), 2);
    assert.equal(drift.complete, false);
    assert.ok(drift.steps[0].result.fieldObservations.some(f =>
        f.path === 'repository.only_allow_merge_if_pipeline_succeeds' && f.state === 'conflicting'));
    assert.equal(server.requests.filter(r => r.method !== 'GET').length, 3);
    const settings = ['--target', registered.targetId, '--profile', profile, '--credential-profile', credential];
    const mixed = decode(await call('preview', settings));
    assert.deepEqual(mixed.steps.map(step => step.kind), ['patch-native-repository']);
    const original = ['--plan', mixed.planId, '--credential-profile', credential];
    const retained = decode(await call('plan', ['--plan', mixed.planId]));
    assert.equal(retained.plan.matchedGitLabProtectionId, server.state.protection.id);
    server.state.protection.id++;
    const refused = decode(await call('apply', original), 2);
    assert.equal(refused.phase, 'REFUSED');
    assert.match(refused.blocked.join(' '), /protection identity changed/i);
    assert.equal(server.requests.filter(r => r.method !== 'GET').length, 3);
    const revised = decode(await call('preview', [...settings, '--continuation-plan', mixed.planId]));
    assert.equal(revised.workId, mixed.workId);
    assert.equal(revised.plan.matchedGitLabProtectionId, server.state.protection.id);
    assert.equal(decode(await call('apply', original)).phase, 'CONFIRMED');
    assert.equal(decode(await call('audit', original)).complete, true);
    assert.equal(server.requests.filter(r => r.method !== 'GET').length, 4);
   }
  }finally{await server.close();}
 }
});
