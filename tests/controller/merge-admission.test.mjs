import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createCoordinationTools} from '../../dist/pi/coordination.js';
import {coordination} from '../../dist/controller/coordination.js';
import {integrationTransmissionHolds} from '../../dist/controller/integration-transmission.js';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {subject} from './merge-controller-fixture.mjs';

test('a retained PR number inconsistent with registration cannot reach handoff discovery or native observation', async t => {
    const { c, native, registration } = await subject(t, { registerMerge: false });
    const { resourceId } = registration;
    const original = c.inspectMergeRegistration(registration);
    assert.equal(original.identity.pullNumber, 12);
    const calls = native.requests.length;
    const targets = () => c.store.all('SELECT * FROM effect_targets ORDER BY id');
    const before = targets();
    c.store.run('UPDATE tracked_resources SET number=13 WHERE id=?', resourceId);
    assert.equal(c.listTrackedResources().resources[0].state, 'UNAVAILABLE');
    await assert.rejects(c.registerMergeTarget(registration), /registration/i);
    assert.equal(native.requests.length, calls);
    assert.throws(() => c.inspectMergeRegistration(registration), /registration/i);
    assert.deepEqual(targets(), before);
    c.store.run('UPDATE tracked_resources SET number=12 WHERE id=?', resourceId);
    assert.deepEqual(c.inspectMergeRegistration(registration), original);
    native.pass();
});

// Controlled successful software/publication and live-coordinator premises;
// real queue, source, grant, Store, tool and transmission consumers. No model
// procedure completion or native publication standing is certified here.
async function agent(t,{grant=true,reopen=false,native}={}){
 const f=await subject(t,native);
 if(reopen){
  await f.c.close();
  f.c=await openController({installationHome:f.home});
  t.after(()=>f.c.close());
 }
 const {c}=f,s=c.store,parent=c.createConversation({projectId:'P'}).conversationId;
 const rootData=JSON.parse(s.one('SELECT data FROM works WHERE id=?',f.workId).data);s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({...rootData,conversation:parent}),f.workId);s.run('UPDATE conversation_state SET work=? WHERE conversation=?',f.workId,parent);
 const identity={conversationId:parent,workId:f.workId,runId:randomUUID(),launchId:null,generation:c.inspectConversation(parent).generation,directionRevision:0,initialInputId:randomUUID()};
 // Controlled original run epoch for assignment capture; actual SDK provenance
 // is separately exercised in merge-sdk.test.mjs.
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',identity.runId,f.workId,1,1,'SETTLED',f.home,'released',JSON.stringify({kind:'controlled-coordinator-premise',cleanup:'not-allocated'}));
 if(grant)c.delegateMerge({workId:f.workId,targetId:f.targetId,scope:'delegation-lineage',operationLimit:1,notifications:'allow-merge-notifications'});
 const controls=coordination({store:s,interactions:c.interactionCore,identity,entry(){},delegation:{projectIds:['P'],maxAssignments:4,rootWorkId:f.workId},launch(){},onWait(){}});
 async function child(){const handle=controls.assign({projectId:'P',instructions:'Controlled current reviewed publication',operation:'change'}),assignment=s.one('SELECT * FROM conversation_assignments WHERE id=?',handle.assignmentId),data=JSON.parse(assignment.data),work=await c.changes.begin({projectId:'P',request:'Controlled current reviewed publication'},{kind:'agent-governed-assignment',actor:data.source,delegationRoot:f.workId,sourceEvent:data.instructionsSource,conversationId:assignment.target,assignmentId:assignment.id});s.run('UPDATE conversation_assignments SET state=? WHERE id=?','COMPLETE',assignment.id);s.run('UPDATE conversation_state SET work=? WHERE conversation=?',work.workId,assignment.target);return {workId:work.workId,assignmentId:assignment.id};}
 const original=await child(),evidence={workId:original.workId,epoch:1,generation:1,versions:{candidate:'CONTROLLED-ADMISSION'},fingerprint:'CONTROLLED-'+original.workId};
 const old=s.one('SELECT * FROM effect_operations WHERE id=?',f.branchOperationId),branchGrant=randomUUID(),publication=randomUUID();s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)',branchGrant,f.workId,old.target,1,JSON.stringify({kind:'github-existing-ref',scope:'delegation-lineage',mode:'ordinary',rootEpoch:1,operationLimit:1,projectId:'P'}));s.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)',publication,original.workId,old.target,branchGrant,'CONFIRMED',JSON.stringify({...JSON.parse(old.data),evidence,reviewedAssignmentId:original.assignmentId}));
 c.changes.currentEvidence=async()=>structuredClone(evidence);c.changes.assertCurrentEvidence=value=>assert.deepEqual(value,evidence);
 const getHandle=c.interactionCore.getHandle;c.interactionCore.getHandle=id=>id===parent?{identity}:undefined;t.after(()=>{c.interactionCore.getHandle=getHandle;});
 const request={reviewedAssignmentId:original.assignmentId,targetId:f.targetId,branchOperationId:publication};
 const tool=createCoordinationTools({status:()=>({}),address:()=>({}),assign:()=>({}),acknowledgeInput:()=>({}),merge:input=>c.effects.merges.queue(input,identity,()=>{})},()=>{}).find(tool=>tool.name==='conversation_merge');
 return {...f,s,parent,identity,child,evidence,request,queue:()=>tool.execute(randomUUID(),request,new AbortController().signal)};
}
const originals=f=>Object.fromEntries(['effect_operations','effect_delegations','effect_receipts','conversation_assignments','conversation_dependencies'].map(table=>[table,f.s.all('SELECT * FROM '+table+' ORDER BY rowid')]));
test('the delegated handoff reads only its own lineage even on a shared PR', async t => {
    const f = await agent(t);
    const original = f.s.one('SELECT id FROM effect_delegations WHERE root=? AND target=?', f.workId, f.targetId);
    const other = await f.c.beginChange({ projectId: 'P', request: 'Independent original at the same receiver' });
    // Controlled damaged history. It cannot provide authority or consume the current candidate limit.
    for (let i = 0; i < 128; i++)
        f.s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)', 'foreign-' + i, other.workId, f.targetId, 1, '{');
    const grants = () => f.c.effects.grantContext(f.evidence.workId).merge;
    assert.deepEqual(grants(), [{
        grantId: original.id, targetId: f.targetId, action: 'mergeExistingPullRequest',
        notifications: 'allow-merge-notifications', remainingOperations: 1
    }]);
    await f.queue();
    const operations = f.s.all('SELECT grant_id FROM effect_operations WHERE target=?', f.targetId);
    assert.deepEqual(operations.map(o => o.grant_id), [original.id]);
    assert.equal(grants()[0].remainingOperations, 0);
    assert.equal(f.native.puts(), 0);
    f.native.pass();
});

