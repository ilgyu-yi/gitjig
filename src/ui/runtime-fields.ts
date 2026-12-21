import { stat } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { translator, type UiLocale } from './i18n.js';
import type { RuntimeProfile } from '../controller/types.js';
import type { ApplicationStartup, StartupConfiguration } from '../app/startup.js';
import { runtimePrerequisites, runtimeImageBuildHelp } from './runtime-setup-help.js';
import { quoteIdentity } from './inspection-text.js';
import { plainTerminalText } from './chrome.js';
import { showExactInspection, showExactReview, showReviewAction, type ReviewPageHost } from './exact-review.js';
import type { HostCommandContext } from './host-commands.js';
import { startupSaveNotice } from './startup-guidance.js';
import { isObservationCancellation } from '../execution/native-observation.js';
import { dockerDefaultRouteInheritsEndpoint } from '../execution/docker-environment.js';
interface Host extends UiChoiceHost, ReviewPageHost {
    locale?: UiLocale;
    fieldsOnly?: boolean;
    focus?: HostCommandContext['runtimeSetupFocus'];
    input(title: string, value: string, description?: string): Promise<string | undefined>;
    runPreparation?<T>(title: string, task: (signal: AbortSignal, output: (text: string) => void) => Promise<T>,
        presentation?: { running: string; cancelling: string; cancelHint: string }): Promise<T>;
    guard(): void;
    notice(text: string, wrap?: boolean): void;
}
type PreparedRuntimeEdit = Awaited<ReturnType<ApplicationStartup['prepareRuntimeEdit']>>;
type RuntimeFieldEdit = Omit<PreparedRuntimeEdit, 'save'> & {
    activeRuntime?: RuntimeProfile | undefined;
    savedRuntime?: RuntimeProfile | undefined;
    draftSource?: 'current' | 'saved' | undefined;
} & (
        | { stageForReview?: never; save: PreparedRuntimeEdit['save'] }
        | { stageForReview: true; save(runtime: RuntimeProfile, guard?: () => unknown, reviewed?: StartupConfiguration): Promise<void> }
    );
type CheckedRoute = Awaited<ReturnType<RuntimeFieldEdit['checkRuntimeInputs']>>;
type BuildRoute = Awaited<ReturnType<RuntimeFieldEdit['runtimeRouteInputs']>>;
type RuntimeCheck =
    | { kind: 'passed'; route: CheckedRoute; verify: () => Promise<void> }
    | { kind: 'stale'; route: CheckedRoute }
    | { kind: 'prerequisite'; reason: string }
    | { kind: 'failed' | 'context' | 'image' | 'cancelled'; route: CheckedRoute; reason: string };
