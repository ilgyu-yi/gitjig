import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
// Real controller definitions and read-only menus; synthetic lifecycle states do not qualify a producer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {goalCommands} from '../../dist/ui/goal-commands.js';
import {workCommands} from '../../dist/ui/work-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
import {defaultGoalTurns,maximumGoalTurns} from '../../dist/controller/goal-allowance.js';

async function world(t, state = 'READY', used = 0, projectId) {
    const root = await temporaryDirectory('goal-command');
    const c = await openController({installationHome:path.join(root,'home')});
    t.after(async () => {await c.close(); await fs.rm(root,{recursive:true,force:true});});
    if (projectId) {
        const project = path.join(root,'project');await fs.mkdir(project);
        await c.registerProject({id:projectId,sourceRoot:project});
    }
    const cid = c.createConversation({projectId}).conversationId;
    const goal = c.createGoal({endpoint:'response',conversationId:cid, objective:'Preserve the owner objective 한국어', criteria:['Output is recoverable','Completion is independently checked'], turnLimit:4});
    const row = c.store.one('SELECT data FROM goals WHERE id=?',goal.goalId);
    c.store.run('UPDATE goals SET state=?,data=? WHERE id=?',state,JSON.stringify({...JSON.parse(row.data),startedAttempts:used}),goal.goalId);
    c.setDraft({conversationId:cid,expectedRevision:0,text:'Keep this unsent draft 한국어'});
    return {c,cid,goal};
}
function command(f, overrides = {}) {
    // Mechanism checks opt into the existing optional controls. Overview checks
    // use the actual main menu; dedicated journeys exercise More and Escape.
    const {optional=false,...host}=overrides;let opened=false;
    return goalCommands({controller:f.c,isCurrent:()=>true,input:async()=>assert.fail('Inspection opened a form'),resolve:async()=>assert.fail('Inspection resolved a model'),notice(){},...host,
        choose:async(title,rows)=>{
            const locale=host.locale?.(f.cid)??'en';
            if(optional&&!opened&&rows.includes(uiText(locale,'goal.more'))){opened=true;return uiText(locale,'goal.more');}
            const selected=await host.choose?.(title,rows);
            return optional&&selected===undefined&&rows.includes(uiText(locale,'goal.backToOverview'))?uiText(locale,'goal.close'):selected;
        }})[0];
}
const ledger = c => Object.fromEntries(['goals','goal_attempts','goal_events','conversation_inputs','works','runs'].map(table=>[table,c.store.all('SELECT * FROM '+table)]));

for (const locale of ['en', 'ko']) test('goal details distinguish saved delivery settings, spent limits and missing usage · '+locale, async t => {
    const f = await world(t, 'PAUSED'), before = ledger(f.c);
    const branch = {kind: 'branch', projectId: 'P', targetId: 'source', operationLimit: 1};
    const pr = {kind: 'pr-handoff', projectId: 'P', targetId: 'review', operationLimit: 2};
    const text = (key, args) => uiText(locale, 'goal.grants.'+key, args);
    for (const snapshot of [
        {state: 'pending', inputId: 'start', targets: [branch, pr]},
        {state: 'recorded', workId: 'root', targets: [
            {...branch, usage: {used: 1, remaining: 0, currentEpoch: false}}, {...pr, usage: null}
        ]},
        {state: 'unavailable'}
    ]) {
        let reads = 0, opened = false;
        f.c.inspectGoalStartupGrants = id => {assert.equal(id, f.goal.goalId); reads++; return snapshot;};
        await command(f, {locale: () => locale, choose: async () => {
            if (!opened) { assert.equal(reads, 0); return uiText(locale, 'goal.details'); }
        }, show: async (_title, body) => {
            opened = true;
            if (snapshot.state === 'unavailable') return assert.ok(body.includes(text('unavailable')));
            for (const target of snapshot.targets) assert.ok(body.includes(JSON.stringify(target.targetId)));
            if (snapshot.state === 'pending') {
                assert.ok(body.includes(text('pending', {input: '"start"'})));
                assert.ok(body.includes(text('limit', {limit: 2})));
            } else {
                assert.ok(body.includes(text('recorded', {work: '"root"'})));
                assert.ok(body.includes(text('usage', {used: 1, limit: 1, remaining: 0})));
                assert.ok(body.includes(text('stale')));
                assert.ok(body.includes(text('unknown', {limit: 2})));
            }
        }}).run('', f.cid);
        assert.equal(opened, true);
        assert.equal(reads, 1);
        assert.deepEqual(ledger(f.c), before);
    }
});

for (const locale of ['en','ko']) test('goal setup returns to the retained goal without resolving or starting · '+locale,async t=>{
    const f=await world(t,'PAUSED',1),before=ledger(f.c),draft=f.c.inspectConversation(f.cid).draft;
    let menus=0,repairs=0;
    await command(f,{optional:true,locale:()=>locale,choose:async(_title,rows)=>{
        const label=uiText(locale,'goal.setup');if(!menus)assert.ok(rows.includes(label));
        return ++menus===1?label:undefined;
    },readiness:async (target,context)=>{
        assert.equal(target,f.cid);repairs++;assert.equal(context.goalSetupCurrent(),true);
        const choice=f.c.getConversationModelChoice(target);
        await f.c.setConversationModelChoice({conversationId:target,expectedGeneration:0,expectedRevision:choice.revision,
            choice:{kind:'legacy-external',provider:'repaired',modelId:'original'}});
        assert.equal(context.goalSetupCurrent(),true);return 'completed';
    }}).run('',f.cid);
    assert.equal(menus,2);assert.equal(repairs,1);assert.deepEqual(ledger(f.c),before);assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
});

for (const change of ['draft','goal','pending input']) test('goal setup refuses a changed original '+change,async t=>{
    const f=await world(t,'PAUSED',1);let menus=0;
    await assert.rejects(command(f,{optional:true,choose:async()=>{menus++;return uiText('en','goal.setup');},readiness:async(_target,context)=>{
        if(change==='draft') f.c.setDraft({conversationId:f.cid,expectedRevision:1,text:'Newer owner draft'});
        else if(change==='goal') f.c.reviseGoal({endpoint:'response',goalId:f.goal.goalId,expectedRevision:f.goal.revision,
            objective:'New owner objective',criteria:['Preserve current decision'],reason:'Changed during setup'});
        else await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'New pending direction',mode:'idle'});
        assert.equal(context.goalSetupCurrent(),false);return 'completed';
    }}).run('',f.cid),/Goal source changed/);
    assert.equal(menus,1);assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,1);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);
});

