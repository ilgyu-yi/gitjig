import { jsonSha256 } from '../shared/digest.js';
import { goalEndpoint, goalTextIssue, goalTextLimits, maximumGoalCriteria } from './goal-definition.js';
import { boundedSqlText } from './sql-bounds.js';
import type { Store } from './store.js';

// Bound the definition independently of accumulated plans and findings.
// A historical goal without an endpoint must retain that exact shape.
export function goalDefinitionSql(column: string) {
    const fields = `'objective',json_extract(${column},'$.objective'),'criteria',json_extract(${column},'$.criteria')`;
    return boundedSqlText(`CASE WHEN json_type(${column},'$.endpoint') IS NULL THEN json_object(${fields})
        ELSE json_object(${fields},'endpoint',json_extract(${column},'$.endpoint')) END`, 131072);
}

function matchingDefinition(definition: any, fingerprint: string) {
    const objective = definition?.objective, criteria = definition?.criteria;
    if (goalTextIssue(objective, goalTextLimits.objective) || !Array.isArray(criteria) || !criteria.length ||
        criteria.length > maximumGoalCriteria || criteria.some(value => goalTextIssue(value, goalTextLimits.criterion))) return;
    const fields = {
        objective: objective as string, criteria: criteria as string[],
        ...(Object.hasOwn(definition, 'endpoint') ? { endpoint: goalEndpoint(definition.endpoint) } : {})
    };
    return jsonSha256(fields) === fingerprint ? fields : undefined;
}

/** The caller binds the exact author attempt and run. An owner decision is
 * evidence of the definition in force then, never a new execution grant. */
export function acceptedAuthorDefinition(store: Store, conversationId: string, row: {
    goal: string; revision: number; ordinal: number; currentGoal: string;
}, owner: any) {
    if (!Number.isSafeInteger(row.ordinal) || row.ordinal < 1 || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
        owner?.version !== 1 || owner.goalId !== row.goal || owner.goalRevision !== row.revision || owner.conversationId !== conversationId ||
        typeof owner.eventId !== 'string' || !owner.eventId || owner.eventId.length > 150 ||
        typeof owner.definitionHash !== 'string' || !/^[a-f0-9]{64}$/u.test(owner.definitionHash) ||
        !Number.isSafeInteger(owner.turnLimit) || owner.turnLimit < row.ordinal) return;
    const retainedEvent = store.one(`SELECT rowid AS sequence,id,goal,kind,data FROM goal_events WHERE id=? AND goal=? AND kind='owner-resume'
        AND length(CAST(data AS BLOB))<=65536`, owner.eventId, row.goal);
    if (!retainedEvent) return;
    const { sequence, ...event } = retainedEvent;
    if (jsonSha256(event) !== owner.eventFingerprint) return;
    const decision = JSON.parse(event.data);
    if (decision?.version !== 1 || decision.conversationId !== conversationId || decision.acceptedGoalRevision !== row.revision ||
        decision.definitionHash !== owner.definitionHash || decision.turnLimit !== owner.turnLimit || decision.uid !== process.getuid?.()) return;
    const current = matchingDefinition(JSON.parse(row.currentGoal), owner.definitionHash);
    if (current) return current;
    // Only the first later definition change records what this attempt saw.
    // Up to 40 KiB of accepted text plus a 4 KiB reason can double in JSON.
    const change = store.one(`SELECT CASE WHEN length(CAST(data AS BLOB))<=131072 THEN data END AS data
        FROM goal_events WHERE goal=? AND rowid>? AND kind='owner-definition' ORDER BY rowid LIMIT 1`, row.goal, sequence);
    const saved = change?.data && JSON.parse(change.data);
    if (saved && saved.uid === decision.uid) return matchingDefinition(saved.previous, owner.definitionHash);
}
