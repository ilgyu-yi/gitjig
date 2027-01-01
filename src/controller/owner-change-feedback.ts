import { jsonSha256 } from '../shared/digest.js';
import { sameJson } from '../shared/values.js';
import type { InputDecision } from '../workflow/types.js';
import { inspectCapturedInputSource, readSubmittedFiles, type InputContextManifest } from './input-context.js';
import type { Store } from './store.js';

// Admission and the role bundle must count the same distinct sources, including
// owner messages that also appear in the task's direction history.
export function changeRequirementSources(source: string, owner: { id: string; assignmentInputs?: { id: string }[] } | null,
    directions: { source: string }[], requirements: string[]) {
    return [...new Set([source, ...(owner ? [owner.id] : []), ...(owner?.assignmentInputs?.map(input => input.id) ?? []),
        ...directions.map(input => input.source), 'owner-request', ...requirements.map((_, index) => `owner-constraint-${index}`)])];
}

// A direct change belongs to its admitting conversation even if later replies
// replace its cursor or the owner leaves and returns to the project.
export const directOwnerBinding = `CASE WHEN json_valid(s.origin) AND json_valid(w.data) THEN
    json_extract(s.origin,'$.kind')='owner-conversation-change'
    AND json_extract(s.origin,'$.conversationId')=s.conversation
    AND json_extract(w.data,'$.conversation')=s.conversation END`;

export function directChangeOwner(store: Store, work: string) {
    return store.one(`SELECT w.project,s.conversation,json_extract(s.origin,'$.expectedGeneration') AS generation
        FROM works w JOIN sources s ON s.id=w.source
        WHERE w.id=? AND ${directOwnerBinding}`, work);
}

export function isDirectChangeOwner(store: Store, workId: string, conversationId: string, projectId: string): boolean {
    return !!store.one(`SELECT 1 FROM works w JOIN change_state c ON c.work=w.id JOIN sources s ON s.id=w.source
        WHERE w.id=? AND s.conversation=? AND w.project=? AND ${directOwnerBinding}
        AND json_extract(s.origin,'$.uid')=? AND json_extract(w.data,'$.invocation')=json(s.origin)`,
        workId, conversationId, projectId, process.getuid?.() ?? null);
}

interface Direction {
    conversation: string;
    revision: number;
    input_id: string;
    source: string;
    text: string;
    data: { affectedWorkId: string | null; affectedGeneration: number; affectedRunId: string | null; effectHold: boolean; inherited?: boolean };
}

function assessmentId(work: string, input: Direction) {
    // First ordinary admission after a project change assigns the delivery
    // identifiers. The submitted text, direction and any later claim still bind.
    const { affectedWorkId, affectedGeneration, affectedRunId, ...direction } = input.data;
    return 'owner-change-feedback:' + jsonSha256([work, input.conversation, input.revision, input.input_id, input.source, input.text, direction]);
}

// Ordinary input delivery and accepted waits depend on the exact original
// direction bytes. Record only the managed judgment on its own adjudicator run.
export function recordOwnerFeedback(store: Store, work: string, input: Direction, run: string, decision: InputDecision & { launch: string }) {
    store.run('INSERT INTO observations VALUES(?,?,?)', assessmentId(work, input), run,
        JSON.stringify({ kind: 'owner-change-feedback', work, source: input.source, launch: decision.launch, digest: jsonSha256(decision) }));
}

