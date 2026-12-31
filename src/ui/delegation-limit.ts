import { isDelegationLimit } from '../shared/delegation.js';
import { translator, type UiLocale } from './i18n.js';
import { readSingleLineInput } from './product-input.js';

interface Host {
    locale?: UiLocale;
    input(title: string, value: string, description?: string): Promise<string | undefined>;
}

/** The suggested ceiling is a blank-entry shortcut, never a prefix of the owner's number. */
export async function readDelegationLimit(host: Host, kind: 'integration' | 'handoff', fresh: () => void) {
    const t = translator(host.locale ?? 'en');
    const title = t(kind === 'integration' ? 'delegation.integrationLimit' : 'delegation.handoffLimit');
    const suggested = kind === 'integration' ? '4' : '1';
    const hint = t('allowance.default', { value: suggested, maximum: 100 });
    const entered = await readSingleLineInput(async (value, issue) => {
        fresh();
        const input = await host.input(title, value, issue ?? hint);
        fresh();
        return input;
    }, '', t('common.singleLine'), value => {
        if (value === '' || (/^[1-9][0-9]{0,2}$/u.test(value) && isDelegationLimit(Number(value)))) return;
        return t('delegation.invalidLimit');
    });
    return entered === undefined ? undefined : Number(entered || suggested);
}
