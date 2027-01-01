import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForStep } from './integration-command-fixture.mjs';
import fs from 'node:fs/promises';
import { renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import {integrationSendWorld,sendChoices,holdPreflight,readSendCommand as readCommand} from './integration-send-fixture.mjs';
import {snapshot} from '../controller/integration-registry-fixture.mjs';
import {execute} from './integration-read-fixture.mjs';
import {uiText} from '../../dist/ui/i18n.js';
import {browseIntegrations} from '../../dist/ui/integration-browser.js';

const shellQuote=value=>"'"+value.replaceAll("'","'\\''")+"'";

test('an occupied receiver branch holds owner review and a checkout during preflight leaves the same original unsent', async t => {
    const f = await integrationSendWorld(t), { operationId } = f.op;
    const linked = path.join(f.root, 'contributor');
    const git = (...args) => execute(f.git, args, { env: f.env, signal: t.signal });
    const review = () => f.c.inspectIntegrationDispatch(operationId);
    const send = inspected => f.c.dispatchRetainedIntegration({ operationId, expectedContext: inspected.contextFingerprint });
    const original = review(), before = snapshot(f.c);
    await git('--git-dir=' + f.receiver, 'worktree', 'add', linked, 'main');
    await fs.writeFile(path.join(linked, 'note'), 'Independent edit\n');
    const held = review();
    assert.match(held.context.holds.join(' '), /checked out in a linked worktree/);
    await assert.rejects(send(original), /context changed/);
    await assert.rejects(send(held), /linked worktree/);
    const label = key => uiText('ko', key);
    const choices = [label('repository.menu.integrations'), sendChoices[1], label('integration.choice.sendReview'),
        label('integration.choice.back'), label('integration.choice.listBack'), label('repository.menu.close')];
    let inspected = false;
    const h = readCommand(f, choices, [], {
        uiLocale: () => 'ko',
        show: async (_title, body, action) => {
            assert.ok(body.includes(label('integration.receiverCheckedOut')));
            assert.equal(action.label, label('integration.returnToOriginal'));
            inspected = true;
            await action.run();
        }
    });
    try { await h.run(); } finally { await h.ui.close(); }
    assert.ok(inspected);
    assert.deepEqual(choices, []);
    assert.equal(snapshot(f.c), before);

    await git('-C', linked, 'switch', '--detach', f.basis);
    const metadata = (await git('-C', linked, 'rev-parse', '--absolute-git-dir')).stdout.trim();
    const head = path.join(metadata, 'HEAD');
    await fs.rename(head, head + '.held');
    try {
        const unavailable = review();
        assert.equal(unavailable.checkout.kind, 'unavailable');
        await assert.rejects(send(unavailable), /Cannot verify linked worktrees/);
        assert.equal(snapshot(f.c), before);
    } finally { await fs.rename(head + '.held', head); }
    const clear = review();
    assert.deepEqual(clear.context.holds, []);
    await holdPreflight(f, () => git('-C', linked, 'switch', 'main'));
    const result = await send(clear);
    assert.equal(result.phase, 'REFUSED');
    assert.match(result.blocked.join(' '), /linked worktree/);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
    assert.equal(Object.hasOwn(JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', operationId).data), 'dispatchRun'), false);
    assert.equal(f.c.inspectIntegrationPreparation(operationId).context.phase, 'REFUSED');
    assert.equal(await f.head(), f.basis);
    assert.equal(await fs.readFile(path.join(linked, 'note'), 'utf8'), 'Independent edit\n');
    f.pass();
});

test('a legacy project overlap found at native preflight blocks send and keeps the original inspectable', async t => {
    const f = await integrationSendWorld(t);
    const { operationId } = f.op;
    const before = f.c.inspectIntegrationDispatch(operationId);
    assert.deepEqual(before.context.holds, []);
    await holdPreflight(f, () => {
        // Earlier versions allowed a receiver to be registered as another project.
        f.c.store.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)', 'Q', f.receiver, '{}');
    });
    const result = await f.c.dispatchRetainedIntegration({ operationId, expectedContext: before.contextFingerprint });
    assert.equal(result.phase, 'REFUSED');
    assert.match(result.blocked.join(' '), /project scope/);
    assert.equal(f.c.inspectEffect(operationId).phase, 'REFUSED');
    assert.equal(f.c.inspectIntegrationTarget(f.target).state, 'RETAINED');
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
    assert.equal(await f.head(), f.basis);
    f.pass();
});

test('the final owner check cannot redirect a project into a preflighted receiver', async t => {
    const f = await integrationSendWorld(t), other = path.join(f.root, 'other');
    await fs.mkdir(other);
    await f.c.registerProject({ id: 'Q', sourceRoot: other });
    const { operationId } = f.op;
    const { contextFingerprint } = f.c.inspectIntegrationDispatch(operationId);
    let ready = false, moved = false;
    await holdPreflight(f, () => { ready = true; });
    const result = await f.c.dispatchRetainedIntegration({ operationId, expectedContext: contextFingerprint }, () => {
        if (ready && !moved) {
            renameSync(other, other + '-moved');
            symlinkSync(f.receiver, other);
            moved = true;
        }
    });
    assert.equal(moved, true);
    assert.equal(result.phase, 'REFUSED');
    assert.match(result.blocked.join(' '), /project scope/);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
    assert.equal(Object.hasOwn(JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', operationId).data), 'dispatchRun'), false);
    assert.equal(await f.head(), f.basis);
    f.pass();
});

test('cancelling local send setup releases the native client before reserving the operation', async t => {
    const stop = new AbortController();
    const owner = {
        signal: AbortSignal.any([t.signal, stop.signal]),
        after: hook => t.after(hook),
        diagnostic: message => t.diagnostic(message)
    };
    const reason = Error('Stop local send setup');
    let fixture, original, closed = 0;
    await assert.rejects(integrationSendWorld(owner, {
        binary(world) {
            fixture = world;
            const effects = world.c.effects;
            const open = effects.client.bind(effects);
            effects.client = async (...args) => {
                assert.equal(args[5], owner.signal);
                const client = await open(...args);
                const close = client.close.bind(client);
                client.close = async () => { await close(); closed++; };
                const fetch = client.fetchLocalBasis.bind(client);
                client.fetchLocalBasis = (target, basis, signal) => {
                    assert.equal(signal, owner.signal);
                    original = snapshot(world.c);
                    stop.abort(reason);
                    return fetch(target, basis, signal);
                };
                return client;
            };
            return world.git;
        }
    }), error => error === reason);
    assert.equal(closed, 1);
    assert.equal(snapshot(fixture.c), original);
    fixture.pass();
});

for(const [locale,exitPage] of [['en',1],['ko',2]])test(`closing send review page ${exitPage} returns to the same original in ${locale}`,async t=>{
 const f=await integrationSendWorld(t),before=snapshot(f.c);
 const inspect=f.c.inspectIntegrationDispatch.bind(f.c);
 if(exitPage>1)f.c.inspectIntegrationDispatch=id=>{
  const original=inspect(id);
  return {...original,context:{...original.context,holds:['Retained transmission needs review']},longReviewRecord:'x'.repeat(65000)};
 };
 let pages=0;
 const h=readCommand(f,[uiText(locale,'repository.menu.integrations'),sendChoices[1],uiText(locale,'integration.choice.sendReview'),(title,rows)=>{
  assert.ok(title.includes(f.op.operationId));
  return rows.find(row=>row===uiText(locale,'integration.choice.back'));
 },uiText(locale,'integration.choice.listBack'),uiText(locale,'repository.menu.close')],[],{uiLocale:()=>locale,show:async(_title,body,primary)=>{
  assert.ok(++pages<=exitPage);
  if(pages===1){
   const first=body.split('\n\n')[0];
   for(const value of [f.op.operationId,f.op.workId,f.receiver,'refs/heads/main',f.basis,f.integration])assert.ok(first.includes(value));
   if(exitPage>1)assert.ok(first.startsWith(uiText(locale,'integration.sendReviewHeld')+'\n"Retained transmission needs review"'));
  }
  assert.equal(primary?.label,uiText(locale,exitPage===1?'integration.sendReviewProceed':'integration.reviewNext'));
  if(pages<exitPage)await primary.run();
 }});
 try{await h.run();}finally{await h.ui.close();}
 assert.equal(pages,exitPage);
 assert.equal(snapshot(f.c),before);
 assert.equal(await f.head(),f.basis);
 f.pass();
});

test('closing a pinned send review returns to its original operation menu',async t=>{
 const f=await integrationSendWorld(t),before=snapshot(f.c);
 let menus=0;
 const outcome=await browseIntegrations({
  guard(){},show:async()=>{},
  chooseItems:async(title,items)=>{
   const [heading,...context]=title.split('\n');
   assert.equal(heading,uiText('en','integration.pinnedMenu',{id:f.op.operationId}));
   assert.ok(context.every(line=>line.length>0));
   for(const value of [f.op.workId,'refs/heads/main',f.receiver,uiText('en','integration.phase.reserved')])
    assert.ok(context.some(line=>line.includes(value)));
   assert.ok(++menus<=2);
   const action=menus===1?'Review and send original prepared integration':'Back without action';
   assert.ok(items.some(item=>item.value===action));
   return action;
  },
  choose:async()=>assert.fail('Use typed operation scope'),dispatch:async()=>assert.fail('Closing the review cannot send'),
 },f.c,f.op.operationId,{pinned:true});
 assert.equal(outcome,false);
 assert.equal(menus,2);
 assert.equal(snapshot(f.c),before);
 assert.equal(await f.head(),f.basis);
 f.pass();
});

for(const configured of [true,false])test('exact original local conditional send through reviewed UI; configured Git='+configured,async t=>{
 const f=await integrationSendWorld(t),{operationId,workId}=f.op;
 if(!configured)f.c.effects.h.options.effectsProfile=undefined;
 const before=f.c.inspectIntegrationDispatch(operationId),original=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',operationId);
 const grant=f.c.store.all('SELECT * FROM effect_delegations'),sources=f.c.store.all('SELECT * FROM sources'),notices=[];
 const h=readCommand(f,[...sendChoices],[],{
  notice:text=>notices.push(text),
  input:async()=>assert.fail('The reviewed delivery already has its exact Git path'),
 });
 try{await h.run();}finally{await h.ui.close();}
 const result=f.c.inspectEffect(operationId);
 assert.equal(result.phase,'CONFIRMED',JSON.stringify(result));
 assert.equal(result.transportOutcome,'native-success');
 assert.equal(result.observedOutcome,'contains-integration');
 assert.equal(await f.head(),f.integration);
 assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='send'",operationId).n,1);
 assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",workId).consumed,before.context.execution.consumed+1);
 const op=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',operationId),data=JSON.parse(op.data),originalData=JSON.parse(original.data);
 for(const field of ['work','target','grant_id'])assert.equal(op[field],original[field]);
 for(const field of ['evidence','expectedBase','integrationCommit','clientRoot','clientInitialized'])assert.deepEqual(data[field],originalData[field]);
 assert.deepEqual(f.c.store.all('SELECT * FROM effect_delegations'),grant);
 assert.deepEqual(f.c.store.all('SELECT * FROM sources'),sources);
 const run=f.c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',workId).at(-1),runData=JSON.parse(run.data);
 assert.equal(run.reservation,'consumed');
 assert.equal(runData.retainedIntegrationRead,undefined);
 assert.equal(runData.cleanup,'removed');
 assert.equal(h.shown.length,2);
 assert.equal(h.shown[0].text.includes(uiText('en','integration.git.previous')+' · '+JSON.stringify(f.git)),!configured);
 assert.deepEqual(notices,['Receiver confirmed · refs/heads/main · '+operationId]);
 assert.equal(f.c.effects.h.options.effectsProfile===undefined,!configured);
 f.pass();
});
test('default Back, cancelled binary and pre-admission stale context leave every ledger and receiver unchanged',async t=>{
 let launches, binary;
 const f=await integrationSendWorld(t,{binary:async world=>{
  launches=path.join(world.root,'git-launches');
  binary=path.join(world.root,'original-git');
  await fs.writeFile(binary,'#!/bin/sh\nprintf "git\\n" >> '+shellQuote(launches)+'\nexec '+shellQuote(world.git)+' "$@"\n',{mode:0o700});
  return binary;
 }});
 const originalLaunches=await fs.readFile(launches,'utf8'),before=snapshot(f.c),notices=[],host={notice:text=>notices.push(text)};
 f.c.effects.h.options.effectsProfile=undefined;
 const h=readCommand(f,[...sendChoices.slice(0,3),(title,rows)=>{
  assert.ok(title.startsWith('Confirm exact original integration write'));
  assert.equal(rows[0],'Back without sending');
  for(const value of [f.op.operationId,f.op.workId,'refs/heads/main',f.receiver,'one execution unit',uiText('en','integration.git.executable'),binary])
   assert.ok(title.includes(value));
  return rows[0];
 },'Back without action','Back','Close'],[],{...host,input:async()=>assert.fail('Back cannot request another Git path')});
 try{await h.run();}finally{await h.ui.close();}
 assert.equal(snapshot(f.c),before);
 const marker=path.join(f.clientRoot,'native-owner.json'),unavailable=marker+'.held';
 let prompts=0;
 await fs.rename(marker,unavailable);
 const cancel=readCommand(f,[...sendChoices],[],{...host,input:async title=>{assert.equal(title,uiText('en','integration.git.send'));prompts++;}});
 try{await cancel.run();}finally{await cancel.ui.close();await fs.rename(unavailable,marker);}
 assert.equal(prompts,1);
 assert.equal(snapshot(f.c),before);
 const context=f.c.inspectIntegrationDispatch(f.op.operationId);
 f.c.store.run("UPDATE budgets SET lim=lim+1 WHERE lineage=? AND kind='execution'",f.op.workId);
 const stale=snapshot(f.c);
 await assert.rejects(f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint,gitProfile:{gitBinary:binary}}),/context changed/);
 assert.equal(snapshot(f.c),stale);
 assert.equal(await fs.readFile(launches,'utf8'),originalLaunches);
 assert.equal(await f.head(),f.basis);
 assert.deepEqual(notices,[]);
 f.pass();
});

test('an unavailable original path keeps the explicit manual review fallback',async t=>{
 const f=await integrationSendWorld(t),marker=path.join(f.clientRoot,'native-owner.json'),held=marker+'.held';
 f.c.effects.h.options.effectsProfile=undefined;
 const before=snapshot(f.c);
 await fs.rename(marker,held);
 let prompts=0;
 const h=readCommand(f,[...sendChoices],[],{input:async title=>{
  assert.equal(title,uiText('en','integration.git.send'));
  assert.equal(snapshot(f.c),before);
  assert.equal(await f.head(),f.basis);
  prompts++;
  await fs.rename(held,marker);
  return f.git;
 }});
 try{await h.run();}finally{
  await h.ui.close();
  if(!prompts)await fs.rename(held,marker);
 }
 assert.equal(prompts,1);
 assert.ok(!h.shown[0].text.includes(uiText('en','integration.git.previous')));
 assert.equal(f.c.inspectEffect(f.op.operationId).phase,'CONFIRMED');
 assert.equal(await f.head(),f.integration);
 assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='send'",f.op.operationId).n,1);
 f.pass();
});

for(const drift of ['review marker','confirmation marker','confirmation source'])test('reviewed initialized Git refuses '+drift+' before another action',async t=>{
 const f=await integrationSendWorld(t),marker=path.join(f.clientRoot,'native-owner.json'),held=marker+'.held';
 f.c.effects.h.options.effectsProfile=undefined;
 const before=snapshot(f.c);
 const moveMarker=async()=>{await fs.rename(marker,held);changedMarker=true;};
 let changedMarker=false,expected=before;
 const h=readCommand(f,[...sendChoices.slice(0,3),async(title,rows)=>{
  assert.ok(title.includes(uiText('en','integration.git.executable')+' · '+JSON.stringify(f.git)));
  if(drift==='confirmation marker')await moveMarker();
  if(drift==='confirmation source'){
   f.c.store.run('UPDATE works SET generation=generation+1 WHERE id=?',f.op.workId); // Controlled original source drift.
   expected=snapshot(f.c);
  }
  return rows[1];
 }],[],{
  input:async()=>assert.fail('A changed reviewed original cannot silently ask for a substitute'),
  notice:()=>assert.fail('A changed review cannot publish a delivery outcome'),
  show:async(_title,body,primary)=>{
   assert.ok(body.includes(uiText('en','integration.git.previous')+' · '+JSON.stringify(f.git)));
   if(drift==='review marker')await moveMarker();
   await primary.run();
  },
 });
 try{
  const expectedError=drift==='confirmation source'?/send context changed/:/reviewed Git executable.*changed/;
  await assert.rejects(h.run(),expectedError);
 }finally{await h.ui.close();if(changedMarker)await fs.rename(held,marker);}
 assert.equal(snapshot(f.c),expected);
 assert.equal(await f.head(),f.basis);
 assert.equal(f.c.inspectEffect(f.op.operationId).phase,'RESERVED');
 f.pass();
});

test('an explicit different Git profile cannot be superseded by the prepared path',async t=>{
 const f=await integrationSendWorld(t),different=path.join(f.root,'different-git'),executed=path.join(f.root,'different-git-started');
 await fs.writeFile(different,'#!/bin/sh\nprintf started > '+shellQuote(executed)+'\nexit 1\n',{mode:0o700});
 f.c.effects.h.options.effectsProfile={gitBinary:different};
 const h=readCommand(f,[...sendChoices],[],{input:async()=>assert.fail('Explicit profile must not fall back')});
 try{await h.run();}finally{await h.ui.close();}
 assert.ok(!h.shown[0].text.includes(uiText('en','integration.git.previous')));
 const result=f.c.inspectEffect(f.op.operationId);
 assert.equal(result.phase,'REFUSED');
 assert.match(result.blocked.join(' '),/identity mismatch/);
 assert.equal(await f.head(),f.basis);
 await assert.rejects(fs.access(executed),{code:'ENOENT'});
 assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,0);
 f.pass();
});
test('genuine unchanged procedure gate refuses synthetic checkpoint without native send or new run',async t=>{const f=await integrationSendWorld(t,{gate:false}),context=f.c.inspectIntegrationDispatch(f.op.operationId),runs=f.c.store.one('SELECT COUNT(*) n FROM runs').n;const result=await f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint});assert.equal(result.phase,'REFUSED');assert.ok(result.blocked.length);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,runs);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,0);assert.equal(await f.head(),f.basis);f.pass();});
for(const kind of ['source','commit'])test('native preflight '+kind+' drift refuses before irreversible handoff',async t=>{const f=await integrationSendWorld(t);let current=true;await holdPreflight(f,()=>{if(kind==='source')current=false;else f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.integrationCommit',?) WHERE id=?",f.basis,f.op.operationId);});const before=f.c.inspectIntegrationDispatch(f.op.operationId),h=readCommand(f,[...sendChoices],[],{isCurrent:()=>current});if(kind==='source')await assert.rejects(h.run(),/source changed/);else await h.run();await h.ui.close();assert.equal(f.c.inspectEffect(f.op.operationId).phase,'REFUSED');assert.equal(await f.head(),f.basis);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,0);assert.equal(Object.hasOwn(JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?',f.op.operationId).data),'dispatchRun'),false);assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.op.workId).consumed,before.context.execution.consumed+1);f.pass();});
test('every present prior handoff marker refuses reviewed send, including falsy values',async t=>{const f=await integrationSendWorld(t);for(const marker of [null,false,0,'']){f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.dispatchRun',json(?)) WHERE id=?",JSON.stringify(marker),f.op.operationId);const before=snapshot(f.c);assert.throws(()=>f.c.inspectIntegrationDispatch(f.op.operationId),/unsent RESERVED/);await assert.rejects(f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:'old'}),/unsent RESERVED/);assert.equal(snapshot(f.c),before);assert.equal(await f.head(),f.basis);}f.pass();});
test('initialized client rejects a different trusted executable without replacement or send',async t=>{const f=await integrationSendWorld(t),binary=path.join(f.root,'other-git'),quote=value=>"'"+value.replaceAll("'","'\\''")+"'";await fs.writeFile(binary,'#!/bin/sh\nexec '+quote(f.git)+' "$@"\n',{mode:0o700});const marker=await fs.readFile(path.join(f.clientRoot,'native-owner.json')),context=f.c.inspectIntegrationDispatch(f.op.operationId),result=await f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint,gitProfile:{gitBinary:binary}});assert.equal(result.phase,'REFUSED');assert.match(result.blocked.join(' '),/identity mismatch/);assert.deepEqual(await fs.readFile(path.join(f.clientRoot,'native-owner.json')),marker);assert.equal(await f.head(),f.basis);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,0);f.pass();});
test('changed receiver basis refuses exact original without overwriting native advancement',async t=>{const f=await integrationSendWorld(t);const {execute}=await import('./integration-read-fixture.mjs');const other=(await execute(f.git,['--git-dir='+f.receiver,'commit-tree',f.basis+'^{tree}','-p',f.basis,'-m','Independent advancement'],{env:f.env})).stdout.trim();await execute(f.git,['--git-dir='+f.receiver,'update-ref','refs/heads/main',other],{env:f.env});const context=f.c.inspectIntegrationDispatch(f.op.operationId),result=await f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint});assert.equal(result.phase,'REFUSED');assert.match(result.blocked.join(' '),/base changed/);assert.equal(await f.head(),other);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,0);f.pass();});

