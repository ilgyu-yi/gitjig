import type { ApplicationLocalConventions } from '../app/local-conventions.js';
import type { inspectLocalGit } from '../controller/local-git.js';
import type { inspectLocalConfiguration } from '../controller/local-inspection.js';
import type { RuntimeProfile } from '../controller/types.js';
import type { prepareLocalChange } from '../controller/local-preparation.js';

import { appendObservation, escapeDisplayControls, quoteIdentity, summarizeRows } from './inspection-text.js';
import { translator, type UiLocale } from './i18n.js';

type LocalRules = Awaited<ReturnType<typeof inspectLocalConfiguration>>;

/** Saved settings describe the next launch. Only the open menu's original tree and active route can be used here. */
export function localRulesSummary(view: LocalRules, active: RuntimeProfile | undefined, hasSource: boolean, locale: UiLocale): string {
    const t = translator(locale), [capture, criteria] = view.discoveredRules;
    const { configuredRuntime: saved, runtimeConfiguration, protectedSubpaths: policy } = view.enforcement;
    const available = hasSource && view.source.state === 'matches-registration';
    const next = !available ? 'local.sourceUnavailable' : active ? 'localRules.preflight'
        : runtimeConfiguration.state === 'unavailable' ? 'localRules.inactive' : 'localRules.setup';
    const paths = policy.protectedPaths.map(name => quoteIdentity(name));
    const activeRuntime = active ? { dockerBinary: active.dockerBinary, dockerContext: active.dockerContext, image: active.image } : null;
    return appendObservation([
        t('localGit.project', { project: quoteIdentity(view.projectId) }),
        t(next),
        t('localRules.scope'),
        t('localRules.isolation'),
        '', t('localRules.capture', capture.values),
        policy.configured ? t('localRules.protected', { revision: policy.revision, count: paths.length }) : t('localRules.unconfigured'),
        ...(paths.length ? [summarizeRows(paths)] : []),
        t('localRules.bindings', { count: policy.boundRuns.length }),
        t('localRules.protectionUpdate'),
        '', ...(active ? [t('localRules.active', { context: quoteIdentity(active.dockerContext) })] :
            !available ? [t('localRules.inactive')] : []),
        saved ? t('localRules.saved', { context: quoteIdentity(saved.dockerContext) }) :
            t(runtimeConfiguration.state === 'unavailable' ? 'localRules.savedUnavailable' : 'localRules.unsaved'),
        t('localGit.source', { source: quoteIdentity(view.sourceRoot) }),
        t('localRules.criteria', { hash: criteria.hash }),
    ].join('\n'), {
        projectId: view.projectId, sourceRoot: view.sourceRoot, discoveredRules: view.discoveredRules,
        protectedSubpaths: policy, activeRuntime, savedRuntime: saved, savedConfiguration: runtimeConfiguration,
    }, t('localRules.full'));
}

type GitObservation = Awaited<ReturnType<typeof inspectLocalGit>>;
function changes(rows: GitObservation['changes'], locale: UiLocale = 'en'): string {
    const t = translator(locale);
    const changeName = (status: string) => ({
        M: t('localGit.modified'), A: t('localGit.added'), D: t('localGit.deleted'), R: t('localGit.renamed'),
        C: t('localGit.copied'), T: t('localGit.typeChanged'), U: t('localGit.unmerged')
    })[status] ?? status;
    if (!rows.length) return t('localGit.noChanges');
    return summarizeRows(rows.map(row => {
        const states = row.kind === 'untracked' ? [t('localGit.untracked')] : row.kind === 'unmerged' ? [t('localGit.conflict')] : [
            ...(row.index !== '.' ? [t('localGit.staged', { change: changeName(row.index) })] : []),
            ...(row.worktree !== '.' ? [t('localGit.unstaged', { change: changeName(row.worktree) })] : []),
        ];
        return `${states.join(' · ')}: ${quoteIdentity(row.path)}${row.originalPath === undefined ? '' : ' ← ' + quoteIdentity(row.originalPath)}`;
    }));
}

