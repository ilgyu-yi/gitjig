import type { Store } from './store.js';
import { matchesManualInput, manualStoppedBeforeDispatch } from './manual-input.js';
import { conversationLifecycle, lifecycleReasons, runResourceColumns, runResourcesSettled } from './completed-resources.js';
import { legacyInputHistory, retiredLegacyInputHistory } from './legacy-input-history.js';
import { queuedWaitContinuation } from './consumed-wait.js';
import { inspectReplaceableWait } from './conversation-progress.js';
import { interruptedCoordinatorStops } from './conversation-results.js';
import { availableWorkAllowance } from './work-recovery.js';
import { confirmedProtectionChange } from './protection.js';
import { inspectCapturedInputSource } from './input-context.js';
import { carriedOwnerDelivery, pendingChangeFeedback, prepareInputQueue } from './input-queue.js';
import { directOwnerBinding, isDirectChangeOwner, ownerDeliveryScope } from './owner-change-feedback.js';
import { changedReplyTarget, ownerChangeRoute } from './context-coordination.js';
import { originalWork, protectedProjectReturn, protectionReset } from './change-source-scope.js';
import { assignedChangeId, originalGovernedAssignment } from './assignment-recovery-history.js';
import { interruptedAssignmentReentry, requiresAssignmentRecovery } from './assignment-interruption.js';
import { jsonSha256 } from '../shared/digest.js';
import { isUuid, sameJson } from '../shared/values.js';
import { boundedSqlText } from './sql-bounds.js';

function recoveryExplanation(eligible: boolean, interrupted: boolean, undispatched: boolean, holds: string[], unfinishedGoalId?: string,
    delivery?: 'feedback' | 'separate'): string {
    if (delivery === 'feedback')
        return 'Withdraw only conversation delivery. The original change still requires independent assessment of this message.';
    if (delivery === 'separate')
        return 'This request belongs to the current scope. Withdrawal keeps its text separate from the earlier project.';
    if (unfinishedGoalId)
        return 'This request stays queued. Inspect the unfinished goal with /goal or gitjig goal inspect --goal ' + unfinishedGoalId;
    if (!eligible)
        return (undispatched ? 'Not dispatched to the model. Recovery is held by retained obligations.' : 'Delivery or producer state needs reconciliation.') +
            (holds.length ? ' Current holds: ' + holds.join('; ') + '.' : '') +
            ' This input cannot be safely retried or withdrawn here. Inspect /work and /error; do not submit a replacement.';
    if (interrupted)
        return 'The response was interrupted and the original input was requeued after cleanup. Retry can send it again with the retained history, original work and remaining allowance. Withdrawal keeps the earlier history and attempts and does not undo prior activity.';
    return 'Not dispatched to the model. Retry uses the original work and remaining allowance; withdrawal retains the original text and attempts.';
}
/** The assigning conversation can continue the same task. After cancellation
 * the only local action is an explicit withdrawal of undelivered dialogue. */
function feedbackDestination(store: Store, conversation: string, work: string | null) {
    const assignmentId = assignedChangeId(store, conversation, work);
    if (!assignmentId) return;
    try {
        const saved = originalGovernedAssignment(store, assignmentId, false);
        const coordinatorId = saved.assignment.source_conversation as string;
        if (saved.assignment.target !== conversation || saved.work.id !== work) return;
        if (saved.assignment.state === 'CANCELLED' && saved.work.state === 'CANCELLED') {
            if (!isUuid(saved.data.cancellationSource)) return;
            const source = store.one(`SELECT id,conversation,${boundedSqlText('origin', 65536)} AS origin,
                ${boundedSqlText('raw', 131072)} AS raw FROM sources WHERE id=?`, saved.data.cancellationSource);
            if (!source?.origin || source.conversation !== null || !source.raw?.trim()) return;
            const origin = JSON.parse(source.origin);
            if (origin.kind === 'owner-task-cancel'
                ? origin.uid !== process.getuid?.() || !isUuid(origin.event)
                : origin.kind !== 'agent-assignment-cancel' || origin.actor?.conversationId !== coordinatorId ||
                origin.actor?.workId !== saved.data.source.workId) return;
            return { assignmentId, cancellation: jsonSha256([saved.assignment, saved.proof, source]) };
        }
        if (!['COMPLETE', 'UNAVAILABLE'].includes(saved.assignment.state) ||
            !['ACTIVE', 'DELIVERED', 'INTERRUPTED'].includes(saved.work.state)) return;
        const attempt = saved.work.state === 'ACTIVE' && requiresAssignmentRecovery(saved.work.state, saved.data)
            ? originalGovernedAssignment(store, assignmentId).data : saved.data;
        if (requiresAssignmentRecovery(saved.work.state, attempt) &&
            !interruptedAssignmentReentry(store, assignmentId, saved.work.id, saved.assignment.state))
            return { assignmentId, ownerWorkId: saved.work.id as string };
        const visible = store.one(`SELECT 1 FROM conversation_state WHERE conversation=? AND work=? AND archived=0
            AND json_extract(data,'$.lifecycle.deleted') IS NOT 1`, coordinatorId, saved.data.source.workId);
        if (visible) return { assignmentId, coordinatorId };
    } catch {
        // Keep the original input inspectable even without a verified destination.
    }
}

