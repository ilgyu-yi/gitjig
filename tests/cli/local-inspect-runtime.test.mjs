import test from 'node:test';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
const execute=promisify(execFile);
async function run(args){
 try{return{code:0,...await execute(process.execPath,['--import',path.resolve('tests/cli/no-sdk-loader.mjs'),path.resolve('dist/cli/main.js'),...args],{timeout:30000})};}
 catch(e){if(typeof e.code==='number')return{code:e.code,stdout:e.stdout,stderr:e.stderr};throw e;}
}
test('the advertised actor-neutral local check really runs captured source and refuses writes without an agent transcript',{timeout:30000},async t=>{
 assert.ok(process.env.GITJIG_DOCKER_CONTEXT&&process.env.GITJIG_RUNTIME_IMAGE,'Explicit real execution profile required');
 const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'local-inspect-runtime-'));
 const home = path.join(root,'home'), source = path.join(root,'project');
 let passed=false;t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained local inspect runtime fixture: '+root);});
 await fs.mkdir(source);await fs.writeFile(path.join(source,'answer.txt'),'owner-source\n');
 assert.equal((await run(['project','register','--home',home,'--id','p','--root',source])).code,0);
 const profile=configuredRuntimeProfile();
 const route=['--docker-binary',profile.dockerBinary,'--docker-context',profile.dockerContext,'--image',profile.image];
 const runtime=[...route,'--docker-config-directory',profile.dockerConfigDirectory];
 const inspect=['local','inspect','--home',home,'--project','p',...runtime],before=await run(inspect);assert.equal(before.code,0,before.stderr);assert.equal(JSON.parse(before.stdout).availableChecks[0].state,'requires-execution-preflight');
 // A developer keeps using the working runtime when the saved native client is uninstalled.
 const tool=path.join(root,'native-client'),bytes='#!/bin/sh\nexit 91\n',setup=path.join(root,'setup.json');
 const bridge={profile:{kind:'installed-claude-bridge',cwd:path.join(root,'host'),agentDir:path.join(root,'agent'),
  executable:{file:tool,sha256:createHash('sha256').update(bytes).digest('hex')}},nativeAccountDirectory:path.join(root,'account')};
 for(const directory of ['host','agent','agent/home','account'])await fs.mkdir(path.join(root,directory),{mode:0o700});
 await fs.writeFile(path.join(root,'agent/claude-bridge.json'),'{"askClaude":{"enabled":false},"provider":{"strictMcpConfig":true,"autoMemoryEnabled":false}}',{mode:0o600});
 await fs.writeFile(tool,bytes,{mode:0o700});
 await fs.writeFile(setup,JSON.stringify({version:1,runtime:profile,bridge}),{mode:0o600});
 const save=await run(['setup','save','--home',home,'--file',setup]);assert.equal(save.code,0,save.stderr);
 const settings=path.join(home,'config/startup.json'),saved=await fs.readFile(settings);
 await fs.rename(tool,tool+'-retired');
 const check=['local','check','--home',home,'--project','p'];
 const implicit=await run([...check,...route,'--command','printf should-not-run']);
 assert.equal(implicit.code,2,implicit.stderr);assert.match(implicit.stderr,/explicit dockerConfigDirectory/);
 assert.equal(implicit.stdout,'');
 const healthy=await run([...check,'--cwd','scratch','--command','test "$(cat /work/answer.txt)" = owner-source && printf verified']);
 assert.equal(healthy.code,0,healthy.stdout+healthy.stderr);
 const actual=JSON.parse(healthy.stdout);
 assert.equal(actual.status,'succeeded');assert.equal(actual.stdout,'verified');
 assert.ok(actual.captureRef);assert.equal(actual.cleanup,'removed');
 const resume=['work','resume','--home',home,'--work',actual.workId];
 const runs=new Set([actual.runId]);
 for(const [args,output] of [[[],'verified'],[['--command','printf changed-command',...runtime],'changed-command']]){
  const result=await run([...resume,...args]);
  assert.equal(result.code,0,result.stdout+result.stderr);
  const attempt=JSON.parse(result.stdout);
  assert.equal(attempt.workId,actual.workId);assert.equal(attempt.actualCwd,'/scratch');
  assert.equal(attempt.stdout,output);assert.equal(attempt.cleanup,'removed');
  runs.add(attempt.runId);
 }
 assert.equal(runs.size,3);
 for(const invalid of [['--message','not a command'],['--model-profile',tool]]){
  const result=await run([...resume,...invalid]);
  assert.equal(result.code,2);assert.match(result.stderr,/RESUME_KIND/);assert.doesNotMatch(result.stderr,/ENOENT/);
 }
 const inspected=await run(['work','inspect','--home',home,'--work',actual.workId]);
 assert.equal(inspected.code,0,inspected.stderr);
 const retained=JSON.parse(inspected.stdout);
 assert.equal(retained.allowance.consumed,3);assert.equal(retained.allowance.reserved,0);
 assert.equal(retained.currentResult.stdout,'changed-command');
 const denied=await run([...check,...runtime,'--command','printf changed > /work/answer.txt']);assert.equal(denied.code,1,denied.stderr);const rejected=JSON.parse(denied.stdout);assert.equal(rejected.status,'failed');assert.notEqual(rejected.exitCode,0);assert.match(rejected.stderr,/read-only|permission denied/i);assert.equal(rejected.cleanup,'removed');
 assert.deepEqual(await fs.readFile(settings),saved);
 assert.equal(await fs.readFile(path.join(source,'answer.txt'),'utf8'),'owner-source\n');
 const after=await run(inspect);assert.equal(after.code,0,after.stderr);assert.equal(JSON.parse(after.stdout).enforcement.currentVerification,'not-observed-by-inspection','Historical command success is not a new enforcement certificate');
 const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT COUNT(*) AS n FROM role_launches').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requirements WHERE json_extract(interpretation,\'$.status\')!=\'not-applicable-local-command\'').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM results').get().n,4);}finally{db.close();}
 passed=true;
});
