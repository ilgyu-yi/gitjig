import test from 'node:test';
import {renameSync} from 'node:fs';
import {Worker} from 'node:worker_threads';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';

test('base capture commits its version, phase and run settlement together', async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-begin-atomic-'))), home = path.join(root, 'home'), source = path.join(root, 'source');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.mkdir(source); await fs.writeFile(path.join(source, 'consumer.txt'), 'captured');
    const c = await openController({ installationHome: home });
    try {
        await c.registerProject({ id: 'P', sourceRoot: source });
        // Controlled stand-in for a crash or write failure after the base version insert.
        const host = c.changeCore.h, patchRun = host.patchRun;
        let failed = false;
        host.patchRun = (run, phase, patch) => { if (phase === 'SETTLED' && patch.base && !failed) { failed = true; throw Error('CONTROLLED_SETTLEMENT_FAILURE'); } return patchRun(run, phase, patch); };
        const begun = await c.beginChange({ projectId: 'P', request: 'Atomic base capture' });
        assert.equal(failed, true);
        const bases = c.store.all("SELECT id FROM change_versions WHERE work=? AND kind='base'", begun.workId), state = c.store.one('SELECT base,phase FROM change_state WHERE work=?', begun.workId);
        assert.equal(bases.length, 0); assert.equal(state.base, null); assert.notEqual(state.phase, 'BASE_CAPTURED');
        assert.equal(c.store.one('SELECT phase FROM runs WHERE work=?', begun.workId).phase, 'SETTLED');
        // Controlled stand-in for a crash right after the capture commit: no later transaction ever commits.
        const tx = c.store.tx.bind(c.store), captured = () => c.store.one("SELECT COUNT(*) AS n FROM runs WHERE json_extract(data,'$.attainedCapture')=1").n;
        let crashed = false;
        c.store.tx = fn => { if (crashed) throw Error('CONTROLLED_CRASH_AFTER_CAPTURE'); const before = captured(), value = tx(fn); if (captured() > before) { crashed = true; throw Error('CONTROLLED_CRASH_AFTER_CAPTURE'); } return value; };
        await assert.rejects(c.beginChange({ projectId: 'P', request: 'Atomic base capture with settlement' }), /CONTROLLED_CRASH_AFTER_CAPTURE/);
        c.store.tx = tx;
        // A real crash ends the process; release the in-process registration so this controller can close.
        for (const w of c.store.all('SELECT id FROM works')) host.unregister(w.id);
        const run = c.store.one("SELECT phase,reservation FROM runs WHERE json_extract(data,'$.attainedCapture')=1 ORDER BY rowid DESC LIMIT 1");
        assert.equal(run.reservation, 'consumed');
    } finally { await c.close(); }
});