for(const locale of ['en','ko'])for(const pending of [false,true])
test(`typed goal continuation repairs known setup without accepting its command or original input · ${locale} · ${pending}`,async t=>{
    const f=await world(t,pending?'PAUSED':'READY');
    if(pending)await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'Original queued goal direction',mode:'idle'});
    const before=ledger(f.c),draft=f.c.inspectConversation(f.cid).draft,notices=[];let repairs=0;
    const outcome=await command(f,{locale:()=>locale,setupRequired:()=>true,
        show:async()=>assert.fail('Setup must precede original execution review'),
        choose:async()=>assert.fail('Known setup should open its existing readiness directly'),
        notice:text=>notices.push(text),readiness:async(target,context)=>{
            repairs++;assert.equal(target,f.cid);assert.equal(context.goalSetupCurrent(),true);
            assert.equal(context.acknowledgeSubmission,undefined);assert.equal(context.submission,undefined);
            context.modelSelectionGuard();return 'completed';
        }}).run(pending?'resume':'start',f.cid,{submission:{conversationId:f.cid,text:'/goal start',revision:draft.revision},
            acknowledgeSubmission:()=>assert.fail('Repair acknowledged a different action')});
    assert.equal(outcome,'cancelled');assert.equal(repairs,1);assert.deepEqual(notices,[uiText(locale,'goal.setupKept')]);
    assert.deepEqual(ledger(f.c),before);assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
});

for(const change of ['original text','original state'])test('goal setup notices changed exact retained '+change,async t=>{
    const f=await world(t),text='Original direction '.repeat(10),queued=await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text,mode:'idle'});
    await assert.rejects(command(f,{setupRequired:()=>true,show:async()=>assert.fail('No review before setup'),
        readiness:async(_target,context)=>{
            assert.equal(context.goalSetupCurrent(),true);
            if(change==='original text')f.c.store.run('UPDATE sources SET raw=? WHERE id=(SELECT source FROM conversation_inputs WHERE id=?)',text+' changed beyond preview',queued.inputId);
            else f.c.store.run("UPDATE conversation_inputs SET state='NATIVE_PENDING' WHERE id=?",queued.inputId);
            assert.equal(context.goalSetupCurrent(),false);assert.throws(context.modelSelectionGuard,/Goal source changed/);
            return 'completed';
        }}).run('start',f.cid),/Goal source changed/);
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,0);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);
});

for (const [locale, state, action] of [['en','READY',''],['ko','PAUSED','resume']]) {
    test('goal runtime application returns to the same goal before an explicit '+state.toLowerCase()+' action',async t=>{
        const f=await world(t,state,state==='READY'?0:1,'P'),before=ledger(f.c),draft=f.c.inspectConversation(f.cid).draft;
        const setup=locale==='en'?'Configure execution runtime':'실행 환경 설정';
        const start=locale==='en'?'Start this goal':'이 목표 명시적으로 재개';
        let menus=0,applied=0;
        const result=await command(f,{locale:()=>locale,choose:async(title,rows)=>{
            if(++menus===1){
                assert.match(title,locale==='en'?/Execution runtime required/:/실행 환경 필요/);
                assert.ok(rows.includes(setup));assert.ok(!rows.includes(start));
                if(action)assert.notEqual(rows[0],setup);
                return setup;
            }
            assert.ok(rows.includes(start),rows.join(', '));assert.ok(!rows.includes(setup));
            return undefined;
        },configureRuntime:async target=>{
            assert.equal(target,f.cid);applied++;
            await f.c.applyRuntimeProfile({dockerBinary:'/usr/bin/false',dockerContext:'REPAIRED',image:'sha256:'+'0'.repeat(64)});
            return true;
        }}).run(action,f.cid);
        assert.equal(result,'cancelled');assert.equal(menus,2);assert.equal(applied,1);
        assert.deepEqual(ledger(f.c),before);assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
    });
}
for(const state of ['ACTIVE','BUDGET_EXHAUSTED','CANCELLED','UNKNOWN'])test('blocked goal start does not offer runtime setup · '+state,async t=>{
    const f=await world(t,state==='UNKNOWN'?'READY':state,state==='BUDGET_EXHAUSTED'?4:0,'P');
    if(state==='UNKNOWN')f.c.store.run("UPDATE conversation_state SET resource='UNKNOWN' WHERE conversation=?",f.cid);
    const before=ledger(f.c),options={configureRuntime:async()=>assert.fail('Ineligible goal opened setup'),choose:async(title,rows)=>{
        assert.doesNotMatch(title,/Execution runtime required/);assert.ok(!rows.includes('Configure execution runtime'));return undefined;
    }};
    await command(f,options).run('',f.cid);
    if(state==='BUDGET_EXHAUSTED')assert.equal(await command(f,options).run('start',f.cid),'cancelled');
    else await assert.rejects(command(f,{...options,choose:async()=>assert.fail('Typed start opened setup')}).run('start',f.cid),/cannot start or resume/);
    assert.deepEqual(ledger(f.c),before);
});

test('runtime setup does not reuse a changed goal after returning',async t=>{
    const f=await world(t,'READY',0,'P');let configured=0;
    const h=command(f,{choose:async()=> 'Configure execution runtime',configureRuntime:async()=>{
        configured++;
        f.c.reviseGoal({endpoint:'response',goalId:f.goal.goalId,expectedRevision:f.goal.revision,objective:'Changed owner goal',
            criteria:['Observe new result'],reason:'Changed during setup'});
        return false;
    }});
    await assert.rejects(h.run('',f.cid),/Goal changed; reopen/);
    assert.equal(configured,1);assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,0);
});
test('goal facts are readable inspection rather than selectable menu rows; returning preserves draft and execution', async t => {
    const f = await world(t), before = ledger(f.c), draft = f.c.inspectConversation(f.cid).draft;
    let calls = 0, body;
    const outcome = await command(f,{choose:async(title,rows)=>{
        assert.match(title,/Preserve the owner objective/);
        assert.ok(rows.includes('Start this goal'));
        assert.ok(!rows.some(row=>/^(Goal ·|State ·|Objective ·|Criterion |Turns ·|Plan ·|Next ·)/.test(row)));
        return ++calls === 1 ? 'Inspect goal and completion evidence' : 'Return without action';
    },show:async(_title,text)=>{body=text;}}).run('',f.cid);
    assert.equal(outcome,'cancelled');
    assert.match(body,/1\. Output is recoverable/);
    assert.match(body,/0\/4 admitted/);
    assert.match(body,/independent completion review/);
    assert.match(body,/Extending one does not extend the others/);
    assert.match(body,/Delegated work must be stopped separately using its own controls/);
    assert.deepEqual(ledger(f.c),before);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
});

