import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedRepositoryConfigurationFixture} from '../../.qualification/controller-testing.js';
import {nativeConfigurationFixture} from '../platform/repository-configuration-fixture.mjs';
import {repositoryPlanText} from '../../dist/ui/repository-presentation.js';
async function fixture(t,provider,options={}){
 const server=await nativeConfigurationFixture(provider,options),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-native-config-'))),home=path.join(root,'home');let controller=await openController({installationHome:home},{managementOnly:true});
 t.after(async()=>{await controller.close();await server.close();await fs.rm(root,{recursive:true,force:true});});
 const configure=()=>configureOwnedRepositoryConfigurationFixture(controller,{origin:server.origin,token:'fixture-native-token'});configure();
 const {targetId}=controller.registerRepositoryConfigurationTarget({target:server.target});
 return {server,home,targetId,get controller(){return controller;},async reopen(){await controller.close();controller=await openController({installationHome:home},{managementOnly:true});configure();return controller;},preview:profile=>controller.previewRepositoryConfiguration({targetId,profile:profile??server.profile}),writes:()=>server.requests.filter(r=>r.method!=='GET')};
}
for (const [provider, repository, protection] of [
    ['gitea', 'allow_squash_merge', 'block_on_rejected_reviews'],
    ['gitlab', 'merge_method', 'code_owner_approval_required'],
]) test(provider + ' review separates matching fields from sparse requests in the same step', async t => {
    const f = await fixture(t, provider), { profile, state } = f.server;
    profile.repository[repository] = state.repository[repository];
    profile.protection.fields[protection] = state.protection[protection];
    const preview = await f.preview();
    assert.equal(preview.plan.steps.length, 2);
    const summary = repositoryPlanText(preview, true).split('Original observation · details')[0];
    const [changes, matched] = summary.split('Selected settings that already matched at preview');
    assert.ok(matched?.includes('repository.' + repository + ': ' + JSON.stringify(state.repository[repository])));
    assert.ok(matched.includes('protection.' + protection + ': false'));
    assert.ok(!changes.includes('repository.' + repository + ':') && !changes.includes('protection.' + protection + ':'));
    assert.equal(f.writes().length, 0);
    assert.equal((await f.controller.applyRepositoryConfiguration({ planId: preview.planId })).phase, 'CONFIRMED');
    assert.equal(f.writes().length, 2);
    for (const { body } of f.writes()) {
        assert.ok(!Object.hasOwn(body, repository) && !Object.hasOwn(body, protection));
        for (const key of Object.keys(body)) assert.ok(changes.includes('.' + key + ': '));
    }
});

