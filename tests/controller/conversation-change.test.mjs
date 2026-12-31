import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {ApplicationModels} from '../../dist/app/models.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {configuredDevelopmentPolicy} from '../../dist/controller/development-allowance.js';
const tables=['sources','works','requirements','budgets','runs','change_state','change_versions','effect_delegations','conversation_state'];
const ledger=c=>Object.fromEntries(tables.map(table=>[table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')]));
const pendingRecovery=inputId=>error=>{assert.match(error.message,/Earlier conversation requests or work still need attention/);assert.match(error.recovery,/Use \/inputs/);assert.match(error.recovery,/inspect \/work/);assert.ok(error.recovery.includes('input:'+inputId));return true;};
const latch=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
async function world(t){
 const root=await temporaryDirectory('conversation-change'),home=path.join(root,'home'),source=path.join(root,'source');await fs.mkdir(source);await fs.writeFile(path.join(source,'file.txt'),'Original governed input');
 const c=await openController({installationHome:home,runtimeProfile:{dockerBinary:'/usr/bin/false',dockerContext:'NEVER_EXECUTE',image:'sha256:'+'0'.repeat(64)}});t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});await c.registerProject({id:'P',sourceRoot:source});await c.registerProject({id:'Q',sourceRoot:await fs.realpath(await fs.mkdtemp(path.join(root,'other-')))});
 const accounts=ApplicationAccounts.open(c),models=new ApplicationModels(c);await accounts.configure({providers:{'owner-fixture':{api:'openai-completions',baseUrl:'http://127.0.0.1:9/v1',apiKey:'UNUSED',models:[{id:'original'},{id:'later'}]}}});await accounts.setDefault('owner-fixture','original');models.install();const conversation=await models.newConversation({projectId:'P'}),cid=conversation.conversationId;
 const options=async()=>({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,expectedModelRevision:c.getConversationModelChoice(cid).revision,projectId:'P',request:'Explicit owner intent',applicationModelBaseline:{...await models.baseline('P',c.getConversationModelChoice(cid)),source:{kind:'conversation',conversationId:cid,choiceRevision:c.getConversationModelChoice(cid).revision}}});
 // Capture/ledger/admission/activation are actual. The drive boundary is controlled;
 // these tests do not claim execution, review readiness or a provider endpoint.
 const calls=[];c.changes.drive=async input=>{calls.push(input);return c.inspectChange(input.workId);};
 return{root,home,source,c,models,accounts,cid,options,calls};
}

test('actual owner admission binds source conversation/project/model and calls drive under one supervisor',async t=>{
 const f=await world(t),view=await f.c.startConversationChange(await f.options()),s=f.c.store,w=s.one('SELECT * FROM works WHERE id=?',view.workId),data=JSON.parse(w.data),source=s.one('SELECT * FROM sources WHERE id=?',w.source);
 assert.equal(data.conversation,f.cid);assert.equal(source.conversation,f.cid);assert.equal(JSON.parse(source.origin).kind,'owner-conversation-change');assert.equal(s.one('SELECT work FROM conversation_state WHERE conversation=?',f.cid).work,w.id);assert.equal(view.ownerActivation,'complete');assert.equal(data.applicationModelBaseline.choice.modelId,'original');assert.equal(f.calls[0].workId,w.id);assert.deepEqual(f.calls[0].applicationModel,{version:1,baselineRevision:1});assert.equal(f.c.managedOperations.size,0);assert.equal(f.c.conversationChange(f.cid).workId,w.id);
 const before=ledger(f.c),retry=await f.options();assert.throws(()=>f.c.startConversationChange({...retry,request:'Different intent must not replace original'}),e=>e.code==='RETAINED_CHANGE'&&e.workId===w.id);assert.deepEqual(ledger(f.c),before);
});

test('pending owner instructions require the original active scope and never recreate missing conversation state',async t=>{
    const f=await world(t),{c,cid}=f,{workId}=await c.startConversationChange(await f.options()),s=c.store;
    const {inputId,sourceId}=await c.queueConversationInput({
        conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,text:'Preserve my original scope.',mode:'idle'
    });
    const read=()=>c.inspectPendingOwnerInstructions(workId,cid);
    const other=c.createConversation({projectId:'P'}).conversationId;
    assert.equal(c.inspectPendingOwnerInstructions(workId,other),undefined);
    assert.equal(read().entries[0].inputId,inputId);
    const state=s.one('SELECT data FROM conversation_state WHERE conversation=?',cid).data;
    for(const scope of [{role:'reviewer'},{lifecycle:{deleted:true}}]){
        s.run('UPDATE conversation_state SET data=? WHERE conversation=?',JSON.stringify({...JSON.parse(state),...scope}),cid);
        assert.equal(read(),undefined);
    }
    s.run('UPDATE conversation_state SET data=?,archived=1 WHERE conversation=?',state,cid);
    assert.equal(read(),undefined);
    s.run('UPDATE conversation_state SET archived=0 WHERE conversation=?',cid);
    s.run('UPDATE sources SET raw=? WHERE id=?','Unverified replacement',sourceId);
    assert.deepEqual(read(),{entries:[],omitted:1});
    s.run('UPDATE sources SET raw=? WHERE id=?','Preserve my original scope.',sourceId);
    assert.equal(read().entries[0].text,'Preserve my original scope.');
    s.run('DELETE FROM conversation_state WHERE conversation=?',cid);
    const before=ledger(c),unavailable=read();
    assert.deepEqual(ledger(c),before);
    assert.equal(unavailable,undefined);
});

test('independent managed starts capture current registered files and preserve the first baseline',async t=>{
 const f=await world(t),first=await f.c.startConversationChange(await f.options());
 const base=workId=>f.c.inspectChange(workId).versions.find(version=>version.kind==='base');
 const firstBase=base(first.workId),firstWork=f.c.inspectWork(first.workId);
 const firstBudgets=()=>f.c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',firstWork.lineageRoot);
 const budgetsBefore=firstBudgets();
 const input=path.join(f.source,'file.txt');
 assert.equal(await fs.readFile(path.join(firstBase.artifact,'file.txt'),'utf8'),'Original governed input');
 await fs.writeFile(input,'Updated source for the next request');
 const next=await f.models.newConversation({projectId:'P'}),choice=f.c.getConversationModelChoice(next.conversationId);
 const nextModel={...await f.models.baseline('P',choice),source:{kind:'conversation',conversationId:next.conversationId,choiceRevision:choice.revision}};
 const second=await f.c.startConversationChange({conversationId:next.conversationId,expectedGeneration:next.generation,
  expectedModelRevision:choice.revision,projectId:'P',request:'Independent next request',applicationModelBaseline:nextModel});
 const secondBase=base(second.workId);
 assert.notEqual(second.workId,first.workId);
 assert.notEqual(secondBase.hash,firstBase.hash);
 assert.equal(await fs.readFile(path.join(secondBase.artifact,'file.txt'),'utf8'),'Updated source for the next request');
 assert.equal(await fs.readFile(path.join(firstBase.artifact,'file.txt'),'utf8'),'Original governed input');
 assert.equal(await fs.readFile(input,'utf8'),'Updated source for the next request');
 assert.deepEqual(base(first.workId),firstBase);
 assert.deepEqual(f.c.inspectWork(first.workId),firstWork);
 assert.deepEqual(firstBudgets(),budgetsBefore);
 assert.deepEqual(f.calls.map(call=>call.workId),[first.workId,second.workId]);
});

test('leased preparation rejects competing input, scope, model, goal and managed start; navigation is independent',async t=>{
 const f=await world(t),options=await f.options(),pending=f.c.startConversationChange(options);
 assert.equal(f.c.inspectConversationChangePreparation(f.cid),'rules');
 assert.deepEqual(f.c.inspectConversationChangeOperation(f.cid),{workId:null});
 let refusal;
 assert.throws(()=>f.c.setConversationProject({conversationId:f.cid,expectedGeneration:0,projectId:'Q'}),error=>{
  assert.equal(error.code,'MANAGED_CONVERSATION_OPERATION_ACTIVE');
  assert.equal(error.workId,undefined);assert.equal(error.isOriginalActive(),true);refusal=error;return true;
 });
 await assert.rejects(f.models.select({conversationId:f.cid,expectedGeneration:0,expectedRevision:options.expectedModelRevision,provider:'owner-fixture',modelId:'later'}),/Managed conversation/);
 assert.throws(()=>f.c.createGoal({endpoint:'response',conversationId:f.cid,objective:'Must not compete'}),/Managed conversation/);
 assert.throws(()=>f.c.startConversationChange(options),/Managed conversation/);
 assert.throws(()=>f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'Competing input',mode:'idle'}),/Managed conversation/);
 const other=f.c.createConversation({projectId:'Q'});f.c.setConversationView({selectedId:other.conversationId,secondId:f.cid});assert.equal(f.c.inspectConversation(other.conversationId).projectId,'Q');
 await pending;assert.equal(f.calls.length,1);assert.equal(refusal.isOriginalActive(),false);
 assert.equal(f.c.inspectConversationChangePreparation(f.cid),undefined);
 assert.equal(f.c.inspectConversationChangeOperation(f.cid),undefined);
});

