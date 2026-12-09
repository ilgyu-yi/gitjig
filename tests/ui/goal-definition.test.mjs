import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {operationalDefaults} from '../../dist/app/operational-limits.js';
import {openController} from '../../dist/controller/index.js';
import {goalCommands} from '../../dist/ui/goal-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

const tables=['goals','goal_events','goal_attempts','works','runs','conversation_inputs','budgets'];
const ledger=c=>Object.fromEntries(tables.map(table=>[table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')]));
async function world(t,definition){
    const root=await temporaryDirectory('goal-definition'),c=await openController({installationHome:path.join(root,'home')});
    t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});
    const cid=c.createConversation().conversationId;
    const goal=definition&&c.createGoal({endpoint:'response',conversationId:cid,...definition});
    return {c,cid,goal};
}
function command(f,overrides={}){
    return goalCommands({controller:f.c,isCurrent:()=>true,locale:()=> 'en',
        input:async()=>assert.fail('Unexpected form'),choose:async(_title,rows)=>rows[0],notice(){},
        resolve:async()=>assert.fail('Definition edits cannot resolve a model'),...overrides})[0];
}

test('controller definition validation retains original raw byte, control and multiline rules',async t=>{
    const f=await world(t);
    for(const [objective,criterion] of [
        ['a'.repeat(8192),'b'.repeat(2048)],
        ['가'.repeat(2730)+'ab','기'.repeat(682)+'ab'],
        ['  First\nSecond\tcolumn  ','Retained\r\ncriterion\u0085'],
    ]){
        const cid=f.c.createConversation().conversationId;
        const goal=f.c.createGoal({endpoint:'response',conversationId:cid,objective,criteria:[criterion]});
        assert.equal(goal.objective,objective.trim());assert.deepEqual(goal.criteria,[criterion.trim()]);
    }
    for(const [objective,criteria] of [
        ['a'.repeat(8193),['valid']],[' '.repeat(8192)+'x',['valid']],
        ['가'.repeat(2731),['valid']],['valid',['기'.repeat(683)]],['valid',['b'.repeat(2049)]],
        ['valid',['']],['bad\x00value',['valid']],['valid',['bad\x1fvalue']],
    ]){
        const cid=f.c.createConversation().conversationId,before=ledger(f.c);
        assert.throws(()=>f.c.createGoal({endpoint:'response',conversationId:cid,objective,criteria}),/Goal text is empty, unsafe or exceeds its finite bound/);
        assert.deepEqual(ledger(f.c),before);
    }
});

test('correcting a later criterion preserves accepted objective and earlier criteria before one save',async t=>{
    const f=await world(t),before=ledger(f.c),long='기'.repeat(683);
    const answers=['   ','Owner  intent','First criterion',long,'Second criterion'];
    const opened=[];let menus=0;
    const result=await command(f,{input:async(title,value,description,pasteIssue)=>{
        assert.deepEqual(ledger(f.c),before);assert.equal(pasteIssue,uiText('en','goal.textSingleLine'));
        opened.push({title,value,description});return answers.shift();
    },choose:async(_title,rows)=>{assert.deepEqual(ledger(f.c),before);return ++menus===1?uiText('en','goal.criteriaAdd'):rows[0];}}).run('create',f.cid);
    assert.equal(result,'completed');assert.equal(answers.length,0);
    assert.equal(opened[1].value,'   ');assert.equal(opened[1].description,uiText('en','goal.textRequired'));
    assert.equal(opened[4].value,long);assert.equal(opened[4].description,uiText('en','goal.textTooLong',{limit:2048}));
    const goal=f.c.inspectGoal(f.c.conversationGoal(f.cid).goalId);
    assert.equal(goal.objective,'Owner  intent');assert.deepEqual(goal.criteria,['First criterion','Second criterion']);
    assert.equal(goal.turnLimit,operationalDefaults.goalTurns);assert.equal(goal.events.length,1);
});

for(const cancel of [false,true])test(`invalid inline objective opens exact correction before any criterion · cancel=${cancel}`,async t=>{
    const f=await world(t),before=ledger(f.c),inline='Keep  '+ '가'.repeat(2731);let calls=0;
    const result=await command(f,{input:async(title,value,description)=>{
        assert.deepEqual(ledger(f.c),before);
        if(++calls===1){assert.equal(title,uiText('en','goal.objectiveInput'));assert.equal(value,inline);
            assert.equal(description,uiText('en','goal.textTooLong',{limit:8192}));return cancel?undefined:'Keep  literal  spacing';}
        assert.equal(title,uiText('en','goal.criterionInput',{index:1}));return 'One observable criterion';
    }}).run('create '+inline,f.cid);
    assert.equal(result,cancel?'cancelled':'completed');
    if(cancel)assert.deepEqual(ledger(f.c),before);
    else assert.equal(f.c.conversationGoal(f.cid).objective,'Keep  literal  spacing');
});

test('valid inline objective keeps internal spacing and skips its form',async t=>{
    const f=await world(t);let calls=0;
    await command(f,{input:async(title)=>{calls++;assert.equal(title,uiText('en','goal.criterionInput',{index:1}));return 'Observable';}})
        .run('create Keep  exact   spacing',f.cid);
    assert.equal(calls,1);assert.equal(f.c.conversationGoal(f.cid).objective,'Keep  exact   spacing');
});

for(const action of ['revise','extend'])for(const cancel of [false,true])test(`${action} reason correction preserves prior fields and units · cancel=${cancel}`,async t=>{
    const f=await world(t,{objective:'Original',criteria:['First','Second'],turnLimit:8}),before=ledger(f.c),long='r'.repeat(4097);
    const answers=action==='revise'?['New objective','New first','New second','',''+long,cancel?undefined:'Explicit owner reason']
        :['4','',long,cancel?undefined:'Explicit owner reason'];
    let reasons=0;
    const result=await command(f,{input:async(title,value,description)=>{
        assert.deepEqual(ledger(f.c),before);
        if(title===uiText('en',action==='revise'?'goal.revisionReason':'goal.extensionReason')){
            reasons++;
            if(reasons===2){assert.equal(value,'');assert.equal(description,uiText('en','goal.textRequired'));}
            if(reasons===3){assert.equal(value,long);assert.equal(description,uiText('en','goal.textTooLong',{limit:4096}));}
        }
        return answers.shift();
    }}).run(action,f.cid);
    assert.equal(result,cancel?'cancelled':'completed');assert.equal(answers.length,0);assert.equal(reasons,3);
    if(cancel)assert.deepEqual(ledger(f.c),before);
    else{
        const now=f.c.inspectGoal(f.goal.goalId);assert.equal(now.revision,2);
        assert.equal(now.events.filter(event=>event.kind==='created').length,1);
        assert.equal(now.events.filter(event=>event.kind===(action==='revise'?'owner-definition':'owner-extension')).length,1);
        assert.equal(now.turnLimit,action==='extend'?12:8);
        assert.equal(now.objective,action==='revise'?'New objective':'Original');
        assert.deepEqual(now.criteria,action==='revise'?['New first','New second']:['First','Second']);
        assert.equal(now.events.at(-1).data.reason,'Explicit owner reason');
    }
});

for(const changed of ['goal','language','model','view'])test(`source change during correction prevents another form and mutation · ${changed}`,async t=>{
    const f=await world(t);let current=true,calls=0,after;
    const result=command(f,{isCurrent:()=>current,input:async()=>{
        assert.equal(++calls,1);
        if(changed==='goal')f.c.createGoal({endpoint:'response',conversationId:f.cid,objective:'Independent goal',criteria:['Retain independent intent']});
        if(changed==='language')f.c.setConversationLanguage({conversationId:f.cid,expectedGeneration:0,expectedRevision:0,replyLanguage:'ko'});
        if(changed==='model')await f.c.setConversationModelChoice({conversationId:f.cid,expectedGeneration:0,expectedRevision:0,choice:{kind:'unbound',reason:'Independent model selection'}});
        if(changed==='view')current=false;
        after=ledger(f.c);return '';
    }}).run('create',f.cid);
    await assert.rejects(result,/changed/i);assert.equal(calls,1);assert.deepEqual(ledger(f.c),after);
});

for(const locale of ['en','ko'])for(const field of ['objective','criterion'])test(`legacy ${field} stays intact when its one-line editor is unsupported · ${locale}`,async t=>{
    const f=await world(t,{objective:field==='objective'?'Original\nobjective':'Original',criteria:[field==='criterion'?'First\tcolumn':'Criterion']});
    const before=ledger(f.c);
    await assert.rejects(command(f,{locale:()=>locale}).run('revise',f.cid),error=>error.message===uiText(locale,'goal.textLegacy'));
    assert.deepEqual(ledger(f.c),before);
});
