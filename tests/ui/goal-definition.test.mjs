import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {operationalDefaults} from '../../dist/app/operational-limits.js';
import {openController} from '../../dist/controller/index.js';
import {goalCommands} from '../../dist/ui/goal-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
import {scripted} from '../controller/effect-fixture.mjs';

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

test('first software start distinguishes an inherited empty scope from a launch setting',async t=>{
    const f=await world(t),c=f.c;
    const clone=await c.forkConversation({conversationId:f.cid,kind:'clone',expectedGeneration:0,
        expectedModelRevision:c.getConversationModelChoice(f.cid).revision});
    for(const cid of [f.cid,clone.conversationId]){
        c.createGoal({conversationId:cid,objective:'Fix this project',criteria:['Reviewed fix'],endpoint:'review-ready-change'});
        const before=ledger(c);
        let notices=0;
        const result=await command(f,{choose:async(title,rows)=>{
            notices++;
            assert.ok(title.includes(uiText('en',cid===f.cid?'goal.endpoint.project':'goal.endpoint.restricted')));
            assert.equal(title.includes('--delegate-projects'),cid===f.cid);
            assert.equal(rows[0],uiText('en','input.recoveryBackUnchanged'));
            return rows[0];
        }}).run('start',cid);
        assert.equal(result,'cancelled');assert.equal(notices,1);assert.deepEqual(ledger(c),before);
    }
});

test('a separate queued direction survives first-start endpoint revision',async t=>{
    const f=await world(t,{endpoint:'review-ready-change',objective:'Deliver a change',criteria:['Check the work']});
    await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'Independent direction',mode:'idle'});
    const before=ledger(f.c);
    const outcome=await command(f,{show:async()=>assert.fail('Unrequested confirmation'),
        choose:async title=>uiText('en',title===uiText('en','goal.endpoint.choose')?'goal.endpoint.landed':'goal.endpoint.select'),
        input:async(title,value,description)=>{
            assert.equal(title,uiText('en','goal.revisionReason'));
            assert.equal(description,uiText('en','goal.endpoint.keep'));
            return 'Also require a confirmed merge';
        }}).run('start',f.cid);
    assert.equal(outcome,'completed');
    assert.equal(f.c.inspectGoal(f.goal.goalId).endpoint,'landed-change');
    assert.deepEqual(ledger(f.c).conversation_inputs,before.conversation_inputs);
});

test('a paused first request survives endpoint review until the owner saves a different endpoint',async t=>{
    const f=await world(t,{endpoint:'landed-change',objective:'Original\nrequest',criteria:['First','Keep\tthis'],turnLimit:4});
    const {c,cid,goal}=f;
    c.startGoal({goalId:goal.goalId,expectedRevision:goal.revision,model:scripted(()=>assert.fail('No model turn expected'))});
    const active=c.inspectGoal(goal.goalId);
    await c.pauseGoal({goalId:goal.goalId,expectedRevision:active.revision,reason:'Check startup scope'});
    await c.waitGoal(goal.goalId);
    const before=ledger(c),[request]=before.conversation_inputs;
    assert.equal(request.state,'QUEUED');assert.equal(request.work,null);
    const reason='Deliver the independent review first';
    const run=(change,drift=false)=>command(f,{show:async()=>assert.fail('Execution confirmation opened'),
        choose:async(title,rows)=>{
            if(title===uiText('en','goal.endpoint.choose'))
                return change?uiText('en','goal.endpoint.reviewed'):rows[0];
            assert.ok(title.includes(uiText('en','goal.endpoint.retained')));
            return uiText('en','goal.endpoint.select');
        },
        input:async(title,value,description)=>{
            assert.ok(change);assert.equal(title,uiText('en','goal.revisionReason'));
            assert.equal(description,uiText('en','goal.endpoint.withdraw'));
            if(drift)c.setDraft({conversationId:cid,expectedRevision:0,text:'Unsent new direction'});
            return reason;
        }}).run('resume',cid);
    assert.equal(await run(false),'cancelled');
    assert.deepEqual(ledger(c),before);
    await assert.rejects(run(true,true),/Goal source changed/);
    assert.deepEqual(ledger(c),before);
    assert.equal(await run(true),'completed');
    const revised=c.inspectGoal(goal.goalId),after=ledger(c);
    assert.equal(revised.endpoint,'review-ready-change');assert.equal(revised.reason,reason);
    assert.equal(revised.objective,goal.objective);assert.deepEqual(revised.criteria,goal.criteria);
    assert.equal(revised.turnLimit,4);assert.equal(revised.startedAttempts,0);
    assert.equal(c.inspectConversation(cid).draft.text,'Unsent new direction');
    assert.equal(after.conversation_inputs.length,1);
    const [withdrawn]=after.conversation_inputs;
    assert.equal(withdrawn.state,'CONFLICTED');assert.equal(withdrawn.source,request.source);
    assert.deepEqual(JSON.parse(withdrawn.data).ownerGoalStart,JSON.parse(request.data).ownerGoalStart);
    for(const table of ['goal_attempts','works','runs','budgets'])assert.deepEqual(after[table],[]);
});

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

