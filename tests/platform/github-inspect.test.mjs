import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { GitHubReadClient } from '../../dist/platform/github-read-client.js';
import { nativeJsonTransport } from '../../dist/platform/github-transport.js';
import { fixedClassicTransport } from '../../dist/platform/github-classic.js';
import { inspectGitHubRepository } from '../../dist/platform/github-inspect.js';

const branchPath='/repos/owner/repo/branches/topic%2Fone';
const secret='private-body-canary';
const head='b'.repeat(40);
const rule={ruleset_id:22,ruleset_source_type:'Organization',ruleset_source:'owner',type:'pull_request',
  parameters:{required_approving_review_count:2,require_code_owner_review:false,dismiss_stale_reviews_on_push:true,
    require_last_push_approval:true,required_review_thread_resolution:false}};
function inspection(options={}) {
  const requests=[],seen=new Map();
  const limits={requestTimeoutMs:1000,responseBytes:8192,pages:20,collectionBytes:65536,collectionItems:100,...options.limits};
  const read=async url=>{
    const path=url.pathname+url.search;
    requests.push(path);
    const occurrence=(seen.get(path)??0)+1;
    seen.set(path,occurrence);
    const response=(status,data,extra)=>({status,data,requestId:secret,visibility:{private:secret},bodyBytes:100,bodyHash:'d'.repeat(64),link:null,...extra});
    const supplied=options.intercept?.(path,occurrence,response);
    if(supplied)return supplied;
    if(path==='/user')return response(200,{id:7,type:'User',login:'developer',email:secret,plan:{name:secret}});
    if(path==='/repos/owner/repo')return response(200,{id:9,full_name:'owner/repo',default_branch:'topic/one',allow_merge_commit:false,
      description:secret,clone_url:'https://'+secret+'@example.invalid/owner/repo'});
    if(path===branchPath)return response(200,{name:'topic/one',commit:{sha:head,author:{email:secret}},protected:true});
    if(path.endsWith('/protection'))return response(404,{message:secret});
    if(path.includes('/rulesets?'))return response(200,[{id:22,source_type:'Organization',source:'owner',
      target:'branch',name:'release',enforcement:'active',_links:{self:secret}}]);
    if(path.includes('/rules/branches/'))return response(200,[rule,{...rule,type:'unknown',parameters:{hidden:secret}}]);
    throw Error('Unexpected read');
  };
  const client=new GitHubReadClient('https://api.github.com',read,limits);
  return {requests,inspect:(...args)=>inspectGitHubRepository(client,'owner','repo',...args)};
}

test('standalone GitHub inspection only returns selected actor, repository, branch and rule fields',async()=>{
  const {inspect,requests}=inspection(),result=await inspect();
  assert.doesNotMatch(JSON.stringify(result),/private-body-canary/);
  assert.equal(result.apiBase,'https://api.github.com');
  assert.equal(result.provider,'github.com');
  assert.equal(result.observations.branch.value.head,head);
  assert.equal(result.observations.repository.data.allow_merge_commit,false);
  assert.equal(result.observations.rulesets.items[0].name,'release');
  const rules=result.observations.effectiveBranchRules;
  assert.deepEqual(rules.items[0].parameters,rule.parameters);
  assert.equal(rules.items[1].supported,false);
  assert.equal(result.observations.classicTargetProtection.status,404);
  assert.equal(result.observations.classicTargetProtection.state,'UNAVAILABLE');
  assert.equal(result.observations.classicInventory.status,'unavailable');
  assert.ok(result.receipts.every(r=>r.bodyHash==='d'.repeat(64)));
  assert.equal(result.receipts.length,requests.length);
  for(const route of ['/user','/repos/owner/repo',branchPath])assert.equal(requests.filter(path=>path===route).length,2);
});

test('a missing branch cannot be certified by an empty rule response',async()=>{
  const {requests,inspect}=inspection({intercept:(path,_,send)=>path===branchPath?send(404,{message:secret}):undefined});
  const result=await inspect();
  assert.equal(result.status,'PARTIAL');
  assert.equal(result.observations.branch.state,'UNAVAILABLE');
  assert.equal(result.observations.effectiveBranchRules.state,'UNAVAILABLE');
  assert.equal(Object.hasOwn(result.observations.effectiveBranchRules,'items'),false);
  assert.equal(result.observations.rulesets.state,'OBSERVED');
  assert.ok(requests.every(path=>!path.includes('/rules/branches/')&&!path.endsWith('/protection')));
  assert.doesNotMatch(JSON.stringify(result),/private-body-canary/);
});

