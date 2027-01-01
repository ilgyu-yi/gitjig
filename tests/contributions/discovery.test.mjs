import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openController } from '../../dist/controller/controller.js';
import { browseContributions } from '../../dist/ui/contribution-browser.js';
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

test('a returning pull request head selects its retained results independently of history order', async t => {
    const world = await fixture();
    t.after(() => world.close());
    const { c, server } = world;
    const original = '1'.repeat(40), other = '2'.repeat(40);
    let head = original;
    const [respond] = server.listeners('request');
    server.removeListener('request', respond);
    server.on('request', (req, res) => {
        const end = res.end.bind(res);
        res.end = raw => {
            const body = JSON.parse(raw);
            if (req.url.endsWith('/pulls/1')) body.head.sha = head;
            if (body.check_runs && head === other)
                Object.assign(body.check_runs[0], { id: 502, conclusion: 'failure' });
            return end(JSON.stringify(body));
        };
        return respond(req, res);
    });
    const first = await c.trackRepositoryResource(resource(1));
    const { resourceId } = first;
    const refresh = async () => (await c.refreshContributions({ resourceIds: [resourceId] }))[0].view;
    head = other;
    world.setBad(true);
    const partial = await refresh();
    assert.match(partial.missing.join(' '), /verification:/);
    assert.deepEqual(partial.selected.verification, first.selected.verification);
    assert.equal(partial.selected.review.headSha, other);
    assert.deepEqual(partial.selected.review.reviewsOnHead, {});
    assert.deepEqual(partial.selected.review.reviewsOnOtherCommits, { APPROVED: 1 });
    world.setBad(false);
    const second = await refresh();
    assert.deepEqual(second.selected.review, partial.selected.review);
    head = original;
    const restored = await refresh();
    assert.deepEqual(restored.missing, []);
    assert.deepEqual(restored.observations, second.observations);
    const checks = restored.observations.filter(row => row.facet === 'verification');
    assert.deepEqual(checks.map(row => row.data.value.checks[0].conclusion), ['success', 'failure']);
    assert.equal(restored.selected.verification.observationId, checks[0].id);
    assert.equal(restored.selected.verification.headSha, original);
    assert.equal(restored.selected.verification.checks.success, 1);
    assert.equal(second.selected.verification.observationId, checks[1].id);
    assert.equal(second.selected.verification.checks.failure, 1);
    assert.equal(restored.selected.review.headSha, original);
    assert.deepEqual(restored.selected.review.reviewsOnHead, { APPROVED: 1 });
    assert.deepEqual(restored.selected.review.reviewsOnOtherCommits, {});
    assert.deepEqual(restored.selected, first.selected);
    await assert.rejects(browseContributions({
        guard() {},
        choose: async (_, labels) => {
            if (labels.includes('Inspect retained observations')) {
                head = other;
                assert.deepEqual((await refresh()).observations, restored.observations);
            }
            return labels[0];
        },
        show: () => assert.fail('A changed selection must be reviewed again')
    }, c), /observations changed/);
    head = original;
    await refresh();
    await c.close();
    const reopened = await openController({ installationHome: path.join(world.root, 'home') }, { managementOnly: true });
    try {
        const calls = world.calls;
        assert.deepEqual(reopened.inspectContributions({ resourceId }), restored);
        let shown = false;
        await browseContributions({
            guard() {},
            choose: async (_, labels) => shown ? 'Back' : labels[0],
            show: async (_, text) => {
                const selection = text.split('"observations"')[0];
                assert.ok(selection.includes(original) && selection.includes(checks[0].id));
                assert.ok(!selection.includes(other));
                shown = true;
            }
        }, reopened);
        assert.ok(shown);
        assert.equal(world.calls, calls);
    } finally { await reopened.close(); }
});

test('an inconsistent selection cannot supply results from another facet or an altered payload', async t => {
    const { world: { c }, pull: { resourceId, observations } } = await trackedPullRequest(t);
    const review = observations.find(o => o.facet === 'review');
    const verification = observations.find(o => o.facet === 'verification');
    c.store.run("UPDATE tracked_resources SET data=json_set(data,'$.selected.verification',?) WHERE id=?", review.id, resourceId);
    c.store.run("UPDATE contribution_observations SET data=json_set(data,'$.value.rows[0].state','DISMISSED') WHERE id=?", review.id);
    const view = c.inspectContributions({ resourceId });
    assert.deepEqual(view.selected.verification, { state: 'UNAVAILABLE' });
    assert.deepEqual(view.selected.review, { state: 'UNAVAILABLE' });
    assert.ok(view.observations.some(o => o.id === verification.id));
    assert.throws(() => c.prepareContributionSummary({ resourceId }), /Selected contribution observation unavailable/);
});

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

