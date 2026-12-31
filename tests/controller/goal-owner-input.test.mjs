import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {scripted} from './effect-fixture.mjs';
let root;
after(async()=>{if(root)await fs.rm(root,{recursive:true,force:true});});

async function question(t){
    root??=await temporaryDirectory('goal-owner-input');
    const home=path.join(root,'home'),prior=process.env.TMPDIR;
    const c=await openController({installationHome:home});process.env.TMPDIR=path.join(home,'artifacts');
    t.after(async()=>{await c.close();if(prior===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=prior;});
    const cid=c.createConversation().conversationId,goal=c.createGoal({endpoint:'response',conversationId:cid,objective:'Choose the intended design',criteria:['Keep the owner decision']});
    let calls=0;
    const model=scripted(()=>++calls===1?{tool:{name:'goal_progress',arguments:{disposition:'need-owner',plan:'Use the owner design',nextAction:'Choose dark or light',reason:'Owner design decision required',resultIds:[]}}}:{text:'Choose dark or light?'});
    model.provider='goal-owner-input-'+randomUUID();model.definition.api='goal-owner-input-api-'+randomUUID();
    c.startGoal({goalId:goal.goalId,expectedRevision:goal.revision,model});
    const waiting=await c.waitGoal(goal.goalId);assert.equal(waiting.state,'WAITING_INPUT',waiting.reason);
    const view=c.inspectConversation(cid),draft=c.setDraft({conversationId:cid,expectedRevision:view.draft.revision,text:'PICK-DARK'});
    const expected=c.inspectGoalOwnerInput(cid);assert.ok(expected);
    const options={conversationId:cid,expectedGeneration:view.generation,draftRevision:draft.revision,text:'PICK-DARK',mode:'idle'};
    return {c,cid,goal:c.inspectGoal(goal.goalId),expected,options,calls:()=>calls};
}
const counts=c=>['runs','goal_attempts','conversation_inputs'].map(table=>c.store.one('SELECT COUNT(*) n FROM '+table).n);

test('a settled owner question retains an exact acknowledged answer without a producer or goal attempt',async t=>{
    const f=await question(t),before=counts(f.c);
    const receipt=await f.c.queueConversationInputWithContext(f.options,undefined,'retain',true,f.expected);
    assert.deepEqual(counts(f.c),[before[0],before[1],before[2]+1]);assert.equal(f.calls(),2);
    assert.equal(receipt.acknowledgedDraft.text,'');assert.equal(f.c.inspectConversation(f.cid).draft.text,'');
    assert.equal(f.c.pendingGoalInput(f.goal.goalId)[0].inputId,receipt.inputId);
    assert.equal(f.c.store.one('SELECT state FROM conversation_inputs WHERE id=?',receipt.inputId).state,'QUEUED');
    assert.equal(f.c.inspectGoalOwnerInput(f.cid),undefined);
});
test('a shell answer preserves the editor draft and checks the same question through capture', async t => {
    const f = await question(t), before = counts(f.c);
    const input = { conversationId: f.cid, expectedGeneration: f.options.expectedGeneration, mode: 'idle', text: 'Choose light' };
    const save = question => f.c.queueConversationInputWithContext(input, undefined, 'retain', false, question);
    const pending = save(f.expected);
    f.c.extendGoal({ goalId: f.goal.goalId, expectedRevision: f.goal.revision, units: 1, reason: 'Allow a final check' });
    await assert.rejects(pending, error => error.code === 'GOAL_OWNER_INPUT_CHANGED');
    assert.deepEqual(counts(f.c), before);
    const current = f.c.inspectGoalOwnerInput(f.cid);
    assert.ok(current);
    const receipt = await save(current);
    assert.equal(receipt.state, 'QUEUED');
    assert.equal(receipt.acknowledgedDraft, undefined);
    assert.equal(f.c.inspectConversation(f.cid).draft.text, 'PICK-DARK');
    assert.deepEqual(counts(f.c), [before[0], before[1], before[2] + 1]);
});

for(const drift of ['pause','revision','direction'])test('goal answer capture refuses '+drift+' drift before acknowledgement and never falls back to dispatch',async t=>{
    const f=await question(t),before=counts(f.c);
    const pending=f.c.queueConversationInputWithContext(f.options,undefined,'retain',true,f.expected);
    if(drift==='pause')await f.c.pauseGoal({goalId:f.goal.goalId,expectedRevision:f.goal.revision,reason:'Owner pause during capture'});
    else if(drift==='revision')f.c.reviseGoal({endpoint:'response',goalId:f.goal.goalId,expectedRevision:f.goal.revision,objective:'Changed goal',criteria:['New explicit intent'],reason:'Owner changes question'});
    else await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:f.options.expectedGeneration,text:'New owner direction',mode:'idle'});
    await assert.rejects(pending,error=>error.code==='GOAL_OWNER_INPUT_CHANGED');
    assert.equal(f.c.inspectConversation(f.cid).draft.text,'PICK-DARK');assert.equal(f.calls(),2);
    assert.deepEqual(counts(f.c),[before[0],before[1],before[2]+Number(drift==='direction')]);
});
for(const mutation of ['report','run','direction','identity'])test('owner question proof rejects mismatched '+mutation+' evidence',async t=>{
    const f=await question(t),attempt=f.c.inspectGoal(f.goal.goalId).attempts.at(-1);
    if(mutation==='report')f.c.store.run("UPDATE goal_attempts SET data=json_set(data,'$.report.disposition','wait-external') WHERE id=?",attempt.attemptId);
    if(mutation==='run')f.c.store.run("UPDATE runs SET phase='UNKNOWN' WHERE id=?",attempt.runId);
    if(mutation==='direction')f.c.store.run('UPDATE conversation_state SET direction=direction+1 WHERE conversation=?',f.cid);
    if(mutation==='identity')f.c.store.run("UPDATE goal_attempts SET data=json_set(data,'$.identity.generation',999) WHERE id=?",attempt.attemptId);
    if(mutation==='report')assert.equal(f.c.inspectGoalOwnerInput(f.cid),undefined);
    else assert.throws(()=>f.c.inspectGoalOwnerInput(f.cid),error=>error.code==='GOAL_OWNER_INPUT_UNAVAILABLE');
    if(mutation==='run')f.c.store.run("UPDATE runs SET phase='SETTLED' WHERE id=?",attempt.runId);
});

