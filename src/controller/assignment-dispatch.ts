import type { Store } from './store.js';
import { hash } from './change-files.js';
import { boundedSqlText } from './sql-bounds.js';

const object = (raw: string) => {
    const value = JSON.parse(raw) as Record<string, any> | null;
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw Error('Original assignment object unavailable');
    return value;
};

/** Normal capture may add work. On recovery only, reconstruct the dispatch
 * before later queued instructions using the same stored operands. */
export function assignmentDispatchToken(store: Store, id: string, dispatched?: number) {
    if (dispatched !== undefined && (!Number.isSafeInteger(dispatched) || dispatched < 0 || dispatched > 64))
        throw Error('Original assignment dispatch count unavailable');
    const count = dispatched ?? "COALESCE(json_array_length(data,'$.reentries'),0)";
    const last = dispatched === 0 ? 'NULL' : `json_extract(data,'$.reentries[${dispatched === undefined ? '#-1' : dispatched - 1}]')`;
    const operands = `json_object('authorityRecovery',json_extract(data,'$.authorityRecovery'),
        'cancellationSource',json_extract(data,'$.cancellationSource'),'reentryCount',${count},'lastReentry',${last},
        'modelBinding',json_extract(data,'$.modelBinding'),'inputId',json_extract(data,'$.inputId'),
        'instructionsSource',json_extract(data,'$.instructionsSource'))`;
    const row = store.one(`SELECT source_conversation,target,CASE WHEN json_valid(data) THEN ${boundedSqlText(operands, 65536)} ELSE NULL END AS operands
        FROM conversation_assignments WHERE id=?`, id);
    if (!row?.operands)
        throw Error('Original bounded assignment dispatch unavailable');
    return hash({ source: row.source_conversation, target: row.target, operands: object(row.operands) });
}

export function governedInputSource(store: Store, inputId: string, sourceId: string) {
    const input = store.one(`SELECT id,conversation,generation,work,source,state,mode,
        ${boundedSqlText('text', 524288)} AS text,${boundedSqlText('data', 65536)} AS data FROM conversation_inputs WHERE id=?`, inputId ?? null);
    const source = store.one(`SELECT id,conversation,${boundedSqlText('origin', 65536)} AS origin,
        ${boundedSqlText('raw', 524288)} AS raw FROM sources WHERE id=?`, sourceId ?? null);
    if (!input?.data || typeof input.text !== 'string' || !source?.origin || typeof source.raw !== 'string' || input.text !== source.raw)
        throw Error('Original assignment delivery bytes unavailable');
    return { input, source };
}

export function governedAssignmentDelivery(store: Store, id: string) {
    const assignment = store.one(`SELECT ${boundedSqlText('data', 65536)} AS data FROM conversation_assignments WHERE id=?`, id);
    if (!assignment?.data) throw Error('Original bounded assignment input unavailable');
    const data = object(assignment.data), entries = data.reentries ?? [];
    if (!Array.isArray(entries) || entries.length > 64) throw Error('Original bounded assignment input unavailable');
    const reentry = entries.at(-1), inputId = reentry ? reentry.inputId : data.inputId;
    const sourceId = reentry ? reentry.source : data.instructionsSource;
    return { dispatchToken: assignmentDispatchToken(store, id), ...governedInputSource(store, inputId, sourceId) };
}

/** Capture before asynchronous work capture; IDs alone do not bind delivered text. */
export function captureGovernedAssignmentInput(store: Store, id: string) {
    const delivery = governedAssignmentDelivery(store, id);
    return Object.freeze({ dispatchToken: delivery.dispatchToken, fingerprint: hash(delivery) });
}