test('a managed start and each explicit baseline recovery bind their own directory and settle exactly once', async t => {
    const root = await temporaryDirectory('change-source');
    const source = path.join(root, 'project'), other = path.join(root, 'other'), saved = path.join(root, 'saved');
    const home = path.join(root, 'home');
    for (const directory of [source, other]) {
        await fs.mkdir(directory);
        await fs.writeFile(path.join(directory, 'input.txt'), directory === source ? 'Original' : 'Replacement');
    }
    const open = () => openController({installationHome: home, runtimeProfile: {
        dockerBinary: '/usr/bin/false', dockerContext: 'unused', image: 'sha256:' + '0'.repeat(64)
    }});
    let c = await open();
    t.after(async () => {
        await c.close();
        if (t.passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained source change world ' + root);
    });
    const replace = () => { renameSync(source, saved); renameSync(other, source); };
    const restore = () => { renameSync(source, other); renameSync(saved, source); };
    const swapOnCapture = () => {
        const patch = c.patchRun.bind(c);
        const hook = t.mock.method(c, 'patchRun', (run, phase, data) => {
            patch(run, phase, data);
            if (phase !== 'CAPTURING') return;
            hook.mock.restore();
            replace();
        });
    };
    await c.registerProject({id: 'P', sourceRoot: source});
    const {conversationId} = c.createConversation({projectId: 'P'});
    const model = {provider: 'no-dispatch', modelId: 'unused'};
    const owner = () => ({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        expectedModelRevision: c.getConversationModelChoice(conversationId).revision, model, maximumSteps: 1});
    const options = {projectId: 'P', request: 'Preserve my original request', executionLimit: 8};
    const start = () => c.startConversationChange({...options, ...owner()});
    for (const begin of [() => c.beginChange(options), start]) {
        const pending = begin();
        replace();
        await assert.rejects(pending, /Project directory/);
        assert.equal(c.store.one('SELECT count(*) n FROM works').n, 0);
        assert.equal(c.store.one('SELECT count(*) n FROM runs').n, 0);
        restore();
    }
    swapOnCapture();
    const held = await start(), workId = held.workId;
    const blocked = (result, spent) => {
        assert.equal(result.workId, workId);
        assert.equal(result.phase, 'BLOCKED');
        assert.equal(result.baseVersion, null);
        assert.equal(result.versions.filter(v => v.kind === 'base').length, 0);
        assert.equal(result.launches.length, 0);
        assert.equal(c.inspectWork(workId).source.raw, options.request);
        assert.deepEqual({...result.execution}, {limit: 8, consumed: spent, reserved: 0});
        assert.equal(c.inspectWork(workId).runs.length, spent);
    };
    blocked(held, 1);
    assert.equal(held.ownerActivation, 'complete');
    await c.close();
    restore();
    c = await open();
    const resume = () => c.resumeConversationChange({...owner(), workId, expectedEpoch: c.inspectWork(workId).epoch});
    const pending = resume();
    replace();
    await assert.rejects(pending, /Project directory/);
    blocked(c.inspectChange(workId), 1);
    restore();
    swapOnCapture();
    blocked(await resume(), 2);
    restore();
    const settle = c.patchRun.bind(c);
    const fault = t.mock.method(c, 'patchRun', (id, phase, data) => {
        if (phase === 'SETTLED' && data.base) throw Error('Controlled late baseline storage failure');
        settle(id, phase, data);
    });
    const failed = await resume();
    fault.mock.restore();
    blocked(failed, 3);
    assert.match(failed.blocked.join(' '), /late baseline storage failure/);
    const restored = await resume();
    assert.equal(restored.phase, 'BASE_CAPTURED');
    assert.equal(restored.workId, workId);
    assert.deepEqual({...restored.execution}, {limit: 8, consumed: 4, reserved: 0});
    const baseline = restored.versions.find(v => v.id === restored.baseVersion);
    await fs.rename(source, saved);
    assert.equal(await fs.readFile(path.join(baseline.artifact, 'input.txt'), 'utf8'), 'Original');
    assert.equal(c.changeCaptureDirectory({workId}), undefined);
    assert.equal(c.inspectChange(workId).baseVersion, restored.baseVersion);
});

test('unconfirmed capture worker termination holds the original attempt and its private copy', {timeout: 15000}, async t => {
    const root = await temporaryDirectory('change-worker-stop'), source = path.join(root, 'source');
    await fs.mkdir(source);
    const c = await openController({installationHome: path.join(root, 'home')});
    const terminate = Worker.prototype.terminate;
    let held;
    t.after(async () => {
        if (held) await terminate.call(held);
        await c.close();
        if (t.passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained capture worker world ' + root);
    });
    await c.registerProject({id: 'P', sourceRoot: source, captureProfile: {timeoutMs: 10}});
    // Hold the real worker before its copy request and withhold termination until after inspection.
    t.mock.method(Worker.prototype, 'postMessage', function (message) {
        assert.equal(message, 'GO');
        held = this;
    }, {times: 1});
    t.mock.method(Worker.prototype, 'terminate', function () {
        assert.equal(this, held);
        return new Promise(() => {});
    }, {times: 1});
    const work = await c.beginChange({projectId: 'P', request: 'Hold an uncertain snapshot'});
    assert.equal(work.state, 'UNKNOWN');
    assert.equal(work.baseVersion, null);
    assert.equal(work.execution.consumed, 1);
    assert.equal(work.execution.reserved, 0);
    const [run] = c.inspectWork(work.workId).runs;
    assert.equal(run.phase, 'UNKNOWN');
    assert.equal(run.data.cleanup, 'quarantined-capture');
    assert.ok((await fs.stat(run.staging)).isDirectory());
    assert.equal(work.ownerActivation, 'pending');
    assert.throws(() => c.activateChangeOwner({workId: work.workId, expectedEpoch: work.epoch}), /cleanup/i);
    await assert.rejects(c.driveChange({workId: work.workId, model: {provider: 'fixture', modelId: 'unused'}}),
        {code: 'OWNER_ACTIVATION_REQUIRED'});
    assert.equal(c.inspectWork(work.workId).runs.length, 1);
});
