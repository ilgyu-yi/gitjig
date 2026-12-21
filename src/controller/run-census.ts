import { createHash } from 'node:crypto';
import type { Store } from './store.js';

interface RunRecord {
    position: number;
    id: string;
    work: string;
    epoch: number;
    generation: number;
    phase: string;
    staging: string;
    reservation: string;
    data: string | null;
}

// These readers prove only the selected host metadata. The original run and
// capture manifest remain stored, and their own evidence readers retain custody.
// SQLite projects complete selected values before JS applies its existing bound.
type MetadataField = { name: string; type: 'text' | 'array' | 'object' | 'true' | 'boolean' | 'integer'; bytes: number; optional?: boolean; nullable?: boolean };
function metadataProjection(fields: readonly MetadataField[], maximum: number) {
    const path = (field: MetadataField) => `json_extract(data,'$.${field.name}')`;
    const conditions = fields.map(field => {
        const type = field.type === 'boolean' ? "min(type) IN ('true','false')" : `min(type)='${field.type}'`;
        return `(SELECT CASE WHEN count(*)=0 THEN ${field.optional ? 1 : 0}
            ELSE count(*)=1 AND (${field.nullable ? "min(type)='null' OR " : ''}(${type} AND length(CAST(${path(field)} AS BLOB))<=${field.bytes})) END
            FROM json_each(data) WHERE key='${field.name}')`;
    });
    const value = `json_object(${fields.flatMap(field => {
        const selected = field.type === 'boolean' ? `json(json_type(data,'$.${field.name}'))`
            : field.type === 'true' ? "json('true')" : path(field);
        return [`'${field.name}'`, selected];
    }).join(',')})`;
    return `CASE WHEN typeof(data)='text' AND json_valid(data) THEN CASE WHEN json_type(data)='object' AND
        ${conditions.join(' AND ')} THEN CASE WHEN length(CAST(${value} AS BLOB))<=${maximum} THEN ${value} END END END`;
}
const cleanupProjection = metadataProjection([{ name: 'cleanup', type: 'text', bytes: 64, optional: true }], 256);
const waitProjection = metadataProjection([
    { name: 'kind', type: 'text', bytes: 64 }, { name: 'conversation', type: 'text', bytes: 512 }, { name: 'initialInputId', type: 'text', bytes: 512 },
    { name: 'outcome', type: 'text', bytes: 64, optional: true }, { name: 'cleanup', type: 'text', bytes: 64, optional: true },
], 4096);
const steeringProjection = metadataProjection([
    { name: 'kind', type: 'text', bytes: 64 }, { name: 'conversation', type: 'text', bytes: 512 }, { name: 'initialInputId', type: 'text', bytes: 512 },
    { name: 'nativeSessionId', type: 'text', bytes: 512 }, { name: 'routedInputs', type: 'array', bytes: 1048576 },
], 1048576);

const callerProjection = metadataProjection([
    { name: 'kind', type: 'text', bytes: 64 }, { name: 'conversation', type: 'text', bytes: 512 }, { name: 'initialInputId', type: 'text', bytes: 512 },
    { name: 'attainedNative', type: 'true', bytes: 4 }, { name: 'ordinaryRoleBinding', type: 'object', bytes: 65536 },
], 65536);

function uniqueOriginalMembers(projection: string) {
    // Projection must not erase ambiguous original members, including ignored
    // or escaped keys. Group by object parent so sibling records remain valid.
    return `CASE WHEN typeof(data)='text' AND json_valid(data) THEN CASE WHEN NOT EXISTS (
        SELECT 1 FROM json_tree(data) WHERE typeof(key)='text' GROUP BY parent,key HAVING count(*)>1
        ) THEN ${projection} END END`;
}
/** Original native caller facts, including its complete role binding. Neither
 * this nor the settlement projection authenticates the capture manifest. */
export function originalCallerRun(store: Store, runId: string) {
    return store.one(`SELECT id,work,epoch,generation,phase,reservation,${uniqueOriginalMembers(callerProjection)} AS data FROM runs WHERE id=?`, runId);
}

const interruptedRoleProjection = metadataProjection([
    { name: 'kind', type: 'text', bytes: 64 }, { name: 'role', type: 'text', bytes: 64 }, { name: 'launchId', type: 'text', bytes: 512 },
    { name: 'cleanup', type: 'text', bytes: 64 }, { name: 'recoveredAt', type: 'integer', bytes: 16 },
], 2048);
/** Original recovered producer metadata only; the capture manifest remains owned elsewhere. */
export function recoveredRoleRun(store: Store, runId: string) {
    return store.one(`SELECT id,work,epoch,generation,phase,reservation,${interruptedRoleProjection} AS data FROM runs WHERE id=?`, runId);
}

