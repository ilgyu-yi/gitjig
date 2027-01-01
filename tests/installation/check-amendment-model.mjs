import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { configuredRuntimeProfile } from '../runtime/profile.mjs';
import { prepareControllerWorker } from './installed-controller-fixture.mjs';
import { bundleTimeoutMs } from './bundle-timeouts.mjs';

// Each upgrade phase uses a new worker directory and the SDK selected by the
// active binding. Receipts for the previous installation remain unchanged.
export async function runAmendmentWorker(t, lane, options, activationFile) {
    const session = await prepareControllerWorker(t, lane, activationFile);
    const { home, payloadId } = session.target;
    const config = await session.io.write('options.json', JSON.stringify({
        ...options, home, payloadId, runtimeProfile: configuredRuntimeProfile(),
    }));
    const timeout = (lane === 'workflow' ? 3 : 2) * bundleTimeoutMs.action;
    await session.run(options.phase ?? lane, [...session.args, config], timeout);
    const evidence = await session.verify(1, lane === 'workflow' || options.phase === 'after');
    const result = JSON.parse(await fs.readFile(options.outputPath, 'utf8'));
    assert.equal(result.payloadId, payloadId);
    if (result.home) assert.equal(result.home, home);
    if (options.phase) assert.equal(result.phase, options.phase);
    if (options.workId) assert.equal(result.workId, options.workId);
    await session.retain({ ...evidence, workId: result.workId, outputPath: options.outputPath });
    return result;
}
