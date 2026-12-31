import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {githubLoopback,repositoryTlsFixture} from '../platform/repository-tls-fixture.mjs';
import {nativeConfigurationFixture} from '../platform/repository-configuration-fixture.mjs';
const execute=promisify(execFile);
async function run(args,cert,hook){try{return {code:0,...await execute(process.execPath,[...hook?['--import',hook]:[],'--import',path.resolve('tests/cli/no-sdk-loader.mjs'),path.resolve('dist/cli/main.js'),...args],{timeout:10000,env:{...process.env,NODE_EXTRA_CA_CERTS:cert}})};}catch(e){if(typeof e.code==='number')return {code:e.code,stdout:e.stdout,stderr:e.stderr};throw e;}}
function counts(home){const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});try{return Object.fromEntries(['works','sources','runs','effect_operations','effect_targets'].map(table=>[table,db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n]));}finally{db.close();}}
test('original GitHub registration CLI uses fixed-host native client through owned TLS connection mapping and rejects non-User/error/drift identities',async t=>{
 const tls=await repositoryTlsFixture(t),credential=path.join(tls.root,'credential.json');await fs.writeFile(credential,'{"token":"fixture-registration-only"}',{mode:0o600});
 let mode='healthy',reads=0;
 const ref='/repos/owner/repo/git/ref/heads/feature%2Fone',rules='/repos/owner/repo/rules/branches/feature%2Fone?per_page=100&page=1';
 const parameters={required_approving_review_count:2,dismiss_stale_reviews_on_push:true,require_code_owner_review:false,
  require_last_push_approval:false,required_review_thread_resolution:true};
 const requests=[],server=https.createServer(tls.tls,(req,res)=>{
  requests.push({method:req.method,path:req.url,token:req.headers.authorization});
  res.setHeader('content-type','application/json');
  if(mode==='denied')res.statusCode=403;
  if(req.url==='/user'){
   reads++;
   const changed=mode==='different-user'||mode==='drift'&&reads===2;
   res.end(JSON.stringify({id:changed?8:7,login:changed?'peer':mode==='developer'?'developer':'owner',type:mode==='non-user'?'Bot':'User'}));
  }else if(req.url==='/repos/owner/repo'){
   res.end(JSON.stringify({id:9,node_id:mode==='different-node'?'NEW':'R9',full_name:'owner/repo',
    url:'https://api.github.com/repos/owner/repo',visibility:'public',private:false,
    owner:mode==='developer'?{id:99,type:'Organization',login:'owner'}:{id:7,type:'User',login:'owner'},
    permissions:{admin:false},archived:false,disabled:false,fork:false,
    allow_merge_commit:true,allow_rebase_merge:false,allow_squash_merge:true}));
  }else if(mode==='developer'&&req.url===ref){
   res.end(JSON.stringify({ref:'refs/heads/feature/one',object:{sha:'b'.repeat(40),type:'commit'}}));
  }else if(mode==='developer'&&req.url===rules){
   res.end(JSON.stringify([{ruleset_source_type:'Organization',ruleset_source:'owner',ruleset_id:22,type:'pull_request',parameters}]));
  }else{res.statusCode=404;res.end('{}');}
 });
 const hook=await githubLoopback(t,tls.root,server);
 let targetId;
 for(const variant of ['healthy','non-user','denied','drift']){
  mode=variant;reads=0;const home=path.join(tls.root,variant),start=requests.length,result=await run(['repo','register-target','--home',home,'--provider','github','--owner','owner','--repo','repo','--credential-profile',credential],tls.cert,hook);
  if(mode==='healthy'){assert.equal(result.code,0,result.stderr);const actual=JSON.parse(result.stdout);assert.equal(actual.target.repositoryNodeId,'R9');assert.equal(actual.target.actorUserId,7);assert.match(actual.scope,/no write permission/);assert.equal(requests.length-start,4);assert.deepEqual(counts(home),{works:0,sources:0,runs:0,effect_operations:0,effect_targets:1});}else{assert.equal(result.code,2,result.stderr);assert.deepEqual(counts(home),{works:0,sources:0,runs:0,effect_operations:0,effect_targets:0});}
  if(mode==='healthy')targetId=JSON.parse(result.stdout).targetId;
  assert.doesNotMatch(result.stdout+result.stderr,/fixture-registration-only/);
 }
 const home=path.join(tls.root,'healthy'),before=counts(home);
 const initialReads=requests.length;
 for(const [branch,file] of [['release candidate',credential],['release/*',path.join(tls.root,'must-not-read')]]){
  const result=await run(['repo','guide','--home',home,'--target',targetId,'--branch',branch,'--credential-profile',file],tls.cert,hook);
  assert.equal(result.code,2,result.stderr);
  assert.equal(JSON.parse(result.stderr).error,'USAGE');
  assert.match(result.stderr,/--branch/);
 }
 assert.equal(requests.length,initialReads);
 assert.deepEqual(counts(home),before);
 for(const variant of ['different-user','different-node','healthy']){
  mode=variant;
  const start=requests.length;
  const result=await run(['repo','guide','--home',home,'--target',targetId,'--branch','missing','--credential-profile',credential],tls.cert,hook);
  if(mode==='healthy'){
   assert.equal(result.code,0,result.stderr);
   const {observation}=JSON.parse(result.stdout);
   assert.equal(observation.policy,null);assert.equal(observation.mergeMethods.allow_rebase_merge,false);
  }else{
   assert.equal(result.code,2,result.stderr);assert.equal(result.stdout,'');
   assert.match(result.stderr,/register the intended current identity/i);
  }
  assert.equal(requests.slice(start).filter(r=>r.path==='/user').length,1);
  assert.doesNotMatch(result.stdout+result.stderr,/fixture-registration-only/);
  assert.deepEqual(counts(home),before);
 }
 mode='developer';
 const start=requests.length;
 const result=await run(['repo','guide','--home',home,'--target',targetId,'--branch','feature/one','--credential-profile',credential],tls.cert,hook);
 assert.equal(result.code,0,result.stderr);
 const {observation,branch}=JSON.parse(result.stdout);
 assert.equal(branch,'feature/one');
 assert.deepEqual(requests.slice(start).map(r=>r.path),[ref,'/user','/repos/owner/repo',rules,ref,'/user','/repos/owner/repo']);
 assert.equal(observation.policy.completeVisibleInputs,false);
 assert.equal(observation.activation,'disabled');
 assert.equal(observation.mergeMethods.allow_rebase_merge,false);
 assert.deepEqual(observation.branchRules,{state:'OBSERVED',head:'b'.repeat(40),rules:[
  {sourceType:'Organization',source:'owner',rulesetId:22,type:'pull_request',supported:true,parameters},
 ]});
 assert.doesNotMatch(result.stdout+result.stderr,/fixture-registration-only/);
 assert.deepEqual(counts(home),before);
 assert.ok(requests.every(r=>r.method==='GET'&&r.token==='Bearer fixture-registration-only'));

 // Change only this private registration while the real CLI reads its owner file.
 const profile=path.join(tls.root,'profile.json');
 const {recommendedConfiguration}=await import('../../dist/platform/repository-recommendation.js');
 await fs.writeFile(profile,JSON.stringify(recommendedConfiguration('main')),{mode:0o600});
 for(const [action,selected,args] of [['guide',credential,['--branch','main']],['preview',profile,['--profile',profile]]]){
  const drift=path.join(tls.root,action+'-target-change.mjs'),sent=requests.length;
  await fs.writeFile(drift,`import ${JSON.stringify(hook)};
   import fs from 'node:fs/promises';
   import {syncBuiltinESMExports} from 'node:module';
   import {DatabaseSync} from 'node:sqlite';
   const read=fs.realpath;
   fs.realpath=async (file,...options)=>{
    const result=await read(file,...options);
    if(file===${JSON.stringify(selected)}){
     fs.realpath=read;syncBuiltinESMExports();
     const db=new DatabaseSync(${JSON.stringify(path.join(home,'state/controller.sqlite'))});
     try{db.prepare("UPDATE effect_targets SET data=json_set(data,'$.target.repository',?) WHERE id=?")
      .run(${JSON.stringify('changed-'+action)},${JSON.stringify(targetId)});}
     finally{db.close();}
    }
    return result;
   };
   syncBuiltinESMExports();`,{mode:0o600});
  const stopped=await run(['repo',action,'--home',home,'--target',targetId,...args,'--credential-profile',credential],tls.cert,drift);
  assert.equal(stopped.code,2);
  assert.match(stopped.stderr,/Selected repository target changed/);
  assert.equal(requests.length,sent);
  assert.deepEqual(counts(home),before);
 }
});
test('original native CLI identity drift refuses before target registration and allocates no work',async t=>{
 const tls=await repositoryTlsFixture(t),credential=path.join(tls.root,'credential.json');await fs.writeFile(credential,'{"token":"fixture-native-token"}',{mode:0o600});
 for(const provider of ['gitea','gitlab']){
  let users=0;const f=await nativeConfigurationFixture(provider,{tls:tls.tls,intercept:({relative,state})=>{if(relative==='/user'&&++users===2)state.actorId=8;return false;}});
  try{const home=path.join(tls.root,provider),result=await run(['repo','register-target','--home',home,'--provider',provider,'--api-base',f.target.apiBase,'--owner',f.target.owner,'--repo','repo','--credential-profile',credential],tls.cert);assert.equal(result.code,2);assert.match(result.stderr,/changed during registration/);assert.deepEqual(counts(home),{works:0,sources:0,runs:0,effect_operations:0,effect_targets:0});assert.ok(f.requests.every(r=>r.method==='GET'));}finally{await f.close();}
 }
});
