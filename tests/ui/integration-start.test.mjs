import test from 'node:test';
import assert from 'node:assert/strict';
import { browseFirstIntegration } from '../../dist/ui/integration-start-browser.js';
import { browseIntegrationDelegation } from '../../dist/ui/integration-delegation-browser.js';
import { nativePreparationMs } from './integration-preparation-timeouts.mjs';
import { firstWorld, firstChoices, remoteContext } from './integration-start-fixture.mjs';
import { readCommand as readRepositoryCommand, waitForStep, settleAtBarrier } from './integration-command-fixture.mjs';
import { snapshot } from '../controller/integration-registry-fixture.mjs';
import { receiverSnapshot } from './integration-read-fixture.mjs';

const readCommand = (f, choices, inputs = [], extra = {}) => readRepositoryCommand(f, choices, inputs, {
    acceptReviewPages: title => title !== 'First integration preparation retained', ...extra
});
const request = f => ({
    workId: f.workId,
    targetId: f.target,
    model: f.model,
    expectedContext: f.c.inspectFirstIntegrationPreparation(f.workId, f.target).contextFingerprint
});

for (const [action, browse, label] of [
    ['preparation', browseFirstIntegration, 'BLOCKED · w'],
    ['delegation', browseIntegrationDelegation, 'Held work · BLOCKED · w'],
]) {
    test(action + ' refreshes the selected page and rejects a changed work before review', async () => {
        const work = { workId: 'w', recordedPhase: 'BLOCKED', eligible: false, fingerprint: 'displayed' };
        const changed = { ...work, fingerprint: 'changed' };
        const pages = [], choices = ['Older work', 'Refresh work list', 'Newer work', label];
        const controller = {
            listIntegrationDelegationWorks(target, { before, limit }) {
                assert.equal(target, 'receiver');
                assert.equal(limit, 25);
                pages.push(before);
                return before ? { works: [], nextCursor: null } : { works: [work], nextCursor: 'cursor' };
            },
            inspectIntegrationDelegation: () => changed,
            inspectFirstIntegrationPreparation: () => ({ delegation: changed }),
        };
        const host = {
            guard() {},
            navigate: () => assert.fail('Unexpected navigation'),
            async choose(title, rows) {
                assert.ok(!rows.some(row => row.includes('/change start')), title);
                const choice = choices.shift();
                assert.ok(rows.includes(choice), title);
                return choice;
            },
        };
        await assert.rejects(browse(host, controller, 'receiver'), /work changed; refresh its list/);
        assert.deepEqual(pages, [undefined, 'cursor', 'cursor', undefined]);
    });

    test(action + ' returns the navigation outcome when starting from an empty first page', async () => {
        const controller = { listIntegrationDelegationWorks: () => ({ works: [], nextCursor: null }) };
        const host = {
            guard() {},
            async choose(_title, rows) { return rows.find(row => row.endsWith('/change start')); },
            async navigate(command) { assert.equal(command, '/change start'); return 'navigated'; },
        };
        assert.equal(await browse(host, controller, 'receiver'), 'navigated');
    });
}

test('public first preparation reaches native RESERVED under explicit synthetic procedure without work/grant reset or send', async t => {
    const f = await firstWorld(t),
        work = f.c.store.one('SELECT * FROM works WHERE id=?', f.workId),
        grant = f.c.store.one('SELECT * FROM effect_delegations WHERE root=?', f.workId),
        bytes = await receiverSnapshot(f.receiver),
        before = f.c.store.one("SELECT * FROM budgets WHERE lineage=? AND kind='execution'", f.workId),
        h = readCommand(f, firstChoices(f), [], { model: f.model });
    await h.run();
    await h.ui.close();
    const rows = f.c.store.all('SELECT id FROM effect_operations');
    assert.equal(rows.length, 1);
    const result = f.c.inspectEffect(rows[0].id);
    assert.equal(result.phase, 'RESERVED', JSON.stringify(result));
    assert.ok(result.integrationCommit);
    assert.deepEqual(f.c.store.one('SELECT * FROM works WHERE id=?', f.workId), work);
    assert.deepEqual(f.c.store.one('SELECT * FROM effect_delegations WHERE root=?', f.workId), grant);
    assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.workId).consumed, before.consumed + 1);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
    assert.deepEqual(await receiverSnapshot(f.receiver), bytes);
    f.pass();
});

test('genuine missing procedure refuses before first allocation or any allowance charge', async t => {
    const f = await firstWorld(t, { procedure: false }),
        before = snapshot(f.c),
        h = readCommand(f, firstChoices(f), [], { model: f.model });
    await assert.rejects(h.run(), /procedure|evidence|ready|criteria|verification|standing/i);
    await h.ui.close();
    assert.equal(snapshot(f.c), before);
    f.pass();
});