for (const state of ['ACTIVE','REVIEWING','WAITING_DEPENDENCY']) test(state+' offers pause/cancel and keeps runner-sensitive edits out of the menu', async t => {
    const f = await world(t,state,1);
    await command(f,{optional:true,choose:async(_title,rows)=>{
        assert.ok(rows.includes('Pause this goal'));
        assert.ok(rows.includes('Cancel goal coordination'));
        assert.ok(!rows.some(row=>/^(Start |Resume |Revise |Add goal)/.test(row)));
        return undefined;
    }}).run('',f.cid);
});
for (const state of ['COMPLETED','CANCELLED']) test(state+' retains inspection and a new-goal entry without ineligible owner controls',async t=>{
    const f=await world(t,state,2), before=ledger(f.c);
    await command(f,{work:async()=>assert.fail('Terminal menu opened work'),choose:async(_title,rows)=>{
        assert.deepEqual(rows,['Return without action','Create a new goal','Inspect goal and completion evidence',...(state==='COMPLETED'?['More goal options']:[])]);
        return undefined;
    }}).run('',f.cid);
    assert.deepEqual(ledger(f.c),before);
});

for(const state of ['COMPLETED','CANCELLED'])for(const links of [1,2,'unavailable'])test(`terminal goal retains exact or diagnostic linked work · ${state} · ${links}`,async t=>{
    const f=await world(t,state,2,'P'),works=[];
    for(let n=0;n<(links==='unavailable'?1:links);n++)works.push((await f.c.beginChange({projectId:'P',request:'Original retained work '+n})).workId);
    // Controlled linkage observation tests UI routing; actual goal provenance is
    // exercised by the SDK goal and independent completion integration lanes.
    f.c.goalRecoveryWorkIds=()=>{if(links==='unavailable')throw Error('Unavailable original linkage');return works;};
    const before=ledger(f.c);let menus=0,opened=0;
    await command(f,{choose:async(title,rows)=>{
        assert.equal(rows[0],uiText('en','goal.close'));assert.equal(rows[1],uiText('en','goal.work'));
        if(links==='unavailable')assert.ok(title.includes(uiText('en','goal.workLinksUnavailable')));
        return ++menus===1?rows[1]:undefined;
    },work:async(target,_context,id)=>{opened++;assert.equal(target,f.cid);assert.equal(id,links===1?works[0]:undefined);return 'cancelled';}}).run('',f.cid);
    assert.equal(opened,1);assert.equal(menus,2);assert.deepEqual(ledger(f.c),before);
});

test('a terminal linked-work selection refuses changed membership before handoff',async t=>{
    const f=await world(t,'COMPLETED',2);let links=['original'];f.c.goalRecoveryWorkIds=()=>links;
    await assert.rejects(command(f,{choose:async(_title,rows)=>{links=['replacement'];return rows[1];},
        work:async()=>assert.fail('Stale linked work opened')}).run('',f.cid),/pending request changed/);
});

test('a known setup prerequisite leads an idle goal without resolving or starting a model',async t=>{
    const f=await world(t,'PAUSED',1),before=ledger(f.c);let menus=0,setup=0;
    await command(f,{setupRequired:()=>true,choose:async(_title,rows)=>{
        assert.equal(rows[0],uiText('en','goal.close'));assert.equal(rows[1],uiText('en','goal.setup'));
        return ++menus===1?rows[1]:undefined;
    },readiness:async()=>{setup++;return 'cancelled';}}).run('',f.cid);
    assert.equal(menus,2);assert.equal(setup,1);assert.deepEqual(ledger(f.c),before);
});

for(const locale of ['en','ko'])for(const state of ['READY','PAUSED'])for(const initial of [true,false])
test(`goal selection refreshes a changed setup prerequisite · ${locale} · ${state} · ${initial}`,async t=>{
    const f=await world(t,state,state==='READY'?0:1),before=ledger(f.c);
    let needsSetup=initial,menus=0;
    const continuation=uiText(locale,state==='READY'?'goal.start':'goal.resume'),setup=uiText(locale,'goal.setup');
    await command(f,{locale:()=>locale,setupRequired:()=>needsSetup,choose:async(_title,rows)=>{
        if(++menus===1){assert.equal(rows[1],initial?setup:continuation);needsSetup=!initial;return rows[1];}
        assert.equal(rows[1],initial?continuation:setup);return undefined;
    },readiness:async()=>assert.fail('A stale setup choice opened readiness')}).run('',f.cid);
    assert.equal(menus,2);assert.deepEqual(ledger(f.c),before);
});

test('exhausted goal adds its own turns without resetting consumed turns or starting execution',async t=>{
    const f=await world(t,'BUDGET_EXHAUSTED',4), draft=f.c.inspectConversation(f.cid).draft;
    const inputs=['2','Owner grants bounded further goal review'];
    const outcome=await command(f,{choose:async(_title,rows)=>{
        assert.ok(!rows.some(row=>/^(Start |Resume )/.test(row)));
        return rows.find(row=>row.startsWith('Add goal turns'));
    },input:async(title)=>{
        if(inputs.length===2) assert.match(title,/does not extend original work\/child budgets/);
        return inputs.shift();
    }}).run('',f.cid);
    const after=f.c.inspectGoal(f.goal.goalId);
    assert.equal(outcome,'completed');
    assert.equal(after.turnLimit,6); assert.equal(after.startedAttempts,4);
    assert.equal(after.state,'BUDGET_EXHAUSTED');
    await command(f,{choose:async(title,rows)=>{
        assert.match(title,/turns added/i);
        assert.doesNotMatch(title,/turns exhausted/i);
        assert.ok(rows.includes(uiText('en','goal.resume')));
    }}).run('',f.cid);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM conversation_inputs').n,0);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);
});

for (const locale of ['en','ko']) test('one more goal turn is allowed with its review limit explained · ' + locale, async t => {
    const f = await world(t,'BUDGET_EXHAUSTED',4), before = ledger(f.c);
    const reason = uiText(locale,'goal.extensionReason');
    let warned = false;
    const one = command(f,{locale:()=>locale,input:async(title,_value,description)=>{
        if (title !== reason) return '1';
        assert.match(description,locale === 'en' ? /independent review/i : /독립 검토/);
        assert.deepEqual(ledger(f.c),before);
        warned = true;
        return 'One more author attempt';
    }});
    assert.equal(await one.run('extend',f.cid),'completed');
    assert.equal(warned,true);
    await command(f,{locale:()=>locale,choose:async(title,rows)=>{
        assert.match(title,locale === 'en' ? /one turn remains/i : /1회 남/);
        assert.ok(rows.includes(uiText(locale,'goal.resume')));
    }}).run('',f.cid);
    assert.equal(f.c.inspectGoal(f.goal.goalId).turnLimit,5);
    assert.equal(ledger(f.c).runs.length,0);
});

