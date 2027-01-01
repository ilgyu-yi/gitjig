import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedNormalPublicConfigurationFixture} from '../../.qualification/controller-testing.js';
import {assertNoPendingRulesetWrite} from '../../dist/controller/policy-handoff.js';
import {configurationServer,configurationTarget,configurationProfile} from './configuration-fixture.mjs';

const proofs=(c,id)=>c.store.all("SELECT * FROM effect_receipts WHERE operation=? AND kind='configuration-native-resource-accounted'",id);
const profile=()=>{const p=configurationProfile();delete p.mergeMethods;return p;};
const parse=JSON.parse;
async function rulesetPlan(t, desired = profile()) {
    const server = await configurationServer();
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-ruleset-')));
    const installationHome = path.join(root, 'home');
    let controller;
    t.after(async () => {
        await controller?.close();
        await server.close();
        await fs.rm(root, {recursive:true, force:true});
    });
    const open = async () => {
        controller = await openController({installationHome}, {managementOnly:true});
        configureOwnedNormalPublicConfigurationFixture(controller, {origin:server.origin, token:'fixture-original'});
        return controller;
    };
    const c = await open();
    const {targetId} = c.registerRepositoryConfigurationTarget({target:configurationTarget});
    const {planId, workId} = await c.previewRepositoryConfiguration({targetId, profile:desired});
    const edit = {targetId, profile:profile(), ownedCreationOperationId:planId};
    const writes = () => server.requests.filter(r => r.method !== 'GET').map(r => r.method);
    return {server, installationHome, c, open, planId, workId, edit, writes};
}

async function stopRequest(t, server, installationHome, planId, stage, route) {
    const held = server.holdNext(route);
    t.after(held.release);
    const owner = promisify(execFile)(process.execPath, [
        '--import', './tests/normal-hosted/no-external.mjs', '--input-type=module', '--eval', `
            import {openController} from './dist/controller/index.js';
            import {configureOwnedNormalPublicConfigurationFixture} from './.qualification/controller-testing.js';
            const [,installationHome, origin, planId, stage] = process.argv;
            const c = await openController({installationHome}, {managementOnly:true});
            configureOwnedNormalPublicConfigurationFixture(c, {origin, token:'fixture-original'});
            try {
                if (stage === 'apply') await c.applyRepositoryConfiguration({planId});
                else await c.reconcileRepositoryConfiguration({planId});
            }
            finally { await c.close(); }
        `, installationHome, server.origin, planId, stage
    ], {cwd:new URL('../../', import.meta.url), signal:t.signal});
    await Promise.race([held.entered, owner]);
    assert.ok(owner.child.kill('SIGKILL'));
    await assert.rejects(owner, {signal:'SIGKILL'});
    held.release();
}

