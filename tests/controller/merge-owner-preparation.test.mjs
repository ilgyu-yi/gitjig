import test from 'node:test';
import assert from 'node:assert/strict';
import {subject} from './merge-controller-fixture.mjs';
import {openController} from '../../dist/controller/index.js';
import {paginatedEvidence} from '../platform/merge-fixture.mjs';
const tables=['effect_operations','effect_delegations','effect_receipts','runs','budgets','sources'];
const snapshot=c=>JSON.stringify(tables.map(table=>c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));
for (const phase of ['prepare','reconcile']) test('one charged PR '+phase+' deadline includes the second native observation', {timeout:15000}, async t => {
 const deadline=new AbortController();
 let armed=false, pulls=0;
 const expireAt=phase==='prepare'?3:2;
 const f=await subject(t,{intercept({req}){
  if (armed && req.url==='/repos/owner/repo/pulls/12' && ++pulls===expireAt)
   deadline.abort(new DOMException('controlled timer detail','TimeoutError'));
  return false;
 }});
 f.grant();
 const prepare=()=>f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
 const retained=phase==='reconcile'?await prepare():null;
 if(retained)await f.native.mergeAsMaintainer();
 const budget=()=>f.c.store.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",f.workId);
 const spent=budget().consumed;
 // Expire only the first operation timer at a real request in the second stage.
 const timeout=AbortSignal.timeout.bind(AbortSignal);
 let first;
 t.mock.method(AbortSignal,'timeout',ms=>{
  if (first!==undefined) return timeout(ms);
  first=ms;
  return deadline.signal;
 });
 armed=true;
 await assert.rejects(retained?f.c.reconcileMerge(retained.operationId):prepare(),/GitHub read deadline exceeded/);
 assert.equal(first,Number(process.env.GITJIG_HOSTED_OPERATION_MS??3600000));
 assert.equal(pulls,expireAt);
 assert.equal(budget().consumed,spent+1);
 assert.equal(budget().reserved,0);
 const op=f.c.store.one('SELECT * FROM effect_operations WHERE target=?',f.targetId);
 const run=f.c.store.one("SELECT * FROM runs WHERE work=? AND json_extract(data,'$.phase')=? ORDER BY rowid DESC LIMIT 1",f.workId,phase);
 assert.equal(run.phase,'SETTLED');
 assert.equal(op.phase,retained?'RESERVED':'REFUSED');
 assert.match(retained?JSON.parse(run.data).readDiagnostic:JSON.parse(op.data).blocked.join(' '),/deadline exceeded/);
 assert.doesNotMatch(snapshot(f.c),/controlled timer detail/);
 assert.equal(f.native.puts(),0);
 f.native.pass();
});
test('large tracked PR retains the rechecked handoff on the same work after restart', {timeout:30000}, async t => {
 // The owned tracker reads loopback URLs. The merge adapter translates canonical
 // GitHub URLs to the same receiver. Each reader enforces its own Link origin.
 let tracking=true;
 const origin=req=>tracking?'http://127.0.0.1:'+req.socket.localPort:'https://api.github.com';
 const f=await subject(t,{intercept:paginatedEvidence({origin})});
 tracking=false;
 const tracked=JSON.parse(f.c.store.one('SELECT data FROM tracked_resources WHERE id=?',f.registration.resourceId).data);
 assert.deepEqual(tracked.missing,[]);
 const review=JSON.parse(f.c.store.one("SELECT data FROM contribution_observations WHERE id=? AND facet='review'",tracked.selected.review).data);
 assert.equal(review.value.rows.length,10000);
 assert.equal(review.value.rows.at(-1).id,10000);
 f.grant();
 const current=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
 assert.equal(current.phase,'RESERVED');
 assert.equal(current.ownerHandoff.headCommit,f.native.subject.expectedHead);
 assert.equal(current.ownerHandoff.tree,f.native.subject.expectedTree);
 const receipt=f.c.store.one("SELECT id,data FROM effect_receipts WHERE operation=? AND kind='merge-native-preparation'",current.operationId);
 const {receipts}=JSON.parse(receipt.data);
 assert.equal(receipts.filter(row=>row.route.includes('/reviews?')).length,100);
 assert.equal(receipts.at(-1).route,'/repos/owner/repo/pulls/12');
 assert.ok(current.receiptIds.includes(receipt.id));
 const before=snapshot(f.c),requests=f.native.requests.length;
 await f.c.close();
 const reopened=await openController({installationHome:f.home});
 try{
  const view=reopened.inspectMerge(current.operationId);
  assert.equal(view.workId,f.workId);
  assert.equal(view.phase,'RESERVED');
  assert.deepEqual(view.ownerHandoff,current.ownerHandoff);
  assert.deepEqual(view.receiptIds,current.receiptIds);
  assert.equal(view.observedOutcome,'not-observed');
  assert.equal(snapshot(reopened),before);
  assert.equal(f.native.requests.length,requests);
  assert.equal(f.native.puts(),0);
 }finally{await reopened.close();}
 f.native.pass();
});
for(const drift of ['abort','source'])test('owner preparation refuses '+drift+' during standing before operation or native admission',async t=>{
 const f=await subject(t);f.grant();const entered=Promise.withResolvers(),release=Promise.withResolvers(),actual=f.c.changes.currentEvidence.bind(f.c.changes),abort=new AbortController();f.c.changes.currentEvidence=async id=>{entered.resolve();await release.promise;return actual(id);};
 const pending=f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId,abort.signal);void pending.catch(()=>{});await entered.promise;
 if(drift==='abort')abort.abort(Error('Owner preparation cancelled before allocation'));
 if(drift==='source')f.c.store.run("UPDATE sources SET raw=raw||' changed owner direction' WHERE id=(SELECT source FROM works WHERE id=?)",f.workId);
 const before=snapshot(f.c),requests=f.native.requests.length;release.resolve();await assert.rejects(pending);assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?',f.targetId).n,0);f.native.pass();
});

