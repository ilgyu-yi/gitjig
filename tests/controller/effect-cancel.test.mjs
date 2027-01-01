import test from 'node:test';
import assert from 'node:assert/strict';
import { localIntegration, prepareReviewedIntegration } from './local-integration-fixture.mjs';

test('cancelling prepared work refuses dispatch and retains the original operation and spending', { timeout: 180_000 }, async t => {
    const fixture = await localIntegration(t);
    const { c, git, receiver, basisCommit } = fixture;
    const { workId, prepared } = await prepareReviewedIntegration(fixture);
    const before = c.inspectWork(workId);
    await c.cancelWork({ workId, expectedEpoch: before.epoch });
    const cancelled = await c.dispatchIntegration({ operationId: prepared.operationId });
    assert.equal(cancelled.phase, 'REFUSED');
    const after = c.inspectWork(workId);
    assert.equal(after.state, 'CANCELLED');
    assert.equal(after.epoch, before.epoch + 1);
    assert.deepEqual(after.allowance, before.allowance);
    assert.equal(c.store.all("SELECT * FROM effect_receipts WHERE operation=? AND kind='send'", prepared.operationId).length, 0);
    assert.equal((await git('--git-dir=' + receiver, 'rev-parse', 'refs/heads/main')).trim(), basisCommit);
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', workId).n, 1);
    assert.equal(c.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state IN ('ADMITTED','QUARANTINED')").n, 0);
});
