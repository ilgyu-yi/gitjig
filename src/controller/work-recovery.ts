import { operationalDefaults, wholeNumber } from '../app/operational-limits.js';
import { isDeepStrictEqual } from 'node:util';
import type { Store } from './store.js';
import { ControllerError } from './types.js';
import { parseUniqueJson } from '../workflow/json.js';
import { jsonSha256 } from '../shared/digest.js';

export interface InitialWorkLimits { execution: number; resolution: number }
// Only new families receive these technical allowances. Starting another
// operation on retained work must neither replenish them nor grant a write.
export function initializeWorkAllowances(store: Store, lineage: string, selected?: InitialWorkLimits) {
    const execution = selected?.execution ?? operationalDefaults.workExecution;
    store.run('INSERT INTO budgets VALUES(?,?,?,0,0)', lineage, 'execution', execution);
    store.run('INSERT INTO budgets VALUES(?,?,?,0,0)', lineage, 'resolution', selected?.resolution ?? execution);
}
/** Retained work states that cannot establish execution settlement. */
export function isWorkSettlementUnconfirmed(state: string): boolean {
    return state === 'UNKNOWN' || state === 'QUARANTINED';
}
/** Cancellation can remain durable while an older producer still needs cleanup. */
export function workCleanupUnconfirmed(s: Store, work: { id: string; state: string }): boolean {
    return isWorkSettlementUnconfirmed(work.state) ||
        !!s.one("SELECT id FROM runs WHERE work=? AND phase IN ('UNKNOWN','CAPACITY_HELD') LIMIT 1", work.id);
}

/** Authenticate the actual owner stop, including a repeated cancellation at
 * the same epoch. The digest is for matching history, never revival authority. */
export function ownerCancellationDigest(s: Store, work: { id: string; source: string; epoch: number; state: string }, sourceId: unknown) {
    if (typeof sourceId !== 'string' || !['CANCELLED', 'UNKNOWN', 'QUARANTINED'].includes(work.state)) return;
    const source = s.one(`SELECT id,origin,raw FROM sources WHERE id=? AND conversation IS NULL
        AND length(CAST(origin AS BLOB))<=65536 AND length(CAST(raw AS BLOB))<=131072 AND length(trim(raw))>0`, sourceId);
    const origin = source?.origin && parseUniqueJson(source.origin) as any;
    const requested = origin?.requestedWork;
    if (origin?.kind !== 'owner-task-cancel' || !Number.isSafeInteger(origin.uid) || origin.uid !== process.getuid?.() ||
        requested?.version !== 1 || requested.id !== work.id || requested.sourceId !== work.source ||
        requested.toEpoch !== work.epoch || requested.toState !== work.state || !Number.isSafeInteger(requested.fromEpoch) ||
        requested.fromEpoch < 1 || !['ACTIVE', 'DELIVERED', 'INTERRUPTED', 'CANCELLED', 'UNKNOWN', 'QUARANTINED'].includes(requested.fromState) ||
        requested.fromEpoch + (requested.fromState === 'CANCELLED' ? 0 : 1) !== requested.toEpoch) return;
    const expectedState = ['UNKNOWN', 'QUARANTINED'].includes(requested.fromState) ? requested.fromState : 'CANCELLED';
    if (requested.toState !== expectedState) return;
    return jsonSha256(source);
}

export interface ReviewedCancellation {
    sourceId: string;
    digest: string;
    epoch: number;
    reviewEpoch: number;
    generation: number;
}

/** A rules review or policy save can advance the epoch without reviving the
 * work. Only the immediately preceding owner event can carry the stop across. */
export function cancellationForReview(s: Store, owner: { id: string; source: string; epoch: number; generation: number; state: string },
    change: { epoch: number; data: { contractsVersion: string; criteriaRefresh?: { sourceId: string } } },
    policyStop?: ReviewedCancellation): ReviewedCancellation | null {
    if (owner.state !== 'CANCELLED') return null;
    try {
        const sourceId = s.latestOwnerCancellation(owner);
        if (!sourceId) return null;
        let epoch = owner.epoch, digest = ownerCancellationDigest(s, owner, sourceId);
        if (!digest) {
            let stop = policyStop;
            if (stop?.reviewEpoch !== owner.epoch - 1 && change.epoch === owner.epoch && change.data.criteriaRefresh) {
                const selected = s.one("SELECT data,hash FROM change_versions WHERE id=? AND work=? AND kind='contracts'",
                    change.data.contractsVersion, owner.id);
                if (!selected || JSON.parse(selected.data).refreshSource !== change.data.criteriaRefresh.sourceId) return null;
                const event = s.one('SELECT origin FROM sources WHERE id=? AND conversation IS NULL', change.data.criteriaRefresh.sourceId);
                const prior = event && JSON.parse(event.origin);
                if (prior?.kind !== 'owner-criteria-refresh' || prior.work !== owner.id || prior.uid !== process.getuid?.() ||
                    prior.toHash !== selected.hash) return null;
                stop = prior.cancelledOwner;
            }
            if (stop?.sourceId !== sourceId || stop.reviewEpoch !== owner.epoch - 1 || stop.generation !== owner.generation) return null;
            epoch = stop.epoch;
            digest = ownerCancellationDigest(s, { ...owner, epoch }, sourceId);
            if (digest !== stop.digest) return null;
        }
        return digest ? { sourceId, digest, epoch, reviewEpoch: owner.epoch, generation: owner.generation } : null;
    } catch { return null; }
}

