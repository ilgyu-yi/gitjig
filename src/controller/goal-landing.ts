import { assertSourceFitTuples } from '../workflow/role-input.js';
import type { ChangeCore } from './change-core.js';
import { hash } from './change-files.js';
import type { CurrentEvidence } from './effect-types.js';
import { goalReentry } from './goal-reentry.js';
import type { Interactions } from './interaction.js';
import { confirmedHandoffHistory } from './merge-owner-history.js';
import { boundedSqlText } from './sql-bounds.js';
import type { Store } from './store.js';

type Verify = ChangeCore['retainedVerificationJudgment'];
type RecordRow = { id: string; work: string; data: string };
type Task = RecordRow & { state: string };
type Operation = RecordRow & { phase: string; target: string; grant_id: string };

/** A pending finding may have required several adjudications on one candidate.
 * The digest includes the selected launch ID, decisions and original witnesses. */
function originalJudge(store: Store, verify: Verify, old: CurrentEvidence) {
    const candidates = store.all(`SELECT l.id FROM role_launches l JOIN runs r ON r.id=l.run
        WHERE l.work=? AND l.epoch=? AND r.generation=? AND l.role='adjudicator' AND l.status='COMPLETE'
        AND json_extract(l.data,'$.stage')='review-adjudication' AND json_extract(l.data,'$.inputVersions.candidate')=?
        ORDER BY l.rowid DESC`, old.workId, old.epoch, old.generation, old.versions.candidate);
    for (const { id } of candidates) {
        try {
            if (verify(old.workId, id)?.digest === old.verificationStrategyDigest) return id as string;
        } catch {
            // Earlier unsuccessful adjudications need not qualify.
        }
    }
}

function inheritedDirections(store: Store, op: Operation, assignmentId: string, parent: string, inputs: any[]) {
    const receipts = store.all(`SELECT ${boundedSqlText('data', 65536)} AS data FROM effect_receipts
        WHERE operation=? AND kind='inherited-owner-source' ORDER BY rowid LIMIT ?`, op.id, inputs.length + 1);
    if (receipts.length !== inputs.length) return false;
    return inputs.every((input, i) => {
        if (input.sourceOrigin !== 'owner-conversation-input' || input.data.inherited !== true ||
            input.data.affectedAssignmentId !== assignmentId || input.data.affectedWorkId !== op.work) return false;
        const row = store.one(`SELECT json_extract(data,'$.parentRevision') AS revision FROM conversation_inputs
            WHERE work=? AND id=? AND mode='inherited-owner-source' AND state='DISPATCHED_WORKFLOW'
            AND json_extract(data,'$.effectOperationId')=? AND json_extract(data,'$.parentConversation')=?`,
            op.work, input.input_id, op.id, parent);
        return !!row && receipts[i].data === JSON.stringify({
            sourceId: input.source, parentConversation: parent, parentRevision: row.revision,
            childInputId: input.input_id, subjectWorkId: op.work
        });
    });
}

/** Establish both adjudications independently. The proof is read only and
 * specific to Goal completion. It cannot authorize a new publication. */
function recheck(store: Store, interactions: Interactions, verify: Verify, goal: string, links: Task[], operations: Operation[], op: Operation) {
    const merge = JSON.parse(op.data), old = merge.evidence as CurrentEvidence, work = op.work;
    if (merge.kind !== 'github-merge' || !old?.verificationStrategyDigest || old.workId !== work ||
        old.epoch !== merge.epoch || old.generation !== merge.generation) return;
    const change = links.find(link => link.id === merge.reviewedAssignmentId && link.work === work && link.state === 'COMPLETE');
    if (!change) return;
    const task = JSON.parse(change.data);
    if (task.operation !== 'change' || !task.reentries?.length || task.result.epoch <= old.epoch ||
        task.result.baseVersion !== old.versions.base || task.result.candidateVersion !== old.versions.candidate ||
        task.result.planVersion !== old.versions.plan || task.result.verificationVersion !== old.versions.verification) return;
    const branch = operations.find(row => row.id === merge.branchOperationId && row.work === work && row.phase === 'CONFIRMED');
    if (!branch) return;
    const published = JSON.parse(branch.data);
    if (published.reviewedAssignmentId !== change.id || hash(published.evidence) !== hash(old)) return;
    const publication = confirmedHandoffHistory(store, op, branch);
    if (!publication) return;
    const reentry = goalReentry(store, goal, change.id);
    const current = store.one(`SELECT w.epoch,w.generation,json_extract(c.data,'$.verificationJudge') AS judge
        FROM works w JOIN change_state c ON c.work=w.id AND c.epoch=w.epoch
        WHERE w.id=? AND c.phase='REVIEW_READY'`, work);
    if (!current?.judge || current.epoch !== task.result.epoch || current.generation <= old.generation) return;
    const prior = originalJudge(store, verify, old);
    if (!prior) return;
    const next = verify(work, current.judge);
    if (next?.references?.stage !== 'review-adjudication' || next.epoch !== current.epoch ||
        next.generation !== current.generation || !next.decisions) return;
    const sources = interactions.impacts(work, true), count = next.references.inputs.length;
    if (count < 2 || count > sources.length || next.decisions.length !== count ||
        next.sourceInputHash !== hash(sources.map(input => [input.input_id, input.revision, input.source]))) return;
    const inputs = sources.slice(-count), chain = sources.map(({ sourceOrigin, ...row }) => row);
    if (hash(chain.slice(0, -count)) !== old.sourceChainDigest) return;
    assertSourceFitTuples(inputs.map(row => ({ inputId: row.input_id, directionRevision: row.revision })), next.references.inputs);
    const last = inputs.at(-1);
    if (last.sourceOrigin !== 'agent-governed-reentry' || last.input_id !== reentry.inputId || last.source !== reentry.sourceId ||
        !inheritedDirections(store, op, change.id, reentry.actor.conversationId, inputs.slice(0, -1))) return;
    const decisions = new Map(next.decisions.map(item => [item.inputId, item]));
    for (const input of inputs) {
        const answer = decisions.get(input.input_id);
        if (input.data.effectHold !== false || answer?.impact !== 'explanation' || answer.directionRevision !== input.revision ||
            hash(input.data.decision) !== hash({ ...answer, launch: current.judge })) return;
    }

    // Only the adjudication, source addition and their work counters can differ.
    const checks = store.all('SELECT id,status,data FROM check_runs WHERE work=? AND candidate=? AND verification=?',
        work, old.versions.candidate, old.versions.verification);
    const { fingerprint, ...original } = old;
    if (hash({ ...original, checks }) !== fingerprint) return;
    const expected = {
        ...original, epoch: current.epoch, generation: current.generation,
        sourceChainDigest: hash(chain), verificationStrategyDigest: next.digest
    };
    return {
        operationId: op.id, workId: work, assignmentId: change.id, publication, reentry, explanations: next.decisions,
        originalAdjudication: prior, currentAdjudication: current.judge,
        originalEvidenceHash: hash(old), currentEvidenceHash: hash({ ...expected, fingerprint: hash({ ...expected, checks }) })
    };
}

export function landingRechecks(store: Store, interactions: Interactions, verify: Verify | undefined, goal: string,
    links: Task[], operations: Operation[]) {
    if (!verify) return;
    const proofs = [];
    for (const op of operations) {
        if (op?.phase !== 'CONFIRMED') continue;
        try {
            const proof = recheck(store, interactions, verify, goal, links, operations, op);
            if (proof) proofs.push(proof);
        } catch {
            // An unavailable history cannot confer landing credit.
        }
    }
    return proofs.length ? proofs : undefined;
}