test('original model-free owner engine applies native provider plans, preserves work/budget and audits exact settings after reopening',async t=>{
 for(const provider of ['gitea','gitlab']){
  const f=await fixture(t,provider),plan=await f.preview();assert.equal(plan.phase,'PREVIEWED',JSON.stringify(plan));assert.equal(f.writes().length,0);const applied=await f.controller.applyRepositoryConfiguration({planId:plan.planId});assert.equal(applied.phase,'CONFIRMED',JSON.stringify(applied));assert.equal(f.writes().length,2);assert.ok(applied.steps.every(s=>s.state==='CONFIRMED'));assert.equal(f.server.state.repository.description,'preserve-unrelated');
  const consumed=f.controller.inspectWork(plan.workId).allowance.consumed;assert.equal(consumed,3);await f.reopen();assert.equal(f.controller.inspectRepositoryConfiguration(plan.planId).workId,plan.workId);assert.equal(f.controller.inspectWork(plan.workId).allowance.consumed,consumed);const audit=await f.controller.auditRepositoryConfiguration({planId:plan.planId});assert.equal(audit.complete,true,JSON.stringify(audit));assert.equal(f.writes().length,2);assert.equal(f.controller.inspectWork(plan.workId).allowance.consumed,5);assert.equal(f.controller.store.one('SELECT COUNT(*) AS n FROM works').n,1);
  await assert.rejects(f.controller.runLocalCheck({projectId:'unbound',command:'true'}),/MANAGEMENT_ONLY/);
 }
});
for (const [boundary, confirmed, charges] of [
    ['preflight', 0, 1], ['retry', 0, 1], ['readback', 1, 1], ['settled', 1, 1], ['preflight', 1, 2], ['readback', 2, 2], ['settled', 2, 2]
])
test('native restart at ' + boundary + ' with ' + confirmed + ' confirmed steps preserves the exact remaining work', {timeout:30000}, async t => {
    let unavailable = false;
    const f = await fixture(t, boundary === 'settled' ? 'gitea' : 'gitlab', {intercept({send}) {
        if (!unavailable) return;
        send({}, 503);
        return true;
    }});
    const {planId, workId} = await f.preview();
    let retry;
    if (boundary === 'retry') {
        unavailable = true;
        retry = await f.controller.applyRepositoryConfiguration({planId});
        unavailable = false;
        assert.equal(retry.phase, 'REFUSED');
    }
    const before = f.controller.inspectWork(workId).allowance;
    await f.controller.close();
    const child = promisify(execFile)(process.execPath, [
        '--import', './tests/normal-hosted/no-external.mjs', '--input-type=module', '--eval', `
            import {openController} from './dist/controller/index.js';
            import {configureOwnedRepositoryConfigurationFixture} from './.qualification/controller-testing.js';
            const [,installationHome, origin, planId, boundary, count] = process.argv;
            const c = await openController({installationHome}, {managementOnly:true});
            configureOwnedRepositoryConfigurationFixture(c, {origin, token:'fixture-native-token'});
            const tx = c.store.tx.bind(c.store);
            function stopAt(stage) {
                if (boundary !== stage) return;
                const view = c.inspectRepositoryConfiguration(planId);
                if (view.steps.filter(s => s.state === 'CONFIRMED').length !== Number(count) ||
                    view.steps.some(s => s.state !== 'PENDING' && s.state !== 'CONFIRMED')) return;
                const {reserved} = c.inspectWork(view.workId).allowance;
                if (reserved === (stage === 'settled' ? 0 : 1)) process.kill(process.pid, 'SIGKILL');
            }
            c.store.tx = fn => {
                stopAt('readback');
                const value = tx(fn);
                stopAt('settled');
                stopAt('preflight');
                return value;
            };
            try { await c.applyRepositoryConfiguration({planId}); }
            finally { await c.close(); }
        `, f.home, f.server.origin, planId, retry ? 'preflight' : boundary, String(confirmed)
    ], {cwd:new URL('../../', import.meta.url), signal:t.signal});
    await assert.rejects(child, {signal:'SIGKILL'});
    const requests = f.server.requests.length;
    assert.equal(f.writes().length, confirmed);
    let original;
    for (let i = 0; i < 2; i++) {
        const c = await f.reopen();
        const view = c.inspectRepositoryConfiguration(planId), work = c.inspectWork(workId);
        if (retry) assert.deepEqual(view, retry);
        else {
            assert.equal(view.phase, ['PREVIEWED', 'PARTIAL', 'CONFIRMED'][confirmed]);
            assert.equal(view.nextAction, confirmed === 2 ? 'auditRepositoryConfiguration' : 'applyRepositoryConfiguration');
        }
        assert.equal(work.state, confirmed === 2 ? 'DELIVERED' : 'ACTIVE');
        assert.deepEqual({...work.allowance}, {...before, consumed:before.consumed + charges, reserved:0});
        assert.equal(f.server.requests.length, requests);
        original ??= view;
        assert.deepEqual(view, original);
    }
    const result = await f.controller.applyRepositoryConfiguration({planId});
    assert.equal(result.phase, 'CONFIRMED');
    assert.equal(result.workId, workId);
    assert.deepEqual(result.steps.slice(0, confirmed), original.steps.slice(0, confirmed));
    assert.equal(f.writes().length, 2);
    if (confirmed === 2) assert.equal(f.server.requests.length, requests);
});

