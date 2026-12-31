import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { subject } from './hosted-runtime-fixture.mjs';
import { configureOwnedContributionFixture, configureOwnedMergeFixture } from '../../.qualification/controller-testing.js';
import { mergeFixture } from '../platform/merge-fixture.mjs';

test('a maintainer-synchronized source gets a new exact review under the original work and grant without another push', { timeout: 120000 }, async t => {
    const ref = 'refs/heads/feature/path', f = await subject({ normalNative: true, ref, readAllRefs: true });
    try {
        await f.native.command(['update-ref', ref, f.native.B]);
        f.configure();
        const { targetId } = await f.c.registerHostedIntegrationTarget({ ...f.registration, ref });
        const github = await mergeFixture(t, { fixtureRoot: path.dirname(f.native.root), nativeRepository: { bare: f.native.receiver } });
        configureOwnedContributionFixture(f.c, { origin: github.origin, token: 'owned-native-merge-only' });
        configureOwnedMergeFixture(f.c, { origin: github.origin, token: 'owned-native-merge-only' });
        const resource = await f.c.trackRepositoryResource({ repository: { owner: 'owner', repository: 'repo', repositoryId: 9, repositoryNodeId: 'R9' }, kind: 'pull-request', number: 12 });
        await f.c.registerMergeTarget({ resourceId: resource.resourceId ?? resource.id, sourceBranchTargetId: targetId, baseRef: 'main' });
        const w = await f.begin();
        f.c.delegateHostedIntegration({ workId: w.workId, targetId, mode: 'ordinary', operationLimit: 2 });
        const prepared = await f.c.prepareIntegration({ workId: w.workId, targetId, model: f.model });
        assert.equal(prepared.phase, 'RESERVED', JSON.stringify(prepared));
        const previous = await f.c.dispatchIntegration({ operationId: prepared.operationId });
        assert.equal(previous.phase, 'CONFIRMED', JSON.stringify(previous));
        const original = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', previous.operationId);
        const oldTree = (await f.native.command(['rev-parse', previous.integrationCommit + '^{tree}'])).toString().trim();
        const baseTree = (await f.native.command(['rev-parse', f.native.B + '^{tree}'])).toString().trim();
        const downstream = (await f.native.command(['commit-tree', baseTree, '-p', f.native.B, '-m', 'Concurrent maintainer target update'])).toString().trim();
        await f.native.command(['update-ref', 'refs/heads/main', downstream, f.native.B]);
        const synchronized = (await f.native.command([
            'commit-tree', oldTree, '-p', previous.integrationCommit, '-p', downstream, '-m',
            'Maintainer synchronizes the PR source'
        ])).toString().trim();
        await f.native.command(['update-ref', ref, synchronized, previous.integrationCommit]);
        const context = f.c.inspectFirstIntegrationPreparation(w.workId, targetId, previous.operationId);
        assert.equal(context.eligible, true, JSON.stringify(context.holds));
        const updated = await f.c.prepareFirstIntegration({
            workId: w.workId,
            targetId,
            model: f.model,
            expectedContext: context.contextFingerprint,
            previousOperationId: previous.operationId
        });
        assert.equal(updated.phase, 'CONFIRMED', JSON.stringify(updated));
        assert.equal(updated.previousOperationId, previous.operationId);
        assert.equal(updated.workId, previous.workId);
        assert.equal(updated.integrationCommit, synchronized);
        assert.equal(updated.transportOutcome, null);
        assert.equal(updated.observedOutcome, 'contains-integration');
        assert.notEqual(updated.candidateVersion, previous.candidateVersion, 'new ancestry calls for a fresh checked candidate even with equal bytes');
        const checked = f.c.inspectChange(w.workId);
        assert.ok(checked.checks.some(x => x.candidate === updated.candidateVersion && x.status === 'pass'));
        assert.ok(checked.launches.some(x => x.role === 'reviewer' && x.data.inputVersions.candidate === updated.candidateVersion));
        const current = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', updated.operationId);
        assert.equal(current.grant_id, original.grant_id);
        assert.deepEqual(f.c.store.one('SELECT * FROM effect_operations WHERE id=?', previous.operationId), original);
        assert.equal(f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length, 1);
        assert.equal((await f.native.command(['rev-parse', 'refs/heads/main'])).toString().trim(), downstream);
        github.pass();
        f.pass();
    } finally { await f.close(); }
});
