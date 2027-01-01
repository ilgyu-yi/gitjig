import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {world,ledger} from '../controller/local-check-fixture.mjs';
import {localCommands} from '../../dist/ui/local-commands.js';
import {workCommands} from '../../dist/ui/work-commands.js';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
async function setup(t,options){const f=await world(t,options);return {...f,source:f.c.createConversation({projectId:'p'}).conversationId};}
function command(f,choices,inputs=[],extra={}){const shown=[],notices=[],ui=localCommands({controller:f.c,isCurrent:()=>true,choose:async(title,rows)=>{const next=choices.shift();if(typeof next==='function')return next(title,rows);if(next===undefined)return;const found=rows.find(r=>r.startsWith(next));assert.ok(found,'Missing '+next+' in '+JSON.stringify(rows));return found;},input:async(title,value,description)=>{const next=inputs.shift();return typeof next==='function'?next(title,value,description):next;},show:async(title,text,primary)=>{shown.push({title,text});await primary?.run();},notice:text=>notices.push(text),...extra});return {ui,shown,notices,run:()=>ui.commands[0].run('',f.source)};}
const first=(_t,rows)=>rows[0];
const details=text=>JSON.parse(text.split('\n\nOriginal observation · details\n')[1]);
for (const mode of ['saved only', 'damaged settings', 'damaged without active runtime', 'root replaced', 'offline']) test(
    'local rules inspection distinguishes configuration, active checks and the original tree · ' + mode, async t => {
        const active = mode !== 'saved only' && mode !== 'damaged without active runtime';
        const damaged = mode.startsWith('damaged');
        const f = await setup(t, {runtime: active});
        const policy = await f.c.setProjectProtection({
            projectId: 'p', expectedRevision: 0, protectedPaths: mode === 'offline' ? [] : ['source.txt'],
        });
        const file = path.join(f.home, 'config', 'startup.json');
        await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700});
        const saved = damaged ? '{broken-private-configuration' : JSON.stringify({
            version: 1, runtime: {dockerBinary: '/usr/bin/false', dockerContext: 'SAVED_ONLY', image: 'sha256:' + '1'.repeat(64)},
        });
        await fs.writeFile(file, saved, {mode: 0o600});
        if (mode === 'offline') await fs.rename(f.project, f.project + '-offline');
        const entry = 'Inspect capture and protection';
        const before = ledger(f.c), original = f.c.inspectConversation(f.source);
        const h = command(f, [async (_title, rows) => {
            assert.ok(rows.includes(entry), rows.join(', '));
            assert.equal(rows.includes('Run new isolated check'), mode !== 'offline');
            if (mode === 'root replaced') {
                await fs.rename(f.project, f.project + '-original');
                await fs.mkdir(f.project);
            }
            return entry;
        }, (_title, rows) => {
            assert.equal(rows.includes('Run new isolated check'), !['offline', 'root replaced'].includes(mode));
            return 'Close';
        }]);
        try { await h.run(); } finally { await h.ui.close(); }
        assert.equal(h.shown.length, 1);
        const text = h.shown[0].text;
        assert.match(text, /Enforcement unverified/);
        assert.match(text, /Capture limits/);
        assert.ok(text.includes(policy.hash));
        assert.match(text, mode === 'offline' ? /Protection revision 1 · paths 0/ : /"source\.txt"/);
        assert.equal(text.includes('NO_ENGINE'), active);
        assert.equal(text.includes('SAVED_ONLY'), !damaged);
        assert.ok(!text.includes('broken-private-configuration'));
        if (damaged) {
            assert.match(text, /Saved runtime unavailable/);
            assert.ok(text.includes('/setup inspect'));
            assert.ok(!text.includes('/setup runtime'));
            assert.equal(text.includes('Check needs preflight'), active);
        } else if (mode === 'saved only') {
            assert.match(text, /No active runtime/);
            assert.doesNotMatch(text, /Check needs preflight/);
        } else {
            assert.match(text, /Project folder unavailable/);
            assert.doesNotMatch(text, /Check needs preflight/);
        }
        assert.equal(await fs.readFile(file, 'utf8'), saved);
        assert.deepEqual(f.c.inspectProjectProtection('p'), policy);
        assert.deepEqual(f.c.inspectConversation(f.source), original);
        assert.equal(ledger(f.c), before);
    });

