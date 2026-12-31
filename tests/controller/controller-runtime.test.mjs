import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdirSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openController } from '../../dist/controller/index.js';
import { localCheckNeedsRecovery } from '../../dist/controller/local-checks.js';
import { fork } from 'node:child_process';
import { Store } from '../../dist/controller/store.js';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';

async function fixture(t, runtime = false, capacityLimit) {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'controller-')),
        source = path.join(root, 'source'),
        home = path.join(root, 'home');
    await fs.mkdir(source, { mode: 0o700 });
    await fs.writeFile(path.join(source, 'calc.txt'), '2');
    await fs.writeFile(path.join(source, 'dirty-untracked'), 'retained');
    const options = { installationHome: home, ...(runtime ? { runtimeProfile } : {}), ...(capacityLimit ? { capacityLimit } : {}) };
    const controller = await openController(options);
    await controller.registerProject({ id: 'P', sourceRoot: source });
    t.after(async () => {
        await controller.close();
        if (t.passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained controller fixture ' + root);
    });
    return { root, source, home, controller, options };
}

const runtimeProfile = configuredRuntimeProfile();



test('actual local command scope, scratch target continuation, revision provenance and kind refusal', { timeout: 30000 }, async t => {
    const f = await fixture(t, true);
    const r = await f.controller.runLocalCheck({ projectId: 'P', command: 'echo local > resumed.txt; test "$(cat resumed.txt)" = local', cwd: 'scratch' });
    assert.equal(r.status, 'succeeded');
    assert.equal(r.actualCwd, '/scratch');
    assert.equal(r.cleanup, 'removed');
    assert.equal(r.scratchInput, 'mutable-or-unknown');
    const prior = f.controller.inspectLocalCheck(r.workId), stop = new AbortController();
    const withdrawn = f.controller.resumeWork({workId: r.workId, command: 'exit 97', signal: stop.signal});
    stop.abort();
    await assert.rejects(withdrawn, {name: 'AbortError'});
    assert.deepEqual(f.controller.inspectLocalCheck(r.workId), prior);
    const second = await f.controller.resumeWork({ workId: r.workId });
    assert.equal(second.status, 'succeeded');
    assert.equal(second.actualCwd, '/scratch');
    const changed = await f.controller.resumeWork({ workId: r.workId, command: 'exit 37' });
    assert.equal(changed.exitCode, 37);
    assert.equal(changed.status, 'failed');
    const state = f.controller.inspectWork(r.workId);
    assert.equal(state.allowance.consumed, 3);
    assert.equal(state.allowance.reserved, 0);
    const before = state.runs.length;
    await assert.rejects(f.controller.startConversation({ projectId: 'P', message: 'wrong-kind', model: {}, continuationCheckpoint: r.workId }), e => e.code === 'RESUME_KIND');
    await assert.rejects(f.controller.resumeWork({ workId: r.workId, message: 'ignored?' }), e => e.code === 'RESUME_KIND');
    assert.equal(f.controller.inspectWork(r.workId).runs.length, before);
    assert.equal(await fs.readFile(path.join(f.source, 'calc.txt'), 'utf8'), '2');
    await f.controller.close();
    const reopened = await openController(f.options);
    try {
        assert.equal(reopened.inspectWork(r.workId).allowance.consumed, 3);
        const db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
        assert.equal(db.prepare('SELECT count(*) AS n FROM requirements WHERE work=?').get(r.workId).n, 3);
        assert.equal(db.prepare('SELECT count(*) AS n FROM sources').get().n, 3);
        db.close();
    } finally { await reopened.close(); }
});

