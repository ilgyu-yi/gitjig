import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { Store } from '../../dist/controller/store.js';
import { Goals } from '../../dist/controller/goals.js';
import { publishConversationResult } from '../../dist/controller/conversation-results.js';
import { queuedWaitContinuation } from '../../dist/controller/consumed-wait.js';
import { originalFailedWaitOutcome } from '../../dist/controller/original-wait-outcome.js';
import { explicitWaitResultPrefix } from '../../dist/controller/wait-input.js';
import { modelConfigurationIdentity } from '../../dist/pi/model-identity.js';
import { jsonSha256 } from '../../dist/shared/digest.js';

test('a goal task failure blocks only the revision it was scheduled for', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-goal-stale-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const c = await openController({ installationHome: path.join(root, 'home') });
    try {
        const g = c.createGoal({endpoint:'response', conversationId: c.createConversation().conversationId, objective: 'Stale task fixture', criteria: ['Fixture criterion'], turnLimit: 2 });
        const goals = c.goals, state = () => c.store.one('SELECT state,revision FROM goals WHERE id=?', g.goalId);
        // Controlled stand-ins for an owner pause then restart while an older task is still awaiting.
        c.store.run("UPDATE goals SET state='ACTIVE' WHERE id=?", g.goalId);
        const stale = Promise.withResolvers(), started = Promise.withResolvers();
        goals.schedule(async () => { started.resolve(); await stale.promise; throw Error('STALE_TASK_FAILURE'); }, g.goalId);
        await started.promise;
        c.store.run("UPDATE goals SET revision=revision+2,state='ACTIVE' WHERE id=?", g.goalId);
        stale.resolve(); await goals.drain(g.goalId);
        assert.equal(state().state, 'ACTIVE');
        assert.match(c.store.one("SELECT data FROM goal_events WHERE goal=? AND kind='stale-task-failure'", g.goalId).data, /STALE_TASK_FAILURE/);
        goals.schedule(async () => { throw Error('CURRENT_TASK_FAILURE'); }, g.goalId);
        await goals.drain(g.goalId);
        assert.equal(state().state, 'BLOCKED');
    } finally { await c.close(); }
});

test('public goal wait includes the current dispatch failure but excludes stale and unrelated work', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-goal-release-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const c = await openController({ installationHome: path.join(root, 'home') });
    const otherWork = Promise.withResolvers(), settle = Promise.withResolvers(), reported = Promise.withResolvers();
    try {
        const create = () => c.createGoal({endpoint:'response', conversationId: c.createConversation().conversationId,
            objective: 'Check settlement', criteria: ['Surface the final stop']});
        const {goalId} = create(), other = create();
        const goals = c.goals;
        goals.schedule(() => otherWork.promise, other.goalId);
        const started = Promise.withResolvers();
        goals.schedule(() => { started.resolve(); return otherWork.promise; }, goalId);
        await started.promise;
        c.store.run("UPDATE goals SET revision=revision+1,state='ACTIVE' WHERE id=?", goalId);
        // Simulate an ordinary producer failing after its provisional state notification.
        goals.schedule(async () => {
            goals.set(goals.row(goalId), 'WAITING_INPUT', {reason:'Provisional stop'});
            reported.resolve();
            await settle.promise;
            throw Error('Late producer failure');
        }, goalId);
        let result;
        const waiting = c.waitGoal(goalId).then(view => { result = view; });
        await reported.promise;
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(result, undefined);
        settle.resolve();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(result?.state, 'BLOCKED'); assert.match(result.reason, /Late producer failure/);
        await waiting;
    } finally { settle.resolve(); otherWork.resolve(); await c.close(); }
});

