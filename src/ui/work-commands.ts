import { isOwnerRecoveryReason } from '../shared/delegation.js';
import { isDeepStrictEqual } from 'node:util';
import type { Controller } from '../controller/controller.js';
import { ControllerError } from '../controller/types.js';
import { isWorkSettlementUnconfirmed } from '../controller/work-recovery.js';
import type { HostCommand, HostCommandOutcome, HostCommandExecutor } from './host-commands.js';
import { showExactInspection, showExactReview, type ReviewPageHost } from './exact-review.js';
import { reviewChangeResult } from './change-commands.js';
import type { CopiedProjectEntry } from './copied-project.js';
import { uiText, translator, type UiLocale } from './i18n.js';
import { availableWorkAllowance, workAllowanceText } from './work-allowance-presentation.js';
import { reviewCriteriaRefresh } from './criteria-refresh.js';
import { truncateToWidth } from '@earendil-works/pi-tui';
import { conversationDisplayIdentity, plainTerminalText } from './chrome.js';
import { workOriginGuidance, workRecoveryGuidance } from './work-recovery-guidance.js';
import { ownerActivationGuidance } from './startup-guidance.js';
import { inspectWorkResumeEntry, workOriginLifecycle } from './work-resume-entry.js';
import { escapeDisplayControls } from './inspection-text.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { observeRecovery } from './recovery-navigation.js';
import { developmentAllowanceSummary } from './development-allowance.js';
type WorkRecoveryAction = 'back' | 'more' | 'overview' | 'browse' | 'result' | 'inspect' | 'resume' | 'replan' | 'cancel-change' | 'criteria' | 'details' | 'obligations' | 'findings' | 'open' | 'restore' | 'cancel-work' | 'startup' | 'ordinary' | 'context' | 'change-source' | 'execution' | 'resolution' | 'activation' | 'shared-work' | 'allowance-hold' | 'development-policy' | 'local-check';
/** Bind the choice to the displayed subject and action routing; detailed evidence has its own guards. */
const workMenuSource = (work: ReturnType<Controller['inspectWorkRecovery']>) => [
    work.workId, work.epoch, work.generation, work.sourceId, work.projectId, work.lineageRoot,
    work.state, work.recordedPhase, work.governed, work.kind, work.contextDerived, work.predecessorRecovery,
    work.sourceConversationId, work.conversationId, work.replanKind, work.activationPending, work.recoveryHold?.kind,
    work.recoveryHold?.workflowCriteriaBlocksResume, work.heldDirectionCount,
];
const workOriginScope = (work: ReturnType<Controller['inspectWorkRecovery']>) =>
    [work.workId, work.epoch, work.generation, work.sourceId, work.projectId, work.conversationId];
