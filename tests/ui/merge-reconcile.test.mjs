import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {useOwnedMergeTransport} from '../../.qualification/controller-testing.js';
import {subject,prepareHistoricalMerge} from '../controller/merge-controller-fixture.mjs';
import {readCommand as readRepositoryCommand,waitForStep} from './integration-command-fixture.mjs';
const readCommand=(f,choices,inputs=[],extra={})=>readRepositoryCommand(f,choices,inputs,{acceptReviewPages:true,...extra});
const tables=['works','sources','effect_operations','effect_delegations','effect_receipts','runs','budgets'];
const snapshot=c=>JSON.stringify(tables.map(table=>c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));
async function world(t,options={}){
 const f=await subject(t,options);f.grant();const original=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);if(!options.unsent)await prepareHistoricalMerge(f,original,{received:!options.dropAcceptance});else f.c.store.run("UPDATE effect_operations SET data=json_remove(data,'$.handoffMode') WHERE id=?",original.operationId);
 const credential=path.join(f.native.root,'read-credential.json');await fs.writeFile(credential,JSON.stringify({token:'owned-native-merge-only'}),{mode:0o600});f.c.changes.currentEvidence=()=>{throw Error('Historical read cannot require fresh procedure standing');};
 return {...f,original,credential,conversation:f.c.createConversation().conversationId};
}
const backFromOriginal=f=>(title)=>{
 assert.match(title,/^PR merge record/);
 assert.ok(title.includes(f.original.operationId));
 return 'Back';
};
const choices=(decision='Read this original PR merge')=>['Retained PR merges','PR #12 · ','Review original merge reconciliation',decision,'Back','Close'];
test('an explicit PR result read after restart leaves later reads without credentials',async t=>{
 const f=await world(t,{dropAcceptance:true}),id=f.original.operationId;
 await f.c.close();
 const c=await openController({installationHome:f.home});
 t.after(()=>c.close());
 useOwnedMergeTransport(c,f.native.origin);
 const picks=choices();
 picks.splice(4,0,backFromOriginal(f));
 const h=readCommand({...f,c},picks,[f.credential]),initial=f.native.requests.length;
 try{assert.equal(await h.run(),'completed');}finally{await h.ui.close();}
 assert.ok(f.native.requests.length>initial);
 assert.equal(c.inspectMerge(id).mergedCommit,await f.native.head());
 const before=snapshot(c),requests=f.native.requests.length;
 await assert.rejects(c.reconcileMerge(id),/merge credential required/i);
 assert.equal(f.native.requests.length,requests);
 assert.equal(snapshot(c),before);
 assert.equal(f.native.puts(),0);
 f.native.pass();
});
for(const decision of ['Back without reading',undefined])test('read review defaults Back without credentials, requests or budget: '+decision,async t=>{
 const f=await world(t,{dropAcceptance:true}),before=snapshot(f.c),requests=f.native.requests.length,picks=choices(decision);if(decision===undefined)picks[3]=undefined;picks.splice(4,0,backFromOriginal(f));const h=readCommand(f,picks,[],{input:()=>{throw Error('Back cannot request credentials');}});await h.run();await h.ui.close();assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);assert.ok(h.shown.some(row=>row.title.startsWith('Review original PR merge reconciliation')&&row.text.includes('exact PR, tree and ordered parents')));f.native.pass();
});
for(const lost of [true,false])test('explicit owner GET read preserves original grant/work and '+(lost?'uncertainty':'confirmed causality'),async t=>{
 const f=await world(t,{dropAcceptance:lost}),work=f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),grant=f.c.store.one('SELECT * FROM effect_delegations WHERE target=?',f.targetId),spent=f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.workId).consumed,requests=f.native.requests.length,picks=choices();picks.splice(4,0,(title,actions)=>{
  assert.match(title,/^PR merge record/);
  assert.ok(title.includes(f.original.operationId));
  assert.ok(title.includes('Reviewed candidate observed on the PR'));
  assert.ok(!actions.includes('Review original merge send'));
  assert.equal(actions.includes('Before another hosted change'),!lost);
  return 'Back';
 });const h=readCommand(f,picks,[f.credential]);assert.equal(await h.run(),'completed');await h.ui.close();const view=f.c.inspectMerge(f.original.operationId);assert.equal(view.phase,lost?'UNKNOWN':'CONFIRMED');assert.equal(view.mergedCommit,await f.native.head());assert.deepEqual(f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),work);assert.deepEqual(f.c.store.one('SELECT * FROM effect_delegations WHERE target=?',f.targetId),grant);assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.workId).consumed,spent+1);assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM runs WHERE reservation='reserved'").n,0);assert.equal(f.native.puts(),0);assert.ok(f.native.requests.slice(requests).every(row=>row.method==='GET'));f.native.pass();
});
for(const mode of ['unsent','exhausted','capacity'])test('held owner read '+mode+' cannot ask for credentials or spend',async t=>{
 const f=await world(t,{dropAcceptance:true,unsent:mode==='unsent'});if(mode==='exhausted')f.c.store.run("UPDATE budgets SET consumed=lim WHERE lineage=? AND kind='execution'",f.workId);if(mode==='capacity')f.c.store.run("INSERT INTO capacity_leases VALUES('held-read',?,?,1,999,'ACTIVE','{}')",f.workId,f.c.store.one('SELECT id FROM runs WHERE work=? LIMIT 1',f.workId).id);
 const before=snapshot(f.c),requests=f.native.requests.length,picks=choices();picks.splice(3,1);
 if(mode==='unsent')picks.splice(2,1,(_title,rows)=>{assert.ok(!rows.includes('Review original merge reconciliation'));return 'Back';});
 else picks.splice(3,0,backFromOriginal(f));
 const h=readCommand(f,picks,[],{input:()=>{throw Error('Held read cannot request credentials');}});await h.run();await h.ui.close();assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);assert.equal(f.c.inspectMergeReconciliation(f.original.operationId).eligible,false);f.native.pass();
});
test('missing private credential refuses owner read without allowance or original mutation',async t=>{
 const f=await world(t,{dropAcceptance:true}),before=snapshot(f.c),requests=f.native.requests.length,h=readCommand(f,choices(),[path.join(f.native.root,'missing-credential.json')]);await assert.rejects(h.run(),/Cannot read repository credential/);await h.ui.close();assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);f.native.pass();
});
for(const drift of ['source','budget','send-receipt'])test('credential input cannot replace reviewed '+drift+' read context',async t=>{
 const f=await world(t,{dropAcceptance:true}),requests=f.native.requests.length,runs=f.c.store.one('SELECT COUNT(*) AS n FROM runs').n;
 const h=readCommand(f,choices(),[],{input:async()=>{if(drift==='source')f.c.store.run("UPDATE sources SET raw=raw||' changed' WHERE id=(SELECT source FROM works WHERE id=?)",f.workId);if(drift==='budget')f.c.store.run("UPDATE budgets SET lim=lim+1 WHERE lineage=? AND kind='execution'",f.workId);if(drift==='send-receipt')f.c.store.run("UPDATE effect_receipts SET data=json_set(data,'$.controlledDrift',true) WHERE operation=? AND kind='merge-send'",f.original.operationId);return path.join(f.native.root,'MUST_NOT_READ.json');}});await assert.rejects(h.run(),/context changed/);await h.ui.close();assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM runs').n,runs);assert.equal(f.native.requests.length,requests);f.native.pass();
});

