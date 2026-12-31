import { configuredGoalTurns, defaultGoalTurns, goalAllowance, maximumGoalTurns } from '../controller/goal-allowance.js';
import { goalTextIssue, goalTextLimits } from '../controller/goal-definition.js';
import type { Controller } from '../controller/controller.js';
import type { ConversationModelRequest, ConversationTurnResult } from '../controller/interaction-types.js';
import { uiText, translator, type UiLocale } from './i18n.js';
import type { GoalProgress, GoalSummary, GoalEndpoint, GoalVerdict } from '../controller/goal-types.js';
import type { HostCommand, HostCommandOutcome, HostCommandContext } from './host-commands.js';
import { showReviewAction, showReviewText, type ReviewPageHost } from './exact-review.js';
import { quoteText } from './inspection-text.js';
import { plainTerminalText } from './chrome.js';
import { truncateToWidth } from '@earendil-works/pi-tui';
import { observeRecovery } from './recovery-navigation.js';
import { acceptsSingleLineInput, readSingleLineInput } from './product-input.js';
import { availableWorkAllowance } from '../controller/work-recovery.js';
import { ControllerError } from '../controller/types.js';
import { sameJson } from '../shared/values.js';
interface GoalCommandHost {
    controller: Controller;
    isCurrent(target: string): boolean;
    input(title: string, value: string, description?: string, pasteIssue?: string): Promise<string | undefined>;
    choose(title: string, labels: string[]): Promise<string | undefined>;
    resolve(target: string): Promise<ConversationModelRequest>;
    configureRuntime?(target: string): Promise<boolean>;
    readiness?(target: string, context?: HostCommandContext): Promise<HostCommandOutcome>;
    setupRequired?(target: string): boolean;
    notice(text: string): void;
    show?: ReviewPageHost['show'];
    locale?(target: string): UiLocale;
    work?(target: string, context?: HostCommandContext, workId?: string): Promise<HostCommandOutcome>;
    inputs?(target: string, context?: HostCommandContext): Promise<HostCommandOutcome>;
}
type GoalView = ReturnType<Controller['inspectGoal']>;

/** Known owner-work spend is guidance; ordinary admission remains authoritative. */
export function goalAnswerWorkAvailable(controller: Controller, target: string, workId: string): boolean {
    return !controller.isOrdinaryOwnerWork(target, workId) ||
        availableWorkAllowance(controller.inspectWorkAllowance(workId).execution) > 0;
}

function goalActivity(view: GoalView, conversation: ReturnType<Controller['inspectConversation']>) {
    const terminal = ['COMPLETED', 'CANCELLED'].includes(view.state);
    // Dependency continuation can own a live runner without a RUNNING attempt.
    const coordinating = !terminal && !view.reviewInputHold && (['ACTIVE', 'REVIEWING'].includes(view.state) || view.state === 'WAITING_DEPENDENCY' && !view.externalWait ||
        view.attempts.some(a => a.state === 'RUNNING'));
    const canStart = view.endpoint !== null && !view.reviewInputHold && !terminal && !coordinating && view.startedAttempts < view.turnLimit &&
        !['RUNNING', 'SETTLING', 'UNKNOWN'].includes(conversation.state);
    return { terminal, coordinating, canStart };
}

