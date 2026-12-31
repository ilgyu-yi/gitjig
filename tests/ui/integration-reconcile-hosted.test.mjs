import {readCommand as readRepositoryCommand,waitForStep} from './integration-command-fixture.mjs';
const readCommand=(f,choices,inputs=[],extra={})=>readRepositoryCommand(f,choices,inputs,{acceptReviewPages:true,...extra});
import '../normal-hosted/no-external.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {hostedReadWorld} from './integration-hosted-read-fixture.mjs';
import {snapshot} from '../controller/integration-registry-fixture.mjs';
import {openController} from '../../dist/controller/index.js';
test('an owner observation after restart can use its own credential without enabling hosted agent requests',async t=>{
    const f=await hostedReadWorld(t),conversation=f.c.createConversation().conversationId;
    await f.c.close();
    const c=await openController({installationHome:f.home,effectsProfile:{gitBinary:f.git}});
    c.effects.openNormalHosted=f.c.effects.openNormalHosted;
    const choices=['Retained integrations','github-existing-ref','Reconcile original integration','Reconcile original receiver','Back without action','Back','Close'];
    const read=readCommand({...f,c,conversation},choices,[f.credential]);
    try{
        assert.equal(c.effects.hostedSession,undefined);
        await read.run();
        assert.equal(c.inspectEffect(f.op.operationId).phase,'CONFIRMED');
        assert.equal(c.effects.hostedSession,undefined);
        assert.ok(f.native.requests.every(request=>!request.path.includes('receive-pack')));
        f.pass();
    }finally{
        await read.ui.close();
        await c.close();
    }
});
for(const isolated of [false,true])test('actual hosted read observes exact receiver without send; original quarantine='+isolated,{timeout:15000},async t=>{
 const f=await hostedReadWorld(t),original=isolated?f.quarantine():undefined,context=f.c.inspectIntegrationReconciliation(f.op.operationId),opBefore=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',f.op.operationId),workBefore=f.c.store.one('SELECT * FROM works WHERE id=?',f.op.workId),grantBefore=f.c.store.all('SELECT * FROM effect_delegations ORDER BY rowid'),native=f.native.requests.length,rest=f.rest.requests.length;
 assert.equal(context.holds.length,0);assert.equal(context.mode,isolated?'isolated-hosted-observation':'original-read');const result=await f.c.reconcileRetainedIntegration({operationId:f.op.operationId,expectedContext:context.fingerprint});assert.equal(result.phase,isolated?'UNKNOWN':'CONFIRMED');assert.equal(result.transportOutcome,'uncertain');assert.equal(result.observedOutcome,'contains-integration');assert.equal(f.c.store.one('SELECT * FROM works WHERE id=?',f.op.workId).state,workBefore.state);assert.deepEqual(f.c.store.all('SELECT * FROM effect_delegations ORDER BY rowid'),grantBefore);assert.ok(f.rest.requests.length>rest);assert.ok(f.rest.requests.slice(rest).every(row=>row.method==='GET'));assert.ok(f.native.requests.length>native);assert.ok(f.native.requests.slice(native).every(row=>!row.path.includes('receive-pack')));assert.equal(String(await f.native.command(['rev-parse','refs/heads/main'])).trim(),f.native.B);
 const now=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',f.op.operationId);for(const field of ['work','target','grant_id'])assert.equal(now[field],opBefore[field]);for(const field of ['evidence','expectedBase','integrationCommit','clientRoot'])assert.deepEqual(JSON.parse(now.data)[field],JSON.parse(opBefore.data)[field]);const run=f.c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',f.op.workId).at(-1),data=JSON.parse(run.data);assert.equal(run.phase,'SETTLED');assert.equal(run.reservation,'consumed');assert.equal(data.retainedIntegrationRead,true);assert.equal(data.cleanup,'removed');assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.op.workId).consumed,context.execution.consumed+1);
 if(original){assert.equal(f.c.store.one('SELECT phase FROM runs WHERE id=?',original.run).phase,'UNKNOWN');assert.equal(f.c.store.one('SELECT state FROM capacity_leases WHERE id=?',original.lease).state,'QUARANTINED');assert.equal(data.originalRunId,original.run);assert.notEqual(run.staging,original.root);}f.pass();
});
test('hosted identity mismatch consumes original attempt and cannot confirm/send',async t=>{const f=await hostedReadWorld(t);f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.expectedUserId',8) WHERE id=?",f.op.targetId);const context=f.c.inspectIntegrationReconciliation(f.op.operationId),native=f.native.requests.length;await assert.rejects(f.c.reconcileRetainedIntegration({operationId:f.op.operationId,expectedContext:context.fingerprint}),/identity differs/);assert.equal(f.c.inspectEffect(f.op.operationId).phase,'UNKNOWN');assert.equal(f.native.requests.length,native);assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.op.workId).consumed,context.execution.consumed+1);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM runs WHERE reservation='reserved'").n,0);f.pass();});
test('duplicate same-run quarantine allocations remain held before isolated reads',async t=>{const f=await hostedReadWorld(t),old=f.quarantine(),sequence=f.c.store.one('SELECT COALESCE(MAX(sequence),0)+1 n FROM capacity_leases').n;f.c.store.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)','duplicate-original-capacity',f.op.workId,old.run,1,sequence,'QUARANTINED','{}');const context=f.c.inspectIntegrationReconciliation(f.op.operationId),before=snapshot(f.c),native=f.native.requests.length,rest=f.rest.requests.length;assert.ok(context.holds.length);await assert.rejects(f.c.reconcileRetainedIntegration({operationId:f.op.operationId,expectedContext:context.fingerprint}),/Recover original work/);assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,native);assert.equal(f.rest.requests.length,rest);f.pass();});
test('captured hosted credential cannot be replaced during executable validation',async t=>{const f=await hostedReadWorld(t),trusted=f.c.effects.trustedProfile.bind(f.c.effects);let enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise(resolve=>release=resolve);f.c.effects.trustedProfile=async profile=>{const result=await trusted(profile);enter();await held;return result;};const context=f.c.inspectIntegrationReconciliation(f.op.operationId),before=snapshot(f.c),native=f.native.requests.length,task=f.c.reconcileRetainedIntegration({operationId:f.op.operationId,expectedContext:context.fingerprint});await waitForStep(task, entered);f.configure({token:f.native.token});release();await assert.rejects(task,/session changed/);assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,native);f.pass();});

test('controller close joins the accepted hosted read before releasing its original ledger',{timeout:15000},async t=>{
 const f=await hostedReadWorld(t),context=f.c.inspectIntegrationReconciliation(f.op.operationId),held=f.rest.holdRead(),task=f.c.reconcileRetainedIntegration({operationId:f.op.operationId,expectedContext:context.fingerprint});await waitForStep(task, held.entered);try{await f.c.close();}finally{held.release();}await Promise.allSettled([task]);const {DatabaseSync}=await import('node:sqlite'),path=await import('node:path'),db=new DatabaseSync(path.join(f.home,'state/controller.sqlite'),{readOnly:true});try{const run=db.prepare('SELECT * FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1').get(f.op.workId);assert.equal(run.phase,'SETTLED');assert.equal(JSON.parse(run.data).cleanup,'removed');assert.equal(run.reservation,'consumed');assert.equal(db.prepare('SELECT state FROM works WHERE id=?').get(f.op.workId).state,'ACTIVE');assert.equal(db.prepare("SELECT COUNT(*) n FROM runs WHERE reservation='reserved'").get().n,0);assert.equal(db.prepare('SELECT phase FROM effect_operations WHERE id=?').get(f.op.operationId).phase,'UNKNOWN');assert.equal(f.native.requests.filter(row=>row.path.includes('receive-pack')).length,0);}finally{db.close();}f.pass();
});

test('hosted browser credential cancellation is pure; separate explicit original read uses its private credential',async t=>{
 const f=await hostedReadWorld(t);f.conversation=f.c.createConversation().conversationId;const choices=['Retained integrations','github-existing-ref','Reconcile original integration','Reconcile original receiver','Back without action','Back','Close'],before=snapshot(f.c),requests=f.rest.requests.length,native=f.native.requests.length,cancel=readCommand(f,[...choices]);await cancel.run();await cancel.ui.close();assert.equal(snapshot(f.c),before);assert.equal(f.rest.requests.length,requests);assert.equal(f.native.requests.length,native);const accepted=readCommand(f,[...choices],[f.credential]);await accepted.run();await accepted.ui.close();assert.equal(f.c.inspectEffect(f.op.operationId).phase,'CONFIRMED');assert.doesNotMatch(JSON.stringify(accepted.shown),new RegExp(f.native.token));assert.ok(f.rest.requests.slice(requests).every(row=>row.method==='GET'));assert.ok(f.native.requests.slice(native).every(row=>!row.path.includes('receive-pack')));f.pass();
});

for(const isolated of [false,true])test('aborting a held hosted read preserves the original observation and quarantine · '+isolated,{timeout:15000},async t=>{
 const f=await hostedReadWorld(t),original=isolated?f.quarantine():undefined,id=f.op.operationId;
 const context=f.c.inspectIntegrationReconciliation(id),signal=new AbortController(),held=f.rest.holdRead();
 const operation=()=>f.c.store.one('SELECT * FROM effect_operations WHERE id=?',id);
 const receipts=()=>f.c.store.all('SELECT * FROM effect_receipts WHERE operation=? ORDER BY rowid',id);
 const before=operation(),prior=receipts(),native=f.native.requests.length;
 const pending=f.c.reconcileRetainedIntegration({operationId:id,expectedContext:context.fingerprint,signal:signal.signal});
 try {
  await waitForStep(pending, held.entered);signal.abort();
  await assert.rejects(pending,error=>error===signal.signal.reason);
 } finally {held.release();}
 assert.deepEqual(operation(),before);assert.deepEqual(receipts(),prior);
 assert.equal(f.native.requests.length,native);
 const current=f.c.inspectIntegrationReconciliation(id);
 assert.equal(current.execution.consumed,context.execution.consumed+1);assert.equal(current.execution.reserved,0);
 assert.equal(current.mode,context.mode);assert.equal(current.originalQuarantinedRun,original?.run??null);
 assert.equal(current.originalQuarantinedCapacity,original?.lease??null);
 f.pass();
});