test('supervisor closes stage gaps to same-work public dispatch, while actual run entry remains usable',async t=>{
 const f=await world(t),entered=latch(),release=latch();f.c.changes.drive=async input=>{entered.resolve(input);await Promise.race([release.promise,new Promise(resolve=>input.signal.addEventListener('abort',resolve,{once:true}))]);return f.c.inspectChange(input.workId);};
 const pending=f.c.startConversationChange(await f.options()),input=await entered.promise,run=f.c.store.one('SELECT id FROM runs WHERE work=?',input.workId);
 assert.deepEqual(f.c.inspectConversationChangeOperation(f.cid),{workId:input.workId});
 assert.equal(f.c.hasLiveChangeOperation(input.workId),true);
 f.c.assertRunEntry(run.id);
 assert.throws(()=>f.c.driveChange({workId:input.workId,applicationModel:{version:1,baselineRevision:1}}),/supervisor active/);assert.throws(()=>f.c.checkChange({workId:input.workId}),/supervisor active/);assert.throws(()=>f.c.activateChangeOwner({workId:input.workId,expectedEpoch:1}),/supervisor active/);
 let refusal;
 await assert.rejects(f.c.archiveConversation({conversationId:f.cid,expectedGeneration:0}),error=>{
  assert.equal(error.code,'MANAGED_CONVERSATION_OPERATION_ACTIVE');
  assert.equal(error.workId,input.workId);assert.equal(error.isOriginalActive(),true);refusal=error;return true;
 });
 assert.throws(()=>f.c.beginApplicationMutation(),/managed conversation operations/);
 release.resolve();await pending;assert.equal(f.c.managedOperations.size,0);assert.equal(refusal.isOriginalActive(),false);
});

