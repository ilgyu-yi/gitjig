import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {integrationWorld} from './integration-registry-fixture.mjs';

for(const {unexpectedRoot,nativeMarker} of [{unexpectedRoot:false},{unexpectedRoot:true},{unexpectedRoot:false,nativeMarker:true}])test(`native capacity cancellation preserves ${unexpectedRoot?'uncertain existing scope':nativeMarker?'contradictory native evidence':'affirmative nonallocation'} without a producer`,async t=>{
 const f=await integrationWorld(t),original=await f.prepare(),s=f.c.store;
 // Occupied-capacity premise only: no process or procedure standing is claimed
 // for the blockers. Actual nativeRun/acquire/cancel/cleanup are exercised.
 for(let i=0;i<2;i++){
  s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','block-run-'+i,original.workId,1,1,'RUNNING',f.root,'consumed','{}');
  s.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)','block-lease-'+i,original.workId,'block-run-'+i,1,i+1,'ADMITTED',JSON.stringify({admitted:true}));
 }
 let bodyCalls=0;
 try{
  const before=s.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",original.workId),abort=new AbortController();
  const pending=f.c.effects.nativeRun(original.operationId,'projection',abort.signal,async()=>{bodyCalls++;throw Error('Unadmitted body must never run');});
  // The owned tail is registered before the reservation microtask starts.
  assert.equal(f.c.effects.nativeTasks.size,1);await Promise.resolve();
  const run=s.one("SELECT * FROM runs WHERE json_extract(data,'$.operationId')=?",original.operationId),data=JSON.parse(run.data);
  assert.equal(run.phase,'WAITING_CAPACITY');
  if(unexpectedRoot)await fs.mkdir(data.clientRoot,{recursive:true,mode:0o700});
  if(nativeMarker)s.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...data,modelDispatchAttempted:true}),run.id);
  abort.abort(new Error('Owned cancellation before admission'));
  const uncertain = nativeMarker || unexpectedRoot;
  await assert.rejects(pending,uncertain ? /reservation remains protected/ : /before capacity admission/);
  const settled=s.one('SELECT * FROM runs WHERE id=?',run.id),value=JSON.parse(settled.data);
  assert.equal(bodyCalls,0);assert.equal(value.admission,'never-admitted');
  assert.equal(settled.reservation,uncertain?'reserved':'released');
  assert.equal(s.one('SELECT state FROM capacity_leases WHERE run=?',run.id).state,uncertain?'QUARANTINED':'CANCELLED');
  assert.deepEqual({...s.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",original.workId)},
      {consumed:before.consumed,reserved:before.reserved+(uncertain?1:0)});
  if(nativeMarker){assert.equal(settled.phase,'CAPACITY_HELD');assert.equal(value.modelDispatchAttempted,true);assert.equal(s.one('SELECT state FROM works WHERE id=?',original.workId).state,'UNKNOWN');}
  else if(unexpectedRoot){assert.equal(settled.phase,'CAPACITY_HELD');assert.equal((await fs.stat(data.clientRoot)).isDirectory(),true);assert.equal(s.one('SELECT state FROM works WHERE id=?',original.workId).state,'UNKNOWN');}
  else {assert.equal(settled.phase,'SETTLED');assert.equal(value.cleanup,'not-allocated');assert.notEqual(s.one('SELECT state FROM works WHERE id=?',original.workId).state,'UNKNOWN');await assert.rejects(fs.lstat(data.clientRoot),{code:'ENOENT'});assert.equal(s.one("SELECT COUNT(*) AS n FROM effect_receipts WHERE operation=? AND kind='factory-failure-cleanup'",original.operationId).n,0);}
 }finally{
  for(let i=0;i<2;i++){s.run('DELETE FROM capacity_leases WHERE id=?','block-lease-'+i);s.run('DELETE FROM runs WHERE id=?','block-run-'+i);}
 }
 f.pass();
});

test('reopening native queue cleanup keeps an unexplained client and refunds only the proven absent scope', async t => {
 const f=await integrationWorld(t),s=f.c.store;
 const cases=[];
 for (const [index,state] of ['QUEUED','SETTLING'].entries()) {
     const work=await f.prepare(),run='native-restart-'+index,lease='native-lease-'+index;
     const root=path.join(f.home,'effects',work.operationId,'client');
     const budget=s.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",work.workId);
     const op=JSON.parse(s.one('SELECT data FROM effect_operations WHERE id=?',work.operationId).data);
     s.run('UPDATE effect_operations SET data=? WHERE id=?',JSON.stringify({...op,clientRoot:root}),work.operationId);
     s.run("UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind='execution'",work.workId);
     s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,work.workId,1,1,'WAITING_CAPACITY',root,'reserved',
         JSON.stringify({kind:'native-effect',operationId:work.operationId,clientRoot:root,capacityId:lease,admission:'never-admitted'}));
     const sequence=s.one('SELECT COALESCE(MAX(sequence),0)+1 AS n FROM capacity_leases').n;
     s.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)',lease,work.workId,run,1,sequence,state,
         JSON.stringify({admitted:false,...(state==='SETTLING'?{nativeQueueCleanup:true}:{})}));
     if (index===1) await fs.mkdir(path.join(root,'runs'),{recursive:true,mode:0o700});
     cases.push({work,run,lease,budget,root});
 }
 await f.c.close();
 const reopened=await openController({installationHome:f.home,effectsProfile:{gitBinary:f.git}});
 try {
     for (const [index,{work,run,lease,budget,root}] of cases.entries()) {
         const db=reopened.store,held=index===1;
         assert.equal(db.one('SELECT reservation FROM runs WHERE id=?',run).reservation,held?'reserved':'released');
         assert.equal(db.one('SELECT state FROM capacity_leases WHERE id=?',lease).state,held?'QUARANTINED':'CANCELLED');
         assert.deepEqual({...db.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",work.workId)},
             {consumed:budget.consumed,reserved:budget.reserved+(held?1:0)});
         if (held) {
             assert.equal(db.one('SELECT phase FROM runs WHERE id=?',run).phase,'CAPACITY_HELD');
             assert.equal((await fs.stat(root)).isDirectory(),true);
         }
     }
 } finally { await reopened.close(); }
 f.pass();
});

