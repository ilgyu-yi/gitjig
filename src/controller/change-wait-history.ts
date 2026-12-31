import { originalGovernedAssignment, readReentryDelivery } from './assignment-recovery-history.js';
import { currentAssignmentResultId } from './assignment-result-attempt.js';
import { hash } from './change-files.js';
import type { PublicationReader } from './assignment-publication.js';
import { matchesPublishedOwnerHandoff } from './merge-handoff.js';
import { confirmedHandoffHistory } from './merge-owner-history.js';
import { sameNativeIdentity } from './native-identity.js';
import { settledMergeHttpRunSql } from './run-census.js';
import { boundedSqlText } from './sql-bounds.js';
import type { Store } from './store.js';
import { latestWaitResult } from './wait-input.js';

function unavailable(): never {
    throw Error('Previous confirmed handoff for this original change diagnostic unavailable');
}

/** Only a later, explicitly reentered change may report failure across a
 * completed publication. Its diagnostic grants no retry or landing credit. */
export function priorChangeHandoff(store: Store, reader: PublicationReader, assignmentId: string, workId: string) {
    const operations = store.all(`SELECT id,work,target,grant_id,phase,${boundedSqlText('data', 1048576)} AS data
        FROM effect_operations WHERE work=? ORDER BY rowid LIMIT 3`, workId);
    if (!operations.length) return;
    const [branch, merge] = operations;
    if (operations.length !== 2 || !branch?.data || !merge?.data || branch.phase !== 'CONFIRMED' || merge.phase !== 'CONFIRMED') unavailable();
    const saved = originalGovernedAssignment(store, assignmentId), { work, assignment, data } = saved;
    const { identity: actor, delegation } = reader;
    if (assignment.source_conversation !== actor.conversationId || assignment.state !== 'UNAVAILABLE' || work.id !== workId ||
        data.operation !== 'change' || !Number.isSafeInteger(data.result?.epoch) || !currentAssignmentResultId(data) ||
        delegation?.rootWorkId !== actor.workId || data.delegationRoot !== actor.workId || !delegation.projectIds.includes(work.project)) unavailable();
    const delivery = readReentryDelivery(store, saved, reader);
    if (delivery.inputId !== data.publishedForInputId || delivery.input.state !== 'CONSUMED' ||
        JSON.parse(delivery.input.data).governedWork !== workId) unavailable();
    const published = JSON.parse(branch.data), confirmed = JSON.parse(merge.data);
    if (confirmed.branchOperationId !== branch.id || confirmed.evidence?.workId !== workId ||
        confirmed.epoch !== confirmed.evidence.epoch || confirmed.generation !== confirmed.evidence.generation ||
        !(confirmed.epoch < data.result.epoch && confirmed.generation < work.generation) ||
        hash(published.evidence) !== hash(confirmed.evidence)) unavailable();
    const history = confirmedHandoffHistory(store, merge, branch);
    if (!history) unavailable();
    const aliases = operations.map(op => {
        const facts = JSON.parse(op.data), pr = op.id === merge.id;
        const row = store.one(`SELECT ${boundedSqlText('data', 1048576)} AS data FROM conversation_assignments
            WHERE id=? AND work=? AND target=? AND source_conversation=? AND state='COMPLETE'`,
            facts.assignmentId, workId, facts.conversationId, actor.conversationId);
        const alias = JSON.parse(row.data), result = alias.result;
        const record = latestWaitResult(store, facts.conversationId, facts.assignmentId);
        if (facts.reviewedAssignmentId !== assignmentId || facts.ownerRoot?.workId !== actor.workId ||
            facts.ownerRoot.conversationId !== actor.conversationId || alias.delegationRoot !== actor.workId ||
            !sameNativeIdentity(alias.source, facts.origin?.identity) || alias.effectOperationId !== op.id ||
            alias.operation !== (pr ? 'effect-merge' : 'effect-prepare') || result.workId !== workId || result.targetId !== op.target ||
            result.operationId !== op.id || record?.work !== workId || record.id !== currentAssignmentResultId(alias) ||
            hash(JSON.parse(record.data).result) !== hash(result) || (pr ? !matchesPublishedOwnerHandoff(store, op.id, facts, result) :
                result.phase !== 'CONFIRMED' || result.integrationCommit !== published.integrationCommit ||
                result.candidateVersion !== published.evidence.versions.candidate)) unavailable();
        return hash([row, record]);
    });
    const reads = store.all(`SELECT r.id,r.epoch,r.generation,r.phase,r.reservation,r.data FROM runs r WHERE r.work=?
        AND (${settledMergeHttpRunSql('r')}) AND json_extract(r.data,'$.operationId')=?
        AND ((json_extract(r.data,'$.phase')='prepare' AND r.epoch=? AND r.generation=?) OR
            (json_extract(r.data,'$.phase')='reconcile' AND r.epoch BETWEEN ? AND ? AND r.generation BETWEEN ? AND ?))
        ORDER BY r.rowid LIMIT 1025`,
        workId, merge.id, confirmed.epoch, confirmed.generation, confirmed.epoch, work.epoch, confirmed.generation, work.generation);
    if (reads.length < 2 || reads.length > 1024) unavailable();
    return {
        digest: hash([assignment, saved.proof, delivery, history, merge, aliases, reads]),
        readRuns: new Set(reads.map(run => run.id))
    };
}
