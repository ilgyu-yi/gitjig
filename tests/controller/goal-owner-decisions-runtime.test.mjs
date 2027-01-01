import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { scripted } from './effect-fixture.mjs';

// Real project captures, native sessions and restarts. The verdict exercises
// the completion guards with controlled model output.
test('goal review receives only original submitted owner decisions across restart and rechecks file custody', async t => {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'goal-decisions-'));
    const home = path.join(root, 'home'), sourceRoot = path.join(root, 'source'), previous = process.env.TMPDIR;
    const open = () => openController({ installationHome: home, runtimeProfile: configuredRuntimeProfile() });
    let c = await open();
    t.after(async () => {
        try { await c.close(); }
        finally {
            if (previous === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previous;
            if (t.passed) await fs.rm(root, { recursive: true, force: true });
            else t.diagnostic('Retained goal decisions fixture ' + root);
        }
    });
    process.env.TMPDIR = path.join(home, 'artifacts');
    await fs.mkdir(sourceRoot);
    const reference = path.join(sourceRoot, 'palette.txt');
    await fs.writeFile(reference, 'ORIGINAL_PALETTE');
    await c.registerProject({ id: 'P', sourceRoot });
    const { conversationId } = c.createConversation({ projectId: 'P' });
    const steps = [], model = scripted(context => {
        const next = steps.shift();
        assert.ok(next, 'Unexpected model request');
        return typeof next === 'function' ? next(context) : next;
    });
    model.provider = 'goal-decisions';
    model.definition.api = 'goal-decisions-api';
    const progress = disposition => ({ tool: { name: 'goal_progress', arguments: {
        disposition, plan: 'Design the requested theme', nextAction: 'Check the requested owner choices',
        reason: 'Current design choices', resultIds: [],
    } } });
    steps.push({ text: 'UNRELATED_PREVIOUS_REPLY' });
    await c.queueConversationInput({ conversationId, expectedGeneration: 0, text: 'UNRELATED_PREVIOUS_REQUEST', mode: 'idle' });
    const before = await c.runConversation({ conversationId, model });
    assert.equal(before.status, 'delivered', JSON.stringify(before));
    const { goalId } = c.createGoal({ endpoint: 'response', conversationId, objective: 'Choose a theme',
        criteria: ['Follow the original owner palette and shortcut decisions'], turnLimit: 16 });
    async function turn(inputId, ...responses) {
        steps.push(...responses);
        c.startGoal({ goalId, model, expectedRevision: c.inspectGoal(goalId).revision, reconcileInputId: inputId });
        const view = await c.waitGoal(goalId);
        assert.equal(steps.length, 0, view.reason);
        return view;
    }
    async function answer(text) {
        const owner = c.inspectConversation(conversationId);
        const draft = c.setDraft({ conversationId, expectedRevision: owner.draft.revision, text });
        const queued = await c.queueConversationInputWithContext({ conversationId, expectedGeneration: owner.generation,
            draftRevision: draft.revision, text, mode: 'idle' }, undefined, 'retain', true, c.inspectGoalOwnerInput(conversationId));
        return queued.inputId;
    }
    const waiting = await turn(undefined, progress('need-owner'), { text: 'PRIVATE_AUTHOR_QUESTION' });
    assert.equal(waiting.state, 'WAITING_INPUT', waiting.reason);
    const first = await answer('Choose dark from @palette.txt');
    const second = await turn(first, progress('need-owner'), { text: 'Choose the shortcut' });
    assert.equal(second.state, 'WAITING_INPUT', second.reason);
    await c.close();
    c = await open();
    const other = await answer('Use control-U with @palette.txt');
    await fs.writeFile(reference, 'UNSUBMITTED_LATER_EDIT');
    const input = id => JSON.parse(c.store.one('SELECT data FROM conversation_inputs WHERE id=?', id).data).context;
    const capture = input(first), artifact = path.join(c.state, 'input-context', capture.operationId, capture.files[0].artifactId);
    const propose = [progress('propose-completion'), { text: 'The proposed theme and binding are ready.' }];
    const review = context => {
        const message = context.messages.find(m => m.role === 'user');
        const text = message.content.filter(p => p.type === 'text').map(p => p.text).join('');
        const capsule = JSON.parse(text.split('Evidence capsule:\n')[1]);
        assert.deepEqual(capsule.ownerInputs.inputs.map(i => [i.inputId, i.text]),
            [[first, 'Choose dark from @palette.txt'], [other, 'Use control-U with @palette.txt']]);
        assert.deepEqual(capsule.ownerInputs.files, [{ path: 'palette.txt', text: 'ORIGINAL_PALETTE', inputIds: [first, other] }]);
        assert.doesNotMatch(JSON.stringify(context.messages), /PRIVATE_AUTHOR_QUESTION|UNRELATED_PREVIOUS|PRIVATE_PROGRESS|UNSUBMITTED_LATER_EDIT/);
        assert.equal(text.includes(capture.operationId), false);
        return { tool: { name: 'goal_review', arguments: {
            verdict: 'pass', reason: 'Controlled acceptance after inspecting both choices', findings: [], resolvedFindingIds: []
        } } };
    };
    const verdict = { text: 'Review recorded' };
    await fs.rename(artifact, artifact + '.offline');
    const held = await turn(other, { text: 'PRIVATE_PROGRESS' }, ...propose);
    assert.equal(held.state, 'BLOCKED', held.reason);
    assert.match(held.reason, /Cannot verify submitted files/);
    assert.equal(c.store.one('SELECT COUNT(*) n FROM goal_reviews WHERE goal=?', goalId).n, 0);
    await fs.rename(artifact + '.offline', artifact);
    const stale = await turn(undefined, ...propose, review, () => {
        c.store.run("UPDATE conversation_inputs SET data=json_set(data,'$.context.operationId',?) WHERE id=?", input(other).operationId, first);
        return verdict;
    });
    assert.equal(stale.state, 'BLOCKED', stale.reason);
    assert.equal(stale.acceptedReview, undefined);
    c.store.run("UPDATE conversation_inputs SET data=json_set(data,'$.context.operationId',?) WHERE id=?", capture.operationId, first);
    const done = await turn(undefined, ...propose, review, verdict);
    assert.equal(done.state, 'COMPLETED', done.reason);
    assert.deepEqual(await fs.readFile(reference, 'utf8'), 'UNSUBMITTED_LATER_EDIT');
});