test('a queued local check cannot adopt a replacement project and can resume on the restored directory', { timeout: 30000 }, async t => {
    const {root, source, controller: c} = await fixture(t, true, 1);
    const other = path.join(root, 'other'), saved = path.join(root, 'saved');
    await fs.mkdir(other);
    await c.registerProject({id: 'other', sourceRoot: other});
    const first = c.runLocalCheck({projectId: 'other', command: 'printf first'});
    const pending = c.startOwnerLocalCheck({projectId: 'P', command: 'cat calc.txt'}, () => {});
    assert.equal(c.store.one("SELECT count(*) n FROM capacity_leases WHERE state='QUEUED'").n, 1);
    await fs.rename(source, saved);
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'calc.txt'), 'other-directory');
    const [earlier, result] = await Promise.all([first, pending]);
    assert.equal(earlier.stdout, 'first', earlier.stderr);
    assert.equal(result.status, 'unavailable', JSON.stringify(result));
    assert.match(result.stderr, /project.*replaced/i);
    assert.equal(result.captureRef, null);
    assert.equal(result.cleanup, 'not-allocated');
    assert.equal(c.store.one('SELECT state FROM capacity_leases WHERE run=?', result.runId).state, 'RELEASED');
    const expected = c.inspectLocalCheck(result.workId);
    assert.equal(expected.state, 'BLOCKED');
    assert.equal(expected.allowance.execution.consumed, 1);
    assert.equal(localCheckNeedsRecovery(expected), false);
    await fs.rename(source, path.join(root, 'replacement'));
    await fs.rename(saved, source);
    await fs.writeFile(path.join(source, 'calc.txt'), 'edited original');
    const resumed = await c.resumeOwnerLocalCheck({expected}, () => {});
    assert.equal(resumed.workId, result.workId);
    assert.equal(resumed.status, 'succeeded', resumed.stderr);
    assert.equal(resumed.stdout, 'edited original');
    assert.equal(c.inspectLocalCheck(result.workId).allowance.execution.consumed, 2);
});

for (const [boundary, cleanup] of [['CAPTURING', 'not-allocated'], ['CAPTURED', 'not-allocated'], ['RUNNING', 'removed']])
test('a source link substituted at ' + boundary + ' prevents local command dispatch', { timeout: 20000 }, async t => {
    const {source, controller: c} = await fixture(t, true);
    const patch = c.patchRun.bind(c);
    t.mock.method(c, 'patchRun', (id, phase, data) => {
        patch(id, phase, data);
        if (phase !== boundary) return;
        renameSync(source, source + '-saved');
        symlinkSync(source + '-saved', source);
    });
    const result = await c.runLocalCheck({projectId: 'P', command: 'printf should-not-run'});
    assert.equal(result.status, 'unavailable', result.stderr);
    assert.match(result.stderr, /project directory was replaced/i);
    assert.equal(result.cleanup, cleanup);
    assert.equal(!!result.captureRef, boundary !== 'CAPTURING');
    assert.equal(result.exitCode, null);
    assert.equal(c.store.one('SELECT count(*) n FROM observations').n, 0);
    assert.equal(c.inspectLocalCheck(result.workId).allowance.execution.consumed, 1);
});

test('pre-capture abort records cancellation and consumes reservation once', { timeout: 20000 }, async t => {
    const f = await fixture(t, true);
    const abort = new AbortController();
    const promise = f.controller.runLocalCheck({ projectId: 'P', command: 'sleep 30', signal: abort.signal });
    let work;
    for (let i = 0; i < 100; i++) {
        const db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
        work = db.prepare('SELECT w.id,r.phase FROM works w JOIN runs r ON r.work=w.id').get();
        db.close();
        if (work?.phase === 'RUNNING') break;
        await new Promise(resolve => setImmediate(resolve));
    }
    abort.abort();
    const result = await promise;
    assert.equal(result.status, 'cancelled');
    const view = f.controller.inspectWork(result.workId);
    assert.equal(view.state, 'CANCELLED');
    assert.equal(view.currentResult, null);
    assert.equal(view.allowance.consumed, 1);
    assert.equal(view.allowance.reserved, 0);
});

