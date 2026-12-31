import { openWorkRecovery, type RecoveryNavigation } from './recovery-navigation.js';
import type { Controller } from '../controller/controller.js';
import { recoverMergeAuthority, type MergeOwnerRecoveryHost } from './merge-owner-recovery.js';
import type { ReviewPageHost } from './exact-review.js';
import { showMergeReview } from './merge-review.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { uiText, type UiLocale } from './i18n.js';
import { integrationStatus, integrationTransportText } from './integration-presentation.js';
import type { MergeView } from '../controller/merge-types.js';
import { escapeDisplayControls, escapeJsonControls, historyTag, quoteIdentity } from './inspection-text.js';
interface Host extends RecoveryNavigation, UiChoiceHost, ReviewPageHost {
    locale?: UiLocale;
    input?: MergeOwnerRecoveryHost['input'];
    reauthorize?: MergeOwnerRecoveryHost['reauthorize'];
    guard(): void;
    prepare?(context: ReturnType<Controller['inspectRetainedMergePreparation']>, fresh: () => void): Promise<MergeView | undefined>;
    reconcile?(context: ReturnType<Controller['inspectMergeReconciliation']>, fresh: () => void): Promise<MergeView | 'interrupted' | undefined>;
}
function mergeRecordedState(view: MergeView, locale: UiLocale) {
    return view.phase === 'CONFIRMED'
        ? uiText(locale, 'merge.record.confirmed', { commit: view.mergedCommit ?? uiText(locale, 'value.none') })
        : view.phase === 'REFUSED' && view.transportOutcome === null && view.sourceAdvanceRequired
            ? uiText(locale, view.successorOperationId ? 'merge.record.sourceAdvanceHistory' : 'merge.record.sourceAdvance')
            : view.phase === 'RESERVED' && view.ownerHandoff
                ? uiText(locale, 'merge.record.awaitOwner') : integrationStatus(view, locale);
}
export function mergeRecordedFacts(view: MergeView, locale: UiLocale, menu?: { repository: string; base: string }): string[] {
    const transport = menu ? uiText(locale, `merge.record.send.${view.transportOutcome ?? 'none'}`) :
        uiText(locale, 'integration.field.transport') + ' · ' + integrationTransportText(view.transportOutcome, locale);
    const observed = uiText(locale, view.observedOutcome === 'merged-candidate-matches' ? 'merge.record.observedMatch' : 'merge.record.unobserved');
    const refusal = view.phase === 'REFUSED' && view.transportOutcome === 'native-rejection';
    const id = escapeDisplayControls(view.operationId);
    // Keep both independent outcomes and the exact operation ahead of a
    // potentially long repository name, branch or recovery explanation.
    return [
        mergeRecordedState(view, locale),
        menu ? '#' + id : uiText(locale, 'merge.record.operation', { id }),
        refusal && view.rejectionStatus !== undefined
            ? uiText(locale, 'merge.record.rejectionStatus', { outcome: transport, status: view.rejectionStatus }) : transport,
        menu ? observed : uiText(locale, 'integration.field.observed') + ' · ' + observed,
        ...(menu ? [menu.repository + ' → ' + menu.base] : []),
        ...(view.phase === 'REFUSED' && view.transportOutcome === null && view.sourceAdvanceRequired
            ? [view.successorOperationId
                ? uiText(locale, 'merge.record.sourceAdvanceSuccessor', { id: view.successorOperationId })
                : uiText(locale, 'merge.record.sourceAdvanceGuide')] : []),
        ...(refusal ? [uiText(locale, 'merge.record.rejectionGuide')] : []),
    ];
}