for (const boundary of ['preflight', 'readback'])
test('a revised GitHub write interrupted at ' + boundary + ' keeps its explicit revision and earlier uncertain attempt', {timeout:30000}, async t => {
    const desired = {version:'merge-only', mergeMethods:{rebase:true}};
    const {c, server, installationHome, open, planId, workId, edit, writes} = await rulesetPlan(t, desired);
    server.setPatchRefused(true);
    assert.equal((await c.applyRepositoryConfiguration({planId})).phase, 'UNKNOWN');
    assert.equal((await c.reconcileRepositoryConfiguration({planId})).phase, 'UNKNOWN');
    const revised = await c.previewRepositoryConfiguration({
        targetId:edit.targetId, profile:boundary === 'preflight' ? desired : configurationProfile(), continuationPlanId:planId
    });
    assert.equal(revised.steps[0].forwardRevision, 2);
    const retained = boundary === 'preflight' ? await c.reconcileRepositoryConfiguration({planId}) : revised;
    if (boundary === 'preflight') assert.equal(retained.phase, 'UNKNOWN');
    server.setPatchRefused(false);
    await c.close();
    await stopRequest(t, server, installationHome, planId, 'apply',
        boundary === 'preflight' ? '/user' : '/repos/owner/repo/rulesets/41?includes_parents=true');
    const recovered = await open();
    const ready = boundary === 'preflight'
        ? recovered.inspectRepositoryConfiguration(planId)
        : await recovered.reconcileRepositoryConfiguration({planId});
    assert.equal(ready.workInterrupted, undefined);
    if (boundary === 'preflight') assert.deepEqual(ready.steps, retained.steps);
    else {
        assert.deepEqual(ready.steps.map(s => s.state), ['UNKNOWN','CONFIRMED','PENDING']);
        assert.equal(ready.nextAction, 'applyRepositoryConfiguration');
        assert.deepEqual(ready.steps[0].intent, revised.steps[0].intent);
    }
    const sent = boundary === 'preflight' ? ['PATCH'] : ['PATCH','POST'];
    assert.deepEqual(writes(), sent);
    const done = await recovered.applyRepositoryConfiguration({planId});
    assert.equal(done.workId, workId);
    assert.equal(done.revision, 2);
    assert.equal(done.phase, 'CONFIRMED');
    assert.deepEqual(done.steps[0], ready.steps[0]);
    assert.deepEqual(writes(), [...sent, 'PATCH']);
});

test('changed criteria hold remaining writes without rolling back the original read', {timeout:30000}, async t => {
    const {c, server, installationHome, open, planId, workId, edit, writes} = await rulesetPlan(t, configurationProfile());
    await c.close();
    await stopRequest(t, server, installationHome, planId, 'apply', '/repos/owner/repo/rulesets/41?includes_parents=true');
    const recovered = await open();
    recovered.store.run("UPDATE effect_operations SET data=json_set(data,'$.descriptor.criteriaHash',?) WHERE id=?", '0'.repeat(64), planId);
    const read = await recovered.reconcileRepositoryConfiguration({planId});
    assert.equal(read.phase, 'PARTIAL');
    assert.deepEqual(read.steps.map(s => s.state), ['CONFIRMED','PENDING']);
    assert.equal(read.workInterrupted, true);
    assert.equal(read.reconcileRemaining, undefined);
    assert.throws(() => recovered.applyRepositoryConfiguration({planId}), /immutable configuration plan/);
    assert.deepEqual(writes(), ['POST']);
    const next = await recovered.previewRepositoryConfiguration({
        targetId:edit.targetId, profile:{version:'remaining', mergeMethods:{rebase:true}}, continuationPlanId:planId
    });
    assert.equal(next.workId, workId);
    assert.equal(next.revision, 2);
    assert.deepEqual(next.steps[0], read.steps[0]);
    assert.equal((await recovered.applyRepositoryConfiguration({planId})).phase, 'CONFIRMED');
    assert.deepEqual(writes(), ['POST','PATCH']);
});

