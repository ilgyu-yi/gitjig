import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {openController} from '../../dist/controller/index.js';import {configureOwnedRepositoryConfigurationFixture} from '../../.qualification/controller-testing.js';import {configurationServer,configurationTarget,configurationProfile} from './configuration-fixture.mjs';
async function guideWorld(t,options={}){
 const fixture=await configurationServer(options);
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-guide-')));
 const c=await openController({installationHome:path.join(root,'home')});
 t.after(async()=>{await c.close();await fixture.close();await fs.rm(root,{recursive:true,force:true});});
 const {targetId}=c.registerRepositoryConfigurationTarget({target:configurationTarget});
 configureOwnedRepositoryConfigurationFixture(c,{origin:fixture.origin,token:'fixture-original'});
 return {fixture,c,targetId,guide:(branch='main',signal)=>c.guideRepositoryConfiguration({targetId,branch,signal})};
}

for(const branch of ['main','missing'])for(const changed of ['actor','repo'])test('GitHub refuses registered guidance after '+changed+' replacement · '+branch,async t=>{
 const {fixture,c,guide}=await guideWorld(t,changed==='actor'?{actor:()=>({id:8,login:'other',type:'User'})}:{});
 if(changed==='repo')fixture.repo.id=10;
 await assert.rejects(guide(branch),/differs from the registered target.*register the intended current identity/i);
 assert.equal(fixture.requests.filter(r=>r.path==='/user').length,1);
 assert.equal(fixture.requests.filter(r=>r.path==='/repos/owner/repo').length,Number(changed==='repo'));
 assert.ok(fixture.requests.every(r=>r.method==='GET'));
 for(const table of ['runs','works','budgets'])assert.equal(c.store.one('SELECT COUNT(*) n FROM '+table).n,0);
});

test('registered policy rejects invalid operands before any guidance read',async t=>{
 const {fixture,guide}=await guideWorld(t);
 for(const branch of ['release candidate','feature/*','..','../main','x.lock','a\u0000b','bad\ud800','x'.repeat(1025)])
  await assert.rejects(async()=>guide(branch),/Literal guidance branch required/);
 assert.deepEqual(fixture.requests,[]);
 const valid='feature/한글';
 assert.equal((await guide(valid)).branch,valid);
 assert.equal(fixture.requests[0].path,'/repos/owner/repo/git/ref/heads/'+encodeURIComponent(valid));
});

test('a missing branch preserves only identity-checked visible merge settings',async t=>{
 const {fixture,guide}=await guideWorld(t);
 const {observation}=await guide('missing');
 assert.equal(observation.policy,null);assert.ok(observation.conditions.length);
 assert.equal(observation.branchRules.state,'UNAVAILABLE');
 assert.equal(observation.mergeMethods.allow_rebase_merge,fixture.repo.allow_rebase_merge);
 assert.deepEqual(fixture.requests.map(r=>r.path),['/repos/owner/repo/git/ref/heads/missing','/user','/repos/owner/repo']);
});

test('a late account switch invalidates the whole policy observation without another identity read',async t=>{
 let reads=0;
 const {fixture,guide}=await guideWorld(t,{actor:()=>({id:++reads===1?7:8,login:'owner',type:'User'})});
 await assert.rejects(guide(),/differs from the registered target/i);
 assert.equal(reads,2);assert.equal(fixture.requests.at(-1).path,'/user');
 assert.ok(fixture.requests.some(r=>r.path==='/graphql'));
});

