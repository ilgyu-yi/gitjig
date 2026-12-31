import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { world } from './integration-lineage-renewal-worker.mjs';
import { isolatedCases } from '../helpers/isolated-cases.mjs';

const { test, suite } = isolatedCases();

// Uses the real SDK and original admission transaction. The fixture's older
// ordinary work belongs to a different conversation and supplies no goal authority.
const definition = {
    endpoint: 'response',
    objective: 'Preserve the accepted original goal',
    criteria: ['Explicit owner entry retains its finite target authority']
};

function fresh(f, acceptedDefinition = definition, cid = f.c.createConversation().conversationId) {
    f.setModelConversation(cid);
    let calls = 0;
    f.setAction(() => ++calls === 1 ? {
        tool: {
            name: 'goal_progress',
            arguments: {
                disposition: 'need-owner',
                plan: 'Retain original entry',
                nextAction: 'Await the owner',
                reason: 'Bounded fixture stopping point',
                resultIds: []
            }
        }
    } : { text: 'Original owner input retained' });
    return f.c.createGoal({ endpoint: 'response', conversationId: cid, ...acceptedDefinition, turnLimit: 4 });
}

const pending = (f, g) => f.c.pendingGoalInput(g.goalId);
const row = (f, g) => f.s.one('SELECT * FROM goals WHERE id=?', g.goalId);
const input = (f, id) => f.s.one('SELECT * FROM conversation_inputs WHERE id=?', id);

test('fresh goal creation is pure and actual owner admission captures the original finite profile', async t => {
    const f = await world(t), g = fresh(f), before = f.calls();
    assert.equal(pending(f, g).length, 0);
    assert.equal(g.startedAttempts, 0);
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    const queued = pending(f, g);
    assert.equal(queued.length, 1);
    const original = input(f, queued[0].inputId), source = f.s.one('SELECT * FROM sources WHERE id=?', original.source);
    assert.equal(JSON.parse(source.origin).kind, 'owner-conversation-input');
    assert.deepEqual(JSON.parse(source.raw), { goalId: g.goalId, goalRevision: g.revision, uid: process.getuid?.(), ...definition });
    assert.equal(f.calls(), before, 'queue/start does not synchronously dispatch a model');
    const done = await f.c.waitGoal(g.goalId);
    assert.equal(done.state, 'WAITING_INPUT', done.reason);
    assert.equal(done.startedAttempts, 1);
    const view = f.c.inspectConversation(g.conversationId);
    const work = f.s.one('SELECT * FROM works WHERE id=?', view.workId);
    const activation = JSON.parse(work.data).ownerRootActivation;
    assert.equal(view.label, definition.objective);
    assert.equal(f.c.listConversations().find(item => item.conversationId === g.conversationId).label, definition.objective);
    assert.equal(activation.state, 'COMPLETE');
    assert.equal(activation.fingerprint, JSON.parse(original.data).ownerGoalStart.activation.fingerprint);
    const grants = f.s.all('SELECT * FROM effect_delegations WHERE root=?', view.workId);
    assert.equal(grants.length, 1);
    assert.equal(grants[0].target, f.target);
    assert.equal(JSON.parse(grants[0].data).operationLimit, 3);
    assert.equal(f.s.one('SELECT COUNT(*) n FROM effect_operations').n, 0);
    const paused = await f.c.pauseGoal({ goalId: g.goalId, expectedRevision: done.revision, reason: 'Close the original attempt before editing' });
    f.c.reviseGoal({
        endpoint: 'response',
        goalId: g.goalId,
        expectedRevision: paused.revision,
        objective: 'New goal objective',
        criteria: ['New criterion'],
        reason: 'Owner updates the definition'
    });
    assert.equal(f.c.inspectConversation(g.conversationId).label, definition.objective);
    f.c.setConversationName({ conversationId: g.conversationId, expectedGeneration: view.generation, name: 'Explicit owner title' });
    assert.equal(f.c.inspectConversation(g.conversationId).label, 'Explicit owner title');
    const ordinary = f.c.createConversation(), json = '{"objective":"Ordinary input is literal JSON"}';
    await f.c.queueConversationInput({ conversationId: ordinary.conversationId, expectedGeneration: 0, text: json, mode: 'idle' });
    assert.equal(f.c.inspectConversation(ordinary.conversationId).label, json);
    f.pass();
});

