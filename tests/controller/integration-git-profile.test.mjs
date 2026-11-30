import test from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {snapshot} from './integration-registry-fixture.mjs';
import {execute, receiverSnapshot} from '../ui/integration-read-fixture.mjs';
import {integrationSendWorld} from '../ui/integration-send-fixture.mjs';

const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";

async function initializedOriginal(t, {gate = false} = {}) {
    let binary, log, wrapper;
    const f = await integrationSendWorld(t, {gate, binary: async fixture => {
        binary = path.join(fixture.root, 'owned-git');
        log = path.join(fixture.root, 'owned-git-calls');
        wrapper = `#!/bin/sh\nprintf 'called\\n' >> ${shellQuote(log)}\nexec ${shellQuote(fixture.git)} "$@"\n`;
        await fs.writeFile(binary, wrapper, {mode: 0o700});
        return binary;
    }});
    delete f.c.options.effectsProfile;
    const operationId = f.op.operationId, marker = path.join(f.clientRoot, 'native-owner.json');
    const original = f.c.store.one('SELECT phase,data FROM effect_operations WHERE id=?', operationId);
    const update = (data = JSON.parse(original.data), phase = original.phase) =>
        f.c.store.run('UPDATE effect_operations SET phase=?,data=? WHERE id=?', phase, JSON.stringify(data), operationId);
    const restore = () => f.c.store.run('UPDATE effect_operations SET phase=?,data=? WHERE id=?', original.phase, original.data, operationId);
    return {...f, binary, log, wrapper, operationId, marker, original, update, restore,
        suggest: () => f.c.suggestIntegrationGitProfile(operationId)};
}

test('owned initialized integration suggests only its original Git path and spends nothing', {timeout: 15000}, async t => {
    const f = await initializedOriginal(t);
    const state = snapshot(f.c), native = await receiverSnapshot(f.clientRoot), receiver = await receiverSnapshot(f.receiver);
    const before = await fs.readFile(f.log, 'utf8');
    assert.match(before, /called/u, 'Actual prepared Native Git client used the owned fixture executable');

    const suggestion = await f.suggest();
    assert.deepEqual(suggestion?.profile, {gitBinary: f.binary});
    assert.equal(Object.isFrozen(suggestion.profile), true);
    assert.equal(suggestion.isCurrent(), true);
    for (const configured of [{gitBinary: f.binary}, {gitBinary: 'invalid-relative-configuration'}]) {
        f.c.options.effectsProfile = configured;
        assert.equal(await f.suggest(), undefined, 'Present configuration owns profile selection, even when invalid');
        assert.equal(f.c.options.effectsProfile, configured);
    }
    delete f.c.options.effectsProfile;
    assert.equal(snapshot(f.c), state);
    assert.deepEqual(await receiverSnapshot(f.clientRoot), native);
    assert.deepEqual(await receiverSnapshot(f.receiver), receiver);
    assert.equal(await fs.readFile(f.log, 'utf8'), before);
    f.pass();
});

test('Git suggestion declines held, foreign-root and unqualified executable records without opening Git', {timeout: 15000}, async t => {
    const f = await initializedOriginal(t);
    const before = await fs.readFile(f.log, 'utf8'), data = JSON.parse(f.original.data);
    const initial = await f.suggest();
    assert.equal(initial?.isCurrent(), true);

    f.update({...data, dispatchRun: 1}, 'INVOKING');
    await assert.rejects(f.suggest(), /Only an unsent RESERVED original/u);
    assert.equal(initial.isCurrent(), true, 'The hint guard remains usable by the original admitted run');
    f.update({...data, dispatchRun: 1});
    await assert.rejects(f.suggest(), /Only an unsent RESERVED original/u);
    f.update({...data, clientInitialized: false});
    assert.equal(await f.suggest(), undefined);
    assert.equal(initial.isCurrent(), false);

    const foreign = path.join(f.root, 'foreign');
    await fs.mkdir(foreign, {mode: 0o700});
    await fs.mkdir(path.join(foreign, 'client.git'), {mode: 0o700});
    const foreignMarker = path.join(foreign, 'native-owner.json');
    await fs.copyFile(f.marker, foreignMarker);
    const open = fsSync.openSync;
    let foreignOpens = 0;
    const foreignReads = t.mock.method(fsSync, 'openSync', function (file, ...args) {
        if (file === foreignMarker) foreignOpens++;
        return open.call(this, file, ...args);
    });
    f.update({...data, clientRoot: foreign});
    assert.equal(await f.suggest(), undefined);
    assert.equal(initial.isCurrent(), false);
    foreignReads.mock.restore();
    assert.equal(foreignOpens, 0, 'The retained client root must be the fixed child of this operation');
    f.restore();

    const owner = await fs.readFile(f.marker, 'utf8');
    const projectBinary = path.join(f.source, 'untrusted-project-git');
    await fs.writeFile(projectBinary, f.wrapper, {mode: 0o700});
    const stat = await fs.stat(projectBinary);
    await fs.writeFile(f.marker, JSON.stringify({...JSON.parse(owner), gitBinary: projectBinary,
        binaryDevice: String(stat.dev), binaryInode: String(stat.ino)}));
    assert.equal(await f.suggest(), undefined, 'Identity correspondence does not make a project executable trusted');
    assert.equal(initial.isCurrent(), false);
    await fs.writeFile(f.marker, owner);
    assert.deepEqual((await f.suggest())?.profile, {gitBinary: f.binary});
    assert.equal(await fs.readFile(f.log, 'utf8'), before);
    f.pass();
});