test('a registered developer sees a shared repository’s merge settings without owner authority',async t=>{
 const {fixture,c,guide}=await guideWorld(t,{actor:()=>({id:7,login:'dev',type:'User'})});
 fixture.repo.owner={id:99,login:'owner',type:'Organization'};
 fixture.repo.permissions.admin=false;
 const {observation}=await guide();
 assert.equal(observation.policy.completeVisibleInputs,false);
 assert.equal(observation.activation,'disabled');
 assert.deepEqual(observation.mergeMethods,{
  allow_merge_commit:fixture.repo.allow_merge_commit,allow_squash_merge:fixture.repo.allow_squash_merge,
  allow_rebase_merge:fixture.repo.allow_rebase_merge,
 });
 assert.deepEqual(observation.branchRules,{state:'OBSERVED',head:'b'.repeat(40),rules:[]});
 assert.equal(fixture.requests.filter(r=>r.path==='/user').length,2);
 assert.ok(fixture.requests.every(r=>r.method==='GET'));
 assert.equal(c.store.one('SELECT COUNT(*) n FROM works').n,0);
 delete fixture.repo.allow_merge_commit;
 const partial=await guide();
 assert.equal(partial.observation.mergeMethods,null);
 assert.match(partial.observation.conditions.join(' '),/merge-method tuple unavailable/);
 fixture.repo.owner.login='different';
 await assert.rejects(guide(),/differs from the registered target/i);
});

const rulePath='/repos/owner/repo/rules/branches/main?per_page=100&page=1';
const listPath='/repos/owner/repo/rulesets?includes_parents=true&per_page=100&page=1';
for(const blocked of [listPath,'detail','/graphql','/repos/owner/repo/branches/main/protection'])
test('administrator guidance retains independent branch rules with unavailable inventory · '+blocked,async t=>{
 const {fixture,guide}=await guideWorld(t,{denyRead:url=>url===blocked});
 fixture.rules.set(99,{...fixture.foreign,conditions:{ref_name:{include:['refs/heads/main'],exclude:[]}}});
 if(blocked==='detail')fixture.failNextDetail();
 const {observation}=await guide();
 assert.equal(observation.policy.capability.state,'matched');
 assert.equal(observation.policy.completeVisibleInputs,false);
 assert.equal(observation.policy.fingerprint,null);
 assert.equal(observation.policy.ordinary.visiblePolicyFit,'unknown');
 assert.equal(observation.policy.override.visiblePolicyFit,'unknown');
 assert.equal(observation.activation,'disabled');
 assert.deepEqual(observation.branchRules,{state:'OBSERVED',head:'b'.repeat(40),rules:[
  {sourceType:'Repository',source:'owner/repo',rulesetId:99,type:'deletion',supported:true},
 ]});
 assert.equal(fixture.requests.filter(r=>r.path===rulePath).length,1);
 assert.deepEqual(fixture.requests.slice(-3).map(r=>r.path),['/repos/owner/repo/git/ref/heads/main','/user','/repos/owner/repo']);
 assert.ok(fixture.requests.every(r=>r.method==='GET'||r.path==='/graphql'));
});

for(const fault of ['moved','actor','denied','second read','inconsistent'])test('administrator guidance refuses uncertain rules · '+fault,async t=>{
 let heads=0,users=0,collections=0;
 const {fixture,guide}=await guideWorld(t,{
  head:()=>fault==='moved'&&++heads>2?'c'.repeat(40):'b'.repeat(40),
  actor:()=>({id:fault==='actor'&&++users>1?8:7,login:'owner',type:'User'}),
  denyRead:url=>fault==='denied'?url===rulePath:fault==='second read'?url===listPath&&++collections===2:url==='/graphql',
  ...(fault==='inconsistent'?{effective:(_req,_res,send)=>send([checkRule])}:{}),
 });
 if(fault==='actor')await assert.rejects(guide(),/differs from the registered target/i);
 else{
  const {observation}=await guide();
  assert.equal(observation.branchRules.state,'UNAVAILABLE');
  assert.equal(observation.policy.completeVisibleInputs,false);
 }
 assert.equal(fixture.requests.filter(r=>r.path===rulePath).length,1);
});
test('a conflicting first classic head cannot be hidden by a denied second page',async t=>{
 let classic=0;
 const {guide}=await guideWorld(t,{
  head:()=>'c'.repeat(40),
  denyRead:url=>url==='/graphql'&&++classic===2,
 });
 const {observation}=await guide();
 assert.equal(observation.branchRules.state,'UNAVAILABLE');
 assert.equal(observation.policy.completeVisibleInputs,false);
 assert.match(observation.policy.conditions.join(' '),/Classic comparison target differs/);
 assert.equal(classic,1);
});

