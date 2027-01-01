import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync } from 'node:fs';
import {world,ledger} from './local-check-fixture.mjs';
import {localCheckNeedsRecovery} from '../../dist/controller/local-checks.js';
const start=(c,projectId='p',command='node check.cjs',cwd='work')=>c.startOwnerLocalCheck({projectId,command,cwd},()=>{});

test('checkpoint directory follows the latest attempt across cancellation and protection edits until explicitly changed', async t => {
    const {c}=await world(t);
    const {workId}=await start(c,'p','first','scratch');
    await c.setProjectProtection({projectId:'p',expectedRevision:0,protectedPaths:['source.txt']});
    await c.cancelWork({workId});
    const options={projectId:'p',continuationCheckpoint:workId,command:'second'};
    assert.equal((await c.runLocalCheck(options)).actualCwd,'/scratch');
    assert.equal(Object.hasOwn(options,'cwd'),false);
    assert.equal((await c.runLocalCheck({...options,cwd:'work'})).actualCwd,'/work');
    assert.equal((await c.resumeWork({workId})).actualCwd,'/work');
    assert.equal(c.inspectLocalCheck(workId).allowance.execution.consumed,4);
});

test('missing or inconsistent checkpoint directories refuse before a new run or charge',async t=>{
    const {c}=await world(t);
    const {workId,runId}=await start(c,'p','original','scratch');
    const run=c.store.one('SELECT data,generation FROM runs WHERE id=?',runId);
    const refuse=async()=>{
        const before=ledger(c);
        await assert.rejects(c.runLocalCheck({projectId:'p',continuationCheckpoint:workId,command:'next'}),{code:'LOCAL_CHECK_UNAVAILABLE'});
        await assert.rejects(c.resumeWork({workId}),{code:'LOCAL_CHECK_UNAVAILABLE'});
        assert.equal(ledger(c),before);
    };
    for(const patch of [{cwd:'work'},{cwd:undefined},{kind:'investigation'},{raw:'different'}]){
        c.store.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...JSON.parse(run.data),...patch}),runId);
        await refuse();
    }
    c.store.run('UPDATE runs SET data=?,generation=? WHERE id=?',run.data,run.generation+1,runId);
    await refuse();
    c.store.run('UPDATE runs SET generation=? WHERE id=?',run.generation,runId);
    c.store.run("UPDATE works SET data=json_remove(data,'$.cwd') WHERE id=?",workId);
    await refuse();
});

test('a protection update keeps the exact settled check historical across revisions and cancellation', async t => {
    const {c} = await world(t);
    const first = await start(c), other = await start(c, 'q');
    const second = await c.resumeWork({workId: first.workId, command: 'second'});
    const {workId} = second, before = c.inspectLocalCheck(workId), neighbor = c.inspectLocalCheck(other.workId);
    await c.setProjectProtection({projectId: 'p', expectedRevision: 0, protectedPaths: ['source.txt']});
    const stale = c.inspectLocalCheck(workId);
    assert.equal(stale.state, 'INTERRUPTED');
    assert.equal(localCheckNeedsRecovery(stale), false);
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command: 'second', result: second});
    await c.setProjectProtection({projectId: 'p', expectedRevision: 1, protectedPaths: []});
    const original = c.inspectLocalCheck(workId), saved = ledger(c);
    assert.deepEqual(c.inspectLocalCheck(other.workId), neighbor);
    assert.equal(original.result.runId, second.runId);
    assert.equal(c.store.one('SELECT current_result FROM works WHERE id=?', workId).current_result, null);
    for (const expected of [before, stale])
        await assert.rejects(c.resumeOwnerLocalCheck({expected}, () => {}), /changed/);
    assert.equal(ledger(c), saved);
    await c.cancelWork({workId});
    await c.setProjectProtection({projectId: 'p', expectedRevision: 2, protectedPaths: ['source.txt']});
    const expected = c.inspectLocalCheck(workId);
    assert.equal(expected.state, 'CANCELLED');
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command: 'second', result: second});
    await assert.rejects(c.resumeOwnerLocalCheck({expected}, () => {}), /Explicit cancelled/);
    const resumed = await c.resumeOwnerLocalCheck({expected, resumeCancelled: true}, () => {});
    assert.equal(resumed.workId, workId);
    assert.equal(c.inspectLocalCheck(workId).allowance.execution.consumed, 3);
    assert.equal(c.inspectProjectProtection('p').boundRuns.find(r => r.runId === resumed.runId).revision, 3);
});

