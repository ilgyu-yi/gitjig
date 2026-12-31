import test from 'node:test';
import assert from 'node:assert/strict';
import { nativePreparationMs } from './integration-preparation-timeouts.mjs';
import { integrationWorld, snapshot } from '../controller/integration-registry-fixture.mjs';
import { readCommand as readRepositoryCommand } from './integration-command-fixture.mjs';
import { preparationWorld as world, candidateWorld, capturedSubject } from './integration-prepare-fixture.mjs';

const readCommand = (f, choices, inputs = [], extra = {}) => readRepositoryCommand(f, choices, inputs, { acceptReviewPages: true, ...extra });

const choices = [
    'Retained integrations', 'local-git', 'Review original integration preparation',
    'Prepare this original integration', 'Back without action', 'Back', 'Close'
];

for (const configured of [true, false]) {
    test('reviewed original preparation reaches real native no-delta projection without send; configured=' + configured, async t => {
        const f = await world(t);
        if (!configured) f.c.effects.h.options.effectsProfile = undefined;
        const before = f.c.inspectIntegrationPreparation(f.op.operationId),
            old = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', f.op.operationId),
            h = readCommand(f, [...choices], configured ? [] : [f.git], { model: f.model });
        await h.run();
        await h.ui.close();
        const result = f.c.inspectEffect(f.op.operationId);
        assert.equal(result.phase, 'REFUSED', JSON.stringify(result));
        assert.match(result.blocked.join(' '), /No agent publication delta/);
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
        assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.op.workId).consumed, before.context.execution.consumed + 1);
        const current = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', f.op.operationId);
        for (const key of ['id', 'work', 'target', 'grant_id']) assert.equal(current[key], old[key]);
        const run = f.c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', f.op.workId).at(-1);
        assert.equal(JSON.parse(run.data).cleanup, 'removed');
        assert.equal(JSON.parse(run.data).retainedIntegrationRead, undefined);
        assert.equal(f.c.effects.h.options.effectsProfile === undefined, !configured);
        f.pass();
    });
}

test('original preparation Back and executable cancellation leave every table unchanged', async t => {
    const f = await world(t),
        before = snapshot(f.c),
        back = readCommand(f, [...choices.slice(0, 3), 'Back without preparation', 'Back without action', 'Back', 'Close'], [], { model: f.model });
    await back.run();
    await back.ui.close();
    assert.equal(snapshot(f.c), before);
    f.c.effects.h.options.effectsProfile = undefined;
    const cancel = readCommand(f, [...choices], [], { model: f.model });
    await cancel.run();
    await cancel.ui.close();
    assert.equal(snapshot(f.c), before);
    f.pass();
});

test('genuine missing current procedure refuses before original mutation or native admission', async t => {
    const f = await world(t, { procedure: false }),
        context = f.c.inspectIntegrationPreparation(f.op.operationId),
        before = snapshot(f.c);
    await assert.rejects(f.c.prepareRetainedIntegration({
        workId: f.op.workId,
        targetId: f.op.targetId,
        operationId: f.op.operationId,
        model: f.model,
        expectedContext: context.contextFingerprint
    }));
    assert.equal(snapshot(f.c), before);
    f.pass();
});

for (const stage of ['trust', 'evidence']) {
    test('reviewed source drift during ' + stage + ' refuses with no original mutation', async t => {
        const f = await world(t);
        let current = true;
        if (stage === 'trust') {
            const trust = f.c.effects.trustedProfile.bind(f.c.effects);
            f.c.effects.trustedProfile = async (...args) => {
                const profile = await trust(...args);
                current = false;
                return profile;
            };
        } else f.c.changeCore.currentEvidence = async () => {
            current = false;
            return f.evidence;
        };
        const before = snapshot(f.c), h = readCommand(f, [...choices], [], { model: f.model, isCurrent: () => current });
        await assert.rejects(h.run(), /source changed/);
        await h.ui.close();
        assert.equal(snapshot(f.c), before);
        f.pass();
    });
}

test('reviewed candidate drift while current evidence loads refuses before touching original', async t => {
    const f = await world(t), context = f.c.inspectIntegrationPreparation(f.op.operationId);
    f.c.changeCore.currentEvidence = async () => {
        f.c.store.run("UPDATE change_state SET phase='CANDIDATE_CAPTURED' WHERE work=?", f.op.workId);
        return f.evidence;
    };
    const op = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', f.op.operationId),
        runs = f.c.store.all('SELECT * FROM runs');
    await assert.rejects(
        f.c.prepareRetainedIntegration({
            workId: f.op.workId,
            targetId: f.op.targetId,
            operationId: f.op.operationId,
            model: f.model,
            expectedContext: context.contextFingerprint
        }),
        /context changed/
    );
    assert.deepEqual(f.c.store.one('SELECT * FROM effect_operations WHERE id=?', f.op.operationId), op);
    assert.deepEqual(f.c.store.all('SELECT * FROM runs'), runs);
    f.pass();
});

