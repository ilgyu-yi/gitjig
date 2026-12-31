import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectionFixture,HEAD} from './repository-inspect-fixture.mjs';
import {createOwnedRepositoryInspectionFixture,openRepositoryInspector,validateRepositoryInspectionTarget} from '../../dist/platform/repository-inspect.js';
import {repositoryApiBase} from '../../dist/platform/repository-inspect-transport.js';
import {selectRepositoryInspection} from '../../dist/platform/repository-observation.js';
test('inspection admits literal nested refs and rejects expressions independently of the provider',()=>{
 for(const provider of ['github','gitea','gitlab']){
  const base=provider==='github'?undefined:'https://forge.example/api/'+(provider==='gitea'?'v1':'v4');
  const select=branch=>selectRepositoryInspection(provider,'owner','repo',base,branch);
  for(const name of ['release/*','main~1','a..b','space here','@{1}','bad.lock/head','branch.','a//b','\ud800'])
   assert.throws(()=>select(name),/branch/);
  for(const name of ['한글/기능','topic./literal','active@v2'])
   assert.equal(select(name).branch,name);
 }
});
test('unusable defaults preserve native inventory and explicit branch reads while drift still stops inspection',async()=>{
 for(const provider of ['gitea','gitlab']){
  let value;
  const f=await inspectionFixture(provider,{intercept:({relative,send})=>{
   if(relative!=='/repos/owner/repo'&&!/^\/projects\/[^/]+$/u.test(relative))return;
   send({id:9,full_name:'owner/repo',path_with_namespace:'group/subgroup/repo',default_branch:value()});return true;
  }});
  try{
   const inspector=createOwnedRepositoryInspectionFixture({provider,apiBase:f.apiBase,token:'fixture-only-token'});
   const inspect=branch=>inspector.inspect({owner:f.namespace,repository:'repo',branch});
   for(const invalid of [undefined,'x'.repeat(2049),{hidden:'private-body'},'release/*']){
    value=()=>invalid;
    const start=f.requests.length,view=await inspect();
    assert.equal(view.status,'PARTIAL');assert.equal(view.observations.branch.state,'UNAVAILABLE');
    assert.equal(view.observations.protectionInventory.state,'OBSERVED');
    assert.equal(view.repository.defaultBranch,null);
    assert.ok(f.requests.slice(start).every(r=>!r.path.includes('/branches/')));
    const explicit=await inspect(f.selected);
    assert.equal(explicit.status,'OBSERVED');assert.equal(explicit.observations.branch.value.head,HEAD);
    assert.doesNotMatch(JSON.stringify(explicit),/private-body/);
   }
   const drift=[undefined,'release/*'];value=()=>drift.shift();
   await assert.rejects(inspect(f.selected),/identity changed/);
  }finally{await f.close();}
 }
});
test('native Gitea/GitLab observations preserve distinct fields, nested namespace, capped pagination and private body exclusion',async t=>{
 for(const provider of ['gitea','gitlab']){
  const f=await inspectionFixture(provider);try{
   const view=await f.inspect();assert.equal(view.status,'OBSERVED');assert.equal(view.repository.id,9);assert.equal(view.repository.fullName,f.namespace+'/repo');assert.equal(view.observations.branch.value.head,HEAD);assert.equal(view.observations.protectionInventory.value.length,2);if(provider==='gitlab')assert.ok(f.requests.some(r=>r.path.includes('page=3')),'Probe beyond capped GitLab pages reaches explicit empty page');else{const inventory=f.requests.filter(r=>r.path.includes('/branch_protections'));assert.equal(inventory.length,1);assert.equal(inventory[0].path,'/forge/api/v1/repos/owner/repo/branch_protections');}assert.ok(f.requests.every(r=>r.method==='GET'));assert.equal(JSON.stringify(view).includes('server-secret'),false);assert.equal(JSON.stringify(view).includes('fixture-only-token'),false);
   if(provider==='gitea'){assert.ok(f.requests.every(r=>r.authorization==='token fixture-only-token'&&!r.privateToken));assert.equal(view.observations.effectiveRule.value.rule_name.value,'feature/*');assert.equal(view.observations.effectiveRule.value.block_admin_merge_override.value,false);assert.equal(view.observations.effectiveRule.value.require_signed_commits.state,'UNAVAILABLE');}
   else{assert.ok(f.requests.every(r=>r.privateToken==='fixture-only-token'&&!r.authorization));assert.ok(f.requests.some(r=>r.path.includes('group%2Fsubgroup%2Frepo')));assert.ok(f.requests.some(r=>r.path.includes('/projects/9/')));const protectedRule=view.observations.protectionInventory.value[0];assert.equal(protectedRule.inherited.value,true);assert.deepEqual(protectedRule.merge_access_levels.value[0].user_id,{state:'OBSERVED',value:null});assert.equal(view.observations.approvalRules.value[0].approvals_required.value,3);assert.equal(view.observations.approvalRules.value[0].contains_hidden_groups.value,true);assert.equal(view.observations.approvalSettings.value.merge_requests_author_approval.value,false);}
   assert.match(view.scope,/No merge permission/);assert.ok(view.limitations.some(l=>l.includes('non-atomic')));
  }finally{await f.close();}
 }
});
test('later-page failure, repeated identities and ignored page arguments never return a successful inventory prefix',async()=>{
 for(const provider of ['gitea','gitlab'])for(const options of provider==='gitea'?[{duplicate:true}]:[{pageError:true},{duplicate:true},{ignoredPage:true}]){
  const f=await inspectionFixture(provider,options);try{const view=await f.inspect();assert.equal(view.status,'PARTIAL');assert.equal(view.observations.protectionInventory.state,'UNAVAILABLE');assert.equal(Object.hasOwn(view.observations.protectionInventory,'value'),false);assert.ok(f.requests.length<20);}finally{await f.close();}
 }
});
test('unavailable approval/protection/branch endpoints and omitted or wrongly typed fields are explicit, never empty or false',async()=>{
 for(const provider of ['gitea','gitlab'])for(const status of [401,403,404]){
  const f=await inspectionFixture(provider,{intercept:({relative,send})=>{if(relative.endsWith('/branch_protections')||relative.endsWith('/approval_rules')){send({secret:'server-secret'},status);return true;}}});
  try{const view=await f.inspect(),field=provider==='gitea'?view.observations.protectionInventory:view.observations.approvalRules;assert.equal(view.status,'PARTIAL');assert.equal(field.state,'UNAVAILABLE');assert.match(field.reason,new RegExp(String(status)));assert.equal(JSON.stringify(view).includes('server-secret'),false);}finally{await f.close();}
 }
 const f=await inspectionFixture('gitea',{branchPatch:{required_approvals:'0',effective_branch_protection_name:undefined,protected:undefined}});try{const v=await f.inspect();assert.equal(v.observations.branch.value.fields.required_approvals.state,'UNAVAILABLE');assert.equal(v.observations.branch.value.fields.protected.state,'UNAVAILABLE');assert.equal(v.observations.effectiveRule.state,'UNAVAILABLE');}finally{await f.close();}
});
test('repository/actor/branch identity drift refuses the observation, while branch paths remain exactly encoded',async()=>{
 for(const provider of ['gitea','gitlab'])for(const options of [{wrongRepository:true},{drift:true},{branchDrift:true}]){
  const f=await inspectionFixture(provider,options);try{await assert.rejects(f.inspect(),/differs|changed/);assert.ok(f.requests.length<20);}finally{await f.close();}
 }
});
test('foreign or scope-changing continuation is refused before any credential forwarding',async()=>{
 let leaked=0;const {createServer}=await import('node:http');const foreign=createServer((_req,res)=>{leaked++;res.end('[]');});await new Promise(r=>foreign.listen(0,'127.0.0.1',r));
 try{for(const variant of ['foreign','path','scope','skip','duplicate','conflict']){
  const f=await inspectionFixture('gitlab',{intercept:({url,relative,send})=>{if(!relative.endsWith('/protected_branches'))return;const next=new URL(url.href);next.protocol='http:';next.host='127.0.0.1:'+foreign.address().port;next.searchParams.set('page','2');if(variant!=='foreign')next.host=url.host;if(variant==='path')next.pathname+='/other';if(variant==='scope')next.searchParams.set('search','hidden');if(variant==='skip')next.searchParams.set('page','3');if(variant==='duplicate')next.searchParams.append('page','2');send([{id:21,name:'main'}],200,{link:'<'+next.href+'>; rel="next"',...(variant==='conflict'?{'x-next-page':''}:{})});return true;}});
  try{const v=await f.inspect();assert.equal(v.status,'PARTIAL');assert.equal(v.observations.protectionInventory.state,'UNAVAILABLE');assert.equal(f.requests.filter(r=>r.path.includes('/protected_branches')).length,1);}finally{await f.close();}
 }}finally{await new Promise(r=>foreign.close(r));}assert.equal(leaked,0);
});
for (const provider of ['gitea','gitlab']) {
 test(provider+' inspection shares one operation allowance across native requests and retains shorter request choices', async t=>{
  const f=await inspectionFixture(provider);
  t.after(()=>f.close());
  const deadlines=t.mock.method(AbortSignal,'timeout'),timers=t.mock.method(globalThis,'setTimeout');
  for(const requestTimeoutMs of [undefined,2345]){
   const before=f.requests.length;
   const view=await f.inspect(requestTimeoutMs?{requestTimeoutMs}:{});
   assert.equal(view.status,'OBSERVED');
   const calls=f.requests.length-before;
   assert.ok(calls>4);
   assert.equal(timers.mock.calls.filter(c=>c.arguments[1]===(requestTimeoutMs??120000)).length,calls);
  }
  assert.deepEqual(deadlines.mock.calls.map(c=>c.arguments[0]),Array(2).fill(Number(process.env.GITJIG_HOSTED_OPERATION_MS??3600000)));
 });
 test(provider+' inspection stops the operation when a deadline interrupts an optional endpoint', async t=>{
  const expiry=new AbortController();
  t.mock.method(AbortSignal,'timeout',()=>expiry.signal);
  let interrupted;
  const f=await inspectionFixture(provider,{intercept:({relative,requests})=>{
   if(relative.includes('protected_branches')||relative.includes('branch_protections')){
    interrupted=requests.length;
    expiry.abort(new DOMException('Private deadline marker','TimeoutError'));
    return true;
   }
  }});
  t.after(()=>f.close());
  await assert.rejects(f.inspect(),{message:'Repository operation deadline exceeded'});
  assert.ok(interrupted>1);assert.equal(f.requests.length,interrupted);
 });
}
test('global request/byte/item bounds, response limits and cancellation produce no falsely complete observation',async()=>{
 for(const limits of [{pages:1},{collectionBytes:1},{collectionItems:1},{responseBytes:1}]){const f=await inspectionFixture('gitea');try{await assert.rejects(f.inspect(limits),/limit|unavailable/);if(limits.pages)assert.ok(f.requests.length<=limits.pages);}finally{await f.close();}}
 const f=await inspectionFixture('gitlab');try{const abort=new AbortController();abort.abort();await assert.rejects(f.inspect({},abort.signal));assert.equal(f.requests.length,0);}finally{await f.close();}
});
test('production bases and credentials reject cleartext, aliases/escapes, unknown providers and control-bearing input before requests',()=>{
 for(const base of ['http://127.0.0.1/api/v1','https://u:p@forge.example/api/v1','https://forge.example/api/v1?token=x','https://forge.example/p/../api/v1','https://forge.example/%61pi/v1','https://forge.example/api/v4','https://forge.example/api/v1#'])assert.throws(()=>openRepositoryInspector({provider:'gitea',apiBase:base,token:'fixture'}));
 for(const token of ['', 'line\nvalue','space value'])assert.throws(()=>openRepositoryInspector({provider:'gitea',apiBase:'https://forge.example/api/v1',token}));
 assert.equal(repositoryApiBase('gitlab','https://forge.example/team.v2/api/v4/').pathname,'/team.v2/api/v4');assert.throws(()=>validateRepositoryInspectionTarget('gitea','owner/sub','repo'));assert.throws(()=>validateRepositoryInspectionTarget('gitlab','group/..','repo'));assert.throws(()=>validateRepositoryInspectionTarget('gitlab','group','repo','line\nbranch'));
});
test('GitLab collection retains earlier continuation and terminal claims across capped pages',async()=>{
 for(const [kind,count] of [['next',2],['link-next',2],['link-last',2],['early-end',2],['past-end',2],
    ['changed-last',2],['missing-last',3],['total-conflict',1],['complete',3],['headerless',3]]){
  const pages=[];
  const f=await inspectionFixture('gitlab',{intercept:({url,res,relative,send})=>{
   if(!relative.endsWith('/protected_branches'))return;
   const page=Number(url.searchParams.get('page'));pages.push(page);
   if(page===1){
    if(kind==='next'||kind==='total-conflict')res.setHeader('x-next-page','2');
    if(kind==='total-conflict')res.setHeader('x-total','1');
    if(kind==='past-end')res.setHeader('x-next-page','');
    if(kind==='complete')res.setHeader('x-total-pages','2');
    if(['missing-last','early-end','changed-last'].includes(kind))res.setHeader('x-total-pages','3');
    if(kind.startsWith('link-')){
     const target=new URL(url.pathname+url.search,f.apiBase);
     target.searchParams.set('page',kind==='link-next'?'2':'3');
     res.setHeader('Link','<'+target.href+'>; rel="'+kind.slice(5)+'"');
    }
   }
   if(page===2){
    if(kind==='next'||kind.startsWith('link-')){send([]);return true;}
    if(kind==='early-end'||kind==='complete')res.setHeader('x-next-page','');
    if(kind==='changed-last')res.setHeader('x-total-pages','2');
   }
  }});
  try{
   const view=await f.inspect(),inventory=view.observations.protectionInventory;
   const valid=kind==='complete'||kind==='headerless';
   assert.equal(view.status,valid?'OBSERVED':'PARTIAL',kind);
   assert.equal(inventory.state,valid?'OBSERVED':'UNAVAILABLE',kind);
   if(valid)assert.equal(inventory.value.length,2);
   else assert.equal(inventory.value,undefined);
   assert.deepEqual(pages,Array.from({length:count},(_,i)=>i+1),kind);
  }finally{await f.close();}
 }
});
test('early empty page or explicit end cannot hide declared later pages',async()=>{
 for(const headers of [{'x-total-pages':'2'},{'x-total-pages':'2','x-next-page':''},{'x-next-page':'2'}]){
  const f=await inspectionFixture('gitlab',{intercept:({relative,send})=>{if(relative.endsWith('/protected_branches')){send([],200,headers);return true;}}});
  try{const result=await f.inspect();assert.equal(result.status,'PARTIAL');assert.equal(result.observations.protectionInventory.state,'UNAVAILABLE');assert.equal(f.requests.filter(r=>r.path.includes('/protected_branches')).length,1);}finally{await f.close();}
 }
 const f=await inspectionFixture('gitea',{intercept:({url,relative,send})=>{if(!relative.endsWith('/branch_protections'))return;const later=new URL(url.href);later.searchParams.set('page','2');send([],200,{link:'<'+later.href+'>; rel="last"'});return true;}});
 try{const result=await f.inspect();assert.equal(result.observations.protectionInventory.state,'UNAVAILABLE');}finally{await f.close();}
});
test('operation-global bytes and items stop dispatch immediately at inventory overflow, including failed JSON bodies',async()=>{
 const baseline=await inspectionFixture('gitlab');let byteLimit;try{const view=await baseline.inspect();byteLimit=view.receipts.slice(0,3).reduce((n,r)=>n+r.bodyBytes,0)+1;}finally{await baseline.close();}
 for(const [limits,lastPage] of [[{collectionItems:1},2],[{collectionBytes:byteLimit},1]]){
  const f=await inspectionFixture('gitlab');try{await assert.rejects(f.inspect(limits),/Operation-global.*limit/);assert.equal(f.requests.length,lastPage+3);assert.match(f.requests.at(-1).path,new RegExp('/protected_branches.*page='+lastPage+'$'));assert.equal(f.requests.some(r=>r.path.includes('/approval')),false);}finally{await f.close();}
 }
 const f=await inspectionFixture('gitlab',{intercept:({relative,send})=>{if(relative.endsWith('/protected_branches')){send('not-json '.repeat(1000));return true;}}});try{await assert.rejects(f.inspect({collectionBytes:byteLimit}),/Operation-global.*byte/);assert.equal(f.requests.length,4);}finally{await f.close();}
});

