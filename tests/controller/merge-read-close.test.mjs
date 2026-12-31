import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {subject,prepareHistoricalMerge} from './merge-controller-fixture.mjs';

test('closing an admitted read-only merge reconciliation joins HTTP without cancelling original work',{timeout:15000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let hold=false;
 const f=await subject(t,{dropAcceptance:true,intercept:async({req})=>{if(hold&&req.url==='/repos/owner/repo/pulls/12'){hold=false;entered.resolve();await release.promise;}return false;}});f.grant();const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);await prepareHistoricalMerge(f,prepared,{received:false});const unknown=f.c.inspectMerge(prepared.operationId);assert.equal(unknown.phase,'UNKNOWN');const commit=await f.native.head(),work=f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),sources=f.c.store.all('SELECT * FROM sources ORDER BY rowid');
 hold=true;const pending=f.c.reconcileMerge(prepared.operationId,commit);void pending.catch(()=>{});await entered.promise;
 const closing=f.c.close();release.resolve();await assert.rejects(pending);await closing;
 const db=new DatabaseSync(f.home+'/state/controller.sqlite',{readOnly:true});try{assert.equal(JSON.stringify(db.prepare('SELECT * FROM works WHERE id=?').get(f.workId)),JSON.stringify(work));assert.equal(JSON.stringify(db.prepare('SELECT * FROM sources ORDER BY rowid').all()),JSON.stringify(sources));assert.equal(db.prepare('SELECT phase FROM effect_operations WHERE id=?').get(prepared.operationId).phase,'UNKNOWN');assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs WHERE reservation='reserved'").get().n,0);}finally{db.close();}assert.equal(f.native.puts(),0);f.native.pass();
});

test('a cancelled outcome read returns its original reason without storing caller text', {timeout:15000}, async t => {
 const entered = Promise.withResolvers(), closed = Promise.withResolvers();
 let stall = false;
 const f = await subject(t, {intercept({req}) {
  if (!stall || req.url !== '/repos/owner/repo/pulls/12') return false;
  req.socket.once('close', closed.resolve);
  entered.resolve();
  return true;
 }});
 f.grant();
 const {operationId} = await f.c.prepareOwnerMerge(f.workId, f.targetId, f.branchOperationId);
 const original = () => f.c.store.one('SELECT * FROM effect_operations WHERE id=?', operationId);
 const before = original(), owner = new AbortController(), reason = Error('private cancellation detail');
 stall = true;
 const pending = f.c.reconcileMerge(operationId, undefined, owner.signal);
 const rejected = assert.rejects(pending, error => error === reason);
 await entered.promise;
 owner.abort(reason);
 await rejected;
 await closed.promise;
 assert.deepEqual(original(), before);
 await f.c.close();
 const db = new DatabaseSync(f.home+'/state/controller.sqlite',{readOnly:true});
 try {
  const runs = db.prepare("SELECT data, phase, reservation FROM runs WHERE json_extract(data,'$.operationId')=? AND json_extract(data,'$.phase')='reconcile'").all(operationId);
  assert.equal(runs.length,1);
  assert.equal(runs[0].phase,'SETTLED');
  assert.equal(runs[0].reservation,'consumed');
  const data = JSON.parse(runs[0].data);
  assert.equal(data.readPhase,'unavailable');
  assert.doesNotMatch(JSON.stringify(runs), /private cancellation detail/);
  assert.match(data.readDiagnostic,/cancelled/i);
 } finally {db.close();}
 assert.equal(f.native.puts(),0);
 f.native.pass();
});