test('source guard runs again inside candidate-adoption transaction after actual asynchronous freeze', async t => {
    const f = await world(t), base = f.c.changeCore.version(f.evidence.versions.base), before = snapshot(f.c);
    let calls = 0;
    await assert.rejects(
        f.c.changeCore.adoptDerivedCandidate({
            workId: f.op.workId, expectedEvidence: f.evidence, kind: 'publication-projection',
            artifact: base.artifact, manifest: base.data.manifest, digest: base.hash,
            producerOperationId: f.op.operationId, predecessorCandidate: base.id,
            native: {
                baseVersion: base.id,
                targetId: f.op.targetId,
                targetFingerprint: 'synthetic',
                basisCommit: f.basis,
                headCommit: f.basis,
                tree: 'synthetic',
                receiptId: 'synthetic'
            },
            effectiveDifferences: [], publicationInventory: ['file.txt']
        }, {
            validate: () => {
                calls++;
                if (calls === 2) throw Error('Original source changed during freeze');
            }
        }),
        /source changed during freeze/
    );
    assert.equal(calls, 2);
    assert.equal(snapshot(f.c), before);
    f.pass();
});

test('nonempty native candidate projection/materialization reaches RESERVED without sending or inventing engine evidence', async t => {
    const f = await candidateWorld(t), before = f.c.inspectIntegrationPreparation(f.op.operationId);
    f.c.changeCore.drive = () => { throw Error('Unexpected model drive for unchanged effective candidate'); };
    const h = readCommand(f, [...choices], [], { model: f.model });
    await h.run();
    await h.ui.close();
    const result = f.c.inspectEffect(f.op.operationId);
    assert.equal(result.phase, 'RESERVED', JSON.stringify(result));
    assert.ok(result.integrationCommit);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
    assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.op.workId).consumed, before.context.execution.consumed + 1);
    f.pass();
});

for (const close of [false, true]) {
    test('real derived native context adopts candidate then controlled same-subject drive; close=' + close, { timeout: nativePreparationMs }, async t => {
        const f = await candidateWorld(t, { derived: true }), baseline = capturedSubject(f);
        f.c.installApplicationModelResolver({
            resolveRole() { throw Error('Synthetic drive must not resolve a model'); },
            resolveConversation() { throw Error('No conversation model dispatch'); }
        }, { resumeAuthorized: false });
        const before = f.c.inspectIntegrationPreparation(f.op.operationId), h = readCommand(f, [...choices], [], { model: f.model });
        let enter, drives = 0;
        const entered = new Promise(resolve => enter = resolve);
        f.c.changeCore.drive = async options => {
            drives++;
            assert.equal(options.workId, f.op.workId);
            assert.deepEqual(options.applicationModel, { version: 1, baselineRevision: baseline.revision });
            assert.equal(options.model, undefined);
            assert.notEqual(baseline.choice.modelId, f.model.modelId);
            assert.ok(options.signal);
            const candidate = f.c.changeCore.version(f.c.inspectChange(f.op.workId).candidateVersion);
            assert.notEqual(candidate.id, f.evidence.versions.candidate);
            enter();
            if (close) await new Promise((resolve, reject) => {
                if (options.signal.aborted) reject(options.signal.reason);
                else options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
            });
            f.evidence.versions.candidate = candidate.id;
            f.evidence.candidateDigest = candidate.hash;
            return { reviewReady: true };
        };
        const task = h.run();
        void task.catch(() => {});
        if (close) {
            await Promise.race([
                entered,
                task.then(() => {
                    throw Error('Preparation ended before derived drive: ' + JSON.stringify(f.c.inspectEffect(f.op.operationId)));
                })
            ]);
            await h.ui.close();
            await Promise.allSettled([task]);
        } else {
            await task;
            await h.ui.close();
        }
        assert.equal(drives, 1);
        const result = f.c.inspectEffect(f.op.operationId);
        assert.equal(result.phase, close ? 'REFUSED' : 'RESERVED', JSON.stringify(result));
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
        assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.op.workId).consumed, before.context.execution.consumed + 1);
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM runs WHERE reservation='reserved'").n, 0);
        f.pass();
    });
}

test('bounded preparation inspection does not dereference unrelated historical role/version payloads', async t => {
    const f = await world(t), run = f.c.store.one('SELECT id FROM runs WHERE work=? LIMIT 1', f.op.workId).id;
    f.c.store.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', 'large-unrelated-launch', f.op.workId, run, 'reviewer', 1, 'FAILED', 'released', 'x'.repeat(2 ** 20));
    f.c.changeCore.inspect = () => { throw Error('Unbounded full change inspector must not run'); };
    const context = f.c.inspectIntegrationPreparation(f.op.operationId);
    assert.equal(context.reviewed.work.id, f.op.workId);
    assert.equal(context.current.recordedPhase, 'BASE_CAPTURED');
    f.pass();
});

