import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeOwnerHistory } from './native-owner-history.mjs';
import { nativeSourceSkip, prepareNativeSource, processAbsent, readJoinedOwner, sha } from './native-source-fixture.mjs';

for (const mode of ['healthy', 'eof']) test('actual shared-owner auxiliary ' + mode, {
    timeout: 35_000, skip: nativeSourceSkip,
}, async t => {
 const started = performance.now();
 const { root, world, source, candidate, guard, trace, guardControl, provenance, checkOriginal } = await prepareNativeSource(t, {
     mode, prefix: 'owned-aux-' + mode,
     protocolFile: new URL('./owned-runtime-auxiliary-protocol.mjs', import.meta.url),
 });
 const script=fileURLToPath(new URL(mode==='healthy'?'./claude-auxiliary-owned-child.mjs':'./owned-runtime-auxiliary-eof-child.mjs',import.meta.url)),scriptSha=sha(await fs.readFile(script));
 assert.ok(performance.now()-started<60000,'Selected setup budget60s');
 const setupMs=performance.now()-started,runStarted=performance.now();
 const child=spawn(process.execPath,['--import',guard,script,candidate,world],{cwd:source,env:{PATH:'/usr/bin:/bin',USER:'owned',LOGNAME:'owned',LANG:'C',SHELL:'/bin/sh',HOME:world},stdio:['ignore','pipe','pipe'],detached:true});let out='',err='',timedOut=false,overflow=false,bytes=0,escalation;
 const kill=signal=>{try{process.kill(-child.pid,signal);}catch{}};
 const terminate=()=>{kill('SIGTERM');escalation??=setTimeout(()=>kill('SIGKILL'),500);};
 const timer=setTimeout(()=>{timedOut=true;terminate();},25000);
 const capture=which=>chunk=>{bytes+=chunk.length;if(bytes>262144){overflow=true;terminate();return;}if(which==='out')out+=chunk;else err+=chunk;};child.stdout.on('data',capture('out'));child.stderr.on('data',capture('err'));
 let terminal,receipt,problem;const journals=[],failureCleanup=[];
 try{
  terminal=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});
  await fs.writeFile(path.join(root,'stdout.log'),out);await fs.writeFile(path.join(root,'stderr.log'),err);
  assert.equal(timedOut,false,err);assert.equal(overflow,false);assert.equal(terminal.code,0,err);assert.equal(terminal.signal,null);assert.equal(processAbsent(child.pid,true),true);
  receipt=JSON.parse(await fs.readFile(path.join(world,'receipt.json'),'utf8'));assert.equal(receipt.complete,true);assert.equal(receipt.cleanup,'joined');
  const loaded=JSON.parse(await fs.readFile(trace,'utf8'));assert.equal(loaded.attempts,0);
  for(const suffix of['/dist/pi/owned-runtime.js','/dist/pi/claude-runtime.js','/@anthropic-ai/claude-agent-sdk/sdk.mjs','/@gitjig/pi-claude-bridge-host/dist/index.js'])assert.ok(loaded.urls.some(url=>url.endsWith(suffix)),suffix);
  const ownerRoot=path.join(world,'state/runtime/native-owners/v1'),dirs=await nativeOwnerHistory(ownerRoot);
  for (const owner of dirs) {
   const journal = await readJoinedOwner(owner, provenance.substitute);
   assert.equal(journal.admission.purpose, 'summary');
   journals.push(journal);
  }
  const observations=(await fs.readFile(path.join(world,'host/fixture-observation.json'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));assert.equal(journals.length,observations.length);for(const item of observations){assert.equal(journals.filter(j=>j.birth.nativePid===item.pid).length,1);assert.ok(item.maxInputFrameBytes>0&&item.maxInputFrameBytes<=1024*1024);}
  if(mode==='healthy'){assert.equal(journals.length,receipt.actualNativeChildren);assert.ok(receipt.repeatedSameOwnerCompact);assert.ok(receipt.actualThirdRequestRefused);}
  else{assert.equal(journals.length,1);assert.equal(journals[0].settlement.exitCode,0);assert.equal(journals[0].settlement.signal,null);assert.equal(journals[0].admission.sessionId,receipt.owner);assert.ok(receipt.notifications.some(item=>/BRIDGE_HOST_SUMMARY_RESULT_INCOMPLETE/.test(item.message)));assert.equal(receipt.historyCompactionsAfter,receipt.historyCompactionsBefore);}
  await checkOriginal();
 }catch(error){problem=error;throw error;}finally{
  clearTimeout(timer);if(escalation)clearTimeout(escalation);if(!processAbsent(child.pid,true))kill('SIGKILL');
  // Guardian/native scopes are detached; reconcile only explicit owned records on failure.
  if(problem){
   const owners=path.join(world,'state/runtime/native-owners/v1');
   for(const nonce of await fs.readdir(owners).catch(()=>[])){
    const dir=path.join(owners,nonce);let a,b,physical;
    try{a=JSON.parse(await fs.readFile(path.join(dir,'admission.json'),'utf8'));b=JSON.parse(await fs.readFile(path.join(dir,'birth.json'),'utf8'));physical=JSON.parse(await fs.readFile(path.join(dir,'recovery.json'),'utf8'));}catch{}
    if(a?.hostPid!==child.pid||b?.nonce!==a.nonce)continue;
    if(physical?.outcome==='active-owner-scope-joined'){failureCleanup.push({nonce,status:'ALREADY_JOINED'});continue;}
    if(!processAbsent(b.nativePid,true))try{process.kill(-b.nativePid,'SIGKILL');}catch{}
    if(!processAbsent(a.guardianPid))try{process.kill(a.guardianPid,'SIGTERM');}catch{}
    const until=performance.now()+6000;while(performance.now()<until&&(!processAbsent(b.nativePid,true)||!processAbsent(a.guardianPid)))await new Promise(resolve=>setTimeout(resolve,20));
    failureCleanup.push({nonce,nativePid:b.nativePid,guardianPid:a.guardianPid,status:processAbsent(b.nativePid,true)&&processAbsent(a.guardianPid)?'ABSENT_AFTER_FAILED_TEST':'UNKNOWN'});
   }
  }
  const observation={mode,...provenance,scope:'source qualification, linked unchanged deps; not installed acceptance',setupMs,operationCleanupMs:performance.now()-runStarted,script,scriptSha,driverSha:sha(await fs.readFile(fileURLToPath(import.meta.url))),helperSha:sha(await fs.readFile(new URL('../normal-hosted/no-external.mjs',import.meta.url))),terminal,timedOut,overflow,guardControl,receipt,journals,failureCleanup,failure:problem?String(problem):null};await fs.writeFile(path.join(root,'observation.json'),JSON.stringify(observation,null,2),{mode:0o600});
 }
});