test('new owner check previews exact project/command/cwd/active runtime/finite allowance and preserves original admitted failure',async t=>{
 const f=await setup(t),h=command(f,['Run new isolated check','/scratch','Run new independent check','Return to local tools','Close'],['node check.cjs']);await h.run();const checks=f.c.listLocalChecks('p').checks;assert.equal(checks.length,1);const view=f.c.inspectLocalCheck(checks[0].workId),review=details(h.shown.find(s=>s.title.startsWith('Review new')).text);assert.equal(review.projectId,'p');assert.equal(review.command,'node check.cjs');assert.equal(review.cwd,'/scratch');assert.equal(review.executionAllowance,Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192));assert.equal(review.nextAttemptRuntime.dockerContext,'NO_ENGINE');assert.equal(view.allowance.execution.consumed,1);assert.equal(view.result.status,'unavailable');assert.equal(view.cwd,'scratch');assert.ok(h.notices.some(n=>n.includes(view.workId)));assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM role_launches').n,0);await h.ui.close();
});
test('missing active runtime, cancelled command/cwd and Back review create no work or allowance',async t=>{
 const noRuntime=await setup(t,{runtime:false}),h=command(noRuntime,['Run new isolated check','Close']);await h.run();assert.match(h.shown[0].title,/Local check needs an execution runtime/);assert.equal(noRuntime.c.listLocalChecks('p').checks.length,0);await h.ui.close();
 const f=await setup(t),before=ledger(f.c);for(const [choices,inputs] of [[['Run new isolated check','Close'],[undefined]],[['Run new isolated check','Cancel','Close'],['exact command']],[['Run new isolated check','/work','Back without starting','Close'],['exact command']]]){const cancelled=command(f,choices,inputs);await cancelled.run();await cancelled.ui.close();assert.equal(ledger(f.c),before);}
});
test('the new check field keeps exact valid input through edit, review and Back',async t=>{
 const f=await setup(t),before=ledger(f.c),original='printf "before"  ',corrected='  printf "한국어"  ',oversized='가'.repeat(11000);
 const h=command(f,['Run new isolated check','/scratch','Edit check command','Back without starting','Run new isolated check','Close'],[
   '',(_title,value,issue)=>{assert.equal(value,'');assert.match(issue,/nonempty/);return oversized;},
   (_title,value,issue)=>{assert.equal(value,oversized);assert.match(issue,/32 KiB/);return 'control\u009b';},
   (_title,value,issue)=>{assert.equal(value,oversized);assert.match(issue,/one line/);return original;},
   (_title,value)=>{assert.equal(value,original);return corrected;},
   (_title,value)=>{assert.equal(value,corrected);return undefined;},
 ]);
 await h.run();
 assert.deepEqual(h.shown.map(x=>[details(x.text).command,details(x.text).cwd]),[[original,'/scratch'],[corrected,'/scratch']]);
 assert.equal(ledger(f.c),before);await h.ui.close();
});
for(const resume of [false,true])test('closing exact check review returns without confirmation or admission; resume='+resume,async t=>{
 const f=await setup(t);
 if(resume)await f.c.runLocalCheck({projectId:'p',command:'original'});
 const before=ledger(f.c),titles=[];
 const checkChoice=(expected,selection)=>(title,rows)=>{assert.match(title,expected);return rows.find(row=>row.startsWith(selection));};
 const choices=resume?['Retained local checks',first,'Resume original check',checkChoice(/^Original local check/,'Back'),'Back','Close']:
  ['Run new isolated check','/work',checkChoice(/^Local development/,'Close')];
 const h=command(f,choices,['exact command'],{show:async(title,_text,primary)=>{titles.push(title);assert.equal(primary?.label,'Open check confirmation');}});
 await h.run();
 assert.deepEqual(titles,[resume?'Review original local check continuation':'Review new independent local check']);
 assert.equal(choices.length,0);assert.equal(ledger(f.c),before);
 await h.ui.close();
});
test('opening confirmation from a stale runtime review refuses before confirmation or admission',async t=>{
 const f=await setup(t),before=ledger(f.c),choices=['Run new isolated check','/work'];
 const h=command(f,choices,['exact command'],{show:async(_title,_text,primary)=>{
  await primary.run();
  f.c.options.runtimeProfile={...f.c.options.runtimeProfile,dockerContext:'CHANGED'};
 }});
 await assert.rejects(h.run(),/Active runtime changed; reopen local check review/);
 assert.equal(ledger(f.c),before);
 await h.ui.close();
});
test('retained list and original detail remain reads with drafts, original result/runtime and budgets unchanged',async t=>{
 const f=await setup(t),r=await f.c.runLocalCheck({projectId:'p',command:'original'});f.c.setDraft({conversationId:f.source,expectedRevision:0,text:'한국어 retained draft'});const before=ledger(f.c),h=command(f,['Retained local checks',first,'Inspect original','Back','Back','Close']);await h.run();assert.equal(ledger(f.c),before);assert.equal(f.c.inspectConversation(f.source).draft.text,'한국어 retained draft');const detail=details(h.shown[0].text);assert.equal(detail.workId,r.workId);assert.equal(detail.command,'original');assert.equal(detail.allowance.execution.consumed,1);assert.equal(detail.latestRun.runtime.dockerContext,'NO_ENGINE');await h.ui.close();
});
test('retained checks distinguish an earlier protection revision and require a fresh confirmation', async t => {
    const f = await setup(t);
    const original = await f.c.runLocalCheck({projectId:'p', command:'original'});
    await f.c.setProjectProtection({projectId:'p', expectedRevision:0, protectedPaths:['source.txt']});
    const before = ledger(f.c);
    const historical = (title, rows) => {
        assert.match(title, /protection.*0.*1/i);
        assert.ok(!rows.some(row => /correspondence|commit candidate/i.test(row)));
        return rows.find(row => row.startsWith('Inspect original result'));
    };
    const h = command(f, ['Retained local checks',first,historical,'Inspect original check','Resume original check',
        'Back without resuming','Resume original check', () => {
            assert.equal(ledger(f.c), before);
            return 'Resume original command';
        },'Return to local tools','Close']);
    await h.run();
    for (const observation of h.shown.slice(0,3)) assert.match(observation.text, /protection.*0.*1/i);
    assert.match(h.shown[0].text, /CONTROLLED_NO_PRODUCER/);
    const current = f.c.inspectLocalCheck(original.workId);
    assert.equal(current.allowance.execution.consumed, 2);
    assert.notEqual(current.latestRun.runId, original.runId);
    assert.equal(current.protectionChange, undefined);
    await h.ui.close();
});