// A technical-counter-only change can refresh a read-only detail view. Policy,
// episode, diagnosis and action holds still bind the displayed choice.
const developmentMenuSource = (view: ReturnType<Controller['inspectChangeDevelopmentAllowance']> | undefined, readOnly: boolean) => {
    if (!view || !readOnly) return view;
    const { fingerprint: _fingerprint, ...details } = view;
    return details;
};
interface WorkHost extends ReviewPageHost, UiChoiceHost {
    controller: Controller;
    copiedProject?: CopiedProjectEntry;
    isCurrent(target: string): boolean;
    input(title: string, value: string, description?: string): Promise<string | undefined>;
    notice(text: string): void;
    activate(target: string): Promise<void>;
    execute?: HostCommandExecutor;
    locale?(target: string): UiLocale;
}
export function workCommands(host: WorkHost): HostCommand[] {
    const c = host.controller;
    return [{
        name: 'work', descriptionId: 'command.description.work', argumentHint: '[WORK_ID]', opensInspection: () => true,
        run: async (argument, target, context) => {
            const source = c.inspectConversation(target), choice = c.getConversationModelChoice(target), language = c.getConversationLanguage(target);
            const locale = host.locale?.(target) ?? 'en', t = translator(locale);
            const shorten = (value: unknown, max = 32768) => {
                const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
                return text.length > max ? text.slice(0, max) + '\n' + t('workRecovery.shortened') : text;
            };
            const current = () => {
                const now = c.inspectConversation(target);
                if (!host.isCurrent(target) || now.generation !== source.generation || now.projectId !== source.projectId || now.archived ||
                    now.deleted || c.getConversationModelChoice(target).revision !== choice.revision ||
                    c.getConversationLanguage(target).revision !== language.revision)
                    throw Error(t('workRecovery.sourceChanged'));
            };
            const choose = async (title: string, rows: string[]) => {
                if (new Set(rows).size !== rows.length) throw Error(t('workRecovery.ambiguous'));
                const selected = await host.choose(title, rows);
                current();
                if (selected !== undefined && !rows.includes(selected)) throw Error(t('workRecovery.choiceUnknown'));
                return selected;
            };
            const reviewForConfirmation = (title: string, value: unknown, fresh: () => void, suffix: string, mayAdvance?: () => Promise<boolean>) =>
                showExactReview(host, title, value, fresh, suffix, locale, {
                    next: t('review.nextPage'), finish: t('review.openConfirmation'),
                    ...(mayAdvance ? { mayAdvance } : {}),
                });
            const evidence = async (id: string, kind: 'obligations' | 'findings') => {
                let cursor: string | undefined;
                const back: (string | undefined)[] = [];
                while (true) {
                    current();
                    const page = c.listWorkEvidence(id, kind, cursor), labels = page.items.map(item => `${item.id} · ${kind === 'findings'
                        ? (item.producer?.role ?? t('workRecovery.producerUnavailable')) + ' · ' + (item.disposition?.status ?? t('workRecovery.undisposed'))
                        : (item.data.state ?? t('workRecovery.stateUnavailable')) + ' · ' + (item.data.kind ?? t('workRecovery.obligation'))}`);
                    const picked = await choose(`${kind === 'findings'
                        ? t('workRecovery.findings')
                        : t('workRecovery.obligations')} · #${id}`,
                        [...labels, ...(page.nextCursor ? [t('workRecovery.olderEvidence')] : []),
                        ...(back.length ? [t('workRecovery.newerEvidence')] : []), t('workRecovery.closeEvidence')]);
                    current();
                    if (!picked || picked === t('workRecovery.closeEvidence'))
                        return;
                    if (picked === t('workRecovery.olderEvidence') && page.nextCursor) {
                        back.push(cursor);
                        cursor = page.nextCursor;
                        continue;
                    }
                    if (picked === t('workRecovery.newerEvidence') && back.length) {
                        cursor = back.pop();
                        continue;
                    }
                    const item = page.items[labels.indexOf(picked)];
                    if (!item)
                        throw Error(t('workRecovery.evidenceChanged'));
                    await host.show(t(kind === 'findings' ? 'workRecovery.findingsTitle' : 'workRecovery.obligationsTitle', { id: item.id }), shorten(item));
                    current();
                }
            };
            const showAllowanceHold = async (review: ReturnType<Controller['inspectWorkAllowanceExtension']>) => {
                const id = review.snapshot.workId;
                const changed = Error(t('workRecovery.allowanceChanged'));
                try {
                    await showExactInspection(host, t('workRecovery.allowanceHeld'), {
                        explanation: t(review.holdingWorkId === id ? 'workRecovery.allowanceSelfHold'
                            : review.holdingWorkId ? 'workRecovery.allowanceHeldBody' : 'workRecovery.allowanceUnattributed',
                            { id, lineage: review.snapshot.lineageRoot }),
                        ...review,
                    }, () => {
                        current();
                        if (!isDeepStrictEqual(c.inspectWorkAllowanceExtension(id), review)) throw changed;
                    }, t('workRecovery.noExecution'), locale);
                    return true;
                } catch (error) {
                    if (error === changed) return false;
                    throw error;
                }
            };
            let savedChange = false;
            const finish = (outcome: HostCommandOutcome): HostCommandOutcome =>
                outcome === 'cancelled' && savedChange ? 'completed' : outcome;
            const inspect = async (id: string, fromRegistry = false, backLabel?: string): Promise<HostCommandOutcome | 'registry'> => {
                let known = fromRegistry;
                const read = () => {
                    try {
                        const work = c.inspectWorkRecovery(id);
                        if (work.workId === id && typeof work.request === 'string')
                            return { work, entry: inspectWorkResumeEntry(c, work, !!host.execute) };
                    } catch (error) {
                        if (!known && error instanceof ControllerError && error.code === 'MISSING_WORK' && error.workId === id)
                            throw error;
                    }
                };
                const unavailable = async () => {
                    current();
                    await host.show(t('workRecovery.recordUnavailableTitle', { id: escapeDisplayControls(id) }), t('workRecovery.recordUnavailableBody'));
                    current();
                    return 'cancelled' as const;
                };
                let refreshMessage: string | undefined;
                let moreOptions = false;
                const showSave = (message: string) => {
                    savedChange = true;
                    refreshMessage = message;
                };
                while (true) {
                    current();
                    const observed = read();
                    if (!observed)
                        return unavailable();
                    known = true;
                    let { work } = observed;
                    const { origin, originOpen, originBlocked, originHeld, live, settlementHeld, allowanceHold, allowanceUnsettled, allowanceExtension, activationGuide, runtime, resumeAvailable,
                        developmentAllowance, developmentHold } = observed.entry;
                    const routes = new Map<WorkRecoveryAction, { label: string; command: string }>();
                    const returnToProject = work.predecessorRecovery && origin && origin.projectId !== work.projectId && !!host.execute;
                    const checkProject = !work.governed && work.kind === 'command-observation' ? work.projectId : null;
                    if (host.execute && checkProject && checkProject === source.projectId)
                        routes.set('local-check', { label: t('workRecovery.localCheck'), command: '/local' });
                    if (host.execute && work.governed) {
                        if (work.recoveryHold?.kind !== 'unavailable')
                            routes.set('inspect', { label: t('workRecovery.inspectRoute'), command: `/change inspect ${id}` });
                        if (!live && !settlementHeld && !originHeld && !developmentHold && work.replanKind &&
                            (!source.role || work.sourceConversationId && work.sourceConversationId !== target))
                            routes.set('replan', {
                                label: t(work.replanKind === 'verification'
                                    ? 'change.verificationReplanAction'
                                    : work.replanKind === 'scope' ? 'change.scopeReplanAction' : 'change.checkReplanAction'),
                                command: `/change replan ${id}`
                            });
                        if (developmentAllowance)
                            routes.set('development-policy',
                                { label: locale === 'ko' ? '개발·수정 허용량 검토' : 'Review development and repair allowance', command: `/change allowance ${id}` });
                        if (resumeAvailable)
                            routes.set('resume', { label: t('workRecovery.resumeRoute'), command: `/change resume ${id}` });
                        if (['ACTIVE', 'BLOCKED', 'INTERRUPTED', 'UNKNOWN', 'QUARANTINED'].includes(work.state))
                            routes.set('cancel-change', { label: t('workRecovery.cancelRoute'), command: `/change cancel ${id}` });
                    }
                    const viewResult = uiText(locale, 'result.view'), refreshCriteria = uiText(locale, 'criteria.entry');
                    const allowanceOptions: Array<[WorkRecoveryAction, string]> = [['execution', t('workRecovery.execution')]];
                    if (work.governed)
                        allowanceOptions.push(['resolution', t('workRecovery.resolution')]);
                    const relatedWork = allowanceUnsettled && allowanceExtension?.holdingWorkId !== id ? allowanceExtension?.holdingWorkId : undefined;
                    const options: Array<[WorkRecoveryAction, string]> = [
                        ['back', backLabel ?? t(fromRegistry ? 'workRecovery.back' : 'workRecovery.backToSource')],
                        ...(work.kind === 'ordinary-conversation' && isWorkSettlementUnconfirmed(work.state)
                            ? [['startup', t('workRecovery.startup')] as [WorkRecoveryAction, string]] : []),
                        ...(activationGuide ? [['activation', t('workRecovery.activation')]] as Array<[WorkRecoveryAction, string]> : []),
                        ...(allowanceUnsettled ? [
                            ...(relatedWork ? [['shared-work', t('workRecovery.inspectSharedWork')] as [WorkRecoveryAction, string]] : []),
                            ['allowance-hold', t('workRecovery.allowanceDetails')] as [WorkRecoveryAction, string],
                        ] : allowanceOptions.filter(([action]) => action === allowanceHold)),
                        ...(work.governed ? [['result', viewResult] as [WorkRecoveryAction, string]] : []),
                        ...[...routes].map(([action, route]): [WorkRecoveryAction, string] => [action, route.label]),
                        ...(work.governed && !source.role
                            ? [['criteria', work.recoveryHold?.kind === 'blocked' && work.recoveryHold.workflowCriteriaHold === 'unavailable'
                                ? t('workRecovery.inspectCriteria') : refreshCriteria] as [WorkRecoveryAction, string]]
                            : []),
                        ['details', t('workRecovery.details')], ['obligations', t('workRecovery.obligationsCount', { count: work.obligations })],
                        ['findings', t('workRecovery.findingsCount', { count: work.findings })],
                        ...(originOpen ? [['open', t('workRecovery.open')] as [WorkRecoveryAction, string]] : []),
                        ...(origin?.archived && !origin.deleted ? [['restore', t('workRecovery.reviewArchivedOrigin')] as [WorkRecoveryAction, string]] : []),
                        ...(!work.governed && ['ordinary-conversation', 'investigation'].includes(work.kind) && work.state !== 'CANCELLED'
                            ? [['cancel-work', t('workRecovery.cancelWork')] as [WorkRecoveryAction, string]]
                            : []),
                        ...(!originBlocked && work.kind === 'ordinary-conversation' && ['CANCELLED', 'INTERRUPTED'].includes(work.state)
                            ? [['ordinary', t('workRecovery.ordinary')] as [WorkRecoveryAction, string]]
                            : []),
                        ...(!originBlocked && work.kind === 'ordinary-conversation' && work.contextDerived
                            ? [['context', t('workRecovery.context')] as [WorkRecoveryAction, string]]
                            : []),
                        ...(work.predecessorRecovery && !originHeld && !settlementHeld && !live
                            ? [['change-source', returnToProject ? t('workRecovery.reviewProjectReturn', { project: work.projectId })
                                : t('workRecovery.changeSource')] as [WorkRecoveryAction, string]] : []),
                        ...allowanceOptions.filter(([action]) => action !== allowanceHold),
                        ...(!fromRegistry ? [['browse', t('workRecovery.browseRegistry')] as [WorkRecoveryAction, string]] : []),
                    ];
                    const available = new Map(options);
                    let primary: WorkRecoveryAction;
                    if (settlementHeld) primary = available.has('startup') ? 'startup'
                        : allowanceUnsettled && !relatedWork ? 'allowance-hold' : available.has('inspect') ? 'inspect' : 'details';
                    else if (live || work.recoveryHold?.kind === 'unavailable') primary = available.has('inspect') ? 'inspect' : 'details';
                    else if (originHeld) primary = available.has('restore') ? 'restore' : available.has('inspect') ? 'inspect' : 'details';
                    else if (available.has('change-source')) primary = 'change-source';
                    else if (activationGuide && !runtime) primary = 'activation';
                    else if (work.recoveryHold?.workflowCriteriaBlocksResume) primary = available.has('criteria') ? 'criteria' : 'inspect';
                    else if (allowanceHold) primary = allowanceUnsettled ? relatedWork ? 'shared-work' : 'allowance-hold' : allowanceHold;
                    else if (developmentHold) primary = available.has('development-policy')
                        ? 'development-policy'
                        : available.has('inspect') ? 'inspect' : 'details';
                    else if (work.replanKind === 'verification' && available.has('replan')) primary = 'replan';
                    else if (resumeAvailable) primary = 'resume';
                    else if (available.has('local-check')) primary = 'local-check';
                    else if (!work.governed && ['CANCELLED', 'INTERRUPTED'].includes(work.state) && !originBlocked)
                        primary = work.contextDerived ? 'context' : 'ordinary';
                    else primary = work.governed ? 'result' : originOpen ? 'open' : 'details';
                    if (!available.has(primary)) primary = 'details';
                    const main = [...new Set<WorkRecoveryAction>(['back', primary,
                        ...(work.replanKind && primary === 'resume' ? ['replan' as const] : []),
                        'local-check', 'result', 'cancel-change', 'cancel-work'])].filter(action => available.has(action));
                    const visible: Array<[WorkRecoveryAction, string]> = moreOptions
                        ? [['overview', t('workRecovery.backToSummary')], [primary, available.get(primary)!],
                        ...options.filter(([action]) => action !== primary)]
                        : [...main.map(action => [action, available.get(action)!] as [WorkRecoveryAction, string]), ['more', t('workRecovery.more')]];
                    const title = t('workRecovery.title', { id, state: work.state });
                    const request = truncateToWidth(plainTerminalText((work.projectId ? work.projectId + ' · ' : '') + work.request).replace(/\s+/gu, ' ').trim(),
                        64, '…');
                    const guidance = workRecoveryGuidance(work, locale, allowanceHold, live, 'work', allowanceUnsettled);
                    const originGuidance = workOriginGuidance(work, origin, originBlocked, locale);
                    const picked = await choose([title, moreOptions ? t('workRecovery.more') : request, ...(refreshMessage ? [refreshMessage] : []),
                        ...guidance,
                        ...(checkProject && checkProject !== source.projectId ? [t('workRecovery.localCheckProject', { project: checkProject, id })] : []),
                        ...(developmentAllowance
                            ? [developmentAllowanceSummary(developmentAllowance.allowance, locale)]
                            : developmentHold ? [developmentHold] : []),
                        ...(originGuidance ? [originGuidance] : []), t('workRecovery.nextStep', { action: available.get(primary)! })].join('\n'),
                        visible.map(([, label]) => label));
                    refreshMessage = undefined;
                    const action = visible.find(([, label]) => label === picked)?.[0];
                    current();
                    if (!action && moreOptions) { moreOptions = false; continue; }
                    if (!action || action === 'back')
                        return 'cancelled';
                    if (action === 'browse')
                        return 'registry';
                    const refreshed = read();
                    if (!refreshed)
                        return unavailable();
                    const { work: latest, entry: { origin: latestOrigin, live: latestLive, allowanceHold: latestAllowanceHold, allowanceUnsettled: latestAllowanceUnsettled, allowanceExtension: latestAllowanceExtension, runtime: latestRuntime,
                        developmentAllowance: latestDevelopmentAllowance, developmentHold: latestDevelopmentHold } } = refreshed;
                    if (!isDeepStrictEqual(workMenuSource(latest), workMenuSource(work)) ||
                        !isDeepStrictEqual(workOriginLifecycle(latestOrigin), workOriginLifecycle(origin)) ||
                        latestLive !== live || latestAllowanceHold !== allowanceHold ||
                        latestAllowanceUnsettled !== allowanceUnsettled ||
                        !isDeepStrictEqual(latestAllowanceExtension, allowanceExtension) ||
                        !isDeepStrictEqual(developmentMenuSource(latestDevelopmentAllowance, ['details', 'obligations', 'findings'].includes(action)),
                            developmentMenuSource(developmentAllowance, ['details', 'obligations', 'findings'].includes(action))) ||
                        latestDevelopmentHold !== developmentHold ||
                        latestRuntime !== runtime ||
                        !isDeepStrictEqual(workRecoveryGuidance(latest, locale, latestAllowanceHold, latestLive, 'work', latestAllowanceUnsettled), guidance)) {
                        refreshMessage = t('workRecovery.workChanged');
                        continue;
                    }
                    work = latest;
                    if (action === 'more' || action === 'overview') { moreOptions = action === 'more'; continue; }
                    if (action === 'shared-work' && relatedWork) {
                        const outcome = await inspect(relatedWork, false, t('workRecovery.backToOriginalWork'));
                        if (outcome !== 'cancelled' || !host.isCurrent(target)) return outcome;
                        continue;
                    }
                    if (action === 'allowance-hold' && allowanceExtension) {
                        if (!await showAllowanceHold(allowanceExtension)) refreshMessage = t('workRecovery.workChanged');
                        continue;
                    }
                    if (action === 'activation') {
                        await host.show(t('workRecovery.activationPending'), ownerActivationGuidance(c.applicationHome(), work, locale));
                        continue;
                    }
                    if (action === 'criteria' && work.governed) {
                        const outcome = await reviewCriteriaRefresh({ ...host, locale, guard: current }, id, target);
                        if (outcome === 'completed')
                            showSave(t('criteria.saved'));
                        continue;
                    }
                    if (action === 'result' && work.governed) {
                        const outcome = await reviewChangeResult({
                            ...host, controls: { activateSource: host.activate, notice: host.notice },
                        }, id, target, current, { context, fromWork: true });
                        if (outcome && outcome !== 'cancelled' || !host.isCurrent(target))
                            return outcome ?? 'cancelled';
                        continue;
                    }
                    const route = routes.get(action);
                    if (route) {
                        const outcome = await host.execute!(route.command, target, action === 'local-check'
                            ? { localCheckFromWork: { workId: id, projectId: checkProject } } : context);
                        if (action === 'local-check' && outcome === 'completed' && host.isCurrent(target)) {
                            savedChange = true;
                            continue;
                        }
                        if (action === 'development-policy' && outcome === 'completed')
                            showSave(locale === 'ko'
                                ? '원본 정책을 저장했습니다. 현재 복구 동작을 별도로 검토하세요.'
                                : 'Original policy saved. Review the current recovery action separately.');
                        if (action === 'inspect' || action === 'development-policy' && host.isCurrent(target) ||
                            outcome === 'cancelled' && host.isCurrent(target)) {
                            current();
                            continue;
                        }
                        return outcome;
                    }
                    if (action === 'cancel-work') {
                        const original = c.inspectWork(id);
                        const originalConversation = work.conversationId ? c.inspectConversation(work.conversationId) : null;
                        const token = (value: typeof original) => JSON.stringify({
                            id: value.workId, epoch: value.epoch, project: value.projectId,
                            source: value.source, state: value.state
                        });
                        const fresh = () => {
                            current();
                            if (token(c.inspectWork(id)) !== token(original)) throw Error(t('workRecovery.cancelSourceChanged'));
                            if (originalConversation) {
                                const now = c.inspectConversation(originalConversation.conversationId);
                                if (now.generation !== originalConversation.generation || now.directionRevision !== originalConversation.directionRevision ||
                                    now.projectId !== originalConversation.projectId || now.workId !== originalConversation.workId)
                                    throw Error(t('workRecovery.cancelConversationChanged'));
                            }
                        };
                        if (!await reviewForConfirmation(t('workRecovery.reviewCancel'), {
                            workId: id, epoch: original.epoch, project: original.projectId, state: original.state, source: original.source,
                            scope: t('workRecovery.cancelScope'),
                        }, fresh, t('workRecovery.noCancel'))) continue;
                        const choice = await choose(t('workRecovery.cancelTitle', { id }), [t('workRecovery.backCancel'), t('workRecovery.confirmCancel')]);
                        fresh();
                        if (!choice || choice === t('workRecovery.backCancel')) continue;
                        await c.cancelWork({ workId: id, expectedEpoch: original.epoch });
                        host.notice(t('workRecovery.cancelled'));
                        return 'completed';
                    }
                    if (action === 'details') {
                        const managedCommands = work.governed ? work.state === 'DELIVERED'
                            ? t('workRecovery.deliveredCommands', { id })
                            : t('workRecovery.managedCommands', { id }) : '';
                        const details = t('workRecovery.detailsBody', {
                            id, project: work.projectId ?? t('workRecovery.none'), state: work.state,
                            phase: work.recordedPhase ?? t('workRecovery.ordinaryPhase'), next: work.nextAction ?? t('workRecovery.noNext'),
                            lineage: work.lineageRoot,
                            count: work.family.count, execution: workAllowanceText(locale, 'execution', work.execution),
                            resolution: workAllowanceText(locale, 'resolution', work.resolution),
                            conversation: work.conversationId ?? t('workRecovery.notRetained'), obligations: work.obligations,
                            findings: work.findings, request: shorten(work.request), commands: managedCommands
                        });
                        await host.show(t('workRecovery.detailsTitle'), details);
                        continue;
                    }
                    if (action === 'obligations') {
                        await evidence(id, 'obligations');
                        continue;
                    }
                    if (action === 'findings') {
                        await evidence(id, 'findings');
                        continue;
                    }
                    if (action === 'startup') {
                        const context = await c.inspectStartupCleanup(id);
                        current();
                        if (!context.eligible || !context.captured) {
                            await showExactInspection(host, t('workRecovery.startupHeld'), {
                                ...context.review,
                                holds: context.holds,
                                nextAction: t('workRecovery.startupHoldNext'),
                            }, current, t('workRecovery.noRecoveryDispatch'), locale);
                            continue;
                        }
                        if (!await reviewForConfirmation(t('workRecovery.reviewStartup'), {
                            workId: id, ...context.review,
                            evidence: t(context.captured.evidence.kind === 'context-missing-before-create'
                                ? 'workRecovery.startupContextEvidence' : 'workRecovery.startupEvidence'),
                            effects: t('workRecovery.startupEffects'),
                        }, current, t('workRecovery.noRecovery'), async () => {
                            const latest = await c.inspectStartupCleanup(id);
                            if (latest.eligible && latest.fingerprint === context.fingerprint)
                                return true;
                            refreshMessage = t('workRecovery.startupChanged');
                            return false;
                        })) continue;
                        const decision = await choose(t('workRecovery.confirmStartup'), [
                            t('workRecovery.backRecovery'), t('workRecovery.recoverStartup'),
                        ]);
                        current();
                        if (decision !== t('workRecovery.recoverStartup'))
                            continue;
                        let result: Awaited<ReturnType<Controller['recoverStartupCleanup']>>;
                        try {
                            result = await c.recoverStartupCleanup({ workId: id, expectedContext: context.fingerprint }, current);
                        } catch (error) {
                            if (!(error instanceof ControllerError) || error.code !== 'STARTUP_CLEANUP_REVIEW_CHANGED') throw error;
                            current();
                            refreshMessage = t('workRecovery.startupChanged');
                            continue;
                        }
                        const next = result.conversationId === target
                            ? t('workRecovery.startupNext')
                            : t('workRecovery.startupNextOther', { conversation: result.conversationId });
                        host.notice(t('workRecovery.startupRecovered', { run: result.runId, next }));
                        return 'completed';
                    }
                    if (action === 'change-source' && returnToProject && host.execute)
                        return host.execute('/change resume ' + id, target, context);
                    if (action === 'context' || action === 'change-source') {
                        const change = action === 'change-source';
                        const inspectRecovery = () => change ? c.inspectChangeSourceRecovery(id) : c.inspectContextWorkRecovery(id);
                        const context = inspectRecovery(), fresh = () => {
                            current();
                            if (inspectRecovery().fingerprint !== context.fingerprint)
                                throw Error(t('workRecovery.contextChanged'));
                        };
                        if (!context.eligible) {
                            await showExactInspection(host, t(change ? 'workRecovery.changeSourceHeld' : 'workRecovery.contextHeld'),
                                context.review, fresh, t('workRecovery.noRecoveryDispatch'), locale);
                            continue;
                        }
                        const reason = await host.input(t(change ? 'workRecovery.changeSourceReason' : 'workRecovery.contextReason'), '');
                        fresh();
                        if (reason === undefined)
                            continue;
                        if (!isOwnerRecoveryReason(reason))
                            throw Error(t('workRecovery.reasonInvalid'));
                        if (!await reviewForConfirmation(t(change ? 'workRecovery.changeSource' : 'workRecovery.reviewContext'),
                            { scope: t(change ? 'workRecovery.changeSourceScope' : 'workRecovery.contextScope'), context: context.review, reason },
                            fresh, t('workRecovery.noExecution'))) continue;
                        const decision = await choose(t(change ? 'workRecovery.confirmChangeSource' : 'workRecovery.confirmContext'),
                            [t('workRecovery.backRecovery'), t(change ? 'workRecovery.restoreChangeSource' : 'workRecovery.recoverContext')]);
                        fresh();
                        if (!decision || decision === t('workRecovery.backRecovery'))
                            continue;
                        const request = { workId: id, expectedContext: context.fingerprint, reason };
                        const result = change ? await c.recoverChangeSource(request, current) : await c.recoverContextWorkAdmission(request, fresh);
                        const notice = 'pending' in result
                            ? result.pending ? 'workRecovery.changeSourcePending' : 'workRecovery.changeSourceRestored'
                            : 'workRecovery.contextRecovered';
                        try {
                            host.notice(t(notice, { id: result.workId }));
                        }
                        catch (error) {
                            throw Error(t(change ? notice : 'workRecovery.contextRecoveredNoticeFailed', { id: result.workId }), { cause: error });
                        }
                        return 'completed';
                    }
                    if (action === 'ordinary') {
                        const context = c.inspectOrdinaryWorkRecovery(id), fresh = () => {
                            current();
                            if (c.inspectOrdinaryWorkRecovery(id).fingerprint !== context.fingerprint)
                                throw Error(t('workRecovery.conversationChanged'));
                        };
                        if (!context.eligible) {
                            await showExactInspection(host, t('workRecovery.ordinaryHeld'), context, fresh, t('workRecovery.noRecoveryDispatch'), locale);
                            continue;
                        }
                        const reason = await host.input(t('workRecovery.ordinaryReason'), '');
                        fresh();
                        if (reason === undefined)
                            continue;
                        if (!isOwnerRecoveryReason(reason))
                            throw Error(t('workRecovery.reasonInvalid'));
                        if (!await reviewForConfirmation(t('workRecovery.reviewOrdinary'), { scope: t('workRecovery.ordinaryScope'), context, reason },
                            fresh, t('workRecovery.noExecution'))) continue;
                        const decision = await choose(t('workRecovery.confirmOrdinary'), [t('workRecovery.backRecovery'), t('workRecovery.recoverOrdinary')]);
                        fresh();
                        if (!decision || decision === t('workRecovery.backRecovery'))
                            continue;
                        const result = c.recoverOrdinaryWorkAdmission({ workId: id, expectedContext: context.fingerprint, reason }, fresh);
                        try {
                            host.notice(t('workRecovery.ordinaryRecovered', { id: result.workId }));
                        }
                        catch (error) {
                            throw Error(t('workRecovery.ordinaryRecoveredNoticeFailed', { id: result.workId }), { cause: error });
                        }
                        return 'completed';
                    }
                    if (action === 'open' && origin) {
                        await host.activate(origin.conversationId);
                        host.notice(t('workRecovery.opened'));
                        return 'completed';
                    }
                    if (action === 'restore' && origin) {
                        const conversation = origin.conversationId, restore = t('workRecovery.confirmRestoreOrigin');
                        const decision = await choose([
                            t('workRecovery.originArchived', { conversation: conversationDisplayIdentity(origin) }),
                            t('workRecovery.restoreOriginScope'),
                        ].join('\n'), [t('workRecovery.backToSource'), restore]);
                        if (decision !== restore) continue;
                        const fresh = () => {
                            current();
                            if (!isDeepStrictEqual(workOriginScope(c.inspectWorkRecovery(id)), workOriginScope(work)) ||
                                !isDeepStrictEqual(workOriginLifecycle(c.inspectConversation(conversation)), workOriginLifecycle(origin)))
                                throw Error(t('workRecovery.conversationChanged'));
                        };
                        const receipt = await c.restoreConversation({ conversationId: conversation, expectedGeneration: origin.generation }, fresh);
                        if (!('actionId' in receipt) || receipt.outcome !== 'restored' ||
                            receipt.conversationId !== conversation || receipt.generation !== origin.generation)
                            throw Error(t('workRecovery.conversationChanged'));
                        try {
                            current();
                            const restored = c.inspectConversation(conversation);
                            if (restored.generation !== receipt.generation || restored.archived || restored.deleted ||
                                restored.lifecycle?.lastAction?.actionId !== receipt.actionId)
                                throw Error(t('workRecovery.conversationChanged'));
                            await host.activate(conversation);
                            if (!host.isCurrent(conversation)) throw Error(t('workRecovery.conversationChanged'));
                            host.notice(t('workRecovery.restoredOrigin', { conversation }));
                        } catch (error) {
                            throw Error(t('workRecovery.restoredOriginOpenFailed', { conversation }), { cause: error });
                        }
                        return 'completed';
                    }
                    if (action !== 'execution' && action !== 'resolution')
                        throw Error(t('workRecovery.actionUnknown'));
                    const extension = c.inspectWorkAllowanceExtension(id), { snapshot: expected } = extension;
                    if (extension.unsettled) {
                        if (!await showAllowanceHold(extension)) refreshMessage = t('workRecovery.workChanged');
                        continue;
                    }
                    const kind = action;
                    const fresh = () => {
                        current();
                        if (!isDeepStrictEqual(c.inspectWorkAllowance(id), expected)) throw Error(t('workRecovery.allowanceChanged'));
                    };
                    const allowance = expected[kind], kindLabel = t(kind === 'execution' ? 'workRecovery.executionKind' : 'workRecovery.resolutionKind');
                    const defaultUnits = '1000';
                    const entered = await host.input(
                        t('workRecovery.additional', { kind: kindLabel, available: availableWorkAllowance(allowance) }),
                        '', t('allowance.default', { value: defaultUnits, maximum: Number.MAX_SAFE_INTEGER - allowance.limit }));
                    fresh();
                    if (entered === undefined)
                        continue;
                    const raw = entered || defaultUnits;
                    if (!/^[1-9][0-9]*$/u.test(raw) || !Number.isSafeInteger(Number(raw)))
                        throw Error(t('workRecovery.unitsInvalid'));
                    const additional = Number(raw), limit = allowance.limit + additional;
                    if (!Number.isSafeInteger(limit)) throw Error(t('workRecovery.limitInvalid'));
                    const reason = await host.input(t('workRecovery.allowanceReason'), '');
                    fresh();
                    if (reason === undefined)
                        continue;
                    if (!reason.trim())
                        throw Error(t('workRecovery.reasonRequired'));
                    if (!await reviewForConfirmation(t('workRecovery.reviewAllowance'), {
                        original: expected,
                        change: { kind, additional, before: allowance, after: { ...allowance, limit } },
                        familyPreview: {
                            total: expected.family.count, shown: expected.family.workIds.length,
                            omitted: expected.family.count - expected.family.workIds.length
                        },
                        reason, scope: t('workRecovery.allowanceScope'),
                    }, fresh, t('workRecovery.noAllowanceChange'))) continue;
                    const accept = t('workRecovery.confirmAllowance', { additional, kind: kindLabel });
                    const selected = await choose(t('workRecovery.extendTitle', { kind: kindLabel, id, lineage: expected.lineageRoot }),
                        [t('workRecovery.cancel'), accept]);
                    fresh();
                    if (!selected || selected === t('workRecovery.cancel')) continue;
                    c.extendWorkAllowance({ expected, kind, additional, reason });
                    const message = t('workRecovery.extended', { kind: kindLabel });
                    showSave(message);
                    host.notice(message);
                }
            };
            current();
            if (argument) {
                const outcome = await inspect(argument.trim());
                if (outcome !== 'registry')
                    return finish(outcome);
            }
            let projectId = source.projectId ?? undefined, cursor: string | undefined;
            let focusedWork: string | undefined;
            const back: (string | undefined)[] = [];
            const goalLinks = () => {
                const goal = c.conversationGoal(target);
                if (goal)
                    return { goalId: goal.goalId, revision: goal.revision, ...c.inspectGoalWorkRecovery(goal.goalId, goal.state === 'BLOCKED') };
            };
            while (true) {
                current();
                const page = c.listWorks({ limit: 50, ...(projectId ? { projectId } : {}), ...(cursor ? { before: cursor } : {}) });
                let links: ReturnType<typeof goalLinks>, linkFailure: string | undefined;
                try {
                    links = goalLinks();
                    linkFailure = links?.failure;
                }
                catch (error) {
                    linkFailure = String(error);
                }
                const pending = new Set(links?.pending);
                const preferred = [...new Set([...pending, ...(source.workId ? [source.workId] : []), ...(links?.linked ?? [])])];
                const preview = (work: (typeof page.works)[number]) => typeof work.requestPreview === 'string'
                    ? truncateToWidth(plainTerminalText(work.requestPreview).replace(/\s+/gu, ' ').trim(), 48, '…')
                    : t('workRecovery.requestUnavailable');
                const linkedRows = preferred.map(id => {
                    const listed = page.works.find(work => work.workId === id);
                    const relation = t(id === source.workId ? 'workRecovery.currentConversation' : 'workRecovery.goalRelation');
                    const label = t(pending.has(id) ? 'workRecovery.pendingLinked' : 'workRecovery.linked', { id, relation });
                    return { id, label: label + (listed ? ` · ${listed.state} · ${preview(listed)}` : '') };
                });
                const rows = page.works.filter(w => !preferred.includes(w.workId)).map(w => ({
                    id: w.workId,
                    label: `${w.state} · ${preview(w)} · ${w.projectId ?? t('workRecovery.none')} · #${w.workId} · ${w.recordedPhase ?? t('workRecovery.ordinaryLocal')}`
                }));
                const switchScope = source.projectId
                    ? projectId ? t('workRecovery.allProjects') : t('workRecovery.currentProject', { project: source.projectId })
                    : undefined;
                const title = projectId ? t('workRecovery.projectRegistryTitle', { project: projectId }) : t('workRecovery.registryTitle');
                const records = [...linkedRows, ...rows].map(row => ({ ...row, value: 'work:' + row.id }));
                const selected = await chooseUiItem(host, title + (page.works.length ? '' : '\n' + t('workRecovery.emptyRegistry')), [
                    ...(switchScope ? [{ value: 'scope', label: switchScope }] : []),
                    ...(linkFailure ? [{ value: 'goal-links', label: t('workRecovery.goalLinks') }] : []),
                    ...records,
                    ...(page.nextCursor ? [{ value: 'older', label: t('workRecovery.olderWorks') }] : []),
                    ...(back.length ? [{ value: 'newer', label: t('workRecovery.newerWorks') }] : []),
                    { value: 'close', label: t('workRecovery.closeRegistry') },
                ], focusedWork);
                current();
                if (selected === 'goal-links') {
                    await host.show(t('workRecovery.goalLinksTitle'), shorten(linkFailure) + t('workRecovery.linkDetails'));
                    continue;
                }
                if (!selected || selected === 'close')
                    return finish('cancelled');
                if (selected === 'scope') {
                    projectId = projectId ? undefined : source.projectId ?? undefined;
                    cursor = undefined;
                    back.length = 0;
                    focusedWork = undefined;
                    continue;
                }
                if (selected === 'older' && page.nextCursor) {
                    back.push(cursor);
                    cursor = page.nextCursor;
                    focusedWork = undefined;
                    continue;
                }
                if (selected === 'newer' && back.length) {
                    cursor = back.pop();
                    focusedWork = undefined;
                    continue;
                }
                const row = records.find(record => record.value === selected);
                if (!row || (pending.has(row.id) && !isDeepStrictEqual(observeRecovery(goalLinks), links)))
                    throw Error(t('workRecovery.selectionChanged'));
                focusedWork = selected;
                const outcome = await inspect(row.id, true);
                // A reviewed resume may open its original owner. Cancelling that fresh
                // review ends this old-source registry instead of reopening it as stale.
                if (outcome !== 'registry' && (outcome !== 'cancelled' || !host.isCurrent(target)))
                    return finish(outcome);
            }
        }
    }];
}
