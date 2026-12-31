import type { ConversationView, RunConversationOptions } from './interaction-types.js';
import type { Store } from './store.js';
import { sameJson } from '../shared/values.js';
import { cancelledCapacitySettlement, hasNativeInputAttempt } from './capacity-settlement.js';

export type ManualAction = NonNullable<RunConversationOptions['manual']>;

/** A shell command must never become the owner request of a new delegation root. */
export function requireShellHistory(view: ConversationView, work: { id: string; project: string | null; data: string } | null) {
    if (!view.projectId)
        throw new Error('PROJECT_UNBOUND: choose a project with /project before running shell commands');
    const data = work && JSON.parse(work.data);
    if (!view.historyRef || !work || work.id !== view.workId || work.project !== view.projectId ||
        data.kind !== 'ordinary-conversation' || data.conversation !== view.conversationId)
        throw new Error('USER_BASH_HISTORY_REQUIRED: send a first message in the selected project or use a standalone local check');
}

export function manualOrigin(action: ManualAction) {
    const uid = process.getuid?.();
    return action.kind === 'bash'
        ? { kind: 'owner-native-shell-action', uid, command: action.command, excludeFromContext: action.excludeFromContext }
        : { kind: 'owner-native-history-action', uid, action: action.kind };
}

/** The submitted shell text can include editor whitespace. Never infer the operation from that text. */
export function matchesManualInput(store: Store, input: any, action: ManualAction) {
    if (!input || input.mode !== 'manual' || !action || !['bash', 'compact', 'navigate-tree'].includes(action.kind))
        return false;
    const source = store.one('SELECT * FROM sources WHERE id=?', input.source);
    if (!source || source.conversation !== input.conversation || source.raw !== input.text ||
        (action.kind !== 'bash' && input.text !== JSON.stringify(action))) return false;
    try {
        return sameJson(JSON.parse(input.data).manual, action) && sameJson(JSON.parse(source.origin), manualOrigin(action));
    } catch { return false; }
}

export function manualReservationRefunded(store: Store, run: { id: string; work: string }) {
    return !!store.one(`${cancelledCapacitySettlement} SELECT lease FROM cancelled WHERE run=?`, run.work, run.id);
}

/** An interrupted reservation can be withdrawn only before the recorded native boundary. */
export function manualStoppedBeforeDispatch(store: Store, input: any, run: any, data: any) {
    const recovered = run.phase === 'INTERRUPTED' && data.outcome === undefined;
    const stopped = run.phase === 'SETTLED' && data.outcome === 'interrupted' && JSON.parse(input.data).interruptedRun === run.id;
    if (!recovered && !stopped || run.work !== input.work || data.kind !== 'ordinary-conversation' ||
        data.conversation !== input.conversation || data.raw !== input.text || data.initialInputId !== input.id ||
        hasNativeInputAttempt(data) || !matchesManualInput(store, input, data.manualAction))
        return false;
    if (run.reservation === 'released')
        return manualReservationRefunded(store, run);
    return run.reservation === 'consumed' && (stopped || Number.isSafeInteger(data.recoveredAt) && data.recoveredAt > 0) &&
        ['removed', 'not-allocated', 'unbound'].includes(data.cleanup);
}
