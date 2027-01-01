import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { integrationServices, integrationWorld, snapshot } from './integration-registry-fixture.mjs';

test('work-scoped retained integration pages keep unavailable originals and reject foreign cursors', async t => {
    const f = await integrationWorld(t), first = await f.prepare(), foreign = await f.prepare();
    const second = 'unavailable-second-original';
    f.c.store.run("INSERT INTO effect_operations SELECT ?,work,target,grant_id,'UNKNOWN','{' FROM effect_operations WHERE id=?", second, first.operationId);
    f.c.effects.client = () => assert.fail('Retained discovery cannot initialize native Git');
    const before = snapshot(f.c), scope = { workId: first.workId, limit: 1 };
    const page = f.c.listIntegrations(scope);
    assert.deepEqual(page.operations.map(row => [row.operationId, row.state, row.workId]), [[second, 'UNAVAILABLE', first.workId]]);
    assert.equal(page.nextCursor, second);
    assert.deepEqual(f.c.listIntegrations({ ...scope, before: second }).operations.map(row => row.operationId), [first.operationId]);
    assert.throws(() => f.c.listIntegrations({ ...scope, before: foreign.operationId }), /cursor/);
    assert.throws(() => f.c.listIntegrations({ workId: '' }), /work ID/);
    assert.deepEqual(snapshot(f.c), before);
    f.pass();
});

test('bounded original integration registry preserves paging, historical cancellation and separate outcomes without accessing receiver', async t => {
    const f = await integrationWorld(t), a = await f.prepare(), b = await f.prepare(), c = await f.prepare();
    f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN' WHERE id=?", c.operationId);
    f.c.store.run("UPDATE effect_operations SET phase='CONFIRMED',data=json_set(data,'$.integrationCommit',?) WHERE id=?", f.basis, b.operationId);
    f.c.store.run(
        'INSERT INTO effect_receipts VALUES(?,?,?,?)',
        'read',
        b.operationId,
        'reconciliation',
        JSON.stringify({ kind: 'contains-integration', targetCommit: f.basis, integrationCommit: f.basis, laterAdvancement: false, commands: [] })
    );
    f.c.store.run("UPDATE works SET state='CANCELLED',epoch=epoch+1 WHERE id=?", b.workId);
    f.c.store.run(
        'INSERT INTO effect_receipts VALUES(?,?,?,?)',
        'native-array',
        b.operationId,
        'native-preflight',
        JSON.stringify([{ argv: ['git', 'push', '--dry-run'], exitCode: 0 }])
    );
    await fs.rm(f.receiver, { recursive: true });
    f.c.effects.client = () => assert.fail('Inspection must not initialize native Git');
    const before = snapshot(f.c), page = f.c.listIntegrations({ limit: 2 });
    assert.deepEqual(page.operations.map(row => row.operationId), [c.operationId, b.operationId]);
    assert.equal(page.operations[0].transportOutcome, 'uncertain');
    assert.equal(page.operations[1].observedOutcome, 'contains-integration');
    assert.equal(page.operations[1].transportOutcome, null);
    assert.equal(page.operations[1].state, 'RETAINED');
    assert.deepEqual(f.c.listIntegrations({ before: page.nextCursor, limit: 2 }).operations.map(row => row.operationId), [a.operationId]);
    assert.equal(f.c.inspectRetainedIntegration(b.operationId).view.phase, 'CONFIRMED');
    assert.equal(snapshot(f.c), before);
    for (const options of [{ limit: 0 }, { limit: 101 }, { limit: 1.1 }, { before: 'missing' }, { unknown: true }]) assert.throws(() => f.c.listIntegrations(options));
    assert.equal(snapshot(f.c), before);
    f.pass();
});

test('legacy omitted-kind local identities and consistent hosted records remain readable, mixed family and commit drift unavailable', async t => {
    const f = await integrationWorld(t),
        a = await f.prepare(),
        op = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', a.operationId),
        target = f.c.store.one('SELECT data FROM effect_targets WHERE id=?', f.target),
        grant = f.c.store.one('SELECT data FROM effect_delegations WHERE id=?', op.grant_id);
    for (const table of ['effect_targets', 'effect_delegations', 'effect_operations']) f.c.store.run("UPDATE " + table + " SET data=json_remove(data,'$.kind')");
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'RETAINED');
    const repository = { owner: 'owner', repository: 'repo', repositoryId: 9, repositoryNodeId: 'R9', visibility: 'public' },
        endpoint = { host: 'github.com', ...repository, ref: 'refs/heads/main' };
    f.c.store.run(
        'UPDATE effect_targets SET data=? WHERE id=?',
        JSON.stringify({ kind: 'github-existing-ref', target: endpoint, repository, expectedUserId: 7, basisCommit: f.basis }),
        f.target
    );
    f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.kind','github-existing-ref')");
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'UNAVAILABLE');
    f.c.store.run("UPDATE effect_delegations SET data=json_set(data,'$.kind','github-existing-ref')");
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.family, 'github-existing-ref');
    f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.integrationCommit','bad')");
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'UNAVAILABLE');
    f.c.store.run('UPDATE effect_operations SET data=? WHERE id=?', op.data, a.operationId);
    f.c.store.run('UPDATE effect_targets SET data=? WHERE id=?', target.data, f.target);
    f.c.store.run('UPDATE effect_delegations SET data=? WHERE id=?', grant.data, op.grant_id);
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'RETAINED');
    f.pass();
});

