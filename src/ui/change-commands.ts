import { matchesExternalModel } from '../controller/model-choice.js';
import { unescapeLeadingSlash } from '../controller/input-context.js';
import { isPlainRequest } from './entry-guidance.js';
import { isRecordedChangeStageSelector } from '../controller/change-next-action.js';
import { folderCopyLimitation } from './reviewed-folder-copy.js';
import { openCopiedProject, type CopiedProjectEntry } from './copied-project.js';
import type { CopyableDraft } from './new-conversation.js';
import { isDeepStrictEqual } from 'node:util';
import { stripTerminalSequences, truncateToWidth } from '@earendil-works/pi-tui';
import { modelContextPresentation } from './model-context-presentation.js';
import { producerFailurePresentation } from './planning-failure-presentation.js';
import type { Controller } from '../controller/controller.js';
import type { ApplicationModels } from '../app/models.js';
import type { ApplicationAccounts } from '../app/accounts.js';
import type { PiModelSelection } from '../pi/session.js';
import type { ChangeView } from '../controller/change-types.js';
import { managedStartExecutionHold } from '../controller/work-recovery.js';
import type { HostCommand, HostCommandContext, HostCommandExecutor, HostCommandOutcome } from './host-commands.js';
import { captureResultDelivery } from './result-delivery.js';
import { hasResultFileComparison, inspectResultFiles } from './result-file-comparison.js';
import { retainedOperationCommand } from './repository-commands.js';
import { ContextAssignmentUnavailable } from '../controller/context-coordination.js';
import { inspectDepletedContinuationAllowance, workAllowanceText } from './work-allowance-presentation.js';
import { workflowCriteriaNextAction } from './criteria-refresh.js';
import { changeCaseValuesText, changeResultText, scopeFailureText, showsAcceptedPlan, showsCaseComparison, showsPendingResultFollowup } from './change-result.js';
import { showInspectionText, showReviewAction, showReviewText, type ReviewPageHost } from './exact-review.js';
import { translator, uiText, type UiLocale } from './i18n.js';
import { conversationDisplayIdentity, plainTerminalText } from './chrome.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { noticeResultPresentation, recordedGovernedOutcome } from './notice-result.js';
import {
    delegatedStopText, delegatedWaitStatus, ordinaryDelegatedFailureText, originalStoppedCandidateText, recordedDelegatedEvidence,
    stoppedDelegatedWaitTargets, type DelegatedStop
} from './recorded-delegated-result.js';
import { escapeDisplayControls, escapeJsonControls, quoteText } from './inspection-text.js';
import { ProjectSourceError, readProjectSource, sameProjectDirectory, type ProjectSourceIdentity } from './project-source.js';
import { ownerActivationGuidance } from './startup-guidance.js';
import { inspectWorkResumeEntry, workOriginLifecycle } from './work-resume-entry.js';
import { inspectOriginalPrerequisites, workOriginGuidance, workRecoveryGuidance } from './work-recovery-guidance.js';
import { ApplicationStartup } from '../app/startup.js';
import { observeRecovery } from './recovery-navigation.js';
import { acceptsSingleLineInput } from './product-input.js';
import { defaultDevelopmentPolicy } from '../controller/development-allowance.js';
import { developmentAllowanceText, developmentPolicyText } from './development-allowance.js';
interface ChangeHost extends UiChoiceHost, ReviewPageHost {
    execute?: HostCommandExecutor;
    copiedProject?: CopiedProjectEntry;
    controller: Controller;
    isCurrent(target: string): boolean;
    locale?(target: string): UiLocale;
    controls?: {
        models?: ApplicationModels;
        accounts?: ApplicationAccounts;
        model?: PiModelSelection;
        input(title: string, value: string, description?: string, pasteIssue?: string): Promise<string | undefined>;
        draft(target: string): string;
        copyableDraft?(target: string, text: string): CopyableDraft | undefined;
        notice(text: string): void;
        prepareProjectSourceCheck?(target: string): (() => void) | undefined;
        activateSource(target: string): Promise<void>;
        activateDelegatedReply?(target: string, source: string): Promise<void>;
        activateDelegatedReview?(target: string, source: string): Promise<void>;
        launch(target: string, task: Promise<ChangeView>, workId?: string, submission?: HostCommandContext['submission']): void;
    };
}
type ResultHost = Omit<ChangeHost, 'controls'> & {
    controls?: Pick<NonNullable<ChangeHost['controls']>, 'activateSource' | 'activateDelegatedReply' | 'notice'>;
};

/** Read and route one exact recorded result without nesting its containing work menu. */
export async function reviewChangeResult(host: ResultHost, id: string, target: string, sourceGuard: () => void, {
    context, fromWork = false, capture, explicitId = false, delegatedPlanning = false,
}: {
    context?: HostCommandContext | undefined; fromWork?: boolean; capture?: ReturnType<typeof captureResultDelivery>; explicitId?: boolean;
    delegatedPlanning?: boolean
} = {}) {
    const locale = host.locale?.(target) ?? 'en', t = translator(locale);
    let captured = capture;
    try {
        captured ??= captureResultDelivery(host.controller, id, { checkStderr: true, locale });
    } catch (error) {
        if (explicitId && observeRecovery(() => Boolean(host.controller.inspectChangeActivity(id))) === false)
            throw error;
    }
    if (!captured) {
        sourceGuard();
        await host.show(t('result.workUnavailable', { work: escapeDisplayControls(id) }), t('result.workUnavailableBody'));
        sourceGuard();
        return 'cancelled';
    }
    if (captured.workId !== id)
        throw Error(t('result.changed'));
    const { execute, controls } = host;
    const acceptedPlan = showsAcceptedPlan(captured.result);
    const pendingFollowup = execute && controls && showsPendingResultFollowup(captured.result);
    const resumable = !captured.result.reviewReady && !captured.result.workflowCriteriaHold &&
        ['ACTIVE', 'BLOCKED', 'INTERRUPTED'].includes(captured.result.state);
    const inspectContinuation = () => {
        if (pendingFollowup) {
            const work = host.controller.inspectWorkRecovery(id);
            const entry = inspectWorkResumeEntry(host.controller, work, true);
            return {
                live: entry.live, allowanceHold: entry.allowanceHold,
                developmentHold: entry.developmentHold,
                heldResumeAvailable: work.state === 'DELIVERED' && entry.resumeAvailable,
                originLifecycle: workOriginLifecycle(entry.origin)
            };
        }
        const live = resumable && host.controller.hasLiveChangeOperation(id);
        const allowanceHold = resumable && !live
            ? inspectDepletedContinuationAllowance(host.controller, id, captured.result.sharedAllowance) : undefined;
        let developmentHold: string | undefined;
        if (resumable) {
            try { developmentHold = host.controller.inspectChangeDevelopmentAllowance(id).allowance.hold ?? undefined; }
            catch { developmentHold = 'Original development allowance evidence unavailable'; }
        }
        return { live, allowanceHold, developmentHold };
    };
    const continuation = inspectContinuation();
    const readInstructions = () => !delegatedPlanning && captured.result.heldDirections
        ? observeRecovery(() => host.controller.inspectPendingOwnerInstructions(id, target)) : undefined;
    const instructions = readInstructions();
    const fresh = () => {
        sourceGuard();
        captured.assertCurrent();
        if (!isDeepStrictEqual(inspectContinuation(), continuation) || !!mergeHistory !== hasMergeHistory() ||
            !isDeepStrictEqual(readInstructions(), instructions))
            throw Error(t('result.changed'));
    };
    const comparisonAvailable = showsCaseComparison(captured.result);
    const fileComparisonAvailable = !delegatedPlanning && hasResultFileComparison(captured.result);
    const replyTarget = captured.result.planningClarification?.reply?.conversationId;
    const item = (value: string, label: string) => ({ value, label });
    const openWork = item('/work ' + id, t('result.recovery'));
    const copyCompatibility = captured.result.candidate?.copyCompatibility ?? 'unavailable';
    const deliveryAvailable = !!execute && !delegatedPlanning && captured.result.reviewReady;
    const folderCopyAvailable = deliveryAvailable && copyCompatibility === 'supported';
    const deliveryActions = deliveryAvailable ? [
        ...(folderCopyAvailable ? [item('/save folder ' + id, t('copy.new'))] : []),
        item('/save ' + id, t('result.saveBranch')), item('/repo deliver ' + id, t('result.reviewDelivery')),
        ...(copyCompatibility !== 'supported' ? [item('copy-limits', t('copy.limits'))] : []),
    ] : [];
    const saveHistory = execute &&
        host.controller.listSourceSnapshotOperations({ workId: id, limit: 1 }).operations.length
        ? item('/save history ' + id, t('save.workHistory')) : undefined;
    const copies = execute ? observeRecovery(() => host.controller.listReviewedFolderCopies(id)) : [];
    const copyHistory = execute && copies?.length !== 0
        ? item('/save folder-history ' + id, t('copy.history')) : undefined;
    const copiedProject = host.copiedProject && copies?.some(copy => copy.state === 'COPIED') && !delegatedPlanning &&
        !host.controller.inspectConversation(target).role ? item('copied-project', t('copy.project')) : undefined;
    const deliveryHistory = execute &&
        host.controller.listIntegrations({ workId: id, limit: 1 }).operations.length
        ? item('/repo deliver ' + id + ' history', t('result.deliveryHistory')) : undefined;
    const preparedDelivery = () => {
        const candidate = captured.result.candidate;
        if (!execute || delegatedPlanning || !captured.result.reviewReady || !candidate)
            return;
        return observeRecovery(() => {
            const c = host.controller;
            const { operations, nextCursor } = c.listIntegrations({ workId: id, limit: 1 });
            const entry = operations[0];
            if (nextCursor !== null || operations.length !== 1 || entry?.state !== 'RETAINED' ||
                entry.workId !== id || entry.projectId !== captured.projectId || entry.recordedPhase !== 'RESERVED')
                return;
            const original = c.inspectRetainedIntegration(entry.operationId);
            const view = original.view;
            if (!isDeepStrictEqual(original.entry, entry) || !view || view.operationId !== entry.operationId ||
                view.workId !== id || view.targetId !== entry.targetId || view.phase !== 'RESERVED' ||
                view.transportOutcome !== null || view.observedOutcome !== 'not-observed' ||
                view.candidateVersion !== candidate.versionId || !view.expectedBase || !view.headCommit || !view.integrationCommit)
                return;
            return { entry, view };
        });
    };
    const preparedAction = item('prepared-delivery', t('result.preparedDelivery'));
    const hasMergeHistory = () => !!execute && host.controller.listMerges({ workId: id, limit: 1 }).operations.length > 0;
    const mergeHistory = hasMergeHistory() ? item('/repo merge ' + id + ' history', t('result.mergeHistory')) : undefined;
    const questionStage = captured.result.planningClarification?.stage;
    const reply = item('reply', t(questionStage === 'review'
        ? 'result.reviewClarificationReply'
        : questionStage === 'source-fit' ? 'result.sourceFitClarificationReply' : 'result.planningClarificationReply'));
    const canReply = () => !!controls && !!replyTarget && !host.controller.getNativeHandle(replyTarget);
    const actions = (prepared = false) => delegatedPlanning && execute ? [...(canReply() ? [reply] : []), openWork] : [
        ...(instructions?.entries.length ? [item('instructions', t('result.readInstructions'))] : []),
        ...(comparisonAvailable
            ? [item('case-values', t('result.check.caseValuesAction'))] : []),
        ...(execute ? [
            ...(canReply() ? [reply] : []),
            ...(prepared ? [preparedAction] : []),
            ...deliveryActions,
            ...(saveHistory ? [saveHistory] : []),
            ...(copyHistory ? [copyHistory] : []),
            ...(copiedProject ? [copiedProject] : []),
            ...(deliveryHistory ? [deliveryHistory] : []),
            ...(mergeHistory ? [mergeHistory] : []),
            ...(controls && !continuation.live && !continuation.developmentHold && captured.result.replanKind
                ? [item('/change replan ' + id, t(`change.${captured.result.replanKind}ReplanAction`))] : []),
            ...(controls && !continuation.developmentHold &&
                (continuation.heldResumeAvailable || acceptedPlan && !continuation.live && !continuation.allowanceHold)
                ? [item('/change resume ' + id, t('result.reviewResume'))] : []),
            ...(!fromWork ? [openWork] : []),
        ] : []),
        ...(fileComparisonAvailable ? [item('changed-files', t('result.fileChanges'))] : []),
    ];
    const soleWorkInspection = (available: ReturnType<typeof actions>) =>
        !acceptedPlan && available.length === 1 && available[0] === openWork;
    const position = { scrollTop: 0 };
    while (true) {
        fresh();
        const offeredPrepared = preparedDelivery();
        const offered = actions(!!offeredPrepared);
        const directRecovery = soleWorkInspection(offered);
        const text = changeResultText(captured.result, locale, fromWork, comparisonAvailable, {
            ...continuation,
            instructionsAvailable: !!instructions?.entries.length,
            directRecovery, deliveryAvailable, folderCopyAvailable, saveHistoryAvailable: !!saveHistory,
            preparedDeliveryAvailable: !!offeredPrepared,
            deliveryHistoryAvailable: !!deliveryHistory,
            mergeHistoryAvailable: !!mergeHistory,
        });
        let openActions = false;
        await host.show(t('result.title'), text, offered.length ? {
            label: directRecovery ? openWork.label : t('result.openActions'),
            run: async () => { openActions = true; },
        } : undefined, position);
        if (!openActions)
            return;
        fresh();
        const prepared = preparedDelivery();
        const available = actions(!!prepared);
        if (!available.length || directRecovery && !soleWorkInspection(available))
            continue;
        const action = directRecovery ? openWork.value :
            await chooseUiItem(host, t('result.nextTitle') + '\n' + t('result.nextScope', { work: id, project: captured.projectId }),
                [item('back', t('result.returnToResult')), ...available]);
        fresh();
        if (!action || action === 'back')
            continue;
        if (action === 'instructions' && instructions) {
            const sections = [t('result.instructionScope')];
            if (instructions.omitted) sections.push(t('result.instructionOmitted', { count: instructions.omitted }));
            for (const entry of instructions.entries) {
                sections.push([
                    t('result.direction.owner', { revision: entry.directionRevision }),
                    ...(entry.withdrawn ? [t('result.instructionWithdrawn')] : []),
                    quoteText(entry.text),
                ].join('\n'));
            }
            await showInspectionText(host, t('result.readInstructions'), sections.join('\n\n'), fresh, escapeDisplayControls(id), locale);
            continue;
        }
        if (action === 'copied-project' && copiedProject && host.copiedProject && copies) {
            const outcome = await openCopiedProject(host, host.copiedProject, target, id, copies, locale, () => {
                sourceGuard();
                captured.assertWorkCurrent();
            });
            if (outcome === 'cancelled' && host.isCurrent(target)) continue;
            return outcome;
        }
        if (action === 'copy-limits') {
            const reason = copyCompatibility === 'supported' ? 'unavailable' : copyCompatibility;
            const limitation = folderCopyLimitation(reason, locale);
            await host.show(limitation.title, limitation.text); fresh(); continue;
        }
        if (action === 'case-values') {
            const details = captureResultDelivery(host.controller, id, { caseValues: true, locale });
            fresh();
            details.assertCurrent();
            await host.show(t('result.check.caseValuesAction'), changeCaseValuesText(details.result, locale), {
                label: t('result.returnToResult'),
                run: async () => { details.assertCurrent(); },
            });
            continue;
        }
        if (action === 'changed-files') {
            await inspectResultFiles(host, host.controller, captured.result, fresh, locale);
            continue;
        }
        if (!execute)
            return;
        if (action === 'reply') {
            if (!replyTarget || !controls || host.controller.getNativeHandle(replyTarget))
                throw Error(t('result.planningClarificationReplyChanged'));
            if (delegatedPlanning && controls.activateDelegatedReply) await controls.activateDelegatedReply(replyTarget, target);
            else await controls.activateSource(replyTarget);
            captured.assertCurrent();
            if (!host.isCurrent(replyTarget) || host.controller.getNativeHandle(replyTarget))
                throw Error(t('result.planningClarificationReplyChanged'));
            const replyLocale = host.locale?.(replyTarget) ?? locale;
            controls.notice(uiText(replyLocale, 'result.planningClarificationReplyHint', { action: uiText(replyLocale, 'input.keepFeedback') }));
            return 'completed';
        }
        let command = action;
        if (action === preparedAction.value) {
            if (!prepared || !isDeepStrictEqual(preparedDelivery(), prepared))
                throw Error(t('result.changed'));
            const { operationId, workId, targetId } = prepared.entry;
            const pinned = retainedOperationCommand(host.controller, operationId, workId, targetId);
            if (!pinned)
                throw Error(t('result.changed'));
            command = pinned;
        }
        const outcome = await execute(command, target, context);
        if (outcome !== 'cancelled' || !host.isCurrent(target))
            return outcome;
    }
}