export interface BudgetView {
    limit: number;
    consumed: number;
    reserved: number;
}
export function availableWorkAllowance(budget: BudgetView): number {
    return Math.max(0, budget.limit - budget.consumed - budget.reserved);
}
/** A managed start needs an execution unit before it can capture the project. */
export function managedStartExecutionHold(allowance: { sourceWorkId: string | null; execution: BudgetView } | undefined) {
    if (allowance?.sourceWorkId && availableWorkAllowance(allowance.execution) === 0)
        return new ControllerError('MANAGED_START_EXECUTION_EXHAUSTED', 'Shared execution allowance exhausted before project capture',
            'Inspect the original work and its shared allowance before starting again', allowance.sourceWorkId);
}
export interface WorkAllowanceSnapshot {
    workId: string;
    epoch: number;
    lineageRoot: string;
    execution: BudgetView;
    resolution: BudgetView;
    governed: boolean;
    family: {
        workIds: string[];
        count: number;
        latestPosition: number;
    };
}
export function lineageAllowance(s: Store, lineage: string) {
    const budget = (kind: string): BudgetView => {
        const row = s.one('SELECT lim AS "limit",consumed,reserved FROM budgets WHERE lineage=? AND kind=?', lineage, kind);
        if (!row)
            throw Error('Original shared allowance is missing');
        return { limit: row.limit, consumed: row.consumed, reserved: row.reserved };
    };
    return { execution: budget('execution'), resolution: budget('resolution') };
}
export function workAllowance(s: Store, id: string): WorkAllowanceSnapshot {
    const work = s.one('SELECT epoch,lineage FROM works WHERE id=?', id);
    if (!work)
        throw new ControllerError('MISSING_WORK', 'Unknown original work', 'Inspect the retained work checkpoint', id);
    const family = s.one('SELECT COUNT(*) AS count,MAX(rowid) AS latestPosition FROM works WHERE lineage=?', work.lineage);
    return {
        workId: id, epoch: work.epoch, lineageRoot: work.lineage, ...lineageAllowance(s, work.lineage),
        governed: !!s.one('SELECT work FROM change_state WHERE work=?', id),
        family: { ...family, workIds: s.all('SELECT id FROM works WHERE lineage=? ORDER BY rowid DESC LIMIT 20', work.lineage).map(r => r.id) }
    };
}
/** Shared family hold, with an exact work witness when the original record identifies one. */
export function inspectWorkFamilyHold(s: Store, lineage: string, busy: (id: string) => boolean): { unsettled: boolean; workId?: string } {
    const ids = s.all('SELECT id,state FROM works WHERE lineage=?', lineage);
    const held = ids.find(w => busy(w.id) || isWorkSettlementUnconfirmed(w.state)) ??
        s.one("SELECT w.id FROM runs r JOIN works w ON w.id=r.work WHERE w.lineage=? AND (r.reservation='reserved' OR r.phase NOT IN ('SETTLED','INTERRUPTED') OR json_extract(r.data,'$.cleanup') LIKE 'quarantined%') LIMIT 1",
            lineage) ??
        s.one("SELECT w.id FROM capacity_leases c JOIN works w ON w.id=c.work WHERE w.lineage=? AND c.state NOT IN ('RELEASED','CANCELLED') LIMIT 1", lineage);
    return held ? { unsettled: true, workId: held.id } : { unsettled: !!s.one('SELECT kind FROM budgets WHERE lineage=? AND reserved>0 LIMIT 1', lineage) };
}
/** Shared authoritative family hold predicate for owner recovery and evidence reads. */
export function workFamilyUnsettled(s: Store, lineage: string, busy: (id: string) => boolean): boolean {
    return inspectWorkFamilyHold(s, lineage, busy).unsettled;
}

/** Validate inside the existing extension transaction; never opens a nested transaction. */
export function assertAllowanceExtension(s: Store, expected: WorkAllowanceSnapshot, kind: 'execution' | 'resolution', additional: number,
    unsettled: (lineage: string) => boolean): void {
    const current = workAllowance(s, expected.workId);
    if (!isDeepStrictEqual(current, expected))
        throw Error('Work or shared allowance changed; reopen /work before extending');
    const budget = current[kind];
    if (kind === 'resolution' && !current.governed)
        throw Error('This work has no governed resolution allowance');
    if (!wholeNumber(additional) || !Number.isSafeInteger(budget.limit + additional))
        throw Error('Extension requires positive whole units and a safe finite resulting limit');
    if (unsettled(current.lineageRoot))
        throw Error('Shared work is active or cleanup is unsettled; stop/join and reconcile the original work before extending');
}
