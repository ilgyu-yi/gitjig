import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { writeSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { openController } from '../../dist/controller/index.js';
import { scripted, withValueCases } from '../controller/effect-fixture.mjs';
import { runtimeFixtureProfile, runtimeFixtureConfig, runtimeFixtureRoot } from '../runtime/profile.mjs';

const runtimeProfile = { ...runtimeFixtureProfile(), dockerConfigDirectory: runtimeFixtureConfig() };

function model(initial = false) {
    return scripted(undefined, ({ role, result, body }) => {
        if (initial && role === 'reviewer') {
            result.findings = [{
                requirementId: 'R1', severity: 'optional', repair: 'unknown',
                description: 'Retain this actual persisted observation across crash',
                evidence: ['candidate:check.cjs'],
            }];
        }
        if (role === 'adjudicator' && body.context.stage === 'review-adjudication') {
            result.decisions = body.context.occurrences.map(o => ({
                occurrenceId: o.id, disposition: 'deferred',
                reason: 'The optional observation remains recorded outside required behavior',
                witnesses: ['candidate:check.cjs'],
            }));
        }
    });
}

async function stopAfterReview(root) {
    const source = path.join(root, 'source'), home = path.join(root, 'home');
    await fs.mkdir(source, { mode: 0o700 });
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(path.join(source, 'check.cjs'), withValueCases(
        "const value=require('./consumer.cjs');console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:value===3}]}));\n"));
    process.env.TMPDIR = path.join(home, 'artifacts');
    const c = await openController({ installationHome: home, runtimeProfile });
    await c.registerProject({ id: 'P', sourceRoot: source });
    const { workId, baseVersion } = await c.beginChange({
        projectId: 'P', request: 'Export 3 from consumer.cjs and verify the actual consumer',
        executionLimit: 16, resolutionLimit: 6,
    });
    const operation = { workId, model: model(true) };
    const plan = await c.planChange(operation);
    assert.equal(plan.phase, 'PLAN_READY', JSON.stringify(plan.blocked));
    const implemented = await c.implementChange(operation);
    assert.ok(implemented.candidateVersion, JSON.stringify(implemented.blocked));
    const core = c.changeCore;
    assert.notEqual(core.version(implemented.candidateVersion).hash, core.version(baseVersion).hash);
    const checked = await c.checkChange({ workId });
    assert.equal(checked.phase, 'CHECKED', JSON.stringify(checked.blocked));

    // Stop after the native final is durable but before collection by the controller.
    const collect = core.collect.bind(core);
    core.collect = (work, launch, execution, ...rest) => {
        if (execution.role === 'reviewer') {
            const marker = {
                workId: work, launchId: launch, historyRef: execution.historyRef,
                candidate: checked.candidateVersion, plan: checked.planVersion,
                executionBeforeReview: checked.execution.consumed, resolution: checked.resolution.consumed,
            };
            writeSync(1, 'PERSISTED ' + JSON.stringify(marker) + '\n');
            process.kill(process.pid, 'SIGSTOP');
        }
        return collect(work, launch, execution, ...rest);
    };
    await c.reviewChange(operation);
    throw Error('Crash barrier not reached');
}

async function crash(root, signal) {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--child', root], {
        env: process.env, stdio: ['ignore', 'pipe', 'pipe'], signal, killSignal: 'SIGKILL',
    });
    const closed = once(child, 'close');
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    try {
        const marker = await new Promise((resolve, reject) => {
            let text = '';
            child.stdout.on('data', chunk => {
                text += chunk;
                const line = text.split('\n').slice(0, -1).find(row => row.startsWith('PERSISTED '));
                if (line) {
                    try { resolve(JSON.parse(line.slice(10))); }
                    catch (error) { reject(error); }
                }
            });
            closed.then(([code, signal]) => reject(Error('Child ended before barrier ' + code + '/' + signal + ': ' + errors)), reject);
        });
        assert.ok(child.kill('SIGKILL'));
        assert.deepEqual(await closed, [null, 'SIGKILL']);
        return marker;
    } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
}

if (process.argv[2] === '--child') {
    await stopAfterReview(process.argv[3]);
} else {
    test('hard crash after actual native final persists: required history first, same-W recovery consumes all occurrences once',
        { timeout: 180_000 }, async t => {
            const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'workflow-native-crash-'));
            const home = path.join(root, 'home');
            t.diagnostic('Retained native crash conformance ' + root);
            const marker = await crash(root, t.signal);
            // The interrupted review spends both allowances. Recovery can neither refund nor double-charge it.
            const chargedReview = marker.executionBeforeReview + 1;
            const chargedResolution = marker.resolution + 1;
            const saved = marker.historyRef + '.saved';
            const old = process.env.TMPDIR;
            process.env.TMPDIR = path.join(home, 'artifacts');
            t.after(() => {
                if (old === undefined) delete process.env.TMPDIR;
                else process.env.TMPDIR = old;
            });
            const c = await openController({ installationHome: home, runtimeProfile });
            t.after(() => c.close());
            const operation = { workId: marker.workId, model: model() };
            const sameChange = state => {
                assert.equal(state.candidateVersion, marker.candidate);
                assert.equal(state.planVersion, marker.plan);
            };
            const before = c.inspectChange(marker.workId);
            sameChange(before);
            assert.equal(before.occurrences.length, 0);
            assert.equal(before.execution.consumed, chargedReview);
            assert.equal(before.resolution.consumed, chargedResolution);
            assert.equal(before.resolution.reserved, 0);
            assert.equal(before.execution.reserved, 0);

            await fs.rename(marker.historyRef, saved);
            try {
                const missing = await c.driveChange({ ...operation, maximumSteps: 1 });
                sameChange(missing);
                assert.equal(missing.reviewReady, false);
                assert.equal(missing.execution.consumed, chargedReview);
                assert.equal(missing.resolution.consumed, chargedResolution);
                assert.equal(missing.occurrences.length, 0);
                assert.match(missing.blocked.join(' '), /history missing/);
            } finally {
                await fs.rename(saved, marker.historyRef);
            }

            const recovered = await c.driveChange({ ...operation, maximumSteps: 1 });
            sameChange(recovered);
            assert.equal(recovered.occurrences.length, 1);
            assert.match(recovered.occurrences[0].data.finding.description, /persisted observation/);
            assert.equal(recovered.execution.consumed, chargedReview + 1);
            assert.equal(recovered.resolution.consumed, chargedResolution + 1);
            assert.equal(recovered.reviewReady, false);
            c.recoverChanges();
            await c.changeCore.recoverRoleEvidence(operation);
            const twice = c.inspectChange(marker.workId);
            sameChange(twice);
            assert.equal(twice.occurrences.length, 1);
            assert.equal(twice.execution.consumed, chargedReview + 1);
            assert.equal(twice.resolution.consumed, chargedResolution + 1);
            const ready = await c.driveChange(operation);
            sameChange(ready);
            assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
            assert.equal(ready.occurrences.length, 1);
            assert.equal(ready.resolution.consumed, chargedResolution + 2);
            assert.ok(c.store.all('SELECT data FROM role_outputs WHERE launch=?', marker.launchId)
                .some(row => JSON.parse(row.data).nativeEntryId));
        });
}
