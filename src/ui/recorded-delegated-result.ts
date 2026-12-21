import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import type { DelegatedRequestFailure, DescendantGovernedStop, DescendantAssignmentStop, RecordedDelegatedResults } from '../controller/conversation-results.js';
import type { Controller } from '../controller/controller.js';
import { uiText, type UiLocale } from './i18n.js';
import { recordedGovernedOutcome } from './notice-result.js';
import { recordedQuotaPresentation, roleRequestLimitPresentation } from './planning-failure-presentation.js';
import { plainTerminalText } from './chrome.js';

export type DelegatedStop = DelegatedRequestFailure | DescendantGovernedStop;
type RecordedResult = RecordedDelegatedResults['entries'][number];
export type DelegatedRecovery = DelegatedStop | RecordedResult;
type WaitTargets = NonNullable<ReturnType<Controller['inspectConversationWait']>>['targets'];
type WaitTarget = WaitTargets[number];
type AssignmentIdentity = Pick<WaitTarget, 'assignmentId' | 'conversationId' | 'workId'>;
type WaitFailure = AssignmentIdentity & Pick<DelegatedRequestFailure, 'resultId' | 'waitAssignmentId' | 'currentWait'>;
type RecoveryPresentation = {
    record?: DelegatedRecovery | undefined;
    input?: boolean;
    interrupted?: boolean | undefined;
    planningQuestion?: boolean;
    assignmentStop?: DescendantAssignmentStop | undefined;
    stoppedWait?: WaitTarget | undefined;
    continuationBlocked?: 'parent' | 'delegated' | undefined;
    confirm: string;
};
const isStoppedResult = (entry: RecordedResult) => entry.uncertain ||
    !!entry.assignmentState || entry.phase === 'BLOCKED' && !entry.reviewReady;

function sameAssignment(left: AssignmentIdentity, right: AssignmentIdentity): boolean {
    return left.assignmentId === right.assignmentId && left.conversationId === right.conversationId && left.workId === right.workId;
}
function matchesWaitingFailure(failure: WaitFailure, target: WaitTarget): boolean {
    if (failure.waitAssignmentId) {
        return failure.currentWait === true && target.assignmentId === failure.waitAssignmentId && target.state === 'WAITING';
    }
    return target.state === 'UNAVAILABLE' && sameAssignment(failure, target) && target.resultId === failure.resultId;
}

export function hasRecordedDelegatedStop(view: RecordedDelegatedResults | undefined): boolean {
    return !!(view?.ordinaryFailures?.length || view?.requestFailures?.length || view?.descendantStops?.length || view?.descendantWaitStops?.length ||
        view?.directAssignmentStops?.length || view?.descendantAssignmentStops?.length || view?.descendantContinuationFailures?.length ||
        view?.entries.some(isStoppedResult));
}
export function ordinaryDelegatedFailureText(entry: NonNullable<RecordedDelegatedResults['ordinaryFailures']>[number], locale: UiLocale) {
    return uiText(locale, entry.reason === 'response-timeout' ? 'delegated.responseTimeout'
        : entry.reason === 'report-required' ? 'delegated.reportRequired' : 'delegated.executionUnavailable');
}
/** A display-only stop in this exact accepted wait; never a retry/reentry operand. */
export function currentOrdinaryWaitFailures(view: RecordedDelegatedResults | undefined, wait: ReturnType<Controller['inspectConversationWait']>) {
    if (!wait || wait.settlementUnconfirmed) return [];
    return view?.ordinaryFailures?.filter(failure => wait.targets.some(target => matchesWaitingFailure(failure, target))) ?? [];
}
export function stoppedDelegatedWaitTargets(wait: ReturnType<Controller['inspectConversationWait']>, recorded?: RecordedDelegatedResults): WaitTargets {
    if (!wait) return recorded?.directAssignmentStops ?? [];
    if (wait.settlementUnconfirmed) return [];
    const direct = wait.targets.filter(target => target.cleanupUnconfirmed || ['UNAVAILABLE', 'CANCELLED', 'RECOVERY_READY'].includes(target.state));
    const nested = (recorded?.descendantWaitStops ?? []).filter(target => !wait.targets.some(item => item.assignmentId === target.assignmentId));
    return [...direct, ...nested];
}

