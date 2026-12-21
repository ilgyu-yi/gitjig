import { isDeepStrictEqual } from 'node:util';
import { hash } from './change-files.js';
import type { MergeView } from './merge-types.js';
import type { Store } from './store.js';
import { settledMergeHttpRunSql } from './run-census.js';

export const ownerHandoffMode = 'owner-github-pr/v1';

type HandoffReceipt = { id: string; data: string | null };
export type HandoffPublication = Pick<Partial<MergeView>, 'operationId' | 'mergedCommit' | 'receiptIds' | 'ownerHandoff'> & {
    phase?: string;
    transportOutcome?: string | null;
    observedOutcome?: string;
    sourceAdvanceRequired?: MergeView['sourceAdvanceRequired'];
};

export function readSourceAdvanceRefusal(store: Store, op: { id: string; work: string; phase: string; data: Record<string, any> }) {
    const data = op.data;
    if (op.phase !== 'REFUSED' || data.kind !== 'github-merge' || data.dispatchRun != null || data.transportOutcome != null ||
        data.mergedCommit != null || data.correspondence != null || store.one(`SELECT id FROM effect_receipts
            WHERE operation=? AND kind IN ('merge-send','merge-correspondence','merge-candidate-observation') LIMIT 1`, op.id)) return;
    return sourceAdvanceRun(store, op.work, op.id);
}

export function sourceAdvanceRun(store: Store, work: string, operationId: string, runId: string | null = null) {
    const run = store.one(`SELECT r.id,(${settledMergeHttpRunSql('r')}) AS settled,
        CASE WHEN json_valid(r.data) THEN json_type(r.data,'$.sourceAdvanceRequired') END AS refusal
        FROM runs r WHERE r.work=? AND (? IS NULL OR r.id=?) AND CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.operationId')=? AND
            json_extract(r.data,'$.kind')='merge-http' AND json_extract(r.data,'$.phase')='prepare' END
        ORDER BY r.rowid DESC LIMIT 1`, work, runId, runId, operationId);
    if (run?.settled && run.refusal === 'true') return { runId: run.id as string };
}

export function mergePreparationReceipt(store: Store, operationId: string, receiptId?: string): HandoffReceipt | undefined {
    return store.one(`SELECT id,CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data FROM effect_receipts
        WHERE operation=? AND kind='merge-native-preparation' AND (? IS NULL OR id=?) ORDER BY rowid DESC LIMIT 1`,
        operationId, receiptId ?? null, receiptId ?? null);
}

export function mergeCorrespondenceReceipt(store: Store, operationId: string, receiptId?: string): HandoffReceipt | undefined {
    return store.one(`SELECT id,CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data FROM effect_receipts
        WHERE operation=? AND kind='merge-correspondence' AND (? IS NULL OR id=?) ORDER BY rowid DESC LIMIT 1`,
        operationId, receiptId ?? null, receiptId ?? null);
}

export function handoffReceiptRun(store: Store, operationId: string, receipt?: HandoffReceipt) {
    if (typeof receipt?.data !== 'string')
        return;
    try {
        const runId = JSON.parse(receipt.data)?.runId;
        if (typeof runId === 'string' && runId && runId.length <= 128)
            return store.one(`SELECT r.id,r.phase,r.reservation,CASE WHEN length(CAST(r.data AS BLOB))<=65536 THEN r.data END AS data
                FROM runs r JOIN effect_operations o ON o.id=? AND o.work=r.work WHERE r.id=?`, operationId, runId);
    } catch {
        return;
    }
}

function settledReceipt(store: Store, operationId: string, receipt: HandoffReceipt, action: 'prepare' | 'reconcile') {
    const run = handoffReceiptRun(store, operationId, receipt);
    if (typeof receipt.data !== 'string' || typeof run?.data !== 'string' || run.reservation !== 'consumed')
        return false;
    const facts = JSON.parse(run.data);
    return facts?.kind === 'merge-http' && facts.operationId === operationId && facts.phase === action &&
        facts.handoffEvidence?.id === receipt.id && facts.handoffEvidence?.hash === hash(receipt.data) &&
        (run.phase === 'SETTLED' && facts.cleanup === 'in-process-http-settled' ||
            run.phase === 'INTERRUPTED' && facts.cleanup === 'owner-dead-http-producer');
}

