import { validateContributionResource, type ContributionResource } from '../platform/github-contributions.js';
import { jsonSha256 } from '../shared/digest.js';
import { boundedSqlString } from './sql-bounds.js';
import type { Store } from './store.js';

export const trackedResourceLimit = 16;

interface TrackedRow {
    id: string;
    kind: ContributionResource['kind'];
    repository_id: number;
    repository_node: string;
    resource_id: number;
    resource_node: string;
    number: number;
    data: string | null;
}

// Handoff review binds the current PR record, including its selected observation IDs.
// Apply the caller's limit in SQLite before bringing that record into the application.
export type ContributionContext = 'discovery' | 'merge-registration';
function trackedFields(context: ContributionContext) {
    const data = boundedSqlString('data', context === 'merge-registration' ? 1048576 : 131072);
    return `id,kind,repository_id,repository_node,resource_id,resource_node,number,${data} AS data`;
}

export class RegistrationUnavailable extends Error {
    constructor(reason: 'unknown' | 'invalid' = 'invalid') {
        super(reason === 'unknown' ? 'Unknown tracked resource' : 'Retained identity or registration provenance unavailable; original records were kept');
    }
}

/** Stable request order across terminal and CLI profiles. Never rewrite historical registration records. */
export function contributionRequest(request: ContributionResource): ContributionResource {
    validateContributionResource(request);
    const { owner, repository, repositoryId, repositoryNodeId } = request.repository;
    return { repository: { owner, repository, repositoryId, repositoryNodeId }, kind: request.kind, number: request.number };
}

export function contributionSource(store: Store, id: string): { origin: string; raw: string } {
    const source = store.one(`SELECT ${boundedSqlString('origin', 4096)} AS origin,
        ${boundedSqlString('raw', 131072)} AS raw FROM sources WHERE id=?`, id);
    if (typeof source?.origin !== 'string' || typeof source.raw !== 'string')
        throw Error('Retained contribution source unavailable; inspect the original records');
    return source;
}

export function trackedRows(store: Store, context: ContributionContext = 'discovery'): TrackedRow[] {
    const rows = store.all(`SELECT ${trackedFields(context)} FROM tracked_resources ORDER BY repository_id,repository_node,kind,number,id LIMIT ?`,
        trackedResourceLimit + 1);
    if (rows.length > trackedResourceLimit)
        throw Error(`Tracked-resource inventory exceeds the supported limit of ${trackedResourceLimit}. Reconcile the original records before discovery.`);
    return rows;
}

/** Resolve the retained request and native identity together. Keep the raw rows for exact handoff review. */
export function contributionRegistration(store: Store, row: TrackedRow) {
    try {
        if (typeof row.data !== 'string')
            throw Error('Invalid retained data');
        const data = JSON.parse(row.data);
        const input = contributionRequest(data.input);
        if (row.kind !== input.kind || row.number !== input.number || row.repository_id !== input.repository.repositoryId ||
            row.repository_node !== input.repository.repositoryNodeId ||
            !Number.isSafeInteger(row.resource_id) || row.resource_id < 1 || typeof row.resource_node !== 'string' ||
            !row.resource_node || row.resource_node.length > 1024 ||
            typeof data.merged !== 'boolean' || !Array.isArray(data.missing) ||
            !data.missing.every((value: unknown) => typeof value === 'string') ||
            data.merged && (typeof data.mergeSha !== 'string' || !/^[a-f0-9]{40}$/.test(data.mergeSha)) ||
            !data.merged && data.mergeSha != null || typeof data.registrationSource !== 'string')
            throw Error('Invalid retained identity');
        const source = contributionSource(store, data.registrationSource);
        const origin = JSON.parse(source.origin), registration = JSON.parse(source.raw);
        if (origin?.kind !== 'owner-resource-track' || jsonSha256(registration.request) !== jsonSha256(data.input) ||
            registration.repositoryId !== row.repository_id || registration.repositoryNodeId !== row.repository_node ||
            registration.validatedIdentity.id !== row.resource_id || registration.validatedIdentity.nodeId !== row.resource_node)
            throw Error('Invalid registration provenance');
        const identity = jsonSha256([data.registrationSource, input, row.resource_id, row.resource_node]);
        return { data, input, identity, source };
    } catch {
        throw new RegistrationUnavailable();
    }
}

export function registeredContribution(store: Store, id: string, context: ContributionContext = 'discovery') {
    const row: TrackedRow | undefined = store.one(`SELECT ${trackedFields(context)} FROM tracked_resources WHERE id=?`, id);
    if (!row) throw new RegistrationUnavailable('unknown');
    return { row, ...contributionRegistration(store, row) };
}
