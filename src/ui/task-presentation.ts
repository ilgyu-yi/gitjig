import { modelContextPresentation } from './model-context-presentation.js';
import { isDeepStrictEqual } from 'node:util';
import { planningFailurePresentation, producerFailurePresentation, providerFailurePresentation, roleRequestLimitPresentation, rolePresentationLabel } from './planning-failure-presentation.js';
import type { ChangeView } from '../controller/change-types.js';
import type { Controller } from '../controller/controller.js';
import { isWorkSettlementUnconfirmed } from '../controller/work-recovery.js';
import type { GoalSummary } from '../controller/goal-types.js';
import type { ConversationView, NativeRegistration } from '../controller/interaction-types.js';
import { providerActivityLabel } from './conversation-activity.js';
import { uiText, type UiLocale, type MessageId } from './i18n.js';
import { stripTerminalSequences, truncateToWidth } from '@earendil-works/pi-tui';
import type { ConversationWait } from '../controller/conversation-progress.js';
import type { RecordedDelegatedResults } from '../controller/conversation-results.js';
import { delegatedWaitStatus, matchingDirectStoppedWait } from './recorded-delegated-result.js';
import { sameJson } from '../shared/values.js';

/** Display only. The actual conversation cursor still owns ordinary input and waits. */
export type ManagedResume = Pick<ConversationView, 'conversationId' | 'workId' | 'projectId' | 'generation' | 'directionRevision'> & {
    changeId: string;
};

export function resumedWork(view: ConversationView, resume?: ManagedResume) {
    return resume && resume.conversationId === view.conversationId && resume.workId === view.workId &&
        resume.projectId === view.projectId && resume.generation === view.generation && resume.directionRevision === view.directionRevision &&
        view.state === 'IDLE' && !view.role && !view.inputNeeded && !view.archived && !view.deleted
        ? resume.changeId : undefined;
}