export function delegatedWaitStatus(target: WaitTarget & { direct?: true }, locale: UiLocale): string {
    if (target.cleanupUnconfirmed) {
        const stopped = target.direct && target.workId && target.state === 'UNAVAILABLE';
        return uiText(locale, stopped ? 'delegated.executionStoppedUnconfirmed' : 'workRecovery.settlementUnconfirmed');
    }
    if (target.state === 'CANCELLED') return uiText(locale, 'task.awaitedCancelled');
    if (target.state === 'RECOVERY_READY') return uiText(locale, 'task.awaitedRecovery');
    return uiText(locale, target.direct ? 'delegated.executionStopped' : 'task.awaitedUnavailable');
}
export function originalStoppedCandidateText(candidate: 'present' | 'absent' | 'unknown' | undefined, locale: UiLocale): string {
    return uiText(locale, candidate === 'present'
        ? 'delegated.originalCandidate'
        : candidate === 'absent' ? 'delegated.originalNoCandidate' : 'delegated.originalCandidateUnknown');
}

/** A current no-result WAIT may select only its exact host-proven direct stop.
 * This is inspection/navigation, never current retry or assignment authority. */
export function matchingDirectStoppedWait(view: RecordedDelegatedResults | undefined, targets: WaitTargets | undefined) {
    return targets?.find(target => target.state === 'UNAVAILABLE' && !target.resultId && !!target.workId &&
        view?.directAssignmentStops?.some(stop => stop.direct === true && stop.state === 'UNAVAILABLE' && sameAssignment(stop, target)));
}

/** An exact current wait takes priority over unrelated retained results. */
export function recommendedDelegatedRecovery(view: RecordedDelegatedResults | undefined, targets: WaitTargets | undefined): DelegatedRecovery | undefined {
    if (!view || view.unavailable || view.omitted || view.waitReviewUnavailable) return;
    const candidates: DelegatedRecovery[] = [
        ...(view.requestFailures ?? []), ...(view.descendantStops ?? []), ...view.entries.filter(entry => isStoppedResult(entry) &&
            !view.directAssignmentStops?.some(stop => stop.assignmentId === entry.assignmentId)),
    ];
    // Keep the last representation of each result in the established preference order above.
    const unique = [...new Map(candidates.map(entry => [entry.resultId, entry])).values()];
    if (targets) {
        if (view.descendantWaitStops?.length || view.descendantContinuationFailures?.length || targets.some(target => target.cleanupUnconfirmed)) return;
        const matching = unique.filter(entry => targets.some(target => matchesWaitingFailure(entry, target)));
        return matching.length === 1 ? matching[0] : undefined;
    }
    return unique.length === 1 ? unique[0] : undefined;
}
export function recordedDelegatedEvidence(entry: RecordedResult, locale: UiLocale, includeQuotaTitle = true) {
    return [
        roleRequestLimitPresentation(entry.roleRequestLimit, entry.workId, locale)?.summary,
        includeQuotaTitle && entry.providerUsageLimitReset !== undefined ? uiText(locale, 'planningFailure.quotaTitle') : undefined,
        uiText(locale, entry.candidateVersion ? 'delegated.candidate' : 'delegated.noCandidate'),
        uiText(locale, 'delegated.checks', { count: entry.formalChecks }),
    ].filter((line): line is string => line !== undefined);
}
export function delegatedStopText(entry: DelegatedStop, locale: UiLocale) {
    if ('stop' in entry) {
        const status = uiText(locale, entry.stop === 'unconfirmed' ? 'delegated.recordedUnconfirmed'
            : entry.stop === 'provider-limit' ? 'planningFailure.quotaTitle' : 'delegated.blocked');
        const quota = entry.stop === 'provider-limit' && entry.providerUsageLimitReset !== undefined
            ? recordedQuotaPresentation(entry.providerUsageLimitReset, entry.workId, locale, entry.providerUsageLimitRole) : undefined;
        return {
            label: status + ' · #' + entry.assignmentId.slice(0, 8),
            details: quota?.details ?? ''
        };
    }
    const role = 'roleRequestLimit' in entry ? roleRequestLimitPresentation(entry.roleRequestLimit, entry.workId, locale) : undefined;
    const summary = role?.summary ?? uiText(locale, 'requestLimit.title',
        { limit: 'limit' in entry ? entry.limit : entry.roleRequestLimit.requestLimit.limit });
    const name = entry.label ? truncateToWidth(plainTerminalText(entry.label).replace(/\s+/gu, ' ').trim(), 18, '…') : '';
    return {
        label: summary + ' · ' + (name ? name + ' · ' : '') + '#' + entry.assignmentId.slice(0, 8),
        details: role?.details ?? uiText(locale, 'requestLimit.recovery', { work: entry.workId })
    };
}