async function ordinary(f){
 f.c.capacity.acquire=async()=>{throw Error('CONTROLLED_NO_ENGINE_ADMISSION');};
 const receipt=await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:f.c.inspectConversation(f.cid).generation,text:'Original ordinary source',mode:'idle'});
 const turn=await f.c.runConversation({conversationId:f.cid,initialInputId:receipt.inputId,...f.models.conversationOperation(f.cid)});assert.equal(turn.status,'unavailable');
 // This is a controlled settled-source ledger for transition tests. The real
 // failed attempt retains INITIAL_RESERVED and must refuse before this fixture acknowledgement.
 assert.throws(()=>f.c.startConversationChange({...{conversationId:f.cid,expectedGeneration:f.c.inspectConversation(f.cid).generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision,projectId:'P',request:'Do not bypass pending input',model:{provider:'fixture',modelId:'unused'}}}),pendingRecovery(receipt.inputId));
 f.c.store.run("UPDATE conversation_inputs SET state='CONSUMED' WHERE id=?",receipt.inputId);return turn.workId;
}

test('ordinary-to-governed entry preserves source identity, family ceiling and consumed allowances',async t=>{
 const f=await world(t),prior=await ordinary(f),s=f.c.store;s.run('UPDATE budgets SET lim=2 WHERE lineage=? AND kind=?',prior,'execution');s.run('UPDATE budgets SET lim=3,consumed=2 WHERE lineage=? AND kind=?',prior,'resolution');
 const preview=f.c.inspectConversationChangeStart(f.cid).allowance;
 assert.deepEqual(preview,{sourceWorkId:prior,lineage:prior,execution:{limit:2,consumed:1,reserved:0},resolution:{limit:3,consumed:2,reserved:0},developmentPolicy:configuredDevelopmentPolicy(),developmentPolicyHold:null});
 const view=await f.c.startConversationChange(await f.options()),w=s.one('SELECT * FROM works WHERE id=?',view.workId),data=JSON.parse(w.data);
 assert.equal(w.predecessor,prior);assert.equal(w.lineage,prior);assert.equal(data.contextContinuation.sourceWorkId,prior);assert.equal(view.execution.limit,2);assert.equal(view.execution.consumed,2);assert.equal(view.resolution.limit,3);assert.equal(view.resolution.consumed,2);assert.equal(data.ownerRootActivation,undefined);assert.equal(s.one('SELECT COUNT(*) AS n FROM budgets').n,2);
});