for (const stage of ['apply', 'reconcile'])
test('GitHub ' + stage + ' interrupted at readback pins the original rule and leaves only the merge setting to apply', {timeout:30000}, async t => {
    const {server, installationHome, c, open, planId, workId, edit, writes} = await rulesetPlan(t, configurationProfile());
    if (stage === 'reconcile') {
        server.setDrop(true);
        assert.equal((await c.applyRepositoryConfiguration({planId})).phase, 'UNKNOWN');
        server.setDrop(false);
    }
    const spent = c.inspectWork(workId).allowance.consumed;
    await c.close();
    await stopRequest(t, server, installationHome, planId, stage, '/repos/owner/repo/rulesets/41?includes_parents=true');
    const original = server.rules.get(41);
    server.rules.delete(41);
    server.rules.set(42, {...original, id:42, node_id:'RS42'});
    const recovered = await open();
    const before = recovered.inspectRepositoryConfiguration(planId);
    assert.deepEqual(before.steps[0].creationHint, {id:41, nodeId:'RS41'});
    assert.equal(before.steps[0].state, stage === 'apply' ? 'INVOKING' : 'UNKNOWN');
    assert.equal(!!before.workInterrupted, stage === 'apply');
    const {reserved, consumed} = recovered.inspectWork(workId).allowance;
    assert.equal(reserved, 0);
    assert.equal(consumed, spent + 1);
    assert.equal((await recovered.auditRepositoryConfiguration({planId})).complete, false);
    const heldPlan = await recovered.reconcileRepositoryConfiguration({planId});
    assert.equal(heldPlan.workId, workId);
    assert.equal(heldPlan.phase, 'UNKNOWN');
    assert.deepEqual(heldPlan.steps[0].creationHint, before.steps[0].creationHint);
    assert.throws(() => recovered.previewRepositoryConfiguration(edit), /creation chain/);
    assert.throws(() => assertNoPendingRulesetWrite(recovered.store, configurationTarget), /Pending/);
    server.rules.delete(42);
    server.rules.set(41, {...original, enforcement:'disabled'});
    const drift = await recovered.reconcileRepositoryConfiguration({planId});
    assert.equal(drift.phase, 'UNKNOWN');
    assert.equal(drift.steps[0].transportOutcome, 'uncertain');
    if (stage === 'apply') {
        const next = await recovered.previewRepositoryConfiguration(edit);
        assert.equal(next.plan.steps[0].route, '/repos/owner/repo/rulesets/41');
    }
    else assert.throws(() => recovered.previewRepositoryConfiguration(edit), /creation chain/);
    server.rules.set(41, original);
    const partial = await recovered.reconcileRepositoryConfiguration({planId});
    assert.equal(partial.phase, 'PARTIAL');
    assert.equal(partial.nextAction, 'applyRepositoryConfiguration');
    assert.deepEqual(partial.steps.map(s => s.state), ['CONFIRMED','PENDING']);
    assert.equal(partial.workInterrupted, undefined);
    assert.deepEqual(writes(), ['POST']);
    const done = await recovered.applyRepositoryConfiguration({planId});
    assert.equal(done.phase, 'CONFIRMED');
    assert.equal(done.workId, workId);
    assert.deepEqual(writes(), ['POST','PATCH']);
});

test('name correlation can finish a merge setting but never authorizes editing a ruleset', async t => {
    const {c, server, planId, edit, writes} = await rulesetPlan(t, configurationProfile());
    server.setDrop(true);
    assert.equal((await c.applyRepositoryConfiguration({planId})).phase, 'UNKNOWN');
    server.setDrop(false);
    for (let i = 0; i < 2; i++) {
        const read = await c.reconcileRepositoryConfiguration({planId});
        assert.equal(read.steps[0].state, 'CONFIRMED');
        assert.equal(read.steps[0].transportOutcome, 'uncertain');
        const receipt = c.store.one('SELECT data FROM effect_receipts WHERE id=?', read.steps[0].receiptIds.at(-1));
        assert.equal(parse(receipt.data).result.resourceObservation.identitySource, 'name-correlation');
        assert.throws(() => c.previewRepositoryConfiguration(edit), /creation chain/);
    }
    assert.equal((await c.applyRepositoryConfiguration({planId})).phase, 'CONFIRMED');
    assert.deepEqual(writes(), ['POST','PATCH']);
});

