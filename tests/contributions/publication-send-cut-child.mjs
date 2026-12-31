import '../normal-hosted/no-external.mjs';
import { openController } from '../../dist/controller/controller.js';
import { configureOwnedPublicationFixture } from '../../.qualification/controller-testing.js';

const { home, origin, operationId, request, point = 'confirmed' } = JSON.parse(process.argv[2]);
const c = await openController({ installationHome: home });
configureOwnedPublicationFixture(c, { origin, token: 'fixture-original' });
const publisher = c.publicationEngine;
const stop = () => process.kill(process.pid, 'SIGKILL');

// During a read the fixture server owns the cut and withholds its response.
if (point === 'before-read') publisher.run = stop;
if (point === 'after-read') {
    const patch = publisher.patch.bind(publisher);
    publisher.patch = (id, phase, data) => {
        if (phase === 'RESERVED') stop();
        return patch(id, phase, data);
    };
}
if (point === 'intent') {
    // The final validation is outside the transaction that committed intent.
    const validate = publisher.validate.bind(publisher);
    publisher.validate = id => {
        if (publisher.op(id).phase === 'INVOKING') stop();
        return validate(id);
    };
}
if (point === 'confirmed') {
    const receipt = publisher.receipt.bind(publisher);
    publisher.receipt = (id, kind, data) => {
        const result = receipt(id, kind, data);
        if (kind === 'publication-send' && data.handoff === 'request-created' && data.outcome === 'confirmed') stop();
        return result;
    };
}
if (point === 'reconcile') await c.reconcilePublication({ operationId });
else if (operationId) await c.dispatchPublication({ operationId });
else await c.prepareContributionSummaryPublication(request);
throw Error('Owned SIGKILL cut not reached');