test('invalid-phase merge read refuses before allowance, run or original mutation',async t=>{
 const f=await subject(t);f.grant();const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);f.c.store.run("UPDATE effect_operations SET data=json_remove(data,'$.handoffMode') WHERE id=?",prepared.operationId);const tables=['works','sources','effect_operations','effect_delegations','effect_receipts','runs','budgets'],snapshot=()=>JSON.stringify(tables.map(table=>f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid'))),before=snapshot(),requests=f.native.requests.length;await assert.rejects(f.c.reconcileMerge(prepared.operationId),/handoff or native outcome/);assert.equal(snapshot(),before);assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);f.native.pass();
});

test('known-full original receipt history refuses read before spending or a native request',async t=>{
 const f=await subject(t,{dropAcceptance:true});f.grant();const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);await prepareHistoricalMerge(f,prepared,{received:!f.native.options.dropAcceptance});const existing=f.c.store.one('SELECT COUNT(*) AS n FROM effect_receipts WHERE operation=?',prepared.operationId).n;
 // Controlled historical receipt capacity, not additional successful observations.
 for(let i=existing;i<256;i++)f.c.store.run('INSERT INTO effect_receipts VALUES(?,?,?,?)','controlled-read-history-'+i,prepared.operationId,'controlled-history','{}');
 const tables=['effect_operations','effect_receipts','runs','budgets'],before=JSON.stringify(tables.map(table=>f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid'))),requests=f.native.requests.length;await assert.rejects(f.c.reconcileMerge(prepared.operationId),/receipt capacity/);assert.equal(JSON.stringify(tables.map(table=>f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid'))),before);assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);f.native.pass();
});

test('historical causal native response reopens and confirms by GET without send replay', async t => {
 const {openController}=await import('../../dist/controller/index.js');
 const {configureOwnedMergeFixture}=await import('../../.qualification/controller-testing.js');
 const f=await subject(t);f.grant();
 const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId), saved=await prepareHistoricalMerge(f,prepared);
 const before=f.c.store.one('SELECT * FROM effect_receipts WHERE id=?',saved.receiptId);
 await f.c.close();
 const c=await openController({installationHome:f.home});t.after(()=>c.close());
 configureOwnedMergeFixture(c,{token:'owned-native-merge-only',origin:f.native.origin});
 const result=await c.reconcileMerge(prepared.operationId);
 assert.equal(result.phase,'CONFIRMED');assert.equal(result.transportOutcome,'native-success');assert.equal(result.mergedCommit,saved.commit);
 assert.deepEqual(c.store.one('SELECT * FROM effect_receipts WHERE id=?',saved.receiptId),before);
 assert.equal(f.native.puts(),0);
 await c.close();f.native.pass();
});

for(const invalid of ['duplicate-send','foreign-route','missing-receipt','marker','stored-commit','explicit-commit','parsed-causality'])test('contradictory '+invalid+' refuses native read before run, spend or observation',async t=>{
 const f=await subject(t);f.grant();const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);await prepareHistoricalMerge(f,prepared,{received:!f.native.options.dropAcceptance});const receipt=f.c.store.one("SELECT * FROM effect_receipts WHERE operation=? AND kind='merge-send'",prepared.operationId),data=JSON.parse(receipt.data);
 if(invalid==='duplicate-send')f.c.store.run('INSERT INTO effect_receipts VALUES(?,?,?,?)','duplicate-causal-send',prepared.operationId,'merge-send',receipt.data);
 if(invalid==='foreign-route'){data.receipts.find(row=>row.method==='PUT').route='/repos/foreign/repo/pulls/12/merge';f.c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(data),receipt.id);}
 if(invalid==='missing-receipt')f.c.store.run("UPDATE effect_receipts SET kind='controlled-unavailable-send' WHERE id=?",receipt.id);
 if(invalid==='marker')f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.transportOutcome','not-started') WHERE id=?",prepared.operationId);
 if(invalid==='stored-commit')f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.mergedCommit',?) WHERE id=?",'b'.repeat(40),prepared.operationId);
 if(invalid==='parsed-causality'){data.result.causality='resource-match';f.c.store.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify(data),receipt.id);}
 const tables=['works','effect_operations','effect_receipts','runs','budgets'],snapshot=()=>JSON.stringify(tables.map(table=>f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid'))),before=snapshot(),requests=f.native.requests.length;
 await assert.rejects(f.c.reconcileMerge(prepared.operationId,invalid==='explicit-commit'?'b'.repeat(40):undefined));assert.equal(snapshot(),before);assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);f.native.pass();
});

