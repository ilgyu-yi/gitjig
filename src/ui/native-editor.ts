import { CustomEditor, getSelectListTheme } from '@earendil-works/pi-coding-agent';
import { KeybindingsManager, TUI_KEYBINDINGS, setKeybindings, getKeybindings, fuzzyFilter, type KeybindingDefinitions, type KeybindingsConfig, type TUI, type SlashCommand } from '@earendil-works/pi-tui';
import { reachableCompletionCancelKeys } from '../app/keybindings.js';
import { commandNameKeys } from './command-input.js';
export const nativeHostDefinitions: KeybindingDefinitions = { ...TUI_KEYBINDINGS,
    'app.interrupt': { defaultKeys: 'escape', description: 'Interrupt this response (fixed)' },
    'app.exit': { defaultKeys: 'ctrl+d', description: 'Leave with an empty editor (fixed)' },
    'app.tools.expand': { defaultKeys: 'ctrl+o', description: 'Expand tool results (fixed)' },
    'app.clipboard.pasteImage': { defaultKeys: [], description: 'Image input unavailable in this profile' },
};
/** Public facade for CustomEditor's type-only, nominal SDK keybinding class. */
class NativeHostBindings extends KeybindingsManager {
    constructor(config: KeybindingsConfig) { super(nativeHostDefinitions, config); }
    reload(): void { /* The host validates and commits app-owned reloads atomically. */ }
    getEffectiveConfig() { return this.getResolvedBindings(); }
}
export function createNativeEditorFactory(config: KeybindingsConfig = {}) {
    const publicBindings = new NativeHostBindings(config);
    setKeybindings(publicBindings);
    const bindings = publicBindings as unknown as ConstructorParameters<typeof CustomEditor>[2];
    return Object.assign((tui: TUI): CustomEditor => new CustomEditor(tui, { borderColor: text => text, selectList: getSelectListTheme() }, bindings), { bindings });
}
/** Confirm through Pi once, preserve its insertion, and report whether the host should submit.
 * Native submit stays disabled: draft ownership and execution admission belong to the host. */
export function handleHostEditorConfirmation(editor: CustomEditor, data: string, commands: readonly Pick<SlashCommand, 'name'>[]): boolean {
    const keys = getKeybindings(), submit = keys.matches(data, 'tui.input.submit');
    if (!editor.isShowingAutocomplete())
        return submit;
    if (!keys.matches(data, 'tui.select.confirm'))
        return false;
    const text = editor.getExpandedText(), cursor = editor.getCursor();
    const command = !text.includes('\n') && /^\/[^\s/]*$/u.test(text.trimStart()) && cursor.line === 0 && cursor.col === text.length;
    if (!editor.disableSubmit)
        throw new Error('Host editor submission requires preserved native draft');
    const onChange = editor.onChange;
    let notified = false;
    if (onChange) editor.onChange = value => { notified = true; onChange(value); };
    try { editor.handleInput(data); }
    finally { if (onChange) editor.onChange = onChange; }
    const completed = editor.getExpandedText();
    // Pi's slash-name confirmation falls through to disabled submit without onChange.
    // Other completions already notify. Persist each changed insertion exactly once.
    if (!notified && completed !== text) onChange?.(completed);
    if (!submit || !command || editor.isShowingAutocomplete() || completed === text)
        return false;
    const nameQuery = commandNameKeys(text.trimStart().slice(1));
    return fuzzyFilter([...commands], nameQuery, entry => entry.name).some(entry => '/' + entry.name === completed.trim());
}

/** Reflect the live public binding, including application reloads. */
export function submitKeyLabel(): string {
    return getKeybindings().getKeys('tui.input.submit').map(key => key === 'enter' ? 'Enter' : key).join('/');
}
export function completionCancelKeyLabel(): string {
    return reachableCompletionCancelKeys(getKeybindings()).map(key => key === 'escape' ? 'Esc' : key).join('/');
}
