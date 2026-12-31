import { isAbsolute } from 'node:path';
import { readOwnerJson } from '../app/owner-json.js';
import { isRecommendationBranch, recommendedConfiguration } from '../platform/repository-recommendation.js';
import { parseRepositoryConfigurationProfile, type RepositoryProfile } from '../platform/configuration-session.js';
import { repositoryApiBase } from '../platform/repository-inspect-transport.js';
import { validateGitHubInspectionOwner } from '../platform/github-read-client.js';
import { validateGitHubConfigurationName, validateGitHubConfigurationPath, validateRepositoryIdentityPath, validateRepositoryNamespace } from '../platform/repository-identity.js';
import { selectRepositoryInspection } from '../platform/repository-observation.js';
import { giteaRepositorySettings, giteaProtectionSettings, gitlabRepositorySettings, gitlabProtectionSettings } from '../platform/repository-configuration-profile.js';
import { readSingleLineInput } from './product-input.js';
import { chooseUiItem, type UiChoice, type UiChoiceHost } from './choices.js';
import { translator, uiText, type UiLocale } from './i18n.js';
interface Forms extends UiChoiceHost {
    locale?: UiLocale;
    input(title: string, value: string, description?: string): Promise<string | undefined>;
    guard(): void;
    show(title: string, text: string): Promise<void>;
    submit?(profile: RepositoryProfile): Promise<boolean>;
}
type Provider = 'github' | 'gitea' | 'gitlab';
type ProfileInput = Pick<Forms, 'locale' | 'input' | 'guard'>;
function readField(forms: ProfileInput, title: string, initial: string, validate?: (value: string) => string | undefined, failure?: string) {
    return readSingleLineInput(async (value, issue) => {
        forms.guard();
        const entered = await forms.input(title, value, issue ?? failure);
        forms.guard();
        return entered;
    }, initial, uiText(forms.locale ?? 'en', 'common.singleLine'), validate);
}
// The terminal appends keystrokes to initial text. Keep suggestions out of the editable buffer.
async function readSuggestedField(forms: ProfileInput, title: string, suggestion: string | undefined, validate?: (value: string) => string | undefined) {
    const t = translator(forms.locale ?? 'en');
    const prompt = suggestion === undefined ? title : title + ' · ' + t('repository.profile.blank', { value: suggestion });
    const resolve = (input: string) => input === '' && suggestion !== undefined ? suggestion : input;
    const entered = await readField(forms, prompt, '', value => validate?.(resolve(value)));
    return entered === undefined ? undefined : resolve(entered);
}
function addressField(forms: ProfileInput, title: string, check: (value: string) => void, invalid: string, hint?: string) {
    return readField(forms, title, '', value => {
        try { check(value); }
        catch { return invalid; }
    }, hint);
}

export type RepositoryAddress = Pick<ReturnType<typeof selectRepositoryInspection>, 'provider' | 'apiBase' | 'owner' | 'repository'>;
export async function readRepositoryAddress(forms: ProfileInput, provider: Provider, purpose: 'register' | 'inspect'): Promise<RepositoryAddress | undefined> {
    const t = translator(forms.locale ?? 'en');
    let apiBase = 'https://api.github.com';
    if (provider !== 'github') {
        const suffix = provider === 'gitea' ? '/api/v1' : '/api/v4';
        const entered = await addressField(forms, t('repository.registration.apiBase'), value => repositoryApiBase(provider, value),
            t('repository.registration.invalidBase', { suffix }), t('repository.registration.baseHint', { suffix }));
        if (entered === undefined) return;
        apiBase = repositoryApiBase(provider, entered).href;
    }
    const githubRegistration = provider === 'github' && purpose === 'register';
    const owner = await addressField(forms, t(provider === 'gitlab' ? 'repository.registration.namespace' : 'repository.registration.owner'),
        value => {
            if (provider !== 'github') validateRepositoryNamespace(provider, value);
            else if (githubRegistration) validateGitHubConfigurationName(value);
            else validateGitHubInspectionOwner(value);
        }, t(provider === 'gitlab' ? 'repository.registration.invalidNamespace' :
            githubRegistration ? 'repository.registration.invalidGitHubName' : 'repository.registration.invalidOwner'));
    if (owner === undefined) return;
    const repository = await addressField(forms, t('repository.registration.name'), value => {
        if (provider !== 'github') validateRepositoryIdentityPath(provider, owner, value);
        else if (githubRegistration) validateGitHubConfigurationPath(owner, value);
        else selectRepositoryInspection(provider, owner, value);
    }, t(githubRegistration ? 'repository.registration.invalidGitHubName' : 'repository.registration.invalidName'));
    if (repository === undefined) return;
    return { provider, apiBase, owner, repository };
}
export async function readInspectionTarget(forms: ProfileInput, address: RepositoryAddress) {
    const t = translator(forms.locale ?? 'en');
    const { provider, owner, repository, apiBase } = address;
    const select = (branch: string) => selectRepositoryInspection(provider, owner, repository, provider === 'github' ? undefined : apiBase, branch || undefined);
    const branch = await addressField(forms, t('repository.inspection.branch'), select, t('repository.inspection.invalidBranch'));
    return branch === undefined ? undefined : select(branch);
}