test('a refused preflight with no handoff does not block the next explicit preview', async t => {
    const {c, planId, edit, writes} = await rulesetPlan(t, configurationProfile());
    const tx = c.store.tx.bind(c.store);
    let clock;
    const boundary = t.mock.method(c.store, 'tx', fn => {
        const result = tx(fn);
        if (!clock && c.inspectRepositoryConfiguration(planId).steps[0].state === 'INVOKING') {
            const later = performance.now() + 10_001;
            clock = t.mock.method(performance, 'now', () => later);
        }
        return result;
    });
    const refused = await c.applyRepositoryConfiguration({planId});
    clock?.mock.restore();
    boundary.mock.restore();
    assert.equal(refused.steps[0].state, 'REFUSED');
    assert.equal(refused.steps[0].transportOutcome, 'not-started');
    assert.deepEqual(writes(), []);
    const revised = await c.previewRepositoryConfiguration({
        targetId:edit.targetId, profile:configurationProfile(), continuationPlanId:planId
    });
    assert.equal(revised.revision, 2);
    const completed = await c.applyRepositoryConfiguration({planId});
    assert.equal(completed.phase, 'CONFIRMED', JSON.stringify(completed.blocked));
    assert.deepEqual(writes(), ['POST','PATCH']);
    edit.profile.ruleset.enforcement = 'disabled';
    assert.equal((await c.previewRepositoryConfiguration(edit)).plan.steps[0].route, '/repos/owner/repo/rulesets/41');
});

test('unsubmitted revisions do not confer ownership and a prior preview cannot override contradictory creation evidence', async t => {
    const {c, server, planId, edit, writes} = await rulesetPlan(t, configurationProfile());
    const revised = await c.previewRepositoryConfiguration({
        targetId:edit.targetId, profile:configurationProfile(), continuationPlanId:planId
    });
    assert.equal(revised.revision, 2);
    assert.equal((await c.applyRepositoryConfiguration({planId})).phase, 'CONFIRMED');
    edit.profile.ruleset.enforcement = 'disabled';
    const preview = await c.previewRepositoryConfiguration(edit);
    assert.equal(preview.plan.steps[0].route, '/repos/owner/repo/rulesets/41');
    const held = server.holdNext('/user');
    t.after(held.release);
    const applying = c.applyRepositoryConfiguration({planId:preview.planId});
    await Promise.race([held.entered, applying]);
    const receipt = c.store.one("SELECT * FROM effect_receipts WHERE operation=? AND kind='configuration-step-attempt' AND json_extract(data,'$.result.stepId')='create-ruleset'", planId);
    const data = parse(receipt.data);
    data.result.creationHint.nodeId = 'OTHER';
    c.store.run('UPDATE effect_receipts SET data=? WHERE id=?', JSON.stringify(data), receipt.id);
    held.release();
    assert.equal((await applying).phase, 'REFUSED');
    assert.throws(() => c.previewRepositoryConfiguration(edit), /creation chain/);
    assert.equal((await c.reconcileRepositoryConfiguration({planId})).phase, 'UNKNOWN');
    assert.deepEqual(writes(), ['POST','PATCH']);
});

test('a legacy unlinked response pins the original node even when the numeric ID is reused', async () => world(async w => {
    const {f, p, t, initial, attempt} = w;
    // Reconstruct the interrupted older layout from a real attempt, before its journal link.
    const step = initial.steps[0];
    Object.assign(step, {state:'INVOKING', creationHint:null, observations:[], receiptIds:[]});
    w.c.store.run("DELETE FROM effect_receipts WHERE operation=? AND kind='configuration-creation-response'", p.planId);
    w.c.store.run('UPDATE effect_operations SET data=? WHERE id=?', JSON.stringify(initial), p.planId);
    await w.reopen();
    const c = w.c;
    Object.assign(f.rules.get(41), {node_id:'replacement', enforcement:'active'});
    assert.equal((await c.auditRepositoryConfiguration({planId:p.planId})).complete, false);
    const read = await c.reconcileRepositoryConfiguration({planId:p.planId});
    assert.equal(read.phase, 'UNKNOWN');
    assert.deepEqual(read.steps[0].creationHint, {id:41, nodeId:'RS41'});
    assert.throws(() => c.previewRepositoryConfiguration({targetId:t.targetId, profile:profile(), ownedCreationOperationId:p.planId}), /creation chain/);
    assert.deepEqual(c.store.one('SELECT * FROM effect_receipts WHERE id=?', attempt.id), attempt);
    assert.deepEqual(f.requests.filter(r => r.method !== 'GET').map(r => r.method), ['POST']);
}));