test('excessive handoff grant history on the original lineage still blocks the queue', async t => {
    const f = await agent(t);
    const original = f.s.one('SELECT * FROM effect_delegations WHERE root=? AND target=?', f.workId, f.targetId);
    for (let i = 0; i < 128; i++)
        f.s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)', 'duplicate-' + i, original.root, original.target, 1, original.data);
    const before = originals(f);
    await assert.rejects(f.queue(), /bounded merge grant history/);
    assert.deepEqual(originals(f), before);
    assert.equal(f.native.puts(), 0);
    f.native.pass();
});

for(const fault of ['missing separate grant','different publication work','different reviewed assignment'])test('merge tool refuses '+fault+' without allocation or native send',async t=>{
 const f=await agent(t,{grant:fault!=='missing separate grant'});
 if(fault==='different publication work')f.request.branchOperationId=f.branchOperationId;
 if(fault==='different reviewed assignment')f.request.reviewedAssignmentId=(await f.child()).assignmentId;
 const before=originals(f);await assert.rejects(f.queue());assert.deepEqual(originals(f),before);assert.equal(f.native.puts(),0);f.native.pass();
});
for(const reopen of [true,false])test('agent handoff preserves its grant when the credential is '+(reopen?'missing':'replaced'),async t=>{
 const f=await agent(t,{reopen}),before=originals(f),requests=f.native.requests.length;
 const configure=()=>configureOwnedMergeFixture(f.c,{token:'owned-native-merge-only',origin:f.native.origin});
 const read=f.c.changes.currentEvidence;
 f.c.changes.currentEvidence=async work=>{
  assert.ok(!reopen,'Missing credentials must stop before loading evidence');
  configure();
  return read(work);
 };
 await assert.rejects(f.queue(),reopen?/merge credential required/i:/merge context changed/i);
 assert.deepEqual(originals(f),before);
 assert.equal(f.native.requests.length,requests);
 f.c.changes.currentEvidence=read;
 if(reopen)configure();
 await f.queue();
 const queued=f.s.all('SELECT id FROM effect_operations WHERE target=?',f.targetId);
 assert.equal(queued.length,1);
 assert.equal(f.native.puts(),0);
 f.native.pass();
});