test('original holds and exhausted allowance reject before any native producer admission',async t=>{const f=await integrationSendWorld(t);for(const state of ['UNKNOWN','CANCELLED','INTERRUPTED']){f.c.store.run('UPDATE works SET state=? WHERE id=?',state,f.op.workId);const context=f.c.inspectIntegrationDispatch(f.op.operationId),before=snapshot(f.c);await assert.rejects(f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint}),/Recover original work/);assert.equal(snapshot(f.c),before);}f.c.store.run("UPDATE works SET state='ACTIVE' WHERE id=?",f.op.workId);f.c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','occupied-run',f.op.workId,1,1,'RUNNING',f.root,'reserved','{"kind":"native-effect"}');let context=f.c.inspectIntegrationDispatch(f.op.operationId),before=snapshot(f.c);await assert.rejects(f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint}),/settlement/);assert.equal(snapshot(f.c),before);f.c.store.run('DELETE FROM runs WHERE id=?','occupied-run');f.c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'",f.op.workId);context=f.c.inspectIntegrationDispatch(f.op.operationId);before=snapshot(f.c);await assert.rejects(f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint}),/allowance exhausted/);assert.equal(snapshot(f.c),before);assert.equal(await f.head(),f.basis);f.pass();});
test('accepted native send interrupted by host close stays uncertain and reconciles without replay',{timeout:15000},async t=>{
 const {waitFile}=await import('./integration-send-fixture.mjs');let marker,counter,pids;const quote=value=>"'"+value.replaceAll("'","'\\''")+"'",f=await integrationSendWorld(t,{binary:async world=>{marker=path.join(world.root,'accepted');counter=path.join(world.root,'pushes');pids=path.join(world.root,'held-pids');const binary=path.join(world.root,'owned-held-send');await fs.writeFile(binary,'#!/bin/sh\nfor arg do\n if [ "$arg" = push ]; then\n  printf "%s\\n" push >> '+quote(counter)+'\n  '+quote(world.git)+' "$@"\n  status=$?\n  if [ "$status" = 0 ]; then\n   '+quote(process.execPath)+' -e '+quote('setInterval(()=>{},1000)')+' &\n   child=$!\n   printf "%s %s\\n" "$$" "$child" > '+quote(pids)+'\n   printf accepted > '+quote(marker)+'\n   wait\n  fi\n  exit "$status"\n fi\ndone\nexec '+quote(world.git)+' "$@"\n',{mode:0o700});return binary;}}),context=f.c.inspectIntegrationDispatch(f.op.operationId),h=readCommand(f,[...sendChoices]),task=h.run();void task.catch(()=>{});await waitFile(marker);assert.equal(await f.head(),f.integration);await h.ui.close();await Promise.allSettled([task]);assert.equal(f.c.inspectEffect(f.op.operationId).phase,'UNKNOWN');const held=/^([1-9][0-9]*) ([1-9][0-9]*)\n$/.exec(await fs.readFile(pids,'utf8'));assert.ok(held);for(const pid of held.slice(1))assert.throws(()=>process.kill(Number(pid),0),error=>error.code==='ESRCH');const pushes=await fs.readFile(counter,'utf8');assert.equal(pushes,'push\n');const read=f.c.inspectIntegrationReconciliation(f.op.operationId),result=await f.c.reconcileRetainedIntegration({operationId:f.op.operationId,expectedContext:read.fingerprint});assert.equal(result.phase,'CONFIRMED');assert.equal(result.transportOutcome,'uncertain');assert.equal(await fs.readFile(counter,'utf8'),pushes);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,1);assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.op.workId).consumed,context.context.execution.consumed+2);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM runs WHERE reservation='reserved'").n,0);f.pass();
});
test('legacy preparation awaiting current evidence keeps reviewed sending blocked before native admission',{timeout:10000},async t=>{const f=await integrationSendWorld(t),{scripted}=await import('../controller/effect-fixture.mjs');let enter,release;const entered=new Promise(resolve=>enter=resolve),held=new Promise((resolve,reject)=>release=()=>reject(Error('Owned deferred preparation stop')));f.c.changeCore.currentEvidence=async()=>{enter();return held;};const pending=f.c.prepareIntegration({workId:f.op.workId,targetId:f.op.targetId,operationId:f.op.operationId,model:scripted()});await waitForStep(pending, entered);const context=f.c.inspectIntegrationDispatch(f.op.operationId),before=snapshot(f.c);try{await assert.rejects(f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint}),/producer is active/);assert.equal(snapshot(f.c),before);assert.equal(await f.head(),f.basis);}finally{release();await Promise.allSettled([pending]);}f.pass();});

