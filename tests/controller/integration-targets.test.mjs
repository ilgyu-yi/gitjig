import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { integrationWorld, snapshot } from './integration-registry-fixture.mjs';

test('bounded integration target registry retains unavailable records and separates foreign families without opening native clients', async t => {
    const f = await integrationWorld(t),
        data = JSON.parse(f.c.store.one('SELECT data FROM effect_targets WHERE id=?', f.target).data);
    for (const [id, value] of [
        ['second', { ...data, target: { ...data.target, targetId: 'second' } }], ['malformed', '{broken'],
        ['oversized', 'x'.repeat(131073)], ['unknown', { kind: 'unknown' }]
    ]) f.c.store.run('INSERT INTO effect_targets VALUES(?,?,?)', id, 'P', typeof value === 'string' ? value : JSON.stringify(value));
    f.c.store.run('INSERT INTO effect_targets VALUES(?,?,?)', 'configuration', null, '{"kind":"github-configuration"}');
    const before = snapshot(f.c);
    f.c.effects.client = () => { throw Error('Pure target view must not open client'); };
    const page = f.c.listIntegrationTargets({ limit: 2 });
    assert.deepEqual(page.targets.map(row => row.targetId), ['unknown', 'oversized']);
    assert.ok(page.targets.every(row => row.state === 'UNAVAILABLE'));
    const next = f.c.listIntegrationTargets({ limit: 2, before: page.nextCursor });
    assert.deepEqual(next.targets.map(row => row.targetId), ['malformed', 'second']);
    assert.equal(next.targets[1].state, 'RETAINED');
    assert.equal(f.c.inspectIntegrationTarget(f.target).state, 'RETAINED');
    assert.throws(() => f.c.listIntegrationTargets({ before: 'configuration' }), /cursor/);
    assert.equal(snapshot(f.c), before);
    f.pass();
});

test('project-scoped receiver pages retain unavailable rows and reject foreign cursors', async t => {
    const f = await integrationWorld(t), c = f.c;
    const other = path.join(f.root, 'other-project');
    await fs.mkdir(other);
    await c.registerProject({ id: 'Q', sourceRoot: other });
    c.store.run('INSERT INTO effect_targets VALUES(?,?,?)', 'unavailable-P', 'P', '{broken');
    for (let index = 0; index < 26; index++)
        c.store.run('INSERT INTO effect_targets VALUES(?,?,?)', 'foreign-' + index, 'Q', '{broken');
    const before = snapshot(c);
    c.effects.client = () => assert.fail('Receiver catalogue opens no Native client');
    assert.deepEqual(c.listIntegrationTargets({ limit: 25 }).targets.map(row => row.projectId), Array(25).fill('Q'));
    const page = c.listIntegrationTargets({ projectId: 'P', limit: 1 });
    assert.deepEqual(page.targets.map(row => [row.targetId, row.state]), [['unavailable-P', 'UNAVAILABLE']]);
    assert.equal(page.nextCursor, 'unavailable-P');
    const older = c.listIntegrationTargets({ projectId: 'P', limit: 1, before: page.nextCursor });
    assert.deepEqual(older.targets.map(row => [row.targetId, row.state]), [[f.target, 'RETAINED']]);
    assert.equal(older.nextCursor, null);
    assert.throws(() => c.listIntegrationTargets({ projectId: 'P', before: 'foreign-25' }), /cursor/);
    assert.equal(snapshot(c), before);
    f.pass();
});

