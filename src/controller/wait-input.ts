import { sameNativeIdentity } from './native-identity.js';
import { cancelledCapacitySettlement } from './capacity-settlement.js';
import type { NativeIdentity } from './interaction-types.js';
import type { Store } from './store.js';

export const explicitWaitResultPrefix = 'Explicitly resumed authorized dependency outcomes (outcome is not success): ';

interface WaitResultReference {
    assignmentId: string;
    resultId: string;
    conversationId: string;
    workId: string;
    outcome: 'COMPLETE' | 'UNAVAILABLE';
}
interface WaitInput {
    id: string;
    source: string;
    state: string;
    mode: string;
    generation: number;
    text: string;
    data: string | null;
    raw: string;
    origin: string;
    entries: WaitResultReference[];
}

/** Read the generated dependency results for the exact native actor. */
export function readWaitInput(store: Store, actor: NativeIdentity, inputId: string): WaitInput | undefined {
    const input = store.one(`SELECT i.id,i.source,i.state,i.mode,i.generation,
        CASE WHEN length(CAST(i.text AS BLOB))<=131072 THEN i.text END AS text,
        CASE WHEN length(CAST(i.data AS BLOB))<=65536 THEN i.data END AS data,
        CASE WHEN length(CAST(s.raw AS BLOB))<=131072 THEN s.raw END AS raw,
        CASE WHEN length(CAST(s.origin AS BLOB))<=65536 THEN s.origin END AS origin
        FROM conversation_inputs i JOIN sources s ON s.id=i.source AND s.conversation=i.conversation
        WHERE i.id=? AND i.conversation=? AND i.work=?`, inputId, actor.conversationId, actor.workId);
    if (!input?.origin || typeof input.text !== 'string' || input.raw !== input.text || !input.text.startsWith(explicitWaitResultPrefix)) return;
    const origin = JSON.parse(input.origin);
    if (origin?.kind !== 'agent-conversation-input' || !sameNativeIdentity(origin.actor, actor)) return;
    const entries: unknown = JSON.parse(input.text.slice(explicitWaitResultPrefix.length));
    if (!Array.isArray(entries) || entries.length > 64 || entries.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry))) return;
    return { ...input, entries };
}

function parseWaitMetadata(raw: unknown): Record<string, any> {
    const value = typeof raw === 'string' && JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Retained WAIT metadata unavailable');
    return value;
}

const attemptedInput = (data: Record<string, unknown>) => ['nativePromptAttempted', 'nativeInputObserved', 'modelDispatchAttempted',
    'nativeManualAttempted', 'nativeUserBashAttempted', 'interruptedInputRetry'].some(key => Object.hasOwn(data, key) && data[key] !== false);

/** Bind every prior reservation to this input and prove that none reached its native boundary. */
export function readWaitAttempts(store: Store, workId: string, conversationId: string,
    input: { id: string; data: string | null; text: string }, receipt: { newRunId?: string; mergeDiagnosticAssignments?: unknown },
    reservingRunId?: string) {
    const attempts = store.all(`SELECT r.id,r.work,r.epoch,r.generation,r.phase,r.reservation,CASE WHEN length(CAST(r.data AS BLOB))<=65536 THEN r.data END AS data,
        EXISTS (SELECT 1 FROM observations o WHERE o.run=r.id AND CASE WHEN json_valid(o.data) THEN
            json_extract(o.data,'$.type')='native-user-boundary' END) AS observed
        FROM runs r WHERE CASE WHEN json_valid(r.data) THEN json_extract(r.data,'$.initialInputId')=? END
        ORDER BY r.rowid LIMIT 65`, input.id);
    const latest = attempts.at(-1);
    if (receipt.newRunId !== (reservingRunId ?? latest?.id)) return;
    if (!latest) return { attempts };
    if (!Array.isArray(receipt.mergeDiagnosticAssignments) || !receipt.mergeDiagnosticAssignments.length ||
        receipt.mergeDiagnosticAssignments.length > 64 || attempts.length > 64) return;

    const marker = parseWaitMetadata(input.data).interruptedRun;
    let recoveredOwner: { runId: string; epoch: number; generation: number } | undefined;
    for (const run of attempts) {
        const data = parseWaitMetadata(run.data);
        const released = run.reservation === 'released' && !!store.one(
            `${cancelledCapacitySettlement} SELECT lease FROM cancelled WHERE run=?`, workId, run.id);
        const recovered = run.phase === 'INTERRUPTED' && (Number.isSafeInteger(data.recoveredAt) || released) &&
            (data.outcome === undefined || data.outcome === 'interrupted');
        if (run.work !== workId || !(released || run.reservation === 'consumed') || run.observed ||
            !(recovered || run.phase === 'SETTLED' && data.outcome === 'interrupted') ||
            data.kind !== 'ordinary-conversation' || data.conversation !== conversationId || data.raw !== input.text ||
            !['removed', 'not-allocated', 'unbound'].includes(data.cleanup) || attemptedInput(data)) return;
        if (run.id !== latest.id) continue;
        if (marker !== latest.id && !(recovered && (marker === undefined || attempts.some(attempt => attempt.id === marker)))) return;
        if (recovered) recoveredOwner = { runId: latest.id as string, epoch: latest.epoch, generation: latest.generation };
    }
    return { attempts, recoveredOwner };
}
