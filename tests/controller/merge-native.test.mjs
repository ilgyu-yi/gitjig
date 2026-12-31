import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {subject,prepareHistoricalMerge} from './merge-controller-fixture.mjs';
import {recoveredMerge} from './merge-owner-recovery-fixture.mjs';
import {readCommand} from '../ui/integration-command-fixture.mjs';
import {lifecycleEffectHolds} from '../../dist/controller/completed-resources.js';

test('separate owner merge grant, actual native merge and exact ledger confirmation preserve original allowance', {timeout:30000},async t=>{
 const f=await subject(t);await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId),/Separate current original ordinary merge grant/);assert.equal(f.native.puts(),0);
 const grant=f.grant();assert.deepEqual(f.grant(),grant);const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);assert.equal(prepared.phase,'RESERVED');assert.equal(f.native.puts(),0);
 assert.equal(prepared.ownerHandoff.url,'https://github.com/owner/repo/pull/12');assert.equal(prepared.ownerHandoff.baseRef,'main');await f.native.mergeAsMaintainer();const confirmed=await f.c.reconcileMerge(prepared.operationId);assert.equal(confirmed.phase,'CONFIRMED');assert.equal(confirmed.transportOutcome,null);assert.equal(confirmed.observedOutcome,'merged-candidate-matches');assert.equal(await f.native.head(),confirmed.mergedCommit);assert.equal(f.native.puts(),0);
 const retained=f.c.inspectMergeDelegation(f.workId,f.targetId);assert.equal(retained.eligible,true,JSON.stringify(retained.holds));assert.equal(retained.existing.used,1);assert.equal(retained.existing.remaining,0);const beforeKeep=JSON.stringify(['sources','effect_delegations','effect_operations','runs','budgets'].map(name=>f.c.store.all('SELECT * FROM '+name+' ORDER BY rowid')));assert.deepEqual(f.grant(),grant);assert.equal(JSON.stringify(['sources','effect_delegations','effect_operations','runs','budgets'].map(name=>f.c.store.all('SELECT * FROM '+name+' ORDER BY rowid'))),beforeKeep);
 await assert.rejects(f.c.dispatchMerge(prepared.operationId),/authorized base ref/);assert.equal(f.native.puts(),0);assert.equal(f.c.inspectMerge(prepared.operationId).phase,'CONFIRMED');
 await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId),/Original merge exists/);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?',grant.delegationId).n,1);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM runs WHERE reservation=?','reserved').n,0);f.native.pass();
});

test('lost native response retains original merge and uncertain causality after actual resource correspondence', {timeout:30000},async t=>{
 const f=await subject(t,{dropAcceptance:true});f.grant();const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);await prepareHistoricalMerge(f,prepared,{received:false});const unknown=f.c.inspectMerge(prepared.operationId);assert.equal(unknown.phase,'UNKNOWN');assert.equal(unknown.transportOutcome,'uncertain');
 const reconciled=await f.c.reconcileMerge(prepared.operationId,await f.native.head());assert.equal(reconciled.phase,'UNKNOWN');assert.equal(reconciled.observedOutcome,'merged-candidate-matches');assert.equal(reconciled.transportOutcome,'uncertain');assert.equal(f.native.puts(),0);await assert.rejects(f.c.dispatchMerge(prepared.operationId));assert.equal(f.native.puts(),0);f.native.pass();
});

test('changed current evidence refuses original re-preparation before native request and preserves grant use', {timeout:30000},async t=>{
 const f=await subject(t);const grant=f.grant(),prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);f.invalidate();const context=f.c.inspectRetainedMergePreparation(prepared.operationId);await assert.rejects(f.c.prepareRetainedOwnerMerge({operationId:prepared.operationId,expectedContext:context.fingerprint},()=>{}),/current.standing|current evidence/);assert.equal(f.native.puts(),0);assert.equal(await f.native.head(),f.native.subject.expectedBase);assert.equal(f.c.inspectMerge(prepared.operationId).phase,'RESERVED');assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?',grant.delegationId).n,1);f.native.pass();
});

async function stopBeforeFirstRead(f) {
 const store = f.c.store;
 // The original operation has committed. Refuse admission of its separate HTTP run.
 store.run(`CREATE TRIGGER refuse_first_merge_read BEFORE INSERT ON runs WHEN json_extract(NEW.data,'$.kind')='merge-http'
  BEGIN SELECT RAISE(ABORT,'simulated local admission failure'); END`);
 await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId), /simulated local admission failure/);
 store.run('DROP TRIGGER refuse_first_merge_read');
 const {id} = store.one('SELECT id FROM effect_operations WHERE work=? AND target=?',f.workId,f.targetId);
 const original = f.c.inspectMerge(id);
 assert.equal(original.phase,'PREPARED');
 assert.deepEqual(original.receiptIds,[]);
 assert.equal(f.native.puts(),0);
 return original;
}

