import test from 'node:test';
import assert from 'node:assert/strict';
import {subject} from './merge-controller-fixture.mjs';

for (const original of ['current handoff', 'historical preparation']) {
    test('agent dispatch is unavailable for a ' + original, async t => {
        const f = await subject(t);
        f.grant();
        const prepared = await f.c.prepareOwnerMerge(f.workId, f.targetId, f.branchOperationId);
        if (original === 'historical preparation')
            f.c.store.run("UPDATE effect_operations SET data=json_remove(data,'$.handoffMode') WHERE id=?", prepared.operationId);
        const tables = ['effect_operations', 'effect_receipts', 'runs', 'budgets'];
        const snapshot = () => JSON.stringify(tables.map(table => f.c.store.all('SELECT * FROM ' + table + ' ORDER BY rowid')));
        const before = snapshot(), requests = f.native.requests.length;
        const context = f.c.inspectMergeDispatch(prepared.operationId);
        assert.equal(context.eligible, false);
        assert.match(context.holds.join(' '), /authorized base ref/);
        await assert.rejects(f.c.dispatchMerge(prepared.operationId), /authorized base ref/);
        await assert.rejects(f.c.dispatchOwnerMerge({operationId: prepared.operationId, expectedContext: context.fingerprint}, () => {
            assert.fail('Disabled dispatch performed write admission');
        }), /authorized base ref/);
        assert.equal(snapshot(), before);
        assert.equal(f.native.requests.length, requests);
        assert.equal(f.native.puts(), 0);
        f.native.pass();
    });
}