test('shared native envelope preserves falsey business and cleanup failures after factual quarantine',async t=>{
 const f=await integrationWorld(t),original=await f.prepare(),s=f.c.store,before=s.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",original.workId);
 const factory=f.c.effects.client;
 // Controlled client failure only: this qualifies actual ledger/envelope
 // ownership, not Native process or software-procedure success.
 f.c.effects.client=async()=>({async close(){throw false;}});
 try{
  await assert.rejects(f.c.effects.nativeRun(original.operationId,'controlled-failure',undefined,async()=>{throw 0;}),error=>error instanceof AggregateError && error.errors.length===2 && error.errors[0]===0 && error.errors[1]===false);
 }finally{f.c.effects.client=factory;}
 const run=s.all("SELECT * FROM runs WHERE json_extract(data,'$.operationId')=? ORDER BY rowid",original.operationId).at(-1);
 assert.equal(run.phase,'UNKNOWN');assert.equal(run.reservation,'consumed');assert.equal(JSON.parse(run.data).cleanup,'quarantined');assert.equal(s.one('SELECT state FROM capacity_leases WHERE run=?',run.id).state,'QUARANTINED');
 assert.deepEqual({...s.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",original.workId)},{consumed:before.consumed+1,reserved:before.reserved});assert.equal(f.c.effects.nativeTasks.size,0);assert.equal(f.c.active.has(original.workId),false);f.pass();
});

test('two preparations for the same original work admit one driver', async t => {
    const f = await integrationWorld(t);
    const {workId,targetId,operationId} = await f.prepare();
    const {scripted} = await import('./effect-fixture.mjs');
    const model = scripted(() => assert.fail('No model is dispatched'));
    const request = {workId,targetId,operationId,model};
    let finish;
    const barrier = new Promise(resolve => { finish = resolve; });
    let admissions = 0;
    t.mock.method(f.c.effects,'prepareInner', async () => { admissions++; await barrier; return {operationId}; });
    const first = f.c.prepareIntegration(request);
    try {
        await assert.rejects(f.c.prepareIntegration(request), /preparation already active/);
        assert.equal(admissions,1);
    } finally { finish(); await first; }
    f.pass();
});

test('preparation binds the original candidate across capture order and refuses changed content on the final read', async t => {
    const f = await integrationWorld(t), operation = await f.prepare();
    const { freeze, effective, hash } = await import('../../dist/controller/change-files.js');
    const { scripted } = await import('./effect-fixture.mjs');
    const path = await import('node:path');
    const source = path.join(f.root, 'projection-source');
    await fs.mkdir(source);
    for (const name of ['README.md', 'a']) await fs.writeFile(path.join(source, name), name);
    const projection = await freeze(source, path.join(f.root, 'projection'), {});
    const manifest = { ...projection.manifest, files: [...projection.manifest.files].reverse() };
    const candidateDigest = hash(effective(manifest));
    assert.notEqual(candidateDigest, projection.digest);
    const effects = f.c.effects, store = f.c.store;
    const original = JSON.parse(store.one('SELECT data FROM effect_operations WHERE id=?', operation.operationId).data).evidence;
    const evidence = { ...original, candidateDigest };
    store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', evidence.versions.candidate, operation.workId,
        'candidate', null, source, candidateDigest, JSON.stringify({manifest}));
    // Supply a controlled reviewed candidate and a local projection. Exercise the
    // production preparation and final reread without dispatching a publication.
    const current = t.mock.method(f.c.changes, 'currentEvidence', async () => evidence);
    t.mock.method(effects, 'nativeRun', async () => ({ noChange: false, materialized: projection }));
    const validation = t.mock.method(effects, 'validate', () => {});
    const adopt = t.mock.method(f.c.changes, 'adoptDerivedCandidate', () => assert.fail('Equal contents must retain the original candidate'));
    const request = { ...operation, model: scripted(() => assert.fail('No model dispatch')) };
    const first = await f.c.prepareIntegration(request);
    assert.equal(first.phase, 'RESERVED', JSON.stringify(first.blocked));
    assert.equal(validation.mock.callCount(), 1);
    assert.equal(adopt.mock.callCount(), 0);
    await fs.writeFile(path.join(source, 'a'), 'updated');
    const updated = await freeze(source, path.join(f.root, 'updated'), {});
    store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', 'new-candidate', operation.workId, 'candidate',
        evidence.versions.candidate, source, updated.digest, JSON.stringify({manifest:updated.manifest}));
    current.mock.mockImplementationOnce(async () => evidence);
    current.mock.mockImplementation(async () => ({ ...evidence, versions: { ...evidence.versions, candidate: 'new-candidate' }, candidateDigest:updated.digest }));
    const second = await f.c.prepareIntegration(request);
    assert.equal(second.phase, 'REFUSED');
    assert.match(second.blocked.join(' '), /repaired candidate/);
    assert.equal(validation.mock.callCount(), 1);
    assert.equal(adopt.mock.callCount(), 0);
    f.pass();
});
