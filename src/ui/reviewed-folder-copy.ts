import type { Controller } from '../controller/controller.js';
import { FolderCopyRefused } from '../controller/reviewed-folder-copy.js';
import type { FolderCopyCompatibility } from '../controller/folder-copy-compatibility.js';
import type { SourceSaveHost } from './source-save.js';
import { uiText, type UiLocale } from './i18n.js';
import { chooseUiItem } from './choices.js';
import { showExactInspection, showExactReview, showReviewAction } from './exact-review.js';
import { openCopiedProject, type CopiedProjectEntry } from './copied-project.js';
import { projectDirectoryIdentity } from '../shared/project-directory.js';
import { quoteIdentity } from './inspection-text.js';
import { readSingleLineInput } from './product-input.js';

export function folderCopyLimitation(reason: Exclude<FolderCopyCompatibility, 'supported'>, locale: UiLocale) {
    return {
        title: uiText(locale, 'copy.limits'),
        text: uiText(locale, `copy.compatibility.${reason}`) + '\n\n' + uiText(locale, 'copy.noEffect'),
    };
}

/** Explicit owner action. Opening or reviewing a result cannot start a copy. */
export async function copyReviewedResultFolder(host: SourceSaveHost, controller: Controller, workId: string, historyOnly: boolean,
    followUp?: { target: string; entry: CopiedProjectEntry }) {
    const t = (id: Parameters<typeof uiText>[1], values: Record<string, string | number> = {}) => uiText(host.locale, id, values);
    const fresh = () => { host.signal.throwIfAborted(); host.guard(); };
    const run = <T>(title: string, task: (signal: AbortSignal) => Promise<T>) => host.progress ? host.progress(title, task) : task(host.signal);
    let lastDestination = '';
    if (historyOnly) {
        fresh(); const records = controller.listReviewedFolderCopies(workId);
        await showExactInspection(host, t('copy.history'), { explanation: t('copy.historyHelp'), records }, fresh, t('save.recorded'), host.locale);
        fresh(); return 'completed' as const;
    }
    while (true) {
        fresh(); const history = controller.listReviewedFolderCopies(workId);
        const selected = await chooseUiItem(host, t('copy.title'), [
            { value: 'back', label: t('save.back') }, { value: 'new', label: t('copy.new') },
            ...(history.length ? [{ value: 'history', label: t('copy.history') }] : []),
        ], 'back'); fresh();
        if (!selected || selected === 'back') return 'cancelled' as const;
        if (selected === 'history') {
            await showExactInspection(host, t('copy.history'), { explanation: t('copy.historyHelp'), records: history }, fresh, t('save.recorded'),
                host.locale);
            fresh(); continue;
        }
        if (selected !== 'new') throw Error(t('save.sourceChanged'));
        // This is a display-only complete-manifest profile check. Actual preparation below
        // still authenticates current evidence and bytes after destination selection.
        let compatibility: FolderCopyCompatibility;
        try { compatibility = controller.inspectChangeResult(workId).candidate?.copyCompatibility ?? 'unavailable'; }
        catch { compatibility = 'unavailable'; }
        fresh();
        if (compatibility !== 'supported') {
            const limitation = folderCopyLimitation(compatibility, host.locale);
            await host.show(limitation.title, limitation.text);
            fresh(); continue;
        }
        const destination = await readSingleLineInput(async (value, issue) => {
            fresh();
            const result = await host.input(t('copy.destination'), value, [issue, t('copy.destinationHelp')].filter(Boolean).join('\n'));
            fresh();
            return result;
        }, lastDestination, t('copy.destinationHelp'));
        fresh(); if (destination === undefined) continue;
        lastDestination = destination;
        let prepared: Awaited<ReturnType<Controller['prepareReviewedFolderCopy']>>;
        try {
            prepared = await run(t('copy.preparing'), signal => controller.prepareReviewedFolderCopy({ workId, destination }, { signal, validate: fresh }));
            fresh();
        } catch (error) {
            fresh();
            const reason = error instanceof FolderCopyRefused ? error.reason : 'unknown';
            const explanation = reason === 'capture-limit' ? t('copy.compatibility.capture-limit') : t(`copy.refusal.${reason}`);
            await host.show(t('copy.unavailable'), explanation + '\n\n' + t('copy.noEffect') + '\n\n' +
                t('copy.diagnostics') + '\n' + quoteIdentity(String(error)) +
                (error instanceof Error && error.cause ? '\n' + quoteIdentity(String(error.cause)) : ''));
            fresh(); continue;
        }
        const current = () => { fresh(); prepared.assertCurrent(); };
        if (!await showExactReview(host, t('copy.review'), { meaning: t('copy.meaning'), ...prepared.review }, current, t('save.recorded'), host.locale,
            { next: t('review.next'), finish: t('copy.reviewed') })) { fresh(); continue; }
        current();
        const confirm = await chooseUiItem(host, t('copy.confirm'), [
            { value: 'back', label: t('save.back') }, { value: 'copy', label: t('copy.send') },
        ], 'back'); current();
        if (confirm !== 'copy') continue;
        let result: Awaited<ReturnType<typeof prepared.copy>>;
        try {
            result = await run(t('copy.running'), signal => prepared.copy(signal, fresh));
        } catch (error) {
            if (!prepared.admitted) {
                fresh();
                await host.show(t('copy.notStarted'), t('copy.noEffect') + '\n\n' + t('copy.diagnostics') + '\n' + quoteIdentity(String(error)));
                fresh(); continue;
            }
            // A changed view receives no notice. Its receipt remains on the original work.
            try { fresh(); } catch {
                throw new Error(t('copy.incompleteHelp') + '\n' + quoteIdentity(destination) + '\n' + String(error), { cause: error });
            }
            await host.show(t('copy.incomplete'), t('copy.incompleteHelp') + '\n\n' + quoteIdentity(String(error))); fresh();
            return 'completed' as const;
        }
        try { fresh(); } catch (error) {
            throw new Error(t('copy.complete', { path: quoteIdentity(result.destination) }), { cause: error });
        }
        const message = t('copy.complete', { path: quoteIdentity(result.destination) }) + '\n\n' + t('copy.continue', { work: workId });
        const directory = followUp && projectDirectoryIdentity(result.destination);
        if (followUp && directory) {
            const proceed = await showReviewAction(host, t('copy.completeTitle'), message, t('copy.projectNow'));
            fresh();
            // Only this receipt is in scope. Leaving registration never cancels a completed copy.
            if (proceed) {
                const outcome = await openCopiedProject({ ...host, controller }, followUp.entry, followUp.target,
                    workId, [result], host.locale, fresh, directory);
                if (outcome === 'completed') return outcome;
                fresh();
            }
        } else {
            await host.show(t('copy.completeTitle'), message);
            fresh();
        }
        host.notice(t('copy.receipt', { work: workId }));
        return 'completed' as const;
    }
}
