import { chooseRecoveryEntry } from './recovery-navigation.js';
import { localEvidenceCommands } from './local-evidence-commands.js';
import { localCheckCommands } from './local-check-commands.js';
import { projectDirectoryIdentity, sameProjectDirectory } from '../shared/project-directory.js';
import type { Controller } from '../controller/controller.js';
import type { HostCommand, HostCommandExecutor } from './host-commands.js';
import { commandTasks } from './command-tasks.js';
import { ApplicationLocalConventions, recommendedLocalConventions } from '../app/local-conventions.js';
import { inspectRuntimeConfiguration } from '../app/startup.js';
import { inspectProjectCheckout, localOperand, runLocalObservation } from './local-observation.js';
import { inspectLocalConfiguration } from '../controller/local-inspection.js';
import { prepareLocalChange } from '../controller/local-preparation.js';
import { editLocalConventions } from './local-conventions-editor.js';
import { localConventionsSummary, localGitSummary, localPreparationSummary, localRulesSummary } from './local-presentation.js';
import { translator, type UiLocale } from './i18n.js';
import { showReviewAction, type ReviewPageHost, type ReviewPrimaryAction } from './exact-review.js';
import type { UiChoice } from './choices.js';
interface Host extends ReviewPageHost {
    execute?: HostCommandExecutor;
    controller: Controller;
    isCurrent(target: string): boolean;
    choose(title: string, labels: string[]): Promise<string | undefined>;
    chooseItems?(title: string, items: readonly UiChoice[], initialValue?: string): Promise<string | undefined>;
    input(title: string, value: string, description?: string): Promise<string | undefined>;
    notice(text: string): void;
    locale?(target: string): UiLocale;
    withActivity?<T>(source: string, describe: (locale: UiLocale) => string, task: () => Promise<T>,
        interrupt?: AbortController, hint?: 'interaction.interruptibleObservation'): Promise<T>;
    runPreparation?<T>(title: string, task: (signal: AbortSignal) => Promise<T>, presentation: { running: string; cancelling: string; cancelHint: string }): Promise<T>;
}
const display = (value: unknown) => {
    const text = JSON.stringify(value, null, 2);
    return text.length > 32768 ? text.slice(0, 32768) + '\n[Shortened; use the corresponding local CLI command for full observations]' : text;
};
/** Explicit human local actions, independent of model/agent procedures. No Git mutation. */
export function localCommands(host: Host) {
    const c = host.controller, abort = new AbortController();
    let closing = false;
    const { track, trackCommands, drain } = commandTasks({
        codes: ['LOCAL_GIT_CLEANUP_UNKNOWN', 'LOCAL_EVIDENCE_CLEANUP_UNKNOWN'],
        message: 'Local cleanup remains uncertain: ',
    });
    const commands: HostCommand[] = [{
        name: 'local', descriptionId: 'command.description.local', run: async (_argument, source, context) => {
            let before = c.inspectConversation(source);
            const language = c.getConversationLanguage(source), locale = host.locale?.(source) ?? 'en', t = translator(locale);
            const original = context?.localCheckFromWork;
            if (original && (!before.projectId || original.projectId !== before.projectId))
                throw Error(t('workRecovery.sourceChanged'));
            if (!before.projectId) {
                if (!host.execute)
                    throw Error(t('local.projectRequired'));
                const outcome = await chooseRecoveryEntry({
                    choose: host.choose,
                    navigate: (command: string) => host.execute!(command, source),
                }, () => {
                    abort.signal.throwIfAborted();
                    const now = c.inspectConversation(source);
                    if (closing || !host.isCurrent(source) || now.archived || now.deleted || now.generation !== before.generation ||
                        now.projectId !== before.projectId || now.draft.revision !== before.draft.revision ||
                        c.getConversationLanguage(source).revision !== language.revision)
                        throw Error(t('local.sourceChanged'));
                }, [{ command: '/project', label: t('local.selectProject') }], { title: t('local.projectRequired'), back: t('local.back') });
                if (outcome === 'started') return outcome;
                const next = c.inspectConversation(source);
                if (outcome !== 'completed' || closing || !host.isCurrent(source) || next.archived || next.deleted ||
                    next.generation !== before.generation + 1 || !next.projectId ||
                    next.draft.revision !== before.draft.revision || next.draft.text !== before.draft.text ||
                    c.getConversationLanguage(source).revision !== language.revision)
                    return 'cancelled';
                before = next;
            }
            const project = c.listProjects().find(p => p.id === before.projectId);
            if (!project)
                throw Error('Selected registered project is unavailable; reopen /project');
            const rootIdentity = projectDirectoryIdentity(project.sourceRoot);
            let completed = false, savedRevision: number | undefined, gitBinary = '';
            const messageDraft = { path: '' };
            const guard = () => {
                abort.signal.throwIfAborted();
                const now = c.inspectConversation(source), current = c.listProjects().find(p => p.id === project.id);
                if (closing || !host.isCurrent(source) || now.generation !== before.generation || now.projectId !== before.projectId ||
                    now.archived || now.deleted || current?.sourceRoot !== project.sourceRoot ||
                    c.getConversationLanguage(source).revision !== language.revision)
                    throw Error('Local form source changed; reopen /local for the intended project ' + project.id + '.' + (savedRevision === undefined
                        ? ''
                        : ' Saved conventions remain at revision ' + savedRevision + '.'));
            };
            const hasSource = () => !!rootIdentity && sameProjectDirectory(project.sourceRoot, rootIdentity);
            const guardSource = () => {
                guard();
                if (!hasSource())
                    throw Error('Local project source was replaced or is unavailable; reopen /local for the intended project ' + project.id);
            };
            const choose = async (title: string, labels: string[]) => { guard(); const picked = await host.choose(title, labels); guard(); return picked; };
            const input = async (title: string, value = '', description?: string) => {
                guard();
                const text = await host.input(title, value, description);
                guard();
                return text;
            };
            const show = async (title: string, value: unknown, primary?: ReviewPrimaryAction) => {
                guard();
                await host.show(title, typeof value === 'string' ? value : display(value), primary);
                guard();
            };
            const notice = (text: string) => { guard(); host.notice(text); };
            const observe = async <T>(task: (signal: AbortSignal) => Promise<T>, title?: string) => {
                const run = (interrupt: AbortSignal) => runLocalObservation({
                    locale, signal: abort.signal, guard: guardSource, notice,
                }, interrupt, signal => track(task(signal)));
                if (title && host.runPreparation) return host.runPreparation(title, run, {
                    running: t('localEvidence.running'), cancelling: t('localCheck.cancelling'), cancelHint: t('localEvidence.cancelHint')
                });
                const interrupt = new AbortController();
                const start = () => run(interrupt.signal);
                return host.withActivity ? host.withActivity(source, () => title ?? t('local.reading', { project: project.id }),
                    start, interrupt, 'interaction.interruptibleObservation') : start();
            };
            const withOperand = localOperand(locale, input);
            const withGit = <T>(fresh: () => void, attempt: (file: string) => Promise<T>) =>
                withOperand('git', t('local.gitInput'), gitBinary, fresh, file => {
                    gitBinary = file;
                    return attempt(file);
                });
            const localHost = {
                ...host.chooseItems ? {
                    chooseItems: async (title: string, items: readonly UiChoice[], initialValue?: string) => {
                        guard();
                        const selected = await host.chooseItems!(title, items, initialValue);
                        guard();
                        return selected;
                    }
                } : {},
                ...host.execute
                    ? { navigate: async (command: string) => { guard(); return host.execute!(command, source); } }
                    : {},
                controller: c, projectId: project.id, signal: abort.signal, guard, hasSource, guardSource, choose, input, withGit, withOperand, show, notice, track
            };
            const editConventions = async (conventions: ApplicationLocalConventions, fresh = guardSource) => {
                fresh();
                const edit = conventions.prepare(project.id);
                const rules = await editLocalConventions({ ...localHost, guard: fresh },
                    edit.view.rules ?? recommendedLocalConventions(), edit.view.revision, locale);
                if (!rules) return;
                fresh();
                edit.assertCurrent();
                const saved = conventions.set(project.id, edit.view.revision, rules);
                savedRevision = saved.revision;
                completed = true;
                notice(t('localConventions.savedNotice', { project: project.id, revision: saved.revision }));
                await show(t('localConventions.savedTitle'), localConventionsSummary(saved, locale));
                fresh();
                return saved;
            };
            const requireConventions = async (conventions: ApplicationLocalConventions, fresh: () => void, recording = false) => {
                fresh();
                const current = conventions.prepare(project.id);
                if (current.view.rules) return current;
                const open = await showReviewAction({ show }, t('localConventions.prerequisiteTitle'),
                    t(recording ? 'localConventions.recordPrerequisite' : 'localConventions.preparationPrerequisite'), t('localConventions.review'));
                if (!open) return;
                fresh();
                current.assertCurrent();
                const saved = await editConventions(conventions, fresh);
                if (!saved) return;
                const configured = conventions.prepare(project.id);
                if (configured.view.revision !== saved.revision || configured.view.hash !== saved.hash)
                    throw Error(t('localConventions.changed'));
                return configured;
            };
            const reviewPreparation = async () => {
                const conventions = new ApplicationLocalConventions(c);
                if (!await requireConventions(conventions, guardSource)) return false;
                return withGit(guardSource, async binary => {
                    const title = t('localPreparation.title');
                    while (true) {
                        const observed = await withOperand('message', t('localPreparation.message'),
                            messageDraft.path, guardSource, async message => {
                                const result = await observe(signal => prepareLocalChange({
                                    conventions, projectId: project.id, messageFile: message,
                                    gitBinary: binary, projectRoots: c.listProjects().map(p => p.sourceRoot), installationHome: c.applicationHome(), signal
                                }));
                                if (result) messageDraft.path = message;
                                return result;
                            });
                        if (!observed) return false;
                        guardSource();
                        completed = true;
                        const result = localPreparationSummary(observed, locale);
                        if (observed.status === 'PASS')
                            return showReviewAction({ show }, title, result, t('localConventions.reviewCheck'));
                        if (observed.status === 'UNAVAILABLE') {
                            await show(title, result);
                            return false;
                        }
                        if (!await showReviewAction({ show }, title, result, t('localConventions.reviewAnotherPreparation'))) return false;
                    }
                });
            };
            const evidence = localEvidenceCommands({
                ...localHost, locale, observe, messageDraft,
                recordingConventions: fresh => requireConventions(new ApplicationLocalConventions(c), fresh, true),
            }), checks = localCheckCommands({
                ...localHost, locale, evidence: evidence.check, fromWork: !!original,
                ...host.runPreparation ? {
                    runCheck: <T>(task: (signal: AbortSignal) => Promise<T>) => host.runPreparation!(t('localCheck.progress', { project: project.id }), task,
                        { running: t('localCheck.running'), cancelling: t('localCheck.cancelling'), cancelHint: t('localCheck.cancelHint') })
                } : {},
            });
            if (original) return checks.openOriginal(original.workId);
            while (true) {
                const available = hasSource();
                const candidates = available ? t('local.candidates') : t('local.retainedCandidates');
                const readOnly = [t('localCheck.entry.retained'), candidates, t('local.rules'), t('local.close')];
                const treeActions = [t('local.git'), t('local.conventions'), t('local.editConventions'), t('local.prepare'), t('localCheck.entry.new')];
                const action = await choose(t('local.menu', { project: project.id, root: project.sourceRoot }) +
                    (available ? '' : '\n' + t('local.sourceUnavailable')),
                    available ? [...treeActions, ...readOnly] : readOnly);
                if (!action || action === t('local.close'))
                    return completed ? 'completed' : 'cancelled';
                if (action === t('local.rules')) {
                    const saved = await inspectRuntimeConfiguration(c.applicationHome(), c.listProjects().map(p => p.sourceRoot));
                    guard();
                    const view = await inspectLocalConfiguration({
                        project, protection: c.inspectProjectProtection(project.id), runtimeConfiguration: saved,
                    });
                    guard();
                    completed = true;
                    await show(t('local.rules'), localRulesSummary(view, c.options.runtimeProfile, hasSource(), locale));
                    continue;
                }
                if (action === t('localCheck.entry.retained')) {
                    const outcome = await checks.browse();
                    if (outcome)
                        return outcome;
                    continue;
                }
                if (action === candidates) {
                    await evidence.browse();
                    continue;
                }
                guardSource();
                if (action === t('local.conventions')) {
                    await show(t('localConventions.inspect'),
                        localConventionsSummary(new ApplicationLocalConventions(c).inspect(project.id), locale));
                    continue;
                }
                if (action === t('local.editConventions')) {
                    await editConventions(new ApplicationLocalConventions(c));
                    continue;
                }
                if (action === t('local.git')) {
                    await withGit(guardSource, async binary => {
                        const result = await observe(signal => inspectProjectCheckout(c, project, binary, signal));
                        if (!result) return;
                        guardSource();
                        completed = true;
                        await show(t('local.gitTitle'), localGitSummary(result, locale));
                    });
                    continue;
                }
                if (action === t('local.prepare')) {
                    if (!await reviewPreparation()) continue;
                } else if (action !== t('localCheck.entry.new')) {
                    throw Error('Unknown local action');
                }
                const outcome = await checks.newCheck();
                if (typeof outcome === 'string') return outcome;
                completed = outcome || completed;
            }
        }
    }];
    return {
        commands: trackCommands(commands),
        async close() {
            closing = true;
            abort.abort(Error('Local UI closing'));
            await drain();
        }
    };
}