test('failure to record a stop reaches both active and later waiters on that revision', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-goal-stop-write-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const c = await openController({ installationHome: path.join(root, 'home') });
    const run = c.store.run.bind(c.store);
    try {
        const g = c.createGoal({endpoint:'response', conversationId: c.createConversation().conversationId,
            objective: 'Account for the failed write', criteria: ['Do not wait for an absent producer']});
        run("UPDATE goals SET state='ACTIVE' WHERE id=?", g.goalId);
        c.store.run = (sql, ...args) => {
            if (sql.startsWith('UPDATE goals SET state=') && args[0] === 'BLOCKED') throw Error('Stop record unavailable');
            return run(sql, ...args);
        };
        const observe = () => Promise.race([
            c.waitGoal(g.goalId).then(view => view.state, error => error.message),
            new Promise(resolve => setImmediate(() => resolve('still pending')))
        ]);
        c.goals.schedule(async () => { throw Error('Original failure'); }, g.goalId);
        const waiting = observe();
        await c.goals.drain(g.goalId);
        assert.match(await waiting, /Stop record unavailable/);
        assert.match(await observe(), /Stop record unavailable/);
        assert.equal(c.inspectGoal(g.goalId).state, 'ACTIVE');
        const paused = await c.pauseGoal({goalId:g.goalId, expectedRevision:g.revision, reason:'Owner stopped the original'});
        assert.equal(paused.state, 'PAUSED'); assert.equal(await observe(), 'PAUSED');
    } finally { c.store.run = run; await c.close(); }
});

test('admitting a dependency continuation retires the waiting attempt so goal wait can observe the new one', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-goal-continued-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const c = await openController({ installationHome: path.join(root, 'home') });
    try {
        const cid = c.createConversation().conversationId, g = c.createGoal({endpoint:'response', conversationId: cid, objective: 'Continuation fixture', criteria: ['Fixture criterion'], turnLimit: 4 });
        const goals = c.goals, s = c.store, generation = c.inspectConversation(cid).generation;
        // Controlled ledger premise: a settled attempt waited on a dependency; its continuation input is then admitted.
        s.run('PRAGMA foreign_keys=OFF');
        const data = JSON.parse(s.one('SELECT data FROM goals WHERE id=?', g.goalId).data);
        s.run("UPDATE goals SET state='WAITING_DEPENDENCY',data=? WHERE id=?", JSON.stringify({ ...data, startedAttempts: 1 }), g.goalId);
        s.run('INSERT INTO goal_attempts VALUES(?,?,?,?,?,?,?,?,?,?)', 'A1', g.goalId, 1, 'author', cid, 'I1', 'R1', 'WAITING', g.revision, '{}');
        s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S2', cid, JSON.stringify({ kind: 'agent-conversation-input', actor: { conversationId: cid, runId: 'R1' } }), 'continuation');
        s.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)', 'I2', cid, generation, null, 'S2', 'QUEUED', 'idle', 'continuation', '{}');
        goals.admit({ conversationId: cid, runId: 'R2', initialInputId: 'I2', directionRevision: data.expectedDirection }, { provider: 'fixture', modelId: 'fixture' });
        assert.deepEqual(s.all('SELECT id,state FROM goal_attempts ORDER BY ordinal').map(r => [r.id === 'A1' ? 'A1' : 'new', r.state]), [['A1', 'CONTINUED'], ['new', 'RUNNING']]);
        assert.equal(s.one('SELECT state FROM goals WHERE id=?', g.goalId).state, 'ACTIVE');
        // The continuation delivers and reports wait-external without itself waiting natively.
        s.run("UPDATE goal_attempts SET state='SETTLED' WHERE run='R2'");
        s.run("UPDATE goals SET state='WAITING_DEPENDENCY' WHERE id=?", g.goalId);
        const settled = await Promise.race([goals.wait(g.goalId), new Promise(resolve => setTimeout(() => resolve('TIMEOUT'), 2000))]);
        assert.notEqual(settled, 'TIMEOUT'); assert.equal(settled.state, 'WAITING_DEPENDENCY');
    } finally { await c.close(); }
});