test('an explicit owner input retains its original work allowance recovery until goal resume', async t => {
    const f = await world(t);
    const goal = f.c.createGoal({ endpoint: 'response', conversationId: f.cid, ...definition, turnLimit: 2 });
    const queued = await f.c.queueConversationInput({
        conversationId: f.cid,
        expectedGeneration: f.c.inspectConversation(f.cid).generation, text: 'Use the retained result', mode: 'idle'
    });
    const originalInput = () => f.c.inspectConversationInputs(f.cid).find(row => row.inputId === queued.inputId);
    f.s.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'", f.wid);
    assert.equal(originalInput().exhaustedGoalWorkId, undefined);
    const before = f.calls();
    f.c.startGoal({ goalId: goal.goalId, expectedRevision: goal.revision, reconcileInputId: queued.inputId, model: f.model });
    const blocked = await f.c.waitGoal(goal.goalId);
    assert.equal(blocked.state, 'BLOCKED');
    assert.match(blocked.reason, /allowance exhausted/);
    assert.equal(blocked.startedAttempts, 0);
    assert.equal(f.calls(), before);
    assert.equal(originalInput().exhaustedGoalWorkId, f.wid);
    const revised = f.c.reviseGoal({
        goalId: goal.goalId, expectedRevision: blocked.revision, endpoint: 'response',
        objective: 'Recheck the original retained result', criteria: blocked.criteria, reason: 'Correct the objective before recovery'
    });
    assert.equal(revised.pendingInputId, queued.inputId);
    assert.equal(originalInput().exhaustedGoalWorkId, f.wid);
    assert.equal(originalInput().retryEligible, false);
    assert.equal(originalInput().withdrawEligible, false);
    const { eventId } = JSON.parse(row(f, goal).data).ownerContinuation;
    const originalEvent = f.s.one('SELECT data FROM goal_events WHERE id=?', eventId);
    f.s.run("UPDATE goal_events SET data=json_set(data,'$.inputId','other-input') WHERE id=?", eventId);
    assert.equal(originalInput().exhaustedGoalWorkId, undefined);
    f.s.run('UPDATE goal_events SET data=? WHERE id=?', originalEvent.data, eventId);

    f.c.extendWorkAllowance({
        expected: f.c.inspectWorkAllowance(f.wid), kind: 'execution', additional: 2,
        reason: 'Allow the original goal request to continue'
    });
    assert.equal(originalInput().exhaustedGoalWorkId, undefined);
    assert.equal(originalInput().queuedGoalContinuation, true);
    assert.equal(f.calls(), before);
    let streams = 0;
    f.setAction(() => ++streams === 1 ? {
        tool: {
            name: 'goal_progress', arguments: {
                disposition: 'need-owner',
                plan: 'Inspect the retained result', nextAction: 'Await an owner decision', reason: 'Fixture', resultIds: []
            }
        }
    }
        : { text: 'Original owner input retained' });
    f.c.startGoal({ goalId: goal.goalId, expectedRevision: revised.revision, reconcileInputId: queued.inputId, model: f.model });
    const continued = await f.c.waitGoal(goal.goalId);
    assert.equal(continued.state, 'WAITING_INPUT', continued.reason);
    assert.equal(continued.startedAttempts, 1);
    assert.equal(input(f, queued.inputId).state, 'CONSUMED');
    assert.equal(input(f, queued.inputId).work, f.wid);
    f.pass();
});

test('failure inside first owner start rolls back input/source/direction and goal state atomically', async t => {
    const f = await world(t);
    const g = fresh(f);
    const originalRun = f.s.run.bind(f.s);
    const before = row(f, g);
    const view = f.c.inspectConversation(g.conversationId);
    const sources = f.s.one('SELECT COUNT(*) n FROM sources').n;
    const calls = f.calls();
    const notifications = [];
    const offGoal = f.c.goalCore.subscribe(() => notifications.push({ kind: 'goal', inTransaction: f.s.db.isTransaction }));
    const offInteraction = f.c.subscribeInteraction(event => {
        if (event.conversationId === g.conversationId) notifications.push({ kind: event.type, inTransaction: f.s.db.isTransaction });
    });
    f.s.run = (sql, ...args) => {
        if (sql.startsWith('INSERT INTO goal_events') && args[2] === 'owner-resume') throw Error('Injected goal start commit fault');
        return originalRun(sql, ...args);
    };
    try {
        assert.throws(() => f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model }), /Injected goal start/);
    } finally { f.s.run = originalRun; }
    assert.deepEqual(notifications, [], 'Failed owner start cannot publish rolled-back state');
    assert.deepEqual(row(f, g), before);
    assert.equal(pending(f, g).length, 0);
    assert.equal(f.s.one('SELECT COUNT(*) n FROM sources').n, sources);
    assert.equal(f.c.inspectConversation(g.conversationId).directionRevision, view.directionRevision);
    assert.equal(f.calls(), calls);
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    assert.ok(notifications.length);
    assert.ok(notifications.every(event => event.inTransaction === false), 'Committed start notifications occur outside the transaction');
    offGoal();
    offInteraction();
    const done = await f.c.waitGoal(g.goalId);
    assert.equal(done.state, 'WAITING_INPUT', done.reason);
    assert.equal(done.startedAttempts, 1);
    f.pass();
});

