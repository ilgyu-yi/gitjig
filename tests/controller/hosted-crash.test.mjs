import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openController } from '../../dist/controller/index.js';
import { configureOwnedHostedIntegrationFixture } from '../../.qualification/controller-testing.js';
import { interruptHostedOwner, subject } from './hosted-runtime-fixture.mjs';
import fs from 'node:fs/promises';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { fixture } from './hosted-integration-fixture.mjs';

test('a cancelled receiver probe closes before a fresh read of the same branch', async t => {
    const root = await temporaryDirectory('receiver-probe');
    const native = await fixture({ fixtureRoot: root });
    t.after(async () => {
        await native.close();
        await fs.rm(root, { recursive: true, force: true });
    });
    const args = ['rev-parse', 'refs/heads/main'];
    const cancellation = new AbortController();
    const pending = native.command(args, undefined, cancellation.signal);
    cancellation.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await assert.rejects(native.command(args, undefined, cancellation.signal), { name: 'AbortError' });
    assert.equal(String(await native.command(args)).trim(), native.B);
});

const exec = promisify(execFile);

for (const cut of ['before-launcher', 'after-accept']) test('actual full hosted Controller SIGKILL ' + cut + ' retains durable UNKNOWN and never resends', { timeout: 90000 }, async t => {
    const f = await subject({ native: { dropAfterReceive: cut === 'after-accept' } });
    let recovered;
    try {
        f.configure();
        const { targetId } = await f.c.registerHostedIntegrationTarget(f.registration);
        await f.c.close();
        const fixture = {
            origin: f.rest.origin,
            token: f.native.token,
            https: { origin: f.native.origin, caFile: f.native.ca, execPath: f.native.execPath },
            fixtureProfile: 'owned-disposable-complete-policy/v1'
        };
        const controller = {
            installationHome: path.join(f.native.root, 'home'),
            runtimeProfile: f.runtimeProfile,
            effectsProfile: { gitBinary: '/opt/homebrew/bin/git' }
        };
        const p = await interruptHostedOwner(t, f.native, { controller, fixture, targetId, cut });
        recovered = await openController({ ...controller, ...(cut === 'before-launcher' ? { capacityLimit: 1 } : {}) });
        configureOwnedHostedIntegrationFixture(recovered, fixture);
        assert.equal(recovered.inspectEffect(p.operationId).phase, 'UNKNOWN');
        const count = () => f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length;
        if (cut === 'before-launcher') {
            const requests = f.native.requests.length,
                runs = recovered.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?', p.workId).n;
            const blocked = await recovered.reconcileEffect({ operationId: p.operationId });
            assert.equal(blocked.phase, 'UNKNOWN');
            assert.match(blocked.blocked.join(' '), /capacity occupied/);
            assert.equal(f.native.requests.length, requests);
            assert.equal(recovered.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?', p.workId).n, runs);
            assert.equal(recovered.inspectWork(p.workId).state, 'UNKNOWN');
            await recovered.close();
            recovered = await openController(controller);
            configureOwnedHostedIntegrationFixture(recovered, fixture);
        }
        const observed = await recovered.reconcileEffect({ operationId: p.operationId });
        assert.equal(observed.phase, cut === 'after-accept' ? 'CONFIRMED' : 'UNKNOWN', JSON.stringify(observed));
        assert.equal(count(), cut === 'after-accept' ? 1 : 0);
        assert.equal(observed.transportOutcome, 'uncertain');
        if (cut === 'before-launcher') {
            assert.equal(recovered.inspectWork(p.workId).state, 'UNKNOWN');
            const operation = JSON.parse(recovered.store.one('SELECT data FROM effect_operations WHERE id=?', p.operationId).data),
                runs = recovered.store.all('SELECT * FROM runs WHERE work=?', p.workId),
                original = runs.find(r => r.phase === 'UNKNOWN' && JSON.parse(r.data).kind === 'native-effect' && !JSON.parse(r.data).readOnlyObservation),
                observation = runs.find(r => JSON.parse(r.data).readOnlyObservation);
            assert.ok(original);
            assert.ok(observation);
            assert.equal(JSON.parse(original.data).cleanup, 'quarantined');
            assert.equal(recovered.store.one('SELECT state FROM capacity_leases WHERE run=?', original.id).state, 'QUARANTINED');
            assert.equal(observation.phase, 'SETTLED');
            assert.equal(JSON.parse(observation.data).cleanup, 'removed');
            assert.equal(operation.clientRoot, original.staging);
            assert.notEqual(observation.staging, original.staging);
            assert.equal(recovered.store.one('SELECT state FROM capacity_leases WHERE run=?', observation.id).state, 'RELEASED');
            assert.match(observed.blocked.join(' '), /Original native command cleanup UNKNOWN/);
            const prior = recovered.store.one('SELECT * FROM effect_operations WHERE id=?', p.operationId);
            assert.equal(prior.phase, 'UNKNOWN');
            await assert.rejects(recovered.prepareIntegration({ workId: p.workId, targetId, model: f.model, operationId: p.operationId }), /No actual current owner grant/);
            assert.deepEqual(recovered.store.one('SELECT * FROM effect_operations WHERE id=?', p.operationId), prior);
            assert.equal(recovered.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', targetId).n, 1);
            assert.equal(count(), 0);
            const requests = f.native.requests.length, budget = recovered.inspectWork(p.workId).allowance;
            await recovered.reconcileEffect({ operationId: p.operationId, signal: AbortSignal.abort() });
            assert.equal(f.native.requests.length, requests);
            const cancelled = recovered.store.all('SELECT * FROM runs WHERE work=?', p.workId).filter(r => JSON.parse(r.data).readOnlyObservation).at(-1);
            assert.equal(cancelled.reservation, 'released');
            assert.equal(JSON.parse(cancelled.data).cleanup, 'not-allocated');
            assert.equal(recovered.store.one('SELECT state FROM capacity_leases WHERE run=?', cancelled.id).state, 'CANCELLED');
            assert.equal(recovered.inspectWork(p.workId).allowance.consumed, budget.consumed);
            assert.equal(recovered.inspectWork(p.workId).state, 'UNKNOWN');
            const fresh = await recovered.beginChange({
                projectId: 'P',
                request: 'New explicit owner task exports3 without erasing prior uncertainty',
                executionLimit: 40,
                resolutionLimit: 16
            });
            assert.equal((await recovered.driveChange({ workId: fresh.workId, model: f.model })).reviewReady, true);
            recovered.delegateHostedIntegration({ workId: fresh.workId, targetId, mode: 'ordinary', operationLimit: 2 });
            await assert.rejects(recovered.prepareIntegration({ workId: fresh.workId, targetId, model: f.model }), error => {
                assert.ok(error.message.includes('Original integration ' + p.operationId));
                assert.ok(error.message.includes('registered target ' + targetId));
                assert.match(error.message, /unresolved or unavailable receiver transmission/);
                return true;
            });
            assert.equal(recovered.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', targetId).n, 1);
            assert.equal(count(), 0);
            // A separate actual sender publishes the exact retained immutable I. It may
            // establish desired containment, never original cause or old cleanup proof.
            const peer = await f.native.open({}, 'independent-peer');
            try {
                await exec('/opt/homebrew/bin/git', [
                    `--git-dir=${path.join(f.native.root, 'independent-peer/client.git')}`, '-c',
                    'protocol.file.allow=always', '-c', 'core.hooksPath=/dev/null', 'fetch', '--no-tags',
                    '--no-write-fetch-head', '--', path.join(operation.clientRoot, 'client.git'), p.I
                ], {
                    env: {
                        PATH: '/opt/homebrew/bin:/usr/bin:/bin',
                        HOME: f.native.root,
                        LANG: 'C',
                        GIT_CONFIG_NOSYSTEM: '1',
                        GIT_CONFIG_GLOBAL: '/dev/null'
                    },
                    timeout: 5000,
                    maxBuffer: 65536
                });
                const send = await peer.prepareHttpsForwardSend({ operationId: 'independent-peer', target: f.native.target, expectedBase: f.native.B, integrationCommit: p.I }, new AbortController().signal);
                assert.equal((await peer.spawnPreparedHttpsForwardSend(send)).transport, 'native-success');
            } finally { await peer.close(); }
            assert.equal(count(), 1);
            const contains = await recovered.reconcileEffect({ operationId: p.operationId });
            assert.equal(contains.phase, 'UNKNOWN');
            assert.equal(contains.observedOutcome, 'contains-integration');
            assert.equal(contains.transportOutcome, 'uncertain');
            assert.equal(recovered.inspectWork(p.workId).state, 'UNKNOWN');
            assert.equal(recovered.store.one('SELECT phase FROM runs WHERE id=?', original.id).phase, 'UNKNOWN');
            assert.equal(recovered.store.one('SELECT state FROM capacity_leases WHERE run=?', original.id).state, 'QUARANTINED');
            assert.equal(count(), 1);
            assert.equal(JSON.parse(recovered.store.one('SELECT data FROM effect_operations WHERE id=?', p.operationId).data).clientRoot, operation.clientRoot);
        }
        t.diagnostic(JSON.stringify({ cut, operationId: p.operationId, phase: observed.phase, transport: observed.transportOutcome, pushes: count() }));
        await recovered.close();
        recovered = null;
        f.pass();
    } finally {
        try { await recovered?.close(); }
        finally { await f.close(); }
    }
});
