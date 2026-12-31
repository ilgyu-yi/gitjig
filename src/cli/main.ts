#!/usr/bin/env node
import { matchesExternalModel } from '../controller/model-choice.js';
import { LocalCandidateStale } from '../controller/types.js';
import { homedir } from 'node:os';
import { captureSourceGitRoute } from '../effects/source-policy.js';
import { captureClaudeOperatorEnvironment } from '../app/bridge-connection.js';
import { isAbsolute, resolve } from 'node:path';
import { parseInvocation, required, nonnegativeInteger, startupMode, UsageError, usage } from './arguments.js';
import {
    changeOptions, conversationOptions, deliveryOptions, goalOptions, localOptions, paginationOptions,
    repositoryOptions, resumeOptions, runtimeProfile, validateSetup,
} from './command-options.js';
import { changeCommandResult } from './change-result.js';
import { commandExitCode } from './command-status.js';
import { resolveApplicationHome } from '../app/home.js';
import { initializeApplicationEnvironment } from '../app/environment.js';
import { assertCompatibleNode } from '../app/runtime-requirements.js';
import { isRecord, sameJson } from '../shared/values.js';
import type { CommandKey } from '../ui/command-key.js';

async function githubCredential(file: string, projectRoots: readonly string[], label = 'GitHub credential profile'): Promise<{
    token: string;
}> {
    return (await import('../app/repository-credential.js')).readRepositoryCredential(file, projectRoots, label);
}

