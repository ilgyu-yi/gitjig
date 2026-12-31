import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { amendmentModel, correct } from './check-amendment-fixture.mjs';
import { configuredRuntimeProfile, runtimeFixtureHome } from '../runtime/profile.mjs';

const invalidChecks = [
    ['missing', 'cases.pop();', 'unavailable'],
    ['foreign', "cases[0].inputDigest='0'.repeat(64);", 'unavailable'],
    ['duplicate', 'cases.push(cases[0]);', 'unavailable'],
    ['mismatch', "cases[0].observed.value='wrong';", 'fail'],
    ['crash', 'process.exitCode=17;', 'fail']
];

// Each mutation runs a separate project through planning, implementation and a native check.
test('actual runner refuses missing/foreign/duplicate cases, expected mismatch and unrelated nonzero without inventing coverage', { timeout: invalidChecks.length * 30_000 }, async t => {
    const runtimeProfile = configuredRuntimeProfile();
    const { root, home } = await runtimeFixtureHome(t, 'case-boundaries-');
    const c = await openController({ installationHome: home, runtimeProfile });
    let success = false;
    try {
        for (const [mode, mutation, status] of invalidChecks) {
            const source = path.join(root, mode);
            await fs.mkdir(source);
            await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
            await fs.writeFile(path.join(source, 'check.cjs'), correct.replace('console.log', mutation + 'console.log'));
            await c.registerProject({ id: mode, sourceRoot: source });
            const { workId } = await c.beginChange({
                projectId: mode,
                request: 'Consumer exports3 and rejects contradictory value claims.',
                executionLimit: 24,
                resolutionLimit: 12
            });
            const model = amendmentModel();
            await c.planChange({ workId, model });
            await c.implementChange({ workId, model });
            const outcome = await c.checkChange({ workId });
            assert.equal(outcome.reviewReady, false, mode);
            const receipt = outcome.checks.at(-1);
            assert.equal(receipt.status, status, mode + JSON.stringify(outcome));
            assert.equal(receipt.data.cleanup, 'removed');
            assert.equal(outcome.execution.reserved, 0);
            await assert.rejects(c.changeCore.currentEvidence(workId));
            if (mode === 'mismatch') {
                assert.ok(receipt.data.parsed.value.assertions.every(a => a.passed));
                assert.equal(receipt.data.caseResults.mismatches[0].id, 'value-healthy');
            }
            if (mode === 'crash') assert.equal(receipt.data.actual.exitCode, 17);
        }
        success = true;
    } finally {
        await c.close();
        if (success) await fs.rm(root, { recursive: true, force: true });
        else console.error('Preserved ' + root);
    }
});
