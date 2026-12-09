import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWaitWorld} from './original-failed-wait-fixture.mjs';
import {structuredAssignmentWorld} from './structured-assignment-fixture.mjs';
import {recordedDelegatedResultText,delegatedWaitStatus,hasRecordedDelegatedStop,recommendedDelegatedRecovery,stoppedDelegatedWaitTargets} from '../../dist/ui/recorded-delegated-result.js';
import {changeCommands} from '../../dist/ui/change-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

const ledger = c => JSON.stringify(Object.fromEntries(['conversation_assignments','conversation_notifications','conversation_inputs','works','runs','budgets']
    .map(table => [table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')])));
const noResult = (t, options = {}) => failedWaitWorld(t,{waitForResult:false,originalGovernedDispatch:true,...options,
    async prepareResult(c,child){await options.prepareResult?.(c,child);throw Error('Controlled failure before result publication');}});

for (const cancelled of [false,true]) test('an owner without WAIT discovers the original '+(cancelled?'cancelled task':'failed launch')+' without asking',async t=>{
    const f=await noResult(t,{prepareResult:cancelled?async(c,child)=>{
        await c.cancelWork({workId:child.workId,expectedEpoch:c.inspectWork(child.workId).epoch,explicitOwnerRequest:true});
    }:undefined});
    const events=[];const unsubscribe=f.c.subscribeInteraction(event=>events.push(event));
    try {await f.settle();} finally {unsubscribe();}
    const c=f.c,child=f.children[0],before=ledger(c),view=c.inspectRecordedDelegatedResults(f.parent);
    assert.equal(c.inspectConversationWait(f.parent),undefined);
    assert.equal(c.inspectConversation(f.parent).state,'IDLE');
    assert.ok(events.some(event=>event.conversationId===f.parent),'Original host settlement refreshes the owner');
    assert.equal(view.entries.length,0);assert.equal(view.directAssignmentStops.length,1);assert.equal(view.unavailable,false);
    assert.deepEqual(view.directAssignmentStops[0],{assignmentId:child.assignmentId,conversationId:child.conversationId,workId:child.workId,
        state:cancelled?'CANCELLED':'UNAVAILABLE',direct:true,candidate:'absent'});
    assert.equal(hasRecordedDelegatedStop(view),true);
    const text=recordedDelegatedResultText(view,'en',100);
    assert.ok(text.includes(uiText('en',cancelled?'task.awaitedCancelled':'delegated.executionStopped')));
    assert.ok(text.includes(uiText('en','delegated.noPublishedResult')));assert.ok(text.includes('/result --delegated'));
    const original=c.inspectDelegatedWaitWork(f.parent,child.assignmentId);
    assert.equal(original.workId,child.workId);assert.equal(original.cleanupUnconfirmed,false);
    assert.equal(original.candidate,'absent');
    if(!cancelled)assert.match(original.launchDiagnostic.text,/Controlled failure before result publication/);
    assert.equal(!!original.cancellation,cancelled);
    assert.equal(ledger(c),before,'Read-only discovery and original inspection preserve all ledgers');
    f.pass();
});

test('a published unavailable planning checkpoint remains a stopped assignment with a recorded phase',async t=>{
    const f=await failedWaitWorld(t,{waitForResult:false,originalGovernedDispatch:true,prepareResult(c,child){
        const row=c.store.one('SELECT data FROM change_state WHERE work=?',child.workId),data=JSON.parse(row.data);
        c.store.run('UPDATE change_state SET phase=?,data=? WHERE work=?','PLANNING',JSON.stringify({...data,blocked:[],nextAction:'planChange'}),child.workId);
    }});
    await f.settle();const c=f.c,before=ledger(c),view=c.inspectRecordedDelegatedResults(f.parent),entry=view.entries[0];
    assert.equal(entry.phase,'PLANNING');assert.equal(entry.assignmentState,'UNAVAILABLE');assert.equal(entry.candidateVersion,null);
    assert.equal(hasRecordedDelegatedStop(view),true);assert.equal(recommendedDelegatedRecovery(view,undefined).resultId,entry.resultId);
    const text=recordedDelegatedResultText(view,'en',120);
    assert.ok(text.includes(uiText('en','delegated.executionStopped')));assert.ok(text.includes(uiText('en','delegated.partial')));
    assert.ok(text.includes(uiText('en','delegated.noCandidate')));assert.equal(ledger(c),before);
    f.pass();
});

test('cancellation after an older publication does not disappear behind that historical result',async t=>{
    const f=await failedWaitWorld(t,{waitForResult:false,originalGovernedDispatch:true});await f.settle();
    const child=f.children[0],c=f.c,published=c.inspectRecordedDelegatedResults(f.parent).entries[0].resultId;
    await c.cancelWork({workId:child.workId,expectedEpoch:c.inspectWork(child.workId).epoch,explicitOwnerRequest:true});
    const view=c.inspectRecordedDelegatedResults(f.parent);
    assert.equal(view.entries[0].resultId,published);assert.equal(view.directAssignmentStops[0].state,'CANCELLED');
    const text=recordedDelegatedResultText(view,'en',120);
    assert.ok(text.includes(uiText('en','task.awaitedCancelled')));assert.ok(text.includes(uiText('en','delegated.noPublishedResult')));
    assert.ok(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).cancellation);
    f.pass();
});

test('explicit original recovery preserves the old publication while exposing RECOVERY_READY separately',async t=>{
    const request='Recover the cancelled original without executing it.';
    const f=await failedWaitWorld(t,{waitForResult:false,originalGovernedDispatch:true,onOwnerPrompt(context,text,[child]){
        if(text!==request)return;
        const latest=context.messages.findLastIndex(message=>message.role==='user');
        const result=context.messages.slice(latest+1).find(message=>message.role==='toolResult'&&message.toolName==='conversation_recover_assignment');
        if(!result)return{tool:{name:'conversation_recover_assignment',arguments:{assignmentId:child.assignmentId,
            expectedWorkEpoch:2,observedDirectionRevision:0,reason:'Explicitly recover the original task for read-only review; do not reenter it.'}}};
        assert.equal(result.isError,false,JSON.stringify(result.content));return{text:'Original recovery is ready; no child execution was started.'};
    }});
    await f.settle();const c=f.c,s=c.store,child=f.children[0],old=c.inspectRecordedDelegatedResults(f.parent).entries[0].resultId;
    await c.cancelWork({workId:child.workId,expectedEpoch:c.inspectWork(child.workId).epoch,explicitOwnerRequest:true});
    assert.equal(c.inspectWork(child.workId).epoch,2);assert.equal(c.inspectConversation(child.conversationId).directionRevision,0);
    const runs=s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',child.workId),budget=s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY rowid',child.workId);
    await c.queueConversationInput({conversationId:f.parent,expectedGeneration:c.inspectConversation(f.parent).generation,text:request,mode:'idle'});
    assert.equal((await c.runConversation({conversationId:f.parent,model:f.model})).status,'delivered');await c.ordinary.drain();
    const view=c.inspectRecordedDelegatedResults(f.parent);assert.equal(view.entries[0].resultId,old);
    assert.equal(view.directAssignmentStops[0].state,'RECOVERY_READY');assert.equal(view.directAssignmentStops[0].cleanupUnconfirmed,undefined);
    assert.equal(recommendedDelegatedRecovery(view,undefined),undefined,'A current recovery checkpoint takes priority over an old blocked publication');
    assert.ok(recordedDelegatedResultText(view,'en',120).includes(uiText('en','task.awaitedRecovery')));
    assert.deepEqual(s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',child.workId),runs);
    assert.deepEqual(s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY rowid',child.workId),budget);f.pass();
});

test('known pending and settling producers are excluded; unconfirmed settlement remains explicit',async t=>{
    const f=await noResult(t),c=f.c,child=f.children[0],s=c.store;
    assert.equal(c.inspectRecordedDelegatedResults(f.parent).directAssignmentStops,undefined,'No settled failure exists before release');
    await f.settle();
    const run=s.one('SELECT * FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1',child.workId),state=s.one('SELECT resource FROM conversation_state WHERE conversation=?',child.conversationId);
    s.run("UPDATE runs SET phase='RUNNING' WHERE id=?",run.id);
    s.run("UPDATE conversation_state SET resource='SETTLING' WHERE conversation=?",child.conversationId);
    const pending=c.inspectRecordedDelegatedResults(f.parent);assert.equal(pending.directAssignmentStops,undefined);assert.equal(pending.unavailable,false);
    s.run('UPDATE runs SET phase=? WHERE id=?',run.phase,run.id);s.run('UPDATE conversation_state SET resource=? WHERE conversation=?',state.resource,child.conversationId);
    const work=s.one('SELECT state FROM works WHERE id=?',child.workId);
    s.run("UPDATE works SET state='QUARANTINED' WHERE id=?",child.workId);
    const unknown=c.inspectRecordedDelegatedResults(f.parent),text=recordedDelegatedResultText(unknown,'en',100);
    const stop=unknown.directAssignmentStops[0];assert.equal(stop.cleanupUnconfirmed,true);assert.equal(stop.direct,true);assert.equal(stop.state,'UNAVAILABLE');assert.equal(stop.workId,child.workId);const settled=s.one('SELECT phase,reservation FROM runs WHERE id=?',run.id);assert.equal(settled.phase,'SETTLED');assert.equal(settled.reservation,'consumed');assert.equal(s.one('SELECT resource FROM conversation_state WHERE conversation=?',child.conversationId).resource,'IDLE');assert.equal(s.one("SELECT COUNT(*) n FROM runs WHERE work=? AND reservation='reserved'",child.workId).n,0);
    assert.equal(delegatedWaitStatus(stop,'en'),uiText('en','delegated.executionStoppedUnconfirmed'));assert.ok(text.includes(uiText('en','delegated.executionStoppedUnconfirmed')));assert.equal(delegatedWaitStatus({...stop,workId:null},'en'),uiText('en','workRecovery.settlementUnconfirmed'));assert.equal(delegatedWaitStatus({...stop,direct:false},'en'),uiText('en','workRecovery.settlementUnconfirmed'));assert.equal(recommendedDelegatedRecovery(unknown,undefined),undefined);
    assert.ok(!text.includes(uiText('en','delegated.executionStopped')));
    s.run('UPDATE works SET state=? WHERE id=?',work.state,child.workId);f.pass();
});

test('a missing allocation stays visible without borrowing a work ID or claiming settlement',async t=>{
    const f=await structuredAssignmentWorld(t);f.c.ordinary.h.launchChange=async()=>{throw Error('Controlled pre-allocation refusal');};
    await f.assign();const c=f.c,view=c.inspectRecordedDelegatedResults(f.parent);
    assert.equal(view.unavailable,true);assert.equal(view.directAssignmentStops.length,1);
    const stop=view.directAssignmentStops[0];assert.equal(stop.workId,null);assert.equal(stop.cleanupUnconfirmed,true);
    assert.equal(stop.candidate,'unknown');
    assert.equal(c.inspectDelegatedWaitWork(f.parent,stop.assignmentId),undefined);
    assert.ok(recordedDelegatedResultText(view,'en',100).includes(stop.assignmentId.slice(0,8)));
    f.pass();
});

test('candidate facts and optional recorded launch diagnostics retain their original proof and bounded display',async t=>{
    const f=await noResult(t);await f.settle();const c=f.c,s=c.store,child=f.children[0];
    const change=s.one('SELECT * FROM change_state WHERE work=?',child.workId);
    assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).candidate,'absent');
    s.run('UPDATE change_state SET candidate=? WHERE work=?','missing-candidate-version',child.workId);
    assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).candidate,'unknown');
    s.run('DELETE FROM change_state WHERE work=?',child.workId);
    assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).candidate,'unknown');
    s.run('INSERT INTO change_state('+Object.keys(change).join(',')+') VALUES('+Object.keys(change).map(()=>'?').join(',')+')',...Object.values(change));
    const base=s.one("SELECT * FROM change_versions WHERE work=? AND kind='base'",child.workId),id='controlled-display-candidate-'+child.workId;
    s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',id,child.workId,'candidate',base.id,base.artifact,base.hash,base.data);
    s.run('UPDATE change_state SET candidate=? WHERE work=?',id,child.workId);
    const candidate=c.inspectDelegatedWaitWork(f.parent,child.assignmentId);assert.equal(candidate.candidate,'present');
    const assignment=s.one('SELECT data FROM conversation_assignments WHERE id=?',child.assignmentId),data=JSON.parse(assignment.data);
    s.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify({...data,error:'Original \u001b[31m diagnostic '.repeat(500)}),child.assignmentId);
    const diagnostic=c.inspectDelegatedWaitWork(f.parent,child.assignmentId);assert.equal(diagnostic.launchDiagnostic.omitted,true);
    assert.ok(diagnostic.launchDiagnostic.text.length<=4096);assert.notEqual(diagnostic.proof,candidate.proof);
    let selected=false,body;
    const command=changeCommands({controller:c,locale:()=> 'en',isCurrent:()=>true,notice:()=>{},
        chooseItems:async(_title,choices)=>{if(selected)return 'back';selected=true;return choices.find(choice=>choice.value==='wait:'+child.assignmentId).value;},
        show:async(_title,text)=>{body=text;},execute:async()=>assert.fail('Viewing recorded diagnostics cannot dispatch work'),
    }).find(command=>command.name==='result');
    await command.run('--delegated',f.parent);
    assert.ok(body.includes('Original \\u001b[31m diagnostic'));assert.ok(!body.includes('\u001b'));
    assert.ok(!recordedDelegatedResultText(c.inspectRecordedDelegatedResults(f.parent),'en',100).includes('Original \\u001b[31m diagnostic'));
    s.run('UPDATE conversation_assignments SET data=? WHERE id=?',assignment.data,child.assignmentId);
    s.run('UPDATE change_state SET candidate=? WHERE work=?',change.candidate,child.workId);f.pass();
});