const checkRule={ruleset_id:72,ruleset_source_type:'Organization',ruleset_source:'owner',type:'required_status_checks',
 parameters:{strict_required_status_checks_policy:false,required_status_checks:[{context:'build',integration_id:81}]}};
function shared(fixture){
 fixture.repo.owner={id:99,login:'owner',type:'Organization'};
 fixture.repo.permissions.admin=false;
}
test('registered guidance reads effective branch rules for a non-owner without enabling either policy route',async t=>{
 const {fixture,guide,c}=await guideWorld(t,{effective:(_req,_res,send)=>send([
  checkRule,{...checkRule,type:'unknown_rule',parameters:{unexpected:'omit unknown payload'}},
 ])});
 shared(fixture);
 const {observation}=await guide();
 assert.ok(fixture.requests.some(r=>r.path===rulePath));
 const {branchRules,policy}=observation;
 assert.equal(branchRules.state,'OBSERVED');assert.equal(branchRules.head,'b'.repeat(40));
 assert.equal(branchRules.rules.length,2);
 assert.deepEqual(branchRules.rules[0],{sourceType:'Organization',source:'owner',rulesetId:72,
  type:'required_status_checks',supported:true,parameters:checkRule.parameters});
 assert.equal(branchRules.rules[1].supported,false);assert.doesNotMatch(JSON.stringify(branchRules),/omit unknown payload/);
 assert.equal(policy.ordinary.state,'unknown');assert.equal(policy.override.state,'unknown');
 assert.equal(policy.completeVisibleInputs,false);assert.equal(observation.activation,'disabled');
 assert.ok(fixture.requests.every(r=>r.method==='GET'));
 assert.equal(c.store.one('SELECT COUNT(*) n FROM works').n,0);
});

for(const fault of ['denied','moved','wrong source','identity drift','unavailable page'])test('shared branch guidance · '+fault,async t=>{
 let reads=0,users=0;
 const {fixture,guide}=await guideWorld(t,{
  head:()=>fault==='moved'&&++reads>1?'c'.repeat(40):'b'.repeat(40),
  actor:()=>({id:fault==='identity drift'&&++users>1?8:7,type:'User',login:'dev'}),
  effective:(_req,res,send)=>{
   if(fault==='denied')return send({private:'never display'},403);
   if(fault==='unavailable page')res.setHeader('Link','<https://example.invalid/page>; rel="next"');
   send([fault==='wrong source'?{...checkRule,ruleset_source:'different'}:checkRule]);
  },
 });
 shared(fixture);
 if(fault==='identity drift')await assert.rejects(guide(),/differs from the registered target/i);
 else{
  const {observation}=await guide();
  assert.equal(observation.branchRules.state,'UNAVAILABLE');assert.ok(observation.branchRules.reason);
  assert.equal(Object.hasOwn(observation.branchRules,'rules'),false);
  assert.doesNotMatch(JSON.stringify(observation),/never display/);
  assert.equal(observation.mergeMethods.allow_rebase_merge,fixture.repo.allow_rebase_merge);
 }
 assert.equal(fixture.requests.filter(r=>r.path===rulePath).length,1);
});

for(const repeated of [true,false])test('shared branch rule identity across pages · repeated='+repeated,async t=>{
 const {fixture,guide}=await guideWorld(t,{effective:(req,res,send)=>{
  if(req.url===rulePath){
   res.setHeader('Link','<https://api.github.com/repos/owner/repo/rules/branches/main?per_page=100&page=2>; rel="next"');
   return send([checkRule]);
  }
  send([{...checkRule,ruleset_id:repeated?72:73,parameters:{...checkRule.parameters,strict_required_status_checks_policy:true}}]);
 }});
 shared(fixture);
 const {observation:{branchRules}}=await guide();
 assert.equal(fixture.requests.filter(r=>r.path.includes('/rules/branches/')).length,2);
 assert.equal(branchRules.state,repeated?'UNAVAILABLE':'OBSERVED');
 if(!repeated)assert.deepEqual(branchRules.rules.map(r=>r.rulesetId),[72,73]);
});

