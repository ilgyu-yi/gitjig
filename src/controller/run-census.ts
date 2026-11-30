import { createHash } from 'node:crypto';
import type { Store } from './store.js';

export interface RunRecord {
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

/** Fingerprint each exact record while keeping only one bounded payload in memory. */
export function runCensus(store: Store, workId: string, accept: (row: RunRecord, data: Record<string, any>) => boolean,
    maxRecordBytes = 65536) {
    const rows = store.db.prepare(`SELECT rowid AS position,id,work,epoch,generation,phase,staging,reservation,
        CASE WHEN length(CAST(data AS BLOB))<=? THEN data ELSE NULL END AS data
        FROM runs WHERE work=? ORDER BY epoch,generation,rowid`).iterate(maxRecordBytes, workId) as Iterable<RunRecord>;
    const digest = createHash('sha256');
    let count = 0, valid = true;
    for (const row of rows) {
        digest.update(JSON.stringify(row)).update('\n');
        count++;
        try {
            const data = row.data === null ? null : JSON.parse(row.data);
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
    let latestNative: { position: number; id: string; historyRef: string; nativeSessionId: string;
        checkpoint: { sessionId: string; leafId: string; bytes: number; sha256: string } } | undefined;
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
