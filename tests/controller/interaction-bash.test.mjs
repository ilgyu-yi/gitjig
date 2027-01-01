import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {scripted} from './effect-fixture.mjs';
import {interruptQueuedAction} from './manual-action-fixture.mjs';

for (const boundary of ['queued', 'capturing', 'running'])
test('cold shell recovery preserves the original action after process loss while ' + boundary, {timeout: 30000}, async t => {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'shell-loss-')), home = path.join(root, 'home');
    t.after(async () => {
        if (t.passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained shell loss world ' + root);
    });
    await assert.rejects(promisify(execFile)(process.execPath, ['tests/controller/shell-loss-child.mjs', root, boundary],
        {timeout: 20000}), error => error.signal === 'SIGKILL' && !error.killed);
    const c = await openController({installationHome: home, runtimeProfile: configuredRuntimeProfile()});
    try {
        const {conversation: conversationId} = c.store.one('SELECT conversation FROM conversation_state');
        const [original] = c.inspectConversationInputs(conversationId);
        const run = c.store.one('SELECT * FROM runs WHERE id=?', original.runId), proof = JSON.parse(run.data);
        assert.equal(original.text, '!!printf SHELL_ENTERED');
        assert.equal(original.retryEligible, false);
        assert.equal(run.phase, 'INTERRUPTED');
        assert.equal(run.reservation, boundary === 'queued' ? 'released' : 'consumed');
        assert.equal(proof.nativeUserBashAttempted, boundary === 'running' ? true : undefined);
        assert.equal(proof.manualAction.excludeFromContext, true);
        assert.equal(c.inspectWork(run.work).allowance.consumed, boundary === 'queued' ? 1 : 2);
        assert.equal(original.state, boundary === 'running' ? 'RECONCILIATION_REQUIRED' : 'QUEUED');
        assert.equal(original.withdrawEligible, boundary !== 'running');
        const model = scripted(() => assert.fail('No model call during recovery'));
        const bound = {conversationId, initialInputId: original.inputId, model};
        await assert.rejects(async () => c.runConversation(bound));
        await assert.rejects(async () => c.runConversation({...bound, manual: proof.manualAction}));
        assert.equal(c.store.one('SELECT count(*) n FROM runs').n, 2);
        const action = {conversationId, inputId: original.inputId, expectedContext: original.fingerprint, action: 'withdraw'};
        if (boundary === 'running') {
            assert.throws(() => c.recoverConversationInput(action));
            assert.equal(c.inspectConversationInputs(conversationId)[0].fingerprint, original.fingerprint);
        } else {
            c.recoverConversationInput(action);
            assert.deepEqual(c.inspectConversationInputs(conversationId), []);
        }
    } finally { await c.close(); }
});
test('idle native !/!! stays a shell operation across refusal, restart, retry and interruption', { timeout: 20000 }, async t => {
    const runtimeProfile = configuredRuntimeProfile();
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'bash-')), home = path.join(root, 'home'), source = path.join(root, 'source');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'owned.txt'), 'owner original');
    let c = await openController({ installationHome: home, runtimeProfile });
    await c.registerProject({ id: 'P', sourceRoot: source });
    const previousTmp = process.env.TMPDIR;
    process.env.TMPDIR = path.join(home, 'artifacts');
    t.after(async () => {
        if (previousTmp === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previousTmp;
        if (t.passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained interaction fixture ' + root);
    });
    let modelCalls = 0, receivedHeldShell = false;
    const model = { provider: 'bash-only', modelId: 'fixture', definition: { apiKey: 'fixture-key', baseUrl: 'http://unused.invalid', api: 'bash-only-api', models: [{ id: 'fixture', name: 'fixture', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000, maxTokens: 1000 }], streamSimple(m, context) {
                modelCalls++;
                if (/HELD_SHELL_TEXT|PRIVATE_ACTION/.test(JSON.stringify(context.messages)))
                    receivedHeldShell = true;
                const stream = createAssistantMessageEventStream();
                queueMicrotask(() => {
                    const message = { role: 'assistant', content: [{ type: 'text', text: 'Real initial ordinary response' }], api: m.api, provider: m.provider, model: m.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: Date.now() };
                    stream.push({ type: 'done', reason: 'stop', message });
                    stream.end(message);
                });
                return stream;
            } } };
    try {
        const v = c.createConversation({ projectId: 'P' }), raw = '  !!printf SECRET_COMMAND   ';
        await assert.rejects(c.executeConversationBash({ conversationId: v.conversationId, expectedGeneration: 0, command: 'printf forbidden-fresh', model }), /USER_BASH_HISTORY_REQUIRED/);
        assert.equal(c.store.all('SELECT * FROM runs').length, 0);
        await c.queueConversationInput({ conversationId: v.conversationId, expectedGeneration: 0, text: 'Real initial ordinary message', mode: 'idle' });
        assert.equal((await c.runConversation({ conversationId: v.conversationId, model })).status, 'delivered');
        await assert.rejects(c.executeConversationBash({ conversationId: v.conversationId, expectedGeneration: 1,
            command: 'printf NOT_SUBMITTED', model, signal: AbortSignal.abort() }), {name: 'AbortError'});
        assert.deepEqual(c.inspectConversationInputs(v.conversationId), []);
        const first = await c.executeConversationBash({ conversationId: v.conversationId, expectedGeneration: 1, command: 'printf SECRET_COMMAND', rawInput: raw, excludeFromContext: true, model });
        assert.equal(first.status, 'delivered', JSON.stringify(c.store.all('SELECT data FROM observations')));
        assert.equal(modelCalls, 1);
        const work = c.inspectWork(first.workId);
        assert.equal(c.store.one('SELECT raw FROM sources ORDER BY rowid DESC LIMIT 1').raw, raw);
        assert.equal(work.runs.at(-1).data.modelDispatchAttempted, undefined);
        const history = await fs.readFile(c.inspectConversation(v.conversationId).historyRef, 'utf8');
        assert.match(history, /SECRET_COMMAND/);
        assert.match(history, /excludeFromContext.*true/);
        const heldRaw = '  !!printf HELD_SHELL_TEXT  ', request = {
            conversationId: v.conversationId, expectedGeneration: c.inspectConversation(v.conversationId).generation,
            command: 'printf HELD_SHELL_TEXT', rawInput: heldRaw, excludeFromContext: true, model
        };
        const acquire = c.capacity.acquire.bind(c.capacity);
        t.mock.method(c.capacity, 'acquire', async options => {
            const lease = await acquire(options);
            await fs.rename(source, source + '-original');
            await fs.mkdir(source);
            return lease;
        }, {times: 1});
        const held = await c.executeConversationBash(request);
        assert.equal(held.status, 'unavailable');
        assert.equal(held.cleanup, 'not-allocated');
        await fs.rmdir(source);
        await fs.rename(source + '-original', source);
        // Follow the actual retry choice if it is offered to the owner.
        const pending = c.inspectConversationInputs(v.conversationId).find(row => row.text === heldRaw);
        if (pending?.retryEligible) {
            c.recoverConversationInput({conversationId: v.conversationId, inputId: pending.inputId, expectedContext: pending.fingerprint, action: 'retry'});
            await c.runConversation({conversationId: v.conversationId, initialInputId: pending.inputId, model});
        }
        assert.equal(receivedHeldShell, false, 'ordinary retry must never send an excluded shell request to a provider');
        assert.equal(modelCalls, 1);
        assert.equal(pending, undefined);
        const heldRun = c.inspectWork(held.workId).runs.at(-1).data;
        assert.equal(heldRun.nativeUserBashAttempted, undefined);
        assert.equal(heldRun.manualAction.kind, 'bash');
        assert.equal(heldRun.manualAction.excludeFromContext, true);
        assert.equal(c.store.one('SELECT raw FROM sources ORDER BY rowid DESC LIMIT 1').raw, heldRaw);
        assert.equal(c.inspectConversation(v.conversationId).directionRevision, 1);
        const shell = { ...request, expectedGeneration: c.inspectConversation(v.conversationId).generation };
        c.store.run("UPDATE budgets SET lim=consumed WHERE kind='execution'");
        await assert.rejects(c.executeConversationBash(shell), /allowance exhausted/);
        const [unstarted] = c.inspectConversationInputs(v.conversationId);
        assert.equal(unstarted.text, heldRaw);
        assert.equal(unstarted.retryEligible, false);
        await c.close();
        c = await openController({installationHome: home, runtimeProfile});
        const [again] = c.inspectConversationInputs(v.conversationId);
        assert.equal(again.inputId, unstarted.inputId);
        assert.equal(again.retryEligible, false);
        assert.equal(again.withdrawEligible, true);
        assert.throws(() => c.recoverConversationInput({
            conversationId: v.conversationId, inputId: again.inputId, expectedContext: again.fingerprint, action: 'retry'
        }), /not safe/);
        c.extendExecutionAllowance({workId: first.workId, additional: 2, reason: 'Run the original shell and interrupt a second command'});
        await assert.rejects(c.runConversation({conversationId: v.conversationId, model}), /Manual input/);
        await assert.rejects(c.executeConversationBash({...shell, excludeFromContext: false}), /Pending input/);
        await assert.rejects(c.executeConversationBash({...shell, command: 'printf altered'}), /Pending input/);
        const retried = await c.executeConversationBash(shell);
        assert.equal(retried.status, 'delivered', retried.failure);
        assert.equal(retried.workId, held.workId);
        assert.equal(c.inspectWork(held.workId).runs.at(-1).data.initialInputId, again.inputId);
        assert.equal(modelCalls, 1);
        let reached;
        const entered = new Promise(r => reached = r), observe = c.observeOperation.bind(c);
        c.observeOperation = (run, event) => {
            observe(run, event);
            if (event.type === 'bash_execution_update' && event.delta.includes('BASH_STARTED'))
                reached();
        };
        const view = c.inspectConversation(v.conversationId), second = c.executeConversationBash({ conversationId: v.conversationId, expectedGeneration: view.generation, command: 'printf BASH_STARTED; sleep 30', rawInput: '!printf BASH_STARTED; sleep 30', model });
        await entered;
        const current = c.inspectConversation(v.conversationId), epoch = c.inspectWork(current.workId).epoch;
        await assert.rejects(c.executeConversationBash({ conversationId: v.conversationId, expectedGeneration: current.generation, command: 'printf forbidden-active', model }), /USER_BASH_ACTIVE_UNAVAILABLE/);
        const start = performance.now();
        await c.interruptConversation({ conversationId: v.conversationId, expectedGeneration: current.generation });
        const interrupted = await second;
        assert.equal(interrupted.status, 'interrupted');
        assert.equal(interrupted.cleanup, 'removed');
        assert.deepEqual(c.inspectConversationInputs(v.conversationId), []);
        assert.ok(performance.now() - start < 2000);
        assert.equal(c.inspectWork(current.workId).epoch, epoch);
        assert.notEqual(c.inspectWork(current.workId).state, 'CANCELLED');
        assert.equal(modelCalls, 1);
        assert.equal(await fs.readFile(path.join(source, 'owned.txt'), 'utf8'), 'owner original');
        const after = c.inspectConversation(v.conversationId);
        await assert.rejects(c.executeConversationBash({...shell, expectedGeneration: after.generation}), /allowance exhausted/);
        const [withdraw] = c.inspectConversationInputs(v.conversationId);
        c.recoverConversationInput({conversationId: v.conversationId, inputId: withdraw.inputId, expectedContext: withdraw.fingerprint, action: 'withdraw'});
        assert.deepEqual(c.inspectConversationInputs(v.conversationId), []);
        assert.equal(c.inspectConversation(v.conversationId).directionRevision, 1);
        assert.equal(c.store.one('SELECT text FROM conversation_inputs WHERE id=?', withdraw.inputId).text, heldRaw);
        const destination = path.join(root, 'destination');
        await fs.mkdir(destination);
        await c.registerProject({id: 'Q', sourceRoot: destination});
        const moved = await c.changeConversationProject({conversationId: v.conversationId, expectedGeneration: after.generation, projectId: 'Q'});
        const count = () => c.store.one('SELECT count(*) n FROM sources').n;
        const before = count();
        await assert.rejects(c.executeConversationBash({...shell, expectedGeneration: moved.generation}), /USER_BASH_HISTORY_REQUIRED/);
        assert.equal(count(), before);
        assert.deepEqual(c.inspectConversationInputs(v.conversationId), []);
        const text = 'The actual request in the second project';
        await c.queueConversationInput({conversationId: v.conversationId, expectedGeneration: moved.generation, mode: 'idle', text});
        const next = await c.runConversation({conversationId: v.conversationId, model});
        assert.equal(next.status, 'delivered', next.failure);
        assert.equal(c.store.one('SELECT s.raw FROM works w JOIN sources s ON s.id=w.source WHERE w.id=?', next.workId).raw, text);
        assert.equal(receivedHeldShell, false);
        assert.equal(modelCalls, 2);
        await interruptQueuedAction(t, c, v.conversationId, model, 'bash');
        assert.equal(receivedHeldShell, false);
        assert.equal(modelCalls, 3);
    }
    finally {
        await c.close();
    }
});