const checkDiagnostic = (error: unknown) => plainTerminalText(error instanceof Error ? error.message : String(error)).slice(0, 4096);
/** Preparation is explicit; the original startup validator/storage owns Save. */
export async function editRuntimeFields(host: Host, edit: RuntimeFieldEdit) {
    const locale = host.locale ?? 'en';
    const t = translator(locale);
    const stageForReview = edit.stageForReview === true;
    const appliesRuntime = !stageForReview && edit.appliesRuntime !== false;
    const saveAction = stageForReview ? 'Keep runtime changes for combined review' : appliesRuntime ? 'Save and apply runtime' : 'Save runtime for next launch';
    const draftSource = edit.draftSource && t(edit.draftSource === 'current' ? 'runtime.currentDraft' : 'runtime.savedDraft');
    const replacesSaved = edit.draftSource === 'current' && edit.savedRuntime;
    const seeded = !!(edit.runtime || edit.activeRuntime || edit.savedRuntime);
    const actionCopy = {
        'Automatic runtime setup': 'runtime.auto',
        'Inspect runtime details': 'runtime.inspectDetails',
        'Interactive runtime installer': 'runtime.install',
        'Suggest local Docker paths': 'runtime.suggest',
        'Edit runtime fields': 'runtime.edit',
        'Choose Docker context': 'runtime.context',
        'Choose existing runtime image': 'runtime.image',
        'Prepare an execution image': 'runtime.build',
        'Extra image packages': 'runtime.packages',
        'Check runtime connection and image': 'runtime.check',
        'Inspect last runtime check': 'runtime.inspectCheck',
        'Check connection and image first': 'runtime.checkBeforeSave',
        'Review and save runtime': stageForReview ? 'runtime.reviewStage' : 'runtime.review',
        'Runtime setup help': 'runtime.help',
        'Inspect current runtime': 'runtime.inspectActive',
        'Inspect saved runtime': 'runtime.inspectSaved',
        'Cancel': 'runtime.cancel',
        'Use these paths': 'runtime.usePaths',
        'Back without changes': 'runtime.backChanges',
        'Back without building': 'runtime.backBuild',
        'Build execution image': 'runtime.buildConfirm',
        'Back': 'runtime.back',
        'Check connection and image': 'runtime.checkConfirm',
        'Discover with this route': 'runtime.discoverConfirm',
        'Save and apply runtime': 'runtime.save',
        'Save runtime for next launch': 'runtime.saveNextLaunch',
        'Keep runtime changes for combined review': 'runtime.keepStage',
        'Back without saving': 'runtime.backSave',
        'Back to runtime setup': 'runtime.backSetup',
        'More runtime options': 'runtime.more',
        'Back to recommended setup': 'runtime.backRecommended',
    } as const;
    let autoRecommended = false;
    const chooseActions = async (title: string, values: string[]) => {
        // Legacy action values remain exact; only authored labels are localized.
        const items = values.map(value => ({
            value,
            label: value === 'Automatic runtime setup' && autoRecommended ? t('runtime.autoRecommended') :
                Object.hasOwn(actionCopy, value) ? t(actionCopy[value as keyof typeof actionCopy]) : value,
        }));
        autoRecommended = false;
        return chooseUiItem(host, title, items);
    };
    const guard = () => {
        host.guard();
        edit.assertCurrent();
    };
    const reviewAction = (title: string, value: unknown) => {
        guard();
        return showExactReview(host, title, value, guard, t('review.only'), locale);
    };
    const explain = async (title: string, text: string) => {
        guard();
        await host.show(title, text);
        guard();
    };
    const fields = [
        ['dockerBinary', t('runtime.dockerField'), t('runtime.dockerExecutableName')],
        ['dockerContext', t('runtime.contextField'), undefined],
        ['image', t('runtime.imageField'), undefined],
        ['dockerConfigDirectory', t('runtime.configField'), t('runtime.dockerConfigurationName')],
    ] as const;
    const descriptions: Record<typeof fields[number][0], string> = {
        dockerBinary: t('runtime.describeDockerBinary'),
        dockerContext: t('runtime.describeDockerContext'),
        image: t('runtime.describeImage'),
        dockerConfigDirectory: t('runtime.describeDockerConfig'),
    };
    let staged = Object.fromEntries(fields.map(([key]) => [key, edit.runtime?.[key] ?? ''])) as Record<typeof fields[number][0], string>;
    let suggestedDefaults = false;
    let moreOptions = false;
    let lastCheck: RuntimeCheck | undefined;
    const forgetCheckForDifferentRoute = (route: Partial<CheckedRoute> | undefined) => {
        const checked = lastCheck;
        if (checked && 'route' in checked && fields.some(([key]) => checked.route[key] !== route?.[key]))
            lastCheck = undefined;
    };
    const checkStatus = (outcome?: RuntimeCheck) => t(outcome ? ({
        passed: 'runtime.checkFound', prerequisite: 'runtime.checkNotStartedStatus',
        stale: 'runtime.checkStale', failed: 'runtime.checkFailed', context: 'runtime.checkContextFailed',
        image: 'runtime.checkImageFailed', cancelled: 'runtime.checkCancelled',
    } as const)[outcome.kind] : 'runtime.noCheckResult');
    const refreshCheck = async () => {
        const checked = lastCheck;
        if (checked?.kind !== 'passed') return true;
        try {
            await checked.verify();
            return true;
        } catch {
            guard();
            lastCheck = { kind: 'stale', route: checked.route };
            return false;
        }
    };
    const stage = (next: typeof staged) => {
        if (next.dockerBinary !== staged.dockerBinary || next.dockerConfigDirectory !== staged.dockerConfigDirectory)
            suggestedDefaults = false;
        if (fields.some(([key]) => next[key] !== staged[key])) {
            staged = next;
            lastCheck = undefined;
        }
    };
    let extraPackages = '';
    let nextAction = host.focus === 'context' ? 'Choose Docker context' : host.focus === 'image' ? 'Choose existing runtime image' : undefined;
    let suggested = false, pendingAction: string | undefined;
    let cancelledDiscovery = false;
    let pendingBuildRoute: BuildRoute | undefined;
    if (!seeded && !host.fieldsOnly && !host.focus) {
        guard();
        const found = await edit.suggestPaths(guard);
        guard();
        suggested = true;
        if (found.dockerBinary) staged.dockerBinary = found.dockerBinary;
        if (found.dockerConfigDirectory) staged.dockerConfigDirectory = found.dockerConfigDirectory;
        suggestedDefaults = !!found.dockerBinary || !!found.dockerConfigDirectory;
    }
    const openRecovery = async (title: string, detail: string) => {
        guard();
        const opened = await showReviewAction(host, title, detail, t('runtime.openRecovery'));
        guard();
        return opened;
    };
    const recover = async (title: string, error: unknown, alternatives: string[], note = t('runtime.install.recoveryNote'), buildRoute?: BuildRoute) => {
        guard();
        const detail = `${error instanceof Error ? error.message : String(error)}\n\n${note}`;
        if ((error as {
            code?: string;
        })?.code === 'RUNTIME_PREPARATION_CANCELLED') {
            await explain(title, detail);
            return;
        }
        if (!await openRecovery(title, detail))
            return;
        const hasRoute = !!staged.dockerBinary && !!staged.dockerConfigDirectory && !!staged.dockerContext;
        const candidates = [...(!host.fieldsOnly && (!staged.dockerBinary || !staged.dockerConfigDirectory)
            ? ['Suggest local Docker paths']
            : []),
        ...alternatives]
            .filter((action, index, all) => all.indexOf(action) === index)
            .filter(action => action !== 'Prepare an execution image' || hasRoute || buildRoute)
            .filter(action => action !== 'Check runtime connection and image' || hasRoute && !!staged.image);
        const selected = await chooseActions(t('runtime.recovery'), ['Back to runtime setup', ...candidates]);
        guard();
        if (selected && selected !== 'Back to runtime setup') {
            if (!candidates.includes(selected))
                throw Error('Unknown runtime recovery action');
            if (selected === 'Prepare an execution image')
                pendingBuildRoute = buildRoute;
            pendingAction = selected;
        }
    };
    /** Read-only candidate discovery on an already resolved route, with progress and cancellation. Undefined means cancelled. */
    const runDiscovery = async (kind: 'contexts' | 'images', route: Awaited<ReturnType<typeof edit.discoveryRouteInputs>>) => {
        const discover = async (signal?: AbortSignal) => {
            try {
                const observation = await edit.discover(kind, route, guard, { reviewed: true, ...(signal ? { signal } : {}) });
                signal?.throwIfAborted();
                return observation;
            } catch (error) {
                if (!isObservationCancellation(error, signal)) throw error;
            }
        };
        const title = kind === 'contexts' ? t('runtime.discoveryContextsProgress') :
            t('runtime.discoveryImagesProgress', { context: quoteIdentity(route.dockerContext!, 160) });
        return host.runPreparation ? host.runPreparation(title, discover, {
            running: t('runtime.discoveryRunning'), cancelling: t('runtime.discoveryCancelling'), cancelHint: t('runtime.discoveryCancelHint'),
        }) : discover();
    };
    /** Metadata check on a resolved route; records the outcome and opens recovery on failure. */
    const performCheck = async (input: CheckedRoute) => {
        try {
            let verify: (() => Promise<void>) | undefined;
            await host.runPreparation!(t('runtime.checkProgress'),
                (signal, output) => edit.checkRuntime(input, guard, signal, output, check => { verify = check; }));
            guard();
            if (!verify) throw Error(t('runtime.checkStale'));
            lastCheck = { kind: 'passed', route: input, verify };
            return true;
        }
        catch (error) {
            const code = (error as { code?: string })?.code;
            if (code === 'RUNTIME_PREPARATION_CLEANUP_UNKNOWN')
                throw error;
            guard();
            const kind = code === 'RUNTIME_PREPARATION_CANCELLED' ? 'cancelled' :
                code === 'RUNTIME_ROUTE_METADATA_UNAVAILABLE' ? 'context' :
                    code === 'RUNTIME_DOCKER_IMAGE_UNAVAILABLE' ? 'image' : 'failed';
            lastCheck = { kind, route: input, reason: checkDiagnostic(error) };
            if (code === 'RUNTIME_DOCKER_SERVER_UNAVAILABLE') {
                nextAction = 'Choose Docker context';
                await recover(t('runtime.checkConnectionFailed', { context: quoteIdentity(input.dockerContext, 160) }), error,
                    ['Choose Docker context', 'Check runtime connection and image', 'Edit runtime fields', 'Interactive runtime installer'],
                    t('runtime.install.buildConnectionRecovery'));
            } else if (kind === 'context') {
                nextAction = 'Choose Docker context';
                await recover(t('runtime.checkContextUnavailable'), error, ['Choose Docker context', 'Edit runtime fields'],
                    t('runtime.install.contextRecovery'));
            } else if (kind === 'image') {
                nextAction = 'Choose existing runtime image';
                await recover(t('runtime.checkImageUnavailable', { context: quoteIdentity(input.dockerContext, 160) }), error,
                    ['Choose existing runtime image', 'Check runtime connection and image', 'Edit runtime fields'],
                    t('runtime.checkImageRecovery', { image: quoteIdentity(input.image, 180) }));
            } else {
                if (kind === 'failed') nextAction = 'Edit runtime fields';
                await recover(t('runtime.checkStopped'), error,
                    ['Check runtime connection and image', 'Edit runtime fields', 'Choose Docker context', 'Choose existing runtime image',
                        'Interactive runtime installer']);
            }
            return false;
        }
    };
    /** Unambiguous context only: the staged one, the configured current one, gitjig's Colima profile, or a sole named candidate. */
    const unambiguousContext = async (all: readonly string[], draft: typeof staged) => {
        // Preparation refuses a default context that inherits endpoint/TLS variables, so it is never chosen silently.
        const candidates = all.filter(name => !dockerDefaultRouteInheritsEndpoint(name));
        if (draft.dockerContext && candidates.includes(draft.dockerContext)) return draft.dockerContext;
        try {
            const helper = await import(new URL('../../runtime/setup.mjs', import.meta.url).href);
            // Without the staged name, so a stale staged context cannot hide the configured current one.
            const preferred = await helper.suggestedContext(draft.dockerConfigDirectory, { ...draft, dockerContext: '' }, { checkPath: edit.checkPath });
            guard();
            if (preferred !== 'default' && candidates.includes(preferred)) return preferred;
        } catch { guard(); /* A missing or unreadable preference only means asking. */ }
        if (candidates.includes('colima-gitjig')) return 'colima-gitjig';
        const named = candidates.filter(name => name !== 'default');
        return candidates.length === 1 ? candidates[0] : named.length === 1 ? named[0] : undefined;
    };
    // A staged path that no longer resolves, for example a versioned Homebrew path after an upgrade.
    const vanished = (file: string) => file.startsWith('/') ? stat(file).then(() => false,
        (error: NodeJS.ErrnoException) => error.code === 'ENOENT' || error.code === 'ENOTDIR') : Promise.resolve(false);
    let summarySave = false;
    while (true) {
        guard();
        const summaryRequested = summarySave && pendingAction === 'Review and save runtime';
        summarySave = false;
        const canCheck = !host.fieldsOnly && !!host.runPreparation && fields.every(([key]) => staged[key].trim());
        const outcome = lastCheck;
        const problem = outcome && 'reason' in outcome ? outcome : undefined;
        const prepareCompleteRoute = canCheck && outcome?.kind !== 'passed' ? 'Check runtime connection and image' : 'Review and save runtime';
        let recommended = nextAction;
        const automatic = !host.fieldsOnly && !!host.runPreparation;
        const staleRoute = automatic && (await vanished(staged.dockerBinary) || await vanished(staged.dockerConfigDirectory));
        guard();
        if (!recommended) {
            if (staleRoute) recommended = 'Automatic runtime setup';
            else if (staged.dockerBinary && staged.dockerContext && staged.image) recommended = prepareCompleteRoute;
            // The default path finds Docker, its context and image itself; manual controls stay under more options.
            else if (automatic && (!suggested || staged.dockerBinary && staged.dockerConfigDirectory)) recommended = 'Automatic runtime setup';
            else if (!staged.dockerBinary || !staged.dockerConfigDirectory)
                recommended = !suggested ? 'Suggest local Docker paths' : host.runPreparation ? 'Interactive runtime installer' : 'Edit runtime fields';
            else if (!staged.dockerContext) recommended = 'Choose Docker context';
            else recommended = host.runPreparation ? 'Prepare an execution image' : 'Choose existing runtime image';
        }
        const actions = [...host.fieldsOnly ? ['Edit runtime fields', 'Review and save runtime', 'Runtime setup help'] :
            [...automatic ? ['Automatic runtime setup'] : [], 'Interactive runtime installer', 'Suggest local Docker paths', 'Edit runtime fields',
                'Choose Docker context', 'Choose existing runtime image', 'Prepare an execution image', 'Extra image packages',
                'Check runtime connection and image', 'Review and save runtime', 'Runtime setup help'],
        ...edit.activeRuntime ? ['Inspect current runtime'] : [],
        ...edit.savedRuntime ? ['Inspect saved runtime'] : [],
        ...problem ? ['Inspect last runtime check'] : [], 'Cancel'];
        if (!actions.includes(recommended)) recommended = 'Edit runtime fields';
        const active = edit.activeRuntime;
        const changedFields = active ? fields.filter(([key]) => (active[key] ?? '') !== staged[key]) : [];
        const changedPaths = changedFields.flatMap(([, , name]) => name ? [name] : []);
        const title = [
            t('runtime.title') + (moreOptions ? ' · ' + t('runtime.more') : ''),
            ...(changedPaths.length ? [t('runtime.routeDifferences', { fields: changedPaths.join(' · ') })] : []),
            ...(active && changedFields.length ? [
                t('runtime.activeRoute', { context: quoteIdentity(active.dockerContext, 160), image: quoteIdentity(active.image, 180) }),
            ] : []),
            t('runtime.stagedContext', { value: staged.dockerContext ? quoteIdentity(staged.dockerContext, 160) : t('value.unselected') }),
            t('runtime.stagedImage', { value: staged.image ? quoteIdentity(staged.image, 180) : t('value.unselected') }),
            ...(draftSource ? [draftSource] : []),
            ...(replacesSaved ? [t('runtime.replacesSaved')] : []),
            ...(suggestedDefaults ? [t('runtime.defaultsSuggested')] : []),
            ...(cancelledDiscovery ? [t('runtime.discoveryCancelled')] : []),
            ...(staleRoute ? [t('runtime.autoRouteMissing')] : []),
            ...(!host.fieldsOnly && (outcome || moreOptions || seeded) ? [checkStatus(outcome)] : []),
        ].join('\n');
        const overview = [recommended,
            ...(recommended === 'Prepare an execution image' ? ['Choose existing runtime image'] : []),
            ...(problem && recommended !== 'Inspect last runtime check' ? ['Inspect last runtime check'] : []),
            'More runtime options', 'Cancel'];
        autoRecommended = recommended === 'Automatic runtime setup' && !moreOptions;
        const visible = host.fieldsOnly ? [recommended, ...actions.filter(label => label !== recommended)] : moreOptions
            ? [recommended, 'Back to recommended setup', ...actions.filter(label => label !== recommended)] : overview;
        const action = pendingAction ?? await chooseActions(title, visible);
        autoRecommended = false;
        pendingAction = undefined;
        guard();
        if ((!action && moreOptions) || action === 'Back to recommended setup') {
            moreOptions = false;
            continue;
        }
        if (!action || action === 'Cancel')
            return 'cancelled' as const;
        if (action === 'More runtime options') {
            moreOptions = true;
            continue;
        }
        cancelledDiscovery = false;
        nextAction = undefined;
        if (action === 'Inspect current runtime' && edit.activeRuntime) {
            await explain(t('runtime.inspectActiveTitle'), JSON.stringify(edit.activeRuntime, null, 2));
            continue;
        }
        if (action === 'Inspect saved runtime' && edit.savedRuntime) {
            await explain(t('runtime.inspectSavedTitle'), JSON.stringify(edit.savedRuntime, null, 2));
            continue;
        }
        if (action === 'Inspect last runtime check' && problem) {
            const detail = [checkStatus(problem), problem.reason];
            if ('route' in problem) detail.push(JSON.stringify(problem.route, null, 2));
            await explain(t('runtime.inspectCheck'), detail.join('\n\n'));
            continue;
        }
        if (action === 'Interactive runtime installer') {
            if (!host.runPreparation) {
                await explain(t('runtime.install'), t('runtime.helpStandalone'));
                continue;
            }
            let explanation = '';
            try {
                const helper = await import(new URL('../../runtime/setup.mjs', import.meta.url).href);
                let verify: (() => Promise<void>) | undefined;
                const built = await edit.prepareInteractive(staged, guard, {
                    extraPackages,
                    locale,
                    choose: async (title, items) => {
                        const detail = explanation;
                        explanation = '';
                        if (detail && !await openRecovery(title, detail))
                            return;
                        const answer = await chooseUiItem(host, title, items);
                        guard();
                        return answer;
                    },
                    ask: async (question, value) => {
                        const detail = explanation;
                        explanation = '';
                        const answer = await host.input(question, value, detail);
                        guard();
                        if (answer === undefined)
                            throw Object.assign(Error(t('runtime.install.cancelled')), { code: 'RUNTIME_PREPARATION_CANCELLED' });
                        return answer;
                    },
                    output: text => { explanation = (explanation + text).slice(-16384); },
                    checkStarted: () => { lastCheck = undefined; },
                    checked: check => { verify = check; },
                    execute: (file, args, options) => {
                        const phase = args[0] === 'install' ? 'runtime.installProgress' : args[0] === 'start' ? 'runtime.colimaProgress' :
                            args[4] === 'version' ? 'runtime.checkConnectionProgress' : args[4] === 'build' ? 'runtime.buildProgress' : 'runtime.toolsProgress';
                        return host.runPreparation!(t(phase), (signal, output) => helper.runCommand(file, args, {
                            ...options, signal: AbortSignal.any([signal, options.signal as AbortSignal]),
                            onOutput: options.onOutput ? output : undefined,
                        }));
                    },
                });
                guard();
                if (verify) {
                    lastCheck = { kind: 'passed', route: { ...staged }, verify };
                } else if (built) {
                    stage({
                        dockerBinary: built.dockerBinary, dockerConfigDirectory: built.dockerConfigDirectory ?? '',
                        dockerContext: built.dockerContext, image: built.image
                    });
                    nextAction = 'Review and save runtime';
                }
            }
            catch (error) {
                if ((error as {
                    code?: string;
                })?.code === 'RUNTIME_PREPARATION_CLEANUP_UNKNOWN')
                    throw error;
                await recover(t('runtime.install.stopped'), error, ['Interactive runtime installer', 'Edit runtime fields', 'Choose Docker context']);
            }
            continue;
        }
        if (action === 'Suggest local Docker paths') {
            const found = await edit.suggestPaths(guard);
            suggested = true;
            guard();
            const next = { ...staged };
            if (!next.dockerBinary && found.dockerBinary)
                next.dockerBinary = found.dockerBinary;
            if (!next.dockerConfigDirectory && found.dockerConfigDirectory)
                next.dockerConfigDirectory = found.dockerConfigDirectory;
            if (next.dockerBinary === staged.dockerBinary && next.dockerConfigDirectory === staged.dockerConfigDirectory) {
                await explain(t('runtime.noPathsTitle'), t('runtime.noPathsBody'));
                if (!staged.dockerBinary || !staged.dockerConfigDirectory)
                    nextAction = host.runPreparation ? 'Interactive runtime installer' : 'Runtime setup help';
                continue;
            }
            if (!await reviewAction(t('runtime.suggestReview'), {
                scope: t('runtime.suggestReviewScope'), suggested: found, staged: next,
            }))
                continue;
            const decision = await chooseActions(t('runtime.stageTitle'), ['Back without changes', 'Use these paths']);
            guard();
            if (decision === 'Use these paths') {
                stage(next);
                if (!staged.dockerBinary || !staged.dockerConfigDirectory)
                    nextAction = host.runPreparation ? 'Interactive runtime installer' : 'Edit runtime fields';
            } else
                nextAction = 'Suggest local Docker paths';
            continue;
        }
        if (action === 'Automatic runtime setup') {
            // Read-only discovery and the metadata check need no separate review; only a build and Save ask, each once.
            let next = { ...staged };
            // A vanished staged path is replaced like a missing one; the check and Save still review the result.
            if (await vanished(next.dockerBinary)) next.dockerBinary = '';
            if (await vanished(next.dockerConfigDirectory)) next.dockerConfigDirectory = '';
            guard();
            if (!next.dockerBinary || !next.dockerConfigDirectory) {
                const found = await edit.suggestPaths(guard);
                guard();
                suggested = true;
                if (!next.dockerBinary && found.dockerBinary) next.dockerBinary = found.dockerBinary;
                if (!next.dockerConfigDirectory && found.dockerConfigDirectory) next.dockerConfigDirectory = found.dockerConfigDirectory;
            }
            if (!next.dockerBinary || !next.dockerConfigDirectory) {
                nextAction = 'Interactive runtime installer';
                await explain(t('runtime.autoNoDockerTitle'), t('runtime.autoNoDocker'));
                continue;
            }
            try {
                const contexts = await runDiscovery('contexts', await edit.discoveryRouteInputs('contexts', next, guard));
                guard();
                if (!contexts) {
                    cancelledDiscovery = true;
                    continue;
                }
                next.dockerBinary = contexts.dockerBinary;
                next.dockerConfigDirectory = contexts.dockerConfigDirectory;
                if (!contexts.candidates.length) {
                    nextAction = 'Interactive runtime installer';
                    await explain(t('runtime.emptyContexts', { config: quoteIdentity(contexts.dockerConfigDirectory, 160) }), t('runtime.autoNoDocker'));
                    continue;
                }
                const usable = contexts.candidates.filter(name => !dockerDefaultRouteInheritsEndpoint(name));
                if (!usable.length) {
                    nextAction = 'Interactive runtime installer';
                    await explain(t('runtime.autoNoNamedContextTitle'), t('runtime.autoNoNamedContext'));
                    continue;
                }
                let context = await unambiguousContext(usable, next);
                if (!context) {
                    context = await chooseUiItem(host, t('runtime.autoChooseContext'),
                        usable.map(value => ({ value, label: contexts.labels[contexts.candidates.indexOf(value)]! })));
                    guard();
                    if (context === undefined) continue;
                }
                next.dockerContext = context;
                stage(next);
                const images = await runDiscovery('images', await edit.discoveryRouteInputs('images', next, guard));
                guard();
                if (!images) {
                    cancelledDiscovery = true;
                    continue;
                }
                const recipe = images.candidates.filter(id => images.recipeImages.includes(id));
                const pick = (title: string, ids: readonly string[]) => chooseUiItem(host, title, ids.map(id => {
                    const label = images.labels[images.candidates.indexOf(id)]!;
                    return { value: id, label: images.recipeImages.includes(id) ? t('runtime.recipeImageLabel', { image: label }) : label };
                }));
                // A staged image that is still listed is kept, as a staged context is.
                let image = next.image && images.candidates.includes(next.image)
                    ? next.image
                    : recipe.length === 1
                        ? recipe[0]
                        : recipe.length ? await pick([t('runtime.autoChooseImage'), t('runtime.observedImagesScope')].join('\n'), recipe) : undefined;
                guard();
                if (!image && recipe.length) continue;
                if (!image) {
                    const route = {
                        dockerBinary: images.dockerBinary, dockerConfigDirectory: images.dockerConfigDirectory,
                        dockerContext: images.dockerContext!
                    };
                    // The canonical executable and context are shown before the build; building is the default here.
                    const decision = await chooseActions([t('runtime.autoBuildTitle'),
                    t('runtime.autoSummaryRoute', { docker: quoteIdentity(route.dockerBinary, 200), context: quoteIdentity(route.dockerContext, 160) }),
                    t('runtime.autoSummaryConfig', { config: quoteIdentity(route.dockerConfigDirectory, 200) }),
                    t('runtime.autoBuildPackages', { packages: extraPackages || t('runtime.standardRecipe') }),
                    ].join('\n'), ['Build execution image', ...images.candidates.length ? ['Choose existing runtime image'] : [], 'Back to runtime setup']);
                    guard();
                    if (decision === 'Choose existing runtime image') {
                        image = await pick([t('runtime.autoChooseImage'), t('runtime.observedImagesScope')].join('\n'), images.candidates);
                        guard();
                        if (!image) continue;
                    } else if (decision !== 'Build execution image') continue;
                    else {
                        const input = await edit.runtimeRouteInputs(route, guard);
                        guard();
                        if (!isDeepStrictEqual(route, input)) throw Error(t('runtime.discoveredBuildRouteChanged'));
                        const built = await host.runPreparation!(t('runtime.prepareImageProgress'),
                            (signal, output) => edit.buildImage(input, guard, signal, output, extraPackages));
                        guard();
                        next = {
                            dockerBinary: built.dockerBinary, dockerConfigDirectory: built.dockerConfigDirectory ?? '',
                            dockerContext: built.dockerContext, image: built.image
                        };
                    }
                }
                if (image)
                    next = {
                        ...next, dockerBinary: images.dockerBinary, dockerConfigDirectory: images.dockerConfigDirectory,
                        dockerContext: images.dockerContext!, image
                    };
                stage(next);
            }
            catch (error) {
                const code = (error as { code?: string })?.code;
                if (code === 'RUNTIME_DISCOVERY_CLEANUP_UNKNOWN' || code === 'RUNTIME_PREPARATION_CLEANUP_UNKNOWN')
                    throw error;
                guard();
                if (code === 'RUNTIME_ROUTE_METADATA_UNAVAILABLE') {
                    nextAction = 'Choose Docker context';
                    await recover(t('runtime.discoveryContextUnavailable'), error, ['Choose Docker context', 'Edit runtime fields'],
                        t('runtime.install.contextRecovery'));
                } else if (code === 'RUNTIME_DOCKER_SERVER_UNAVAILABLE') {
                    nextAction = 'Choose Docker context';
                    await recover(t('runtime.buildConnectionFailed'), error,
                        ['Choose Docker context', 'Automatic runtime setup', 'Interactive runtime installer'],
                        t('runtime.install.buildConnectionRecovery'));
                } else
                    await recover(t('runtime.autoStopped'), error,
                        ['Automatic runtime setup', 'Choose Docker context', 'Choose existing runtime image', 'Edit runtime fields',
                            'Interactive runtime installer']);
                continue;
            }
            let input: CheckedRoute;
            try {
                input = await edit.checkRuntimeInputs(staged, guard);
            }
            catch (error) {
                guard();
                lastCheck = { kind: 'prerequisite', reason: checkDiagnostic(error) };
                nextAction = 'Edit runtime fields';
                await recover(t('runtime.checkPrerequisites'), error,
                    ['Edit runtime fields', 'Choose Docker context', 'Choose existing runtime image', 'Interactive runtime installer'],
                    t('runtime.checkNotStarted'));
                continue;
            }
            forgetCheckForDifferentRoute(input);
            if (!await performCheck(input))
                continue;
            summarySave = true;
            pendingAction = 'Review and save runtime';
            continue;
        }
        if (action === 'Prepare an execution image') {
            const discoveredRoute = pendingBuildRoute;
            pendingBuildRoute = undefined;
            let routeResolved = false;
            try {
                const input = await edit.runtimeRouteInputs(discoveredRoute ?? staged, guard);
                guard();
                if (discoveredRoute && !isDeepStrictEqual(discoveredRoute, input))
                    throw Error(t('runtime.discoveredBuildRouteChanged'));
                routeResolved = true;
                if (!host.runPreparation) {
                    await explain(t('runtime.build'), runtimeImageBuildHelp(input, undefined, locale));
                    nextAction = 'Choose existing runtime image';
                    continue;
                }
                if (!await reviewAction(t('runtime.buildReview'), {
                    scope: t('runtime.buildReviewScope'), route: input, extraPackages: extraPackages || t('runtime.standardRecipe'),
                })) {
                    nextAction = 'Choose existing runtime image';
                    continue;
                }
                const decision = await chooseActions(t('runtime.buildTitle'), ['Back without building', 'Build execution image']);
                guard();
                if (decision !== 'Build execution image') {
                    nextAction = 'Choose existing runtime image';
                    continue;
                }
                const built = await host.runPreparation(t('runtime.prepareImageProgress'),
                    (signal, output) => edit.buildImage(input, guard, signal, output, extraPackages));
                guard();
                stage({
                    dockerBinary: built.dockerBinary, dockerConfigDirectory: built.dockerConfigDirectory ?? '',
                    dockerContext: built.dockerContext, image: built.image
                });
                nextAction = 'Review and save runtime';
            }
            catch (error) {
                const code = (error as { code?: string })?.code;
                if (code === 'RUNTIME_PREPARATION_CLEANUP_UNKNOWN')
                    throw error;
                if (discoveredRoute && (!routeResolved || code === 'RUNTIME_PREPARATION_ROUTE_CHANGED'))
                    await recover(t('runtime.discoveryUnavailable'), error, ['Choose existing runtime image', 'Edit runtime fields']);
                else if (code === 'RUNTIME_ROUTE_METADATA_UNAVAILABLE') {
                    nextAction = 'Choose Docker context';
                    await recover(t('runtime.install.buildContextStopped'), error, ['Choose Docker context', 'Edit runtime fields'],
                        t('runtime.install.contextRecovery'));
                } else if (code === 'RUNTIME_DOCKER_SERVER_UNAVAILABLE')
                    await recover(t('runtime.buildConnectionFailed'), error,
                        ['Prepare an execution image', 'Choose Docker context', 'Edit runtime fields'], t('runtime.install.buildConnectionRecovery'),
                        discoveredRoute);
                else if (code === 'RUNTIME_PREPARATION_ROUTE_CHANGED')
                    await recover(t('runtime.buildStopped'), error, ['Choose Docker context', 'Edit runtime fields']);
                else
                    await recover(t('runtime.buildStopped'), error,
                        ['Prepare an execution image', 'Edit runtime fields', 'Choose Docker context', 'Extra image packages', 'Interactive runtime installer'],
                        undefined, discoveredRoute);
            }
            continue;
        }
        if (action === 'Extra image packages') {
            let value = extraPackages;
            while (true) {
                const answer = await host.input(t('runtime.packagesField'), value, t('runtime.describePackages'));
                guard();
                if (answer === undefined)
                    break;
                value = answer;
                try {
                    const helper = await import(new URL('../../runtime/setup.mjs', import.meta.url).href);
                    const valid = helper.imagePackages(value);
                    guard();
                    extraPackages = valid;
                    break;
                }
                catch (error) {
                    guard();
                    await explain(t('runtime.correctPackages'), error instanceof Error ? error.message : String(error));
                }
            }
            continue;
        }
        if (action === 'Check runtime connection and image') {
            if (!host.runPreparation) {
                await explain(t('runtime.checkUnavailable'), t('runtime.helpCheckUnavailable'));
                continue;
            }
            let input: CheckedRoute;
            try {
                input = await edit.checkRuntimeInputs(staged, guard);
            }
            catch (error) {
                guard();
                lastCheck = { kind: 'prerequisite', reason: checkDiagnostic(error) };
                nextAction = 'Edit runtime fields';
                await recover(t('runtime.checkPrerequisites'), error,
                    ['Edit runtime fields', 'Choose Docker context', 'Choose existing runtime image', 'Interactive runtime installer'],
                    t('runtime.checkNotStarted'));
                continue;
            }
            forgetCheckForDifferentRoute(input);
            if (!await reviewAction(t('runtime.checkReview'), { scope: t('runtime.checkReviewScope'), route: input }))
                continue;
            if (await chooseActions(t('runtime.checkTitle'), ['Back', 'Check connection and image']) !== 'Check connection and image')
                continue;
            guard();
            await performCheck(input);
            continue;
        }
        if (action === 'Runtime setup help') {
            const text = [
                runtimePrerequisites(edit.defaultDockerConfigDirectory, locale),
                ...fields.map(([key, title]) => `${title}\n${descriptions[key]}`),
                t('runtime.helpExamplesAndSave'),
                stageForReview ? t('runtime.stageScope') : appliesRuntime ? t('runtime.helpApply') : t('runtime.nextLaunchScope'),
            ].join('\n\n');
            await explain(t('runtime.help'), text);
            continue;
        }
        if (action === 'Choose Docker context' || action === 'Choose existing runtime image') {
            const kind = action === 'Choose Docker context' ? 'contexts' : 'images', next = { ...staged };
            const routeFields = fields.filter(([key]) => key === 'dockerBinary' || key === 'dockerConfigDirectory' ||
                kind === 'images' && key === 'dockerContext');
            if (!routeFields.every(([key]) => next[key].trim())) {
                let cancelled = false;
                for (const [key, title] of routeFields) {
                    const value = await host.input(key === 'dockerConfigDirectory' ? t('runtime.discoveryConfigField') : title, next[key], descriptions[key]);
                    guard();
                    if (value === undefined) {
                        cancelled = true;
                        break;
                    }
                    next[key] = value;
                }
                if (cancelled)
                    continue;
            }
            let result: Awaited<ReturnType<typeof edit.discover>> | undefined;
            try {
                const route = await edit.discoveryRouteInputs(kind, next, guard);
                if (!await reviewAction(t('runtime.discoveryReview'), {
                    operation: t(kind === 'contexts' ? 'runtime.discoveryContextsScope' : 'runtime.discoveryImagesScope'),
                    route, limits: t('runtime.discoveryReviewLimits'),
                }))
                    continue;
                const confirmed = await chooseActions(t('runtime.discoverTitle'), ['Back', 'Discover with this route']);
                guard();
                if (confirmed !== 'Discover with this route')
                    continue;
                result = await runDiscovery(kind, route);
            }
            catch (error) {
                const code = (error as { code?: string })?.code;
                if (code === 'RUNTIME_DISCOVERY_CLEANUP_UNKNOWN')
                    throw error;
                if (kind === 'images' && code === 'RUNTIME_ROUTE_METADATA_UNAVAILABLE') {
                    nextAction = 'Choose Docker context';
                    await recover(t('runtime.discoveryContextUnavailable'), error, ['Choose Docker context', 'Edit runtime fields'],
                        t('runtime.install.contextRecovery'));
                } else {
                    nextAction = 'Edit runtime fields';
                    await recover(t('runtime.discoveryUnavailable'), error,
                        ['Edit runtime fields', 'Choose Docker context', ...(kind === 'images' ? ['Choose existing runtime image'] : [])],
                        t('runtime.discoveryRecoveryNote'));
                }
                continue;
            }
            guard();
            if (!result) {
                cancelledDiscovery = true;
                nextAction = action;
                continue;
            }
            const empty = !result.candidates.length;
            const recipeImages = new Set(result.recipeImages);
            const buildInstead = kind === 'images' && !recipeImages.size && !!host.runPreparation;
            const title = empty ? (kind === 'images'
                ? t('runtime.emptyImages', { context: quoteIdentity(result.dockerContext ?? next.dockerContext, 160) })
                : t('runtime.emptyContexts', { config: quoteIdentity(result.dockerConfigDirectory, 160) }))
                : kind === 'images' ? [t('runtime.observedImages'), t('runtime.observedImagesScope')].join('\n') : t('runtime.observedContexts');
            if (empty && !buildInstead) {
                nextAction = 'Runtime setup help';
                await explain(title, t('runtime.emptyInventoryHelp'));
                continue;
            }
            const selected = await chooseUiItem(host, title, [
                ...empty ? [{ value: 'Back to runtime setup', label: t('runtime.backSetup') }] : [],
                ...buildInstead ? [{ value: 'Prepare an execution image', label: t('runtime.build') }] : [],
                ...result.candidates.map((value, index) => ({
                    value, label: recipeImages.has(value) ? t('runtime.recipeImageLabel', { image: result.labels[index]! }) : result.labels[index]!,
                })),
            ]);
            guard();
            if (selected === undefined || selected === 'Back to runtime setup')
                continue;
            next.dockerBinary = result.dockerBinary;
            next.dockerConfigDirectory = result.dockerConfigDirectory;
            if (result.dockerContext !== undefined)
                next.dockerContext = result.dockerContext;
            if (selected === 'Prepare an execution image') {
                const { dockerBinary, dockerConfigDirectory, dockerContext } = next;
                pendingBuildRoute = { dockerBinary, dockerConfigDirectory, dockerContext };
                pendingAction = selected;
                continue;
            }
            if (kind === 'contexts')
                next.dockerContext = selected;
            else
                next.image = selected;
            stage(next);
            continue;
        }
        if (action === 'Edit runtime fields') {
            const next = { ...staged };
            let cancelled = false;
            for (const [key, title] of fields) {
                const value = await host.input(title, next[key], descriptions[key]);
                guard();
                if (value === undefined) {
                    cancelled = true;
                    break;
                }
                next[key] = value;
            }
            if (!cancelled)
                stage(next);
            continue;
        }
        if (action !== 'Review and save runtime')
            throw Error('Unknown runtime setup action');
        const runtime: RuntimeProfile = { ...edit.runtime, ...staged };
        if (!runtime.dockerConfigDirectory)
            delete runtime.dockerConfigDirectory;
        let valid: Awaited<ReturnType<typeof edit.validate>>;
        try {
            valid = await edit.validate(runtime, guard);
        }
        catch (error) {
            guard();
            nextAction = 'Edit runtime fields';
            await explain(t('runtime.unavailable'), JSON.stringify({
                reason: error instanceof Error ? error.message : 'Validation unavailable',
                nextAction: t('runtime.helpInvalidFields'),
            }, null, 2));
            continue;
        }
        forgetCheckForDifferentRoute(valid.runtime);
        await refreshCheck();
        const reviewedCheck = lastCheck;
        const checkedReview = reviewedCheck?.kind === 'passed';
        const observation = checkStatus(reviewedCheck);
        const reviewTitle = t(stageForReview ? 'runtime.reviewStageTitle' : appliesRuntime ? 'runtime.reviewTitle' : 'runtime.reviewNextTitle');
        const reviewRecord = {
            metadataObservation: observation, runtime: valid.runtime, preservedBridge: valid.bridge ?? null, existingOperationsChanged: false,
            ...(reviewedCheck && 'reason' in reviewedCheck ? { metadataDiagnostic: reviewedCheck.reason } : {}),
            ...(draftSource ? { draftSource } : {}),
            ...(edit.activeRuntime && !isDeepStrictEqual(edit.activeRuntime, valid.runtime) ? { previousActiveRuntime: edit.activeRuntime } : {}),
            ...(edit.savedRuntime && !isDeepStrictEqual(edit.savedRuntime, valid.runtime) ? { previousSavedRuntime: edit.savedRuntime } : {}),
            ...(stageForReview ? { pendingCombinedReview: true } : {}),
            scope: t(stageForReview ? 'runtime.stageScope' : appliesRuntime ? 'runtime.applyScope' : 'runtime.nextLaunchScope')
        };
        const review = JSON.stringify(reviewRecord, null, 2);
        guard();
        const checkFirst = 'Check connection and image first';
        let decision: string | undefined;
        const checkedRuntime = valid.runtime;
        if (summaryRequested && checkedReview && checkedRuntime) {
            // A checked automatic route gets a readable summary with Save first; the exact record stays one action away.
            const summary = [
                t('runtime.autoSummaryTitle'),
                t('runtime.autoSummaryRoute',
                    { docker: quoteIdentity(checkedRuntime.dockerBinary, 200), context: quoteIdentity(checkedRuntime.dockerContext, 160) }),
                t('runtime.autoSummaryConfig', {
                    config: checkedRuntime.dockerConfigDirectory
                        ? quoteIdentity(checkedRuntime.dockerConfigDirectory, 200)
                        : t('value.unselected')
                }),
                t('runtime.autoSummaryImage', { image: quoteIdentity(checkedRuntime.image, 180) }),
                ...(edit.savedRuntime && !isDeepStrictEqual(edit.savedRuntime, checkedRuntime) ? [t('runtime.autoSummaryReplaces', {
                    // Name what changes from the saved runtime, not its old values.
                    fields: fields.filter(([key]) => (edit.savedRuntime![key] ?? '') !== (checkedRuntime[key] ?? '')).map(([, label]) => label.split(' · ')[0]!).join(', ') || t('runtime.otherSettings'),
                })] : []),
                observation,
                t(stageForReview ? 'runtime.stageScope' : appliesRuntime ? 'runtime.applyScope' : 'runtime.nextLaunchScope'),
            ].join('\n');
            while (true) {
                decision = await chooseActions(summary, [saveAction, 'Inspect runtime details', 'Back without saving']);
                guard();
                if (decision !== 'Inspect runtime details') break;
                await showExactInspection(host, reviewTitle, reviewRecord, guard, t('review.only'), locale);
                guard();
            }
        } else {
            const confirm = await showReviewAction(host, reviewTitle, review, t('common.openSettingsConfirmation'));
            guard();
            if (!confirm)
                continue;
            const saveTitle = t(stageForReview ? 'runtime.combinedStageTitle' : appliesRuntime ? 'runtime.saveTitle' : 'runtime.saveNextTitle');
            decision = await chooseActions(saveTitle + '\n' + observation,
                ['Back without saving', ...(canCheck && !checkedReview ? [checkFirst] : []), saveAction]);
            guard();
        }
        if (!decision || decision === 'Back without saving')
            continue;
        if (decision === checkFirst && canCheck && !checkedReview) {
            pendingAction = 'Check runtime connection and image';
            continue;
        }
        if (decision !== saveAction)
            throw Error('Unknown runtime save action');
        if (!await refreshCheck())
            continue;
        let receipt: Awaited<ReturnType<RuntimeFieldEdit['save']>>;
        try {
            receipt = await edit.save(runtime, guard, valid);
        }
        catch (error) {
            await recover(t(stageForReview ? 'runtime.stageUnavailable' : 'runtime.saveUnavailable'), error,
                ['Review and save runtime', 'Edit runtime fields'], t('runtime.saveRecoveryNote'));
            continue;
        }
        if (appliesRuntime && receipt)
            host.notice(startupSaveNotice('runtime', receipt.activation, t), true);
        else
            host.notice(t(stageForReview ? 'runtime.staged' : appliesRuntime ? 'runtime.saved' : 'runtime.savedNextLaunch'));
        return 'completed' as const;
    }
}