test('managed owner transaction refuses inherited balance drift after accepting the start',async t=>{
 const f=await world(t),prior=await ordinary(f),s=f.c.store;
 const pending=f.c.startConversationChange(await f.options());
 s.run("UPDATE budgets SET lim=lim+1 WHERE lineage=? AND kind='execution'",prior);
 const before=ledger(f.c);
 await assert.rejects(pending,error=>error.code==='MANAGED_START_ALLOWANCE_CHANGED');
 assert.deepEqual(ledger(f.c),before);
 assert.equal(f.c.managedOperations.size,0);
});

test('exhausted inherited allowance and explicit reset attempt roll back family anchoring and new work',async t=>{
 const f=await world(t),prior=await ordinary(f),s=f.c.store;
 const exhausted=error=>error.code==='MANAGED_START_EXECUTION_EXHAUSTED'&&error.workId===prior;
 for(const [limit,reserved] of [[1,0],[2,1]]){
  s.run("UPDATE budgets SET lim=?,reserved=? WHERE lineage=? AND kind='execution'",limit,reserved,prior);
  const before=ledger(f.c);
  await assert.rejects(f.c.startConversationChange(await f.options()),exhausted);
  assert.deepEqual(ledger(f.c),before);assert.equal(f.c.managedOperations.size,0);
 }
 s.run("UPDATE budgets SET lim=2,reserved=0 WHERE lineage=? AND kind='execution'",prior);
 const pending=f.c.startConversationChange(await f.options());
 s.run("UPDATE budgets SET reserved=1 WHERE lineage=? AND kind='execution'",prior);
 let before=ledger(f.c);
 await assert.rejects(pending,exhausted);assert.deepEqual(ledger(f.c),before);
 s.run("UPDATE budgets SET reserved=0 WHERE lineage=? AND kind='execution'",prior);
 s.run('UPDATE budgets SET lim=8 WHERE lineage=? AND kind=?',prior,'execution');before=ledger(f.c);
 await assert.rejects(f.c.startConversationChange({...await f.options(),executionLimit:32}),/cannot be reset/);assert.deepEqual(ledger(f.c),before);assert.equal(f.c.managedOperations.size,0);
});

test('first-family governed entry is classified as governed without fresh owner authority',async t=>{
 const f=await world(t),clone=await f.c.forkConversation({kind:'clone',conversationId:f.cid,expectedGeneration:0,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision}),cid=clone.conversationId;
 const options={...await f.options(),conversationId:cid,expectedModelRevision:f.c.getConversationModelChoice(cid).revision};options.applicationModelBaseline={...await f.models.baseline('P',f.c.getConversationModelChoice(cid)),source:{kind:'conversation',conversationId:cid,choiceRevision:options.expectedModelRevision}};
 const view=await f.c.startConversationChange(options),data=JSON.parse(f.c.store.one('SELECT data FROM works WHERE id=?',view.workId).data);
 assert.equal(data.continuationWorkId,view.workId);assert.equal(data.continuationSourceWorkId,undefined);assert.equal(data.ownerRootActivation,undefined);assert.equal(f.c.conversationChange(f.cid).workId,view.workId);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_delegations').n,0);
});

test('strict review source and ambiguous known originals refuse before new admission',async t=>{
 const f=await world(t),options=await f.options(),s=f.c.store,original=s.one('SELECT data FROM conversation_state WHERE conversation=?',f.cid).data;
 s.run('UPDATE conversation_state SET data=? WHERE conversation=?',JSON.stringify({...JSON.parse(original),role:'reviewer'}),f.cid);let before=ledger(f.c);assert.throws(()=>f.c.startConversationChange(options),/strict role view/);assert.deepEqual(ledger(f.c),before);s.run('UPDATE conversation_state SET data=? WHERE conversation=?',original,f.cid);
 for(let i=0;i<2;i++){const work=await f.c.beginChange({projectId:'P',request:'Original '+i});const data=JSON.parse(s.one('SELECT data FROM works WHERE id=?',work.workId).data);s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({...data,conversation:f.cid}),work.workId);}
 before=ledger(f.c);assert.throws(()=>f.c.startConversationChange(options),/ambiguous governed originals/);assert.deepEqual(ledger(f.c),before);
});