test('a pending owner PR observation cannot lend its credential to the delegated handoff',{timeout:15000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),sessions=[];
 const f=await agent(t,{native:{secondOwnerToken:true,intercept:async({req})=>{
  if(req.headers.authorization==='Bearer owned-native-merge-action'){
   sessions.push('owner');
   entered.resolve();
   await release.promise;
  }else sessions.push('configured');
 }}});
 sessions.length=0;
 const observation=f.c.registerMergeTarget(f.registration,undefined,undefined,{token:'owned-native-merge-action'});
 try{
  await Promise.race([entered.promise,observation.then(()=>assert.fail('Owner observation did not use the selected credential'))]);
  assert.deepEqual(sessions,['owner']);
  await f.queue();
  const {data}=f.s.one('SELECT data FROM effect_operations WHERE target=?',f.targetId);
  const prepared=await f.c.effects.merges.runQueued(JSON.parse(data).assignmentId);
  assert.equal(prepared.phase,'RESERVED');
  assert.ok(sessions.length>1);
  assert.deepEqual([...new Set(sessions.slice(1))],['configured']);
  sessions.length=0;
 }finally{
  release.resolve();
  await observation;
 }
 assert.deepEqual([...new Set(sessions)],['owner']);
 assert.equal(f.native.puts(),0);
 f.native.pass();
});

test('actual owner source during awaited merge standing cannot become a refreshed native actor token',async t=>{
 const f=await agent(t);let after;
 f.c.changes.currentEvidence=async()=>{await f.c.queueConversationInput({conversationId:f.parent,expectedGeneration:f.c.inspectConversation(f.parent).generation,text:'Actual new owner direction before merge admission',mode:'idle'});after=originals(f);return structuredClone(f.evidence);};
 await assert.rejects(f.queue(),/context changed/);assert.deepEqual(originals(f),after);assert.equal(f.native.puts(),0);f.native.pass();
});
test('branch and merge originals hold the same native receiver in both directions',async t=>{
 const f=await subject(t),s=f.c.store,old=s.one('SELECT * FROM effect_operations WHERE id=?',f.branchOperationId),source=s.one('SELECT * FROM effect_targets WHERE id=?',old.target),target=randomUUID(),grant=randomUUID(),op=randomUUID();
 const mergeGrant=f.grant();
 const config=JSON.parse(source.data);config.target.ref='refs/heads/main';s.run('INSERT INTO effect_targets VALUES(?,?,?)',target,'P',JSON.stringify(config));s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)',grant,f.workId,target,1,JSON.stringify({kind:'github-existing-ref',mode:'ordinary',scope:'work',rootEpoch:1,operationLimit:1,projectId:'P'}));s.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)',op,f.workId,target,grant,'UNKNOWN',JSON.stringify({kind:'github-existing-ref',dispatchRun:1}));
 assert.throws(()=>f.grant(),/held/);await assert.rejects(f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId),/receiver transmission/);assert.equal(s.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?',mergeGrant.delegationId).n,0);
 s.run('UPDATE effect_operations SET phase=? WHERE id=?','CONFIRMED',op);const prepared=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);s.run('UPDATE effect_operations SET phase=?,data=json_set(data,\'$.dispatchRun\',1) WHERE id=?','UNKNOWN',prepared.operationId);
 const holds=integrationTransmissionHolds(s,target);assert.ok(holds.some(row=>row.id===prepared.operationId&&row.unavailable===0));assert.equal(f.native.puts(),0);f.native.pass();
});
test('owner handoff needs exactly one receipt slot for external observation',async t=>{
 const f=await subject(t);f.grant();
 const {operationId}=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
 assert.equal(f.c.inspectMergeReconciliation(operationId).eligible,true);
 const {n}=f.c.store.one('SELECT COUNT(*) AS n FROM effect_receipts WHERE operation=?',operationId);
 for(let i=n;i<256;i++)f.c.store.run('INSERT INTO effect_receipts VALUES(?,?,?,?)','R-history-'+i,operationId,'fixture-history','{}');
 assert.match(f.c.inspectMergeReconciliation(operationId).holds.join(' '),/receipt capacity/);
 f.c.store.run('DELETE FROM effect_receipts WHERE id=?','R-history-255');
 assert.equal(f.c.inspectMergeReconciliation(operationId).eligible,true);
 const external=await f.native.mergeAsMaintainer();
 const observed=await f.c.reconcileMerge(operationId);
 assert.equal(observed.mergedCommit,external);
 assert.equal(observed.transportOutcome,null);
 assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_receipts WHERE operation=?',operationId).n,256);
 f.native.pass();
});
