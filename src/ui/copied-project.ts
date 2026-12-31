import { basename } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Controller } from '../controller/controller.js';
import type { FolderCopyReceipt } from '../controller/reviewed-folder-copy.js';
import { ControllerError } from '../controller/types.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { showReviewAction, type ReviewPageHost } from './exact-review.js';
import { translator, type UiLocale } from './i18n.js';
import { quoteText } from './inspection-text.js';
import { IndependentConversationCreated, type CopyableDraft, type IndependentProjectTarget } from './new-conversation.js';
import { projectDirectory, projectIdIssue, sameProjectDirectory, suggestProjectId, type ProjectSourceIdentity } from './project-source.js';
import { acceptsSingleLineInput, readSuggestedInput } from './product-input.js';

export interface CopiedProjectEntry {
    copyableDraft?(target: string, text: string): CopyableDraft | undefined;
    input(title: string, value: string, description?: string): Promise<string | undefined>;
    notice(text: string): void;
    openProject(target: string, project: IndependentProjectTarget, validateSource: () => void): Promise<'completed' | 'cancelled'>;
}

/** A historical copy supplies a path suggestion. Only today's directory and
 * registration can be selected for development in an independent conversation. */
export async function openCopiedProject(host: UiChoiceHost & ReviewPageHost & { controller: Controller }, entry: CopiedProjectEntry,
    target: string, workId: string, records: readonly FolderCopyReceipt[], locale: UiLocale, guard: () => void,
    reviewedDirectory?: ProjectSourceIdentity) {
    const c = host.controller, t = translator(locale);
    const back = { value: 'back', label: t('result.back') };
    const copies = records.filter(r => r.workId === workId && r.state === 'COPIED');
    guard();
    if (!copies.length || c.inspectConversation(target).role) throw Error(t('result.changed'));
    const selected = copies.length === 1 ? copies[0]!.id : await chooseUiItem(host, t('copy.projectChoose'), [
        back, ...copies.map(copy => ({ value: copy.id, label: `#${copy.id.slice(-6)} · ${quoteText(copy.destination)}` })),
    ], 'back');
    guard();
    const copy = copies.find(item => item.id === selected);
    if (!copy) return 'cancelled' as const;
    const sourceRoot = copy.destination;
    const original = () => {
        guard();
        if (c.inspectConversation(target).role || !c.listReviewedFolderCopies(workId).some(row => isDeepStrictEqual(row, copy)))
            throw Error(t('result.changed'));
    };
    original();
    const directory = reviewedDirectory ?? await projectDirectory(sourceRoot);
    const current = () => {
        original();
        if (!directory || !sameProjectDirectory(sourceRoot, directory))
            throw Error(t('copy.projectUnavailable', { path: quoteText(sourceRoot) }));
    };
    current();
    const projects = c.listProjects(), matches = projects.filter(p => p.sourceRoot === sourceRoot);
    let id: string;
    if (matches.length) {
        const value = matches.length === 1 ? 'project:' + matches[0]!.id : await chooseUiItem(host, t('copy.projectRegistered'), [
            back, ...matches.map(project => ({ value: 'project:' + project.id, label: project.id })),
        ], 'back');
        current();
        const selectedProject = matches.find(project => 'project:' + project.id === value);
        if (!selectedProject) return 'cancelled' as const;
        id = selectedProject.id;
    } else {
        const suggestion = suggestProjectId(basename(sourceRoot), projects);
        let previous = '', problem: string | undefined;
        while (true) {
            const answer = problem
                ? await entry.input(t('project.id'), previous, problem)
                : await readSuggestedInput(entry, locale, t('project.id'), suggestion, t('copy.projectIdHelp', { path: quoteText(sourceRoot) }));
            current();
            if (answer === undefined) return 'cancelled' as const;
            id = answer.trim();
            problem = projectIdIssue(id, projects, locale);
            if (!problem) break;
            previous = acceptsSingleLineInput(answer) ? id : '';
        }
    }
    const project = { id, sourceRoot };
    const review = t('copy.projectReview', {
        project: id, path: quoteText(sourceRoot), work: quoteText(workId), candidate: quoteText(copy.candidateVersion), receipt: copy.id,
    });
    const registering = !matches.length;
    const source = c.inspectConversation(target);
    const draft = source.projectId && source.projectId !== id && source.draft.text
        ? entry.copyableDraft?.(target, source.draft.text) : undefined;
    const independent = [draft && t('copy.projectDraft', {
        key: draft.key, action: t('newConversation.copyElsewhere'),
    }), t('copy.projectIndependent')].filter(Boolean).join('\n');
    const approved = await showReviewAction(host, t('copy.project'), review + '\n\n' +
        (registering ? t('copy.projectRegistration') : independent), t(registering ? 'copy.projectRegister' : 'copy.projectOpen'));
    current();
    if (!approved) return 'cancelled' as const;
    if (registering) {
        await c.registerProject(project, () => {
            current();
            if (c.listProjects().some(p => p.id === id || p.sourceRoot === sourceRoot)) throw Error(t('project.targetChanged'));
        });
    }
    const registered = () => {
        current();
        if (!c.listProjects().some(p => p.id === id && p.sourceRoot === sourceRoot)) throw Error(t('project.targetChanged'));
    };
    const retained = t('project.registered', { id, path: quoteText(sourceRoot) });
    try {
        registered();
        if (registering) {
            const open = await chooseUiItem(host, retained + '\n' + independent, [
                { value: 'back', label: t('copy.projectKeep') }, { value: 'open', label: t('copy.projectOpen') },
            ], 'back');
            registered();
            if (open !== 'open') {
                entry.notice(retained);
                return 'completed' as const;
            }
        }
        const outcome = await entry.openProject(target, project, registered);
        if (registering && outcome === 'cancelled') {
            registered();
            entry.notice(retained);
            return 'completed' as const;
        }
        return outcome;
    } catch (error) {
        if (!registering || error instanceof IndependentConversationCreated) throw error;
        throw new ControllerError('PROJECT_REGISTERED_NOT_ATTACHED', retained, t('copy.projectRetained') + '\n' + String(error));
    }
}
