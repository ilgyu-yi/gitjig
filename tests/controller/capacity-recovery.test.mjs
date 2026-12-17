// Startup reports each unresolved lease and continues recovering the others.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../dist/controller/store.js';
import {Capacity} from '../../dist/controller/capacity.js';
import {cancelledCapacitySettlement, settleWithCapacity} from '../../dist/controller/capacity-settlement.js';
import {openController} from '../../dist/controller/index.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';

function fixture() {
    const s = new Store(':memory:');
    s.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)', 'P', '/unused', '{}');
    s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S', null, '{}', 'Owner request');
    s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'W', 'P', 'S', null, 'W', 'ACTIVE', 1, 1, null, '{}');
    let sequence = 0;
    const lease = (id, state, run, phase, data, leaseData = {admitted: state !== 'QUEUED'}) => {
        s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', run, 'W', 1, 1, phase, 'fixture', 'consumed', data);
        s.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)', id, 'W', run, 1, ++sequence, state, JSON.stringify(leaseData));
    };
    return {s, lease, state: id => s.one('SELECT state FROM capacity_leases WHERE id=?', id).state, close: () => s.close()};
}

function reserveConversation(store, runId) {
    store.run("INSERT INTO runs VALUES(?,'W',1,1,'CREATED','fixture','reserved','{}')",runId);
    return {runId,workId:'W',epoch:1,kind:'conversation'};
}

test('a queued lease without a refund receipt is reported and later leases are still recovered', () => {
    const f = fixture();
    try {
        f.lease('Q', 'QUEUED', 'RQ', 'WAITING_CAPACITY', JSON.stringify({kind: 'governed-role', admission: 'admitted'}));
        f.lease('A', 'ADMITTED', 'RA', 'SETTLED', JSON.stringify({kind: 'governed-role', cleanup: 'removed'}));
        new Capacity(f.s, 1).recover();
        assert.equal(f.state('Q'), 'QUEUE_HELD');
        assert.match(JSON.parse(f.s.one('SELECT data FROM capacity_leases WHERE id=?', 'Q').data).queueHold, /Q.*reservation remains protected/);
        assert.equal(f.state('A'), 'RELEASED');
    } finally { f.close(); }
});

test('a corrupt run record is held as quarantined instead of stopping recovery', () => {
    const f = fixture();
    try {
        f.lease('C', 'ADMITTED', 'RC', 'SETTLED', '{');
        f.lease('A', 'ADMITTED', 'RA', 'SETTLED', JSON.stringify({kind: 'governed-role', cleanup: 'removed'}));
        new Capacity(f.s, 1).recover();
        assert.equal(f.state('C'), 'QUARANTINED');
        assert.equal(f.state('A'), 'RELEASED');
    } finally { f.close(); }
});

test('an admitted run cannot acquire a second lease', async () => {
    const f = fixture();
    try {
        const capacity = new Capacity(f.s, 2);
        const request = reserveConversation(f.s,'R');
        const first = await capacity.acquire(request);
        await assert.rejects(async () => capacity.acquire(request), /[Cc]apacity/);
        assert.deepEqual(f.s.all('SELECT id FROM capacity_leases').map(row => row.id), [first.id]);
        first.release({cleanup:'removed',settled:true});
    } finally { f.close(); }
});

test('a second receipt without an ID prevents queue admission and refund', async () => {
    const f = fixture();
    try {
        const capacity = new Capacity(f.s, 1);
        const first = await capacity.acquire(reserveConversation(f.s,'running'));
        const waiting = capacity.acquire(reserveConversation(f.s,'queued'));
        f.s.run("INSERT INTO capacity_leases VALUES(NULL,'W','queued',1,3,'RELEASED','{}')");
        const rejected = assert.rejects(waiting, /reservation held/);
        first.release({cleanup:'removed',settled:true});
        await rejected;
        assert.equal(f.s.one("SELECT reservation FROM runs WHERE id='queued'").reservation,'reserved');
        assert.equal(f.s.one("SELECT state FROM capacity_leases WHERE run='queued' AND id IS NOT NULL").state,'QUEUE_HELD');
    } finally { f.close(); }
});

