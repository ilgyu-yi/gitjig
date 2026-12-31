import { localConventionListLimit, validateLocalConventions, type LocalConventions } from '../app/local-conventions.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { showInspectionText, type ReviewPageHost } from './exact-review.js';
import { translator, type UiLocale } from './i18n.js';
import { escapeDisplayControls, escapeJsonControls, quoteText } from './inspection-text.js';
import { readSingleLineInput } from './product-input.js';

interface Forms extends UiChoiceHost, ReviewPageHost {
    input(title: string, value: string, issue?: string): Promise<string | undefined>;
    guard(): void;
}
const fields = ['protectedBranches', 'branchPrefixes', 'commitTypes', 'subjectMaxLength', 'requireBody'] as const;

/** Only an explicit save passes the staged values to the revision-bound writer. */
export async function editLocalConventions(forms: Forms, initial: LocalConventions, revision: number, locale: UiLocale = 'en') {
    const staged = structuredClone(initial), t = translator(locale);
    const lineIssue = t('common.singleLine');
    const read = (title: string, initial: string, validate: (value: string) => string | undefined) =>
        readSingleLineInput(async (value, issue) => {
            forms.guard();
            const entered = await forms.input(title, value, issue);
            forms.guard();
            return entered;
        }, initial, lineIssue, validate);
    const yes = t('localConventions.required'), no = t('localConventions.optional');
    const title = t('localConventions.staged', { revision }), preview = t('localConventions.preview');
    while (true) {
        forms.guard();
        const settings = fields.map(key => {
            const name = t(`localConventions.${key}`), value = staged[key];
            const text = typeof value === 'boolean' ? value ? yes : no : escapeJsonControls(JSON.stringify(value));
            const selectedContext = Array.isArray(value) && value.length ? value.map(quoteText).join('\n') : text;
            return { value: key, label: name + ' · ' + text, selectedContext, name };
        });
        const key = await chooseUiItem<typeof fields[number] | 'preview' | 'save' | 'cancel'>(forms, title, [
            ...settings, { value: 'preview', label: preview }, { value: 'save', label: t('localConventions.save') },
            { value: 'cancel', label: t('localConventions.cancel') }
        ]);
        forms.guard();
        if (!key || key === 'cancel')
            return;
        if (key === 'preview') {
            const text = settings.map(row => row.name + '\n' + row.selectedContext).join('\n\n');
            await showInspectionText(forms, preview, text, forms.guard, title, locale);
            continue;
        }
        if (key === 'save')
            return validateLocalConventions(staged);
        const label = t(`localConventions.${key}`);
        if (key === 'requireBody') {
            const keep = t('localConventions.keep');
            const selected = await forms.choose(label, [yes, no, keep]);
            forms.guard();
            if (selected === yes || selected === no)
                staged[key] = selected === yes;
            else if (selected && selected !== keep)
                throw Error(t('localConventions.changed'));
            continue;
        }
        if (key === 'subjectMaxLength') {
            const value = await read(t('localConventions.number', { label, current: staged[key] }), '', text =>
                text === '' || (/^[1-9][0-9]{0,2}$/u.test(text) && Number(text) <= 256) ? undefined : t('localConventions.numberIssue'));
            if (value)
                staged[key] = Number(value);
            continue;
        }
        const list = [...staged[key]];
        while (true) {
            const full = list.length >= localConventionListLimit;
            const rows = list.map((value, index) => ({
                value: String(index), label: t('localConventions.remove', { index, value: escapeDisplayControls(value) }),
                selectedContext: quoteText(value)
            }));
            const title = full ? t('localConventions.full', { label, count: list.length }) : t('localConventions.literals', { label });
            const picked = await chooseUiItem(forms, title, [
                ...rows, ...(full ? [] : [{ value: 'add', label: t('localConventions.add') }]),
                { value: 'apply', label: t('localConventions.applyList') }, { value: 'back', label: t('localConventions.cancelList') }
            ]);
            forms.guard();
            if (!picked || picked === 'back')
                break;
            if (picked === 'apply') {
                staged[key] = list;
                break;
            }
            if (picked === 'add') {
                const value = await read(t('localConventions.literal', { label }), '', text => {
                    if (list.includes(text)) return t('localConventions.duplicate');
                    try {
                        validateLocalConventions({ ...staged, [key]: [...list, text] });
                    } catch {
                        return t(key === 'commitTypes' ? 'localConventions.typeIssue' : 'localConventions.literalIssue');
                    }
                });
                if (value !== undefined)
                    list.push(value);
            } else list.splice(Number(picked), 1);
        }
    }
}
