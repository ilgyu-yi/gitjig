import { translator, uiText, type MessageId, type UiLocale } from './i18n.js';
import { isAbsolute } from 'node:path';
import { chooseUiItem, type UiChoice } from './choices.js';
import { escapeDisplayControls, historyTag, quoteIdentity, quoteText } from './inspection-text.js';
import { browseIntegrationDelegation } from './integration-delegation-browser.js';
import { captureDeliveryWork, captureResultDelivery } from './result-delivery.js';
import { showInspectionText, showReviewAction, showReviewText, type ReviewPrimaryAction } from './exact-review.js';
import { browseIntegrationTargets } from './integration-target-browser.js';
import { browseMergeTargets } from './merge-target-browser.js';
import { browseMerges } from './merge-browser.js';
import { browseIntegrations } from './integration-browser.js';
import { integrationText } from './integration-presentation.js';
import type { SummaryPublicationRequest } from './contribution-publication.js';
import type { ContributionResource } from '../platform/github-contributions.js';
import { browseContributions } from './contribution-browser.js';
import { browsePublications } from './publication-browser.js';
import type { Controller } from '../controller/controller.js';
import type { HostCommand, HostCommandExecutor, HostCommandOutcome } from './host-commands.js';
import { commandTasks } from './command-tasks.js';
import { readRepositoryCredential } from '../app/repository-credential.js';
import { assertGitHubCredential } from '../platform/github-transport.js';
import { isRepositoryGuidanceBranch, observeNativeConfigurationTarget, observeGitHubConfigurationTarget } from '../platform/repository-identity.js';
import { openGitHubReadClient } from '../platform/github.js';
import { inspectRepository } from '../platform/repository-observation.js';
import type { RepositoryProfile, RepositoryTarget } from '../platform/configuration-session.js';
import { editRepositoryProfile, importRepositoryProfile, readInspectionTarget, readRecommendationBranch, readRepositoryAddress } from './repository-profile.js';
import { readSingleLineInput } from './product-input.js';
import {
    contributionDestination, repositoryApplicationReviewAvailable, repositoryAuditText, repositoryDestination, repositoryGuidanceText, repositoryPhaseText, repositoryPlanNextAction,
    repositoryAddressPrompt, repositoryInspectionText, repositoryPlanReadAction, repositoryPlanText, repositoryPreviewOnly, repositoryProfileText, repositoryTargetText
} from './repository-presentation.js';
import type { RepositoryConfigurationAudit, RepositoryConfigurationView } from '../controller/configuration-types.js';
import { sameJson } from '../shared/values.js';
export type RepositoryInterruptHint = 'interaction.interruptibleObservation';
type TargetInput = (title: string, issue?: string) => string;
interface Host {
    inputSize?(): { columns: number; rows: number };
    uiLocale?(target: string): UiLocale;
    chooseItems?(title: string, items: readonly UiChoice[], initialValue?: string): Promise<string | undefined>;
    execute?: HostCommandExecutor;
    model?: import('../pi/session.js').PiModelSelection;
    controller: Controller;
    isCurrent(target: string): boolean;
    choose(title: string, labels: string[]): Promise<string | undefined>;
    input(title: string, value: string, description?: string): Promise<string | undefined>;
    show(title: string, text: string, primary?: ReviewPrimaryAction): Promise<void>;
    notice(text: string): void;
    withActivity?<T>(source: string, describe: (locale: UiLocale) => string, task: () => Promise<T>, interrupt?: AbortController, interruptHint?: RepositoryInterruptHint): Promise<T>;
}
class RepositoryCredentialFileError extends Error {}
const credentialLeases = new WeakSet<Controller>();
type RepositoryActivity = Extract<MessageId, `repository.activity.${string}`>;
const display = (value: unknown, recovery = 'repo plan') => {
    const text = JSON.stringify(value, null, 2);
    return text.length > 32768 ? text.slice(0, 32768) + '\n[Shortened; use ' + recovery + ' for full detail]' : text;
};
const retainedOperationArgument = /^operation\s+([A-Za-z0-9-]{1,128})\s+([A-Za-z0-9-]{1,128})$/u;
const repositoryActions = ['targets', 'inspect', 'plans', 'contributions', 'publications', 'merges', 'mergeTargets', 'integrations',
    'integrationTargets', 'register', 'close'] as const;