function ownerFeedbackSource(store: Store, input: any, generation = input.generation) {
    try {
        const { row, value } = inspectCapturedInputSource(store, input.id);
        return value ? value.submissionGeneration === generation : row.source_raw === row.text;
    } catch { return false; }
}

/** Before interruption a live message can still be preparing or can have
 * reached the SDK queue. Only the latter needs its exact queue-clear receipt. */
function unsentCoordinatorInput(store: Store, input: any, data: any, direction: { source: string; data: string }[]) {
    if (direction.length !== 1 || direction[0]!.source !== input.source) return false;
    const binding = JSON.parse(direction[0]!.data);
    // Reserving a different input advances queued siblings. It never changes
    // the generation in which this message was submitted or originally routed.
    const submitted = binding.affectedGeneration;
    if (binding.inputId !== input.id || binding.affectedWorkId !== input.work || !Number.isSafeInteger(submitted) ||
        submitted < 0 || submitted > input.generation || !ownerFeedbackSource(store, input, submitted)) return false;
    if (input.mode === 'idle') return true;
    if (!isUuid(binding.affectedRunId)) return false;
    const producer = store.one(`SELECT CASE WHEN json_type(data,'$.routedInputs') IS NULL THEN '[]'
        WHEN json_type(data,'$.routedInputs')='array' THEN ${boundedSqlText("json_extract(data,'$.routedInputs')", 1048576)} END AS routes
        FROM runs WHERE id=? AND work=? AND phase='SETTLED' AND reservation='consumed'
        AND json_extract(data,'$.kind')='ordinary-conversation' AND json_extract(data,'$.conversation')=?
        AND json_extract(data,'$.outcome')='interrupted' AND json_extract(data,'$.cleanup') IN ('removed','unbound')`,
        binding.affectedRunId, input.work, input.conversation);
    if (!producer?.routes) return false;
    const routes = JSON.parse(producer.routes).filter((r: any) => r?.inputId === input.id || r?.sourceId === input.source);
    if (!Object.hasOwn(data, 'clearReceipt')) return routes.length === 0;
    const counts = input.mode === 'steer' ? { steering: 1, followUp: 0 } : { steering: 0, followUp: 1 };
    const [route] = routes;
    return sameJson(data.clearReceipt, counts) && routes.length === 1 && route.inputId === input.id &&
        route.sourceId === input.source && route.generation === submitted && sameJson(route.context, data.context);
}

/** A policy reset can interrupt the reviewed change before its first ordinary
 * reply. Its own blocked phase is not a producer. Require the live owner route. */
function protectedOwnerDelivery(store: Store, cid: string, project: string | null, work: string, reasons: string[]) {
    if (!project || !work || !reasons.every(reason => reason.startsWith('governed:' + work + ':'))) return;
    try {
        if (!isDirectChangeOwner(store, work, cid, project) || store.one('SELECT 1 FROM conversation_assignments WHERE work=?', work)) return;
        const change = protectionReset(store, originalWork(store, work));
        const { workId, snapshot } = ownerChangeRoute(store, cid, project);
        if (workId === work && snapshot.view.work === work && !snapshot.origin)
            return { work, reset: jsonSha256(change) };
    } catch { /* Unavailable owner evidence cannot withdraw a delivery. */ }
}

function taskResources(store: Store, workId: string) {
    const taskRuns = store.all(`SELECT ${runResourceColumns('r')} FROM runs r WHERE r.work=?`, workId);
    const taskLeases = store.all('SELECT * FROM capacity_leases WHERE work=?', workId);
    const settled = taskRuns.every(run => runResourcesSettled(store, run)) &&
        taskLeases.every(lease => ['RELEASED', 'CANCELLED'].includes(lease.state));
    return { taskRuns, taskLeases, settled };
}

/** An unfinished original may need this feedback to progress. Its own
 * workflow phase is not a producer. Keep all other lifecycle holds. */
export function changedReplyReady(store: Store, target: NonNullable<ReturnType<typeof changedReplyTarget>>,
    busy: (workId: string) => boolean, reasons = conversationLifecycle(store, target.conversationId, 'resources').reasons,
    settled = taskResources(store, target.workId).settled) {
    return target.kind === 'change-feedback' && settled && !busy(target.workId) && !busy(target.replyWorkId) &&
        reasons.every(reason => reason.startsWith('governed:' + target.workId + ':'));
}

