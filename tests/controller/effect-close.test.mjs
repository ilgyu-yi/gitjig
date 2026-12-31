import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { readGovernedDetail } from '../../dist/controller/governed-result.js';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { scripted, withValueCases } from './effect-fixture.mjs';

function admissionSnapshot(c) {
    return {
        runs: c.store.all('SELECT * FROM runs ORDER BY rowid'),
        inputs: c.store.all('SELECT * FROM conversation_inputs ORDER BY rowid'),
        budgets: c.store.all('SELECT * FROM budgets ORDER BY rowid'),
    };
}

function delegateAndWait(context, turn) {
    if (turn === 0) return { tool: { name: 'conversation_assign', arguments: {
        projectId: 'P', instructions: 'Export3 using existing consumer', operation: 'change', resultDependency: true,
    } } };
    const receipt = context.messages.findLast(m => m.role === 'toolResult' && m.toolName === 'conversation_assign');
    const { assignmentId } = JSON.parse(receipt.content.find(item => item.type === 'text').text);
    return { tool: { name: 'conversation_wait', arguments: { resultHandles: [assignmentId] } } };
}

async function closeBeforePublication(t, options, reviewed) {
    let c = await openController(options);
    const entered = Promise.withResolvers(), gate = Promise.withResolvers();
    const errors = [], onError = error => errors.push(error);
    process.on('unhandledRejection', onError);
    const abort = () => { gate.resolve(); entered.reject(t.signal.reason); };
    t.signal.addEventListener('abort', abort, { once: true });
    try {
        // Hold the return after the real producer settles, before its dispatcher archives the reading.
        const drive = c.changes.drive.bind(c.changes);
        c.changes.drive = async input => {
            try {
                const result = await drive(reviewed ? input : { ...input, maximumSteps: 1 });
                entered.resolve(result);
                await gate.promise;
                return result;
            } catch (error) {
                entered.reject(error);
                throw error;
            }
        };
        const { conversationId } = c.createConversation(), model = scripted(delegateAndWait);
        await c.queueConversationInput({ conversationId, expectedGeneration: 0, mode: 'idle',
            text: 'Root delegates then waits for actual governed result' });
        assert.equal((await c.runConversation({ conversationId, model })).status, 'waiting');
        const actual = await entered.promise;
        assert.equal(actual.phase, reviewed ? 'REVIEW_READY' : 'PLAN_READY', JSON.stringify(actual.blocked));
        assert.equal(actual.reviewReady, reviewed);
        assert.ok(actual.planVersion);
        assert.deepEqual(actual.blocked, []);
        if (!reviewed) assert.ok(actual.nextAction.includes(`change resume --work ${actual.workId}`));
        assert.equal(c.active.size, 0);
        const reading = c.inspectChangeResult(actual.workId);
        const assignment = c.store.one('SELECT * FROM conversation_assignments WHERE work=?', actual.workId);
        const admitted = admissionSnapshot(c);

        let closed = false;
        const closing = c.close();
        assert.equal(c.close(), closing);
        const finished = closing.then(() => { closed = true; });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(closed, false);
        assert.throws(() => c.createConversation(), /closing/i);
        assert.throws(() => c.inspectChange(actual.workId), /closing/i);
        assert.throws(() => c.inspectChangeResult(actual.workId), /closing/i);
        await assert.rejects(async () => c.runConversation({ conversationId, model }), /closing|quiesced/i);
        assert.deepEqual(admissionSnapshot(c), admitted);

        gate.resolve();
        await finished;
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(errors, []);
        c = await openController(options);
        const row = c.store.one('SELECT * FROM conversation_assignments WHERE id=?', assignment.id);
        const dependency = c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', row.id);
        assert.equal(row.state, reviewed ? 'COMPLETE' : 'UNAVAILABLE', row.data);
        assert.equal(dependency.state, reviewed ? 'RESOLVED' : 'PENDING');
        const results = c.store.all('SELECT id FROM conversation_results WHERE work=? AND conversation=?', actual.workId, row.target);
        assert.equal(results.length, 1);
        assert.equal(results[0].id, JSON.parse(row.data).resultId);
        const published = c.inspectConversationResult(results[0].id);
        assert.equal(published.assignmentId, row.id);
        assert.equal(published.result.reviewReady, reviewed);
        assert.equal(published.result.phase, actual.phase);
        assert.deepEqual(published.result.recordedResult.blocked, []);
        const detail = JSON.parse(await readGovernedDetail(options.installationHome, published.result.detailRef));
        assert.deepEqual(detail.recordedResult, JSON.parse(JSON.stringify(reading)));
        assert.deepEqual(admissionSnapshot(c), admitted);
        assert.ok(c.inspectNotifications(conversationId).length);
        assert.equal(c.inspectConversation(conversationId).state, 'WAITING');
        const count = c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?', actual.workId).n;
        assert.equal(count, c.inspectChange(actual.workId).launches.length + actual.checks.length + 1);
    } finally {
        gate.resolve();
        t.signal.removeEventListener('abort', abort);
        process.removeListener('unhandledRejection', onError);
        await c.close();
    }
}

test('Shutdown joins the original assignment without starting a successor', { timeout: 180_000 }, async t => {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'effect-close-'));
    const installationHome = path.join(root, 'home'), sourceRoot = path.join(root, 'source');
    const options = {
        installationHome, runtimeProfile: configuredRuntimeProfile(),
        interactionDelegation: { projectIds: ['P'], maxAssignments: 2 },
    };
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = path.join(installationHome, 'artifacts');
    t.after(async () => {
        if (previous === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previous;
        if (t.passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained assignment settlement ' + root);
    });
    await fs.mkdir(sourceRoot);
    const consumer = path.join(sourceRoot, 'consumer.cjs');
    await fs.writeFile(consumer, 'module.exports=2;\n');
    await fs.writeFile(path.join(sourceRoot, 'check.cjs'), withValueCases(
        "console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n"));
    const setup = await openController(options);
    try { await setup.registerProject({ id: 'P', sourceRoot }); }
    finally { await setup.close(); }
    await t.test('Closing after planning records one result and keeps the original parent waiting',
        child => closeBeforePublication(child, options, false));
    await t.test('Closing after review records the exact candidate and resolves only its dependency',
        child => closeBeforePublication(child, options, true));
    assert.equal(await fs.readFile(consumer, 'utf8'), 'module.exports=2;\n');
});