function delegatedActionText(recovery: RecoveryPresentation | undefined, commandKey: string | undefined, locale: UiLocale) {
    if (!commandKey || !recovery) return undefined;
    const keys = { key: commandKey, confirm: recovery.confirm };
    if (recovery.interrupted) return uiText(locale, 'delegated.inputInterruptedKey', keys);
    if (recovery.input) return uiText(locale, 'delegated.inputKey', keys);
    if (recovery.continuationBlocked === 'parent') return uiText(locale, 'delegated.continuationBlockedKey', keys);
    if (recovery.continuationBlocked === 'delegated') return uiText(locale, 'delegated.nestedContinuationKey', keys);
    return uiText(locale, recovery.record ? 'delegated.recoveryKey' : 'delegated.resultListKey', keys);
}

function recordedEntryLines(entry: RecordedResult, locale: UiLocale, width: number, compact: boolean, commandKey?: string, action?: string) {
    const title = uiText(locale, 'delegated.recorded', { id: entry.assignmentId.slice(0, 8) });
    const stage = recordedGovernedOutcome(entry.phase, entry.reviewReady, entry.uncertain, locale) +
        (entry.assignmentState && entry.phase === 'PLANNING' && !entry.uncertain ? ' · ' + uiText(locale, 'task.stage.planning') : '');
    const stopped = entry.assignmentState && !entry.uncertain ? delegatedWaitStatus({
        assignmentId: entry.assignmentId, conversationId: entry.conversationId, workId: entry.workId,
        state: entry.assignmentState, direct: true,
    }, locale) : undefined;
    const outcome = stopped ? stopped + ' · ' + stage : stage;
    const joinedTitle = title + ' · ' + outcome;
    const shortTitle = 'gitjig · ' + outcome;
    const joinedWidth = visibleWidth(joinedTitle);
    const shortWidth = visibleWidth(shortTitle);
    const fitsFullTitle = joinedWidth <= width;
    const fitsShortTitle = shortWidth <= width;
    const heading = !compact && fitsFullTitle ? joinedTitle : fitsShortTitle ? shortTitle : stopped ? 'gitjig · ' + stopped : outcome;
    const lines = [heading];
    if (stopped && joinedWidth > width && shortWidth > width) lines.push(stage);
    if (!compact && heading !== joinedTitle) lines.push(title);

    const evidence = recordedDelegatedEvidence(entry, locale);
    const joinedFacts = evidence.join(' · ');
    if (visibleWidth(joinedFacts) <= width) lines.push(joinedFacts);
    else lines.push(...evidence);
    const routes = '/result --delegated · /work ' + entry.workId;
    lines.push(action || (visibleWidth(routes) <= width ? routes : '/result --delegated · /work'));
    if (!action && commandKey && !compact) lines.push(uiText(locale, 'delegated.keepDraftCommand', { key: commandKey }));
    return lines;
}