test('actual cancelled original owner work remains historically readable without renewed grant or procedure',async t=>{
 const f=await world(t,{dropAcceptance:true});await f.c.cancelWork({workId:f.workId});const before=f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),grant=f.c.store.one('SELECT * FROM effect_delegations WHERE target=?',f.targetId);assert.equal(before.state,'CANCELLED');assert.equal(f.c.inspectMergeReconciliation(f.original.operationId).eligible,true);const h=readCommand(f,[...choices().slice(0,4),backFromOriginal(f),'Back','Close'],[f.credential]);assert.equal(await h.run(),'completed');await h.ui.close();assert.deepEqual(f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),before);assert.deepEqual(f.c.store.one('SELECT * FROM effect_delegations WHERE target=?',f.targetId),grant);assert.equal(f.c.inspectMerge(f.original.operationId).phase,'UNKNOWN');assert.equal(f.native.puts(),0);f.native.pass();
});
test('historical exhausted merge grant with stale root epoch permits GET without restoring sending authority',async t=>{
 const f=await world(t,{dropAcceptance:true});f.c.store.run("UPDATE effect_delegations SET data=json_set(data,'$.rootEpoch',0) WHERE target=?",f.targetId);const grant=f.c.store.one('SELECT * FROM effect_delegations WHERE target=?',f.targetId);assert.equal(JSON.parse(grant.data).operationLimit,1);assert.equal(f.c.inspectMergeReconciliation(f.original.operationId).eligible,true);const h=readCommand(f,[...choices().slice(0,4),backFromOriginal(f),'Back','Close'],[f.credential]);await h.run();await h.ui.close();assert.deepEqual(f.c.store.one('SELECT * FROM effect_delegations WHERE target=?',f.targetId),grant);assert.equal(f.c.inspectMerge(f.original.operationId).phase,'UNKNOWN');assert.equal(f.native.puts(),0);f.native.pass();
});
for(const mode of ['close','navigation','source'])test('held owner GET '+mode+' preserves original truth and releases allowance',async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let hold=false,current=true;const f=await world(t,{dropAcceptance:true,intercept:async({req})=>{if(hold&&req.url==='/repos/owner/repo/pulls/12'){hold=false;entered.resolve();await release.promise;}return false;}}),work=f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),original=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',f.original.operationId),receipts=f.c.store.all('SELECT * FROM effect_receipts WHERE operation=?',f.original.operationId),spent=f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.workId).consumed;
 const h=readCommand(f,choices(),[f.credential],{isCurrent:()=>current});hold=true;const pending=h.run();await waitForStep(pending,entered.promise);let closing;
 if(mode==='close')closing=h.ui.close();if(mode==='navigation')current=false;if(mode==='source')f.c.store.run("UPDATE sources SET raw=raw||' changed while reading' WHERE id=(SELECT source FROM works WHERE id=?)",f.workId);release.resolve();await assert.rejects(pending,error=>error.message.includes(f.original.operationId)&&error.message.includes(f.workId)&&error.message.includes(f.targetId));await(closing??h.ui.close());assert.deepEqual(f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),work);assert.deepEqual(f.c.store.one('SELECT * FROM effect_operations WHERE id=?',f.original.operationId),original);assert.deepEqual(f.c.store.all('SELECT * FROM effect_receipts WHERE operation=?',f.original.operationId),receipts);assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM runs WHERE reservation='reserved'").n,0);assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.workId).consumed,spent+1);assert.equal(f.native.puts(),0);f.native.pass();
});