test('default Back and per-attempt Git cancellation leave no original or work spend', async t => {
    const f = await firstWorld(t), before = snapshot(f.c), back = firstChoices(f);
    back[4] = 'Back without preparation';
    let h = readCommand(f, back, [], { model: f.model });
    await h.run();
    await h.ui.close();
    assert.equal(snapshot(f.c), before);
    f.c.options.effectsProfile = undefined;
    h = readCommand(f, firstChoices(f), [], { model: f.model });
    await h.run();
    await h.ui.close();
    assert.equal(snapshot(f.c), before);
    f.pass();
});

for (const phase of ['REFUSED', 'CONFIRMED', 'UNAVAILABLE']) {
    test('existing ' + phase + ' original reaches its retained browser without alias allocation', async t => {
        const f = await firstWorld(t), id = f.c.effects.allocate(f.workId, f.target, f.evidence);
        if (phase === 'UNAVAILABLE') f.c.store.run('UPDATE effect_operations SET data=? WHERE id=?', '{malformed', id);
        else f.c.store.run('UPDATE effect_operations SET phase=? WHERE id=?', phase, id);
        const before = snapshot(f.c),
            choices = [
                'Integration targets', 'local-git', 'Prepare first integration for owner work',
                (_title, rows) => rows.find(row => row.includes(f.workId)),
                (_title, rows) => rows.find(row => row.includes(id)),
                ...phase === 'UNAVAILABLE' ? [] : ['Back without action'], 'Back', 'Back', 'Back', 'Close'
            ],
            h = readCommand(f, choices, [], { model: f.model });
        await h.run();
        await h.ui.close();
        assert.equal(snapshot(f.c), before);
        assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 1);
        f.pass();
    });
}

for (const drift of ['source', 'candidate', 'target', 'grant', 'model', 'operation']) {
    test('first preparation rechecks ' + drift + ' after async evidence before allocation', async t => {
        const f = await firstWorld(t), input = request(f);
        let current = true, created;
        f.c.changeCore.currentEvidence = async () => {
            if (drift === 'source') current = false;
            if (drift === 'candidate') f.c.store.run("UPDATE change_state SET phase='BASE_CAPTURED' WHERE work=?", f.workId);
            if (drift === 'target') f.c.store.run("UPDATE effect_targets SET data=json_set(data,'$.basisCommit',?) WHERE id=?", '0'.repeat(40), f.target);
            if (drift === 'grant') f.c.store.run('UPDATE effect_delegations SET epoch=epoch+1 WHERE root=?', f.workId);
            if (drift === 'model') f.c.store.run(
                "UPDATE works SET data=json_set(data,'$.applicationModelBaseline',json(?)) WHERE id=?",
                JSON.stringify({
                    version: 1,
                    revision: 9,
                    choice: { kind: 'managed', provider: 'openai', modelId: 'new-binding', thinkingLevel: 'off' },
                    source: { kind: 'explicit-app-entry' }
                }),
                f.workId
            );
            if (drift === 'operation') created = f.c.effects.allocate(f.workId, f.target, f.evidence);
            return f.evidence;
        };
        const runs = f.c.store.all('SELECT * FROM runs');
        await assert.rejects(
            f.c.prepareFirstIntegration(input, () => { if (!current) throw Error('Original source changed'); }),
            drift === 'model' ? /APPLICATION_MODEL_UNAVAILABLE: retained application work requires its exact operation binding/ : /changed/
        );
        assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, created ? 1 : 0);
        assert.deepEqual(f.c.store.all('SELECT * FROM runs'), runs);
        f.pass();
    });
}

test('two first preparations reserve exactly one original and one native attempt', { timeout: nativePreparationMs }, async t => {
    const f = await firstWorld(t), input = request(f);
    let release, enter, count = 0;
    const held = new Promise(resolve => release = resolve), entered = new Promise(resolve => enter = resolve);
    f.c.changeCore.currentEvidence = async () => {
        if (++count <= 2) {
            if (count === 2) enter();
            await held;
        }
        return f.evidence;
    };
    const before = f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.workId).consumed,
        tasks = [f.c.prepareFirstIntegration(input), f.c.prepareFirstIntegration(input)];
    const results = await settleAtBarrier(tasks, entered, release);
    assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 1);
    assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.workId).consumed, before + 1);
    f.pass();
});

