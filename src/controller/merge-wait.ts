import { readWaitInput } from './wait-input.js';
import { hash } from './change-files.js';
import { inspectEffectAssignmentObligations } from './effect-assignment-provenance.js';
import { readSourceAdvanceRefusal, sourceAdvanceRun } from './merge-handoff.js';
import { sameNativeIdentity } from './native-identity.js';
import type { NativeIdentity } from './interaction-types.js';
import type { Store } from './store.js';

/** A settled, unsent source refusal can inform the original WAIT without completing its assignment. */
export function readMergeWaitDiagnostic(s: Store, actor: NativeIdentity, assignmentId: string, resultId: string, retained = false,
    recoveredOwner?: { epoch: number; generation: number }) {
    try {
        const assignment = s.one(`SELECT id,work,target,source_conversation,state,
            CASE WHEN length(CAST(data AS BLOB))<=65536 THEN data END AS data FROM conversation_assignments WHERE id=?`, assignmentId);
        if (!assignment?.data || assignment.source_conversation !== actor.conversationId ||
            (assignment.state !== 'UNAVAILABLE' && !(retained && assignment.state === 'COMPLETE'))) return;
        const task = JSON.parse(assignment.data);
        if (task.operation !== 'effect-merge' || !sameNativeIdentity(task.source, actor)) return;
        const original = s.one(`SELECT conversation,work,CASE WHEN length(CAST(data AS BLOB))<=131072 THEN data END AS data
            FROM conversation_results WHERE id=?`, resultId);
        if (original?.conversation !== assignment.target || original.work !== assignment.work || !original.data) return;
        const publication = JSON.parse(original.data), raw = publication.result, runId = raw?.sourceAdvanceRequired?.runId;
        if (raw?.phase !== 'REFUSED' || raw.transportOutcome !== null || raw.workId !== assignment.work || raw.operationId !== task.effectOperationId ||
            typeof runId !== 'string' || !runId || (!retained && (task.resultId !== resultId || hash(task.result) !== publication.publicationHash)) ||
            resultId !== 'result-' + hash([assignment.target, ['structured', assignment.id, raw]])) return;
        const op = s.one(`SELECT id,work,grant_id,phase,CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data
            FROM effect_operations WHERE id=? AND work=?`, task.effectOperationId, assignment.work);
        if (!op?.data) return;
        const metadata = JSON.parse(op.data), grant = s.one('SELECT root FROM effect_delegations WHERE id=?', op.grant_id);
        if (metadata.assignmentId !== assignment.id || metadata.conversationId !== assignment.target ||
            metadata.reviewedAssignmentId !== task.reviewedAssignmentId || grant?.root !== task.delegationRoot ||
            !sameNativeIdentity(metadata.origin?.identity, actor) || ['UNKNOWN', 'INVOKING'].includes(op.phase)) return;
        const proof = retained ? sourceAdvanceRun(s, op.work, op.id, runId) : readSourceAdvanceRefusal(s, { ...op, data: metadata });
        if (proof?.runId !== runId || (!retained &&
            !inspectEffectAssignmentObligations(s, new Set([assignment.work])).some(alias => alias.assignmentId === assignment.id && alias.resource === 'IDLE')))
            return;
        const [wait, extra] = s.all('SELECT * FROM conversation_dependencies WHERE assignment=? LIMIT 2', assignment.id);
        if (!wait || extra || (wait.state !== 'PENDING' && !(retained && wait.state === 'RESOLVED')) ||
            wait.waiting !== actor.conversationId || wait.target !== assignment.target || !sameNativeIdentity(JSON.parse(wait.data).source, actor)) return;
        const owner = s.one('SELECT data,state,epoch,generation FROM works WHERE id=?', actor.workId),
            work = s.one('SELECT project,state FROM works WHERE id=?', assignment.work);
        const target = s.one('SELECT work,resource,archived FROM conversation_state WHERE conversation=?', assignment.target);
        const ownerData = owner && JSON.parse(owner.data), delegation = ownerData?.delegation;
        const blocked = ['CANCELLED', 'INTERRUPTED', 'QUARANTINED', 'UNKNOWN'];
        const interrupted = retained && owner?.state === 'INTERRUPTED' && recoveredOwner?.epoch === owner.epoch &&
            recoveredOwner?.generation === owner.generation;
        if (!work || !owner || blocked.includes(work.state) || blocked.includes(owner.state) && !interrupted || target?.archived ||
            target?.work !== assignment.work || target.resource !== 'IDLE' || ownerData?.conversation !== actor.conversationId ||
            delegation?.rootWorkId !== task.delegationRoot || !delegation.projectIds?.includes(work.project)) return;
        if (publication.assignmentId !== assignment.id || publication.projectId !== work.project || publication.publicationHash !== hash(raw) ||
            !Array.isArray(publication.audience) || !publication.audience.some((a: any) => a.conversationId === actor.conversationId &&
                a.rootWorkId === task.delegationRoot && a.projectId === work.project)) return;
        return {
            assignmentId, resultId, conversationId: assignment.target as string, workId: assignment.work as string,
            outcome: 'UNAVAILABLE' as const, dependencyId: wait.id as string
        };
    } catch {
        return;
    }
}

