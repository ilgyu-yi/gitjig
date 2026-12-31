import { parseUniqueJson } from '../workflow/json.js';
import { interruptedAssignmentInput, originalGovernedAssignment, readReentryDelivery } from './assignment-recovery-history.js';
import { hash } from './change-files.js';
import type { NativeIdentity } from './interaction-types.js';
import { sameNativeIdentity } from './native-identity.js';
import { originalCallerRun } from './run-census.js';
import { boundedSqlText } from './sql-bounds.js';
import type { Store } from './store.js';

/** An explicit same-task dispatch keeps its original assignment source. Find
 * every such obligation, including one superseded by another caller. */
export function goalReentryIds(store: Store, goal: string) {
    const rows = store.all(`WITH authors AS (SELECT run,conversation FROM goal_attempts WHERE goal=? AND kind='author')
        SELECT a.id FROM conversation_assignments a
        WHERE a.source_conversation IN (SELECT conversation FROM authors)
        AND CASE WHEN json_valid(a.data) THEN
            json_extract(a.data,'$.operation')='change' AND json_type(a.data,'$.contextAssignment') IS NULL
            AND json_type(a.data,'$.contextReentry') IS NULL AND (EXISTS (
                SELECT 1 FROM json_each(a.data,'$.reentries') r
                WHERE CASE WHEN r.type='object' THEN json_extract(r.value,'$.actor.runId') END IN (SELECT run FROM authors))
            OR EXISTS (
                SELECT 1 FROM conversation_inputs i JOIN sources s ON s.id=i.source
                WHERE i.conversation=a.target AND i.work=a.work AND i.mode='reentry'
                AND CASE WHEN json_valid(s.origin) THEN json_extract(s.origin,'$.kind')='agent-governed-reentry'
                    AND json_extract(s.origin,'$.assignmentId')=a.id
                    AND json_extract(s.origin,'$.actor.runId') IN (SELECT run FROM authors) END))
        END LIMIT 129`, goal);
    if (rows.length > 128) throw Error('Goal provenance closure exceeds128 links; explicit recovery required');
    return new Set<string>(rows.map(row => row.id));
}

function object(raw: string) {
    const value = parseUniqueJson(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Original Goal reentry record unavailable');
    return value as Record<string, any>;
}

/** Bind a later Goal to the actual instructions and delivery. Do not alter the
 * original producer or treat a recovery grant as a new assignment. */
export function goalReentry(store: Store, goal: string, id: string) {
    const saved = originalGovernedAssignment(store, id);
    const { assignment, data, value, proof } = saved;
    const entry = Array.isArray(data.reentries) && data.reentries.length <= 64 && data.reentries.at(-1);
    const actor: NativeIdentity = entry?.actor;
    if (!actor || actor.conversationId !== assignment.source_conversation || actor.workId !== data.source.workId ||
        data.contextAssignment || data.contextReentry || !entry.inputId || !entry.source)
        throw Error('Original Goal reentry actor unavailable');
    const author = store.one(`SELECT a.id,i.generation,${boundedSqlText('a.data', 1048576)} AS data,
        ${boundedSqlText('w.data', 1048576)} AS caller FROM goal_attempts a JOIN runs r ON a.run=r.id JOIN works w ON w.id=r.work
        JOIN conversation_inputs i ON i.id=a.input AND i.conversation=a.conversation AND i.work=r.work
        WHERE a.goal=? AND a.kind='author' AND a.conversation=? AND a.input=? AND a.run=? AND r.work=?`,
        goal, actor.conversationId, actor.initialInputId, actor.runId, actor.workId);
    const run = author && originalCallerRun(store, actor.runId), producer = run?.data && object(run.data);
    const caller = author?.caller && object(author.caller), delegation = caller?.delegation;
    if (!author?.data || !sameNativeIdentity(actor, object(author.data).identity) || actor.launchId !== null ||
        author.generation !== actor.generation && !interruptedAssignmentInput(store, actor) ||
        producer?.kind !== 'ordinary-conversation' || producer.conversation !== actor.conversationId ||
        producer.initialInputId !== actor.initialInputId || producer.ordinaryRoleBinding?.sourceRunId !== actor.runId ||
        producer.ordinaryRoleBinding?.conversationId !== actor.conversationId || producer.attainedNative !== true ||
        caller?.kind !== 'ordinary-conversation' || caller.conversation !== actor.conversationId ||
        !delegation?.rootWorkId || delegation.rootWorkId !== data.delegationRoot || delegation.rootWorkId !== value.invocation.delegationRoot ||
        !Array.isArray(delegation.projectIds) || !delegation.projectIds.includes(data.projectId))
        throw Error('Current task dispatch does not belong to this Goal author and project scope');
    const { inputId, sourceId, source, input, direction } = readReentryDelivery(store, saved, { identity: actor, delegation });
    return { attemptId: author.id, actor, inputId, sourceId, fingerprint: hash({ proof, source, input, direction, delegation, producer }) };
}