test('held, exhausted and previously handed-off originals cannot use preparation admission', async t => {
    const f = await world(t),
        request = () => ({
            workId: f.op.workId,
            targetId: f.op.targetId,
            operationId: f.op.operationId,
            model: f.model,
            expectedContext: f.c.inspectIntegrationPreparation(f.op.operationId).contextFingerprint
        });
    f.c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?", f.op.workId);
    let before = snapshot(f.c);
    await assert.rejects(f.c.prepareRetainedIntegration(request()), /Recover original work/);
    assert.equal(snapshot(f.c), before);
    f.c.store.run("UPDATE works SET state='ACTIVE' WHERE id=?", f.op.workId);
    f.c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'", f.op.workId);
    before = snapshot(f.c);
    await assert.rejects(f.c.prepareRetainedIntegration(request()), /allowance exhausted/);
    assert.equal(snapshot(f.c), before);
    f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.dispatchRun',json('null')) WHERE id=?", f.op.operationId);
    before = snapshot(f.c);
    assert.throws(() => f.c.inspectIntegrationPreparation(f.op.operationId), /unsent original/);
    assert.equal(snapshot(f.c), before);
    f.pass();
});

test('two reviewed preparations across asynchronous evidence admit only one original native attempt', { timeout: nativePreparationMs }, async t => {
    const f = await candidateWorld(t), context = f.c.inspectIntegrationPreparation(f.op.operationId);
    let release, count = 0, enter;
    const held = new Promise(resolve => release = resolve), entered = new Promise(resolve => enter = resolve);
    f.c.changeCore.currentEvidence = async () => {
        if (++count <= 2) {
            if (count === 2) enter();
            await held;
        }
        return f.evidence;
    };
    const request = {
        workId: f.op.workId,
        targetId: f.op.targetId,
        operationId: f.op.operationId,
        model: f.model,
        expectedContext: context.contextFingerprint
    },
        tasks = [f.c.prepareRetainedIntegration(request), f.c.prepareRetainedIntegration(request)];
    for (const task of tasks) void task.catch(() => {});
    await entered;
    release();
    const results = await Promise.allSettled(tasks);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter(result => result.status === 'rejected').length, 1);
    assert.equal(f.c.inspectEffect(f.op.operationId).phase, 'RESERVED');
    assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.op.workId).consumed, context.context.execution.consumed + 1);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
    f.pass();
});

test('actual original cancellation and explicit public owner revival leave stale-grant preparation pure', async t => {
    const f = await candidateWorld(t);
    capturedSubject(f);
    f.c.installApplicationModelResolver({
        resolveRole() { throw Error('Recovery refusal must not resolve a model'); },
        resolveConversation() { throw Error('Recovery refusal must not dispatch chat'); }
    }, { resumeAuthorized: false });
    const conversation = f.c.createConversation({ projectId: 'P' }).conversationId;
    await f.c.cancelWork({ workId: f.op.workId });
    const cancelled = f.c.inspectWork(f.op.workId);
    assert.equal(cancelled.state, 'CANCELLED');
    // Public owner revival is real. Only its model drive is controlled; no engine
    // or procedure completion is claimed by this recovery-boundary experiment.
    f.c.options.runtimeProfile = { dockerBinary: '/not-launched', dockerContext: 'not-launched', image: 'sha256:' + '0'.repeat(64) };
    let drives = 0;
    f.c.changes.drive = async () => {
        drives++;
        return f.c.inspectChange(f.op.workId);
    };
    const view = f.c.inspectConversation(conversation), choice = f.c.getConversationModelChoice(conversation);
    await f.c.resumeConversationChange({
        conversationId: conversation,
        expectedGeneration: view.generation,
        expectedModelRevision: choice.revision,
        workId: f.op.workId,
        expectedEpoch: cancelled.epoch,
        resumeCancelled: true,
        maximumSteps: 1
    });
    assert.equal(drives, 1);
    assert.equal(f.c.inspectWork(f.op.workId).state, 'ACTIVE');
    let reads = 0;
    f.c.changeCore.currentEvidence = async () => {
        reads++;
        throw Error('Stale authority must refuse before evidence');
    };
    f.c.effects.client = () => { throw Error('Stale authority must refuse before native admission'); };
    const context = f.c.inspectIntegrationPreparation(f.op.operationId),
        before = snapshot(f.c),
        request = {
            workId: f.op.workId,
            targetId: f.target,
            operationId: f.op.operationId,
            applicationModel: { version: 1, baselineRevision: 7 }
        };
    await assert.rejects(f.c.prepareRetainedIntegration({ ...request, expectedContext: context.contextFingerprint }), /current owner grant/);
    assert.equal(snapshot(f.c), before);
    await assert.rejects(f.c.prepareIntegration(request), /current owner grant/);
    assert.equal(snapshot(f.c), before);
    assert.equal(reads, 0);
    f.pass();
});
