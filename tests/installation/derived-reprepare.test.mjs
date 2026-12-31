import test from 'node:test';
import assert from 'node:assert/strict';
import { runControllerCase } from './installed-controller-fixture.mjs';
import { controllerCaseMs } from './bundle-timeouts.mjs';

test('installed Controller preserves dirty source through two native refusals and actual same-operation restart', {
    timeout: controllerCaseMs,
}, async t => {
    const { evidence, result, retain } = await runControllerCase(t, 'derived-reprepare');
    const receipt = result.evidence;
    assert.equal(receipt.home, evidence.home);
    assert.equal(receipt.actualNativePushAttempts, 3);
    assert.equal(receipt.actualAcceptedPushes, 1);
    assert.equal(receipt.controllerRestart, true);
    await retain({
        ...evidence,
        ...receipt,
        adaptedInputs: evidence.inputs,
        actualReceipt: result.receipt,
        scope: 'Installed dirty-source recovery on the same work and operation with a local TLS Git receiver',
    }, process.env.GITJIG_INSTALLED_DERIVED_RECEIPT);
});
