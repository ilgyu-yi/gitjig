import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, repository, resource } from './fixture.mjs';

function ledgerRows(store) {
    const tables = store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    return tables.map(({ name }) => [name, store.all('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid')]);
}

// Successful, unavailable and refused reads must all leave the original records intact.
function discover(world) {
    const { c, calls } = world;
    const before = ledgerRows(c.store);
    try {
        return c.listTrackedResources();
    } finally {
        assert.equal(world.calls, calls);
        assert.deepEqual(ledgerRows(c.store), before);
    }
}

async function trackedPullRequest(t) {
    const world = await fixture();
    t.after(() => world.close());
    assert.deepEqual(discover(world).resources, []);
    world.merged.add(1);
    const pull = await world.c.trackRepositoryResource(resource(1));
    return { world, pull };
}

test('retained contribution discovery lists both types without a fetch or private content', async t => {
    const { world, pull } = await trackedPullRequest(t);
    const issue = await world.c.trackRepositoryResource({ repository, kind: 'issue', number: 8 });
    const listed = discover(world);
    const { resources } = listed;
    assert.equal(resources.length, 2);
    const row = resources.find(item => item.resourceId === pull.resourceId);
    assert.equal(row.state, 'RETAINED');
    assert.equal(row.merged, true);
    assert.equal(row.nativeId, pull.nativeId);
    assert.deepEqual(row.input, resource(1));
    assert.equal(resources.find(item => item.resourceId === issue.resourceId).merged, false);
    assert.doesNotMatch(JSON.stringify(listed), /Preserve meaning|actual fixture CI|fixture-only/);
});

test('an unreadable identity or registration remains visible as unavailable', async t => {
    const { world, pull } = await trackedPullRequest(t);
    const { store } = world.c;
    const tracked = store.one('SELECT * FROM tracked_resources WHERE id=?', pull.resourceId);
    const source = store.one('SELECT * FROM sources WHERE id=?', pull.registrationSourceId);
    function check(table, original, column, value) {
        const replace = next => store.run('UPDATE ' + table + ' SET ' + column + '=? WHERE id=?', next, original.id);
        replace(value);
        try {
            const rows = discover(world).resources;
            assert.equal(rows.length, 1);
            assert.equal(rows[0].state, 'UNAVAILABLE', table + '.' + column + ' ' + String(value).slice(0, 100));
        } finally {
            replace(original[column]);
        }
    }

    const data = JSON.parse(tracked.data);
    for (const [column, value] of [
        ['data', '{'], ['repository_id', 10], ['resource_id', 0], ['kind', 'issue'], ['number', 10],
        ['data', JSON.stringify({ ...data, merged: 'true' })],
        ['data', JSON.stringify({ ...data, mergeSha: ['3'.repeat(40)] })],
        ['data', JSON.stringify({ ...data, missing: null })],
        ['data', JSON.stringify({ ...data, registrationSource: 'missing' })],
        ['data', ' '.repeat(131073)],
    ]) check('tracked_resources', tracked, column, value);

    check('sources', source, 'raw', JSON.stringify({
        request: resource(1), validatedIdentity: { id: 999, nodeId: 'FOREIGN' }, repositoryId: 9, repositoryNodeId: 'R9',
    }));
    check('sources', source, 'raw', JSON.stringify({ ...JSON.parse(source.raw), unused: 'x'.repeat(1048576) }));
    check('sources', source, 'origin', JSON.stringify({ kind: 'owner-resource-track', unused: 'x'.repeat(4096) }));
    assert.equal(discover(world).resources[0].state, 'RETAINED');
});

test('discovery refuses an inventory over the supported limit without returning a prefix', async t => {
    const { world } = await trackedPullRequest(t);
    for (let n = 1; n <= 16; n++) {
        if (n === 16) assert.equal(discover(world).resources.length, 16);
        world.c.store.run('INSERT INTO tracked_resources VALUES(?,?,?,?,?,?,?,?)',
            'overflow-' + n, 'issue', 9, 'R9', 1000 + n, 'I' + n, 100 + n, '{}');
    }
    assert.throws(() => discover(world), /exceeds the supported limit of 16/);
});