type RetainedMerge = Extract<ReturnType<Controller['inspectRetainedMerge']>, { state: 'RETAINED' }>;
function mergeDetails(record: RetainedMerge | MergeView, locale: UiLocale) {
    // A compact menu can clip recovery guidance. Keep it in the scrollable
    // record alongside the same facts as the accepted outcome.
    const view = 'view' in record ? record.view : record;
    return mergeRecordedFacts(view, locale).join('\n') + '\n\n' + escapeJsonControls(JSON.stringify(record, null, 2));
}
function mergeIdentityFields(record: RetainedMerge) {
    return {
        repository: escapeDisplayControls(record.repository.owner + '/' + record.repository.repository),
        pull: record.pullNumber, base: quoteIdentity(record.baseRef),
    };
}
function retainedMergeIdentity(record: RetainedMerge) {
    const { view, ...identity } = record;
    return JSON.stringify({ ...identity, headCommit: view.headCommit });
}
function canReadMerge(phase: MergeView['phase']) {
    return phase === 'CONFIRMED' || phase === 'UNKNOWN' || phase === 'INVOKING';
}
function hasRecordedMergeOutcome(view: MergeView) {
    return canReadMerge(view.phase) || view.transportOutcome !== null ||
        view.mergedCommit !== null || view.observedOutcome !== 'not-observed';
}
/** Historical PR-merge discovery. Opening a record never resumes or sends. */
export async function browseMerges(host: Host, controller: Controller, initialOperationId?: string, pinned = false, workId?: string) {
    let completed = false;
    let before: string | undefined;
    let focusedOperation: string | undefined;
    const locale = host.locale ?? 'en';
    const newer: (string | undefined)[] = [];
    while (true) {
        host.guard();
        const initial = initialOperationId;
        if (!pinned) initialOperationId = undefined;
        const page = initial
            ? { operations: [controller.inspectRetainedMerge(initial)], nextCursor: null }
            : controller.listMerges({ limit: 25, ...before ? { before } : {}, ...workId ? { workId } : {} });
        const ids = page.operations.map(row => row.operationId);
        const catalogue = page.operations.map((row, index) => {
            const value = 'operation:' + row.operationId, id = escapeDisplayControls(row.operationId);
            const tag = ids.length > 1 ? [historyTag(ids, index)] : [];
            if (row.state !== 'RETAINED') return {
                value, label: [...tag, uiText(locale, 'merge.record.unavailableRow', { id })].join(' · '), selectedContext: '#' + id,
            };
            const { repository, pull, base } = mergeIdentityFields(row), state = mergeRecordedState(row.view, locale);
            return {
                value, label: ['PR #' + pull, ...tag, state, repository, base, id].join(' · '),
                selectedContext: ['#' + id, repository + ' → ' + base, state].join('\n'),
            };
        });
        const action = initial ? catalogue[0]?.value : await chooseUiItem(host,
            uiText(locale, 'merge.record.list') + (catalogue.length ? '' : ' · ' + uiText(locale, 'merge.record.listEmpty')) +
            (workId ? '\n' + uiText(locale, 'merge.record.workScope', { id: workId }) : ''),
            [
                ...catalogue,
                ...(page.nextCursor ? [{ value: 'older', label: uiText(locale, 'merge.record.older') }] : []),
                ...(newer.length ? [{ value: 'newer', label: uiText(locale, 'merge.record.newer') }] : []),
                { value: 'refresh', label: uiText(locale, 'merge.record.refresh') },
                { value: 'back', label: uiText(locale, 'merge.record.back') },
            ], focusedOperation);
        host.guard();
        if (!action || action === 'back')
            return completed;
        if (action === 'refresh')
            continue;
        if (action === 'older' && page.nextCursor) {
            newer.push(before);
            before = page.nextCursor;
            continue;
        }
        if (action === 'newer' && newer.length) {
            before = newer.pop();
            continue;
        }
        const selected = page.operations.find(row => 'operation:' + row.operationId === action);
        if (!selected)
            throw Error('Unknown original PR merge selection');
        focusedOperation = action;
        const changed = () => Error(uiText(locale, 'merge.record.contextChanged', { id: selected.operationId }));
        const opened = controller.inspectRetainedMerge(selected.operationId);
        if (workId && opened.workId !== workId) throw changed();
        let snapshot = JSON.stringify(opened);
        if (snapshot !== JSON.stringify(selected))
            throw changed();
        const current = () => {
            host.guard();
            if (JSON.stringify(controller.inspectRetainedMerge(selected.operationId)) !== snapshot)
                throw changed();
        };
        if (opened.state !== 'RETAINED') {
            await host.show(uiText(locale, 'merge.record.unavailable'), JSON.stringify(opened, null, 2));
            current();
            if (pinned) return completed;
            continue;
        }
        let original = opened;
        const identity = retainedMergeIdentity(opened);
        const refreshOriginal = (outcome: MergeView = original.view) => {
            host.guard();
            const updated = controller.inspectRetainedMerge(opened.operationId);
            if (updated.state !== 'RETAINED' || retainedMergeIdentity(updated) !== identity ||
                outcome.receiptIds.some(id => !updated.view.receiptIds.includes(id)) ||
                (hasRecordedMergeOutcome(outcome) && !hasRecordedMergeOutcome(updated.view)))
                throw Error(uiText(locale, 'merge.record.outcomeChanged', { id: opened.operationId }));
            original = updated;
            snapshot = JSON.stringify(updated);
        };
        while (true) {
            const { phase, mergedCommit } = original.view;
            const confirmed = phase === 'CONFIRMED';
            const canRead = canReadMerge(phase) || !!original.view.ownerHandoff;
            const beforeSend = !hasRecordedMergeOutcome(original.view) && !original.view.successorOperationId;
            const fields = mergeIdentityFields(original);
            const title = [uiText(locale, 'merge.record.heading', { pull: fields.pull }),
            ...mergeRecordedFacts(original.view, locale, fields)].join('\n');
            const decisions = [
                { value: 'back', label: uiText(locale, 'merge.record.back') },
                { value: 'details', label: uiText(locale, 'merge.record.inspect') },
                ...confirmed ? [{ value: 'next', label: uiText(locale, 'merge.record.next') }] : [],
                ...host.navigate ? [{ value: 'work', label: uiText(locale, 'integration.choice.work') }] : [],
                ...host.navigate && original.view.successorOperationId ? [{ value: 'successor', label: uiText(locale, 'merge.successor.open') }] : [],
                ...canRead && host.reconcile ? [{ value: 'read', label: uiText(locale, 'merge.record.read') }] : [],
                ...beforeSend && host.input && host.reauthorize ? [
                    { value: 'renew', label: uiText(locale, 'merge.record.renew') },
                    { value: 'reauthorize', label: uiText(locale, 'merge.record.reauthorize') },
                ] : [],
                ...beforeSend && host.prepare ? [{ value: 'prepare', label: uiText(locale, 'merge.record.prepare') }] : [],
                ...original.view.ownerHandoff ? [{ value: 'handoff', label: uiText(locale, 'merge.record.handoff') }] : [],
            ];
            const recovery = await chooseUiItem(host, title, decisions);
            current();
            if (!recovery || recovery === 'back') {
                if (pinned)
                    return completed;
                break;
            }
            if (recovery === 'successor' && original.view.successorOperationId && host.navigate)
                return host.navigate('/repo merge ' + original.view.successorOperationId);
            if (recovery === 'details') {
                await host.show(uiText(locale, 'merge.record.details'), mergeDetails(original, locale));
                current();
                continue;
            }
            if (recovery === 'handoff' && original.view.ownerHandoff) {
                const { url, baseRef, baseCommit, headRef, headCommit, tree } = original.view.ownerHandoff;
                await host.show(uiText(locale, 'merge.record.handoff'), [
                    url, uiText(locale, 'merge.record.handoffBase', { ref: quoteIdentity(baseRef), commit: baseCommit }),
                    uiText(locale, 'merge.record.handoffHead', { ref: quoteIdentity(headRef), commit: headCommit }),
                    uiText(locale, 'merge.record.handoffTree', { tree }),
                    original.view.successorOperationId ? uiText(locale, 'merge.record.handoffSuccessor', { id: original.view.successorOperationId }) :
                        uiText(locale, confirmed
                            ? 'merge.record.handoffObserved'
                            : phase === 'RESERVED' ? 'merge.record.handoffGuide' : 'merge.record.handoffHeld'),
                ].join('\n\n'));
                current();
                continue;
            }
            if (recovery === 'next') {
                await host.show(uiText(locale, 'merge.record.nextTitle'), [
                    uiText(locale, 'merge.record.title', fields),
                    uiText(locale, 'result.project', { id: quoteIdentity(original.projectId) }),
                    uiText(locale, 'merge.record.confirmed', { commit: mergedCommit ?? uiText(locale, 'value.none') }),
                    uiText(locale, 'merge.record.nextGuide'),
                ].join('\n\n'));
                current();
                continue;
            }
            if (recovery === 'work') {
                const outcome = await openWorkRecovery(host, original.view.workId, current);
                if (outcome && outcome !== 'cancelled')
                    return outcome;
                current();
                continue;
            }
            if ((recovery === 'renew' || recovery === 'reauthorize') && host.input && host.reauthorize) {
                const outcome = await recoverMergeAuthority({ ...host, input: host.input, reauthorize: host.reauthorize }, controller,
                    original.operationId, recovery);
                if (typeof outcome === 'string' && outcome !== 'cancelled')
                    return outcome;
                if (outcome === true) {
                    completed = true;
                    refreshOriginal();
                    continue;
                }
                current();
                continue;
            }
            const mode = recovery === 'read' || recovery === 'prepare' ? recovery : null;
            if (!mode)
                throw Error('Unknown original PR merge recovery action');
            const inspect = () => mode === 'read'
                ? controller.inspectMergeReconciliation(original.operationId)
                : controller.inspectRetainedMergePreparation(original.operationId);
            const context = inspect(), fresh = () => {
                host.guard();
                if (inspect().fingerprint !== context.fingerprint)
                    throw changed();
            };
            const scope = mode === 'read'
                ? 'One original execution unit for read-only native observation. Check the exact PR, tree and ordered parents. A historical uncertain send retains its original transport status.'
                : 'One original execution unit to recheck current procedure and native eligibility for this same original PR handoff. Preserve the published head/tree, work, grant and usage. The current base must be an ancestor of that head. A maintainer merges separately on GitHub.';
            const reviewed = await showMergeReview(host, locale, mode, {
                repository: original.repository, pullNumber: original.pullNumber, baseRef: original.baseRef,
                operationId: original.operationId, headCommit: original.view.headCommit,
            }, { scope, ...context }, fresh);
            if (!reviewed) {
                current();
                continue;
            }
            if (!context.eligible) {
                const outcome = await openWorkRecovery(host, original.view.workId, fresh);
                if (outcome && outcome !== 'cancelled')
                    return outcome;
                current();
                continue;
            }
            const back = mode === 'read' ? 'Back without reading' : 'Back without preparation', confirm = mode === 'read'
                ? 'Read this original PR merge'
                : 'Prepare this same original PR merge';
            const decision = await host.choose(mode === 'read' ? 'Confirm original PR merge read' : 'Confirm original PR merge preparation', [back, confirm]);
            fresh();
            if (!decision || decision === back) {
                current();
                continue;
            }
            if (decision !== confirm)
                throw Error('Unknown original PR merge ' + mode + ' decision');
            const perform = mode === 'read' ? host.reconcile : host.prepare;
            if (!perform)
                throw Error('Original PR merge action unavailable');
            const outcome = await perform(context, fresh);
            host.guard();
            if (outcome !== undefined) {
                const interrupted = outcome === 'interrupted';
                if (interrupted)
                    refreshOriginal();
                const result = interrupted ? original.view : outcome;
                completed = true;
                if (result.operationId !== original.operationId || result.workId !== original.view.workId ||
                    result.targetId !== original.view.targetId || result.headCommit !== original.view.headCommit)
                    throw Error('Original PR merge outcome does not match its reviewed record');
                const title = interrupted ? 'merge.outcome.readInterrupted' : `merge.outcome.${mode}` as const;
                await host.show(uiText(locale, title), mergeDetails(result, locale));
                if (interrupted)
                    current();
                else
                    refreshOriginal(result);
                continue;
            }
            current();
        }
    }
}