async function main(args: readonly string[]): Promise<number> {
    const initialDirectory = process.cwd();
    const runtimeEnvironment = Object.freeze({ ...process.env, HOME: homedir() });
    const operatorClaude = captureClaudeOperatorEnvironment();
    const sourceGitRoute = captureSourceGitRoute(process.env);
    initializeApplicationEnvironment();
    if (args.length === 1 && args[0] === '--version') {
        const { applicationIdentity } = await import('../app/identity.js');
        console.log(JSON.stringify(applicationIdentity()));
        return 0;
    }
    if (!args.length && process.stdin.isTTY && process.stdout.isTTY)
        args = ['conversation', 'ui'];
    if (!args.length || (args.length === 1 && args[0] === '--help')) {
        const { helpIdentity } = await import('../app/identity.js');
        console.log(usage(helpIdentity()));
        return 0;
    }
    const invocation = parseInvocation(args);
    const { command, options } = invocation;
    if (command === 'guide') {
        const { guideTopics, isGuideTopic, readGuide } = await import('../app/guide.js');
        const topic = options.get('topic') ?? 'index';
        if (!isGuideTopic(topic))
            throw new UsageError('Unknown guide topic. Choose one of: ' + guideTopics.join(', '));
        process.stdout.write(await readGuide(topic));
        return 0;
    }
    if (command === 'setup edit' && (!process.stdin.isTTY || !process.stdout.isTTY))
        throw new UsageError('Setup editing requires an interactive terminal; use setup inspect or setup save --file for noninteractive repair');
    // Retain explicit launch choices before bridge startup changes cwd/HOME.
    const restartArguments = command === 'conversation ui' ? [...options].filter(([key]) => !['home', 'project', 'conversation'].includes(key))
        .flatMap(([key, value]) => ['--' + key, ['model-profile', 'credential-profile'].includes(key) ? resolve(value) : value]) : [];
    if (command === 'doctor') {
        const { diagnose } = await import('./doctor.js');
        const result = await diagnose(options.get('docker-context'));
        console.log(JSON.stringify(result.report, null, 2));
        return result.exitCode;
    }
    assertCompatibleNode();
    if (command === 'repo recommend') {
        const { recommendedConfiguration } = await import('../platform/repository-recommendation.js');
        console.log(JSON.stringify(recommendedConfiguration(required(options, 'branch'),
            (options.get('provider') ?? 'github') as 'github' | 'gitea' | 'gitlab', (options.get('mode') ?? 'update') as 'update' | 'create'),
            null, 2));
        return 0;
    }
    if (command === 'local recommend') {
        const { recommendedLocalConventions } = await import('../app/local-conventions.js');
        console.log(JSON.stringify(recommendedLocalConventions(), null, 2));
        return 0;
    }
    const installationHome = resolveApplicationHome(options.get('home'));
    if (!isAbsolute(installationHome))
        throw new UsageError('--home must be absolute');
    if (command === 'reset' || command.startsWith('reset ')) {
        if (command === 'reset backups' || command === 'reset backup-delete' || command === 'reset backup-recover') {
            const backups = await import('../app/reset-backups.js');
            const result = command === 'reset backups' ? await backups.listResetBackups(installationHome)
                : command === 'reset backup-delete' ? await backups.deleteResetBackup(installationHome, required(options, 'backup'), required(options, 'confirm'))
                    : await backups.recoverResetBackupDeletion(installationHome);
            console.log(JSON.stringify(result, null, 2));
            return 0;
        }
        const reset = await import('../app/reset.js');
        // Only the interactive entry defaults to all; noninteractive preview/apply name their scope explicitly.
        const scope = command === 'reset preview' || command === 'reset apply' ? required(options, 'scope') : options.get('scope') ?? 'all';
        if (scope !== 'settings' && scope !== 'all')
            throw new UsageError('--scope must be settings or all');
        const disposition = options.get('disposition');
        if (disposition !== undefined && disposition !== 'backup' && disposition !== 'delete')
            throw new UsageError('--disposition must be backup or delete');
        if (command === 'reset') {
            const ui = await import('./reset.js');
            return ui.interactiveMaintenance(installationHome, { action: 'reset', scope, disposition });
        }
        const result = command === 'reset preview'
            ? await reset.prepareApplicationReset(installationHome, scope, disposition ?? 'backup')
            : command === 'reset apply'
                ? await reset.applyApplicationReset(installationHome, scope, required(options, 'confirm'), disposition ?? 'backup')
                : await reset.recoverApplicationReset(installationHome);
        console.log(JSON.stringify(result, null, 2));
        return 0;
    }
    // Complete syntax checks before opening state or taking its writer lock.
    await validateSetup(invocation);
    const { goalCriteria, requestedGoalEndpoint, turnLimit } = await goalOptions(invocation);
    const {
        repositoryProvider, inspection, configurationNetwork, applyRevision, mergeRegistrationRequest, contributionNetwork,
        contributionNumber, contributionRevision, resourceIds, observedRegistration,
    } = await repositoryOptions(invocation);
    const { effectProfile, effectDelegations, mergeDelegations, effectLimit, effectScope, effectMode } = deliveryOptions(invocation);
    const { developmentPolicy, resolutionLimit, executionLimit, maximumSteps } = changeOptions(invocation);
    const { localRevision, protectionRevision } = localOptions(invocation);
    const {
        relationRevision, scopeGeneration, lifecycleGeneration, resourceMode, resourceIdleMs,
        resourceLimit, delegatedProjects, maxAssignments, completedViewLimit, viewIdleGraceMs,
    } = conversationOptions(invocation);
    const { cwd, epoch, additional } = resumeOptions(invocation);
    const pagination = paginationOptions(options);
    const invocationRuntime = runtimeProfile(options);
    const launchMode = startupMode(command, options.get('model-source')), managementOnly = launchMode === 'none' || launchMode === 'models';
    const resumeWorkId = command === 'work resume' ? required(options, 'work') : undefined;
    let preparedStartup: import('../app/startup.js').PreparedStartup | undefined, startupDiagnostic: string | undefined, runtimeRouteVanished = false;
    const { openController, ControllerError } = await import('../controller/index.js');
    const controller = await openController({
        installationHome, sourceGitRoute,
        completedResources: { mode: resourceMode, idleMs: resourceIdleMs, maxRetained: resourceLimit },
        ...(invocationRuntime ? { runtimeProfile: invocationRuntime } : {}),
        ...(effectProfile ? { effectsProfile: effectProfile } : {}), ...(effectDelegations ? { effectDelegations } : {}),
        ...(mergeDelegations ? { mergeDelegations } : {}),
        ...(delegatedProjects !== undefined || maxAssignments !== undefined ? {
            interactionDelegation: {
                ...(delegatedProjects === undefined ? {} : { projectIds: delegatedProjects }), ...(maxAssignments === undefined ? {} : { maxAssignments }),
            }
        } : {}),
    }, {
        managementOnly, ...(resumeWorkId ? { resumeWorkId } : {}), prepareStartup: async (context) => {
            if (launchMode === 'none')
                return {};
            if (context.resumingLocalCheck && (options.has('model-profile') || options.has('message')))
                throw new ControllerError('RESUME_KIND', 'Local command work cannot accept message/model overrides',
                    'Resume with command only, or start a new conversation', resumeWorkId);
            const { prepareApplicationStartup, savedRuntimeRouteOnlyDefect } = await import('../app/startup.js');
            const { validateApplicationStartup } = await import('./application-startup.js');
            // The UI opens without a saved runtime whose Docker path vanished; the saved file is kept for automatic repair.
            if (command === 'conversation ui' && !invocationRuntime &&
                await savedRuntimeRouteOnlyDefect(context.installationHome, context.projectRoots).catch(() => false)) {
                try {
                    preparedStartup = await prepareApplicationStartup(context.installationHome, context.projectRoots,
                        { bridge: !options.has('model-profile'), ignoreRuntime: true });
                    await validateApplicationStartup(preparedStartup, context.installationHome);
                    runtimeRouteVanished = true;
                    return {};
                } catch { preparedStartup = undefined; } // Another unavailable setting keeps the original refusal and its repair route.
            }
            try {
                preparedStartup = await prepareApplicationStartup(context.installationHome, context.projectRoots,
                    {
                        ...(invocationRuntime ? { runtime: invocationRuntime } : {}),
                        bridge: launchMode === 'runtime' || context.resumingLocalCheck ? 'inactive' : !options.has('model-profile'), ignoreRuntime: managementOnly
                    });
                await validateApplicationStartup(preparedStartup, context.installationHome);
                return preparedStartup.configuration.runtime ? { runtimeProfile: preparedStartup.configuration.runtime } : {};
            }
            catch (error) {
                if (!managementOnly) {
                    if (command === 'conversation ui' && error instanceof Error && !('recovery' in error))
                        Object.defineProperty(error, 'recovery',
                            { value: 'Run gitjig setup edit to repair saved settings without starting work. Use the same --home value if supplied. Settings and original work are retained.' });
                    throw error;
                }
                preparedStartup = undefined;
                startupDiagnostic = 'Saved startup is unavailable; inspect or repair with setup commands';
                return {};
            }
        }
    });
    const profile = controller.options.runtimeProfile;
    const abort = new AbortController();
    const onSignal = () => abort.abort();
    const checkCommand = () => abort.signal.throwIfAborted();
    // SDK dependencies may re-send a signal when no application handler remains.
    // Keep the handler throughout async teardown, including repeated signals.
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    // Closing the terminal takes the same abort-and-close path, so close() still settles owned work.
    process.on('SIGHUP', onSignal);
    try {
        const missing = delegatedProjects && controller.unregisteredDelegationProject();
        if (missing !== undefined)
            throw new UsageError('--delegate-projects includes an unregistered project: ' + missing +
                '. Check gitjig project list in the same home and correct the list or register the project first.');
        if (['local check', 'conversation start', 'work resume', 'change start', 'change run', 'change resume', 'change replan',
            'effect prepare-integration'].includes(command) && !profile)
            throw new UsageError('Execution requires saved setup or complete RUNTIME options; use setup inspect or --help.');
        const { adoptApplicationStartup } = await import('./application-startup.js');
        await adoptApplicationStartup(preparedStartup, controller, runtimeEnvironment);
        let mergeRegistrationFingerprint: string | undefined;
        const freshMergeRegistration = () => {
            checkCommand();
            if (!mergeRegistrationRequest || controller.inspectMergeRegistration(mergeRegistrationRequest).fingerprint !== mergeRegistrationFingerprint)
                throw Error('Original PR registration operands changed; inspect their current retained identities before retrying');
        };
        if (mergeRegistrationRequest) {
            mergeRegistrationFingerprint = controller.inspectMergeRegistration(mergeRegistrationRequest).fingerprint;
            const credential = await githubCredential(required(options, 'credential-profile'), controller.listProjects().map(project => project.sourceRoot));
            freshMergeRegistration();
            controller.configureMergeCredential(credential);
            freshMergeRegistration();
        }
        if (contributionNetwork)
            controller.configureContributionReader(await githubCredential(required(options, 'credential-profile'),
                controller.listProjects().map(project => project.sourceRoot)));
        const selectedRepository = command === 'repo guide' || command === 'repo preview'
            ? controller.inspectRepositoryConfigurationTarget(required(options, 'target')) : undefined;
        if (selectedRepository?.state === 'UNAVAILABLE') throw Error(selectedRepository.reason);
        const currentRepositoryId = () => {
            checkCommand();
            if (!selectedRepository || !sameJson(selectedRepository, controller.inspectRepositoryConfigurationTarget(selectedRepository.targetId)))
                throw Error('Selected repository target changed. Inspect registered targets before continuing.');
            return selectedRepository.targetId;
        };
        if (configurationNetwork) {
            if (command === 'repo guide' && selectedRepository) {
                const { isRepositoryGuidanceBranch } = await import('../platform/repository-identity.js');
                if (!isRepositoryGuidanceBranch(required(options, 'branch'), selectedRepository.target))
                    throw new UsageError('--branch requires one literal branch name within the provider limit, up to 1024 characters');
            }
            const credential = await githubCredential(required(options, 'credential-profile'),
                controller.listProjects().map(project => project.sourceRoot));
            checkCommand();
            controller.configureRepositoryConfigurationCredential(credential);
        }
        if ((command.startsWith('publication ') || command === 'conversation ui') && options.has('credential-profile')) {
            const credential = await githubCredential(required(options, 'credential-profile'), controller.listProjects().map(project => project.sourceRoot));
            checkCommand();
            await controller.configurePublicationCredential(credential);
            if (command === 'conversation ui') {
                checkCommand();
                if (effectProfile)
                    controller.configureHostedIntegrationCredential(credential);
                controller.configureContributionReader(credential);
            }
        }
        if (['effect register-target', 'effect prepare-integration', 'effect dispatch', 'effect reconcile'].includes(command) && options.has('credential-profile')) {
            controller.configureHostedIntegrationCredential(await githubCredential(required(options, 'credential-profile'),
                controller.listProjects().map(project => project.sourceRoot)));
        }
        const handoffCredential = () => githubCredential(required(options, 'pr-handoff-credential-profile'),
            controller.listProjects().map(project => project.sourceRoot), 'GitHub PR handoff credential profile');
        if (command === 'conversation ui' && options.has('pr-handoff-credential-profile')) {
            checkCommand();
            const credential = await handoffCredential();
            checkCommand();
            controller.configureMergeCredential(credential);
        }
        if (['conversation ui', 'change activate'].includes(command) && options.has('delegate-publications')) {
            const { readPublicationDelegations } = await import('./publication-profile.js');
            await controller.configurePublicationDelegations(await readPublicationDelegations(required(options, 'delegate-publications'),
                controller.listProjects().map(project => project.sourceRoot)));
        }
        const { ApplicationStartup } = await import('../app/startup.js');
        const startup = ApplicationStartup.open(controller, preparedStartup, runtimeEnvironment);
        let result: unknown;
        let applicationModels: import('../app/models.js').ApplicationModels | undefined;
        const appModels = async () => {
            if (!applicationModels) {
                const { ApplicationModels } = await import('../app/models.js');
                applicationModels = new ApplicationModels(controller);
                if (!managementOnly)
                    applicationModels.install();
            }
            return applicationModels;
        };
        const newApplicationBaseline = async (project: string) => {
            const models = await appModels();
            const explicit = options.has('provider')
                ? await models.choice(required(options, 'provider'), required(options, 'model'),
                    options.get('thinking') as import('@earendil-works/pi-ai').ModelThinkingLevel | undefined, project)
                : undefined;
            return models.baseline(project, explicit);
        };
        const retainedChangeOperation = async (workId: string): Promise<import('../controller/change-types.js').ChangeOperation> => {
            // Inspect durable mode BEFORE reading an external profile or resolving credentials.
            const baseline = controller.getWorkApplicationModelBaseline(workId);
            if (baseline) {
                if (options.has('model-profile'))
                    throw new UsageError('Application work keeps its captured model baseline; omit --model-profile');
                const operation = (await appModels()).workOperation(workId);
                return controller.retainedWorkModelOperation(workId, undefined, operation.sessionPreferences);
            }
            if (!options.has('model-profile'))
                throw new UsageError('This work requires its explicit --model-profile; application defaults cannot convert retained work');
            const { selectControllerModel } = await import('./selected-model.js');
            return controller.retainedWorkModelOperation(workId,
                await selectControllerModel(required(options, 'model-profile'), controller, runtimeEnvironment));
        };
        const withGoalInputs = (goal: ReturnType<typeof controller.inspectGoal>) => {
            if (['COMPLETED', 'CANCELLED'].includes(goal.state)) return goal;
            // The goal's own continuation pointer does not include a newly saved owner answer.
            try {
                const pending = controller.pendingGoalInput(goal.goalId);
                if (pending.length) return { ...goal, pendingConversationInputIds: pending.map(input => input.inputId) };
            } catch {
                return { ...goal, conversationInputHold: 'The original conversation queue cannot be verified' };
            }
            if (goal.state !== 'WAITING_INPUT') return goal;
            try {
                const question = controller.inspectGoalOwnerInput(goal.conversationId);
                if (question?.goalId === goal.goalId && question.revision === goal.revision)
                    return { ...goal, ownerQuestion: { attemptId: question.attemptId, fingerprint: question.fingerprint } };
                return goal;
            } catch (error) {
                if (!(error instanceof ControllerError) || error.code !== 'GOAL_OWNER_INPUT_UNAVAILABLE') throw error;
                return { ...goal, ownerQuestionHold: error.message };
            }
        };
        if (command !== 'goal run' && command !== 'goal resume')
            checkCommand();
        switch (command) {
            case 'goal list':
                result = controller.listGoals();
                break;
            case 'goal inspect': {
                const goal = withGoalInputs(controller.inspectGoal(required(options, 'goal')));
                const startupGrants = controller.inspectGoalStartupGrants(goal.goalId);
                result = startupGrants ? { ...goal, startupGrants } : goal;
                break;
            }
            case 'goal answer': {
                const goal = controller.inspectGoal(required(options, 'goal'));
                const question = controller.inspectGoalOwnerInput(goal.conversationId);
                if (question?.goalId !== goal.goalId || question.revision !== nonnegativeInteger(required(options, 'revision'), 'revision') ||
                    question.fingerprint !== required(options, 'fingerprint'))
                    throw new ControllerError('GOAL_OWNER_INPUT_CHANGED', 'This goal is no longer waiting for that answer',
                        'Inspect the current goal and queued conversation inputs before answering');
                const { generation } = controller.inspectConversation(question.conversationId);
                const receipt = await controller.queueConversationInputWithContext({
                    conversationId: question.conversationId, expectedGeneration: generation,
                    text: required(options, 'message'), mode: 'idle'
                }, abort.signal, 'retain', false, question);
                result = { goalId: goal.goalId, revision: goal.revision, attemptId: question.attemptId, ...receipt };
                break;
            }
            case 'goal create':
                result = controller.createGoal({
                    endpoint: requestedGoalEndpoint!, conversationId: required(options, 'conversation'),
                    objective: required(options, 'objective'), criteria: goalCriteria!,
                    ...(turnLimit !== undefined ? { turnLimit } : {})
                });
                break;
            case 'goal revise':
                result = controller.reviseGoal({
                    endpoint: requestedGoalEndpoint!, goalId: required(options, 'goal'),
                    expectedRevision: nonnegativeInteger(required(options, 'revision'), 'revision'), objective: required(options, 'objective'),
                    criteria: goalCriteria!, reason: required(options, 'reason')
                });
                break;
            case 'goal extend':
                result = controller.extendGoal({
                    goalId: required(options, 'goal'),
                    expectedRevision: nonnegativeInteger(required(options, 'revision'), 'revision'),
                    units: nonnegativeInteger(required(options, 'units'), 'units'), reason: required(options, 'reason')
                });
                break;
            case 'goal skip-retry':
                result = await controller.skipGoalRetry({
                    goalId: required(options, 'goal'),
                    expectedRevision: nonnegativeInteger(required(options, 'revision'), 'revision'),
                    fingerprint: required(options, 'fingerprint')
                }, checkCommand);
                break;
            case 'goal restore-scope':
                result = await controller.restoreGoalScope({
                    goalId: required(options, 'goal'),
                    expectedRevision: nonnegativeInteger(required(options, 'revision'), 'revision'),
                    expectedGeneration: nonnegativeInteger(required(options, 'generation'), 'generation')
                }, checkCommand);
                break;
            case 'goal reopen':
                result = controller.reopenGoal({
                    goalId: required(options, 'goal'),
                    expectedRevision: nonnegativeInteger(required(options, 'revision'), 'revision'), reason: required(options, 'reason')
                });
                break;
            case 'goal pause':
            case 'goal cancel':
                result = await controller.pauseGoal({
                    goalId: required(options, 'goal'),
                    expectedRevision: nonnegativeInteger(required(options, 'revision'), 'revision'), reason: required(options, 'reason'),
                    cancel: command === 'goal cancel'
                });
                break;
            case 'goal run':
            case 'goal resume': {
                const selection = {
                    goalId: required(options, 'goal'),
                    expectedRevision: nonnegativeInteger(required(options, 'revision'), 'revision'),
                    ...(options.has('input') ? { reconcileInputId: required(options, 'input') } : {})
                };
                if (abort.signal.aborted) {
                    result = controller.inspectGoal(selection.goalId);
                    break;
                }
                const { conversationId, exhausted } = controller.checkGoalStart(selection);
                const checkGrantEntry = () => {
                    if (effectDelegations || mergeDelegations) controller.assertGoalGrantEntry(selection.goalId, selection.expectedRevision);
                };
                checkGrantEntry();
                if (exhausted) {
                    result = withGoalInputs(controller.inspectGoal(selection.goalId));
                    break;
                }
                if (options.has('credential-profile')) {
                    const credential = await githubCredential(required(options, 'credential-profile'),
                        controller.listProjects().map(project => project.sourceRoot), 'GitHub branch credential profile');
                    if (abort.signal.aborted) { result = controller.inspectGoal(selection.goalId); break; }
                    controller.configureHostedIntegrationCredential(credential);
                }
                if (options.has('pr-handoff-credential-profile')) {
                    const credential = await handoffCredential();
                    if (abort.signal.aborted) { result = controller.inspectGoal(selection.goalId); break; }
                    controller.configureMergeCredential(credential);
                }
                const models = await appModels();
                const request = options.has('model-profile')
                    ? { model: await (await import('./selected-model.js')).selectControllerModel(required(options, 'model-profile'), controller, runtimeEnvironment) }
                    : models.conversationOperation(conversationId);
                if (abort.signal.aborted) {
                    result = controller.inspectGoal(selection.goalId);
                    break;
                }
                checkGrantEntry();
                const started = controller.startGoal({ ...selection, ...request });
                // A failed interrupt ends the wait through the ordinary error path so close() still quiesces; never an unhandled rejection.
                let interruptFailed: (error: unknown) => void = () => {};
                const failed = new Promise<never>((_, reject) => { interruptFailed = reject; });
                failed.catch(() => {});
                const interrupt = () => { controller.interruptGoal(started.goalId).catch(interruptFailed); };
                abort.signal.addEventListener('abort', interrupt, { once: true });
                if (abort.signal.aborted)
                    interrupt();
                try {
                    result = withGoalInputs(await Promise.race([controller.waitGoal(started.goalId), failed]));
                }
                finally {
                    abort.signal.removeEventListener('abort', interrupt);
                }
                break;
            }
            case 'setup edit': {
                const { editStartupSettings } = await import('../ui/startup-settings.js');
                await editStartupSettings(startup, abort.signal);
                return 0;
            }
            case 'setup inspect':
                result = await startup.inspect();
                break;
            case 'setup check-runtime':
                result = await startup.checkSavedRuntime(abort.signal);
                break;
            case 'setup clear':
            case 'setup save': {
                const edit = await startup.prepareEdit();
                const value = command === 'setup clear' ? { version: 1 }
                    : await (await import('../app/owner-json.js')).readOwnerJson(required(options, 'file'),
                        controller.listProjects().map(project => project.sourceRoot), 'Startup setup', 128 * 1024);
                result = await edit.save(value, checkCommand);
                break;
            }
            case 'models roles':
            case 'models role-set':
            case 'models role-reset': {
                const [{ ApplicationModels }, { applicationModelRoles }] = await Promise.all([import('../app/models.js'), import('../app/model-roles.js')]);
                const models = new ApplicationModels(controller);
                if (command !== 'models roles') {
                    const role = required(options, 'role') as import('../app/model-roles.js').ApplicationModelRole;
                    const thinking = options.get('thinking') as import('@earendil-works/pi-ai').ModelThinkingLevel | undefined;
                    await models.setRole(role, command === 'models role-reset'
                        ? null
                        : await models.choice(required(options, 'provider'), required(options, 'model'), thinking), checkCommand);
                }
                const preferences = models.rolePreferences();
                result = applicationModelRoles.map(role => ({ role, selection: preferences[role] ?? { kind: 'inherited-work-baseline' } }));
                break;
            }
            case 'auth status':
            case 'auth login':
            case 'auth logout':
            case 'models list':
            case 'models default':
            case 'models scope':
            case 'models configure': {
                const { ApplicationAccounts } = await import('../app/accounts.js');
                const accounts = ApplicationAccounts.open(controller);
                if (command === 'auth status')
                    result = await accounts.status();
                else if (command === 'auth logout')
                    result = await accounts.logout(required(options, 'provider'), abort.signal);
                else if (command === 'auth login') {
                    const { terminalAccountInteraction } = await import('./account-interaction.js');
                    const terminal = terminalAccountInteraction(abort.signal);
                    try {
                        result = await accounts.login(required(options, 'provider'), required(options, 'method') as 'api_key' | 'oauth', terminal.interaction);
                    }
                    finally {
                        terminal.close();
                    }
                }
                else if (command === 'models list') {
                    const { bridgeCatalogue, verification, ...listing } = await accounts.models(options.get('search'));
                    const status = {
                        listed: 'initialized; external Claude Code account not verified',
                        unavailable: 'restart/setup required; direct models remain usable',
                        inactive: 'restart/setup required; external Claude Code account route',
                    }[bridgeCatalogue];
                    result = { ...listing, routes: [{ provider: 'claude-bridge', status }], verification };
                }
                else if (command === 'models default')
                    result = await accounts.setDefault(required(options, 'provider'), required(options, 'model'), checkCommand);
                else if (command === 'models scope') {
                    let patterns: unknown;
                    try {
                        patterns = JSON.parse(required(options, 'patterns'));
                    }
                    catch {
                        throw new UsageError('--patterns requires a JSON array of model patterns');
                    }
                    if (!Array.isArray(patterns) || !patterns.every(pattern => typeof pattern === 'string'))
                        throw new UsageError('--patterns requires a JSON array of model patterns');
                    result = await accounts.setScope(patterns, checkCommand);
                }
                else {
                    const { readOwnerJson } = await import('../app/owner-json.js');
                    const candidate = await readOwnerJson(required(options, 'file'), controller.listProjects().map(project => project.sourceRoot),
                        'Model configuration', 128 * 1024);
                    if (!isRecord(candidate))
                        throw new UsageError('Model configuration requires a JSON object');
                    result = await accounts.configure(candidate, checkCommand);
                }
                break;
            }
            case 'settings inspect':
            case 'settings set':
            case 'settings approve-project': {
                const { ApplicationSettings } = await import('../app/settings.js');
                const settings = ApplicationSettings.open(controller);
                checkCommand();
                if (command === 'settings approve-project')
                    settings.approveProject(required(options, 'project'));
                if (command === 'settings set') {
                    let value: unknown;
                    try {
                        value = JSON.parse(required(options, 'value'));
                    }
                    catch {
                        throw new UsageError('Preference value must be JSON (quote a string value)');
                    }
                    result = {
                        savedScope: 'application', activeExecutionChanged: false,
                        settings: await settings.setPreference(required(options, 'key'), value, checkCommand)
                    };
                }
                else
                    result = settings.inspect(options.get('project'));
                break;
            }
            case 'repo track': {
                const { readContributionRepository } = await import('./contribution-profile.js');
                result = await controller.trackRepositoryResource({
                    repository: await readContributionRepository(required(options, 'repository-profile'),
                        controller.listProjects().map(project => project.sourceRoot)),
                    kind: required(options, 'kind') as 'issue' | 'pull-request', number: contributionNumber!
                },
                    abort.signal);
                break;
            }
            case 'repo parent':
                result = await controller.setResourceSummaryParent({
                    childId: required(options, 'resource'),
                    parentId: options.has('parent') ? required(options, 'parent') : null, expectedRevision: contributionRevision!
                },
                    abort.signal);
                break;
            case 'repo refresh': {
                const catalogue = resourceIds ? [] : controller.listTrackedResources().resources;
                const rows = await controller.refreshContributions({ ...resourceIds ? { resourceIds } : {}, signal: abort.signal });
                const attempted = new Set(rows.map(row => row.resourceId));
                result = [...rows, ...catalogue.filter(row => !attempted.has(row.resourceId)).map(row => ({
                    resourceId: row.resourceId,
                    state: 'deferred',
                    reason: row.state === 'UNAVAILABLE' ? row.reason :
                        'Outside this refresh round. Select this ID with repo refresh --resources to read it.'
                }))];
                break;
            }
            case 'repo resources':
                result = controller.listTrackedResources();
                break;
            case 'repo contributions':
                result = controller.inspectContributions({ resourceId: required(options, 'resource') });
                break;
            case 'repo summary':
                result = controller.prepareContributionSummary({
                    resourceId: required(options, 'resource'), ...contributionRevision !== undefined
                        ? { expectedRevision: contributionRevision }
                        : {}
                });
                break;
            case 'repo register-target': {
                const roots = controller.listProjects().map(project => project.sourceRoot);
                if (observedRegistration) {
                    const credential = await githubCredential(required(options, 'credential-profile'), roots, 'Repository credential profile'),
                        input = { owner: required(options, 'owner'), repository: required(options, 'repo'), signal: abort.signal };
                    const { observeNativeConfigurationTarget, observeGitHubConfigurationTarget } = await import('../platform/repository-identity.js');
                    const target = repositoryProvider === 'github'
                        ? await observeGitHubConfigurationTarget((await import('../platform/github.js')).openGitHubReadClient(credential), input)
                        : await observeNativeConfigurationTarget({
                            ...credential, provider: repositoryProvider as 'gitea' | 'gitlab',
                            apiBase: required(options, 'api-base')
                        },
                            input);
                    checkCommand();
                    result = {
                        ...controller.registerRepositoryConfigurationTarget({ target }), target,
                        scope: 'Observed identity registration only; no write permission or agent standing is established'
                    };
                }
                else {
                    const { readConfigurationTarget } = await import('./configuration-profile.js');
                    const target = await readConfigurationTarget(required(options, 'target-profile'), roots);
                    checkCommand();
                    result = controller.registerRepositoryConfigurationTarget({ target });
                }
                break;
            }
            case 'repo targets':
                result = controller.listRepositoryConfigurationTargets(pagination);
                break;
            case 'repo plans':
                result = controller.listRepositoryConfigurationPlans({
                    ...pagination,
                    ...(options.has('target') ? { targetId: required(options, 'target') } : {})
                });
                break;
            case 'repo preview': {
                const { readConfigurationProfile } = await import('./configuration-profile.js');
                const profile = await readConfigurationProfile(required(options, 'profile'), controller.listProjects().map(project => project.sourceRoot));
                result = await controller.previewRepositoryConfiguration({
                    targetId: currentRepositoryId(), profile,
                    ...(options.has('continuation-plan') ? { continuationPlanId: required(options, 'continuation-plan') } : {}),
                    ...(options.has('owned-creation-operation')
                        ? { ownedCreationOperationId: required(options, 'owned-creation-operation') }
                        : {}),
                    signal: abort.signal
                });
                break;
            }
            case 'repo apply':
                result = await controller.applyRepositoryConfiguration({
                    planId: required(options, 'plan'), signal: abort.signal,
                    ...applyRevision === undefined ? {} : { expectedRevision: applyRevision }
                });
                break;
            case 'repo reconcile':
                result = await controller.reconcileRepositoryConfiguration({ planId: required(options, 'plan'), signal: abort.signal });
                break;
            case 'repo audit':
                result = await controller.auditRepositoryConfiguration({ planId: required(options, 'plan'), signal: abort.signal });
                break;
            case 'repo guide':
                result = await controller.guideRepositoryConfiguration({
                    targetId: currentRepositoryId(), branch: required(options, 'branch'),
                    signal: abort.signal
                });
                break;
            case 'repo plan':
                result = controller.inspectRepositoryConfiguration(required(options, 'plan'));
                break;
            case 'repo inspect': {
                const credential = await githubCredential(required(options, 'credential-profile'),
                    controller.listProjects().map(project => project.sourceRoot), 'Repository credential profile');
                const { inspectRepository } = await import('../platform/repository-observation.js');
                result = await inspectRepository(inspection!, credential.token, abort.signal);
                break;
            }
            case 'publication register-target': {
                const { readPublicationTarget } = await import('./publication-profile.js');
                const target = await readPublicationTarget(required(options, 'target-profile'), controller.listProjects().map(project => project.sourceRoot));
                checkCommand();
                result = controller.registerPublicationTarget(target);
                break;
            }
            case 'publication delegate': {
                const { readPublicationGrant } = await import('./publication-profile.js');
                const grant = {
                    workId: required(options, 'work'), targetId: required(options, 'target'), operationLimit: effectLimit!,
                    ...await readPublicationGrant(required(options, 'grant-profile'), controller.listProjects().map(project => project.sourceRoot)),
                    ...(effectScope ? { scope: effectScope } : {}),
                };
                checkCommand();
                result = controller.delegatePublication(grant);
                break;
            }
            case 'publication prepare': {
                const { readPublicationAction } = await import('./publication-profile.js');
                const targetId = required(options, 'target'), action = await readPublicationAction(required(options, 'payload-file'));
                checkCommand();
                result = await controller.prepareOwnerPublication({
                    targetId, action,
                    ...(options.has('work') ? { workId: required(options, 'work') } : {}),
                    ...(options.has('operation') ? { operationId: required(options, 'operation') } : {}), signal: abort.signal
                });
                break;
            }
            case 'publication dispatch':
                result = await controller.dispatchPublication({ operationId: required(options, 'operation'), signal: abort.signal });
                break;
            case 'publication prepare-contribution-summary':
                result = await controller.prepareContributionSummaryPublication({
                    resourceId: required(options, 'resource'),
                    revisionId: required(options, 'revision-id'), targetId: required(options, 'target'),
                    ...(options.has('operation') ? { operationId: required(options, 'operation') } : {}), signal: abort.signal
                });
                break;
            case 'publication reconcile':
                result = await controller.reconcilePublication({ operationId: required(options, 'operation'), signal: abort.signal });
                break;
            case 'publication list':
                result = controller.listPublications(pagination);
                break;
            case 'publication inspect': {
                const retained = controller.inspectRetainedPublication(required(options, 'operation'));
                if (!retained.view)
                    throw Error('Retained publication ' + retained.entry.operationId + ' unavailable; original records were kept and no recovery performed');
                result = retained.view;
                break;
            }
            case 'effect register-target': {
                const { readTargetProfile } = await import('./target-profile.js');
                const target = await readTargetProfile(required(options, 'target-profile'), controller.listProjects().map(project => project.sourceRoot));
                if ('kind' in target) {
                    required(options, 'credential-profile');
                    const { kind: _kind, ...hosted } = target;
                    result = await controller.registerHostedIntegrationTarget(hosted, { signal: abort.signal });
                }
                else {
                    result = await controller.registerLocalTarget(target, { signal: abort.signal });
                }
                break;
            }
            case 'effect delegate-integration':
                result = controller.delegateIntegration({
                    workId: required(options, 'work'), targetId: required(options, 'target'), mode: effectMode,
                    operationLimit: effectLimit!, ...(effectScope ? { scope: effectScope } : {})
                });
                break;
            case 'effect targets':
                result = controller.listIntegrationTargets(pagination);
                break;
            case 'effect target-inspect':
                result = controller.inspectIntegrationTarget(required(options, 'target'));
                break;
            case 'merge register-target':
                result = await controller.registerMergeTarget(mergeRegistrationRequest!, abort.signal, freshMergeRegistration);
                break;
            case 'merge list':
                result = controller.listMerges(pagination);
                break;
            case 'merge targets':
                result = controller.listMergeTargets(pagination);
                break;
            case 'merge target-inspect':
                result = controller.inspectMergeTarget(required(options, 'target'));
                break;
            case 'merge inspect': {
                const retained = controller.inspectRetainedMerge(required(options, 'operation'));
                if (retained.state !== 'RETAINED')
                    throw Error('Original merge ' + retained.operationId + ' unavailable; records retained without repair');
                result = retained.view;
                break;
            }
            case 'effect list':
                result = controller.listIntegrations(pagination);
                break;
            case 'effect inspect': {
                const retained = controller.inspectRetainedIntegration(required(options, 'operation'));
                if (!retained.view)
                    throw Error('Retained integration ' + retained.entry.operationId + ' unavailable; original records were kept and no recovery performed');
                result = retained.view;
                break;
            }
            case 'effect dispatch':
                result = await controller.dispatchIntegration({ operationId: required(options, 'operation'), signal: abort.signal });
                break;
            case 'effect reconcile':
                result = await controller.reconcileEffect({ operationId: required(options, 'operation'), signal: abort.signal });
                break;
            case 'effect prepare-integration': {
                const operation = await retainedChangeOperation(required(options, 'work'));
                result = await controller.prepareIntegration({
                    ...operation, targetId: required(options, 'target'), signal: abort.signal,
                    ...(options.has('operation') ? { operationId: required(options, 'operation') } : {}),
                });
                break;
            }
            case 'conversation create':
                result = controller.createConversation({ projectId: options.get('project') ?? null });
                break;
            case 'conversation list':
                result = controller.listConversations();
                break;
            case 'conversation inspect':
                result = {
                    ...controller.inspectConversation(required(options, 'conversation')),
                    inputCapacity: controller.inspectConversationInputCapacity(required(options, 'conversation'))
                };
                break;
            case 'conversation inputs':
                result = controller.inspectConversationInputs(required(options, 'conversation')).map(input => ({
                    inputId: input.inputId, state: input.state, text: input.text, workId: input.workId, replyWorkId: input.replyWorkId, runId: input.runId,
                    goalId: input.unfinishedGoalId, failure: input.failure, explanation: input.explanation, blockingWorkIds: input.blockingWorkIds
                }));
                break;
            case 'conversation parent':
                result = controller.setConversationParent({
                    childId: required(options, 'conversation'), parentId: options.get('parent') ?? null,
                    expectedRevision: relationRevision!
                });
                break;
            case 'conversation project':
                result = await controller.changeConversationProject({
                    conversationId: required(options, 'conversation'),
                    projectId: required(options, 'project'), expectedGeneration: scopeGeneration!
                });
                break;
            case 'conversation archive':
                result = await controller.archiveConversation({ conversationId: required(options, 'conversation'), expectedGeneration: lifecycleGeneration! });
                break;
            case 'conversation restore':
                result = await controller.restoreConversation({ conversationId: required(options, 'conversation'), expectedGeneration: lifecycleGeneration! });
                break;
            case 'conversation reclaim':
                result = await controller.reclaimConversationResource({
                    conversationId: required(options, 'conversation'),
                    expectedGeneration: lifecycleGeneration!
                });
                break;
            case 'conversation delete':
                result = await controller.deleteConversation({ conversationId: required(options, 'conversation'), expectedGeneration: lifecycleGeneration! });
                break;
            case 'conversation ui': {
                const { selectControllerModel } = await import('./selected-model.js');
                const { ApplicationModels } = await import('../app/models.js');
                checkCommand();
                const models = new ApplicationModels(controller);
                models.install({ resumeAuthorized: false });
                const model = options.has('model-profile')
                    ? await selectControllerModel(required(options, 'model-profile'), controller, runtimeEnvironment, abort.signal)
                    : undefined;
                const { startConversationUI } = await import('../ui/index.js');
                checkCommand();
                const retained = !options.has('conversation') && !options.has('project') && !model ? controller.inspectConversationEntry() : undefined;
                const conversationId = options.has('conversation')
                    ? controller.inspectConversation(required(options, 'conversation')).conversationId
                    : retained?.conversationId ?? (model
                        ? controller.createConversation({ projectId: options.get('project') ?? null })
                        : await models.newConversation({ projectId: options.get('project') ?? null }, checkCommand)).conversationId;
                const choice = controller.getConversationModelChoice(conversationId);
                if (model && (choice.kind === 'managed' || choice.kind === 'legacy-external' && !matchesExternalModel(choice, model)))
                    throw new UsageError('Existing conversation model differs from --model-profile; omit the profile to inspect or supply its matching external profile');
                let resetRequest: {
                    handoff: import('../ui/reset-commands.js').ResetHandoff;
                    locale: import('../ui/i18n.js').UiLocale;
                    conversation: string;
                    continuation: readonly string[];
                } | undefined;
                await startConversationUI({
                    initialDirectory, operatorClaude, restartArguments, onReset: (handoff, locale, conversation) => {
                        resetRequest = { handoff, locale, conversation, continuation: startup.continuationArguments(restartArguments) };
                    }, controller, ...(model ? { model } : {}), models, conversationId, signal: abort.signal,
                    ...(options.has('credential-profile') ? { onStart: () => controller.startContributionRefresh() } : {}),
                    ...(options.has('command-key') ? { commandKey: options.get('command-key') as CommandKey } : {}),
                    ...(retained ? { restoreView: true } : {}),
                    ...(runtimeRouteVanished ? { runtimeRouteVanished: true } : {}),
                    retention: { completedLimit: completedViewLimit, idleGraceMs: viewIdleGraceMs },
                });
                if (resetRequest) {
                    await controller.close();
                    const { handoff, locale, conversation, continuation } = resetRequest;
                    const reset = await import('./reset.js');
                    return await reset.interactiveMaintenance(installationHome, handoff, locale, { conversation, continuation });
                }
                return 0;
            }
            case 'change activate':
                result = controller.activateChangeOwner({
                    workId: required(options, 'work'), expectedEpoch: epoch!, ...(options.has('resume-cancelled')
                        ? { resumeCancelled: options.get('resume-cancelled') === 'true' }
                        : {})
                });
                break;
            case 'change list':
                result = controller.listChanges({
                    ...(options.has('project') ? { projectId: required(options, 'project') } : {}),
                    ...pagination,
                });
                break;
            case 'change inspect':
                result = options.has('rules')
                    ? controller.inspectChangeCriteriaRefresh(required(options, 'work'))
                    : await controller.inspectChange(required(options, 'work'));
                break;
            case 'change allowance':
                result = controller.inspectChangeDevelopmentAllowance(required(options, 'work'));
                break;
            case 'change configure-allowance':
                result = controller.configureChangeDevelopmentAllowance({
                    workId: required(options, 'work'),
                    expectedFingerprint: required(options, 'fingerprint'), reason: required(options, 'reason'),
                    policy: { ...developmentPolicy!, conditionalRepairs: developmentPolicy!.conditionalRepairs as 0 | 1 }
                });
                break;
            case 'change refresh-criteria':
                result = await controller.refreshChangeCriteria({
                    workId: required(options, 'work'), reason: required(options, 'reason'),
                    ...(options.has('fingerprint') ? { expectedFingerprint: required(options, 'fingerprint') } : {}),
                    ...epoch !== undefined ? { expectedEpoch: epoch } : {}
                }, checkCommand);
                break;
            case 'change extend-resolution':
                result = await controller.extendResolutionAllowance({
                    workId: required(options, 'work'), additional: additional!,
                    reason: required(options, 'reason')
                });
                break;
            case 'change prepare': {
                const directory = controller.changeCaptureDirectory({ projectId: required(options, 'project') });
                const baseline = options.get('model-source') === 'application' ? await newApplicationBaseline(required(options, 'project')) : undefined;
                result = {
                    ...await controller.beginChange({
                        projectId: required(options, 'project'), request: required(options, 'message'), signal: abort.signal,
                        ...(baseline ? { applicationModelBaseline: baseline } : {}),
                        ...(resolutionLimit === undefined ? {} : { resolutionLimit }), ...(executionLimit === undefined ? {} : { executionLimit }),
                    }, directory), modelSource: baseline ? 'application' : 'explicit-profile-required'
                };
                break;
            }
            case 'change replan': {
                result = await controller.planChange({ ...await retainedChangeOperation(required(options, 'work')), signal: abort.signal });
                break;
            }
            case 'change start':
            case 'change run':
            case 'change resume': {
                let operation: import('../controller/change-types.js').ChangeOperation;
                const directory = controller.changeCaptureDirectory(command === 'change start'
                    ? { projectId: required(options, 'project') } : { workId: required(options, 'work') });
                if (command === 'change start') {
                    const baseline = options.has('model-profile') ? undefined : await newApplicationBaseline(required(options, 'project'));
                    // Preserve explicit profile admission before creating work on that legacy route.
                    const { selectControllerModel } = await import('./selected-model.js');
                    const model = options.has('model-profile')
                        ? await selectControllerModel(required(options, 'model-profile'), controller, runtimeEnvironment)
                        : undefined;
                    const work = await controller.beginChange({
                        projectId: required(options, 'project'), request: required(options, 'message'), signal: abort.signal,
                        ...(baseline ? { applicationModelBaseline: baseline } : {}),
                        ...(resolutionLimit === undefined ? {} : { resolutionLimit }), ...(executionLimit === undefined ? {} : { executionLimit }),
                    }, directory);
                    if (!work.baseVersion) {
                        result = work;
                        break;
                    }
                    operation = model ? { workId: work.workId, model } : (await appModels()).workOperation(work.workId);
                }
                else
                    operation = await retainedChangeOperation(required(options, 'work'));
                result = await controller.driveChange({ ...operation, signal: abort.signal, ...(maximumSteps === undefined ? {} : { maximumSteps }) }, directory);
                break;
            }
            case 'project register':
                result = await controller.registerProject({ id: required(options, 'id'), sourceRoot: required(options, 'root') }, checkCommand);
                break;
            case 'project list':
                result = await controller.listProjects();
                break;
            case 'work inspect':
                result = await controller.inspectWork(required(options, 'work'));
                break;
            case 'work extend':
                result = await controller.extendExecutionAllowance({
                    workId: required(options, 'work'), additional: additional!,
                    reason: required(options, 'reason')
                });
                break;
            case 'work cancel':
                result = await controller.cancelWork({ workId: required(options, 'work'), ...(epoch === undefined ? {} : { expectedEpoch: epoch }) });
                break;
            case 'local protection':
            case 'local protect': {
                const projectId = required(options, 'project');
                if (!controller.listProjects().some(project => project.id === projectId))
                    throw new ControllerError('MISSING_PROJECT', 'Unknown registered project',
                        'Register the explicit project ID before configuring protection');
                if (command === 'local protection')
                    result = controller.inspectProjectProtection(projectId);
                else {
                    const { readProtectionProfile } = await import('./protection-profile.js');
                    result = await controller.setProjectProtection({
                        projectId, expectedRevision: protectionRevision!,
                        ...await readProtectionProfile(required(options, 'policy-profile'), controller.listProjects().map(project => project.sourceRoot))
                    }, abort.signal);
                }
                break;
            }
            case 'local inspect': {
                const project = controller.listProjects().find(value => value.id === required(options, 'project'));
                if (!project)
                    throw new ControllerError('MISSING_PROJECT', 'Unknown registered project', 'Register the explicit project ID before inspecting its rules');
                const { inspectLocalConfiguration } = await import('../controller/local-inspection.js');
                const protection = controller.inspectProjectProtection(project.id);
                const { inspectRuntimeConfiguration } = await import('../app/startup.js');
                const runtimeConfiguration = await inspectRuntimeConfiguration(controller.applicationHome(),
                    controller.listProjects().map(p => p.sourceRoot), invocationRuntime);
                result = await inspectLocalConfiguration({ project, protection, runtimeConfiguration });
                break;
            }
            case 'local git': {
                const projects = controller.listProjects(), project = projects.find(value => value.id === required(options, 'project'));
                if (!project)
                    throw new ControllerError('MISSING_PROJECT', 'Unknown registered project',
                        'Register the explicit project ID before inspecting its Git changes');
                const { inspectLocalGit } = await import('../controller/local-git.js');
                result = await inspectLocalGit({
                    project, projectRoots: projects.map(p => p.sourceRoot), installationHome,
                    gitBinary: required(options, 'git-binary'), signal: abort.signal
                });
                break;
            }
            case 'local conventions':
            case 'local configure':
            case 'local prepare': {
                const { ApplicationLocalConventions } = await import('../app/local-conventions.js'),
                    conventions = new ApplicationLocalConventions(controller),
                    projectId = required(options, 'project');
                if (command === 'local conventions')
                    result = conventions.inspect(projectId);
                else if (command === 'local configure') {
                    const { readOwnerJson } = await import('../app/owner-json.js');
                    const value = await readOwnerJson(required(options, 'profile'), controller.listProjects().map(p => p.sourceRoot),
                        'Local convention profile', 32 * 1024);
                    checkCommand();
                    result = conventions.set(projectId, localRevision!, value);
                }
                else {
                    const { prepareLocalChange } = await import('../controller/local-preparation.js');
                    result = await prepareLocalChange({
                        conventions, projectId, messageFile: required(options, 'message-file'),
                        gitBinary: required(options, 'git-binary'), projectRoots: controller.listProjects().map(p => p.sourceRoot), installationHome,
                        signal: abort.signal
                    });
                }
                break;
            }
            case 'local candidates': {
                const { listLocalCandidates } = await import('../controller/local-candidate.js');
                result = listLocalCandidates(controller, required(options, 'project'), pagination);
                break;
            }
            case 'local candidate-check': {
                const projectId = required(options, 'project'), candidateId = required(options, 'candidate');
                const check = await controller.inspectLocalCandidateCheck({ projectId, candidateId, signal: abort.signal });
                result = { projectId, candidateId, ...check };
                break;
            }
            case 'local candidate':
                result = await controller.localCommitCandidate({
                    projectId: required(options, 'project'), workId: required(options, 'work'),
                    gitBinary: required(options, 'git-binary'), messageFile: required(options, 'message-file'), signal: abort.signal
                });
                break;
            case 'local audit':
                result = await controller.auditLocalCommit({
                    projectId: required(options, 'project'), candidateId: required(options, 'candidate'),
                    commitRef: required(options, 'commit'), gitBinary: required(options, 'git-binary'), signal: abort.signal
                });
                break;
            case 'local evidence':
                result = await controller.inspectLocalCheckEvidence({
                    projectId: required(options, 'project'), workId: required(options, 'work'),
                    gitBinary: required(options, 'git-binary'), signal: abort.signal
                });
                break;
            case 'local check':
                result = await controller.runLocalCheck({
                    projectId: required(options, 'project'), command: required(options, 'command'), signal: abort.signal,
                    ...(cwd ? { cwd: cwd as 'work' | 'scratch' } : {}),
                    ...(options.has('checkpoint') ? { continuationCheckpoint: required(options, 'checkpoint') } : {}),
                });
                break;
            case 'conversation start': {
                const projectId = required(options, 'project');
                const checkpoint = options.has('checkpoint') ? required(options, 'checkpoint') : undefined;
                let operand: Pick<import('../controller/types.js').ConversationOptions, 'model' | 'applicationModel' | 'applicationModelBaseline' | 'sessionPreferences'>;
                if (checkpoint) {
                    controller.assertInvestigationCheckpoint(checkpoint, projectId);
                    const { workId, signal, ...retained } = await retainedChangeOperation(checkpoint);
                    operand = retained;
                }
                else if (options.has('model-profile')) {
                    const { selectControllerModel } = await import('./selected-model.js');
                    operand = { model: await selectControllerModel(required(options, 'model-profile'), controller, runtimeEnvironment) };
                }
                else
                    operand = { applicationModelBaseline: await newApplicationBaseline(projectId) };
                result = await controller.startConversation({
                    projectId, message: required(options, 'message'), ...operand, signal: abort.signal,
                    ...(checkpoint ? { continuationCheckpoint: checkpoint } : {}),
                } as import('../controller/types.js').ConversationOptions);
                break;
            }
            case 'work resume': {
                const workId = required(options, 'work');
                const baseline = controller.getWorkApplicationModelBaseline(workId);
                if (baseline) {
                    const { workId: subject, signal, ...operand } = await retainedChangeOperation(workId);
                    result = await controller.resumeWork({
                        workId, signal: abort.signal, ...operand,
                        ...(options.has('command') ? { command: required(options, 'command') } : {}),
                        ...(options.has('message') ? { message: required(options, 'message') } : {})
                    });
                    break;
                }
                const { selectControllerModel } = await import('./selected-model.js');
                const model = options.has('model-profile')
                    ? await selectControllerModel(required(options, 'model-profile'), controller, runtimeEnvironment)
                    : undefined;
                result = await controller.resumeWork({
                    workId: required(options, 'work'), signal: abort.signal,
                    ...(options.has('command') ? { command: required(options, 'command') } : {}),
                    ...(options.has('message') ? { message: required(options, 'message') } : {}), ...(model ? { model } : {}),
                });
                break;
            }
            default: throw new UsageError('Unavailable command');
        }
        if (startupDiagnostic && command.startsWith('models ') && result && typeof result === 'object')
            result = { ...result, startupDiagnostic };
        console.log(JSON.stringify(changeCommandResult(command, result, options.has('details'), installationHome), null, 2));
        return commandExitCode(command, result, { aborted: abort.signal.aborted, repositoryProvider, resourceIds });
    }
    finally {
        try {
            await controller.close();
        }
        finally {
            process.removeListener('SIGINT', onSignal);
            process.removeListener('SIGTERM', onSignal);
            process.removeListener('SIGHUP', onSignal);
        }
    }
}
try {
    process.exitCode = await main(process.argv.slice(2));
}
catch (error) {
    const failure = error as Error & {
        code?: string;
        recovery?: string;
        workId?: string;
        runId?: string;
    };
    console.error(JSON.stringify({
        error: failure.code ?? (error instanceof UsageError ? 'USAGE' : 'UNAVAILABLE'),
        message: failure.message, ...(failure.recovery ? { recovery: failure.recovery } : {}),
        ...(failure.workId ? { workId: failure.workId } : {}), ...(failure.runId ? { runId: failure.runId } : {}),
        ...(error instanceof LocalCandidateStale ? { correspondence: error.correspondence } : {}),
    }));
    process.exitCode = 2;
}
