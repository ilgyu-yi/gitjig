import { parseUniqueJson } from '../workflow/json.js';
import { governedPageBytes, isGovernedDetailSize } from '../controller/governed-detail-format.js';
import { fullResultBytes, nativeResultBytes } from '../pi/conversation-result.js';
import { integrationOutcomeStatus } from './integration-presentation.js';
import { isGovernedSettlementUnconfirmed, recordedGovernedObservation, recordedOrdinaryOutcome } from './notice-result.js';
import { hasCleanCleanup } from './conversation-activity.js';
import { uiText, type UiLocale } from './i18n.js';
import { isSha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';

const phases = ['PREPARED', 'REFRESHED', 'RESERVED', 'INVOKING', 'CONFIRMED', 'REFUSED', 'UNKNOWN'] as const;
const transports = ['not-started', 'native-success', 'native-rejection', 'uncertain', null] as const;
const observations = ['contains-integration', 'not-observed', 'unknown'] as const;
const conversationStates = ['IDLE', 'QUEUED', 'RUNNING', 'SETTLING', 'WAITING', 'UNKNOWN', 'ARCHIVED'] as const;
const goalStates = ['READY', 'ACTIVE', 'REVIEWING', 'PAUSED', 'WAITING_INPUT', 'WAITING_DEPENDENCY', 'BLOCKED',
    'BUDGET_EXHAUSTED', 'INTERRUPTED', 'COMPLETED', 'CANCELLED'] as const;
const stoppedWork = ['BLOCKED', 'INTERRUPTED', 'CANCELLED'] as const;

const oneOf = <T>(items: readonly T[], value: unknown): value is T => items.some(item => item === value);
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9-]{1,128}$/u.test(value);
const revision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const keys = (value: Record<string, unknown>, allowed: readonly string[]) => Object.keys(value).every(key => allowed.includes(key));
const handles = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 32 &&
    value.every(id) && new Set(value).size === value.length;

function resultPage(args: Record<string, unknown>, body: Record<string, unknown>, locale: UiLocale) {
    const detail = body.kind === 'governed-work-detail-page/v2' ? 'governed-work-detail/v2'
        : body.kind === 'governed-work-detail-page/v1' ? 'governed-work-detail/v1' : undefined;
    if ((!detail && body.kind !== 'conversation-result-page/v1') ||
        !keys(args, ['resultId', 'detail', 'cursor', 'fingerprint']) || !id(body.resultId) || args.resultId !== body.resultId ||
        (detail ? args.detail !== detail || body.hashAlgorithm !== undefined
            : args.detail !== undefined || !revision(args.cursor) || body.hashAlgorithm !== 'sha256') ||
        !keys(body, ['kind', 'resultId', 'fingerprint', 'bytes', 'cursor', 'nextCursor', 'encoding', 'hashAlgorithm', 'text']) ||
        !isSha256(body.fingerprint) || args.fingerprint !== body.fingerprint ||
        body.cursor !== (args.cursor ?? 0) || !revision(body.cursor) || !revision(body.bytes) ||
        (detail ? !isGovernedDetailSize(detail, body.bytes) : body.bytes === 0 || body.bytes > fullResultBytes) || body.cursor >= body.bytes ||
        body.encoding !== 'utf8' || typeof body.text !== 'string' ||
        body.nextCursor !== null && (!revision(body.nextCursor) || body.nextCursor <= body.cursor || body.nextCursor >= body.bytes)) return;
    const end = body.nextCursor ?? body.bytes;
    // The governed detail reader caps raw page payloads at 4 KiB independently.
    const pageBytes = Buffer.byteLength(body.text);
    if (pageBytes !== Number(end) - body.cursor || pageBytes > (detail ? governedPageBytes : nativeResultBytes) ||
        jsonByteLength(body) > nativeResultBytes) return;
    return uiText(locale, 'tool.detailPage');
}

function resultSummary(args: Record<string, unknown>, body: Record<string, unknown>, locale: UiLocale) {
    const result = record(body.result), full = record(body.fullJSON);
    if (body.kind !== 'conversation-result-summary/v1' || !keys(args, ['resultId']) || args.resultId !== body.resultId ||
        !id(body.resultId) || !result || !full || typeof full.fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(full.fingerprint) ||
        !revision(full.bytes) || full.bytes <= nativeResultBytes || full.bytes > fullResultBytes || full.cursor !== 0 ||
        full.encoding !== 'utf8' || full.hashAlgorithm !== 'sha256' || !revision(result.blockerCount)) return;
    const outcome = record(result.outcome);
    if (typeof outcome?.cleanup === 'string' && !hasCleanCleanup(outcome.cleanup))
        return uiText(locale, 'task.resource.UNKNOWN');
    const governed = record(result.recordedResult);
    // This transport retains the recorded phase separately from the assessed
    // phase. The exact work's retained state suffices to warn about cleanup.
    if (isGovernedSettlementUnconfirmed(result.phase) ||
        id(body.workId) && governed?.workId === body.workId && typeof governed.recordedPhase === 'string' &&
        typeof governed.reviewReady === 'boolean' && isGovernedSettlementUnconfirmed(governed.state))
        return uiText(locale, 'task.resource.UNKNOWN');
    if (outcome?.status === 'unavailable' || outcome?.failure)
        return uiText(locale, 'notice.outcomeUnavailable');
    if (oneOf(['interrupted', 'cancelled', 'waiting'] as const, outcome?.status))
        return uiText(locale, `response.${outcome.status}`);
    if (result.blockerCount > 0 || result.phase === 'BLOCKED') return uiText(locale, 'delegated.blocked');
    if (oneOf(['INTERRUPTED', 'CANCELLED'] as const, result.phase))
        return uiText(locale, 'tool.workState', { state: result.phase });
    if (result.phase === 'REFUSED') return uiText(locale, 'integration.notice.refused');
    // A transport summary deliberately omits fields; it cannot establish completion.
    return uiText(locale, 'tool.resultSummary');
}

