import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { scripted, withValueCases } from './effect-fixture.mjs';

// The two cases run in separate processes. Pi keeps one artifact root per process.
export async function driveThroughCheck(t, expectedValue) {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'bounded-check-'));
    const installationHome = path.join(root, 'home'), sourceRoot = path.join(root, 'source');
    const options = { installationHome, runtimeProfile: configuredRuntimeProfile() };
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = path.join(installationHome, 'artifacts');
    let controller;
    t.after(async () => {
        try { await controller?.close(); }
        finally {
            if (previous === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = previous;
        }
        if (t.passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained bounded check ' + root);
    });
    await fs.mkdir(sourceRoot);
    const consumer = path.join(sourceRoot, 'consumer.cjs');
    await fs.writeFile(consumer, 'module.exports=2;\n');
    const check = "const value=require('./consumer.cjs');" +
        `console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:value===${expectedValue}}]}));\n`;
    await fs.writeFile(path.join(sourceRoot, 'check.cjs'), withValueCases(check));
    controller = await openController(options);
    await controller.registerProject({ id: 'P', sourceRoot });
    const { workId } = await controller.beginChange({
        projectId: 'P', request: 'Export3 with genuine checks and independent review', executionLimit: 10, resolutionLimit: 4,
    });
    const roles = [];
    const model = scripted(undefined, ({ role }) => roles.push(role));
    const step = () => controller.driveChange({ workId, model, maximumSteps: 1 });

    const plan = await step();
    assert.equal(plan.phase, 'PLAN_READY', JSON.stringify(plan.blocked));
    assert.deepEqual(plan.blocked, []);
    assert.ok(plan.nextAction.includes(`change resume --work ${workId}`));
    await controller.close();
    controller = await openController(options);
    const reopened = controller.inspectChange(workId);
    assert.equal(reopened.planVersion, plan.planVersion);
    assert.deepEqual(reopened.execution, plan.execution);
    assert.deepEqual(reopened.resolution, plan.resolution);

    const candidate = await step();
    assert.equal(candidate.phase, 'CANDIDATE_CAPTURED', JSON.stringify(candidate.blocked));
    const checked = await step();
    assert.equal(checked.workId, workId);
    assert.equal(checked.candidateVersion, candidate.candidateVersion);
    assert.equal(checked.planVersion, plan.planVersion);
    assert.ok(checked.checks.length);
    assert.equal(checked.reviewReady, false);
    assert.deepEqual(roles.slice(0, 3), ['planner', 'challenger', 'adjudicator']);
    assert.ok(roles.length > 3 && roles.slice(3).every(role => role === 'implementer'));
    assert.equal(await fs.readFile(consumer, 'utf8'), 'module.exports=2;\n');
    return checked;
}
