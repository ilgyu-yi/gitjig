import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { inspectQueuedTaskRecovery, recoverQueuedTask } from '../../dist/ui/queued-assignment-recovery.js';
import { scripted } from './effect-fixture.mjs';

test('a delegated read keeps the approved directory and original wait across a restart', async t => {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'investigation-'));
    const source = path.join(root, 'P'), home = path.join(root, 'home'), original = 'approved source';
    const open = () => openController({ installationHome: home, runtimeProfile: configuredRuntimeProfile(),
        interactionDelegation: { projectIds: ['P'], maxAssignments: 1 } });
    let c = await open();
    const previousTmp = process.env.TMPDIR, allowLaunch = Promise.withResolvers();
    process.env.TMPDIR = path.join(home, 'artifacts');
    t.after(async () => {
        allowLaunch.resolve();
        await c.close();
        if (previousTmp === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previousTmp;
        if (t.passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained delegated read ' + root);
    });
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'marker.txt'), original);
    await c.registerProject({ id: 'P', sourceRoot: source });
    const parent = c.createConversation({ projectId: 'P' }).conversationId;
    const replace = () => {
        renameSync(source, source + '.original');
        mkdirSync(source);
        writeFileSync(path.join(source, 'marker.txt'), 'different worktree');
    };
    const restore = label => {
        renameSync(source, source + label);
        renameSync(source + '.original', source);
    };
    const resolve = c.ordinary.h.resolveOperation;
    t.mock.method(c.ordinary.h, 'resolveOperation', async (request, ...rest) => {
        if (request.conversationId !== parent) {
            await allowLaunch.promise;
            replace();
        }
        return resolve(request, ...rest);
    });
    const instructions = 'Inspect the original marker';
    let refused, accepted, childCalls = 0;
    const model = scripted((ctx, turn) => {
        if (JSON.stringify(ctx.messages.find(m => m.role === 'user').content).includes(instructions)) {
            childCalls++;
            return { text: 'Read complete.' };
        }
        const result = ctx.messages.findLast(m => m.role === 'toolResult');
        if (turn < 2) {
            if (turn === 0) replace();
            else {
                refused = result;
                restore('.early');
            }
            return { tool: { name: 'conversation_assign', arguments: { operation: 'investigate', projectId: 'P', instructions, resultDependency: true } } };
        }
        if (turn === 2) {
            accepted = JSON.parse(result.content[0].text);
            return { tool: { name: 'conversation_wait', arguments: accepted.wait } };
        }
        return { text: 'Received the investigation.' };
    });
    await c.queueConversationInput({ conversationId: parent, expectedGeneration: 0, mode: 'idle', text: 'Delegate one read-only investigation.' });
    const first = await c.runConversation({ conversationId: parent, model });
    allowLaunch.resolve();
    await c.ordinary.drain();
    assert.equal(first.status, 'waiting', first.failure);
    assert.equal(refused?.isError, true);
    assert.match(refused.content[0].text, /project directory was replaced/i);
    const task = () => c.store.one('SELECT * FROM conversation_assignments WHERE id=?', accepted.assignmentId);
    const before = task(), input = JSON.parse(before.data).inputId;
    assert.equal(c.store.one('SELECT COUNT(*) n FROM conversations').n, 2);
    assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_dependencies').n, 1);
    assert.equal(before.state, 'QUEUED');
    assert.equal(before.work, null);
    await c.close();
    c = await open();
    for (const [locale, conversationId] of [['en', parent], ['ko', before.target]]) {
        const [entry] = inspectQueuedTaskRecovery(c, conversationId, c.inspectConversation(conversationId).generation);
        assert.equal(entry.review.assignmentId, before.id);
        assert.equal(entry.review.inputId, input);
        const pages = [];
        const outcome = await recoverQueuedTask({
            controller: c, locale, guard() {},
            show: async (_title, page, primary) => { pages.push(page); await primary?.run(); },
            chooseItems: async (_title, items) => items[0].value,
            notice: () => assert.fail('Leaving review must keep the queued assignment')
        }, entry);
        assert.equal(outcome, 'cancelled');
        assert.match(pages.join(' '), locale === 'ko' ? /원래 폴더를 복원/ : /restore the original directory/i);
    }
    const start = () => c.runConversation({ conversationId: before.target, initialInputId: input, model });
    await assert.rejects(start(), /project directory was replaced/i);
    await assert.rejects(c.runConversation({ conversationId: before.target, model }), /project directory was replaced/i);
    for (const initialInputId of ['', null, 0])
        assert.throws(() => c.runConversation({ conversationId: before.target, initialInputId, model }), /initialInputId/);
    assert.deepEqual(task(), before);
    assert.equal(childCalls, 0);
    assert.equal(c.inspectConversation(parent).state, 'WAITING');
    assert.equal(c.store.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
    restore('.late');
    const target = before.target, generation = c.inspectConversation(target).generation;
    const selected = { conversationId: target, expectedGeneration: generation, assignmentId: before.id };
    const originalReview = c.inspectQueuedInvestigationStart(selected);
    assert.equal(originalReview.review.inputId, input);
    assert.equal(originalReview.waiting, true);
    // The display preview shows eight targets. Check membership against the entire accepted wait.
    c.store.db.exec('SAVEPOINT wait_membership');
    try {
        const others = Array.from({length: 8}, (_, i) => 'sibling-' + i);
        for (const id of others) {
            c.store.run("INSERT INTO conversations VALUES(?, 'P', NULL, 0, 'IDLE')", id);
            c.store.run("INSERT INTO conversation_state(conversation,data) VALUES(?, '{}')", id);
            c.store.run("INSERT INTO conversation_assignments VALUES(?,?,?,NULL,'QUEUED','{}')", id, parent, id);
        }
        const handles = ids => c.store.run("UPDATE conversation_state SET data=json_set(data,'$.waitHandles',json(?)) WHERE conversation=?",
            JSON.stringify(ids), parent);
        handles(others);
        assert.throws(() => c.inspectQueuedInvestigationStart(selected), /changed/);
        handles([...others, before.id]);
        assert.equal(c.inspectQueuedInvestigationStart(selected).review.inputId, input);
    } finally { c.store.db.exec('ROLLBACK TO wait_membership; RELEASE wait_membership'); }
    const direction = c.inspectConversation(parent).directionRevision;
    const setDirection = value => c.store.run('UPDATE conversation_state SET direction=? WHERE conversation=?', value, parent);
    setDirection(direction + 1);
    assert.throws(() => c.inspectQueuedInvestigationStart(selected), /changed/);
    assert.equal(c.inspectQueuedAssignmentCancellation(selected).inputId, input);
    setDirection(direction);
    const launch = () => c.startQueuedInvestigation({...selected, model, expectedFingerprint: originalReview.fingerprint});
    const duringAdmission = launch();
    setDirection(direction + 1);
    await assert.rejects(duringAdmission, /changed/);
    setDirection(direction);
    assert.deepEqual(task(), before);
    assert.equal(childCalls, 0);

    const [child] = await Promise.all([launch(), assert.rejects(launch(), /active|changed/)]);
    await c.ordinary.drain();
    assert.equal(child.status, 'delivered', child.failure);
    assert.equal(childCalls, 1);
    const run = JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?', child.runId).data);
    assert.equal(run.initialInputId, input);
    assert.equal(run.manifest.files.find(f => f.path === 'marker.txt').sha256, createHash('sha256').update(original).digest('hex'));
    assert.equal(task().state, 'COMPLETE');
    assert.equal(c.store.one('SELECT state FROM conversation_dependencies').state, 'RESOLVED');
    const resumed = await c.runConversation({ conversationId: parent, model });
    assert.equal(resumed.status, 'delivered', resumed.failure);
    assert.equal(resumed.workId, first.workId);
    assert.equal(c.inspectConversation(parent).state, 'IDLE');
    assert.equal(childCalls, 1);

    await t.test('an existing unbound target retains its explicit model route after restoration', async t => {
        const owner = c.createConversation().conversationId;
        const existing = c.createConversation({ projectId: 'P' }).conversationId;
        const resolve = c.ordinary.h.assignmentModelRequest;
        const dispatch = t.mock.method(c.ordinary.h, 'assignmentModelRequest', (...args) => {
            const request = resolve(...args);
            replace();
            return request;
        }, { times: 1 });
        const model = scripted((ctx, turn) => turn || JSON.stringify(ctx.messages[0]).includes(instructions)
            ? { text: 'Acknowledged.' }
            : { tool: { name: 'conversation_assign', arguments: {
                operation: 'investigate', conversationId: existing, observedDirectionRevision: 0,
                projectId: 'P', instructions, resultDependency: true
            } } });
        await c.queueConversationInput({ conversationId: owner, expectedGeneration: 0, mode: 'idle', text: 'Investigate in the selected conversation.' });
        assert.equal((await c.runConversation({ conversationId: owner, model })).status, 'delivered');
        await c.ordinary.drain();
        assert.equal(dispatch.mock.callCount(), 1);
        const task = () => c.store.one('SELECT * FROM conversation_assignments WHERE source_conversation=?', owner);
        const held = task();
        assert.equal(held.target, existing);
        assert.equal(held.state, 'QUEUED');
        assert.equal(JSON.parse(held.data).directoryUnavailableAtLaunch, true);
        restore('.named');
        const result = await c.runConversation({ conversationId: existing, initialInputId: JSON.parse(held.data).inputId, model });
        assert.equal(result.status, 'delivered', result.failure);
        assert.equal(task().state, 'COMPLETE');
    });

    for (const failPublication of [false, true])
        await t.test('an explicit start wins delayed dispatch and retains ' + (failPublication ? 'publication failure' : 'success'), async t => {
            const owner = c.createConversation().conversationId;
            const delayed = Promise.withResolvers(), resolve = c.ordinary.h.resolveOperation;
            let paused = false;
            t.mock.method(c.ordinary.h, 'resolveOperation', async (request, ...rest) => {
                const resolved = await resolve(request, ...rest);
                if (request.conversationId !== owner && !paused) {
                    paused = true;
                    await delayed.promise;
                }
                return resolved;
            });
            const model = scripted((ctx, turn) => turn || JSON.stringify(ctx.messages[0]).includes(instructions)
                ? { text: 'Acknowledged.' }
                : { tool: { name: 'conversation_assign', arguments: { operation: 'investigate', projectId: 'P', instructions, resultDependency: true } } });
            const current = () => c.store.one('SELECT * FROM conversation_assignments WHERE source_conversation=?', owner);
            let settled;
            try {
                await c.queueConversationInput({ conversationId: owner, expectedGeneration: 0, mode: 'idle', text: 'Inspect the marker once.' });
                assert.equal((await c.runConversation({ conversationId: owner, model })).status, 'delivered');
                const original = current();
                assert.equal(paused, true);
                if (failPublication) c.store.db.exec(`CREATE TEMP TRIGGER fail_report BEFORE INSERT ON conversation_results
                    BEGIN SELECT RAISE(ABORT,'Controlled publication failure'); END`);
                const start = c.runConversation({ conversationId: original.target, initialInputId: JSON.parse(original.data).inputId, model });
                if (failPublication) await assert.rejects(start, /Controlled publication failure/);
                else assert.equal((await start).status, 'delivered');
                settled = current();
                assert.equal(settled.state, failPublication ? 'UNAVAILABLE' : 'COMPLETE');
                assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', original.id).state,
                    failPublication ? 'PENDING' : 'RESOLVED');
                if (failPublication) assert.match(JSON.parse(settled.data).error, /Controlled publication failure/);
            } finally {
                c.store.db.exec('DROP TRIGGER IF EXISTS fail_report');
                delayed.resolve();
                await c.ordinary.drain();
            }
            assert.deepEqual(current(), settled);
            assert.deepEqual(c.store.all('SELECT phase FROM runs WHERE work=?', settled.work).map(r => r.phase), ['SETTLED']);
        });
});