test('resume retains original model despite a changed current selection; no replacement source or allowance',async t=>{
 const f=await world(t),begun=await f.c.startConversationChange(await f.options());await f.models.select({conversationId:f.cid,expectedGeneration:f.c.inspectConversation(f.cid).generation,expectedRevision:f.c.getConversationModelChoice(f.cid).revision,provider:'owner-fixture',modelId:'later'}).catch(e=>{assert.match(e.message,/LIFECYCLE_HELD/);});
 // Controlled later selection represents an explicit future preference. Frozen work baseline stays original.
 const choice=f.c.getConversationModelChoice(f.cid);const state=JSON.parse(f.c.store.one('SELECT data FROM conversation_state WHERE conversation=?',f.cid).data);f.c.store.run('UPDATE conversation_state SET data=? WHERE conversation=?',JSON.stringify({...state,modelChoice:{...choice,modelId:'later',revision:choice.revision+1}}),f.cid);
 const before=ledger(f.c),view=await f.c.resumeConversationChange({conversationId:f.cid,expectedGeneration:f.c.inspectConversation(f.cid).generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision,workId:begun.workId,expectedEpoch:begun.epoch});
 assert.equal(view.workId,begun.workId);assert.equal(f.c.getWorkApplicationModelBaseline(view.workId).choice.modelId,'original');assert.deepEqual(ledger(f.c),before);assert.deepEqual(f.calls.at(-1).applicationModel,{version:1,baselineRevision:1});
});

test('renewed cancellation after a managed review prevents activation until a fresh confirmation',async t=>{
 const f=await world(t),{workId}=await f.c.startConversationChange(await f.options());
 await f.c.cancelWork({workId});
 const work=f.c.inspectWork(workId),view=f.c.inspectConversation(f.cid),{execution,resolution}=f.c.inspectWorkAllowance(workId);
 const resume=cancellationSourceId=>f.c.resumeConversationChange({
  conversationId:f.cid,expectedGeneration:view.generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision,
  workId,expectedEpoch:work.epoch,resumeCancelled:true,expectedReview:{runtime:f.c.options.runtimeProfile,
   draftRevision:view.draft.revision,execution,resolution,cancellationSourceId}
 });
 await f.c.cancelWork({workId});
 const before=ledger(f.c);
 await assert.rejects(resume(work.cancellationSourceId),{code:'MANAGED_REVIEW_CHANGED',reason:'cancellation',workId});
 assert.deepEqual(ledger(f.c),before);
 assert.equal(f.calls.length,1);
 const fresh=f.c.inspectWork(workId);
 assert.equal(fresh.epoch,work.epoch);
 assert.equal(fresh.state,'CANCELLED');
 assert.notEqual(fresh.cancellationSourceId,work.cancellationSourceId);
 assert.equal((await resume(fresh.cancellationSourceId)).workId,workId);
 assert.equal(f.calls.length,2);
});

test('changed persisted draft before deferred resume preserves the cancelled work',async t=>{
 const f=await world(t),begun=await f.c.startConversationChange(await f.options());
 await f.c.cancelWork({workId:begun.workId});
 const work=f.c.inspectWork(begun.workId),view=f.c.inspectConversation(f.cid),before=ledger(f.c);
 const {execution,resolution}=f.c.inspectWorkAllowance(work.workId);
 const input={conversationId:f.cid,expectedGeneration:view.generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision,
  workId:work.workId,expectedEpoch:work.epoch,resumeCancelled:true,expectedReview:{runtime:f.c.options.runtimeProfile,draftRevision:view.draft.revision,execution,resolution}};
 const pending=f.c.resumeConversationChange(input);
 const draft=f.c.setDraft({conversationId:f.cid,expectedRevision:view.draft.revision,text:'New draft'});
 await assert.rejects(pending,{code:'MANAGED_REVIEW_CHANGED',workId:work.workId});
 assert.equal(f.calls.length,1);
 assert.deepEqual(ledger(f.c),before);
 assert.equal(f.c.inspectConversation(f.cid).draft.text,'New draft');
 const continued=await f.c.resumeConversationChange({...input,expectedReview:{...input.expectedReview,draftRevision:draft.revision}});
 assert.equal(continued.workId,work.workId);
 assert.equal(f.calls.length,2);
});

test('cancel and close abort and join the whole supervised stage gap before resource release',async t=>{
 const f=await world(t),entered=latch(),tail=latch();let finished=false,resourceClosed=false;
 f.c.changes.drive=async input=>{entered.resolve(input);await new Promise(resolve=>input.signal.aborted?resolve():input.signal.addEventListener('abort',resolve,{once:true}));await tail.promise;finished=true;return f.c.inspectChange(input.workId);};
 f.c.adoptApplicationResource({close:async()=>{assert.equal(finished,true);resourceClosed=true;}});
 const pending=f.c.startConversationChange(await f.options()),input=await entered.promise,closing=f.c.close();await Promise.resolve();assert.equal(resourceClosed,false);assert.equal(input.signal.aborted,true);tail.resolve();await assert.rejects(pending,e=>e.workId===input.workId&&/closed or closing/.test(e.message));await closing;assert.equal(resourceClosed,true);
});