for(const locale of ['en','ko'])for(const changeCriteria of [false,true])
test('goal revision reports the remaining findings · '+locale+' · '+(changeCriteria?'criteria':'endpoint'),async t=>{
    const f=await world(t,{objective:'Original',criteria:['First'],turnLimit:8});
    const open={id:'open',attemptId:'review',criterion:0,description:'Check the result',state:'pending'};
    const previous={...open,id:'previous',attemptId:'earlier',state:'owner-superseded',resolution:{reason:'Prior scope'}};
    f.c.store.run("UPDATE goals SET data=json_set(data,'$.findings',json(?)) WHERE id=?",JSON.stringify([previous,open]),f.goal.goalId);
    const answers=[' Original ',changeCriteria?'Different criterion':' First ','Owner reason'];
    let notice,impact;
    const result=await command(f,{locale:()=>locale,notice:value=>{notice=value;},
        choose:async(title,rows)=>title===uiText(locale,'goal.endpoint.choose')?uiText(locale,'goal.endpoint.reviewed'):rows[0],
        input:async(title,_value,description)=>{
            if(title===uiText(locale,'goal.revisionReason'))impact=description;
            return answers.shift();
        }}).run('revise',f.cid);
    assert.equal(result,'completed');
    const now=f.c.inspectGoal(f.goal.goalId);
    assert.equal(now.endpoint,'review-ready-change');
    assert.deepEqual(now.findings,[previous,changeCriteria?{...open,state:'owner-superseded',resolution:{reason:'Owner reason'}}:open]);
    assert.deepEqual([now.state,now.startedAttempts,now.turnLimit],['READY',0,8]);
    assert.ok(notice.includes(locale==='ko'?'미해결 지적 '+(changeCriteria?0:1)+'건':'Open findings ('+(changeCriteria?0:1)+')'),notice);
    assert.ok(notice.includes('/goal start'));
    assert.match(impact,locale==='ko'?/완료 결과만/:/only the endpoint/i);
});