test('malformed/oversized operation, target, grant and receipts stay visible without reaching original inspector', async t => {
    const f = await integrationWorld(t),
        a = await f.prepare(),
        b = await f.prepare(),
        row = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', b.operationId),
        inspect = f.c.effects.inspect.bind(f.c.effects);
    let calls = 0;
    f.c.effects.inspect = (...args) => {
        calls++;
        return inspect(...args);
    };
    for (const [table, id, bad] of [
        ['effect_operations', b.operationId, '{'],
        ['effect_operations', b.operationId, ' '.repeat(1048577)],
        ['effect_targets', f.target, ' '.repeat(131073)],
        ['effect_delegations', row.grant_id, ' '.repeat(65537)]
    ]) {
        const saved = f.c.store.one('SELECT data FROM ' + table + ' WHERE id=?', id).data;
        f.c.store.run('UPDATE ' + table + ' SET data=? WHERE id=?', bad, id);
        calls = 0;
        const before = snapshot(f.c);
        assert.equal(f.c.inspectRetainedIntegration(b.operationId).entry.state, 'UNAVAILABLE');
        assert.equal(calls, 0);
        assert.equal(snapshot(f.c), before);
        assert.ok(f.c.listIntegrations().operations.some(item => item.operationId === b.operationId));
        f.c.store.run('UPDATE ' + table + ' SET data=? WHERE id=?', saved, id);
    }
    for (const data of ['{', 'x'.repeat(1048577)]) {
        f.c.store.run('INSERT INTO effect_receipts VALUES(?,?,?,?)', 'bad-receipt', b.operationId, 'send', data);
        calls = 0;
        assert.equal(f.c.inspectRetainedIntegration(b.operationId).entry.state, 'UNAVAILABLE');
        assert.equal(calls, 0);
        assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'RETAINED');
        f.c.store.run('DELETE FROM effect_receipts WHERE id=?', 'bad-receipt');
    }
    for (const observation of [
        { kind: 'contains-integration' }, { kind: 'contains-integration', targetCommit: 'bad', commands: [] },
        { kind: 'unsupported', targetCommit: null, commands: [] },
        { kind: 'contains-integration', targetCommit: f.basis, integrationCommit: 'b'.repeat(40), commands: [] }
    ]) {
        f.c.store.run('INSERT INTO effect_receipts VALUES(?,?,?,?)', 'bad-observation', b.operationId, 'reconciliation', JSON.stringify(observation));
        assert.equal(f.c.inspectRetainedIntegration(b.operationId).entry.state, 'UNAVAILABLE');
        f.c.store.run('DELETE FROM effect_receipts WHERE id=?', 'bad-observation');
    }
    for (let i = 0; i < 257; i++)f.c.store.run('INSERT INTO effect_receipts VALUES(?,?,?,?)', 'overflow' + i, b.operationId, 'readback', '{}');
    calls = 0;
    assert.equal(f.c.inspectRetainedIntegration(b.operationId).entry.state, 'UNAVAILABLE');
    assert.equal(calls, 0);
    f.pass();
});

