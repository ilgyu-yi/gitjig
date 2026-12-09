import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController,ControllerError} from '../../dist/controller/index.js';
import {goalCommands} from '../../dist/ui/goal-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

const definition={objective:'Original goal',criteria:['Keep original evidence']};
const tables=['goals','goal_events','goal_attempts','conversation_inputs','sources','works','runs','budgets'];
const ledger=c=>Object.fromEntries(tables.map(table=>[table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')]));
async function world(t,existing=false){
    const root=await temporaryDirectory('goal-creation'),c=await openController({installationHome:path.join(root,'home')});
    t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});
    const cid=c.createConversation().conversationId,goal=existing?c.createGoal({endpoint:'response',conversationId:cid,...definition}):undefined;
    return {c,cid,goal};
}
const input=async f=>f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'Original pending request',mode:'idle'});
function command(f,overrides={}){
    return goalCommands({controller:f.c,isCurrent:()=>true,locale:()=> 'en',notice(){},
        input:async()=>assert.fail('A blocked creation opened a definition form'),
        choose:async(_title,rows)=>rows[0],resolve:async()=>assert.fail('Creation cannot resolve a model'),...overrides})[0];
}

test('creation inspection and final admission share the original unfinished goal rule',async t=>{
    const f=await world(t),before=ledger(f.c);
    assert.deepEqual(f.c.inspectGoalCreation(f.cid),{hold:null});assert.deepEqual(ledger(f.c),before);
    const goal=f.c.createGoal({endpoint:'response',conversationId:f.cid,...definition}),saved=ledger(f.c);
    assert.deepEqual(f.c.inspectGoalCreation(f.cid),{hold:{kind:'goal',goalId:goal.goalId}});
    assert.throws(()=>f.c.createGoal({endpoint:'response',conversationId:f.cid,...definition}),/idle conversation without an unfinished goal/);
    assert.deepEqual(ledger(f.c),saved);
    await f.c.pauseGoal({goalId:goal.goalId,expectedRevision:goal.revision,reason:'Explicit owner cancellation',cancel:true});
    assert.deepEqual(f.c.inspectGoalCreation(f.cid),{hold:null});
    const next=f.c.createGoal({endpoint:'response',conversationId:f.cid,...definition});assert.notEqual(next.goalId,goal.goalId);
});

for(const state of ['QUEUED','NATIVE_PENDING','INITIAL_RESERVED','RECONCILIATION_REQUIRED'])test(`pending ${state} is inspected before fields without changing final refusal`,async t=>{
    const f=await world(t),receipt=await input(f);
    // Controlled retained delivery phase over the real owner receipt and source.
    f.c.store.run('UPDATE conversation_inputs SET state=? WHERE id=?',state,receipt.inputId);
    const before=ledger(f.c);
    assert.deepEqual(f.c.inspectGoalCreation(f.cid),{hold:{kind:'inputs'}});
    assert.throws(()=>f.c.createGoal({endpoint:'response',conversationId:f.cid,...definition}),error=>state==='RECONCILIATION_REQUIRED'
        ? error instanceof ControllerError&&error.code==='NATIVE_INPUT_RECOVERY_REQUIRED'
        : /Reconcile pending conversation input/.test(error.message));
    assert.equal(await command(f).run('create',f.cid),'cancelled');assert.deepEqual(ledger(f.c),before);
});

for(const existing of [false,true])test(`unknown physical state distinguishes marker-only recovery from an exact goal · existing=${existing}`,async t=>{
    const f=await world(t,existing);
    f.c.store.run("UPDATE conversation_state SET resource='UNKNOWN',data=json_set(data,'$.nativeInputRecovery',json(?)) WHERE conversation=?",
        JSON.stringify({format:'gitjig-native-input-recovery-1',runId:'not-attributed',generation:0,reason:'queue-disposition-uncertain'}),f.cid);
    const before=ledger(f.c);
    assert.deepEqual(f.c.inspectGoalCreation(f.cid),{hold:existing?{kind:'goal',goalId:f.goal.goalId}:{kind:'conversation'}});
    assert.throws(()=>f.c.createGoal({endpoint:'response',conversationId:f.cid,...definition}),error=>error.code==='NATIVE_INPUT_RECOVERY_REQUIRED');
    assert.deepEqual(ledger(f.c),before);
});