for(const outcome of ['save','cancel','changed'])test('revise selected criteria by position, with exact removal review · '+outcome,async t=>{
    const duplicate='Shared '+ 'x'.repeat(1900)+'\u202eEND';
    const original=['Keep first',duplicate,'Keep middle',duplicate];
    const f=await world(t,{objective:'Retained goal',criteria:original,turnLimit:8}),before=ledger(f.c);
    const choices=['4. ', 'Remove', '4. ', 'Remove', '2. ', 'Edit', 'Use these criteria'];
    let reviews=0,inputs=0,changed;
    const result=command(f,{
        choose:async(title,rows)=>{
            assert.deepEqual(ledger(f.c),before);
            if(title===uiText('en','goal.endpoint.choose'))return rows[0];
            const prefix=choices.shift(),pick=rows.find(row=>row.startsWith(prefix));
            assert.ok(pick,JSON.stringify({prefix,rows}));
            if(prefix==='4. '){
                assert.equal(rows[0],'Use these criteria');
                assert.ok(rows.some(row=>row.startsWith('2. ')));
                assert.ok(!rows.join('').includes('\u202e'));
            }
            return pick;
        },
        show:async(title,text,action)=>{
            assert.ok(title.includes('4'));
            assert.equal(text,JSON.stringify(duplicate).replace('\u202e','\\u202e'));
            assert.equal(action.label,'Remove from draft');
            if(++reviews===1)return;
            if(outcome==='changed'){
                f.c.extendGoal({goalId:f.goal.goalId,expectedRevision:1,units:2,reason:'Independent change'});
                changed=ledger(f.c);
            }
            await action.run();
        },
        input:async(title,value)=>{
            assert.deepEqual(ledger(f.c),before);
            if(++inputs===1)return value;
            if(inputs===2){assert.equal(title,uiText('en','goal.criterionInput',{index:2}));assert.equal(value,duplicate);return 'Edited second';}
            assert.equal(title,uiText('en','goal.revisionReason'));
            return outcome==='save'?'Remove duplicate and refine remaining outcome':undefined;
        },
    }).run('revise',f.cid);
    if(outcome==='changed'){
        await assert.rejects(result,/changed/i);
        assert.deepEqual(ledger(f.c),changed);assert.equal(inputs,1);return;
    }
    assert.equal(await result,outcome==='save'?'completed':'cancelled');
    assert.equal(reviews,2);assert.equal(inputs,3);assert.deepEqual(choices,[]);
    if(outcome==='cancel'){assert.deepEqual(ledger(f.c),before);return;}
    const updated=f.c.inspectGoal(f.goal.goalId);
    assert.deepEqual(updated.criteria,['Keep first','Edited second','Keep middle']);
    assert.deepEqual(updated.events.at(-1).data.previous.criteria,original);
    assert.equal(updated.revision,2);assert.equal(updated.startedAttempts,0);
});

test('a full list can make room for a replacement without re-entering the other criteria',async t=>{
    const original=Array.from({length:16},(_,i)=>'Outcome '+(i+1));
    const f=await world(t,{objective:'Retained goal',criteria:original,turnLimit:8});
    const choices=['16. ','Remove','Add another criterion','Use these criteria'];
    await command(f,{
        choose:async(title,rows)=>{
            if(title===uiText('en','goal.endpoint.choose'))return rows[0];
            const prefix=choices.shift();
            if(prefix==='16. '||prefix==='Use these criteria')assert.ok(!rows.includes('Add another criterion'));
            const chosen=rows.find(row=>row.startsWith(prefix));assert.ok(chosen);return chosen;
        },
        show:async(_title,text,action)=>{assert.equal(text,'"Outcome 16"');await action.run();},
        input:async(title,value)=>{
            if(title===uiText('en','goal.objectiveInput'))return value;
            if(title===uiText('en','goal.revisionReason'))return 'Replace last criterion';
            assert.equal(title,uiText('en','goal.criterionInput',{index:16}));assert.equal(value,'');return 'Replacement outcome';
        },
    }).run('revise',f.cid);
    assert.deepEqual(choices,[]);
    assert.deepEqual(f.c.inspectGoal(f.goal.goalId).criteria,[...original.slice(0,15),'Replacement outcome']);
});

for(const action of ['revise','extend'])for(const cancel of [false,true])test(`${action} reason correction preserves prior fields and units · cancel=${cancel}`,async t=>{
    const f=await world(t,{objective:'Original',criteria:['First','Second'],turnLimit:8}),before=ledger(f.c),long='r'.repeat(4097);
    const answers=action==='revise'?['New objective','New first','New second','',''+long,cancel?undefined:'Explicit owner reason']
        :['4','',long,cancel?undefined:'Explicit owner reason'];
    let reasons=0;
    const choices=['1. ','Edit','2. ','Edit'];
    const result=await command(f,{choose:async(_title,rows)=>{
        const prefix=choices.shift();
        if(!prefix)return rows[0];
        const selected=rows.find(row=>row.startsWith(prefix));assert.ok(selected);return selected;
    },input:async(title,value,description)=>{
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