for (const scenario of ['confirmed', 'partial', 'uncertain', 'noop'])
test('interrupted audit retains the original ' + scenario + ' configuration and charges only its read', {timeout: 30000}, async t => {
    let child, applying, interrupted = false;
    const f = await fixture(t, scenario === 'partial' ? 'gitea' : 'gitlab', {intercept({req, res, body, state, send}) {
        if (child && req.method === 'GET') {
            interrupted = child.kill('SIGKILL');
            return true;
        }
        if (!applying) return;
        if (scenario === 'partial' && req.method === 'GET' &&
            f.controller.inspectRepositoryConfiguration(applying).steps[0].state === 'CONFIRMED') {
            send({}, 503);
            return true;
        }
        if (scenario === 'uncertain' && req.method === 'PUT') {
            Object.assign(state.repository, body);
            res.destroy();
            return true;
        }
    }});
    const {planId, workId} = await f.preview(scenario === 'noop'
        ? {provider: 'gitlab', version: 'audit-noop', repository: {merge_method: 'merge'}} : undefined);
    applying = planId;
    const original = await f.controller.applyRepositoryConfiguration({planId});
    applying = undefined;
    assert.equal(original.phase, scenario === 'partial' ? 'PARTIAL' : scenario === 'uncertain' ? 'UNKNOWN' : 'CONFIRMED');
    if (scenario === 'partial') assert.deepEqual(original.steps.map(step => step.state), ['CONFIRMED', 'PENDING']);
    if (scenario === 'noop') assert.equal(original.steps.length, 0);
    const work = f.controller.inspectWork(workId), writes = f.writes().length, requests = f.server.requests.length;
    await f.controller.close();
    // The parent owns the fixture. Only the process holding the audit GET is killed.
    const owner = promisify(execFile)(process.execPath, [
        '--import', './tests/normal-hosted/no-external.mjs', '--input-type=module', '--eval', `
            import {openController} from './dist/controller/index.js';
            import {configureOwnedRepositoryConfigurationFixture} from './.qualification/controller-testing.js';
            const [,installationHome, origin, planId] = process.argv;
            const c = await openController({installationHome}, {managementOnly:true});
            configureOwnedRepositoryConfigurationFixture(c, {origin, token:'fixture-native-token'});
            try { await c.auditRepositoryConfiguration({planId}); }
            finally { await c.close(); }
        `, f.home, f.server.origin, planId
    ], {cwd: new URL('../../', import.meta.url), signal: t.signal});
    child = owner.child;
    await assert.rejects(owner, {signal: 'SIGKILL'});
    child = undefined;
    assert.ok(interrupted);
    const charged = {...work.allowance, consumed: work.allowance.consumed + 1, reserved: 0};
    for (let reopen = 0; reopen < 2; reopen++) {
        const c = await f.reopen();
        assert.equal(f.server.requests.length, requests + 1);
        assert.equal(f.writes().length, writes);
        const run = c.store.one('SELECT * FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1', workId);
        assert.equal(JSON.parse(run.data).stage, 'audit');
        assert.equal(run.phase, 'INTERRUPTED');
        assert.equal(run.reservation, 'consumed');
        assert.deepEqual({...c.inspectWork(workId).allowance}, charged);
        assert.equal(c.inspectWork(workId).state, work.state);
        assert.deepEqual(c.inspectRepositoryConfiguration(planId), original);
    }
    const audit = await f.controller.auditRepositoryConfiguration({planId});
    assert.equal(audit.view.phase, original.phase);
    assert.equal(f.writes().length, writes);
    if (scenario === 'partial') {
        assert.equal(audit.complete, false);
        assert.equal((await f.controller.applyRepositoryConfiguration({planId})).phase, 'CONFIRMED');
        assert.equal(new Set(f.writes().map(row => row.path)).size, 2);
        assert.equal(f.writes().length, 2);
    } else if (scenario === 'uncertain') {
        assert.equal((await f.controller.reconcileRepositoryConfiguration({planId})).steps[0].state, 'CONFIRMED');
        assert.equal(f.writes().length, writes);
    } else assert.ok(audit.complete);
});

test('a read interrupted by restart keeps an earlier lost response UNKNOWN instead of relabelling it refused',async t=>{
 const f=await fixture(t,'gitlab',{intercept:({req,res,body,state})=>{if(req.method==='PUT'){Object.assign(state.repository,body);res.destroy();return true;}}}),plan=await f.preview();
 assert.equal((await f.controller.applyRepositoryConfiguration({planId:plan.planId})).phase,'UNKNOWN');
 // Model a later read-only run of the same operation that the process did not live to settle.
 const settled=f.controller.store.one("SELECT * FROM runs WHERE work=? AND json_extract(data,'$.kind')='configuration-http' ORDER BY rowid DESC LIMIT 1",plan.workId);
 assert.notEqual(settled.reservation,'reserved');
 f.controller.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','interrupted-read',settled.work,settled.epoch,settled.generation,'CREATED',settled.staging,settled.reservation,settled.data);
 await f.reopen();
 assert.equal(f.controller.store.one('SELECT phase FROM runs WHERE id=?','interrupted-read').phase,'INTERRUPTED');
 const retained=f.controller.inspectRepositoryConfiguration(plan.planId);
 assert.equal(retained.phase,'UNKNOWN',JSON.stringify(retained.blocked));assert.ok(retained.steps.some(step=>step.state==='UNKNOWN'));assert.equal(f.writes().length,1);
});

async function lostFirstResponse(t) {
    const f = await fixture(t, 'gitlab', {intercept({req,res,body,state}) {
        if (req.method === 'PUT') {
            Object.assign(state.repository,body);
            res.destroy();
            return true;
        }
    }});
    const {planId} = await f.preview(), c = f.controller;
    const lost = await c.applyRepositoryConfiguration({planId});
    assert.equal(lost.phase, 'UNKNOWN');
    return {f, c, planId, workId: lost.workId, lost};
}