test('changed startup delegation cannot widen a retained ordinary source ceiling',async t=>{
 const f=await world(t),prior=await ordinary(f),s=f.c.store,data=JSON.parse(s.one('SELECT data FROM works WHERE id=?',prior).data);
 s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({...data,delegation:{projectIds:['P'],maxAssignments:2,rootWorkId:prior}}),prior);
 // Controlled current startup defaults differ from the captured source ceiling.
 f.c.options.interactionDelegation={projectIds:['P','Q'],maxAssignments:8};
 const view=await f.c.startConversationChange(await f.options()),next=JSON.parse(s.one('SELECT data FROM works WHERE id=?',view.workId).data);
 assert.deepEqual(next.delegation,{projectIds:['P'],maxAssignments:2,rootWorkId:prior});
});

test('explicit same-work resume revives a cancelled family root only after route validation',async t=>{
 const f=await world(t),begun=await f.c.startConversationChange(await f.options()),generation=f.c.inspectConversation(f.cid).generation;
 await f.c.forkConversation({kind:'clone',conversationId:f.cid,expectedGeneration:generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision});await f.c.cancelWork({workId:begun.workId});
 const w=f.c.inspectWork(begun.workId),before=ledger(f.c),input={conversationId:f.cid,expectedGeneration:generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision,workId:w.workId,expectedEpoch:w.epoch};
 await assert.rejects(f.c.resumeConversationChange(input),/resumeCancelled/);assert.deepEqual(ledger(f.c),before);
 const resumed=await f.c.resumeConversationChange({...input,resumeCancelled:true});assert.equal(resumed.workId,w.workId);assert.equal(f.c.inspectWork(w.workId).state,'ACTIVE');assert.equal(resumed.epoch,w.epoch+1);assert.deepEqual(ledger(f.c).budgets,before.budgets);assert.deepEqual(ledger(f.c).sources,before.sources);
});

for (const prior of ['clone', 'ordinary'])
test('a cancelled owner can inspect missing history without reactivation after ' + prior, async t => {
 const f = await world(t), {c, cid:conversationId} = f;
 if (prior === 'ordinary') await ordinary(f);
 const {workId} = await c.startConversationChange(await f.options());
 const owner = {conversationId, expectedGeneration:c.inspectConversation(conversationId).generation,
  expectedModelRevision:c.getConversationModelChoice(conversationId).revision};
 const clone = prior === 'clone' ? await c.forkConversation({...owner, kind:'clone'}) : c.createConversation({projectId:'P'});
 c.store.run('INSERT INTO obligations VALUES(?,?,?)','raw-incomplete-old-entry',workId,
  JSON.stringify({kind:'raw-findings-incomplete',state:'pending',launchId:'old',nativeEntryId:'entry'}));
 await c.cancelWork({workId});
 // Exercise the real admission and recollection path, without a usable producer.
 delete c.changes.drive;
 const resume = {...owner, workId, expectedEpoch:c.inspectWork(workId).epoch, resumeCancelled:true};
 const before = ledger(c);
 const held = await c.resumeConversationChange(resume);
 assert.equal(held.state,'CANCELLED');
 assert.match(held.nextAction,/Restore the exact native history/);
 assert.deepEqual(ledger(c), before);
 assert.throws(() => c.effects.grantContext(workId), /Context origin unavailable/);
 await assert.rejects(c.resumeConversationChange({...resume, conversationId:clone.conversationId,
  expectedGeneration:c.inspectConversation(clone.conversationId).generation,
  expectedModelRevision:c.getConversationModelChoice(clone.conversationId).revision}), /Context origin unavailable|original source conversation/);
 assert.deepEqual(ledger(c), before);
});

test('a refused cross-conversation resume rolls back exact-target revival',async t=>{
 const f=await world(t),begun=await f.c.startConversationChange(await f.options());await f.c.cancelWork({workId:begun.workId});const other=await f.models.newConversation({projectId:'P'}),before=ledger(f.c);
 await assert.rejects(f.c.resumeConversationChange({conversationId:other.conversationId,expectedGeneration:0,expectedModelRevision:f.c.getConversationModelChoice(other.conversationId).revision,workId:begun.workId,expectedEpoch:f.c.inspectWork(begun.workId).epoch,resumeCancelled:true}),/original source conversation/);assert.deepEqual(ledger(f.c),before);
});