test('live and historical capacity checks reject a queue receipt after an attempted native action', async () => {
    for (const marker of [{nativePromptAttempted:true},{nativeManualAttempted:'compact'},{nativeUserBashAttempted:true}]) {
        const f = fixture();
        try {
            const capacity = new Capacity(f.s, 1);
            const first = await capacity.acquire(reserveConversation(f.s,'running'));
            const waiting = capacity.acquire(reserveConversation(f.s,'queued'));
            const run = JSON.parse(f.s.one("SELECT data FROM runs WHERE id='queued'").data);
            f.s.run("UPDATE runs SET data=? WHERE id='queued'",JSON.stringify({...run,...marker}));
            const rejected = assert.rejects(waiting, /reservation held/);
            first.release({cleanup:'removed',settled:true});
            await rejected;
            assert.equal(f.state(run.capacityId),'QUARANTINED');
            assert.equal(capacity.observationRoom(),false);
            assert.equal(f.s.one("SELECT reservation FROM runs WHERE id='queued'").reservation,'reserved');

            f.s.run("UPDATE runs SET phase='INTERRUPTED',reservation='released',data=? WHERE id='queued'",
                JSON.stringify({...run,...marker,cleanup:'not-allocated'}));
            f.s.run("UPDATE capacity_leases SET state='CANCELLED' WHERE id=?",run.capacityId);
            assert.deepEqual(f.s.all(cancelledCapacitySettlement+' SELECT run FROM cancelled','W'), []);
        } finally { f.close(); }
    }
});


test('a live pump isolates a damaged waiter and admits unrelated work at limit one', async () => {
    const f = fixture();
    try {
        const capacity = new Capacity(f.s, 1);
        const acquire = (id, work) => {
            f.s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', work,'P','S',null,work,'ACTIVE',1,1,null,'{}');
            f.s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', id,work,1,1,'CREATED','fixture','reserved','{}');
            return capacity.acquire({runId:id,workId:work,epoch:1,kind:'local-check'});
        };
        const first = await acquire('first','first-work');
        const broken = acquire('second','broken-work');
        const unrelated = acquire('third','unrelated-work');
        f.s.run("UPDATE runs SET data='{' WHERE id='second'");
        const rejected = assert.rejects(broken, /Capacity reservation held/);
        first.release({cleanup:'removed',settled:true});
        await rejected;
        const third = await unrelated;
        assert.equal(third.runId,'third');
        assert.deepEqual({...f.s.one("SELECT data,phase,reservation FROM runs WHERE id='second'")},
            {data:'{',phase:'CAPACITY_HELD',reservation:'reserved'});
        assert.throws(() => settleWithCapacity(third, 'removed', () => {throw Error('settlement write failed');}), /settlement write failed/);
        const quarantined = f.s.one('SELECT state,data FROM capacity_leases WHERE id=?',third.id);
        assert.equal(quarantined.state,'QUARANTINED');
        assert.deepEqual(JSON.parse(quarantined.data).receipt,{cleanup:'removed',settled:false});
        assert.equal(capacity.observationRoom(),false);
    } finally { f.close(); }
});

