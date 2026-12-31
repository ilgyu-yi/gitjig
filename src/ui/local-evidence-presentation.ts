import type { Controller } from '../controller/controller.js';
import type { Candidate } from '../controller/local-candidate.js';
import { escapeDisplayControls, escapeJsonControls, quoteText } from './inspection-text.js';
import { translator, type MessageId, type UiLocale } from './i18n.js';
type Evidence = Awaited<ReturnType<Controller['inspectLocalCheckEvidence']>>;
type Recording = Awaited<ReturnType<Controller['localCommitCandidate']>>;
type Audit = Awaited<ReturnType<Controller['auditLocalCommit']>>;
const bytes = (text: string) => Buffer.byteLength(text, 'utf8');
const quoted = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

function presentation(locale: UiLocale) {
    const t = translator(locale);
    const field = (id: Extract<MessageId, `localEvidence.field.${string}`>, value: string | number | boolean | null | undefined) => {
        const name = t(id);
        if (value === null || value === undefined) return name + ': ' + t('localEvidence.notAvailable');
        const text = typeof value === 'string' ? quoteText(value) : String(value);
        return name + ': ' + (bytes(text) <= 8192 ? text : t('localEvidence.omitted'));
    };
    const outcome = (value: unknown) => value === true ? t('localEvidence.matches') : value === false ? t('localEvidence.differs') : t('localEvidence.unknown');
    /** A single scroll view keeps Escape navigation unchanged. Oversized identities
     * and snapshots are omitted whole, never rendered as shortened plausible values. */
    function observation(lines: string[], original: unknown, recovery: string) {
        const shown: string[] = []; let used = 0, omitted = 0;
        for (const line of lines) {
            if (used + bytes(line) > 24576) { omitted++; continue; }
            shown.push(line); used += bytes(line) + 2;
        }
        if (omitted) shown.push(t('localEvidence.summaryOmitted', { count: omitted }));
        const details = escapeJsonControls(JSON.stringify(original, null, 2));
        shown.push(t('localEvidence.details'), bytes(details) <= 24576
            ? details
            : t('localEvidence.detailsOmitted') + recovery);
        return shown.join('\n\n');
    }
    // Confirmation is available only after the last page of the complete review.
    function review(lines: string[], original: unknown) {
        return [...lines, t('localEvidence.details'), escapeJsonControls(JSON.stringify(original, null, 2))].join('\n\n');
    }
    const catalogue = t('localEvidence.catalogue', { command: 'gitjig local candidates --project PROJECT --home HOME' });
    const checkReferences = (check: Candidate['check']) => [field('localEvidence.field.work', check.workId), field('localEvidence.field.run', check.runId),
    field('localEvidence.field.result', check.resultId), field('localEvidence.field.observation', check.observationId)];
    return { t, field, outcome, observation, review, catalogue, checkReferences };
}
export function localEvidenceText(view: Evidence, locale: UiLocale = 'en') {
    const { t, field, outcome, observation } = presentation(locale);
    const changes = view.sourceChanges;
    const indexReasons = {
        missing: t('localEvidence.missing'), type: t('localEvidence.type'),
        content: t('localEvidence.content'), mode: t('localEvidence.mode'), 'content-and-mode': t('localEvidence.contentAndMode')
    };
    const labels = {
        added: 'localEvidence.field.added', removed: 'localEvidence.field.removed', modified: 'localEvidence.field.modified', type: 'localEvidence.field.entryChanged',
        mode: 'localEvidence.field.permissions', link: 'localEvidence.field.linkChanged'
    } as const;
    const next = view.index.mismatchedPaths.length || view.index.remainingMismatches ? t('localEvidence.nextFiles')
        : !view.sourceMatches ? t('localEvidence.nextSource')
            : view.index.mergePending ? t('localEvidence.nextMerge')
                : view.status === 'CURRENT' ? t('localEvidence.nextReview') : view.nextAction;
    return observation([
        view.status === 'CURRENT'
            ? t('localEvidence.current')
            : view.status === 'STALE'
                ? t('localEvidence.stale')
                : t('localEvidence.evidenceUnknown'),
        field('localEvidence.field.next', next),
        field('localEvidence.field.command', view.command), field('localEvidence.field.cwd', view.cwd),
        t('localEvidence.capture') + ': ' + outcome(view.sourceMatches),
        ...(changes ? [
            field('localEvidence.field.changed', changes.total), field('localEvidence.field.metadata', changes.gitMetadata),
            ...(changes.remaining ? [field('localEvidence.field.moreChanges', changes.remaining)] : [])
        ] : []),
        field('localEvidence.field.indexFiles', view.index.entries), view.index.detached ? t('localEvidence.detached') : field('localEvidence.field.branch', view.index.branch),
        field('localEvidence.field.observedHead', view.index.head),
        ...view.index.mismatchedPaths.map((path, index) => {
            const reason = view.index.mismatchReasons?.[index];
            return field('localEvidence.field.mismatch', path) + (reason ? ' (' + indexReasons[reason] + ')' : '');
        }),
        ...(view.index.remainingMismatches ? [field('localEvidence.field.moreMismatches', view.index.remainingMismatches)] : []),
        ...(!view.sourceMatches && !view.index.mismatchedPaths.length && !changes?.paths.length
            ? [t('localEvidence.captureChanged')]
            : []),
        ...(changes?.paths.map(row => field(labels[row.change], row.path)) ?? []),
        t('localEvidence.evidenceLimits'),
        field('localEvidence.field.work', view.workId), field('localEvidence.field.run', view.runId), field('localEvidence.field.result', view.resultId),
        field('localEvidence.field.observation', view.observationId),
    ], view, t('localEvidence.evidenceAgain') +
    'gitjig local evidence --project PROJECT --work WORK_ID --git-binary GIT_BINARY --home HOME');
}
interface RecordingContext {
    conventionRevision: number;
    conventionHash: string | null;
    projectId: string;
    workId: string;
    runId?: string;
    resultId?: string;
    gitBinary: string;
    messageFile: string;
    messageSha256: string;
    scope: string;
}
export function localCandidateReviewText(view: RecordingContext, locale: UiLocale = 'en') {
    const { t, field, review } = presentation(locale);
    return review([
        t('localEvidence.recordLead'),
        field('localEvidence.field.revision', view.conventionRevision),
        field('localEvidence.field.project', view.projectId), field('localEvidence.field.work', view.workId), field('localEvidence.field.run', view.runId), field('localEvidence.field.result', view.resultId),
        field('localEvidence.field.git', view.gitBinary), field('localEvidence.field.message', view.messageFile),
        field('localEvidence.field.digest', view.messageSha256),
        t('localEvidence.messageRule'),
        view.scope,
        t('localEvidence.recordNext'),
    ], view);
}
export function localCandidateText(candidate: Candidate, context?: { gitBinary: string; messageFile: string; receipt: Recording }, locale: UiLocale = 'en') {
    const { t, field, observation, catalogue, checkReferences } = presentation(locale);
    const lines = [
        t('localEvidence.recorded'),
        context
            ? t('localEvidence.commitNext')
            : t('localEvidence.inspectNext'),
        field('localEvidence.field.candidate', candidate.id), field('localEvidence.field.project', candidate.projectId), field('localEvidence.field.folder', candidate.source.path),
        field('localEvidence.field.created', candidate.createdAt),
        field('localEvidence.field.intendedBranch', candidate.index.intendedBranch),
        candidate.index.parent === null ? t('localEvidence.noExpectedParent') : field('localEvidence.field.parent', candidate.index.parent),
        field('localEvidence.field.files', candidate.index.roster.entries), field('localEvidence.field.directories', candidate.index.roster.directories),
        field('localEvidence.field.roster', candidate.index.roster.sha256),
        field('localEvidence.field.digest', candidate.messageSha256), field('localEvidence.field.policyRevision', candidate.policy.revision),
        ...checkReferences(candidate.check),
        t('localEvidence.candidateLimits'),
    ];
    if (context) {
        lines.push(field('localEvidence.field.selectedGit', context.gitBinary), field('localEvidence.field.selectedMessage', context.messageFile));
        const command = [quoted(context.gitBinary), '-C', quoted(candidate.source.path), 'commit --cleanup=verbatim -F', quoted(context.messageFile)].join(' ');
        lines.push(bytes(command) <= 8192 && escapeDisplayControls(command) === command
            ? t('localEvidence.nativeCommand') + command
            : t('localEvidence.nativeCommandOmitted'));
    } else {
        lines.push(t('localEvidence.messageUnavailable'));
    }
    lines.push(t('localEvidence.candidateReadOnly'));
    return observation(lines, context?.receipt ?? candidate, catalogue);
}
interface AuditContext { projectId: string; candidateId: string; commitRef: string; gitBinary: string; scope: string }
export function localAuditReviewText(view: AuditContext, locale: UiLocale = 'en') {
    const { t, field, review } = presentation(locale);
    return review([
        t('localEvidence.auditLead'),
        field('localEvidence.field.project', view.projectId), field('localEvidence.field.candidate', view.candidateId),
        field('localEvidence.field.ref', view.commitRef), field('localEvidence.field.git', view.gitBinary), view.scope,
        t('localEvidence.auditNext'),
    ], view);
}
export function localAuditText(view: Audit, locale: UiLocale = 'en') {
    const { t, field, outcome, observation, checkReferences } = presentation(locale);
    const policy = view.current.policy && typeof view.current.policy === 'object' ? view.current.policy as Record<string, unknown> : {};
    const next = view.status === 'MATCH' ? t('localEvidence.nextMatch')
        : view.status === 'MISMATCH' ? t('localEvidence.nextMismatch') : view.nextAction;
    return observation([
        view.status === 'MATCH'
            ? t('localEvidence.match')
            : view.status === 'MISMATCH'
                ? t('localEvidence.mismatch')
                : t('localEvidence.auditUnknown'),
        field('localEvidence.field.next', next),
        t('localEvidence.auditLimits'),
        field('localEvidence.field.oid', view.actual.oid), field('localEvidence.field.candidate', view.candidateId),
        t('localEvidence.format') + ': ' + outcome(view.checks.objectFormat), t('localEvidence.tree') + ': ' + outcome(view.checks.wholeTree),
        t('localEvidence.message') + ': ' + outcome(view.checks.message), t('localEvidence.parents') + ': ' + outcome(view.checks.parents),
        view.expected.index.parent === null ? t('localEvidence.noExpectedParent') : field('localEvidence.field.parent', view.expected.index.parent),
        ...(view.actual.parents.length ? view.actual.parents.map(parent => field('localEvidence.field.actualParent', parent)) : [t('localEvidence.noActualParent')]),
        field('localEvidence.field.tree', view.actual.tree), field('localEvidence.field.expectedRoster', view.expected.index.roster.sha256),
        field('localEvidence.field.actualRoster', view.actual.roster.sha256),
        field('localEvidence.field.expectedMessage', view.expected.messageSha256), field('localEvidence.field.actualMessage', view.actual.messageSha256),
        field('localEvidence.field.checkedCommand', view.originalCheck.command), field('localEvidence.field.checkedCwd', view.originalCheck.cwd),
        ...checkReferences(view.expected.check),
        t('localEvidence.later'),
        view.current.detached ? t('localEvidence.detached') : field('localEvidence.field.branch', view.current.branch), field('localEvidence.field.head', view.current.head),
        field('localEvidence.field.workState', view.current.work.state), field('localEvidence.field.workEpoch', view.current.work.epoch),
        field('localEvidence.field.currentRun', view.current.work.currentResultRunId), field('localEvidence.field.pending', view.current.work.pending),
        field('localEvidence.field.policyState', typeof policy.state === 'string' ? policy.state : undefined),
        field('localEvidence.field.currentRevision', typeof policy.revision === 'number' ? policy.revision : undefined),
        t('localEvidence.rules') + ': ' + outcome(policy.matchesOriginal),
        t('localEvidence.historical'),
    ], view, t('localEvidence.auditAgain') +
    'gitjig local audit --project PROJECT --candidate CANDIDATE_ID --commit COMMIT_ID --git-binary GIT_BINARY --home HOME');
}
export function localUnavailableCandidateText(candidateId: string, reason?: string, locale: UiLocale = 'en') {
    const { t, field, observation, catalogue } = presentation(locale);
    return observation([field('localEvidence.field.unavailable', candidateId), ...(reason ? [field('localEvidence.field.reason', reason)] : []),
    t('localEvidence.recover')],
        { candidateId, status: 'UNAVAILABLE', ...(reason ? { reason } : {}) }, catalogue);
}