/** Host-owned recorded facts, independent of assistant prose and current eligibility. */
export function recordedDelegatedResultText(view: RecordedDelegatedResults | undefined, locale: UiLocale, width: number, compact = false, commandKey?: string,
    recovery?: RecoveryPresentation): string {
    const selected = recovery?.record;
    const entry = selected && 'assignmentProof' in selected ? selected : view?.entries.find(item => item.uncertain) ??
        view?.entries.find(item => item.roleRequestLimit) ?? view?.entries[0];
    const lines: string[] = [];
    const failure = selected && !('assignmentProof' in selected) ? selected : view?.requestFailures?.[0] ?? view?.descendantStops?.[0];
    const ordinary = view?.ordinaryFailures?.[0];
    const directStop = recovery ? view?.directAssignmentStops?.find(stop => stop.assignmentId === recovery.stoppedWait?.assignmentId)
        : view?.directAssignmentStops?.[0];
    const unpublished = recovery ? recovery.assignmentStop : view?.descendantAssignmentStops?.[0];
    const action = delegatedActionText(recovery, commandKey, locale);
    if (recovery?.interrupted) lines.push(uiText(locale, 'delegated.inputInterrupted'));
    if (recovery?.planningQuestion) lines.push(uiText(locale, 'delegated.planningQuestion'));
    if (recovery?.stoppedWait)
        lines.push(delegatedWaitStatus(recovery.stoppedWait, locale) + ' · #' + recovery.stoppedWait.assignmentId.slice(0, 8));
    else if (directStop)
        lines.push(delegatedWaitStatus(directStop, locale) + ' · #' + directStop.assignmentId.slice(0, 8));
    if (directStop) lines.push(uiText(locale, 'delegated.noPublishedResult'), originalStoppedCandidateText(directStop.candidate, locale));
    if (unpublished) lines.push(delegatedWaitStatus(unpublished, locale) + ' · #' + unpublished.assignmentId.slice(0, 8),
        uiText(locale, 'delegated.noPublishedResult'), originalStoppedCandidateText(unpublished.candidate, locale),
        uiText(locale, 'delegated.originalCoordinator', { id: '#' + unpublished.coordinatorConversationId.slice(0, 8) }));
    if (view?.waitReviewUnavailable) lines.push(uiText(locale, 'delegated.waitUnverified'));
    if (ordinary && !selected && !failure && (!entry || entry.reviewReady && !entry.uncertain && !entry.roleRequestLimit)) {
        lines.push(ordinaryDelegatedFailureText(ordinary, locale),
            ...(ordinary.coordinatorConversationId ? [uiText(locale, 'delegated.nestedOrdinarySummary')] : []),
            action || '/result --delegated');
    } else if (failure && (failure === selected || !entry?.uncertain && !entry?.roleRequestLimit)) {
        lines.push(delegatedStopText(failure, locale).label, action || '/result --delegated');
    } else if (entry) {
        lines.push(...recordedEntryLines(entry, locale, width, compact, commandKey, action));
    }
    if (!view) lines.push(uiText(locale, 'delegated.listUnavailable'));
    else if (view.unavailable) lines.push(uiText(locale, 'delegated.unavailable'));
    if (view && (view.omitted || view.entries.length + (view.ordinaryFailures?.length ?? 0) + (view.requestFailures?.length ?? 0) + (view.descendantStops?.length ?? 0) +
        (view.descendantWaitStops?.length ?? 0) + (view.directAssignmentStops?.length ?? 0) + (view.descendantAssignmentStops?.length ?? 0) > 1))
        lines.push(uiText(locale, 'delegated.more'));
    if (!entry && !failure && !ordinary && (directStop || unpublished || action || !view || view.unavailable || view.omitted || view.waitReviewUnavailable))
        lines.push(action || (directStop || unpublished || view?.waitReviewUnavailable ? '/result --delegated' : '/work'));
    return lines.map(line => truncateToWidth(line, Math.max(1, width), '…')).join('\n');
}