for (const fault of ['missing attempt', 'conflicting transport', 'missing receipt'])
test('a confirmed native prefix with a ' + fault + ' cannot authorize the next write after restart', async t => {
    const {f, c, planId, workId} = await lostFirstResponse(t);
    const partial = await c.reconcileRepositoryConfiguration({planId});
    assert.equal(partial.phase, 'PARTIAL');
    const before = c.inspectWork(workId).allowance, requests = f.server.requests.length;
    const prefix = partial.steps[0];
    c.store.run("UPDATE effect_operations SET phase='APPLYING' WHERE id=?", planId);
    if (fault === 'missing attempt')
        c.store.run("UPDATE effect_operations SET data=json_set(data,'$.steps[0].intent.runId','absent') WHERE id=?", planId);
    else if (fault === 'conflicting transport')
        c.store.run("UPDATE effect_operations SET data=json_set(data,'$.steps[0].transportOutcome','not-started') WHERE id=?", planId);
    else c.store.run('DELETE FROM effect_receipts WHERE id=?', prefix.receiptIds.at(-1));
    const reopened = await f.reopen();
    const retained = reopened.inspectRepositoryConfiguration(planId);
    assert.equal(retained.phase, 'UNKNOWN');
    assert.match(retained.nextAction, /inspect.*original.*records/i);
    assert.throws(() => reopened.applyRepositoryConfiguration({planId}), /journal/i);
    assert.equal(f.server.requests.length, requests);
    assert.deepEqual(reopened.inspectWork(workId).allowance, before);
});

test('one native reconciliation cannot confirm two steps through a duplicate journal identity', async t => {
    const {f, c, planId, lost} = await lostFirstResponse(t);
    const update = (field, value) => c.store.run('UPDATE effect_operations SET data=json_set(data,?,?) WHERE id=?', field, value, planId);
    const second = {...lost.steps[1], state:'CONFIRMED',
        intent:{revision:lost.revision,payloadHash:lost.plan.steps[1].payloadHash}};
    for (const [field, value] of [
        ['$.steps[1].journalId',lost.steps[0].journalId],
        ['$.steps[1].stepId',lost.steps[0].stepId],
        ['$.steps[1].transportOutcome','uncertain'],
        ['$.steps[0].intent.payloadHash','0'.repeat(64)],
        ['$.steps[1]',second]
    ]) {
        const row = c.store.one('SELECT data FROM effect_operations WHERE id=?',planId);
        if (value === second)
            c.store.run("UPDATE effect_operations SET data=json_set(data,?,json(?)) WHERE id=?", field, JSON.stringify(value), planId);
        else update(field, value);
        const requests = f.server.requests.length, snapshot = c.inspectRepositoryConfiguration(planId);
        await assert.rejects(c.reconcileRepositoryConfiguration({planId}), /journal/i);
        assert.equal(f.server.requests.length, requests);
        assert.deepEqual(c.inspectRepositoryConfiguration(planId),snapshot);
        c.store.run('UPDATE effect_operations SET data=? WHERE id=?', row.data, planId);
    }
    assert.equal((await c.reconcileRepositoryConfiguration({planId})).phase, 'PARTIAL');
    assert.equal(f.writes().length, 1);
});

test('failure saving the next action rolls back the native verdict without refunding a completed read', async t => {
    const {f, c, planId, workId, lost} = await lostFirstResponse(t);
    const before = c.inspectWork(workId).allowance, run = c.store.run;
    let reached = false;
    c.store.run = function(sql, ...values) {
        if (sql.startsWith('UPDATE effect_operations SET phase=') && values[0] === 'PARTIAL') {
            reached = true;
            throw Error('Controlled status persistence failure');
        }
        return run.call(this, sql, ...values);
    };
    try {
        assert.equal((await c.reconcileRepositoryConfiguration({planId})).phase, 'UNKNOWN');
    } finally {
        c.store.run = run;
    }
    assert.ok(reached);
    const reopened = await f.reopen(), retained = reopened.inspectRepositoryConfiguration(planId);
    assert.deepEqual(retained.steps, lost.steps);
    assert.deepEqual(retained.receiptIds, lost.receiptIds);
    assert.deepEqual({...reopened.inspectWork(workId).allowance}, {...before, consumed: before.consumed+1, reserved: 0});
    assert.equal((await reopened.reconcileRepositoryConfiguration({planId})).nextAction, 'applyRepositoryConfiguration');
    assert.equal(f.writes().length, 1);
});

