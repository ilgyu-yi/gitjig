import type { ObservationResult, RuntimeProfile } from '../controller/types.js';
import { localCheckNeedsRecovery, type LocalCheckView } from '../controller/local-checks.js';
import { availableWorkAllowance } from './work-allowance-presentation.js';
import { appendObservation, quoteIdentity, quoteText } from './inspection-text.js';
import { translator, uiText, type UiLocale } from './i18n.js';

export function isLocalCheckUnallocated(result: Pick<ObservationResult, 'status' | 'exitCode' | 'cleanup'>): boolean {
    return result.status === 'unavailable' && result.exitCode === null && result.cleanup === 'not-allocated';
}

/** The returned attempt only; command success is not current source/index correspondence. */
export function localCheckResultText(result: ObservationResult, command: string, locale: UiLocale = 'en',
    { surface = 'result', evidenceAvailable = false }: { surface?: 'result' | 'retained' | 'candidate'; evidenceAvailable?: boolean } = {}): string {
    const t = translator(locale);
    const commandText = quoteText(command);
    const success = result.status === 'succeeded' && result.exitCode === 0 && result.cleanup === 'removed';
    const cleanupKnown = ['removed', 'not-allocated'].includes(result.cleanup);
    const unallocated = isLocalCheckUnallocated(result);
    const preparation = !unallocated ? undefined : result.captureRef === null
        ? { title: uiText(locale, 'localCheck.resultWithoutSnapshot'), next: uiText(locale, 'localCheck.resultBeforeSnapshotNext') }
        : result.captureRef ? { title: uiText(locale, 'localCheck.resultUnallocated'), next: uiText(locale, 'localCheck.resultBeforeAllocationNext') }
            : undefined;
    const status = !cleanupKnown ? t('localCheck.result.cleanup') : success
        ? t('localCheck.result.success')
        : result.status === 'failed' && result.cleanup === 'removed' && Number.isInteger(result.exitCode) && result.exitCode !== 0 ? t('localCheck.result.failed')
            : result.status === 'cancelled' ? t('localCheck.result.cancelled')
                : preparation?.title ?? t('localCheck.result.unavailable');
    const next = surface === 'candidate' ? t('localEvidence.candidateCheckHistorical') :
        !cleanupKnown ? t('localCheck.result.cleanupNext') :
            preparation?.next ?? (result.actualCwd === '/scratch' ? t('localCheck.result.scratch') :
                evidenceAvailable ? t('localCheck.result.evidenceNext') :
                    surface === 'result' && !success ? t('localCheck.result.reviewFailure') : undefined);
    return [status,
        t('localCheck.result.exitAndCleanup', { exit: result.exitCode ?? t('localCheck.result.valueUnavailable'), cleanup: result.cleanup }),
        t('localCheck.result.locator', { work: result.workId, run: result.runId }),
        ...(next ? [next] : []),
        ...(success ? ['stdout', 'stderr'] as const : ['stderr', 'stdout'] as const).flatMap(name => {
            const output = result[name];
            if (!output) return [];
            const text = quoteText(output);
            const preview = text.length <= 2000 ? text : text.slice(0, 2000) + '\n' +
                t(surface === 'result' ? 'localCheck.result.outputReceipt' : 'localCheck.result.outputDetails');
            return [t(name === 'stdout' ? 'localCheck.result.stdout' : 'localCheck.result.stderr', { output: preview })];
        }),
        t('localCheck.result.cwd', { cwd: quoteText(result.actualCwd) }),
        t('localCheck.result.sourceScope'),
        t('localCheck.result.verificationScope'),
        ...(surface === 'result' ? [t('localCheck.result.receiptNext')] : []),
        t('localCheck.result.command', {
            command: commandText.length > 4000
                ? commandText.slice(0, 4000) + '\n' + t('localCheck.result.commandShortened')
                : commandText
        }),
    ].join('\n\n');
}

const runtimeLabels = {
    dockerBinary: 'runtime.dockerExecutableName', dockerContext: 'runtime.install.context', dockerConfigDirectory: 'localCheck.review.privateConfig',
    image: 'localCheck.review.image', uid: 'localCheck.review.uid', gid: 'localCheck.review.gid', memoryMiB: 'localCheck.review.memory',
    cpus: 'localCheck.review.cpus', pidsLimit: 'localCheck.review.pids', scratchMiB: 'localCheck.review.scratch',
    maxOutputBytes: 'localCheck.review.output', defaultTimeoutMs: 'localCheck.review.timeout',
} as const;
function runtimeLines(runtime: RuntimeProfile | null, locale: UiLocale) {
    if (!runtime) return [uiText(locale, 'localCheck.review.unavailable')];
    return Object.entries(runtime).map(([key, value]) => {
        const label = Object.hasOwn(runtimeLabels, key) ? uiText(locale, runtimeLabels[key as keyof typeof runtimeLabels]) : key;
        return `${label}: ${typeof value === 'string' ? quoteText(value) : String(value)}`;
    });
}
interface CheckReviewInput {
    projectId: string;
    command: string;
    cwd: string;
    nextAttemptRuntime: RuntimeProfile;
    scope: string;
}
interface NewCheckReview extends CheckReviewInput {
    executionAllowance: number;
    workId?: never;
}
interface ResumedCheckReview extends CheckReviewInput {
    workId: string;
    state: string;
    epoch: number;
    allowance: LocalCheckView['allowance'];
    previousRuntime: RuntimeProfile | null;
    protectionChange?: LocalCheckView['protectionChange'];
    executionAllowance?: never;
}
type CheckReview = NewCheckReview | ResumedCheckReview;

