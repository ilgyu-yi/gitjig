import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveredMerge as recovered} from './merge-owner-recovery-fixture.mjs';
import {scripted} from './effect-fixture.mjs';
const tables=['works','sources','effect_delegations','effect_operations','effect_receipts','runs','budgets'];
const snapshot=c=>JSON.stringify(tables.map(table=>c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));
test('public original revival and explicit same-grant renewal preserve cumulative usage and every original operation',async t=>{
 const f=await recovered(t),grant=f.c.store.one('SELECT * FROM effect_delegations WHERE target=?',f.targetId),operations=f.c.store.all('SELECT * FROM effect_operations ORDER BY rowid'),budget=f.c.store.all('SELECT * FROM budgets ORDER BY rowid'),runs=f.c.store.all('SELECT * FROM runs ORDER BY rowid'),context=f.c.inspectMergeGrantRenewal(f.workId,f.targetId);assert.equal(context.eligible,true,JSON.stringify(context.holds));assert.equal(f.c.inspectMergeDelegation(f.workId,f.targetId).eligible,false);const renewed=f.renew(),now=f.c.store.one('SELECT * FROM effect_delegations WHERE id=?',grant.id),old=JSON.parse(grant.data),data=JSON.parse(now.data);assert.equal(now.id,grant.id);assert.equal(now.epoch,grant.epoch+1);assert.ok(data.rootEpoch>old.rootEpoch);for(const key of ['source','scope','mode','operationLimit','projectId','notifications','ownerUid'])assert.deepEqual(data[key],old[key]);assert.deepEqual(f.c.store.all('SELECT * FROM effect_operations ORDER BY rowid'),operations);assert.deepEqual(f.c.store.all('SELECT * FROM budgets ORDER BY rowid'),budget);assert.deepEqual(f.c.store.all('SELECT * FROM runs ORDER BY rowid'),runs);assert.equal(renewed.used,1);assert.equal(f.c.inspectMergeDelegation(f.workId,f.targetId).existing.remaining,0);assert.equal(f.c.inspectMergeDelegation(f.workId,f.targetId).history.events,1);const event=JSON.parse(f.c.store.one('SELECT raw FROM sources WHERE id=?',renewed.sourceId).raw);assert.deepEqual(event.previous,{...grant});const frozen=snapshot(f.c);assert.throws(()=>f.renew());assert.equal(snapshot(f.c),frozen);await assert.rejects(f.c.dispatchMerge(f.original.operationId));assert.equal(f.native.puts(),0);f.native.pass();
});
test('exhausted execution allowance permits metadata renewal without resetting or extending it',async t=>{
 const f=await recovered(t);f.c.store.run("UPDATE budgets SET consumed=lim WHERE lineage=? AND kind='execution'",f.workId);const before=f.c.store.all('SELECT * FROM budgets ORDER BY rowid');assert.equal(f.c.inspectMergeGrantRenewal(f.workId,f.targetId).eligible,true);f.renew();assert.deepEqual(f.c.store.all('SELECT * FROM budgets ORDER BY rowid'),before);assert.equal(f.native.puts(),0);f.native.pass();
});
for(const drift of ['source','grant','abort'])test('renewal final transaction '+drift+' refuses without authority or history mutation',async t=>{
 const f=await recovered(t),before=snapshot(f.c);assert.throws(()=>f.renew(()=>{if(f.c.store.db.isTransaction){if(drift==='source')f.c.store.run("UPDATE sources SET raw=raw||' changed' WHERE id=(SELECT source FROM works WHERE id=?)",f.workId);if(drift==='grant')f.c.store.run("UPDATE effect_delegations SET data=json_set(data,'$.operationLimit',2) WHERE target=?",f.targetId);if(drift==='abort')throw Error('Owner navigation ended original renewal');}}));assert.equal(snapshot(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});
test('possible handoff cannot use grant renewal to clear receiver uncertainty',async t=>{
 const f=await recovered(t,{sent:true,dropAcceptance:true}),before=snapshot(f.c);assert.equal(f.c.inspectMergeGrantRenewal(f.workId,f.targetId).eligible,false);assert.throws(()=>f.renew());assert.equal(snapshot(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});
for(const corruption of ['source-family','missing-link','cyclic-link','scope','limit','usage','uid','target','epoch'])test('retained renewal '+corruption+' corruption never creates current merge authority',async t=>{
 const f=await recovered(t),renewed=f.renew(),source=f.c.store.one('SELECT * FROM sources WHERE id=?',renewed.sourceId),event=JSON.parse(source.raw),origin=JSON.parse(source.origin),grant=f.c.store.one('SELECT * FROM effect_delegations WHERE id=?',renewed.delegationId),data=JSON.parse(grant.data);
 if(corruption==='source-family')origin.kind='owner-effect-grant-renewal';if(corruption==='uid')origin.uid=-1;if(corruption==='target')event.targetId='foreign-target';if(corruption==='usage')event.used=2;if(corruption==='epoch')event.previous.epoch=grant.epoch;
 if(corruption==='cyclic-link'){const prior=JSON.parse(event.previous.data);prior.renewal={version:1,sourceId:renewed.sourceId};event.previous.data=JSON.stringify(prior);}if(corruption==='missing-link')data.renewal.sourceId='missing-source';if(corruption==='scope')data.scope='delegation-lineage';if(corruption==='limit')data.operationLimit=2;
 f.c.store.run('UPDATE sources SET origin=?,raw=? WHERE id=?',JSON.stringify(origin),JSON.stringify(event),source.id);f.c.store.run('UPDATE effect_delegations SET data=? WHERE id=?',JSON.stringify(data),grant.id);const before=snapshot(f.c);assert.equal(f.c.inspectMergeDelegation(f.workId,f.targetId).eligible,false);assert.equal(f.c.inspectMergeGrantRenewal(f.workId,f.targetId).eligible,false);assert.throws(()=>f.renew());assert.equal(snapshot(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});

test('a merge renewal cannot trace its initial permission to an integration grant', async t => {
 const f = await recovered(t);
 const {delegationId} = f.renew();
 const row = f.c.store.one('SELECT data FROM effect_delegations WHERE id=?', delegationId);
 const issuer = JSON.parse(row.data).source;
 const origin = f.c.store.one('SELECT origin FROM sources WHERE id=?', issuer).origin;
 f.c.store.run('UPDATE sources SET origin=? WHERE id=?', '{"kind":"owner-effect-grant",' + origin.slice(1), issuer);
 const ambiguous = snapshot(f.c);
 assert.equal(f.c.inspectMergeDelegation(f.workId, f.targetId).eligible, false);
 assert.throws(() => f.renew());
 assert.equal(snapshot(f.c), ambiguous);
 f.c.store.run("UPDATE sources SET origin=json_set(?,'$.kind','owner-effect-grant') WHERE id=?", origin, issuer);
 const before = snapshot(f.c);
 assert.equal(f.c.inspectMergeDelegation(f.workId, f.targetId).eligible, false);
 assert.equal(f.c.inspectMergeGrantRenewal(f.workId, f.targetId).eligible, false);
 assert.throws(() => f.renew());
 assert.equal(snapshot(f.c), before);
 assert.equal(f.native.puts(), 0);
 f.native.pass();
});

test('a second public cancel/revival renews the same original chain and never resets used operations',async t=>{
 const f=await recovered(t),first=f.renew(),prior=f.c.store.one('SELECT * FROM effect_delegations WHERE id=?',first.delegationId),operations=f.c.store.all('SELECT * FROM effect_operations ORDER BY rowid');await f.c.cancelWork({workId:f.workId});const cancelled=f.c.inspectWork(f.workId),drive=f.c.changes.drive;f.c.changes.drive=async()=>f.c.inspectChange(f.workId);try{const view=f.c.inspectConversation(f.conversation),choice=f.c.getConversationModelChoice(f.conversation);await f.c.resumeConversationChange({conversationId:f.conversation,expectedGeneration:view.generation,expectedModelRevision:choice.revision,workId:f.workId,expectedEpoch:cancelled.epoch,resumeCancelled:true,maximumSteps:1,model:scripted()});}finally{f.c.changes.drive=drive;}
 const second=f.renew(),current=f.c.inspectMergeDelegation(f.workId,f.targetId);assert.equal(second.delegationId,first.delegationId);assert.equal(second.epoch,3);assert.equal(current.history.events,2);assert.equal(current.existing.used,1);assert.equal(current.existing.remaining,0);assert.deepEqual(current.history.epochs.map(row=>row.grantEpoch),[3,2,1]);const event=JSON.parse(f.c.store.one('SELECT raw FROM sources WHERE id=?',second.sourceId).raw);assert.deepEqual(event.previous,{...prior});assert.equal(JSON.parse(event.previous.data).renewal.sourceId,first.sourceId);assert.deepEqual(f.c.store.all('SELECT * FROM effect_operations ORDER BY rowid'),operations);const before=snapshot(f.c);assert.equal(f.grant().delegationId,first.delegationId);assert.equal(snapshot(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});
for(const field of ['root','profile'])test('reviewed project '+field+' drift holds renewal without a history event',async t=>{
 const f=await recovered(t),context=f.c.inspectMergeGrantRenewal(f.workId,f.targetId);if(field==='root')f.c.store.run("UPDATE projects SET root=root||'/changed' WHERE id='P'");else f.c.store.run("UPDATE projects SET profile=json_set(profile,'$.controlledDrift',true) WHERE id='P'");const before=snapshot(f.c);assert.throws(()=>f.c.renewOwnerMerge({workId:f.workId,targetId:f.targetId,expectedContext:context.fingerprint,reason:'Must retain reviewed project identity'},()=>{}),/changed|held/);assert.equal(snapshot(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});
