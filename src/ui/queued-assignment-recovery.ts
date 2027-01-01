import type { Controller } from '../controller/controller.js';
import { ProjectDirectoryUnavailable } from '../shared/project-directory.js';
import type { HostCommandOutcome } from './host-commands.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { showExactReview, type ReviewPageHost } from './exact-review.js';
import { translator, type UiLocale } from './i18n.js';

type Review = ReturnType<Controller['inspectQueuedAssignmentCancellation']>;
type Investigation = ReturnType<Controller['inspectQueuedInvestigationStart']>;
export type PrepareQueuedInvestigation = (original: Investigation) => (() => void) | undefined;
export type QueuedTaskRecovery = { assignmentId: string } & (
    { review: Review; unavailable?: never } | { review?: never; unavailable: string }
);

/** Project hold discovery supplies identities; only the controller can qualify cancellation. */
export function inspectQueuedTaskRecovery(controller: Controller, conversationId: string, generation: number): QueuedTaskRecovery[] {
    const holds = controller.inspectConversationProjectDependencies({ conversationId, expectedGeneration: generation });
    const ids = [...new Set(holds.items.filter(item => item.assignmentId && !item.workId && item.assignmentState === 'QUEUED').map(item => item.assignmentId!))];
    return ids.map(assignmentId => {
        try {
            return { assignmentId, review: controller.inspectQueuedAssignmentCancellation({ conversationId, expectedGeneration: generation, assignmentId }) };
        }
        catch (error) {
            return { assignmentId, unavailable: error instanceof Error ? error.message : String(error) };
        }
    });
}

interface Host extends UiChoiceHost, ReviewPageHost {
    controller: Controller;
    locale: UiLocale;
    guard(afterCommit?: true): void;
    notice(text: string): void;
    prepareInvestigation?: PrepareQueuedInvestigation;
}

/** Review an original unallocated assignment; never turn its input into an ordinary retry. */
export async function recoverQueuedTask(host: Host, entry: QueuedTaskRecovery): Promise<HostCommandOutcome> {
    const t = translator(host.locale);
    host.guard();
    if (!entry.review) {
        await host.show(t('queuedTask.unavailable', { id: entry.assignmentId }), entry.unavailable);
        host.guard();
        return 'cancelled';
    }
    const review = entry.review;
    const input = { conversationId: review.conversationId, expectedGeneration: review.generation, assignmentId: review.assignmentId };
    const fresh = () => {
        host.guard();
        if (host.controller.inspectQueuedAssignmentCancellation(input).fingerprint !== review.fingerprint)
            throw Error(t('queuedTask.changed'));
    };
    fresh();
    const original = {
        assignmentId: review.assignmentId,
        originalCoordinator: review.sourceConversationId,
        taskConversation: review.targetConversationId,
        project: review.projectId,
        taskKind: review.operation,
        originalQueuedInput: review.inputId,
        originalInstructions: review.instructions,
    };
    if (review.directoryUnavailableAtLaunch && review.conversationId === review.targetConversationId && host.prepareInvestigation) {
        let start: Investigation | undefined, dispatch: (() => void) | undefined;
        let title = t('queuedTask.startHold');
        try {
            start = host.controller.inspectQueuedInvestigationStart(input);
            dispatch = host.prepareInvestigation(start);
            title = t(dispatch ? 'queuedTask.restored' : 'queuedTask.modelHold');
        } catch (error) {
            if (error instanceof ProjectDirectoryUnavailable) title = t('queuedTask.directoryUnavailable');
            else if (!host.controller.options.runtimeProfile) title = t('queuedTask.runtimeHold');
        }
        const back = { value: 'back', label: t('queuedTask.leave') };
        const route = await chooseUiItem(host, title, [
            back, ...(dispatch ? [{ value: 'review', label: t('queuedTask.reviewStart') }] : []),
            { value: 'cancel', label: t('queuedTask.entry', { id: entry.assignmentId }) },
        ]);
        fresh();
        if (!route || route === 'back') return 'cancelled';
        if (route === 'review' && start && dispatch) {
            const expected = start.fingerprint;
            const current = () => {
                host.guard();
                if (host.controller.inspectQueuedInvestigationStart(input).fingerprint !== expected)
                    throw Error(t('queuedTask.changed'));
            };
            current();
            if (!await showExactReview(host, t('queuedTask.reviewStart'), {
                scope: t('queuedTask.startScope'),
                ...(start.waiting ? { continuation: t('queuedTask.continuation') } : {}),
                sourceRoot: start.sourceRoot, model: start.choice, runtime: start.runtime, ...original,
            }, current, t('review.only'), host.locale)) return 'cancelled';
            const confirm = await chooseUiItem(host, t('queuedTask.startConfirm'), [
                back, { value: 'start', label: t('queuedTask.start') },
            ]);
            current();
            if (confirm !== 'start') return 'cancelled';
            dispatch();
            return 'started';
        }
    }
    if (!await showExactReview(host, t('queuedTask.review'), {
        scope: t('queuedTask.scope'),
        ...(review.directoryUnavailableAtLaunch ? {
            launch: t('queuedTask.directoryUnavailable'),
            recovery: t('queuedTask.restoreInTask', { id: review.targetConversationId })
        } : {}),
        resultWaitsToCancel: review.pendingDependencyCount, ...original,
    }, fresh, t('review.only'), host.locale))
        return 'cancelled';
    const action = await chooseUiItem(host, t('queuedTask.confirm'), [
        { value: 'back', label: t('queuedTask.back') },
        { value: 'cancel', label: t('queuedTask.cancel') },
    ]);
    fresh();
    if (!action || action === 'back')
        return 'cancelled';
    await host.controller.cancelQueuedAssignment({
        ...input, expectedFingerprint: review.fingerprint,
        reason: 'Owner cancelled the exact unstarted delegated task after reviewing its queued assignment',
        validate: host.guard,
    });
    // The committed cancellation changes the old assignment snapshot.
    try { host.guard(true); } catch { return 'completed'; }
    host.notice(t('queuedTask.cancelled'));
    return 'completed';
}
