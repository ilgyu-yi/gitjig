import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {nodePreloads} from '../helpers/node-preloads.mjs';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {reviewConversationInputs} from '../../dist/ui/input-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
import {retainedAssignmentMatches} from '../../dist/controller/assignment-recovery-history.js';
import {interruptedRoleBeforeInput} from '../../dist/controller/assignment-interruption.js';
import {scripted} from './effect-fixture.mjs';

async function interrupted(t, cut, { damage, parent = 'waiting', live = '' } = {}) {
    const root = await temporaryDirectory('initial-capture'), home = path.join(root, 'home');
    const child = fileURLToPath(new URL('./initial-capture-child.mjs', import.meta.url));
    let controller;
    t.after(async () => {
        await controller?.close();
        if (t.passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained interrupted capture ' + root);
    });
    for (const step of ['queued-reentry', 'consumed-reentry'].includes(cut) ? ['before-role-input', cut] : [cut]) {
        const run = spawnSync(process.execPath, [...nodePreloads(), child, root, step, parent, live], {encoding: 'utf8', timeout: 20000});
        assert.ifError(run.error);
        if (step.startsWith('published')) assert.equal(run.status, 0, run.stderr);
        else assert.equal(run.signal, 'SIGKILL', run.stderr);
    }
    if (damage) {
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'));
        try { damage(db); } finally { db.close(); }
    }
    const reopen = async () => {
        await controller?.close();
        controller = await openController({installationHome: home, interactionDelegation: {projectIds: ['P'], maxAssignments: 1},
            runtimeProfile: {dockerBinary: '/usr/bin/false', dockerContext: 'unused', image: 'sha256:' + '0'.repeat(64)}});
        return controller;
    };
    return {c: await reopen(), reopen, home};
}

for (const cut of ['owner', 'cancelled']) test(`an interrupted managed baseline keeps its charge and resumes once from the original conversation (${cut})`, async t => {
    const {c, reopen} = await interrupted(t, cut);
    const work = c.store.one('SELECT id,data FROM works'), conversationId = JSON.parse(work.data).conversation;
    const initial = c.inspectChange(work.id);
    assert.equal(initial.state, cut === 'cancelled' ? 'CANCELLED' : 'INTERRUPTED');
    assert.equal(initial.baseVersion, null);
    assert.deepEqual({...initial.execution}, {limit: 2, consumed: 1, reserved: 0});
    assert.equal(c.inspectWork(work.id).runs[0].phase, 'INTERRUPTED');
    const next = await reopen();
    assert.equal(next.inspectWork(work.id).runs.length, 1);
    const resume = {workId: work.id, expectedEpoch: initial.epoch, conversationId,
        expectedGeneration: next.inspectConversation(conversationId).generation,
        expectedModelRevision: next.getConversationModelChoice(conversationId).revision,
        maximumSteps: 1, model: scripted()};
    if (cut === 'cancelled') {
        const original = next.inspectChange(work.id);
        assert.equal(original.state, 'CANCELLED');
        assert.equal(original.phase, 'BLOCKED');
        assert.equal(original.ownerActivation, 'pending');
        assert.equal(next.inspectChangeModelPrerequisites(work.id).stage, 'held');
        assert.match(original.blocked.join(), /did not save a baseline/);
        await assert.rejects(next.resumeConversationChange(resume), /resumeCancelled|resume-cancelled/);
        assert.deepEqual(next.inspectChange(work.id), original);
    }
    const captured = await next.resumeConversationChange({...resume, resumeCancelled: true});
    assert.equal(captured.workId, work.id);
    assert.equal(captured.ownerActivation, 'complete');
    assert.equal(next.store.one('SELECT phase FROM change_state WHERE work=?', work.id).phase, 'BASE_CAPTURED');
    assert.equal(captured.phase, 'BLOCKED');
    assert.match(captured.blocked.join(' '), /planning allowance is exhausted/);
    assert.match(captured.nextAction, /Extend shared execution allowance/);
    assert.deepEqual({...captured.execution}, {limit: 2, consumed: 2, reserved: 0});
    assert.equal(captured.launches.length, 0);
    const base = captured.versions.find(v => v.id === captured.baseVersion);
    assert.equal(await fs.readFile(path.join(base.artifact, 'file.txt'), 'utf8'), 'original project');
});

for (const cut of ['capturing', 'saved', 'admitted']) test('a real host loss leaves the parent an exact stopped task at ' + cut, async t => {
    const {c, home, reopen} = await interrupted(t, cut);
    const a = c.store.one('SELECT * FROM conversation_assignments'), data = JSON.parse(a.data);
    const parent = a.source_conversation, current = c.inspectChange(a.work);
    const input = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', data.inputId);
    assert.equal(a.state, 'UNAVAILABLE');
    assert.equal(data.resultId, undefined);
    assert.equal(current.execution.consumed, 1);
    assert.equal(current.execution.reserved, 0);
    assert.equal(!!current.baseVersion, cut !== 'capturing');
    assert.equal(c.inspectConversation(a.target).workId, a.work);
    assert.equal(input.state, cut === 'admitted' ? 'CONSUMED' : 'CONFLICTED');
    assert.equal(input.work, a.work);
    assert.deepEqual(c.inspectConversationInputs(a.target), []);
    const wait = c.inspectConversationWait(parent).targets[0];
    assert.equal(wait.state, 'UNAVAILABLE');
    assert.equal(wait.resultId, undefined);
    const stopped = c.inspectDelegatedWaitWork(parent, a.id);
    assert.equal(stopped.workId, a.work);
    assert.equal(stopped.cleanupUnconfirmed, false);
    assert.match(stopped.launchDiagnostic.text, /controller stopped/i);
    assert.equal(retainedAssignmentMatches(c.store, a.id, a.work, data.source, data.delegationRoot), true);
    const sibling = {...data.source, conversationId: 'another-coordinator', workId: 'another-task'};
    assert.equal(retainedAssignmentMatches(c.store, a.id, a.work, sibling, data.delegationRoot), false);
    const next = await reopen(), s = next.store;
    assert.deepEqual(s.one('SELECT * FROM conversation_assignments'), a);
    assert.equal(s.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
    assert.equal(next.inspectWork(a.work).runs.length, 1);
    if (cut !== 'capturing') return;
    const temp = process.env.TMPDIR;
    process.env.TMPDIR = path.join(home, 'artifacts');
    t.after(() => { if (temp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = temp; });
    const drive = next.changeCore.drive.bind(next.changeCore);
    t.mock.method(next.changeCore, 'drive', (options, directory) => drive({...options, maximumSteps: 1}, directory));
    async function followUp(conversationId) {
        let response, reentry;
        const model = scripted((context, turn) => {
            if (!turn) return {tool: {name: 'conversation_status', arguments: {conversationId: a.target}}};
            const result = context.messages.filter(message => message.role === 'toolResult').at(-1);
            if (turn === 1) {
                const status = JSON.parse(result.content.find(part => part.type === 'text').text);
                reentry = status.assignments.find(row => row.assignmentId === a.id)?.reentry;
                return {tool: {name: 'conversation_assign', arguments: {conversationId: a.target, projectId: 'P',
                    observedDirectionRevision: 0, operation: 'change', instructions: 'Continue the same task with the original request.'}}};
            }
            response = result;
            return {text: 'The original assignment was inspected.'};
        });
        const mode = data.modelBinding.mode;
        model.provider = mode.provider;
        model.modelId = mode.modelId;
        await next.queueConversationInput({conversationId, expectedGeneration: next.inspectConversation(conversationId).generation,
            text: 'Continue the original task.', mode: 'idle'});
        assert.equal((await next.runConversation({conversationId, model})).status, 'delivered');
        await next.ordinary.drain();
        return {response, reentry};
    }
    const other = await followUp(next.createConversation().conversationId);
    assert.equal(other.reentry, undefined);
    assert.equal(other.response.isError, true);
    assert.deepEqual(s.one('SELECT * FROM conversation_assignments'), a);
    assert.equal(next.inspectWork(a.work).runs.length, 1);
    const original = await followUp(parent);
    assert.equal(original.reentry.assignmentId, a.id);
    assert.equal(original.response.isError, false);
    const result = next.inspectChange(a.work);
    assert.equal(result.phase, 'BASE_CAPTURED');
    assert.equal(result.execution.consumed, 2);
    assert.deepEqual(s.one('SELECT * FROM conversation_inputs WHERE id=?', input.id), input);
    assert.equal(s.one("SELECT state FROM conversation_inputs WHERE work=? AND mode='reentry'", a.work).state, 'CONSUMED');
    assert.equal(s.one('SELECT count(*) n FROM conversation_assignments').n, 1);
});

for (const [cut, action, locale] of [['capturing', 'retry', 'en'], ['saved', 'withdraw', 'ko'], ['admitted', 'retry', 'ko']])
test(`recover an interrupted coordinator without losing its stopped task before WAIT (${cut})`, async t => {
    const { c, reopen } = await interrupted(t, cut, { parent: 'interrupted' });
    const assignment = c.store.one('SELECT * FROM conversation_assignments');
    const { id, work, source_conversation: parent } = assignment, actor = JSON.parse(assignment.data).source;
    assert.equal(assignment.state, 'UNAVAILABLE');
    assert.equal(c.inspectConversationWait(parent), undefined);
    const stop = c.inspectDelegatedWaitWork(parent, id);
    assert.equal(stop.workId, work);
    assert.equal(stop.cleanupUnconfirmed, false);
    assert.match(stop.launchDiagnostic.text, /controller stopped/i);
    const [current] = c.inspectConversationInputs(parent);
    assert.equal(current.inputId, actor.initialInputId);
    assert.equal(current.retryEligible, true);
    assert.equal(current.withdrawEligible, true);
    const next = await reopen(), s = next.store;
    assert.deepEqual(next.inspectConversationInputs(parent), [current]);
    const task = () => ({
        assignment: s.one('SELECT * FROM conversation_assignments'),
        dependency: s.one('SELECT * FROM conversation_dependencies'),
        runs: s.all('SELECT * FROM runs'), budgets: s.all('SELECT * FROM budgets'),
        results: s.all('SELECT * FROM conversation_results')
    });
    const original = task();
    assert.equal(original.dependency.state, 'PENDING');
    assert.deepEqual(original.results.map(result => result.conversation), [parent]);
    assert.equal(JSON.parse(original.assignment.data).resultId, undefined);
    assert.equal(next.inspectChange(work).execution.consumed, 1);
    const recover = () => next.recoverConversationInput({
        conversationId: parent, inputId: current.inputId, expectedContext: current.fingerprint, action
    });
    s.run("UPDATE conversation_dependencies SET data='{}'");
    assert.equal(next.inspectConversationInputs(parent)[0].eligible, false);
    assert.throws(recover, /not safe to recover/);
    s.run('UPDATE conversation_dependencies SET data=?', original.dependency.data);
    s.run("UPDATE runs SET phase='RUNNING' WHERE work=?", work);
    assert.equal(next.inspectConversationInputs(parent)[0].eligible, false);
    assert.throws(recover, /not safe to recover/);
    s.run('UPDATE runs SET phase=? WHERE work=?', original.runs.find(run => run.work === work).phase, work);
    const choose = uiText(locale, action === 'retry' ? 'input.recoveryRetry' : 'input.recoveryWithdraw');
    let retried = false;
    const outcome = await reviewConversationInputs({
        controller: next, isCurrent: target => target === parent, locale: () => locale, notice() {},
        async show(_title, text, primary) {
            assert.ok(text.includes('/work ' + work));
            assert.ok(text.includes(current.text));
            await primary.run();
        },
        async choose(_title, options) {
            assert.equal(options[0], uiText(locale, 'input.recoveryBackUnchanged'));
            assert.ok(options.includes(choose));
            return choose;
        },
        async retry(target, reviewed) {
            assert.equal(target, parent);
            assert.deepEqual(reviewed, current);
            recover();
            retried = true;
        }
    }, parent, { originalInput: current });
    assert.equal(outcome, action === 'retry' ? 'started' : 'completed');
    assert.equal(retried, action === 'retry');
    assert.deepEqual(task(), original);
    assert.equal(next.inspectDelegatedWaitWork(parent, id).workId, work);
    assert.equal(next.inspectConversationInputs(parent).length, action === 'retry' ? 1 : 0);
});

for (const [cut, count] of [['published-first', 1], ['published-reentry', 2], ['published-prior', 1]])
test(`an interrupted coordinator keeps the blocked result and exact obligations (${cut})`, async t => {
    const { c, reopen } = await interrupted(t, cut, { parent: 'interrupted' }), s = c.store;
    const task = s.one('SELECT * FROM conversation_assignments'), parent = task.source_conversation;
    const { reentries = [], source, resultId, result } = JSON.parse(task.data);
    assert.equal(result.phase, 'BLOCKED');
    assert.equal(reentries.length, cut === 'published-first' ? 0 : 1);
    const current = () => c.inspectConversationInputs(parent)[0];
    const reviewed = current();
    assert.equal(reviewed.inputId, (reentries[0]?.actor ?? source).initialInputId);
    assert.equal(reviewed.retryEligible, true);
    assert.deepEqual(reviewed.stoppedTaskIds, [task.work]);
    const retained = () => c.inspectRecordedDelegatedResults(parent).entries.find(entry => entry.resultId === resultId);
    assert.equal(retained().workId, task.work);
    const pending = () => s.all("SELECT * FROM conversation_dependencies WHERE state='PENDING' ORDER BY rowid");
    const edges = pending();
    assert.equal(edges.length, count);
    if (reentries.length) {
        const entry = reentries[0];
        assert.equal(entry.resultDependency, count === 2);
        const event = s.one('SELECT origin FROM sources WHERE id=?', entry.source);
        s.run("UPDATE sources SET origin=json_remove(origin,'$.resultDependency') WHERE id=?", entry.source);
        assert.equal(current().eligible, false);
        s.run('UPDATE sources SET origin=? WHERE id=?', event.origin, entry.source);
    }
    for (const edge of edges) {
        s.run("UPDATE conversation_dependencies SET data='{}' WHERE id=?", edge.id);
        assert.equal(current().eligible, false);
        s.run('UPDATE conversation_dependencies SET data=? WHERE id=?', edge.data, edge.id);
    }
    const publication = s.one('SELECT * FROM conversation_results WHERE id=?', resultId);
    s.run("UPDATE conversation_results SET data=json_set(data,'$.result.reviewReady',json('true')) WHERE id=?", resultId);
    assert.equal(current().eligible, false);
    s.run('UPDATE conversation_results SET data=? WHERE id=?', publication.data, resultId);
    assert.deepEqual(current(), reviewed);
    const follow = () => c.queueConversationInputWithContext({conversationId: parent,
        expectedGeneration: c.inspectConversation(parent).generation,
        mode: 'idle', text: 'Continue this same task after the project is fixed.'});
    const queued = cut === 'published-prior' ? undefined : await follow();
    if (queued) assert.equal(c.inspectConversationInputs(parent).find(x => x.inputId === queued.inputId).eligible, false);
    c.recoverConversationInput({conversationId: parent, inputId: reviewed.inputId, expectedContext: current().fingerprint, action: 'withdraw'});
    assert.equal(retained().workId, task.work);
    const next = queued ?? await follow();
    assert.equal(retained().workId, task.work);
    const selected = current();
    assert.equal(selected.inputId, next.inputId);
    assert.equal(selected.retryEligible, true);
    assert.equal(selected.withdrawEligible, true);
    assert.deepEqual(selected.stoppedTaskIds, [task.work]);
    const prior = s.one('SELECT data FROM conversation_inputs WHERE id=?', reviewed.inputId);
    s.run("UPDATE conversation_inputs SET data=json_remove(data,'$.ownerRecovery.reviewedContext') WHERE id=?", reviewed.inputId);
    assert.equal(current().eligible, false);
    s.run('UPDATE conversation_inputs SET data=? WHERE id=?', prior.data, reviewed.inputId);
    assert.deepEqual(pending(), edges);
    assert.deepEqual(s.one('SELECT * FROM conversation_assignments'), task);
    assert.deepEqual(s.one('SELECT * FROM conversation_results WHERE id=?', resultId), publication);
    const cold = await reopen();
    const [restored] = cold.inspectConversationInputs(parent);
    assert.deepEqual(restored, selected);
    cold.recoverConversationInput({conversationId: parent, inputId: next.inputId, expectedContext: restored.fingerprint,
        action: cut === 'published-first' ? 'withdraw' : 'retry'});
    assert.deepEqual(cold.store.all("SELECT * FROM conversation_dependencies WHERE state='PENDING' ORDER BY rowid"), edges);
    assert.deepEqual(cold.store.one('SELECT * FROM conversation_assignments'), task);
});

for (const live of ['steer', 'follow-up'])
test(`withdrawal preserves unsent ${live} messages and never replays consumed ones`, async t => {
    const consumed = live === 'steer';
    const {c, reopen} = await interrupted(t, consumed ? 'published-first' : 'admitted', {parent: 'interrupted', live});
    const task = c.store.one('SELECT * FROM conversation_assignments'), conversationId = task.source_conversation;
    const [first, second] = c.store.all('SELECT * FROM conversation_inputs WHERE conversation=? AND mode=? ORDER BY rowid', conversationId, live);
    assert.equal(first.state, consumed ? 'CONSUMED' : 'QUEUED');
    assert.equal(second.state, 'QUEUED');
    const cleared = consumed ? second : first;
    assert.deepEqual(JSON.parse(cleared.data).clearReceipt, live === 'steer' ? {steering: 1, followUp: 0} : {steering: 0, followUp: 1});
    const [prior, waiting] = c.inspectConversationInputs(conversationId);
    assert.equal(waiting.inputId, cleared.id);
    assert.equal(waiting.eligible, false);
    if (consumed) {
        // Reserve the original again and interrupt before native delivery.
        // Its sibling advances with the queue, retaining the original receipt.
        c.recoverConversationInput({conversationId, inputId: prior.inputId, expectedContext: prior.fingerprint, action: 'retry'});
        const attach = c.ordinary.h.goals.attach.bind(c.ordinary.h.goals);
        let stop;
        c.ordinary.h.goals.attach = (...args) => {
            attach(...args);
            stop = c.interruptConversation({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation});
        };
        const model = scripted(() => assert.fail('unexpected dispatch'));
        const response = await c.runConversation({conversationId, model, initialInputId: prior.inputId});
        await stop;
        assert.equal(response.status, 'interrupted');
        assert.equal(c.inspectConversation(conversationId).generation, second.generation + 1);
    }
    const [current] = c.inspectConversationInputs(conversationId);
    c.recoverConversationInput({conversationId, inputId: prior.inputId, expectedContext: current.fingerprint, action: 'withdraw'});
    const cold = await reopen(), inspect = () => cold.inspectConversationInputs(conversationId);
    const [selected] = inspect();
    assert.deepEqual(inspect().map(item => item.inputId), consumed ? [second.id] : [first.id, second.id]);
    assert.ok(inspect().every(item => item.retryEligible && item.withdrawEligible));
    cold.store.run("UPDATE conversation_inputs SET data=json_remove(data,'$.clearReceipt') WHERE id=?", cleared.id);
    assert.equal(inspect()[0].eligible, false);
    assert.throws(() => cold.recoverConversationInput({conversationId, inputId: cleared.id, expectedContext: selected.fingerprint, action: 'retry'}));
    cold.store.run('UPDATE conversation_inputs SET data=? WHERE id=?', cleared.data, cleared.id);
    cold.recoverConversationInput({conversationId, inputId: cleared.id, expectedContext: selected.fingerprint, action: 'retry'});
    const other = consumed ? first : second;
    assert.deepEqual(cold.store.one('SELECT * FROM conversation_inputs WHERE id=?', other.id), other);
    assert.deepEqual(cold.store.one('SELECT * FROM conversation_assignments'), task);
    assert.equal(cold.store.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
});

for (const cut of ['before-role-input', 'after-role-input'])
test(`startup distinguishes an interrupted reservation from a bound role (${cut})`, async t => {
    const {c, reopen} = await interrupted(t, cut, {parent: 'interrupted'});
    const unbound = cut === 'before-role-input';
    const a = c.store.one('SELECT * FROM conversation_assignments'), launch = c.store.one('SELECT * FROM role_launches');
    const run = c.store.one('SELECT * FROM runs WHERE id=?', launch.run);
    assert.equal(launch.status, 'INTERRUPTED');
    assert.equal(JSON.parse(launch.data).pendingRoleInput, undefined);
    assert.equal(JSON.parse(launch.data).cleanup, unbound ? 'not-allocated' : undefined);
    assert.equal(JSON.parse(run.data).cleanup, 'not-allocated');
    assert.equal(run.reservation, 'consumed');
    const next = await reopen(), s = next.store;
    const canReenter = () => interruptedRoleBeforeInput(s, a.id, a.work, 'UNAVAILABLE');
    const held = () => next.inspectConversationInputs(a.source_conversation)[0];
    assert.equal(canReenter(), unbound);
    assert.equal(held().eligible, unbound);
    assert.equal(next.inspectChange(a.work).execution.consumed, 2);
    assert.deepEqual(s.one('SELECT * FROM role_launches'), launch);
    assert.deepEqual(s.one('SELECT * FROM runs WHERE id=?', launch.run), run);
    if (!unbound) {
        assert.equal(s.one("SELECT state FROM conversation_inputs WHERE mode='initial'").state, 'INITIAL_RESERVED');
        return;
    }
    s.run("UPDATE runs SET data=json_set(data,'$.modelDispatchAttempted',json('true')) WHERE id=?", launch.run);
    assert.equal(canReenter(), false);
    assert.equal(held().eligible, false);
    s.run('UPDATE runs SET data=? WHERE id=?', run.data, launch.run);
    s.run("UPDATE role_launches SET data=json_remove(data,'$.stoppedBeforeRoleInput')");
    assert.equal(canReenter(), false);
    s.run('UPDATE role_launches SET data=?', launch.data);
    assert.equal(canReenter(), true);
    s.run("UPDATE obligations SET data=json_set(data,'$.state','resolved') WHERE id=?", 'interrupted-' + launch.id);
    assert.equal(canReenter(), false);
    assert.deepEqual(s.one('SELECT * FROM conversation_assignments'), a);
    assert.equal(s.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
});

test('a second loss after consuming the reentry preserves its delivery and the next owner message', async t => {
    const {c, reopen} = await interrupted(t, 'consumed-reentry', {parent: 'interrupted'});
    const task = c.store.one('SELECT * FROM conversation_assignments'), parent = task.source_conversation;
    const delivered = c.store.one("SELECT * FROM conversation_inputs WHERE mode='reentry'");
    assert.equal(delivered.state, 'CONSUMED');
    assert.equal(task.state, 'UNAVAILABLE');
    assert.equal(JSON.parse(task.data).recoveredInterruption.inputId, delivered.id);
    const queued = await c.queueConversationInputWithContext({conversationId: parent,
        expectedGeneration: c.inspectConversation(parent).generation, mode: 'idle', text: 'Continue the existing task.'});
    const cold = await reopen(), s = cold.store;
    assert.equal(interruptedRoleBeforeInput(s, task.id, task.work, 'UNAVAILABLE'), true);
    assert.equal(cold.inspectDelegatedWaitWork(parent, task.id).workId, task.work);
    const [held] = cold.inspectConversationInputs(parent);
    assert.equal(held.inputId, queued.inputId);
    assert.equal(held.retryEligible, true);
    assert.equal(held.withdrawEligible, true);
    assert.deepEqual(s.one("SELECT * FROM conversation_inputs WHERE mode='reentry'"), delivered);
    assert.deepEqual(s.one('SELECT * FROM conversation_assignments'), task);
    assert.equal(s.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
});

test('a second loss cannot retire a queued instruction whose dependency record changed', async t => {
    const {c, reopen} = await interrupted(t, 'queued-reentry', {parent: 'interrupted', damage(db) {
        const changed = db.prepare(`UPDATE sources SET origin=json_set(origin,'$.resultDependency',json('true'))
            WHERE json_extract(origin,'$.kind')='agent-governed-reentry' AND json_extract(origin,'$.resultDependency')=0`).run();
        assert.equal(changed.changes, 1);
    }});
    const task = c.store.one('SELECT * FROM conversation_assignments');
    assert.equal(task.state, 'QUEUED');
    const cold = await reopen(), s = cold.store;
    assert.deepEqual(s.one('SELECT * FROM conversation_assignments'), task);
    assert.equal(interruptedRoleBeforeInput(s, task.id, task.work, 'QUEUED'), false);
    assert.equal(cold.inspectChange(task.work).execution.consumed, 2);
    assert.equal(s.one("SELECT state FROM conversation_inputs WHERE mode='reentry'").state, 'DISPATCHED_WORKFLOW');
    assert.equal(s.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
});

for (const fault of ['caller', 'input', 'allocation']) test('startup retains the hold when initial capture evidence disagrees on ' + fault, async t => {
    const {c} = await interrupted(t, 'saved', { damage(db) {
        if (fault === 'caller') db.exec("UPDATE runs SET phase='INTERRUPTED' WHERE json_extract(data,'$.kind')='ordinary-conversation'");
        if (fault === 'input') db.exec("UPDATE conversation_inputs SET text='Different request' WHERE json_extract(data,'$.assignment') IS NOT NULL");
        if (fault === 'allocation') db.exec("UPDATE runs SET data=json_set(data,'$.allocatedNative',json('true')) WHERE json_extract(data,'$.kind')='governed-change'");
    } });
    const a = c.store.one('SELECT * FROM conversation_assignments');
    assert.equal(a.state, 'RUNNING');
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE conversation=?', a.target).state, 'QUEUED');
    assert.equal(c.store.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
    assert.equal(c.inspectWork(a.work).runs.length, 1);
});