for (const stop of ['cancel', 'replace-intent'])
test('native read settlement cannot publish a stale verdict after ' + stop, async t => {
    const {f, c, planId, workId, lost} = await lostFirstResponse(t);
    const before = c.inspectWork(workId).allowance, run = c.store.run, abort = new AbortController();
    let reached = false;
    c.store.run = function(sql, ...values) {
        const result = run.call(this, sql, ...values);
        if (sql.startsWith('UPDATE runs SET phase=') && values[0] === 'SETTLED') {
            reached = true;
            if (stop === 'cancel') abort.abort();
            else run.call(this, "UPDATE effect_operations SET data=json_set(data,'$.steps[0].intent.runId','replaced') WHERE id=?", planId);
        }
        return result;
    };
    try {
        const result = await c.reconcileRepositoryConfiguration({planId, signal: abort.signal});
        assert.equal(result.phase, 'UNKNOWN');
        assert.deepEqual(result.receiptIds, lost.receiptIds);
        assert.deepEqual(result.steps.map(step => step.state), ['UNKNOWN', 'PENDING']);
    } finally {
        c.store.run = run;
    }
    assert.ok(reached);
    assert.deepEqual({...c.inspectWork(workId).allowance}, {...before, consumed: before.consumed+1, reserved: 0});
    assert.equal(f.writes().length, 1);
});
test('lost native response keeps UNKNOWN across restart; read-only original reconciliation admits remaining step without replay',async t=>{
 let drop=true;const f=await fixture(t,'gitlab',{intercept:({req,res,relative,body,state})=>{if(drop&&req.method==='PUT'){Object.assign(state.repository,body);res.destroy();return true;}}}),plan=await f.preview(),first=await f.controller.applyRepositoryConfiguration({planId:plan.planId});assert.equal(first.phase,'UNKNOWN');assert.equal(f.writes().length,1);const used=f.controller.inspectWork(plan.workId).allowance.consumed;await f.reopen();assert.equal(f.controller.inspectWork(plan.workId).allowance.consumed,used);assert.throws(()=>f.controller.previewRepositoryConfiguration({targetId:f.targetId,continuationPlanId:plan.planId,profile:f.server.profile}),/Reconcile.*native/);
 const reconciled=await f.controller.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(reconciled.steps[0].state,'CONFIRMED');assert.equal(f.writes().length,1);drop=false;const complete=await f.controller.applyRepositoryConfiguration({planId:plan.planId});assert.equal(complete.phase,'CONFIRMED',JSON.stringify(complete));assert.equal(f.writes().length,2);assert.equal(f.writes().filter(r=>r.method==='PUT').length,1);assert.equal(f.controller.inspectWork(plan.workId).allowance.reserved,0);
});
test('partially ignored field and another operation cannot replace a pending native intent or falsely confirm a no-op',async t=>{
 const f=await fixture(t,'gitea',{intercept:({req,relative,body,state,send})=>{if(req.method==='PATCH'&&relative.endsWith('/main')){state.protection.required_approvals=body.required_approvals;send(state.protection);return true;}}});
 const onlyRule={...f.server.profile,repository:undefined};delete onlyRule.repository;const plan=await f.preview(onlyRule),unknown=await f.controller.applyRepositoryConfiguration({planId:plan.planId});assert.equal(unknown.phase,'UNKNOWN');assert.equal(f.writes().length,1);const observed=await f.controller.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(observed.phase,'UNKNOWN');assert.ok(observed.steps[0].observations.some(o=>o.state==='matching'));assert.ok(observed.steps[0].observations.some(o=>o.state==='conflicting'));
 const other=await f.preview({provider:'gitea',version:'other-owner',repository:{allow_merge_commits:false}}),blocked=await f.controller.applyRepositoryConfiguration({planId:other.planId});assert.equal(blocked.phase,'REFUSED');assert.match(blocked.blocked.join(' '),/Pending native/);assert.equal(f.writes().length,1);
 const noop=await f.preview({provider:'gitea',version:'noop',repository:{allow_merge_commits:true}});assert.equal(noop.plan.steps.length,0);assert.equal((await f.controller.applyRepositoryConfiguration({planId:noop.planId})).phase,'REFUSED');assert.equal((await f.controller.auditRepositoryConfiguration({planId:noop.planId})).complete,false);assert.equal(f.writes().length,1);
});

test('known drift of a later native step refuses the entire first write', async t => {
    const f = await fixture(t, 'gitlab'), {planId} = await f.preview();
    f.server.state.protection.id++;
    const refused = await f.controller.applyRepositoryConfiguration({planId});
    assert.equal(f.writes().length, 0);
    assert.equal(refused.phase, 'REFUSED');
});

test('remaining native apply stops when the confirmed repository setting has drifted since reconciliation', async t => {
    const {f, c, planId} = await lostFirstResponse(t);
    const recovered = await c.reconcileRepositoryConfiguration({planId});
    assert.equal(recovered.phase, 'PARTIAL');
    f.server.state.repository.only_allow_merge_if_pipeline_succeeds = false;
    const held = await c.applyRepositoryConfiguration({planId});
    assert.deepEqual(f.writes().map(r => r.method), ['PUT']);
    assert.deepEqual(held.steps[0], recovered.steps[0]);
    assert.equal(held.steps[1].state, 'PENDING');
    assert.notEqual(held.phase, 'CONFIRMED');
});

test('audit refuses a retained plan whose transmission journals disappeared', async t => {
    const f = await fixture(t, 'gitlab'), {planId, workId} = await f.preview();
    assert.equal((await f.controller.applyRepositoryConfiguration({planId})).phase, 'CONFIRMED');
    const requests = f.server.requests.length, before = f.controller.inspectWork(workId).allowance;
    f.controller.store.run("UPDATE effect_operations SET data=json_set(data,'$.steps',json('[]')) WHERE id=?", planId);
    const audit = await f.controller.auditRepositoryConfiguration({planId});
    assert.equal(audit.complete, false);
    assert.match(audit.unknowns.join(' '), /journal/i);
    assert.equal(f.server.requests.length, requests);
    assert.deepEqual(f.controller.inspectWork(workId).allowance, before);
});