test('equivalent profiles join one native read and reuse the original resource across key orders', async t => {
    const world = await fixture();
    t.after(() => world.close());
    const original = resource(1);
    const reordered = { number: 1, kind: original.kind, repository: Object.fromEntries(Object.entries(repository).reverse()) };
    const [first, joined] = await Promise.all([original, reordered].map(input => world.c.trackRepositoryResource(input)));
    assert.equal(first.resourceId, joined.resourceId);
    const initialRequests = world.requests.map(request => request.path);
    const repeated = await world.c.trackRepositoryResource(reordered);
    assert.equal(repeated.resourceId, first.resourceId);
    assert.equal(repeated.registrationSourceId, first.registrationSourceId);
    assert.deepEqual(world.requests.slice(initialRequests.length).map(request => request.path), initialRequests);
    assert.equal(discover(world).resources.length, 1);

    // Earlier releases retained profile key order in both records.
    const { store } = world.c;
    const source = store.one('SELECT * FROM sources WHERE id=?', first.registrationSourceId);
    const previous = JSON.stringify({ ...JSON.parse(source.raw), request: reordered });
    store.run('UPDATE sources SET raw=? WHERE id=?', previous, source.id);
    const retained = store.one('SELECT data FROM tracked_resources WHERE id=?', first.resourceId);
    store.run('UPDATE tracked_resources SET data=? WHERE id=?',
        JSON.stringify({ ...JSON.parse(retained.data), input: reordered }), first.resourceId);
    const legacy = await world.c.trackRepositoryResource(original);
    assert.equal(legacy.resourceId, first.resourceId);
    assert.equal(legacy.registrationSourceId, source.id);
    assert.equal(store.one('SELECT raw FROM sources WHERE id=?', source.id).raw, previous);
    assert.equal(JSON.stringify(legacy.input), JSON.stringify(reordered));

    const calls = world.calls;
    await assert.rejects(async () => world.c.trackRepositoryResource({
        ...original, repository: { ...repository, repository: 'renamed' }
    }), /canonical request differs/);
    assert.equal(world.calls, calls);
});

test('an inconsistent retained PR cannot be inspected, linked or refreshed as a different PR', async t => {
    const { world, pull } = await trackedPullRequest(t);
    const { c } = world, { resourceId } = pull;
    c.store.run("UPDATE tracked_resources SET data=json_set(data,'$.input.number',2) WHERE id=?", resourceId);
    assert.equal(discover(world).resources[0].state, 'UNAVAILABLE');
    const before = ledgerRows(c.store), calls = world.calls;
    const [refresh] = await c.refreshContributions({ resourceIds: [resourceId] });
    assert.equal(world.calls, calls);
    assert.equal(refresh.state, 'unavailable');
    assert.match(refresh.reason, /registration/i);
    assert.throws(() => c.inspectContributions({ resourceId }), /registration/i);
    await assert.rejects(c.setResourceSummaryParent({ childId: resourceId, parentId: null, expectedRevision: 0 }), /registration/i);
    assert.equal(world.calls, calls);
    assert.deepEqual(ledgerRows(c.store), before);
});

test('four damaged records cannot starve healthy collection or become native read targets', { timeout: 15000 }, async t => {
    const { world, pull } = await trackedPullRequest(t);
    const { c } = world;
    for (const number of [8, 9, 10, 11]) {
        const { resourceId } = await c.trackRepositoryResource({ repository, kind: 'issue', number });
        c.store.run("UPDATE tracked_resources SET data='{' WHERE id=?", resourceId);
    }
    const start = world.calls;
    const entered = Promise.withResolvers();
    world.onReview(entered.resolve);
    c.startContributionRefresh();
    await entered.promise;
    const [joined] = await c.refreshContributions({ resourceIds: [pull.resourceId] });
    assert.equal(joined.state, 'observed');
    const mixed = await c.refreshContributions();
    assert.equal(mixed.length, 4);
    assert.deepEqual(mixed.filter(row => row.state === 'observed').map(row => row.resourceId), [pull.resourceId]);
    assert.equal(mixed.filter(row => row.state === 'unavailable').length, 3);
    assert.equal(world.requests.slice(start).some(request => request.path.includes('/issues/')), false);
    assert.equal(discover(world).resources.filter(row => row.state === 'UNAVAILABLE').length, 4);
});

test('a changed registration between native reads cannot receive observations or a new parent', async t => {
    const { world, pull } = await trackedPullRequest(t);
    const { c } = world, { resourceId } = pull;
    const parent = await c.trackRepositoryResource({ repository, kind: 'issue', number: 8 });
    const prior = ledgerRows(c.store);
    let damaged;
    const damage = id => {
        c.store.run("UPDATE tracked_resources SET data=json_set(data,'$.input.number',42) WHERE id=?", id);
        damaged = ledgerRows(c.store);
    };
    world.onReview(() => damage(resourceId));
    const [late] = await c.refreshContributions({ resourceIds: [resourceId] });
    assert.equal(late.state, 'unavailable');
    const restore = () => {
        assert.deepEqual(ledgerRows(c.store), damaged);
        for (const row of prior.find(([name]) => name === 'tracked_resources')[1])
            c.store.run('UPDATE tracked_resources SET data=? WHERE id=?', row.data, row.id);
        assert.deepEqual(ledgerRows(c.store), prior);
    };
    restore();
    for (const id of [parent.resourceId, resourceId]) {
        const before = world.calls;
        world.onReview(() => damage(id));
        await assert.rejects(c.setResourceSummaryParent({
            childId: resourceId, parentId: parent.resourceId, expectedRevision: 0
        }), /registration/i);
        assert.equal(world.requests.slice(before).some(request => request.path.includes('/issues/42')), false);
        restore();
    }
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
            assert.throws(() => world.c.inspectContributions({ resourceId: pull.resourceId }), /registration/i);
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
