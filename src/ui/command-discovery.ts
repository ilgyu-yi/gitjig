import type { Controller } from '../controller/controller.js';
import { guideTopics, readGuide } from '../app/guide.js';
import { showInspectionText, type ReviewPageHost } from './exact-review.js';
import type { HostCommand, HostCommands } from './host-commands.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { hostUiLanguage, resolveUiLanguage, translator, uiText } from './i18n.js';
interface DiscoveryHost extends UiChoiceHost {
    controller: Controller;
    hostLanguage?: string;
    isCurrent(target: string): boolean;
}
function discoverySource(host: DiscoveryHost, target: string) {
    const c = host.controller, view = c.inspectConversation(target), choice = c.getConversationModelChoice(target);
    const language = c.getConversationLanguage(target);
    const { locale } = resolveUiLanguage(language.replyLanguage, host.hostLanguage ?? hostUiLanguage());
    return {
        locale, t: translator(locale),
        current: () => {
            const now = c.inspectConversation(target);
            return host.isCurrent(target) && now.generation === view.generation && now.projectId === view.projectId &&
                !now.archived && !now.deleted && c.getConversationModelChoice(target).revision === choice.revision &&
                c.getConversationLanguage(target).revision === language.revision;
        }
    };
}

/** Read only bundled text. The guide never interprets examples as commands or opens links. */
export function guideCommand(host: DiscoveryHost & ReviewPageHost): HostCommand {
    return {
        name: 'guide', descriptionId: 'command.description.guide', opensInspection: () => true,
        run: async (_argument, target) => {
            const { locale, t, current } = discoverySource(host, target);
            const fresh = () => {
                if (!current()) throw Error(t('guide.sourceChanged'));
            };
            const chapters = guideTopics.map(value => ({ value, label: t(`guide.topic.${value}`) + ' · ' + value }));
            type Choice = 'close' | typeof guideTopics[number];
            let initial: Choice = 'close';
            for (; ;) {
                const topic: Choice | undefined = await chooseUiItem<Choice>(host, t('guide.title'), [
                    { value: 'close', label: t('guide.close') }, ...chapters
                ], initial);
                fresh();
                if (!topic || topic === 'close')
                    return initial === 'close' ? 'cancelled' : 'completed';
                const markdown = await readGuide(topic).catch(() => { throw Error(t('guide.unavailable', { topic })); });
                fresh();
                await showInspectionText(host, t(`guide.topic.${topic}`), markdown, fresh, t('guide.language'), locale, t('guide.next'));
                initial = topic;
            }
        }
    };
}

/** Reuse the actual slash registry and its original dispatch, including nested outcomes. */
export function commandDiscovery(host: DiscoveryHost & { registry(): HostCommands }): HostCommand {
    return {
        name: 'help', descriptionId: 'command.description.help', run: async (_argument, target, context) => {
            const { locale, t, current } = discoverySource(host, target), registry = host.registry();
            const actions = registry.commands.filter(command => command.name !== 'help').flatMap(command => {
                const name = '/' + command.name;
                const items = [{ value: name, label: name + ' — ' + uiText(locale, command.descriptionId) }];
                for (const action of command.discoveryActions ?? []) {
                    const value = name + ' ' + action.argument;
                    if (!action.argument.trim() || registry.prepare(value)?.name !== command.name)
                        throw Error(t('command.discovery.unavailable'));
                    items.push({ value, label: value + ' — ' + uiText(locale, action.descriptionId) });
                }
                return items;
            });
            const selected = await chooseUiItem(host, t('command.discovery.title'), [
                { value: 'close', label: t('command.discovery.close') },
                ...actions,
            ]);
            if (!current() || host.registry() !== registry)
                throw Error(t('command.discovery.sourceChanged'));
            if (!selected || selected === 'close')
                return 'cancelled';
            const outcome = await registry.execute(selected, target, context);
            if (outcome === 'not-command')
                throw Error(t('command.discovery.unavailable'));
            return outcome;
        }
    };
}