test('project selection alone preserves first Start and its exact pre-admission withdrawal', async t => {
    const f = await world(t), { c, s } = f;
    const sourceRoot = path.join(f.root, 'second-project');
    await fs.mkdir(sourceRoot);
    await c.registerProject({ id: 'Q', sourceRoot });
    const grants = () => s.one('SELECT COUNT(*) n FROM effect_delegations').n;
    const before = grants(), calls = f.calls();
    for (const initial of [null, 'P']) {
        const { conversationId } = c.createConversation(initial ? { projectId: initial } : {});
        const selections = initial ? ['Q', 'P'] : ['P'];
        for (const [expectedGeneration, projectId] of selections.entries())
            await c.changeConversationProject({ conversationId, expectedGeneration, projectId });
        const g = fresh(f, definition, conversationId);
        assert.equal(pending(f, g).length, 0);
        c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
        const queued = pending(f, g);
        assert.equal(queued.length, 1);
        const original = input(f, queued[0].inputId);
        assert.equal(original.generation, selections.length);
        const receipt = JSON.parse(original.data).ownerGoalStart;
        assert.equal(receipt.activation.state, 'PENDING');
        assert.equal(receipt.activation.profile.integrations[0].targetId, f.target);
        const source = s.one('SELECT * FROM sources WHERE id=?', original.source);
        assert.equal(JSON.parse(source.origin).kind, 'owner-conversation-input');
        assert.deepEqual(JSON.parse(source.raw), { goalId: g.goalId, goalRevision: g.revision, uid: process.getuid?.(), ...definition });
        const stopped = await c.waitGoal(g.goalId);
        assert.equal(stopped.startedAttempts, 0);
        assert.match(stopped.reason, /runtime profile required/);
        assert.equal(c.inspectConversation(conversationId).workId, null);
        const revise = () => c.reviseGoal({ goalId: g.goalId, expectedRevision: stopped.revision,
            ...definition, objective: 'Revised owner request', reason: 'Revise before admission' });
        if (initial) {
            const first = s.one("SELECT * FROM sources WHERE conversation=? AND json_extract(origin,'$.kind')='owner-scope-transition' ORDER BY rowid LIMIT 1",
                conversationId);
            for (const change of [{ priorWorkId: f.wid }, { fromGeneration: 1 }, { projectId: 'P' }]) {
                s.run('UPDATE sources SET raw=? WHERE id=?', JSON.stringify({ ...JSON.parse(first.raw), ...change }), first.id);
                assert.throws(revise, /Reconcile the original/);
                assert.deepEqual(input(f, original.id), original);
            }
            s.run('UPDATE sources SET raw=? WHERE id=?', first.raw, first.id);
        }
        revise();
        const saved = input(f, original.id);
        assert.equal(saved.state, 'CONFLICTED');
        assert.deepEqual(JSON.parse(saved.data).ownerGoalStart, receipt);
        assert.deepEqual(s.one('SELECT * FROM sources WHERE id=?', original.source), source);
        assert.equal(grants(), before);
        assert.equal(f.calls(), calls);
    }
    f.pass();
});