/** Bounded settlement facts, not a fingerprint of unchanged manifest bytes. */
export function runSettlementRows(store: Store, workId: string) {
    return store.all(`SELECT id,work,epoch,generation,phase,reservation,length(CAST(data AS BLOB)) AS dataBytes,
        ${cleanupProjection} AS data FROM runs WHERE work=? ORDER BY rowid LIMIT 1025`, workId);
}
const waitRunSelection = `SELECT id,work,epoch,generation,phase,reservation,${waitProjection} AS data FROM runs WHERE id=?`;
export function originalWaitRun(store: Store, runId: string) {
    return store.one(waitRunSelection, runId);
}
/** Keep the original waiting-run/current-work ordinal join in one snapshot. */
export function conversationWaitRun(store: Store, runId: string) {
    return store.one(`SELECT r.*,w.state AS workState,w.epoch AS workEpoch,w.generation AS workGeneration
        FROM (${waitRunSelection}) r JOIN works w ON w.id=r.work WHERE w.state NOT IN ('CANCELLED','INTERRUPTED')`, runId);
}
export function originalSteeringRun(store: Store, runId: string) {
    return store.one(`SELECT work,${steeringProjection} AS data FROM runs WHERE id=?`, runId);
}

// Default census consumers inspect settlement, native checkpoints and retained
// integration reads. An explicit full-record caller has its own payload bound.
const censusLimit = 65536;
const censusFields: MetadataField[] = [
    ...['kind', 'cleanup', 'historyRef', 'nativeSessionId', 'operationId', 'capacityId'].map(name =>
        ({ name, type: 'text' as const, bytes: censusLimit, optional: true, nullable: true })),
    ...['attainedNative', 'nativeInputObserved', 'modelDispatchAttempted', 'readOnlyObservation', 'retainedIntegrationRead'].map(name =>
        ({ name, type: 'boolean' as const, bytes: 1, optional: true, nullable: true })),
    { name: 'nativeCheckpoint', type: 'object', bytes: censusLimit, optional: true, nullable: true },
];
const captureProjection = uniqueOriginalMembers(`CASE WHEN json_type(data,'$.manifest')='object'
    THEN ${metadataProjection(censusFields, censusLimit)} END`);
function captureRunMetadata(store: Store, position: number) {
    const selected = store.one(`SELECT ${captureProjection} AS metadata, octet_length(data) AS size
        FROM runs WHERE rowid=?`, position);
    if (typeof selected?.metadata !== 'string') return;
    const chunkSize = 1024 * 1024;
    // The uncorrelated scalar subquery reads and casts the original row once.
    // JS receives bounded byte slices, including text spanning a chunk boundary.
    const chunks = store.db.prepare(`WITH RECURSIVE offsets(pos) AS (
        VALUES(1) UNION ALL SELECT pos+:chunk FROM offsets WHERE pos+:chunk<=:size
    ) SELECT substr((SELECT CAST(data AS BLOB) FROM runs WHERE rowid=:position),pos,:chunk) AS part FROM offsets`);
    const digest = createHash('sha256');
    for (const { part } of chunks.iterate({ position, chunk: chunkSize, size: selected.size })) {
        if (!(part instanceof Uint8Array)) return;
        digest.update(part);
    }
    return { metadata: selected.metadata as string, sha256: digest.digest('hex') };
}

/** Fingerprint each exact record while keeping only bounded payloads in JS. */
export function runCensus(store: Store, workId: string, accept: (row: RunRecord, data: Record<string, any>) => boolean,
    fullRecordLimit?: number) {
    const maxRecordBytes = fullRecordLimit ?? censusLimit;
    const rows = store.db.prepare(`SELECT rowid AS position,id,work,epoch,generation,phase,staging,reservation,
        CASE WHEN length(CAST(data AS BLOB))<=? THEN data ELSE NULL END AS data
        FROM runs WHERE work=? ORDER BY epoch,generation,rowid`).iterate(maxRecordBytes, workId) as Iterable<RunRecord>;
    const digest = createHash('sha256');
    let count = 0, valid = true;
    for (const row of rows) {
        // An explicit full-record bound belongs to startup create recovery,
        // which inspects the complete original payload under its own profile.
        const capture = row.data === null && fullRecordLimit === undefined
            ? captureRunMetadata(store, row.position) : undefined;
        digest.update(JSON.stringify(row));
        if (capture) digest.update(capture.sha256);
        digest.update('\n');
        count++;
        try {
            const raw = row.data ?? capture?.metadata;
            const data = raw === undefined ? null : JSON.parse(raw);
            if (!data || typeof data !== 'object' || Array.isArray(data) || !accept(row, data))
                valid = false;
        } catch {
            valid = false;
        }
    }
    return { count, digest: digest.digest('hex'), valid };
}

