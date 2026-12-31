import { plainTerminalText } from './chrome.js';
import { hasCleanCleanup, responseOutcome } from './conversation-activity.js';
import { escapeJsonControls } from './inspection-text.js';
import { recordedQuotaPresentation } from './planning-failure-presentation.js';
import type { ApplicationModelRole } from '../app/model-roles.js';
import { providerUsageLimitRole, validProviderReset } from '../workflow/provider-failure.js';
import { uiText, type UiLocale } from './i18n.js';
import type { ConversationTurnResult } from '../controller/interaction-types.js';
import { changeBlockerText, changeNextAction } from '../controller/change-next-action.js';
import { asRecord } from '../shared/values.js';

export function roleNoticeText(id: string, role: ApplicationModelRole | undefined, locale: UiLocale) {
    if (role) return uiText(locale, 'notice.roleLinked', { role: uiText(locale, `model.roleName.${role}`), id: id.slice(-6) });
}

/** Keep delivery order within each group. Routine links should not displace
 * a result or a new owner direction in the unread chooser. */
export function noticePriority(notice: { kind?: string; linkedRole?: ApplicationModelRole }) {
    if (notice.kind === 'result-ready' || notice.kind === 'owner-direction-changed') return 0;
    return notice.linkedRole ? 2 : 1;
}

interface PublishedNoticeResult {
    resultId: string;
    conversationId: string;
    workId: string | null;
    result: unknown;
}

const identity = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9-]{1,128}$/u.test(value);
const ordinaryStatuses: ReadonlySet<unknown> = new Set<ConversationTurnResult['status']>(['delivered', 'interrupted', 'cancelled', 'waiting', 'unavailable']);
const effectPhases: ReadonlySet<unknown> = new Set(['PREPARED', 'REFRESHED', 'RESERVED', 'INVOKING', 'CONFIRMED', 'REFUSED', 'UNKNOWN']);
const summaryLine = (value: unknown): string => typeof value === 'string' && value.length <= 240
    ? plainTerminalText(value).replace(/\n/gu, ' ').trim() : '';

export function recordedGovernedOutcome(phase: string, reviewReady: boolean, uncertain: boolean, locale: UiLocale): string {
    return uiText(locale, uncertain ? 'task.resource.UNKNOWN' : phase === 'BLOCKED' ? 'delegated.blocked' :
        phase === 'REVIEW_READY' && reviewReady ? 'delegated.ready' : 'delegated.partial');
}

export function isGovernedSettlementUnconfirmed(state: unknown): boolean {
    return state === 'UNKNOWN' || state === 'QUARANTINED';
}

/** Interpret the saved observation without consulting current work or formatting its raw details. */
export function recordedGovernedObservation(body: Record<string, unknown>, locale: UiLocale) {
    if (body.kind !== 'governed-work-observation/v1' || !identity(body.workId) ||
        typeof body.phase !== 'string' || typeof body.reviewReady !== 'boolean') return;
    const summary = asRecord(body.recordedResult);
    const matchingSummary = summary?.workId === body.workId && summary.recordedPhase === body.phase ? summary : undefined;
    const settlementUnconfirmed = isGovernedSettlementUnconfirmed(body.state) || isGovernedSettlementUnconfirmed(matchingSummary?.state);
    return {
        matchingSummary, settlementUnconfirmed,
        outcome: recordedGovernedOutcome(body.phase, body.reviewReady, settlementUnconfirmed, locale)
    };
}

export function recordedOrdinaryOutcome(body: Record<string, unknown>, locale: UiLocale): string | undefined {
    if (body.kind !== undefined || body.operationId !== undefined || !identity(body.runId) ||
        !ordinaryStatuses.has(body.status) || !identity(body.cleanup)) return;
    const status = body.status as ConversationTurnResult['status'];
    const clean = hasCleanCleanup(body.cleanup);
    const contradictsDelivery = status === 'delivered' && (
        (typeof body.failure === 'string' && !!body.failure.trim()) ||
        asRecord(body.answer)?.state === 'unavailable' || asRecord(body.coordinatorReport)?.state === 'unavailable');
    if (clean && contradictsDelivery) return uiText(locale, 'notice.outcomeUnavailable');
    return status === 'unavailable' && clean
        ? uiText(locale, 'notice.responseUnavailable') : responseOutcome({ status, cleanup: body.cleanup }, locale);
}