test('explicit original resume retains work and finite spend while disclosing previous versus next active runtime',async t=>{
 const f=await setup(t),r=await f.c.runLocalCheck({projectId:'p',command:'original',cwd:'scratch'});f.c.options.runtimeProfile={...f.c.options.runtimeProfile,image:'sha256:'+'1'.repeat(64)};const h=command(f,['Retained local checks',first,'Resume original check','Resume original command','Return to local tools','Close']);await h.run();const review=details(h.shown.find(s=>s.title.startsWith('Review original')).text),current=f.c.inspectLocalCheck(r.workId);assert.equal(review.workId,r.workId);assert.equal(review.cwd,'/scratch');assert.notEqual(review.previousRuntime.image,review.nextAttemptRuntime.image);assert.equal(current.allowance.execution.consumed,2);assert.equal(current.allowance.execution.limit,Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192));assert.equal(f.c.listLocalChecks('p').checks.length,1);await h.ui.close();
});
test('cancelling while an original local check validates its predecessor admits no new attempt',{timeout:5000},async t=>{
 const f=await setup(t),result=await f.c.runLocalCheck({projectId:'p',command:'original'}),before=ledger(f.c);
 const gate=Promise.withResolvers(),entered=Promise.withResolvers(),phase=new AbortController();
 const validate=f.c.validatePredecessor.bind(f.c);
 f.c.validatePredecessor=async id=>{await validate(id);entered.resolve();await gate.promise;};
 const h=command(f,['Retained local checks',first,'Resume original check','Resume original command','Back','Close'],[],{
  runPreparation:async(_title,task)=>task(phase.signal),
 });
 const pending=h.run();void pending.catch(()=>{});
 await entered.promise;
 phase.abort();
 gate.resolve();
 assert.equal(await pending,'cancelled');
 assert.equal(ledger(f.c),before);
 assert.ok(h.notices.includes('Local check cancelled before starting'));
 assert.equal(h.shown.some(row=>row.title==='Local check result'),false);
 await h.ui.close();
});
test('source/runtime changes before new admission and unsettled original work cannot dispatch or be replaced',async t=>{
 const f=await setup(t),before=ledger(f.c);let current=true;const stale=command(f,['Run new isolated check','/work',()=>{current=false;return 'Run new independent check';}],['original'],{isCurrent:()=>current});await assert.rejects(stale.run(),/source changed/);assert.equal(ledger(f.c),before);await stale.ui.close();
 const changed=command(f,['Run new isolated check','/work',()=>{f.c.options.runtimeProfile={...f.c.options.runtimeProfile,image:'sha256:'+'1'.repeat(64)};return 'Run new independent check';}],['original']);await assert.rejects(changed.run(),/runtime changed/);assert.equal(ledger(f.c),before);await changed.ui.close();
 const r=await f.c.runLocalCheck({projectId:'p',command:'original'});f.c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?",r.workId);const held=ledger(f.c),recovery=command(f,['Retained local checks',first,(title,rows)=>{
  assert.match(title,/UNKNOWN/);assert.match(title,/original check needs recovery/);assert.ok(!rows.includes('Resume original check'));return 'Inspect original check and allowance';
 },'Back','Back','Close']);await recovery.run();assert.match(recovery.shown[0].text,/original check needs recovery/);assert.equal(ledger(f.c),held);await recovery.ui.close();
});
test('accepted admission stays discoverable and source-bound when navigation occurs during the controlled capacity boundary',async t=>{
 const f=await setup(t);let current=true,release,entered;const gate=new Promise(r=>release=r),began=new Promise(r=>entered=r);f.c.capacity.acquire=async()=>{entered();await gate;throw Error('CONTROLLED_NO_PRODUCER');};const h=command(f,['Run new isolated check','/work','Run new independent check'],['original'],{isCurrent:()=>current}),pending=h.run();await began;const original=f.c.listLocalChecks('p').checks[0].workId;current=false;release();await assert.rejects(pending,error=>error.workId===original&&error.message.includes(original));assert.equal(f.c.inspectLocalCheck(original).allowance.execution.consumed,1);assert.equal(h.shown.filter(s=>s.title === 'Local check result').length,0);assert.equal(h.notices.some(n=>n.startsWith('Local check retained')),false);await h.ui.close();
});
test('close aborts and joins admission-to-settlement and leaves the same cancelled work with consumed allowance',async t=>{
 const f=await setup(t);let entered;const began=new Promise(r=>entered=r);f.c.capacity.acquire=async({signal})=>{entered();return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('CONTROLLED_CANCELLED_CAPACITY')),{once:true}));};const h=command(f,['Run new isolated check','/work','Run new independent check'],['original']),pending=h.run();void pending.catch(()=>{});await began;const original=f.c.listLocalChecks('p').checks[0].workId;await h.ui.close();await assert.rejects(pending,error=>error.workId===original);const view=f.c.inspectLocalCheck(original);assert.equal(view.state,'CANCELLED');assert.equal(view.allowance.execution.consumed,1);assert.equal(view.allowance.execution.reserved,0);assert.equal(view.latestRun.phase,'SETTLED');assert.equal(f.c.active.size,0);assert.equal(f.c.listLocalChecks('p').checks.length,1);
});