for (const provider of ['gitea', 'gitlab']) for (const unchanged of ['repository', 'protection']) {
    const setup = async t => {
        const f = await fixture(t, provider);
        const {state, profile} = f.server;
        const selected = unchanged === 'repository' ? profile.repository : profile.protection.fields;
        const key = Object.keys(selected)[0], original = state[unchanged][key];
        Object.assign(state[unchanged], selected);
        const preview = await f.preview();
        assert.equal(preview.plan.steps.length, 1);
        const op = {planId: preview.planId};
        return {f, op, drift() { state[unchanged][key] = original; }, path: unchanged + '.' + key};
    };
    test(provider + ' audit covers selected ' + unchanged + ' settings that needed no write', async t => {
        const {f, op, drift, path} = await setup(t);
        const applied = await f.controller.applyRepositoryConfiguration(op);
        assert.equal(applied.phase, 'CONFIRMED');
        await f.reopen();
        const matched = await f.controller.auditRepositoryConfiguration(op);
        assert.equal(matched.complete, true);
        drift();
        const audit = await f.controller.auditRepositoryConfiguration(op);
        assert.equal(audit.complete, false, 'A previously matching group has drifted');
        assert.ok(audit.steps.some(row => row.result.fieldObservations?.some(field => field.path === path && field.state === 'conflicting')));
        assert.deepEqual(audit.view.steps, applied.steps);
        assert.equal(audit.view.phase, 'CONFIRMED');
        assert.equal(f.writes().length, 1);
    });
    test(provider + ' preflight refuses known drift in selected ' + unchanged + ' settings that needed no write', async t => {
        const {f, op, drift} = await setup(t);
        drift();
        const refused = await f.controller.applyRepositoryConfiguration(op);
        assert.equal(f.writes().length, 0);
        assert.equal(refused.phase, 'REFUSED');
        assert.ok(refused.blocked.some(message => /changed|drift|revise/i.test(message)));
    });
}

for (const noop of [false, true]) {
    test('GitLab binds an already matching rule before ' + (noop ? 'no-op acceptance' : 'a repository write'), async t => {
        const f = await fixture(t, 'gitlab'), {state, profile} = f.server;
        Object.assign(state.protection, profile.protection.fields);
        if (noop) Object.assign(state.repository, profile.repository);
        const preview = await f.preview(), op = {planId: preview.planId};
        assert.equal(preview.plan.steps.length, noop ? 0 : 1);
        assert.equal(preview.plan.matchedGitLabProtectionId, state.protection.id);
        await f.reopen();
        state.protection.id++;
        const refused = await f.controller.applyRepositoryConfiguration(op);
        assert.equal(refused.phase, 'REFUSED');
        assert.match(refused.blocked.join(' '), /protection identity changed/i);
        if (noop) {
            const audit = await f.controller.auditRepositoryConfiguration(op);
            assert.equal(audit.complete, false);
            assert.match(audit.unknowns.join(' '), /protection identity changed/i);
            assert.equal((await f.controller.reconcileRepositoryConfiguration(op)).phase, 'REFUSED');
        }
        assert.equal(f.writes().length, 0);
        const revised = await f.controller.previewRepositoryConfiguration({
            targetId: f.targetId, profile, continuationPlanId: preview.planId
        });
        assert.equal(revised.workId, preview.workId);
        assert.equal(revised.plan.matchedGitLabProtectionId, state.protection.id);
        assert.equal((await f.controller.applyRepositoryConfiguration(op)).phase, 'CONFIRMED');
        assert.equal((await f.controller.auditRepositoryConfiguration(op)).complete, true);
        assert.deepEqual(f.writes().map(r => r.method), noop ? [] : ['PUT']);
    });
}
test('older GitLab previews without rule identity refuse acceptance before any request or budget allocation', async t => {
    for (const noop of [true, false]) {
        const f = await fixture(t, 'gitlab'), {target, state, profile} = f.server;
        Object.assign(state.protection, profile.protection.fields);
        if (noop) Object.assign(state.repository, profile.repository);
        // Simulate the earlier adapter result before the real controller seals it.
        const session = f.controller.configurationEngine.sessionFor(target);
        const preview = session.previewConfiguration.bind(session);
        t.mock.method(session, 'previewConfiguration', async (...args) => {
            const result = await preview(...args);
            delete result.matchedGitLabProtectionId;
            return result;
        }, {times:1});
        const {planId, workId, plan} = await f.preview();
        assert.equal(Object.hasOwn(plan, 'matchedGitLabProtectionId'), false);
        await f.reopen();
        const before = f.controller.inspectWork(workId).allowance, count = f.server.requests.length;
        const refused = await f.controller.applyRepositoryConfiguration({planId});
        assert.equal(refused.phase, 'REFUSED');
        assert.match(refused.blocked.join(' '), /protection identity unavailable/i);
        if (noop) assert.equal((await f.controller.reconcileRepositoryConfiguration({planId})).phase, 'REFUSED');
        assert.equal(f.server.requests.length, count);
        assert.deepEqual(f.controller.inspectWork(workId).allowance, before);
        if (noop) {
            const audit = await f.controller.auditRepositoryConfiguration({planId});
            assert.equal(audit.complete, false);
            assert.ok(f.server.requests.length > count);
            assert.equal(f.writes().length, 0);
        }
    }
});
test('GitLab only reconciles the lost write and reports an already matching rule replacement in audit', async t => {
    const f = await fixture(t, 'gitlab', {intercept: ({req, res, body, state}) => {
        if (req.method !== 'PUT') return false;
        Object.assign(state.repository, body);
        res.destroy();
        return true;
    }});
    Object.assign(f.server.state.protection, f.server.profile.protection.fields);
    const {planId} = await f.preview();
    assert.equal((await f.controller.applyRepositoryConfiguration({planId})).phase, 'UNKNOWN');
    f.server.state.protection.id++;
    await f.reopen();
    const requests = f.server.requests.length;
    const reconciled = await f.controller.reconcileRepositoryConfiguration({planId});
    assert.equal(reconciled.phase, 'CONFIRMED');
    assert.ok(f.server.requests.slice(requests).every(r => !r.path.includes('protected_branches')));
    const audit = await f.controller.auditRepositoryConfiguration({planId});
    assert.equal(audit.complete, false);
    assert.match(audit.unknowns.join(' '), /protection identity changed/i);
    const fields = audit.steps[0].result.fieldObservations;
    assert.equal(fields.find(field => field.path.startsWith('repository.')).state, 'matching');
    assert.equal(fields.find(field => field.path.startsWith('protection.')).state, 'unknown');
    assert.equal(audit.view.phase, 'CONFIRMED');
    assert.deepEqual(audit.view.steps, reconciled.steps);
    assert.deepEqual(f.writes().map(r => r.method), ['PUT']);
});

