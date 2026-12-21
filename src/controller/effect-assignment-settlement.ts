import { matchesPublishedOwnerHandoff, readConfirmedOwnerHandoff, readPendingOwnerHandoff, readSourceAdvanceRefusal, type HandoffPublication } from './merge-handoff.js';
import type { Store } from './store.js';
import type { Interactions } from './interaction.js';
import { inspectEffectAssignmentObligations, matchesEffectAssignmentProfile } from './effect-assignment-provenance.js';
import { publishConversationResult, inspectConversationResult } from './conversation-results.js';
import { hasConsumedMergeDiagnostic, readMergeWaitDiagnostic } from './merge-wait.js';
import { sameNativeIdentity } from './native-identity.js';
/** Recover an already retained outcome, without dispatch or renewed authority.
 * Own the synchronous publication/alias/wait transaction. Provenance inspection
 * remains separate from this result publication and dependency transition.
 * Contradictory sibling aliases on the same subject conservatively retain the hold.
 */
export function settleRecoveredEffectAssignment(store: Store, interactions: Pick<Interactions, 'resultsCommitted'>, operationId: string, result: {
    operationId: string;
    workId: string;
    phase: string;
} & HandoffPublication): boolean {
    const target = store.tx<string | undefined>(() => {
        const op = store.one('SELECT * FROM effect_operations WHERE id=?', operationId);
        if (!op) return;
        const metadata = JSON.parse(op.data), assignment = store.one('SELECT * FROM conversation_assignments WHERE id=?', metadata.assignmentId ?? null);
        if (!assignment) return;
        const data = JSON.parse(assignment.data);
        if (data.effectOperationId !== op.id || !matchesEffectAssignmentProfile(data.operation, metadata.kind) ||
            result.phase === 'CONFIRMED' && op.phase !== 'CONFIRMED') return;
        const handoff = data.operation === 'effect-merge' && Object.hasOwn(metadata, 'handoffMode');
        const diagnostic = data.operation === 'effect-merge' && result.phase === 'REFUSED' && result.sourceAdvanceRequired &&
            result.sourceAdvanceRequired.runId === readSourceAdvanceRefusal(store, { ...op, data: metadata })?.runId;
        const retry = assignment.state === 'UNAVAILABLE';
        if (retry ? !handoff && !diagnostic : !['QUEUED', 'RUNNING'].includes(assignment.state)) return;
        const work = store.one('SELECT state FROM works WHERE id=?', op.work);
        if (!work || ['CANCELLED', 'UNKNOWN'].includes(work.state)) return;
        let correspondence;
        try { correspondence = inspectEffectAssignmentObligations(store, new Set([op.work])).find(alias => alias.assignmentId === assignment.id); }
        catch { return; }
        if (!correspondence || retry && correspondence.resource !== 'IDLE' || assignment.work !== op.work || assignment.target !== metadata.conversationId ||
            result.operationId !== op.id || result.workId !== op.work) return;
        if (retry) {
            const view = store.one('SELECT resource FROM conversation_state WHERE conversation=?', assignment.target);
            const [wait, extra] = store.all('SELECT * FROM conversation_dependencies WHERE assignment=? LIMIT 2', assignment.id);
            if (view?.resource !== 'IDLE' || !wait || extra ||
                (wait.state !== 'PENDING' && (diagnostic || wait.state !== 'RESOLVED' || !hasConsumedMergeDiagnostic(store, wait, data.resultId)))) return;
            if (diagnostic && data.result?.sourceAdvanceRequired) {
                if (data.result.sourceAdvanceRequired.runId === result.sourceAdvanceRequired?.runId) return;
                // Once queued, the original diagnostic owns the continuation input.
                const coordinator = store.one('SELECT resource,data FROM conversation_state WHERE conversation=?', wait.waiting);
                if (coordinator?.resource !== 'WAITING') return;
                const state = JSON.parse(coordinator.data);
                if (state.continuationAuthorized !== true || !Array.isArray(state.waitHandles) || !state.waitHandles.includes(assignment.id) ||
                    !sameNativeIdentity(state.sourceIdentity, JSON.parse(wait.data).source)) return;
            }
        }
        if (handoff && !diagnostic && (op.phase !== result.phase ||
            !(op.phase === 'CONFIRMED'
                ? readConfirmedOwnerHandoff(store, op.id, metadata)
                : op.phase === 'RESERVED' && readPendingOwnerHandoff(store, op.id, metadata)) ||
            !matchesPublishedOwnerHandoff(store, op.id, metadata, result))) return;
        const resultId = publishConversationResult(store, assignment.target, assignment.id, result);
        const publication = inspectConversationResult(store, resultId), accepted = publication.result as typeof result;
        if (publication.assignmentId !== assignment.id || publication.conversationId !== assignment.target || publication.workId !== assignment.work ||
            accepted.operationId !== op.id || accepted.workId !== assignment.work)
            throw Error('Recovered effect result correspondence changed');
        const complete = !diagnostic && (handoff ? matchesPublishedOwnerHandoff(store, op.id, metadata, accepted) :
            op.phase === 'CONFIRMED' && accepted.phase === 'CONFIRMED');
        const { error: _error, launchResultUnavailable: _launch, resultPublicationError: _publication, ...binding } = data;
        store.run('UPDATE conversation_assignments SET state=?,data=? WHERE id=?', complete ? 'COMPLETE' : 'UNAVAILABLE',
            JSON.stringify({ ...(retry ? binding : data), recovered: true, result: accepted, resultId }), assignment.id);
        store.run('UPDATE conversation_state SET resource=? WHERE conversation=?',
            ['UNKNOWN', 'INVOKING'].includes(op.phase) || accepted.phase === 'UNKNOWN' ? 'UNKNOWN' : 'IDLE', assignment.target);
        if (diagnostic && !readMergeWaitDiagnostic(store, data.source, assignment.id, resultId))
            throw Error('Recovered merge diagnostic correspondence changed');
        if (complete)
            store.run("UPDATE conversation_dependencies SET state='RESOLVED' WHERE assignment=? AND state='PENDING'", assignment.id);
        return assignment.target;
    });
    if (!target) return false;
    interactions.resultsCommitted(target);
    return true;
}