test('failed activation pins the original input/profile and explicit retry cannot substitute changed startup authority', async t => {
    const f = await world(t);
    const g = fresh(f);
    const activate = f.c.effects.activateOwnerRoot.bind(f.c.effects);
    const profile = f.c.effects.ownerRootProfile.bind(f.c.effects);
    const calls = f.calls();
    f.c.effects.activateOwnerRoot = () => { throw Error('Injected first activation fault'); };
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    let done = await f.c.waitGoal(g.goalId);
    assert.equal(done.startedAttempts, 0);
    const original = input(f, pending(f, g)[0].inputId), saved = JSON.parse(original.data).ownerGoalStart;
    assert.equal(f.c.inspectConversation(g.conversationId).workId, null);
    assert.equal(f.calls(), calls);
    f.c.effects.activateOwnerRoot = activate;
    f.c.effects.ownerRootProfile = () => ({ ...profile(), integrations: [] });
    assert.throws(() => f.c.startGoal({ goalId: g.goalId, expectedRevision: done.revision, model: f.model }), /Explicit --input/);
    f.c.startGoal({ goalId: g.goalId, expectedRevision: done.revision, reconcileInputId: original.id, model: f.model });
    done = await f.c.waitGoal(g.goalId);
    assert.equal(done.startedAttempts, 0);
    assert.match(done.reason, /differs from the original captured profile/);
    assert.equal(f.c.inspectConversation(g.conversationId).workId, null);
    assert.equal(f.calls(), calls);
    assert.deepEqual(input(f, original.id), original);
    f.c.effects.ownerRootProfile = profile;
    f.c.startGoal({ goalId: g.goalId, expectedRevision: done.revision, reconcileInputId: original.id, model: f.model });
    done = await f.c.waitGoal(g.goalId);
    assert.equal(done.state, 'WAITING_INPUT', done.reason);
    assert.equal(done.startedAttempts, 1);
    assert.equal(f.s.one('SELECT COUNT(*) n FROM conversation_inputs WHERE conversation=?', g.conversationId).n, 1);
    assert.equal(JSON.parse(input(f, original.id).data).ownerGoalStart.activation.fingerprint, saved.activation.fingerprint);
    f.pass();
});

for (const action of ['pause', 'revise', 'cancel']) test(`explicit ${action} before first admission preserves or withdraws only the original owner goal input`, async t => {
    const f = await world(t), g = fresh(f), before = f.calls();
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    const active = f.c.inspectGoal(g.goalId);
    const original = input(f, pending(f, g)[0].inputId);
    const source = f.s.one('SELECT * FROM sources WHERE id=?', original.source);
    if (action === 'revise') f.c.reviseGoal({
        endpoint: 'response',
        goalId: g.goalId,
        expectedRevision: active.revision,
        objective: 'Revised accepted goal',
        criteria: ['New explicit criterion'],
        reason: 'Owner changes the accepted definition'
    });
    else await f.c.pauseGoal({
        goalId: g.goalId,
        expectedRevision: active.revision,
        reason: 'Owner decides before first admission',
        cancel: action === 'cancel'
    });
    await f.c.waitGoal(g.goalId);
    const stopped = f.c.inspectGoal(g.goalId);
    assert.equal(stopped.startedAttempts, 0);
    assert.equal(f.calls(), before);
    assert.equal(f.c.inspectConversation(g.conversationId).workId, null);
    assert.deepEqual(f.s.one('SELECT * FROM sources WHERE id=?', original.source), source);
    if (action === 'pause') {
        assert.deepEqual(input(f, original.id), original);
        f.c.startGoal({ goalId: g.goalId, expectedRevision: stopped.revision, reconcileInputId: original.id, model: f.model });
        assert.equal((await f.c.waitGoal(g.goalId)).startedAttempts, 1);
    } else {
        const withdrawn = input(f, original.id);
        assert.equal(withdrawn.state, 'CONFLICTED');
        assert.deepEqual(JSON.parse(withdrawn.data).ownerGoalStart, JSON.parse(original.data).ownerGoalStart);
        assert.equal(pending(f, g).length, 0);
        if (action === 'revise') {
            f.c.startGoal({ goalId: g.goalId, expectedRevision: stopped.revision, model: f.model });
            const next = input(f, pending(f, g)[0].inputId);
            assert.notEqual(next.id, original.id);
            assert.equal(JSON.parse(f.s.one('SELECT raw FROM sources WHERE id=?', next.source).raw).objective, 'Revised accepted goal');
            assert.equal((await f.c.waitGoal(g.goalId)).startedAttempts, 1);
        }
    }
    f.pass();
});