function historyChoice(kind: 'plan' | 'target', ids: string[], index: number, label: string, ...details: string[]): UiChoice {
    const id = ids[index]!;
    return {
        value: kind + ':' + id, label: ids.length > 1 ? historyTag(ids, index) + ' · ' + label : label,
        selectedContext: ['#' + escapeDisplayControls(id), ...details].join('\n')
    };
}
const integrationGitInputs = {
    read: 'integration.git.read',
    preparation: 'integration.git.preparation',
    'first preparation': 'integration.git.firstPreparation',
    send: 'integration.git.send',
} as const;
type RepositoryAction = typeof repositoryActions[number];
const commandEntries: Partial<Record<string, RepositoryAction>> = {
    register: 'register', inspect: 'inspect', targets: 'targets', 'integration-targets': 'integrationTargets', 'merge-targets': 'mergeTargets',
};
function retainedOperationEntry(c: Controller, operationId: string, workId: string, targetId?: string) {
    const readers = [
        ['integrations', () => c.inspectRetainedIntegration(operationId).view],
        ['publications', () => c.inspectRetainedPublication(operationId).view],
        ['merges', () => {
            const retained = c.inspectRetainedMerge(operationId);
            return retained.state === 'RETAINED' ? retained.view : undefined;
        }],
    ] as const;
    for (const [entry, read] of readers) {
        try {
            const result = read();
            if (result?.operationId === operationId && result.workId === workId && (targetId === undefined || result.targetId === targetId))
                return entry;
        } catch {
            // A reader does not admit other families or unavailable originals.
        }
    }
}
function operationCommand(operationId: string, workId: string) {
    const argument = 'operation ' + operationId + ' ' + workId;
    const match = retainedOperationArgument.exec(argument);
    if (match?.[1] === operationId && match[2] === workId)
        return '/repo ' + argument;
}
export function retainedOperationCommand(c: Controller, operationId: string, workId: string, targetId: string): string | undefined {
    const command = operationCommand(operationId, workId);
    return command && retainedOperationEntry(c, operationId, workId, targetId) ? command : undefined;
}
/** Owner UI only. No conversation/model authority, credential store or second journal. */
export function repositoryCommands(host: Host) {
    const c = host.controller, abort = new AbortController();
    let closing = false;
    const { track, trackCommands, drain } = commandTasks({
        codes: ['INTEGRATION_REGISTRATION_CLEANUP_UNKNOWN'],
        message: 'Integration registration cleanup UNKNOWN: ',
    });
    const commands: HostCommand[] = [{
        name: 'repo', descriptionId: 'command.description.repo',
        argumentHint: '[inspect|register|targets|integration-targets|deliver WORK_ID [history]|merge-targets|merge OPERATION_ID|merge WORK_ID history|operation OPERATION_ID WORK_ID]',
        discoveryActions: [{ argument: 'inspect', descriptionId: 'command.description.repoInspect' }],
        run: async (argument, source, context) => {
            const mergeArgument = /^merge\s+(\S+)(?:\s+(history))?$/u.exec(argument);
            const mergeHistory = mergeArgument?.[2] ? mergeArgument[1] : undefined;
            const originalMerge = mergeHistory ? undefined : mergeArgument?.[1];
            const deliveryArgument = /^deliver\s+(\S+)(?:\s+(history))?$/u.exec(argument);
            const resultWork = deliveryArgument?.[1], directHistory = deliveryArgument?.[2] === 'history';
            const operation = retainedOperationArgument.exec(argument);
            const operationId = operation?.[1];
            const locale = host.uiLocale?.(source) ?? 'en';
            const t = translator(locale);
            const destinationFor = (target: RepositoryTarget) => repositoryDestination(target, locale);
            const contributionInput = (request: ContributionResource): TargetInput => {
                const destination = contributionDestination(request, locale);
                return (title, issue) => destination.field(title, issue, host.inputSize?.());
            };
            const targetInput = (id: string, target: RepositoryTarget): TargetInput => {
                const destination = destinationFor(target);
                return (title, issue) => destination.field(id, title, issue, host.inputSize?.());
            };

            if (argument && !originalMerge && !mergeHistory && !resultWork && !operation && !Object.hasOwn(commandEntries, argument))
                throw Error(t('repository.unknownCommand'));
            const originalEntry = operation ? retainedOperationEntry(c, operation[1]!, operation[2]!) : undefined;
            if (operation && !originalEntry) {
                host.notice(uiText(locale, 'notice.operationUnavailable'));
                return 'cancelled';
            }
            const historyWork = mergeHistory ?? (directHistory ? resultWork : undefined);
            const history = historyWork ? captureDeliveryWork(c, historyWork, locale) : undefined;
            const delivery = resultWork && !directHistory ? captureResultDelivery(c, resultWork, { locale }) : undefined;
            let followingDeliveryRecord = false;
            const resultCurrent = () => {
                if (history) history.assertCurrent();
                else if (followingDeliveryRecord) delivery?.assertWorkCurrent();
                else delivery?.assertCurrent();
            };
            let initialAction: RepositoryAction | undefined = originalEntry ?? (delivery
                ? 'integrationTargets'
                : originalMerge ? 'merges' : commandEntries[argument]);
            const before = c.inspectConversation(source), choice = c.getConversationModelChoice(source), language = c.getConversationLanguage(source);
            const integrationPresentation = {
                locale, ...(host.chooseItems
                    ? {
                        chooseItems: async (title: string, items: readonly UiChoice[], initialValue?: string) => {
                            guard();
                            const result = await host.chooseItems!(title, items, initialValue);
                            guard();
                            return result;
                        }
                    }
                    : {})
            };
            let completed = false,
                retained: {
                    planId: string;
                    workId: string;
                } | undefined,
                retainedResource: string | undefined,
                retainedPublication: string | undefined,
                retainedIntegration: string | undefined,
                retainedIntegrationTarget: string | undefined,
                retainedMergeTarget: string | undefined,
                retainedMerge: string | undefined;
            const guard = () => {
                if (abort.signal.aborted && retainedMerge)
                    throw Error('Repository form closed; Original PR merge ' + retainedMerge + ' remains retained. Inspect Retained PR merges before another action.',
                        { cause: abort.signal.reason });
                if (abort.signal.aborted && retainedMergeTarget)
                    throw Error('Repository form closed; Original PR merge target ' + retainedMergeTarget + ' remains retained. Inspect /repo or merge target-inspect before registering again.',
                        { cause: abort.signal.reason });
                abort.signal.throwIfAborted();
                const now = c.inspectConversation(source);
                if (closing || !host.isCurrent(source) || now.generation !== before.generation || now.projectId !== before.projectId ||
                    now.deleted || now.archived || c.getConversationModelChoice(source).revision !== choice.revision ||
                    c.getConversationLanguage(source).revision !== language.revision)
                    throw Error('Repository form source changed; reopen /repo. Existing target and plan identities remain retained.' + (retained
                        ? ' Original plan ' + retained.planId + ' · work ' + retained.workId
                        : '') + (retainedResource ? ' Original tracked resource ' + retainedResource : '') + (retainedPublication ? ' Original publication ' + retainedPublication : '') + (retainedIntegration ? ' Original integration ' + retainedIntegration : '') + (retainedIntegrationTarget
                            ? ' Original integration target ' + retainedIntegrationTarget
                            : '') + (retainedMerge ? ' Original PR merge ' + retainedMerge : '') + (retainedMergeTarget ? ' Original PR merge target ' + retainedMergeTarget : ''));
                resultCurrent();
            };
            const choose = async (title: string, labels: string[]) => { guard(); const result = await host.choose(title, labels); guard(); return result; };
            const option = <Value extends string>(value: Value, label: string): UiChoice<Value> => ({ value, label });
            const pick = <Value extends string>(title: string, items: readonly UiChoice<Value>[], initialValue?: Value) =>
                chooseUiItem<Value>({ choose, ...integrationPresentation }, title, items, initialValue);
            const input = async (title: string, value = '', description?: string) => {
                guard();
                const result = await host.input(title, value, description);
                guard();
                return result;
            };
            const show = async (title: string, value: unknown, primary?: ReviewPrimaryAction) => {
                guard();
                await host.show(title, typeof value === 'string' ? value : display(value), primary);
                guard();
            };
            const navigation = host.execute ? { navigate: async (command: string) => { guard(); return host.execute!(command, source, context); } } : {};
            const operationRecovery = ({ id, work, target, unavailable }: ReturnType<Controller['inspectFirstIntegrationPreparation']>['targetHolds'][number]) => {
                if (unavailable || !work || !target)
                    return;
                return retainedOperationCommand(c, id, work, target);
            };
            const withActivity = async <T>(describe: (locale: UiLocale) => string, task: () => Promise<T>, interrupt?: AbortController,
                interruptHint?: RepositoryInterruptHint) =>
                host.withActivity ? host.withActivity(source, describe, task, interrupt, interruptHint) : task();
            const withLeasedActivity = <T>(describe: (locale: UiLocale) => string, task: () => Promise<T>, interrupt?: AbortController,
                interruptHint?: RepositoryInterruptHint) => {
                if (credentialLeases.has(c))
                    throw Error('Another repository action owns the credential session; wait for its original outcome');
                credentialLeases.add(c);
                return track(withActivity(describe, task, interrupt, interruptHint).finally(() => { credentialLeases.delete(c); }));
            };
            const notice = (text: string) => {
                try {
                    guard();
                }
                catch {
                    return;
                }
                host.notice(text);
            };
            const credential = async (file: string) => {
                const projectRoots = c.listProjects().map(p => p.sourceRoot);
                try {
                    return await readRepositoryCredential(file, projectRoots);
                }
                catch {
                    throw new RepositoryCredentialFileError('Cannot read repository credential profile. Use a canonical private owner-only JSON file outside registered projects with only a token field. No credential was configured.');
                }
            };
            const chooseCredentialFile = async <T>(use: (file: string) => Promise<T>, fresh: () => void, retryFileRead?: () => Promise<boolean>,
                destination?: TargetInput) => {
                let previousPath = '';
                while (true) {
                    const file = await readSingleLineInput(async (value, description) => {
                        fresh();
                        const title = t('repository.credentialFilePrompt');
                        return input(title, value, destination ? destination(title, description) : description);
                    }, previousPath, t('common.singleLine'));
                    if (file === undefined)
                        return;
                    guard();
                    fresh();
                    try {
                        return await use(file);
                    }
                    catch (error) {
                        if (!retryFileRead || !(error instanceof RepositoryCredentialFileError))
                            throw error;
                        fresh();
                        const retry = await retryFileRead();
                        fresh();
                        if (!retry)
                            return;
                        previousPath = isAbsolute(file) ? file : '';
                    }
                }
            };
            const withCredential = <T>(activity: RepositoryActivity, task: (signal: AbortSignal, credential: { token: string }) => Promise<T>, fresh: () => void,
                route: 'configuration' | 'contribution' | 'publication' | 'merge' = 'configuration',
                options: { destination?: TargetInput; retryFileRead?: () => Promise<boolean>; interrupt?: AbortController; interruptHint?: RepositoryInterruptHint } = {}) =>
                chooseCredentialFile(file => {
                    const { interrupt } = options;
                    const signal = interrupt ? AbortSignal.any([abort.signal, interrupt.signal]) : abort.signal;
                    return withLeasedActivity(locale => uiText(locale, activity), async () => {
                        const token = await credential(file).catch(error => {
                            if (!(error instanceof RepositoryCredentialFileError && interrupt?.signal.aborted))
                                throw error;
                        });
                        guard();
                        fresh();
                        if (token === undefined || interrupt?.signal.aborted)
                            return;
                        if (route === 'contribution')
                            c.configureContributionReader(token);
                        else if (route === 'publication' || route === 'merge')
                            // The reviewed action owns this credential.
                            assertGitHubCredential(token.token);
                        else
                            c.configureRepositoryConfigurationCredential(token);
                        guard();
                        fresh();
                        return task(signal, token);
                    }, interrupt, options.interruptHint);
                }, fresh, options.retryFileRead, options.destination);
            const correctCredentialFile = () => showReviewAction({ show },
                uiText(locale, 'repository.credentialFileUnavailable'),
                uiText(locale, 'repository.credentialFileRequirements'), uiText(locale, 'repository.correctCredentialFile'));
            const prepareFirstMerge = (context: ReturnType<Controller['inspectOwnerMergePreparation']>, fresh: () => void) => withCredential('repository.activity.prepareMerge',
                async (signal, credential) => {
                    fresh();
                    const result = await c.prepareOwnerMerge(context.workId, context.targetId, context.branchOperationId, signal, guard, credential);
                    retainedMerge = result.operationId;
                    guard();
                    return result;
                }, fresh, 'merge');
            const reconcileMerge = (context: ReturnType<Controller['inspectMergeReconciliation']>, fresh: () => void) => {
                const interrupt = new AbortController();
                return withCredential('repository.activity.readMergeResult', async (signal, credential) => {
                    fresh();
                    retainedMerge = context.operationId;
                    try {
                        return await c.reconcileOwnerMerge({ operationId: context.operationId, expectedContext: context.fingerprint, signal }, guard, credential);
                    }
                    catch (error) {
                        if (interrupt.signal.aborted && signal.reason === interrupt.signal.reason && error === interrupt.signal.reason) {
                            guard();
                            return 'interrupted' as const;
                        }
                        throw Error('Original PR merge ' + context.operationId + ' · work ' + context.workId + ' · target ' + context.targetId + ' read unavailable: ' + (error instanceof Error ? error.message : 'Native read unavailable'),
                            { cause: error });
                    }
                }, fresh, 'merge', { interrupt });
            };
            const prepareRetainedMerge = (context: ReturnType<Controller['inspectRetainedMergePreparation']>, fresh: () => void) => withCredential('repository.activity.prepareMerge',
                async (signal, credential) => {
                    fresh();
                    retainedMerge = context.operationId;
                    try {
                        return await c.prepareRetainedOwnerMerge({ operationId: context.operationId, expectedContext: context.fingerprint, signal }, guard, credential);
                    }
                    catch (error) {
                        throw Error('Original PR merge ' + context.operationId + ' · work ' + context.workId + ' · target ' + context.targetId + ' preparation unavailable: ' + (error instanceof Error ? error.message : 'Native preparation unavailable'),
                            { cause: error });
                    }
                }, fresh, 'merge');
            const registerMergeTarget = (request: import('../controller/merge-types.js').RegisterMergeTarget, fresh: () => void) => withCredential('repository.activity.verifyPullRequest',
                async (signal, credential) => {
                    fresh();
                    const result = await c.registerMergeTarget(request, signal, fresh, credential);
                    retainedMergeTarget = result.targetId;
                    guard();
                    return result;
                }, fresh, 'merge');
            const registerIntegrationTarget = async (request: import('../controller/effect-types.js').RegisterLocalTarget, fresh: () => void) => {
                let gitProfile = c.options.effectsProfile ? structuredClone(c.options.effectsProfile) : undefined;
                if (!gitProfile) {
                    const gitBinary = await input(uiText(locale, 'integration.localGit'));
                    if (gitBinary === undefined)
                        return;
                    gitProfile = { gitBinary };
                }
                fresh();
                return track(withActivity(locale => uiText(locale, 'integration.activity.localReceiver', { ref: quoteIdentity(request.ref, 64) }), async () => {
                    const result = await c.registerLocalTarget(request, { gitProfile, signal: abort.signal, validate: fresh });
                    retainedIntegrationTarget = result.targetId;
                    guard();
                    return result;
                }));
            };
            const registerHostedTarget = async (request: import('../controller/hostedintegration.js').RegisterHostedIntegrationTarget, fresh: () => void) => {
                let gitProfile = c.options.effectsProfile ? structuredClone(c.options.effectsProfile) : undefined;
                if (!gitProfile) {
                    const binary = await input('Trusted Git executable for hosted target registration · canonical absolute path');
                    if (binary === undefined)
                        return;
                    gitProfile = { gitBinary: binary };
                }
                fresh();
                const file = await input('Private repository credential JSON file · canonical absolute path');
                if (file === undefined)
                    return;
                fresh();
                return withLeasedActivity(locale => uiText(locale, 'integration.activity.hostedReceiver', { ref: quoteIdentity(request.ref, 64) }),
                    async () => {
                        const token = await credential(file);
                        fresh();
                        const result = await c.registerHostedIntegrationTarget(request, { gitProfile, signal: abort.signal, validate: fresh }, token);
                        retainedIntegrationTarget = result.targetId;
                        guard();
                        return result;
                    });
            };
            const integrationAction = async <T>(operationId: string, context: {
                gitProfile: import('../controller/effect-types.js').EffectsProfile | null;
                family: string;
            }, fresh: () => void, perform: (gitProfile: import('../controller/effect-types.js').EffectsProfile, signal: AbortSignal, token?: { token: string }) => Promise<T>,
                label: 'read' | 'preparation' | 'first preparation' | 'send', options: { firstWorkId?: string; interrupt?: AbortController } = {}) => {
                const { firstWorkId, interrupt } = options;
                let gitProfile = context.gitProfile ?? undefined;
                if (!gitProfile) {
                    const binary = await input(t(integrationGitInputs[label]));
                    if (binary === undefined)
                        return;
                    gitProfile = { gitBinary: binary };
                    fresh();
                }
                const file = context.family === 'github-existing-ref'
                    ? await input('Private repository credential JSON file · canonical absolute path')
                    : undefined;
                if (context.family === 'github-existing-ref' && file === undefined)
                    return;
                fresh();
                const activity = label === 'first preparation' ? 'preparation' : label;
                const signal = interrupt ? AbortSignal.any([abort.signal, interrupt.signal]) : abort.signal;
                return withLeasedActivity(locale => uiText(locale, `integration.activity.${activity}`), async () => {
                    const token = file === undefined ? undefined : await credential(file);
                    fresh();
                    if (interrupt?.signal.aborted)
                        return;
                    if (!firstWorkId)
                        retainedIntegration = operationId;
                    try {
                        const result = await perform(gitProfile!, signal, token);
                        if (firstWorkId && result && typeof result === 'object' && 'operationId' in result && typeof result.operationId === 'string')
                            retainedIntegration = result.operationId;
                        return result;
                    }
                    catch (error) {
                        throw Error((firstWorkId
                            ? 'First integration for work ' + firstWorkId
                            : 'Original integration ' + operationId) + ' ' + label + ' unavailable: ' + (error instanceof Error ? error.message : 'Native request unavailable'),
                            { cause: error });
                    }
                }, interrupt);
            };
            const reconcileIntegration = (operationId: string, context: ReturnType<Controller['inspectIntegrationReconciliation']>, fresh: () => void) => {
                const interrupt = new AbortController();
                return integrationAction(operationId, context, fresh, async (gitProfile, signal, token) => {
                    try {
                        return await c.reconcileRetainedIntegration({ operationId, expectedContext: context.fingerprint, gitProfile, signal }, fresh, token);
                    } catch (error) {
                        if (interrupt.signal.aborted && signal.reason === interrupt.signal.reason && error === interrupt.signal.reason) {
                            guard();
                            return 'interrupted' as const;
                        }
                        throw error;
                    }
                }, 'read', { interrupt });
            };
            const prepareIntegration = (operationId: string, context: ReturnType<Controller['inspectIntegrationPreparation']>, fresh: () => void) => integrationAction(operationId,
                context.context, fresh, (gitProfile, signal, token) => {
                    const operation = c.retainedWorkModelOperation(context.reviewed.work.id, host.model);
                    return c.prepareRetainedIntegration({
                        ...operation, operationId, targetId: context.reviewed.targetId,
                        expectedContext: context.contextFingerprint, gitProfile, signal
                    },
                        guard, token);
                }, 'preparation');
            const firstIntegration = (workId: string, targetId: string, context: ReturnType<Controller['inspectFirstIntegrationPreparation']>,
                fresh: () => void) => integrationAction(workId, {
                    gitProfile: context.gitProfile, family: context.delegation.target.state === 'RETAINED'
                        ? context.delegation.target.family
                        : 'unavailable'
                },
                    fresh, (gitProfile, signal, token) => {
                        const operation = c.retainedWorkModelOperation(workId, host.model);
                        return c.prepareFirstIntegration({
                            ...operation, targetId, ...context.previousOperationId
                                ? { previousOperationId: context.previousOperationId }
                                : {},
                            expectedContext: context.contextFingerprint, gitProfile, signal
                        },
                            guard, id => {
                                // The original allocation has rechecked the exact result and current evidence.
                                // Its own authority/derived-candidate lifecycle now owns further result changes.
                                retainedIntegration = id;
                                if (delivery) {
                                    delivery.assertWorkCurrent();
                                    followingDeliveryRecord = true;
                                }
                            }, token);
                    }, 'first preparation', { firstWorkId: workId });
            const reauthorizeMerge = (context: ReturnType<Controller['inspectMergeReauthorization']>, reason: string, fresh: () => void) => {
                retainedMerge = context.operationId;
                return track(c.reauthorizeOwnerMerge({ operationId: context.operationId, expectedContext: context.fingerprint, reason, signal: abort.signal },
                    fresh).catch(error => {
                        throw Error('Original PR merge ' + context.operationId + ' · work ' + context.workId + ' · target ' + context.targetId + ' reauthorization unavailable: ' + (error instanceof Error ? error.message : 'Current procedure unavailable'),
                            { cause: error });
                    }));
            };
            const reauthorizeIntegration = (operationId: string, context: ReturnType<Controller['inspectIntegrationReauthorization']>,
                reason: string, fresh: () => void) => {
                retainedIntegration = operationId;
                return track(c.reauthorizeOwnerIntegration({ operationId, expectedContext: context.fingerprint, reason, signal: abort.signal }, fresh));
            };
            const openOriginalIntegration = async (id: string, targetId: string, exact?: true) => {
                guard();
                if (delivery) {
                    const original = c.inspectRetainedIntegration(id), snapshot = JSON.stringify(original);
                    if (original.entry.operationId !== id || original.entry.workId !== delivery.workId || original.entry.targetId !== targetId)
                        throw Error('Original integration does not match this result and receiver');
                    const assertOriginal = () => {
                        guard();
                        if (JSON.stringify(c.inspectRetainedIntegration(id)) !== snapshot)
                            throw Error('Selected original integration changed; reopen its review');
                    };
                    assertOriginal();
                    if (!original.view) {
                        await show(t('integration.unavailableTitle'), integrationText(original, locale));
                        assertOriginal();
                        return false;
                    }
                    retainedIntegration = id;
                    delivery.assertWorkCurrent();
                    followingDeliveryRecord = true;
                }
                return browseIntegrations({
                    ...navigation, ...integrationPresentation, guard, choose, input, show, notice,
                    reauthorize: reauthorizeIntegration, reconcile: reconcileIntegration, dispatch: dispatchIntegration, prepare: prepareIntegration,
                    ...host.model
                        ? { preparationModel: { provider: host.model.provider, modelId: host.model.modelId } }
                        : {}
                },
                    c, id, { pinned: !!delivery || exact === true });
            };
            const dispatchIntegration = (operationId: string, context: ReturnType<Controller['inspectIntegrationDispatch']>, fresh: () => void,
                suggested?: Awaited<ReturnType<Controller['suggestIntegrationGitProfile']>>) => integrationAction(operationId,
                    { ...context.context, gitProfile: suggested?.profile ?? context.context.gitProfile }, fresh,
                    (gitProfile, signal, token) => c.dispatchRetainedIntegration({
                        operationId, expectedContext: context.contextFingerprint, gitProfile,
                        ...suggested ? { gitBinaryIdentity: suggested.binaryIdentity } : {}, signal
                    }, () => {
                        guard();
                        if (suggested && !suggested.isCurrent()) throw Error(t('integration.git.changed'));
                    }, token), 'send');
            const planChanged = (id: string) => Error(t('repository.plan.changed', { id: escapeDisplayControls(id) }));
            const configurationPlanGuard = (plan: RepositoryConfigurationView) => {
                const captured = JSON.stringify(plan);
                const target = plan.plan?.target ?? plan.retainedRequest?.target;
                const targetCurrent = target ? repositoryTargetGuard(plan.targetId, target) : guard;
                return () => {
                    targetCurrent();
                    if (JSON.stringify(c.inspectRepositoryConfiguration(plan.planId)) !== captured)
                        throw planChanged(plan.planId);
                };
            };
            const inspectPlan = async (opened: RepositoryConfigurationView) => {
                const id = opened.planId;
                let plan = opened;
                let current = configurationPlanGuard(plan);
                current();
                while (true) {
                    const fresh = current;
                    if (!plan.plan) {
                        const title = t('repository.plan.previewUnavailable'), detail = repositoryPlanText(plan, false, locale);
                        const request = plan.retainedRequest;
                        if (!request) {
                            await show(title, detail);
                            return;
                        }
                        if (!await showReviewAction({ show }, title, detail, t('repository.plan.retryPreview'))) return;
                        fresh();
                        const submit = previewSubmission(plan.targetId, request.target, plan);
                        if (await submit(request.profile) === 'declined') {
                            fresh();
                            continue;
                        }
                        return;
                    }
                    const canReviewApplication = repositoryApplicationReviewAvailable(plan);
                    const previewOnly = repositoryPreviewOnly(plan);
                    const read = repositoryPlanReadAction(plan);
                    const revisionSource = read ? undefined : c.inspectRepositoryRevisionSource(id);
                    const suggestPreview = !!revisionSource && plan.nextAction !== 'applyRepositoryConfiguration';
                    const target = plan.plan.target;
                    const { repository, account, endpoint } = destinationFor(target);
                    const title = [
                        t('repository.plan.title', { repository, phase: repositoryPhaseText(plan.phase, locale), revision: plan.revision }),
                        '#' + escapeDisplayControls(id),
                        ...canReviewApplication && !suggestPreview ? [] : [repositoryPlanNextAction(plan, locale, suggestPreview)],
                        ...previewOnly ? [t('repository.plan.previewOnly')] : [],
                        account, endpoint
                    ].join('\n');
                    const selected = await pick(title, [
                        option('inspect', t('repository.plan.inspect')),
                        ...canReviewApplication ? [option('apply', t('repository.plan.reviewApply'))] : [],
                        ...revisionSource ? [option('revise', t('repository.plan.retryPreview'))] : [],
                        ...read ? [option('reconcile', t(read))] : [],
                        ...previewOnly ? [] : [option('audit', t('repository.plan.audit'))],
                        option('back', t('repository.navigation.back')),
                    ]);
                    fresh();
                    if (!selected || selected === 'back')
                        return;
                    if (selected === 'inspect') {
                        await show(t('repository.plan.inspectTitle'), repositoryPlanText(plan, false, locale));
                        fresh();
                        continue;
                    }
                    if (selected === 'revise') {
                        if (!revisionSource) throw planChanged(id);
                        const submit = previewSubmission(plan.targetId, target, plan, revisionSource);
                        if (await submit(plan.plan.profile) === 'declined') {
                            fresh();
                            continue;
                        }
                        return;
                    }
                    const apply = selected === 'apply';
                    if (apply) {
                        if (!canReviewApplication)
                            throw Error('Application review is unavailable for this retained plan');
                        const reviewed = await showReviewText({ show }, uiText(locale, 'repository.reviewApplyTitle'),
                            repositoryPlanText(plan, true, locale), fresh, uiText(locale, 'review.only'), locale,
                            { next: uiText(locale, 'review.next'), finish: uiText(locale, 'repository.openApplyConfirmation') });
                        if (!reviewed)
                            continue;
                        fresh();
                        const confirmation = [
                            t('repository.plan.confirmTitle', { id, revision: plan.revision, account }),
                            endpoint,
                            repository,
                        ].join('\n');
                        const decision = await pick(confirmation, [option('back', t('repository.plan.applyBack')),
                        option('apply', t('repository.plan.applyConfirm', { repository, revision: plan.revision }))]);
                        fresh();
                        if (decision !== 'apply')
                            continue;
                    }
                    const reconcile = selected === 'reconcile';
                    const interrupt = apply ? undefined : new AbortController();
                    const activity = apply ? 'repository.activity.applySettings' : reconcile
                        ? read === 'repository.plan.confirmCurrent' ? 'repository.activity.confirmCurrentSettings' : 'repository.activity.readSettingsResult'
                        : 'repository.activity.auditSettings';
                    const result = await withCredential<RepositoryConfigurationView | RepositoryConfigurationAudit>(activity,
                        signal => apply
                            ? c.applyRepositoryConfiguration({ planId: id, expectedRevision: plan.revision, signal })
                            : reconcile ? c.reconcileRepositoryConfiguration({ planId: id, signal }) : c.auditRepositoryConfiguration({ planId: id, signal }),
                        fresh, 'configuration', {
                        destination: targetInput(plan.targetId, target), retryFileRead: correctCredentialFile, ...interrupt ? { interrupt } : {}
                    });
                    if (result === undefined) {
                        fresh();
                        continue;
                    }
                    completed = true;
                    retained = { planId: id, workId: plan.workId };
                    if (closing || !host.isCurrent(source))
                        return;
                    const audit = 'view' in result;
                    const next = audit ? result.view : result;
                    const receipts = new Set(next.receiptIds);
                    if (result.planId !== id || result.targetId !== plan.targetId || next.planId !== id ||
                        next.operationId !== plan.operationId || next.workId !== plan.workId ||
                        next.targetId !== plan.targetId || next.revision !== plan.revision ||
                        !sameJson(next.plan, plan.plan) ||
                        plan.receiptIds.some(receipt => !receipts.has(receipt)))
                        throw planChanged(id);
                    const outcomeCurrent = configurationPlanGuard(next);
                    outcomeCurrent();
                    notice(t('repository.plan.outcomeRetained', { id, work: plan.workId }));
                    const readComplete = audit ? result.complete : next.phase === 'CONFIRMED';
                    const outcomeTitle = t(interrupt?.signal.aborted && !readComplete
                        ? audit ? 'repository.audit.stopRequested' : 'repository.plan.readInterrupted' : 'repository.plan.outcomeTitle');
                    if (audit) {
                        const target = result.complete && result.view.plan?.target;
                        await show(outcomeTitle, repositoryAuditText(result, locale), target ? {
                            label: uiText(locale, 'repository.openAuditGuidance'),
                            run: () => readPolicy(result.view.targetId, target, outcomeCurrent),
                        } : undefined);
                    } else {
                        await show(outcomeTitle, repositoryPlanText(result, false, locale));
                    }
                    outcomeCurrent();
                    plan = next;
                    current = outcomeCurrent;
                }
            };
            const plans = async (targetId?: string, scopeCurrent = guard) => {
                let cursor: string | undefined, focused: string | undefined;
                const stack: (string | undefined)[] = [];
                while (true) {
                    scopeCurrent();
                    const page = c.listRepositoryConfigurationPlans({ limit: 25, ...targetId ? { targetId } : {}, ...cursor ? { before: cursor } : {} });
                    const ids = page.plans.map(plan => plan.planId);
                    const picked = await pick(t('repository.navigation.planList'), [
                        ...page.plans.map((plan, index) => {
                            const id = escapeDisplayControls(plan.planId);
                            if (plan.state === 'UNAVAILABLE')
                                return historyChoice('plan', ids, index, t('repository.navigation.unavailablePlanRow', { id }));
                            const { repository, account, endpoint } = destinationFor(plan.target);
                            const status = t('repository.navigation.planStatus', { phase: repositoryPhaseText(plan.recordedPhase, locale), revision: plan.revision });
                            return historyChoice('plan', ids, index, [repository, status, id, account, endpoint].join(' · '),
                                status, account, endpoint, repository);
                        }),
                        ...page.nextCursor ? [option('older', t('repository.navigation.olderPlans'))] : [],
                        ...stack.length ? [option('newer', t('repository.navigation.newerPlans'))] : [], option('back', t('repository.navigation.back')),
                    ], focused);
                    scopeCurrent();
                    if (!picked || picked === 'back')
                        return;
                    if (picked === 'older' && page.nextCursor) {
                        stack.push(cursor);
                        cursor = page.nextCursor;
                        continue;
                    }
                    if (picked === 'newer' && stack.length) {
                        cursor = stack.pop();
                        continue;
                    }
                    const selected = page.plans.find(plan => `plan:${plan.planId}` === picked);
                    if (!selected)
                        throw Error('Plan selection changed');
                    if (!sameJson(c.inspectRepositoryConfigurationPlanEntry(selected.planId), selected))
                        throw planChanged(selected.planId);
                    focused = picked;
                    if (selected.state === 'UNAVAILABLE') {
                        await show(t('repository.navigation.unavailablePlan'), selected);
                        continue;
                    }
                    const plan = c.inspectRepositoryConfiguration(selected.planId);
                    if (plan.workId !== selected.workId || plan.targetId !== selected.targetId ||
                        plan.revision !== selected.revision || plan.phase !== selected.recordedPhase ||
                        plan.nextAction !== selected.nextAction)
                        throw planChanged(selected.planId);
                    await inspectPlan(plan);
                }
            };
            const repositoryTargetGuard = (targetId: string, target: RepositoryTarget) => {
                const expected = JSON.stringify(target);
                return () => {
                    guard();
                    const current = c.inspectRepositoryConfigurationTarget(targetId);
                    if (current.state !== 'RETAINED' || JSON.stringify(current.target) !== expected)
                        throw Error('Selected repository target changed; reopen registered targets');
                };
            };
            const previewSubmission = (targetId: string, target: RepositoryTarget, stoppedPreview?: RepositoryConfigurationView,
                revisionSource?: string) => {
                const fresh = repositoryTargetGuard(targetId, target);
                const provider = 'provider' in target ? target.provider : 'github';
                return async (profile: RepositoryProfile): Promise<'finished' | 'declined' | 'stopped'> => {
                    const original = stoppedPreview;
                    const originalCurrent = original && configurationPlanGuard(original);
                    const check = () => {
                        fresh();
                        originalCurrent?.();
                        if (original?.plan && (!revisionSource || c.inspectRepositoryRevisionSource(original.planId) !== revisionSource))
                            throw planChanged(original.planId);
                    };
                    check();
                    const desired = structuredClone(profile);
                    if (('provider' in desired ? desired.provider : 'github') !== provider)
                        throw Error('Desired profile provider differs from the selected repository target');
                    const title = original ? t('repository.plan.retryPreview') : t('repository.reviewPreviewTitle');
                    if (!await showReviewText({ show }, title, repositoryProfileText(desired, target, locale, original),
                        check, uiText(locale, 'review.only'), locale,
                        { next: uiText(locale, 'review.next'), finish: uiText(locale, 'repository.openPreviewCredentials') }))
                        return 'declined';
                    check();
                    const interrupt = new AbortController();
                    const result = await withCredential('repository.activity.previewSettings',
                        signal => c.previewRepositoryConfiguration({
                            targetId, profile: desired, signal,
                            ...original ? { continuationPlanId: original.planId } : {}
                        }),
                        check, 'configuration',
                        { destination: targetInput(targetId, target), retryFileRead: correctCredentialFile, interrupt });
                    if (result === undefined)
                        return interrupt.signal.aborted ? 'stopped' : 'declined';
                    completed = true;
                    retained = { planId: result.planId, workId: result.workId };
                    if (result.targetId !== targetId || original && (result.planId !== original.planId || result.workId !== original.workId ||
                        result.operationId !== original.operationId || result.revision !== original.revision + 1 ||
                        original.receiptIds.some(receipt => !result.receiptIds.includes(receipt))))
                        throw planChanged(original?.planId ?? result.planId);
                    const noticeKey = result.plan ? 'repository.plan.previewRetained' : 'repository.plan.previewNotAvailable';
                    notice(t(noticeKey, { id: result.planId, work: result.workId, phase: repositoryPhaseText(result.phase, locale) }));
                    if (closing || !host.isCurrent(source))
                        return 'finished';
                    const detail = repositoryPlanText(result, false, locale);
                    if (interrupt.signal.aborted && !result.plan && result.phase === 'REFUSED') {
                        const stoppedCurrent = configurationPlanGuard(result);
                        fresh();
                        stoppedCurrent();
                        await show(t('repository.plan.previewStopped'), detail);
                        fresh();
                        stoppedCurrent();
                        stoppedPreview = result;
                        return 'stopped';
                    }
                    if (!result.plan) {
                        fresh();
                        configurationPlanGuard(result)();
                        await show(t('repository.plan.previewUnavailable'), detail);
                        return 'finished';
                    }
                    const snapshot = JSON.stringify(result), previewCurrent = () => {
                        fresh();
                        if (JSON.stringify(c.inspectRepositoryConfiguration(result.planId)) !== snapshot)
                            throw Error('Retained preview changed; inspect original plan ' + result.planId + ' · work ' + result.workId + ' in /repo');
                    };
                    previewCurrent();
                    if (await showReviewAction({ show }, t('repository.retainedPreviewTitle'), detail, uiText(locale, 'repository.openOriginalPlan'))) {
                        previewCurrent();
                        await inspectPlan(result);
                    }
                    return 'finished';
                };
            };
            const newPreview = async (targetId: string, target: RepositoryTarget) => {
                const fresh = repositoryTargetGuard(targetId, target);
                fresh();
                const provider = 'provider' in target ? target.provider : 'github';
                const mode = await pick(t('repository.navigation.preview') + '\n' + destinationFor(target).context, [
                    option('edit', t('repository.profile.edit')), option('import', t('repository.profile.import')),
                    option('cancel', t('repository.profile.cancel'))
                ]);
                if (!mode || mode === 'cancel')
                    return;
                fresh();
                const submit = previewSubmission(targetId, target);
                const fields = { ...integrationPresentation, input, guard: fresh };
                if (mode === 'edit') {
                    let operation: 'update' | 'create' = 'update';
                    if (provider !== 'github') {
                        const selected = await pick(t('repository.profile.operation'), [
                            option('update', t('repository.profile.update')), option('create', t('repository.profile.create')),
                            option('cancel', t('repository.profile.cancel'))
                        ]);
                        fresh();
                        if (!selected || selected === 'cancel')
                            return;
                        operation = selected;
                    }
                    const branch = await readRecommendationBranch(fields, provider);
                    if (branch === undefined)
                        return;
                    await editRepositoryProfile({
                        ...fields, choose, show,
                        submit: async profile => await submit(profile) === 'finished'
                    }, provider, branch, operation);
                    return;
                }
                const profile = await importRepositoryProfile(fields, provider, () => c.listProjects().map(p => p.sourceRoot));
                if (!profile) return;
                while (await submit(profile) === 'stopped') {
                    const retry = await pick(t('repository.plan.importedProfileRetained'), [option('back', t('repository.navigation.back')),
                    option('retry', t('repository.plan.retryPreview'))]);
                    if (retry !== 'retry') return;
                }
            };
            const readPolicy = async (targetId: string, target: RepositoryTarget, assertAuditCurrent?: () => void) => {
                const targetCurrent = repositoryTargetGuard(targetId, target);
                const fresh = () => { assertAuditCurrent?.(); targetCurrent(); };
                const destination = targetInput(targetId, target);
                fresh();
                let title = uiText(locale, 'repository.guidanceBranch');
                let branch = '';
                while (true) {
                    const entered = await input(title, branch, destination(title));
                    fresh();
                    if (entered === undefined)
                        return;
                    branch = entered;
                    if (!isRepositoryGuidanceBranch(branch, target)) {
                        title = uiText(locale, 'repository.invalidGuidanceBranch');
                        continue;
                    }
                    const interrupt = new AbortController();
                    let result;
                    try {
                        result = await withCredential('repository.activity.readBranchPolicy', async signal => {
                            fresh();
                            try { return await c.guideRepositoryConfiguration({ targetId, branch, signal }); }
                            catch (error) {
                                if (interrupt.signal.aborted && signal.reason === interrupt.signal.reason && error === signal.reason)
                                    return 'stopped' as const;
                                throw error;
                            }
                        }, fresh, 'configuration',
                            { destination, retryFileRead: correctCredentialFile, interrupt, interruptHint: 'interaction.interruptibleObservation' });
                        fresh();
                    } catch (error) {
                        throw Error('Policy read for target ' + targetId + ' · branch ' + branch + ' failed: ' + (error instanceof Error ? error.message : 'Read unavailable'));
                    }
                    if (result === 'stopped' || result === undefined && interrupt.signal.aborted) {
                        title = uiText(locale, 'repository.branchReadStopped');
                        continue;
                    }
                    if (result === undefined)
                        return;
                    completed = true;
                    await show(uiText(locale, 'repository.policyObservations'), repositoryGuidanceText(result, target, locale));
                    return;
                }
            };
            const trackResource = async (targetId: string, target: RepositoryTarget) => {
                if ('provider' in target)
                    throw Error('Issue/PR contribution tracking currently supports GitHub.com only');
                const expected = JSON.stringify(target), fresh = () => {
                    guard();
                    const now = c.inspectRepositoryConfigurationTarget(targetId);
                    if (now.state !== 'RETAINED' || JSON.stringify(now.target) !== expected)
                        throw Error('Selected repository identity changed; reopen registered targets before tracking');
                };
                fresh();
                const kind = await choose('Track existing GitHub resource · repository identity only', ['issue', 'pull-request']);
                if (!kind)
                    return;
                if (kind !== 'issue' && kind !== 'pull-request')
                    throw Error('Choose issue or pull-request');
                const raw = await input('Existing GitHub issue / PR number · positive whole number');
                if (raw === undefined)
                    return;
                fresh();
                if (!/^[1-9][0-9]{0,15}$/.test(raw) || !Number.isSafeInteger(Number(raw)))
                    throw Error('Enter an existing positive safe GitHub issue or PR number');
                const request: ContributionResource = {
                    repository: {
                        owner: target.owner, repository: target.repository,
                        repositoryId: target.repositoryId, repositoryNodeId: target.repositoryNodeId
                    },
                    kind, number: Number(raw)
                };
                await show('Track existing GitHub resource · read requests and local observations only',
                    {
                        targetId, request, existingTracking: 'An already tracked resource is refreshed under its original ID.',
                        scope: 'No remote issue/PR creation, policy change, publication or merge. The supplied credential reads this repository; the registered actor is not authenticated by this contribution reader.'
                    });
                fresh();
                const result = await withCredential('repository.activity.trackContribution', signal => c.trackRepositoryResource(request, signal),
                    fresh, 'contribution', { destination: contributionInput(request), retryFileRead: correctCredentialFile });
                if (!result)
                    return;
                retainedResource = result.resourceId;
                completed = true;
                guard();
                const title = result.observation === 'unavailable' ? t('repository.trackUnavailable')
                    : result.missing.length ? t('repository.trackIncomplete') : t('repository.tracked');
                await show(title, display(result, 'repo contributions --resource ' + result.resourceId));
            };
            const refreshResource = async (resourceId: string, fresh: () => void, request: ContributionResource) => {
                const result = await withCredential('repository.activity.refreshContribution', signal => {
                    retainedResource = resourceId;
                    return c.refreshContributions({ resourceIds: [resourceId], signal });
                }, fresh, 'contribution', { destination: contributionInput(request), retryFileRead: correctCredentialFile });
                if (result !== undefined) {
                    completed = true;
                    guard();
                }
                return result;
            };
            const parentResource = async (request: {
                childId: string;
                parentId: string | null;
                expectedRevision: number;
            }, fresh: () => void) => {
                const result = await withCredential('repository.activity.updateSummaryRouting', async (signal) => {
                    retainedResource = request.childId;
                    try {
                        return await c.setResourceSummaryParent(request, signal);
                    }
                    catch (error) {
                        throw Error('Summary routing for original resource ' + request.childId + ' unavailable: ' + (error instanceof Error
                            ? error.message
                            : 'Native read or link update unavailable'),
                            { cause: error });
                    }
                }, fresh, 'contribution', { retryFileRead: correctCredentialFile });
                if (result !== undefined) {
                    completed = true;
                    guard();
                }
                return result;
            };
            const prepareSummary = async (request: SummaryPublicationRequest, fresh: () => void) => {
                const result = await withCredential('repository.activity.preparePublication', async (signal, credential) => {
                    fresh();
                    const targetId = 'targetId' in request ? request.targetId : c.registerPublicationTarget(request.registration).targetId;
                    try {
                        const original = await c.prepareContributionSummaryPublication({
                            resourceId: request.resourceId,
                            revisionId: request.revisionId, targetId, signal
                        }, credential);
                        retainedPublication = original.operationId;
                        return original;
                    }
                    catch (error) {
                        throw Error('Summary preparation for original resource ' + request.resourceId + ' · publication target ' + targetId + ' unavailable: ' + (error instanceof Error ? error.message : 'Native preflight unavailable'),
                            { cause: error });
                    }
                }, fresh, 'publication', { retryFileRead: correctCredentialFile });
                if (result !== undefined) {
                    completed = true;
                    guard();
                }
                return result;
            };
            const resumeSummaryPreparation = async (request: {
                operationId: string;
                resourceId: string;
                revisionId: string;
                targetId: string;
            }, fresh: () => void) => {
                const result = await withCredential('repository.activity.preparePublication', async (signal, credential) => {
                    retainedPublication = request.operationId;
                    try {
                        return await c.prepareContributionSummaryPublication({ ...request, signal }, credential);
                    }
                    catch (error) {
                        throw Error('Preparation recovery for original publication ' + request.operationId + ' unavailable: ' + (error instanceof Error ? error.message : 'Native preflight unavailable'),
                            { cause: error });
                    }
                }, fresh, 'publication', { retryFileRead: correctCredentialFile });
                if (result !== undefined) {
                    completed = true;
                    guard();
                }
                return result;
            };
            const reconcilePublication = async (operationId: string, fresh: () => void) => {
                const interrupt = new AbortController();
                const result = await withCredential('repository.activity.readPublicationResult', async (signal, credential) => {
                    retainedPublication = operationId;
                    try {
                        const view = await c.reconcilePublication({ operationId, signal }, credential);
                        return { view, interrupted: interrupt.signal.aborted };
                    }
                    catch (error) {
                        throw Error('Reconciliation for original publication ' + operationId + ' unavailable: ' + (error instanceof Error ? error.message : 'Native read unavailable'),
                            { cause: error });
                    }
                }, fresh, 'publication', { interrupt });
                if (result !== undefined) {
                    completed = true;
                    guard();
                }
                return result;
            };
            const dispatchPublication = async (operationId: string, fresh: () => void) => {
                const result = await withCredential('repository.activity.sendPublication', async (signal, credential) => {
                    retainedPublication = operationId;
                    try {
                        return await c.dispatchPublication({ operationId, signal }, credential);
                    }
                    catch (error) {
                        throw Error('Send for original publication ' + operationId + ' unavailable: ' + (error instanceof Error ? error.message : 'Native dispatch unavailable'),
                            { cause: error });
                    }
                }, fresh, 'publication');
                if (result !== undefined) {
                    completed = true;
                    guard();
                }
                return result;
            };
            const retainedPublications = (id?: string) => browsePublications({
                ...navigation, ...integrationPresentation, guard, choose, show,
                reopenCommand: view => operationCommand(view.operationId, view.workId),
                reconcile: reconcilePublication, dispatch: dispatchPublication, resumePreparation: resumeSummaryPreparation
            }, c, id);
            const inspectTarget = async (targetId: string, target: RepositoryTarget) => {
                const fresh = repositoryTargetGuard(targetId, target);
                const title = t('repository.navigation.targetTitle') + '\n' + destinationFor(target).context;
                const actions = [option('identity', t('repository.navigation.identity')), option('policy', t('repository.navigation.policy')),
                option('preview', t('repository.navigation.preview')), option('plans', t('repository.navigation.findPlans')),
                ...!('provider' in target) ? [option('track', t('repository.navigation.track'))] : [], option('back', t('repository.navigation.back'))];
                while (true) {
                    fresh();
                    const action = await pick(title, actions);
                    if (!action || action === 'back')
                        return;
                    fresh();
                    switch (action) {
                        case 'identity':
                            await show(t('repository.navigation.identityTitle'), repositoryTargetText(targetId, target));
                            break;
                        case 'policy':
                            await readPolicy(targetId, target);
                            break;
                        case 'preview':
                            await newPreview(targetId, target);
                            break;
                        case 'plans':
                            await plans(targetId, fresh);
                            break;
                        case 'track':
                            await trackResource(targetId, target);
                            break;
                        default:
                            throw Error('Unknown target action');
                    }
                }
            };
            const targets = async () => {
                let cursor: string | undefined, focused: string | undefined;
                const stack: (string | undefined)[] = [];
                while (true) {
                    guard();
                    const page = c.listRepositoryConfigurationTargets({ limit: 25, ...cursor ? { before: cursor } : {} });
                    const ids = page.targets.map(row => row.targetId);
                    const empty = !page.targets.length && !cursor && !stack.length && !page.nextCursor;
                    const picked = await pick(t(empty ? 'repository.navigation.emptyTargets' : 'repository.navigation.targets'), [
                        ...page.targets.map((target, index) => {
                            const id = escapeDisplayControls(target.targetId);
                            if (target.state === 'UNAVAILABLE')
                                return historyChoice('target', ids, index, t('repository.navigation.unavailableTargetRow', { id }));
                            const destination = destinationFor(target.target);
                            return historyChoice('target', ids, index, destination.row(id),
                                destination.account, destination.endpoint, destination.repository);
                        }),
                        ...empty ? [option('register', t('repository.menu.register'))] : [],
                        ...page.nextCursor ? [option('older', t('repository.navigation.olderTargets'))] : [],
                        ...stack.length ? [option('newer', t('repository.navigation.newerTargets'))] : [], option('back', t('repository.navigation.back')),
                    ], focused);
                    if (!picked || picked === 'back')
                        return;
                    if (picked === 'register' && empty) {
                        await register();
                        continue;
                    }
                    if (picked === 'older' && page.nextCursor) {
                        stack.push(cursor);
                        cursor = page.nextCursor;
                        continue;
                    }
                    if (picked === 'newer' && stack.length) {
                        cursor = stack.pop();
                        continue;
                    }
                    const selected = page.targets.find(target => `target:${target.targetId}` === picked);
                    if (!selected)
                        throw Error('Repository target selection changed');
                    focused = picked;
                    if (selected.state === 'UNAVAILABLE') {
                        await show(t('repository.navigation.unavailableTarget'), selected);
                        continue;
                    }
                    await inspectTarget(selected.targetId, selected.target);
                }
            };
            const destination = async (purpose: 'register' | 'inspect') => {
                const providers = ['github', 'gitea', 'gitlab'] as const;
                const provider = await pick<typeof providers[number]>(t(purpose === 'register'
                    ? 'repository.registration.provider' : 'repository.inspection.provider'), providers.map(value => ({ value, label: value })));
                if (provider) return readRepositoryAddress({ input, guard, locale }, provider, purpose);
            };
            const inspect = async () => {
                const address = await destination('inspect');
                if (!address) return false;
                const target = await readInspectionTarget({ input, guard, locale }, address);
                if (!target) return false;
                const { branch } = target;
                const prompt = repositoryAddressPrompt(target, locale, host.inputSize?.bind(host));
                const review = [
                    prompt.text,
                    t('repository.policyBranch', { branch: branch ? quoteText(branch) : t('repository.inspection.default') }),
                    '', t('repository.inspection.destination')
                ].join('\n');
                if (!await showReviewAction({ show }, t('repository.inspection.review'), review, t('repository.inspection.credential')))
                    return false;
                const interrupt = new AbortController(), signal = AbortSignal.any([abort.signal, interrupt.signal]);
                // A one-time read must never replace the controller's configured credentials.
                const result = await chooseCredentialFile(file => withLeasedActivity(
                    locale => uiText(locale, 'repository.activity.readBranchPolicy'), async () => {
                        try {
                            const { token } = await credential(file);
                            guard();
                            return await inspectRepository(target, token, signal);
                        }
                        catch (error) {
                            if (!signal.aborted) throw error;
                        }
                    }, interrupt, 'interaction.interruptibleObservation'), guard, correctCredentialFile, prompt.field);
                guard();
                if (signal.aborted) {
                    notice(t('repository.inspection.stopped'));
                    return false;
                }
                if (!result) return false;
                await showInspectionText({ show }, t('repository.inspection.title'), repositoryInspectionText(result, locale),
                    guard, t('repository.inspection.readOnly'), locale, t('repository.inspection.next'));
                return true;
            };
            const register = async () => {
                const address = await destination('register');
                if (!address) return;
                const { provider, apiBase, owner, repository } = address;
                const prompt = repositoryAddressPrompt(address, locale, host.inputSize?.bind(host));
                if (!prompt.fits() && !await showReviewAction({ show }, t('repository.inspection.review'),
                    prompt.text + '\n\n' + t('repository.registration.destination'), t('repository.registration.credential')))
                    return;
                const target = await chooseCredentialFile(file => track(withActivity(locale => uiText(locale, 'repository.activity.verifyIdentity'),
                    async () => {
                        const token = await credential(file);
                        guard();
                        const args = { owner, repository, signal: abort.signal };
                        const result = provider === 'github'
                            ? await observeGitHubConfigurationTarget(openGitHubReadClient(token), args)
                            : await observeNativeConfigurationTarget({ ...token, provider, apiBase }, args);
                        guard();
                        return result;
                    })), guard, correctCredentialFile, prompt.field);
                if (!target)
                    return;
                guard();
                const registered = c.registerRepositoryConfigurationTarget({ target });
                completed = true;
                notice(t('repository.registration.registered', { id: registered.targetId }));
            };
            const browseDeliveryHistory = async (workId: string) => {
                followingDeliveryRecord = true;
                const outcome = await browseIntegrations({
                    ...integrationPresentation, guard, choose, show, notice, reconcile: reconcileIntegration,
                }, c, undefined, { workId });
                return typeof outcome === 'string' ? outcome : outcome ? 'completed' : 'cancelled';
            };
            guard();
            if (history) {
                if (!mergeHistory) return browseDeliveryHistory(history.workId);
                const outcome = await browseMerges({
                    ...navigation, ...integrationPresentation, guard, choose, input, show,
                    reauthorize: reauthorizeMerge, reconcile: reconcileMerge, prepare: prepareRetainedMerge
                }, c, undefined, false, history.workId);
                return typeof outcome === 'string' ? outcome : outcome ? 'completed' : 'cancelled';
            }
            if (delivery) {
                const t = translator(locale), result = delivery.result;
                const scope = t('result.receiverScope', {
                    work: delivery.workId, project: quoteIdentity(delivery.projectId),
                    conversationProject: before.projectId ? quoteIdentity(before.projectId) : t('value.none'),
                });
                const guidance = t(result.reviewReady ? 'result.receiverGuidance' : 'result.receiverHeld');
                while (true) {
                    const hasHistory = c.listIntegrations({ workId: delivery.workId, limit: 1 }).operations.length > 0;
                    const action = await chooseUiItem({ choose, ...integrationPresentation }, [t('result.receiverTitle'), scope, guidance].join('\n'), [
                        { value: 'back', label: t('result.back') },
                        ...(hasHistory ? [{ value: 'history', label: t('result.deliveryHistory') }] : []),
                        ...(result.reviewReady ? [{ value: 'receivers', label: t('result.receiverOpen') }] :
                            navigation.navigate ? [{ value: 'recover', label: t('result.recovery') }] : []),
                        { value: 'details', label: t('result.receiverDetails') },
                    ]);
                    guard();
                    if (action === 'receivers')
                        break;
                    if (action === 'recover')
                        return navigation.navigate!('/work ' + delivery.workId);
                    if (action === 'history')
                        return browseDeliveryHistory(delivery.workId);
                    if (action !== 'details')
                        return 'cancelled';
                    const candidate = result.candidate;
                    await show(t('result.receiverDetails'), [
                        scope, guidance,
                        t('result.receiverSource', { path: quoteIdentity(result.registeredSourceRoot) }),
                        candidate
                            ? t('result.receiverCandidate', { version: candidate.versionId, path: quoteIdentity(candidate.path), hash: candidate.hash })
                            : t('result.receiverNoCandidate'),
                    ].join('\n\n'));
                }
            }
            while (true) {
                const action = initialAction ?? await pick(t('repository.menu.title'),
                    repositoryActions.map(value => option(value, t(`repository.menu.${value}`))));
                initialAction = undefined;
                if (!action || action === 'close')
                    return completed ? 'completed' : 'cancelled';
                let outcome: boolean | HostCommandOutcome = false;
                switch (action) {
                    case 'inspect':
                        outcome = await inspect();
                        if (argument === 'inspect') return outcome ? 'completed' : 'cancelled';
                        break;
                    case 'targets':
                        await targets();
                        break;
                    case 'plans':
                        await plans();
                        break;
                    case 'contributions':
                        outcome = await browseContributions({
                            ...integrationPresentation, guard, choose, show, refresh: refreshResource,
                            setParent: parentResource, preparePublication: prepareSummary, reviewPublication: retainedPublications
                        },
                            c);
                        break;
                    case 'publications':
                        outcome = await retainedPublications(operationId);
                        break;
                    case 'merges':
                        outcome = await browseMerges({
                            ...navigation, ...integrationPresentation, guard, choose, input, show,
                            reauthorize: reauthorizeMerge, reconcile: reconcileMerge, prepare: prepareRetainedMerge
                        },
                            c, operationId ?? originalMerge, !!operationId);
                        break;
                    case 'mergeTargets':
                        outcome = await browseMergeTargets({
                            ...navigation, ...integrationPresentation, guard, choose, input, show,
                            register: registerMergeTarget, prepare: prepareFirstMerge
                        },
                            c);
                        break;
                    case 'integrations':
                        outcome = await browseIntegrations({
                            ...navigation, ...integrationPresentation, guard, choose, input, show, notice,
                            reauthorize: reauthorizeIntegration, reconcile: reconcileIntegration, dispatch: dispatchIntegration,
                            prepare: prepareIntegration, ...host.model
                                ? { preparationModel: { provider: host.model.provider, modelId: host.model.modelId } }
                                : {}
                        },
                            c, operationId, { pinned: !!operationId });
                        break;
                    case 'integrationTargets': {
                        const receiverHost = { ...navigation, ...integrationPresentation, guard, choose, input, show };
                        outcome = await browseIntegrationTargets({
                            ...receiverHost,
                            register: registerIntegrationTarget,
                            registerHosted: registerHostedTarget,
                            first: {
                                ...receiverHost,
                                operationRecovery,
                                delegate: (workId, targetId) => browseIntegrationDelegation(receiverHost, c, targetId, workId, !!delivery),
                                prepare: firstIntegration,
                                openOriginal: openOriginalIntegration,
                                ...host.model ? { preparationModel: { provider: host.model.provider, modelId: host.model.modelId } } : {},
                            },
                        }, c, delivery?.projectId ?? before.projectId, delivery ? { workId: delivery.workId, assertCurrent: resultCurrent } : undefined);
                        break;
                    }
                    case 'register':
                        await register();
                        break;
                    default: throw Error('Unknown repository management action');
                }
                // Navigation owns its result; only local browser mutations accumulate completion.
                if (typeof outcome === 'string')
                    return outcome;
                if (outcome)
                    completed = true;
                if (delivery || operation)
                    return completed ? 'completed' : 'cancelled';
            }
        }
    }];
    return {
        commands: trackCommands(commands),
        async close() {
            closing = true;
            abort.abort(Error('Repository UI closing; retain original outcomes'));
            await drain();
        }
    };
}
