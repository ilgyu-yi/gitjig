import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedRepositoryConfigurationFixture} from '../../.qualification/controller-testing.js';
import {configurationServer,configurationTarget,configurationProfile} from './configuration-fixture.mjs';
for(const mode of ['healthy','close-held'])test('owner-only Controller configuration preview '+mode+' keeps actual null-project plan/source/budget and addressable recovery',{timeout:5000},async()=>{const f=await configurationServer(),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-config-preview-'))),home=path.join(root,'home');let c=await openController({installationHome:home}),passed=false;try{const target=c.registerRepositoryConfigurationTarget({target:configurationTarget});configureOwnedRepositoryConfigurationFixture(c,{origin:f.origin,token:'fixture-original'});const hold=mode==='close-held'?f.holdNext():null;const pending=c.previewRepositoryConfiguration({targetId:target.targetId,profile:configurationProfile()});if(hold){await hold.entered;await c.close();hold.release();}const view=await pending;assert.ok(view.workId&&view.planId);if(!hold){assert.equal(view.phase,'PREVIEWED',JSON.stringify(view));assert.equal(view.plan.steps.length,2);assert.equal(view.steps.length,2);assert.equal(view.plan.steps[0].payload.name,'gitjig/team-default/'+view.planId);assert.ok(f.requests.every(r=>r.method==='GET'));await c.close();}c=await openController({installationHome:home});const reopened=c.inspectRepositoryConfiguration(view.planId);assert.equal(reopened.workId,view.workId);assert.equal(c.store.one('SELECT project FROM works WHERE id=?',view.workId).project,null);assert.equal(c.store.one('SELECT COUNT(*) AS n FROM projects').n,0);assert.equal(c.inspectWork(view.workId).allowance.reserved,0);assert.equal(c.inspectWork(view.workId).allowance.consumed,1);assert.ok(!JSON.stringify(c.store.all('SELECT data FROM effect_operations')).includes('fixture-original'));if(hold){assert.ok(['CANCELLED','REFUSED'].includes(reopened.phase));assert.ok(reopened.blocked.length);}const counts=()=>['works','effect_operations','effect_delegations','sources'].map(t=>c.store.one('SELECT COUNT(*) AS n FROM '+t).n),before=counts();assert.throws(()=>c.previewRepositoryConfiguration({targetId:target.targetId,profile:{version:'bad',mergeMethods:{merge:'true'}}}));assert.deepEqual(counts(),before);passed=true;}finally{await c.close();await f.close();if(passed)await fs.rm(root,{recursive:true,force:true});else console.error('Retained configuration preview '+root);}});
test('preview stop preserves admitted original and allows its explicit next revision', {timeout:5000}, async t=>{
 const fixture=await configurationServer();
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-config-preview-stop-')));
 const c=await openController({installationHome:path.join(root,'home')});
 t.after(async()=>{await c.close();await fixture.close();await fs.rm(root,{recursive:true,force:true});});
 const target=c.registerRepositoryConfigurationTarget({target:configurationTarget}),profile=configurationProfile();
 configureOwnedRepositoryConfigurationFixture(c,{origin:fixture.origin,token:'fixture-original'});
 const reason=Error('private caller text'),before=fixture.requests.length;
 await assert.rejects(async()=>c.previewRepositoryConfiguration({targetId:target.targetId,profile,signal:AbortSignal.abort(reason)}),error=>error===reason);
 const capture=new AbortController();
 await assert.rejects(async()=>c.previewRepositoryConfiguration({
  signal:capture.signal,profile,get targetId(){capture.abort(reason);return target.targetId;}
 }),error=>error===reason);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM works').n,0);
 assert.equal(fixture.requests.length,before);
 const hold=fixture.holdNext('/user','GET'),stop=new AbortController();
 const pending=c.previewRepositoryConfiguration({targetId:target.targetId,profile,signal:stop.signal});
 await hold.entered;
 let stopped;
 try {stop.abort(reason);stopped=await pending;} finally {hold.release();}
 assert.equal(stopped.phase,'REFUSED');
 assert.equal(stopped.plan,null);
 assert.match(stopped.blocked.join(),/Owner stopped the settings preview/);
 assert.doesNotMatch(JSON.stringify(c.inspectRepositoryConfiguration(stopped.planId)),/private caller text/);
 assert.equal(stopped.revision,1);
 assert.equal(c.inspectWork(stopped.workId).state,'ACTIVE');
 assert.deepEqual({...c.inspectWork(stopped.workId).allowance},{limit:Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192),consumed:1,reserved:0});
 assert.deepEqual(fixture.requests.slice(before).map(({method,path})=>[method,path]),[['GET','/user']]);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_receipts').n,0);
 const resumed=await c.previewRepositoryConfiguration({targetId:target.targetId,profile,continuationPlanId:stopped.planId});
 assert.deepEqual([resumed.planId,resumed.workId,resumed.phase,resumed.revision],[stopped.planId,stopped.workId,'PREVIEWED',2]);
 assert.deepEqual({...c.inspectWork(stopped.workId).allowance},{limit:Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192),consumed:2,reserved:0});
 assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_operations').n,1);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_delegations').n,1);
 assert.ok(fixture.requests.every(request=>request.method==='GET'));
 const allowance=c.inspectWork(stopped.workId).allowance,requests=fixture.requests.length;
 const cancelled=await c.applyRepositoryConfiguration({planId:resumed.planId,signal:AbortSignal.abort(reason)});
 assert.doesNotMatch(JSON.stringify(cancelled),/private caller text/);
 assert.deepEqual(cancelled,resumed);
 assert.equal(fixture.requests.length,requests);
 assert.deepEqual(c.inspectWork(stopped.workId).allowance,allowance);
});