for (const locale of ['en', 'ko']) test(`blocked goal with no turns shows available recovery in ${locale}`, async t => {
    const f = await world(t, 'BLOCKED', 4);
    const nextAction = 'Inspect the original producer and explicitly resume';
    const row = f.c.store.one('SELECT data FROM goals WHERE id=?', f.goal.goalId);
    f.c.store.run('UPDATE goals SET data=? WHERE id=?', JSON.stringify({...JSON.parse(row.data), nextAction}), f.goal.goalId);
    const before = ledger(f.c);
    const text = (id, values) => uiText(locale, id, values);
    let readDetails = false;
    await command(f, {
        locale: () => locale,
        choose: async (title, rows) => {
            assert.ok(title.includes(text('goal.turns', {used: 4, limit: 4})));
            assert.ok(title.includes(text('goal.exhaustedExtend')));
            assert.ok(!title.includes(nextAction));
            assert.ok(rows.includes(text('goal.extend')));
            assert.ok(!rows.includes(text('goal.resume')));
            return readDetails ? undefined : text('goal.details');
        },
        show: async (_title, details) => {
            assert.ok(details.includes(text('goal.recordedNext', {value: nextAction})));
            readDetails = true;
        },
    }).run('', f.cid);
    assert.equal(readDetails, true);
    assert.deepEqual(ledger(f.c), before);
});

test('the final possible extension cannot cover a new proposal and independent review', async t => {
    const f = await world(t, 'BUDGET_EXHAUSTED', maximumGoalTurns - 1);
    const near = f.c.extendGoal({goalId:f.goal.goalId, expectedRevision:f.goal.revision, units:maximumGoalTurns - 5, reason:'Fixture total'});
    assert.match(near.turnGuidance, /only one turn can be added/i);
    await command(f, {choose:async(title,rows)=>{
        assert.match(title,/only one turn can be added/i);
        assert.ok(rows.includes(uiText('en','goal.extend')));
        assert.doesNotMatch(title,/add at least two/i);
    }}).run('',f.cid);
    const last = f.c.extendGoal({goalId:f.goal.goalId,expectedRevision:near.revision,units:1,reason:'Final author turn'});
    assert.match(last.turnGuidance,/one turn remains/i);
    await command(f,{optional:true,choose:async(title,rows)=>{
        assert.match(title,/one turn remains/i);
        assert.ok(rows.includes(uiText('en','goal.resume')));
        assert.ok(!rows.includes(uiText('en','goal.extend')));
    }}).run('',f.cid);
});

test('goal at the hard limit shows evidence without offering additional turns', async t => {
    const f = await world(t, 'BLOCKED', maximumGoalTurns);
    f.c.extendGoal({goalId: f.goal.goalId, expectedRevision: f.goal.revision, units: maximumGoalTurns - 4, reason: 'Fixture total'});
    await command(f, {choose: async (title, rows) => {
        assert.match(title, /reached the maximum turn allowance/);
        assert.ok(!rows.some(row => /^(Add goal turns|Resume)/.test(row)));
    }}).run('', f.cid);
});

test('goal details show only the last unavailable attempt’s matching recorded diagnostic', async t => {
    const f = await world(t, 'BLOCKED', 4), before = ledger(f.c);
    const inspect = f.c.inspectGoal.bind(f.c);
    const failure = '\x1b[31mPending request\x1b[0m';
    const last = {attemptId: 'attempt', ordinal: 4, kind: 'reviewer', state: 'UNAVAILABLE', runId: 'review-run', conversationId: 'review-conversation'};
    for (const [runId, conversationId] of [[last.runId, last.conversationId], ['foreign-run', last.conversationId], [last.runId, 'foreign-conversation']]) {
        f.c.inspectGoal = id => ({...inspect(id), attempts: [{...last, data: {result: {runId, conversationId, failure}}}]});
        let opened = false;
        await command(f, {
            choose: async title => {
                assert.doesNotMatch(title, /Pending request/);
                return opened ? undefined : 'Inspect goal and completion evidence';
            },
            show: async (_title, details) => {
                opened = true;
                if (runId === last.runId && conversationId === last.conversationId) {
                    assert.match(details, /Last attempt diagnostic · run review-run\nPending request/);
                    assert.doesNotMatch(details, /\x1b/);
                } else {
                    assert.doesNotMatch(details, /Pending request/);
                }
            },
        }).run('',f.cid);
        assert.ok(opened);
    }
    assert.deepEqual(ledger(f.c), before);
});

test('typed goal resume opens exhausted original work recovery before resolving a model', async t => {
    const f = await world(t, 'BLOCKED', 2);
    const queued = f.c.interactions.enqueueGenerated({conversationId:f.cid,expectedGeneration:0,text:'Retained continuation',mode:'idle'},
        {goalId:f.goal.goalId,revision:f.goal.revision});
    const original = f.c.inspectConversationInputs(f.cid)[0];
    f.c.inspectConversationInputs = () => [{...original,exhaustedGoalWorkId:'original-work'}];
    const before = ledger(f.c), draft = f.c.inspectConversation(f.cid).draft;
    let opened = false;
    const outcome = await command(f,{
        show:async()=>assert.fail('Resume review opened before allowance recovery'),
        choose:async(title,rows)=>{
            assert.match(title,/original work has no execution allowance left/);
            assert.equal(rows[1],'Review original execution allowance');
            assert.ok(!rows.includes('Resume this goal explicitly'));
            return opened ? undefined : rows[1];
        },
        work:async(target,_context,workId)=>{
            assert.deepEqual([target,workId],[f.cid,'original-work']);
            opened = true;
            return 'cancelled';
        },
    }).run('resume',f.cid);
    assert.equal(queued.inputId,original.inputId);
    assert.equal(outcome,'cancelled');
    assert.ok(opened);
    assert.deepEqual(ledger(f.c),before);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
});