function definition(steps) {
    let turn = 0;
    return {
        baseUrl: 'http://unused.invalid',
        apiKey: 'fixture-only',
        api: 'fixture-api',
        models: [{
            id: 'fixture',
            name: 'fixture',
            reasoning: false,
            input: ['text'],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 32000,
            maxTokens: 1000
        }],
        streamSimple(model) {
            const stream = createAssistantMessageEventStream();
            queueMicrotask(() => {
                const step = steps[turn++];
                const msg = {
                    role: 'assistant',
                    content: step ? [{ type: 'toolCall', id: 'call-' + turn, name: step.name, arguments: step.args }] : [{ type: 'text', text: 'Prior finding F1. all tests pass (unverified assistant claim)' }],
                    api: model.api,
                    provider: model.provider,
                    model: model.id,
                    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    stopReason: step ? 'toolUse' : 'stop',
                    timestamp: Date.now()
                };
                stream.push({ type: 'done', reason: msg.stopReason, message: msg });
                stream.end(msg);
            });
            return stream;
        }
    };
}

async function checkRestoredRequest(t, {controller: c, source}, kind) {
    const recipe = definition([]), stream = t.mock.method(recipe, 'streamSimple');
    const model = {provider: 'fixture-restored-' + kind, modelId: 'fixture', definition: recipe};
    const message = 'Inspect the original project', saved = source + '-saved';
    const conversationId = kind === 'ordinary' ? c.createConversation({projectId: 'P'}).conversationId : undefined;
    if (conversationId) await c.queueConversationInput({conversationId, expectedGeneration: 0, text: message, mode: 'idle'});
    const acquire = c.capacity.acquire.bind(c.capacity);
    t.mock.method(c.capacity, 'acquire', async request => {
        const lease = await acquire(request);
        renameSync(source, saved);
        mkdirSync(source);
        return lease;
    }, {times: 1});
    const first = conversationId ? await c.runConversation({conversationId, model})
        : await c.startConversation({projectId: 'P', message, model});
    await fs.rmdir(source);
    await fs.rename(saved, source);
    assert.equal(stream.mock.callCount(), 0);
    assert.equal(first.status, 'unavailable');
    assert.equal(first.cleanup, 'not-allocated');
    assert.match(first.failure ?? first.stderr, /project directory was replaced/i);
    const original = c.store.one('SELECT data,reservation FROM runs WHERE id=?', first.runId);
    assert.equal(original.reservation, 'consumed');
    assert.equal(JSON.parse(original.data).manifest, undefined);
    if (conversationId) {
        const [input] = c.inspectConversationInputs(conversationId);
        assert.equal(input.text, message);
        assert.equal(input.state, 'INITIAL_RESERVED');
        assert.equal(input.retryEligible, true);
        c.recoverConversationInput({conversationId, inputId: input.inputId, expectedContext: input.fingerprint, action: 'retry'});
    }
    const second = conversationId ? await c.runConversation({conversationId, model})
        : await c.resumeWork({workId: first.workId, model});
    assert.equal(second.status, 'delivered', second.failure ?? second.stderr);
    assert.equal(second.workId, first.workId);
    assert.equal(stream.mock.callCount(), 1);
    assert.equal(c.inspectWork(first.workId).allowance.consumed, 2);
}