test('a different epoch or an incomplete policy and settlement record cannot reopen an interrupted check', async t => {
    const {c} = await world(t);
    const first = await start(c);
    const {workId, runId} = await c.resumeWork({workId: first.workId, command: 'second'});
    const policy = await c.setProjectProtection({projectId:'p', expectedRevision:0, protectedPaths:['source.txt']});
    const expected = c.inspectLocalCheck(workId);
    const hold = async () => {
        const current = c.inspectLocalCheck(workId), before = ledger(c);
        assert.equal(localCheckNeedsRecovery(current), true);
        assert.equal(current.result, null);
        await assert.rejects(c.resumeOwnerLocalCheck({expected:current}, () => {}), /unsettled/);
        await assert.rejects(c.resumeOwnerLocalCheck({expected}, () => {}), /changed/);
        assert.equal(ledger(c), before);
    };
    c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?', workId);
    await hold();
    c.store.run('UPDATE works SET epoch=epoch-1 WHERE id=?', workId);
    const raw = c.store.one('SELECT raw FROM sources WHERE id=?', policy.sourceEventId).raw;
    c.store.run("UPDATE sources SET raw='{}' WHERE id=?", policy.sourceEventId);
    await hold();
    c.store.run('UPDATE sources SET raw=? WHERE id=?', raw, policy.sourceEventId);
    const data = JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?', runId).data);
    const replace = patch => c.store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({...data,...patch}), runId);
    for (const patch of [{cleanup:null}, {cleanup:'quarantined'}, {raw:'other'},
        {projectProtection:{...data.projectProtection, hash:'0'.repeat(64)}}]) {
        replace(patch);
        await hold();
    }
    replace({resultId:c.store.one('SELECT id FROM results WHERE run=?', first.runId).id});
    assert.throws(() => c.inspectLocalCheckOutput(workId), /result binding unavailable/);
    replace({});
    assert.deepEqual(c.inspectLocalCheck(workId), expected);
});

test('a real capacity queue stopped by protection preserves its released attempt and exact lease requirement', async t => {
    const {c} = await world(t);
    const failWithoutProducer = c.capacity.acquire;
    const queued = Promise.withResolvers();
    c.capacity.usedSlots = () => c.capacity.limit;
    c.capacity.acquire = request => {
        const pending = Object.getPrototypeOf(c.capacity).acquire.call(c.capacity, request);
        queued.resolve(request);
        return pending;
    };
    const pending = start(c);
    const {workId, runId} = await queued.promise;
    assert.equal(c.inspectLocalCheck(workId).latestRun.phase, 'WAITING_CAPACITY');
    await c.setProjectProtection({projectId: 'p', expectedRevision: 0, protectedPaths: ['source.txt']});
    const result = await pending, expected = c.inspectLocalCheck(workId);
    assert.equal(result.status, 'cancelled');
    assert.equal(expected.latestRun.reservation, 'released');
    assert.equal(expected.allowance.execution.consumed, 0);
    assert.equal(localCheckNeedsRecovery(expected), false);
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command: expected.command, result});
    const lease = c.store.one('SELECT data FROM capacity_leases WHERE run=?', runId);
    c.store.run("UPDATE capacity_leases SET data=json_set(data,'$.admitted',json('true')) WHERE run=?", runId);
    assert.equal(localCheckNeedsRecovery(c.inspectLocalCheck(workId)), true);
    c.store.run('UPDATE capacity_leases SET data=? WHERE run=?', lease.data, runId);
    c.capacity.acquire = failWithoutProducer;
    await c.resumeOwnerLocalCheck({expected}, () => {});
    assert.equal(c.inspectLocalCheck(workId).allowance.execution.consumed, 1);
});

test('a pre-admission directory change leaves the original local request and allowance intact', async t => {
    const {c, project} = await world(t);
    const {workId} = await start(c);
    const before = ledger(c);
    const pending = c.resumeWork({workId, command: 'replacement command'});
    renameSync(project, project + '-original');
    mkdirSync(project);
    await assert.rejects(pending, /project directory was replaced/i);
    renameSync(project, project + '-other');
    symlinkSync(project + '-original', project);
    await assert.rejects(c.runLocalCheck({projectId: 'p', command: 'new command'}), /restore the original directory/i);
    assert.equal(ledger(c), before);
    assert.equal(c.inspectLocalCheck(workId).command, 'node check.cjs');
});

