import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeOwnerHistory } from '../pi/native-owner-history.mjs';
import { nativeSourceSkip, prepareNativeSource, processAbsent, readJoinedOwner, sha } from '../pi/native-source-fixture.mjs';

const mode = 'healthy';
for (const accountRoute of ['explicit-directory', 'default-home']) test('original app bridge generation summary and direct coexistence ' + accountRoute, {
    timeout: 60_000, skip: nativeSourceSkip,
}, async t => {
 const started = performance.now();
 const { root, world, source, candidate, executable, guard, trace, guardControl, provenance, checkOriginal } = await prepareNativeSource(t, {
     mode, prefix: 'app-native-' + mode, explicitExecutable: true,
     protocolFile: new URL('./bridge-native-protocol.mjs', import.meta.url),
 });
 const nativeAccountHome = accountRoute === 'default-home' ? path.join(world, 'native-home') : undefined;
 const accountDirectory = nativeAccountHome ? path.join(nativeAccountHome, '.claude') : path.join(world, 'native-account');
 const script=fileURLToPath(new URL('./bridge-native-worker.mjs',import.meta.url)),scriptSha=sha(await fs.readFile(script));
 assert.ok(performance.now()-started<15000,'Selected setup budget15s');
 for(const relative of['host','agent','agent/home','native-account','native-home','native-home/.claude','bootstrap-temp'])await fs.mkdir(path.join(world,relative),{recursive:true,mode:0o700});
 await fs.writeFile(path.join(world,'agent/claude-bridge.json'),JSON.stringify({askClaude:{enabled:false},provider:{strictMcpConfig:true,autoMemoryEnabled:false}}),{mode:0o600});
 const bootstrapSource=`import cp from'node:child_process';import{syncBuiltinESMExports}from'node:module';const deny=()=>{throw Error('BOOTSTRAP_NO_PRODUCER');};for(const key of['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=deny;syncBuiltinESMExports();const{openController}=await import(${JSON.stringify('file://'+candidate+'/dist/controller/index.js')});const c=await openController({installationHome:${JSON.stringify(path.join(world,'app'))}});for(const table of['works','runs','conversations','budgets','capacity_leases'])if(c.store.one('SELECT COUNT(*) AS n FROM '+table).n!==0)throw Error('BOOTSTRAP_NOT_EMPTY');await c.close();console.log(JSON.stringify({originalHomeCreated:true,modelCalls:0}));`;
 const bootstrapArgv=['--import',guard,'--input-type=module','-e',bootstrapSource],bootstrapEnv={PATH:'/usr/bin:/bin',USER:'owned',LOGNAME:'owned',LANG:'C',SHELL:'/bin/sh',HOME:path.join(world,'agent/home'),PI_CODING_AGENT_DIR:path.join(world,'agent'),CLAUDE_CONFIG_DIR:accountDirectory,TMPDIR:path.join(world,'bootstrap-temp')};
 const bootstrap=spawnSync(process.execPath,bootstrapArgv,{cwd:path.join(world,'host'),env:bootstrapEnv,timeout:5000,maxBuffer:65536});
 await fs.writeFile(path.join(root,'bootstrap.json'),JSON.stringify({argv:bootstrapArgv,env:bootstrapEnv,status:bootstrap.status,signal:bootstrap.signal,error:bootstrap.error?String(bootstrap.error):null,stdout:bootstrap.stdout?.toString(),stderr:bootstrap.stderr?.toString()},null,2));
 assert.equal(bootstrap.error,undefined);assert.equal(bootstrap.signal,null);assert.equal(bootstrap.status,0,bootstrap.stderr?.toString());await fs.rename(trace,path.join(root,'bootstrap-trace.json'));const bootstrapTrace=JSON.parse(await fs.readFile(path.join(root,'bootstrap-trace.json'),'utf8'));assert.equal(bootstrapTrace.attempts,0);assert.equal(JSON.parse(bootstrap.stdout.toString()).originalHomeCreated,true);assert.equal(await fs.realpath(path.join(world,'app/artifacts')),path.join(world,'app/artifacts'));
 assert.ok(performance.now()-started<15000,'Setup including original home bootstrap stays<=15s');
 const setupMs=performance.now()-started,runStarted=performance.now();
 const child=spawn(process.execPath,['--import',guard,script,candidate,world,executable,...(nativeAccountHome?[nativeAccountHome]:[])],{cwd:path.join(world,'host'),env:{PATH:'/usr/bin:/bin',USER:'owned',LOGNAME:'owned',LANG:'C',SHELL:'/bin/sh',HOME:path.join(world,'agent/home'),PI_CODING_AGENT_DIR:path.join(world,'agent'),CLAUDE_CONFIG_DIR:accountDirectory,TMPDIR:path.join(world,'app/artifacts')},stdio:['ignore','pipe','pipe'],detached:true});let out='',err='',timedOut=false,overflow=false,bytes=0,escalation;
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
  const ownerRoot=path.join(world,'app/state/runtime/native-owners/v1'),dirs=await nativeOwnerHistory(ownerRoot);
  for (const owner of dirs) {
   const journal = await readJoinedOwner(owner, provenance.substitute);
   assert.ok(['provider', 'summary'].includes(journal.admission.purpose));
   journals.push(journal);
  }
  const observations=(await fs.readFile(path.join(world,'host/fixture-observation.json'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));assert.equal(journals.length,observations.length);const bridgeOwners=new Set(receipt.nativeReady.filter(row=>row.provider==='claude-bridge').map(row=>row.piSessionId));assert.equal(bridgeOwners.size,1);for(const journal of journals)assert.ok(bridgeOwners.has(journal.admission.sessionId));for(const item of observations){assert.equal(item.cwd,path.join(world,'host'));assert.deepEqual(item.environment,{HOME:nativeAccountHome??path.join(world,'agent/home'),...(nativeAccountHome?{}:{CLAUDE_CONFIG_DIR:accountDirectory}),TMPDIR:path.join(world,'app/artifacts')});assert.equal(Object.hasOwn(item.environment,'PI_CODING_AGENT_DIR'),false);assert.equal(journals.filter(j=>j.birth.nativePid===item.pid).length,1);assert.ok(item.maxInputFrameBytes>0&&item.maxInputFrameBytes<=1024*1024);}
  if(mode==='healthy'){assert.equal(journals.length,5);assert.equal(journals.filter(j=>j.admission.purpose==='summary').length,2);assert.equal(journals.filter(j=>j.admission.purpose==='provider').length,3);assert.equal(receipt.directCoexistence,true);assert.equal(receipt.originalCompaction,true);}
  await checkOriginal();
 }catch(error){problem=error;throw error;}finally{
  clearTimeout(timer);if(escalation)clearTimeout(escalation);if(!processAbsent(child.pid,true))kill('SIGKILL');
  // Guardian/native scopes are detached; reconcile only explicit owned records on failure.
  if(problem){
   const failureDeadline=performance.now()+6000;
   const owners=path.join(world,'app/state/runtime/native-owners/v1');
   for(const nonce of await fs.readdir(owners).catch(()=>[])){
    const dir=path.join(owners,nonce);let a,b,physical;
    try{a=JSON.parse(await fs.readFile(path.join(dir,'admission.json'),'utf8'));b=JSON.parse(await fs.readFile(path.join(dir,'birth.json'),'utf8'));physical=JSON.parse(await fs.readFile(path.join(dir,'recovery.json'),'utf8'));}catch{}
    if(a?.hostPid!==child.pid||b?.nonce!==a.nonce)continue;
    if(physical?.outcome==='active-owner-scope-joined'){failureCleanup.push({nonce,status:'ALREADY_JOINED'});continue;}
    if(!processAbsent(b.nativePid,true))try{process.kill(-b.nativePid,'SIGKILL');}catch{}
    if(!processAbsent(a.guardianPid))try{process.kill(a.guardianPid,'SIGTERM');}catch{}
    while(performance.now()<failureDeadline&&(!processAbsent(b.nativePid,true)||!processAbsent(a.guardianPid)))await new Promise(resolve=>setTimeout(resolve,20));
    failureCleanup.push({nonce,nativePid:b.nativePid,guardianPid:a.guardianPid,status:processAbsent(b.nativePid,true)&&processAbsent(a.guardianPid)?'ABSENT_AFTER_FAILED_TEST':'UNKNOWN'});
   }
  }
  const observation={mode,accountRoute,...provenance,scope:'source qualification, linked unchanged deps; not installed acceptance',setupMs,operationCleanupMs:performance.now()-runStarted,script,scriptSha,driverSha:sha(await fs.readFile(fileURLToPath(import.meta.url))),wireSha:sha(await fs.readFile(new URL('../pi/provider-wire-fixture.mjs',import.meta.url))),terminal,timedOut,overflow,guardControl,receipt,journals,failureCleanup,failure:problem?String(problem):null};await fs.writeFile(path.join(root,'observation.json'),JSON.stringify(observation,null,2),{mode:0o600});
 }
});