test('a revised preview preserves held work and unresolved executions', async t => {
 const fixture = await configurationServer();
 const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-config-held-')));
 const c = await openController({installationHome:path.join(root,'home')});
 t.after(async () => { await c.close(); await fixture.close(); await fs.rm(root,{recursive:true,force:true}); });
 const target = c.registerRepositoryConfigurationTarget({target:configurationTarget});
 configureOwnedRepositoryConfigurationFixture(c,{origin:fixture.origin,token:'fixture-original'});
 const request = {targetId:target.targetId, profile:configurationProfile()};
 const original = await c.previewRepositoryConfiguration(request);
 const revise = () => c.previewRepositoryConfiguration({...request, continuationPlanId:original.planId});
 const view = c.store.one('SELECT epoch,generation FROM works WHERE id=?', original.workId);
 const before = fixture.requests.length;
 c.store.run("UPDATE works SET state='QUARANTINED' WHERE id=?", original.workId);
 await assert.rejects(async () => revise(), /reconcile/i);
 c.store.run("UPDATE works SET state='INTERRUPTED' WHERE id=?", original.workId);
 c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', 'original-execution', original.workId, view.epoch, view.generation,
     'UNKNOWN', path.join(root,'staging'), 'consumed', JSON.stringify({cleanup:'quarantined'}));
 await assert.rejects(async () => revise(), /reconcile/i);
 assert.equal(c.inspectWork(original.workId).state, 'INTERRUPTED');
 assert.equal(fixture.requests.length, before);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM requirements WHERE work=?',original.workId).n, 1);
 c.store.run("UPDATE runs SET phase='INTERRUPTED',data=? WHERE id='original-execution'", JSON.stringify({kind:'configuration-http',operationId:original.planId,cleanup:'in-process-owner-restarted'}));
 assert.equal((await revise()).revision, original.revision + 1);
});

async function lifecycleFixture(t) {
 const server = await configurationServer();
 const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-config-lifecycle-')));
 const home = path.join(root, 'home');
 const c = await openController({installationHome:home});
 t.after(async () => { await c.close(); await server.close(); await fs.rm(root,{recursive:true,force:true}); });
 const target = c.registerRepositoryConfigurationTarget({target:configurationTarget});
 configureOwnedRepositoryConfigurationFixture(c, {origin:server.origin,token:'fixture-original'});
 const preview = (rebase, previous) => c.previewRepositoryConfiguration({targetId:target.targetId,
     profile:{version:'owner-profile/v1',mergeMethods:{rebase}}, ...(previous ? {continuationPlanId:previous} : {})});
 return {c, server, preview};
}