/** Consequential review must show the entire exact command and execution route. */
export function localCheckReviewText(view: CheckReview, locale: UiLocale = 'en'): string {
    const resume = view.workId !== undefined, t = translator(locale);
    const text = [
        t(resume ? 'localCheck.review.resumeLead' : 'localCheck.review.newLead'),
        t('localCheck.review.operands', { project: quoteText(view.projectId), command: quoteText(view.command), cwd: view.cwd }),
        t(view.cwd === '/work' ? 'localCheck.review.workScope' : 'localCheck.review.scratchScope'),
        ...(resume ? [
            t('localCheck.review.original', { work: quoteText(view.workId), state: view.state }),
            ...(view.protectionChange ? [t('localCheck.history.protection', view.protectionChange)] : []),
            t('localCheck.history.allowance', view.allowance.execution),
        ] : [t('localCheck.review.newAllowance', { limit: view.executionAllowance })]),
        '', t('localCheck.review.active'), ...runtimeLines(view.nextAttemptRuntime, locale),
        ...(resume ? ['', t('localCheck.review.historical'), ...runtimeLines(view.previousRuntime, locale)] : []),
        '', view.scope, t('localCheck.review.next'),
    ].join('\n');
    if (text.length > 36000)
        throw Error(t('localCheck.review.oversize'));
    return appendObservation(text, view);
}

/** Recorded prerequisites for presenting evidence actions. The controller verifies correspondence. */
export function offersLocalCheckEvidence(view: LocalCheckView): boolean {
    const { result, latestRun } = view;
    return !view.unsettled && view.state === 'DELIVERED' && view.cwd === 'work' &&
        result?.status === 'succeeded' && result.exitCode === 0 && result.cleanup === 'removed' && result.actualCwd === '/work' &&
        !!latestRun && latestRun.runId === result.runId && latestRun.resultId === result.resultId && latestRun.phase === 'SETTLED' &&
        latestRun.reservation === 'consumed' && latestRun.cleanup === 'removed' && latestRun.command === view.command;
}

export function localCheckResumeHold(view: LocalCheckView, locale: UiLocale): string | undefined {
    if (localCheckNeedsRecovery(view))
        return uiText(locale, 'localCheck.resumeRecovery');
    if (!availableWorkAllowance(view.allowance.execution))
        return uiText(locale, 'localCheck.resumeExhausted');
    if (Buffer.byteLength(view.command) > 32768)
        return uiText(locale, 'localCheck.resumeCommandBound');
}

export function localCheckHistoryNotes(view: LocalCheckView, locale: UiLocale) {
    const t = translator(locale);
    return {
        protection: view.protectionChange ? t('localCheck.history.protection', view.protectionChange) : undefined,
        interruption: view.recoveredInterruption || view.protectionChange && view.latestRun?.reservation === 'released'
            ? t(view.latestRun?.reservation === 'released' ? 'localCheck.history.released' : 'localCheck.history.charged') : undefined,
        earlier: view.result && view.result.runId !== view.latestRun?.runId ? t('localCheck.history.earlier') : undefined,
    };
}

export function localCheckHistoryText(view: LocalCheckView, runtime: RuntimeProfile | null, locale: UiLocale = 'en', evidenceAvailable = false): string {
    const t = translator(locale);
    const resumeHold = localCheckResumeHold(view, locale);
    const { protection, interruption, earlier } = localCheckHistoryNotes(view, locale);
    const { result, latestRun } = view;
    const { consumed, reserved, limit } = view.allowance.execution;
    return appendObservation([
        t('localCheck.history.lead'),
        t('localCheck.history.state', { state: view.state }),
        ...(protection ? [protection] : []),
        ...(interruption ? [interruption] : []),
        ...(resumeHold ? [resumeHold] : []),
        t('localCheck.history.command', { command: quoteIdentity(view.command), cwd: view.cwd }),
        t('localCheck.history.allowance', { consumed, reserved, limit }),
        ...(earlier ? [earlier] : []),
        result
            ? t('localCheck.history.result',
                { status: result.status, exit: result.exitCode ?? t('localCheck.result.valueUnavailable'), cleanup: result.cleanup })
            : t('localCheck.history.noResult'),
        t('localCheck.history.locator',
            {
                work: quoteIdentity(view.workId), attempt: latestRun ? quoteIdentity(latestRun.runId) : t('localCheck.history.none'),
                result: result ? quoteIdentity(result.runId) : t('localCheck.history.none')
            }),
        ...(evidenceAvailable ? [t('localCheck.evidenceNext')] : []),
        t('localCheck.history.runtime', { image: runtime ? quoteIdentity(runtime.image) : t('localCheck.history.notConfigured') }),
        t('localCheck.history.historicalRuntime'),
    ].join('\n\n'), { ...view, nextAttemptRuntime: runtime });
}
