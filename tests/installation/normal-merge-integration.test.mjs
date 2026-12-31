import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {managedFixtureInputs,assertCurrentBuild} from './managed-installed-fixture.mjs';
import {installedQualification} from './qualification-sidecar.mjs';
const execute=promisify(execFile),sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('fresh bound installation runs actual original procedures, hosted publication and separately authorized maintainer handoff',{timeout:180000},async t=>{
 const inputs=await managedFixtureInputs(),root=await fs.realpath(await fs.mkdtemp(path.join(inputs.shared,'installed-pr-merge-'))),home=path.join(root,'application'),harness=path.join(root,'harness');await fs.mkdir(harness,{mode:0o700});await fs.mkdir(path.join(harness,'.runtime-fixtures'),{mode:0o700});t.diagnostic('Retained installed PR merge world: '+root);
 const env={...process.env,HOME:path.join(root,'user'),TMPDIR:root,NODE_OPTIONS:'',NODE_PATH:'',PI_PACKAGE_DIR:'',GITJIG_RETAIN_MERGE_FIXTURE:'1',GITJIG_MERGE_OUTCOME_FILE:path.join(root,'outcome.json')};delete env.NODE_TEST_CONTEXT;await fs.mkdir(env.HOME,{mode:0o700});
 const evidence={status:'PREPARED',root,home,bundleReceipt:process.env.GITJIG_CLI_FINAL_BUILD_RECEIPT,payloadId:inputs.built.payloadId,scope:'Owned service, synthetic model decisions, actual installed SDK/procedures/checks/HTTPS Git/native merge. No live host or general owner setup qualification.',adaptations:[],sources:{},generated:{},runs:[]};
 const run=async(file,args,label,timeout=15000)=>{try{const result=await execute(file,args,{cwd:harness,env,timeout,maxBuffer:6*1024*1024});await fs.writeFile(path.join(root,label+'.log'),result.stdout+result.stderr);evidence.runs.push({label,exitCode:0,file,args});return result;}catch(error){await fs.writeFile(path.join(root,label+'.log'),String(error.stdout??'')+String(error.stderr??'')+'\n'+String(error.message));evidence.runs.push({label,exitCode:error.code,file,args});throw error;}};
 try{
  await run(path.join(inputs.built.destination,'install'),['activate','--bundle',inputs.built.destination,'--home',home],'activate',60000);
  const payload=path.join(home,'versions',inputs.built.payloadId),node=path.join(home,'bootstrap/node'),binding=JSON.parse(await fs.readFile(path.join(home,'binding.json'),'utf8'));assert.equal(binding.payloadId,inputs.built.payloadId);assert.equal((await run(node,[path.join(home,'bootstrap/bootstrap.js'),'--resolve'],'resolve')).stdout.trim(),inputs.built.payloadId);
  evidence.nodeSha256=sha(await fs.readFile(node));const sidecar=installedQualification(payload);evidence.qualification=sidecar.record;
  const files=['tests/controller/effect-fixture.mjs','tests/workflow/current-verification-fixture.mjs','tests/controller/hosted-core-fixture.mjs','tests/controller/hosted-integration-fixture.mjs','tests/platform/merge-fixture.mjs','tests/platform/policy-fixture.mjs','tests/controller/normal-landing-merge.test.mjs','tests/controller/merge-controller-fixture.mjs','tests/ui/integration-command-fixture.mjs','tests/ui/merge-delegation.test.mjs','tests/controller/merge-native.test.mjs','tests/controller/merge-owner-preparation.test.mjs','tests/ui/merge-start.test.mjs','tests/ui/merge-reconcile.test.mjs','tests/controller/merge-read-close.test.mjs','tests/controller/merge-read-crash-worker.mjs','tests/ui/merge-send.test.mjs','tests/controller/merge-send-admission.test.mjs'];
  for(const source of files){let text=await fs.readFile(source,'utf8');evidence.sources[source]=sha(text);const edits=[];
   function replace(from,to,count=1){assert.equal(text.split(from).length-1,count,'Exact installed adaptation '+source+' '+from);text=text.split(from).join(to);edits.push({from,to,count});}
   const original=text;
   text=text.replace(/(['"])\.\.\/\.\.\/dist\/([^'"\n]+)\1/g,(_,quote,relative)=>{const target=pathToFileURL(path.join(payload,'dist',relative)).href;edits.push({from:'../../dist/'+relative,to:target});return quote+target+quote;});
   text=text.replace(/(['"])\.\.\/\.\.\/\.qualification\/([^'"\n]+)\1/g,(_,quote,name)=>{const target=sidecar.url(name);edits.push({from:'../../.qualification/'+name,to:target});return quote+target+quote;});
   if(text.includes("'@earendil-works/pi-ai/compat'"))replace("'@earendil-works/pi-ai/compat'",JSON.stringify(pathToFileURL(path.join(payload,'node_modules/@earendil-works/pi-ai/dist/compat.js')).href));
   if(source.endsWith('/merge-controller-fixture.mjs')||source.endsWith('/merge-owner-preparation.test.mjs'))
    replace("'../platform/merge-fixture.mjs'","'./merge-fixture.mjs'");
   if(source.endsWith('/merge-native.test.mjs'))replace("'../ui/integration-command-fixture.mjs'","'./integration-command-fixture.mjs'");
   if(source.endsWith('/merge-delegation.test.mjs')||source.endsWith('/merge-start.test.mjs')||source.endsWith('/merge-reconcile.test.mjs')||source.endsWith('/merge-send.test.mjs'))replace("'../controller/merge-controller-fixture.mjs'","'./merge-controller-fixture.mjs'");
   if(source.endsWith('/merge-send.test.mjs'))replace("'../platform/merge-fixture.mjs'","'./merge-fixture.mjs'");
   if(source.endsWith('/merge-read-crash-worker.mjs'))replace("'../normal-hosted/no-external.mjs'","'./no-external.mjs'");
   if(source.endsWith('/effect-fixture.mjs'))replace("'../workflow/current-verification-fixture.mjs'","'./current-verification-fixture.mjs'");
   if(source.endsWith('/hosted-core-fixture.mjs'))replace("home=path.join(native.root,'home')",'home='+JSON.stringify(home));
   if(source.endsWith('/normal-landing-merge.test.mjs')){replace("'../platform/merge-fixture.mjs'","'./merge-fixture.mjs'");replace("installationHome:path.join(f.native.root,'home')",'installationHome:'+JSON.stringify(home));}
   assert.equal(text.includes('../../dist/'),false);assert.equal(text.includes('../../.qualification/'),false);assert.equal(text.includes('@earendil-works/pi-ai/compat'),false);assert.ok(original.length);const target=path.join(harness,path.basename(source));await fs.writeFile(target,text,{mode:0o600});evidence.generated[path.basename(source)]=sha(text);evidence.adaptations.push({source,edits});
  }
  const guard=path.join(harness,'no-external.mjs');await fs.copyFile('tests/normal-hosted/no-external.mjs',guard);evidence.sources['tests/normal-hosted/no-external.mjs']=sha(await fs.readFile(guard));
  const traceFile=path.join(root,'loaded-modules.json'),trace=path.join(harness,'trace.mjs'),installedURL=pathToFileURL(payload+path.sep).href;
  await fs.writeFile(trace,`import{registerHooks}from'node:module';import fs from'node:fs';const loaded=new Set();registerHooks({resolve(specifier,context,next){const result=next(specifier,context);if(result.url?.includes('/dist/')||result.url?.includes('/node_modules/@earendil-works/')){if(!result.url.startsWith(${JSON.stringify(installedURL)}))throw Error('Installed product/SDK fallback refused: '+result.url);loaded.add(result.url);}return result;}});const flush=()=>fs.writeFileSync(${JSON.stringify(traceFile)}+'.'+process.pid,JSON.stringify({node:process.execPath,pid:process.pid,loaded:[...loaded].sort()}));globalThis[Symbol.for('gitjig.qualification.flushTrace')]=flush;process.once('exit',flush);`);
  const collectTrace=async(exclude=[])=>{
   const files=(await fs.readdir(root)).filter(name=>name.startsWith(path.basename(traceFile)+'.')&&!exclude.includes(name));
   const processes=await Promise.all(files.map(async file=>({file,...JSON.parse(await fs.readFile(path.join(root,file),'utf8'))})));
   assert.ok(processes.length);for(const process of processes){assert.equal(await fs.realpath(process.node),await fs.realpath(node));assert.ok(process.loaded.every(value=>value.startsWith(installedURL)));}
   return {node,loaded:[...new Set(processes.flatMap(process=>process.loaded))].sort(),processes};
  };
  env.TMPDIR=path.join(home,'artifacts');await run(node,['--import',trace,'--import',guard,'--test','--test-concurrency=1',path.join(harness,'normal-landing-merge.test.mjs')],'actual-installed-merge',120000);
  evidence.outcome=JSON.parse(await fs.readFile(env.GITJIG_MERGE_OUTCOME_FILE,'utf8'));assert.equal(evidence.outcome.targetRegistration.entry,'/repo PR merge target fields');for(const decision of ['Back without registering','Register this existing PR identity'])assert.ok(evidence.outcome.targetRegistration.events.some(event=>event.choice===decision));evidence.targetRegistrationTransport={implementation:'Installed repositoryCommands, profile reader, snapshot guards and registration transaction',externalAdaptation:evidence.outcome.targetRegistration.credentialTransport,scope:'Owned native service, not unmodified production credential factory or live GitHub qualification'};assert.equal(evidence.outcome.branch.phase,'CONFIRMED');assert.equal(evidence.outcome.merge.phase,'CONFIRMED');assert.equal(evidence.outcome.ordinaryCalls,8);assert.ok(evidence.outcome.checks.every(row=>row.status==='pass'));assert.ok(evidence.outcome.roles.length>=5);assert.ok(evidence.outcome.reservations.every(row=>row.reserved===0));
  const snapshot=path.join(harness,'snapshot.mjs');await fs.writeFile(snapshot,`import{DatabaseSync}from'node:sqlite';import{createHash}from'node:crypto';const db=new DatabaseSync(${JSON.stringify(path.join(home,'state/controller.sqlite'))},{readOnly:true});try{const tables=['works','runs','budgets','sources','effect_operations','effect_delegations','effect_receipts','authority_observations','conversation_assignments','conversation_inputs'],rows=Object.fromEntries(tables.map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()]));console.log(createHash('sha256').update(JSON.stringify(rows)).digest('hex'));}finally{db.close();}`);
  const beforeReads=(await run(node,[snapshot],'before-read-ledger')).stdout.trim(),launcher=path.join(home,'gitjig');const cli=async(args,label)=>JSON.parse((await run(launcher,args,label)).stdout);
  const listed=await cli(['merge','list'],'installed-merge-list');assert.equal(listed.operations.length,1);assert.equal(listed.operations[0].operationId,evidence.outcome.merge.id);assert.equal(listed.operations[0].view.phase,'CONFIRMED');
  const observed=await cli(['merge','inspect','--operation',evidence.outcome.merge.id],'installed-merge-inspect');
  assert.equal(observed.transportOutcome,null);
  assert.equal(observed.observedOutcome,'merged-candidate-matches');
  assert.equal(observed.headCommit,evidence.outcome.head);
  assert.equal(observed.ownerHandoff.tree,evidence.outcome.tree);
  assert.equal(observed.mergedCommit,evidence.outcome.actual);
  assert.equal((await cli(['merge','targets'],'installed-merge-targets')).targets.length,1);assert.equal((await cli(['merge','target-inspect','--target',evidence.outcome.merge.target],'installed-merge-target-inspect')).configuration.identity.pullId,120);
  const afterReads=(await run(node,[snapshot],'after-read-ledger')).stdout.trim();assert.equal(afterReads,beforeReads);evidence.reads={beforeLedgerSha256:beforeReads,afterLedgerSha256:afterReads,operations:1,phase:'CONFIRMED',mergedCommit:evidence.outcome.actual};
  const procedureTrace=await collectTrace();
  env.TEST_MERGE_READ_TRACE=trace;
  await run(node,['--import',trace,'--import',guard,'--test','--test-concurrency=1',path.join(harness,'merge-delegation.test.mjs'),path.join(harness,'merge-native.test.mjs'),path.join(harness,'merge-owner-preparation.test.mjs'),path.join(harness,'merge-start.test.mjs'),path.join(harness,'merge-reconcile.test.mjs'),path.join(harness,'merge-read-close.test.mjs'),path.join(harness,'merge-send.test.mjs'),path.join(harness,'merge-send-admission.test.mjs')],'installed-owner-merge-delegation',60000);
  evidence.ownerDelegation={scope:'Installed finite handoff delegation, original preparation and read-only PR handoff components cover Back, drift, receipt guards and joined closure. Exact native Git merge occurs as a fixture maintainer. Historical causal receipts and possible sends remain separate. Controlled standing in component fixtures and owned transports do not qualify live hosting.',trace:await collectTrace(procedureTrace.processes.map(process=>process.file))};
  for(const required of ['/dist/ui/merge-delegation-browser.js','/dist/ui/merge-start-browser.js','/dist/ui/merge-browser.js'])assert.ok(evidence.ownerDelegation.trace.loaded.some(value=>value.includes(required)));
  evidence.trace=procedureTrace;assert.equal(await fs.realpath(evidence.trace.node),await fs.realpath(node));for(const required of ['/dist/controller/merge.js','/dist/platform/github-merge-session.js','/node_modules/@earendil-works/pi-coding-agent/'])assert.ok(evidence.trace.loaded.some(value=>value.includes(required)),required);assert.ok(evidence.trace.loaded.every(value=>value.startsWith(installedURL)));assert.equal(JSON.parse(await fs.readFile(path.join(home,'binding.json'),'utf8')).payloadId,inputs.built.payloadId);await assertCurrentBuild(inputs.built);evidence.status='PASSED OWNED FRESH INSTALLED PROCEDURES PUBLICATION MERGE';
 }catch(error){evidence.status='FAILED; preserve exact installed world';evidence.error=String(error);throw error;}finally{await fs.writeFile(path.join(root,'receipt.json'),JSON.stringify(evidence,null,2),{mode:0o600});if(process.env.GITJIG_INSTALLED_MERGE_RECEIPT)await fs.writeFile(process.env.GITJIG_INSTALLED_MERGE_RECEIPT,JSON.stringify(evidence,null,2),{mode:0o600});}
});
