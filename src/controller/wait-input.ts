import { sameNativeIdentity } from './native-identity.js';
import type { NativeIdentity } from './interaction-types.js';
import type { Store } from './store.js';

export const explicitWaitResultPrefix = 'Explicitly resumed authorized dependency outcomes (outcome is not success): ';

export function latestWaitResult(store: Store, conversationId: string, assignmentId: string) {
    return store.one(`SELECT id,conversation,work,CASE WHEN length(CAST(data AS BLOB))<=131072 THEN data END AS data
        FROM conversation_results WHERE conversation=? AND json_valid(data) AND json_extract(data,'$.assignmentId')=?
        ORDER BY rowid DESC LIMIT 1`, conversationId, assignmentId);
}

interface WaitResultReference {
    assignmentId: string;
    resultId: string;
    conversationId: string;
    workId: string | null;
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
