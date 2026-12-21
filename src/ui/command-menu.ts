import { uiText, type UiLocale } from './i18n.js';
import { matchesCommandLetter, matchesHostKey } from './command-input.js';
import { chrome } from './chrome.js';
import { getSelectListTheme } from '@earendil-works/pi-coding-agent';
import { Container, SelectList, Text, matchesKey, getKeybindings, isKeyRelease, isKeyRepeat } from '@earendil-works/pi-tui';
import {
    commandDiscoveryKey, commandKeyLabel, displayKeys, commandMenuHelpKey, commandMenuLetters, defaultCommandKey, type CommandKey,
    type ConversationCommand
} from './command-key.js';
/** Single-key commands are accepted only inside this explicit modal menu. */
export class CommandMenu extends Container {
    private readonly hint: Text;
    private list: SelectList;
    private readonly commands: readonly ConversationCommand[];
    private readonly items: { value: string; label: string }[];
    private visible: number;
    constructor(private readonly choose: (key: ConversationCommand) => void, private readonly cancel: () => void,
        private readonly commandKey: CommandKey = defaultCommandKey, private readonly locale: UiLocale = 'en', recoveryLabel?: string,
        private readonly terminalRows: () => number = () => 24) {
        super();
        const bindings = getKeybindings();
        this.hint = new Text(chrome('secondary',
            uiText(locale, 'command.hint',
                {
                    up: displayKeys(bindings.getKeys('tui.select.up')), down: displayKeys(bindings.getKeys('tui.select.down')),
                    confirm: displayKeys(bindings.getKeys('tui.select.confirm')), key: commandKeyLabel(commandKey)
                })),
            0, 0);
        this.addChild(new Text(chrome('active', uiText(locale, 'command.title', { key: commandKeyLabel(commandKey) })), 0, 0));
        this.commands = recoveryLabel ? ['recovery', ...commandMenuLetters] : commandMenuLetters;
        this.items = [
            ...(recoveryLabel ? [{ value: 'recovery', label: recoveryLabel }] : []),
            ...commandMenuLetters.map(key => ({ value: key, label: `${key} ${uiText(locale, `command.${key}`)}` })),
        ];
        this.visible = this.rowsFor();
        this.list = this.createList(this.visible);
        this.addChild(this.list);
        this.addChild(this.hint);
    }
    // A standard 24-row terminal keeps the compact list beside the protected pane chrome; taller terminals show more letters.
    private rowsFor(): number {
        const rows = this.terminalRows();
        return Math.min(this.commands.length, Math.max(4, (Number.isFinite(rows) ? rows : 24) - 24));
    }
    private createList(visible: number): SelectList {
        const list = new SelectList(this.items, visible, getSelectListTheme());
        list.onSelect = item => this.choose(item.value as ConversationCommand);
        list.onCancel = this.cancel;
        return list;
    }
    override render(width: number): readonly string[] {
        // A resize while the menu is open follows the current height, keeping the selected command.
        const visible = this.rowsFor();
        if (visible !== this.visible) {
            const selected = this.list.getSelectedItem();
            const replacement = this.createList(visible);
            replacement.setSelectedIndex(Math.max(0, this.items.findIndex(item => item.value === selected?.value)));
            this.children[this.children.indexOf(this.list)] = replacement;
            this.list = replacement;
            this.visible = visible;
        }
        return super.render(width);
    }
    handleInput(data: string): void {
        if (isKeyRelease(data)) return;
        const repeat = isKeyRepeat(data);
        if (!repeat) {
            if (matchesHostKey(data, this.commandKey) || matchesKey(data, 'escape')) {
                this.cancel();
                return;
            }
            if (matchesKey(data, commandDiscoveryKey)) {
                this.choose(commandDiscoveryKey);
                return;
            }
            const command = commandMenuLetters.find(key => matchesCommandLetter(data, key));
            if (command) {
                this.choose(command);
                return;
            }
            if (matchesKey(data, commandMenuHelpKey)) {
                this.hint.setText(chrome('secondary', uiText(this.locale, 'command.help', { key: commandKeyLabel(this.commandKey) })));
                return;
            }
        }
        const bindings = getKeybindings();
        if (bindings.matches(data, 'tui.select.pageUp') || bindings.matches(data, 'tui.select.pageDown')) {
            const selected = this.list.getSelectedItem();
            if (selected)
                this.list.setSelectedIndex(this.commands.findIndex(key => key === selected.value) + (bindings.matches(data, 'tui.select.pageUp') ? -this.visible : this.visible));
            return;
        }
        const selectionKeys = repeat ? ['tui.select.up', 'tui.select.down'] as const :
            ['tui.select.up', 'tui.select.down', 'tui.select.confirm', 'tui.select.cancel'] as const;
        if (selectionKeys.some(key => bindings.matches(data, key))) {
            this.list.handleInput(data);
            return;
        }
        if (!repeat)
            this.hint.setText(chrome('attention', uiText(this.locale, 'command.unknown')));
    }
}