test('classic obligations retain observed false, zero and per-check sources without raw bodies',async()=>{
  const {inspect}=inspection({intercept:(path,_,send)=>path.endsWith('/protection')?send(200,{
    required_pull_request_reviews:{required_approving_review_count:0,dismiss_stale_reviews:false,dismissal_restrictions:{users:[secret]}},
    required_status_checks:{strict:false,contexts:['build'],checks:[{context:'build',app_id:42,details:secret}]},
    allow_force_pushes:{enabled:false,url:secret},enforce_admins:{enabled:0},restrictions:{users:[{email:secret}]},
  }):undefined});
  const view=await inspect(),settings=view.observations.classicTargetProtection.data;
  assert.equal(settings.allow_force_pushes,false);assert.equal(settings.enforce_admins.state,'UNAVAILABLE');
  assert.equal(settings.required_pull_request_reviews.required_approving_review_count,0);
  assert.equal(settings.required_status_checks.strict,false);
  assert.deepEqual(settings.required_status_checks.checks,[{context:'build',app_id:42}]);
  assert.doesNotMatch(JSON.stringify(view),/private-body-canary/);
});

test('incomplete rule-set inventory keeps independently observed requirements and scope',async()=>{
  const {inspect}=inspection({intercept:(path,_,send)=>path.includes('/rulesets?')?send(403,{message:secret}):undefined});
  const result=await inspect();
  assert.equal(result.status,'PARTIAL');
  assert.equal(result.observations.rulesets.state,'UNAVAILABLE');
  assert.equal(Object.hasOwn(result.observations.rulesets,'items'),false);
  assert.equal(result.observations.effectiveBranchRules.items[0].parameters.required_approving_review_count,2);
  assert.doesNotMatch(JSON.stringify(result),/private-body-canary/);
});

for(const fault of ['actor','repository','head','default branch','lost branch'])test('GitHub inspection rechecks '+fault,async()=>{
  const {inspect,requests}=inspection({intercept:(path,n,send)=>{
    if(n!==2)return;
    if(path==='/user'&&fault==='actor')return send(200,{id:8,type:'User',login:'developer'});
    if(path==='/repos/owner/repo')return send(200,{id:fault==='repository'?12:9,full_name:'owner/repo',
      default_branch:fault==='default branch'?'different':'topic/one',allow_merge_commit:false});
    if(path===branchPath&&fault==='lost branch')return send(404,{message:secret});
    if(path===branchPath&&fault==='head')return send(200,{name:'topic/one',commit:{sha:'c'.repeat(40)},protected:true});
  }});
  await assert.rejects(inspect(),/changed/);
  assert.equal(requests.at(-1),fault==='actor'?'/user':fault.includes('repository')||fault==='default branch'?'/repos/owner/repo':branchPath);
});

for(const [kind,name] of [['missing',null],['pattern','release/*'],['oversized','x'.repeat(1025)]])
test(kind+' default keeps GitHub inventory without branch dispatch',async()=>{
  const {inspect,requests}=inspection({intercept:(path,_,send)=>path==='/repos/owner/repo'
    ?send(200,{id:9,full_name:'Owner/Repo',default_branch:name}):path.includes('/rulesets?')?send(200,[]):undefined});
  const result=await inspect();
  assert.equal(result.repository.fullName,'Owner/Repo');assert.equal(result.repository.branch,null);
  assert.equal(result.observations.repository.data.default_branch,null);
  assert.equal(result.status,'PARTIAL');
  assert.equal(result.observations.branch.state,'UNAVAILABLE');assert.deepEqual(result.observations.rulesets.items,[]);
  assert.ok(requests.every(path=>!path.includes('/branches/')));
});

test('an explicit GitHub branch still detects drift between two unusable defaults',async()=>{
  const {inspect,requests}=inspection({intercept:(path,count,send)=>path==='/repos/owner/repo'
    ? send(200,{id:9,full_name:'owner/repo',default_branch:count===1?undefined:{hidden:secret}}):undefined});
  await assert.rejects(inspect('topic/one'),/repository changed/);
  assert.equal(requests.filter(path=>path===branchPath).length,2);
});