function effectStatus(body: Record<string, unknown>, locale: UiLocale): string | undefined {
    const { phase, transportOutcome, observedOutcome, lastAttempt } = body;
    if (!id(body.operationId) || !id(body.workId) || !id(body.targetId) || !oneOf(phases, phase) ||
        !oneOf(transports, transportOutcome) || !oneOf(observations, observedOutcome) ||
        !keys(body, ['operationId', 'workId', 'targetId', 'phase', 'previousOperationId', 'candidateVersion', 'expectedBase',
            'headCommit', 'integrationCommit', 'receiptIds', 'transportOutcome', 'observedOutcome', 'lastAttempt', 'blocked', 'nextAction']) ||
        !(body.candidateVersion === null || id(body.candidateVersion)) ||
        !['expectedBase', 'headCommit', 'integrationCommit'].every(key => body[key] === null ||
            typeof body[key] === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(body[key] as string)) ||
        !Array.isArray(body.receiptIds) || !body.receiptIds.every(id) || !Array.isArray(body.blocked) ||
        !body.blocked.every(reason => typeof reason === 'string') || typeof body.nextAction !== 'string' ||
        lastAttempt !== undefined && lastAttempt !== 'no-launch') return;
    if (phase === 'CONFIRMED' && observedOutcome !== 'contains-integration')
        return;
    return integrationOutcomeStatus({
        phase, transportOutcome, observedOutcome,
        ...(lastAttempt === 'no-launch' ? { lastAttempt } : {})
    }, locale);
}

function publicationStatus(value: Record<string, unknown>, locale: UiLocale): string | undefined {
    const { resultId, conversationId, workId, result, version, publicationHash } = value;
    const body = record(result);
    if (value.kind !== undefined || !id(resultId) || !id(conversationId) || !id(workId) || !body ||
        (version !== 1 && version !== 2) || typeof publicationHash !== 'string' || !/^[a-f0-9]{64}$/u.test(publicationHash) ||
        !Array.isArray(value.audience) || (value.assignmentId !== null && !id(value.assignmentId)) ||
        (body.conversationId !== undefined && body.conversationId !== conversationId)) return;
    if (body.status === 'unavailable' && id(body.operationId) && typeof body.error === 'string')
        return uiText(locale, 'notice.outcomeUnavailable');
    if (body.workId !== workId) return;
    if (id(body.operationId)) return effectStatus(body, locale);
    if (body.kind === 'governed-work-observation/v1')
        return recordedGovernedObservation(body, locale)?.outcome;
    if (body.kind === undefined && body.conversationId === conversationId && id(body.runId) &&
        typeof body.cleanup === 'string' && oneOf(['delivered', 'interrupted', 'cancelled', 'waiting', 'unavailable'], body.status)) {
        return recordedOrdinaryOutcome(body, locale) ?? uiText(locale, 'notice.outcomeUnavailable');
    }
}

/** A folded line describes one recognized native receipt.
 * Unknown or contradictory shapes keep the original SDK preview. */
