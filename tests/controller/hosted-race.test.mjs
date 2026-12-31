import test from 'node:test';
import assert from 'node:assert/strict';
import { subject } from './hosted-runtime-fixture.mjs';

test('actual remote B advance invalidates hosted preparation; same operation rebuilds effective context and fresh review before one send', { timeout: 90000 }, async () => {
    const f = await subject();
    try {
        f.configure();
        const { targetId } = await f.c.registerHostedIntegrationTarget(f.registration), w = await f.begin();
        f.c.delegateHostedIntegration({ workId: w.workId, targetId, mode: 'ordinary', operationLimit: 2 });
        const p = await f.c.prepareIntegration({ workId: w.workId, targetId, model: f.model });
        assert.equal(p.phase, 'RESERVED', JSON.stringify(p));
        const oldCandidate = f.c.inspectChange(w.workId).candidateVersion;
        const blob = String(await f.native.command(['hash-object', '-w', '--stdin'], Buffer.from('Actual independent server addition\n'))).trim(),
            oldTree = String(await f.native.command(['ls-tree', f.native.B]));
        const tree = String(await f.native.command(['mktree'], Buffer.from(oldTree + `100644 blob ${blob}\tserver.txt\n`))).trim();
        const B = String(await f.native.command(['commit-tree', tree, '-p', f.native.B, '-m', 'Receiver advanced'])).trim();
        await f.native.command(['update-ref', 'refs/heads/main', B, f.native.B]);
        const stale = await f.c.dispatchIntegration({ operationId: p.operationId });
        assert.equal(stale.phase, 'REFUSED', JSON.stringify(stale));
        assert.equal(f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length, 0);
        assert.equal(String(await f.native.command(['rev-parse', 'refs/heads/main'])).trim(), B);
        const next = await f.c.prepareIntegration({ workId: w.workId, targetId, model: f.model, operationId: p.operationId });
        assert.equal(next.phase, 'RESERVED', JSON.stringify(next));
        assert.equal(next.expectedBase, B);
        const current = f.c.inspectChange(w.workId);
        assert.notEqual(current.candidateVersion, oldCandidate);
        assert.ok(current.checks.some(r => r.candidate === current.candidateVersion && r.status === 'pass'));
        assert.ok(current.launches.some(l => l.role === 'reviewer' && l.data.inputVersions.candidate === current.candidateVersion));
        assert.equal((await f.c.dispatchIntegration({ operationId: p.operationId })).phase, 'CONFIRMED');
        assert.equal(String(await f.native.command(['show', 'refs/heads/main:server.txt'])), 'Actual independent server addition\n');
        assert.equal(f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length, 1);
        assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', targetId).n, 1);
        f.pass();
    } finally { await f.close(); }
});
