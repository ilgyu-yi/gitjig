import type { Controller } from '../controller/controller.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { showReviewText, type ReviewPageHost } from './exact-review.js';
import { hostUiLanguage, resolveUiLanguage, translator } from './i18n.js';
import { quoteText } from './inspection-text.js';
import { readProjectSource, sameProjectDirectory, type ProjectSourceIdentity } from './project-source.js';
export interface IndependentProjectTarget {
    readonly id: string;
    readonly sourceRoot: string;
}
export type NewConversationScope = string | { project: IndependentProjectTarget; validateSource: () => void };
export type CopyableDraft = { kind: 'change' | 'request'; key: string };
export interface RetainedIndependentConversation {
    readonly sourceConversationId: string;
    readonly conversationId: string;
    readonly projectId: string | null;
}
export class IndependentConversationCreated extends Error {
    constructor(message: string, readonly recovery: string, readonly created: RetainedIndependentConversation) {
        super(message);
    }
    readonly code = 'CONVERSATION_CREATED';
}
interface NewConversationHost extends UiChoiceHost, ReviewPageHost {
    hostLanguage?: string;
    controller: Controller;
    isCurrent(target: string): boolean;
    ready(): boolean;
    copyableDraft?(target: string, text: string): CopyableDraft | undefined;
    create(projectId: string | null, validate: () => void, initialDraft?: string): Promise<{
        conversationId: string;
    }>;
    activate(id: string): Promise<void>;
    notice(text: string, wrap?: boolean): void;
}
/** Explicit independent owner context; no history, parentage or work is copied. */
export async function newConversationAction(host: NewConversationHost, scope: NewConversationScope, target: string): Promise<'completed' | 'cancelled'> {
    if (!host.ready())
        return 'cancelled';
    const source = host.controller.inspectConversation(target),
        model = host.controller.getConversationModelChoice(target),
        language = host.controller.getConversationLanguage(target);
    const locale = resolveUiLanguage(language.replyLanguage, host.hostLanguage ?? hostUiLanguage()).locale, t = translator(locale);
    const argument = typeof scope === 'string' ? scope : '';
    const requested = /^project[ \t]+([A-Za-z0-9_-]{1,100})$/u.exec(argument)?.[1];
    if (argument && !requested && !['project', 'root'].includes(argument))
        throw Error(t('newConversation.usage'));
    const projects = requested || (scope === '' && source.projectId) ? host.controller.listProjects() : [];
    let destination = typeof scope !== 'string' ? scope.project : requested ? projects.find(p => p.id === requested) : undefined;
    if (requested && !destination) throw Error(t('newConversation.unknownProject', { project: requested }));
    let directory: ProjectSourceIdentity | undefined;
    let copyDraft = false;
    const draft = scope === '' && source.projectId && !source.role && source.draft.text
        ? host.copyableDraft?.(target, source.draft.text) : undefined;
    const draftProject = draft && projects.find(p => p.id === source.projectId);
    const current = () => {
        const now = host.controller.inspectConversation(target);
        // Independent entry copies no source turns; ordinary response progress
        // does not change the selected scope or the new context's defaults.
        if (!host.isCurrent(target) || now.projectId !== source.projectId || now.archived || now.deleted ||
            host.controller.getConversationLanguage(target).revision !== language.revision ||
            host.controller.getConversationModelChoice(target).revision !== model.revision)
            throw Error(t('newConversation.sourceChanged'));
        if (copyDraft && (!draftProject || now.draft.revision !== source.draft.revision || now.draft.text !== source.draft.text ||
            host.copyableDraft?.(target, source.draft.text)?.kind !== draft?.kind || now.role))
            throw Error(t('newConversation.sourceChanged'));
        if (typeof scope !== 'string')
            scope.validateSource();
        if (!copyDraft && !destination) return;
        const registrations = host.controller.listProjects();
        const registered = (project: IndependentProjectTarget) =>
            registrations.some(p => p.id === project.id && p.sourceRoot === project.sourceRoot);
        if (copyDraft && draftProject && !registered(draftProject) ||
            destination && (!registered(destination) || directory && !sameProjectDirectory(destination.sourceRoot, directory)))
            throw Error(t('project.targetChanged'));
    };
    current();
    let projectId: string | null = null;
    if (destination) {
        projectId = destination.id;
    }
    else if (argument === 'project') {
        if (!source.projectId)
            throw Error(t('newConversation.projectRequired'));
        projectId = source.projectId;
    }
    else if (!argument && source.projectId) {
        const others = projects.filter(p => p.id !== source.projectId);
        const selected = await chooseUiItem(host, t('newConversation.title'), [
            { value: 'project', label: t('newConversation.project', { project: source.projectId }) },
            { value: 'root', label: t('newConversation.root') },
            ...draftProject ? [{
                value: 'copy-change', label: t(draft.kind === 'request' ? 'newConversation.copyRequest' :
                    'newConversation.copyChange', { project: draftProject.id })
            }] : [],
            ...others.length ? [{ value: 'another', label: t('newConversation.another') }] : [],
            ...others.length && draftProject ? [{ value: 'copy-elsewhere', label: t('newConversation.copyElsewhere') }] : [],
            { value: 'cancel', label: t('newConversation.cancel') },
        ]);
        copyDraft = selected === 'copy-change' || selected === 'copy-elsewhere';
        current();
        if (!selected || selected === 'cancel')
            return 'cancelled';
        if (selected === 'another' || selected === 'copy-elsewhere') {
            const value = await chooseUiItem(host, t('newConversation.chooseProject'), [
                { value: 'cancel', label: t('newConversation.cancel') },
                ...others.map(p => ({ value: 'project:' + p.id, label: p.id + ' · ' + quoteText(p.sourceRoot) })),
            ], 'cancel');
            current();
            destination = others.find(p => 'project:' + p.id === value);
            if (!destination) return 'cancelled';
            current();
            projectId = destination.id;
        } else projectId = selected === 'project' || copyDraft ? source.projectId : null;
    }
    if (destination && typeof scope === 'string')
        directory = await readProjectSource(destination.sourceRoot, locale);
    current();
    if (copyDraft && draftProject && destination) {
        const review = t('newConversation.transfer', {
            source: quoteText(draftProject.id), project: quoteText(destination.id), root: quoteText(destination.sourceRoot),
            draft: quoteText(source.draft.text),
        });
        const route = draftProject.id + ' → ' + destination.id;
        if (!await showReviewText(host, t('newConversation.copyElsewhere'), review, current, route, locale, {
            next: t('review.next'), finish: t('newConversation.copyAndOpen'),
        })) return 'cancelled';
    }
    const created = await host.create(projectId, current, copyDraft ? source.draft.text : undefined);
    try {
        current();
        await host.activate(created.conversationId);
        if (!host.isCurrent(created.conversationId))
            throw Error(t('newConversation.activationChanged'));
    }
    catch (error) {
        const message = t('newConversation.createdRecovery', { conversation: created.conversationId }) + ' ' + String(error);
        throw new IndependentConversationCreated(message, t('newConversation.resume', { conversation: created.conversationId }),
            Object.freeze({ sourceConversationId: target, conversationId: created.conversationId, projectId }));
    }
    const project = projectId ?? t('newConversation.unbound');
    const opened = copyDraft && draft?.kind === 'request'
        ? t('newConversation.copiedRequest', { project, key: draft.key })
        : t(copyDraft ? 'newConversation.copiedChange' : 'newConversation.opened', { project });
    if (!destination && !copyDraft)
        host.notice(opened);
    else
        host.notice(opened + '\n' + t('newConversation.returnToSource', { conversation: target }), true);
    return 'completed';
}
