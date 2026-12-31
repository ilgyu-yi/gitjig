import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareCreatedIntegration } from './created-acceptance-fixture.mjs';

test('native TLS rejection rebuilds the same operation on the new peer commit before delivery', {
    timeout: 45_000,
}, async t => {
    const delivery = await prepareCreatedIntegration(t, { operationLimit: 2 });
    const peer = 'Actual independent peer addition\n';
    const rebuilt = await delivery.rebuildAfterPeer('peer.txt', peer, 'Independent peer');
    const confirmed = await delivery.confirm(2);
    assert.equal(await delivery.published('peer.txt'), peer);
    await delivery.record('actual-controller-rejection-rebuild-receipt.json', {
        ...confirmed, actualAcceptedPushes: 1, actualNativePushAttempts: 2,
        rejectedPhase: rebuilt.rejectedPhase, rebuiltCandidate: rebuilt.candidateVersion,
    });
});
