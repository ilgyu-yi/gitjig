import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedRepositoryConfigurationFixture} from '../../.qualification/controller-testing.js';
import {nativeConfigurationFixture,createdProtection,cancelAtResponseEnd} from '../platform/repository-configuration-fixture.mjs';
import {recommendedConfiguration} from '../../dist/platform/repository-recommendation.js';
async function world(t,provider,options={}){const f=await nativeConfigurationFixture(provider,{absent:true,...options}),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-native-create-'))),home=path.join(root,'home');let c=await openController({installationHome:home},{managementOnly:true});const configure=()=>configureOwnedRepositoryConfigurationFixture(c,{origin:f.origin,token:'fixture-native-token'});configure();const target=c.registerRepositoryConfigurationTarget({target:f.target}),profile=recommendedConfiguration('main',provider,'create');delete profile.repository;
 t.after(async()=>{await c.close();await f.close();await fs.rm(root,{recursive:true,force:true});});return {f,get c(){return c;},profile,targetId:target.targetId,preview:()=>c.previewRepositoryConfiguration({targetId:target.targetId,profile}),async reopen(){await c.close();c=await openController({installationHome:home},{managementOnly:true});configure();},writes:()=>f.requests.filter(r=>r.method!=='GET')};}
for (const action of ['apply', 'reconcile', 'audit']) test('a GitLab ' + action + ' receipt retains the first rule ID after a journal failure', async t => {
    const w = await world(t, 'gitlab', {intercept({req, res, state, body}) {
        if (req.method === 'POST' && action !== 'apply') {
            state.protection = createdProtection('gitlab', body);
            res.destroy();
            return true;
        }
    }});
    const {planId, workId} = await w.preview();
    if (action !== 'apply') {
        const lost = await w.c.applyRepositoryConfiguration({planId});
        assert.equal(lost.phase, 'UNKNOWN');
        assert.equal(lost.steps[0].nativeResource, undefined);
    }
    const run = w.c.store.run.bind(w.c.store);
    let failed = false;
    const fault = t.mock.method(w.c.store, 'run', (sql, ...args) => {
        if (!failed && sql.startsWith('UPDATE effect_operations SET data=') &&
            JSON.parse(args[0]).steps.some(step => step.nativeResource?.id === 21)) {
            failed = true;
            throw Error('Controlled identity write failure');
        }
        return run(sql, ...args);
    });
    if (action === 'apply') await w.c.applyRepositoryConfiguration({planId});
    if (action === 'reconcile') await w.c.reconcileRepositoryConfiguration({planId});
    if (action === 'audit') assert.equal((await w.c.auditRepositoryConfiguration({planId})).complete, false);
    fault.mock.restore();
    assert.equal(failed, true);
    const applied = w.c.inspectRepositoryConfiguration(planId);
    assert.equal(applied.phase, 'UNKNOWN');
    assert.equal(applied.steps[0].nativeResource, undefined);
    if (action === 'apply') assert.equal(w.f.requests.at(-1).method, 'POST');
    await w.reopen();
    w.f.state.protection.id = 22;
    const wrong = await w.c.reconcileRepositoryConfiguration({planId});
    assert.equal(wrong.workId, workId);
    assert.equal(wrong.phase, 'UNKNOWN');
    assert.equal(wrong.steps[0].nativeResource?.id, 21);
    assert.equal(w.writes().length, 1);
});

test('an older same-name observation cannot overrule a conflicting creation receipt', async t => {
    const w = await world(t, 'gitlab', {intercept({req, body, state, send}) {
        if (req.method === 'POST') {
            state.protection = createdProtection('gitlab', body, 22);
            send(createdProtection('gitlab', body, 21), 201);
            return true;
        }
    }});
    const {planId} = await w.preview();
    const original = await w.c.applyRepositoryConfiguration({planId});
    assert.equal(original.phase, 'UNKNOWN');
    assert.equal(original.steps[0].nativeResource.id, 21);
    // Simulate an earlier client losing the link before a later audit pinned rule 22.
    w.c.store.run(`UPDATE effect_operations SET data=json_set(data,'$.steps[0].nativeResource.id',22,
        '$.steps[0].receiptIds',json('[]')) WHERE id=?`, planId);
    await w.reopen();
    const requests = w.f.requests.length;
    const held = await w.c.reconcileRepositoryConfiguration({planId});
    assert.equal(held.phase, 'UNKNOWN');
    assert.deepEqual(held.receiptIds, original.receiptIds);
    assert.equal(held.steps[0].nativeResource.id, 22);
    assert.equal((await w.c.auditRepositoryConfiguration({planId})).complete, false);
    assert.equal(w.f.requests.length, requests);
});