for (const mode of ['open', 'close', 'changed', 'ambiguous', 'refreshed', 'revised', 'other owner']) test(`blocked goal work navigation · ${mode}`, async t => {
    const f = await world(t, 'BLOCKED', 4);
    const before = ledger(f.c), draft = f.c.inspectConversation(f.cid).draft;
    let inspections = 0, opened = false, current = true;
    let workId = mode === 'ambiguous' ? undefined : 'linked-work';
    f.c.goalPendingSourceWork = goalId => {
        assert.equal(goalId, f.goal.goalId);
        return workId;
    };
    const run = command(f, {
        optional: true,
        isCurrent: () => current,
        choose: async (_title, rows) => {
            assert.ok(rows.includes('Inspect linked work'));
            return inspections ? undefined : 'Inspect goal and completion evidence';
        },
        show: async (_title, details, primary, position) => {
            inspections++;
            if (inspections === 2) {
                if (mode === 'refreshed') {
                    assert.match(details, /A new current reason/);
                    assert.equal(primary, undefined);
                    assert.equal(position.scrollTop, 0);
                } else {
                    assert.equal(mode, 'open');
                    assert.equal(primary?.label, 'Open work with a pending request');
                    assert.equal(position.scrollTop, 8);
                }
                return;
            }
            if (mode === 'ambiguous') {
                assert.equal(primary, undefined);
                return;
            }
            assert.equal(primary.label, 'Open work with a pending request');
            position.scrollTop = 8;
            if (mode === 'changed') workId = 'another-linked-work';
            if (mode !== 'close') await primary.run();
        },
        work: async (target, _context, selectedWork) => {
            assert.equal(target, f.cid);
            assert.equal(selectedWork, 'linked-work');
            opened = true;
            if (mode === 'refreshed') {
                workId = undefined;
                f.c.store.run("UPDATE goals SET state='WAITING_INPUT',data=json_set(data,'$.reason','A new current reason') WHERE id=?",f.goal.goalId);
            }
            if (mode === 'revised') f.c.reviseGoal({endpoint:'response',goalId:f.goal.goalId,expectedRevision:f.goal.revision,objective:'New approved definition',criteria:['Keep the new owner direction'],reason:'An independent owner change'});
            if (mode === 'other owner') current = false;
            return 'cancelled';
        },
    }).run('', f.cid);
    if (mode === 'changed') await assert.rejects(run, /work with a pending request changed/);
    else if (mode === 'revised') await assert.rejects(run, /Goal changed; reopen \/goal/);
    else assert.equal(await run, 'cancelled');
    assert.equal(inspections, ['open','refreshed'].includes(mode) ? 2 : 1);
    assert.equal(opened, ['open','refreshed','revised','other owner'].includes(mode));
    const after = ledger(f.c);
    if (mode === 'refreshed' || mode === 'revised') {
        assert.notDeepEqual(after.goals, before.goals);
        for (const table of ['goal_attempts','conversation_inputs','works','runs']) assert.deepEqual(after[table], before[table]);
    } else assert.deepEqual(after, before);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft, draft);
});

for(const count of [1,2])test('blocked goal keeps linked recovery beside retained owner requests · '+count,async t=>{
    const f=await world(t,'BLOCKED',2),linked=['original','another'];
    for(const text of ['Preserve current work','Also check delivery'])
        await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text,mode:'idle'});
    const before=ledger(f.c),draft=f.c.inspectConversation(f.cid).draft;
    f.c.inspectGoalWorkRecovery=()=>({linked,pending:linked.slice(0,count)});
    let opened=0;
    await command(f,{
        choose:async(_title,rows)=>{
            assert.equal(rows[1],uiText('en','goal.inspectInputs'));
            const label=uiText('en',count===1?'goal.openPendingWork':'goal.work');
            assert.ok(rows.includes(label),rows.join(' / '));
            return opened?undefined:label;
        },
        inputs:async()=>assert.fail('Opening linked work must preserve the owner requests'),
        work:async(target,_context,id)=>{
            assert.equal(target,f.cid);assert.equal(id,count===1?linked[0]:undefined);
            opened++;return 'cancelled';
        }
    }).run('',f.cid);
    assert.equal(opened,1);
    assert.deepEqual(ledger(f.c),before);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
});

for(const [locale,drift] of [['en'],['ko'],['en','goal'],['ko','registry'],['en','unavailable']])
test(`blocked goal identifies multiple pending works without choosing one · ${locale} · ${drift??'inspect'}`,async t=>{
    const f=await world(t,'BLOCKED',3,'P'),{c,cid}=f,linked=[];
    const text=(key,args)=>uiText(locale,key,args);
    // Controlled goal membership, real governed changes and retained requests.
    for(let i=0;i<3;i++){
        const {workId}=await c.beginChange({projectId:'P',request:'Original change '+i});
        linked.push(workId);
        if(!i)continue;
        const {id:runId}=c.store.one('SELECT id FROM runs WHERE work=?',workId);
        const role=c.interactions.allocateRole({workId,runId,launchId:'role-'+i,role:'implementer'});
        await c.queueConversationInput({conversationId:role.conversationId,expectedGeneration:role.generation,
            text:'Retained follow-up '+i,mode:'follow-up'});
    }
    c.goalRecoveryWorkIds=()=>linked;
    const before=ledger(c),draft=c.inspectConversation(cid).draft;
    assert.equal(c.goalPendingSourceWork(f.goal.goalId),undefined);
    const impacts=c.interactions.impacts.bind(c.interactions);
    let changed=false,overview=0,registry=0,inspected=0;
    c.interactions.impacts=(work,...args)=>{
        if(work===linked[2]){
            if(drift==='unavailable')throw Error('Controlled unavailable input record');
            if(changed)return [];
        }
        return impacts(work,...args);
    };
    const [work]=workCommands({controller:c,isCurrent:()=>true,locale:()=>locale,choose:async(title,rows)=>{
        if(title.includes(text('workRecovery.title',{id:linked[2],state:'ACTIVE'}))){inspected++;return;}
        if(registry++)return;
        const relation=text('workRecovery.goalRelation');
        const marked=linked.slice(1).map(id=>text('workRecovery.pendingLinked',{id,relation}));
        const records=rows.filter(row=>linked.some(id=>row.includes(id)));
        assert.equal(records.length,3);
        assert.ok(marked.every((prefix,i)=>records[i].startsWith(prefix)));
        assert.ok(records[2].startsWith(text('workRecovery.linked',{id:linked[0],relation})));
        if(drift==='registry')changed=true;
        return records[1];
    }});
    const run=command(f,{locale:()=>locale,choose:async(title,rows)=>{
        if(drift==='unavailable'){
            assert.ok(title.includes(text('goal.workLinksUnavailable')));
            assert.ok(!rows.includes(text('goal.openPendingWork')));
            assert.ok(!title.includes('Controlled unavailable'));
            return;
        }
        assert.ok(title.includes(text('goal.pendingWorkCount',{count:2})));
        assert.equal(rows[1],text('goal.work'));
        if(overview++)return;
        if(drift==='goal')changed=true;
        return rows[1];
    },work:async(target,context,id)=>{
        assert.equal(target,cid);assert.equal(id,undefined);
        return work.run('',target,context);
    }}).run('',cid);
    if(drift==='goal'||drift==='registry')
        await assert.rejects(run,{message:text(drift==='goal'?'goal.pendingWorkChanged':'workRecovery.selectionChanged')});
    else assert.equal(await run,'cancelled');
    assert.equal(inspected,drift?0:1);
    assert.equal(registry,drift==='registry'?1:drift?0:2);
    assert.deepEqual(ledger(c),before);
    assert.deepEqual(c.inspectConversation(cid).draft,draft);
});