/** The retained handoff is a read outcome, even while it awaits a GitHub merge. */
function readOwnerHandoff(store: Store, operationId: string, data: Record<string, any>, receiptId?: string): MergeView['ownerHandoff'] {
    if (data.kind !== 'github-merge' || data.handoffMode !== ownerHandoffMode || data.dispatchRun != null || data.transportOutcome != null)
        return;
    try {
        const receipt = mergePreparationReceipt(store, operationId, receiptId);
        if (typeof receipt?.data !== 'string')
            return;
        const prepared = JSON.parse(receipt.data), subject = prepared?.subject;
        if (prepared?.handoffMode !== ownerHandoffMode || typeof prepared.fingerprint !== 'string' ||
            !/^[a-f0-9]{64}$/u.test(prepared.fingerprint) ||
            !subject || subject.expectedHead !== data.headCommit ||
            ![subject.target?.owner, subject.target?.repository].every(value =>
                typeof value === 'string' && /^[a-z0-9][a-z0-9_.-]{0,199}$/iu.test(value)) ||
            !Number.isSafeInteger(subject.pullNumber) || subject.pullNumber < 1 ||
            ![subject.expectedBase, subject.expectedHead, subject.expectedTree].every(sha => typeof sha === 'string' && /^[a-f0-9]{40}$/u.test(sha)) ||
            typeof subject.baseRef !== 'string' || typeof subject.headRef !== 'string' ||
            !settledReceipt(store, operationId, receipt, 'prepare') ||
            store.one("SELECT id FROM effect_receipts WHERE operation=? AND kind='merge-send' LIMIT 1", operationId))
            return;
        if (prepared.precedingHandoffId !== data.precedingHandoffId)
            return;
        if (data.precedingHandoffId !== undefined) {
            const previous = store.one(`SELECT CASE WHEN length(CAST(data AS BLOB))<=1048576 AND json_valid(data)
                THEN json_extract(data,'$.headCommit') END AS head FROM effect_operations WHERE id=?`, data.precedingHandoffId);
            if (!previous?.head || prepared.previousHead !== previous.head)
                return;
        }
        if (receiptId ? !isDeepStrictEqual({ ...subject, expectedBase: data.subject?.expectedBase }, data.subject)
            : prepared.fingerprint !== data.nativeFingerprint || !isDeepStrictEqual(subject, data.subject))
            return;
        return {
            url: 'https://github.com/' + encodeURIComponent(subject.target.owner) + '/' + encodeURIComponent(subject.target.repository) + '/pull/' + subject.pullNumber,
            baseRef: subject.baseRef, baseCommit: subject.expectedBase, headRef: subject.headRef,
            headCommit: subject.expectedHead, tree: subject.expectedTree,
        };
    } catch {
        return;
    }
}

/** Trace confirmed source publications on a single receiver and original grant. */
export function continuesSourcePublication(store: Store, work: string, mergeTarget: string, previousId: string, currentId: string): boolean {
    if (typeof previousId !== 'string' || typeof currentId !== 'string' || previousId === currentId)
        return false;
    const previous = store.one(`SELECT target,grant_id FROM effect_operations WHERE id=? AND work=? AND phase='CONFIRMED'
        AND CASE WHEN length(CAST(data AS BLOB))<=1048576 AND json_valid(data)
            THEN json_extract(data,'$.kind')='github-existing-ref' ELSE 0 END`, previousId, work);
    if (!previous)
        return false;
    const visited = new Set<string>();
    let id = currentId;
    while (visited.size < 100 && !visited.has(id)) {
        if (id === previousId)
            return true;
        visited.add(id);
        const row = store.one(`SELECT CASE WHEN length(CAST(data AS BLOB))<=1048576 AND json_valid(data) THEN
            CASE WHEN json_extract(data,'$.kind')='github-existing-ref' AND json_extract(data,'$.sourceMergeTarget.id')=?
                THEN json_extract(data,'$.previousOperationId') END END AS predecessor
            FROM effect_operations WHERE id=? AND work=? AND target=? AND grant_id=? AND phase='CONFIRMED'`,
            mergeTarget, id, work, previous.target, previous.grant_id);
        if (typeof row?.predecessor !== 'string' || !row.predecessor)
            return false;
        id = row.predecessor;
    }
    return false;
}

function handoffSuccessors(store: Store, op: { id: string; work: string; target: string; grant_id: string }) {
    return store.all(`SELECT id,work,target,grant_id,phase,CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data
        FROM effect_operations WHERE work=? AND target=? AND grant_id=?
        AND CASE WHEN length(CAST(data AS BLOB))<=1048576 AND json_valid(data)
            THEN json_extract(data,'$.precedingHandoffId')=? ELSE 0 END LIMIT 2`,
        op.work, op.target, op.grant_id, op.id);
}

export function retainedHandoffSuccessor(store: Store, op: { id: string; work: string; target: string; grant_id: string }): string | undefined {
    return handoffSuccessors(store, op)[0]?.id;
}