test('withdrawing ordinary delivery preserves owner corrections in their submitted project', async t => {
 const f = await world(t), {c, cid:conversationId} = f;
 const {workId} = await c.startConversationChange(await f.options());
 await c.cancelWork({workId});
 const current = () => ({conversationId, expectedGeneration:c.inspectConversation(conversationId).generation});
 const move = projectId => c.changeConversationProject({...current(), projectId});
 const withdraw = ({inputId}) => {
  const row = c.inspectConversationInputs(conversationId).find(input => input.inputId === inputId);
  assert.equal(row?.withdrawEligible, true, JSON.stringify(row?.holds));
  c.recoverConversationInput({conversationId, inputId, expectedContext:row.fingerprint, action:'withdraw'});
 };
 await move('Q');
 const other = await c.queueConversationInput({...current(), text:'Only Q', mode:'idle'});
 c.capacity.acquire = async () => {throw Error('CONTROLLED_NO_ENGINE_ADMISSION');};
 const turn = await c.runConversation({conversationId, initialInputId:other.inputId, ...f.models.conversationOperation(conversationId)});
 assert.equal(turn.status, 'unavailable');
 withdraw(other);
 await move('P');
 // Plain input has no file-context manifest. Its original project still binds.
 const correction = await c.queueConversationInput({...current(), text:'Revise the original P change before delivery', mode:'idle'});
 const held = () => c.interactionCore.impacts(workId, true).filter(row => row.data.effectHold).map(row => row.input_id);
 assert.deepEqual(held(), [correction.inputId]);
 withdraw(correction);
 assert.deepEqual(held(), [correction.inputId]);
 const scope = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId).data).scopeTransition;
 const drift = () => {
  const {raw} = c.store.one('SELECT raw FROM sources WHERE id=?', scope.sourceId);
  try {
   c.store.run('UPDATE sources SET raw=? WHERE id=?', JSON.stringify({...scope, projectId:'Q'}), scope.sourceId);
   assert.throws(held, /feedback project/);
  } finally {c.store.run('UPDATE sources SET raw=? WHERE id=?', raw, scope.sourceId);}
 };
 drift();
 await move('Q');
 drift();
 const {origin} = c.store.one('SELECT origin FROM sources WHERE id=?', correction.sourceId);
 try {
  c.store.run('UPDATE sources SET origin=? WHERE id=?', '{}', correction.sourceId);
  assert.throws(held, /feedback/);
 } finally {c.store.run('UPDATE sources SET origin=? WHERE id=?', origin, correction.sourceId);}
 assert.deepEqual(held(), [correction.inputId]);
});

test('stale or pre-aborted start consumes no source, work or allowance',async t=>{
 const f=await world(t),options=await f.options(),before=ledger(f.c),abort=new AbortController();abort.abort();
 assert.throws(()=>f.c.startConversationChange({...options,expectedGeneration:options.expectedGeneration+1}),/selection changed/);assert.throws(()=>f.c.startConversationChange({...options,signal:abort.signal}),/abort/i);assert.deepEqual(ledger(f.c),before);
 const pending=f.c.startConversationChange(options);const state=JSON.parse(f.c.store.one('SELECT data FROM conversation_state WHERE conversation=?',f.cid).data);
 f.c.store.run('UPDATE conversation_state SET data=? WHERE conversation=?',JSON.stringify({...state,modelChoice:{...state.modelChoice,revision:state.modelChoice.revision+1}}),f.cid);
 await assert.rejects(pending,/selection changed/);assert.deepEqual(ledger(f.c).works,before.works);assert.deepEqual(ledger(f.c).budgets,before.budgets);assert.equal(f.c.managedOperations.size,0);
});