test('actual native Pi + readonly captured source + useful scratch experiment and retained producer events', { timeout: 30000 }, async t => {
    const f = await fixture(t, true);
    process.env.TMPDIR = path.join(f.home, 'artifacts');
    const model = {
        provider: 'fixture-controller',
        modelId: 'fixture',
        definition: definition([
            { name: 'read', args: { path: 'calc.txt' } }, { name: 'write', args: { path: 'calc.txt', content: '1' } },
            { name: 'edit', args: { path: 'calc.txt', edits: [{ oldText: '2', newText: '1' }] } },
            { name: 'bash', args: { command: 'echo 1 > /work/calc.txt' } },
            {
                name: 'bash',
                args: { command: 'cp /work/calc.txt /scratch/calc.txt; echo 1 > /scratch/calc.txt; test "$(cat /scratch/calc.txt)" = 1' }
            }
        ])
    };
    const r = await f.controller.startConversation({ projectId: 'P', message: 'Investigate calc; do not implement', model });
    assert.equal(r.status, 'delivered', r.stderr);
    assert.equal(r.kind, 'investigation');
    assert.equal(await fs.readFile(path.join(f.source, 'calc.txt'), 'utf8'), '2');
    assert.ok(r.historyRef);
    const history = await fs.readFile(r.historyRef, 'utf8');
    assert.match(history, /Read-only file system/);
    const db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
    const observations = db.prepare('SELECT data FROM observations WHERE run=?').all(r.runId).map(x => JSON.parse(x.data));
    db.close();
    assert.ok(observations.some(o => o.kind === 'native-event' && o.type === 'agent_settled'));
    assert.ok(observations.some(o => o.kind === 'native-event' && o.type === 'tool_execution_end' && o.isError));
    assert.ok(observations.some(o => o.kind === 'experiment' && o.exitCode === 0));
    assert.equal(observations.some(o => o.kind === 'candidate-verification'), false);
    await assert.rejects(f.controller.resumeWork({ workId: r.workId, command: 'ignored?', model }), e => e.code === 'RESUME_KIND');
    assert.ok(observations.some(o => o.kind === 'native-event' && o.toolName === 'bash' && o.result?.structuredContent));
    await assert.rejects(f.controller.runLocalCheck({ projectId: 'P', command: 'true', continuationCheckpoint: r.workId }), e => e.code === 'RESUME_KIND');
    const failedDefinition = definition([]);
    failedDefinition.streamSimple = (model) => {
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
            const msg = {
                role: 'assistant',
                content: [],
                api: model.api,
                provider: model.provider,
                model: model.id,
                usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                stopReason: 'error',
                errorMessage: 'fixture-auth-error',
                timestamp: Date.now()
            };
            stream.push({ type: 'done', reason: 'error', message: msg });
            stream.end(msg);
        });
        return stream;
    };
    const failed = await f.controller.startConversation({
        projectId: 'P',
        message: 'investigate',
        model: { provider: 'fixture-error', modelId: 'fixture', definition: failedDefinition }
    });
    assert.equal(failed.status, 'unavailable');
    assert.match(failed.stderr, /fixture-auth-error/);
    const retained = await fs.readFile(r.historyRef);
    await fs.writeFile(r.historyRef, '');
    await assert.rejects(f.controller.resumeWork({ workId: r.workId, model }), e => e.code === 'MISSING_HISTORY');
    assert.equal((await fs.stat(r.historyRef)).size, 0);
    await fs.writeFile(r.historyRef, retained);
    let sawPrior = false;
    const follow = definition([]), stream = follow.streamSimple;
    follow.streamSimple = (model, context, options) => {
        sawPrior = JSON.stringify(context).includes('Prior finding F1');
        return stream(model, context, options);
    };
    const resumed = await f.controller.resumeWork({
        workId: r.workId,
        message: 'Follow up without forgetting F1',
        model: { provider: 'fixture-controller', modelId: 'fixture', definition: follow }
    });
    assert.equal(resumed.status, 'delivered', resumed.stderr);
    assert.equal(resumed.historyRef, r.historyRef);
    assert.equal(sawPrior, true);
    assert.notEqual(resumed.runId, r.runId);
    let allocatedWork;
    let modelCalls = 0;
    const beforePromptDefinition = definition([]), normalStream = beforePromptDefinition.streamSimple;
    beforePromptDefinition.streamSimple = (...args) => {
        modelCalls++;
        return normalStream(...args);
    };
    const beforePromptModel = { provider: 'fixture-preprompt', modelId: 'fixture', definition: beforePromptDefinition };
    const originalRecord = f.controller.recordHistory;
    f.controller.recordHistory = function(...args) {
        originalRecord.apply(this, args);
        const db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
        allocatedWork = db.prepare('SELECT work FROM runs WHERE id=?').get(args[0]).work;
        db.close();
        void this.cancelWork({ workId: allocatedWork });
    };
    let beforePrompt;
    try {
        beforePrompt = await f.controller.startConversation({ projectId: 'P', message: 'Cancel before actual prompt admission', model: beforePromptModel });
    } finally { f.controller.recordHistory = originalRecord; }
    assert.equal(beforePrompt.status, 'cancelled');
    assert.equal(modelCalls, 0);
    const allocated = f.controller.inspectWork(allocatedWork);
    assert.equal(allocated.runs[0].data.allocatedNative, true);
    assert.notEqual(allocated.runs[0].data.attainedNative, true);
    assert.notEqual(allocated.runs[0].data.nativeInputObserved, true);
    const recovered = await f.controller.resumeWork({ workId: allocatedWork, model: beforePromptModel });
    assert.equal(recovered.status, 'delivered', recovered.stderr);
    assert.equal(modelCalls, 1);
    assert.equal(f.controller.inspectWork(allocatedWork).allowance.consumed, 2);
    const startedData = f.controller.inspectWork(allocatedWork).runs.at(-1).data;
    assert.equal(startedData.nativeInputObserved, true);
    assert.equal(startedData.attainedNative, true);
    assert.equal(startedData.modelDispatchAttempted, true);
    const checkpointDb = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
    const checkpointRaw = checkpointDb.prepare('SELECT data FROM runs WHERE id=?').get(recovered.runId).data,
        omitted = JSON.parse(checkpointRaw);
    delete omitted.nativeCheckpoint;
    checkpointDb.prepare('UPDATE runs SET data=? WHERE id=?').run(JSON.stringify(omitted), recovered.runId);
    await assert.rejects(f.controller.resumeWork({ workId: allocatedWork, model: beforePromptModel }), e => e.code === 'MISSING_HISTORY');
    checkpointDb.prepare('UPDATE runs SET data=? WHERE id=?').run(checkpointRaw, recovered.runId);
    checkpointDb.close();
    const startedHistory = await fs.readFile(recovered.historyRef);
    await fs.writeFile(recovered.historyRef, '');
    await assert.rejects(f.controller.resumeWork({ workId: allocatedWork, model: beforePromptModel }), e => e.code === 'MISSING_HISTORY');
    assert.equal((await fs.stat(recovered.historyRef)).size, 0);
    await fs.writeFile(recovered.historyRef, startedHistory);
    await fs.rename(r.historyRef, r.historyRef + '.missing');
    await assert.rejects(f.controller.resumeWork({ workId: r.workId, model }), e => e.code === 'MISSING_HISTORY');
    // Pi owns a single artifact root for the process. Exercise both routes in that same installation.
    for (const kind of ['ordinary', 'investigation'])
        await t.test(kind + ' retains the original request when capacity returns to a replaced worktree',
            st => checkRestoredRequest(st, f, kind));
});