/** Retire only the exact read-only predecessor within a reviewed PR lineage. */
export function precedesOwnerHandoff(store: Store, previous: any, current: any): boolean {
    if (previous.id === current.id || previous.work !== current.work || previous.target !== current.target ||
        previous.grant_id !== current.grant_id || !['RESERVED', 'REFUSED'].includes(previous.phase))
        return false;
    const old = JSON.parse(previous.data), next = JSON.parse(current.data);
    if (old.kind !== 'github-merge' || next.kind !== old.kind || next.precedingHandoffId !== previous.id ||
        old.headCommit === next.headCommit ||
        old.dispatchRun != null || old.transportOutcome != null || old.mergedCommit != null || old.correspondence != null ||
        store.one(`SELECT id FROM effect_receipts WHERE operation=? AND kind IN ('merge-send','merge-correspondence','merge-candidate-observation') LIMIT 1`,
            previous.id))
        return false;
    return continuesSourcePublication(store, current.work, current.target, old.branchOperationId, next.branchOperationId);
}

/** Only a proved successor retires an unsent predecessor as a lifecycle hold. */
export function hasSettledOwnerHandoffSuccessor(store: Store,
    op: { id: string; work: string; target: string; grant_id: string; phase: string; data: string }): boolean {
    const visited = new Set<string>([op.id]);
    let previous = op;
    while (visited.size < 100) {
        const [current, ambiguous] = handoffSuccessors(store, previous);
        if (!current || ambiguous || visited.has(current.id) || !precedesOwnerHandoff(store, previous, current))
            return false;
        const data = JSON.parse(current.data);
        if (current.phase === 'CONFIRMED')
            return !!readConfirmedOwnerHandoff(store, current.id, data);
        if (current.phase === 'RESERVED' && readPendingOwnerHandoff(store, current.id, data))
            return true;
        if (!['RESERVED', 'REFUSED'].includes(current.phase))
            return false;
        visited.add(current.id);
        previous = current;
    }
    return false;
}

export function readPendingOwnerHandoff(store: Store, operationId: string, data: Record<string, any>): MergeView['ownerHandoff'] {
    if (data.mergedCommit != null || data.correspondence != null)
        return;
    const handoff = readOwnerHandoff(store, operationId, data);
    if (handoff && !store.one("SELECT id FROM effect_receipts WHERE operation=? AND kind IN ('merge-candidate-observation','merge-correspondence') LIMIT 1",
        operationId))
        return handoff;
}

/** Bind an immutable alias result to the preparation that actually produced it. */
export function matchesPublishedOwnerHandoff(store: Store, operationId: string, data: Record<string, any>,
    published: HandoffPublication): boolean {
    if (published?.operationId !== operationId || published.transportOutcome !== null || !Array.isArray(published.receiptIds))
        return false;
    const receiptId = published.receiptIds.at(-1);
    if (typeof receiptId !== 'string' || !receiptId || receiptId.length > 128)
        return false;
    if (published.phase === 'CONFIRMED') {
        const handoff = readConfirmedOwnerHandoff(store, operationId, data, receiptId);
        return published.mergedCommit === data.mergedCommit && published.observedOutcome === 'merged-candidate-matches' &&
            !!handoff && isDeepStrictEqual(handoff, published.ownerHandoff);
    }
    const handoff = readOwnerHandoff(store, operationId, data, receiptId);
    return published.phase === 'RESERVED' && published.mergedCommit === null &&
        published.observedOutcome === 'not-observed' && !!handoff && isDeepStrictEqual(handoff, published.ownerHandoff);
}

export function readConfirmedOwnerHandoff(store: Store, operationId: string, data: Record<string, any>, receiptId?: string): MergeView['ownerHandoff'] {
    const handoff = readOwnerHandoff(store, operationId, data);
    if (!handoff)
        return;
    try {
        const receipt = mergeCorrespondenceReceipt(store, operationId, receiptId);
        if (typeof receipt?.data !== 'string')
            return;
        const observed = JSON.parse(receipt.data);
        if (observed?.kind === 'merged-candidate-correspondence' &&
            observed.sendCausality === 'not-established-by-resource-observation' &&
            typeof data.mergedCommit === 'string' && /^[a-f0-9]{40}$/u.test(data.mergedCommit) &&
            observed.mergedCommit === data.mergedCommit && observed.tree === handoff.tree &&
            isDeepStrictEqual(observed.parents, [handoff.baseCommit, handoff.headCommit]) &&
            (receiptId !== undefined || isDeepStrictEqual(observed, data.correspondence)) &&
            settledReceipt(store, operationId, receipt, 'reconcile'))
            return handoff;
    } catch {
        return;
    }
}
