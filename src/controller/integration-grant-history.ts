import { isDelegationLimit } from '../shared/delegation.js';
import { parseUniqueJson } from '../workflow/json.js';
import type { Store } from './store.js';
import { isRecord } from '../shared/values.js';
import { grantBytes, readGrantRenewals, type GrantRow } from './grant-renewals.js';
import { hash } from './change-files.js';

const object = (value: unknown): Record<string, unknown> => {
    if (!isRecord(value))
        throw Error('Original integration grant history requires an object');
    return value;
};

/** Admission proof, not permission to renew. Historical counts never reset current usage. */
export function integrationGrantHistory(store: Store, grant: GrantRow, proof: 'renewals' | 'issuer' = 'renewals') {
    const fail: () => never = () => {
        if (proof === 'issuer' && grant.epoch === 1)
            throw Error('Original integration grant context changed or its issuer evidence is unavailable');
        throw Error('Original integration grant renewal history is unavailable or inconsistent');
    };
    if (typeof grant.data !== 'string' || Buffer.byteLength(grant.data) > grantBytes)
        fail();
    const data = object(parseUniqueJson(grant.data));
    // Configuration/publication grants have their own epoch and source protocols.
    if (data.kind !== undefined && data.kind !== 'local-git' && data.kind !== 'github-existing-ref')
        throw Error('Integration grant family required');
    // Epoch-only inspection also supports old local rows without an issuer record.
    if (proof === 'renewals' && !Object.hasOwn(data, 'renewal')) {
        if (grant.epoch !== 1)
            fail();
        return { events: 0, epochs: [{ grantEpoch: grant.epoch, rootEpoch: data.rootEpoch as number }], fingerprint: hash({ grant }) };
    }
    const originalOverride = data.kind === 'github-existing-ref' && data.mode === 'owner-override' && !Object.hasOwn(data, 'renewal');
    if ((data.scope !== 'work' && data.scope !== 'delegation-lineage') || data.mode !== 'ordinary' && !originalOverride ||
        !isDelegationLimit(data.operationLimit))
        fail();
    return readGrantRenewals(store, grant, data, {
        sourceKind: 'owner-effect-grant', fail, object,
        matchesRequest: (request, initial) => request.mode === initial.mode,
    });
}