function mergeDiagnosticInput(s: Store, actor: NativeIdentity, assignmentId: string, resultId: string, inputId: string) {
    const diagnostic = readMergeWaitDiagnostic(s, actor, assignmentId, resultId, true);
    if (!diagnostic) return;
    const input = readWaitInput(s, actor, inputId);
    if (!input?.entries.some(entry =>
        entry?.assignmentId === assignmentId && entry.resultId === resultId && entry.conversationId === diagnostic.conversationId &&
        entry.workId === diagnostic.workId && entry.outcome === diagnostic.outcome)) return;
    return input;
}

function cancelledWithOriginalGoal(s: Store, input: { data: string | null }, actor: NativeIdentity) {
    const inputData = input.data && JSON.parse(input.data), goalId = inputData?.cancelledGoal;
    if (typeof goalId !== 'string' || Object.hasOwn(inputData, 'cancelledMergeDependency')) return false;
    const author = s.one(`SELECT a.data FROM goal_attempts a JOIN goals g ON g.id=a.goal
        WHERE g.id=? AND g.conversation=? AND g.state='CANCELLED' AND a.conversation=g.conversation AND a.run=? AND a.kind='author'
        AND EXISTS (SELECT 1 FROM goal_events e WHERE e.goal=g.id AND e.kind='owner-stop' AND CASE WHEN json_valid(e.data) THEN
            json_type(e.data,'$.cancel')='true' AND json_extract(e.data,'$.uid')=? END)`,
        goalId, actor.conversationId, actor.runId, process.getuid?.() ?? -1);
    return !!author && sameNativeIdentity(JSON.parse(author.data).identity, actor);
}

export function hasConsumedMergeDiagnostic(s: Store, dependency: { data: string; assignment: string; waiting: string }, resultId: string): boolean {
    try {
        const { source: actor, mergeDiagnostic: marker } = JSON.parse(dependency.data);
        if (!marker || marker.resultId !== resultId || typeof marker.inputId !== 'string' || typeof marker.runId !== 'string' ||
            actor?.conversationId !== dependency.waiting) return false;
        const input = mergeDiagnosticInput(s, actor, dependency.assignment, resultId, marker.inputId);
        return input?.state === 'CONSUMED' && !!s.one(`SELECT r.id FROM runs r WHERE r.id=? AND r.work=?
            AND CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.kind')='ordinary-conversation' AND
                json_extract(r.data,'$.conversation')=? AND json_extract(r.data,'$.initialInputId')=? END
            AND EXISTS (SELECT 1 FROM observations o WHERE o.run=r.id AND CASE WHEN json_valid(o.data) THEN
                json_extract(o.data,'$.type')='native-user-boundary' AND json_extract(o.data,'$.initialInputId')=? END)`,
            marker.runId, actor.workId, actor.conversationId, input.id, input.id);
    } catch { return false; }
}

/** The coordinator's exact diagnostic continuation carries no new owner direction for this original merge. */
export function mergeDiagnosticContinuation(s: Store, actor: NativeIdentity, assignmentId: string, currentDirection: number) {
    try {
        if (currentDirection !== actor.directionRevision + 1) return;
        const state = s.one('SELECT data,direction,work FROM conversation_state WHERE conversation=?', actor.conversationId);
        const receipt = state && JSON.parse(state.data).explicitContinuation;
        if (state?.direction !== currentDirection || state.work !== actor.workId || receipt?.directionRevision !== currentDirection ||
            !sameNativeIdentity(receipt.sourceIdentity, actor) || !Array.isArray(receipt.mergeDiagnosticAssignments) ||
            !receipt.mergeDiagnosticAssignments.includes(assignmentId)) return;
        const index = receipt.waitHandles.indexOf(assignmentId);
        const input = mergeDiagnosticInput(s, actor, assignmentId, receipt.resultIds[index], receipt.inputId);
        if (!input || input.source !== receipt.sourceId || (!['QUEUED', 'INITIAL_RESERVED', 'CONSUMED'].includes(input.state) &&
            !(input.state === 'CANCELLED' && cancelledWithOriginalGoal(s, input, actor)))) return;
        const direction = s.one('SELECT source,data FROM conversation_directions WHERE conversation=? AND revision=?', actor.conversationId, currentDirection);
        if (direction?.source === input.source && JSON.parse(direction.data).inputId === input.id) return input.id as string;
    } catch { return; }
}
