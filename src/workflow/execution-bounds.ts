import { maximumAllowance, operationalDefaults, wholeNumber } from '../app/operational-limits.js';
/** Requests are bounded; elapsed time alone does not end a governed role.
 * Callers may supply a deadline. Cancellation and owned cleanup stay separate. */
export const defaultRoleBounds = Object.freeze({ timeoutMs: null, get maxProviderRequests() { return operationalDefaults.providerRequests; } });
/** Ordinary dialogue shares the no-deadline default; explicit host deadlines must fit Node timers. */
export function validResponseTimeoutMs(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2147483647;
}
export function configuredResponseTimeoutMs(explicit?: number | null): number | null {
    const selected = explicit ?? defaultRoleBounds.timeoutMs;
    if (selected !== null && !validResponseTimeoutMs(selected)) throw Error('responseTimeoutMs must be null or an integer from 1 to 2147483647');
    return selected;
}
// The owned Claude bridge accepts at most 100 turns per structured query.
export const maxNativeRoleTurns = 100;
export function nativeRoleTurnLimit(providerRequestLimit: number): number {
    return Math.min(providerRequestLimit, maxNativeRoleTurns);
}

export function validProviderRequestLimit(value: unknown): value is number {
    return wholeNumber(value, 1, maximumAllowance);
}

export function configuredProviderRequestLimit(explicit?: number): number {
    const limit = explicit ?? defaultRoleBounds.maxProviderRequests;
    if (!validProviderRequestLimit(limit)) {
        const name = explicit === undefined ? 'GITJIG_MAX_PROVIDER_REQUESTS' : 'maxProviderRequests';
        throw Error(`${name} must be an integer from 1 to ${maximumAllowance}`);
    }
    return limit;
}

/** Host-observed refusal of the next request; display only, never retry authority. */
export interface RoleRequestLimit {
    version: 1;
    kind: 'role-request-limit';
    used: number;
    limit: number;
}
export function roleRequestLimit(value: unknown): RoleRequestLimit | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const v = value as Record<string, unknown>;
    if (Object.keys(v).sort().join(',') !== 'kind,limit,used,version' || v.version !== 1 || v.kind !== 'role-request-limit' ||
        !validProviderRequestLimit(v.limit) || v.used !== v.limit) return;
    return { version: 1, kind: 'role-request-limit', used: v.limit, limit: v.limit };
}