/** The summary describes the captured publication and links to existing inspection only. */
export function noticeResultPresentation(publication: PublishedNoticeResult, locale: UiLocale, continuation?: string) {
    const body = asRecord(publication.result);
    const work = identity(publication.workId) ? publication.workId : undefined;
    let outcome = uiText(locale, 'notice.outcomeUnavailable');
    let command = work ? '/work ' + work : undefined;
    const inspection = [uiText(locale, 'notice.inspectWork'), work ? '/work ' + work : '/work'];
    const notes: string[] = [];
    let reason: unknown;
    if (body && work && body.workId === work && (body.conversationId === undefined || body.conversationId === publication.conversationId)) {
        const governed = recordedGovernedObservation(body, locale);
        const ordinary = body.conversationId === publication.conversationId ? recordedOrdinaryOutcome(body, locale) : undefined;
        if (governed) {
            const { matchingSummary, settlementUnconfirmed } = governed;
            outcome = governed.outcome;
            const reset = matchingSummary?.providerUsageLimitReset;
            const affectedRole = providerUsageLimitRole(matchingSummary?.providerUsageLimitRole);
            const quota = !settlementUnconfirmed && body.phase === 'BLOCKED' && !body.reviewReady && (reset === null || validProviderReset(reset))
                ? recordedQuotaPresentation(reset, work, locale, affectedRole) : undefined;
            const blockers = matchingSummary?.blocked ?? body.blocked;
            if (quota)
                notes.push(quota.title, quota.details);
            else
                reason = Array.isArray(blockers) ? blockers[0] : undefined;
            const pendingFindings = matchingSummary?.pendingFindings;
            if (typeof pendingFindings === 'number' && Number.isSafeInteger(pendingFindings) && pendingFindings > 0)
                notes.push(uiText(locale, 'result.pendingFindings', { count: pendingFindings }));
            const clarification = asRecord(matchingSummary?.planningClarification), count = clarification?.questionCount;
            if (identity(clarification?.outputId) && typeof count === 'number' && Number.isSafeInteger(count) && count > 0) {
                const key = clarification.stage === 'review'
                    ? 'result.reviewClarification'
                    : clarification.stage === 'source-fit' ? 'result.sourceFitClarification' : 'result.planningClarification';
                notes.push(uiText(locale, key, { count }), uiText(locale, `${key}Source`, { id: clarification.outputId }));
            }
            const recordedAction = summaryLine(matchingSummary?.nextAction ?? body.nextAction);
            const legacyScope = Array.isArray(blockers) && blockers.some(value =>
                typeof value === 'string' && changeBlockerText(value) !== value);
            const recordedState = matchingSummary?.state ?? body.state;
            const guidance = settlementUnconfirmed || quota ? '' : legacyScope
                ? changeNextAction(work, typeof recordedState === 'string' ? recordedState : 'ACTIVE', body.phase as string, recordedAction) : recordedAction;
            if (guidance)
                notes.push(uiText(locale, 'result.recordedNextAction', { action: guidance }));
        } else if (ordinary) {
            outcome = ordinary;
            reason = body.failure;
        } else if (body.kind === undefined && body.runId === undefined && identity(body.operationId) && effectPhases.has(body.phase)) {
            command = `/repo operation ${body.operationId} ${work}`;
            if (body.phase === 'CONFIRMED' && body.observedOutcome !== 'unknown') {
                outcome = uiText(locale, 'notice.operationConfirmed');
            } else if (body.phase === 'RESERVED' && body.transportOutcome === null && asRecord(body.ownerHandoff)) {
                outcome = uiText(locale, 'merge.record.awaitOwner');
            } else if (body.phase === 'REFUSED' && body.transportOutcome === null && identity(asRecord(body.sourceAdvanceRequired)?.runId)) {
                outcome = uiText(locale, 'merge.record.sourceAdvance');
                notes.push(uiText(locale, 'merge.record.sourceAdvanceGuide'));
            } else {
                outcome = uiText(locale, body.phase === 'REFUSED' ? 'notice.operationRefused' : 'notice.operationUnconfirmed');
            }
            if (body.transportOutcome === 'uncertain')
                inspection.unshift(uiText(locale, 'notice.transportUncertain'));
            inspection.unshift(uiText(locale, 'notice.inspectOperation'), body.operationId);
            reason = Array.isArray(body.blocked) ? body.blocked[0] : undefined;
        }
    }
    const diagnostic = summaryLine(typeof reason === 'string' ? changeBlockerText(reason) : reason);
    if (diagnostic) notes.unshift(uiText(locale, 'notice.recordedReason', { reason: diagnostic }));
    const text = [outcome, ...inspection, ...(continuation ? [continuation] : []), ...notes, '',
        uiText(locale, 'notice.resultIdentity', { id: publication.resultId }), '',
        uiText(locale, 'notice.rawDetails'), escapeJsonControls(JSON.stringify(publication.result, null, 2) ?? '')].join('\n');
    return { text, command };
}
