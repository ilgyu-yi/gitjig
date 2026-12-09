import {constants as textCapacity} from 'node:buffer';
/** Actual spawned stream/close tests; no installed/product behavior is simulated
 * as accepted software. The shared four-MiB process runner remains unchanged. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {installationProcessRunner,inventory} from './offline-source-fixture.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fixtureInstalledModuleProvenance} from '../workflow/current-verification-fixture.mjs';
const helper=path.resolve('tests/installation/cold-cli-file-consumer.mjs'),sha=value=>createHash('sha256').update(value).digest('hex');
async function fixture(t,mode,{maxBytes=32*1024*1024,signal}={}){
 const root=await temporaryDirectory('cold-cli-file-consumer');await fs.chmod(root,0o700);let passed=false;t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained CLI file consumer fixture: '+root);});
 const entry=path.join(root,'actual spawned CLI.mjs'),rawFile=path.join(root,'complete.json'),ready=path.join(root,'ready.json'),configFile=path.join(root,'configuration.json'),invocations=[],groups=new Set();
 await fs.writeFile(entry,`import fs from'node:fs/promises';import{once}from'node:events';
const mode=process.env.CLI_FILE_MODE,ready=process.env.CLI_FILE_READY;
async function publishReady(){await fs.writeFile(ready+'.pending',JSON.stringify({pid:process.pid,argv:process.argv.slice(2),marker:process.env.CLI_FILE_MARKER}));await fs.rename(ready+'.pending',ready);}
if(mode==='cancel'){setInterval(()=>{},1000);process.on('SIGINT',()=>process.exit(130));process.on('SIGTERM',()=>process.exit(143));process.stdout.write('{"workId":"W"');await publishReady();}
else{await publishReady();const value={workId:'W',candidateVersion:'C',reviewReady:true,nextAction:'Inspect the saved candidate',padding:'x'.repeat((mode==='retained-large'?17:mode==='ceiling-overflow'?33:5)*1024*1024)};if(mode==='malformed')process.stdout.write('not JSON');else if(mode==='truncated')process.stdout.write(JSON.stringify(value).slice(0,-2));else{const text=JSON.stringify(value);for(let index=0;index<text.length;index+=8192)if(!process.stdout.write(text.slice(index,index+8192)))await once(process.stdout,'drain');}if(mode==='nonzero')process.exitCode=7;if(mode==='signal')process.kill(process.pid,'SIGTERM');}`);

 let nodeOptions='';if(['late-signal','entry-drift'].includes(mode)){const preload=path.join(root,'controlled-final-await.mjs');await fs.writeFile(preload,`import fs from'node:fs/promises';const read=fs.readFile;let injected=false;fs.readFile=async function(file,...args){const bytes=await read.call(this,file,...args);if(!injected&&process.argv[1]===process.env.CLI_FILE_HELPER&&file===process.env.CLI_FILE_RAW){injected=true;if(process.env.CLI_FILE_MODE==='late-signal'){process.kill(process.pid,'SIGINT');await new Promise(resolve=>setImmediate(resolve));}else{const entry=process.env.CLI_FILE_ENTRY,other=entry+'.other';await fs.copyFile(entry,other);await fs.rename(entry,entry+'.original');await fs.symlink(other,entry);}}return bytes;};`);nodeOptions='--import='+pathToFileURL(preload).href;}
 const configuration={version:1,entry,argv:['change','inspect','--home',root,'--work','W'],rawFile,maxBytes,expected:{workId:'W',candidateVersion:'C'}},bytes=Buffer.from(JSON.stringify(configuration));await fs.writeFile(configFile,bytes);const env={...process.env,NODE_OPTIONS:nodeOptions,NODE_PATH:'',CLI_FILE_HELPER:helper,CLI_FILE_RAW:rawFile,CLI_FILE_ENTRY:entry,CLI_FILE_MODE:mode,CLI_FILE_READY:ready,CLI_FILE_MARKER:'exact inherited local environment'},run=installationProcessRunner({root,env,invocations,groups,signal,cwd:root});
 return{root,rawFile,ready,configuration,invocations,groups,env,run:()=>run(process.execPath,[helper,configFile,sha(bytes)],'complete-cli',{timeout:10000,expected:['healthy','retained-large'].includes(mode)?0:1}),pass(){passed=true;}};
}
test('complete CLI file consumer joins a real output larger than the shared four-MiB projection bound',async t=>{
 const f=await fixture(t,'healthy'),projection=JSON.parse(await f.run()),raw=await fs.readFile(f.rawFile);assert.ok(raw.length>4*1024*1024);assert.ok(f.invocations[0].out.length<4096);assert.equal(f.invocations[0].overflow,false);assert.equal(projection.completeRaw.bytes,raw.length);assert.equal(projection.completeRaw.sha256,sha(raw));assert.equal(JSON.parse(raw).padding.length,5*1024*1024);assert.equal(projection.workId,'W');assert.equal(projection.candidateVersion,'C');assert.equal(projection.reviewReady,true);assert.equal(projection.nextAction,'Inspect the saved candidate');assert.equal(projection.lifecycle.joined,true);assert.equal(projection.lifecycle.stdoutComplete,true);assert.equal(projection.lifecycle.fileFlushed,true);assert.equal(projection.lifecycle.signal,null);assert.equal(projection.lifecycle.environmentSha256,sha(JSON.stringify(Object.entries(f.env).sort(([a],[b])=>a<b?-1:a>b?1:0))));const ready=JSON.parse(await fs.readFile(f.ready));assert.deepEqual(ready.argv,f.configuration.argv);assert.equal(ready.marker,'exact inherited local environment');assert.equal(f.groups.size,0);f.pass();
});
test('complete CLI file consumer retains a real full history larger than sixteen MiB under its finite thirty-two MiB ceiling',async t=>{
 const f=await fixture(t,'retained-large'),projection=JSON.parse(await f.run()),raw=await fs.readFile(f.rawFile);assert.ok(raw.length>16*1024*1024&&raw.length<32*1024*1024);assert.equal(JSON.parse(raw).padding.length,17*1024*1024);assert.equal(projection.completeRaw.bytes,raw.length);assert.equal(projection.completeRaw.sha256,sha(raw));assert.equal(projection.lifecycle.joined,true);assert.equal(projection.lifecycle.stdoutComplete,true);assert.ok(f.invocations[0].out.length<4096);assert.equal(f.invocations[0].overflow,false);assert.equal(f.groups.size,0);f.pass();
});
test('complete CLI file consumer rejects an actual stream above its thirty-two MiB ceiling without projection',async t=>{
 const f=await fixture(t,'ceiling-overflow');assert.equal(await f.run(),'');assert.match(f.invocations[0].err,/COLD_CLI_FILE_CONSUMER/);assert.equal(f.invocations[0].overflow,false);assert.ok((await fs.stat(f.rawFile)).size<=32*1024*1024);assert.equal(f.groups.size,0);f.pass();
});
test('complete CLI file consumer refuses an overbound declaration before spawning its CLI or creating a capture',async t=>{
 const f=await fixture(t,'healthy',{maxBytes:textCapacity.MAX_STRING_LENGTH+1});await assert.rejects(f.run(),/Finite complete CLI byte bound required/);assert.equal(f.groups.size,0);await assert.rejects(fs.access(f.ready),{code:'ENOENT'});await assert.rejects(fs.access(f.rawFile),{code:'ENOENT'});f.pass();
});
for(const mode of ['overflow','malformed','truncated','nonzero','signal','late-signal','entry-drift'])test('complete CLI file consumer refuses actual '+mode+' output without emitting a projection',async t=>{
 const f=await fixture(t,mode,{...(mode==='overflow'?{maxBytes:65536}:{})});assert.equal(await f.run(),'');assert.match(f.invocations[0].err,/COLD_CLI_FILE_CONSUMER/);assert.equal(f.invocations[0].overflow,false);assert.ok((await fs.stat(f.rawFile)).size<=f.configuration.maxBytes);assert.equal(f.groups.size,0);f.pass();
});
async function cancelAtPublishedReadiness(f,abort,onReady=()=>{}){
 const pending=f.run();void pending.catch(()=>{});let ready;
 try{
  for(let index=0;index<200;index++){try{ready=JSON.parse(await fs.readFile(f.ready));break;}catch(error){assert.equal(error.code,'ENOENT');await new Promise(resolve=>setTimeout(resolve,10));}}
  assert.ok(ready,'Actual child must publish complete readiness');onReady(ready);abort.abort();await assert.rejects(pending,/aggregate cancellation/);return ready;
 }finally{abort.abort();await pending.catch(()=>{});}
}
function assertCancelledJoined(f,ready){
 assert.equal(f.invocations[0].aborted,true);assert.equal(f.invocations[0].expired,false,'Cleanup must be explicitly owned rather than left to the ten-second deadline');assert.equal(f.invocations[0].overflow,false);assert.equal(f.groups.size,0,'Existing owned runner removes the joined cancelled group');assert.throws(()=>process.kill(ready.pid,0),{code:'ESRCH'});assert.throws(()=>process.kill(-f.invocations[0].pid,0),{code:'ESRCH'});
}
test('complete CLI file consumer cancellation joins both actual owned processes before rejection',async t=>{
 const abort=new AbortController(),f=await fixture(t,'cancel',{signal:abort.signal}),ready=await cancelAtPublishedReadiness(f,abort);assertCancelledJoined(f,ready);f.pass();
});
test('a failed readiness assertion still explicitly aborts and joins the actual CLI helper and child',async t=>{
 const abort=new AbortController(),f=await fixture(t,'cancel',{signal:abort.signal});let observed;
 await assert.rejects(cancelAtPublishedReadiness(f,abort,ready=>{observed=ready;assert.fail('Deliberate readiness assertion failure after actual child admission');}),/Deliberate readiness assertion failure/);assert.ok(observed);assertCancelledJoined(f,observed);f.pass();
});

async function provenanceWorld(t){
 const root=await temporaryDirectory('installed-copy-provenance-'),installed=root+'/selected',tmp=root+'/tmp';t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(const dir of [installed,installed+'/dist',installed+'/node_modules',installed+'/runtime',tmp])await fs.mkdir(dir,{recursive:true,mode:0o700});
 await fs.writeFile(installed+'/package.json','{"type":"module"}');await fs.writeFile(installed+'/dist/controller.js','export const selected=true;');await fs.writeFile(installed+'/dist/peer.js','export const peer=true;');
 const rows=await inventory(installed),options={installedPayload:installed,fixtureRoot:tmp,inventory:rows,checkoutRoot:root+'/forbidden-checkout'};
 const copy=async(name='gitjig-historical-baseline-refresh-SAFE/payload')=>{const payload=path.join(tmp,name);await fs.mkdir(payload,{recursive:true});await fs.cp(installed+'/dist',payload+'/dist',{recursive:true});await fs.copyFile(installed+'/package.json',payload+'/package.json');for(const dir of ['node_modules','runtime'])await fs.symlink(installed+'/'+dir,payload+'/'+dir);return payload;};
 return{root,installed,tmp,options,copy};
}
test('a declared criteria copy authenticates the complete selected dist closure and each resolved module',async t=>{
 const f=await provenanceWorld(t),copy=await f.copy(),guard=fixtureInstalledModuleProvenance(f.options);
 assert.equal(guard.resolve(f.installed+'/dist/controller.js').kind,'installed');const proof=guard.resolve(copy+'/dist/controller.js');assert.equal(proof.kind,'verified-criteria-copy');assert.equal(proof.installedPeer,f.installed+'/dist/controller.js');assert.equal(guard.evidence().derivedCopies.length,1);
 await fs.writeFile(copy+'/DESIGN.md','An explicit private owner criteria change; compiled bytes stay selected.');assert.equal(guard.resolve(copy+'/dist/peer.js').kind,'verified-criteria-copy');
 await fs.writeFile(copy+'/dist/peer.js','export const peer=false;');assert.throws(()=>guard.resolve(copy+'/dist/peer.js'),/bytes changed/);
});
test('unknown, incomplete, mismatched, linked and replaced copies cannot substitute product code',async t=>{
 const f=await provenanceWorld(t);let sequence=0;
 for(const[name,mutate]of [
  ['extra-file',p=>fs.writeFile(p+'/dist/extra.js','foreign')],['missing-peer',p=>fs.rm(p+'/dist/peer.js')],['changed-peer',p=>fs.writeFile(p+'/dist/peer.js','foreign')],['changed-package',p=>fs.writeFile(p+'/package.json','{}')],
  ['foreign-dependencies',async p=>{await fs.unlink(p+'/node_modules');await fs.symlink(f.tmp,p+'/node_modules');}],['foreign-runtime',async p=>{await fs.unlink(p+'/runtime');await fs.symlink(f.tmp,p+'/runtime');}],
  ['linked-code',async p=>{await fs.unlink(p+'/dist/peer.js');await fs.symlink(f.installed+'/dist/peer.js',p+'/dist/peer.js');}],
 ]){const p=await f.copy('gitjig-historical-baseline-refresh-N'+sequence+++'/payload');await mutate(p);assert.throws(()=>fixtureInstalledModuleProvenance(f.options).resolve(p+'/dist/controller.js'),undefined,name);}
 const unknown=await f.copy('arbitrary-copy/payload');assert.throws(()=>fixtureInstalledModuleProvenance(f.options).resolve(unknown+'/dist/controller.js'),/declared copy fixtures/);
 const warm=await f.copy('gitjig-development-episodes-A/managed/payload'),guard=fixtureInstalledModuleProvenance(f.options);guard.resolve(warm+'/dist/controller.js');await fs.rename(warm,warm+'-old');await fs.mkdir(warm);assert.throws(()=>guard.resolve(warm+'-old/dist/controller.js'),/declared copy fixtures/);await fs.rename(warm+'-old/dist',warm+'/dist');await fs.copyFile(f.installed+'/package.json',warm+'/package.json');for(const dir of ['node_modules','runtime'])await fs.symlink(f.installed+'/'+dir,warm+'/'+dir);assert.throws(()=>guard.resolve(warm+'/dist/controller.js'),/root was replaced/);
 await fs.writeFile(f.installed+'/dist/controller.js','export const selected=false;');assert.throws(()=>fixtureInstalledModuleProvenance(f.options).resolve(f.installed+'/dist/controller.js'),/bytes changed/);
});
test('a fresh child authenticates its declared copy without borrowing a parent registration',async t=>{
 const f=await provenanceWorld(t),copy=await f.copy('gitjig-development-episodes-A/12345678-1234-1234-1234-123456789abc/payload'),file=f.root+'/child.mjs';
 await fs.writeFile(file,`import {fixtureInstalledModuleProvenance} from ${JSON.stringify(pathToFileURL(path.resolve('tests/workflow/current-verification-fixture.mjs')).href)};import{registerHooks}from'node:module';import{fileURLToPath}from'node:url';const guard=fixtureInstalledModuleProvenance(${JSON.stringify(f.options)});registerHooks({resolve(specifier,context,next){const r=next(specifier,context);if(r.url.startsWith('file:'))guard.resolve(fileURLToPath(r.url));return r;}});const value=await import(${JSON.stringify(pathToFileURL(copy+'/dist/controller.js').href)});console.log(JSON.stringify({selected:value.selected,proof:guard.evidence()}));`);
 const env={...process.env};delete env.NODE_TEST_CONTEXT;const r=await promisify(execFile)(process.execPath,[file],{env,timeout:10000,maxBuffer:1048576}),result=JSON.parse(r.stdout);assert.equal(result.selected,true);assert.equal(result.proof.derivedCopies.length,1);assert.equal(result.proof.derivedModules.length,1);
});
test('selected-review criteria copies retain full closure and cold-child module checks',async t=>{
 const f=await provenanceWorld(t),copy=await f.copy('gitjig-selected-review-criteria-SAFE/payload'),guard=fixtureInstalledModuleProvenance(f.options);
 assert.equal(guard.resolve(copy+'/dist/controller.js').kind,'verified-criteria-copy');
 const child=f.root+'/selected-review-child.mjs';await fs.writeFile(child,`import {fixtureInstalledModuleProvenance} from ${JSON.stringify(pathToFileURL(path.resolve('tests/workflow/current-verification-fixture.mjs')).href)};import{registerHooks}from'node:module';import{fileURLToPath}from'node:url';const guard=fixtureInstalledModuleProvenance(${JSON.stringify(f.options)});registerHooks({resolve(s,c,next){const r=next(s,c);if(r.url.startsWith('file:'))guard.resolve(fileURLToPath(r.url));return r;}});await import(${JSON.stringify(pathToFileURL(copy+'/dist/peer.js').href)});`);
 const env={...process.env};delete env.NODE_TEST_CONTEXT;const run=()=>promisify(execFile)(process.execPath,[child],{env,timeout:10000,maxBuffer:1048576});await run();
 await fs.writeFile(copy+'/dist/peer.js','export const peer=false;');assert.throws(()=>guard.resolve(copy+'/dist/peer.js'),/bytes changed/);await assert.rejects(run(),error=>error.code===1&&error.stderr.includes('bytes changed'));
 const incomplete=await f.copy('gitjig-selected-review-criteria-MISSING/payload');await fs.rm(incomplete+'/dist/peer.js');assert.throws(()=>fixtureInstalledModuleProvenance(f.options).resolve(incomplete+'/dist/controller.js'));
});
