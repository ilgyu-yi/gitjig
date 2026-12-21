import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Store } from './store.js';
import type { CapacityRequest, CapacityLease } from './interaction-types.js';
import { inspectSourceSnapshotRecord, sourceSnapshotOperationId } from './source-snapshot-records.js';
import { SourcePreviewWriter, samePreviewDatabaseScope } from './source-preview-writer.js';
import type { OwnerLease } from './ownership.js';
import { hasNoAllocatedProducer } from './capacity-settlement.js';
import { sourceReadWork } from './source-snapshot-read-records.js';
import { hash } from './change-files.js';
/** A stored record that is not a JSON object reads as absent instead of stopping recovery. */
function parsedObject(raw: unknown): Record<string, any> | undefined {
    if (typeof raw !== 'string') return undefined;
    try { const value = JSON.parse(raw); return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined; }
    catch { return undefined; }
}
export class CapacityUnavailable extends Error {
    readonly neverAdmitted = true;
}
export class Capacity {
    private readonly sourceWriter: SourcePreviewWriter | undefined;
    private waiting = new Map<string, {
        resolve: (lease: CapacityLease) => void;
        reject: (error: Error) => void;
        detach: () => void;
    }>();
    constructor(private store: Store, readonly limit = 2, private installationHome?: string, sourceOwner?: OwnerLease) {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 16)
            throw new Error('Runnable capacity must be1..16');
        if (sourceOwner && installationHome) this.sourceWriter = new SourcePreviewWriter(store, installationHome, sourceOwner);
    }
    /** Reconsider existing waiters after a scoped recovery commits a released lease. */
    changed(): void {
        this.pump();
    }
    private usedSlots(): number {
        return this.store.one("SELECT COUNT(*) AS used FROM capacity_leases WHERE state IN ('ADMITTED','SETTLING','QUARANTINED')").used;
    }
    /** Internal immediate observation admission must not wait behind quarantined resources. */
    observationRoom(): boolean {
        return this.usedSlots() < this.limit && this.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state='QUEUED'").n === 0;
    }
    private admissible(work: any, run: any, data: Record<string, any>): boolean {
        if (!work || !run || run.work !== work.id || run.epoch !== work.epoch)
            return false;
        // Source runs retain their task state. Never let an unknown/malformed
        // source tag borrow the generic ACTIVE producer admission below.
        if (Object.hasOwn(data, 'nativeFamily') || data.kind === 'native-effect' && sourceSnapshotOperationId(data.operationId)) {
            if (!this.installationHome || !this.sourceWriter || data.nativeFamily !== 'source-snapshot' ||
                data.sourcePurpose !== 'read' && !['ACTIVE', 'DELIVERED'].includes(work.state) ||
                !['CREATED', 'WAITING_CAPACITY'].includes(run.phase) || run.reservation !== 'reserved' || data.nativeGate !== 'unopened' ||
                run.generation !== work.generation)
                return false;
            const witness = this.sourceWriter.bindCurrent();
            const original = inspectSourceSnapshotRecord(this.store, this.installationHome, data.operationId);
            if (data.sourcePurpose === 'read') {
                const read = original.state === 'RETAINED'
                    ? original.nativeReads.find(r => r.pointer.runId === run.id && r.pointer.id === data.nativeReadId)
                    : null;
                return !!read && !read.settlement && samePreviewDatabaseScope(read.admission.writer, witness) &&
                    hash(read.admission.work) === hash(sourceReadWork(this.store, work.id));
            }
            if (Object.hasOwn(data, 'sourcePurpose')) return false;
            const attempt = original.state === 'RETAINED' ? original.nativeAttempt?.attempt : null;
            return original.state === 'RETAINED' && original.recordedPhase === 'RESERVED' && original.binding.workId === work.id &&
                original.binding.projectId === work.project &&
                original.binding.sourceId === work.source && original.binding.epoch === work.epoch && original.binding.generation === work.generation &&
                !!attempt && !!original.nativeAttempt && samePreviewDatabaseScope(original.nativeAttempt.admission.writer, witness) &&
                attempt.runId === run.id && attempt.intentId === null && attempt.settlementId === null;
        }
        if (data.retainedIntegrationRead === true && data.readOnlyObservation !== true) {
            if (!this.installationHome || !['ACTIVE', 'DELIVERED'].includes(work.state) || data.kind !== 'native-effect' ||
                data.readPhase !== 'reconcile' || data.generation !== work.generation || run.generation !== work.generation)
                return false;
            const operation = this.store.one('SELECT * FROM effect_operations WHERE id=?', data.operationId), op = operation && JSON.parse(operation.data);
            if (!operation || operation.work !== work.id || !['UNKNOWN', 'INVOKING'].includes(operation.phase) ||
                !['local-git', 'github-existing-ref'].includes(op.kind ?? 'local-git'))
                return false;
            const root = path.join(this.installationHome, 'effects', operation.id, 'observations', run.id);
            return run.staging === root && data.clientRoot === root;
        }
        if (data.readOnlyObservation !== true)
            return work.state === 'ACTIVE';
        if (work.state !== 'UNKNOWN' || data.kind !== 'native-effect' || data.generation !== work.generation || run.generation !== work.generation)
            return false;
        const operation = this.store.one('SELECT * FROM effect_operations WHERE id=?', data.operationId);
        if (!operation || operation.work !== work.id || operation.phase !== 'UNKNOWN')
            return false;
        const op = JSON.parse(operation.data), target = this.store.one('SELECT data FROM effect_targets WHERE id=?', operation.target);
        if (op.kind !== 'github-existing-ref' || !target || JSON.parse(target.data).kind !== 'github-existing-ref' ||
            op.evidence?.epoch !== work.epoch || op.evidence?.generation !== work.generation || !op.clientRoot)
            return false;
        const original = this.store.one('SELECT * FROM runs WHERE id=?', data.originalRunId);
        if (!original || original.work !== work.id || original.epoch !== work.epoch || original.generation !== work.generation || original.phase !== 'UNKNOWN')
            return false;
        const old = JSON.parse(original.data);
        if (old.kind !== 'native-effect' || old.readOnlyObservation === true || old.retainedIntegrationRead === true ||
            old.operationId !== operation.id || old.cleanup !== 'quarantined' || original.staging !== op.clientRoot ||
            old.clientRoot !== op.clientRoot)
            return false;
        const originalLeases = this.store.all("SELECT id FROM capacity_leases WHERE run=? AND state='QUARANTINED' LIMIT 2", original.id);
        if (originalLeases.length !== 1 || old.capacityId !== originalLeases[0].id)
            return false;
        const root = data.retainedIntegrationRead === true && this.installationHome
            ? path.join(this.installationHome, 'effects', operation.id, 'observations', run.id)
            : path.join(path.dirname(op.clientRoot), 'observations', run.id);
        return run.staging === root && data.clientRoot === root;
    }
    acquire(request: CapacityRequest): Promise<CapacityLease> {
        const id = randomUUID();
        this.store.tx(() => {
            const work = this.store.one('SELECT * FROM works WHERE id=?', request.workId), run = this.store.one('SELECT * FROM runs WHERE id=?', request.runId);
            const data = parsedObject(run?.data);
            if (!data || !this.admissible(work, run, data) || work.epoch !== request.epoch)
                throw new Error('Capacity admission has stale work/run provenance');
            if (run.phase !== 'CREATED' || run.reservation !== 'reserved' || !hasNoAllocatedProducer(data) ||
                this.store.one('SELECT id FROM capacity_leases WHERE run=? LIMIT 1', run.id))
                throw new Error('Capacity must precede capture/native/scope admission');
            const sequence = this.store.one('SELECT COALESCE(MAX(sequence),0)+1 AS next FROM capacity_leases').next;
            this.store.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)', id, work.id, run.id, request.epoch, sequence, 'QUEUED',
                JSON.stringify({ admitted: false, kind: request.kind, ownerPid: process.pid }));
            this.store.run('UPDATE runs SET phase=?,data=? WHERE id=?', 'WAITING_CAPACITY',
                JSON.stringify({ ...data, capacityId: id, admission: 'never-admitted' }), run.id);
        });
        return new Promise((resolve, reject) => {
            const abort = () => this.cancelQueued(id, 'captured caller interrupted before capacity admission', request.signal?.reason);
            request.signal?.addEventListener('abort', abort, { once: true });
            this.waiting.set(id, { resolve, reject, detach: () => request.signal?.removeEventListener('abort', abort) });
            if (request.signal?.aborted)
                abort();
            else
                this.pump();
        });
    }
    /** Both admission and refund require the queue receipt for this exact run. */
    private hasUnstartedReceipt(row: any, run: any, data: Record<string, any>, lease: Record<string, any>): boolean {
        return lease.admitted === false && run.work === row.work && run.epoch === row.epoch &&
            run.phase === 'WAITING_CAPACITY' && run.reservation === 'reserved' &&
            data.admission === 'never-admitted' && data.capacityId === row.id && hasNoAllocatedProducer(data) &&
            !this.store.one('SELECT id FROM capacity_leases WHERE run=? AND id IS NOT ? LIMIT 1', run.id, row.id);
    }
    private assertUnopenedSourceQueue(runId: string, data: Record<string, any>) {
        if (!this.installationHome || !this.sourceWriter || data.nativeFamily !== 'source-snapshot' ||
            data.familyVersion !== 1 || data.nativeGate !== 'unopened' || !hasNoAllocatedProducer(data))
            throw Error('Source Native gate cannot establish never-admitted refund');

        const witness = this.sourceWriter.bindCurrent();
        const original = inspectSourceSnapshotRecord(this.store, this.installationHome, data.operationId);
        if (original.state === 'RETAINED') {
            if (data.sourcePurpose === 'read') {
                const read = original.nativeReads.find(read => read.pointer.runId === runId && read.pointer.id === data.nativeReadId);
                if (read && !read.settlement && samePreviewDatabaseScope(read.admission.writer, witness)) return;
            } else if (!Object.hasOwn(data, 'sourcePurpose')) {
                const attempt = original.nativeAttempt;
                if (attempt && samePreviewDatabaseScope(attempt.admission.writer, witness) && attempt.attempt.runId === runId &&
                    !attempt.attempt.intentId && !attempt.attempt.settlementId) return;
            }
        }
        throw Error('Original qualified source queue unavailable');
    }
    private refundUnstarted(row: any) {
        const run = this.store.one('SELECT * FROM runs WHERE id=?', row.run);
        const data = JSON.parse(run.data), lease = JSON.parse(row.data);
        const source = Object.hasOwn(data, 'nativeFamily') || sourceSnapshotOperationId(data.operationId);
        if (source) this.assertUnopenedSourceQueue(run.id, data);
        const nativeSettlement = row.state === 'SETTLING' && lease.nativeQueueCleanup === true && data.kind === 'native-effect' && !source;
        if ((row.state !== 'QUEUED' && !nativeSettlement) || !this.hasUnstartedReceipt(row, run, data, lease))
            throw new Error('No affirmative never-admitted receipt; reservation remains protected');
        const work = this.store.one('SELECT lineage FROM works WHERE id=?', row.work);
        const refund = (kind: string) => {
            if (this.store.run('UPDATE budgets SET reserved=reserved-1 WHERE lineage=? AND kind=? AND reserved>0', work.lineage, kind).changes !== 1)
                throw Error('Original ' + kind + ' reservation unavailable; reservation remains protected');
        };
        refund('execution');
        const settled = JSON.stringify({
            ...data, cleanup: 'not-allocated',
            ...(source ? { sourceQueueSettlement: 'never-admitted-unopened' } : {})
        });
        this.store.run('UPDATE runs SET reservation=?,phase=?,data=? WHERE id=?', 'released', 'INTERRUPTED', settled, run.id);
        const [launch, extra] = this.store.all('SELECT * FROM role_launches WHERE run=? LIMIT 2', run.id);
        if (extra || launch && (launch.work !== run.work || launch.epoch !== run.epoch))
            throw Error('Original capacity launch ownership unavailable');
        if (launch?.resolution_reservation === 'reserved') {
            refund('resolution');
            this.store.run('UPDATE role_launches SET resolution_reservation=? WHERE id=?', 'released', launch.id);
        }
        if (source) this.sourceWriter!.assertCurrent();
    }
    private cancelQueued(id: string, reason: string, cause?: unknown) {
        const row = this.store.one('SELECT * FROM capacity_leases WHERE id=?', id);
        if (row?.state !== 'QUEUED')
            return;
        let failure: Error = new CapacityUnavailable(reason, { cause });
        try {
            this.store.tx(() => {
                const run = this.store.one('SELECT data FROM runs WHERE id=?', row.run);
                const data = parsedObject(run?.data), lease = parsedObject(row.data);
                // This family can retain a Git client root across native runs.
                // Its process inspector must settle physical custody before refund or reuse.
                if (data?.kind === 'native-effect' && !Object.hasOwn(data, 'nativeFamily') &&
                    !sourceSnapshotOperationId(data.operationId) && lease?.admitted === false) {
                    this.store.run("UPDATE capacity_leases SET state='SETTLING',data=? WHERE id=?",
                        JSON.stringify({ ...lease, nativeQueueCleanup: true, reason }), id);
                    return;
                }
                this.refundUnstarted(row);
                this.store.run('UPDATE capacity_leases SET state=?,data=? WHERE id=?', 'CANCELLED', JSON.stringify({ ...JSON.parse(row.data), reason }), id);
            });
        } catch (error) {
            failure = this.holdQueued(row, error);
        }
        this.rejectWaiter(id, failure);
        this.pump();
        return failure;
    }
    private rejectWaiter(id: string, error: Error) {
        const waiter = this.waiting.get(id);
        this.waiting.delete(id);
        waiter?.detach();
        waiter?.reject(error);
    }
    private holdQueued(row: any, error: unknown, physicalUncertainty = false): Error {
        const reason = 'Capacity reservation held for ' + row.id + ': ' + (error instanceof Error ? error.message : String(error));
        this.store.tx(() => {
            const run = this.store.one('SELECT * FROM runs WHERE id=?', row.run);
            const lease = parsedObject(row.data), data = parsedObject(run.data);
            const possiblyAllocated = physicalUncertainty || lease?.admitted !== false || run.phase !== 'WAITING_CAPACITY' ||
                (data && (!hasNoAllocatedProducer(data) || data.nativeGate === 'opened'));
            const retained = lease ?? { originalData: row.data };
            this.store.run('UPDATE capacity_leases SET state=?,data=? WHERE id=? AND state=?',
                possiblyAllocated ? 'QUARANTINED' : 'QUEUE_HELD', JSON.stringify({ ...retained, queueHold: reason }), row.id, row.state);
            this.store.run("UPDATE runs SET phase='CAPACITY_HELD' WHERE id=?", run.id);
            this.store.setWorkStateAt(run.work, 'UNKNOWN', run.epoch, run.generation);
        });
        return Error(reason, { cause: error });
    }
    /** A never-admitted native effect keeps its slot until its own process inspection returns. */
    settleNativeQueue(runId: string, clean: boolean): Error | undefined {
        const row = this.store.one("SELECT * FROM capacity_leases WHERE run=? AND state='SETTLING' AND CASE WHEN json_valid(data) THEN json_type(data,'$.nativeQueueCleanup')='true' END",
            runId);
        if (!row) return undefined;
        try {
            if (!clean) throw Error('Native client cleanup unconfirmed; reservation remains protected');
            this.store.tx(() => {
                this.refundUnstarted(row);
                this.store.run("UPDATE capacity_leases SET state='CANCELLED' WHERE id=?", row.id);
            });
        } catch (error) { return this.holdQueued(row, error, true); }
        this.pump();
        return undefined;
    }
    /** Join the existing refund path; callers cannot refund an admitted lease. */
    cancelUnadmittedRun(runId: string) {
        const rows = this.store.all('SELECT id,state FROM capacity_leases WHERE run=? LIMIT 2', runId);
        if (rows.length !== 1 || rows[0].state !== 'QUEUED') throw Error('Exact original queued run required');
        const failure = this.cancelQueued(rows[0].id, 'Original owner stopped before actual source admission');
        if (!(failure instanceof CapacityUnavailable)) throw failure;
    }
    /** Source recovery retains its own qualified writer/physical gate before any refund. */
    holdUnrecoveredSourceQueue(runId: string, error: unknown): boolean {
        const row = this.store.one("SELECT * FROM capacity_leases WHERE run=? AND state='QUEUED' LIMIT 1", runId);
        if (!row) return !!this.store.one("SELECT id FROM runs WHERE id=? AND phase='CAPACITY_HELD'", runId);
        this.holdQueued(row, error);
        return true;
    }
    /** Consume an original waiting lease before generic restart settlement can charge it. */
    recoverQueuedRun(runId: string) {
        const row = this.store.one("SELECT id FROM capacity_leases WHERE run=? AND state='QUEUED' ORDER BY sequence LIMIT 1", runId);
        if (!row) return undefined;
        if (!(this.cancelQueued(row.id, 'Previous owner stopped before actual admission') instanceof CapacityUnavailable)) return 'held';
        return this.store.one('SELECT state FROM capacity_leases WHERE id=?', row.id).state === 'SETTLING' ? 'native-cleanup' : 'refunded';
    }
    private pumping = false;
    private pump() {
        if (this.pumping)
            return;
        this.pumping = true;
        try {
            let used = this.usedSlots();
            let sequence = 0;
            while (used < this.limit) {
                const rows = this.store.all("SELECT * FROM capacity_leases WHERE state='QUEUED' AND sequence>? ORDER BY sequence LIMIT 128", sequence);
                if (!rows.length) break;
                for (const row of rows) {
                    sequence = row.sequence;
                    if (used >= this.limit) return;
                    const waiter = this.waiting.get(row.id);
                    if (!waiter) continue;
                    try {
                        const work = this.store.one('SELECT * FROM works WHERE id=?', row.work);
                        const run = this.store.one('SELECT * FROM runs WHERE id=?', row.run);
                        const data = parsedObject(run?.data), lease = parsedObject(row.data);
                        if (!data || !lease || !this.hasUnstartedReceipt(row, run, data, lease) || !this.admissible(work, run, data)) {
                            this.cancelQueued(row.id, 'Work or admission receipt changed while queued');
                            used = this.usedSlots();
                            continue;
                        }
                        this.store.tx(() => {
                            this.store.run('UPDATE capacity_leases SET state=?,data=? WHERE id=?', 'ADMITTED',
                                JSON.stringify({ ...lease, admitted: true }), row.id);
                            this.store.run('UPDATE runs SET phase=?,data=? WHERE id=?', 'CREATED', JSON.stringify({ ...data, admission: 'admitted' }), row.run);
                        });
                    } catch (error) {
                        this.rejectWaiter(row.id, this.holdQueued(row, error));
                        used = this.usedSlots();
                        continue;
                    }
                    used++;
                    this.waiting.delete(row.id);
                    waiter.detach();
                    waiter.resolve({ id: row.id, runId: row.run, release: receipt => this.release(row.id, receipt) });
                }
            }
        }
        finally {
            this.pumping = false;
        }
    }
    private release(id: string, receipt: {
        cleanup: string;
        settled: boolean;
    }) {
        const row = this.store.one('SELECT * FROM capacity_leases WHERE id=?', id);
        if (!row || ['RELEASED', 'CANCELLED'].includes(row.state))
            return;
        const clean = receipt.settled && ['removed', 'not-allocated', 'unbound'].includes(receipt.cleanup);
        this.store.run('UPDATE capacity_leases SET state=?,data=? WHERE id=?', clean ? 'RELEASED' : 'QUARANTINED',
            JSON.stringify({ ...(parsedObject(row.data) ?? { originalData: row.data }), receipt }), id);
        // The caller's settlement has committed; a later queued row that cannot be
        // admitted or refunded must not turn that settlement into a failure.
        try { this.pump(); } catch { /* That row stays queued and is attributed when its own waiter or recovery reaches it. */ }
    }
    /** Recover each startup lease independently. Unproved refunds remain attributed to their original run. */
    recover(): void {
        let after = 0;
        for (; ;) {
            const rows = this.store.all("SELECT rowid AS position,* FROM capacity_leases WHERE rowid>? AND state IN ('QUEUED','ADMITTED','SETTLING','QUARANTINED') ORDER BY rowid LIMIT 1024",
                after);
            if (!rows.length) break;
            for (const row of rows) {
                after = row.position;
                if (row.state === 'QUEUED') {
                    this.cancelQueued(row.id, 'Previous owner stopped before actual admission');
                    continue;
                }
                const run = this.store.one('SELECT * FROM runs WHERE id=?', row.run);
                if (run?.phase === 'CAPACITY_HELD') continue;
                const data = parsedObject(run?.data);
                const bound = run && run.work === row.work && run.epoch === row.epoch &&
                    (!data?.capacityId || data.capacityId === row.id) && ['consumed', 'released'].includes(run.reservation);
                this.release(row.id, {
                    cleanup: typeof data?.cleanup === 'string' ? data.cleanup : 'unknown',
                    settled: !!data && !!bound && (run.phase === 'INTERRUPTED' || run.phase === 'SETTLED')
                });
            }
        }
    }
}