test('goal observers are notified only after the owning transaction commits', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-goal-notify-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const c = await openController({ installationHome: path.join(root, 'home') });
    try {
        const g = c.createGoal({endpoint:'response', conversationId: c.createConversation().conversationId, objective: 'Notify fixture', criteria: ['Fixture criterion'], turnLimit: 2 });
        const observed = [];
        c.goals.subscribe(() => observed.push(c.store.db.isTransaction));
        // Controlled premise: a goal waiting on a dependency is extended by its owner.
        c.store.run("UPDATE goals SET state='WAITING_DEPENDENCY' WHERE id=?", g.goalId);
        c.extendGoal({ goalId: g.goalId, expectedRevision: g.revision, units: 1, reason: 'Fixture extension' });
        assert.ok(observed.length > 0); assert.deepEqual([...new Set(observed)], [false]);
    } finally { await c.close(); }
});

test('goal progress refuses duplicate, empty or oversized result references before retaining the report', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-goal-results-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const c = await openController({ installationHome: path.join(root, 'home') });
    try {
        const cid = c.createConversation().conversationId, g = c.createGoal({endpoint:'response', conversationId: cid, objective: 'Result fixture', criteria: ['Fixture criterion'], turnLimit: 2 }), s = c.store, view = c.inspectConversation(cid);
        // Controlled ledger premise: an admitted author attempt reports progress through its owned controls.
        s.run('PRAGMA foreign_keys=OFF');
        const identity = { conversationId: cid, workId: view.workId ?? null, runId: 'R1', launchId: null, generation: view.generation, directionRevision: view.directionRevision, initialInputId: 'I1' };
        s.run("UPDATE goals SET state='ACTIVE' WHERE id=?", g.goalId);
        s.run('INSERT INTO goal_attempts VALUES(?,?,?,?,?,?,?,?,?,?)', 'A1', g.goalId, 1, 'author', cid, 'I1', 'R1', 'RUNNING', g.revision, JSON.stringify({ identity, report: null }));
        const progress = c.goals.context(identity).controls.progress, base = { disposition: 'continue', plan: 'p', nextAction: 'n', reason: 'r' };
        for (const resultIds of [['same', 'same'], [''], ['x'.repeat(151)], [7]])
            await assert.rejects(progress({ ...base, resultIds }), /Invalid goal progress/, JSON.stringify(resultIds));
        assert.equal(JSON.parse(s.one('SELECT data FROM goal_attempts WHERE id=?', 'A1').data).report, null);
    } finally { await c.close(); }
});

test('an interrupted dependency continuation is re-admitted against its retired waiting attempt', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-goal-readmit-')));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const c = await openController({ installationHome: path.join(root, 'home') });
    try {
        const cid = c.createConversation().conversationId, g = c.createGoal({endpoint:'response', conversationId: cid, objective: 'Re-admission fixture', criteria: ['Fixture criterion'], turnLimit: 4 });
        const goals = c.goals, s = c.store, generation = c.inspectConversation(cid).generation;
        s.run('PRAGMA foreign_keys=OFF');
        const data = JSON.parse(s.one('SELECT data FROM goals WHERE id=?', g.goalId).data);
        s.run("UPDATE goals SET state='WAITING_DEPENDENCY',data=? WHERE id=?", JSON.stringify({ ...data, startedAttempts: 1 }), g.goalId);
        s.run('INSERT INTO goal_attempts VALUES(?,?,?,?,?,?,?,?,?,?)', 'A1', g.goalId, 1, 'author', cid, 'I1', 'R1', 'WAITING', g.revision, '{}');
        s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S2', cid, JSON.stringify({ kind: 'agent-conversation-input', actor: { conversationId: cid, runId: 'R1' } }), 'continuation');
        s.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)', 'I2', cid, generation, null, 'S2', 'QUEUED', 'idle', 'continuation', '{}');
        const identity = runId => ({ conversationId: cid, runId, initialInputId: 'I2', directionRevision: data.expectedDirection });
        goals.admit(identity('R2'), { provider: 'fixture', modelId: 'fixture' });
        // Controlled premise: the continuation run stopped before its input was consumed; the goal waits again.
        s.run("UPDATE goal_attempts SET state='UNAVAILABLE' WHERE run='R2'");
        s.run("UPDATE goals SET state='WAITING_DEPENDENCY' WHERE id=?", g.goalId);
        goals.admit(identity('R3'), { provider: 'fixture', modelId: 'fixture' });
        assert.equal(s.one("SELECT state FROM goal_attempts WHERE run='R3'").state, 'RUNNING');
        // Once a later attempt waits, another stale input from the retired run cannot start a second continuation.
        s.run("UPDATE goal_attempts SET state='WAITING' WHERE run='R3'");
        s.run("UPDATE goals SET state='WAITING_DEPENDENCY' WHERE id=?", g.goalId);
        s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S4', cid, JSON.stringify({ kind: 'agent-conversation-input', actor: { conversationId: cid, runId: 'R1' } }), 'stale continuation');
        s.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)', 'I4', cid, generation, null, 'S4', 'QUEUED', 'idle', 'stale continuation', '{}');
        assert.throws(() => goals.admit({ ...identity('R4'), initialInputId: 'I4' }, { provider: 'fixture', modelId: 'fixture' }), /Goal input\/direction differs/);
        assert.equal(s.one("SELECT state FROM goal_attempts WHERE run='R3'").state, 'WAITING');
        // A direct owner replacement retires R3 without making the older R1 input eligible again.
        s.run("UPDATE goal_attempts SET state='SUPERSEDED' WHERE run='R3'");
        for (const initialInputId of ['I4', 'I2'])
            assert.throws(() => goals.admit({ ...identity('R4'), initialInputId }, { provider: 'fixture', modelId: 'fixture' }),
                /Goal input\/direction differs|no longer authorized/);
        assert.equal(s.one("SELECT id FROM goal_attempts WHERE run='R4'"), undefined);
    } finally { await c.close(); }
});