test('native reconciliation observes only the unresolved step when an already confirmed step has drifted',async t=>{
 const f=await fixture(t,'gitlab',{intercept:({req,res,state,body})=>{
  if(req.method!=='PATCH')return false;
  Object.assign(state.protection,body);res.destroy();return true;
 }});
 const plan=await f.preview(),attempted=await f.controller.applyRepositoryConfiguration({planId:plan.planId});
 assert.equal(attempted.phase,'UNKNOWN');
 assert.deepEqual(attempted.steps.map(step=>step.state),['CONFIRMED','UNKNOWN']);
 const allowance=f.controller.inspectWork(plan.workId).allowance;
 f.server.state.repository.only_allow_merge_if_pipeline_succeeds=false;
 await f.reopen();
 const recovered=await f.controller.reconcileRepositoryConfiguration({planId:plan.planId});
 assert.equal(recovered.phase,'CONFIRMED');
 assert.deepEqual(recovered.steps[0],attempted.steps[0]);
 assert.equal(recovered.steps[1].state,'CONFIRMED');
 assert.equal(f.controller.inspectWork(plan.workId).allowance.consumed,allowance.consumed+1);
 const audit=await f.controller.auditRepositoryConfiguration({planId:plan.planId});
 assert.equal(audit.complete,false);
 assert.equal(audit.view.phase,'CONFIRMED');
 assert.deepEqual(audit.view.steps,recovered.steps);
 assert.deepEqual(f.writes().map(write=>write.method),['PUT','PATCH']);
});
test('owner cancellation after actual native effect retains UNKNOWN and joins original run; later reconciliation is read-only',async t=>{
 let enter;const entered=new Promise(resolve=>{enter=resolve;});const f=await fixture(t,'gitlab',{intercept:({req,body,state})=>{if(req.method==='PUT'){Object.assign(state.repository,body);enter();return true;}}}),plan=await f.preview(),task=f.controller.applyRepositoryConfiguration({planId:plan.planId});await entered;await f.controller.cancelWork({workId:plan.workId});const result=await task;assert.equal(result.phase,'UNKNOWN');assert.equal(f.writes().length,1);assert.equal(f.controller.inspectWork(plan.workId).allowance.reserved,0);await f.reopen();const reconciled=await f.controller.reconcileRepositoryConfiguration({planId:plan.planId});assert.equal(reconciled.steps[0].state,'CONFIRMED');assert.equal(reconciled.phase,'CANCELLED');assert.equal(f.writes().length,1);assert.equal(f.controller.inspectWork(plan.workId).state,'CANCELLED');
});
test('invalid native enum arrays are refused before work, source or request allocation',async t=>{
 const f=await fixture(t,'gitlab');
 for(const key of ['merge_method','squash_option'])assert.throws(()=>f.preview({provider:'gitlab',version:'invalid',repository:{[key]:[key==='merge_method'?'merge':'always']}}));
 for(const table of ['works','sources','runs','effect_operations'])assert.equal(f.controller.store.one('SELECT COUNT(*) AS n FROM '+table).n,0,table);
 assert.equal(f.server.requests.length,0);
});
test('a pending native intent appearing during a no-op read prevents stale confirmation and audit',async t=>{
 for(const action of ['apply','audit']){
  let hold=false,entered,release;const reached=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const f=await fixture(t,'gitlab',{intercept:async({req,res,relative,state,body})=>{
   if(hold&&req.method==='GET'&&relative==='/projects/9'){hold=false;entered();await gate;}
   if(req.method==='PATCH'){Object.assign(state.protection,body);res.destroy();return true;}return false;
  }});
  const noop=await f.preview({provider:'gitlab',version:'noop-race',repository:{merge_method:'merge'}}),writer=await f.preview({provider:'gitlab',version:'writer',protection:f.server.profile.protection});hold=true;
  const reading=action==='apply'?f.controller.applyRepositoryConfiguration({planId:noop.planId}):f.controller.auditRepositoryConfiguration({planId:noop.planId});await reached;
  try{assert.equal((await f.controller.applyRepositoryConfiguration({planId:writer.planId})).phase,'UNKNOWN');}finally{release();}
  const result=await reading;if(action==='apply'){assert.equal(result.phase,'REFUSED');assert.match(result.blocked.join(' '),/Pending native/);}else{assert.equal(result.complete,false);assert.match(JSON.stringify(result),/Pending native/);}
  assert.equal(f.writes().length,1);
 }
});