test('only complete rule collections are projected, without unknown fields or duplicate rule identities',async()=>{
  for(const duplicate of [true,false]){
    const {inspect,requests}=inspection({intercept:(path,_,send)=>!path.includes('/rules/branches/')?undefined:
      duplicate?send(200,[rule,rule]):send(200,[rule],{link:'<https://foreign.invalid/'+secret+'>; rel="next"'})});
    const result=await inspect();
    assert.equal(result.observations.effectiveBranchRules.state,'UNAVAILABLE');
    assert.equal(result.status,'PARTIAL');assert.equal(requests.filter(v=>v.includes('/rules/branches/')).length,1);
    assert.doesNotMatch(JSON.stringify(result),/private-body-canary|required_approving_review_count/);
  }
});

test('aggregate limits stop before another dispatch, including failed and partially read collections',async()=>{
  for(const [limits,last] of [[{collectionItems:2},'/rules/branches/'],[{collectionBytes:599},'/protection'],[{pages:4},'/rulesets?']]){
    const {requests,inspect}=inspection({limits});
    await assert.rejects(inspect(),/inspection .*limit/);assert.ok(requests.at(-1).includes(last));
  }
  const {inspect,requests}=inspection({intercept:path=>{if(path.includes('/rulesets?'))throw Error(secret);}});
  await assert.rejects(inspect(),/response unavailable or incomplete/);assert.equal(requests.length,4);
});

test('an invalid branch refuses before the first credentialed read',async()=>{
  const {inspect,requests}=inspection();
  await assert.rejects(inspect('..'),/branch/);assert.deepEqual(requests,[]);
});