interface TaskPresentationInput {
    view: ConversationView;
    roster: readonly ConversationView[];
    changeActivity?: ReturnType<Controller['inspectChangeActivity']>;
    goal?: GoalSummary | null;
    pendingGoalInput?: ReturnType<Controller['inspectConversationInputStatus']>;
    locale: UiLocale;
    wait?: ConversationWait | undefined;
    waitActivities?: readonly NonNullable<ReturnType<Controller['inspectChangeActivity']>>[];
    activeChildWorks?: ReadonlySet<string>;
    managedPending?: boolean;
    resume?: ManagedResume | undefined;
    managedPreparation?: ReturnType<Controller['inspectConversationChangePreparation']>;
    showResultShortcut?: boolean;
    navigatorRequestLabel?: string | undefined;
    /** Authenticated failure in the current accepted WAIT; no continuation or liveness authority. */
    ordinaryWaitFailureLabel?: string | undefined;
    recordedDelegatedResults?: RecordedDelegatedResults | undefined;
    roleNative?: ((conversationId: string) => Pick<NativeRegistration, 'identity' | 'providerActivity'> | null) | undefined;
}
export interface TaskPresentation {
    resourceLabel: string;
    preparationStatus?: string;
    /** Context for an idle composer only; never execution eligibility. */
    idleStatus?: string;
    /** Current conversation and work, without related-conversation fallback. */
    idleOwnStatus?: string;
    lines: string[];
    navigatorSummary: string;
    attention: boolean;
    waitingStatus?: string;
    waitAttention?: boolean;
    savedGoalRequest?: true;
    /** Current host-proven stopped dependency; raw WAIT and cleanup remain unchanged. */
    stoppedWaitStatus?: string;
}
export const isActiveTaskConversation = (view: ConversationView) => ['QUEUED', 'RUNNING', 'SETTLING'].includes(view.state);
/** Corroborated activity below current accepted waits. Display only; never source, navigation or execution authority. */
export function activeOrdinaryWaitBranches(wait: ConversationWait | undefined, views: ReadonlyMap<string, ConversationView>,
    readWait: (conversationId: string) => ConversationWait | undefined, liveWork: (workId: string) => boolean): ReadonlySet<string> {
    const active = new Set<string>();
    if (!wait || wait.omitted || wait.settlementUnconfirmed) return active;
    let remaining = 24;
    const inspect = (target: ConversationWait['targets'][number], path: ReadonlySet<string>, depth: number, projectId: string | null): boolean => {
        if (remaining-- <= 0 || !['QUEUED', 'RUNNING', 'WAITING'].includes(target.state) ||
            target.cleanupUnconfirmed || !target.workId || path.has(target.conversationId)) return false;
        const view = views.get(target.conversationId);
        if (!view || view.archived || view.deleted || view.workId !== target.workId || projectId !== null && view.projectId !== projectId) return false;
        if (isActiveTaskConversation(view) || liveWork(target.workId)) return true;
        if (view.state !== 'WAITING' || target.state !== 'WAITING' || depth >= 2) return false;
        let next: ConversationWait | undefined;
        try { next = readWait(view.conversationId); } catch { return false; }
        if (!next || next.conversationId !== view.conversationId || next.workId !== target.workId || next.generation !== view.generation ||
            next.directionRevision !== view.directionRevision || next.omitted || next.settlementUnconfirmed) return false;
        return next.targets.some(child => inspect(child, new Set([...path, view.conversationId]), depth + 1, view.projectId));
    };
    for (const target of wait.targets)
        if (target.workId && inspect(target, new Set([wait.conversationId]), 0, views.get(wait.conversationId)?.projectId ?? null)) active.add(target.workId);
    return active;
}
const plain = (value: string) => stripTerminalSequences(value).replace(/[\x00-\x1f\x7f-\x9f]/gu, ' ');
const recordedStages: Readonly<Record<string, Extract<MessageId, `task.stage.${string}`>>> = {
    BASE_CAPTURING: 'task.stage.capture', BASE_CAPTURED: 'task.stage.captured', PLANNING: 'task.stage.planning',
    PLAN_READY: 'task.stage.planned', CANDIDATE_CAPTURED: 'task.stage.candidate', CHECKED: 'task.stage.checked',
    REVIEWING: 'task.stage.reviewing', RESOLVING: 'task.stage.resolving', NIT_AUTHORIZED: 'task.stage.correction', NIT_CHECKED: 'task.stage.checked',
};
function recordedStopLabel(phase: string, locale: UiLocale): string | undefined {
    if (phase === 'BLOCKED')
        return uiText(locale, 'task.change.blocked');
    if (phase === 'REPAIR_REQUIRED')
        return uiText(locale, 'task.change.repairNeeded');
}
function inspectStoppedResult(status: string, locale: UiLocale): string {
    return uiText(locale, 'task.change.inspectStoppedResult', { status });
}
function changeLabel(activity: NonNullable<TaskPresentationInput['changeActivity']>, locale: UiLocale,
    { contextVisible, managedPending, showResultShortcut }: { contextVisible: boolean; managedPending: boolean; showResultShortcut: boolean }): string {
    if (activity.activationPending)
        return uiText(locale, 'task.change.activation');
    if (isWorkSettlementUnconfirmed(activity.state) || ['INTERRUPTED', 'CANCELLED'].includes(activity.state))
        return uiText(locale, 'task.change.attention');
    const context = contextVisible && activity.recordedPhase === 'BLOCKED'
        ? modelContextPresentation(activity.recordedModelContextFailure, activity.workId, locale) ??
        producerFailurePresentation({
            workId: activity.workId, roleRequestLimit: activity.recordedRoleRequestLimit,
            providerFailure: activity.recordedProviderFailure, planningFailure: activity.recordedPlanningFailure
        }, locale) : undefined;
    if (context)
        return context.summary;
    if (activity.state === 'BLOCKED')
        return uiText(locale, 'task.change.attention');
    if (activity.recordedPhase === 'REVIEW_READY')
        return uiText(locale, managedPending ? 'task.change.finalizing' : 'task.change.reviewRecorded');
    if (activity.state === 'DELIVERED')
        return uiText(locale, 'task.change.resultRecorded');
    const stopped = recordedStopLabel(activity.recordedPhase, locale);
    if (stopped)
        return showResultShortcut ? inspectStoppedResult(stopped, locale) : stopped;
    const stageKey = recordedStages[activity.recordedPhase];
    if (stageKey)
        return uiText(locale, 'task.change.stage', { stage: uiText(locale, stageKey) });
    return uiText(locale, 'task.change.recorded');
}
function goalLabel(goal: GoalSummary, locale: UiLocale): string {
    if (goal.state === 'BUDGET_EXHAUSTED' && goal.startedAttempts < goal.turnLimit)
        return uiText(locale, 'task.goal.turnsAdded');
    return uiText(locale, `task.goal.${goal.state}`);
}

/** Pure display over supplied observations. Relationships are not dependencies,
 * recorded phases are not current standing, and no label grants admission. */