/** Read the original admission; cleanup alone never proves a native send absent. */
export function inspectPendingInputs(store: Store, stateRoot: string, conversationId: string, workBusy: (workId: string) => boolean) {
    const conversation = store.one('SELECT * FROM conversations WHERE id=?', conversationId);
    if (!conversation)
        throw Error('Unknown conversation');
    const queue = prepareInputQueue(store, conversationId);
    if (!queue.inputs.length)
        return [];
    const state = store.one('SELECT * FROM conversation_state WHERE conversation=?', conversationId);
    const stateData = JSON.parse(state.data);
    const reasons = lifecycleReasons(store, conversationId).filter(reason => !reason.startsWith('input:'));
    const goal = store.one(`SELECT id,revision,state,
        CASE WHEN json_valid(data) THEN json_extract(data,'$.pendingInputId') END AS pendingInputId,
        CASE WHEN json_valid(data) THEN json_extract(data,'$.expectedDirection') END AS expectedDirection,
        CASE WHEN json_valid(data) AND json_extract(data,'$.ownerContinuation.version')=1
            THEN json_extract(data,'$.ownerContinuation.eventId') END AS ownerContinuationEvent,
        CASE WHEN json_valid(data) THEN
            json_type(data,'$.pendingInputId')='null' AND json_type(data,'$.ownerContinuation') IS NULL
            AND json_type(data,'$.startedAttempts')='integer' AND json_extract(data,'$.startedAttempts')=0
            AND json_type(data,'$.projectId') IN ('null','text')
            AND json_extract(data,'$.projectId') IS ?
            AND NOT EXISTS (SELECT 1 FROM goal_attempts WHERE goal=goals.id)
        END AS unstartedScope
        FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED')`, conversation.project, conversationId);
    const conversationSettled = !reasons.length && !state.archived &&
        !Object.hasOwn(stateData, 'role') && !stateData.lifecycle?.deleted;
    const execution = state.work ? store.one(`SELECT b.lim AS "limit",b.consumed,b.reserved
        FROM works w JOIN budgets b ON b.lineage=w.lineage AND b.kind='execution'
        WHERE w.id=? AND w.project IS ? AND json_extract(w.data,'$.kind')='ordinary-conversation'`, state.work, conversation.project) : undefined;
    const exhaustedWork = execution && availableWorkAllowance(execution) === 0 ? state.work as string : undefined;
    const holds = reasons.slice(0, 16);
    const task = !goal && !state.archived && !stateData.lifecycle?.deleted && state.resource === 'IDLE' && !Object.hasOwn(stateData, 'role')
        ? feedbackDestination(store, conversationId, state.work) : undefined;
    // A cancelled assignment requires explicit delivery settlement even when
    // independent assessment already accounted for the direction on this work.
    const applied = new Set(queue.appliedInputIds);
    const unverified = queue.unverifiedDecisions();
    const inputs = task?.cancellation ? queue.inputs.filter(row => row.work === state.work || !applied.has(row.id)) : queue.pending;
    if (!inputs.length) return [];
    const cursor = { conversationId, workId: state.work, projectId: conversation.project, generation: conversation.generation };
    const ordinary = (stateData.pendingOwnerDeliveries || stateData.scopeTransition || state.resource === 'WAITING') &&
        store.one(`SELECT id,predecessor,epoch,generation,
            CASE WHEN json_type(data,'$.scopeTransition')='object' THEN json_extract(data,'$.scopeTransition') END AS transition FROM works
            WHERE id=? AND project IS ? AND state='ACTIVE' AND json_extract(data,'$.kind')='ordinary-conversation'
            AND json_extract(data,'$.conversation')=? AND json_extract(data,'$.assignmentId') IS NULL`,
            state.work, conversation.project, conversationId);
    const predecessor = ordinary?.predecessor;
    const available = ordinary && !goal && execution && !workBusy(state.work) && !unverified.size;
    // Reviewing the latest owner request must not consume the delegated result.
    const wait = available && state.resource === 'WAITING' && !stateData.dialogs?.length && !Object.hasOwn(stateData, 'role') &&
        inputs.every(row => row.state === 'QUEUED') &&
        reasons.every(reason => reason === 'resource:WAITING' || reason === 'authorized continuation/dialog pending')
        ? inspectReplaceableWait(store, conversationId) : undefined;
    const protectedDelivery = !task && !goal && !execution && state.resource === 'IDLE' && !state.archived &&
        !Object.hasOwn(stateData, 'role') && !stateData.lifecycle?.deleted
        ? protectedOwnerDelivery(store, conversationId, conversation.project, state.work, reasons) : undefined;
    const direct = protectedDelivery ?? (!task && !goal && (conversationSettled || wait && predecessor) && state.work
        ? store.one(`SELECT w.id AS work,s.id,s.origin FROM works w JOIN sources s ON s.id=w.source JOIN change_state c ON c.work=w.id
            WHERE w.id=? AND w.state='DELIVERED' AND c.phase='REVIEW_READY' AND s.conversation=? AND ${directOwnerBinding}
            AND json_extract(s.origin,'$.uid')=? AND NOT EXISTS (SELECT 1 FROM conversation_assignments WHERE work=w.id)`,
            predecessor ?? state.work, conversationId, process.getuid?.() ?? null)
        : undefined);
    const changed = !goal && !task && execution && state.resource === 'IDLE' && !state.archived &&
        !Object.hasOwn(stateData, 'role') && !stateData.lifecycle?.deleted
        ? changedReplyTarget(store, conversationId, conversation.project, state.work) : undefined;
    // The original project's reset cannot consume an unsent message from
    // another project, or require that message to run before the owner returns.
    const returning = !goal && !task && !direct && state.resource === 'IDLE' && !state.archived && stateData.scopeTransition &&
        !Object.hasOwn(stateData, 'role') && !stateData.lifecycle?.deleted && reasons.length === 1
        ? protectedProjectReturn(store, conversationId) : undefined;
    const checkTask = task?.cancellation || direct || changed || returning;
    const taskWork = changed?.workId ?? direct?.work ?? returning?.workId ?? state.work;
    const { taskRuns, taskLeases, settled } = checkTask ? taskResources(store, taskWork) : { taskRuns: [], taskLeases: [], settled: false };
    const canReturn = returning && taskWork === returning.workId && reasons[0] === returning.reason && settled &&
        !workBusy(returning.workId) && !workBusy(state.work);
    const canKeepFeedback = changed && changedReplyReady(store, changed, workBusy, reasons, settled);
    if (goal)
        holds.push('unfinished goal:' + goal.id);
    const blockingWorkIds = [...new Set(reasons.filter(reason => reason.startsWith('governed:')).map(reason => reason.split(':')[1]!))].slice(0, 16);
    // Look up the original attempts in one pass. Load their potentially large
    // captures only while inspecting the corresponding request, in ledger order.
    const positions = new Map<string, string>(store.all(`SELECT json_extract(data,'$.initialInputId') AS input,
        json_group_array(rowid) AS positions FROM runs
        WHERE json_extract(data,'$.initialInputId') IN (SELECT value FROM json_each(?)) GROUP BY input`,
        JSON.stringify(inputs.map(input => input.id))).map(row => [row.input, row.positions]));
    const workIds = new Set<string>(inputs.map(input => input.work).filter(Boolean));
    const works = new Map([...workIds].map(id => {
        const work = store.one('SELECT * FROM works WHERE id=?', id);
        return [id, { work, workData: work && JSON.parse(work.data), busy: !!work && workBusy(id) }];
    }));
    const coordinatorStops = !conversationSettled && !goal && execution && !workBusy(state.work) &&
        state.resource === 'IDLE' && !state.archived && !Object.hasOwn(stateData, 'role') && !stateData.lifecycle?.deleted
        ? interruptedCoordinatorStops(store, conversationId, state.work, reasons, workBusy) : undefined;
    return inputs.map(input => {
        const source = store.one('SELECT * FROM sources WHERE id=?', input.source);
        const attempts = positions.get(input.id);
        const runs = attempts ? store.all('SELECT * FROM runs WHERE rowid IN (SELECT value FROM json_each(?)) ORDER BY rowid', attempts) : [];
        const data = JSON.parse(input.data);
        const origin = source && JSON.parse(source.origin);
        const { work = null, workData, busy = false } = works.get(input.work) ?? {};
        const legacyHistory = legacyInputHistory(store, stateRoot, conversation, state, input, work, runs[0]);
        const currentGoalInput = !!(goal && goal.pendingInputId === input.id && source?.conversation === conversationId &&
            inputs.length === 1 && input.state === 'QUEUED' && input.generation === conversation.generation &&
            input.work && input.work === state.work && !reasons.length && legacyHistory !== 'held' &&
            !state.archived && !Object.hasOwn(stateData, 'role') && !stateData.lifecycle?.deleted);
        const ownerResume = currentGoalInput && origin?.kind === 'owner-conversation-input' &&
            origin.uid === process.getuid?.() && goal.expectedDirection === state.direction &&
            typeof goal.ownerContinuationEvent === 'string' && goal.ownerContinuationEvent.length <= 150
            ? store.one(`SELECT id,data FROM goal_events WHERE id=? AND goal=? AND kind='owner-resume'
                AND CASE WHEN length(CAST(data AS BLOB))<=65536 AND json_valid(data)
                    THEN json_extract(data,'$.version')=1 AND json_extract(data,'$.inputId')=?
                        AND json_extract(data,'$.conversationId')=? AND json_extract(data,'$.uid')=?
                        AND json_type(data,'$.acceptedGoalRevision')='integer'
                        AND json_extract(data,'$.acceptedGoalRevision') BETWEEN 1 AND ? ELSE 0 END`,
                goal.ownerContinuationEvent, goal.id, input.id, conversationId, origin.uid, goal.revision)
            : undefined;
        const queuedGoalContinuation = currentGoalInput &&
            (origin?.kind === 'goal-continuation' && origin.goalId === goal.id || !!ownerResume);
        const canRetireLegacyHistory = typeof legacyHistory === 'object';
        // Decode lazily so short-circuiting proofs keep their original read boundary.
        const proofs: Array<ReturnType<typeof JSON.parse>> = [];
        const proofAt = (index: number) => proofs[index] ??= JSON.parse(runs[index].data);
        const interrupted = input.state === 'QUEUED' && runs.some((_, index) => proofAt(index).outcome === 'interrupted');
        const safeRuns = runs.every((run, index) => {
            const proof = proofAt(index);
            const retired = data.retiredLegacyHistory?.runId === run.id;
            if (retired && !retiredLegacyInputHistory(store, stateRoot, run, input, data.retiredLegacyHistory))
                return false;
            const cleanInterruption = input.state === 'QUEUED' && proof.outcome === 'interrupted';
            const undispatched = proof.outcome === 'unavailable' && (!proof.nativePromptAttempted ||
                canRetireLegacyHistory && legacyHistory.runId === run.id || retired);
            return run.phase === 'SETTLED' && run.reservation !== 'reserved' &&
                proof.kind === 'ordinary-conversation' && proof.conversation === conversationId &&
                (undispatched || cleanInterruption) &&
                ['removed', 'not-allocated', 'unbound'].includes(proof.cleanup) &&
                !proof.nativeManualAttempted && !proof.nativeUserBashAttempted;
        });
        const recoverableAdmission = input.state === 'QUEUED' && input.generation === conversation.generation ||
            input.state === 'INITIAL_RESERVED' && runs.length > 0;
        // Dispatch evidence is separate from permission to retry or withdraw.
        const undispatched = input.state === 'INITIAL_RESERVED' && runs.length > 0 && safeRuns;
        const ownerInput = !unverified.has(input.id) && legacyHistory !== 'held' &&
            origin?.kind === 'owner-conversation-input' && source.conversation === conversationId &&
            !data.assignment && !data.goalId;
        const direction = queue.directionsFor(input.id);
        const stops = coordinatorStops && safeRuns && ownerInput && origin.uid === process.getuid?.() &&
            isUuid(origin.event) && ['idle', 'steer', 'follow-up'].includes(input.mode) && input.work === state.work && input.state === 'QUEUED' &&
            input.generation === conversation.generation && (interrupted || !runs.length && unsentCoordinatorInput(store, input, data, direction)) &&
            coordinatorStops.every(stop => !stop.queuedInput || stop.queuedInput === input.id) ? coordinatorStops : undefined;
        const retained = !!((conversationSettled || stops) && !goal && ownerInput && input.mode !== 'manual' &&
            (!work || work.id === state.work && workData.kind === 'ordinary-conversation' &&
                !workData.assignmentId && !['CANCELLED', 'UNKNOWN'].includes(work.state)) &&
            recoverableAdmission && safeRuns);
        // Withdrawing delivery to a closed role does not withdraw the direction
        // from its governed task. Source-fit and Native delivery are separate.
        const roleLaunches = stateData.role && stateData.runId
            ? store.all('SELECT * FROM role_launches WHERE run=? AND work=? AND role=?', stateData.runId, input.work, stateData.role)
            : [];
        const roleLaunch = roleLaunches.length === 1 ? roleLaunches[0] : null;
        const latest = wait && direction[0]?.revision === state.direction;
        // A first reply after project selection creates a successor. Unsent
        // siblings still name the previous work at the time of submission.
        const moved = available && (conversationSettled || latest) && work && work.id === predecessor &&
            work.project !== conversation.project && workData.kind === 'ordinary-conversation' && workData.conversation === conversationId &&
            !workData.assignmentId && !['CANCELLED', 'UNKNOWN'].includes(work.state) && ordinary.transition &&
            sameJson(JSON.parse(ordinary.transition), stateData.scopeTransition);
        const held = (task || direct || changed || canReturn || latest || moved) && direction.length === 1 && direction[0].source === input.source && JSON.parse(direction[0].data);
        const carried = !!direct && (!wait || latest) && input.work === direct.work && input.work === predecessor &&
            carriedOwnerDelivery(store, input, cursor, stateData);
        const unsent = held && ownerInput && origin.uid === process.getuid?.() && isUuid(origin.event) &&
            input.state === 'QUEUED' && input.mode === 'idle' && !runs.length;
        const queuedOwner = unsent && (input.work === state.work || carried) &&
            held.affectedGeneration === input.generation && ownerFeedbackSource(store, input);
        const feedback = task && queuedOwner && held.affectedAssignmentId === task.assignmentId && held.affectedWorkId === state.work;
        const assignmentFeedback = feedback && (task.coordinatorId || task.ownerWorkId) && input.generation === conversation.generation &&
            held.effectHold === true ? task : undefined;
        // This permits the first model binding only. The goal still owns any later admission.
        let goalFirstModelBinding = false;
        if (goal?.unstartedScope && ['READY', 'PAUSED', 'INTERRUPTED'].includes(goal.state) &&
            conversationSettled && ownerInput && origin.uid === process.getuid?.() && inputs.length === 1 &&
            input.state === 'QUEUED' && input.mode === 'idle' && input.generation === conversation.generation &&
            input.work === null && runs.length === 0 && !Object.hasOwn(data, 'ownerGoalStart') &&
            direction.length === 1 && direction[0].revision === state.direction && direction[0].source === input.source &&
            !store.one(`SELECT 1 FROM goal_events WHERE goal=? AND kind='owner-resume'
                AND CASE WHEN json_valid(data) THEN json_extract(data,'$.ownerGoalStart.inputId')=? END LIMIT 1`, goal.id, input.id)) {
            try {
                const captured = inspectCapturedInputSource(store, input.id).value;
                goalFirstModelBinding = captured ? captured.submissionGeneration === input.generation : source.raw === input.text;
            } catch {
                // Unavailable source correspondence cannot authorize even a metadata-only binding.
            }
        }
        const workRuns = roleLaunch ? store.all(`SELECT ${runResourceColumns('r')} FROM runs r WHERE r.work=?`, input.work) : [];
        const leases = roleLaunch ? store.all('SELECT * FROM capacity_leases WHERE work=?', input.work) : [];
        const cancelledAssignment = feedback && task.cancellation && conversationSettled && !busy && !legacyHistory &&
            Number.isSafeInteger(input.generation) && input.generation >= 0 && input.generation <= conversation.generation &&
            (applied.has(input.id) || held.effectHold === true && !held.decision) && settled
            ? { assignmentId: task.assignmentId, assessed: applied.has(input.id) } : undefined;
        const scope = direct && input.work === direct.work && settled && queuedOwner && !busy && !legacyHistory &&
            workData.kind === 'governed-change' && !workData.assignmentId && !workData.invocation?.assignmentId &&
            (input.generation === conversation.generation || carried) && held.affectedAssignmentId === null && held.effectHold === true && !held.decision
            ? ownerDeliveryScope(store, work, conversation.project, { ...direction[0], input_id: input.id, text: input.text, data: held }, stateData.scopeTransition)
            : undefined;
        const staleReply = changed && (input.work === changed.replyWorkId || input.work === changed.workId) && input.mode !== 'manual';
        const feedbackOnly = staleReply && canKeepFeedback && unsent && !legacyHistory &&
            pendingChangeFeedback(store, input, direction[0], cursor, stateData, changed.workId);
        const separateDelivery = () => {
            if (!canReturn || !unsent || legacyHistory || busy || !work || held.affectedAssignmentId !== null ||
                held.effectHold !== true || held.decision) return;
            // An ordinary reply in the selected project has already taken
            // over. Otherwise only the recorded scope change can place it.
            if (work.project === conversation.project)
                return input.work === state.work && pendingChangeFeedback(store, input, direction[0], cursor, stateData, returning.workId);
            if (!queuedOwner && !(input.work === returning.workId && carriedOwnerDelivery(store, input, cursor, stateData))) return;
            return ownerDeliveryScope(store, work, conversation.project,
                { ...direction[0], input_id: input.id, text: input.text, data: held }, stateData.scopeTransition);
        };
        const separate = separateDelivery();
        const heldChangeId = staleReply && !feedbackOnly && !separate ? changed.workId : undefined;
        const delivery = separate ? { kind: 'separate' as const, returning } : feedbackOnly ? { kind: 'feedback' as const }
            : !staleReply && (conversationSettled || protectedDelivery) ? scope : undefined;
        const ordinaryScope = () => {
            if (!(latest || moved) || !unsent || legacyHistory || busy || held.affectedAssignmentId !== null ||
                held.effectHold !== true || held.decision) return;
            if (wait && wait.directionRevision < state.direction && (input.work !== state.work || held.affectedRunId !== wait.runId ||
                held.affectedGeneration !== conversation.generation)) return;
            if (carried) return scope;
            if (input.generation !== conversation.generation || !Number.isSafeInteger(held.affectedGeneration) ||
                held.affectedGeneration < 0 || held.affectedGeneration > input.generation ||
                !ownerFeedbackSource(store, input, held.affectedGeneration)) return;
            if (!input.work || input.work === state.work)
                return held.affectedWorkId === input.work ? { kind: 'ordinary' } : undefined;
            if (moved)
                return ownerDeliveryScope(store, work, conversation.project,
                    { ...direction[0], input_id: input.id, text: input.text, data: held }, stateData.scopeTransition);
        };
        const reply = ordinaryScope();
        const replyWorkId = moved && reply?.kind === 'separate' ? state.work as string : undefined;
        const replaceWait = latest && reply;
        const eligible = !staleReply && (retained || !!replyWorkId && conversationSettled);
        const unstartedManual = input.mode === 'manual' && input.state === 'QUEUED' && !busy && conversationSettled &&
            state.resource === 'IDLE' && input.work === state.work && input.generation === conversation.generation &&
            (!runs.length ? matchesManualInput(store, input, data.manual) :
                runs.length === 1 && runs[0].id === stateData.runId && manualStoppedBeforeDispatch(store, input, runs[0], proofAt(0)));
        // A closed goal no longer appears in the active-goal query. Its
        // generated WAIT still cannot be delivered as an ordinary request.
        const receipt = stateData.explicitContinuation;
        const waitGoalId = receipt?.inputId === input.id && typeof receipt.runId === 'string'
            ? store.one("SELECT goal FROM goal_attempts WHERE conversation=? AND run=? AND kind='author'",
                conversationId, receipt.runId)?.goal as string | undefined : undefined;
        const closedWaitGoalId = !goal ? waitGoalId : undefined;
        const waitDelivery = receipt?.inputId === input.id && !goal && !closedWaitGoalId && !busy &&
            queuedWaitContinuation(store, conversationId, input.id);
        const refusal = waitDelivery && waitDelivery.publicationDiagnostic;
        const roleWithdrawable = !!(!unverified.has(input.id) && roleLaunch && ['COMPLETE', 'UNUSABLE'].includes(roleLaunch.status) &&
            work && workData.kind === 'governed-change' && !['UNKNOWN', 'CANCELLED'].includes(work.state) && state.work === work.id &&
            state.resource === 'IDLE' && !state.archived && !stateData.lifecycle?.deleted && !goal && !busy &&
            reasons.every(reason => reason.startsWith('governed:' + work.id + ':')) &&
            input.state === 'QUEUED' && input.mode === 'idle' && input.generation === conversation.generation && runs.length === 0 &&
            origin?.kind === 'owner-conversation-input' && origin.uid === process.getuid?.() && source.conversation === conversationId &&
            source.raw === input.text &&
            !data.assignment && !data.goalId && direction.length === 1 && direction[0].source === input.source &&
            JSON.parse(direction[0].data).affectedWorkId === work.id &&
            workRuns.some(run => run.id === stateData.runId) && workRuns.every(run => runResourcesSettled(store, run)) &&
            leases.every(lease => ['RELEASED', 'CANCELLED'].includes(lease.state)));
        const lastRun = runs.at(-1);
        const settledAttempt = interrupted && lastRun?.id === data.interruptedRun && lastRun?.work === input.work &&
            lastRun.phase === 'SETTLED' && ['consumed', 'released'].includes(lastRun.reservation)
            ? proofAt(runs.length - 1) : undefined;
        const lastInterruption = settledAttempt?.outcome === 'interrupted' && settledAttempt.kind === 'ordinary-conversation' &&
            settledAttempt.conversation === conversationId
            ? { modelAttemptRecorded: settledAttempt.modelDispatchAttempted === true, executionCharged: lastRun.reservation === 'consumed' }
            : undefined;
        const heldRun = input.state === 'RECONCILIATION_REQUIRED' && lastRun && lastRun.work === input.work ? proofAt(runs.length - 1) : undefined;
        let interruptedBoundary: 'modelAttempt' | 'sessionInput' | 'captureChanged' | 'protectionChanged' | undefined;
        if (heldRun?.kind === 'ordinary-conversation' && heldRun.conversation === conversationId) {
            const currentOriginal = state.resource === 'UNKNOWN' && state.work === input.work && stateData.runId === lastRun.id &&
                input.generation === conversation.generation && work?.project && work.project === conversation.project && work.source === input.source;
            if (lastRun.phase === 'INTERRUPTED') {
                interruptedBoundary = heldRun.modelDispatchAttempted === true
                    ? 'modelAttempt'
                    : heldRun.nativeInputObserved === true ? 'sessionInput' : undefined;
                if (interruptedBoundary === 'sessionInput' && currentOriginal && runs.length === 1 && work.state === 'INTERRUPTED' &&
                    input.mode === 'idle' && work.generation === 1 &&
                    work.id === work.lineage && work.predecessor === null && workData.kind === 'ordinary-conversation' &&
                    workData.conversation === conversationId && !workData.assignmentId &&
                    origin?.kind === 'owner-conversation-input' && origin.uid === process.getuid?.() && source.conversation === conversationId &&
                    lastRun.reservation === 'consumed' && work.generation === lastRun.generation && work.epoch > lastRun.epoch &&
                    heldRun.cleanup === 'removed' && heldRun.allocatedNative === true && heldRun.nativePromptAttempted === true &&
                    heldRun.attainedCapture === true && heldRun.modelDispatchAttempted === undefined &&
                    heldRun.attainedNative === undefined && heldRun.nativeCheckpoint === undefined && heldRun.outcome === undefined &&
                    !heldRun.manualAction && !heldRun.nativeUserBashAttempted && !heldRun.routedInputs &&
                    confirmedProtectionChange(store, work.project, heldRun.projectProtection))
                    interruptedBoundary = 'protectionChanged';
            } else if (runs.length === 2 && currentOriginal && lastRun.phase === 'SETTLED' && lastRun.reservation === 'consumed' &&
                lastRun.epoch === work.epoch && lastRun.generation === work.generation &&
                heldRun.outcome === 'unavailable' && heldRun.cleanup === 'not-allocated' && heldRun.attainedCapture === true &&
                ['containerId', 'allocatedNative', 'nativePromptAttempted', 'nativeInputObserved', 'attainedNative',
                    'nativeCheckpoint', 'historyRef', 'nativeSessionId', 'modelDispatchAttempted'].every(key => !Object.hasOwn(heldRun, key)) &&
                heldRun.interruptedInputRetry?.sourceId === input.source) {
                const original = runs[0];
                const originalData = proofAt(0);
                const before = originalData.manifest?.digest, after = heldRun.manifest?.digest;
                if (original.id === heldRun.interruptedInputRetry.runId && original.work === input.work && original.phase === 'INTERRUPTED' &&
                    original.reservation === 'consumed' && original.epoch === lastRun.epoch && original.generation + 1 === lastRun.generation &&
                    originalData.kind === 'ordinary-conversation' && originalData.conversation === conversationId &&
                    originalData.modelDispatchAttempted === undefined && originalData.nativeInputObserved === true && originalData.attainedCapture === true &&
                    typeof before === 'string' && typeof after === 'string' && before !== after &&
                    /^[a-f0-9]{64}$/u.test(before) && /^[a-f0-9]{64}$/u.test(after))
                    interruptedBoundary = 'captureChanged';
            }
        }
        const diagnostic = lastRun
            ? store.one("SELECT data FROM observations WHERE run=? AND json_extract(data,'$.kind')='ordinary-response-unavailable' ORDER BY rowid DESC LIMIT 1",
                lastRun.id)
            : null;
        const observedFailure = diagnostic ? JSON.parse(diagnostic.data).error : undefined;
        const routeError = typeof data.routeError === 'string' && data.routeError ? data.routeError.slice(0, 4096) : undefined;
        const failure = typeof observedFailure === 'string' && observedFailure ? observedFailure.slice(0, 4096) : routeError;
        // Delivery keeps the dependency pending until admission. Direct a held
        // goal result to its own controls without enabling an ordinary retry.
        const goalDelivery = goal && goal.id === waitGoalId && !busy && reasons.every(reason => reason.startsWith('dependency:')) &&
            queuedWaitContinuation(store, conversationId, input.id);
        const unfinishedGoalId = goal && (conversationSettled || goalDelivery) && input.state === 'QUEUED' && legacyHistory !== 'held'
            ? goal.id as string : undefined;
        const fingerprint = jsonSha256({
            conversation, state, input, source, work, runs, reasons, goal, ownerResume, roleLaunch, direction,
            workRuns, leases, busy, legacyHistory, interruptedBoundary, assignmentFeedback,
            ...(stops ? { stops } : {}),
            ...(cancelledAssignment ? { cancelledAssignment, cancellation: task?.cancellation, taskRuns, taskLeases } : {}),
            ...(delivery ? { direct, delivery, changed, taskRuns, taskLeases } : {}),
            ...(heldChangeId ? { heldChangeId, changed } : {}),
            ...(waitDelivery ? { waitDelivery } : {}),
            ...(closedWaitGoalId ? { closedWaitGoalId } : {}),
            ...(replaceWait ? { wait, replaceWait } : {}),
            ...(replyWorkId ? { ordinary, reply } : {})
        });
        const retryEligible = eligible || !!waitDelivery || !!replaceWait;
        const withdrawEligible = eligible || roleWithdrawable || !!cancelledAssignment || !!delivery || unstartedManual;
        const explanation = () => {
            if (heldChangeId)
                return 'Delivery belongs to an earlier work version. Inspect /work ' + heldChangeId + ' before changing this request.';
            if (replaceWait)
                return 'Send this message in /inputs to end the wait for an automatic reply. The delegated task remains available in /result --delegated.';
            if (replyWorkId)
                return 'Retry sends this message to the current conversation work ' + replyWorkId + '. Withdrawal keeps the original message on record.';
            if (cancelledAssignment)
                return 'Withdraw only delivery to the cancelled task. Its source and assessment remain unchanged. Restoration requires the original coordinator.';
            if (assignmentFeedback?.ownerWorkId)
                return 'The interrupted task still holds your feedback. Inspect /work ' + assignmentFeedback.ownerWorkId +
                    ' for owner recovery before asking its coordinator to continue.';
            if (assignmentFeedback)
                return 'Feedback stays on the assigned change for independent assessment. Ask its coordinator to continue the same task.';
            if (unstartedManual)
                return 'The manual action did not start. Withdraw it here to clear the pending request. It cannot be sent as a model request.';
            if (closedWaitGoalId)
                return 'The original goal has ended. To inspect its record, run gitjig goal inspect --goal ' + closedWaitGoalId;
            if (waitDelivery) return '';
            if (roleWithdrawable)
                return 'Not dispatched to this closed role. You can withdraw this queued delivery; its original text and direction remain attached to the task for independent source-fit. Withdrawal does not resume the role, clear task obligations or undo activity. Continue the task from its owner.';
            return recoveryExplanation(eligible, interrupted, undispatched, holds, unfinishedGoalId, delivery?.kind);
        };
        return {
            inputId: input.id as string,
            text: (source?.raw ?? input.text) as string | null,
            state: input.state as string,
            workId: input.work as string | null,
            ...(replyWorkId ? { replyWorkId } : {}),
            runId: lastRun?.id as string | undefined,
            failure,
            queuedDeliveryIssue: input.state === 'QUEUED' ? routeError : undefined,
            ...(unfinishedGoalId ? { unfinishedGoalId } : {}),
            ...(closedWaitGoalId ? { closedWaitGoalId } : {}),
            eligible: retryEligible || withdrawEligible,
            ...(unstartedManual ? { unstartedManual: true as const } : {}),
            retryEligible, withdrawEligible,
            ...(assignmentFeedback ? { assignmentFeedback } : {}),
            ...(cancelledAssignment ? { cancelledAssignment } : {}),
            ...(delivery ? { ownerDelivery: delivery.kind } : {}),
            ...(heldChangeId ? { heldChangeId } : {}),
            ...(stops ? { stoppedTaskIds: stops.map(stop => stop.workId) } : {}),
            goalFirstModelBinding,
            exhaustedRetryWorkId: retryEligible ? exhaustedWork : undefined,
            ...(queuedGoalContinuation ? { queuedGoalContinuation, exhaustedGoalWorkId: exhaustedWork } : {}),
            ...(waitDelivery ? { waitDelivery: true } : {}),
            ...(replaceWait ? { replaceWait: true } : {}),
            ...(refusal ? { refusedSummary: refusal.review } : {}),
            undispatched,
            blockingWorkIds: heldChangeId ? [...new Set([heldChangeId, ...blockingWorkIds])].slice(0, 16) : [...blockingWorkIds],
            interrupted,
            ...(lastInterruption ? { lastInterruption } : {}),
            interruptedBoundary,
            legacyHistory,
            fingerprint,
            explanation: explanation(),
        };
    });
}