test('a pre-admission abort never creates a local check, replaces its command or spends a retry', async t => {
    const {c} = await world(t);
    const reason = Error('Owner stopped before admission');
    const before = ledger(c), command = 'original';
    await assert.rejects(c.runLocalCheck({projectId:'p', command, signal: AbortSignal.abort(reason)}), error => error === reason);
    assert.equal(ledger(c), before);
    const {workId} = await start(c, 'p', command);
    const original = ledger(c);
    const stop = new AbortController();
    const pending = c.resumeWork({workId, command: 'replacement', signal: stop.signal});
    stop.abort(reason);
    await assert.rejects(pending, error => error === reason);
    assert.equal(ledger(c), original);
    assert.equal(c.inspectLocalCheck(workId).command, command);
});

for (const prior of ['BLOCKED', 'CANCELLED']) test('a new cancellation wins over a pending retry of a ' + prior + ' check', async t => {
    const {c} = await world(t);
    const {workId} = await start(c, 'p', 'original', 'scratch');
    if (prior === 'CANCELLED') await c.cancelWork({workId});
    assert.equal(c.inspectLocalCheck(workId).state, prior);
    const retry = c.resumeWork({workId, command: 'stale replacement'});
    const stopped = c.cancelWork({workId});
    const cancelled = ledger(c);
    await Promise.all([stopped, assert.rejects(retry, {code: 'EPOCH_CONFLICT'})]);
    assert.equal(ledger(c), cancelled);
    const current = c.inspectLocalCheck(workId);
    assert.equal(current.state, 'CANCELLED');
    assert.equal(current.command, 'original');
    const result = await c.resumeWork({workId});
    assert.equal(result.workId, workId);
    assert.equal(c.inspectLocalCheck(workId).command, 'original');
    assert.equal(c.inspectLocalCheck(workId).allowance.execution.consumed, 2);
});

test('a cancelled retry keeps its own output separate from the earlier work result', async t => {
    const {c} = await world(t);
    const first = await start(c, 'p', 'first command', 'scratch');
    const {workId} = first, stop = new AbortController();
    const acquire = c.capacity.acquire;
    c.capacity.acquire = async () => {
        stop.abort();
        throw Error('Stopped the second command before execution');
    };
    const cancelled = await c.resumeWork({workId, command: 'second command', signal: stop.signal});
    c.capacity.acquire = acquire;
    const expected = c.inspectLocalCheck(workId), before = ledger(c);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(expected.result.runId, cancelled.runId);
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command: 'second command', result: cancelled});
    assert.deepEqual(c.inspectWork(workId).currentResult, first);
    await assert.rejects(c.resumeOwnerLocalCheck({expected}, () => {}), /Explicit cancelled-check continuation/);
    assert.equal(ledger(c), before);

    const saved = c.store.one('SELECT data FROM results WHERE id=?', expected.result.resultId).data;
    c.store.run('UPDATE results SET data=? WHERE id=?', JSON.stringify(first), expected.result.resultId);
    assert.throws(() => c.inspectLocalCheckOutput(workId), /result binding unavailable/);
    c.store.run('UPDATE results SET data=? WHERE id=?', saved, expected.result.resultId);
    const resumed = await c.resumeOwnerLocalCheck({expected, resumeCancelled: true}, () => {});
    assert.equal(resumed.workId, workId);
    assert.notEqual(resumed.runId, cancelled.runId);
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command: 'second command', result: resumed});
    assert.equal(c.inspectLocalCheck(workId).allowance.execution.consumed, 3);
});

test('reconfirming a cancelled check requires its latest cancellation, independent of other checks', async t => {
    const {c} = await world(t);
    const {workId} = await start(c), other = await start(c);
    await c.cancelWork({workId});
    const resume = expected => c.resumeOwnerLocalCheck({expected, resumeCancelled: true}, () => {});
    const stale = c.inspectLocalCheck(workId);
    await c.cancelWork({workId});
    const current = c.inspectLocalCheck(workId), before = ledger(c);
    await assert.rejects(resume(stale), /changed/);
    assert.equal(ledger(c), before);
    assert.equal(current.epoch, stale.epoch);
    await c.cancelWork({workId: other.workId});
    assert.equal((await resume(current)).workId, workId);
});

