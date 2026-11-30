import test from 'node:test';import assert from 'node:assert/strict';
import {nativeJsonTransport} from '../../dist/platform/github-transport.js';
import {createNativePublicBranchPolicyObserver,policyReadLimits} from '../../dist/platform/github-policy.js';
import {fixture,input,set,override} from './policy-fixture.mjs';
async function observe(options={}){const f=await fixture({normalNative:true,...options});try{const limits=policyReadLimits({requestTimeoutMs:1000});const native=nativeJsonTransport('literal-normal-fixture',limits),start=(url,request,signal)=>native(new URL(url.pathname+url.search,f.origin),request,signal);const result=await createNativePublicBranchPolicyObserver(start,limits).observeTargetPolicy({...input(),expectedUserId:options.actorId??7});assert.ok(f.requests.every(r=>r.method==='GET'||r.path==='/graphql'));return result;}finally{await f.close();}}
test('actual public owner admin/direct-null profile admits useful no-classic ordinary observation',async()=>{for(const sets of [[],[set()]]){const r=await observe({sets});assert.equal(r.normalVisibility?.state,'matched',JSON.stringify(r));assert.equal(r.ordinary.visiblePolicyFit,'matched');assert.equal(r.capability.action,'existing-ref-forward');assert.equal(r.classic.viewerCanAdminister,true);assert.equal(r.classic.directRuleId,null);assert.equal(r.normalVisibility.fingerprintVersion,'hosted-authority-fingerprint/v1');}});
test('missing/false admin, direct disagreement, matching classic, partial native and insufficient scope never establish normal visibility',async()=>{for(const options of [{missingAdmin:true},{noAdmin:true},{directMismatch:true},{classicMatch:true},{sets:[set(1),set(2)],paginate:true,pageError:true},{graphqlError:true},{noGrant:true},{repoPatch:{private:true,visibility:'private'}},{repoPatch:{fork:true}}]){const r=await observe(options);assert.equal(r.normalVisibility,undefined,JSON.stringify(options));assert.notEqual(r.ordinary.visiblePolicyFit,'matched');}});
test('ALL-set override is independent from ordinary and cannot omit a missing User always proof',async()=>{const r=await observe({sets:[override(1),override(2)]});assert.equal(r.normalVisibility?.state,'matched',JSON.stringify(r));assert.equal(r.override.visiblePolicyFit,'matched');assert.equal(r.ordinary.visiblePolicyFit,'blocked');const denied=await observe({sets:[override(1),{...override(2),bypass_actors:[]}]});assert.notEqual(denied.override.visiblePolicyFit,'matched');});


test('043 native additional-approval literal survives full/effective meaning and fingerprint without broadening ordinary or ALL-set override',async()=>{
 const fingerprints=[];
 for(const operand of [true,false,undefined]){const row=override(1);const params=row.rules.find(r=>r.type==='pull_request').parameters;params.required_approving_review_count=1;if(operand!==undefined)params.require_extra_approval_for_unattributed_changes=operand;
 const r=await observe({sets:[row]});assert.equal(r.normalVisibility?.state,'matched',JSON.stringify(r));assert.equal(r.ordinary.visiblePolicyFit,'blocked');assert.equal(r.override.visiblePolicyFit,'matched');const actual=r.sets[0].rules.find(x=>x.type==='pull_request');assert.equal(actual.supported,true);assert.equal(Object.hasOwn(actual.meaning.parameters,'require_extra_approval_for_unattributed_changes'),operand!==undefined);if(operand!==undefined)assert.equal(actual.meaning.parameters.require_extra_approval_for_unattributed_changes,operand);fingerprints.push(r.fingerprint);
 }assert.equal(new Set(fingerprints).size,3,'false/true/absence must not collapse in policy fingerprints');
 const row=override(1);row.rules.find(r=>r.type==='pull_request').parameters.require_extra_approval_for_unattributed_changes=true;const second={...structuredClone(row),id:2,node_id:'RS2',bypass_actors:[],current_user_can_bypass:'never'};
 const all=await observe({sets:[row,second]});assert.equal(all.ordinary.visiblePolicyFit,'blocked');assert.notEqual(all.override.visiblePolicyFit,'matched');assert.ok(all.override.conditions.some(x=>x.includes('explicit actual User/always proof absent')));
});

test('043 malformed/new approval operands and full/effective boolean disagreement cannot yield override fit',async()=>{
 for(const value of ['true',null,[],{}]){const row=override(1);row.rules.find(r=>r.type==='pull_request').parameters.require_extra_approval_for_unattributed_changes=value;const r=await observe({sets:[row]});assert.notEqual(r.override.visiblePolicyFit,'matched',JSON.stringify(value));assert.equal(r.ordinary.visiblePolicyFit,'blocked');}
 const row=override(1);row.rules.find(r=>r.type==='pull_request').parameters.require_extra_approval_for_unattributed_changes=true;const mismatch=await observe({sets:[row],effectiveUnattributed:false});assert.equal(mismatch.completeVisibleInputs,false);assert.equal(mismatch.fingerprint,null);assert.notEqual(mismatch.override.visiblePolicyFit,'matched');
});


test('shared writer sees normal unprotected branch authority and never receives an override', async () => {
 const writer = {actorId:8,actorLogin:'colleague',repoPatch:{permissions:{admin:false,push:true}},branchProtection:false};
 const observation = await observe(writer);
 assert.equal(observation.normalVisibility?.profile, 'public-repository-writer/v1', JSON.stringify(observation.conditions));
 assert.equal(observation.ordinary.visiblePolicyFit, 'matched');
 assert.notEqual(observation.override.visiblePolicyFit, 'matched');
 assert.ok(observation.receipts.every(receipt=>receipt.method==='GET'));
 for (const options of [
  {...writer,branchProtection:true}, {...writer,sets:[set()]},
  {...writer,repoPatch:{permissions:{admin:false,push:false}}}, {...writer,noGrant:true}, {...writer,wrongBase:true}
 ]) {
  const held = await observe(options);
  assert.equal(held.normalVisibility, undefined, JSON.stringify(options));
  assert.notEqual(held.ordinary.visiblePolicyFit, 'matched');
 }
});