for (const locale of ['en','ko']) for (const changed of [false,true]) test(`blocked goal offers its exact pending work directly · ${locale} · changed=${changed}`,async t=>{
    const f=await world(t,'BLOCKED',4),before=ledger(f.c),draft=f.c.inspectConversation(f.cid).draft;
    let source='original-pending-work',opened=0,menus=0;
    f.c.inspectGoalWorkRecovery=()=>({linked:[source],pending:[source]});
    const label=uiText(locale,'goal.openPendingWork');
    const run=command(f,{
        locale:()=>locale,
        choose:async(_title,rows)=>{
            assert.equal(rows[1],label);
            if(menus++)return undefined;
            if(changed)source='changed-pending-work';
            return label;
        },
        show:async()=>assert.fail('Direct recovery should open the work'),
        work:async(target,_context,id)=>{
            assert.equal(target,f.cid);assert.equal(id,'original-pending-work');opened++;return 'cancelled';
        },
    }).run('',f.cid);
    if(changed)await assert.rejects(run,{message:uiText(locale,'goal.pendingWorkChanged')});
    else {assert.equal(await run,'cancelled');assert.equal(opened,1);}
    assert.deepEqual(ledger(f.c),before);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
});

for(const dismiss of ['Back','Escape'])test(dismiss+' from scoped cancellation returns to the original goal without writing',async t=>{
    const f=await world(t,'ACTIVE',1), before=ledger(f.c), draft=f.c.inspectConversation(f.cid).draft;
    let calls=0;
    const outcome=await command(f,{optional:true,choose:async(title,rows)=>{
        if(++calls===1)return 'Cancel goal coordination';
        if(calls===3){assert.match(title,/Goal · Running/);return 'Return without action';}
        assert.match(title,/Any linked work remains separately managed/);
        assert.equal(rows[0],'Back without changes');
        return dismiss==='Back'?rows[0]:undefined;
    }}).run('',f.cid);
    assert.equal(outcome,'cancelled'); assert.equal(calls,3); assert.deepEqual(ledger(f.c),before);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
});

for(const mode of ['typed','new goal'])test('cancelled creation respects its caller · '+mode,async t=>{
    const f=await world(t),cid=f.c.createConversation().conversationId,before=ledger(f.c);
    let menus=0,inputs=0;
    const run=command(f,{choose:async(_title,rows)=>{
        menus++;
        return menus===1?rows[1]:rows[0];
    },input:async()=>{
        inputs++;
        if(mode==='new goal') f.c.createGoal({endpoint:'response',conversationId:cid,objective:'A separately created goal',criteria:['Keep its own definition']});
        return undefined;
    }}).run(mode==='typed'?'create':'',cid);
    if(mode==='new goal') {
        await assert.rejects(run,error=>error.message===uiText('en','goal.definitionChanged'));
        assert.equal(f.c.conversationGoal(cid).objective,'A separately created goal');
    } else {
        assert.equal(await run,'cancelled');
        assert.deepEqual(ledger(f.c),before);
    }
    assert.equal(inputs,1);assert.equal(menus,mode==='typed'?0:1);
});

test('explicit cancellation ends coordination without admitting any turn or changing the draft',async t=>{
    const f=await world(t,'ACTIVE',1), draft=f.c.inspectConversation(f.cid).draft;
    let calls=0;
    assert.equal(await command(f,{optional:true,choose:async()=>++calls===1?'Cancel goal coordination':'End goal coordination permanently'}).run('',f.cid),'completed');
    assert.equal(f.c.inspectGoal(f.goal.goalId).state,'CANCELLED');
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,1);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM conversation_inputs').n,0);
});

test('source and goal revisions are rechecked after readable inspection',async t=>{
    const f=await world(t);
    const before=f.c.inspectGoal(f.goal.goalId);
    await assert.rejects(command(f,{choose:async()=> 'Inspect goal and completion evidence',show:async()=>{
        f.c.reviseGoal({endpoint:'response',goalId:f.goal.goalId,expectedRevision:before.revision,objective:'New owner definition',criteria:['New criterion'],reason:'Independent revision while viewing'});
    }}).run('',f.cid),/Goal changed; reopen/);
    assert.equal(f.c.inspectGoal(f.goal.goalId).objective,'New owner definition');
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,0);
});

test('changing state without a definition revision invalidates a previously displayed start action',async t=>{
    const f=await world(t);
    await assert.rejects(command(f,{choose:async()=>{
        f.c.store.run("UPDATE goals SET state='ACTIVE' WHERE id=?",f.goal.goalId);
        return 'Start this goal';
    }}).run('',f.cid),/Goal state changed/);
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,0);
});

test('runtime loss while choosing Start refreshes the existing goal menu',async t=>{
    const f=await world(t,'READY',0,'P'),before=ledger(f.c);
    await f.c.applyRuntimeProfile({dockerBinary:'/usr/bin/false',dockerContext:'fixture',image:'sha256:'+'0'.repeat(64)});
    let menus=0;
    const outcome=await command(f,{configureRuntime:async()=>assert.fail('Setup requires a fresh choice'),choose:async(title,rows)=>{
        if(++menus===1){
            assert.ok(rows.includes('Start this goal'));
            f.c.options.runtimeProfile=undefined;
            return 'Start this goal';
        }
        assert.match(title,/Goal · Not started/);
        assert.ok(rows.includes('Configure execution runtime'));
        assert.ok(!rows.includes('Start this goal'));
        return 'Return without action';
    }}).run('',f.cid);
    assert.equal(outcome,'cancelled');assert.equal(menus,2);assert.deepEqual(ledger(f.c),before);
});

test('Korean goal actions and details use conversation locale without translating retained owner intent',async t=>{
    const f=await world(t), text=[];let calls=0;
    assert.equal(await command(f,{locale:()=> 'ko',choose:async(title,rows)=>{
        assert.match(title,/목표/);
        assert.ok(rows.includes('이 목표 시작'));
        return ++calls===1?'목표와 완료 근거 보기':'아무 작업 없이 돌아가기';
    },show:async(_title,body)=>text.push(body)}).run('',f.cid),'cancelled');
    assert.match(text[0],/Preserve the owner objective 한국어/);
    assert.match(text[0],/독립적인 완료 검토/);
});