test('another work becoming uncertain during native preflight prevents original send intent',async t=>{const f=await integrationSendWorld(t),other=await f.prepare(),foreign=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',other.operationId);await holdPreflight(f,()=>f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.dispatchRun',1) WHERE id=?",other.operationId));const context=f.c.inspectIntegrationDispatch(f.op.operationId),result=await f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint});assert.equal(result.phase,'REFUSED');assert.match(result.blocked.join(' '),new RegExp(other.operationId));assert.equal(await f.head(),f.basis);assert.equal(Object.hasOwn(JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?',f.op.operationId).data),'dispatchRun'),false);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='send'",f.op.operationId).n,0);assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'",f.op.workId).consumed,context.context.execution.consumed+1);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n,2);assert.equal(f.c.store.one('SELECT grant_id FROM effect_operations WHERE id=?',other.operationId).grant_id,foreign.grant_id);f.pass();});

for(const corruption of ['uncertain','malformed','oversized'])test('foreign '+corruption+' original holds reviewed/direct send before native admission',async t=>{const f=await integrationSendWorld(t),other=await f.prepare();if(corruption==='uncertain')f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.dispatchRun',1) WHERE id=?",other.operationId);else f.c.store.run('UPDATE effect_operations SET data=? WHERE id=?',corruption==='malformed'?'{malformed':JSON.stringify({oversized:'x'.repeat(1048576)}),other.operationId);const context=f.c.inspectIntegrationDispatch(f.op.operationId),before=snapshot(f.c),runs=f.c.store.one('SELECT COUNT(*) n FROM runs').n;assert.ok(context.context.holds.some(hold=>hold.includes(other.operationId)));assert.ok(JSON.stringify(context).length<65536);await assert.rejects(f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint}),new RegExp(other.operationId));assert.equal(snapshot(f.c),before);const result=await f.c.dispatchIntegration({operationId:f.op.operationId});assert.equal(result.phase,'REFUSED');assert.match(result.blocked.join(' '),new RegExp(other.operationId));assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n,runs);assert.equal(await f.head(),f.basis);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,0);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n,2);if(corruption==='uncertain'){// Controlled possible-handoff checkpoint; the original native read remains real.
 f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.dispatchRun',1) WHERE id=?",f.op.operationId);const read=f.c.inspectIntegrationReconciliation(f.op.operationId),result=await f.c.reconcileRetainedIntegration({operationId:f.op.operationId,expectedContext:read.fingerprint});assert.equal(result.phase,'UNKNOWN');assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='reconciliation'",f.op.operationId).n,1);assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n,0);assert.equal(await f.head(),f.basis);
 }f.pass();});