/** Inspection is read-only; execution requires a separate, snapshot-bound owner action. */
function parseChangeArgument(argument: string) {
    if (argument === 'result --delegated')
        return { kind: 'browse' as const, action: 'result' as const, delegatedOnly: true };
    const match = /^(result|inspect|resume|replan|cancel|allowance)\s+(\S+)$/u.exec(argument);
    if (match)
        return { kind: 'work' as const, action: match[1] as 'result' | 'inspect' | 'resume' | 'replan' | 'cancel' | 'allowance', workId: match[2]! };
    const beginning = /^start(?:\s+([\s\S]+))?$/u.exec(argument);
    if (beginning)
        return { kind: 'start' as const, request: beginning[1] };
    if (argument === 'result' || argument === 'resume' || argument === 'cancel' || !argument)
        return { kind: 'browse' as const, action: (argument || 'inspect') as 'inspect' | 'result' | 'resume' | 'cancel' };
}

// Separate form text is local to the terminal. It carries no review or
// submission authority and must never replace the conversation editor.
export type WrittenRequests = Map<string, { project: string; generation: number; text: string }>;

export function changeCommands(host: ChangeHost, written: WrittenRequests = new Map()): HostCommand[] {
    const delegatedResult = async (target: string, sourceGuard: () => void, locale: UiLocale, context?: HostCommandContext, showEmpty = false): Promise<HostCommandOutcome | 'registry' | undefined> => {
        const read = () => host.controller.inspectRecordedDelegatedResults(target);
        const readWait = () => observeRecovery(() => host.controller.inspectConversationWait(target));
        const t = translator(locale), execute = host.execute;
        const recommended = showEmpty ? context?.delegatedRecovery : undefined;
        type Entry = ReturnType<typeof read>['entries'][number];
        type CoordinatorRoute = NonNullable<ReturnType<typeof read>['descendantCoordinatorRoutes']>[string];
        const coordinatorRoute = (resultId: string) => observeRecovery(read)?.descendantCoordinatorRoutes?.[resultId];
        const samePublication = (entry: Entry, chosen: Entry) =>
            entry.resultId === chosen.resultId && entry.assignmentId === chosen.assignmentId &&
            entry.conversationId === chosen.conversationId && entry.workId === chosen.workId &&
            entry.publicationHash === chosen.publicationHash && entry.assignmentProof === chosen.assignmentProof &&
            entry.assignmentState === chosen.assignmentState;
        const inspectSetup = (entry: Pick<Entry, 'workId' | 'conversationId'>) => observeRecovery(() => {
            const work = host.controller.inspectWorkRecovery(entry.workId);
            if (work.workId !== entry.workId || work.conversationId !== entry.conversationId) return;
            const resume = inspectWorkResumeEntry(host.controller, work, !!execute);
            return inspectOriginalPrerequisites({
                controller: host.controller, ...host.controls, ...host.controls?.model
                    ? { externalModel: host.controls.model } : {}
            }, work, resume, locale);
        });
        const currentWorkGuidance = (entry: Pick<Entry, 'workId' | 'conversationId'>) => observeRecovery(() => {
            const work = host.controller.inspectWorkRecovery(entry.workId);
            if (work.workId !== entry.workId || work.conversationId !== entry.conversationId) return;
            const { allowanceHold, allowanceUnsettled, live, origin, originBlocked } = inspectWorkResumeEntry(host.controller, work, !!execute);
            const originGuidance = workOriginGuidance(work, origin, originBlocked, locale);
            return [t('delegated.currentWork', { state: work.state }), ...(originGuidance ? [originGuidance] : []),
            ...workRecoveryGuidance(work, locale, allowanceHold, live, 'delegated-result', allowanceUnsettled)];
        });
        const visitAccountBlocker = (setup: ReturnType<typeof inspectSetup>) => {
            const blocker = setup?.accountBlocker;
            return blocker?.kind === 'conversation' && blocker.conversationId !== target && host.controls?.activateDelegatedReview
                ? blocker : undefined;
        };
        const openOriginal = async (entry: Pick<Entry, 'workId' | 'conversationId'>, command: string, fresh: () => unknown,
            setup: ReturnType<typeof inspectSetup>, route?: CoordinatorRoute & { resultId: string }) => {
            if (!execute) return 'cancelled';
            const accountBlocker = visitAccountBlocker(setup);
            if (!setup?.needsRuntime && !route && !accountBlocker) return execute(command, target, context);
            const choices = [{ value: 'back', label: t('result.back') }, { value: command, label: t('notice.inspectOriginal') },
            ...(route ? [{ value: 'coordinator', label: t('delegated.openCoordinator') }] : []),
            ...(accountBlocker ? [{ value: 'account-blocker', label: t('delegated.openAccountBlocker') }] : []),
            ...(setup?.needsRuntime ? [{ value: '/setup runtime', label: t('delegated.openRuntime') }] : [])];
            const action = await chooseUiItem(host, t('delegated.ownerActions'), choices);
            if (!action || action === 'back') return 'cancelled';
            if (action === command) {
                fresh();
                return execute(command, target, context);
            }
            if (action === 'coordinator' && route && host.controls?.activateDelegatedReview) {
                fresh();
                const latest = coordinatorRoute(route.resultId);
                if (latest?.proof !== route.proof || latest.conversationId !== route.conversationId)
                    throw Error(t('delegated.resultChanged'));
                await host.controls.activateDelegatedReview(route.conversationId, target);
                return 'completed';
            }
            const guard = () => {
                fresh();
                if (!isDeepStrictEqual(setup, inspectSetup(entry))) throw Error(t('delegated.resultChanged'));
            };
            if (action === 'account-blocker' && accountBlocker && host.controls?.activateDelegatedReview) {
                guard();
                await host.controls.activateDelegatedReview(accountBlocker.conversationId, target);
                return 'completed';
            }
            if (action !== '/setup runtime') return 'cancelled';
            guard();
            const startup = await ApplicationStartup.open(host.controller).captureInspection();
            guard();
            const delegatedSetupGuard = () => {
                guard();
                if (!startup.isCurrent()) throw Error(t('delegated.resultChanged'));
            };
            await execute('/setup runtime', target, { delegatedSetupGuard });
            fresh();
            return 'cancelled';
        };
        const reviewPlanningQuestion = async (entry: Entry | Extract<DelegatedStop, { stop: string }>, fresh: () => unknown) => {
            if (!entry.planningQuestion || !host.controller.hasCurrentDelegatedPlanningQuestion(entry))
                return undefined;
            const guard = () => {
                fresh();
                if (!host.controller.hasCurrentDelegatedPlanningQuestion(entry)) throw Error(t('delegated.resultChanged'));
            };
            guard();
            const capture = captureResultDelivery(host.controller, entry.workId, { checkStderr: true, locale });
            if (capture.result.planningClarification?.outputId !== entry.planningQuestion.outputId)
                throw Error(t('delegated.resultChanged'));
            return await reviewChangeResult(host, entry.workId, target, guard, { context, capture, delegatedPlanning: true }) ?? 'cancelled';
        };
        const inspect = async (chosen: Entry): Promise<HostCommandOutcome | undefined> => {
            const fresh = () => {
                sourceGuard();
                if (!(recommended ? recommended.isCurrent() : observeRecovery(read)?.entries.some(entry => samePublication(entry, chosen))))
                    throw Error(t('delegated.resultChanged'));
                const publication = host.controller.inspectConversationResult(chosen.resultId);
                if (publication.workId !== chosen.workId || publication.conversationId !== chosen.conversationId ||
                    publication.assignmentId !== chosen.assignmentId || publication.publicationHash !== chosen.publicationHash)
                    throw Error(t('delegated.resultChanged'));
                return publication;
            };
            const clarification = recommended ? await reviewPlanningQuestion(chosen, fresh) : undefined;
            if (clarification) return clarification;
            const position = { scrollTop: 0 };
            while (true) {
                const { text: recorded, command } = noticeResultPresentation(fresh(), locale);
                const setup = !chosen.reviewReady && (chosen.phase === 'BLOCKED' || chosen.assignmentState) && !chosen.uncertain
                    ? inspectSetup(chosen)
                    : undefined;
                const needsGuidance = !chosen.reviewReady && (chosen.phase === 'BLOCKED' || chosen.uncertain || !!chosen.assignmentState);
                const current = needsGuidance ? currentWorkGuidance(chosen) : undefined;
                const guidance = current ? [...current, ...(setup?.directions ?? []), t('delegated.currentNext'),
                ...(!chosen.uncertain ? [t('delegated.askCoordinator')] : [])]
                    : needsGuidance ? [t('workRecovery.guidanceUnavailable'), t('delegated.currentNext')] : [];
                const text = [
                    ...(chosen.assignmentState && !chosen.uncertain ? [delegatedWaitStatus({
                        assignmentId: chosen.assignmentId,
                        conversationId: chosen.conversationId, workId: chosen.workId, state: chosen.assignmentState, direct: true
                    }, locale)] : []),
                    ...(chosen.instructionPreview ? [t('delegated.originalRequest', { request: quoteText(chosen.instructionPreview) })] : []),
                    ...(guidance.length ? [t('delegated.assignmentIdentity', { id: chosen.assignmentId })] : []),
                    ...guidance,
                    ...(guidance.length ? [t('delegated.recordedStop')] : []),
                    ...recordedDelegatedEvidence(chosen, locale, false), recorded,
                ].join('\n');
                const title = t('delegated.resultTitle');
                if (!execute || !command) {
                    await host.show(title, text, undefined, position);
                    return;
                }
                if (!await showReviewAction(host, title, text, t(setup?.needsRuntime || visitAccountBlocker(setup)
                    ? 'result.openActions'
                    : 'notice.inspectOriginal'),
                    position))
                    return;
                fresh();
                const outcome = await reviewPlanningQuestion(chosen, fresh) ?? await openOriginal(chosen, command, fresh, setup);
                if (outcome !== 'cancelled' || !host.isCurrent(target))
                    return outcome;
            }
        };
        const inspectFailure = async (failed: DelegatedStop): Promise<HostCommandOutcome | undefined> => {
            const assertFailure = () => {
                sourceGuard();
                const latest = recommended ? undefined : observeRecovery(read);
                const stops = 'stop' in failed ? latest?.descendantStops : latest?.requestFailures;
                if (!(recommended ? recommended.isCurrent() : stops?.some(entry => isDeepStrictEqual(entry, failed))))
                    throw Error(t('delegated.resultChanged'));
            };
            if (recommended && 'stop' in failed) {
                const clarification = await reviewPlanningQuestion(failed, assertFailure);
                if (clarification) return clarification;
            }
            const { label: title, details: text } = delegatedStopText(failed, locale);
            const position = { scrollTop: 0 };
            while (true) {
                assertFailure();
                const route = host.controls?.activateDelegatedReview ? coordinatorRoute(failed.resultId) : undefined;
                const assigningView = route && observeRecovery(() => host.controller.inspectConversation(route.conversationId));
                const assigningName = assigningView && conversationDisplayIdentity(assigningView);
                const setup = 'stop' in failed && failed.stop === 'blocked' ? inspectSetup(failed) : undefined;
                const recorded = 'stop' in failed ? [
                    t('delegated.assignmentIdentity', { id: failed.assignmentId }), ...(currentWorkGuidance(failed) ?? [t('workRecovery.guidanceUnavailable')]),
                    ...(setup?.directions ?? []), t('delegated.currentNext'),
                    ...(text ? [t('delegated.recordedStop'), text] : []),
                ].join('\n') : text;
                const detail = [recorded, ...(route ? [t('delegated.originalCoordinator', { id: escapeDisplayControls(assigningName || route.conversationId) })]
                    : failed.waitAssignmentId ? [t('delegated.coordinatorUnavailable')] : [])].filter(Boolean).join('\n');
                if (!execute) {
                    await host.show(title, detail);
                    return 'completed';
                }
                const hasActions = route || setup?.needsRuntime || visitAccountBlocker(setup);
                if (!await showReviewAction(host, title, detail, t(hasActions ? 'result.openActions' : 'notice.inspectOriginal'), position)) return;
                assertFailure();
                const clarification = 'stop' in failed ? await reviewPlanningQuestion(failed, assertFailure) : undefined;
                const outcome = clarification ?? await openOriginal(failed, '/work ' + failed.workId, assertFailure, setup,
                    route ? { ...route, resultId: failed.resultId } : undefined);
                if (hasActions && outcome === 'cancelled' && host.isCurrent(target)) continue;
                if (clarification === 'cancelled' && host.isCurrent(target)) continue;
                if (!recommended || outcome !== 'cancelled' || !host.isCurrent(target))
                    return outcome;
            }
        };
        if (recommended) {
            const { record } = recommended;
            const outcome = await ('assignmentProof' in record ? inspect(record) : inspectFailure(record));
            return outcome ?? 'cancelled';
        }
        let focused: Entry | undefined;
        while (host.isCurrent(target)) {
            sourceGuard();
            const view = observeRecovery(read);
            const entries = view?.entries ?? [];
            const failures = [...(view?.requestFailures ?? []), ...(view?.descendantStops ?? [])];
            const ordinary = view?.ordinaryFailures ?? [];
            const unpublished = view?.descendantAssignmentStops ?? [];
            const wait = readWait();
            const hasCurrentResult = (item: ReturnType<typeof stoppedDelegatedWaitTargets>[number]) =>
                [...entries, ...failures, ...ordinary].some(result => result.assignmentId === item.assignmentId &&
                    result.conversationId === item.conversationId && result.workId === item.workId && result.resultId === item.resultId);
            const stops = stoppedDelegatedWaitTargets(wait, view).filter(item => item.cleanupUnconfirmed || !hasCurrentResult(item));
            const readWork = (id: string) => observeRecovery(() => host.controller.inspectDelegatedWaitWork(target, id));
            const originals = new Map(stops.map(item => [item.assignmentId, readWork(item.assignmentId)]));
            const hasChoices = entries.length || failures.length || ordinary.length || stops.length || unpublished.length;
            if (!showEmpty && view && !hasChoices && !view.unavailable && !view.omitted && !view.waitReviewUnavailable)
                return focused ? 'cancelled' : undefined;
            const warning = !view ? t('delegated.listUnavailable') : view.unavailable ? t('delegated.unavailable')
                : !hasChoices && !view.omitted && !view.waitReviewUnavailable ? t('delegated.empty') : undefined;
            const waitUnavailable = view?.waitReviewUnavailable;
            const title = [t('delegated.resultsTitle'), ...(waitUnavailable ? [t('delegated.waitUnverified')] : []), ...(warning ? [warning] : []),
            ...(view?.omitted ? [t('delegated.more')] : [])].join('\n');
            const choices = entries.map((entry, index) => {
                const prefix = entry.assignmentId.slice(0, 8);
                const shared = entries.some(other => other !== entry && other.assignmentId.startsWith(prefix));
                const instruction = stripTerminalSequences(truncateToWidth(plainTerminalText(entry.instructionPreview).replace(/\s+/gu, ' ').trim(), 34, '…'));
                const outcome = entry.assignmentState && !entry.uncertain ? delegatedWaitStatus({
                    assignmentId: entry.assignmentId,
                    conversationId: entry.conversationId, workId: entry.workId, state: entry.assignmentState, direct: true
                }, locale) + ' · ' +
                    recordedGovernedOutcome(entry.phase, entry.reviewReady, entry.uncertain, locale)
                    : recordedGovernedOutcome(entry.phase, entry.reviewReady, entry.uncertain, locale);
                const label = `#${prefix}${shared ? '/' + (index + 1) : ''} · ${instruction ? instruction + ' · ' : ''}${outcome}`;
                return { value: entry.resultId, label };
            });
            const initialValue = entries.find(entry => focused && samePublication(entry, focused))?.resultId;
            const picked = await chooseUiItem(host, title, [{ value: 'back', label: t('result.back') },
            ...(waitUnavailable ? [{ value: 'wait-unverified', label: t('delegated.waitUnverifiedAction') }] : []),
            ...stops.map(item => ({
                value: 'wait:' + item.assignmentId,
                label: delegatedWaitStatus(item, locale) + ' · #' + escapeDisplayControls(item.assignmentId)
            })),
            ...failures.map(entry => ({ value: 'failure:' + entry.resultId, label: delegatedStopText(entry, locale).label })),
            ...ordinary.map(entry => ({
                value: 'ordinary:' + entry.resultId,
                label: ordinaryDelegatedFailureText(entry, locale) + ' · #' + entry.assignmentId.slice(0, 8)
            })),
            ...unpublished.map(entry => ({
                value: 'unpublished:' + entry.assignmentId,
                label: delegatedWaitStatus(entry, locale) + ' · #' + entry.assignmentId.slice(0, 8)
            })),
            ...choices, { value: 'registry', label: t('delegated.browseChanges') }],
                initialValue);
            sourceGuard();
            if (picked === 'registry') return 'registry';
            if (!picked || picked === 'back') return 'cancelled';
            const unpublishedStop = unpublished.find(entry => 'unpublished:' + entry.assignmentId === picked);
            if (unpublishedStop) {
                const fresh = () => {
                    sourceGuard();
                    if (!observeRecovery(read)?.descendantAssignmentStops?.some(entry => isDeepStrictEqual(entry, unpublishedStop)))
                        throw Error(t('delegated.resultChanged'));
                };
                fresh();
                const details = [t('delegated.assignmentIdentity', { id: unpublishedStop.assignmentId }),
                t('delegated.noPublishedResult'), originalStoppedCandidateText(unpublishedStop.candidate, locale),
                t('delegated.originalCoordinator', { id: unpublishedStop.coordinatorConversationId }),
                t('delegated.unpublishedCoordinatorNext')].join('\n');
                if (!host.controls?.activateDelegatedReview) { await host.show(delegatedWaitStatus(unpublishedStop, locale), details); continue; }
                if (!await showReviewAction(host, delegatedWaitStatus(unpublishedStop, locale), details, t('delegated.openCoordinator'))) continue;
                fresh();
                await host.controls.activateDelegatedReview(unpublishedStop.coordinatorConversationId, target);
                return 'completed';
            }
            const ordinaryFailure = ordinary.find(entry => 'ordinary:' + entry.resultId === picked);
            if (ordinaryFailure) {
                const fresh = () => {
                    sourceGuard();
                    if (!observeRecovery(read)?.ordinaryFailures?.some(entry => isDeepStrictEqual(entry, ordinaryFailure)))
                        throw Error(t('delegated.resultChanged'));
                };
                fresh();
                const publication = host.controller.inspectConversationResult(ordinaryFailure.resultId);
                if (publication.assignmentId !== ordinaryFailure.assignmentId || publication.workId !== ordinaryFailure.workId ||
                    publication.conversationId !== ordinaryFailure.conversationId || publication.publicationHash !== ordinaryFailure.publicationHash)
                    throw Error(t('delegated.resultChanged'));
                const nested = ordinaryFailure.coordinatorConversationId !== undefined;
                const route = nested ? coordinatorRoute(ordinaryFailure.resultId) : undefined;
                if (route && route.conversationId !== ordinaryFailure.coordinatorConversationId)
                    throw Error(t('delegated.resultChanged'));
                const details = [...(ordinaryFailure.reason === 'response-timeout' ? [t('delegated.responseTimeoutLimit',
                    { seconds: (publication.result as { responseTimeout: { limitMs: number } }).responseTimeout.limitMs / 1000 })] : []),
                t('delegated.ordinaryFailurePreserved'),
                ...(nested
                    ? [t('delegated.nestedOrdinaryStopped'), t('delegated.originalCoordinator', { id: quoteText(ordinaryFailure.coordinatorConversationId!) }),
                    ...(!route ? [t('delegated.coordinatorUnavailable')] : [])]
                    : [t('delegated.ordinaryFailureNext')]),
                    '', ...(nested ? [t('delegated.assignmentIdentity', { id: escapeDisplayControls(ordinaryFailure.assignmentId) }),
                    t('delegated.nestedOrdinaryWorkIdentity', { id: escapeDisplayControls(ordinaryFailure.workId) }),
                    t('notice.resultIdentity', { id: escapeDisplayControls(ordinaryFailure.resultId) })]
                        : [noticeResultPresentation(publication, locale).text])].join('\n');
                if (!nested || !execute) {
                    await host.show(ordinaryDelegatedFailureText(ordinaryFailure, locale), details);
                    fresh();
                    continue;
                }
                if (!await showReviewAction(host, ordinaryDelegatedFailureText(ordinaryFailure, locale), details,
                    t(route ? 'result.openActions' : 'notice.inspectOriginal'))) { fresh(); continue; }
                fresh();
                const outcome = await openOriginal(ordinaryFailure, '/work ' + ordinaryFailure.workId, fresh, undefined,
                    route ? { ...route, resultId: ordinaryFailure.resultId } : undefined);
                if (outcome !== 'cancelled' || !host.isCurrent(target)) return outcome;
                continue;
            }
            if (picked === 'wait-unverified') {
                if (!observeRecovery(read)?.waitReviewUnavailable) throw Error(t('delegated.resultChanged'));
                await host.show(t('delegated.waitUnverified'), [
                    t('delegated.waitUnverifiedRecheck'), t('delegated.waitUnverifiedSupport'), escapeDisplayControls(target),
                ].join('\n'));
                continue;
            }
            const stopped = stops.find(item => 'wait:' + item.assignmentId === picked);
            if (stopped) {
                const assertWait = () => {
                    sourceGuard();
                    if (!isDeepStrictEqual(wait, readWait())) throw Error(t('delegated.resultChanged'));
                    if (!stoppedDelegatedWaitTargets(readWait(), observeRecovery(read)).some(current => isDeepStrictEqual(current, stopped)))
                        throw Error(t('delegated.resultChanged'));
                };
                assertWait();
                const original = originals.get(stopped.assignmentId);
                const assertOriginal = () => {
                    if (!isDeepStrictEqual(original, readWork(stopped.assignmentId))) throw Error(t('delegated.resultChanged'));
                };
                assertOriginal();
                const heading = delegatedWaitStatus(stopped, locale);
                const details = [
                    t('delegated.assignmentIdentity', { id: escapeDisplayControls(stopped.assignmentId) }),
                    ...(original?.cancellation ? [t('delegated.ownerCancellation')] : []),
                    ...(original?.launchFailed ? [t('delegated.launchFailed')] : []),
                    originalStoppedCandidateText(original?.candidate, locale),
                    ...(original?.launchDiagnostic ? [t('delegated.recordedLaunchDiagnostic'), quoteText(original.launchDiagnostic.text),
                    ...(original.launchDiagnostic.omitted ? [t('common.inspectionShortened')] : [])] : []),
                    ...(!hasCurrentResult(stopped) ? [t(wait ? 'delegated.waitWithoutResult' : 'delegated.noPublishedResult')] : []),
                    ...(original?.cleanupUnconfirmed && !stopped.cleanupUnconfirmed ? [t('workRecovery.settlementUnconfirmed')] : []),
                    t(original ? 'delegated.currentNext' : 'delegated.waitWorkUnavailable'),
                    ...(!original ? [t('delegated.supportConversation', { id: escapeDisplayControls(target) })] : []),
                ].join('\n');
                if (!original || !execute) {
                    await host.show(heading, details);
                    continue;
                }
                if (!await showReviewAction(host, heading, details, t('notice.inspectOriginal'))) continue;
                assertWait();
                assertOriginal();
                const outcome = await execute('/work ' + original.workId, target, context);
                if (outcome !== 'cancelled') return outcome;
                continue;
            }
            const failed = failures.find(entry => 'failure:' + entry.resultId === picked);
            if (failed) {
                const outcome = await inspectFailure(failed);
                if (outcome && outcome !== 'cancelled') return outcome;
                continue;
            }
            const chosen = entries.find(entry => entry.resultId === picked)!;
            focused = chosen;
            const outcome = await inspect(chosen);
            if (outcome) return outcome;
        }
        return 'cancelled';
    };
    const readAssessment = (id: string) => {
        try { return { change: host.controller.inspectChange(id) }; }
        catch (error) {
            // A failed corroborating read cannot justify treating the original as a known hold.
            try {
                if (host.controller.inspectWorkRecovery(id).recoveryHold?.kind === 'unavailable')
                    return { error };
            } catch { /* Preserve the original error below. */ }
            throw error;
        }
    };
    const readRetainedResult = (id: string, locale: UiLocale, assessmentError: unknown) => {
        try { return captureResultDelivery(host.controller, id, { checkStderr: true, locale }); }
        catch { throw assessmentError; }
    };
    const inspect = async (id: string, target: string, guard: () => void, locale: UiLocale) => {
        const t = translator(locale);
        const { change, error } = readAssessment(id);
        if (!change) {
            const capture = readRetainedResult(id, locale, error);
            const { execute: _execute, controls: _controls, ...reader } = host;
            await reviewChangeResult(reader, id, target, guard, { capture });
            return;
        }
        const work = host.controller.inspectWork(id), baseline = host.controller.getWorkApplicationModelBaseline(id);
        const request = work.source as { raw?: string };
        const display = (text: string, limit: number) => {
            const safe = text.split('\n').map(escapeDisplayControls).join('\n');
            return safe.length <= limit ? safe : safe.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '') + '\n' + t('workRecovery.shortened');
        };
        const { settlementHeld, live } = inspectWorkResumeEntry(host.controller, host.controller.inspectWorkRecovery(id), false);
        const criteria = change.workflowCriteriaHold;
        const allowanceHold = !settlementHeld && !criteria && !live && change.ownerActivation !== 'pending' &&
            ['ACTIVE', 'BLOCKED', 'INTERRUPTED', 'CANCELLED'].includes(work.state)
            ? inspectDepletedContinuationAllowance(host.controller, id, change) : undefined;
        const currentHold = settlementHeld ? t('workRecovery.settlementUnconfirmed')
            : change.ownerActivation === 'pending' ? t('task.change.activation')
                : criteria ? [t(`criteria.recovery.${criteria}`), workflowCriteriaNextAction(locale, criteria, id)].join('\n')
                    : live ? t('workRecovery.live')
                        : allowanceHold ? t(`managedRepair.allowance.${allowanceHold}`, { command: '/work ' + id }) : undefined;
        const context = modelContextPresentation(change.modelContextFailure, id, locale) ??
            producerFailurePresentation(change, locale);
        const failure = change.scopeFailure ? scopeFailureText(change.scopeFailure, id, locale, false) : context?.details;
        const text = [
            t('change.inspectIdentity', {
                id, project: work.projectId ?? t('value.none'), state: work.state,
                activation: change.ownerActivation, phase: change.phase
            }),
            ...(change.recordedPhase && change.recordedPhase !== change.phase ? [t('change.inspectRecorded', { phase: change.recordedPhase })] : []),
            ...(currentHold ? [currentHold] : []),
            t('change.inspectRecovery', { id }),
            ...(failure ? [failure] : []),
            t(change.reviewReady ? 'result.ready' : 'result.attention'),
            t('change.inspectModel', {
                model: baseline
                    ? baseline.choice.provider + '/' + baseline.choice.modelId + ' · ' + baseline.choice.thinkingLevel
                    : t('change.externalRequired'),
                origin: baseline?.source.kind === 'conversation' ? baseline.source.conversationId : t('change.inspectOwnerOrigin'),
            }),
            ...(change.developmentAllowance ? [developmentAllowanceText(change.developmentAllowance, id, locale)] : []),
            [workAllowanceText(locale, 'execution', change.execution), workAllowanceText(locale, 'resolution', change.resolution)].join('\n'),
            t('change.inspectFindings', { occurrences: change.occurrences.length, dispositions: change.dispositions.length }),
            t('change.inspectBlockers') + '\n' + (change.blocked.length ? display(change.blocked.join('\n'), 8192) : t('workRecovery.none')),
            t('result.next') + '\n' + display(change.nextAction, 4096),
            ...(change.recordedNextAction && change.recordedNextAction !== change.nextAction
                ? [isRecordedChangeStageSelector(change.recordedNextAction)
                    ? t('result.recordedStageSelector', { selector: display(change.recordedNextAction, 4096) })
                    : t('result.recordedNextAction', { action: display(change.recordedNextAction, 4096) })] : []),
            t('change.inspectLimits') + '\n' + display(change.limitations.join('\n'), 8192),
            t('input.recoveryRequest') + '\n' + display(request.raw ?? t('change.requestUnavailable'), 32768),
        ].join('\n\n');
        await host.show((!currentHold && context?.title) || t('change.inspectTitle'), text);
    };
    const command: HostCommand = {
        name: 'change', descriptionId: 'command.description.change',
        argumentHint: '[start [REQUEST] | result/resume/cancel [WORK_ID] | inspect/replan/allowance WORK_ID]',
        acceptsArgument: argument => !!parseChangeArgument(argument),
        opensInspection: argument => {
            const parsed = parseChangeArgument(argument);
            return !!parsed && parsed.kind !== 'start' &&
                (parsed.action === 'result' || parsed.kind === 'work' && (parsed.action === 'inspect' || parsed.action === 'allowance'));
        },
        run: async (argument, target, context) => {
            const before = host.controller.inspectConversation(target),
                choice = host.controller.getConversationModelChoice(target),
                language = host.controller.getConversationLanguage(target);
            const locale = host.locale?.(target) ?? 'en', t = translator(locale);
            const sourceIsCurrent = () => {
                if (!host.isCurrent(target)) return false;
                const now = host.controller.inspectConversation(target);
                return now.generation === before.generation && now.projectId === before.projectId && !now.archived && !now.deleted &&
                    host.controller.getConversationLanguage(target).revision === language.revision;
            };
            const assertCurrent = () => {
                if (!sourceIsCurrent() || host.controller.getConversationModelChoice(target).revision !== choice.revision)
                    throw Error(t('change.sourceChanged'));
            };
            assertCurrent();
            const controls = host.controls;
            const cancel = t('change.cancel');
            const confirmAfterWorkReview = async (title: string, details: string, finish: string, accept: string, fresh: () => void, {
                runtimeReview, back = t('change.reviewBack'), beforeConfirm,
            }: { runtimeReview?: string | undefined; back?: string | undefined; beforeConfirm?: () => Promise<boolean> } = {}) => {
                fresh();
                const text = runtimeReview === undefined
                    ? details : details + '\n\n' + t('change.runtimeSettings') + '\n' + escapeJsonControls(runtimeReview);
                if (!await showReviewText(host, title, text, fresh, t('review.only'), locale,
                    { next: t('review.next'), finish }))
                    return false;
                if (beforeConfirm && !await beforeConfirm())
                    return false;
                fresh();
                const selected = await chooseUiItem(host, title,
                    [{ value: 'back', label: back }, { value: 'confirm', label: accept }]);
                fresh();
                return selected === 'confirm';
            };
            const repairRuntime = async (fresh: () => void, afterSetup = fresh) => {
                if (!controls?.models || !host.execute)
                    throw Error('Configure the execution runtime with /setup runtime and choose Save and apply runtime before starting managed work');
                const action = await chooseUiItem(host, t('change.runtimeRequired'), [
                    { value: 'back', label: cancel },
                    { value: 'runtime', label: t('requestSetup.openRuntime') },
                ]);
                fresh();
                if (action !== 'runtime')
                    return;
                const outcome = await host.execute('/setup runtime', target);
                if (outcome === 'started')
                    return outcome;
                afterSetup();
                return outcome === 'completed' ? host.controller.options.runtimeProfile : undefined;
            };
            const start = async (request?: string) => {
                if (!controls)
                    throw Error('Work controls are not available in this host');
                const draft = controls.draft(target);
                const draftIsCurrent = () => host.controller.inspectConversation(target).draft.revision === before.draft.revision && controls.draft(target) === draft;
                if (!before.projectId) {
                    if (!host.execute)
                        throw Error(t('change.startProjectRequired'));
                    const selected = await chooseUiItem(host, t('change.startProjectRequired'), [
                        { value: 'back', label: t('change.reviewBack') },
                        { value: 'project', label: t('change.startProjectSelect') },
                    ]);
                    assertCurrent();
                    if (!draftIsCurrent()) throw Error(t('change.sourceChanged'));
                    if (selected === 'project') {
                        const outcome = await host.execute('/project', target);
                        if (outcome === 'started') return outcome;
                        if (outcome === 'completed' && (request?.trim() || draft.trim()) && host.isCurrent(target) && draftIsCurrent() &&
                            host.controller.inspectConversation(target).projectId &&
                            host.controller.getConversationLanguage(target).revision === language.revision)
                            controls.notice(t('change.startSetupKept'));
                    }
                    return 'cancelled' as const;
                }
                const assertStartSource = () => {
                    assertCurrent();
                    if (!draftIsCurrent())
                        throw Error(t('change.sourceChanged'));
                    const { workId: original, allowance, hold } = host.controller.inspectConversationChangeStart(target);
                    if (original) {
                        const copy = !before.role && before.draft.text === draft && (!request || context?.submission?.text === draft)
                            ? controls.copyableDraft?.(target, draft) : undefined;
                        if (copy)
                            throw Error(t(copy.kind === 'request' ? 'change.copyRequestHint' : 'change.copyDraftHint',
                                { work: original, key: copy.key }));
                        throw Error(t('change.startRetained', { work: original }));
                    }
                    if (hold) throw Error(t(hold === 'goal' ? 'change.startGoal' : hold === 'pending' ? 'change.startPending' : 'change.startBusy'));
                    if (!allowance)
                        throw Error(t('change.sourceChanged'));
                    if (allowance.developmentPolicyHold)
                        throw Error(allowance.developmentPolicyHold);
                    const allowanceHold = managedStartExecutionHold(allowance);
                    if (allowanceHold)
                        throw allowanceHold;
                    return allowance;
                };
                assertStartSource();
                const project = host.controller.listProjects().find(project => project.id === before.projectId);
                if (!project)
                    throw Error(t('change.sourceChanged'));
                const sourceChecked = controls.prepareProjectSourceCheck?.(target);
                let reviewedDirectory: ProjectSourceIdentity | undefined = await readProjectSource(project.sourceRoot, locale);
                assertStartSource();
                sourceChecked?.();
                const managed = choice.kind === 'managed' && controls.models ? { models: controls.models, choice } : undefined;
                const explicit = controls.model;
                if (!managed && (!explicit || choice.kind === 'legacy-external' && !matchesExternalModel(choice, explicit))) {
                    const reason = t(choice.kind === 'legacy-external' ? 'change.startExternalRequired' : 'change.startModelRequired');
                    if (!controls.models || !host.execute)
                        throw Error(reason);
                    const selected = await chooseUiItem(host, reason, [
                        { value: 'back', label: t('change.reviewBack') },
                        { value: 'model', label: t('model.title') },
                    ]);
                    if (selected === 'model') {
                        assertStartSource();
                        const outcome = await host.execute('/model', target);
                        if (outcome === 'completed' && (request?.trim() || draft.trim()) && sourceIsCurrent() && draftIsCurrent())
                            controls.notice(t('change.startSetupKept'));
                    }
                    return 'cancelled' as const;
                }
                const runtime = host.controller.options.runtimeProfile ?? await repairRuntime(assertStartSource);
                if (runtime === 'started')
                    return runtime;
                if (!runtime)
                    return 'cancelled' as const;
                const runtimeReview = JSON.stringify(runtime, null, 2);
                const assertStart = () => {
                    const allowance = assertStartSource();
                    if (JSON.stringify(host.controller.options.runtimeProfile, null, 2) !== runtimeReview)
                        throw Error(t('change.startRuntimeChanged'));
                    return allowance;
                };
                let writeRequest = false;
                let previous = written.get(target);
                if (previous && (previous.project !== before.projectId || previous.generation !== before.generation)) {
                    written.delete(target);
                    previous = undefined;
                }
                if (!request) {
                    const useDraft = uiText(locale, 'change.useDraft');
                    const write = t('change.writeRequest');
                    const picked = await host.choose(t(previous ? 'change.requestChoiceKept' : 'change.requestChoice'),
                        [...(isPlainRequest(draft) ? [useDraft] : []), write, cancel]);
                    assertStart();
                    if (!picked || picked === cancel)
                        return 'cancelled' as const;
                    if (picked === useDraft)
                        request = unescapeLeadingSlash(draft);
                    else if (picked === write) {
                        writeRequest = true;
                        request = previous?.text;
                    }
                    else
                        throw Error('Unknown request source');
                }
                let issue: string | undefined;
                const checkDirectory = async (expected?: ProjectSourceIdentity) => {
                    try {
                        return await readProjectSource(project.sourceRoot, locale, expected);
                    } catch (error) {
                        if (!writeRequest || !(error instanceof ProjectSourceError))
                            throw error;
                        issue = t(error.reason === 'replaced' ? 'change.requestFolderReplaced' : 'change.requestFolderUnavailable');
                    }
                };
                while (true) {
                    if (writeRequest) {
                        const value = await controls.input(t('change.requestInput'), request ?? '', issue, t('change.requestSingleLine'));
                        if (value === undefined) {
                            if (written.get(target) === previous) written.delete(target);
                            return 'cancelled' as const;
                        }
                        if (!value.trim() || !acceptsSingleLineInput(value)) {
                            assertStart();
                            issue = t('change.requestSingleLine');
                            continue;
                        }
                        // Any subsequent check can fail before a work is retained.
                        previous = { project: before.projectId, generation: before.generation, text: value };
                        written.set(target, previous);
                        assertStart();
                        request = value;
                        issue = undefined;
                    }
                    if (!request?.trim())
                        throw Error('An explicit owner request is required');
                    // The request editor can outlive the original directory.
                    // Model preferences also read that directory asynchronously.
                    reviewedDirectory = await checkDirectory(reviewedDirectory);
                    let allowance = assertStart();
                    if (!reviewedDirectory) continue;
                    const selection = managed && await managed.models.baseline(before.projectId, managed.choice)
                        .then(value => ({ value }), error => ({ error }));
                    if (selection) {
                        reviewedDirectory = await checkDirectory(reviewedDirectory);
                        allowance = assertStart();
                        if (!reviewedDirectory) continue;
                        if ('error' in selection) throw selection.error;
                    }
                    const baseline = selection
                        ? {
                            ...selection.value,
                            source: { kind: 'conversation' as const, conversationId: target, choiceRevision: choice.revision }
                        }
                        : undefined;
                    const model = baseline?.choice ?? explicit!, label = model.provider + '/' + model.modelId;
                    const details = t('change.startDetails', {
                        project: before.projectId, model: label, request: quoteText(request),
                        source: quoteText(project.sourceRoot), context: quoteText(runtime.dockerContext), image: quoteText(runtime.image),
                        allowance: [
                            developmentPolicyText(allowance.developmentPolicy, locale),
                            allowance.sourceWorkId ? t('change.startSharedAllowance', { work: allowance.sourceWorkId }) : t('change.startFreshAllowance'),
                            workAllowanceText(locale, 'execution', allowance.execution), workAllowanceText(locale, 'resolution', allowance.resolution),
                        ].join('\n')
                    });
                    const title = t('change.startTitle', { project: before.projectId, model: label });
                    const assertReviewCurrent = () => {
                        if (!isDeepStrictEqual(assertStart(), allowance))
                            throw Error(t('change.startAllowanceChanged'));
                    };
                    const confirmDirectory = async () => {
                        reviewedDirectory = await checkDirectory(reviewedDirectory);
                        assertReviewCurrent();
                        return reviewedDirectory !== undefined;
                    };
                    const back = writeRequest ? t('change.backToRequest') : undefined;
                    if (!await confirmAfterWorkReview(title, details, t('change.openStartConfirmation'), t('change.startAccept'),
                        assertReviewCurrent, { runtimeReview, back, beforeConfirm: confirmDirectory })) {
                        if (writeRequest)
                            continue;
                        return 'cancelled' as const;
                    }
                    if (!await confirmDirectory())
                        continue;
                    const task = host.controller.startConversationChange({
                        conversationId: target, expectedGeneration: before.generation,
                        expectedModelRevision: choice.revision, projectId: before.projectId, request,
                        ...(baseline ? { applicationModelBaseline: baseline } : { model: explicit! })
                    }, reviewedDirectory);
                    controls.launch(target, task, undefined, context?.submission);
                    return 'started' as const;
                }
            };
            const act = async (action: 'resume' | 'replan' | 'cancel', id: string) => {
                if (!controls)
                    throw Error('Work controls are not available in this host');
                const work = host.controller.inspectWork(id), baseline = host.controller.getWorkApplicationModelBaseline(id), source = work.source as {
                    raw?: string;
                    origin?: {
                        conversationId?: string;
                    };
                };
                const project = work.projectId ?? t('value.none');
                const model = baseline
                    ? baseline.choice.provider + '/' + baseline.choice.modelId
                    : controls.model ? controls.model.provider + '/' + controls.model.modelId : t('change.externalRequired');
                const values = { id, project, state: work.state, model };
                const reviewDetails = ({ nextAction, execution, resolution }: Pick<ChangeView, 'nextAction' | 'execution' | 'resolution'>,
                    effects: string, runtime?: typeof host.controller.options.runtimeProfile) => t('change.retainedDetails', {
                        ...values, modelTitle: t(baseline ? 'change.originalModel' : 'change.externalModel'), epoch: work.epoch, next: nextAction,
                        runtime: runtime
                            ? t('change.resumeRuntime', { context: quoteText(runtime.dockerContext), image: quoteText(runtime.image) }) + '\n'
                            : '',
                        execution: workAllowanceText(locale, 'execution', execution),
                        resolution: workAllowanceText(locale, 'resolution', resolution),
                        request: source.raw === undefined ? t('change.requestUnavailable') : action === 'cancel' ? source.raw : quoteText(source.raw),
                        effects,
                    });
                const originalSource = JSON.stringify(source);
                const assertIdentity = (reason: 'change.workChanged' | 'change.originChanged' = 'change.workChanged') => {
                    const now = host.controller.inspectWork(id);
                    if (now.epoch !== work.epoch || now.cancellationSourceId !== work.cancellationSourceId ||
                        now.projectId !== work.projectId || JSON.stringify(now.source) !== originalSource)
                        throw Error(t(reason));
                    return now;
                };
                const assertWorkSource = () => {
                    assertCurrent();
                    return assertIdentity();
                };
                if (action === 'cancel') {
                    // Stopping owned work needs its custody and original scope, even if its plan cannot be read.
                    const recovery = host.controller.inspectWorkRecovery(id);
                    if (!recovery.governed)
                        throw Error(t('change.workChanged'));
                    const live = host.controller.hasLiveChangeOperation(id);
                    const assertCancellation = () => {
                        const now = assertWorkSource();
                        if (now.state !== work.state || host.controller.inspectChangeActivity(id)?.recordedPhase !== recovery.recordedPhase ||
                            host.controller.hasLiveChangeOperation(id) !== live)
                            throw Error(t('change.workChanged'));
                    };
                    if (!await confirmAfterWorkReview(t('change.cancelReview', values), reviewDetails(recovery, t('change.cancelEffects')),
                        t('change.openCancelConfirmation'), t('change.cancelAccept'), assertCancellation))
                        return 'cancelled' as const;
                    await host.controller.cancelWork({ workId: id, expectedEpoch: work.epoch });
                    controls.notice(t('change.cancelled', { id }));
                    return 'completed' as const;
                }
                if (action === 'resume' && work.state === 'INTERRUPTED' && source.origin?.conversationId === target &&
                    before.projectId === work.projectId && host.controller.inspectWorkRecovery(id).predecessorRecovery) {
                    assertWorkSource();
                    if (host.execute) return host.execute('/work ' + id, target, context);
                    await host.show(t('workRecovery.changeSourceHint'), t('error.changeSourceRecovery', { work: id }));
                    return 'cancelled' as const;
                }
                const { change, error } = readAssessment(id);
                if (!change) {
                    const captured = readRetainedResult(id, locale, error);
                    let openWork = false;
                    const details = [t('change.inspectRecovery', { id }), ...captured.result.blocked.map(plainTerminalText)].join('\n\n');
                    await host.show(t('workRecovery.guidanceUnavailable'), details, host.execute ? {
                        label: t('result.recovery'), run: async () => { openWork = true; },
                    } : undefined);
                    if (!openWork || !host.execute)
                        return 'cancelled' as const;
                    assertWorkSource();
                    captured.assertCurrent();
                    if (host.controller.inspectWorkRecovery(id).recoveryHold?.kind !== 'unavailable')
                        throw Error(t('change.workChanged'));
                    return host.execute('/work ' + id, target, context);
                }
                if (action === 'resume' && change.ownerActivation === 'pending' && !host.controller.options.runtimeProfile &&
                    !host.controller.hasLiveChangeOperation(id) && ['ACTIVE', 'INTERRUPTED', 'CANCELLED'].includes(work.state)) {
                    await showInspectionText(host, t('workRecovery.activationPending'),
                        ownerActivationGuidance(host.controller.applicationHome(), work, locale),
                        assertWorkSource, t('review.only'), locale);
                    return 'cancelled' as const;
                }
                const replan = action === 'replan' ? host.controller.inspectChangeReplan(id) : undefined;
                const scope = replan?.kind === 'scope';
                const replanKind = replan?.kind ?? 'check';
                const replanRuntime = replan ? structuredClone(host.controller.options.runtimeProfile) : undefined;
                const assertReplan = () => {
                    if (!replan) return;
                    if (!isDeepStrictEqual(host.controller.options.runtimeProfile, replanRuntime))
                        throw Error(t('change.startRuntimeChanged'));
                    const latest = host.controller.inspectChangeReplan(id);
                    if (latest.kind !== replan.kind || latest.fingerprint !== replan.fingerprint)
                        throw Error(t(`change.${replanKind}ReplanChanged`));
                };
                const resuming = action === 'resume';
                const assertWork = () => { assertWorkSource(); assertReplan(); };
                const draft = controls.draft(target);
                const assertPaneDraft = () => {
                    const current = host.controller.inspectConversation(target);
                    if (current.workId !== before.workId || current.draft.revision !== before.draft.revision || controls.draft(target) !== draft)
                        throw Error(t('change.sourceChanged'));
                };
                if (source.origin?.conversationId && (source.origin.conversationId !== target || before.projectId !== work.projectId)) {
                    const cid = source.origin.conversationId, view = host.controller.inspectConversation(cid);
                    if (view.deleted || view.archived) {
                        let openWork = false;
                        await host.show(t(view.deleted ? 'workRecovery.originDeleted' : 'workRecovery.originArchived', {
                            conversation: conversationDisplayIdentity(view),
                        }), t('workRecovery.originHoldNext'), host.execute ? {
                            label: t('result.recovery'), run: async () => { openWork = true; },
                        } : undefined);
                        assertWork();
                        return openWork && host.execute ? host.execute('/work ' + id, target, context) : 'cancelled' as const;
                    }
                    const needsProject = view.projectId !== work.projectId;
                    const assertProjectOwner = () => {
                        if (needsProject && (!host.execute || !work.projectId ||
                            !host.controller.isDirectChangeOwner(id, cid, work.projectId)))
                            throw Error(t('change.restoreOriginProject', { project }));
                    };
                    assertProjectOwner();
                    const modelRevision = host.controller.getConversationModelChoice(cid).revision;
                    const languageRevision = host.controller.getConversationLanguage(cid).revision;
                    const originDraft = controls.draft(cid);
                    const originMatches = (switched = false) => {
                        const now = host.controller.inspectConversation(cid);
                        return !now.deleted && !now.archived && now.generation === view.generation + Number(switched) &&
                            now.projectId === (switched ? work.projectId : view.projectId) && now.workId === view.workId &&
                            now.draft.revision === view.draft.revision && controls.draft(cid) === originDraft &&
                            host.controller.getConversationModelChoice(cid).revision === modelRevision &&
                            host.controller.getConversationLanguage(cid).revision === languageRevision;
                    };
                    const selected = needsProject ? await chooseUiItem(host,
                        t('change.originalProject', { id, project, conversation: cid, current: view.projectId ?? t('value.none') }), [
                        { value: 'back', label: t('change.reviewBack') },
                        cid === target
                            ? { value: 'project', label: t('change.selectOriginalProject', { project }) }
                            : { value: 'open', label: t('change.openProjectReview') },
                    ]) : await chooseUiItem(host,
                        t(replan ? `change.${replanKind}ReplanHandoff` : 'change.resumeHandoff', { project, conversation: cid }), [
                        { value: 'back', label: t('change.reviewBack') },
                        {
                            value: 'open',
                            label: t(replan ? `change.${replanKind}ReplanOpenOrigin` : 'change.openOrigin',
                                { conversation: conversationDisplayIdentity(view) })
                        },
                    ]);
                    assertWork();
                    if (selected !== 'open' && selected !== 'project')
                        return 'cancelled' as const;
                    assertPaneDraft();
                    assertProjectOwner();
                    if (!originMatches()) throw Error(t('change.originChanged'));
                    if (selected === 'project') {
                        const outcome = await host.execute!('/project ' + project, cid);
                        if (outcome !== 'completed') return outcome;
                        if (!host.isCurrent(cid) || !originMatches(true)) return 'navigated' as const;
                    }
                    else {
                        await controls.activateSource(cid);
                        if (!host.isCurrent(cid) || !originMatches()) throw Error(t('change.originChanged'));
                    }
                    assertIdentity('change.originChanged');
                    assertProjectOwner();
                    assertReplan();
                    // Carry the chosen intent, never the prior form's permission or draft acknowledgement.
                    // The original owner gets a fresh review and final admission checks.
                    const outcome = await command.run(action + ' ' + id, cid);
                    return selected === 'project' && outcome !== 'started' ? 'navigated' as const : outcome;
                }
                const settlementHeld = () => inspectWorkResumeEntry(host.controller, host.controller.inspectWorkRecovery(id), false).settlementHeld;
                const cleanupHeld = settlementHeld();
                const currentAllowanceHold = () => host.controller.inspectChangeContinuationPrerequisites(id).allowanceHold;
                const allowanceHold = resuming ? currentAllowanceHold() : undefined;
                const canConfigureRuntime = resuming && !cleanupHeld && !allowanceHold &&
                    change.ownerActivation !== 'pending' && !change.execution.reserved && !change.resolution.reserved;
                const reviewKey = (current: ChangeView, originalModel: typeof baseline, hold: typeof allowanceHold) =>
                    JSON.stringify([current.state, current.epoch, current.recordedPhase, current.phase, current.nextAction,
                    current.ownerActivation, current.baseVersion, current.candidateVersion, current.planVersion, current.verificationVersion,
                    current.execution, current.resolution, originalModel, hold, current.workflowCriteriaHold, current.workflowCriteriaBlocksResume,
                    settlementHeld()]);
                const originalReview = resuming ? reviewKey(change, baseline, allowanceHold) : undefined;
                const directions = resuming ? host.controller.inspectChangeResumeDirections(id) : undefined;
                const assertResumeSource = () => {
                    assertWork();
                    assertPaneDraft();
                    const latest = host.controller.inspectChange(id);
                    if (reviewKey(latest, host.controller.getWorkApplicationModelBaseline(id), currentAllowanceHold()) !== originalReview ||
                        host.controller.inspectChangeResumeDirections(id).fingerprint !== directions?.fingerprint)
                        throw Error(t('change.workChanged'));
                };
                const criteriaHold = resuming && !cleanupHeld && change.workflowCriteriaBlocksResume ? change.workflowCriteriaHold : undefined;
                if (criteriaHold) {
                    let inspectWork = false;
                    await host.show(t(`criteria.recovery.${criteriaHold}`), workflowCriteriaNextAction(locale, criteriaHold, id),
                        host.execute ? { label: t('result.recovery'), run: async () => { inspectWork = true; } } : undefined);
                    assertResumeSource();
                    return inspectWork && host.execute ? host.execute('/work ' + id, target) : 'cancelled' as const;
                }
                let capture: { root: string; identity: ProjectSourceIdentity } | undefined;
                if (resuming && change.baseVersion === null && !cleanupHeld && !allowanceHold &&
                    (canConfigureRuntime || host.controller.options.runtimeProfile)) {
                    const root = host.controller.listProjects().find(entry => entry.id === work.projectId)?.sourceRoot;
                    if (!root) throw Error(t('change.workChanged'));
                    const sourceChecked = controls.prepareProjectSourceCheck?.(target);
                    capture = { root, identity: await readProjectSource(root, locale) };
                    assertResumeSource();
                    sourceChecked?.();
                }
                const runtime = resuming ? structuredClone(host.controller.options.runtimeProfile ?? (canConfigureRuntime ? await repairRuntime(assertResumeSource) : undefined))
                    : replanRuntime;
                if (runtime === 'started')
                    return runtime;
                if (canConfigureRuntime && !runtime)
                    return 'cancelled' as const;
                const runtimeReview = JSON.stringify(runtime ?? null, null, 2);
                const assertRuntimeReview = () => {
                    assertResumeSource();
                    if (capture && !sameProjectDirectory(capture.root, capture.identity))
                        throw new ProjectSourceError(capture.root, locale, 'replaced');
                    if (!isDeepStrictEqual(host.controller.options.runtimeProfile, runtime))
                        throw Error(t('change.startRuntimeChanged'));
                };
                const effects = t(replan ? `change.${replanKind}ReplanEffects` : 'change.resumeEffects');
                const allowance = replan ? host.controller.inspectWorkAllowance(id) : change;
                const details = reviewDetails({ nextAction: change.nextAction, execution: allowance.execution, resolution: allowance.resolution },
                    directions?.count
                        ? [
                            t(directions.count === 1 ? 'change.resumeDirection' : 'change.resumeDirections', { count: directions.count }),
                            effects,
                        ].join('\n\n')
                        : effects,
                    resuming ? runtime : undefined);
                const recover = ['CANCELLED', 'INTERRUPTED'].includes(work.state);
                const accept = t(replan ? 'change.scopeReplanAccept' : recover ? 'change.recoverAccept' : 'change.resumeAccept');
                const title = t(replan ? `change.${replanKind}ReplanReview` : 'change.resumeReview', values);
                if (replan) {
                    const assertCorrection = () => {
                        assertWork();
                        assertPaneDraft();
                        const { execution, resolution } = host.controller.inspectWorkAllowance(id);
                        if (!isDeepStrictEqual(execution, allowance.execution) || !isDeepStrictEqual(resolution, allowance.resolution))
                            throw Error(t('change.workChanged'));
                    };
                    const proof = escapeJsonControls(JSON.stringify({
                        heldDirections: replan.heldDirections,
                        [scope ? 'scopeFailures' : replan.kind === 'verification' ? 'verificationGap' : 'checkFailures']: replan.failures,
                    }, null, 2));
                    const review = details + '\n\n' + t('change.replanEvidence') + '\n' + proof;
                    if (!runtime) {
                        if (!controls.models || !host.execute) {
                            await showInspectionText(host, title, review, assertCorrection, t('change.replanRuntimeRequired'), locale);
                            return 'cancelled' as const;
                        }
                        if (!await showReviewText(host, title, review, assertCorrection, t('review.only'), locale,
                            { next: t('review.next'), finish: t('change.replanReviewRuntimeSetup') }))
                            return 'cancelled' as const;
                        const applied = await repairRuntime(assertCorrection,
                            () => { assertWorkSource(); assertPaneDraft(); });
                        if (applied === 'started') return applied;
                        if (!applied) return 'cancelled' as const;
                        controls.notice(t('change.replanRuntimeApplied', { id }));
                        return 'completed' as const;
                    }
                    if (!await confirmAfterWorkReview(title, review, t('change.openReplanConfirmation'), accept, assertCorrection, { runtimeReview }))
                        return 'cancelled' as const;
                }
                else {
                    assertRuntimeReview();
                    if (cleanupHeld || allowanceHold || !runtime) {
                        const hold = cleanupHeld ? t('change.resumeCleanupHeld', { id }) :
                            allowanceHold ? t(`managedRepair.allowance.${allowanceHold}`, { command: `/work ${id}` }) :
                                t('change.resumeRuntimeHeld', { id });
                        const text = hold + '\n\n' + details;
                        if ((cleanupHeld || allowanceHold) && host.execute) {
                            const recover = await showReviewText(host, title, text, assertResumeSource, t('review.only'), locale, {
                                next: t('review.next'), finish: t('result.recovery'),
                            });
                            return recover ? host.execute('/work ' + id, target, context) : 'cancelled' as const;
                        }
                        await showInspectionText(host, title, text, assertResumeSource, t('review.only'), locale);
                        return 'cancelled' as const;
                    }
                    const review = capture ? t('change.resumeCapture', { source: quoteText(capture.root) }) + '\n\n' + details : details;
                    if (!await confirmAfterWorkReview(title, review, t('change.openResumeConfirmation'), accept, assertRuntimeReview, { runtimeReview }))
                        return 'cancelled' as const;
                }
                if (!runtime)
                    return 'cancelled' as const;
                const task = host.controller.resumeConversationChange({
                    conversationId: target, expectedGeneration: before.generation, expectedModelRevision: choice.revision, workId: id,
                    expectedEpoch: work.epoch,
                    expectedReview: {
                        runtime, draftRevision: before.draft.revision, execution: allowance.execution, resolution: allowance.resolution,
                        ...(work.state === 'CANCELLED' ? { cancellationSourceId: work.cancellationSourceId ?? null } : {})
                    },
                    ...(replan?.kind === 'scope' ? { expectedScopeReplan: replan.fingerprint }
                        : replan?.kind === 'verification' ? { expectedVerificationReplan: replan.fingerprint }
                            : replan
                                ? { expectedCheckReplan: replan.fingerprint }
                                : { resumeCancelled: recover, expectedResumeDirections: directions!.fingerprint }),
                    ...(!baseline && controls.model ? { model: controls.model } : {})
                }, capture?.identity);
                controls.launch(target, task, id, context?.submission);
                return 'started' as const;
            };
            const parsed = parseChangeArgument(argument);
            if (!parsed)
                throw Error('Use /change to find work, or /change start, result, inspect, resume, replan or cancel');
            if (parsed.kind === 'start')
                return start(parsed.request);
            if (parsed.kind === 'work') {
                if (parsed.action === 'allowance') {
                    const id = parsed.workId, ko = locale === 'ko', read = () => host.controller.inspectChangeDevelopmentAllowance(id);
                    const original = read();
                    assertCurrent();
                    // Bind the form after the host acknowledges this exact
                    // typed inspection. Its normal dialog-open acknowledgement
                    // must not masquerade as a newer owner draft.
                    if (context?.submission?.conversationId === target)
                        context.acknowledgeSubmission?.();
                    const draft = host.controller.inspectConversation(target).draft.revision;
                    const fresh = () => {
                        assertCurrent();
                        const latest = read();
                        if (host.controller.inspectConversation(target).draft.revision !== draft || latest.fingerprint !== original.fingerprint ||
                            latest.busy !== original.busy ||
                            latest.canConfigure !== original.canConfigure || latest.configurationHold !== original.configurationHold)
                            throw Error(t('change.workChanged'));
                    };
                    const title = ko ? '개발·수정 허용량' : 'Development and repair allowance';
                    fresh();
                    const review = controls && original.canConfigure && await showReviewAction(host, title,
                        developmentAllowanceText(original.allowance, id, locale), ko ? '정책 변경 검토' : 'Review policy change');
                    if (!controls || !original.canConfigure) await host.show(title, [developmentAllowanceText(original.allowance, id, locale),
                    ...(original.configurationHold ? [escapeDisplayControls(original.configurationHold)] : [])].join('\n\n'));
                    fresh();
                    if (!review) return 'cancelled';
                    const prior = original.policy ?? defaultDevelopmentPolicy;
                    const number = async (label: string, value: number, maximum: number, minimum = 0) => {
                        while (true) {
                            const entered = await controls.input(label, '', `${ko ? '빈 값은 현재값' : 'Empty uses current value'} ${value}; ${minimum}..${maximum}`);
                            fresh();
                            if (entered === undefined) return;
                            const text = entered.trim(), parsed = text === '' ? value : /^\d+$/u.test(text) ? Number(text) : NaN;
                            if (Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum) return parsed;
                            controls.notice(ko ? `${minimum}..${maximum} 사이의 정수를 입력하세요.` : `Enter a whole number from ${minimum} to ${maximum}.`);
                        }
                    };
                    const baseRepairs = await number(ko ? '기본 수정 횟수' : 'Base repair episodes', prior.baseRepairs, Number.MAX_SAFE_INTEGER - 2,
                        original.minimumPolicy.baseRepairs);
                    if (baseRepairs === undefined) return 'cancelled';
                    const conditionalRepairs = await number(ko ? '진전 확인 시 추가 수정 횟수' : 'Additional repairs on verified progress',
                        prior.conditionalRepairs, 1, original.minimumPolicy.conditionalRepairs);
                    if (conditionalRepairs === undefined) return 'cancelled';
                    const technicalReentries = await number(ko ? '진단 후 기술 복구 횟수' : 'Qualified technical reentries', prior.technicalReentries,
                        Number.MAX_SAFE_INTEGER - 2, original.minimumPolicy.technicalReentries);
                    if (technicalReentries === undefined) return 'cancelled';
                    let reason: string;
                    while (true) {
                        const entered = await controls.input(ko ? '정책 변경 이유' : 'Reason for policy change', '',
                            ko ? '이 원본 작업에 적용할 소유자 결정의 이유를 입력하세요.' : 'Explain the owner decision for this original work.');
                        fresh();
                        if (entered === undefined) return 'cancelled';
                        if (entered.trim() && entered.length <= 4096) { reason = entered.trim(); break; }
                        controls.notice(ko ? '4096자 이내의 이유를 입력하세요.' : 'Enter a nonempty reason within 4096 characters.');
                    }
                    const policy = { ...prior, baseRepairs, conditionalRepairs: conditionalRepairs as 0 | 1, technicalReentries };
                    const proposed = developmentPolicyText(policy, locale);
                    const details = `${developmentAllowanceText(original.allowance, id, locale)}\n\n${ko ? '적용할 정책' : 'Proposed policy'}: ${proposed}\n${escapeDisplayControls(reason)}\n\n` +
                        (ko
                            ? '사용한 횟수와 원본 기록을 보존합니다. 적용 후 실행 재개는 원본 작업에서 별도로 검토합니다.'
                            : 'Spent usage and original records are preserved. Review resumption separately on the original work.');
                    if (!await confirmAfterWorkReview(title, details, ko ? '변경 검토 완료' : 'Finish policy review', ko ? '정책 적용' : 'Apply policy', fresh))
                        return 'cancelled';
                    fresh();
                    const changed = host.controller.configureChangeDevelopmentAllowance({
                        workId: id, expectedFingerprint: original.fingerprint,
                        reason: reason.trim(), policy
                    });
                    assertCurrent();
                    await host.show(title, developmentAllowanceText(changed.developmentAllowance!, id, locale));
                    return 'completed';
                }
                if (parsed.action === 'result')
                    return reviewChangeResult(host, parsed.workId, target, assertCurrent, { context, explicitId: true });
                if (parsed.action === 'inspect') {
                    await inspect(parsed.workId, target, assertCurrent, locale);
                    return;
                }
                return act(parsed.action, parsed.workId);
            }
            let action = parsed.action;
            let resultLinkUnavailable = false;
            if (action === 'result') {
                const showResult = (id: string) => reviewChangeResult(host, id, target, assertCurrent, { context });
                const currentWork = before.workId;
                let linked: string | null = null;
                if (!parsed.delegatedOnly) {
                    if (currentWork && observeRecovery(() => Boolean(host.controller.inspectChangeActivity(currentWork))) !== false)
                        return showResult(currentWork);
                    if (!before.role) {
                        try {
                            const route = host.controller.conversationChange(target);
                            linked = route.workId;
                            if (linked && route.capturedContinuation) return showResult(linked);
                        }
                        catch (error) {
                            if (error instanceof ContextAssignmentUnavailable && error.workId)
                                return showResult(error.workId);
                            resultLinkUnavailable = true;
                        }
                    }
                }
                const delegated = await delegatedResult(target, assertCurrent, locale, context, parsed.delegatedOnly);
                if (delegated !== 'registry') {
                    if (delegated) return delegated;
                    if (linked) return showResult(linked);
                }
            }
            let projectId: string | undefined = action === 'result' ? before.projectId ?? undefined : undefined, cursor: string | undefined;
            let focusedResult: string | undefined;
            const newer: (string | undefined)[] = [];
            while (true) {
                assertCurrent();
                const page = host.controller.listChanges({ limit: 50, ...(projectId ? { projectId } : {}), ...(cursor ? { before: cursor } : {}) });
                const returnToInspection = parsed.action === 'inspect' && action !== 'inspect';
                const listTitle = [
                    t(action === 'result' ? 'result.title' : `change.registry.${action}`),
                    projectId ?? t('change.registry.allScope'),
                    ...(cursor ? [t('change.registry.olderPage')] : []),
                    ...(!page.changes.length ? [t('change.registry.empty')] : []),
                ].join(' · ');
                const title = resultLinkUnavailable ? listTitle + '\n' + t('result.originalLinkUnavailable') : listTitle;
                const selected = await chooseUiItem(host, title, [
                    ...page.changes.map(work => ({
                        value: 'work:' + work.workId,
                        label: t('change.registry.work', {
                            project: work.projectId, id: work.workId, state: work.state, phase: work.recordedPhase,
                            preview: escapeDisplayControls(work.requestPreview.replace(/\s+/gu, ' ')).slice(0, 90),
                        }),
                    })),
                    ...(controls && action === 'inspect' ? [
                        { value: 'start', label: t('change.registry.start') },
                        { value: 'resume', label: t('change.registry.chooseResume') },
                        { value: 'cancel', label: t('change.registry.chooseCancel') },
                    ] : []),
                    ...(page.nextCursor ? [{ value: 'older', label: t('change.registry.older') }] : []),
                    ...(newer.length ? [{ value: 'newer', label: t('change.registry.newer') }] : []),
                    { value: 'refresh', label: t('change.registry.refresh') },
                    ...(before.projectId && projectId !== before.projectId ? [{ value: 'current', label: t('change.registry.current') }] : []),
                    ...(projectId || cursor ? [{ value: 'all', label: t('change.registry.all') }] : []),
                    { value: 'close', label: t(returnToInspection ? 'workRecovery.backToSource' : 'change.registry.close') },
                ], focusedResult);
                if (!selected || selected === 'close') {
                    if (returnToInspection && host.isCurrent(target)) {
                        action = 'inspect';
                        continue;
                    }
                    return 'cancelled';
                }
                assertCurrent();
                if (selected === 'start')
                    return start();
                if (selected === 'resume' || selected === 'cancel') {
                    action = selected;
                    continue;
                }
                if (selected === 'older' && page.nextCursor) {
                    newer.push(cursor);
                    cursor = page.nextCursor;
                    focusedResult = undefined;
                    continue;
                }
                if (selected === 'refresh')
                    continue;
                if (selected === 'newer') {
                    cursor = newer.pop();
                    focusedResult = undefined;
                    continue;
                }
                if (selected === 'current' || selected === 'all') {
                    projectId = selected === 'current' ? before.projectId ?? undefined : undefined;
                    cursor = undefined;
                    newer.length = 0;
                    focusedResult = undefined;
                    continue;
                }
                const chosen = page.changes.find(work => 'work:' + work.workId === selected);
                if (!chosen)
                    throw Error('Unknown retained change selection; reopen /change');
                if (action === 'inspect') {
                    await inspect(chosen.workId, target, assertCurrent, locale);
                    if (!host.isCurrent(target))
                        return 'cancelled';
                    continue;
                }
                if (action === 'result') focusedResult = selected;
                const outcome = action === 'result'
                    ? await reviewChangeResult(host, chosen.workId, target, assertCurrent, { context })
                    : await act(action, chosen.workId);
                if (outcome && outcome !== 'cancelled' || !host.isCurrent(target))
                    return outcome ?? 'cancelled';
            }
        }
    };
    return [command, {
        name: 'result', descriptionId: 'command.description.result', argumentHint: '[WORK_ID | --delegated]', opensInspection: () => true,
        discoveryActions: [{ argument: '--delegated', descriptionId: 'command.description.resultDelegated' }],
        acceptsArgument: argument => !!parseChangeArgument('result ' + argument),
        run: (argument, target, context) => command.run(argument ? 'result ' + argument : 'result', target, context)
    }];
}