test('awaited owner preparation owns credential session until joined',async t=>{
 const f=await subject(t);f.grant();const entered=Promise.withResolvers(),release=Promise.withResolvers(),actual=f.c.changes.currentEvidence.bind(f.c.changes);f.c.changes.currentEvidence=async id=>{entered.resolve();await release.promise;return actual(id);};
 const pending=f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);void pending.catch(()=>{});await entered.promise;
 try{assert.throws(()=>f.c.configureMergeCredential({token:'another-session'}),/Settle original merge activity/);}finally{release.resolve();}
 const result=await pending;assert.equal(result.phase,'RESERVED');assert.equal(f.native.puts(),0);f.native.pass();
});

test('controller close joins preallocation standing and permits no late operation, run or native request',async t=>{
 const f=await subject(t);f.grant();const {DatabaseSync}=await import('node:sqlite'),entered=Promise.withResolvers(),release=Promise.withResolvers(),actual=f.c.changes.currentEvidence.bind(f.c.changes);f.c.changes.currentEvidence=async id=>{entered.resolve();await release.promise;return actual(id);};
 const pending=f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);void pending.catch(()=>{});await entered.promise;const before=snapshot(f.c),requests=f.native.requests.length;let settled=false;const closing=f.c.close().then(()=>{settled=true;});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);release.resolve();await assert.rejects(pending,/clos|quiesc/i);await closing;
 const db=new DatabaseSync(f.home+'/state/controller.sqlite',{readOnly:true});try{assert.equal(JSON.stringify(tables.map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all())),before);}finally{db.close();}assert.equal(f.native.requests.length,requests);f.native.pass();
});
test('host source validation inside allocation rolls back and native failure retains admitted original IDs',async t=>{
 const f=await subject(t);f.grant();const before=snapshot(f.c);let checkedTransaction=false;
 await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId,undefined,()=>{if(f.c.store.db.isTransaction){checkedTransaction=true;f.c.store.run("UPDATE sources SET raw=raw||' rejected transaction source' WHERE id=(SELECT source FROM works WHERE id=?)",f.workId);throw Error('Final form source changed');}}),/Final form/);assert.equal(checkedTransaction,true);assert.equal(snapshot(f.c),before);
 let admitted=false;await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId,undefined,()=>{const op=f.c.store.one('SELECT id FROM effect_operations WHERE target=?',f.targetId);if(op){admitted=true;throw Error('Form left after original admission');}}),error=>{const op=f.c.store.one('SELECT id,phase FROM effect_operations WHERE target=?',f.targetId);assert.ok(op);assert.equal(op.phase,'REFUSED');assert.ok(error.message.includes(op.id));assert.ok(error.message.includes(f.workId));assert.ok(error.message.includes(f.targetId));return true;});assert.equal(admitted,true);assert.equal(f.native.puts(),0);assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM runs WHERE reservation='reserved'").n,0);f.native.pass();
});

test('cancellation raised by the final host callback cannot admit an original after its callback returns',async t=>{
 const f=await subject(t);f.grant();const before=snapshot(f.c),abort=new AbortController();await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId,abort.signal,()=>{if(f.c.store.db.isTransaction)abort.abort(Error('Final owner callback cancelled'));}),/Final owner callback cancelled/);assert.equal(snapshot(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});

test('a possible transmission to the exact PR head holds preparation while an unrelated ref does not', async t => {
 const f = await subject(t);
 f.grant();
 const {target, grant_id, data} = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', f.branchOperationId);
 const source = f.c.store.one('SELECT * FROM effect_targets WHERE id=?', target);
 const unrelated = JSON.parse(source.data);
 unrelated.target.ref = 'refs/heads/colleague';
 f.c.store.run('INSERT INTO effect_targets VALUES (?,?,?)', 'unrelated-branch', source.project, JSON.stringify(unrelated));
 f.c.store.run('INSERT INTO effect_operations VALUES (?,?,?,?,?,?)', 'possible-branch-write', f.workId, target, grant_id, 'INVOKING', data);
 const pending = f.native.requests.length;
 await assert.rejects(f.c.prepareOwnerMerge(f.workId, f.targetId, f.branchOperationId), /receiver transmission.*possible-branch-write/);
 assert.equal(f.native.requests.length, pending);
 assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', f.targetId).n, 0);
 f.c.store.run('UPDATE effect_operations SET target=? WHERE id=?', 'unrelated-branch', 'possible-branch-write');
 assert.ok((await f.c.prepareOwnerMerge(f.workId, f.targetId, f.branchOperationId)).ownerHandoff);
 f.native.pass();
});