for (const [label, branchPatch] of [
 ['approval count', {required_approvals: 9}],
 ['unprotected branch naming a rule', {protected: false}],
 ['missing protection flag with contradictory approvals', {protected: undefined, required_approvals: 9}],
]) test('inconsistent Gitea branch and effective rule stay unavailable · ' + label, async () => {
 const f = await inspectionFixture('gitea', {branchPatch});
 try {
  const view = await f.inspect(), {branch, protectionInventory, effectiveRule} = view.observations;
  assert.equal(view.status, 'PARTIAL');
  assert.equal(effectiveRule.state, 'UNAVAILABLE');
  assert.match(effectiveRule.reason, /disagree/);
  assert.equal(branch.value.fields.effective_branch_protection_name.value, 'feature/*');
  assert.equal(protectionInventory.value[1].required_approvals.value, 2);
  assert.equal(f.requests.filter(r => r.path.includes('/branch_protections')).length, 1);
 } finally { await f.close(); }
});
test('Gitea keeps an explicit unprotected result distinct from missing protection metadata', async () => {
 const branchPatch = {protected: false, effective_branch_protection_name: ''};
 const f = await inspectionFixture('gitea', {branchPatch});
 try {
  const unprotected = await f.inspect();
  assert.equal(unprotected.status, 'OBSERVED');
  assert.equal(unprotected.observations.branch.value.fields.protected.value, false);
  assert.equal(unprotected.observations.effectiveRule.state, 'UNAVAILABLE');
  branchPatch.protected = undefined;
  branchPatch.effective_branch_protection_name = 'feature/*';
  const named = await f.inspect();
  assert.equal(named.status, 'OBSERVED');
  assert.equal(named.observations.branch.value.fields.protected.state, 'UNAVAILABLE');
  assert.equal(named.observations.effectiveRule.value.rule_name.value, 'feature/*');
 } finally { await f.close(); }
});
test('live request cancellation joins the read path without subsequent endpoint dispatch',async()=>{
 let entered;const arrived=new Promise(resolve=>{entered=resolve;});const f=await inspectionFixture('gitea',{intercept:({relative})=>{if(relative==='/user'){entered();return true;}}}),abort=new AbortController();
 try{const task=f.inspect({},abort.signal),outcome=assert.rejects(task,/cancelled|aborted/i);await arrived;abort.abort();await outcome;assert.equal(f.requests.length,1);}finally{await f.close();}
});
test('Gitea complete inventory uses exactly one unpaginated GET and refuses undeclared continuation or incomplete metadata',async()=>{
 for(const [rows,headers] of [[[{rule_name:'main'}],{'x-next-page':'2'}],[[{rule_name:'main'}],{'x-page':'2'}],[[{rule_name:'main'}],{'x-total-pages':'2'}],[[{rule_name:'main'}],{'x-total-count':'2'}],[[{rule_name:'main'}],{'x-total-count':'invalid'}],[[{rule_name:'main'},{rule_name:'main'}],{}],[[{}],{}],[{},{}]]){
  const f=await inspectionFixture('gitea',{intercept:({relative,send})=>{if(relative.endsWith('/branch_protections')){send(rows,200,headers);return true;}}});
  try{const view=await f.inspect();assert.equal(view.observations.protectionInventory.state,'UNAVAILABLE');assert.equal(view.status,'PARTIAL');assert.equal(f.requests.filter(r=>r.path.includes('/branch_protections')).length,1);assert.equal(f.requests.some(r=>r.path.includes('page=')),false);}finally{await f.close();}
 }
 for(const rows of [[],[{branch_name:'main',required_approvals:0}]]){
  const f=await inspectionFixture('gitea',{branchPatch:{protected:false,effective_branch_protection_name:''},intercept:({relative,send})=>{if(relative.endsWith('/branch_protections')){send(rows,200,{'x-total-count':String(rows.length)});return true;}}});
  try{const view=await f.inspect();assert.equal(view.observations.protectionInventory.state,'OBSERVED');assert.equal(view.observations.protectionInventory.value.length,rows.length);assert.equal(f.requests.filter(r=>r.path.includes('/branch_protections')).length,1);}finally{await f.close();}
 }
});
test('Gitea inventory never follows a server-supplied collection link or forwards the credential',async()=>{
 const {createServer}=await import('node:http');let leaked=0;const foreign=createServer((_req,res)=>{leaked++;res.end('[]');});await new Promise(r=>foreign.listen(0,'127.0.0.1',r));
 const f=await inspectionFixture('gitea',{intercept:({relative,send})=>{if(relative.endsWith('/branch_protections')){send([{rule_name:'main'}],200,{link:'<http://127.0.0.1:'+foreign.address().port+'/other>; rel="next"'});return true;}}});
 try{const view=await f.inspect();assert.equal(view.observations.protectionInventory.state,'UNAVAILABLE');assert.equal(f.requests.filter(r=>r.path.includes('/branch_protections')).length,1);assert.equal(leaked,0);}finally{await f.close();await new Promise(r=>foreign.close(r));}
});