function queuedMergeGoal(t, mixed = false) {
    const store = new Store(':memory:');
    t.after(() => store.close());
    const json = JSON.stringify;
    const actor = { conversationId: 'C', workId: 'W', runId: 'R1', initialInputId: 'I1',
        launchId: null, generation: 1, directionRevision: 1 };
    const successor = { ...actor, runId: 'R2', initialInputId: 'I2', generation: 2, directionRevision: 2 };
    const host = { store, assertOpen: () => {}, interactions: { inspect: () => {
        const owner = store.one("SELECT c.generation,s.direction,s.resource FROM conversations c JOIN conversation_state s ON s.conversation=c.id WHERE c.id='C'");
        return { generation: owner.generation, directionRevision: owner.direction, state: owner.resource, projectId: 'P', workId: 'W' };
    } } };
    const goals = new Goals(host);
    const state = () => store.one("SELECT state,revision,data FROM goals WHERE id='G'");
    store.run("INSERT INTO projects (id,root,profile) VALUES ('P','/project','{}')");
    store.run("INSERT INTO conversations VALUES ('C','P',NULL,1,'WAITING'),('A','P',NULL,0,'IDLE')");
    store.run("INSERT INTO sources VALUES ('S1','C','{}','Owner input')");
    store.run('INSERT INTO works VALUES (?,?,?,?,?,?,?,?,?,?)','W','P','S1',null,'W','ACTIVE',1,1,null,
        json({ kind: 'ordinary-conversation', conversation: 'C', delegation: { rootWorkId: 'W', projectIds: ['P'] } }));
    store.run("INSERT INTO works VALUES ('CHILD','P','S1',NULL,'CHILD','DELIVERED',1,1,NULL,'{}')");
    store.run("INSERT INTO conversation_state (conversation,work,direction,resource,data) VALUES ('C','W',1,'WAITING',?),('A','CHILD',0,'IDLE','{}')",
        json({ runId: 'R1', sourceIdentity: actor, waitHandles: ['TASK'], continuationAuthorized: true }));
    store.run("INSERT INTO conversation_inputs VALUES ('I1','C',1,'W','S1','CONSUMED','idle','Owner input','{}')");
    store.run("INSERT INTO runs VALUES ('R1','W',1,1,'SETTLED','/staging','consumed',?)",
        json({ kind: 'ordinary-conversation', conversation: 'C', initialInputId: 'I1', outcome: 'waiting', cleanup: 'removed',
            conversationModelMode: { kind: 'explicit', provider: 'fixture', modelId: 'fixture' },
            modelIdentity: jsonSha256(modelConfigurationIdentity({provider: 'fixture', modelId: 'fixture'})) }));
    store.run("INSERT INTO effect_targets VALUES ('TARGET','P','{}')");
    store.run("INSERT INTO effect_delegations VALUES ('GRANT','W','TARGET',1,'{}')");
    store.run("INSERT INTO effect_operations VALUES ('OP','CHILD','TARGET','GRANT','REFUSED',?)",
        json({ kind: 'github-merge', assignmentId: 'TASK', conversationId: 'A', origin: { identity: actor } }));
    store.run("INSERT INTO runs VALUES ('MR','CHILD',1,1,'SETTLED','/state','consumed',?)",
        json({ kind: 'merge-http', operationId: 'OP', phase: 'prepare', cleanup: 'in-process-http-settled', sourceAdvanceRequired: true }));
    const task = { operation: 'effect-merge', effectOperationId: 'OP', source: actor, delegationRoot: 'W' };
    store.run("INSERT INTO conversation_assignments VALUES ('TASK','C','A','CHILD','UNAVAILABLE',?)", json(task));
    store.run("INSERT INTO conversation_dependencies VALUES ('WAIT','C','A','TASK','PENDING',?)", json({ source: actor }));
    const result = { operationId: 'OP', workId: 'CHILD', phase: 'REFUSED', transportOutcome: null, sourceAdvanceRequired: { runId: 'MR' } };
    const resultId = publishConversationResult(store, 'A', 'TASK', result);
    store.run("UPDATE conversation_assignments SET data=? WHERE id='TASK'", json({ ...task, result, resultId }));
    store.run("INSERT INTO goals VALUES ('G','C',1,'WAITING_DEPENDENCY',?)",
        json({ endpoint:'response', objective:'Resolve the original dependency', criteria:['Retain the settled diagnosis'],
            expectedDirection: 1, projectId: 'P', startedAttempts: 1, turnLimit: 4, findings: [],
            reason:'Waiting for the original dependency', nextAction:'Inspect the retained result', plan:'Retain original work',
            pendingInputId:null, reviewConversationId:null }));
    store.run("INSERT INTO goal_attempts VALUES ('FIRST','G',1,'author','C','I1','R1','WAITING',1,?)", json({ identity: actor }));
    assert.equal(originalFailedWaitOutcome(store, 'C', 'TASK').state, 'deliverable');
    goals.observeDependencies();
    assert.equal(state().state, 'WAITING_DEPENDENCY');

    const entries = [{ assignmentId: 'TASK', resultId, conversationId: 'A', workId: 'CHILD', outcome: 'UNAVAILABLE' }];
    if (mixed) {
        store.run("INSERT INTO conversations VALUES ('B','P',NULL,0,'IDLE')");
        store.run("INSERT INTO works VALUES ('REPORT','P','S1',NULL,'REPORT','DELIVERED',1,1,NULL,'{}')");
        store.run("INSERT INTO conversation_state (conversation,work,direction,resource,data) VALUES ('B','REPORT',0,'IDLE','{}')");
        store.run("INSERT INTO conversation_assignments VALUES ('OTHER','C','B','REPORT','COMPLETE',?)", json({ source: actor }));
        const other = publishConversationResult(store, 'B', 'OTHER', { status: 'delivered' });
        entries.push({ assignmentId: 'OTHER', resultId: other, conversationId: 'B', workId: 'REPORT', outcome: 'COMPLETE' });
    }
    const body = explicitWaitResultPrefix + json(entries);
    const receipt = { runId: 'R1', sourceIdentity: actor, waitHandles: entries.map(e => e.assignmentId), inputId: 'I2', sourceId: 'S2',
        directionRevision: 2, resultIds: entries.map(e => e.resultId), mergeDiagnosticAssignments: ['TASK'] };
    store.run("INSERT INTO sources VALUES ('S2','C',?,?)", json({ kind: 'agent-conversation-input', actor }), body);
    store.run("INSERT INTO conversation_inputs VALUES ('I2','C',1,'W','S2','QUEUED','idle',?,'{}')", body);
    store.run("INSERT INTO conversation_directions VALUES ('C',2,'S2',?)", json({ inputId: 'I2' }));
    store.run("UPDATE conversation_state SET resource='IDLE',direction=2,data=? WHERE conversation='C'",
        json({ runId: 'R1', continuationAuthorized: false, explicitContinuation: receipt }));
    assert.equal(queuedWaitContinuation(store, 'C', 'I2')?.hasMergeDiagnostics, true);
    const reserve = (goalCore = goals) => store.tx(() => {
        store.run("INSERT INTO runs VALUES ('R2','W',1,2,'CREATED','/staging-2','reserved','{}')");
        store.run("UPDATE conversations SET generation=2 WHERE id='C'");
        store.run("UPDATE conversation_inputs SET generation=2,state='INITIAL_RESERVED' WHERE id='I2'");
        store.run("UPDATE conversation_state SET resource='QUEUED',data=? WHERE conversation='C'",
            json({ runId: 'R2', continuationAuthorized: false, explicitContinuation: { ...receipt, newRunId: 'R2' } }));
        goalCore.admit(successor, { provider: 'fixture', modelId: 'fixture' });
    });
    return { store, goals, state, reserve, host };
}