test('actual death during owner GET settles its read run without cancelling the historical original',{timeout:15000},async t=>{
 const {spawn}=await import('node:child_process'),{once}=await import('node:events'),{openController}=await import('../../dist/controller/index.js'),{configureOwnedMergeFixture}=await import('../../.qualification/controller-testing.js');
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let hold=false;const f=await subject(t,{dropAcceptance:true,intercept:async({req})=>{if(hold&&req.url==='/repos/owner/repo/pulls/12'){hold=false;entered.resolve();await release.promise;}return false;}});f.grant();const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);await prepareHistoricalMerge(f,prepared,{received:!f.native.options.dropAcceptance});const work=f.c.store.one('SELECT * FROM works WHERE id=?',f.workId),operation=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',prepared.operationId),grant=f.c.store.one('SELECT * FROM effect_delegations WHERE id=?',operation.grant_id),sources=f.c.store.all('SELECT * FROM sources ORDER BY rowid'),spent=f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.workId).consumed;await f.c.close();
 hold=true;const imports=process.env.TEST_MERGE_READ_TRACE?['--import',process.env.TEST_MERGE_READ_TRACE]:[],child=spawn(process.execPath,[...imports,new URL('./merge-read-crash-worker.mjs',import.meta.url).pathname],{env:{PATH:'/usr/bin:/bin',HOME:f.native.root,TMPDIR:f.native.root,NODE_OPTIONS:'',NODE_PATH:'',TEST_MERGE_READ_HOME:f.home,TEST_MERGE_READ_ORIGIN:f.native.origin,TEST_MERGE_READ_OPERATION:prepared.operationId},stdio:['ignore','pipe','pipe']}),completed=once(child,'close');let errors='';child.stderr.on('data',part=>{errors+=part;});let timer;
 try{await Promise.race([entered.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Owned read did not reach native GET '+errors)),10000);}),completed.then(()=>{throw Error('Owned read exited before native GET '+errors);})]);clearTimeout(timer);child.kill('SIGKILL');const[code,signal]=await completed;assert.equal(code,null);assert.equal(signal,'SIGKILL');}finally{clearTimeout(timer);release.resolve();if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await completed;}}
 const c=await openController({installationHome:f.home});t.after(()=>c.close());assert.deepEqual(c.store.one('SELECT * FROM works WHERE id=?',f.workId),work);assert.deepEqual(c.store.one('SELECT * FROM effect_operations WHERE id=?',prepared.operationId),operation);assert.deepEqual(c.store.one('SELECT * FROM effect_delegations WHERE id=?',operation.grant_id),grant);assert.deepEqual(c.store.all('SELECT * FROM sources ORDER BY rowid'),sources);assert.equal(c.store.one("SELECT COUNT(*) AS n FROM runs WHERE reservation='reserved'").n,0);const interrupted=c.store.all("SELECT * FROM runs WHERE phase='INTERRUPTED'").find(row=>JSON.parse(row.data).phase==='reconcile');assert.ok(interrupted);assert.equal(JSON.parse(interrupted.data).readPhase,'interrupted');assert.equal(c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.workId).consumed,spent+1);
 configureOwnedMergeFixture(c,{token:'owned-native-merge-only',origin:f.native.origin});const context=c.inspectMergeReconciliation(prepared.operationId);assert.equal(context.eligible,true,JSON.stringify(context.holds));const result=await c.reconcileOwnerMerge({operationId:prepared.operationId,expectedContext:context.fingerprint},()=>{});assert.equal(result.phase,'UNKNOWN');assert.equal(f.native.puts(),0);f.native.pass();
});
