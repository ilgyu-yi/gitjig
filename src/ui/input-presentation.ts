import { truncateToWidth } from '@earendil-works/pi-tui';
import { inputDeliveryCheckStopped, type ConversationView } from '../controller/interaction-types.js';
import { chrome } from './chrome.js';
import { displayLine } from './display-text.js';
import { uiText, type UiLocale } from './i18n.js';
import type { InputObservation } from './task-observation.js';

interface InputDisplay {
    view: Pick<ConversationView, 'state' | 'archived' | 'deleted'>;
    processing: boolean;
    savedGoalRequest: boolean;
    locale: UiLocale;
    width: number;
}

export function inputDeliveryDiagnostic(reason: string, locale: UiLocale): string {
    return reason === inputDeliveryCheckStopped ? uiText(locale, 'input.deliveryCheckStopped') : reason;
}

/** Progress can include both the outgoing request and a different queued input. */
export function presentInputs(
    { activeInputId, previewInputId, pending }: InputObservation,
    { view, processing, savedGoalRequest, locale, width }: InputDisplay,
) {
    if (!pending) return { retained: false, outgoing: '', notice: '' };

    const context = (text: string) => chrome('context', truncateToWidth(text, width, '…'));
    const attention = (text: string) => chrome('attention', truncateToWidth(text, width, '…'));
    const { reconciliationCount, deliveryIssue, waiting } = pending;
    const retained = deliveryIssue !== undefined || reconciliationCount > 0 || (view.state === 'SETTLING' && waiting > 0) || !processing;
    if (reconciliationCount)
        return { retained, outgoing: '', notice: attention(uiText(locale, 'pane.deliveryUncertain', { count: reconciliationCount })) };
    if (deliveryIssue) {
        const reason = inputDeliveryDiagnostic(displayLine(deliveryIssue.reason).trim(), locale) || uiText(locale, 'pane.deliveryIssueReason');
        return { retained, outgoing: '', notice: attention(uiText(locale, 'pane.deliveryIssue', { count: deliveryIssue.count, reason })) };
    }
    if (retained) {
        const notice = savedGoalRequest ? '' : attention(uiText(locale, pending.preview ? 'pane.pending' : 'pane.pendingStatus',
            { count: pending.count, preview: displayLine(pending.preview) }));
        return { retained, outgoing: '', notice };
    }

    let outgoing = '';
    if (pending.activeOwnerPreview && !view.archived && !view.deleted) {
        const chars = Array.from(pending.activeOwnerPreview);
        outgoing = context(displayLine(chars.slice(0, 160).join('')) + (chars.length > 160 ? '…' : ''));
    }

    // The controller previews only the first two waiting rows. The active retry can be further back.
    const count = waiting - (pending.activeInputWaiting ? 1 : 0);
    const next = activeInputId && pending.waitingInputIds[0] === activeInputId ? 1 : 0;
    const preview = pending.waitingPreviews[next];
    if (count <= 0 || preview === undefined) return { retained, outgoing, notice: '' };

    const inputMode = pending.waitingModes[next];
    const mode = uiText(locale, inputMode === 'steer' ? 'input.mode.steer' :
        inputMode === 'follow-up' ? 'input.mode.follow-up' : 'input.mode.idle');
    const alreadyShown = outgoing && pending.waitingInputIds[next] === previewInputId;
    const notice = !preview || alreadyShown
        ? uiText(locale, 'pane.queuedNextStatus', { count, mode })
        : uiText(locale, 'pane.queuedNext', { count, mode, preview: displayLine(preview) });
    return { retained, outgoing, notice: context(notice) };
}
