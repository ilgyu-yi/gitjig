import { uiText, type UiLocale } from './i18n.js';
import type { ConversationView } from '../controller/interaction-types.js';
import { matchesExternalModel, type ConversationModelChoice } from '../controller/model-choice.js';
import { providerLoginCommand } from './model-route-presentation.js';
import { quoteIdentity } from './inspection-text.js';
interface EntrySetup {
    runtime: boolean;
    bridge: boolean;
    managed: boolean;
    account?: 'present' | 'missing' | 'unavailable';
    externalModel?: {
        provider: string;
        modelId: string;
    };
}
interface EntryIssue {
    kind: 'setup' | 'recovery';
    message: string;
    cause?: 'model' | 'external' | 'bridge' | 'account' | 'config' | 'runtime';
    provider?: string;
    repair?: 'runtime';
}
export function isCommandDraft(text: string): boolean {
    const trimmed = text.trimStart();
    return trimmed.startsWith('/') && !trimmed.startsWith('//');
}
export function isPlainRequest(text: string): boolean {
    const trimmed = text.trimStart();
    return !!trimmed.trim() && !trimmed.startsWith('!') && !isCommandDraft(text);
}
export function entrySetupSummary(issue: EntryIssue, locale: UiLocale): string {
    if (issue.kind !== 'setup' || !issue.cause) return issue.message;
    if (issue.cause === 'account') return issue.provider === undefined ? issue.message :
        uiText(locale, 'entrySetup.account', { provider: quoteIdentity(issue.provider, 256) });
    return uiText(locale, `entrySetup.${issue.cause}`);
}
/** Known metadata only; no issue does not establish execution eligibility. */
export function entryIssues(view: ConversationView, choice: ConversationModelChoice, setup: EntrySetup, locale: UiLocale = 'en'): EntryIssue[] {
    if (view.role || ['QUEUED', 'RUNNING', 'SETTLING'].includes(view.state))
        return [];
    if (view.state === 'UNKNOWN')
        return [{ kind: 'recovery', message: uiText(locale, 'blocker.unknown') }];
    const issues: EntryIssue[] = [];
    if (!setup.managed) {
        if (choice.kind === 'unbound' && !setup.externalModel)
            issues.push({ kind: 'setup', cause: 'model', message: uiText(locale, 'blocker.model') });
        else if (choice.kind === 'legacy-external' && !matchesExternalModel(choice, setup.externalModel))
            issues.push({ kind: 'setup', cause: 'external', message: uiText(locale, 'blocker.external') });
        else if (choice.kind === 'managed' && choice.provider === 'claude-bridge' && !setup.bridge)
            issues.push({ kind: 'setup', cause: 'bridge', message: uiText(locale, 'blocker.bridge') });
        else if (choice.kind === 'managed' && choice.provider !== 'claude-bridge' && setup.account === 'missing')
            issues.push({
                kind: 'setup', cause: 'account', provider: choice.provider,
                message: uiText(locale, 'blocker.account', { command: providerLoginCommand(choice.provider) })
            });
        else if (choice.kind === 'managed' && choice.provider !== 'claude-bridge' && setup.account === 'unavailable')
            issues.push({ kind: 'setup', cause: 'config', message: uiText(locale, 'blocker.config') });
    }
    if (view.projectId && !setup.runtime)
        issues.push({ kind: 'setup', cause: 'runtime', message: uiText(locale, 'blocker.runtime'), repair: 'runtime' });
    return issues;
}