test('restart finds pre-copy staging and actual unreturned runtime identity; settlement idempotent', { timeout: 15000 }, async t => {
    const f = await fixture(t, true);
    const first = await f.controller.runLocalCheck({ projectId: 'P', command: 'true' });
    await f.controller.close();
    const { randomUUID } = await import('node:crypto');
    const runId = randomUUID(), staging = path.join(f.home, 'inputs', runId);
    await fs.mkdir(staging, { mode: 0o700 });
    await fs.writeFile(path.join(staging, 'canary'), 'owned');
    const store = new Store(path.join(f.home, 'state/controller.sqlite'));
    store.tx(() => {
        store.run('UPDATE works SET state=?,epoch=epoch+1,generation=generation+1 WHERE id=?', 'ACTIVE', first.workId);
        const w = store.one('SELECT * FROM works WHERE id=?', first.workId);
        store.run('UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind=?', w.lineage, 'execution');
        store.run(
            'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
            runId,
            w.id,
            w.epoch,
            w.generation,
            'RUNTIME_CREATING',
            staging,
            'reserved',
            JSON.stringify({ controllerPid: 2147483000 })
        );
        store.run('INSERT INTO obligations VALUES(?,?,?)', 'O1', w.id, JSON.stringify({ state: 'pending', finding: 'preserved' }));
    });
    store.close();
    const { createScope } = await import('../../dist/execution/container-scope.js');
    const scope = await createScope({
        ...runtimeProfile,
        uid: process.getuid(),
        gid: process.getgid(),
        workRoot: staging,
        stateRoot: path.join(f.home, 'state/runtime'),
        workId: first.workId,
        runId,
        readOnlyWork: true
    });
    const reopened = await openController(f.options);
    try {
        const state = reopened.inspectWork(first.workId);
        assert.equal(state.state, 'INTERRUPTED');
        assert.equal(state.allowance.consumed, 2);
        assert.equal(state.allowance.reserved, 0);
        assert.equal(state.obligations[0].state, 'pending');
        assert.equal((await scope.close()).state, 'removed');
        await assert.rejects(fs.access(staging));
    } finally { await reopened.close(); }
    const again = await openController(f.options);
    try { assert.equal(again.inspectWork(first.workId).allowance.consumed, 2); } finally { await again.close(); }
});