export function goalCommands(host: GoalCommandHost): HostCommand[] {
    const { controller } = host;
    const act = async (action: string, target: string, argument = '', context?: HostCommandContext): Promise<HostCommandOutcome> => {
        const before = controller.inspectConversation(target), goal = controller.conversationGoal(target);
        const model = controller.getConversationModelChoice(target), language = controller.getConversationLanguage(target);
        const locale = host.locale?.(target) ?? 'en', t = translator(locale);
        const current = () => {
            const now = controller.inspectConversation(target);
            if (!host.isCurrent(target) || now.generation !== before.generation || now.projectId !== before.projectId || now.archived ||
                now.deleted || controller.getConversationModelChoice(target).revision !== model.revision ||
                controller.getConversationLanguage(target).revision !== language.revision)
                throw Error(t('goal.sourceChanged'));
        };
        const choose = async (title: string, rows: string[]) => { current(); const selected = await host.choose(title, rows); current(); return selected; };
        const input = async (title: string, value: string, description?: string, pasteIssue?: string) => {
            current();
            const text = await host.input(title, value, description, pasteIssue);
            current();
            return text;
        };
        const unchangedGoal = (issue: 'goal.definitionChanged' | 'goal.allowanceChanged' = 'goal.definitionChanged') => {
            current();
            const now = controller.conversationGoal(target);
            if (now?.goalId !== goal?.goalId || now?.revision !== goal?.revision || now?.turnLimit !== goal?.turnLimit ||
                now?.startedAttempts !== goal?.startedAttempts)
                throw Error(t(issue));
        };
        const creation = () => observeRecovery(() => controller.inspectGoalCreation(target));
        const currentForm = (issue: 'goal.definitionChanged' | 'goal.allowanceChanged' = 'goal.definitionChanged') => {
            unchangedGoal(issue);
            if (action === 'create' && creation()?.hold !== null) throw Error(t('goal.createChanged'));
        };
        const reviewCreation = async (fromEmpty = false): Promise<HostCommandOutcome | undefined> => {
            let reviewed = false;
            while (true) {
                unchangedGoal();
                const observed = creation(), hold = observed?.hold;
                if (hold === null) {
                    if (reviewed && !fromEmpty) { host.notice(t('goal.createChanged')); return 'cancelled'; }
                    return;
                }
                reviewed = true;
                const routes = new Map<string, 'goal' | 'inputs' | 'setup'>();
                if (hold?.kind === 'goal' && hold.goalId === goal?.goalId) routes.set(t('goal.openExisting'), 'goal');
                if (hold?.kind === 'inputs' && host.inputs) routes.set(t('goal.inspectInputs'), 'inputs');
                if (hold?.kind !== 'goal' && host.readiness) routes.set(t('goal.setup'), 'setup');
                const title = !observed || hold?.kind === 'goal' && hold.goalId !== goal?.goalId ? t('goal.createUnavailable')
                    : t(hold?.kind === 'goal'
                        ? 'goal.createBlockedGoal'
                        : hold?.kind === 'inputs' ? 'goal.createBlockedInputs' : 'goal.createBlockedConversation');
                const picked = await choose(title, [t('goal.back'), ...routes.keys()]);
                unchangedGoal();
                if (!picked || picked === t('goal.back')) return 'cancelled';
                if (!sameJson(creation(), observed)) continue;
                const route = routes.get(picked);
                if (!route) throw Error(t('goal.unknownChoice'));
                // Recovery is a separate owner action, never acknowledgement of
                // this unsent creation request or permission to create afterwards.
                const outcome = route === 'goal' ? await act('inspect', target)
                    : route === 'inputs' ? await host.inputs!(target) : await host.readiness!(target);
                if (outcome === 'started') return outcome;
                if (!host.isCurrent(target) || !fromEmpty) return 'cancelled';
            }
        };
        const textIssue = (value: string, limit: number) => {
            const issue = goalTextIssue(value, limit);
            return issue === 'required' ? t('goal.textRequired') : issue === 'tooLong' ? t('goal.textTooLong', { limit })
                : issue ? t('goal.textSingleLine') : undefined;
        };
        const textInput = (title: string, initial: string, limit: number, initialIssue?: string) => readSingleLineInput(
            async (value, issue) => {
                currentForm();
                const entered = await input(title, value, issue ?? initialIssue, t('goal.textSingleLine'));
                currentForm();
                return entered;
            }, initial, t('goal.textSingleLine'), value => textIssue(value, limit));
        const endpointLabel = (endpoint: GoalEndpoint | null) => t(endpoint === 'response' ? 'goal.endpoint.response'
            : endpoint === 'review-ready-change'
                ? 'goal.endpoint.reviewed'
                : endpoint === 'landed-change' ? 'goal.endpoint.landed' : 'goal.endpoint.undeclared');
        const chooseEndpoint = async (old?: GoalEndpoint | null): Promise<GoalEndpoint | undefined> => {
            const suggested = old ?? (before.projectId ? 'review-ready-change' : 'response');
            const endpoints: GoalEndpoint[] = [suggested,
                ...(['response', 'review-ready-change', 'landed-change'] as const).filter(value => value !== suggested)];
            const chosen = await choose(t('goal.endpoint.choose'), [...endpoints.map(endpointLabel), t('goal.back')]);
            if (!chosen || chosen === t('goal.back')) return;
            return endpoints.find(value => endpointLabel(value) === chosen);
        };
        const definition = async (old?: GoalSummary, initial?: string) => {
            currentForm();
            if (old && [old.objective, ...old.criteria].some(value => !acceptsSingleLineInput(value)))
                throw Error(t('goal.textLegacy'));
            const initialIssue = initial === undefined ? undefined :
                !acceptsSingleLineInput(initial) ? t('goal.textSingleLine') : textIssue(initial, goalTextLimits.objective);
            const objective = initial !== undefined && !initialIssue ? initial :
                await textInput(t('goal.objectiveInput'), initial ?? old?.objective ?? '', goalTextLimits.objective, initialIssue);
            if (objective === undefined) return;
            const values: string[] = [];
            let index = 0, customizeAllowance = false;
            do {
                const criterion = await textInput(t('goal.criterionInput', { index: index + 1 }), old?.criteria[index] ?? '', goalTextLimits.criterion);
                if (criterion === undefined) return;
                values.push(criterion);
                index++;
                if (old && index < old.criteria.length) continue;
                const save = old ? t('goal.criteriaUse') : t('goal.saveDefault', { limit: defaultGoalTurns });
                const action = await choose(t('goal.criteriaInput'), [save,
                    ...(!old ? [t('goal.customAllowance')] : []),
                    ...(index < 16 ? [t('goal.criteriaAdd')] : [])]);
                currentForm();
                if (!action) return;
                if (!old && action === t('goal.customAllowance')) { customizeAllowance = true; break; }
                if (action === save) break;
                if (action !== t('goal.criteriaAdd')) throw Error(t('goal.unknownChoice'));
            } while (index < 16);
            const endpoint = await chooseEndpoint(old?.endpoint);
            if (!endpoint) return;
            return { value: { objective, criteria: values, endpoint }, customizeAllowance };
        };
        const allowanceInput = async (title: string, initial: string, maximum: number, validate: (value: number) => number, selectedDefault?: () => number) => {
            let staged = '';
            while (true) {
                currentForm('goal.allowanceChanged');
                const raw = await input(title, staged, t('allowance.default', { value: initial, maximum }));
                currentForm('goal.allowanceChanged');
                if (raw === undefined) return;
                // Blank means the configured default, including its validation.
                // An explicit number can override an invalid ambient default.
                if (!raw.trim() && selectedDefault) return validate(selectedDefault());
                staged = raw;
                try {
                    const selected = raw.trim() || initial;
                    return validate(/^[0-9]+$/u.test(selected) ? Number(selected) : Number.NaN);
                }
                catch {
                    current();
                    host.notice(t('goal.allowanceInvalid', { maximum }));
                }
            }
        };
        current();
        if (action === 'create') {
            const blocked = await reviewCreation();
            if (blocked) return blocked;
            const draft = await definition(undefined, argument || undefined);
            if (!draft)
                return 'cancelled';
            const limit = draft.customizeAllowance
                ? await allowanceInput(t('goal.allowanceInput'), String(defaultGoalTurns), maximumGoalTurns, goalAllowance, configuredGoalTurns) : configuredGoalTurns();
            if (limit === undefined)
                return 'cancelled';
            currentForm();
            controller.createGoal({
                conversationId: target,
                ...draft.value,
                turnLimit: limit
            });
            host.notice(t('goal.saved'));
            return 'completed';
        }
        if (!goal && action !== 'inspect')
            throw Error(t('goal.missing'));
        if (!goal) {
            const assertEmpty = () => {
                if (controller.conversationGoal(target)) throw Error(t('goal.sourceChanged'));
            };
            while (true) {
                assertEmpty();
                const blocked = await reviewCreation(true);
                if (blocked) return blocked;
                const chosen = await choose(t('goal.empty'), [t('goal.emptyBack'), t('goal.createEntry')]);
                assertEmpty();
                if (!chosen || chosen === t('goal.emptyBack'))
                    return 'cancelled';
                if (chosen !== t('goal.createEntry'))
                    throw Error(t('goal.unknownChoice'));
                const outcome = await act('create', target, '', context);
                if (outcome !== 'cancelled' || !host.isCurrent(target))
                    return outcome;
            }
        }
        const control = {
            goalId: goal.goalId,
            expectedRevision: goal.revision
        };
        const unchanged = () => {
            current();
            const now = controller.conversationGoal(target);
            if (now?.goalId !== goal.goalId || now.revision !== goal.revision)
                throw Error(t('goal.definitionChanged'));
        };
        const runtimeRequired = () => !!before.projectId && !controller.options.runtimeProfile;
        const configureRuntime = host.configureRuntime;
        const runtimeAction = t('requestSetup.openRuntime');
        const pendingGoalInputs = () => observeRecovery(() => controller.pendingGoalInput(goal.goalId));
        const pendingInput = () => {
            const pending = pendingGoalInputs();
            const [receipt, another] = pending ?? [];
            const inputs = receipt && !another && host.show
                ? observeRecovery(() => controller.inspectConversationInputs(target)) : [];
            const input = inputs?.find(row => row.inputId === receipt?.inputId);
            const original = input?.state === 'QUEUED' && input.text !== null ? input : undefined;
            const allowance = original?.workId && original.workId === before.workId
                ? observeRecovery(() => goalAnswerWorkAvailable(controller, target, original.workId!)) : true;
            const ownerWork = allowance === false ? original?.workId : undefined;
            const unavailable = pending === undefined || inputs === undefined || allowance === undefined;
            return {
                original: original && { ...original, exhaustedGoalWorkId: original.exhaustedGoalWorkId ?? ownerWork },
                unavailable, blocked: unavailable || !!receipt && !original
            };
        };
        const checkGoalState = (view: GoalView) => {
            unchanged();
            const latest = controller.inspectGoal(goal.goalId);
            if (latest.state !== view.state || latest.externalWait !== view.externalWait || latest.startedAttempts !== view.startedAttempts ||
                latest.turnLimit !== view.turnLimit || !sameJson(latest.reviewInputHold, view.reviewInputHold) ||
                latest.attempts.some(a => a.state === 'RUNNING') !== view.attempts.some(a => a.state === 'RUNNING'))
                throw Error(t('goal.stateChanged'));
            return latest;
        };
        const applyRuntime = async (view: GoalView) => {
            const latest = checkGoalState(view);
            if (!goalActivity(latest, controller.inspectConversation(target)).canStart)
                throw Error(t('goal.stateChanged'));
            if (pendingInput().blocked) return false;
            if (!runtimeRequired()) return true;
            const applied = await configureRuntime?.(target);
            checkGoalState(view);
            return applied && !runtimeRequired();
        };
        const reviewSetup = async (view: GoalView, setupContext?: HostCommandContext) => {
            checkGoalState(view);
            if (!host.readiness || !goalActivity(view, controller.inspectConversation(target)).canStart || pendingInput().blocked)
                return 'cancelled' as const;
            const source = controller.inspectConversation(target);
            const retainedInput = () => {
                const { original, blocked, unavailable } = pendingInput();
                return JSON.stringify({
                    pending: pendingGoalInputs(), blocked, unavailable, original: original && {
                        inputId: original.inputId, state: original.state, text: original.text, workId: original.workId, runId: original.runId,
                        exhaustedGoalWorkId: original.exhaustedGoalWorkId,
                    }
                });
            };
            const pending = retainedInput();
            const setupCurrent = () => {
                const now = controller.inspectConversation(target), latest = controller.inspectGoal(goal.goalId);
                return host.isCurrent(target) && !now.deleted && !now.archived && now.generation === source.generation &&
                    now.state === source.state && now.projectId === source.projectId && now.workId === source.workId &&
                    now.relationRevision === source.relationRevision &&
                    now.directionRevision === source.directionRevision && now.draft.revision === source.draft.revision &&
                    latest.revision === view.revision && latest.state === view.state && latest.startedAttempts === view.startedAttempts &&
                    latest.turnLimit === view.turnLimit && retainedInput() === pending;
            };
            const outcome = await host.readiness(target, {
                ...setupContext, goalSetupCurrent: setupCurrent,
                modelSelectionGuard: () => { setupContext?.modelSelectionGuard?.(); if (!setupCurrent()) throw Error(t('goal.sourceChanged')); }
            });
            if (outcome === 'started') return outcome;
            if (!host.isCurrent(target)) return 'cancelled' as const;
            if (!setupCurrent()) throw Error(t('goal.sourceChanged'));
            return outcome;
        };
        if (action === 'endpoint') {
            const endpoint = await chooseEndpoint(goal.endpoint);
            if (!endpoint) return 'cancelled';
            unchanged();
            controller.reviseGoal({
                ...control, objective: goal.objective, criteria: goal.criteria, endpoint,
                reason: 'Owner selected the explicit goal completion endpoint'
            });
            host.notice(t('goal.endpoint.saved'));
            return 'completed';
        }
        if (action === 'start' || action === 'resume') {
            if (goal.endpoint === null) return act('endpoint', target, '', context);
            const view = controller.inspectGoal(goal.goalId);
            const answer = action === 'resume' ? context?.submittedGoalAnswer : undefined;
            const { original, blocked } = pendingInput();
            // Enter on the current question already expresses continuation.
            // A retained answer, repaired prerequisite or later visit still needs review.
            if (answer && (!answer.isCurrent() || answer.goalId !== goal.goalId || answer.revision !== goal.revision ||
                view.state !== 'WAITING_INPUT' || view.startedAttempts < 1 || !goalActivity(view, before).canStart ||
                blocked || original?.inputId !== answer.inputId || original.fingerprint !== answer.fingerprint ||
                original.exhaustedGoalWorkId || runtimeRequired() || host.setupRequired?.(target))) {
                host.notice(t('input.goalAnswerReceived'));
                return 'cancelled';
            }
            if (view.reviewInputHold || !goalActivity(view, before).terminal && view.startedAttempts >= view.turnLimit)
                return act('inspect', target, '', context);
            if (original?.exhaustedGoalWorkId)
                return act('inspect', target, '', context);
            if (blocked) {
                const { terminal, coordinating } = goalActivity(view, before);
                if (host.inputs && !terminal && !coordinating)
                    return host.inputs(target, context);
                throw Error(t('goal.inputHeld'));
            }
            if (runtimeRequired()) {
                if (!goalActivity(view, before).canStart)
                    throw Error(t('goal.startUnavailable'));
                if (!configureRuntime)
                    throw Error(t('goal.runtimeHelp'));
                const selected = await choose(t('goal.runtimeRequired'), [t('input.recoveryBackUnchanged'), runtimeAction]);
                if (selected === runtimeAction) {
                    const applied = await applyRuntime(view);
                    if (applied || pendingInput().blocked)
                        return act('inspect', target, '', context);
                }
                return 'cancelled';
            }
            if (host.readiness && goalActivity(view, before).canStart && host.setupRequired?.(target)) {
                // Setup does not submit this command or accept a retained request.
                const outcome = await reviewSetup(view);
                if (outcome === 'started') return outcome;
                if (host.isCurrent(target)) host.notice(t('goal.setupKept'));
                return 'cancelled';
            }
            const fresh = () => {
                checkGoalState(view);
                if (answer && (!answer.isCurrent() || host.setupRequired?.(target)))
                    throw Error(t('input.goalAnswerReceived'));
                const now = pendingInput();
                if (now.blocked || now.original?.inputId !== original?.inputId ||
                    now.original?.fingerprint !== original?.fingerprint)
                    throw Error(t('goal.inputChanged'));
                if (now.original?.exhaustedGoalWorkId)
                    throw Error(t('goal.workAllowanceExhausted'));
                if (runtimeRequired())
                    throw Error(t('goal.runtimeHelp'));
            };
            if (!answer && original?.text != null && host.show) {
                const review = [
                    t('goal.inputScope'), t('goal.turns', { used: view.startedAttempts, limit: view.turnLimit }),
                    `${t('input.recoveryRequest')}\n${quoteText(original.text)}`,
                    t('input.recoveryReference', {
                        input: quoteText(original.inputId), work: original.workId ? quoteText(original.workId) : '—',
                        run: original.runId ? quoteText(original.runId) : '—'
                    }),
                ].join('\n\n');
                fresh();
                if (!await showReviewText({ show: host.show.bind(host) }, t('goal.inputReview'), review, fresh, t('input.recoveryNoAction'), locale,
                    { next: t('review.nextPage'), finish: t('review.openConfirmation') }))
                    return 'cancelled';
                const selected = await choose(t('goal.inputConfirmTitle'), [t('input.recoveryBackUnchanged'), t('goal.inputConfirm')]);
                fresh();
                if (selected !== t('goal.inputConfirm')) return 'cancelled';
            }
            const request = await host.resolve(target);
            fresh();
            controller.startGoal({
                ...control,
                ...request,
                ...(original ? { reconcileInputId: original.inputId } : {})
            });
            host.notice('');
            return 'completed';
        }
        if (action === 'reopen') {
            const eligible = () => {
                unchanged();
                const now = controller.inspectGoalReopen(goal.goalId);
                if (!now.eligible) throw Error(now.hold!);
            };
            eligible();
            const reason = await textInput(t('goal.reopenReason'), '', goalTextLimits.reason);
            if (reason === undefined) return 'cancelled';
            eligible();
            if (!host.show) throw Error(t('goal.reopenReviewUnavailable'));
            const review = JSON.stringify({
                goalId: goal.goalId, revision: goal.revision, objective: goal.objective,
                criteria: goal.criteria, endpoint: goal.endpoint, turnLimit: goal.turnLimit, startedAttempts: goal.startedAttempts,
                acceptedReview: goal.acceptedReview ?? null, reason, meaning: t('goal.reopenMeaning')
            }, null, 2);
            if (!await showReviewText({ show: host.show.bind(host) }, t('goal.reopen'), review, eligible, t('goal.back'), locale,
                { next: t('review.nextPage'), finish: t('review.openConfirmation') })) return 'cancelled';
            eligible();
            const selected = await choose(t('goal.reopenMeaning'), [t('goal.back'), t('goal.reopenConfirm')]);
            eligible();
            if (selected !== t('goal.reopenConfirm')) return 'cancelled';
            controller.reopenGoal({ ...control, reason });
            host.notice(t('goal.reopenedNotice'));
            return 'completed';
        }
        if (action === 'pause' || action === 'cancel') {
            const stopped = await controller.pauseGoal({
                ...control,
                reason: action === 'pause' ? 'Owner requested pause from /goal' : 'Owner cancelled goal coordination from /goal',
                cancel: action === 'cancel'
            });
            const status = action === 'pause' ? t('goal.pausedNotice') : stopped.startedAttempts === 0
                ? '' : t('goal.cancelledNotice');
            host.notice('historyUnavailable' in stopped
                ? [status, t('goal.historyUnavailable')].filter(Boolean).join('\n')
                : status);
            return 'completed';
        }
        if (action === 'revise') {
            const draft = await definition(goal);
            if (!draft)
                return 'cancelled';
            const reason = await textInput(t('goal.revisionReason'), '', goalTextLimits.reason);
            if (reason === undefined)
                return 'cancelled';
            controller.reviseGoal({
                ...control,
                ...draft.value,
                reason
            });
            host.notice(t('goal.revisedNotice'));
            return 'completed';
        }
        if (action === 'extend') {
            const maximum = maximumGoalTurns - goal.turnLimit;
            if (maximum < 1) throw Error(t('goal.allowanceMaximum'));
            const units = await allowanceInput(t('goal.additionalTurnsInput'), String(Math.min(defaultGoalTurns, maximum)), maximum, value => {
                const units = goalAllowance(value);
                goalAllowance(goal.turnLimit + units);
                return units;
            }, () => Math.min(configuredGoalTurns(), maximum));
            if (units === undefined)
                return 'cancelled';
            const reason = await textInput(t('goal.extensionReason'), '', goalTextLimits.reason);
            if (reason === undefined)
                return 'cancelled';
            controller.extendGoal({
                ...control,
                units,
                reason
            });
            host.notice(t('goal.extendedNotice'));
            return 'completed';
        }
        if (action !== 'inspect')
            throw Error(t('goal.usage'));
        const pendingSourceWork = () => {
            try {
                return controller.goalPendingSourceWork(goal.goalId);
            } catch {
                // The linked work registry exposes unavailable provenance separately.
                return undefined;
            }
        };
        let detail: { text: string; work: string | undefined; scrollTop: number } | undefined;
        let moreOptions = false;
        while (true) {
            unchanged();
            let view: GoalView;
            try { view = controller.inspectGoal(goal.goalId); }
            catch (error) {
                if (!(error instanceof ControllerError) || error.code !== 'GOAL_RECORD_UNAVAILABLE') throw error;
                if (goal.state === 'COMPLETED' || goal.state === 'CANCELLED') {
                    host.notice(t('goal.historyUnavailable'));
                    return 'completed';
                }
                const selected = await choose(t('goal.historyUnavailable'), [t('goal.back'), t('goal.confirmCancel')]);
                unchanged();
                if (selected !== t('goal.confirmCancel')) return 'cancelled';
                return act('cancel', target, '', context);
            }
            const conversation = controller.inspectConversation(target);
            const { terminal, coordinating, canStart } = goalActivity(view, conversation);
            const status = view.externalWait ? t('goal.externalWait') : t(`goal.state.${view.state}`);
            if (detail) {
                const last = view.attempts.at(-1);
                const held = view.reviewInputHold;
                const report = last?.kind === 'reviewer' && !view.findings.some(f => f.attemptId === last.attemptId)
                    ? (last.data as { report?: GoalVerdict } | null)?.report : undefined;
                const issues = report?.verdict === 'reject' && Array.isArray(report.findings)
                    ? report.findings.filter(f => typeof f?.description === 'string') : [];
                const result = (last?.data as { result?: ConversationTurnResult } | null)?.result;
                const recorded = view.state === 'BLOCKED' && last?.state === 'UNAVAILABLE' && result?.runId === last.runId &&
                    result.conversationId === last.conversationId && typeof result.failure === 'string'
                    ? { run: last.runId, value: plainTerminalText(result.failure.slice(0, 4096)).trim() } : undefined;
                const text = [
                    status,
                    uiText(locale, 'goal.objective', { value: view.objective }),
                    t('goal.endpoint.current', { value: endpointLabel(view.endpoint) }),
                    t('goal.criteria'), ...view.criteria.map((value, index) => `${index + 1}. ${value}`),
                    ...(held ? [t('goal.reviewInputDetails', held)] : []),
                    uiText(locale, 'goal.recordedNext', { value: view.nextAction }),
                    uiText(locale, 'goal.reason', { value: view.reason }),
                    ...(recorded?.value ? [uiText(locale, 'goal.recordedFailure', recorded)] : []),
                    uiText(locale, 'goal.turns', { used: view.startedAttempts, limit: view.turnLimit }),
                    t('goal.budgets'), t('goal.completion'), t('goal.scope'),
                    ...(coordinating ? [t('goal.pauseFirst')] : []),
                    t('goal.admission'),
                    uiText(locale, 'goal.plan', { value: view.plan }),
                    uiText(locale, 'goal.findings', { count: view.findings.filter(f => f.state === 'pending').length }),
                    ...view.findings.filter(f => f.state === 'pending').map(f => `• ${f.description}`),
                    ...(issues.length ? [t('goal.unsettledFindings'), ...issues.map(f => `• ${quoteText(f.description)}`)] : []),
                    uiText(locale, 'goal.attempts',
                        { value: view.attempts.map(a => `${a.ordinal}: ${a.kind} · ${a.state} · ${a.attemptId}`).join('\n') || t('goal.none') }),
                    uiText(locale, 'goal.review', { value: view.reviewConversationId ?? t('goal.none') }),
                    t('goal.identity', { id: view.goalId, revision: view.revision }),
                ].join('\n\n');
                const work = view.state === 'BLOCKED' && host.show && host.work ? pendingSourceWork() : undefined;
                if (detail.text !== text || detail.work !== work)
                    detail = { text, work, scrollTop: 0 };
                if (work && host.show && host.work) {
                    if (await showReviewAction({ show: host.show.bind(host) }, t('goal.details'), text, t('goal.openPendingWork'), detail)) {
                        checkGoalState(view);
                        if (pendingSourceWork() !== work)
                            throw Error(t('goal.pendingWorkChanged'));
                        const outcome = await host.work(target, context, work);
                        if (outcome !== 'cancelled' || !host.isCurrent(target))
                            return outcome;
                        continue;
                    }
                } else if (host.show) {
                    await host.show(t('goal.details'), text, undefined, detail);
                } else {
                    host.notice(text);
                }
                detail = undefined;
                continue;
            }
            const pending = !terminal && !coordinating ? pendingInput() : undefined;
            const blockedInput = pending?.blocked ?? false;
            const exhaustedWork = pending?.original?.exhaustedGoalWorkId;
            const lastAuthor = view.attempts.at(-1);
            const report = (lastAuthor?.data as { report?: GoalProgress } | undefined)?.report;
            const savedRequest = view.state === 'WAITING_INPUT' && !view.externalWait &&
                conversation.state === 'IDLE' && !conversation.inputNeeded && !blockedInput &&
                !!pending?.original && !pending.original.queuedDeliveryIssue &&
                lastAuthor?.kind === 'author' && lastAuthor.state === 'SETTLED' &&
                lastAuthor.conversationId === target && lastAuthor.ordinal === view.startedAttempts &&
                report?.disposition === 'need-owner' && report.reason === view.reason &&
                report.nextAction === view.nextAction && report.plan === view.plan;
            const blockedWork = view.state === 'BLOCKED' && host.work ? pendingSourceWork() : undefined;
            const linkedWorks = host.work ? observeRecovery(() => controller.goalRecoveryWorkIds(goal.goalId)) : [];
            const needsRuntime = canStart && !blockedInput && !exhaustedWork && runtimeRequired();
            const needsSetup = !!host.setupRequired?.(target);
            const create = terminal ? creation() : undefined;
            const routes = new Map<string, string>();
            if (exhaustedWork && host.work) routes.set(t('input.recoveryReviewAllowance'), 'allowance');
            if (blockedWork) routes.set(t('goal.openPendingWork'), 'pending-work');
            routes.set(t('goal.details'), 'details');
            if (terminal) {
                if (view.state === 'COMPLETED' && observeRecovery(() => controller.inspectGoalReopen(goal.goalId).eligible) === true)
                    routes.set(t('goal.reopen'), 'reopen');
                if (create?.hold === null)
                    routes.set(t('goal.new'), 'create');
                else if (create?.hold?.kind === 'inputs' && host.inputs)
                    routes.set(t('goal.inspectInputs'), 'inputs');
                else if ((!create || create.hold?.kind === 'conversation') && host.readiness)
                    routes.set(t('goal.setup'), 'creation-setup');
            } else if (view.reviewInputHold) {
                routes.set(t('goal.cancel'), 'cancel');
            } else if (coordinating) {
                routes.set(t('goal.pause'), 'pause');
                routes.set(t('goal.cancel'), 'cancel');
            } else {
                if (view.endpoint === null) routes.set(t('goal.endpoint.select'), 'endpoint');
                if (blockedInput && host.inputs) {
                    routes.set(t('goal.inspectInputs'), 'inputs');
                } else if (canStart && !blockedInput && !exhaustedWork) {
                    if (configureRuntime && needsRuntime) routes.set(runtimeAction, 'runtime');
                    else routes.set(t(view.state === 'READY' ? 'goal.start' : 'goal.resume'), view.state === 'READY' ? 'start' : 'resume');
                }
                if (view.startedAttempts >= view.turnLimit && view.turnLimit < maximumGoalTurns) routes.set(t('goal.extend'), 'extend');
                routes.set(t('goal.revise'), 'revise');
                if (view.startedAttempts < view.turnLimit && view.turnLimit < maximumGoalTurns) routes.set(t('goal.extend'), 'extend');
                routes.set(t('goal.cancel'), 'cancel');
            }
            if (host.work && (!terminal || linkedWorks === undefined || linkedWorks.length > 0)) routes.set(t('goal.work'), 'work');
            if (host.readiness && canStart && !blockedInput) routes.set(t('goal.setup'), 'setup');
            routes.set(t('goal.close'), 'close');
            const excerpt = (value: string) => truncateToWidth(plainTerminalText(value).replace(/\s+/gu, ' ').trim(), 82, '…');
            const exhausted = !terminal && !view.reviewInputHold && !coordinating && view.startedAttempts >= view.turnLimit;
            const actions = new Map([...routes].map(([label, action]) => [action, label]));
            const priority = terminal ? ['inputs', 'work', 'create', 'creation-setup', 'details'] : coordinating ? ['pause', 'details']
                : ['inputs', 'endpoint', 'allowance', 'pending-work', ...(exhausted ? ['extend'] : []), 'runtime',
                    ...(needsSetup ? ['setup'] : []), 'start', 'resume', 'details'];
            const primary = priority.find(action => actions.has(action))!;
            const main = [...new Set(['close', primary, 'details'])];
            const optional = [...actions.keys()].some(action => !main.includes(action));
            actions.set('more', t('goal.more'));
            actions.set('overview', t('goal.backToOverview'));
            const visible: string[] = moreOptions ? ['overview', primary, ...[...routes.values()].filter(action => action !== primary)]
                : [...main, ...(optional ? ['more'] : [])];
            const explain = !savedRequest && ['WAITING_DEPENDENCY', 'WAITING_INPUT', 'BLOCKED'].includes(view.state);
            const guidance = [
                ...(view.reviewInputHold ? [t('goal.reviewInputHeld')] : []),
                ...(view.endpoint === null ? [t('goal.endpoint.undeclared')] : []),
                ...(terminal && create?.hold?.kind === 'inputs' ? [t('goal.createBlockedInputs')] : []),
                ...(terminal && !create ? [t('goal.createUnavailable')] :
                    terminal && create?.hold?.kind === 'conversation' ? [t('goal.createBlockedConversation')] : []),
                ...(exhaustedWork ? [t('goal.workAllowanceExhausted')] :
                    explain ? [t('goal.reason', { value: excerpt(view.reason) })] : []),
                ...(blockedInput ? [t(pending?.unavailable ? 'input.recoveryListUnavailable' : 'goal.inputHeld')] : []),
                ...(exhausted ? [
                    t(routes.has(t('goal.extend')) ? 'goal.exhaustedExtend' : 'goal.exhaustedMaximum')
                ] : explain && !blockedInput && !exhaustedWork
                    ? [t('goal.next', { value: excerpt(view.nextAction) })] : []),
            ];
            const title = [t('goal.overviewTitle', { state: savedRequest ? t('goal.requestSaved') : status }),
            moreOptions ? t('goal.more') : excerpt(view.objective),
            t('goal.turns', { used: view.startedAttempts, limit: view.turnLimit }),
            ...(needsRuntime ? [t('goal.runtimeRequired')] : []), ...guidance,
            ...(linkedWorks === undefined ? [t('goal.workLinksUnavailable')] : []),
            t('goal.nextControl', { action: actions.get(primary)! })].join('\n');
            const chosen = await choose(title, visible.map(action => actions.get(action)!));
            unchanged();
            if (!chosen && moreOptions) { moreOptions = false; continue; }
            if (!chosen) return 'cancelled';
            const next = visible.find(action => actions.get(action) === chosen);
            if (!next) throw Error(t('goal.unknownChoice'));
            if (next === 'close') return 'cancelled';
            if (next === 'more' || next === 'overview') {
                checkGoalState(view);
                moreOptions = next === 'more';
                continue;
            }
            if (next === 'runtime') {
                await applyRuntime(view);
                continue;
            }
            checkGoalState(view);
            if (next === 'creation-setup' && host.readiness) {
                if (!sameJson(creation(), create)) continue;
                const outcome = await host.readiness(target);
                if (outcome === 'started') return outcome;
                if (!host.isCurrent(target)) return 'cancelled';
                return act('inspect', target);
            }
            if (['setup', 'start', 'resume'].includes(next) && needsSetup !== !!host.setupRequired?.(target)) continue;
            if (next === 'setup' && host.readiness) {
                const outcome = await reviewSetup(view, context);
                if (outcome === 'started' || !host.isCurrent(target)) return outcome;
                return act('inspect', target, '', context);
            }
            if (next === 'pending-work' && host.work && blockedWork) {
                if (pendingSourceWork() !== blockedWork)
                    throw Error(t('goal.pendingWorkChanged'));
                const outcome = await host.work(target, context, blockedWork);
                if (outcome !== 'cancelled' || !host.isCurrent(target)) return outcome;
                continue;
            }
            if (next === 'allowance' && host.work && exhaustedWork) {
                const current = pendingInput().original;
                if (current?.inputId !== pending?.original?.inputId || current?.fingerprint !== pending?.original?.fingerprint ||
                    current?.exhaustedGoalWorkId !== exhaustedWork)
                    continue;
                const outcome = await host.work(target, context, exhaustedWork);
                if (outcome !== 'cancelled' || !host.isCurrent(target)) return outcome;
                continue;
            }
            if (next === 'inputs' && host.inputs) {
                if (terminal ? creation()?.hold?.kind !== 'inputs' : !pendingInput().blocked) continue;
                const outcome = await host.inputs(target, context);
                if (outcome !== 'cancelled' || !host.isCurrent(target)) return outcome;
                continue;
            }
            if (next === 'start' || next === 'resume') {
                const current = pendingInput();
                if (current.blocked || current.original?.exhaustedGoalWorkId || runtimeRequired()) continue;
            }
            if (next === 'details') {
                detail = { text: '', work: undefined, scrollTop: 0 };
                continue;
            }
            if (next === 'cancel') {
                const confirmed = await choose(t('goal.cancelScope'), [t('goal.back'), t('goal.confirmCancel')]);
                unchanged();
                if (!confirmed || confirmed === t('goal.back')) continue;
                if (confirmed !== t('goal.confirmCancel')) throw Error(t('goal.unknownChoice'));
            }
            if (next === 'work' && !sameJson(observeRecovery(() => controller.goalRecoveryWorkIds(goal.goalId)), linkedWorks))
                throw Error(t('goal.pendingWorkChanged'));
            const outcome = next === 'work' && host.work
                ? await host.work(target, context, linkedWorks?.length === 1 ? linkedWorks[0] : undefined)
                : await act(next, target, '', context);
            if (outcome !== 'cancelled' || !host.isCurrent(target)) return outcome;
        }
    };
    return [{
        name: 'goal',
        descriptionId: 'command.description.goal',
        argumentHint: '[create|start|resume|pause|inspect|revise|extend|reopen|cancel]',
        run: async (argument, target, context) => {
            const match = /^\s*(\S+)(?:\s+([\s\S]*))?$/u.exec(argument);
            return act(match?.[1] || 'inspect', target, match?.[2] ?? '', context);
        }
    }];
}
