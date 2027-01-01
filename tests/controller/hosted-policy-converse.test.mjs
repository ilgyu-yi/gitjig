import test from 'node:test';
import assert from 'node:assert/strict';
import { configureOwnedRepositoryConfigurationFixture } from '../../.qualification/controller-testing.js';
import { subject } from './hosted-runtime-fixture.mjs';

test('actual held branch request excludes ruleset writes while preview and merge-only PATCH remain useful', { timeout: 90000 }, async () => {
    const f = await subject();
    let hold, pushing;
    try {
        f.configure();
        const { targetId } = await f.c.registerHostedIntegrationTarget(f.registration), w = await f.begin();
        f.c.delegateHostedIntegration({ workId: w.workId, targetId, mode: 'ordinary', operationLimit: 2 });
        const branch = await f.c.prepareIntegration({ workId: w.workId, targetId, model: f.model });
        assert.equal(branch.phase, 'RESERVED', JSON.stringify(branch));
        configureOwnedRepositoryConfigurationFixture(f.c, { origin: f.rest.origin, token: f.native.token });
        const cfg = f.c.registerRepositoryConfigurationTarget({ target: { host: 'github.com', ...f.registration.repository, actorUserId: 7 } }),
            profile = {
                version: 'compatible/v1',
                ruleset: {
                    name: 'compatible',
                    enforcement: 'active',
                    include: ['refs/heads/main'],
                    exclude: [],
                    nonFastForward: true,
                    deletion: true,
                    bypassUsers: []
                }
            };
        const preview = await f.c.previewRepositoryConfiguration({ targetId: cfg.targetId, profile });
        assert.equal(preview.phase, 'PREVIEWED');
        hold = f.native.holdReceive();
        pushing = f.c.dispatchIntegration({ operationId: branch.operationId });
        await hold.entered;
        assert.equal(f.c.inspectEffect(branch.operationId).phase, 'INVOKING');
        const refused = await f.c.applyRepositoryConfiguration({ planId: preview.planId });
        assert.equal(refused.phase, 'REFUSED', JSON.stringify(refused));
        assert.match(refused.blocked.join(' '), /Pending same-repository branch write/);
        assert.equal(refused.steps[0].state, 'PENDING');
        assert.equal(f.rest.requests.filter(r => r.method === 'POST' && r.path === '/repos/owner/repo/rulesets').length, 0);
        const merge = await f.c.previewRepositoryConfiguration({ targetId: cfg.targetId, profile: { version: 'merge-only/v1', mergeMethods: { rebase: true } } });
        assert.equal((await f.c.applyRepositoryConfiguration({ planId: merge.planId })).phase, 'CONFIRMED');
        assert.equal(f.rest.requests.filter(r => r.method === 'PATCH').length, 1);
        assert.equal(f.c.inspectEffect(branch.operationId).phase, 'INVOKING');
        hold.release();
        hold = null;
        assert.equal((await pushing).phase, 'CONFIRMED');
        pushing = null;
        assert.equal((await f.c.applyRepositoryConfiguration({ planId: preview.planId })).phase, 'CONFIRMED');
        assert.equal(f.rest.requests.filter(r => r.method === 'POST' && r.path === '/repos/owner/repo/rulesets').length, 1);
        assert.equal(f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length, 1);
        f.pass();
    } finally {
        hold?.release();
        await pushing;
        await f.close();
    }
});