export function settledRun(row: RunRecord): boolean {
    return (row.phase === 'SETTLED' || row.phase === 'INTERRUPTED') &&
        (row.reservation === 'consumed' || row.reservation === 'released');
}

export function standardRunCleanup(data: Record<string, any>): boolean {
    return data.kind !== 'merge-http' && ['removed', 'not-allocated', 'unbound', 'confirmed'].includes(data.cleanup);
}

/** Resource settlement only. Preparation and landing each require their own receipts. */
export const settledMergeHttpRunSql = (run: string) => `CASE
    WHEN ${run}.reservation='consumed' AND length(CAST(${run}.data AS BLOB))<=65536 AND json_valid(${run}.data) THEN
        json_extract(${run}.data,'$.kind')='merge-http' AND
        json_extract(${run}.data,'$.phase') IN ('prepare','dispatch','reconcile') AND
        ((${run}.phase='SETTLED' AND json_extract(${run}.data,'$.cleanup')='in-process-http-settled') OR
         (${run}.phase='INTERRUPTED' AND json_extract(${run}.data,'$.cleanup')='owner-dead-http-producer')) AND
        EXISTS (SELECT 1 FROM effect_operations merge_operation WHERE merge_operation.work=${run}.work
            AND merge_operation.id=json_extract(${run}.data,'$.operationId')
            AND CASE WHEN length(CAST(merge_operation.data AS BLOB))<=1048576 AND json_valid(merge_operation.data)
                THEN json_extract(merge_operation.data,'$.kind')='github-merge' END)
    END`;

export function settledMergeHttpRun(store: Store, row: RunRecord, data: Record<string, any>): boolean {
    return data.kind === 'merge-http' && !!store.one(`SELECT r.id FROM runs r WHERE r.id=? AND (${settledMergeHttpRunSql('r')})`, row.id);
}

export function unsettledLineageRun(store: Store, lineage: string, exceptRun = '') {
    return store.one(`SELECT r.id FROM runs r JOIN works w ON w.id=r.work WHERE w.lineage=? AND r.id<>? AND NOT (
        COALESCE((${settledMergeHttpRunSql('r')}),0) OR
        (r.phase IN ('SETTLED','INTERRUPTED') AND r.reservation IN ('consumed','released') AND
            COALESCE(CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.kind') IS NOT 'merge-http' AND
                json_extract(r.data,'$.cleanup') IN ('removed','not-allocated','confirmed','unbound') END,0))) LIMIT 1`,
        lineage, exceptRun);
}

/** Context and root recovery authenticate the same native checkpoint facts. */
export function ordinaryRunCensus(store: Store, workId: string) {
    let latestNative: {
        position: number; id: string; historyRef: string; nativeSessionId: string;
        checkpoint: { sessionId: string; leafId: string; bytes: number; sha256: string }
    } | undefined;
    const runs = runCensus(store, workId, (row, data) => {
        if (!Number.isSafeInteger(row.position) || !settledRun(row) || !standardRunCleanup(data) ||
            (data.nativeInputObserved || data.modelDispatchAttempted) && !data.attainedNative)
            return false;
        if (!data.attainedNative)
            return true;
        const checkpoint = data.nativeCheckpoint;
        if (typeof data.historyRef !== 'string' || !data.historyRef.startsWith('/') ||
            typeof data.nativeSessionId !== 'string' || !checkpoint || checkpoint.sessionId !== data.nativeSessionId ||
            typeof checkpoint.leafId !== 'string' || !checkpoint.leafId || !Number.isSafeInteger(checkpoint.bytes) ||
            checkpoint.bytes < 1 || checkpoint.bytes > 33554432 || typeof checkpoint.sha256 !== 'string' ||
            !/^[a-f0-9]{64}$/u.test(checkpoint.sha256))
            return false;
        if (!latestNative || row.position > latestNative.position)
            latestNative = { position: row.position, id: row.id, historyRef: data.historyRef, nativeSessionId: data.nativeSessionId, checkpoint };
        return true;
    });
    return { ...runs, latestNative };
}