test('the owner guard can abort at transaction entry without consuming an attempt', async t => {
    const {c} = await world(t);
    const {workId} = await start(c);
    const expected = c.inspectLocalCheck(workId), before = ledger(c);
    const stop = new AbortController(), reason = Error('Stop inside admission');
    let calls = 0;
    await assert.rejects(c.resumeOwnerLocalCheck({expected, signal: stop.signal}, () => {
        if (++calls === 4) stop.abort(reason);
    }), error => error === reason);
    assert.equal(calls, 4);
    assert.equal(ledger(c), before);
});

test('a retry interrupted under the new policy keeps the previous receipt and the revised command', async t => {
    const {c} = await world(t);
    const first = await start(c, 'p', 'first');
    await c.setProjectProtection({projectId:'p', expectedRevision:0, protectedPaths:['source.txt']});
    const {workId} = first, perform = c.perform;
    c.perform = () => { throw Error('HOST_LOST'); };
    await assert.rejects(c.resumeWork({workId, command:'second'}), /HOST_LOST/);
    c.perform = perform;
    await c.recover();
    const expected = c.inspectLocalCheck(workId);
    assert.equal(expected.recoveredInterruption, true);
    assert.equal(expected.command, 'second');
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command:'first', result:first});
    assert.equal(c.inspectWork(workId).currentResult, null);
    const result = await c.resumeOwnerLocalCheck({expected}, () => {});
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command:'second', result});
});

for (const queued of [false, true]) test('original continuation after recovery before capacity ' + (queued ? 'admission' : 'request'), async t => {
    const {c} = await world(t);
    const first = await start(c, 'p', 'previous command', 'scratch');
    const {workId} = first, perform = c.perform;
    // Stop at the committed admission boundary. Recovery owns the reservation decision.
    c.perform = () => { throw Error('HOST_LOST'); };
    await assert.rejects(c.resumeWork({workId, command: 'revised command'}), /HOST_LOST/);
    c.perform = perform;
    const run = c.store.one('SELECT * FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1', workId);
    assert.equal(run.phase, 'CREATED');
    if (queued) {
        c.store.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)', 'queue', workId, run.id, run.epoch, 1, 'QUEUED',
            JSON.stringify({admitted:false, kind:'command-observation'}));
        c.store.run("UPDATE runs SET phase='WAITING_CAPACITY',data=? WHERE id=?",
            JSON.stringify({...JSON.parse(run.data), capacityId:'queue', admission:'never-admitted'}), run.id);
    }
    await c.recover();
    const original = c.inspectLocalCheck(workId);
    assert.equal(original.state, 'INTERRUPTED');
    assert.equal(original.latestRun.runId, run.id);
    assert.equal(original.latestRun.reservation, queued ? 'released' : 'consumed');
    assert.equal(original.allowance.execution.consumed, queued ? 1 : 2);
    assert.equal(original.allowance.execution.reserved, 0);
    assert.equal(original.result.runId, first.runId);
    assert.equal(localCheckNeedsRecovery(original), false);
    const saved = c.store.one('SELECT data FROM runs WHERE id=?', run.id).data;
    const refuse = async () => {
        const expected = c.inspectLocalCheck(workId), before = ledger(c);
        assert.equal(localCheckNeedsRecovery(expected), true);
        await assert.rejects(c.resumeOwnerLocalCheck({expected}, () => {}), /unsettled/);
        await assert.rejects(c.resumeOwnerLocalCheck({expected:original}, () => {}), /changed/);
        assert.equal(ledger(c), before);
    };
    const badProof = queued ? [{capacityId:'other'}] : [{recoveredAt:undefined}, {recoveredAt:true}];
    for (const patch of [{cleanup:null}, {cleanup:'quarantined'}, {raw:'previous command'}, ...badProof]) {
        c.store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({...JSON.parse(saved), ...patch}), run.id);
        await refuse();
    }
    if (!queued) {
        c.store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({...JSON.parse(saved), recoveredAt:original.latestRun.recoveredAt + 1}), run.id);
        const before = ledger(c);
        await assert.rejects(c.resumeOwnerLocalCheck({expected:original}, () => {}), /changed/);
        assert.equal(ledger(c), before);
    }
    c.store.run('UPDATE runs SET data=?,generation=generation+1 WHERE id=?', saved, run.id);
    await refuse();
    c.store.run('UPDATE runs SET generation=? WHERE id=?', run.generation, run.id);
    c.store.run("UPDATE budgets SET reserved=1 WHERE lineage=? AND kind='execution'", workId);
    await refuse();
    c.store.run("UPDATE budgets SET reserved=0 WHERE lineage=? AND kind='execution'", workId);
    await c.setProjectProtection({projectId:'p', expectedRevision:0, protectedPaths:['source.txt']});
    const changed = c.inspectLocalCheck(workId);
    assert.equal(localCheckNeedsRecovery(changed), false);
    assert.equal(changed.recoveredInterruption, true);
    assert.equal(changed.command, 'revised command');
    assert.deepEqual(c.inspectLocalCheckOutput(workId), {command:'previous command', result:first});
    const result = await c.resumeOwnerLocalCheck({expected:changed}, () => {});
    assert.equal(result.workId, workId);
    const final = c.inspectLocalCheck(workId);
    assert.equal(final.latestRun.command, 'revised command');
    assert.equal(final.latestRun.cwd, 'scratch');
    assert.equal(final.allowance.execution.consumed, queued ? 2 : 3);
    assert.equal(c.store.one('SELECT phase FROM runs WHERE id=?', run.id).phase, 'INTERRUPTED');
});

