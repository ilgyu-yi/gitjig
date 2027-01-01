import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { localIntegration, prepareReviewedIntegration } from './local-integration-fixture.mjs';

test('a moved receiver requires a new review on the same operation before integration', { timeout: 180_000 }, async t => {
    const fixture = await localIntegration(t);
    const { c, git, seed, source, dirty, initial, receiver, basisCommit, targetId } = fixture;
    const { workId, model, prepared, derived } = await prepareReviewedIntegration(fixture);

    await fs.writeFile(path.join(seed, 'server.txt'), 'Actual unrelated receiver addition\n');
    await git('-C', seed, 'add', 'server.txt');
    const laterTree = (await git('-C', seed, 'write-tree')).trim();
    const next = (await git('-C', seed, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgsign=false', 'commit-tree', laterTree, '-p', basisCommit, '-m', 'Independent receiver change')).trim();
    await git('-C', seed, 'push', receiver, next + ':refs/heads/main');
    const operationId = prepared.operationId;
    const rejected = await c.dispatchIntegration({ operationId });
    assert.equal(rejected.phase, 'REFUSED', JSON.stringify(rejected));
    assert.equal((await git('--git-dir=' + receiver, 'rev-parse', 'refs/heads/main')).trim(), next);

    const oldExecution = c.inspectChange(workId).execution.consumed;
    const rebuilt = await c.prepareIntegration({ workId, targetId, model, operationId });
    assert.equal(rebuilt.phase, 'RESERVED', JSON.stringify(rebuilt));
    assert.equal(rebuilt.expectedBase, next);
    const current = c.inspectChange(workId);
    assert.notEqual(current.candidateVersion, derived.candidateVersion);
    assert.ok(current.checks.some(r => r.candidate === current.candidateVersion && r.status === 'pass'));
    assert.ok(current.launches.some(l => l.role === 'reviewer' && l.data.inputVersions.candidate === current.candidateVersion));
    assert.ok(current.execution.consumed > oldExecution);
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', workId).n, 1);

    const sent = await c.dispatchIntegration({ operationId });
    assert.equal(sent.phase, 'CONFIRMED', JSON.stringify(sent));
    assert.equal(await git('--git-dir=' + receiver, 'show', 'refs/heads/main:consumer.cjs'), initial.replace('exports=2', 'exports=3'));
    assert.equal(await git('--git-dir=' + receiver, 'show', 'refs/heads/main:server.txt'), 'Actual unrelated receiver addition\n');
    await git('--git-dir=' + receiver, 'merge-base', '--is-ancestor', next, sent.integrationCommit);
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), dirty);
});
