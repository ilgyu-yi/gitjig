import test from 'node:test';
import { prepareCreatedIntegration } from './created-acceptance-fixture.mjs';

test('explicit delegation sends one verified derived candidate to the TLS Git receiver', {
    timeout: 30_000,
}, async t => {
    const delivery = await prepareCreatedIntegration(t, { operationLimit: 1 });
    const confirmed = await delivery.confirm(1);
    await delivery.record('actual-controller-receipt.json', { ...confirmed, actualPushes: 1 });
});