async function world(body){
 const f=await configurationServer(),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-accounting-'))),home=path.join(root,'home');
 let c=await openController({installationHome:home}),passed=false;
 const configure=()=>configureOwnedNormalPublicConfigurationFixture(c,{origin:f.origin,token:'fixture-original'});
 try{configure();const t=c.registerRepositoryConfigurationTarget({target:configurationTarget});
 const p=await c.previewRepositoryConfiguration({targetId:t.targetId,profile:profile()});
 const held=f.holdNext('/repos/owner/repo/rulesets/41?includes_parents=true');
 const applying=c.applyRepositoryConfiguration({planId:p.planId});await held.entered;
 f.rules.get(41).enforcement='disabled';held.release();
 const unknown=await applying;assert.equal(unknown.phase,'UNKNOWN');assert.equal(unknown.steps[0].creationHint.id,41);
 const attempt=c.store.one("SELECT * FROM effect_receipts WHERE operation=? AND kind='configuration-step-attempt'",p.planId);
 assert.equal(parse(attempt.data).result.resourceObservation.supported,true);
 assert.equal(parse(attempt.data).result.matched,false);
 const initial=parse(c.store.one('SELECT data FROM effect_operations WHERE id=?',p.planId).data);
 assert.throws(()=>assertNoPendingRulesetWrite(c.store,configurationTarget),/Pending/);
 assert.throws(()=>c.previewRepositoryConfiguration({targetId:t.targetId,profile:profile(),ownedCreationOperationId:p.planId}),/creation chain/);
 await c.close();c=await openController({installationHome:home});configure();
 await body({get c(){return c;},f,p,t,initial,attempt,home,reopen:async()=>{await c.close();c=await openController({installationHome:home});configure();}});passed=true;
 }finally{await c.close();await f.close();if(passed)await fs.rm(root,{recursive:true,force:true});else console.error('Retained accounting world '+root);}
}

test('native-created identity accounting survives reopen, preserves UNKNOWN, and admits only fresh same-ID owner PUT',async()=>world(async w=>{
 let c=w.c;const {f,p,t,initial,attempt}=w;
 const held=f.holdNext('/repos/owner/repo/rulesets/41?includes_parents=true');
 const reading=c.reconcileRepositoryConfiguration({planId:p.planId});await held.entered;
 assert.equal(proofs(c,p.planId).length,0);assert.throws(()=>assertNoPendingRulesetWrite(c.store,configurationTarget),/Pending/);held.release();
 const r=await reading;assert.equal(r.phase,'UNKNOWN',JSON.stringify(r));assert.match(r.nextAction,/NEW owner preview/);
 assert.equal(proofs(c,p.planId).length,1,JSON.stringify(c.store.all('SELECT * FROM effect_receipts WHERE operation=?',p.planId)));
 const proof=proofs(c,p.planId)[0],data=parse(proof.data),run=c.store.one('SELECT * FROM runs WHERE id=?',data.reconciliationRunId);
 assert.equal(run.phase,'SETTLED');assert.equal(run.reservation,'consumed');assert.equal(data.attemptReceiptId,attempt.id);
 assertNoPendingRulesetWrite(c.store,configurationTarget);
 const retained=parse(c.store.one('SELECT data FROM effect_operations WHERE id=?',p.planId).data);
 for(const key of ['source','profile','plan','revisions'])assert.deepEqual(retained[key],initial[key]);
 assert.deepEqual(retained.steps[0].intent,initial.steps[0].intent);assert.equal(retained.steps[0].transportOutcome,'uncertain');
 assert.deepEqual(c.store.one('SELECT * FROM effect_receipts WHERE id=?',attempt.id),attempt);
 await c.reconcileRepositoryConfiguration({planId:p.planId});assert.deepEqual(proofs(c,p.planId),[proof]);
 await w.reopen();c=w.c;assertNoPendingRulesetWrite(c.store,configurationTarget);
 const fresh=await c.previewRepositoryConfiguration({targetId:t.targetId,profile:profile(),ownedCreationOperationId:p.planId});
 assert.equal(fresh.phase,'PREVIEWED',JSON.stringify(fresh));assert.equal(fresh.plan.steps[0].method,'PUT');assert.match(fresh.plan.steps[0].route,/\/41$/);
 configureOwnedNormalPublicConfigurationFixture(c,{origin:f.origin,token:'weak'});
 assert.equal((await c.applyRepositoryConfiguration({planId:fresh.planId})).phase,'REFUSED');assert.equal(f.requests.filter(r=>r.method==='PUT').length,0);
 configureOwnedNormalPublicConfigurationFixture(c,{origin:f.origin,token:'fixture-original'});
 assert.equal((await c.applyRepositoryConfiguration({planId:fresh.planId})).phase,'CONFIRMED');
 assert.equal(f.requests.filter(r=>r.method==='POST').length,1);assert.equal(f.requests.filter(r=>r.method==='PUT').length,1);
 assert.equal(c.inspectRepositoryConfiguration(p.planId).phase,'UNKNOWN');
 // A new uncertain PUT is not exempted by the old create's accounting proof.
 const next=profile();next.ruleset.enforcement='disabled';const update=await c.previewRepositoryConfiguration({targetId:t.targetId,profile:next,ownedCreationOperationId:p.planId});
 f.setDrop(true);assert.equal((await c.applyRepositoryConfiguration({planId:update.planId})).phase,'UNKNOWN');
 assert.throws(()=>assertNoPendingRulesetWrite(c.store,configurationTarget),/Pending/);
}));