export function taskPresentation({ view, roster, changeActivity, goal, pendingGoalInput, locale, wait, waitActivities, activeChildWorks,
    managedPending = false, resume, managedPreparation, showResultShortcut = false, navigatorRequestLabel, ordinaryWaitFailureLabel, recordedDelegatedResults, roleNative }: TaskPresentationInput): TaskPresentation {
    const lines: string[] = [];
    const displayedWork = resumedWork(view, resume) ?? view.workId;
    const activity = changeActivity?.workId === displayedWork ? changeActivity : undefined;
    const ownGoal = goal?.conversationId === view.conversationId ? goal : undefined;
    const others = roster.filter(other => other.conversationId !== view.conversationId && !other.archived && !other.deleted);
    const sameWorkRole = (other: ConversationView) => displayedWork != null && other.workId === displayedWork && !!other.role;
    const roles = others.filter(other => isActiveTaskConversation(other) && sameWorkRole(other));
    const related = new Set(others.filter(other => other.parentId === view.conversationId && !sameWorkRole(other) &&
        (isActiveTaskConversation(other) || (other.state === 'IDLE' && !other.role && other.workId !== null &&
            other.workId !== view.workId && activeChildWorks?.has(other.workId)))).map(other => other.workId ?? other.conversationId));
    const unknownRelated = others.filter(other => other.state === 'UNKNOWN' && (sameWorkRole(other) || other.parentId === view.conversationId));
    const roleSummary = roles.length ? uiText(locale, 'task.change.activeRoles', {
        roles: [...new Set(roles.map(other => {
            const role = rolePresentationLabel(other, locale) ?? plain(other.role ?? '');
            if (other.state === 'QUEUED') return uiText(locale, 'task.roleQueued', { role });
            if (other.state === 'SETTLING') return uiText(locale, 'task.roleSettling', { role });
            const native = roleNative?.(other.conversationId), identity = native?.identity;
            const provider = identity?.launchId && identity.conversationId === other.conversationId && identity.workId === other.workId &&
                identity.generation === other.generation && identity.directionRevision === other.directionRevision
                ? providerActivityLabel(locale, native?.providerActivity) : undefined;
            return provider ? `${role} (${provider})` : role;
        }))].join(' · ')
    }) : undefined;
    const relatedSummary = related.size ? uiText(locale, 'task.relatedActive', { count: related.size }) : undefined;
    const recordedHold = activity && ['BLOCKED', 'REPAIR_REQUIRED'].includes(activity.recordedPhase);
    // A live role can be repairing a checkpoint that still records the prior hold.
    const roleActive = roles.length > 0 || !!view.role && isActiveTaskConversation(view);
    const startingCapture = managedPreparation === 'capture' && activity?.state === 'ACTIVE' && activity.recordedPhase === 'BASE_CAPTURING';
    const preparationStatus = (managedPreparation === 'rules' || startingCapture) && view.state === 'IDLE' && !view.inputNeeded && !view.archived &&
        !view.deleted && !roleActive
        ? uiText(locale, `task.preparing.${managedPreparation}`) : undefined;
    const liveInitialCapture = startingCapture && !!preparationStatus;
    const eligibleLiveDisplay = activity?.state === 'ACTIVE' && !activity.activationPending &&
        !view.inputNeeded && !view.archived && !view.deleted && view.state !== 'UNKNOWN';
    const check = !view.role && view.state === 'IDLE' && eligibleLiveDisplay && !roleActive ? activity.activeCheck : undefined;
    const checkSummary = check ? uiText(locale, `task.check.${check.phase}`, { id: truncateToWidth(plain(check.id), 40, '…') }) : undefined;
    const resuming = recordedHold && eligibleLiveDisplay && (roleActive || !!checkSummary);
    const changeAttention = activity && (!liveInitialCapture && activity.activationPending || isWorkSettlementUnconfirmed(activity.state) ||
        ['INTERRUPTED', 'CANCELLED', 'BLOCKED'].includes(activity.state) || (recordedHold && !resuming));
    const changeSummary = activity && !liveInitialCapture && !resuming && !checkSummary && (!view.role || changeAttention)
        ? changeLabel(activity, locale, {
            contextVisible: view.state === 'IDLE',
            managedPending,
            showResultShortcut: showResultShortcut && view.state === 'IDLE' && !view.role && !view.inputNeeded && !managedPending,
        }) : undefined;
    const resourceLabel = uiText(locale, checkSummary ? 'task.resource.managed' : `task.resource.${view.state}`);
    const savedGoalRequest = ownGoal?.state === 'WAITING_INPUT' && view.state === 'IDLE' && !view.role &&
        !view.inputNeeded && !view.archived && !view.deleted && pendingGoalInput?.count === 1 &&
        pendingGoalInput.waiting === 1 && pendingGoalInput.reserved === 0 && !!pendingGoalInput.firstQueuedInputId &&
        pendingGoalInput.reconciliationCount === 0 && !pendingGoalInput.deliveryIssue;
    const goalSummary = ownGoal ? savedGoalRequest ? uiText(locale, 'pane.goalRequestSaved') : goalLabel(ownGoal, locale) : undefined;
    const relatedAttention = unknownRelated.length ? uiText(locale, 'task.relatedAttention', { count: unknownRelated.length }) : undefined;
    if (relatedAttention) lines.push(relatedAttention);
    if (roleSummary) lines.push(roleSummary);
    if (checkSummary) lines.push(checkSummary);
    if (changeSummary) lines.push(changeSummary);
    if (goalSummary) {
        lines.push(goalSummary);
        const { state, startedAttempts: used, turnLimit: limit, nextAction, reason } = ownGoal!;
        lines.push(savedGoalRequest ? uiText(locale, 'task.goal.turns', { used, limit }) : state === 'BLOCKED' || state === 'BUDGET_EXHAUSTED'
            ? uiText(locale, 'task.goal.inspect', { used, limit })
            : state === 'WAITING_INPUT' || state === 'WAITING_DEPENDENCY'
                ? uiText(locale, 'task.goal.next', { used, limit, next: plain(nextAction) })
                : uiText(locale, 'task.goal.turns', { used, limit }));
        const blockedReason = state === 'BLOCKED' && typeof reason === 'string'
            ? truncateToWidth(plain(reason).trim(), 160, '…') : '';
        if (blockedReason)
            lines.push(uiText(locale, 'task.goal.blockedReason', { reason: blockedReason }));
    }
    if (relatedSummary) lines.push(relatedSummary);

    const currentWait = view.state === 'WAITING' && !view.archived && !view.deleted && wait?.conversationId === view.conversationId &&
        wait.workId === view.workId && wait.generation === view.generation && wait.directionRevision === view.directionRevision ? wait : undefined;
    const liveWithOrdinaryFailure = !!ordinaryWaitFailureLabel && !currentWait?.settlementUnconfirmed &&
        currentWait?.targets.some(target => !target.cleanupUnconfirmed && ['QUEUED', 'RUNNING', 'WAITING'].includes(target.state) &&
            !!target.workId && activeChildWorks?.has(target.workId));
    // Keep actual concurrent activity visible when a narrow heading truncates the failure summary.
    if (liveWithOrdinaryFailure) lines.push(uiText(locale, 'task.otherDelegatedActive'));
    const awaited: { label: string; status: string; attention: boolean }[] = [];
    let stoppedWaitStatus: string | undefined;
    for (const item of currentWait?.targets ?? []) {
        const target = roster.find(other => other.conversationId === item.conversationId && other.workId === item.workId && !other.archived && !other.deleted);
        const label = '#' + item.conversationId.slice(0, 8) + (target ? ' ' + truncateToWidth(plain(target.userLabel ?? target.label), 20, '…') : '');
        if (!target) { awaited.push({ label, status: uiText(locale, 'task.awaitedUnknown'), attention: false }); continue; }
        // Reuse current task/role presentation once, without a wait projection or
        // unrelated relationships. This does not walk a dependency graph.
        const targetActivity = waitActivities?.find(activity => activity.workId === item.workId);
        const currentStopped = currentWait && !view.inputNeeded && !currentWait.settlementUnconfirmed && !currentWait.omitted &&
            currentWait.targets.length === 1 &&
            target.state === 'IDLE' && !target.inputNeeded && !activeChildWorks?.has(item.workId ?? '') && !targetActivity?.activeCheck &&
            !roster.some(other => other.workId === item.workId && !other.archived && !other.deleted && isActiveTaskConversation(other)) &&
            matchingDirectStoppedWait(recordedDelegatedResults, [item]);
        if (currentStopped) stoppedWaitStatus = delegatedWaitStatus({ ...currentStopped, direct: true }, locale);
        const summary = taskPresentation({
            view: target, roster: roster.filter(other => other.conversationId === target.conversationId ||
                !!item.workId && other.workId === item.workId && !!other.role),
            changeActivity: targetActivity, locale, roleNative
        });
        const outcome = item.cleanupUnconfirmed ? 'workRecovery.settlementUnconfirmed' : item.state === 'UNAVAILABLE' ? 'task.awaitedUnavailable' :
            item.state === 'CANCELLED' ? 'task.awaitedCancelled' : item.state === 'RECOVERY_READY' ? 'task.awaitedRecovery' : undefined;
        const physical = ['UNKNOWN', 'SETTLING'].includes(target.state);
        const stopped = item.state === 'UNAVAILABLE' && item.resultId && targetActivity?.recordedRoleRequestLimit ? summary.idleStatus : undefined;
        awaited.push({
            label, status: stoppedWaitStatus ?? (item.cleanupUnconfirmed ? uiText(locale, 'workRecovery.settlementUnconfirmed') :
                physical ? summary.resourceLabel : target.inputNeeded ? summary.navigatorSummary : stopped ?? (outcome ? uiText(locale, outcome) :
                    item.state === 'QUEUED' ? uiText(locale, 'task.awaitedQueued') : summary.idleStatus ?? summary.navigatorSummary)),
            attention: summary.attention || !!outcome
        });
    }
    for (const item of awaited) lines.push(uiText(locale, 'task.awaitedTarget', { target: item.label, status: item.status }));
    if (currentWait?.omitted) lines.push(uiText(locale, 'task.awaitedMore', { count: currentWait.omitted }));

    const goalAttention = ownGoal && ['WAITING_INPUT', 'BLOCKED', 'BUDGET_EXHAUSTED', 'INTERRUPTED'].includes(ownGoal.state);
    const waitAttention = !!currentWait?.settlementUnconfirmed || awaited.some(item => item.attention) || !!goalAttention || !!changeAttention ||
        view.inputNeeded || !!ordinaryWaitFailureLabel;
    const attention = view.state === 'UNKNOWN' || view.inputNeeded || !!goalAttention || !!changeAttention || !!relatedAttention || waitAttention;
    const waitCounts = currentWait && awaited.length > 1 ? uiText(locale, 'task.awaitedCounts', {
        running: currentWait.targets.filter(item => !item.cleanupUnconfirmed && ['QUEUED', 'RUNNING', 'WAITING'].includes(item.state) &&
            roster.some(other => other.conversationId === item.conversationId && other.workId === item.workId &&
                !other.archived && !other.deleted && (isActiveTaskConversation(other) || activeChildWorks?.has(other.workId ?? '')))).length,
        returned: currentWait.targets.filter(item => item.state === 'COMPLETE' && !item.cleanupUnconfirmed).length,
        stopped: currentWait.targets.filter(item => item.cleanupUnconfirmed || ['UNAVAILABLE', 'CANCELLED', 'RECOVERY_READY'].includes(item.state)).length,
    }) + ' · ' + uiText(locale, 'task.awaitedPending', {
        count: currentWait.targets.filter(item => !item.cleanupUnconfirmed &&
            !['COMPLETE', 'UNAVAILABLE', 'CANCELLED', 'RECOVERY_READY'].includes(item.state) &&
            !roster.some(other => other.conversationId === item.conversationId && other.workId === item.workId && !other.archived && !other.deleted &&
                (isActiveTaskConversation(other) || activeChildWorks?.has(other.workId ?? '')))).length
    }) : undefined;
    const waitingStatus = view.state !== 'WAITING' ? undefined : currentWait?.settlementUnconfirmed ? uiText(locale, 'task.waitSettlementUnconfirmed') :
        stoppedWaitStatus ?? (changeAttention ? changeSummary! : goalAttention ? goalSummary! : ordinaryWaitFailureLabel
            ? ordinaryWaitFailureLabel + (waitCounts
                ? ' · ' + waitCounts
                : liveWithOrdinaryFailure ? ' · ' + uiText(locale, 'task.otherDelegatedActive') : '') : (awaited.length
                    ?
                    (waitCounts ?? uiText(locale, 'task.awaiting', { targets: awaited.map(item => item.label).join(' · ') })) +
                    (awaited.length === 1 ? ' · ' + awaited[0]!.status : '') +
                    (currentWait?.omitted ? ' · ' + uiText(locale, 'task.awaitedMore', { count: currentWait.omitted }) : '')
                    : uiText(locale, 'activity.waiting')));
    // Keep physical/resource state first. A completed goal or old review-ready
    // record cannot replace unknown cleanup, a live response or archived state.
    const continuingGoal = ownGoal && !['COMPLETED', 'CANCELLED'].includes(ownGoal.state) ? goalSummary : undefined;
    const currentContext = changeAttention ? changeSummary : goalAttention ? goalSummary :
        roleSummary ?? checkSummary ?? preparationStatus ?? continuingGoal ?? (awaited.length ? waitingStatus : undefined);
    const recordedContext = changeSummary ?? goalSummary;
    const context = currentWait?.settlementUnconfirmed ? waitingStatus : relatedAttention ?? currentContext ?? relatedSummary ?? recordedContext;
    const idle = view.state === 'IDLE' && !view.archived && !view.deleted;
    const idleStatus = idle ? context : undefined;
    const idleOwnStatus = idle ? currentContext ?? recordedContext : undefined;
    const activeResponse = view.state === 'QUEUED' || view.state === 'RUNNING';
    const navigatorResource = stoppedWaitStatus ?? (!view.archived && !view.deleted && !view.inputNeeded && !checkSummary &&
        (activeResponse || view.state === 'IDLE' && !attention)
        ? navigatorRequestLabel ?? preparationStatus ?? (idle && relatedSummary ? relatedSummary : resourceLabel) : resourceLabel);
    return {
        resourceLabel,
        ...(preparationStatus ? { preparationStatus } : {}),
        ...(idleStatus ? { idleStatus } : {}),
        ...(idleOwnStatus ? { idleOwnStatus } : {}),
        lines,
        navigatorSummary: [navigatorResource, ...(view.inputNeeded ? [uiText(locale, 'pane.inputNeeded')] : []),
            ...(context && context !== navigatorResource ? [context] : [])].join(' · '),
        attention,
        ...(savedGoalRequest ? { savedGoalRequest: true as const } : {}),
        ...(waitingStatus === undefined ? {} : { waitAttention, waitingStatus }),
        ...(stoppedWaitStatus === undefined ? {} : { stoppedWaitStatus }),
    };
}