for (const cancellation of ['signal','work']) test(cancellation+' abort during actual capture records one cancellation and retains activation recovery',async t=>{
 const f=await world(t),abort=new AbortController(),s=f.c.store,run=s.run.bind(s);let observed=false,preparation;
 let cancelled;
 s.run=(sql,...args)=>{const result=run(sql,...args);if(sql.startsWith('UPDATE runs SET')&&args.includes('CAPTURING')&&!observed){observed=true;queueMicrotask(()=>{
  preparation=f.c.inspectConversationChangePreparation(f.cid);
  if(cancellation==='signal') abort.abort();
  else cancelled=f.c.cancelWork({workId:f.c.inspectConversation(f.cid).workId});
 });}return result;};
 let view;try{view=await f.c.startConversationChange({...await f.options(),signal:abort.signal});}finally{s.run=run;}
 await cancelled;
 assert.equal(observed,true);assert.equal(f.calls.length,0);assert.equal(f.c.inspectWork(view.workId).state,'CANCELLED');assert.equal(view.ownerActivation,'pending');assert.equal(view.execution.consumed,1);assert.equal(f.c.inspectConversation(f.cid).workId,view.workId);
 assert.equal(s.one("SELECT COUNT(*) AS n FROM sources WHERE json_extract(origin,'$.kind')='owner-task-cancel'").n,1);
 assert.equal(preparation,'capture');
 assert.equal(f.c.inspectConversationChangePreparation(f.cid),undefined);
 const resume=f.c.resumeConversationChange({conversationId:f.cid,expectedGeneration:f.c.inspectConversation(f.cid).generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision,workId:view.workId,expectedEpoch:f.c.inspectWork(view.workId).epoch,resumeCancelled:true});
 assert.equal(f.c.inspectConversationChangePreparation(f.cid),undefined);
 const resumed=await resume;assert.equal(resumed.ownerActivation,'complete');assert.equal(f.calls.length,1);assert.equal(resumed.execution.consumed,1);
});

test('model-free management activation recovers non-null owner CID and cancelled family root',async t=>{
 const f=await world(t),s=f.c.store,run=s.run.bind(s);let workId;
 s.run=(sql,...args)=>{const result=run(sql,...args);if(sql==='UPDATE works SET data=? WHERE id=?'&&JSON.parse(args[0]).ownerRootActivation?.state==='COMPLETE')throw Error('Controlled activation storage failure');return result;};
 try{await assert.rejects(f.c.startConversationChange(await f.options()),e=>{workId=e.workId;return !!workId;});}finally{s.run=run;}
 const generation=f.c.inspectConversation(f.cid).generation;await f.c.forkConversation({kind:'clone',conversationId:f.cid,expectedGeneration:generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision});await f.c.cancelWork({workId});const epoch=f.c.inspectWork(workId).epoch,budgets=ledger(f.c).budgets;
 await f.c.close();const reopened=await openController({installationHome:f.home},{managementOnly:true});try{const view=reopened.activateChangeOwner({workId,expectedEpoch:epoch,resumeCancelled:true});assert.equal(view.ownerActivation,'complete');assert.deepEqual(ledger(reopened).budgets,budgets);assert.equal(reopened.inspectWork(workId).state,'ACTIVE');}finally{await reopened.close();}
});

test('explicit work cancellation aborts the supervisor in a stage gap and preserves its allowance',async t=>{
 const f=await world(t),entered=latch();f.c.changes.drive=async input=>{entered.resolve(input);await new Promise(resolve=>input.signal.aborted?resolve():input.signal.addEventListener('abort',resolve,{once:true}));return f.c.inspectChange(input.workId);};
 const pending=f.c.startConversationChange(await f.options()),input=await entered.promise,before=ledger(f.c).budgets;
 await f.c.cancelWork({workId:input.workId});const cancelled=await pending;assert.equal(f.c.inspectWork(input.workId).state,'CANCELLED');assert.equal(input.signal.aborted,true);assert.equal(cancelled.workId,input.workId);assert.deepEqual(ledger(f.c).budgets,before);assert.equal(f.c.managedOperations.size,0);
});

test('retained queued input refuses before new source or budget writes',async t=>{
 const f=await world(t),options=await f.options(),receipt=await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'Retained input',mode:'idle'}),before=ledger(f.c);
 assert.throws(()=>f.c.startConversationChange(options),pendingRecovery(receipt.inputId));assert.deepEqual(ledger(f.c),before);
 assert.equal(f.c.store.one('SELECT state FROM conversation_inputs WHERE id=?',receipt.inputId).state,'QUEUED');
});


test('unknown original cleanup refuses resume before any execution or record mutation',async t=>{
 const f=await world(t),begun=await f.c.startConversationChange(await f.options());f.c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?",begun.workId);const before=ledger(f.c),calls=f.calls.length;
 assert.throws(()=>f.c.resumeConversationChange({conversationId:f.cid,expectedGeneration:f.c.inspectConversation(f.cid).generation,expectedModelRevision:f.c.getConversationModelChoice(f.cid).revision,workId:begun.workId,expectedEpoch:begun.epoch}),e=>e.code==='CLEANUP_UNKNOWN'&&e.workId===begun.workId);
 assert.deepEqual(ledger(f.c),before);assert.equal(f.calls.length,calls);
});
