import test from 'node:test';
import assert from 'node:assert/strict';
import { runControllerCase } from './installed-controller-fixture.mjs';
import { controllerCaseMs } from './bundle-timeouts.mjs';

test('installed author and native tools obey protection, interrupt in-flight work and restore the same work', {
    timeout: controllerCaseMs,
}, async t => {
    const { evidence, result, retain } = await runControllerCase(t, 'protection');
    const { observations, receipt } = result;
    assert.equal(observations.sameWorkReentry.workId, observations.liveWorkId);
    await retain({
        ...evidence,
        originalConsumerSha256: evidence.inputs['tests/controller/protection-case.mjs'],
        originalHelperSha256: evidence.inputs['tests/controller/effect-fixture.mjs'],
        actualReceipt: receipt,
        observations,
        scope: 'Installed literal-path protection with controlled model output and native checks',
    }, process.env.GITJIG_INSTALLED_PROTECTION_RECEIPT);
});