test('owner read abort inside final admission callback spends no allowance or native request',async t=>{
 const f=await world(t,{dropAcceptance:true}),context=f.c.inspectMergeReconciliation(f.original.operationId),abort=new AbortController(),before=snapshot(f.c),requests=f.native.requests.length;await assert.rejects(f.c.reconcileOwnerMerge({operationId:f.original.operationId,expectedContext:context.fingerprint,signal:abort.signal},()=>{if(f.c.store.db.isTransaction)abort.abort();}));assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);f.native.pass();
});

test('owner interruption cannot report recovery if the original send receipt changed during the read', async t => {
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 let hold=false;
 const f=await world(t,{dropAcceptance:true,async intercept({req}){
  if(hold && req.method==='GET' && req.url==='/repos/owner/repo/pulls/12'){
   entered.resolve();await release.promise;
  }
  return false;
 }});
 const id=f.original.operationId,context=f.c.inspectMergeReconciliation(id),interrupt=new AbortController();
 hold=true;
 const pending=f.c.reconcileOwnerMerge({operationId:id,expectedContext:context.fingerprint,signal:interrupt.signal},()=>{});
 try {
  await waitForStep(pending,entered.promise);
  f.c.store.run("UPDATE effect_receipts SET data=json_set(data,'$.controlledDrift',1) WHERE operation=? AND kind='merge-send'",id);
  interrupt.abort();
  await assert.rejects(pending,/Original merge read identity or send evidence changed/);
 } finally { release.resolve(); }
 const after=f.c.inspectMergeReconciliation(id);
 assert.equal(after.execution.consumed,context.execution.consumed+1);
 assert.equal(after.execution.reserved,0);
 assert.equal(after.original.view.phase,'UNKNOWN');
 assert.equal(f.native.puts(),0);
 f.native.pass();
});