test('management reopen recovers only configuration HTTP reservations once and retries a failed recovery',async t=>{
 const f=await fixture(t,'gitlab'),plan=await f.preview(),used=f.controller.inspectWork(plan.workId).allowance.consumed;
 await f.controller.close();
 const db=new DatabaseSync(path.join(f.home,'state/controller.sqlite'));
 try{
  db.prepare("UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind='execution'").run(plan.workId);
  db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run('crashed-config',plan.workId,1,1,'RUNNING',path.join(f.home,'state'),'reserved',JSON.stringify({kind:'configuration-http',operationId:'missing-before-recovery',stage:'apply-step'}));
  const operation=db.prepare('SELECT data FROM effect_operations WHERE id=?').get(plan.planId),data=JSON.parse(operation.data);data.steps[0].state='INVOKING';data.steps[0].intent={runId:'crashed-config',revision:1};data.steps[0].transportOutcome='uncertain';db.prepare("UPDATE effect_operations SET phase='APPLYING',data=? WHERE id=?").run(JSON.stringify(data),plan.planId);
  db.prepare('INSERT INTO sources VALUES(?,?,?,?)').run('ordinary-source',null,JSON.stringify({kind:'ordinary'}),'ordinary');
  db.prepare('INSERT INTO works VALUES(?,NULL,?,NULL,?,?,?,?,NULL,?)').run('ordinary-work','ordinary-source','ordinary-work','ACTIVE',1,1,JSON.stringify({kind:'ordinary'}));
  db.prepare('INSERT INTO budgets VALUES(?,?,8,0,1)').run('ordinary-work','execution');
  db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run('ordinary-run','ordinary-work',1,1,'RUNNING',path.join(f.home,'state'),'reserved',JSON.stringify({kind:'ordinary'}));
 }finally{db.close();}
 const requests=f.server.requests.length;await assert.rejects(f.reopen(),/Configuration operation family required/);
 f.controller.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({kind:'configuration-http',operationId:plan.planId,stage:'apply-step'}),'crashed-config');
 configureOwnedRepositoryConfigurationFixture(f.controller,{origin:f.server.origin,token:'fixture-native-token'});
 for(let i=0;i<2;i++)assert.equal(f.controller.inspectRepositoryConfiguration(plan.planId).phase,'UNKNOWN');
 assert.equal(f.controller.store.one('SELECT phase FROM runs WHERE id=?','crashed-config').phase,'INTERRUPTED');assert.equal(f.controller.inspectWork(plan.workId).allowance.consumed,used+1);assert.equal(f.controller.inspectWork(plan.workId).allowance.reserved,0);
 assert.equal(f.controller.store.one('SELECT phase FROM runs WHERE id=?','ordinary-run').phase,'RUNNING');assert.deepEqual({...f.controller.store.one('SELECT consumed,reserved FROM budgets WHERE lineage=?','ordinary-work')},{consumed:0,reserved:1});assert.equal(f.server.requests.length,requests);assert.equal(f.writes().length,0);
 await assert.rejects(f.controller.cancelWork({workId:'ordinary-work'}),/MANAGEMENT_ONLY/);
});