for (const stage of ['apply', 'audit', 'reconcile']) {
    test('cancelled GitLab ' + stage + ' pins a completed creation response across restart without replay', async t => {
        const w = await world(t, 'gitlab', {intercept:({req, res, body, state}) => {
            if (stage !== 'apply' && req.method === 'POST') {
                state.protection = createdProtection('gitlab', body);
                res.destroy();
                return true;
            }
        }});
        const plan = await w.preview(), {planId, workId} = plan;
        if (stage !== 'apply') {
            const lost = await w.c.applyRepositoryConfiguration({planId});
            assert.equal(lost.phase, 'UNKNOWN');
            assert.equal(lost.steps[0].nativeResource, undefined);
            await w.reopen();
        }
        const before = w.c.inspectWork(workId).allowance;
        const owner = new AbortController(), options = {planId, signal:owner.signal};
        const hook = cancelAtResponseEnd(t, owner, pending =>
            stage === 'apply' ? pending.method === 'POST' : pending.path.endsWith('/protected_branches/main'));
        if (stage === 'apply') await w.c.applyRepositoryConfiguration(options);
        else if (stage === 'reconcile') await w.c.reconcileRepositoryConfiguration(options);
        else {
            const audit = await w.c.auditRepositoryConfiguration(options);
            assert.equal(audit.complete, false);
            assert.deepEqual(audit.steps, []);
        }
        hook.mock.restore();
        assert.ok(owner.signal.aborted);
        await w.reopen();
        const saved = w.c.inspectRepositoryConfiguration(planId);
        assert.equal(saved.workId, workId);
        assert.equal(saved.phase, 'UNKNOWN');
        assert.equal(saved.steps[0].nativeResource?.id, 21);
        assert.deepEqual({...w.c.inspectWork(workId).allowance}, {...before, consumed:before.consumed + 1, reserved:0});
        assert.doesNotMatch(JSON.stringify(saved), /private owner reason/);
        w.f.state.protection.id = 22;
        const result = await w.c.reconcileRepositoryConfiguration({planId});
        assert.equal(result.phase, 'UNKNOWN');
        assert.equal(result.steps[0].nativeResource.id, 21);
        assert.equal(w.writes().length, 1);
    });
}

test('cancelling work during the final GitLab account check preserves the first observed creation ID', {timeout:15000}, async t => {
    const observed = Promise.withResolvers();
    let read = false;
    const w = await world(t, 'gitlab', {intercept({req,res,relative,body,state}) {
        if (req.method === 'POST') {
            state.protection = createdProtection('gitlab', body, 21);
            res.destroy();
            return true;
        }
        if (state.protection && relative.endsWith('/protected_branches/main')) read = true;
        if (read && relative === '/user') {
            read = false;
            observed.resolve();
            return true;
        }
    }});
    const {planId, workId} = await w.preview();
    const lost = await w.c.applyRepositoryConfiguration({planId});
    assert.equal(lost.phase, 'UNKNOWN');
    assert.equal(lost.steps[0].nativeResource, undefined);
    const pending = w.c.reconcileRepositoryConfiguration({planId});
    assert.ok(await Promise.race([observed.promise.then(() => true), pending.then(() => false)]), 'Missing final account check');
    await w.c.cancelWork({workId});
    await pending;
    await w.reopen();
    const retained = w.c.inspectRepositoryConfiguration(planId);
    assert.equal(retained.phase, 'UNKNOWN');
    assert.equal(retained.steps[0].nativeResource?.id, 21);
    assert.deepEqual(retained.receiptIds, lost.receiptIds);
    assert.equal(w.c.inspectWork(workId).state, 'CANCELLED');
    w.f.state.protection.id = 22;
    const replacement = await w.c.reconcileRepositoryConfiguration({planId});
    assert.equal(replacement.phase, 'UNKNOWN');
    assert.equal(replacement.steps[0].nativeResource.id, 21);
    assert.equal(w.writes().length, 1);
});