for (const locale of ['en','ko']) for (const scenario of ['saved','exhausted','changed reason','delivery issue'])
test(`goal overview distinguishes a saved request from a current unanswered hold · ${locale} · ${scenario}`, async t => {
    const f=await world(t,'WAITING_INPUT',scenario==='exhausted'?4:1);
    await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'Exact retained owner request',mode:'idle'});
    const inspect=f.c.inspectGoal.bind(f.c),inputs=f.c.inspectConversationInputs.bind(f.c);
    const question='Which fixture should I explain?',nextAction='Wait for the owner choice',plan='Explain the selected fixture';
    f.c.inspectGoal=id=>{
        const view=inspect(id);
        return {...view,reason:scenario==='changed reason'?'Project direction needs reconciliation':question,nextAction,plan,
            attempts:[{attemptId:'recorded-author',ordinal:view.startedAttempts,kind:'author',conversationId:f.cid,
                state:'SETTLED',data:{report:{disposition:'need-owner',reason:question,nextAction,plan}}}]};
    };
    if(scenario==='delivery issue') f.c.inspectConversationInputs=(...args)=>inputs(...args).map(row=>({...row,queuedDeliveryIssue:'Retained delivery failure'}));
    const before=ledger(f.c),text=(key,args)=>uiText(locale,key,args);
    let details=false;
    const saved=['saved','exhausted'].includes(scenario);
    await command(f,{locale:()=>locale,choose:async(title,rows)=>{
        assert.ok(title.includes(text('goal.overviewTitle',{state:text(saved?'goal.requestSaved':'goal.state.WAITING_INPUT')})));
        assert.equal(title.includes(text('goal.reason',{value:f.c.inspectGoal(f.goal.goalId).reason})),!saved);
        if(saved)assert.ok(!title.includes(nextAction));
        if(scenario==='exhausted'){
            assert.ok(title.includes(text('goal.exhaustedExtend')));
            assert.equal(rows[1],text('goal.extend'));
        }
        return details?undefined:text('goal.details');
    },show:async(_title,body)=>{
        details=true;
        assert.ok(body.includes(text('goal.state.WAITING_INPUT')));
        assert.ok(body.includes(text('goal.recordedNext',{value:nextAction})));
        assert.ok(body.includes(text('goal.reason',{value:f.c.inspectGoal(f.goal.goalId).reason})));
    }}).run('',f.cid);
    assert.equal(details,true);assert.deepEqual(ledger(f.c),before);
});

for(const action of ['escape','back','continue','request changed while resolving']) {
    test('retained goal request requires its own consent · '+action,async t=>{
        const f=await world(t,'PAUSED',1),locale=action==='back'?'ko':'en',text=' Exact · original\n'+'한'.repeat(33000)+' \tEND ';
        const receipt=await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text,mode:'idle'});
        const pending=f.c.pendingGoalInput(f.goal.goalId),before=ledger(f.c),draft=f.c.inspectConversation(f.cid).draft;
        const pages=[];let confirmations=0,resolved=0,started=0;
        f.c.startGoal=options=>{started++;assert.equal(options.reconcileInputId,receipt.inputId);assert.equal(options.goalId,f.goal.goalId);};
        const h=command(f,{locale:()=>locale,show:async(title,body,primary)=>{
            assert.ok(title.includes(uiText(locale,'goal.inputReview')));pages.push(body);
            assert.equal(primary?.label,uiText(locale,pages.length===1?'review.nextPage':'review.openConfirmation'));
            if(action!=='escape')await primary.run();
        },choose:async(title,rows)=>{
            confirmations++;
            assert.equal(title,uiText(locale,'goal.inputConfirmTitle'));
            assert.equal(rows[0],uiText(locale,'input.recoveryBackUnchanged'));
            return action==='back'?rows[0]:uiText(locale,'goal.inputConfirm');
        },resolve:async()=>{
            resolved++;
            if(action.startsWith('request changed'))f.c.store.run('UPDATE conversation_inputs SET text=? WHERE id=?','Changed row under the same input ID',receipt.inputId);
            return {applicationConversation:{version:1,choiceRevision:0}};
        }});
        if(action.startsWith('request changed'))await assert.rejects(h.run('resume',f.cid),/Pending input changed/);
        else {
            assert.equal(await h.run('resume',f.cid),action==='continue'?'completed':'cancelled');
            assert.deepEqual(ledger(f.c),before);assert.deepEqual(f.c.pendingGoalInput(f.goal.goalId),pending);
        }
        assert.equal(confirmations,action==='escape'?0:1);
        assert.equal(resolved,action==='escape'||action==='back'?0:1);assert.equal(started,action==='continue'?1:0);
        assert.equal(pages.length,action==='escape'?1:2);
        if(pages.length===2)assert.ok(pages.join('').includes(JSON.stringify(text)));
        assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
    });
}
test('unsettled retained input routes to original inspection before resolving a model',async t=>{
    const f=await world(t,'PAUSED',3,'P');
    const {inputId}=await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'Delivery still needs reconciliation',mode:'idle'});
    f.c.store.run("UPDATE conversation_inputs SET state='NATIVE_PENDING' WHERE id=?",inputId);
    const before=ledger(f.c);
    await command(f,{inputs:async()=>assert.fail('Opening the overview cannot choose an action'),choose:async(title,rows)=>{
        assert.ok(rows.includes(uiText('en','goal.inspectInputs')));
        assert.ok(!rows.includes(uiText('en','goal.resume')));
        assert.doesNotMatch(title,/one turn remains/i);
    }}).run('',f.cid);
    await assert.rejects(command(f,{show:async()=>assert.fail('Unsettled input offered a continue review')}).run('resume',f.cid),/Open \/inputs/);
    let inspections=0;
    assert.equal(await command(f,{
        configureRuntime:async()=>assert.fail('Unsettled input opened setup'),
        inputs:async target=>{assert.equal(target,f.cid);inspections++;return 'cancelled';},
    }).run('resume',f.cid),'cancelled');
    assert.equal(inspections,1);
    assert.deepEqual(ledger(f.c),before);
});

test('a displayed runtime setup action refreshes when the retained inputs become ambiguous',async t=>{
    const f=await world(t,'PAUSED',1,'P');
    const draft=f.c.inspectConversation(f.cid).draft;
    let menus=0,inspections=0;
    await command(f,{
        show:async()=>assert.fail('Ambiguous input offered continuation'),
        configureRuntime:async()=>assert.fail('Blocked continuation opened setup'),
        inputs:async target=>{assert.equal(target,f.cid);inspections++;return 'cancelled';},
        choose:async(title,rows)=>{
            if(++menus===1){
                assert.ok(rows.includes('Configure execution runtime'));
                for(const text of ['First retained request','Second retained request'])
                    await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text,mode:'idle'});
                return 'Configure execution runtime';
            }
            assert.match(title,/Open \/inputs/);
            assert.ok(rows.includes('Inspect retained requests'));
            assert.ok(!rows.includes('Configure execution runtime'));
            assert.ok(!rows.includes('Resume this goal explicitly'));
            return menus===2 ? 'Inspect retained requests' : undefined;
        },
    }).run('',f.cid);
    assert.equal(menus,3);
    assert.equal(inspections,1);
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,1);
    assert.deepEqual(f.c.inspectConversation(f.cid).draft,draft);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);
});
test('a new pending request cannot become an unreviewed continuation during resolution',async t=>{
    const f=await world(t,'PAUSED',1);
    f.c.startGoal=()=>assert.fail('A newly queued input must be reviewed');
    const h=command(f,{resolve:async()=>{
        await f.c.queueConversationInput({conversationId:f.cid,expectedGeneration:0,text:'A new pending request',mode:'idle'});
        return {applicationConversation:{version:1,choiceRevision:0}};
    }});
    await assert.rejects(h.run('resume',f.cid),/Pending input changed/);
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,1);
});

