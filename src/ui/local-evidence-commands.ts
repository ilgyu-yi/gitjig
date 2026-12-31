import { localEvidenceText, localCandidateReviewText, localCandidateText, localAuditReviewText, localAuditText, localUnavailableCandidateText } from './local-evidence-presentation.js';
import type { Controller } from '../controller/controller.js';
import type { ApplicationLocalConventions } from '../app/local-conventions.js';
import type { LocalCheckView } from '../controller/local-checks.js';
import { candidateMessageSnapshot, listLocalCandidates, LocalCandidateReceiptUnavailable, prepareLocalCandidate } from '../controller/local-candidate.js';
import { showReviewAction, showReviewText, type ReviewPageHost } from './exact-review.js';
import { translator, type UiLocale } from './i18n.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { ControllerError, LocalCandidateStale } from '../controller/types.js';
import { localCheckResultText } from './local-check-result.js';
import { appendObservation, escapeDisplayControls, historyTag } from './inspection-text.js';
interface Host extends ReviewPageHost, UiChoiceHost {
    controller: Controller;
    projectId: string;
    messageDraft: { path: string };
    signal: AbortSignal;
    locale: UiLocale;
    guard(): void;
    hasSource(): boolean;
    guardSource(): void;
    recordingConventions(fresh: () => void): Promise<ReturnType<ApplicationLocalConventions['prepare']> | undefined>;
    withGit<T>(fresh: () => void, attempt: (file: string) => Promise<T>): Promise<T | undefined>;
    withOperand<T>(kind: 'message' | 'commit', title: string, initial: string, fresh: () => void,
        attempt: (value: string) => Promise<T>): Promise<T | undefined>;
    notice(text: string): void;
    track<T>(task: Promise<T>): Promise<T>;
    observe<T>(task: (signal: AbortSignal) => Promise<T>, title: string): Promise<T | undefined>;
}
export type LocalEvidenceCheck = (original: LocalCheckView, action: 'inspect' | 'record') => Promise<'stale' | 'recorded' | undefined>;
/** Source-bound local correspondence. Native Git retains commit/hooks/signing ownership. */
export function localEvidenceCommands(h: Host) {
    const c = h.controller, t = translator(h.locale);
    const reviewBeforeConfirmation = (title: string, text: string, fresh: () => void, finish: string) =>
        showReviewText(h, title, text, fresh, t('review.only'), h.locale, { next: t('review.next'), finish });
    const confirm = async (action: 'record' | 'audit') => {
        const recording = action === 'record';
        const selected = await chooseUiItem(h, t(recording ? 'localEvidence.recordConfirm' : 'localEvidence.auditConfirm'), [
            { value: 'back', label: t(recording ? 'localEvidence.backRecord' : 'localEvidence.backAudit') },
            { value: action, label: t(recording ? 'localEvidence.record' : 'localEvidence.audit') },
        ]);
        return selected === action;
    };
    const check: LocalEvidenceCheck = async (original, action) => {
        const snapshot = JSON.stringify(original), guard = () => {
            h.guardSource();
            if (original.projectId !== h.projectId || JSON.stringify(c.inspectLocalCheck(original.workId)) !== snapshot)
                throw Error(t('localEvidence.checkChanged'));
        };
        if (action === 'inspect') {
            const result = await h.withGit(guard, gitBinary => h.observe(signal =>
                c.inspectLocalCheckEvidence({ projectId: h.projectId, workId: original.workId, gitBinary, signal }),
                t('localCheck.actions.correspondence') + ' · ' + original.workId));
            guard();
            if (!result) return;
            await h.show(t('localEvidence.correspondence'), localEvidenceText(result, h.locale));
            return result.status === 'STALE' ? 'stale' : undefined;
        }
        const policy = await h.recordingConventions(guard);
        if (!policy) return;
        const current = () => { guard(); policy.assertCurrent(); };
        const recorded = await h.withGit(current, gitBinary => h.withOperand('message',
            t('localEvidence.messageInput'), h.messageDraft.path, current, async messageFile => {
                const { digest: messageSha256 } = candidateMessageSnapshot(messageFile);
                h.messageDraft.path = messageFile;
                const review = localCandidateReviewText({
                    projectId: h.projectId, workId: original.workId, runId: original.latestRun?.runId,
                    resultId: original.result?.resultId, gitBinary, messageFile, messageSha256,
                    conventionRevision: policy.view.revision, conventionHash: policy.view.hash,
                    scope: t('localEvidence.recordScope')
                }, h.locale);
                if (!await reviewBeforeConfirmation(t('localEvidence.recording'), review, current, t('localEvidence.openRecordingConfirmation')))
                    return;
                candidateMessageSnapshot(messageFile, messageSha256);
                const record = await confirm('record');
                current();
                if (!record) return;
                const result = await h.observe(signal => c.localCommitCandidate({
                    projectId: h.projectId, workId: original.workId, gitBinary, messageFile,
                    reviewedMessageSha256: messageSha256, signal
                }, current), t('localCheck.actions.record') + ' · ' + original.workId);
                return result && { gitBinary, messageFile, result };
            })).catch((error: unknown) => {
                if (error instanceof LocalCandidateStale) return error;
                throw error;
            });
        if (!recorded)
            return;
        if (recorded instanceof LocalCandidateStale) {
            guard();
            await h.show(t('localEvidence.staleCandidate'), localEvidenceText(recorded.evidence, h.locale));
            return 'stale';
        }
        const { gitBinary, messageFile, result } = recorded;
        const id = result.candidate.id;
        let openActions: boolean;
        try {
            guard();
            h.notice(t('localEvidence.retainedNotice', { id, work: original.workId }));
            openActions = await showReviewAction(h, t('localEvidence.retainedTitle'),
                localCandidateText(result.candidate, { gitBinary, messageFile, receipt: result }, h.locale), t('localEvidence.openCandidateActions'));
        }
        catch (error) {
            const failure = Error(t('localEvidence.recordRecovery', { id, project: h.projectId }),
                { cause: error });
            Object.assign(failure, { workId: original.workId, candidateId: id });
            throw failure;
        }
        if (openActions)
            await inspectCandidate(id, result.fingerprint);
        return 'recorded';
    };
    const openCandidate = async (id: string, fingerprint: string) => {
        const retained = prepareLocalCandidate(c, h.projectId, id);
        if (retained.fingerprint !== fingerprint)
            throw new LocalCandidateReceiptUnavailable(t('localEvidence.receiptChanged'));
        const guard = () => { h.guard(); retained.assertCurrent(); };
        const inspectOriginalCheck = async () => {
            let check: Awaited<ReturnType<Controller['inspectLocalCandidateCheck']>>;
            try {
                check = await h.track(c.inspectLocalCandidateCheck({ projectId: h.projectId, candidateId: id, signal: h.signal }, guard));
            } catch (error) {
                if (error instanceof LocalCandidateReceiptUnavailable) throw error;
                guard();
                if (!(error instanceof ControllerError) || !['LOCAL_CANDIDATE_UNAVAILABLE', 'LOCAL_EVIDENCE_UNAVAILABLE'].includes(error.code))
                    throw error;
                await h.show(t('localEvidence.candidateCheckUnavailable'), error.message);
                guard();
                return;
            }
            guard();
            const text = localCheckResultText(check.result, check.command, h.locale, { surface: 'candidate' }) + '\n\n' + t('localEvidence.field.result') + ': ' + check.resultId;
            await h.show(t('localEvidence.candidateCheckTitle'),
                appendObservation(text, check.result, t('localEvidence.candidateCheckDetailsOmitted')));
            guard();
        };
        let lastRef = '';
        while (true) {
            guard();
            const available = h.hasSource() && retained.hasSource();
            const title = t('localEvidence.original', { id }) + (available ? '' : '\n' + t('local.sourceUnavailable'));
            const action = await chooseUiItem(h, title, [
                { value: 'inspect', label: t('localEvidence.inspectCandidate') },
                { value: 'check', label: t('localEvidence.openCandidateCheck') },
                ...available ? [{ value: 'audit', label: t('localEvidence.auditing') }] : [],
                { value: 'back', label: t('localCheck.actions.back') }
            ]);
            guard();
            if (!action || action === 'back')
                return;
            if (action === 'inspect') {
                await h.show(t('localEvidence.candidateDetails'), localCandidateText(retained.record, undefined, h.locale));
                continue;
            }
            if (action === 'check') {
                await inspectOriginalCheck();
                continue;
            }
            if (action !== 'audit' || !available)
                throw Error('Unknown candidate action');
            const guardAudit = () => { h.guardSource(); retained.assertSourceCurrent(); };
            const result = await h.withGit(guardAudit, gitBinary => h.withOperand('commit',
                t('localEvidence.commitInput'), lastRef, guardAudit, async commitRef => {
                    lastRef = commitRef;
                    const review = localAuditReviewText({
                        projectId: h.projectId, candidateId: id, commitRef, gitBinary,
                        scope: t('localEvidence.auditScope')
                    }, h.locale);
                    const proceed = await reviewBeforeConfirmation(t('localEvidence.auditReview'), review, guardAudit, t('localEvidence.openAuditConfirmation'));
                    if (!proceed)
                        return;
                    const audit = await confirm('audit');
                    guardAudit();
                    if (!audit) return;
                    return h.observe(signal => c.auditLocalCommit({ projectId: h.projectId, candidateId: id, commitRef, gitBinary, signal }, guardAudit),
                        t('localEvidence.auditing') + ' · ' + id);
                }));
            guardAudit();
            if (!result) continue;
            if (await showReviewAction(h, t('localEvidence.auditResult', { status: result.status }), localAuditText(result, h.locale), t('localEvidence.openCandidateCheck')))
                await inspectOriginalCheck();
        }
    };
    const inspectCandidate = async (id: string, fingerprint: string) => {
        h.guard();
        try {
            await openCandidate(id, fingerprint);
            return true;
        } catch (error) {
            if (!(error instanceof LocalCandidateReceiptUnavailable)) throw error;
            h.guard();
            await h.show(t('localEvidence.candidateUnavailable'), localUnavailableCandidateText(id, error.message, h.locale));
            h.guard();
            return false;
        }
    };
    const browse = async () => {
        const pageSize = 25, previous: Array<string | undefined> = [];
        let before: string | undefined, offset = 0;
        let focus: { candidateId: string; fingerprint: string } | undefined;
        while (true) {
            h.guard();
            let view;
            try { view = listLocalCandidates(c, h.projectId, before ? { before } : {}); }
            catch (error) {
                if (!(error instanceof LocalCandidateReceiptUnavailable) || !before || !error.candidateId) throw error;
                await h.show(t('localEvidence.candidateUnavailable'), localUnavailableCandidateText(error.candidateId, error.message, h.locale));
                previous.length = 0;
                focus = undefined;
                before = undefined;
                offset = 0;
                continue;
            }
            const records = [...view.candidates, ...view.unavailableRecords];
            offset = Math.min(offset, Math.max(0, Math.floor((records.length - 1) / pageSize) * pageSize));
            // Page through a single observation until the user opens an item
            // or crosses the controller's catalogue window.
            while (true) {
                const page = records.slice(offset, offset + pageSize);
                const ids = page.map(item => item.candidateId);
                const rows = page.map((item, index) => {
                    const id = item.candidateId, value = 'candidate:' + id;
                    if (!('fingerprint' in item))
                        return { value, label: t('localEvidence.unavailableRow', { id }), selectedContext: '#' + id };
                    const details = {
                        id, branch: escapeDisplayControls(item.index.intendedBranch), date: item.createdAt,
                        work: escapeDisplayControls(item.check.workId)
                    };
                    return {
                        value, label: t('localEvidence.row', { ...details, tag: historyTag(ids, index) }),
                        selectedContext: t('localEvidence.rowDetails', details)
                    };
                });
                const current = page.find(item => 'fingerprint' in item && item.candidateId === focus?.candidateId && item.fingerprint === focus.fingerprint);
                const selected = await chooseUiItem(h, t('localEvidence.history', { project: h.projectId }), [
                    ...rows, ...offset + pageSize < records.length || view.nextCursor ? [{ value: 'next', label: t('localEvidence.next') }] : [],
                    ...offset || previous.length ? [{ value: 'previous', label: t('localEvidence.previous') }] : [],
                    { value: 'back', label: t('localCheck.actions.back') }
                ], current ? 'candidate:' + current.candidateId : undefined);
                h.guard();
                focus = undefined;
                if (!selected || selected === 'back') return;
                if (selected === 'next') {
                    if (offset + pageSize < records.length) {
                        offset += pageSize;
                        continue;
                    }
                    if (!view.nextCursor) throw Error('Candidate page changed');
                    previous.push(before);
                    before = view.nextCursor;
                    offset = 0;
                    break;
                }
                if (selected === 'previous') {
                    if (offset > 0) {
                        offset -= pageSize;
                        continue;
                    }
                    before = previous.pop();
                    offset = Infinity;
                    break;
                }
                const item = page.find(row => 'candidate:' + row.candidateId === selected);
                if (!item) throw Error('Candidate selection changed');
                if ('fingerprint' in item) {
                    if (await inspectCandidate(item.candidateId, item.fingerprint))
                        focus = { candidateId: item.candidateId, fingerprint: item.fingerprint };
                }
                else await h.show(t('localEvidence.candidateUnavailable'), localUnavailableCandidateText(item.candidateId, undefined, h.locale));
                break;
            }
        }
    };
    return { check, browse };
}