test('missing, malformed and FIFO markers or executable drift cannot reuse the observed Git suggestion', {timeout: 15000}, async t => {
    const f = await initializedOriginal(t);
    const before = await fs.readFile(f.log, 'utf8'), owner = await fs.readFile(f.marker);
    const initial = await f.suggest();
    assert.equal(initial?.isCurrent(), true);
    await fs.writeFile(f.marker, '{invalid JSON');
    assert.equal(await f.suggest(), undefined);
    assert.equal(initial.isCurrent(), false);
    await fs.unlink(f.marker);
    assert.equal(await f.suggest(), undefined);
    await execute('/usr/bin/mkfifo', ['-m', '600', f.marker], {timeout: 2000});
    assert.equal(await f.suggest(), undefined);
    assert.equal(initial.isCurrent(), false);
    await fs.unlink(f.marker);
    await fs.writeFile(f.marker, owner, {mode: 0o600});

    const current = await f.suggest();
    assert.equal(current?.isCurrent(), true);
    await fs.appendFile(f.binary, '# Changed bytes at the original inode\n');
    assert.equal(current.isCurrent(), false);
    await fs.rename(f.binary, f.binary + '.original');
    await fs.writeFile(f.binary, f.wrapper, {mode: 0o700});
    assert.equal(await f.suggest(), undefined);
    assert.equal(await fs.readFile(f.log, 'utf8'), before);
    f.pass();
});

test('Git suggestion is discarded when original source changes during trusted path inspection', {timeout: 15000}, async t => {
    const f = await initializedOriginal(t);
    const before = snapshot(f.c), calls = await fs.readFile(f.log, 'utf8');
    const {source} = f.c.store.one('SELECT source FROM works WHERE id=?', f.op.workId);
    const {raw} = f.c.store.one('SELECT raw FROM sources WHERE id=?', source);
    const trusted = f.c.effects.trustedProfile.bind(f.c.effects);
    const drift = t.mock.method(f.c.effects, 'trustedProfile', async profile => {
        const resolved = await trusted(profile);
        f.c.store.run('UPDATE sources SET raw=? WHERE id=?', raw + ' · changed during inspection', source);
        return resolved;
    });
    assert.equal(await f.suggest(), undefined);
    assert.equal(drift.mock.callCount(), 1);
    drift.mock.restore();
    f.c.store.run('UPDATE sources SET raw=? WHERE id=?', raw, source);
    assert.deepEqual((await f.suggest())?.profile, {gitBinary: f.binary});
    assert.equal(snapshot(f.c), before);
    assert.equal(await fs.readFile(f.log, 'utf8'), calls);
    f.pass();
});

test('reviewed Git changed during actual capacity admission never starts the modified executable', {timeout: 15000}, async t => {
    // Only prior procedure evidence is synthetic; owned client, native admission,
    // executable identity checks and actual process-call log are real.
    const f = await initializedOriginal(t, {gate: true});
    const context = f.c.inspectIntegrationDispatch(f.operationId), suggestion = await f.suggest();
    assert.ok(suggestion);
    const before = await fs.readFile(f.log, 'utf8'), receiver = await receiverSnapshot(f.receiver);
    const acquired = f.c.effects.h.capacity.acquire.bind(f.c.effects.h.capacity);
    let changed = false;
    t.mock.method(f.c.effects.h.capacity, 'acquire', async input => {
        const lease = await acquired(input);
        await fs.appendFile(f.binary, '# Changed at the same inode after controller validation\n');
        changed = true;
        return lease;
    });
    const result = await f.c.dispatchRetainedIntegration({operationId: f.operationId,
        expectedContext: context.contextFingerprint, gitProfile: suggestion.profile, gitBinaryIdentity: suggestion.binaryIdentity});
    assert.equal(changed, true);
    assert.equal(result.phase, 'REFUSED', JSON.stringify(result));
    assert.match(result.blocked.join('\n'), /Reviewed Git executable metadata changed/u);
    assert.equal(await fs.readFile(f.log, 'utf8'), before, 'No resume --version, preflight or send may run the changed binary');
    assert.deepEqual(await receiverSnapshot(f.receiver), receiver);
    assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM effect_receipts WHERE operation=? AND kind='send'", f.operationId).n, 0);
    const budget = f.c.inspectIntegrationPreparation(f.operationId).context.execution;
    assert.equal(budget.consumed, context.context.execution.consumed + 1, 'The admitted attempt keeps normal usage accounting');
    assert.equal(budget.reserved, 0);
    assert.equal(f.c.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state!='RELEASED'").n, 0);
    f.pass();
});
