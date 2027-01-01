import { isDelegationLimit } from '../shared/delegation.js';
import { parseUniqueJson } from '../workflow/json.js';
import type { Store } from './store.js';
import { isRecord } from '../shared/values.js';
import { grantBytes, readGrantRenewals, validCount, type GrantRow } from './grant-renewals.js';

const object = (value: unknown): Record<string, unknown> => {
    if (!isRecord(value))
        throw Error('Original merge grant history requires an object');
    return value;
};

/** Distinct ordinary PR merge authority; never admits integration grant sources. */
export function mergeGrantHistory(store: Store, grant: GrantRow) {
    const fail: () => never = () => { throw Error('Original merge grant renewal history unavailable or inconsistent'); };
    if (typeof grant.data !== 'string' || Buffer.byteLength(grant.data) > grantBytes)
        fail();
    const data = object(parseUniqueJson(grant.data));
    if (data.kind !== 'github-merge' || data.mode !== 'ordinary' || (data.scope !== 'work' && data.scope !== 'delegation-lineage') ||
        data.notifications !== 'allow-merge-notifications' || data.ownerUid !== process.getuid?.() ||
        !isDelegationLimit(data.operationLimit) || !validCount(data.rootEpoch) || data.rootEpoch < 1)
        fail();
    if (Object.hasOwn(data, 'renewal') && data.scope !== 'work')
        fail();
    return readGrantRenewals(store, grant, data, {
        sourceKind: 'owner-merge-grant', fail, object,
        matchesRequest: (request, initial) => request.notifications === initial.notifications,
    });
}
