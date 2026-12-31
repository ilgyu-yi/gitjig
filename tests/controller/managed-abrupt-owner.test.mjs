import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fork,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {openController} from '../../dist/controller/index.js';
import {subject} from './hosted-core-fixture.mjs';
import {scripted} from './effect-fixture.mjs';
import {disposableRuntimeRoute} from '../runtime/profile.mjs';
const execute=promisify(execFile);
async function until(read,timeout=40000){const end=Date.now()+timeout;while(true){const value=await read();if(value)return value;if(Date.now()>end)throw Error('Durable abrupt SDK write barrier unavailable');await new Promise(resolve=>setTimeout(resolve,20));}}
// Actual SDK/write/restricted runtime and SIGKILL. In-process scripted provider,
// no HTTP/provider judgment claim. Installed HTTP/entry qualification is separate.
test('actual abrupt owner write preserves original through unavailable-runtime quarantine, exact cleanup and explicit same-work recovery',{timeout:110000},async t=>{
 const runtime = await disposableRuntimeRoute(t);
 const f=await subject({retainSuccess:true,native:{fixtureRoot:process.env.GITJIG_RUNTIME_FIXTURE_ROOT}}),home=path.join(f.native.root,'home'),controller={installationHome:home,runtimeProfile:{...f.c.options.runtimeProfile,dockerConfigDirectory:runtime.directory},effectsProfile:{gitBinary:'/opt/homebrew/bin/git'}},source=await fs.readFile(path.join(f.source,'consumer.cjs'));let worker,c,workerExit,passed=false;
 const read=fn=>{const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});try{return fn(db);}finally{db.close();}};
 try{
  await f.c.close();const messages=[],errors=[];worker=fork(path.resolve('tests/controller/managed-abrupt-owner-worker.mjs'),[],{stdio:['ignore','ignore','pipe','ipc']});worker.on('message',message=>messages.push(message));worker.stderr.on('data',bytes=>errors.push(String(bytes)));const exited=workerExit=new Promise(resolve=>worker.once('exit',(code,signal)=>resolve({code,signal})));worker.send({controller,root:f.native.root});await until(()=>messages.some(message=>['write-held','error','unexpected-return'].includes(message.phase)));assert.equal(messages.find(message=>message.phase==='error'),undefined,errors.join('')+JSON.stringify(messages));const held=messages.find(message=>message.phase==='write-held');assert.ok(held,JSON.stringify(messages));
  const launch=read(db=>db.prepare("SELECT * FROM role_launches WHERE work=? AND role='implementer' ORDER BY rowid DESC LIMIT 1").get(held.workId)),run=read(db=>db.prepare('SELECT * FROM runs WHERE id=?').get(launch.run)),data=JSON.parse(run.data),history=await fs.readFile(data.historyRef),partial=await fs.readFile(path.join(run.staging,'consumer.cjs'),'utf8'),tool=JSON.parse(await fs.readFile(path.join(f.native.root,'held-native-write.json'),'utf8'));assert.match(partial,/exports=3/);assert.equal(tool.writeCalls.length,1);assert.equal(tool.writeCalls[0].arguments.path,'consumer.cjs');assert.equal(tool.writeCalls[0].arguments.content,partial);assert.ok(tool.toolResults.some(row=>row.toolCallId===tool.writeCalls[0].id&&row.isError===false));for(const call of tool.writeCalls)assert.ok(history.includes(Buffer.from(call.id)));assert.ok(history.includes(Buffer.from('Successfully wrote')));assert.equal(run.reservation,'reserved');
  assert.equal(data.runtimeProfile.dockerConfigDirectory,runtime.directory);
  const journal=await until(async()=>{for(const file of await fs.readdir(path.join(home,'state/runtime'))){if(!file.endsWith('.json'))continue;const name=path.join(home,'state/runtime',file),value=JSON.parse(await fs.readFile(name,'utf8'));if(value.runId===run.id&&value.workId===held.workId&&value.id)return {name,value};}return null;}),route=['--config',runtime.original,'--context',controller.runtimeProfile.dockerContext],container=JSON.parse((await execute(controller.runtimeProfile.dockerBinary,[...route,'inspect',journal.value.id])).stdout)[0];assert.equal(container.Config.Labels['gitjig.scope'],journal.value.nonce);assert.equal(container.Config.Labels['gitjig.run'],run.id);assert.equal(container.Config.Labels['gitjig.work'],held.workId);assert.equal(container.State.Running,true);
  worker.kill('SIGKILL');assert.deepEqual(await exited,{code:null,signal:'SIGKILL'});assert.throws(()=>process.kill(worker.pid,0),{code:'ESRCH'});
  const budget=()=>c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',held.workId);
  const firstBudget=await runtime.whileUnavailable(async()=>{
   c=await openController({installationHome:home});
   try {
    const quarantined=c.inspectWork(held.workId),original=c.store.one('SELECT * FROM runs WHERE id=?',run.id);
    assert.equal(quarantined.state,'UNKNOWN');
    assert.equal(JSON.parse(original.data).cleanup,'quarantined-runtime-unavailable');
    assert.equal(original.reservation,'consumed');
    assert.equal(await fs.readFile(path.join(run.staging,'consumer.cjs'),'utf8'),partial);
    assert.deepEqual(await fs.readFile(data.historyRef),history);
    assert.equal(JSON.parse((await execute(controller.runtimeProfile.dockerBinary,[...route,'inspect',journal.value.id])).stdout)[0].State.Running,true);
    return budget();
   } finally {await c.close();}
  });
  c=await openController(controller);assert.deepEqual(budget(),firstBudget);assert.equal(JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?',run.id).data).cleanup,'removed');assert.equal(JSON.parse(await fs.readFile(journal.name,'utf8')).state,'removed');assert.equal(c.store.one('SELECT reservation FROM runs WHERE id=?',run.id).reservation,'consumed');assert.deepEqual(await fs.readFile(data.historyRef),history);let resumeCancelled=false;const conversation=c.createConversation({projectId:'P'}).conversationId,resume=()=>{const view=c.inspectConversation(conversation),choice=c.getConversationModelChoice(conversation),state=c.inspectWork(held.workId);return c.resumeConversationChange({conversationId:conversation,expectedGeneration:view.generation,expectedModelRevision:choice.revision,workId:held.workId,expectedEpoch:state.epoch,resumeCancelled,maximumSteps:24,model:scripted()});};
  let epochHold=null;if(process.env.GITJIG_ABRUPT_EPOCH_DRIFT==='1'){
   // Native history is consumed through an opened file descriptor. Pause
   // there, and fail immediately if recovery finishes without reading it.
   const open = fs.open, entered = Promise.withResolvers(), release = Promise.withResolvers();
   const beforeRoles = c.store.one('SELECT COUNT(*) AS n FROM role_launches WHERE work=?', held.workId).n;
   let pending, paused = false;
   fs.open = async function(file, ...args) {
    if (!paused && file === data.historyRef) { paused = true; entered.resolve(); await release.promise; }
    return open.call(this, file, ...args);
   };
   try {
    pending = resume();
    await Promise.race([entered.promise, pending.then(() => assert.fail('Recovery bypassed original history'))]);
    await c.cancelWork({workId:held.workId});
    release.resolve();
    epochHold = await pending;
   } finally {
    release.resolve();
    fs.open = open;
    if (pending) await pending.catch(() => {});
   }
   assert.equal(epochHold.reviewReady,false);
   assert.equal(c.inspectWork(held.workId).state,'CANCELLED');
   assert.deepEqual(budget(),firstBudget);
   assert.equal(c.store.one('SELECT COUNT(*) AS n FROM role_launches WHERE work=?',held.workId).n,beforeRoles);
   assert.ok(c.changes.pending(held.workId).some(row=>row.kind==='interrupted-producer'));
   resumeCancelled=true;
  }
  let historyHold=null;if(process.env.GITJIG_ABRUPT_HISTORY_MISSING!=='0'){const missing=path.join(f.native.root,'temporarily-missing-producer-history.jsonl'),launches=c.store.one('SELECT COUNT(*) AS n FROM role_launches WHERE work=?',held.workId).n;await fs.rename(data.historyRef,missing);try{historyHold=await resume();}finally{await fs.rename(missing,data.historyRef);}assert.equal(historyHold.reviewReady,false);assert.ok(historyHold.blocked.some(reason=>reason.includes('Required interrupted native history missing/empty')),JSON.stringify(historyHold.blocked));assert.deepEqual(budget(),firstBudget);assert.equal(c.store.one('SELECT COUNT(*) AS n FROM role_launches WHERE work=?',held.workId).n,launches);assert.deepEqual(await fs.readFile(data.historyRef),history);}
  const resumed=await resume();assert.equal(resumed.reviewReady,true,JSON.stringify(resumed.blocked));assert.equal(resumed.workId,held.workId);const evidence=await c.changes.currentEvidence(held.workId);c.changes.assertCurrentEvidence(evidence);assert.deepEqual(await fs.readFile(path.join(f.source,'consumer.cjs')),source);assert.equal(c.store.one('SELECT COUNT(*) AS n FROM budgets WHERE reserved!=0').n,0);assert.equal(c.store.one("SELECT COUNT(*) AS n FROM runs WHERE reservation='reserved'").n,0);assert.equal(c.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state IN ('QUEUED','ACTIVE')").n,0);
  await fs.writeFile(path.join(f.native.root,'abrupt-owner-outcome.json'),JSON.stringify({scope:'Actual in-process scripted SDK/runtime write and SIGKILL; no HTTP/provider or live-host claim',home,workId:held.workId,producer:launch.id,run:run.id,history:data.historyRef,journal:journal.name,container:journal.value.id,firstBudget,historyHold,epochHold,finalBudget:budget(),evidence,producerAfter:c.store.one('SELECT * FROM role_launches WHERE id=?',launch.id),change:c.inspectChange(held.workId),messages},null,2),{mode:0o600});t.diagnostic('Retained actual abrupt owner world: '+f.native.root);passed=true;f.pass();
 }finally{if(worker?.exitCode===null&&worker?.signalCode===null)worker.kill('SIGKILL');if(workerExit)await workerExit;await c?.close();if(!passed&&worker){const cleanup=await openController(controller);await cleanup.close();}await f.close();}
});