for (const [start,scenario] of [
 ['refused','same work and PR continue from the latest reviewed publication after repeated independent landings'],
 ['allocated','a retained owner preparation interrupted before its first read can follow a synchronized publication'],
 ['renewed','a reauthorized owner preparation can follow a synchronized publication after an unsuccessful result read']
]) test(scenario, async t => {
 const f = start === 'renewed' ? await recoveredMerge(t,{
  candidate:true,operationLimit:2,
  beforeCancellation:async (fixture,view) => {
   await assert.rejects(fixture.c.reconcileMerge(view.operationId));
   assert.deepEqual(fixture.c.inspectMerge(view.operationId).receiptIds,view.receiptIds);
  }
 }) : await subject(t);
 let original;
 if (start === 'renewed') {
  f.renew();
  await f.reauthorize();
  original = f.c.inspectMerge(f.original.operationId);
  assert.equal(original.phase,'PREPARED');
 } else {
  f.c.delegateMerge({workId:f.workId,targetId:f.targetId,operationLimit:2,notifications:'allow-merge-notifications'});
  original = start === 'allocated' ? await stopBeforeFirstRead(f) : await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
 }
 const git = (...args) => f.native.native('-C',f.native.checkout,...args);
 await git('checkout','-b','peer',f.native.subject.expectedBase);
 await fs.writeFile(path.join(f.native.checkout,'peer.txt'),'preserve the other maintainer’s change\n');
 await git('add','peer.txt');
 await git('commit','-m','Independent maintainer change');
 const firstBase = await git('rev-parse','HEAD');
 await git('push',f.native.bare,'HEAD:refs/heads/main');
 f.native.options.base = firstBase;
 if (start === 'refused') {
  const retained = f.c.inspectRetainedMergePreparation(original.operationId);
  await assert.rejects(f.c.prepareRetainedOwnerMerge({operationId:original.operationId,expectedContext:retained.fingerprint},()=>{}), /base is not an ancestor/);
 }
 await git('checkout','-b','continued',f.native.subject.expectedHead);
 await git('merge','--no-ff','peer','-m','Synchronize the reviewed PR with main');
 const firstHead = await git('rev-parse','HEAD'), firstTree = await git('rev-parse','HEAD^{tree}');
 await git('push',f.native.bare,'HEAD:refs/heads/feature/path');
 const publication = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', f.branchOperationId);
 const previous = JSON.parse(publication.data), evidence = {...(f.evidence??previous.evidence), fingerprint:'reviewed successor evidence'};
 f.c.store.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)', 'first-continuation', f.workId, publication.target, publication.grant_id, 'CONFIRMED',
  JSON.stringify({...previous, previousOperationId:publication.id, sourceMergeTarget:{id:f.targetId}, integrationCommit:firstHead, tree:firstTree}));
 await git('checkout','peer');
 await fs.writeFile(path.join(f.native.checkout,'peer.txt'),'another independent change\n');
 await git('commit','-am','Second maintainer change');
 const base = await git('rev-parse','HEAD');
 await git('push',f.native.bare,'HEAD:refs/heads/main');
 await git('checkout','continued');
 await git('merge','--no-ff','peer','-m','Synchronize with main again');
 const head = await git('rev-parse','HEAD'), tree = await git('rev-parse','HEAD^{tree}');
 await git('push',f.native.bare,'HEAD:refs/heads/feature/path');
 f.native.options.base = base;
 f.native.options.head = head;
 f.c.changes.currentEvidence = async () => evidence;
 f.c.changes.assertCurrentEvidence = value => assert.deepEqual(value,evidence);
 const publicationId = 'continued-publication';
 f.c.store.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)', publicationId, f.workId, publication.target, publication.grant_id, 'CONFIRMED',
  JSON.stringify({...previous, previousOperationId:'first-continuation', sourceMergeTarget:{id:f.targetId}, evidence, integrationCommit:head, tree}));
 const conversation = f.c.createConversation().conversationId;
 const {store} = f.c, id = original.operationId;
 const offered = () => f.c.listOwnerMergeOriginals(f.workId,f.targetId).continuationPublicationId;
 const holdsOriginal = () => [...lifecycleEffectHolds(store,conversation)].some(hold=>hold.operationId===id);
 if (start === 'allocated') {
  const retained = f.c.inspectRetainedMergePreparation(id);
  await assert.rejects(f.c.prepareRetainedOwnerMerge({operationId:id,expectedContext:retained.fingerprint},()=>{}), /procedure candidate differs/);
  store.run("UPDATE works SET data=json_set(data,'$.conversation',?) WHERE id=?",conversation,f.workId);
  assert.equal(holdsOriginal(),true);
  const {data} = store.one('SELECT data FROM effect_operations WHERE id=?',id);
  for (const change of [{assignmentId:'queued'},{dispatchRun:'possible'},{headCommit:base},{ownerSnapshot:null}]) {
   store.run('UPDATE effect_operations SET data=? WHERE id=?',JSON.stringify({...JSON.parse(data),...change}),id);
   assert.equal(offered(),undefined);
   assert.equal(f.c.inspectOwnerMergePreparation(f.workId,f.targetId,publicationId).eligible,false);
  }
  store.run('UPDATE effect_operations SET data=? WHERE id=?',data,id);
  store.run("INSERT INTO effect_receipts VALUES ('possible',?,'merge-send','{}')",id);
  assert.equal(offered(),undefined);
  await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,publicationId),/unsent|held/);
  store.run("DELETE FROM effect_receipts WHERE id='possible'");
  assert.equal(f.c.inspectMergeDelegation(f.workId,f.targetId).existing.used,1);
 }
 if (start === 'renewed') {
  const read = store.one("SELECT id,data FROM runs WHERE json_extract(data,'$.operationId')=? AND json_extract(data,'$.phase')='reconcile'",id);
  assert.equal(JSON.parse(read.data).readPhase,'unavailable');
  for (const change of [{phase:'dispatch'},{readPhase:'observed'},{cleanup:'unknown'},{retainedIntegrationRead:false}]) {
   store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...JSON.parse(read.data),...change}),read.id);
   assert.equal(offered(),undefined);
   assert.equal(f.c.inspectOwnerMergePreparation(f.workId,f.targetId,publicationId).eligible,false);
  }
  store.run('UPDATE runs SET data=? WHERE id=?',read.data,read.id);
 }
 assert.equal(offered(), publicationId);
 const review = f.c.inspectOwnerMergePreparation(f.workId,f.targetId,publicationId);
 assert.equal(review.precedingHandoffId, original.operationId);
 assert.equal(review.eligible,true,JSON.stringify(review.holds));
 const credential = path.join(f.native.root,'successor-credential.json');
 await fs.writeFile(credential,JSON.stringify({token:'owned-native-merge-only'}),{mode:0o600});

 const ui = readCommand({...f,conversation}, ['PR merge targets','P · owner/repo','Prepare first PR merge',
  (_title,rows)=>rows.find(row=>row.includes(f.workId)), 'Review successor handoff','Prepare successor handoff','Back','Close'],
  [credential], {acceptReviewPages:true});
 try { assert.equal(await ui.run(),'completed'); }
 finally { await ui.ui.close(); }
 const next = f.c.inspectMerge(f.c.inspectMerge(original.operationId).successorOperationId);
 assert.equal(next.ownerHandoff.baseCommit,base);
 assert.equal(next.ownerHandoff.headCommit,head);
 assert.equal(next.ownerHandoff.tree,tree);
 assert.equal(f.c.inspectMerge(original.operationId).successorOperationId,next.operationId);
 assert.deepEqual(f.c.inspectMerge(original.operationId).ownerHandoff,original.ownerHandoff);
 if (start === 'allocated') {
  assert.equal(f.c.inspectMerge(id).phase,'PREPARED');
  assert.equal(holdsOriginal(),false);
  store.run("INSERT INTO effect_receipts VALUES ('possible',?,'merge-send','{}')",id);
  assert.equal(holdsOriginal(),true);
  store.run("DELETE FROM effect_receipts WHERE id='possible'");
 }
 assert.equal(f.c.inspectMergeDelegation(f.workId,f.targetId).existing.used,2);
 const commit = await f.native.mergeAsMaintainer();
 assert.equal((await f.c.reconcileMerge(next.operationId)).mergedCommit,commit);
 assert.equal(f.native.puts(),0);
 f.native.pass();
});