export function nativeToolResultSummary(call: { id: string; name: string; arguments: unknown },
    result: { toolCallId: string; toolName: string; isError: boolean; content: readonly { type: string; text?: string }[] } | undefined,
    locale: UiLocale): string | undefined {
    if (!result || result.toolCallId !== call.id || result.toolName !== call.name || result.isError !== false ||
        result.content.length !== 1) return;
    const [block] = result.content;
    if (block?.type !== 'text' || typeof block.text !== 'string' || Buffer.byteLength(block.text) > fullResultBytes) return;
    const args = record(call.arguments);
    if (!args) return;
    try {
        const body = record(parseUniqueJson(block.text));
        if (!body) return;
        switch (call.name) {
            case 'effect_inspect':
            case 'effect_reconcile':
                if (keys(args, ['operationId']) && args.operationId === body.operationId)
                    return effectStatus(body, locale);
                return;
            case 'conversation_result':
                if (body.kind === 'governed-work-detail-page/v1' || body.kind === 'governed-work-detail-page/v2' || body.kind === 'conversation-result-page/v1')
                    return resultPage(args, body, locale);
                if (body.kind === 'conversation-result-summary/v1') return resultSummary(args, body, locale);
                if (keys(args, ['resultId']) && args.resultId === body.resultId)
                    return publicationStatus(body, locale);
                return;
            case 'conversation_status': {
                if (!id(args.conversationId) || args.conversationId !== body.conversationId ||
                    !oneOf(conversationStates, body.state) || !Array.isArray(body.assignments)) return;
                if (body.state === 'UNKNOWN')
                    return uiText(locale, 'tool.recordedStatus', { status: uiText(locale, 'task.resource.UNKNOWN') });
                if (isGovernedSettlementUnconfirmed(body.workState)) return uiText(locale, 'task.resource.UNKNOWN');
                if (oneOf(stoppedWork, body.workState)) return uiText(locale, 'tool.workState', { state: body.workState });
                if (body.workState !== null && !oneOf(['ACTIVE', 'DELIVERED'], body.workState)) return;
                if (body.originalRecovery || body.descendantRecovery || body.assignments.some(item => {
                    const assignment = record(item);
                    return !assignment || assignment.ownerAction || assignment.resumeOwnerAction || assignment.reentryOwnerAction ||
                        assignment.resultAvailable === false || oneOf(['UNAVAILABLE', 'RECOVERY_READY', 'CANCELLED'], assignment.state);
                })) return;
                if (body.recordedResult !== undefined) {
                    const recorded = record(body.recordedResult);
                    if (recorded?.state === 'unavailable') return uiText(locale, 'notice.outcomeUnavailable');
                    const snapshot = record(recorded?.snapshot), summary = record(snapshot?.recordedResult);
                    if (recorded?.state !== 'available' || recorded.temporalScope !== 'publication-only' ||
                        snapshot?.kind !== 'governed-work-observation/v1' || !id(body.workId) || snapshot.workId !== body.workId ||
                        summary?.workId !== body.workId) return;
                    const observation = recordedGovernedObservation(snapshot, locale);
                    // An assessed cleanup overlay can differ from the lower
                    // recorded phase; it never establishes historical readiness.
                    if (observation?.settlementUnconfirmed || summary.recordedPhase === snapshot.phase && summary.reviewReady === snapshot.reviewReady)
                        return observation?.outcome;
                    return;
                }
                return uiText(locale, 'tool.recordedStatus', { status: uiText(locale, `task.resource.${body.state}`) });
            }
            case 'goal_status':
                if (keys(args, []) && id(body.goalId) && revision(body.revision) && body.revision > 0 &&
                    oneOf(goalStates, body.state) && typeof body.attempts === 'string' && /^\d+\/\d+$/u.test(body.attempts))
                    return uiText(locale, 'tool.recordedStatus', { status: uiText(locale, `goal.state.${body.state}`) });
                return;
            case 'conversation_assign':
            case 'conversation_resume_assignment': {
                if (!id(body.assignmentId) || !id(body.conversationId) ||
                    args.conversationId !== undefined && args.conversationId !== body.conversationId ||
                    args.assignmentId !== undefined && args.assignmentId !== body.assignmentId) return;
                if (body.accepted === false && body.instructionsAccepted === false && body.state === 'owner-action-required' && record(body.ownerAction))
                    return uiText(locale, 'tool.ownerActionRequired');
                if (!keys(body, ['assignmentId', 'conversationId', 'workId', 'directionRevision', 'accepted', 'reentry', 'wait']) ||
                    body.accepted !== true || !revision(body.directionRevision) ||
                    body.workId !== undefined && !id(body.workId) || body.reentry !== undefined && body.reentry !== true) return;
                const wait = record(body.wait), waitHandles = wait?.resultHandles;
                if (body.wait !== undefined && (!wait || !keys(wait, ['resultHandles']) ||
                    !handles(waitHandles) || waitHandles.length !== 1 || waitHandles[0] !== body.assignmentId)) return;
                return uiText(locale, 'tool.assignmentAccepted');
            }
            case 'conversation_integrate':
            case 'conversation_merge':
            case 'conversation_publish':
            case 'conversation_publish_contribution':
                if (keys(body, ['operationId', 'assignmentId', 'conversationId', 'state', 'reauthorized', 'receiptId']) &&
                    id(body.operationId) && id(body.assignmentId) && id(body.conversationId) && body.state === 'QUEUED' &&
                    (body.reauthorized === undefined && body.receiptId === undefined || body.reauthorized === true && id(body.receiptId)))
                    return uiText(locale, 'tool.operationQueued');
                return;
            case 'conversation_wait': {
                if (!keys(body, ['waiting', 'resultHandles', 'capacityRelease']) || body.waiting !== true ||
                    body.capacityRelease !== 'after actual native settlement and cleanup') return;
                const actual = body.resultHandles, expected = args.resultHandles;
                if (handles(actual) && handles(expected) && actual.length === expected.length &&
                    actual.every((value, index) => value === expected[index]))
                    return uiText(locale, 'task.resource.WAITING');
            }
        }
    } catch { /* Optional presentation of unsupported receipts falls back to native output. */ }
}