for(const change of ['selection','language'])test('readable inspection refuses stale '+change+' before opening another action',async t=>{
    const f=await world(t);let selected=true;
    await assert.rejects(command(f,{isCurrent:()=>selected,choose:async()=> 'Inspect goal and completion evidence',show:async()=>{
        if(change==='selection')selected=false;
        else f.c.setConversationLanguage({conversationId:f.cid,expectedGeneration:0,expectedRevision:f.c.getConversationLanguage(f.cid).revision,replyLanguage:'ko'});
    }}).run('',f.cid),/Goal source changed/);
    assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,0);
});


for(const cancel of [false,true])test('invalid goal allowance preserves the staged definition through '+(cancel?'cancellation':'correction'),async t=>{
 const f=await world(t);f.cid=f.c.createConversation().conversationId;
 const before=ledger(f.c),values=['Keep the exact owner objective','Observe the unchanged acceptance outcome','1.5',cancel?undefined:'6'];
 const defaults=[],notices=[];
 const outcome=await command(f,{input:async(title,value)=>{defaults.push([title,value]);return values.shift();},choose:async(title)=>title===uiText('en','goal.endpoint.choose')?uiText('en','goal.endpoint.response'):'Set a custom turn allowance',notice:text=>notices.push(text)}).run('create',f.cid);
 assert.equal(outcome,cancel?'cancelled':'completed');
 assert.equal(defaults.at(-1)[1],'1.5');
 assert.ok(notices.some(text=>text.includes('whole number')));
 if(cancel){assert.deepEqual(ledger(f.c),before);assert.equal(f.c.conversationGoal(f.cid),null);}
 else{const goal=f.c.conversationGoal(f.cid);assert.equal(goal.objective,'Keep the exact owner objective');assert.deepEqual(goal.criteria,['Observe the unchanged acceptance outcome']);assert.equal(goal.turnLimit,6);assert.equal(goal.startedAttempts,0);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);}
});

test('goal extension corrects total overflow before asking for its reason',async t=>{
 const f=await world(t);f.c.extendGoal({goalId:f.goal.goalId,expectedRevision:f.goal.revision,units:maximumGoalTurns-5,reason:'Bounded owner allowance'});
 const values=['2','1','One final completion review'],defaults=[];
 const outcome=await command(f,{input:async(title,value)=>{defaults.push([title,value]);return values.shift();}}).run('extend',f.cid);
 assert.equal(outcome,'completed');assert.equal(defaults[1][1],'2');
 assert.equal(f.c.inspectGoal(f.goal.goalId).turnLimit,maximumGoalTurns);
 assert.equal(f.c.inspectGoal(f.goal.goalId).startedAttempts,0);
 await command(f,{choose:async(_title,rows)=>{assert.ok(!rows.some(row=>row.startsWith('Add goal turns')));return undefined;}}).run('',f.cid);
 await assert.rejects(command(f,{input:async()=>assert.fail('Maximum allowance must not open an input')}).run('extend',f.cid),/maximum turn allowance/);
});

test('goal change during invalid allowance correction refuses before another form or write',async t=>{
 const f=await world(t);let calls=0;
 await assert.rejects(command(f,{input:async()=>{
  if(++calls===1)return '1.5';
  f.c.extendGoal({goalId:f.goal.goalId,expectedRevision:f.goal.revision,units:1,reason:'Concurrent explicit allowance'});return '2';
 }}).run('extend',f.cid),/Goal changed/);
 assert.equal(calls,2);assert.equal(f.c.inspectGoal(f.goal.goalId).turnLimit,5);
 assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);
});


for(const value of ['12',''])test('numeric goal input starts empty and interprets '+JSON.stringify(value)+' independently of its default',async t=>{
 const f=await world(t);f.cid=f.c.createConversation().conversationId;
 const values=['Keep numeric owner intent','Keep the original completion criterion',value];let numeric=false;
 const result=await command(f,{choose:async(title)=>title===uiText('en','goal.endpoint.choose')?uiText('en','goal.endpoint.response'):'Set a custom turn allowance',input:async(title,initial,description)=>{
  if(title.startsWith('Goal turn allowance')){numeric=true;assert.equal(initial,'');assert.match(description,new RegExp('empty to use '+defaultGoalTurns));}
  return values.shift();
 }}).run('create',f.cid);
 assert.equal(result,'completed');assert.equal(numeric,true);
 assert.equal(f.c.conversationGoal(f.cid).turnLimit,value?12:defaultGoalTurns);
});

for(const changed of [false,true])test(`default goal save accepts its visible finite allowance without a numeric form · changed=${changed}`,async t=>{
 const f=await world(t);f.cid=f.c.createConversation().conversationId;
 const values=['Owner objective','Observable criterion'];let inputs=0;
 const run=command(f,{input:async()=>{inputs++;assert.ok(values.length,'Default save must not open a numeric input');return values.shift();},
  choose:async(title,rows)=>{
   if(title===uiText('en','goal.endpoint.choose')){assert.ok(rows.includes(uiText('en','goal.endpoint.reviewed')));return uiText('en','goal.endpoint.response');}
   assert.equal(rows[0],`Save goal · ${defaultGoalTurns} turns`);
   assert.ok(rows.includes('Set a custom turn allowance'));
   if(changed)f.c.createGoal({endpoint:'response',conversationId:f.cid,objective:'Concurrent objective',criteria:['Keep concurrent intent']});
   return rows[0];
  },
 }).run('create',f.cid);
 if(changed)await assert.rejects(run,/Goal changed/);
 else assert.equal(await run,'completed');
 assert.equal(inputs,2);
 const result=f.c.conversationGoal(f.cid);
 assert.equal(result.turnLimit,defaultGoalTurns);assert.equal(result.startedAttempts,0);assert.equal(result.state,'READY');
 assert.equal(result.objective,changed?'Concurrent objective':'Owner objective');
 assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,0);
});

for(const invalid of ['1e2','0x10','+12','12.0'])test('goal numeric field preserves unsupported numeric notation '+invalid,async t=>{
 const f=await world(t);f.cid=f.c.createConversation().conversationId;
 const before=ledger(f.c),values=['Owner','Observable criterion',invalid,undefined];let numericCalls=0;
 assert.equal(await command(f,{choose:async(title)=>title===uiText('en','goal.endpoint.choose')?uiText('en','goal.endpoint.response'):'Set a custom turn allowance',input:async(title,value)=>{
  if(title.startsWith('Goal turn allowance')&&++numericCalls===2)assert.equal(value,invalid);
  return values.shift();
 }}).run('create',f.cid),'cancelled');assert.equal(numericCalls,2,'Invalid numeric entry reaches its exact editable correction before cancellation');assert.deepEqual(ledger(f.c),before);
});
