import type { ApplicationLocalConventions } from '../app/local-conventions.js';
import type { inspectLocalGit } from '../controller/local-git.js';
import type { prepareLocalChange } from '../controller/local-preparation.js';

import { appendObservation, quoteIdentity, summarizeRows } from './inspection-text.js';
import { translator, type UiLocale } from './i18n.js';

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
        t('localGit.upstream', { upstream: value.upstream === null ? t('localGit.none') : quoteIdentity(value.upstream) + t('localGit.localOnly') }),
        '', changes(value.changes, locale), '',
        t(value.changes.length ? 'localGit.nextChanges' : 'localGit.nextClean'),
        t('localGit.scope'),
        '', t('localGit.recent'),
        value.commits.length
            ? summarizeRows(value.commits.map(commit => `${commit.commit} · ${quoteIdentity(commit.subject, 1024)} · ${quoteIdentity(commit.author, 512)}`),
                4000)
            : t('localGit.noCommits'),
        '', t('localGit.source', { source: quoteIdentity(value.sourceRoot) }),
        t('localGit.observed', { at: value.observedAt }),
    ].join('\n'), value);
}

export function localConventionsSummary(value: ReturnType<ApplicationLocalConventions['inspect']>): string {
    const rules = value.rules;
    return appendObservation([
        rules ? 'Local conventions are saved · revision ' + value.revision : 'Local conventions are not configured (NOT_CONFIGURED).',
        'Project: ' + quoteIdentity(value.projectId), '',
        ...(rules ? [
            'Protected branch names: ' + (rules.protectedBranches.length
                ? summarizeRows(rules.protectedBranches.map(name => quoteIdentity(name)), 4000)
                : 'none'),
            'Allowed branch prefixes: ' + (rules.branchPrefixes.length ? summarizeRows(rules.branchPrefixes.map(name => quoteIdentity(name)), 4000) : 'any'),
            'Allowed commit types: ' + (rules.commitTypes.length ? summarizeRows(rules.commitTypes.map(name => quoteIdentity(name)), 4000) : 'any'),
            'Maximum subject length: ' + rules.subjectMaxLength + ' characters',
            'Message body required: ' + (rules.requireBody ? 'yes' : 'no'), '',
            'Next: stage the intended change with trusted Git, save your exact message file, then choose Prepare staged change.',
        ] : ['Next: choose Edit local conventions, review the recommended values, then explicitly Save staged conventions.']),
        'These are developer-local preferences. Hosting rules and agent procedures remain separate; recommendations are never saved by inspection.',
    ].join('\n'), value);
}

const ruleNames: Record<string, string> = {
    'branch-attached': 'Named branch', 'protected-branch': 'Protected branch', 'branch-prefix': 'Branch prefix',
    'unmerged-paths': 'Conflicts', 'staged-change': 'Staged change', 'message-format': 'Message format',
    'subject-length': 'Subject length', 'commit-type': 'Commit type', 'message-body': 'Message body',
};
export function localPreparationSummary(value: Awaited<ReturnType<typeof prepareLocalChange>>): string {
    return appendObservation([
        value.status === 'PASS'
            ? 'Preparation passed (PASS) · configured rules only.'
            : value.status === 'FAIL' ? 'Preparation needs changes (FAIL).' : 'Preparation is unavailable (UNAVAILABLE).',
        'Project: ' + quoteIdentity(value.policy.projectId) + ' · conventions revision ' + value.policy.revision, '',
        ...value.checks.map(check => `${check.status === 'PASS'
            ? 'Passed'
            : check.status === 'FAIL' ? 'Failed' : 'Unavailable'} · ${ruleNames[check.rule] ?? check.rule}${check.status === 'PASS' ? '' : ': ' + check.reason}`),
        '',
        'Next: ' + value.nextAction,
        ...('observation' in value && value.observation
            ? ['', value.observation.detached ? 'Detached HEAD' : 'Branch: ' + quoteIdentity(value.observation.branch), changes(value.observation.changes)]
            : []),
        'No check, hook or commit ran. This is not test evidence, review or commit approval. Your private message body is not displayed.',
    ].join('\n'), value);
}