test('local registration refuses unreadable literals and out-of-scope changes before any native work', async t => {
    const f = await integrationWorld(t);
    const request = {
        projectId: 'P', path: f.receiver, ref: 'refs/heads/main', basisCommit: f.basis,
        publicationInventory: ['file.txt'], authorizedDeltaPaths: ['file.txt'],
    };
    const unreadable = path.join(f.root, 'receiver\tcopy');
    const link = path.join(f.root, 'linked-receiver');
    await fs.mkdir(unreadable);
    await fs.symlink(unreadable, link);
    const before = snapshot(f.c);
    const starts = t.mock.method(f.c.effects, 'client');
    for (const fields of [
        { path: unreadable }, { path: link }, { ref: 'refs/heads/' + 'a'.repeat(4086) },
        { publicationInventory: ['file.txt', 'file.txt'] },
        { publicationInventory: ['file.txt', 'nested/.Git./config'] },
        { publicationInventory: ['file.txt', 'git~1/config'] },
        { publicationInventory: ['file.txt', '.git:stream'] },
        { publicationInventory: ['file.txt', 'other\tfile'] },
        { authorizedDeltaPaths: ['unpublished'] },
        { authorizedDeltaPaths: Array(1) },
    ]) {
        await assert.rejects(f.c.registerLocalTarget({ ...request, ...fields }),
            /existing bare receiver|existing branch ref|literal relative paths|within publication inventory/);
    }
    assert.equal(starts.mock.callCount(), 0);
    assert.equal(snapshot(f.c), before);
    f.pass();
});

test('a missing unrelated project allows a disjoint receiver but retains its original scope', async t => {
    const f = await integrationWorld(t), c = f.c;
    const copies = path.join(f.root, 'copies'), folder = path.join(copies, 'work');
    await fs.mkdir(folder, { recursive: true });
    await c.registerProject({ id: 'Q', sourceRoot: folder });
    await fs.rename(copies, copies + '-offline');
    const request = {
        projectId: 'P', path: f.receiver, ref: 'refs/heads/main', basisCommit: f.basis,
        publicationInventory: ['file.txt'], authorizedDeltaPaths: ['file.txt'],
    };
    const second = await c.registerLocalTarget(request);
    assert.equal(c.inspectIntegrationTarget(second.targetId).state, 'RETAINED');
    const before = snapshot(c);
    await assert.rejects(c.registerLocalTarget({ ...request, projectId: 'Q' }), /ENOENT|project root/);
    await fs.symlink(path.join(f.root, 'absent'), copies);
    await assert.rejects(c.registerLocalTarget(request), /project scope/);
    await fs.unlink(copies);
    await fs.symlink(f.receiver, copies);
    await assert.rejects(c.registerLocalTarget(request), /project scope/);
    await fs.unlink(copies);
    await fs.cp(f.receiver, copies, { recursive: true });
    await assert.rejects(c.registerLocalTarget({ ...request, path: copies }), /project scope/);
    assert.equal(snapshot(c), before);
    f.pass();
});

test('a registered local receiver excludes new projects in either direction before folder creation', async t => {
    const f = await integrationWorld(t), c = f.c;
    const parent = path.join(f.root, 'transport'), receiver = path.join(parent, 'second.git');
    await fs.cp(f.receiver, receiver, { recursive: true });
    await c.registerLocalTarget({
        projectId: 'P', path: receiver, ref: 'refs/heads/main', basisCommit: f.basis,
        publicationInventory: ['file.txt'], authorizedDeltaPaths: ['file.txt'],
    });
    const before = snapshot(c);
    const link = path.join(f.root, 'alias');
    await fs.symlink(receiver, link);
    const roots = [parent, receiver, link, path.join(receiver, 'objects')];
    const variant = path.join(f.root, 'TRANSPORT');
    if (await fs.stat(variant).catch(() => false)) roots.push(variant);
    for (const sourceRoot of roots)
        await assert.rejects(c.registerProject({ id: 'Q', sourceRoot }), /local Git receiver/);
    const destination = path.join(receiver, 'new');
    await assert.rejects(c.createProject({ id: 'Q', sourceRoot: destination }), /local Git receiver/);
    await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
    await fs.rename(parent, parent + '-offline');
    await assert.rejects(c.createProject({ id: 'Q', sourceRoot: parent }), /local Git receiver/);
    await assert.rejects(fs.stat(parent), { code: 'ENOENT' });
    assert.equal(snapshot(c), before);
    const sibling = parent + '-sibling';
    await c.createProject({ id: 'Q', sourceRoot: sibling });
    if (await fs.stat(variant + '-sibling').catch(() => false)) {
        const project = await c.registerProject({ id: 'Q', sourceRoot: variant + '-sibling' });
        assert.equal(project.sourceRoot, sibling);
    }
    f.pass();
});
