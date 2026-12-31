import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {subject} from '../controller/merge-controller-fixture.mjs';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';
import {waitForStep} from './integration-command-fixture.mjs';
const tables=['works','runs','sources','budgets','effect_operations','effect_delegations','effect_receipts','conversation_assignments'];
const ledger=c=>JSON.stringify(Object.fromEntries(tables.map(table=>[table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')])));
const fields=['PR merge targets','Register existing PR merge target','Source branch target ·','P · owner/repo','Tracked pull request ·','owner/repo #12','Review registration'];
async function world(t,options={}){
 const f=await subject(t,{registerMerge:false,...options}),conversation=f.c.createConversation().conversationId,credential=path.join(f.native.root,'merge-credential.json');await fs.writeFile(credential,JSON.stringify({token:'owned-native-merge-only'}),{mode:0o600});
 return {...f,conversation,credential};
}
function form(f,choices,inputs=[],hooks={}){
 const shown=[],notices=[],ui=repositoryCommands({controller:f.c,isCurrent:()=>true,choose:async(title,rows)=>{const picked=choices.shift();if(typeof picked==='function')return picked(title,rows);if(picked===undefined)return;const found=rows.find(row=>row.startsWith(picked));assert.ok(found,'Missing '+picked+' in '+JSON.stringify({title,rows}));return found;},input:async(title,value)=>{const next=inputs.shift();return typeof next==='function'?next(title,value):next;},show:async(title,text,primary)=>{shown.push({title,text});await primary?.run();},notice:text=>notices.push(text),...hooks});
 return {ui,shown,notices,run:()=>ui.commands[0].run('',f.conversation)};
}

test('owner PR target form keeps staged fields on default Back and invalid branch without requests or authority',async t=>{
 const f=await world(t),before=ledger(f.c),requests=f.native.requests.length,observations=f.c.store.one('SELECT COUNT(*) AS n FROM authority_observations').n;
 const h=form(f,[...fields,'Back without registering',(_title,rows)=>{assert.ok(rows.some(row=>row.includes(f.registration.sourceBranchTargetId)));assert.ok(rows.some(row=>row.includes(f.registration.resourceId)));return rows.find(row=>row.startsWith('Destination branch ·'));},'Review registration','Destination branch ·','Review registration','Back without registering','Back without registration','Back','Close'],['bad branch','main']);
 await h.run();await h.ui.close();assert.equal(ledger(f.c),before);assert.equal(f.c.listMergeTargets().targets.length,0);assert.equal(f.native.requests.length,requests);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM authority_observations').n,observations);assert.ok(h.shown.some(row=>row.title==='Destination branch needs attention'));assert.equal(f.native.puts(),0);f.native.pass();
});

test('the handoff form accepts the full 1 MiB tracked PR while discovery keeps its own record bound', async t => {
    const f = await world(t), { resourceId } = f.registration;
    const { store } = f.c;
    const original = store.one('SELECT data FROM tracked_resources WHERE id=?', resourceId).data;
    const size = bytes => store.run('UPDATE tracked_resources SET data=? WHERE id=?',
        original + ' '.repeat(bytes - Buffer.byteLength(original)), resourceId);
    const calls = f.native.requests.length;
    size(131072);
    assert.equal(f.c.listTrackedResources().resources[0].state, 'RETAINED');
    size(131073);
    assert.equal(f.c.listTrackedResources().resources[0].state, 'UNAVAILABLE');
    const first = f.c.inspectMergeRegistration(f.registration);
    size(1048577);
    assert.throws(() => f.c.inspectMergeRegistration(f.registration), /registration/i);
    await assert.rejects(f.c.registerMergeTarget(f.registration), /registration/i);
    assert.equal(f.native.requests.length, calls);
    size(1048576);
    const full = f.c.inspectMergeRegistration(f.registration);
    assert.equal(full.identity.pullNumber, 12);
    assert.notEqual(full.fingerprint, first.fingerprint);
    const h = form(f, [...fields, 'Register this existing PR identity', 'Back', 'Close'], [f.credential]);
    try { assert.equal(await h.run(), 'completed'); } finally { await h.ui.close(); }
    assert.equal(f.c.listMergeTargets().targets.length, 1);
    assert.equal(f.native.puts(), 0);
    f.native.pass();
});

test('PR registration uses only its selected credential and preserves the configured session for later requests',async t=>{
 const seen=[],f=await world(t,{secondOwnerToken:true,intercept:({req})=>{seen.push(req.headers.authorization);}});
 await fs.writeFile(f.credential,JSON.stringify({token:'owned-native-merge-action'}));
 seen.length=0;
 const h=form(f,[...fields,'Register this existing PR identity','Back','Close'],[f.credential]);
 try{assert.equal(await h.run(),'completed');}finally{await h.ui.close();}
 assert.deepEqual([...new Set(seen)],['Bearer owned-native-merge-action']);
 assert.doesNotMatch(JSON.stringify([h.shown,h.notices,ledger(f.c)]),/owned-native-merge-action/);
 seen.length=0;
 await f.c.registerMergeTarget(f.registration);
 assert.deepEqual([...new Set(seen)],['Bearer owned-native-merge-only']);
 assert.equal(f.c.listMergeTargets().targets.length,1);
 assert.equal(f.native.puts(),0);
 f.native.pass();
});

test('actual owner /repo registration and exact duplicate preserve one target and create no work/grant/run/send',async t=>{
 const f=await world(t),before=ledger(f.c),observations=f.c.store.one('SELECT COUNT(*) AS n FROM authority_observations').n;
 for(let round=0;round<2;round++){const h=form(f,[...fields,'Register this existing PR identity','Back','Close'],[f.credential]);assert.equal(await h.run(),'completed');await h.ui.close();assert.equal(ledger(f.c),before);assert.equal(f.c.listMergeTargets().targets.length,1);const record=JSON.parse(h.shown.find(row=>row.title.startsWith('PR merge target retained')).text);assert.equal(record.targetId,f.c.listMergeTargets().targets[0].targetId);assert.doesNotMatch(JSON.stringify(h.shown)+JSON.stringify(h.notices),/owned-native-merge-only/);}
 assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM authority_observations').n,observations+2);assert.equal(f.native.puts(),0);f.native.pass();
});

test('a background refresh invalidates approval without losing the staged PR or reusing its credential', async t => {
    const f = await world(t), { resourceId, sourceBranchTargetId } = f.registration;
    const data = () => JSON.parse(f.c.store.one('SELECT data FROM tracked_resources WHERE id=?', resourceId).data);
    const before = data();
    let afterRefresh, credentials = 0;
    const checkStaged = (_title, rows) => {
        assert.equal(f.c.listMergeTargets().targets.length, 0);
        assert.equal(f.native.requests.length, afterRefresh);
        assert.equal(credentials, 1);
        assert.ok(rows.includes('Source branch target · ' + sourceBranchTargetId));
        assert.ok(rows.includes('Tracked pull request · ' + resourceId));
        assert.ok(rows.includes('Destination branch · "main"'));
        return 'Review registration';
    };
    const h = form(f, [...fields, 'Register this existing PR identity', checkStaged,
        'Register this existing PR identity', 'Back', 'Close'], [
        async () => {
            credentials++;
            f.c.startContributionRefresh();
            const [joined] = await f.c.refreshContributions({ resourceIds: [resourceId] });
            assert.equal(joined.state, 'observed');
            const updated = data();
            assert.notEqual(updated.lastAttempt, before.lastAttempt);
            assert.deepEqual({ ...updated, lastAttempt: before.lastAttempt }, before);
            afterRefresh = f.native.requests.length;
            return f.credential;
        },
        () => { credentials++; return f.credential; }
    ]);
    try { assert.equal(await h.run(), 'completed'); } finally { await h.ui.close(); }
    assert.equal(credentials, 2);
    assert.equal(h.shown.filter(page => page.title.includes('Review existing PR merge target')).length, 2);
    assert.ok(h.shown.some(page => page.title.includes('PR registration changed')));
    assert.equal(f.c.listMergeTargets().targets.length, 1);
    assert.equal(f.native.puts(), 0);
    f.native.pass();
});

for (const change of ['source target', 'selected observations', 'account', 'repository', 'pull request']) {
    test(change + ' drift invalidates PR registration and keeps the staged form without retry', async t => {
        const reads = ['/user', '/repos/owner/repo', '/repos/owner/repo/pulls/12'];
        const stopAt = ['account', 'repository', 'pull request'].indexOf(change);
        let reading = false;
        const f = await world(t, { intercept: async ({ req }) => {
            if (reading && req.url === reads[stopAt]) {
                reading = false;
                changeSource();
            }
            return false;
        } });
        const { sourceBranchTargetId, resourceId } = f.registration;
        const changeSource = () => f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.basisCommit',?) WHERE id=?",
            'b'.repeat(40), sourceBranchTargetId);
        const evidence = () => f.c.store.all('SELECT * FROM authority_observations ORDER BY rowid');
        const before = ledger(f.c), observations = evidence(), selected = f.c.listTrackedResources().resources;
        let requests = f.native.requests.length, prompted = 0, returned = false;
        const h = form(f, [...fields, 'Register this existing PR identity', (title, rows) => {
            assert.match(title, /staged fields/);
            assert.ok(rows.includes('Source branch target · ' + sourceBranchTargetId));
            assert.ok(rows.includes('Tracked pull request · ' + resourceId));
            returned = true;
            return 'Back without registration';
        }, 'Back', 'Close'], [async () => {
            prompted++;
            if (change === 'source target') changeSource();
            if (change === 'selected observations') {
                f.native.options.title = 'Changed while the reviewed credential form was open';
                f.native.options.updatedAt = '2026-10-22T00:01:00Z';
                await f.c.refreshContributions({ resourceIds: [resourceId] });
                assert.deepEqual(f.c.listTrackedResources().resources, selected);
                requests = f.native.requests.length;
            }
            if (stopAt >= 0) reading = true;
            return f.credential;
        }]);
        try { assert.equal(await h.run(), 'cancelled'); } finally { await h.ui.close(); }
        assert.ok(returned);
        assert.equal(prompted, 1);
        assert.ok(h.shown.some(page => page.title === 'PR registration changed' && page.text.includes('This attempt saved no target')));
        if (stopAt >= 0) {
            assert.equal(reading, false);
            assert.deepEqual(f.native.requests.slice(requests).map(r => r.path), reads.slice(0, stopAt + 1));
        } else assert.equal(f.native.requests.length, requests);
        assert.equal(ledger(f.c), before);
        assert.deepEqual(evidence(), observations);
        assert.equal(f.c.listMergeTargets().targets.length, 0);
        assert.equal(f.native.puts(), 0);
        f.native.pass();
    });
}

for(const boundary of ['navigation','close'])test(`held native PR observation ${boundary} cannot admit a late target or authority`,{timeout:15000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();let hold=false,current=true;
 const f=await world(t,{intercept:async({req})=>{if(hold&&req.url==='/repos/owner/repo/pulls/12'){hold=false;entered.resolve();await release.promise;}return false;}}),before=ledger(f.c),observations=f.c.store.one('SELECT COUNT(*) AS n FROM authority_observations').n;
 hold=true;const h=form(f,[...fields,'Register this existing PR identity'],[f.credential],{isCurrent:()=>current}),task=h.run();await waitForStep(task,entered.promise);
 try{if(boundary==='navigation'){current=false;release.resolve();await assert.rejects(task,/source changed/);}else{await h.ui.close();release.resolve();await assert.rejects(task);}}finally{release.resolve();await h.ui.close();}
 assert.equal(ledger(f.c),before);assert.equal(f.c.listMergeTargets().targets.length,0);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM authority_observations').n,observations);assert.equal(f.native.puts(),0);f.native.pass();
});

test('navigation after target commit reports its retained original ID rather than losing it',async t=>{
 const f=await world(t),before=ledger(f.c);let current=true;const register=f.c.registerMergeTarget.bind(f.c);f.c.registerMergeTarget=async(...args)=>{const result=await register(...args);current=false;return result;};
 const h=form(f,[...fields,'Register this existing PR identity'],[f.credential],{isCurrent:()=>current});await assert.rejects(h.run(),error=>{const target=f.c.listMergeTargets().targets[0];assert.equal(target.state,'RETAINED');assert.match(error.message,new RegExp('Original PR merge target '+target.targetId));return true;});await h.ui.close();assert.equal(ledger(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});



test('close after committed target reports the retained identity and joins the original form',async t=>{
 const f=await world(t),before=ledger(f.c),register=f.c.registerMergeTarget.bind(f.c);let closing,h;f.c.registerMergeTarget=async(...args)=>{const result=await register(...args);closing=h.ui.close();return result;};
 h=form(f,[...fields,'Register this existing PR identity'],[f.credential]);await assert.rejects(h.run(),error=>{const target=f.c.listMergeTargets().targets[0];assert.equal(target.state,'RETAINED');assert.match(error.message,new RegExp('Original PR merge target '+target.targetId));return true;});await closing;assert.equal(ledger(f.c),before);assert.equal(f.native.puts(),0);f.native.pass();
});


test('unselected historical observation append neither invalidates bounded current identity nor enters owner review',async t=>{
 const f=await world(t),before=ledger(f.c),captured=f.c.inspectMergeRegistration(f.registration);assert.ok(Object.isFrozen(captured));assert.ok(Object.isFrozen(captured.identity.target));
 const h=form(f,[...fields,'Register this existing PR identity','Back','Close'],[()=>{const id=randomUUID();f.c.store.run('INSERT INTO contribution_observations VALUES(?,?,?,?,?,?,?)',id,f.registration.resourceId,'UNSELECTED-HISTORY',id,'diagnostic','unselected-'+id,'{UNSELECTED_HISTORY_BODY');assert.equal(f.c.inspectMergeRegistration(f.registration).fingerprint,captured.fingerprint);return f.credential;}]);
 assert.equal(await h.run(),'completed');await h.ui.close();assert.equal(ledger(f.c),before);assert.equal(f.c.listMergeTargets().targets.length,1);assert.doesNotMatch(JSON.stringify(h.shown),/UNSELECTED_HISTORY_BODY|producer_key|payload_hash/);assert.equal(f.native.puts(),0);f.native.pass();
});

test('oversized current project context refuses before credential reading and native observation',async t=>{
 const f=await world(t),before=ledger(f.c),requests=f.native.requests.length,project=f.c.store.one('SELECT profile FROM projects WHERE id=?','P').profile,h=form(f,[...fields,'Register this existing PR identity'],[()=>{f.c.store.run('UPDATE projects SET profile=? WHERE id=?',JSON.stringify({controlledOversizedCurrentProfile:'x'.repeat(131072)}),'P');return path.join(f.native.root,'CREDENTIAL_MUST_NOT_BE_READ.json');}]);
 try{await assert.rejects(h.run(),/Original bounded registered project unavailable/);}finally{f.c.store.run('UPDATE projects SET profile=? WHERE id=?',project,'P');await h.ui.close();}
 assert.equal(ledger(f.c),before);assert.equal(f.native.requests.length,requests);assert.equal(f.c.listMergeTargets().targets.length,0);assert.equal(f.native.puts(),0);f.native.pass();
});