test('a structured run value cannot stand in for a literal command with the same JSON spelling', async t => {
    const {c} = await world(t), result = await start(c, 'p', '["test"]');
    const expected = c.inspectLocalCheck(result.workId);
    c.store.run("UPDATE runs SET data=json_set(data,'$.raw',json_array('test')) WHERE id=?", result.runId);
    const before = ledger(c);
    await assert.rejects(c.resumeOwnerLocalCheck({expected}, () => {}), /run binding unavailable/);
    assert.equal(ledger(c), before);
});

test('scoped pure check discovery pages original command work only, with original result/runtime/allowance and strict cursor scope',async t=>{
 const {c}=await world(t),a=await start(c),b=await start(c,'p','node scratch.cjs','scratch'),q=await start(c,'q');const before=ledger(c),first=c.listLocalChecks('p',{limit:1});assert.equal(first.checks[0].workId,b.workId);assert.equal(first.checks[0].cwd,'scratch');assert.equal(c.listLocalChecks('p',{limit:1,before:first.nextCursor}).checks[0].workId,a.workId);assert.throws(()=>c.listLocalChecks('p',{before:q.workId}),/cursor/);assert.throws(()=>c.listLocalChecks('p',{limit:0}),/limit/);
 const original=c.inspectLocalCheck(a.workId);assert.equal(original.command,'node check.cjs');assert.equal(original.kind,'command-observation');assert.equal(original.state,'BLOCKED');assert.equal(original.result.status,'unavailable');assert.equal(original.latestRun.runtime.dockerContext,'NO_ENGINE');assert.equal(original.allowance.execution.consumed,1);assert.equal(original.allowance.execution.limit,Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192));assert.equal(original.unsettled,false);assert.equal(ledger(c),before);
 c.store.run("UPDATE works SET data='broken-json' WHERE id=?",b.workId);assert.equal(c.listLocalChecks('p').checks[0].state,'UNAVAILABLE');assert.throws(()=>c.inspectLocalCheck(b.workId));
});
test('explicit original continuation retains work/command/cwd/limit and records next active runtime rather than rewriting historical runtime',async t=>{
 const {c}=await world(t),result=await start(c,'p','node original.cjs','scratch'),old=c.inspectLocalCheck(result.workId);c.options.runtimeProfile={...c.options.runtimeProfile,image:'sha256:'+'1'.repeat(64)};const next=await c.resumeOwnerLocalCheck({expected:old},()=>{}),view=c.inspectLocalCheck(result.workId);assert.equal(next.workId,result.workId);assert.equal(view.command,old.command);assert.equal(view.cwd,'scratch');assert.equal(view.epoch,old.epoch+1);assert.equal(view.allowance.execution.limit,old.allowance.execution.limit);assert.equal(view.allowance.execution.consumed,2);assert.equal(view.allowance.execution.reserved,0);assert.equal(view.latestRun.runtime.image,c.options.runtimeProfile.image);assert.equal(JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?',result.runId).data).profile.image,old.latestRun.runtime.image);assert.equal(c.listLocalChecks('p').checks.length,1);
});
test('source changes during awaited predecessor validation and inside admission refuse before new attempt or budget mutation',async t=>{
 const {c}=await world(t),result=await start(c),original=c.inspectLocalCheck(result.workId),before=ledger(c),validate=c.validatePredecessor.bind(c);let release,entered,current=true;const gate=new Promise(r=>release=r),began=new Promise(r=>entered=r);c.validatePredecessor=async id=>{await validate(id);entered();await gate;};const pending=c.resumeOwnerLocalCheck({expected:original},()=>{if(!current)throw Error('SOURCE_CHANGED');});await began;current=false;release();await assert.rejects(pending,/SOURCE_CHANGED/);assert.equal(ledger(c),before);c.validatePredecessor=validate;
 let calls=0;await assert.rejects(()=>c.resumeOwnerLocalCheck({expected:original},()=>{if(++calls===4)throw Error('INSIDE_ADMISSION');}),/INSIDE_ADMISSION/);assert.equal(calls,4);assert.equal(ledger(c),before);
 let freshCalls=0;await assert.rejects(startGuarded(),/FRESH_TX/);assert.equal(ledger(c),before);function startGuarded(){return c.startOwnerLocalCheck({projectId:'p',command:'unadmitted',cwd:'work'},()=>{if(++freshCalls===3)throw Error('FRESH_TX');});}
});
test('stale work, unresolved family and exhausted allowance refuse; cancelled revival requires explicit same-work owner choice',async t=>{
 const {c}=await world(t),r=await start(c),initial=c.inspectLocalCheck(r.workId);await c.cancelWork({workId:r.workId});let current=c.inspectLocalCheck(r.workId),before=ledger(c);await assert.rejects(()=>c.resumeOwnerLocalCheck({expected:initial,resumeCancelled:true},()=>{}),/changed/);await assert.rejects(()=>c.resumeOwnerLocalCheck({expected:current},()=>{}),/cancelled/);assert.equal(ledger(c),before);assert.equal((await c.resumeOwnerLocalCheck({expected:current,resumeCancelled:true},()=>{})).workId,r.workId);
 c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?",r.workId);current=c.inspectLocalCheck(r.workId);before=ledger(c);await assert.rejects(()=>c.resumeOwnerLocalCheck({expected:current},()=>{}),/unsettled/);assert.equal(ledger(c),before);c.store.run("UPDATE works SET state='BLOCKED' WHERE id=?",r.workId);c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'",r.workId);current=c.inspectLocalCheck(r.workId);before=ledger(c);await assert.rejects(()=>c.resumeOwnerLocalCheck({expected:current},()=>{}),/allowance exhausted/);assert.equal(ledger(c),before);assert.equal(c.listLocalChecks('p').checks.length,1);
});
test('post-admission failure names original work/run while legacy and new-check input routes cannot silently substitute models/checkpoints',async t=>{
 const {c}=await world(t),perform=c.perform;c.perform=()=>{throw Error('CONTROLLED_AFTER_ADMISSION');};await assert.rejects(c.startOwnerLocalCheck({projectId:'p',command:'original'},()=>{}),error=>{assert.equal(error.code,'LOCAL_CHECK_UNAVAILABLE');assert.equal(c.listLocalChecks('p').checks[0].workId,error.workId);assert.equal(c.store.one('SELECT work FROM runs WHERE id=?',error.runId).work,error.workId);return true;});c.perform=perform;
 const before=ledger(c);assert.throws(()=>c.startOwnerLocalCheck({projectId:'p',command:'other',continuationCheckpoint:'fake'},()=>{}),/continuation/);await assert.rejects(c.startOwnerLocalCheck({projectId:'p',command:'other',model:{}},()=>{}),/model operand/);await assert.rejects(c.startOwnerLocalCheck({projectId:'p',command:'other'},async()=>{}),/Synchronous/);assert.equal(ledger(c),before);
});

test('original identity changes during predecessor validation refuse the new attempt while preserving the changed original',async t=>{
 const {c}=await world(t),r=await start(c),expected=c.inspectLocalCheck(r.workId),validate=c.validatePredecessor.bind(c);let enter,release;const began=new Promise(r=>enter=r),gate=new Promise(r=>release=r);c.validatePredecessor=async id=>{await validate(id);enter();await gate;};const pending=c.resumeOwnerLocalCheck({expected},()=>{});await began;await c.cancelWork({workId:r.workId});const changed=ledger(c);release();await assert.rejects(pending,/changed/);assert.equal(ledger(c),changed);assert.equal(c.inspectLocalCheck(r.workId).state,'CANCELLED');assert.equal(c.listLocalChecks('p').checks.length,1);
});