test('reobserving dependencies during queued PR diagnosis preserves goal admission', t => {
    const { store, goals, state, reserve } = queuedMergeGoal(t);
    goals.observeDependencies();
    assert.equal(state().state, 'WAITING_DEPENDENCY');
    reserve();
    assert.deepEqual(store.all('SELECT run,state FROM goal_attempts ORDER BY ordinal').map(row => [row.run, row.state]),
        [['R1', 'CONTINUED'], ['R2', 'RUNNING']]);
    assert.equal(state().state, 'ACTIVE');
    assert.equal(JSON.parse(state().data).expectedDirection, 2);
});

test('a queued PR diagnosis with changed payload cannot hold goal admission open', t => {
    const { store, goals, state } = queuedMergeGoal(t);
    store.run("UPDATE conversation_inputs SET text='changed result' WHERE id='I2'");
    goals.observeDependencies();
    assert.equal(state().state, 'BLOCKED');
});

function interruptedMergeDelivery(store) {
    const input = store.one("SELECT text FROM conversation_inputs WHERE id='I2'");
    const attempt = { kind: 'ordinary-conversation', conversation: 'C', initialInputId: 'I2', raw: input.text,
        outcome: 'interrupted', cleanup: 'not-allocated', admission: 'never-admitted', capacityId: 'CAP' };
    store.run("INSERT INTO runs VALUES ('R2','W',1,2,'SETTLED','/staging-2','released',?)", JSON.stringify(attempt));
    store.run("INSERT INTO capacity_leases VALUES ('CAP','W','R2',1,1,'CANCELLED','{\"admitted\":false}')");
    store.run("UPDATE conversation_inputs SET data=json_set(data,'$.interruptedRun','R2') WHERE id='I2'");
    store.run("UPDATE conversation_state SET data=json_set(data,'$.explicitContinuation.newRunId','R2') WHERE conversation='C'");
}

