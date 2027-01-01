import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prepareCreatedIntegration } from './created-acceptance-fixture.mjs';

export async function exerciseDirtyReprepare(t, { home, projectId } = {}) {
    const readme = { base: 'Synthetic readme\n', local: 'Synthetic readme\nOwner-only local note\n' };
    const delivery = await prepareCreatedIntegration(t, { home, projectId, operationLimit: 3, readme });
    const first = 'Actual independent peer addition\n', second = 'Second actual peer addition\n';
    const fresh = await delivery.rebuildAfterPeer('peer.txt', first, 'Independent peer');
    const ownerFile = path.join(delivery.source, 'README.md');
    assert.equal(await fs.readFile(ownerFile, 'utf8'), readme.local);

    await delivery.restart();
    const latest = await delivery.rebuildAfterPeer('peer2.txt', second, 'Second independent peer');
    const confirmed = await delivery.confirm(3);
    assert.equal(await fs.readFile(ownerFile, 'utf8'), readme.local);
    assert.equal(await delivery.published('README.md'), readme.base);
    assert.equal(await delivery.published('peer.txt'), first);
    assert.equal(await delivery.published('peer2.txt'), second);
    return delivery.record('actual-dirty-derived-reprepare-receipt.json', {
        ...confirmed, actualAcceptedPushes: 1, actualNativePushAttempts: 3,
        controllerRestart: true, rejectedPhase: fresh.rejectedPhase,
        rebuiltCandidate: latest.candidateVersion, intermediateCandidate: fresh.candidateVersion,
    });
}