for (const key of ['enforcement','target']) test('unrecognized rule-set '+key+' cannot be reported as visible policy',async()=>{
  const {inspect}=inspection({intercept:(path,_,send)=>path.includes('/rulesets?')?send(200,[
    {id:22,source_type:'Organization',source:'owner',name:'release',target:'branch',enforcement:'active',[key]:secret},
  ]):undefined});
  const result=await inspect();
  assert.equal(result.status,'PARTIAL');assert.equal(result.observations.rulesets.state,'UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(result),/private-body-canary/);
});

for(const scope of ['classic','effective'])test('nested '+scope+' checks count toward inspection limits',async()=>{
  const {inspect,requests}=inspection({limits:{collectionItems:1},intercept:(path,_,send)=>{
    if(path.includes('/rulesets?'))return send(200,[]);
    if(path.includes('/rules/branches/'))return send(200,scope==='classic'?[]:[{...rule,type:'required_status_checks',parameters:{
      strict_required_status_checks_policy:false,required_status_checks:[{context:'unit'},{context:'build'}]}}]);
    if(path.endsWith('/protection'))return send(200,{required_status_checks:{strict:true,contexts:['unit','build']}});
  }});
  await assert.rejects(inspect(),/inspection .*item limit/);
  assert.equal(requests.length,scope==='classic'?6:5);
});

test('repository inspection reaches fixed classic reads and retains unavailable/unknown observations', async () => {
  for (const mode of ['empty', 'partial-error', 'wrong-node', 'missing-node', 'wrong-head', 'request-limit', 'cancel']) {
    const seen = [];
    const abort = new AbortController();
    const server = http.createServer(async (request, response) => {
      seen.push({ method: request.method, path: request.url });
      assert.equal(request.headers.authorization, 'Bearer fixture-only');
      let value;
      if (request.url === '/user') value = { id: 7, login: 'owner', type: 'User' };
      else if (request.url === '/repos/owner/repo') value = { id: 8, node_id: mode === 'missing-node' ? undefined : 'REPO', full_name: 'owner/repo', default_branch: 'main' };
      else if (request.url === '/repos/owner/repo/branches/main') value = {name:'main',commit:{sha:(mode==='wrong-head'?'a':'1').repeat(40)}};
      else if (request.url === '/graphql') {
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks));
        assert.match(body.query, /^query GitjigClassicInventory/);
        assert.equal(body.variables.qualifiedName, 'refs/heads/main');
        value = { data: { repository: { __typename: 'Repository', id: mode === 'wrong-node' ? 'OTHER' : 'REPO', nameWithOwner: 'owner/repo',
          ref: { __typename: 'Ref', id: 'REF', name: 'main', prefix: 'refs/heads/', target: { __typename: 'Commit', oid: '1'.repeat(40) } },
          branchProtectionRules: { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null } } } } };
        value.data.repository.viewerCanAdminister=false;
        value.data.repository.ref.branchProtectionRule=null;
        value.extensions = { extra: secret };
        if (mode === 'partial-error') value.errors = [{ message: secret }];
        if (mode === 'cancel') abort.abort(new DOMException('Private owner note', 'TimeoutError'));
      } else value = request.url.endsWith('/protection') ? { message: 'Not Found' } : [];
      response.writeHead(request.url.endsWith('/protection') ? 404 : 200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const limits = { requestTimeoutMs: 1000, responseBytes: 8192, pages: mode==='request-limit'?10:11, collectionBytes: 65536, collectionItems: 100 };
    const start = nativeJsonTransport('fixture-only', limits);
    const client = new GitHubReadClient(origin, (url, signal) => start(url, { method: 'GET' }, signal).response, limits, fixedClassicTransport(origin, start));
    try {
      const pending = inspectGitHubRepository(client, 'owner', 'repo', undefined, abort.signal);
      if (mode === 'cancel') await assert.rejects(pending, { message: 'GitHub read cancelled' });
      else if(mode==='wrong-head'){
        await assert.rejects(pending,/branch heads disagree/);assert.equal(seen.at(-1).path,'/graphql');
      }
      else if(mode==='request-limit'){
        await assert.rejects(pending,/inspection request limit/);
        assert.equal(seen.length,10);assert.equal(seen.at(-1).path,'/user');
      }
      else {
        const result = await pending;
        assert.doesNotMatch(JSON.stringify(result),/private-body-canary/);
        assert.equal(result.receipts.length,seen.length);
        assert.equal(result.observations.classicTargetProtection.status, 404);
        const classic = result.observations.classicInventory;
        if (mode === 'empty') {
          assert.equal(classic.status, 'observed'); assert.equal(classic.value.completeVisibleConnections, true);
          assert.equal(classic.value.viewerCanAdminister,false);assert.equal(classic.value.directRuleId,null);
          assert.equal(classic.value.visibility, 'not-established'); assert.equal(classic.value.absence, 'unknown');
        } else { assert.equal(classic.status, 'unavailable'); assert.equal('value' in classic, false); }
        assert.equal('allowed' in result, false);
      }
      assert.equal(seen.filter(row => row.method === 'POST').length, ['empty','wrong-head','request-limit'].includes(mode) ? 2 : mode === 'missing-node' ? 0 : 1);
      assert.ok(seen.every(row => row.method === 'GET' || row.path === '/graphql'));
    } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  }
});

for (const stage of ['before dispatch', 'first response', 'classic failure', 'classic success']) {
  test('repo inspect keeps one GitHub deadline through ' + stage, async t => {
    const caller = new AbortController(), expiry = new AbortController();
    const reason = new DOMException('Private caller note', 'TimeoutError');
    const deadlines = t.mock.method(AbortSignal, 'timeout', () => expiry.signal);
    const seen = [];
    const read = async (url,signal) => {
      seen.push(signal);
      if (stage === 'first response') expiry.abort(reason);
      const result=data=>({status:200,data,bodyBytes:32,bodyHash:'d'.repeat(64),link:null});
      if(url.pathname==='/user')return result({id:7,login:'owner',type:'User'});
      if(url.pathname==='/repos/owner/repo')return result({id:8,node_id:'REPO',full_name:'owner/repo',default_branch:'main'});
      if(url.pathname==='/repos/owner/repo/branches/main')return result({name:'main',commit:{sha:head}});
      return result([]);
    };
    const client = new GitHubReadClient('https://api.github.com',read,
      {requestTimeoutMs:1000,responseBytes:8192,pages:11,collectionBytes:65536,collectionItems:100},async (_kind,_vars,signal)=>{
        seen.push(signal);expiry.abort(reason);
        if(stage==='classic failure')throw Error('Optional inventory unavailable');
        return {status:200,data:{},bodyBytes:32};
      });
    if (stage === 'before dispatch') caller.abort(reason);
    await assert.rejects(inspectGitHubRepository(client, 'owner', 'repo', undefined, caller.signal),
      { message: stage === 'before dispatch' ? 'GitHub read cancelled' : 'GitHub read deadline exceeded' });
    assert.equal(seen.length, stage === 'before dispatch' ? 0 : stage === 'first response' ? 1 : 7);
    assert.ok(seen.every(signal => signal === seen[0] && signal.aborted));
    assert.deepEqual(deadlines.mock.calls.map(call => call.arguments[0]), [Number(process.env.GITJIG_HOSTED_OPERATION_MS ?? 3_600_000)]);
  });
}