/** Re-read current facts once at settlement; never let an older outcome claim a newer state. */
export function managedChangeCompletionNotice(prior: Pick<ChangeView, 'workId' | 'epoch' | 'phase' | 'planVersion' | 'planningFailure' | 'providerFailure' | 'roleRequestLimit'>,
    current: ChangeView,
    activity: TaskPresentationInput['changeActivity'], resource: ConversationView, locale: UiLocale, resume?: ManagedResume): string | undefined {
    if (prior.workId !== current.workId || prior.epoch !== current.epoch || prior.phase !== current.phase ||
        !activity || activity.workId !== current.workId || activity.recordedPhase !== current.phase ||
        (resumedWork(resource, resume) ?? resource.workId) !== current.workId || resource.state !== 'IDLE' || resource.inputNeeded || activity.activationPending ||
        current.ownerActivation === 'pending' || !['ACTIVE', 'DELIVERED'].includes(activity.state))
        return undefined;
    const context = modelContextPresentation(current.modelContextFailure, current.workId, locale);
    if (context) return context.summary;
    if (current.roleRequestLimit) {
        if (!sameJson(prior.roleRequestLimit, current.roleRequestLimit) ||
            !sameJson(activity.recordedRoleRequestLimit, current.roleRequestLimit)) return undefined;
        return roleRequestLimitPresentation(current.roleRequestLimit, current.workId, locale)?.summary;
    }
    if (current.providerFailure) {
        if (!sameJson(prior.providerFailure, current.providerFailure) ||
            !sameJson(activity.recordedProviderFailure, current.providerFailure)) return undefined;
        return providerFailurePresentation(current.providerFailure.usageLimit, current.workId, locale)?.summary;
    }
    if (current.planningFailure) {
        if (!isDeepStrictEqual(prior.planningFailure, current.planningFailure) ||
            !isDeepStrictEqual(activity.recordedPlanningFailure, current.planningFailure))
            return undefined;
        return planningFailurePresentation(current.planningFailure, current.workId, locale)?.summary;
    }
    if (current.phase === 'PLAN_READY' && current.blocked.length === 0)
        return current.planVersion && current.planVersion === prior.planVersion ? uiText(locale, 'task.change.planAccepted') : undefined;
    return current.reviewReady ? uiText(locale, 'task.change.reviewRecorded') :
        inspectStoppedResult(recordedStopLabel(current.phase, locale) ?? uiText(locale, 'task.change.stopped'), locale);
}