test('normal reopen refunds valid queued checks, preserves damaged rows and accepts unrelated work', async t => {
    const root=await temporaryDirectory('capacity-reopen'), home=path.join(root,'home');
    let controller=await openController({installationHome:home});
    t.after(async()=>{await controller.close();await fs.rm(root,{recursive:true,force:true});});
    const s=controller.store;
    s.run('INSERT INTO sources VALUES(?,?,?,?)','source',null,'{}','Retained request');
    const kinds = ['command-observation','governed-role','ordinary-conversation'];
    for (const [i,kind] of kinds.entries()) {
        const work='work-'+i,run='run-'+i,lease='lease-'+i;
        s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', work,null,'source',null,work,'ACTIVE',1,1,null,'{}');
        s.run('INSERT INTO requirements VALUES(?,?,?,?)',work,1,'Retained request','{}');
        s.run('INSERT INTO budgets VALUES(?,?,?,?,?)',work,'execution',9,0,1);
        const raw= i===2 ? '{' : JSON.stringify({kind,capacityId:lease,admission:'never-admitted'});
        s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,work,1,1,'WAITING_CAPACITY',path.join(home,'inputs',run),'reserved',raw);
        s.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)',lease,work,run,1,i+1,'QUEUED','{"admitted":false}');
        if(i===1){
            s.run('INSERT INTO budgets VALUES(?,?,?,?,?)',work,'resolution',4,0,1);
            s.run('INSERT INTO change_state VALUES(?,?,?,?,?,?,?,?)',work,'PLANNING',null,null,null,null,1,'{}');
            s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','launch',work,run,'planner',1,'CREATED','reserved','{"stage":"planning"}');
        }
    }
    await controller.close();
    for (let i=0;i<2;i++) {
        controller=await openController({installationHome:home,capacityLimit:1});
        const db=controller.store;
        for(const work of ['work-0','work-1']){
            assert.deepEqual({...db.one('SELECT phase,reservation FROM runs WHERE work=?',work)},{phase:'INTERRUPTED',reservation:'released'});
            assert.equal(db.one('SELECT state FROM capacity_leases WHERE work=?',work).state,'CANCELLED');
            assert.ok(db.all('SELECT reserved,consumed FROM budgets WHERE lineage=?',work).every(b=>b.reserved===0&&b.consumed===0));
        }
        assert.equal(db.one("SELECT resolution_reservation FROM role_launches WHERE id='launch'").resolution_reservation,'released');
        const held=controller.inspectWork('work-2');
        assert.equal(held.allowance.reserved,1);assert.equal(held.runs[0].data,'{');
        assert.equal(held.runs[0].capacityHold[0].state,'QUEUE_HELD');assert.match(held.runs[0].capacityHold[0].reason,/lease-2/);
        const cid=controller.createConversation().conversationId;
        await controller.queueConversationInput({conversationId:cid,expectedGeneration:0,mode:'idle',text:'An unrelated request'});
        await controller.close();
    }
});

test('ordinary local-check settlement rollback quarantines its admitted lease and joins the failed operation',async t=>{
    const root=await temporaryDirectory('capacity-rollback'), source=path.join(root,'project');
    await fs.mkdir(source);
    const c=await openController({installationHome:path.join(root,'home'),capacityLimit:2,runtimeProfile:{dockerBinary:process.execPath,dockerContext:'controlled-no-engine',image:'sha256:'+'b'.repeat(64)}});
    t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});
    await c.registerProject({id:'P',sourceRoot:source});
    const patch=c.patchRun.bind(c), write=c.store.run.bind(c.store);
    c.patchRun=(run,phase,delta)=>{
        if (phase==='CAPTURING') throw Error('controlled pre-runtime failure');
        return patch(run,phase,delta);
    };
    c.store.run=(sql,...args)=>{
        if (sql.startsWith('INSERT INTO results')) throw Error('controlled settlement rollback');
        return write(sql,...args);
    };
    await assert.rejects(c.runLocalCheck({projectId:'P',command:'first'}),/controlled settlement rollback/);
    c.store.run=write;
    const original=c.store.one('SELECT * FROM capacity_leases');
    assert.equal(original.state,'QUARANTINED');
    assert.deepEqual(JSON.parse(original.data).receipt,{cleanup:'not-allocated',settled:false});
    assert.equal(c.store.one('SELECT reservation FROM runs WHERE id=?',original.run).reservation,'reserved');
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM results').n,0);
    const next=await c.runLocalCheck({projectId:'P',command:'second'});
    assert.notEqual(next.workId,original.work);
    assert.equal(c.store.one('SELECT state FROM capacity_leases WHERE work=?',next.workId).state,'RELEASED');
});


test('capacity settlement preserves the commit and receipt failures independently',()=>{
    const commitError=Error('durable commit failed'),releaseError=Error('lease update failed');
    const attempts=[];
    const lease={release(receipt){attempts.push(receipt);throw releaseError;}};
    assert.throws(()=>settleWithCapacity(lease,'removed',()=>{throw commitError;}),error=>
        error instanceof AggregateError && error.cause===commitError && error.errors[0]===commitError && error.errors[1]===releaseError);
    assert.throws(()=>settleWithCapacity(lease,'removed',()=>42),error=>error===releaseError);
    assert.throws(()=>settleWithCapacity({release(){}},'removed',()=>{throw commitError;}),error=>error===commitError);
    assert.deepEqual(attempts,[{cleanup:'removed',settled:false},{cleanup:'removed',settled:true}]);
});