test('damaged provenance and unsettled reconciliation cannot credit identity or release the exact pending guard',async()=>world(async({c,p,t})=>{
 await c.reconcileRepositoryConfiguration({planId:p.planId});const row=proofs(c,p.planId)[0];assert.ok(row);
 const proof=parse(row.data),attempt=c.store.one('SELECT * FROM effect_receipts WHERE id=?',proof.attemptReceiptId);
 const cases=[
 ['proof identity',()=>{const d=parse(row.data);d.resource.id++;c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),row.id);}],
 ['missing original POST201',()=>{const d=parse(attempt.data);d.result.receipts.find(r=>r.method==='POST').status=200;c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),attempt.id);}],
 ['foreign journal',()=>{const d=parse(row.data);d.journalId='wrong';c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),row.id);}],
 ['original apply still active',()=>{const op=parse(c.store.one('SELECT data FROM effect_operations WHERE id=?',p.planId).data);c.store.run("UPDATE runs SET phase='RUNNING' WHERE id=?",op.steps[0].intent.runId);}],
 ['wrong durable intent',()=>{const op=parse(c.store.one('SELECT data FROM effect_operations WHERE id=?',p.planId).data);op.steps[0].intent.payloadHash='0'.repeat(64);c.store.run('UPDATE effect_operations SET data=? WHERE id=?',JSON.stringify(op),p.planId);}],
 ['wrong fresh repository',()=>{const rr=c.store.one('SELECT * FROM effect_receipts WHERE id=?',proof.reconciliationReceiptId),d=parse(rr.data);d.result.resourceObservation.repository.id++;c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),rr.id);}],
 ['wrong fresh source',()=>{const rr=c.store.one('SELECT * FROM effect_receipts WHERE id=?',proof.reconciliationReceiptId),d=parse(rr.data);d.result.resourceObservation.source='foreign/repo';c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),rr.id);}],
 ['missing completed repository read',()=>{const rr=c.store.one('SELECT * FROM effect_receipts WHERE id=?',proof.reconciliationReceiptId),d=parse(rr.data);d.result.receipts.pop();c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),rr.id);}],
 ['fresh run active',()=>c.store.run("UPDATE runs SET phase='RUNNING' WHERE id=?",proof.reconciliationRunId)],
 ['fresh reservation unconsumed',()=>c.store.run("UPDATE runs SET reservation='reserved' WHERE id=?",proof.reconciliationRunId)],
 ['unsupported fresh read',()=>{const rr=c.store.one('SELECT * FROM effect_receipts WHERE id=?',proof.reconciliationReceiptId),d=parse(rr.data);delete d.result.resourceObservation;c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),rr.id);}],
 ['name correlation',()=>{const rr=c.store.one('SELECT * FROM effect_receipts WHERE id=?',proof.reconciliationReceiptId),d=parse(rr.data);d.result.resourceObservation.identitySource='name-correlation';c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(d),rr.id);}]
 ];
 const count=c.store.one('SELECT COUNT(*) n FROM effect_operations').n;
 for(const [name,damage]of cases){c.store.run('SAVEPOINT damaged_ledger');try{damage();assert.throws(()=>assertNoPendingRulesetWrite(c.store,configurationTarget),/Pending/,name);assert.throws(()=>c.previewRepositoryConfiguration({targetId:t.targetId,profile:profile(),ownedCreationOperationId:p.planId}),/creation chain/,name);assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_operations').n,count);}finally{c.store.run('ROLLBACK TO damaged_ledger');c.store.run('RELEASE damaged_ledger');}}
 assertNoPendingRulesetWrite(c.store,configurationTarget);
}));