test('retained PR refusal alone cannot authorize redelivery of an unrelated completed result', t => {
    const { store } = queuedMergeGoal(t, true);
    interruptedMergeDelivery(store);
    assert.equal(queuedWaitContinuation(store, 'C', 'I2'), undefined);
});

test('a refunded diagnostic attempt remains retryable only with its exact never-admitted settlement', t => {
    const { store } = queuedMergeGoal(t);
    interruptedMergeDelivery(store);
    assert.equal(queuedWaitContinuation(store, 'C', 'I2')?.hasMergeDiagnostics, true);
    store.run("UPDATE capacity_leases SET data=json_set(data,'$.admitted',json('true')) WHERE id='CAP'");
    assert.equal(queuedWaitContinuation(store, 'C', 'I2'), undefined);
});

test('startup requires an explicit goal resume and reuses the queued PR diagnosis', async t => {
    const { store, state, reserve, host } = queuedMergeGoal(t);
    const reopened = new Goals({ ...host, run: async ({ initialInputId }) => {
        assert.equal(initialInputId, 'I2');
        reserve(reopened);
    } });
    reopened.recoverInterrupted();
    assert.equal(state().state, 'INTERRUPTED');
    assert.throws(() => reserve(reopened), /Original goal dependency continuation is no longer authorized/);
    reopened.start({ goalId: 'G', expectedRevision: state().revision, model: { provider: 'fixture', modelId: 'fixture' } });
    await reopened.drain('G');
    const attempt = store.one("SELECT revision,state FROM goal_attempts WHERE run='R2'");
    assert.equal(attempt.revision, 2);
    assert.equal(attempt.state, 'RUNNING');
    assert.equal(state().state, 'ACTIVE');
});

