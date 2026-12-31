import { operationalDefaults, wholeNumber } from '../app/operational-limits.js';
import { isDeepStrictEqual } from 'node:util';
import type { Store } from './store.js';
import { ControllerError } from './types.js';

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
