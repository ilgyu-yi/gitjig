import test from 'node:test';
import assert from 'node:assert/strict';
import { runControllerCase } from './installed-controller-fixture.mjs';
import { installedCaseMs } from './bundle-timeouts.mjs';

test('installed owner and coordinator each deliver a reviewed change without sending local edits', {
    timeout: installedCaseMs.integration,
}, async t => {
    const { evidence, result, retain } = await runControllerCase(t, 'local-integration');
    assert.equal(result.evidence.sourcePreserved, true);
    assert.equal(result.evidence.conditionalSends, 2);
    assert.notEqual(result.evidence.ownerOperation, result.evidence.agentOperation);
    await retain({
        ...evidence, ...result.evidence, harnessRoot: evidence.root, actualReceipt: result.receipt,
        originalConsumerSha256: evidence.inputs['tests/controller/local-integration-case.mjs'],
        originalHelperSha256: evidence.inputs['tests/controller/effect-fixture.mjs'],
        scope: 'Installed local bare Git integration with controlled model output',
    }, process.env.GITJIG_INSTALLED_INTEGRATION_RECEIPT);
});
