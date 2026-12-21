import type { Store } from './store.js';
import type { EffectsProfile } from './effect-types.js';
import { hash } from './change-files.js';
import { runCensus, settledRun } from './run-census.js';
function integrationReadBasis(store: Store, id: string) {
    const operation = store.one('SELECT * FROM effect_operations WHERE id=?', id);
    const work = store.one('SELECT id,project,source,lineage,state,epoch,generation FROM works WHERE id=?', operation.work);
    const source = work && store.one('SELECT conversation,CASE WHEN length(CAST(origin AS BLOB))<=65536 THEN origin ELSE NULL END AS origin,CASE WHEN length(CAST(raw AS BLOB))<=1048576 THEN raw ELSE NULL END AS raw FROM sources WHERE id=?',
        work.source);
    if (!source || typeof source.origin !== 'string' || typeof source.raw !== 'string')
        throw Error('Bounded original work source unavailable');
    return {
        operation, work, source, target: store.one('SELECT id,project,data FROM effect_targets WHERE id=?', operation.target),
        grant: store.one('SELECT id,root,target,epoch,data FROM effect_delegations WHERE id=?', operation.grant_id)
    };
}
function integrationSendEvidence(store: Store, id: string) {
    const bound = store.one("SELECT COUNT(*) AS n,COALESCE(SUM(length(CAST(data AS BLOB))),0) AS bytes,COALESCE(MAX(length(CAST(data AS BLOB))),0) AS largest FROM effect_receipts WHERE operation=? AND kind='send'",
        id);
    if (bound.n > 256 || bound.bytes > 2097152 || bound.largest > 1048576)
        throw Error('Bounded original integration send evidence unavailable');
    return store.all("SELECT id,data FROM effect_receipts WHERE operation=? AND kind='send' ORDER BY rowid", id);
}
export function integrationReadIdentity(store: Store, id: string) {
    return hash({ ...integrationReadBasis(store, id), send: integrationSendEvidence(store, id) });
}
/** Bounded owner read context; does not admit a producer or repair cleanup. */
export function integrationReadContext(store: Store, id: string, busy: boolean, capacityRoom: boolean, gitProfile: EffectsProfile | undefined,
    preparation = false) {
    const basis = integrationReadBasis(store, id), { operation: op, work, target } = basis, data = JSON.parse(op.data);
    const budget = work && store.one('SELECT lim AS "limit",consumed,reserved FROM budgets WHERE lineage=? AND kind=?', work.lineage, 'execution');
    if (!work || !budget || ![budget.limit, budget.consumed, budget.reserved].every(n => Number.isSafeInteger(n) && n >= 0) ||
        budget.consumed + budget.reserved > budget.limit)
        throw Error('Original integration allowance unavailable');
    const format = data.kind === 'github-existing-ref'
        ? 'sha1'
        : JSON.parse(target.data).target.objectFormat,
        oid = (v: unknown) => typeof v === 'string' && new RegExp('^[a-f0-9]{' + (format === 'sha256' ? 64 : 40) + '}$').test(v);
    if (!preparation && (!oid(data.expectedBase) || !oid(data.integrationCommit)))
        throw Error('Original integration commits unavailable for read reconciliation');
    const leases = store.all("SELECT id,run,state FROM capacity_leases WHERE work=? AND state NOT IN ('RELEASED','CANCELLED') ORDER BY sequence LIMIT 129",
        work.id);
    if (leases.length > 128)
        throw Error('Bounded original unsettled capacity roster unavailable');
    const isolated = data.kind === 'github-existing-ref' && work.state === 'UNKNOWN' && op.phase === 'UNKNOWN';
    const pendingRuns: string[] = [];
    let candidateCount = 0, candidate: { id: string; capacityId: unknown } | undefined;
    const runs = runCensus(store, work.id, (row, value) => {
        if (isolated && row.phase === 'UNKNOWN' && value.kind === 'native-effect' && value.readOnlyObservation !== true &&
            value.retainedIntegrationRead !== true && value.operationId === id && value.cleanup === 'quarantined' &&
            row.staging === data.clientRoot && leases.some(lease => lease.run === row.id && lease.state === 'QUARANTINED')) {
            candidateCount++;
            candidate = { id: row.id, capacityId: value.capacityId };
        }
        if (!settledRun(row) || typeof value.cleanup === 'string' && (/quarantined/u.test(value.cleanup) || ['unknown', 'unavailable'].includes(value.cleanup))) {
            if (pendingRuns.length <= 128)
                pendingRuns.push(row.id);
        }
        return true;
    });
    if (!runs.valid)
        throw Error('Bounded original integration producer record unavailable');
    const originalLeases = candidateCount === 1 ? leases.filter(lease => lease.run === candidate?.id && lease.state === 'QUARANTINED') : [];
    const original = originalLeases.length === 1 && candidate?.capacityId === originalLeases[0].id ? candidate : undefined;
    const originalLease = original ? originalLeases[0] : undefined, reasons: string[] = [];
    if (busy)
        reasons.push('Original integration producer is active');
    if (!['ACTIVE', 'DELIVERED'].includes(work.state) && !original)
        reasons.push('Recover original work/cleanup explicitly before this read; cancelled, interrupted and unsupported local quarantine work cannot be revived here');
    if (isolated && !capacityRoom)
        reasons.push('Independent observation capacity unavailable; original quarantine remains held');
    if (budget.reserved !== 0)
        reasons.push('Original execution allowance has an unsettled reservation');
    for (const runId of pendingRuns.slice(0, 128))
        if (runId !== original?.id)
            reasons.push('Original run ' + runId + ' requires settlement/cleanup');
    if (pendingRuns.length > 128)
        reasons.push('More original runs require settlement/cleanup');
    for (const lease of leases)
        if (!['RELEASED', 'CANCELLED'].includes(lease.state) && !(original && lease.id === originalLease?.id && lease.run === original.id &&
            lease.state === 'QUARANTINED'))
            reasons.push('Original capacity ' + lease.id + ' requires settlement/cleanup');
    const context = {
        operationId: id, workId: work.id, targetId: op.target, phase: op.phase, family: data.kind ?? 'local-git',
        expectedBase: data.expectedBase as string, integrationCommit: data.integrationCommit as string, workState: work.state as string,
        epoch: work.epoch as number, generation: work.generation as number, lineage: work.lineage as string, execution: budget as {
            limit: number;
            consumed: number;
            reserved: number;
        }, mode: original ? 'isolated-hosted-observation' : 'original-read', originalQuarantinedRun: original?.id ?? null,
        originalQuarantinedCapacity: originalLease?.id ?? null, capacityRoom, holds: reasons,
        gitProfile: gitProfile ? structuredClone(gitProfile) : null
    };
    const identity = hash(preparation ? basis : { ...basis, send: integrationSendEvidence(store, id) });
    const fingerprint = hash({ context, identity, runDigest: runs.digest, leases });
    return { ...context, fingerprint };
}