test('two stale-owner contenders leave one owner; crashed recovery guard fails closed', async t => {
    const f = await fixture(t);
    await f.controller.close();
    const state = path.join(f.home, 'state');
    await fs.writeFile(path.join(state, 'owner.json'), JSON.stringify({ pid: 2147483000, nonce: 'dead' }), { mode: 0o600 });
    const attempts = await Promise.allSettled([openController(f.options), openController(f.options)]);
    assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1);
    for (const r of attempts) if (r.status === 'fulfilled') await r.value.close();
    await fs.writeFile(path.join(state, 'recovery.guard'), 'ambiguous', { mode: 0o600 });
    await assert.rejects(openController(f.options), e => e.code === 'OWNER_BUSY');
    await fs.unlink(path.join(state, 'recovery.guard'));
    const healthy = await openController(f.options);
    await healthy.close();
});

test('actual successful late receipt after cancellation is history-only with no current selection', { timeout: 15000 }, async t => {
    const f = await fixture(t, true);
    const { ContainerScope } = await import('../../dist/execution/container-scope.js');
    const original = ContainerScope.prototype.execute;
    let notify, release;
    const observed = new Promise(r => notify = r), gate = new Promise(r => release = r);
    ContainerScope.prototype.execute = async function(...args) {
        const receipt = await original.apply(this, args);
        notify(receipt);
        await gate;
        return receipt;
    };
    try {
        const pending = f.controller.runLocalCheck({ projectId: 'P', command: 'printf REAL_SUCCESS' });
        const receipt = await observed;
        assert.equal(receipt.exitCode, 0);
        const db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
        const workId = db.prepare('SELECT id FROM works').get().id;
        db.close();
        await f.controller.cancelWork({ workId });
        release();
        const result = await pending;
        assert.equal(result.exitCode, 0);
        assert.equal(result.stdout, 'REAL_SUCCESS');
        assert.equal(result.status, 'cancelled');
        const view = f.controller.inspectWork(workId);
        assert.equal(view.state, 'CANCELLED');
        assert.equal(view.currentResult, null);
        assert.equal(view.allowance.consumed, 1);
        assert.equal(view.allowance.reserved, 0);
    } finally {
        release?.();
        ContainerScope.prototype.execute = original;
    }
});

test('exhausted lineage has runnable owner extension without resetting consumed allowance', { timeout: 15000 }, async t => {
    const f = await fixture(t, true);
    const first = await f.controller.runLocalCheck({ projectId: 'P', command: 'true' });
    const db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
    db.prepare('UPDATE budgets SET lim=consumed WHERE kind=?').run('execution');
    db.close();
    await assert.rejects(f.controller.resumeWork({ workId: first.workId }), e => e.code === 'BUDGET_EXHAUSTED');
    const extended = f.controller.extendExecutionAllowance({ workId: first.workId, additional: 1, reason: 'Owner authorizes one retained continuation attempt' });
    assert.equal(extended.allowance.consumed, 1);
    assert.equal(extended.allowance.limit, 2);
    const resumed = await f.controller.resumeWork({ workId: first.workId });
    assert.equal(resumed.status, 'succeeded');
    assert.equal(f.controller.inspectWork(first.workId).allowance.consumed, 2);
});

