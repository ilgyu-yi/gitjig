import { ExtensionInputComponent } from '@earendil-works/pi-coding-agent';
import { Input, Text, getKeybindings, wrapTextWithAnsi, type TUI } from '@earendil-works/pi-tui';
import { chrome } from './chrome.js';
import { displayKeys } from './command-key.js';
import { uiText, type UiLocale } from './i18n.js';
import { quoteText } from './inspection-text.js';

// The SDK form uses two columns of padding, borders, spacing, an input and a key hint.
export function fieldLayout(title: string, issue: string | undefined, size: { columns: number; rows: number }) {
    const height = (text: string) => wrapTextWithAnsi(text, Math.max(1, size.columns - 2)).length;
    return { height, available: size.rows - 10 - height(title) - (issue ? height(issue) : 0) };
}

export function acceptsSingleLineInput(value: string): boolean {
    return !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(value);
}

/** A first entry replaces the suggestion. Keep editable user text for subsequent corrections. */
export async function readSuggestedInput(
    host: {
        input(title: string, value: string, description?: string): Promise<string | undefined>;
        inputSize?(): { columns: number; rows: number };
    },
    locale: UiLocale, title: string, suggestion: string | undefined, description?: string,
    reviewHidden?: (quoted: string) => Promise<boolean>,
) {
    if (!suggestion || !acceptsSingleLineInput(suggestion))
        return host.input(title, '', description);
    const quoted = quoteText(suggestion);
    const hint = uiText(locale, 'common.suggestion', { value: quoted });
    const fits = (text: string) => {
        if (!host.inputSize) return true;
        const { height, available } = fieldLayout(title, undefined, host.inputSize());
        return height(text) <= available;
    };
    const detail = description ? hint + '\n' + description : hint;
    const visible = fits(hint);
    const entered = await host.input(title, '', visible ? fits(detail) ? detail : hint : uiText(locale, 'common.reviewSuggestion'));
    if (entered !== '') return entered;
    if (visible && fits(hint)) return suggestion;
    return await reviewHidden?.(quoted) ? suggestion : undefined;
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
    let warning = false;
    const component = new ExtensionInputComponent(title, undefined, entered => {
        if (!warning)
            submit(entered);
    },
        cancel, { tui, ...(description === undefined ? {} : { description }) });
    if (locale) localizeInputHint(component, locale);
    if (value)
        component.handleInput(`\x1b[200~${value}\x1b[201~`);
    // ProcessTerminal delivers a complete bracketed paste. Every SDK input here
    // is single-line. Reject lossy normalization before it can change the operand.
    const fields = component.children.filter((child): child is Input => child instanceof Input);
    if (fields.length !== 1) throw Error('Expected one public SDK input in the product form');
    const field = fields[0]!, handleInput = component.handleInput.bind(component);
    const issue = new Text(pasteIssue ?? uiText(locale ?? 'en', 'common.singleLine'), 1, 0);
    // Borrow the description row while correction is required so a long
    // project path cannot push the warning or input off a compact screen.
    const index = component.children.indexOf(field);
    const context = description && component.children[index - 2] instanceof Text ? component.children[index - 2] : undefined;
    const position = context ? index - 2 : index;
    component.handleInput = data => {
        const pasted = data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~') ? data.slice(6, -6) : undefined;
        if (pasted !== undefined && !acceptsSingleLineInput(pasted)) {
            if (!warning) component.children.splice(position, context ? 1 : 0, issue);
            warning = true;
            tui.requestRender();
            return;
        }
        const before = field.getValue();
        handleInput(data);
        if (warning && field.getValue() !== before) {
            component.children.splice(position, 1, ...context ? [context] : []);
            warning = false;
            tui.requestRender();
        }
    };
    return component;
}
