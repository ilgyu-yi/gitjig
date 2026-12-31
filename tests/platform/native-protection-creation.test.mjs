import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeConfigurationFixture,createdProtection,cancelAtResponseEnd} from './repository-configuration-fixture.mjs';
import {recommendedConfiguration} from '../../dist/platform/repository-recommendation.js';
import {parseProviderConfigurationProfile} from '../../dist/platform/repository-configuration-profile.js';
const writes=f=>f.requests.filter(r=>r.method!=='GET');
export function creationProfile(provider){const profile=recommendedConfiguration('main',provider,'create');delete profile.repository;return profile;}
const preview=(f,c,profile=creationProfile(f.target.provider))=>c.previewConfiguration({operationId:'native-create-owner',target:f.target,desired:profile});
const prepare=(c,plan)=>c.prepareConfigurationStep({plan,stepId:'create-native-protection',revisionId:'original-journal'});
test('explicit native creation uses once-only POST with full initial push/admin/role choices and readback; existing rules are never updated',async()=>{
 for(const provider of ['gitea','gitlab']){const f=await nativeConfigurationFixture(provider,{absent:true});try{const c=await f.client(),plan=await preview(f,c);assert.equal(plan.steps.length,1);assert.equal(plan.steps[0].method,'POST');assert.equal(plan.steps[0].kind,'create-native-protection');assert.ok(plan.steps[0].fields.every(field=>field.before.state==='not-present'));assert.equal(writes(f).length,0);const handle=await prepare(c,plan),result=await c.invokePreparedConfigurationStep(handle);assert.equal(result.outcome,'confirmed',JSON.stringify(result));assert.equal(result.creationHint,null);assert.equal(result.nativeResource.name,'main');assert.equal(result.nativeResource.provider,provider);assert.equal(writes(f).length,1);assert.match(writes(f)[0].path,provider==='gitea'?/branch_protections$/:/projects\/9\/protected_branches$/);
 if(provider==='gitea'){assert.equal(writes(f)[0].body.rule_name,'main');assert.equal(writes(f)[0].body.priority,1);assert.equal(writes(f)[0].body.enable_push,false);assert.equal(writes(f)[0].body.block_admin_merge_override,false);assert.equal(writes(f)[0].body.enable_bypass_allowlist,false);assert.ok(!Object.hasOwn(result.nativeResource,'id'));}else{assert.equal(result.nativeResource.id,21);assert.equal(writes(f)[0].body.push_access_level,0);assert.equal(writes(f)[0].body.merge_access_level,40);assert.equal(writes(f)[0].body.unprotect_access_level,40);}
 assert.ok(result.fieldObservations.every(field=>field.state==='matching'));await assert.rejects(c.invokePreparedConfigurationStep(handle),/unused/);await assert.rejects(preview(f,c),/already exists/);assert.equal(writes(f).length,1);assert.doesNotMatch(JSON.stringify(result),/fixture-native-token|fixture-private-native/);
 }finally{await f.close();}}
});
test('creation mode/initial roles are explicit and old mode-less profiles cannot acquire creation intent',()=>{
 const gl=creationProfile('gitlab'),gitea=creationProfile('gitea');
 for(const profile of [{...gl,protection:{...gl.protection,mode:undefined}},{...gl,protection:{...gl.protection,initial:undefined}},{...gl,protection:{...gl.protection,initial:{push_access_level:0,merge_access_level:40,unprotect_access_level:0}}},{...gl,protection:{...gl.protection,initial:{push_access_level:[0],merge_access_level:40,unprotect_access_level:40}}},{...gitea,protection:{...gitea.protection,initial:{priority:0}}},{...gitea,protection:{...gitea.protection,name:'*'}},{...gl,protection:{...gl.protection,mode:'ensure'}}])assert.throws(()=>parseProviderConfigurationProfile(profile));
 const legacy={provider:'gitea',version:'original-update',protection:{name:'main',fields:{required_approvals:1}}};assert.deepEqual(parseProviderConfigurationProfile(legacy),legacy);
});
test('complete absent inventory and fresh account are required; denied/partial/duplicate inventory and known races refuse before POST',async()=>{
 for(const provider of ['gitea','gitlab'])for(const kind of ['denied','duplicate','race','limit']){
  const f=await nativeConfigurationFixture(provider,{absent:true,intercept:({req,relative,send})=>{if(kind==='denied'&&req.method==='GET'&&/\/(branch_protections|protected_branches)$/.test(relative)){send({},404);return true;}}});try{const c=await f.client(kind==='limit'?{pages:2}:{});if(kind==='duplicate')f.state.inventory=provider==='gitea'?[{rule_name:'other'},{rule_name:'other'}]:[{id:1,name:'other'},{id:2,name:'other'}];if(kind==='race'){const plan=await preview(f,c);f.state.protection=createdProtection(provider,plan.steps[0].payload);await assert.rejects(prepare(c,plan),/already exists/);}else await assert.rejects(preview(f,c));assert.equal(writes(f).length,0);}finally{await f.close();}
 }
 const f=await nativeConfigurationFixture('gitlab',{absent:true,pageSize:1,intercept:({req,url,relative,send})=>{if(relative.endsWith('/protected_branches')&&req.method==='GET'&&url.searchParams.get('page')==='2'){send({},500);return true;}}});try{f.state.inventory=[{id:1,name:'other'},{id:2,name:'third'}];await assert.rejects(preview(f,await f.client()));assert.equal(writes(f).length,0);}finally{await f.close();}
});
for(const phase of ['preview','prepare'])test('GitLab create cannot infer absence after a promised page disappears at '+phase,async()=>{
 let interrupted=phase==='preview';
 const f=await nativeConfigurationFixture('gitlab',{absent:true,intercept:({req,url,relative,res})=>{
  if(interrupted&&req.method==='GET'&&relative.endsWith('/protected_branches')&&url.searchParams.get('page')==='1'){
   res.setHeader('x-next-page','2');res.setHeader('x-total-pages','3');
  }
 }});
 try{
  f.state.inventory=[{id:1,name:'unrelated'}];
  const c=await f.client();
  if(phase==='preview')await assert.rejects(preview(f,c),/continuation|page/i);
  else{
   const plan=await preview(f,c);
   interrupted=true;
   await assert.rejects(prepare(c,plan),/continuation|page/i);
  }
  assert.deepEqual(writes(f),[]);
  assert.equal(f.state.protection,null);
 }finally{await f.close();}
});
test('same-name create race after sealed prepare never updates the rival rule or retries POST',async()=>{
 const f=await nativeConfigurationFixture('gitlab',{absent:true});try{const c=await f.client(),plan=await preview(f,c),handle=await prepare(c,plan);f.state.protection=createdProtection('gitlab',{...plan.steps[0].payload,allow_force_push:true},99);const result=await c.invokePreparedConfigurationStep(handle);assert.equal(result.outcome,'unknown');assert.equal(f.state.protection.id,99);assert.equal(f.state.protection.allow_force_push,true);assert.equal(writes(f).length,1);const observed=await c.reconcileConfigurationStep({plan,stepId:'create-native-protection'});assert.equal(observed.outcome,'unknown');assert.equal(writes(f).length,1);}finally{await f.close();}
});
for (const stage of ['POST', 'first resource read', 'final account read']) {
    test('GitLab retains the original creation ID when cancelled at the end of ' + stage, async t => {
        const f = await nativeConfigurationFixture('gitlab', {absent:true, intercept:({req, res, body, state}) => {
            if (stage !== 'POST' && req.method === 'POST') {
                state.protection = createdProtection('gitlab', body);
                res.destroy();
                return true;
            }
        }});
        t.after(() => f.close());
        const c = await f.client(), plan = await preview(f, c), stepId = 'create-native-protection';
        const owner = new AbortController();
        const handle = await c.prepareConfigurationStep({plan, stepId, revisionId:'original-journal'}, owner.signal);
        let atAbort, observed = false;
        const hook = cancelAtResponseEnd(t, owner, pending => {
            const resource = pending.path.endsWith('/protected_branches/main');
            const match = stage === 'POST' ? pending.method === 'POST' :
                stage === 'first resource read' ? resource : observed && pending.path.endsWith('/projects/9');
            observed ||= resource;
            if (match) atAbort = f.requests.length;
            return match;
        });
        const attempt = await c.invokePreparedConfigurationStep(handle);
        assert.equal(attempt.outcome, 'unknown');
        assert.equal(attempt.handoff, 'request-created');
        const result = stage === 'POST' ? attempt : await c.reconcileConfigurationStep({plan, stepId}, owner.signal);
        hook.mock.restore();
        assert.equal(f.requests.length, atAbort);
        assert.equal(result.outcome, 'unknown');
        assert.equal(result.observed, null);
        assert.equal(result.receipts.at(-1).status, stage === 'POST' ? 201 : 200);
        assert.equal(result.nativeResource?.id, 21);
        assert.doesNotMatch(JSON.stringify(result), /private owner reason/);
        f.state.protection = createdProtection('gitlab', plan.steps[0].payload, 22);
        const reopened = await (await f.client()).reconcileConfigurationStep({plan, stepId, nativeResource:result.nativeResource});
        assert.equal(reopened.outcome, 'unknown');
        assert.equal(reopened.nativeResource?.id, 21);
        assert.equal(writes(f).length, 1);
    });
}
test('accepted native creation with lost response is accounted by read-only current configuration without ownership or replay',async()=>{
 for(const provider of ['gitea','gitlab']){const f=await nativeConfigurationFixture(provider,{absent:true,intercept:({req,res,body,state})=>{if(req.method==='POST'){state.protection=createdProtection(provider,body);res.destroy();return true;}}});try{const c=await f.client(),plan=await preview(f,c),result=await c.invokePreparedConfigurationStep(await prepare(c,plan));assert.equal(result.outcome,'unknown');assert.equal(result.handoff,'request-created');const observed=await c.reconcileConfigurationStep({plan,stepId:'create-native-protection'});assert.equal(observed.outcome,'confirmed',JSON.stringify(observed));assert.match(observed.reason,/not product ownership or causation/);assert.equal(writes(f).length,1);}finally{await f.close();}}
});
test('validated returned GitLab ID survives partial readback; same-name replacement and extra grants cannot confirm',async()=>{
 const f=await nativeConfigurationFixture('gitlab',{absent:true,intercept:({req,body,state,send})=>{if(req.method==='POST'){state.protection=createdProtection('gitlab',{...body,allow_force_push:true},21);state.protection.push_access_levels.push({id:100,access_level:40,user_id:55,group_id:null});send(state.protection,201);return true;}}});try{const c=await f.client(),plan=await preview(f,c),result=await c.invokePreparedConfigurationStep(await prepare(c,plan));assert.equal(result.outcome,'unknown');assert.equal(result.nativeResource.id,21);assert.ok(result.fieldObservations.some(field=>field.path==='protection.push_access_level'&&field.state==='unknown'));assert.ok(result.fieldObservations.some(field=>field.path==='protection.allow_force_push'&&field.state==='conflicting'));
 f.state.protection=createdProtection('gitlab',plan.steps[0].payload,22);const observed=await c.reconcileConfigurationStep({plan,stepId:'create-native-protection',nativeResource:result.nativeResource});assert.equal(observed.outcome,'unknown');assert.equal(observed.nativeResource.id,21);assert.equal(writes(f).length,1);
 }finally{await f.close();}
});
test('malformed creation identity and ignored Gitea bypass controls never become a success response',async()=>{
 for(const provider of ['gitea','gitlab']){const f=await nativeConfigurationFixture(provider,{absent:true,intercept:({req,body,state,send})=>{if(req.method==='POST'){state.protection=createdProtection(provider,body);if(provider==='gitea')state.protection.enable_bypass_allowlist=true;send(provider==='gitlab'?{...state.protection,id:'21'}:state.protection,201);return true;}}});try{const c=await f.client(),plan=await preview(f,c),result=await c.invokePreparedConfigurationStep(await prepare(c,plan));assert.equal(result.outcome,'unknown');if(provider==='gitlab')assert.equal(result.nativeResource,undefined);else assert.ok(result.fieldObservations.some(field=>field.path==='protection.enable_bypass_allowlist'&&field.state==='conflicting'));assert.equal(writes(f).length,1);}finally{await f.close();}}
});