test('eight technical charges leave room for a ninth audit without granting another write', async t => {
    const w = await world(t, 'gitlab'), {planId, workId} = await w.preview();
    assert.equal((await w.c.applyRepositoryConfiguration({planId})).phase, 'CONFIRMED');
    for (let n = 2; n < 8; n++) assert.ok((await w.c.auditRepositoryConfiguration({planId})).complete);
    await w.reopen();
    const afterEight = w.c.inspectWork(workId).allowance;
    assert.equal(afterEight.consumed, 8);
    const audit = await w.c.auditRepositoryConfiguration({planId});
    const limit = Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192);
    assert.equal(audit.complete, limit > 8);
    assert.deepEqual({...w.c.inspectWork(workId).allowance}, {limit, consumed:Math.min(9, limit), reserved:0});
    assert.equal(w.c.store.one("SELECT COUNT(*) n FROM works").n, 1);
    assert.equal(w.writes().length, 1);
});
test('audit of a created rule also covers unchanged repository fields without rechecking absence or replaying creation', async t => {
    const w = await world(t, 'gitlab');
    w.profile.repository = {only_allow_merge_if_pipeline_succeeds: false};
    const {planId, workId} = await w.preview();
    const created = await w.c.applyRepositoryConfiguration({planId});
    assert.equal(created.phase, 'CONFIRMED');
    assert.equal(created.steps.length, 1);
    assert.equal((await w.c.auditRepositoryConfiguration({planId})).complete, true);
    const before = w.c.inspectWork(workId).allowance.consumed;
    w.f.state.repository.only_allow_merge_if_pipeline_succeeds = true;
    const audit = await w.c.auditRepositoryConfiguration({planId});
    assert.equal(audit.complete, false);
    assert.ok(audit.steps[0].result.fieldObservations.some(field =>
        field.path === 'repository.only_allow_merge_if_pipeline_succeeds' && field.state === 'conflicting'));
    assert.equal(w.c.inspectWork(workId).allowance.consumed, before + 1);
    assert.deepEqual(audit.view.steps, created.steps);
    assert.deepEqual(w.writes().map(r => r.method), ['POST']);
});

