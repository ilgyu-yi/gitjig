import { ExtensionInputComponent } from '@earendil-works/pi-coding-agent';
import { Input, Text, getKeybindings, type TUI } from '@earendil-works/pi-tui';
import { chrome } from './chrome.js';
import { displayKeys } from './command-key.js';
import { uiText, type UiLocale } from './i18n.js';
export function acceptsSingleLineInput(value: string): boolean {
    return !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(value);
}

export async function readSingleLineInput(
    open: (value: string, description?: string) => Promise<string | undefined>,
    initial: string, singleLineIssue: string, validate?: (value: string) => string | undefined,
) {
    let value = acceptsSingleLineInput(initial) ? initial : '';
    let issue = value === initial ? undefined : singleLineIssue;
    while (true) {
        const entered = await open(value, issue);
        if (entered === undefined) return;
        if (!acceptsSingleLineInput(entered)) {
            issue = singleLineIssue;
            continue;
        }
        issue = validate?.(entered);
        if (issue === undefined) return entered;
        value = entered;
    }
}

/** The SDK form renders its key hint in English; replace only that public Text child. */
function localizeInputHint(component: ExtensionInputComponent, locale: UiLocale) {
    const children = component.children, field = children.findIndex(child => child instanceof Input);
    const hint = field < 0 ? undefined : children[field + 2];
    if (!(hint instanceof Text)) return;
    const keys = getKeybindings();
    hint.setText(chrome('secondary',
        `${displayKeys(keys.getKeys('tui.select.confirm'))} ${uiText(locale, 'common.confirm')}  ${displayKeys(keys.getKeys('tui.select.cancel'))} ${uiText(locale, 'common.cancel')}`));
}
/** Public paste admission sets the cursor after a literal default, regardless of cursor-key remaps. */
export function productInput(title: string, value: string, submit: (value: string) => void, cancel: () => void, tui: TUI, description?: string,
    pasteIssue?: string, locale?: UiLocale): ExtensionInputComponent {
    if (!acceptsSingleLineInput(value))
        throw Error('This single-line form cannot edit a default containing control characters or line breaks; use the explicit CLI or advanced configuration path');
    let warning: Text | undefined;
    const component = new ExtensionInputComponent(title, undefined, entered => {
        if (!warning)
            submit(entered);
    },
        cancel, { tui, ...(description === undefined ? {} : { description }) });
    if (locale) localizeInputHint(component, locale);
    if (value)
        component.handleInput(`\x1b[200~${value}\x1b[201~`);
    if (pasteIssue) {
        // ProcessTerminal delivers a complete bracketed paste. Inspect its literal
        // payload before the SDK's one-line input can normalize tabs or newlines.
        const fields = component.children.filter((child): child is Input => child instanceof Input);
        if (fields.length !== 1) throw Error('Expected one public SDK input in the product form');
        const field = fields[0]!, handleInput = component.handleInput.bind(component);
        component.handleInput = data => {
            const pasted = data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~') ? data.slice(6, -6) : undefined;
            if (pasted !== undefined && !acceptsSingleLineInput(pasted)) {
                if (!warning) { warning = new Text(pasteIssue, 1, 0); component.addChild(warning); }
                tui.requestRender();
                return;
            }
            // The submit callback stays closed until a real edit or valid paste
            // clears the warning; the SDK still owns confirmation key handling.
            const before = field.getValue();
            handleInput(data);
            if (warning && (pasted !== undefined || field.getValue() !== before)) {
                component.removeChild(warning);
                warning = undefined;
            }
        };
    }
    return component;
}