test('apply checks retained owner state and execution receipts before a remote call', async t => {
 const {c,server,preview} = await lifecycleFixture(t), plan = await preview(true);
 const apply = () => c.applyRepositoryConfiguration({planId:plan.planId});
 const requests = server.requests.length;
 for (const state of ['INTERRUPTED','QUARANTINED']) {
     c.store.run('UPDATE works SET state=? WHERE id=?',state,plan.workId);
     const held = await apply();
     assert.equal(held.phase,'REFUSED');
     assert.match(held.blocked.join(' '),/Reconcile original configuration/);
     assert.equal(c.inspectWork(plan.workId).state,state);
 }
 c.store.run("UPDATE works SET state='ACTIVE' WHERE id=?",plan.workId);
 c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','unfinished',plan.workId,1,1,'UNKNOWN','missing','reserved','{}');
 assert.equal((await apply()).phase,'REFUSED');
 assert.equal(server.requests.length,requests);
 assert.equal(c.inspectWork(plan.workId).allowance.consumed,1);
 c.store.run("DELETE FROM runs WHERE id='unfinished'");
 assert.equal((await apply()).phase,'CONFIRMED');
 const confirmedRequests = server.requests.length;
 c.store.run("UPDATE works SET state='QUARANTINED' WHERE id=?",plan.workId);
 assert.equal((await apply()).phase,'CONFIRMED');
 assert.equal(c.inspectWork(plan.workId).state,'QUARANTINED');
 assert.equal(server.requests.length,confirmedRequests);
});

test('matching no-op reconciliation requires proof of a configuration-owned interruption before delivering', async t => {
 const {c,server,preview} = await lifecycleFixture(t), plan = await preview(false);
 assert.equal(plan.plan.steps.length,0);
 const reconcile = () => c.reconcileRepositoryConfiguration({planId:plan.planId});
 c.store.run("UPDATE works SET state='INTERRUPTED' WHERE id=?",plan.workId);
 const original = c.store.one('SELECT * FROM runs WHERE work=?',plan.workId);
 const otherRevision = {...JSON.parse(original.data),revision:999,cleanup:'in-process-owner-restarted'};
 c.store.run("UPDATE runs SET phase='INTERRUPTED',data=? WHERE id=?",JSON.stringify(otherRevision),original.id);
 assert.equal((await reconcile()).phase,'UNKNOWN');
 assert.equal(c.inspectWork(plan.workId).state,'INTERRUPTED');
 c.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...otherRevision,revision:plan.revision}),original.id);
 assert.equal((await reconcile()).phase,'CONFIRMED');
 assert.equal(c.inspectWork(plan.workId).state,'DELIVERED');
 assert.ok(server.requests.every(request=>request.method==='GET'));
});

test('read-only reconciliation records the observed setting while another execution remains unresolved', async t => {
 const {c,server,preview} = await lifecycleFixture(t), plan = await preview(true);
 server.setDrop(true);
 assert.equal((await c.applyRepositoryConfiguration({planId:plan.planId})).phase,'UNKNOWN');
 server.setDrop(false);
 c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','unreported',plan.workId,1,1,'UNKNOWN','missing','reserved','{}');
 const writes = server.requests.filter(request=>request.method==='PATCH').length;
 const reconcile = () => c.reconcileRepositoryConfiguration({planId:plan.planId});
 const held = await reconcile();
 assert.equal(held.steps[0].state,'CONFIRMED');
 assert.equal(held.phase,'UNKNOWN');
 assert.equal(c.inspectWork(plan.workId).state,'ACTIVE');
 c.store.run("DELETE FROM runs WHERE id='unreported'");
 assert.equal((await reconcile()).phase,'CONFIRMED');
 assert.equal(c.inspectWork(plan.workId).state,'DELIVERED');
 assert.equal(server.requests.filter(request=>request.method==='PATCH').length,writes);
});

test('a configuration settlement rollback leaves a durable reservation and releases the live handle', async t => {
 const {c,preview} = await lifecycleFixture(t);
 c.store.run("CREATE TEMP TRIGGER refuse_configuration_settlement BEFORE UPDATE OF phase ON runs WHEN NEW.phase='SETTLED' BEGIN SELECT RAISE(ABORT,'fixture settlement rollback'); END");
 const result = await preview(false);
 assert.equal(result.phase,'REFUSED');
 assert.match(result.blocked.join(' '),/fixture settlement rollback/);
 assert.equal(c.inspectWork(result.workId).allowance.reserved,1);
 assert.equal(c.store.one('SELECT phase FROM runs WHERE work=?',result.workId).phase,'RUNNING');
 await assert.rejects(async () => preview(false,result.planId),/Reconcile original configuration/);
});