export function readRecommendationBranch(forms: ProfileInput, provider: Provider) {
    const t = translator(forms.locale ?? 'en');
    return readSuggestedField(forms, t('repository.profile.branch'), 'main',
        value => isRecommendationBranch(value, provider) ? undefined : t('repository.profile.invalidBranch', { provider }));
}
export async function importRepositoryProfile(forms: ProfileInput, provider: Provider, projectRoots: () => string[]) {
    const t = translator(forms.locale ?? 'en');
    let previous = '', failure: string | undefined;
    while (true) {
        const file = await readField(forms, t('repository.profile.file'), previous, undefined, failure);
        if (file === undefined) return;
        const roots = projectRoots();
        let profile: RepositoryProfile;
        try {
            profile = parseRepositoryConfigurationProfile(await readOwnerJson(file, roots, 'Repository configuration profile', 32768));
        } catch {
            failure = t('repository.profile.invalidFile', { provider });
            previous = isAbsolute(file) ? file : '';
            continue;
        }
        forms.guard();
        if (('provider' in profile ? profile.provider : 'github') === provider) return profile;
        failure = t('repository.profile.wrongProvider', { provider });
        previous = file;
    }
}
type Field = {
    path: string;
    kind: 'boolean' | 'text' | 'number' | 'list' | 'enum';
    values?: string[];
    required?: boolean;
    max?: number;
    min?: number;
    numeric?: boolean;
};
const read = (value: any, path: string): unknown => path.split('.').reduce((node, key) => node?.[key], value);
function set(value: any, path: string, next: unknown) {
    const keys = path.split('.');
    let node = value;
    for (const key of keys.slice(0, -1))
        node = node[key] ??= {};
    if (next === undefined)
        delete node[keys.at(-1)!];
    else
        node[keys.at(-1)!] = next;
}
function fields(provider: Provider): Field[] {
    if (provider === 'github')
        return [
            { path: 'ruleset.name', kind: 'text', required: true },
            { path: 'ruleset.enforcement', kind: 'enum', values: ['active', 'disabled'], required: true },
            { path: 'ruleset.pullRequest.approvingCount', kind: 'number', required: true, max: 10 },
            ...['dismissStale', 'lastPushApproval', 'codeOwner', 'threadResolution'].map(key => ({ path: 'ruleset.pullRequest.' + key, kind: 'boolean' as const, required: true })),
            ...['nonFastForward', 'deletion'].map(key => ({ path: 'ruleset.' + key, kind: 'boolean' as const, required: true })),
            ...['merge', 'squash', 'rebase'].map(key => ({ path: 'mergeMethods.' + key, kind: 'boolean' as const })),
        ];
    const repository = provider === 'gitea' ? giteaRepositorySettings : gitlabRepositorySettings,
        protection = provider === 'gitea' ? giteaProtectionSettings : gitlabProtectionSettings;
    return [...repository.map(key => ({
        path: 'repository.' + key, kind: key === 'merge_method' || key === 'squash_option'
            ? 'enum' as const
            : 'boolean' as const,
        ...(key === 'merge_method'
            ? { values: ['merge', 'rebase_merge', 'ff'] }
            : key === 'squash_option'
                ? { values: ['never', 'always', 'default_on', 'default_off'] }
                : {})
    })),
    ...protection.map(key => ({
        path: 'protection.fields.' + key, kind: key === 'required_approvals'
            ? 'number' as const
            : key === 'status_check_contexts' ? 'list' as const : 'boolean' as const
    }))];
}
/** Staged known fields only. Omission means unmanaged, never an inferred false/zero. */
export async function editRepositoryProfile(forms: Forms, provider: Provider, branch: string,
    mode: 'update' | 'create' = 'update'): Promise<RepositoryProfile | undefined> {
    const profile: any = structuredClone(recommendedConfiguration(branch, provider, mode)), available = fields(provider);
    const t = translator(forms.locale ?? 'en');
    const option = (value: string, label: string): UiChoice => ({ value, label });
    const select = async (title: string, options: UiChoice[]) => {
        forms.guard();
        const value = await chooseUiItem(forms, title, options);
        forms.guard();
        return value;
    };
    if (mode === 'create') {
        if (provider === 'gitea') {
            available.push({ path: 'protection.initial.priority', kind: 'number', required: true, min: 1, max: 100 });
            for (const field of available)
                if (['protection.fields.enable_push', 'protection.fields.block_admin_merge_override'].includes(field.path))
                    field.required = true;
        }
        else if (provider === 'gitlab') {
            for (const key of ['push_access_level', 'merge_access_level', 'unprotect_access_level'])
                available.push({
                    path: 'protection.initial.' + key, kind: 'enum', required: true, numeric: true,
                    values: key === 'unprotect_access_level' ? ['30', '40'] : ['0', '30', '40']
                });
            for (const field of available)
                if (field.path.startsWith('protection.fields.'))
                    field.required = true;
        }
    }
    while (true) {
        const picked = await select(t('repository.profile.title', { provider, branch }), [
            ...available.map(({ path }) => option(path, path + ' · ' + (JSON.stringify(read(profile, path)) ?? t('repository.profile.unmanaged')))),
            option('preview', t('repository.profile.preview')), option('cancel', t('repository.profile.discard'))
        ]);
        if (!picked || picked === 'cancel')
            return;
        if (picked === 'preview') {
            const candidate = structuredClone(profile);
            if (candidate.repository && !Object.keys(candidate.repository).length)
                delete candidate.repository;
            if (candidate.mergeMethods && !Object.keys(candidate.mergeMethods).length)
                delete candidate.mergeMethods;
            if (candidate.protection && !Object.keys(candidate.protection.fields).length)
                delete candidate.protection;
            let validated: RepositoryProfile;
            try {
                validated = parseRepositoryConfigurationProfile(candidate);
            }
            catch (error) {
                await forms.show(t('repository.profile.notReady'), error instanceof Error ? error.message : t('repository.profile.notReady'));
                forms.guard();
                continue;
            }
            if (!forms.submit || await forms.submit(validated))
                return validated;
            continue;
        }
        const field = available.find(row => row.path === picked);
        if (!field)
            throw Error('Profile field selection changed');
        const current = read(profile, field.path);
        const literals = field.kind === 'boolean' ? ['true', 'false'] : field.values;
        const decision = await select(t('repository.profile.value', { field: field.path }), [
            ...literals ? literals.map(value => option(value, value)) : [option('edit', t('repository.profile.editValue'))],
            ...!field.required ? [option('omit', t('repository.profile.omit'))] : [],
            option('keep', t('repository.profile.keep'))
        ]);
        if (!decision || decision === 'keep')
            continue;
        if (decision === 'omit') {
            set(profile, field.path, undefined);
            continue;
        }
        if (field.kind === 'boolean') {
            set(profile, field.path, decision === 'true');
            continue;
        }
        if (field.kind === 'enum') {
            set(profile, field.path, field.numeric ? Number(decision) : decision);
            continue;
        }
        if (field.kind === 'list') {
            const values: string[] = current === undefined ? [] : structuredClone(current as string[]);
            while (true) {
                const selected = await select(t('repository.profile.contexts', { field: field.path }), [
                    ...values.map((context, index) => option('remove:' + index, t('repository.profile.remove', { index, context }))),
                    option('add', t('repository.profile.add')), option('save', t('repository.profile.saveList')),
                    option('cancel', t('repository.profile.cancelList'))
                ]);
                if (!selected || selected === 'cancel')
                    break;
                if (selected === 'save') {
                    set(profile, field.path, values);
                    break;
                }
                if (selected === 'add') {
                    const text = await readField(forms, t('repository.profile.context'), '', value =>
                        !value || Buffer.byteLength(value) > 256 || /[\uD800-\uDFFF]/u.test(value) || values.includes(value) || values.length >= 100
                            ? t('repository.profile.invalidContext') : undefined);
                    if (text !== undefined)
                        values.push(text);
                }
                else values.splice(Number(selected.slice('remove:'.length)), 1);
            }
        }
        else if (field.kind === 'text') {
            const name = await readField(forms, field.path + ' · ' + t('repository.profile.plain'), '');
            if (name) set(profile, field.path, name);
        }
        else {
            const bounds = t('repository.profile.bounds', { min: field.min ?? 0, max: field.max ?? 100 });
            const input = await readSuggestedField(forms, field.path + ' · ' + bounds, current === undefined ? undefined : String(current),
                value => /^(?:0|[1-9][0-9]?|100)$/u.test(value) && Number(value) >= (field.min ?? 0) && Number(value) <= (field.max ?? 100)
                    ? undefined : t('repository.profile.invalidNumber', { range: bounds }));
            if (input !== undefined)
                set(profile, field.path, Number(input));
        }
    }
}