// Before the first ordinary admission in a new project the cursor still
// belongs to the previous one. Withdrawing delivery can leave it that way
// permanently. Read the original transition preceding this owner source.
function unassignedScope(store: Store, input: Direction) {
    const submitted = store.one(`SELECT s.rowid AS position,s.origin,i.work,i.data FROM conversation_inputs i
        JOIN sources s ON s.id=i.source AND s.conversation=i.conversation
        WHERE i.id=? AND i.conversation=? AND i.source=?`, input.input_id, input.conversation, input.source);
    if (!submitted) throw Error('Original owner feedback source unavailable');
    const origin = JSON.parse(submitted.origin);
    if (origin.kind !== 'owner-conversation-input') {
        const data = JSON.parse(submitted.data);
        if (!data.context && !data.ownerRecovery && (origin.kind === 'goal-continuation' && origin.goalId ||
            origin.kind === 'agent-conversation-input' && origin.actor)) return;
        throw Error('Original owner feedback source cannot be verified');
    }
    const event = store.one(`SELECT id,origin,raw FROM sources WHERE conversation=? AND rowid<?
        AND CASE WHEN json_valid(origin) THEN json_extract(origin,'$.kind')='owner-scope-transition' END
        ORDER BY rowid DESC LIMIT 1`, input.conversation, submitted.position);
    const transition = event && JSON.parse(event.raw);
    if (!transition || JSON.parse(event.origin).uid !== process.getuid?.() || origin.uid !== process.getuid?.() ||
        transition.sourceId !== event.id || transition.conversationId !== input.conversation ||
        transition.priorWorkId !== submitted.work || transition.toGeneration !== input.data.affectedGeneration ||
        !Number.isSafeInteger(transition.fromGeneration) || transition.fromGeneration + 1 !== transition.toGeneration ||
        (transition.projectId !== null && typeof transition.projectId !== 'string') || origin.context && (origin.context.projectId !== transition.projectId ||
            origin.context.submissionGeneration !== transition.toGeneration))
        throw Error('Original owner feedback project cannot be verified');
    if (!origin.context) {
        // Plain text has no captured project manifest. Confirm the other end
        // of this scope, even after the conversation has moved again.
        const end = store.one(`SELECT json_extract(raw,'$.priorProjectId') AS project,json_type(raw,'$.priorProjectId') IS NULL AS missing FROM sources
            WHERE conversation=? AND rowid>? AND CASE WHEN json_valid(origin) THEN json_extract(origin,'$.kind')='owner-scope-transition' END
            ORDER BY rowid LIMIT 1`, input.conversation, submitted.position)
            ?? store.one(`SELECT c.project FROM conversations c JOIN conversation_state s ON s.conversation=c.id
                WHERE c.id=? AND json_extract(s.data,'$.scopeTransition.sourceId')=?`, input.conversation, event.id);
        if (end?.missing || end?.project !== transition.projectId) throw Error('Original owner feedback project changed');
    }
    return { project: transition.projectId, transition, event };
}

/** An idle message can still have the last change as its delivery cursor after a project switch. */
export function ownerDeliveryScope(store: Store, work: { id: string; project: string }, project: string | null,
    input: Direction, transition: unknown) {
    if (work.project === project)
        return input.data.affectedWorkId === work.id ? { kind: 'feedback' as const } : undefined;
    if (input.data.affectedWorkId !== null) return;
    try {
        const scope = unassignedScope(store, input);
        if (scope && scope.project === project && sameJson(scope.transition, transition))
            return { kind: 'separate' as const, event: scope.event };
    } catch {
        // Keep the request inspectable when the original scope cannot be proved.
    }
}

export function submittedOwnerSource(store: Store, project: string | null, input: Pick<Direction, 'input_id' | 'conversation' | 'text' | 'source'>) {
    const { row, origin, value, data } = inspectCapturedInputSource(store, input.input_id, { kind: 'historical', projectId: project });
    if (['agent-conversation-input', 'agent-assignment', 'agent-governed-reentry', 'goal-continuation'].includes(origin.kind)) return;
    if (origin.kind !== 'owner-conversation-input' || origin.uid !== process.getuid?.() ||
        row.conversation !== input.conversation || row.text !== input.text || row.source !== input.source ||
        store.one('SELECT conversation FROM sources WHERE id=?', row.source)?.conversation !== input.conversation ||
        !value && row.source_raw !== input.text || !['idle', 'steer', 'follow-up'].includes(row.mode))
        throw Error('Original owner feedback cannot be verified');
    return { row, data, value };
}

/** A separate ordinary answer can move a reviewer's question to a new work
 * cursor. Its direction still belongs to the original role launch. */
function answeredRoleInput(store: Store, work: string, project: string, input: Direction, replyWork: string, manifest?: InputContextManifest) {
    const admissions = store.all(`SELECT json_extract(r.data,'$.inputContext') AS captured FROM conversation_inputs initial
        JOIN role_launches l ON l.id=json_extract(initial.data,'$.launchId') AND l.work=initial.work
        JOIN works original ON original.id=initial.work AND original.source=initial.source
        JOIN works reply ON reply.id=? AND reply.project=original.project
        JOIN runs r ON r.work=reply.id AND json_extract(r.data,'$.initialInputId')=?
        WHERE initial.work=? AND original.project=? AND initial.mode='initial' AND initial.conversation=?
            AND initial.generation=? AND l.run=? AND json_extract(reply.data,'$.kind')='ordinary-conversation'
            AND json_extract(reply.data,'$.conversation')=initial.conversation
            AND json_extract(r.data,'$.conversation')=initial.conversation AND json_extract(r.data,'$.kind')='ordinary-conversation'`,
        replyWork, input.input_id, work, project, input.conversation, input.data.affectedGeneration, input.data.affectedRunId);
    return admissions.length > 0 && admissions.every(row => sameJson(JSON.parse(row.captured ?? 'null'), manifest ?? null));
}

