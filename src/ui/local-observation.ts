import { isAbsolute } from 'node:path';
import type { Controller } from '../controller/controller.js';
import { ControllerError, type Project } from '../controller/types.js';
import { inspectLocalGit, LocalCommitReferenceUnavailable, LocalGitExecutableUnavailable, maximumLocalCommitRefLength } from '../controller/local-git.js';
import { LocalMessageInputUnavailable } from '../controller/local-preparation.js';
import { translator, type UiLocale } from './i18n.js';
import { readSingleLineInput, readSuggestedInput } from './product-input.js';

export function localOperand(locale: UiLocale, input: (title: string, value: string, description?: string) => Promise<string | undefined>) {
    const t = translator(locale);
    return async <T>(kind: 'git' | 'message' | 'commit', title: string, initial: string,
        fresh: () => void, attempt: (value: string) => Promise<T>) => {
        const suggestion = kind === 'git' ? '/usr/bin/git' : kind === 'commit' ? 'HEAD' : undefined;
        let previous = initial, failure: string | undefined;
        while (true) {
            const value = await readSingleLineInput(async (editable, issue) => {
                fresh();
                const entered = suggestion && !editable && !issue && !failure
                    ? await readSuggestedInput({ input }, locale, title, suggestion)
                    : await input(title, editable, issue ?? failure);
                fresh();
                return entered;
            }, previous, t('common.singleLine'), kind === 'commit'
                ? ref => !ref.trim() ? t('localEvidence.commitRefRequired')
                    : ref.length > maximumLocalCommitRefLength ? t('localEvidence.commitRefTooLong', { limit: maximumLocalCommitRefLength }) : undefined
                : file => isAbsolute(file) ? undefined : t('local.absolutePathRequired'));
            if (value === undefined) return;
            fresh();
            try {
                return await attempt(value);
            } catch (error) {
                if (kind === 'message' && error instanceof LocalMessageInputUnavailable) failure = t(`localPreparation.file.${error.issue}`);
                else if (kind === 'git' && error instanceof LocalGitExecutableUnavailable) failure = t('local.gitUnavailable');
                else if (kind === 'commit' && error instanceof LocalCommitReferenceUnavailable)
                    failure = t(error.ambiguous ? 'localEvidence.refAmbiguous' : 'localEvidence.refUnavailable');
                else throw error;
                previous = value;
            }
        }
    };
}

interface LocalObservationHost {
    locale: UiLocale;
    signal: AbortSignal;
    guard(): void;
    notice(message: string): void;
}

// Only this operation's own confirmed stop returns to its menu. Preserve
// shutdown, cleanup uncertainty and the outcome of an already written receipt.
export async function runLocalObservation<T>(host: LocalObservationHost, interrupt: AbortSignal, task: (signal: AbortSignal) => Promise<T>) {
    const t = translator(host.locale);
    const stop = new AbortController();
    const reason = new ControllerError('LOCAL_OBSERVATION_CANCELLED', t('local.stopped'), t('local.retry'));
    const cancel = () => stop.abort(reason);
    if (interrupt.aborted) cancel();
    else interrupt.addEventListener('abort', cancel, { once: true });
    const signal = AbortSignal.any([host.signal, stop.signal]);
    try {
        host.guard();
        signal.throwIfAborted();
        return await task(signal);
    } catch (error) {
        if (host.signal.aborted || error !== reason) throw error;
        host.guard();
        host.notice(reason.message);
        return;
    } finally { interrupt.removeEventListener('abort', cancel); }
}

export function inspectProjectCheckout(c: Controller, project: Project, gitBinary: string, signal: AbortSignal) {
    return inspectLocalGit({
        project, projectRoots: c.listProjects().map(p => p.sourceRoot), installationHome: c.applicationHome(), gitBinary, signal
    });
}