test('unsupported or wrong-source fresh reads cannot account a known native-created resource',async()=>world(async({c,f,p})=>{
 f.rules.get(41).rules.push({type:'unknown_future_rule'});
 assert.equal((await c.reconcileRepositoryConfiguration({planId:p.planId})).phase,'UNKNOWN');assert.equal(proofs(c,p.planId).length,0);assert.throws(()=>assertNoPendingRulesetWrite(c.store,configurationTarget),/Pending/);
 f.rules.get(41).rules.pop();f.rules.get(41).source='foreign/repo';
 await c.reconcileRepositoryConfiguration({planId:p.planId});assert.equal(proofs(c,p.planId).length,0);assert.equal(f.requests.filter(r=>r.method==='POST').length,1);
}));

for(const mode of ['201-lost-detail','EOF-no-201'])test(mode+' requires original parsed 201 and a fresh fully supported exact-ID read',async()=>{
 const f=await configurationServer(),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-accounting-loss-')));let c=await openController({installationHome:path.join(root,'home')}),passed=false;
 try{configureOwnedNormalPublicConfigurationFixture(c,{origin:f.origin,token:'fixture-original'});const t=c.registerRepositoryConfigurationTarget({target:configurationTarget}),p=await c.previewRepositoryConfiguration({targetId:t.targetId,profile:profile()});
 if(mode==='201-lost-detail')f.failNextDetail();else f.setDrop(true);
 assert.equal((await c.applyRepositoryConfiguration({planId:p.planId})).phase,'UNKNOWN');f.setDrop(false);f.rules.get(41).enforcement='disabled';
 await c.close();c=await openController({installationHome:path.join(root,'home')});configureOwnedNormalPublicConfigurationFixture(c,{origin:f.origin,token:'weak'});
 const before=f.requests.length;assert.equal((await c.reconcileRepositoryConfiguration({planId:p.planId})).phase,'UNKNOWN');assert.ok(f.requests.slice(before).every(r=>r.method==='GET'));
 assert.equal(proofs(c,p.planId).length,mode==='201-lost-detail'?1:0);
 if(mode==='201-lost-detail')assertNoPendingRulesetWrite(c.store,configurationTarget);else assert.throws(()=>assertNoPendingRulesetWrite(c.store,configurationTarget),/Pending/);
 assert.equal(f.requests.filter(r=>r.method==='POST').length,1);assert.equal(f.requests.filter(r=>r.method==='PUT').length,0);passed=true;
 }finally{await c.close();await f.close();if(passed)await fs.rm(root,{recursive:true,force:true});else console.error('Retained accounting loss '+root);}
});