test('whole attained manifest omission blocks resume; invalid capture profile allocates no attempt', { timeout: 15000 }, async t => {
    const f = await fixture(t, true);
    await assert.rejects(f.controller.registerProject({ id: 'bad', sourceRoot: f.source, captureProfile: { maxBytes: -1 } }), /invalid capture/);
    assert.equal(f.controller.listProjects().length, 1);
    const r = await f.controller.runLocalCheck({ projectId: 'P', command: 'true' });
    const db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
    const raw = db.prepare('SELECT data FROM runs WHERE id=?').get(r.runId).data, data = JSON.parse(raw);
    assert.equal(data.attainedCapture, true);
    delete data.manifest;
    db.prepare('UPDATE runs SET data=? WHERE id=?').run(JSON.stringify(data), r.runId);
    await assert.rejects(f.controller.resumeWork({ workId: r.workId }), e => e.code === 'MISSING_MANIFEST');
    assert.equal(f.controller.inspectWork(r.workId).allowance.consumed, 1);
    db.prepare('UPDATE runs SET data=? WHERE id=?').run(raw, r.runId);
    db.close();
    assert.equal((await f.controller.resumeWork({ workId: r.workId })).status, 'succeeded');
});



test('unknown actual cleanup cannot return success; exact journal recovery retains exit and allowance', { timeout: 20000 }, async t => {
    const f = await fixture(t, true);
    const { ContainerScope } = await import('../../dist/execution/container-scope.js');
    const original = ContainerScope.prototype.close;
    ContainerScope.prototype.close = function() {
        return Promise.resolve({ state: 'quarantined', containerId: this.containerId, reason: 'injected unavailable cleanup observation' });
    };
    let result;
    try { result = await f.controller.runLocalCheck({ projectId: 'P', command: 'printf UNKNOWN_RECEIPT' }); } finally { ContainerScope.prototype.close = original; }
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, 'UNKNOWN_RECEIPT');
    assert.equal(result.cleanup, 'quarantined');
    assert.equal(result.status, 'unavailable');
    assert.equal(f.controller.inspectWork(result.workId).state, 'UNKNOWN');
    assert.equal(f.controller.inspectWork(result.workId).currentResult, null);
    const held = f.controller.inspectLocalCheck(result.workId);
    assert.equal(localCheckNeedsRecovery(held), true);
    await assert.rejects(f.controller.resumeOwnerLocalCheck({ expected: held }, () => {}), /unsettled/);
    await f.controller.close();
    const reopened = await openController(f.options);
    try {
        const state = reopened.inspectWork(result.workId);
        assert.equal(state.state, 'INTERRUPTED');
        assert.equal(state.allowance.consumed, 1);
        assert.equal(state.allowance.reserved, 0);
        const recovered = reopened.inspectLocalCheck(result.workId);
        assert.equal(recovered.latestRun.runId, result.runId);
        assert.equal(recovered.latestRun.cleanup, 'removed');
        assert.equal(localCheckNeedsRecovery(recovered), false);
        await assert.rejects(reopened.resumeOwnerLocalCheck({ expected: held }, () => {}), /changed/);
        const repaired = await reopened.resumeWork({ workId: result.workId });
        assert.equal(repaired.status, 'succeeded');
        assert.equal(repaired.cleanup, 'removed');
        assert.equal(reopened.inspectWork(result.workId).allowance.consumed, 2);
    } finally { await reopened.close(); }
});