for (const changed of ['missing receipt', 'foreign input receipt', 'raw definition']) test(`captured first goal holds ${changed} without falling back to a new grant profile`, async t => {
    const f = await world(t);
    const g = fresh(f);
    const activate = f.c.effects.activateOwnerRoot.bind(f.c.effects);
    const profile = f.c.effects.ownerRootProfile.bind(f.c.effects);
    const calls = f.calls();
    f.c.effects.activateOwnerRoot = () => { throw Error('Original admission fault'); };
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    const done = await f.c.waitGoal(g.goalId), original = input(f, pending(f, g)[0].inputId), data = JSON.parse(original.data);
    f.c.effects.activateOwnerRoot = activate;
    f.c.effects.ownerRootProfile = () => ({ ...profile(), integrations: [] });
    if (changed === 'missing receipt') f.s.run("UPDATE conversation_inputs SET data='{}' WHERE id=?", original.id);
    else if (changed === 'foreign input receipt') {
        data.ownerGoalStart.inputId = f.cid;
        f.s.run('UPDATE conversation_inputs SET data=? WHERE id=?', JSON.stringify(data), original.id);
    }
    else f.s.run("UPDATE sources SET raw=raw||' changed' WHERE id=?", original.source);
    assert.equal(f.c.inspectConversation(g.conversationId).label, original.text.slice(0, 80));
    const before = JSON.stringify(f.s.all('SELECT * FROM effect_delegations ORDER BY rowid'));
    assert.throws(() => f.c.startGoal({ goalId: g.goalId, expectedRevision: done.revision, reconcileInputId: original.id, model: f.model }), /receipt is missing|correspondence changed|definition or captured start decision changed/);
    assert.equal(f.c.inspectGoal(g.goalId).startedAttempts, 0);
    assert.equal(f.calls(), calls);
    assert.equal(f.c.inspectConversation(g.conversationId).workId, null);
    assert.equal(JSON.stringify(f.s.all('SELECT * FROM effect_delegations ORDER BY rowid')), before);
    f.pass();
});

for (const action of ['revise', 'cancel']) test(`failed ${action} withdrawal publishes no uncommitted state`, async t => {
    const f = await world(t), g = fresh(f), activate = f.c.effects.activateOwnerRoot.bind(f.c.effects);
    f.c.effects.activateOwnerRoot = () => { throw Error('Original admission fault'); };
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    let done = await f.c.waitGoal(g.goalId);
    f.c.effects.activateOwnerRoot = activate;
    const before = row(f, g), original = input(f, pending(f, g)[0].inputId), run = f.s.run.bind(f.s);
    let notifications = 0;
    const unsubscribe = f.c.goalCore.subscribe(() => notifications++);
    f.s.run = (sql, ...args) => {
        if (sql.startsWith('INSERT INTO goal_events') && args[2] === (action === 'revise' ? 'owner-definition' : 'owner-stop')) throw Error('Injected final owner event fault');
        return run(sql, ...args);
    };
    try {
        if (action === 'revise') assert.throws(() => f.c.reviseGoal({
            endpoint: 'response',
            goalId: g.goalId,
            expectedRevision: done.revision,
            objective: 'New definition',
            criteria: ['New criteria'],
            reason: 'Owner revises'
        }), /Injected final/); else await assert.rejects(f.c.pauseGoal({ goalId: g.goalId, expectedRevision: done.revision, reason: 'Owner cancels', cancel: true }), /Injected final/);
    } finally {
        f.s.run = run;
        unsubscribe();
    }
    assert.equal(notifications, 0);
    assert.deepEqual(row(f, g), before);
    assert.deepEqual(input(f, original.id), original);
    f.pass();
});

for (const trigger of ['at notification', 'before dispatch']) test('replacing the first start ' + trigger +
    ' dispatches only the newly authorized revision', async t => {
    const f = await world(t), g = fresh(f), before = f.calls(), { goalId } = g;
    let replacement;
    const replace = () => {
        const active = f.c.inspectGoal(goalId);
        const revised = f.c.reviseGoal({ ...definition, goalId, expectedRevision: active.revision,
            objective: 'Use the revised request', reason: 'Owner corrected the task before admission' });
        replacement = f.c.startGoal({ goalId, expectedRevision: revised.revision, model: f.model });
    };
    const off = f.c.subscribeGoals(() => {
        off();
        if (trigger === 'at notification') replace();
    });
    f.c.startGoal({ goalId, expectedRevision: g.revision, model: f.model });
    if (trigger === 'before dispatch') replace();
    assert.ok(replacement);
    const done = await f.c.waitGoal(goalId);
    assert.equal(done.state, 'WAITING_INPUT', done.reason);
    assert.equal(done.revision, replacement.revision);
    assert.equal(done.objective, 'Use the revised request');
    assert.equal(done.startedAttempts, 1);
    assert.equal(done.attempts.length, 1);
    assert.equal(f.calls(), before + 2);
    f.pass();
});

