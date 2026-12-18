/** Fixed Darwin profile; these chords have reliable control-byte transport.
 * Ctrl+G still belongs to native transcript search while that search is open. */
export const commandKeys = ['ctrl+g', 'ctrl+q', 'ctrl+p'] as const;
export type CommandKey = typeof commandKeys[number];
export const defaultCommandKey: CommandKey = 'ctrl+g';
export function isCommandKey(value: string): value is CommandKey {
    return (commandKeys as readonly string[]).includes(value);
}
export function commandKeyLabel(key: CommandKey): string { return `Ctrl+${key.slice(-1).toUpperCase()}`; }

// Plain ASCII names: arrow glyphs have ambiguous width in CJK terminal profiles.
const keyNames: Readonly<Record<string, string>> = {
    escape: 'Esc', esc: 'Esc', enter: 'Enter', return: 'Enter', tab: 'Tab', space: 'Space', backspace: 'Backspace',
    delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End', pageup: 'PgUp', pagedown: 'PgDn',
    up: 'Up', down: 'Down', left: 'Left', right: 'Right', ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt', meta: 'Meta', super: 'Super',
};
/** Human key names for hints; configured binding identifiers stay unchanged. */
export function displayKey(key: string): string {
    const parts = key.endsWith('++') ? [...key.slice(0, -2).split('+'), '+'] : key.split('+');
    return parts.map(part => keyNames[part.toLowerCase()] ?? (part.length === 1 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1))).join('+');
}
export function displayKeys(keys: readonly string[]): string { return keys.map(displayKey).join('/'); }

export const commandMenuLetters = ['c', 'j', 'p', 'd', 's', 'w', 'n', 'r', 'h', 'm', 'l', 'e', 't', 'q'] as const;
export const commandDiscoveryKey = '/';
export const commandMenuHelpKey = '?';
export const commandMenuReservedKeys = [...commandMenuLetters, commandDiscoveryKey, commandMenuHelpKey] as const;
export type ConversationCommand = typeof commandMenuLetters[number] | typeof commandDiscoveryKey | 'recovery';
