import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { amendmentModel, wrong } from '../controller/check-amendment-fixture.mjs';

const config = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
const { home, payloadId, source, runtimeProfile, outputPath } = config;
const payload = path.join(home, 'versions', payloadId);
const original = 'module.exports=2;\n';
await fs.writeFile(path.join(source, 'consumer.cjs'), original);
await fs.writeFile(path.join(source, 'check.cjs'), wrong);

const open = () => openController({ installationHome: home, runtimeProfile });
let controller = await open();
try {
    const projectId = 'installed-recovery';
    await controller.registerProject({ id: projectId, sourceRoot: source });
    const { workId } = await controller.beginChange({
        projectId,
        request: 'Consumer must export3. Correct the demonstrated incorrect checker without weakening the requirement.',
        executionLimit: 48, resolutionLimit: 24,
    });
    const model = amendmentModel();
    await controller.planChange({ workId, model });
    await controller.implementChange({ workId, model });
    const initial = await controller.checkChange({ workId });
    assert.equal(initial.phase, 'REPAIR_REQUIRED');
    const old = controller.store.all('SELECT * FROM obligations WHERE work=?', workId).find(row => JSON.parse(row.data).kind === 'check');
    assert.ok(old);

    await controller.repairChange({ workId, model });
    assert.equal((await controller.checkChange({ workId })).phase, 'BLOCKED');
    const view = await controller.driveChange({ workId, model });
    assert.equal(view.reviewReady, true, JSON.stringify(view.blocked));
    const proof = await controller.changeCore.currentEvidence(workId);
    const probe = view.checks.find(row => row.data.purpose === 'fixture-amendment-negative');
    assert.ok(probe);
    assert.notEqual(probe.candidate, view.candidateVersion);
    assert.equal(probe.data.actual.exitCode, 0);
    assert.equal(probe.data.parsed.value.assertions[0].passed, false);
    assert.ok(view.execution.consumed > initial.execution.consumed);
    assert.equal(view.execution.reserved, 0);
    assert.equal(JSON.parse(controller.store.one('SELECT data FROM obligations WHERE id=?', old.id).data).state, 'resolved');
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), original);
    assert.equal(await fs.readFile(path.join(source, 'check.cjs'), 'utf8'), wrong);

    await controller.close();
    controller = await open();
    assert.equal(controller.inspectChange(workId).reviewReady, true);
    assert.deepEqual(await controller.changeCore.currentEvidence(workId), proof);
    const result = {
        home, payloadId, workId, candidateVersion: view.candidateVersion, proof,
        controllerModule: path.join(payload, 'dist/controller/index.js'),
        sdk: path.join(payload, 'node_modules/@earendil-works/pi-coding-agent'),
        negativeCheckId: probe.id, execution: view.execution, reopened: true,
        semanticProducer: 'Controlled model responses',
    };
    await fs.writeFile(outputPath, JSON.stringify(result, null, 2), { flag: 'wx' });
} finally {
    await controller.close();
}
