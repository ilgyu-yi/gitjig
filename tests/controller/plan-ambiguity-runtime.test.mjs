import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getCurrentSystemPrompt } from '@earendil-works/pi-ai';
import { openController } from '../../dist/controller/index.js';
import { runtimeFixtureRoot, runtimeFixtureProfile, runtimeFixtureConfig } from '../runtime/profile.mjs';
import { scripted, withValueCases } from './effect-fixture.mjs';

// The model replies are controlled. Every judgment still comes from a separate
// SDK session and is read through the retained planning protocol.
test('public planning separates conventions, unresolved scope and explicit owner decisions', { timeout: 180_000 }, async t => {
    const runtimeProfile = { ...runtimeFixtureProfile(), dockerConfigDirectory: runtimeFixtureConfig() };
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'plan-ambiguity-'));
    const home = path.join(root, 'home');
    const source = path.join(root, 'source');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(path.join(source, 'check.cjs'), withValueCases(
        "const value=require('./consumer.cjs');console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:value===3}]}));\n"));
    const old = process.env.TMPDIR;
    process.env.TMPDIR = path.join(home, 'artifacts');
    let c;
    const results = [];
    try {
        c = await openController({ installationHome: home, runtimeProfile });
        await c.registerProject({ id: 'P', sourceRoot: source });
        const checks = t.mock.method(c.changeCore, 'prevalidateDiagnoses');
        for (const mode of ['clear', 'ambiguity', 'owner']) {
            const begun = await c.beginChange({
                projectId: 'P', request: 'Consumer exports3 using meaningful actual checks and independent review',
                executionLimit: 8, resolutionLimit: 3,
            });
            const seen = [];
            const model = scripted(undefined, ({ role, result, body, context }) => {
                seen.push({ role, stage: body.context.stage });
                if (role === 'planner') {
                    result.plan.approach += ' Selected literal export convention is a reversible implementation choice.';
                    result.plan.factualSources.push('Current check execution and changed candidate do not yet exist; later verification is mandatory.');
                    result.plan.ambiguities = [];
                }
                if (role === 'planner' || role === 'adjudicator') {
                    assert.match(getCurrentSystemPrompt(context.messages), /unresolved consequential questions about owner intent/);
                }
                if (role === 'adjudicator') {
                    assert.equal(result.planAccepted, true);
                    assert.deepEqual(result.acceptedPlan.ambiguities, []);
                    assert.match(result.acceptedPlan.approach, /reversible/);
                    assert.ok(result.acceptedPlan.factualSources.some(s => s.includes('later verification is mandatory')));
                    if (mode === 'ambiguity') result.acceptedPlan.ambiguities.push('Owner must choose materially different acceptance scope');
                    if (mode === 'owner') result.ownerDecisionRequired = ['Owner must select scope'];
                }
            });
            const workId = begun.workId;
            const prior = checks.mock.callCount();
            const after = await c.planChange({ workId, model });
            const launches = c.store.all('SELECT * FROM role_launches WHERE work=? ORDER BY rowid', workId);
            const selected = after.planVersion ? c.changeCore.version(after.planVersion) : null;
            results.push({ mode, workId, seen, after, launches, selected });
            assert.deepEqual(seen.map(s => s.role), ['planner', 'challenger', 'adjudicator'], JSON.stringify(after.blocked));
            assert.equal(after.execution.consumed - begun.execution.consumed, 3);
            assert.equal(after.candidateVersion, null);
            assert.equal(after.reviewReady, false);
            assert.equal(checks.mock.callCount() - prior, 1);
            if (mode === 'clear') {
                assert.equal(after.phase, 'PLAN_READY', JSON.stringify(after.blocked));
                assert.equal(after.resolution.consumed, 2);
                assert.ok(selected);
                assert.deepEqual(selected.data.plan.ambiguities, []);
                assert.match(selected.data.plan.approach, /reversible/);
                assert.ok(selected.data.plan.factualSources.some(s => s.includes('later verification is mandatory')));
            } else {
                assert.equal(after.phase, 'BLOCKED', JSON.stringify(after.blocked));
                assert.match(after.blocked.join(), mode === 'ambiguity'
                    ? /Owner clarification required/ : /explicit owner decision/);
                assert.equal(after.planVersion, null);
            }
        }
    } finally {
        try { await c?.close(); }
        finally {
            if (old === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = old;
            const receipt = path.join(root, 'planning.json');
            await fs.writeFile(receipt, JSON.stringify({ scope: 'Controller and SDK planning with controlled responses', results }, null, 2), { flag: 'wx', mode: 0o600 });
            t.diagnostic('Retained planning evidence ' + receipt);
        }
    }
});
