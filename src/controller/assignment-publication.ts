import type { Store } from './store.js';
import type { NativeIdentity } from './interaction-types.js';
import type { Delegation } from './coordination.js';
import { parseUniqueJson } from '../workflow/json.js';
import { coordinationBytes } from './coordination-limits.js';
import { sha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';

export interface Audience {
    conversationId: string;
    rootWorkId: string;
    projectId: string | null;
}

type PublicationRow = { id: string; conversation: string; work: string | null; previous: string | null; data: string };
export type PublicationReader = {
    identity: NativeIdentity;
    delegation: Delegation;
};
export function publicationView(s: Store, row: PublicationRow, data: ReturnType<typeof JSON.parse>, reader?: PublicationReader) {
    if (reader) {
        const { identity, delegation } = reader;
        if (!Array.isArray(data.audience) || !data.audience.some((a: Audience) => a.conversationId === identity.conversationId &&
            a.rootWorkId === delegation.rootWorkId && a.projectId === data.projectId))
            throw Error('Result unavailable or outside captured scope');
        if (!s.one("SELECT id FROM works WHERE id=? AND state NOT IN ('CANCELLED','UNKNOWN')", delegation.rootWorkId) || data.projectId !== null && !delegation.projectIds.includes(data.projectId))
            throw Error('Result unavailable or outside captured scope');
        const producerWork = row.work ? s.one('SELECT project FROM works WHERE id=?', row.work) : null;
        if (!producerWork || producerWork.project !== data.projectId)
            throw Error('Result producer binding unavailable');
    }
    const view = { resultId: row.id, conversationId: row.conversation, workId: row.work, previous: row.previous, ...data };
    if (jsonByteLength(view) > coordinationBytes)
        throw Error('Result exceeds bounded coordination output');
    return view;
}
export function inspectConversationResult(s: Store, resultId: string, reader?: PublicationReader) {
    const row = s.one('SELECT * FROM conversation_results WHERE id=?', resultId);
    if (!row)
        throw Error('Result unavailable or outside captured scope');
    return publicationView(s, row, JSON.parse(row.data), reader);
}

export function boundedPublication(s: Store, assignment: { target: string; work: string | null }, resultId: string): PublicationRow | undefined {
    const row = s.one(`SELECT id,conversation,work,previous,CASE WHEN length(CAST(data AS BLOB))<=? THEN data END AS data
        FROM conversation_results WHERE id=?`, coordinationBytes, resultId);
    if (row?.data && row.conversation === assignment.target && row.work === assignment.work)
        return row;
}
export function recordedAssignmentResult(publication: ReturnType<typeof publicationView>,
    assignment: { id: string; target: string; work: string | null }, resultId: string) {
    const snapshot = publication.result;
    if (publication.resultId !== resultId || publication.assignmentId !== assignment.id || publication.conversationId !== assignment.target ||
        publication.workId !== assignment.work || !snapshot || snapshot.kind !== 'governed-work-observation/v1' || snapshot.workId !== assignment.work ||
        !Number.isSafeInteger(snapshot.epoch) || snapshot.epoch < 1 || typeof snapshot.phase !== 'string' || typeof snapshot.reviewReady !== 'boolean' ||
        !/^[a-f0-9]{64}$/.test(publication.publicationHash) ||
        !['versions', 'launches', 'checks', 'occurrences', 'dispositions'].every(key => Number.isSafeInteger(snapshot.counts?.[key]) && snapshot.counts[key] >= 0))
        return;
    const payload = JSON.stringify(snapshot);
    if (Buffer.byteLength(payload) > 8 * 1024 || sha256(payload) !== publication.publicationHash)
        return;
    return { state: 'available' as const, assignmentId: assignment.id, resultId, publicationHash: publication.publicationHash, snapshot };
}

/** Optional recorded facts for one named status read, never current standing. */
export function inspectAssignmentResultMetadata(s: Store, assignment: { id: string; target: string; work: string | null }, resultId: unknown,
    reader: PublicationReader) {
    const unavailable = {
        state: 'unavailable' as const, assignmentId: assignment.id,
        resultId: typeof resultId === 'string' && resultId.length <= 512 ? resultId : null
    };
    try {
        if (!assignment.work || typeof resultId !== 'string' || !resultId || resultId.length > 512) return unavailable;
        const row = boundedPublication(s, assignment, resultId);
        if (!row) return unavailable;
        return recordedAssignmentResult(publicationView(s, row, parseUniqueJson(row.data), reader), assignment, resultId) ?? unavailable;
    } catch {
        // Failure of optional presentation cannot hide otherwise readable status
        // or turn missing evidence into a claim that no work was performed.
        return unavailable;
    }
}
