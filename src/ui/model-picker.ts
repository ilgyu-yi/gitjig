import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { translator, type UiLocale } from './i18n.js';
import type { AccountView } from '../app/accounts.js';
import { ApplicationStartup } from '../app/startup.js';
import type { Controller } from '../controller/controller.js';
import type { ConversationModelChoice } from '../controller/model-choice.js';
import { conversationModelReference, directModelAccount, modelRouteDetails, type ExternalModelReference, type ModelCatalogue } from './model-route-presentation.js';
/** Diagnostic actions never enter the model-reference channel. No authentication probe. */
export async function pickApplicationModel(host: UiChoiceHost & {
    controller: Controller;
    locale?: UiLocale;
    externalModel?: ExternalModelReference;
    show?(title: string, text: string): Promise<void>;
}, catalogue: ModelCatalogue, options: {
    guard(): void;
    title: string;
    choice: ConversationModelChoice;
    accounts: readonly AccountView[];
}) {
    const { guard, title, choice, accounts } = options;
    const locale = host.locale ?? 'en', t = translator(locale);
    const diagnostic = t('model.diagnostic');
    const preferred = new Set(accounts.filter(account => account.stored || account.configured).map(account => account.provider));
    const priority = (provider: string) => preferred.has(provider) ? 0 : provider === 'claude-bridge' && catalogue.bridgeCatalogue === 'listed' ? 1 : 2;
    const isDefault = (model: ModelCatalogue['models'][number]) => model.provider === catalogue.default.provider && model.id === catalogue.default.model;
    const ranked = [...catalogue.models].sort((a, b) => priority(a.provider) - priority(b.provider) || Number(isDefault(b)) - Number(isDefault(a)));
    const selectableRoute = ranked.some(model => priority(model.provider) < 2);
    const scoped = ranked.filter(model => priority(model.provider) < 2 || isDefault(model) ||
        choice.kind === 'managed' && model.provider === choice.provider && model.id === choice.modelId);
    const canScope = selectableRoute && scoped.length < ranked.length;
    let allProviders = false;
    const caption = t('model.catalogue', { title });
    const current = t('model.route.current', {model: conversationModelReference(choice, host.externalModel) ?? t('value.unselected')});
    while (true) {
        guard();
        const fullView = canScope && allProviders;
        const shown = canScope && !allProviders ? scoped : ranked;
        const models = shown.map(model => {
            const reference = model.provider + '/' + model.id;
            const account = model.provider === 'claude-bridge' ? t('model.route.bridgeListedUnchecked') : directModelAccount(model.provider, accounts, t).status;
            return { value: 'model:' + reference, label: host.chooseItems ? reference + ' · ' + account : reference };
        });
        models.splice(1, 0,
            ...canScope && !allProviders ? [{value:'all',label:t('model.allProviders')}] : [],
            ...host.show ? [{value:'diagnostic',label:diagnostic}] : []);
        const context = canScope ? t(fullView ? 'model.allProvidersHint' : 'model.configuredHint') :
            !selectableRoute && host.chooseItems ? t(preferred.size ? 'model.route.noListedModels' : 'model.route.noConnectedAccounts') : '';
        const heading = [caption, current, context].filter(Boolean).join('\n');
        const items = [
            ...fullView ? [{value:'back',label:t('model.backToConfigured')}] : [],
            ...models,
            { value: 'cancel', label: t('runtime.cancel') },
        ];
        const opening = fullView ? 'back' : !selectableRoute && host.show ? 'diagnostic' : undefined;
        const selected = await chooseUiItem(host, heading, items, opening);
        guard();
        if ((!selected && fullView) || selected === 'back') { allProviders = false; continue; }
        if (!selected || selected === 'cancel')
            return undefined;
        if (selected === 'all') { allProviders = true; continue; }
        if (selected === 'diagnostic' && host.show) {
            const startup = await ApplicationStartup.open(host.controller).inspect();
            guard();
            await host.show(t('model.routes'), modelRouteDetails(catalogue, choice, accounts, startup, locale, host.externalModel));
            guard();
            continue;
        }
        const reference = selected.startsWith('model:') ? selected.slice('model:'.length) : '';
        if (!shown.some(model => model.provider + '/' + model.id === reference))
            throw Error('Unknown model selection; reopen /model');
        return reference;
    }
}