for (const cancel of [false, true]) {
    test(`queued PR diagnosis cannot start a plain turn after goal ${cancel ? 'cancellation' : 'pause'}`, async t => {
        const { store, goals, state, reserve } = queuedMergeGoal(t);
        await goals.stop({ goalId: 'G', expectedRevision: state().revision, reason: 'Owner stopped the goal', cancel });
        assert.throws(reserve, /Original goal dependency continuation is no longer authorized/);
        assert.equal(store.one("SELECT id FROM runs WHERE id='R2'"), undefined);
        assert.equal(store.one("SELECT state FROM conversation_inputs WHERE id='I2'").state, cancel ? 'CANCELLED' : 'QUEUED');
        assert.equal(store.one("SELECT state FROM goal_attempts WHERE run='R1'").state, 'WAITING');
        assert.equal(store.one("SELECT state FROM conversation_assignments WHERE id='TASK'").state, 'UNAVAILABLE');
        assert.equal(state().state, cancel ? 'CANCELLED' : 'PAUSED');
    });
}

test('cancelling with an unreadable queued author attempt preserves the exact input and closes admission', async t => {
    const { store, goals, state, reserve } = queuedMergeGoal(t);
    const attempt = store.one("SELECT * FROM goal_attempts WHERE id='FIRST'");
    const input = store.one("SELECT * FROM conversation_inputs WHERE id='I2'");
    const accounting = () => ['runs', 'budgets', 'capacity_leases', 'conversation_dependencies'].map(
        table => store.all(`SELECT * FROM ${table} ORDER BY rowid`));
    const before = accounting();
    store.run("UPDATE goal_attempts SET data='{' WHERE id='FIRST'");

    const stopped = await goals.stop({
        goalId: 'G', expectedRevision: state().revision, reason: 'Stop without withdrawing unproved input', cancel: true
    });
    assert.equal(stopped.state, 'CANCELLED');
    assert.equal(stopped.revision, 2);
    assert.equal(stopped.startedAttempts, 1);
    assert.match(stopped.historyUnavailable.reason, /attempt FIRST is unreadable/);
    assert.deepEqual(store.one("SELECT * FROM conversation_inputs WHERE id='I2'"), input);
    assert.equal(store.one("SELECT data FROM goal_attempts WHERE id='FIRST'").data, '{');
    assert.throws(reserve, /Original goal dependency continuation is no longer authorized/);

    store.run("UPDATE goal_attempts SET data=? WHERE id='FIRST'", attempt.data);
    const restored = goals.inspect('G');
    assert.equal(restored.state, 'CANCELLED');
    assert.equal(restored.attempts[0].attemptId, attempt.id);
    assert.throws(reserve, /Original goal dependency continuation is no longer authorized/);
    assert.deepEqual(store.one("SELECT * FROM conversation_inputs WHERE id='I2'"), input);
    assert.deepEqual(accounting(), before);
});