for(const source of ['idle','running'])test(`explicit existing-goal entry opens its same overview only on selection · ${source}`,async t=>{
    const f=await world(t,true);let menus=0;
    if(source==='running')f.c.store.run("UPDATE conversation_state SET resource='RUNNING' WHERE conversation=?",f.cid);
    const before=ledger(f.c);
    const result=await command(f,{choose:async(title,rows)=>{
        if(++menus===1){assert.equal(title,uiText('en','goal.createBlockedGoal'));assert.equal(rows[0],uiText('en','goal.back'));return uiText('en','goal.openExisting');}
        assert.ok(title.includes('Original goal'));assert.ok(rows.includes(uiText('en','goal.close')));return rows[0];
    }}).run('create New proposed intent',f.cid);
    assert.equal(result,'cancelled');assert.equal(menus,2);assert.deepEqual(ledger(f.c),before);
});

for(const route of ['inputs','setup'])test(`creation recovery does not acknowledge its caller or automatically collect fields · ${route}`,async t=>{
    const f=await world(t);await input(f);const before=ledger(f.c);let opened=0;
    const handler=command(f,{choose:async()=>uiText('en',route==='inputs'?'goal.inspectInputs':'goal.setup'),
        [route==='inputs'?'inputs':'readiness']:async(target,context)=>{
            assert.equal(target,f.cid);assert.equal(context,undefined);opened++;return 'completed';
        }});
    const context={submission:{conversationId:f.cid,text:'/goal create',revision:1},acknowledgeSubmission:()=>assert.fail('Recovery acknowledged the new goal request')};
    assert.equal(await handler.run('create',f.cid,context),'cancelled');assert.equal(opened,1);assert.deepEqual(ledger(f.c),before);
});

test('empty-goal recovery refreshes availability but still requires explicit Create after withdrawal',async t=>{
    const f=await world(t);await input(f);let menus=0,after;
    const result=await command(f,{choose:async(title,rows)=>{
        if(++menus===1){assert.equal(title,uiText('en','goal.createBlockedInputs'));assert.ok(!rows.includes(uiText('en','goal.createEntry')));return uiText('en','goal.inspectInputs');}
        assert.equal(title,uiText('en','goal.empty'));return rows[0];
    },inputs:async()=>{
        const [pending]=f.c.inspectConversationInputs(f.cid);
        f.c.recoverConversationInput({conversationId:f.cid,inputId:pending.inputId,expectedContext:pending.fingerprint,action:'withdraw'});
        after=ledger(f.c);return 'completed';
    }}).run('',f.cid);
    assert.equal(result,'cancelled');assert.equal(menus,2);assert.deepEqual(ledger(f.c),after);
});

for(const moment of ['objective','criterion','allowance'])test(`new pending input during ${moment} refuses the stale definition before another form`,async t=>{
    const f=await world(t);let forms=0,after;
    const replies=moment==='objective'?['Owner']:moment==='criterion'?['Owner','Criterion']:['Owner','Criterion','12'];
    const result=command(f,{choose:async(title,rows)=>title===uiText('en','goal.endpoint.choose')?uiText('en','goal.endpoint.response'):moment==='allowance'?uiText('en','goal.customAllowance'):rows[0],
        input:async()=>{
            const reply=replies[forms++];assert.notEqual(reply,undefined);
            if(forms===replies.length){await input(f);after=ledger(f.c);}
            return reply;
        }}).run('create',f.cid);
    await assert.rejects(result,error=>error.message===uiText('en','goal.createChanged'));
    assert.equal(forms,replies.length);assert.deepEqual(ledger(f.c),after);
});

test('unavailable creation facts cannot become an empty eligible goal slot',async t=>{
    const f=await world(t),before=ledger(f.c);let views=0;
    f.c.inspectGoalCreation=()=>{throw Error('UNAVAILABLE_CREATION_OBSERVATION');};
    assert.equal(await command(f,{choose:async(title,rows)=>{views++;assert.equal(title,uiText('en','goal.createUnavailable'));assert.deepEqual(rows,[uiText('en','goal.back')]);return rows[0];}}).run('',f.cid),'cancelled');
    assert.equal(views,1);assert.deepEqual(ledger(f.c),before);
});

test('terminal goal retains details and input inspection instead of offering invalid creation',async t=>{
    const f=await world(t,true);await f.c.pauseGoal({goalId:f.goal.goalId,expectedRevision:f.goal.revision,reason:'Owner cancelled',cancel:true});
    await input(f);let menus=0,inspections=0;const before=ledger(f.c);
    assert.equal(await command(f,{choose:async(title,rows)=>{
        assert.ok(title.includes(uiText('en','goal.createBlockedInputs')));assert.ok(!rows.includes(uiText('en','goal.new')));
        assert.ok(rows.includes(uiText('en','goal.details')));return ++menus===1?uiText('en','goal.inspectInputs'):rows[0];
    },inputs:async()=>{inspections++;return 'cancelled';}}).run('',f.cid),'cancelled');
    assert.equal(inspections,1);assert.equal(menus,2);assert.deepEqual(ledger(f.c),before);
});