test('original-work selection rechecks non-WAIT custody and refuses a switched target',async t=>{
    const f=await noResult(t);await f.settle();const c=f.c,child=f.children[0],s=c.store;
    let switched=false,executed=false;
    const old=s.one('SELECT work FROM conversation_state WHERE conversation=?',child.conversationId).work;
    const command=changeCommands({controller:c,locale:()=> 'en',isCurrent:()=>true,notice:()=>{},show:async()=>assert.fail('A stale selection must not open evidence'),
        execute:async()=>{executed=true;},chooseItems:async(_title,choices)=>{
            const chosen=choices.find(choice=>choice.value==='wait:'+child.assignmentId);assert.ok(chosen);
            s.run('UPDATE conversation_state SET work=? WHERE conversation=?',c.inspectConversation(f.parent).workId,child.conversationId);switched=true;return chosen.value;
        }}).find(command=>command.name==='result');
    try {await assert.rejects(command.run('--delegated',f.parent),/changed/i);assert.equal(switched,true);assert.equal(executed,false);}
    finally{s.run('UPDATE conversation_state SET work=? WHERE conversation=?',old,child.conversationId);}
    f.pass();
});

test('a confirmed current WAIT narrows primary stops while unrelated direct work remains discoverable',async t=>{
    const f=await noResult(t);await f.settle();const view=f.c.inspectRecordedDelegatedResults(f.parent);
    const wait={conversationId:f.parent,workId:f.c.inspectConversation(f.parent).workId,runId:'current-other-run',generation:1,directionRevision:1,
        targets:[{assignmentId:'current-running-assignment',conversationId:'current-running-conversation',workId:'current-running-work',state:'RUNNING'}],omitted:0};
    assert.equal(stoppedDelegatedWaitTargets(wait,view).length,0);
    assert.equal(stoppedDelegatedWaitTargets(undefined,view).length,1);
    assert.equal(hasRecordedDelegatedStop(view),true);f.pass();
});