test('allocation transaction repeats source guard before inserting the first operation', async t => {
    const f = await firstWorld(t), input = request(f), tx = f.c.store.tx.bind(f.c.store);
    let current = true;
    f.c.store.tx = fn => tx(() => {
        current = false;
        return fn();
    });
    await assert.rejects(f.c.prepareFirstIntegration(input, () => { if (!current) throw Error('Final original source changed'); }), /source changed/);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 0);
    f.pass();
});

for (const stage of ['trust', 'evidence']) {
    test('controller close joins first ' + stage + ' continuation and prevents late allocation', async t => {
        const f = await firstWorld(t), input = request(f);
        let enter, release;
        const entered = new Promise(resolve => enter = resolve), held = new Promise(resolve => release = resolve);
        if (stage === 'trust') {
            const trust = f.c.effects.trustedProfile.bind(f.c.effects);
            f.c.effects.trustedProfile = async (...args) => {
                const result = await trust(...args);
                enter();
                await held;
                return result;
            };
        } else f.c.changeCore.currentEvidence = async () => {
            enter();
            await held;
            return f.evidence;
        };
        const task = f.c.prepareFirstIntegration(input);
        await waitForStep(task, entered);
        let settled = false;
        const closing = f.c.close().then(() => settled = true);
        const joined = Promise.allSettled([task, closing]);
        try {
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(settled, false, 'Close must join the actual admitted pure-read continuation');
            assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 0);
        } finally {
            release();
            await joined;
        }
        await assert.rejects(task);
        await closing;
        assert.equal(settled, true);
        f.pass();
    });
}

test('post-allocation native failure preserves the only original and never creates a replacement', async t => {
    const f = await firstWorld(t), input = request(f), client = f.c.effects.client;
    f.c.effects.client = async () => { throw Error('Controlled original native factory failure'); };
    const result = await f.c.prepareFirstIntegration(input);
    f.c.effects.client = client;
    assert.equal(result.phase, 'REFUSED');
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 1);
    const context = f.c.inspectFirstIntegrationPreparation(f.workId, f.target);
    assert.equal(context.originals[0].id, result.operationId);
    await assert.rejects(f.c.prepareFirstIntegration({ ...input, expectedContext: context.contextFingerprint }), /original|Recover|producer|work must/i);
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 1);
    f.pass();
});

test('unknown target transmission from another work holds first allocation', async t => {
    const f = await firstWorld(t), other = await f.c.beginChange({ projectId: 'P', request: 'Other original target work' });
    f.c.delegateIntegration({ workId: other.workId, targetId: f.target, mode: 'ordinary', operationLimit: 1 });
    const original = f.c.effects.allocate(other.workId, f.target, { ...f.evidence, workId: other.workId });
    f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN' WHERE id=?", original);
    const context = f.c.inspectFirstIntegrationPreparation(f.workId, f.target), before = snapshot(f.c);
    assert.ok(context.targetHolds.some(row => row.id === original));
    await assert.rejects(f.c.prepareFirstIntegration({ ...request(f), expectedContext: context.contextFingerprint }), /Target has unresolved/);
    assert.equal(snapshot(f.c), before);
    f.pass();
});

