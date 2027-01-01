import type { Store } from './store.js';
import { hasNativeInputAttempt, hasNoAllocatedProducer, unallocatedProducerSql } from './capacity-settlement.js';
import { parseUniqueJson } from '../workflow/json.js';
import { boundedSqlText } from './sql-bounds.js';

/** The request presented to a role must still belong to the source shown to its owner. */
export function matchesChangeRequest(store: Store, work: string, source: unknown, request: unknown) {
    if (typeof source !== 'string' || typeof request !== 'string') return false;
    return !!store.one(`SELECT 1 FROM works w JOIN sources s ON s.id=w.source JOIN change_state c ON c.work=w.id
        WHERE w.id=? AND w.source=? AND s.raw=? AND
        (SELECT count(*)=1 AND min(type)='text' AND min(value)=s.raw FROM json_each(c.data) WHERE key='request')`,
        work, source, request);
}

/** Initial capture spends execution even when the controller stops before a BASE exists. */
export function failedFirstCapture(store: Store, work: string, raw: string) {
    // Compare the exact, unique request before dropping it from the receipt.
    // JSON escaping of an admitted request must not consume the metadata bound.
    const first = store.one(`SELECT id,epoch,generation,phase,reservation,${boundedSqlText("json_remove(data,'$.raw')", 1048576)} AS data
        FROM (SELECT * FROM runs WHERE work=? ORDER BY rowid LIMIT 1)
        WHERE json_valid(data) AND (SELECT count(*)=1 AND min(type)='text' AND min(value)=? FROM json_each(data) WHERE key='raw')`,
        work, raw);
    if (!first?.data || first.reservation !== 'consumed' || first.epoch !== 1 || first.generation !== 1)
        return;
    const proof = parseUniqueJson(first.data) as Record<string, unknown>;
    if (proof?.kind !== 'governed-change' || proof.cleanup !== 'not-allocated' ||
        proof.base !== undefined || proof.capacityId !== undefined || hasNativeInputAttempt(proof) || !hasNoAllocatedProducer(proof)) return;
    if (first.phase === 'INTERRUPTED' && typeof proof.recoveredAt === 'number' && Number.isSafeInteger(proof.recoveredAt) && proof.recoveredAt > 0)
        return { kind: 'initial-capture-interrupted', runId: first.id };
    if (first.phase === 'SETTLED' && typeof proof.error === 'string' && proof.error)
        return { kind: 'initial-capture-failed', runId: first.id };
}

/** A missing selector alone never authorizes replacing a saved baseline. Check
 * later capture attempts as well as the original failed or interrupted run. */
export function pendingInitialCapture(store: Store, work: string) {
    try {
        const row = store.one(`SELECT w.source,json_extract(c.data,'$.request') AS request
            FROM change_state c JOIN works w ON c.work=w.id
            WHERE c.work=? AND c.base IS NULL AND c.plan IS NULL AND c.candidate IS NULL AND c.verification IS NULL
            AND w.current_result IS NULL
            AND NOT EXISTS(SELECT 1 FROM change_versions WHERE work=c.work AND kind!='contracts')
            AND NOT EXISTS(SELECT 1 FROM role_launches WHERE work=c.work)
            AND NOT EXISTS(SELECT 1 FROM check_runs WHERE work=c.work)
            AND NOT EXISTS(SELECT 1 FROM runs r WHERE r.work=c.work AND
                (r.phase NOT IN ('SETTLED','INTERRUPTED') OR r.reservation!='consumed' OR json_type(r.data,'$.base') IS NOT NULL
                OR json_extract(r.data,'$.cleanup') IS NOT 'not-allocated' OR NOT (${unallocatedProducerSql('r.data')})))`, work);
        if (row && matchesChangeRequest(store, work, row.source, row.request))
            return failedFirstCapture(store, work, row.request);
    } catch { return; }
}

/** A saved baseline can outlive the process that was about to acknowledge the
 * assignment. It is evidence of capture only, never instruction delivery. */
export function stoppedInitialDispatch(store: Store, work: string, raw: string) {
    const first = store.one(`SELECT r.id,r.epoch,r.generation,r.phase,r.reservation,c.base,v.id AS version,
        ${boundedSqlText("json_remove(r.data,'$.manifest')", 1048576)} AS data
        FROM runs r JOIN change_state c ON c.work=r.work
        LEFT JOIN change_versions v ON v.work=r.work AND v.id=c.base AND v.kind='base' AND v.artifact=r.staging
            AND json_extract(v.data,'$.producer')=r.id
        WHERE r.work=? ORDER BY r.rowid LIMIT 1`, work);
    if (!first?.data || first.epoch !== 1 || first.generation !== 1 || first.phase !== 'SETTLED' ||
        first.reservation !== 'consumed' || !first.base || first.version !== first.base) return;
    const proof = parseUniqueJson(first.data) as Record<string, unknown>;
    if (proof?.kind !== 'governed-change' || proof.raw !== raw || proof.base !== first.base ||
        proof.cleanup !== 'not-allocated' || proof.attainedCapture !== true || proof.error !== undefined ||
        !proof.assignmentDispatch || proof.capacityId !== undefined || hasNativeInputAttempt(proof) ||
        !hasNoAllocatedProducer({ ...proof, attainedCapture: false })) return;
    return { kind: 'initial-dispatch-interrupted', runId: first.id, base: first.base };
}

/** This is the sole interrupted assignment that has no producer to reconcile.
 * The caller still has to verify the original receipt, target and new direction. */
export function interruptedAssignmentCapture(store: Store, id: string, work: string) {
    return !!store.one(`SELECT 1 FROM conversation_assignments a JOIN change_state c ON c.work=a.work
        JOIN works w ON w.id=c.work JOIN runs r ON r.work=c.work
        JOIN conversation_inputs i ON i.id=json_extract(a.data,'$.inputId') AND i.work=c.work
        WHERE a.id=? AND a.work=? AND w.state='INTERRUPTED' AND w.epoch=1 AND w.generation=1
            AND c.phase='BLOCKED' AND c.epoch=1 AND c.base IS NULL AND c.plan IS NULL AND c.candidate IS NULL AND c.verification IS NULL
            AND json_extract(c.data,'$.resumeStage')='capture' AND i.state='CONFLICTED'
            AND json_extract(i.data,'$.terminalAssignment.kind')='initial-capture-interrupted'
            AND json_extract(i.data,'$.terminalAssignment.runId')=r.id AND r.phase='INTERRUPTED' AND r.reservation='consumed'
            AND NOT EXISTS (SELECT 1 FROM runs WHERE work=c.work AND id<>r.id)
            AND NOT EXISTS (SELECT 1 FROM change_versions WHERE work=c.work AND kind='base')`, id, work);
}