// A killed Pi writer can leave a catalog lock until its 30-second stale interval.
// One test deadline spans both crash points and both resumes. Each step ends on IPC and exit.
test('real hard crash before checkpoint commit and after provider entry recovers same native context',
    { timeout: 180_000 }, async t => {
        const f = await fixture(t, true);
        await f.controller.close();

        async function step(mode, workId) {
            const args = [f.home, f.source, mode, ...(workId ? [workId] : [])];
            const child = fork(path.resolve('tests/controller/native-crash-child.mjs'), args, {
                stdio: ['ignore', 'ignore', 'pipe', 'ipc'], signal: t.signal, killSignal: 'SIGKILL'
            });
            let stderr = '';
            child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
            const ready = Promise.withResolvers();
            child.once('message', ready.resolve);
            child.once('error', ready.reject);
            const closed = new Promise(resolve => child.once('close', (code, signal) => {
                ready.reject(Error(`Native step ${mode} exited before reporting (${signal ?? code}): ${stderr}`));
                resolve({ code, signal });
            }));
            try {
                const message = await ready.promise;
                if (mode === 'resume') {
                    assert.equal(message.stage, 'resumed');
                    assert.deepEqual(await closed, { code: 0, signal: null }, stderr);
                } else {
                    assert.equal(message.stage, mode);
                    assert.ok(child.kill('SIGKILL'));
                    assert.deepEqual(await closed, { code: null, signal: 'SIGKILL' }, stderr);
                }
                return message;
            } finally {
                if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
                await closed;
            }
        }

        try {
            for (const mode of ['before-commit', 'provider-entered']) {
                const announced = await step(mode);
                let db = new DatabaseSync(path.join(f.home, 'state/controller.sqlite'));
                let before;
                try {
                    before = JSON.parse(db.prepare('SELECT data FROM runs WHERE id=?').get(announced.runId).data);
                    assert.equal(before.nativeInputObserved, true);
                    assert.equal(before.modelDispatchAttempted === true, mode === 'provider-entered');
                    if (mode === 'before-commit') assert.equal(before.nativeCheckpoint, undefined); else assert.ok(before.nativeCheckpoint.leafId);
                    db.prepare('INSERT INTO obligations VALUES(?,?,?)').run('pending-' + mode, announced.workId, JSON.stringify({ state: 'pending', finding: 'O1' }));
                } finally { db.close(); }
                const oldHistory = before.historyRef;
                assert.ok((await fs.stat(oldHistory)).size > 0);
                const reconciled = await openController(f.options);
                try {
                    assert.equal(reconciled.inspectWork(announced.workId).state, 'INTERRUPTED');
                    assert.equal(reconciled.inspectWork(announced.workId).allowance.consumed, 1);
                    assert.equal(reconciled.inspectWork(announced.workId).allowance.reserved, 0);
                    if (mode === 'before-commit') {
                        const originalHistory = await fs.readFile(oldHistory);
                        await fs.writeFile(oldHistory, originalHistory.toString().replaceAll('F1 retained owner input before hard crash', 'unrelated source input'));
                        await assert.rejects(reconciled.resumeWork({ workId: announced.workId, model: {} }), e => e.code === 'MISSING_HISTORY');
                        assert.equal(reconciled.inspectWork(announced.workId).allowance.consumed, 1);
                        await fs.writeFile(oldHistory, originalHistory);
                    }
                } finally { await reconciled.close(); }
                const resumed = await step('resume', announced.workId);
                assert.equal(resumed.result.status, 'delivered', resumed.result.stderr);
                assert.equal(resumed.result.historyRef, oldHistory);
                assert.equal(resumed.sawPrior, true);
                assert.notEqual(resumed.result.runId, announced.runId);
                const final = await openController(f.options);
                try {
                    const state = final.inspectWork(announced.workId);
                    assert.equal(state.allowance.consumed, 2);
                    assert.equal(state.allowance.reserved, 0);
                    assert.equal(state.obligations[0].state, 'pending');
                    const prior = state.runs.find(r => r.id === announced.runId);
                    if (mode === 'before-commit') assert.equal(prior.data.nativeRecovery.kind, 'observed-partial-history');
                } finally { await final.close(); }
            }

        } catch (error) {
            // Reopen only after the child has stopped. Keep its journal even on a failed test.
            const recovery = await openController(f.options);
            await recovery.close();
            throw error;
        }
    });