export function localGitSummary(value: GitObservation, locale: UiLocale = 'en'): string {
    const t = translator(locale);
    const branch = value.detached ? t('localGit.detached') : quoteIdentity(value.branch);
    return appendObservation([
        t('localGit.title'),
        t('localGit.project', { project: quoteIdentity(value.projectId) }),
        t('localGit.branch', { branch }) + (value.head === '(initial)' ? t('localGit.initial') : ''),
        ...value.head === '(initial)' ? [] : [t('localGit.head', { commit: value.head })],
        t('localGit.source', { source: quoteIdentity(value.sourceRoot) }),
        t('localGit.upstream', { upstream: value.upstream === null ? t('localGit.none') : quoteIdentity(value.upstream) + t('localGit.localOnly') }),
        '', changes(value.changes, locale), '',
        t(value.changes.length ? 'localGit.nextChanges' : 'localGit.nextClean'),
        t('localGit.scope'),
        '', t('localGit.recent'),
        value.commits.length
            ? summarizeRows(value.commits.map(commit => `${commit.commit} · ${quoteIdentity(commit.subject, 1024)} · ${quoteIdentity(commit.author, 512)}`),
                4000)
            : t('localGit.noCommits'),
        '', t('localGit.observed', { at: value.observedAt }),
    ].join('\n'), value);
}

export function localConventionsSummary(value: ReturnType<ApplicationLocalConventions['inspect']>, locale: UiLocale = 'en'): string {
    const rules = value.rules, t = translator(locale);
    const lists = ['protectedBranches', 'branchPrefixes', 'commitTypes'] as const;
    return appendObservation([
        rules ? t('localConventions.saved', { revision: value.revision }) : t('localConventions.notConfigured'),
        t('localGit.project', { project: quoteIdentity(value.projectId) }), '',
        ...(rules ? [
            ...lists.map(key => t(`localConventions.${key}`) + ' · ' + (rules[key].length
                ? summarizeRows(rules[key].map(name => quoteIdentity(name)), 4000)
                : t(key === 'protectedBranches' ? 'localConventions.none' : 'localConventions.any'))),
            t('localConventions.length', { count: rules.subjectMaxLength }),
            t('localConventions.body', { required: t(rules.requireBody ? 'localConventions.required' : 'localConventions.optional') }), '',
            t('localConventions.next'),
        ] : [t('localConventions.configure')]),
        t('localConventions.scope'),
    ].join('\n'), value);
}


const preparationRules = ['branch-attached', 'protected-branch', 'branch-prefix', 'unmerged-paths', 'staged-change',
    'message-format', 'subject-length', 'commit-type', 'message-body'] as const;

export function localPreparationSummary(value: Awaited<ReturnType<typeof prepareLocalChange>>, locale: UiLocale = 'en'): string {
    const t = translator(locale), rules = value.policy.rules;
    const checks = value.checks.flatMap(check => {
        const rule = preparationRules.find(key => key === check.rule);
        const name = rule ? t(`localPreparation.rule.${rule}`) : escapeDisplayControls(check.rule);
        if (check.status === 'PASS')
            return [t('localPreparation.passed') + ' · ' + name];
        const failed = check.status === 'FAIL';
        const status = t(failed ? 'localPreparation.failed' : 'localPreparation.unknown');
        const tip = !rule ? escapeDisplayControls(check.reason) : t(`localPreparation.tip.${failed ? rule : 'unavailable'}`);
        const rows = [status + ' · ' + name + ': ' + tip];
        if (!failed || !rules) return rows;
        const list = rule === 'branch-prefix' ? 'branchPrefixes' : rule === 'commit-type' ? 'commitTypes' : undefined;
        if (list && rules[list].length)
            rows.push(t(`localConventions.${list}`) + ' · ' + summarizeRows(rules[list].map(item => quoteIdentity(item))));
        if (rule === 'subject-length' && value.message)
            rows.push(t('localPreparation.limits', { used: value.message.subjectCodePoints, limit: rules.subjectMaxLength }));
        return rows;
    });
    const next = value.status === 'PASS' ? 'localPreparation.next' : value.status === 'FAIL' ? 'localPreparation.retry' : 'localConventions.configure';
    return appendObservation([
        t(value.status === 'PASS' ? 'localPreparation.pass' : value.status === 'FAIL' ? 'localPreparation.fail' : 'localPreparation.unavailable'),
        t('localGit.project', { project: quoteIdentity(value.policy.projectId) }) + ' · ' +
        t('localPreparation.revision', { revision: value.policy.revision }), '',
        ...checks, '',
        locale === 'en' ? 'Next: ' + value.nextAction : t(next),
        ...(value.observation
            ? ['', value.observation.detached ? t('localPreparation.detached') : t('localGit.branch', { branch: quoteIdentity(value.observation.branch) }),
                changes(value.observation.changes, locale)] : []),
        t('localPreparation.scope'),
    ].join('\n'), value);
}
