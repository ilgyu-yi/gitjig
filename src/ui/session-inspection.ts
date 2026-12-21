import type { Controller } from '../controller/controller.js';
import { showInspectionText, type ReviewPageHost } from './exact-review.js';
import { translator, type UiLocale } from './i18n.js';
import { escapeDisplayControls } from './inspection-text.js';
import { recordedSessionUsage } from './session-usage.js';

export interface SessionInspectionHost extends ReviewPageHost {
    controller: Controller;
    isCurrent(target: string): boolean;
    locale(target: string): UiLocale;
}

export async function showSessionInspection(host: SessionInspectionHost, target: string): Promise<void> {
    const c = host.controller;
    const locale = host.locale(target), t = translator(locale);
    const view = c.inspectConversation(target), choice = c.getConversationModelChoice(target);
    const language = c.getConversationLanguage(target), live = c.getNativeHandle(target);
    const fresh = () => {
        const current = c.inspectConversation(target);
        if (!host.isCurrent(target) || current.generation !== view.generation || current.historyRef !== view.historyRef ||
            current.nativeSessionId !== view.nativeSessionId || current.projectId !== view.projectId || current.deleted || current.archived ||
            c.getConversationModelChoice(target).revision !== choice.revision || c.getConversationLanguage(target).revision !== language.revision ||
            c.getNativeHandle(target) !== live)
            throw Error(t('session.sourceChanged'));
    };
    fresh();
    const history = await c.getConversationHistory(target);
    fresh();

    const none = t('value.none'), notCreated = t('session.notCreated');
    const model = choice.kind === 'unbound' ? t('value.unselected')
        : `${choice.provider}/${choice.modelId} · ${choice.kind === 'managed' ? choice.thinkingLevel : t('session.external')}`;
    const rows = [
        t('session.identity', { id: view.conversationId, generation: view.generation }),
        t('session.name', { value: view.userLabel ?? t('session.derivedName') }),
        t('session.role', { value: view.role ?? none }),
        t('session.state', { value: t(`task.resource.${view.state}`) }),
        t('session.project', { value: view.projectId ?? none }),
        t('session.parent', { value: view.parentId ?? none }),
        t('session.native', { value: view.nativeSessionId ?? notCreated }),
        t('session.history', { value: view.historyRef ? t('session.available') : notCreated }),
        t('session.inputNeeded', { value: t(view.inputNeeded ? 'session.yes' : 'session.no') }),
        t('session.model', { value: model }),
    ];
    const context = c.inspectConversationContext({ conversationId: target, expectedGeneration: view.generation });
    rows.push('', t('session.context'), ...context.rows, '');
    if (history) {
        const stats = recordedSessionUsage(history.sessionManager.getEntries());
        rows.push(t('session.usageScope'),
            t('session.messages',
                {
                    total: stats.totalMessages, user: stats.userMessages, assistant: stats.assistantMessages, results: stats.toolResults,
                    calls: stats.toolCalls
                }),
            stats.tokens ? t('session.tokens', { ...stats.tokens, read: stats.tokens.cacheRead, write: stats.tokens.cacheWrite })
                : t('session.tokensUnavailable', { reason: t(stats.invalidTokens ? 'session.invalidUsage' : 'session.noUsage') }),
            stats.cost !== undefined ? t('session.cost', { value: stats.cost })
                : t('session.costUnavailable', { reason: t(stats.invalidCost ? 'session.invalidUsage' : 'session.noUsage') }));
    }
    else
        rows.push(t('session.tokensUnavailable', { reason: t('session.noNativeHistory') }));
    if (live) {
        const usage = live.session.getContextUsage();
        rows.push(t('session.liveContext', { used: usage?.tokens ?? t('session.unavailable'), window: usage?.contextWindow ?? t('session.unavailable') }));
    }
    else
        rows.push(t('session.contextUnavailable'));

    const text = rows.map(escapeDisplayControls).join('\n');
    await showInspectionText(host, t('session.title'), text, fresh, t('review.only'), locale);
}