test('post-admission terminal failure preserves original work, run, code and recovery',async t=>{
 const f=await setup(t);f.c.perform=()=>{throw Error('CONTROLLED_AFTER_ADMISSION');};const h=command(f,['Run new isolated check','/work','Run new independent check'],['original']);await assert.rejects(h.run(),error=>{assert.equal(error.code,'LOCAL_CHECK_UNAVAILABLE');assert.equal(error.workId,f.c.listLocalChecks('p').checks[0].workId);assert.equal(f.c.store.one('SELECT work FROM runs WHERE id=?',error.runId).work,error.workId);assert.match(error.recovery,/retained work/);return true;});await h.ui.close();
});

test('local runtime blocker opens original setup control with no command admission and preserves started result',async t=>{
 const f=await setup(t,{runtime:false}),before=ledger(f.c),context={submission:{conversationId:f.source,text:'/local',revision:1}};
 const h=command(f,['Run new isolated check','Configure execution runtime'],[],{execute:async(command,target,ctx)=>{assert.equal(command,'/setup runtime');assert.equal(target,f.source);assert.equal(ctx,undefined);return 'started';}});
 assert.equal(await h.ui.commands[0].run('',f.source,context),'started');assert.equal(ledger(f.c),before);await h.ui.close();
});
for(const setupOutcome of ['cancelled','completed','completed-runtime'])test('local runtime recovery returns to the original tools after '+setupOutcome+' setup',async t=>{
 const f=await setup(t,{runtime:false}),before=ledger(f.c),generation=f.c.inspectConversation(f.source).generation;
 const choices=['Run new isolated check','Configure execution runtime',(title,rows)=>{
  assert.match(title,/Local development/);
  return rows.find(row=>row==='Close');
 }];
 let commandFields=0;
 const h=command(f,choices,[()=>{commandFields++;return undefined;}],{execute:async(command,target)=>{
  assert.equal(command,'/setup runtime');assert.equal(target,f.source);
  if(setupOutcome!=='cancelled')await f.c.setConversationModelChoice({conversationId:target,expectedGeneration:generation,
   expectedRevision:f.c.getConversationModelChoice(target).revision,choice:{kind:'unbound',reason:'Changed unrelated model setting'}});
  if(setupOutcome==='completed-runtime')await f.c.applyRuntimeProfile({dockerBinary:'/usr/bin/false',dockerContext:'OWNED_LOCAL',image:'sha256:'+'0'.repeat(64)});
  return setupOutcome==='cancelled'?'cancelled':'completed';
 }});
 assert.equal(await h.run(),'cancelled');assert.deepEqual(choices,[]);assert.equal(ledger(f.c),before);
 assert.equal(f.c.inspectConversation(f.source).generation,generation);
 assert.equal(f.c.getConversationModelChoice(f.source).revision,setupOutcome==='cancelled'?0:1);
 assert.equal(commandFields,setupOutcome==='completed-runtime'?1:0);
 await h.ui.close();
});
test('cancelling local runtime setup returns to the exact retained check',async t=>{
 const f=await setup(t),original=await f.c.runLocalCheck({projectId:'p',command:'original',cwd:'scratch'}),before=ledger(f.c);
 f.c.options.runtimeProfile=undefined;
 const choices=['Retained local checks',first,'Resume original check','Configure execution runtime',(title,rows)=>{
  assert.ok(title.includes(original.workId));
  return rows.find(row=>row==='Back');
 },'Back','Close'];
 const h=command(f,choices,[],{execute:async command=>{assert.equal(command,'/setup runtime');return 'cancelled';}});
 await h.run();assert.deepEqual(choices,[]);assert.equal(ledger(f.c),before);
 await h.ui.close();
});
for(const changed of [false,true])test('retained check returns from runtime setup only while the original is current; changed='+changed,async t=>{
 const f=await setup(t),result=await f.c.runLocalCheck({projectId:'p',command:'original',cwd:'scratch'});
 const replacement={...f.c.options.runtimeProfile,dockerContext:'RECOVERED'};
 const before=f.c.inspectLocalCheck(result.workId);
 f.c.options.runtimeProfile=undefined;
 const h=command(f,['Retained local checks',first,'Resume original check','Configure execution runtime','Back without resuming','Back','Back','Close'],[],{
  execute:async command=>{
   assert.equal(command,'/setup runtime');
   await f.c.applyRuntimeProfile(replacement);
   if(changed)f.c.store.run("UPDATE works SET state='CANCELLED' WHERE id=?",result.workId);
   return 'completed';
  },
 });
 if(changed){
  await assert.rejects(h.run(),/Original check changed/);
  assert.equal(h.shown.some(entry=>entry.title==='Review original local check continuation'),false);
 }else{
  await h.run();
  const review=details(h.shown.find(entry=>entry.title==='Review original local check continuation').text);
  assert.equal(review.workId,result.workId);
  assert.equal(review.command,'original');
  assert.equal(review.previousRuntime.dockerContext,'NO_ENGINE');
  assert.equal(review.nextAttemptRuntime.dockerContext,'RECOVERED');
 }
 assert.deepEqual(f.c.inspectLocalCheck(result.workId).allowance,before.allowance);
 assert.equal(f.c.inspectLocalCheck(result.workId).latestRun.runId,before.latestRun.runId);
 assert.equal(f.c.listLocalChecks('p').checks.length,1);
 await h.ui.close();
});

