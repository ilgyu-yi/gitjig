import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {subject,initial} from './hosted-core-fixture.mjs';
import {overrideSet} from './hosted-integration-fixture.mjs';
import {configureOwnedContributionFixture,configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {mergeFixture} from '../platform/merge-fixture.mjs';
test('actual hosted ordinary S/C/K projection adopts C prime, reruns actual checks/review and commits one conditional native update',{timeout:90000},async t=>{
 const f=await subject();try{
  await assert.rejects(f.c.registerHostedIntegrationTarget(f.registration),/HOSTED_GIT_DISABLED/);assert.equal(f.native.requests.length,0);f.configure();const{targetId}=await f.c.registerHostedIntegrationTarget(f.registration),w=await f.begin();
  f.c.delegateHostedIntegration({workId:w.workId,targetId,mode:'ordinary',operationLimit:2});const prepared=await f.c.prepareIntegration({workId:w.workId,targetId,model:f.model});assert.equal(prepared.phase,'RESERVED',JSON.stringify(prepared));
  const derived=f.c.inspectChange(w.workId);assert.notEqual(derived.candidateVersion,w.ready.candidateVersion);assert.ok(derived.checks.some(v=>v.candidate===derived.candidateVersion&&v.status==='pass'));assert.ok(derived.launches.some(v=>v.role==='reviewer'&&v.data.inputVersions.candidate===derived.candidateVersion));
  const v=derived.versions.find(v=>v.id===derived.candidateVersion);assert.equal(await fs.readFile(path.join(v.artifact,'consumer.cjs'),'utf8'),initial.replace('exports=2','exports=3'));
  const sent=await f.c.dispatchIntegration({operationId:prepared.operationId});assert.equal(sent.phase,'CONFIRMED',JSON.stringify(sent));assert.equal((await f.native.command(['show','refs/heads/main:consumer.cjs'])).toString(),initial.replace('exports=2','exports=3'));assert.equal(await fs.readFile(path.join(f.source,'consumer.cjs'),'utf8'),initial.replace('choice: 10','choice: 11'));assert.equal(f.native.requests.filter(r=>r.path.endsWith('/git-receive-pack')).length,1);assert.ok(f.rest.requests.every(r=>r.authorized));assert.ok(f.native.requests.every(r=>r.authorized));
  t.diagnostic(JSON.stringify({operationId:sent.operationId,candidate:derived.candidateVersion,pushCount:1,transport:sent.transportOutcome,observed:sent.observedOutcome}));f.pass();
 }finally{await f.close();}
});

test('a maintainer-synchronized source gets a new exact review under the original work and grant without another push', { timeout: 120000 }, async t => {
 const ref='refs/heads/feature/path', f=await subject({normalNative:true,ref,readAllRefs:true});
 try {
  await f.native.command(['update-ref',ref,f.native.B]);
  f.configure();
  const {targetId}=await f.c.registerHostedIntegrationTarget({...f.registration,ref});
  const github=await mergeFixture(t,{fixtureRoot:path.dirname(f.native.root),nativeRepository:{bare:f.native.receiver}});
  configureOwnedContributionFixture(f.c,{origin:github.origin,token:'owned-native-merge-only'});
  configureOwnedMergeFixture(f.c,{origin:github.origin,token:'owned-native-merge-only'});
  const resource=await f.c.trackRepositoryResource({repository:{owner:'owner',repository:'repo',repositoryId:9,repositoryNodeId:'R9'},kind:'pull-request',number:12});
  await f.c.registerMergeTarget({resourceId:resource.resourceId??resource.id,sourceBranchTargetId:targetId,baseRef:'main'});
  const w=await f.begin();
  f.c.delegateHostedIntegration({workId:w.workId,targetId,mode:'ordinary',operationLimit:2});
  const prepared=await f.c.prepareIntegration({workId:w.workId,targetId,model:f.model});
  assert.equal(prepared.phase,'RESERVED',JSON.stringify(prepared));
  const previous=await f.c.dispatchIntegration({operationId:prepared.operationId});
  assert.equal(previous.phase,'CONFIRMED',JSON.stringify(previous));
  const original=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',previous.operationId);
  const oldTree=(await f.native.command(['rev-parse',previous.integrationCommit+'^{tree}'])).toString().trim();
  const baseTree=(await f.native.command(['rev-parse',f.native.B+'^{tree}'])).toString().trim();
  const downstream=(await f.native.command(['commit-tree',baseTree,'-p',f.native.B,'-m','Concurrent maintainer target update'])).toString().trim();
  await f.native.command(['update-ref','refs/heads/main',downstream,f.native.B]);
  const synchronized=(await f.native.command(['commit-tree',oldTree,'-p',previous.integrationCommit,'-p',downstream,'-m','Maintainer synchronizes the PR source'])).toString().trim();
  await f.native.command(['update-ref',ref,synchronized,previous.integrationCommit]);
  const context=f.c.inspectFirstIntegrationPreparation(w.workId,targetId,previous.operationId);
  assert.equal(context.eligible,true,JSON.stringify(context.holds));
  const updated=await f.c.prepareFirstIntegration({workId:w.workId,targetId,model:f.model,expectedContext:context.contextFingerprint,previousOperationId:previous.operationId});
  assert.equal(updated.phase,'CONFIRMED',JSON.stringify(updated));
  assert.equal(updated.previousOperationId,previous.operationId);
  assert.equal(updated.workId,previous.workId);
  assert.equal(updated.integrationCommit,synchronized);
  assert.equal(updated.transportOutcome,null);
  assert.equal(updated.observedOutcome,'contains-integration');
  assert.notEqual(updated.candidateVersion,previous.candidateVersion,'new ancestry calls for a fresh checked candidate even with equal bytes');
  const checked=f.c.inspectChange(w.workId);
  assert.ok(checked.checks.some(x=>x.candidate===updated.candidateVersion&&x.status==='pass'));
  assert.ok(checked.launches.some(x=>x.role==='reviewer'&&x.data.inputVersions.candidate===updated.candidateVersion));
  const current=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',updated.operationId);
  assert.equal(current.grant_id,original.grant_id);
  assert.deepEqual(f.c.store.one('SELECT * FROM effect_operations WHERE id=?',previous.operationId),original);
  assert.equal(f.native.requests.filter(r=>r.path.endsWith('/git-receive-pack')).length,1);
  assert.equal((await f.native.command(['rev-parse','refs/heads/main'])).toString().trim(),downstream);
  github.pass(); f.pass();
 } finally { await f.close(); }
});