test('unreadable execution evidence holds the answer and keeps the goal inspectable', async t => {
    const f = await question(t), attempt = f.goal.attempts.at(-1);
    const original = f.c.store.one('SELECT data FROM runs WHERE id=?', attempt.runId);
    try {
        f.c.store.run('UPDATE runs SET data=? WHERE id=?', '{', attempt.runId);
        assert.throws(() => f.c.inspectGoalOwnerInput(f.cid), error => error.code === 'GOAL_OWNER_INPUT_UNAVAILABLE');
        assert.deepEqual(f.c.inspectGoal(f.goal.goalId), f.goal);
        await assert.rejects(async () => f.c.queueConversationInputWithContext(f.options, undefined, 'retain', true, f.expected),
            error => error.code === 'GOAL_OWNER_INPUT_CHANGED');
        assert.equal(f.c.inspectConversation(f.cid).draft.text, f.options.text);
    } finally {
        f.c.store.run('UPDATE runs SET data=? WHERE id=?', original.data, attempt.runId);
    }
    assert.deepEqual(f.c.inspectGoalOwnerInput(f.cid), f.expected);
});

test('allowance-only extensions preserve the same question and bind a fresh current answer snapshot',async t=>{
    const f=await question(t),before=counts(f.c);
    const changed=f.c.extendGoal({goalId:f.goal.goalId,expectedRevision:f.goal.revision,units:2,reason:'Retain the same owner question'});
    const fresh=f.c.inspectGoalOwnerInput(f.cid);assert.equal(fresh.revision,changed.revision);
    assert.equal(fresh.attemptId,f.expected.attemptId);assert.notEqual(fresh.fingerprint,f.expected.fingerprint);
    await assert.rejects(async()=>f.c.queueConversationInputWithContext(f.options,undefined,'retain',true,f.expected),error=>error.code==='GOAL_OWNER_INPUT_CHANGED');
    await f.c.queueConversationInputWithContext(f.options,undefined,'retain',true,fresh);
    assert.deepEqual(counts(f.c),[before[0],before[1],before[2]+1]);assert.equal(f.calls(),2);
});

test('an unverifiable recorded question remains held after extension instead of becoming an ordinary send',async t=>{
    const f=await question(t);
    f.c.store.run("UPDATE goal_attempts SET data=json_set(data,'$.ownerContinuation.eventFingerprint','changed') WHERE id=?",f.expected.attemptId);
    f.c.extendGoal({goalId:f.goal.goalId,expectedRevision:f.goal.revision,units:2,reason:'Keep diagnostic evidence'});
    assert.throws(()=>f.c.inspectGoalOwnerInput(f.cid),error=>error.code==='GOAL_OWNER_INPUT_UNAVAILABLE');
    assert.equal(f.c.inspectConversation(f.cid).draft.text,'PICK-DARK');assert.equal(f.calls(),2);
});