test('retained local check recovery forwards its exact original work without admitting a continuation',async t=>{
 const f=await setup(t),first=command(f,['Run new isolated check','/work','Run new independent check','Return to local tools','Close'],['node check.cjs']);await first.run();await first.ui.close();const id=f.c.listLocalChecks('p').checks[0].workId,before=ledger(f.c);
 const h=command(f,['Retained local checks',(_title,rows)=>rows.find(row=>row.includes(id)),'Open original work recovery'],[],{execute:async command=>{assert.equal(command,'/work '+id);return 'started';}});
 assert.equal(await h.run(),'started');await h.ui.close();assert.equal(ledger(f.c),before);
});

for (const held of [false,true]) test('spent local work keeps the check accessible and leads to the guarded allowance action · held='+held, async t=>{
 const {c,source}=await setup(t);
 const {workId}=await c.runLocalCheck({projectId:'p',command:'original check'});
 c.store.run("UPDATE budgets SET lim=consumed+?,reserved=? WHERE lineage=? AND kind='execution'",+held,+held,workId);
 const before=ledger(c), inputs=['2','Allow two more local checks'];
 const extend='Extend shared execution allowance', open='Open retained local check';
 let opened=0, reviewed=0, confirmed=false;
 const host={
  controller:c,isCurrent:target=>target===source,notice(){},activate:async()=>assert.fail('Unexpected switch'),
  input:async()=>inputs.shift(),
  choose:async(title,rows)=>{
   if(title.startsWith('Extend execution')){
    assert.deepEqual(rows,['Cancel','Add 2 execution units']);
    assert.equal(ledger(c),before);
    confirmed=true;
    return rows[1];
   }
   assert.ok(title.includes(workId));
   assert.equal(rows[0],'Back');
   assert.ok(rows.includes(open));
   if(held){
    assert.equal(rows[1],'Inspect allowance hold details');
    assert.ok(!rows.includes(extend));
    return rows[0];
   }
   if(!confirmed){
    assert.equal(rows[1],extend);
    return extend;
   }
   assert.equal(rows[1],open);
   return opened ? rows[0] : open;
  },
  show:async(title,text,primary)=>{
   assert.ok(title.startsWith('Review shared allowance change'));
   reviewed++;
   await primary.run();
  },
  execute:async(action,target,context)=>{
   assert.equal(action,'/local');
   assert.deepEqual(context.localCheckFromWork,{workId,projectId:'p'});
   opened++;
   return 'cancelled';
  }
 };
 const registry=new HostCommands(workCommands(host));
 await registry.execute('/work '+workId,source);
 if(held){
  assert.equal(ledger(c),before);
  assert.equal(reviewed,0);
 }else{
  assert.equal(opened,1);
  assert.equal(reviewed,1);
  assert.deepEqual(c.inspectLocalCheck(workId).allowance.execution,{consumed:1,reserved:0,limit:3});
  assert.equal(c.inspectWork(workId).runs.length,1);
 }
});

