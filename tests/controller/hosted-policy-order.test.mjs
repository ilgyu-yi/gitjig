import test from 'node:test';
import assert from 'node:assert/strict';
import { configureOwnedRepositoryConfigurationFixture } from '../../.qualification/controller-testing.js';
import { subject } from './hosted-runtime-fixture.mjs';

const profile = () => ({
    version: 'compatible-rules/v1',
    ruleset: {
        name: 'ordinary-compatible',
        enforcement: 'active',
        include: ['refs/heads/main'],
        exclude: [],
        nonFastForward: true,
        deletion: true,
        bypassUsers: []
    }
});

function configure(f) {
    configureOwnedRepositoryConfigurationFixture(f.c, { origin: f.rest.origin, token: f.native.token });
    return f.c.registerRepositoryConfigurationTarget({ target: { host: 'github.com', ...f.registration.repository, actorUserId: 7 } }).targetId;
}

test('actual held native ruleset write prevents branch handoff; old uncertain compare-forward journal requires exact read-only settlement', { timeout: 90000 }, async () => {
    const f = await subject();
    let hold;
    try {
        f.configure();
        const { targetId } = await f.c.registerHostedIntegrationTarget(f.registration), w = await f.begin();
        f.c.delegateHostedIntegration({ workId: w.workId, targetId, mode: 'ordinary', operationLimit: 2 });
        let branch = await f.c.prepareIntegration({ workId: w.workId, targetId, model: f.model });
        assert.equal(branch.phase, 'RESERVED', JSON.stringify(branch));
        const cfgTarget = configure(f),
            preview = await f.c.previewRepositoryConfiguration({ targetId: cfgTarget, profile: profile() });
        hold = f.rest.holdRuleset();
        const applying = f.c.applyRepositoryConfiguration({ planId: preview.planId });
        await hold.entered;
        assert.equal(f.c.inspectRepositoryConfiguration(preview.planId).steps[0].state, 'INVOKING');
        let refused = await f.c.dispatchIntegration({ operationId: branch.operationId });
        assert.equal(refused.phase, 'REFUSED', JSON.stringify(refused));
        assert.match(refused.blocked.join(' '), /Pending same-repository ruleset write/);
        assert.equal(f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length, 0);
        hold.release();
        hold = null;
        assert.equal((await applying).phase, 'CONFIRMED');
        // A distinct legitimate update operation owns its actual creation chain. A
        // partial native PUT leaves an uncertain old journal even after explicit repair.
        const desired = profile();
        desired.version = 'disabled-rules/v2';
        desired.ruleset.enforcement = 'disabled';
        desired.ruleset.nonFastForward = false;
        desired.ruleset.deletion = false;
        let update = await f.c.previewRepositoryConfiguration({ targetId: cfgTarget, profile: desired, ownedCreationOperationId: preview.planId });
        f.rest.partialNextPut();
        update = await f.c.applyRepositoryConfiguration({ planId: update.planId });
        assert.equal(update.phase, 'UNKNOWN', JSON.stringify(update));
        update = await f.c.reconcileRepositoryConfiguration({ planId: update.planId });
        const original = update.steps.find(j => j.kind === 'update-owned-ruleset');
        assert.equal(original.state, 'UNKNOWN');
        assert.equal(original.transportOutcome, 'uncertain');
        const revised = await f.c.previewRepositoryConfiguration({ targetId: cfgTarget, continuationPlanId: update.planId, profile: desired });
        assert.equal(revised.phase, 'PREVIEWED', JSON.stringify(revised));
        assert.ok(revised.plan.steps.every(s => s.kind === 'update-owned-ruleset'));
        assert.equal(revised.plan.steps[0].ownedRuleset.id, update.steps[0].creationHint?.id ?? preview.steps[0].creationHint.id);
        const repaired = await f.c.applyRepositoryConfiguration({ planId: update.planId });
        assert.equal(repaired.phase, 'CONFIRMED', JSON.stringify(repaired));
        assert.equal(repaired.steps.find(j => j.journalId === original.journalId).state, 'UNKNOWN');
        // A real earlier completed create now has desired-state drift after the intentional
        // update. Its affirmative native-success transport is not a pending writer.
        const historical = await f.c.reconcileRepositoryConfiguration({ planId: preview.planId });
        assert.equal(historical.steps[0].state, 'UNKNOWN');
        assert.equal(historical.steps[0].transportOutcome, 'native-success');
        branch = await f.c.prepareIntegration({ workId: w.workId, targetId, model: f.model, operationId: branch.operationId });
        assert.equal(branch.phase, 'RESERVED', JSON.stringify(branch));
        refused = await f.c.dispatchIntegration({ operationId: branch.operationId });
        assert.equal(refused.phase, 'REFUSED');
        assert.match(refused.blocked.join(' '), new RegExp(original.journalId));
        assert.equal(f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length, 0);
        const settled = await f.c.reconcileRepositoryConfiguration({ planId: update.planId });
        const old = settled.steps.find(j => j.journalId === original.journalId);
        assert.equal(old.state, 'CONFIRMED');
        assert.equal(old.transportOutcome, 'uncertain');
        branch = await f.c.prepareIntegration({ workId: w.workId, targetId, model: f.model, operationId: branch.operationId });
        assert.equal(branch.phase, 'RESERVED', JSON.stringify(branch));
        assert.equal((await f.c.dispatchIntegration({ operationId: branch.operationId })).phase, 'CONFIRMED');
        assert.equal(f.rest.requests.filter(r => r.method === 'POST' && r.path === '/repos/owner/repo/rulesets').length, 1);
        assert.equal(f.rest.requests.filter(r => r.method === 'PUT').length, 2);
        assert.equal(f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length, 1);
        f.pass();
    } finally {
        hold?.release();
        await f.close();
    }
});