test('existing owner journal retains native creation identity across restart without fake GitHub hints or new work/budget',async t=>{
 for(const provider of ['gitea','gitlab']){const w=await world(t,provider),plan=await w.preview();assert.equal(plan.phase,'PREVIEWED');assert.equal(plan.steps[0].kind,'create-native-protection');const applied=await w.c.applyRepositoryConfiguration({planId:plan.planId});assert.equal(applied.phase,'CONFIRMED',JSON.stringify(applied));assert.equal(applied.steps[0].creationHint,null);assert.equal(applied.steps[0].nativeResource.provider,provider);assert.equal(w.writes().length,1);assert.equal(w.c.inspectWork(plan.workId).allowance.consumed,2);await w.reopen();const retained=w.c.inspectRepositoryConfiguration(plan.planId);assert.deepEqual(retained.steps[0].nativeResource,applied.steps[0].nativeResource);assert.equal(retained.workId,plan.workId);const audit=await w.c.auditRepositoryConfiguration({planId:plan.planId});assert.equal(audit.complete,true,JSON.stringify(audit));assert.equal(w.c.inspectWork(plan.workId).allowance.consumed,3);assert.equal(w.c.store.one('SELECT COUNT(*) AS n FROM works').n,1);assert.equal(w.writes().length,1);}
});
test('positive response ID remains pinned through partial outcome/restart and rejects a matching same-name replacement',async t=>{
 const w=await world(t,'gitlab',{intercept:({req,body,state,send})=>{if(req.method==='POST'){state.protection=createdProtection('gitlab',{...body,allow_force_push:true});send(state.protection,201);return true;}}}),plan=await w.preview(),applied=await w.c.applyRepositoryConfiguration({planId:plan.planId});assert.equal(applied.phase,'UNKNOWN');assert.equal(applied.steps[0].nativeResource.id,21);await w.reopen();w.f.state.protection=createdProtection('gitlab',plan.plan.steps[0].payload,22);const audit=await w.c.auditRepositoryConfiguration({planId:plan.planId});assert.equal(audit.complete,false);const reconcile=await w.c.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(reconcile.phase,'UNKNOWN');assert.equal(reconcile.steps[0].nativeResource.id,21);assert.equal(w.writes().length,1);assert.throws(()=>w.c.previewRepositoryConfiguration({targetId:w.targetId,continuationPlanId:plan.planId,profile:w.profile}),/original native/);
});
test('first read-only audit after lost response records observed identity without clearing uncertainty or replaying POST',async t=>{
 const w=await world(t,'gitlab',{intercept:({req,res,body,state})=>{if(req.method==='POST'){state.protection=createdProtection('gitlab',body,21);res.destroy();return true;}}}),plan=await w.preview(),applied=await w.c.applyRepositoryConfiguration({planId:plan.planId});assert.equal(applied.phase,'UNKNOWN');assert.equal(applied.steps[0].nativeResource,undefined);await w.reopen();assert.equal((await w.c.auditRepositoryConfiguration({planId:plan.planId})).complete,true);const retained=w.c.inspectRepositoryConfiguration(plan.planId);assert.equal(retained.phase,'UNKNOWN');assert.equal(retained.steps[0].nativeResource.id,21);w.f.state.protection.id=22;const result=await w.c.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(result.phase,'UNKNOWN');assert.equal(result.steps[0].nativeResource.id,21);assert.equal(w.writes().length,1);
});
test('lost response reconciles original desired creation after restart without a second POST',async t=>{
 for(const provider of ['gitea','gitlab']){const w=await world(t,provider,{intercept:({req,res,body,state})=>{if(req.method==='POST'){state.protection=createdProtection(provider,body);res.destroy();return true;}}}),plan=await w.preview();assert.equal((await w.c.applyRepositoryConfiguration({planId:plan.planId})).phase,'UNKNOWN');await w.reopen();const observed=await w.c.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(observed.phase,'CONFIRMED',JSON.stringify(observed));assert.equal(observed.workId,plan.workId);assert.equal(w.writes().length,1);assert.equal(w.c.inspectWork(plan.workId).allowance.consumed,3);}
});
test('owner cancellation after actual create keeps original UNKNOWN and later observation without scheduling another effect',async t=>{
 let enter;const entered=new Promise(r=>enter=r),w=await world(t,'gitlab',{intercept:({req,body,state})=>{if(req.method==='POST'){state.protection=createdProtection('gitlab',body);enter();return true;}}}),plan=await w.preview(),task=w.c.applyRepositoryConfiguration({planId:plan.planId});await entered;await w.c.cancelWork({workId:plan.workId});assert.equal((await task).phase,'UNKNOWN');await w.reopen();const observed=await w.c.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(observed.phase,'CANCELLED');assert.equal(observed.steps[0].state,'CONFIRMED');assert.equal(observed.steps[0].nativeResource.id,21);assert.equal(w.c.inspectWork(plan.workId).allowance.reserved,0);assert.equal(w.writes().length,1);
});
test('valid POST identity survives failed readback and restart instead of falling back to name correlation',async t=>{
 let created=false,failed=false;const w=await world(t,'gitlab',{intercept:({req,relative,body,state,send})=>{if(req.method==='POST'){state.protection=createdProtection('gitlab',body,21);created=true;send(state.protection,201);return true;}if(created&&!failed&&relative==='/user'){failed=true;send({},403);return true;}return false;}}),plan=await w.preview(),applied=await w.c.applyRepositoryConfiguration({planId:plan.planId});assert.equal(applied.phase,'UNKNOWN');assert.equal(applied.steps[0].nativeResource.id,21);assert.ok(applied.steps[0].observations.every(field=>field.state==='unknown'));await w.reopen();w.f.state.protection.id=22;const observed=await w.c.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(observed.phase,'UNKNOWN');assert.equal(observed.steps[0].nativeResource.id,21);assert.equal(w.writes().length,1);
});