for (const mode of ['output','missing source','other project','unbound','retry']) test('work recovery opens only the selected local check · '+mode, async t => {
 const f = await setup(t), {c} = f;
 const first = await c.runLocalCheck({projectId:'p',command:'original check',cwd:'scratch'});
 const second = await c.runLocalCheck({projectId:'p',command:'later check'});
 const id = first.workId, before = ledger(c);
 const source = mode === 'other project' ? c.createConversation({projectId:'q'}).conversationId
  : mode === 'unbound' ? c.createConversation().conversationId : f.source;
 const local = source === f.source, draft = 'Keep separate work';
 c.setDraft({conversationId:source,expectedRevision:0,text:draft});
 if (mode === 'missing source') {
  await fs.rename(f.project,f.project+'-moved');
  c.options.runtimeProfile = undefined;
 }
 c.listLocalChecks = () => assert.fail('An exact work ID must not reopen the paged list');
 let menus = 0, checks = 0;
 const workLabel = 'Open retained local check';
 const host = {
  controller:c, isCurrent:target=>target === source, notice(){}, input:async()=>assert.fail('No command input'),
  activate:async()=>assert.fail('No conversation switch'),
  choose:async (title,rows) => {
   assert.ok(title.includes(id),title);
   menus++;
   if (!local) {
    assert.ok(title.includes('/project p'),title);
    assert.ok(!rows.includes(workLabel));
    return rows[0];
   }
   assert.equal(rows[1],workLabel);
   return rows[menus === 1 ? 1 : 0];
  },
  chooseItems:async (title,rows) => {
   if (title === 'Explicit original-check action') {
    assert.deepEqual(rows.map(row=>row.value),['back','resume']);
    return 'resume';
   }
   assert.ok(title.includes(id) && !title.includes(second.workId),title);
   assert.ok(!rows.some(row=>row.value === 'work'),'Back returns to this work without nesting another menu');
   if (mode === 'missing source') assert.ok(!rows.some(row=>row.value === 'resume'));
   return checks++ === 0 ? mode === 'retry' ? 'resume' : 'output' : 'back';
  },
  show:async (title,text,primary) => {
   if (mode === 'retry') {
    if (title === 'Review original local check continuation') await primary.run();
    return;
   }
   assert.equal(title,uiText('en','localCheck.history.outputTitle'));
   assert.deepEqual(details(text),first);
  },
  execute:(action,target,context)=>registry.execute(action,target,context),
 };
 const ui = localCommands(host), registry = new HostCommands([...workCommands(host),...ui.commands]);
 t.after(()=>ui.close());
 await registry.execute('/work '+id,source);
 assert.equal(menus,local ? 2 : 1);
 assert.equal(checks,local ? mode === 'retry' ? 1 : 2 : 0);
 assert.equal(c.inspectConversation(source).draft.text,draft);
 if (mode === 'retry') {
  const recorded = c.inspectLocalCheck(id);
  assert.equal(recorded.command,'original check');
  assert.equal(recorded.cwd,'scratch');
  assert.equal(recorded.allowance.execution.consumed,2);
  assert.equal(c.inspectLocalCheck(second.workId).allowance.execution.consumed,1);
  assert.equal(c.store.one('SELECT COUNT(*) n FROM works').n,2);
 } else assert.equal(ledger(c),before);
});