test('uncertain original on a different receiver does not block this target and confirmed repeat remains a pure read',async t=>{const f=await integrationSendWorld(t),{execute}=await import('./integration-read-fixture.mjs'),receiver=path.join(f.root,'independent-receiver.git');await execute(f.git,['clone','--bare','--template=',f.receiver,receiver],{env:f.env});await execute(f.git,['--git-dir='+receiver,'config','--remove-section','remote.origin'],{env:f.env});const target=(await f.c.registerLocalTarget({projectId:'P',path:receiver,ref:'refs/heads/main',basisCommit:f.basis,publicationInventory:['file.txt'],authorizedDeltaPaths:['file.txt']})).targetId,work=await f.c.beginChange({projectId:'P',request:'Independent receiver fixture'});f.c.delegateIntegration({workId:work.workId,targetId:target,mode:'ordinary',operationLimit:1});const other=f.c.effects.allocate(work.workId,target,{...f.evidence,workId:work.workId});f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.dispatchRun',1) WHERE id=?",other);const context=f.c.inspectIntegrationDispatch(f.op.operationId),result=await f.c.dispatchRetainedIntegration({operationId:f.op.operationId,expectedContext:context.contextFingerprint});assert.equal(result.phase,'CONFIRMED');assert.equal(await f.head(),f.integration);const same=await f.prepare();f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.dispatchRun',1) WHERE id=?",same.operationId);const before=snapshot(f.c);assert.equal((await f.c.dispatchIntegration({operationId:f.op.operationId})).phase,'CONFIRMED');assert.equal((await f.c.reconcileEffect({operationId:f.op.operationId})).phase,'CONFIRMED');assert.equal(snapshot(f.c),before);f.pass();});
test('explicit preparation of an in-flight INVOKING original refuses without relabelling it REFUSED',{timeout:10000},async t=>{const f=await integrationSendWorld(t),{scripted}=await import('../controller/effect-fixture.mjs');f.c.changeCore.currentEvidence=async()=>f.evidence;f.c.store.run("UPDATE effect_operations SET phase='INVOKING' WHERE id=?",f.op.operationId);const before=f.c.store.one('SELECT phase,data FROM effect_operations WHERE id=?',f.op.operationId);await assert.rejects(f.c.prepareIntegration({workId:f.op.workId,targetId:f.op.targetId,operationId:f.op.operationId,model:scripted()}),/cannot be blindly re-prepared/);assert.deepEqual(f.c.store.one('SELECT phase,data FROM effect_operations WHERE id=?',f.op.operationId),before);assert.equal(await f.head(),f.basis);f.pass();});