for (const close of [false, true]) {
    test('first native derived candidate uses captured subject and joins controlled drive; close=' + close, { timeout: nativePreparationMs }, async t => {
        const f = await firstWorld(t), { remoteContext } = await import('./integration-start-fixture.mjs');
        await remoteContext(f);
        const baseline = {
            version: 1,
            revision: 7,
            choice: { kind: 'managed', provider: 'openai', modelId: 'captured-first-subject', thinkingLevel: 'off' },
            source: { kind: 'explicit-app-entry' }
        };
        f.c.store.run("UPDATE works SET data=json_set(data,'$.applicationModelBaseline',json(?)) WHERE id=?", JSON.stringify(baseline), f.workId);
        f.c.installApplicationModelResolver({
            resolveRole() { throw Error('Controlled drive must not resolve a model'); },
            resolveConversation() { throw Error('No conversation model dispatch'); }
        }, { resumeAuthorized: false });
        let enter, drives = 0;
        const entered = new Promise(resolve => enter = resolve);
        f.c.changeCore.drive = async options => {
            drives++;
            assert.deepEqual(options.applicationModel, { version: 1, baselineRevision: 7 });
            assert.equal(options.model, undefined);
            assert.ok(options.signal);
            const candidate = f.c.changeCore.version(f.c.inspectChange(f.workId).candidateVersion);
            assert.notEqual(candidate.id, f.evidence.versions.candidate);
            enter();
            if (close) await new Promise((resolve, reject) => options.signal.aborted
                ? reject(options.signal.reason)
                : options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
            f.evidence.versions.candidate = candidate.id;
            f.evidence.candidateDigest = candidate.hash;
            return { reviewReady: true };
        };
        const h = readCommand(f, firstChoices(f), [], { model: f.model }), task = h.run();
        void task.catch(() => {});
        if (close) {
            await Promise.race([entered, task.then(() => { throw Error('No actual derived drive reached'); })]);
            await h.ui.close();
            await Promise.allSettled([task]);
        } else {
            await task;
            await h.ui.close();
        }
        assert.equal(drives, 1);
        const op = f.c.store.one('SELECT id FROM effect_operations');
        assert.equal(f.c.inspectEffect(op.id).phase, close ? 'REFUSED' : 'RESERVED');
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM runs WHERE reservation='reserved'").n, 0);
        f.pass();
    });
}

test('large settled target history stays in SQL while first preparation remains bounded and useful', { timeout: nativePreparationMs }, async t => {
    const f = await firstWorld(t),
        other = await f.c.beginChange({ projectId: 'P', request: 'Controlled settled historical corpus; no actual send claim' });
    f.c.delegateIntegration({ workId: other.workId, targetId: f.target, mode: 'ordinary', operationLimit: 100 });
    const grant = f.c.store.one('SELECT id FROM effect_delegations WHERE root=? AND target=?', other.workId, f.target),
        data = JSON.stringify({ kind: 'local-git', evidence: { ...f.evidence, workId: other.workId }, historicalDiagnostic: 'x'.repeat(512 * 1024) });
    for (let i = 0; i < 100; i++) f.c.store.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)', 'historical-' + i, other.workId, f.target, grant.id, 'CONFIRMED', data);
    const all = f.c.store.all.bind(f.c.store);
    f.c.store.all = (...args) => {
        const rows = all(...args);
        assert.ok(
            rows.reduce((sum, row) => sum + (typeof row.data === 'string' ? Buffer.byteLength(row.data) : 0), 0) <= 2 * 1024 * 1024,
            'A consumer bulk-transferred settled target history'
        );
        return rows;
    };
    const context = f.c.inspectFirstIntegrationPreparation(f.workId, f.target);
    assert.equal(context.eligible, true);
    assert.ok(JSON.stringify(context).length < 32768);
    const result = await f.c.prepareFirstIntegration({ ...request(f), expectedContext: context.contextFingerprint });
    assert.equal(result.phase, 'RESERVED', JSON.stringify(result));
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 101);
    f.pass();
});

test('oversized foreign phase is a bounded target hold, never an operand transferred to the UI', async t => {
    const f = await firstWorld(t),
        other = await f.c.beginChange({ projectId: 'P', request: 'Controlled unavailable historical scalar' });
    f.c.delegateIntegration({ workId: other.workId, targetId: f.target, mode: 'ordinary', operationLimit: 1 });
    const id = f.c.effects.allocate(other.workId, f.target, { ...f.evidence, workId: other.workId });
    f.c.store.run('UPDATE effect_operations SET phase=? WHERE id=?', 'x'.repeat(2 * 1024 * 1024), id);
    const context = f.c.inspectFirstIntegrationPreparation(f.workId, f.target);
    assert.equal(context.eligible, false);
    assert.equal(context.targetHolds[0].id, id);
    assert.equal(context.targetHolds[0].phase, null);
    assert.ok(JSON.stringify(context).length < 32768);
    f.pass();
});



test('first preparation uses the captured legacy model after the caller changes its selector during Git trust', async t => {
    const f = await firstWorld(t);
    await remoteContext(f);
    const input = request(f), selectedId = f.model.modelId, trust = f.c.effects.trustedProfile.bind(f.c.effects);
    let drives = 0;
    f.c.effects.trustedProfile = async (...args) => {
        const profile = await trust(...args);
        f.model.modelId = 'later-caller-mutation';
        return profile;
    };
    f.c.changeCore.drive = async options => {
        drives++;
        assert.equal(options.model.modelId, selectedId);
        assert.notEqual(options.model, f.model);
        const candidate = f.c.changeCore.version(f.c.inspectChange(f.workId).candidateVersion);
        assert.notEqual(candidate.id, f.evidence.versions.candidate);
        f.evidence.versions.candidate = candidate.id;
        f.evidence.candidateDigest = candidate.hash;
        return { reviewReady: true };
    };
    const prepared = await f.c.prepareFirstIntegration(input);
    assert.equal(f.model.modelId, 'later-caller-mutation');
    assert.equal(drives, 1);
    assert.equal(prepared.phase, 'RESERVED', JSON.stringify(prepared));
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 1);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
    f.pass();
});