test('retained result output uses its original run command and remains readable without execution',async t=>{
 const f=await setup(t),result=await f.c.runLocalCheck({projectId:'p',command:'original exact command'});
 const row=f.c.store.one('SELECT data FROM works WHERE id=?',result.workId);
 f.c.store.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({...JSON.parse(row.data),latestRaw:'different later intent'}),result.workId);
 const before=ledger(f.c),h=command(f,['Retained local checks',first,'Inspect original result and output','Back','Back','Close']);
 await h.run();assert.equal(ledger(f.c),before);
 const text=h.shown[0].text;assert.match(h.shown[0].title,/Original local check result and output/);
 assert.ok(text.includes('Requested command for this attempt: "original exact command"'));assert.ok(!text.includes('different later intent'));
 assert.deepEqual(details(text),result);await h.ui.close();
});

test('retained check output and Back survive an unrelated active runtime change', async t => {
 const f=await setup(t),result=await f.c.runLocalCheck({projectId:'p',command:'original exact command'}),before=ledger(f.c);
 const h=command(f,['Retained local checks',first,async()=>{
  await f.c.applyRuntimeProfile({...f.c.options.runtimeProfile,dockerContext:'replacement'});
  return 'Inspect original result and output';
 },'Back','Back','Close']);
 await h.run();
 assert.deepEqual(details(h.shown[0].text),result);
 assert.equal(ledger(f.c),before);
 await h.ui.close();
});

test('a just completed local check can open its receipt after runtime replacement', async t => {
 const f=await setup(t),h=command(f,['Run new isolated check','/work','Run new independent check',async()=>{
  await f.c.applyRuntimeProfile({...f.c.options.runtimeProfile,dockerContext:'replacement'});
  return 'Inspect original receipt';
 },'Return to local tools','Close'],['original exact command']);
 await h.run();
 const [original]=f.c.listLocalChecks('p').checks;
 const shown=h.shown.find(row=>row.title==='Original local check receipt · retained attempt');
 assert.equal(JSON.parse(shown.text).workId,original.workId);
 assert.equal(f.c.inspectLocalCheck(original.workId).latestRun.runtime.dockerContext,'NO_ENGINE');
 assert.equal(f.c.inspectLocalCheck(original.workId).allowance.execution.consumed,1);
 await h.ui.close();
});

test('a changed runtime after continuation review refuses the next attempt', async t => {
 const f=await setup(t);
 await f.c.runLocalCheck({projectId:'p',command:'original exact command'});
 const before=ledger(f.c),h=command(f,['Retained local checks',first,'Resume original check',async()=>{
  await f.c.applyRuntimeProfile({...f.c.options.runtimeProfile,dockerContext:'replacement'});
  return 'Resume original command';
 }]);
 await assert.rejects(h.run(),/active runtime changed/i);
 assert.equal(ledger(f.c),before);
 await h.ui.close();
});