test('unrelated grants fail, captured assignment ancestry survives cancellation without becoming current authority', async t => {
    const f = await integrationWorld(t),
        a = await f.prepare(),
        b = await f.prepare(),
        grant = f.c.store.one('SELECT grant_id FROM effect_operations WHERE id=?', b.operationId).grant_id;
    f.c.store.run('UPDATE effect_operations SET grant_id=? WHERE id=?', grant, a.operationId);
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'UNAVAILABLE');
    f.c.store.run("UPDATE effect_delegations SET data=json_set(data,'$.scope','delegation-lineage') WHERE id=?", grant);
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'UNAVAILABLE');
    const source = f.c.createConversation().conversationId, destination = f.c.createConversation().conversationId;
    f.c.store.run(
        'INSERT INTO conversation_assignments VALUES(?,?,?,?,?,?)',
        'captured-child',
        source,
        destination,
        a.workId,
        'CANCELLED',
        JSON.stringify({ operation: 'task', source: { workId: b.workId } })
    );
    f.c.store.run("UPDATE works SET data=json_set(data,'$.assignmentId','captured-child'),state='CANCELLED' WHERE id=?", a.workId);
    f.c.store.run("UPDATE works SET state='CANCELLED',epoch=epoch+1 WHERE id=?", b.workId);
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'RETAINED');
    f.c.store.run('UPDATE works SET project=NULL WHERE id=?', b.workId);
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'RETAINED');
    const setRequest = (workId, raw) => f.c.store.run('UPDATE sources SET raw=? WHERE id=(SELECT source FROM works WHERE id=?)', raw, workId);
    const request = 'Assigned child work ' + '한'.repeat(600);
    setRequest(a.workId, request);
    setRequest(b.workId, 'Different owner grant request');
    const page = f.c.listIntegrations({ workId: a.workId, includeRequestPreview: true });
    assert.equal(page.operations[0].operationId, a.operationId);
    assert.equal(page.operations[0].requestPreview, request.slice(0, 120));
    assert.deepEqual(page.operations[0], f.c.inspectRetainedIntegration(a.operationId, true).entry);
    assert.ok(!Object.hasOwn(f.c.inspectRetainedIntegration(a.operationId).entry, 'requestPreview'));
    assert.ok(!Object.hasOwn(f.c.listIntegrations({ workId: a.workId }).operations[0], 'requestPreview'));
    f.c.store.run('UPDATE works SET project=NULL WHERE id=?', a.workId);
    assert.equal(f.c.inspectRetainedIntegration(a.operationId).entry.state, 'UNAVAILABLE');
    assert.ok(!Object.hasOwn(f.c.listIntegrations({ workId: a.workId, includeRequestPreview: true }).operations[0], 'requestPreview'));
    f.pass();
});

test('consistent publication/configuration families remain outside integration cursor scope; mixed/unknown rows stay unavailable', async t => {
    const f = await integrationWorld(t), a = await f.prepare(), b = await f.prepare();
    f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.kind','unrecognized') WHERE id=?", b.operationId);
    assert.equal(f.c.inspectRetainedIntegration(b.operationId).entry.state, 'UNAVAILABLE');
    for (const [kind, target] of [['publication', 'github-publication'], ['configuration', 'native-repository-configuration']]) {
        f.c.store.run('INSERT OR REPLACE INTO effect_targets VALUES(?,?,?)', 'foreign-target', 'P', JSON.stringify({ kind: target }));
        f.c.store.run('INSERT OR REPLACE INTO effect_delegations VALUES(?,?,?,?,?)', 'foreign-grant', b.workId, 'foreign-target', 1, JSON.stringify({ kind }));
        f.c.store.run('UPDATE effect_operations SET data=?,target=?,grant_id=? WHERE id=?', JSON.stringify({ kind }), 'foreign-target', 'foreign-grant', b.operationId);
        assert.deepEqual(f.c.listIntegrations().operations.map(row => row.operationId), [a.operationId]);
        assert.throws(() => f.c.listIntegrations({ before: b.operationId }), /cursor/);
    }
    f.pass();
});

test('an interrupted integration fixture closes each service that finishes starting', async () => {
    const owner = new AbortController();
    let teardown;
    const open = integrationServices({ signal: owner.signal, after: hook => { teardown = hook; } });
    const closed = [];
    const failure = Error('first close failed');
    await open(async () => ({ close() { closed.push('first'); throw failure; } }));

    const pending = Promise.withResolvers();
    const opening = open(() => pending.promise);
    owner.abort(Error('setup cancelled'));
    const cleanup = teardown();
    const denied = assert.rejects(opening, owner.signal.reason);
    await assert.rejects(open(() => assert.fail('started after cancellation')), owner.signal.reason);
    pending.resolve({ async close() { closed.push('late'); } });
    await denied;
    await assert.rejects(cleanup, error => {
        assert.ok(error instanceof AggregateError);
        assert.deepEqual(error.errors, [failure]);
        return true;
    });
    assert.deepEqual(closed, ['first', 'late']);
});

test('a failed service start preserves its cause and releases the original integration fixture', async () => {
    let teardown, closes = 0;
    const open = integrationServices({ signal: new AbortController().signal, after: hook => { teardown = hook; } });
    await open(async () => ({ close() { closes++; } }));
    const failure = Error('policy setup failed');
    await assert.rejects(open(async () => { throw failure; }), failure);
    await teardown();
    assert.equal(closes, 1);
    await assert.rejects(open(() => assert.fail('started during teardown')), /fixture is closing/);
});