test('settled HTTP cleanup binds its original merge operation and phase before retaining authority',async t=>{
 const f=await subject(t);f.grant();const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);const original=f.c.store.one("SELECT * FROM runs WHERE work=? AND json_extract(data,'$.kind')='merge-http'",f.workId),data=JSON.parse(original.data),other=await f.c.beginChange({projectId:'P',request:'Other independent owner root'});
 f.c.store.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)','foreign-operation',other.workId,f.targetId,f.c.delegateMerge({workId:other.workId,targetId:f.targetId,operationLimit:1,notifications:'allow-merge-notifications'}).delegationId,'CONFIRMED',JSON.stringify({kind:'github-merge'}));
 for(const patch of [{operationId:undefined},{operationId:'missing-operation'},{operationId:f.branchOperationId},{operationId:'foreign-operation'},{kind:'other-http'},{phase:'unavailable'}]){
  f.c.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...data,...patch}),original.id);const context=f.c.inspectMergeDelegation(f.workId,f.targetId);assert.equal(context.eligible,false,JSON.stringify(patch));assert.match(context.holds.join(' '),/producer/);assert.throws(()=>f.grant());
 }
 f.c.store.run('UPDATE runs SET data=? WHERE id=?',original.data,original.id);assert.equal(f.c.inspectMergeDelegation(f.workId,f.targetId).eligible,true);assert.equal(f.native.puts(),0);f.native.pass();
});