test('a stopped shared rule read does not continue to another identity or return partial observations', {timeout:5000},async t=>{
 const {fixture,guide}=await guideWorld(t);shared(fixture);
 const hold=fixture.holdNext(rulePath,'GET'),abort=new AbortController(),reason=Error('Cancelled by developer');
 const rejected=assert.rejects(guide('main',abort.signal),error=>error===reason);
 try{await hold.entered;abort.abort(reason);await rejected;}finally{hold.release();}
 assert.equal(fixture.requests.at(-1).path,rulePath);
});

test('a stopped GitHub branch read does not return partial observations', {timeout:5000}, async t=>{
 const {fixture,c,targetId}=await guideWorld(t);
 const hold=fixture.holdNext('/repos/owner/repo/git/ref/heads/main','GET'),abort=new AbortController(),reason=Error('Owner stopped the branch read');
 const pending=c.guideRepositoryConfiguration({targetId,branch:'main',signal:abort.signal});
 const rejected=assert.rejects(pending,error=>error===reason);
 try {await hold.entered;abort.abort(reason);await rejected;} finally {hold.release();}
 assert.deepEqual(fixture.requests.map(({method,path})=>[method,path]),[['GET','/repos/owner/repo/git/ref/heads/main']]);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM runs').n,0);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM works').n,0);
 const current=await c.guideRepositoryConfiguration({targetId,branch:'main'});
 assert.equal(current.branch,'main');
 assert.equal(current.targetId,targetId);
 assert.ok(current.observation.policy);
});
test('actual Controller guidance observes current normalized active rules and merge tuple; audit distinguishes external drift from retained desired recommendation',{timeout:5000},async()=>{const f=await configurationServer(),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-config-guide-'))),c=await openController({installationHome:path.join(root,'home')});let passed=false;try{const t=c.registerRepositoryConfigurationTarget({target:configurationTarget});configureOwnedRepositoryConfigurationFixture(c,{origin:f.origin,token:'fixture-original'});const p=await c.previewRepositoryConfiguration({targetId:t.targetId,profile:configurationProfile()});assert.equal((await c.applyRepositoryConfiguration({planId:p.planId})).phase,'CONFIRMED');const before=f.requests.filter(r=>['POST','PUT','PATCH'].includes(r.method)&&r.path!=='/graphql').length,guide=await c.guideRepositoryConfiguration({targetId:t.targetId,branch:'main'});assert.ok(guide.observation.policy,JSON.stringify(guide));assert.equal(guide.observation.policy.completeVisibleInputs,true,JSON.stringify(guide));assert.equal(guide.observation.policy.applicableSetKeys.length,1);assert.equal(guide.observation.mergeMethods.allow_rebase_merge,true);assert.equal(guide.observation.policy.classic.visibility,'not-established');const actual=[...f.rules.values()].find(r=>r.id!==99);actual.enforcement='disabled';f.repo.allow_rebase_merge=false;const drift=await c.auditRepositoryConfiguration({planId:p.planId});assert.equal(drift.complete,false);assert.ok(drift.unknowns.length);const current=await c.guideRepositoryConfiguration({targetId:t.targetId,branch:'main'});assert.equal(current.observation.policy.applicableSetKeys.length,0);assert.equal(current.observation.mergeMethods.allow_rebase_merge,false);assert.equal(c.inspectRepositoryConfiguration(p.planId).plan.profile.ruleset.enforcement,'active');const missing=await c.guideRepositoryConfiguration({targetId:t.targetId,branch:'missing'});assert.equal(missing.observation.policy,null);assert.ok(missing.observation.conditions.length);assert.equal(f.requests.filter(r=>['POST','PUT','PATCH'].includes(r.method)&&r.path!=='/graphql').length,before);passed=true;}finally{await c.close();await f.close();if(passed)await fs.rm(root,{recursive:true,force:true});else console.error('Retained config guide '+root);}});