/** A fresh role sees the files submitted with its owner's directions. Keep
 * the direction rows and all historical delivery receipts unchanged. */
export async function prepareOwnerInputFiles(store: Store, stateRoot: string, work: string,
    inputs: readonly (Direction & { sourceOrigin: string })[], promptLimit: number, assigned?: () => InputContextManifest[]) {
    // Inherited directions archive another conversation's wording. They do not
    // authorize opening that parent project's files in the receiving project.
    const directions = inputs.filter(input => input.sourceOrigin === 'owner-conversation-input' && !input.data.inherited);
    if (!directions.length && !assigned) return;
    const observe = () => {
        const prior = assigned?.() ?? [];
        if (!directions.length) return { manifests: prior };
        const owner = directChangeOwner(store, work);
        const project = owner?.project ?? store.one('SELECT project FROM works WHERE id=?', work).project;
        const manifests = directions.map(input => {
            const submission = submittedOwnerSource(store, project, input);
            if (!submission || input.conversation !== owner?.conversation &&
                (input.data.affectedWorkId !== work || submission.row.work !== work &&
                    !answeredRoleInput(store, work, project, input, submission.row.work, submission.value)))
                throw Error('Original owner feedback work changed');
            return submission.value;
        });
        return { owner, project, manifests: [...prior, ...manifests] };
    };
    const captured = observe(), binding = jsonSha256(captured);
    const files = await readSubmittedFiles(stateRoot, captured.manifests, promptLimit,
        () => Error(`Captured owner files exceed the role prompt limit of ${promptLimit} bytes`));
    const digest = jsonSha256(files ?? null);
    return {
        files,
        assertCurrent(delivered: unknown) {
            if (jsonSha256(delivered ?? null) !== digest || jsonSha256(observe()) !== binding)
                throw Error('Original owner files changed during role preparation');
        }
    };
}

/** Read the submission, including its original file references, without opening the files. */
export function ownerInstruction(store: Store, project: string, input: Direction) {
    const source = submittedOwnerSource(store, project, input);
    if (!source) return;
    const { row, data } = source;
    return {
        inputId: input.input_id, directionRevision: input.revision, text: row.source_raw as string,
        withdrawn: row.state === 'CONFLICTED' && data.ownerRecovery?.action === 'withdraw'
    };
}

export function ownerFeedback(store: Store, work: string, project: string, input: Direction) {
    const affected = input.data.affectedWorkId;
    const scope = affected === null
        ? unassignedScope(store, input)
        : store.one(`SELECT project FROM works WHERE id=? AND json_extract(data,'$.conversation')=?
            AND json_extract(data,'$.kind')='ordinary-conversation' AND json_extract(data,'$.assignmentId') IS NULL`,
            affected, input.conversation);
    if (scope?.project !== project) return;
    const source = submittedOwnerSource(store, project, input);
    if (!source) return;
    if (affected !== null && source.row.work !== affected)
        throw Error('Original owner feedback cannot be verified');
    const applied = store.one(`SELECT o.data,l.id,json_extract(r.data,'$.protocol.inputDecisions') AS decisions
        FROM observations o LEFT JOIN role_launches l ON l.run=o.run AND l.work=? AND l.role='adjudicator'
            AND l.status='COMPLETE' AND l.id=json_extract(o.data,'$.launch')
        LEFT JOIN role_outputs r ON r.launch=l.id AND r.status='usable' WHERE o.id=?`, work, assessmentId(work, input));
    if (!applied) return { ...input, data: { ...input.data, effectHold: true } };
    const assessmentReceipt = JSON.parse(applied.data);
    const selected = JSON.parse(applied.decisions)?.find((d: InputDecision) => d.inputId === input.input_id && d.directionRevision === input.revision);
    const decision = { ...selected, launch: applied.id };
    if (assessmentReceipt.kind !== 'owner-change-feedback' || assessmentReceipt.work !== work || assessmentReceipt.source !== input.source ||
        !['scope-change', 'explanation'].includes(decision.impact) || assessmentReceipt.digest !== jsonSha256(decision))
        throw Error('Original owner feedback decision changed');
    return { ...input, data: { ...input.data, effectHold: false, decision } };
}
