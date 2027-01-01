import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {subject} from '../controller/merge-controller-fixture.mjs';
import {browseMerges} from '../../dist/ui/merge-browser.js';
import {uiText} from '../../dist/ui/i18n.js';
import {readCommand as readRepositoryCommand,waitForStep} from './integration-command-fixture.mjs';
const readCommand=(f,choices,inputs=[],extra={})=>readRepositoryCommand(f,choices,inputs,{acceptReviewPages:true,...extra});
const tables=['works','sources','effect_operations','effect_delegations','effect_receipts','runs','budgets'];
const snapshot=c=>JSON.stringify(tables.map(table=>c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));
async function world(t,options={}){const f=await subject(t,options);const grant=f.grant(),original=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId),credential=path.join(f.native.root,'send-credential.json');await fs.writeFile(credential,JSON.stringify({token:'owned-native-merge-only'}),{mode:0o600});return {...f,original,grant,credential,conversation:f.c.createConversation().conversationId};}
const picks=(mode,decision)=>['Retained PR merges','PR #12 · ',mode==='prepare'?'Review original merge preparation':'Review original merge send',decision??(mode==='prepare'?'Prepare this same original PR merge':'Send this prepared original PR merge'),'Back',...(decision?.startsWith('Back without')?[]:['Back']),'Close'];
const noReplay=(_title,rows)=>{
 for(const action of ['preparation','send','reauthorization'])assert.ok(!rows.includes('Review original merge '+action));
 return 'Back';
};
for(const mode of ['prepare'])test(mode+' defaults Back without procedure lookup, credential change, requests or spend',async t=>{
 const f=await world(t),before=snapshot(f.c),requests=f.native.requests.length;f.c.changes.currentEvidence=()=>{throw Error('Back cannot read current procedures');};f.c.changes.assertCurrentEvidence=()=>{throw Error('Preview cannot assert current procedure standing');};const sequence=picks(mode,mode==='prepare'?'Back without preparation':'Back without sending');sequence.splice(4,0,title=>{assert.match(title,/^PR merge record/);assert.ok(title.includes(f.original.operationId));return 'Back';});const h=readCommand(f,sequence,[],{input:()=>{throw Error('Back cannot ask for credentials');}});await h.run();await h.ui.close();assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);f.native.pass();
});
for(const mode of ['prepare'])test('execution exhaustion holds '+mode+' before credentials or native requests',async t=>{
 const f=await world(t);f.c.store.run("UPDATE budgets SET consumed=lim WHERE lineage=? AND kind='execution'",f.workId);const before=snapshot(f.c),requests=f.native.requests.length,sequence=picks(mode);sequence.splice(3,1);const h=readCommand(f,sequence,[],{input:()=>{throw Error('Exhausted action cannot ask credentials');}});await h.run();await h.ui.close();assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);f.native.pass();
});
for(const mode of ['close','source'])test('held current evidence reprepare '+mode+' cannot allocate a late run or spend',async t=>{
 const f=await world(t),entered=Promise.withResolvers(),release=Promise.withResolvers(),actual=f.c.changes.currentEvidence.bind(f.c.changes),beforeRuns=f.c.store.all('SELECT * FROM runs ORDER BY rowid'),beforeBudget=f.c.store.all('SELECT * FROM budgets ORDER BY rowid'),original=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',f.original.operationId),requests=f.native.requests.length;
 f.c.changes.currentEvidence=async id=>{entered.resolve();await release.promise;return actual(id);};const h=readCommand(f,picks('prepare'),[f.credential]),pending=h.run();await waitForStep(pending,entered.promise);let closing;if(mode==='close')closing=h.ui.close();else f.c.store.run("UPDATE sources SET raw=raw||' changed' WHERE id=(SELECT source FROM works WHERE id=?)",f.workId);release.resolve();await assert.rejects(pending,error=>error.message.includes(f.original.operationId));await(closing??h.ui.close());assert.deepEqual(f.c.store.all('SELECT * FROM runs ORDER BY rowid'),beforeRuns);assert.deepEqual(f.c.store.all('SELECT * FROM budgets ORDER BY rowid'),beforeBudget);assert.deepEqual(f.c.store.one('SELECT * FROM effect_operations WHERE id=?',f.original.operationId),original);assert.equal(f.native.requests.length,requests);f.native.pass();
});
test('a rejection status requires a single attributed native PUT on the original PR',async t=>{
 const f=await world(t), id=f.original.operationId;
 const store=f.c.store, data=JSON.parse(store.one('SELECT data FROM effect_operations WHERE id=?',id).data);
 delete data.handoffMode;
 store.run('UPDATE effect_operations SET phase=?,data=? WHERE id=?','REFUSED',
  JSON.stringify({...data,dispatchRun:Date.now(),transportOutcome:'native-rejection'}),id);
 store.run('INSERT INTO effect_receipts VALUES(?,?,?,?)','legacy-rejection',id,'merge-send',JSON.stringify({
  handoff:'request-created',responseStatus:405,result:{kind:'rejected'},
  receipts:[{method:'PUT',route:'/repos/owner/repo/pulls/12/merge',status:405}]
 }));
 assert.equal(f.c.inspectMerge(id).rejectionStatus,405);
 const requestCount=f.native.requests.length;
 const inspectRejection=async hasStatus=>{
  for(const locale of ['en','ko']){
   const before=snapshot(f.c);
   let opened=false,shown=false;
   await browseMerges({locale,guard(){},chooseItems:async(title,rows)=>{
    assert.equal(rows[0].value,'back');
    assert.ok(title.includes(uiText(locale,'merge.record.rejectionGuide')));
    if(opened)return 'back';
    opened=true;return 'details';
   },show:async(title,body)=>{
    assert.equal(title,uiText(locale,'merge.record.details'));
    assert.ok(body.includes(uiText(locale,'merge.record.rejectionGuide')));
    assert.equal(body.includes('HTTP 405'),hasStatus);
    shown=true;
   }},f.c,id,true);
   assert.ok(shown);
   assert.equal(snapshot(f.c),before);
  }
 };
 await inspectRejection(true);
 const row=f.c.store.one("SELECT * FROM effect_receipts WHERE operation=? AND kind='merge-send'",id);
 const update=data=>f.c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',data,row.id);
 const expectNoStatus=()=>{
  const retained=f.c.inspectRetainedMerge(id);
  assert.equal(retained.state,'RETAINED');
  assert.equal(retained.view.rejectionStatus,undefined);
  assert.equal(f.c.inspectMergeDispatch(id).eligible,false);
 };
 for(const mutate of [
  attempt=>{attempt.handoff='not-started';},
  attempt=>{attempt.result=null;},
  (attempt,put)=>{put.route=put.route.replace('/12/','/13/');},
  (attempt,put)=>{put.status=409;},
  (attempt,put)=>{attempt.responseStatus=put.status=504;},
  (attempt,put)=>{attempt.receipts.push(put);},
 ]){
  const attempt=JSON.parse(row.data);
  mutate(attempt,attempt.receipts.find(receipt=>receipt.method==='PUT'));
  update(JSON.stringify(attempt));
  expectNoStatus();
 }
 update('malformed');expectNoStatus();
 await inspectRejection(false);
 update(row.data);
 f.c.store.run("UPDATE effect_receipts SET kind='other' WHERE id=?",row.id);expectNoStatus();
 f.c.store.run("UPDATE effect_receipts SET kind='merge-send' WHERE id=?",row.id);
 const op=f.c.store.one('SELECT data FROM effect_operations WHERE id=?',id);
 f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.mergedCommit',?) WHERE id=?",'f'.repeat(40),id);expectNoStatus();
 f.c.store.run("UPDATE effect_operations SET phase='RESERVED',data=json_remove(?,'$.transportOutcome','$.dispatchRun') WHERE id=?",op.data,id);
 assert.equal(f.c.inspectRetainedMerge(id).state,'UNAVAILABLE');
 assert.equal(f.c.inspectMergeDispatch(id).eligible,false);
 assert.equal(f.native.requests.length,requestCount);
 assert.equal(f.native.puts(),0);
 f.native.pass();
});
for(const contained of [true,false])test('fresh original base '+(contained?'contained in unchanged reviewed head can prepare':'outside unchanged reviewed head refuses')+' without replacement',async t=>{
 const {mergeFixture}=await import('../platform/merge-fixture.mjs'),native=await mergeFixture(t),oldBase=native.subject.expectedBase,futureBase=native.subject.expectedHead,head=await native.native('--git-dir='+native.bare,'commit-tree',native.subject.expectedTree,'-p',futureBase,'-m','Controlled same-tree reviewed descendant');await native.native('--git-dir='+native.bare,'update-ref','refs/heads/feature/path',head,futureBase);
 const f=await world(t,{nativeRepository:{bare:native.bare}}),before=f.c.inspectMerge(f.original.operationId),prior=f.c.store.all('SELECT * FROM effect_receipts WHERE operation=?',f.original.operationId);const newBase=contained?futureBase:await native.native('--git-dir='+native.bare,'commit-tree',native.subject.expectedTree,'-p',oldBase,'-m','Controlled unrelated base candidate');await native.native('--git-dir='+native.bare,'update-ref','refs/heads/main',newBase,oldBase);
 const h=readCommand(f,picks('prepare'),[f.credential]);if(contained)await h.run();else await assert.rejects(h.run());await h.ui.close();const op=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',f.original.operationId),data=JSON.parse(op.data);assert.equal(op.phase,contained?'RESERVED':'REFUSED');assert.equal(data.headCommit,before.headCommit);assert.equal(data.subject.expectedHead,head);assert.equal(data.subject.expectedTree,native.subject.expectedTree);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?',f.targetId).n,1);for(const row of prior)assert.deepEqual(f.c.store.one('SELECT * FROM effect_receipts WHERE id=?',row.id),row);assert.equal(f.native.puts(),0);if(contained){assert.deepEqual(data.baseChange,{previous:oldBase,current:newBase});await f.native.mergeAsMaintainer();assert.equal((await f.c.reconcileMerge(f.original.operationId)).phase,'CONFIRMED');assert.equal(f.native.puts(),0);}f.native.pass();native.pass();
});

for(const action of ['prepare'])for(const drift of ['abort','source'])test('final '+action+' TX owner callback '+drift+' rolls back without run, spend or native request',async t=>{
 const f=await world(t),context=action==='prepare'?f.c.inspectRetainedMergePreparation(f.original.operationId):f.c.inspectMergeDispatch(f.original.operationId),before=snapshot(f.c),requests=f.native.requests.length,abort=new AbortController();let inside=false;
 const validate=()=>{if(f.c.store.db.isTransaction){inside=true;if(drift==='abort')abort.abort();else f.c.store.run("UPDATE sources SET raw=raw||' changed inside TX' WHERE id=(SELECT source FROM works WHERE id=?)",f.workId);}};
 await assert.rejects(action==='prepare'?f.c.prepareRetainedOwnerMerge({operationId:f.original.operationId,expectedContext:context.fingerprint,signal:abort.signal},validate):f.c.dispatchOwnerMerge({operationId:f.original.operationId,expectedContext:context.fingerprint,signal:abort.signal},validate));assert.equal(inside,true);assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);f.native.pass();
});