test('throwing goal presentation observer cannot suppress a committed first start', async t => {
    const f = await world(t), g = fresh(f), unsubscribe = f.c.goalCore.subscribe(() => { throw Error('Presentation only'); });
    try {
        f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
        const done = await f.c.waitGoal(g.goalId);
        assert.equal(done.state, 'WAITING_INPUT', done.reason);
        assert.equal(done.startedAttempts, 1);
    } finally { unsubscribe(); }
    f.pass();
});

test('ordinary captured context larger than the goal receipt bound retains its original reader admission', async t => {
    const f = await world(t);
    fresh(f);
    const source = f.c.listProjects().find(project => project.projectId === 'P' || project.id === 'P').sourceRoot;
    const name = 'context-' + 'x'.repeat(160) + '.txt';
    await fs.writeFile(path.join(source, name), 'Captured file');
    const cid = f.c.createConversation({ projectId: 'P' }).conversationId, text = Array(512).fill('@' + name).join(' ');
    const receipt = await f.c.queueConversationInputWithContext({ conversationId: cid, expectedGeneration: 0, text, mode: 'idle' });
    const original = input(f, receipt.inputId);
    assert.ok(Buffer.byteLength(original.data) > 65536);
    assert.equal(f.c.goalCore.ownerRootProfileForInput(receipt.inputId), undefined);
    assert.deepEqual(input(f, receipt.inputId), original);
    f.pass();
});

test('largest accepted escaped owner definition remains usable without widening the goal receipt bound', async t => {
    const f = await world(t);
    const accepted = { objective: '"'.repeat(8192), criteria: Array(16).fill('"'.repeat(2048)) };
    const g = fresh(f, accepted);
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    const original = input(f, pending(f, g)[0].inputId);
    const source = f.s.one('SELECT raw FROM sources WHERE id=?', original.source);
    assert.ok(Buffer.byteLength(source.raw) > 65536);
    assert.ok(Buffer.byteLength(original.data) <= 65536);
    assert.deepEqual(JSON.parse(source.raw).criteria, accepted.criteria);
    const done = await f.c.waitGoal(g.goalId);
    assert.equal(done.state, 'WAITING_INPUT', done.reason);
    assert.equal(done.startedAttempts, 1);
    f.pass();
});

test('endpoint-only owner revision retains the withdrawn canonical start and pending findings without admitting work', async t => {
    const f = await world(t);
    const g = fresh(f);
    const finding = {
        id: 'retained-endpoint-finding',
        attemptId: 'original-attempt',
        criterion: 0,
        description: 'Original unresolved defect',
        state: 'pending'
    };
    f.s.run("UPDATE goals SET data=json_set(data,'$.findings',json(?)) WHERE id=?", JSON.stringify([finding]), g.goalId);
    const calls = f.calls();
    f.c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: f.model });
    const active = f.c.inspectGoal(g.goalId);
    const original = input(f, pending(f, g)[0].inputId);
    const source = f.s.one('SELECT * FROM sources WHERE id=?', original.source);
    const revised = f.c.reviseGoal({
        goalId: g.goalId,
        expectedRevision: active.revision,
        objective: active.objective,
        criteria: active.criteria,
        endpoint: 'review-ready-change',
        reason: 'Owner selects the required development endpoint'
    });
    assert.equal(revised.endpoint, 'review-ready-change');
    assert.deepEqual(revised.findings, [finding]);
    assert.equal(revised.startedAttempts, 0);
    assert.equal(revised.turnLimit, active.turnLimit);
    assert.equal(revised.pendingInputId, null);
    assert.equal(f.calls(), calls, 'Definition selection does not dispatch work');
    assert.equal(f.s.one('SELECT COUNT(*) n FROM goal_attempts WHERE goal=?', g.goalId).n, 0);
    assert.deepEqual(f.s.one('SELECT * FROM sources WHERE id=?', source.id), source, 'Original canonical request source remains exact');
    const retained = input(f, original.id);
    assert.equal(retained.text, original.text);
    assert.equal(retained.source, original.source);
    assert.equal(retained.state, 'CONFLICTED');
    assert.equal(JSON.parse(retained.data).ownerGoalWithdrawal.action, 'revise');
    assert.equal(JSON.parse(retained.data).ownerGoalWithdrawal.goalId, g.goalId);
    await f.c.goalCore.drain(g.goalId);
    assert.equal(f.c.inspectGoal(g.goalId).state, 'READY');
    f.pass();
});

export const run = suite(import.meta.filename, 'GITJIG_GOAL_OWNER_CASE');
