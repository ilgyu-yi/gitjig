import { isOwnerRecoveryReason } from '../shared/delegation.js';
import { governedInputSource } from './assignment-dispatch.js';
import { publicationView, recordedAssignmentResult, type PublicationReader } from './assignment-publication.js';
import { currentAssignmentResultId } from './assignment-result-attempt.js';
import { sameNativeIdentity } from './native-identity.js';
import { latestWaitResult } from './wait-input.js';
import { originalCallerRun } from './run-census.js';
import { parseUniqueJson } from '../workflow/json.js';
import type { Store } from './store.js';
import type { NativeIdentity } from './interaction-types.js';
import { hash } from './change-files.js';
import { boundedSqlText } from './sql-bounds.js';
import { failedFirstCapture, matchesChangeRequest, stoppedInitialDispatch } from './change-request.js';
const object = (raw: string): Record<string, any> => {
    const value = parseUniqueJson(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw Error('Original assignment object unavailable');
    return value as Record<string, any>;
};
const envelope = (column = 'data') => boundedSqlText(`json_remove(${column},'$.result','$.resultId','$.error','$.publishedForInputId','$.launchResultUnavailable')`,
    65536);
/** Run/work and actor/input generations belong to separate original ordinal domains. */
function ordinaryActorRun(store: Store, actor: NativeIdentity) {
    if (!Number.isSafeInteger(actor?.generation) || actor.generation < 1)
        throw Error('Original conversation input ordinal correspondence unavailable');
    const run = originalCallerRun(store, actor?.runId);
    const work = run ? store.one(`SELECT epoch,generation,${boundedSqlText('data', 1048576)} AS data FROM works WHERE id=?`, actor.workId) : null;
    if (!run?.data || !work?.data || run.work !== actor.workId ||
        !Number.isSafeInteger(run.generation) || run.generation < 1 || !Number.isSafeInteger(run.epoch) || run.epoch < 1 ||
        !Number.isSafeInteger(work.generation) || run.generation > work.generation || !Number.isSafeInteger(work.epoch) || run.epoch > work.epoch)
        throw Error('Original ordinary run ordinal correspondence unavailable');
    const original = object(work.data);
    if (original.kind !== 'ordinary-conversation' || original.conversation !== actor.conversationId ||
        work.epoch === run.epoch && original.ordinaryRoleBinding?.sourceRunId === actor.runId && work.generation !== run.generation)
        throw Error('Original ordinary work ordinal correspondence unavailable');
    // Other admitted operation kinds may legitimately reuse this work ordinal.
    // Only an unambiguous recognized nonordinary discriminator is ignored.
    const candidates = store.all(`SELECT id FROM runs r WHERE work=? AND epoch=? AND generation=? AND
        CASE WHEN length(CAST(data AS BLOB))<=1048576 AND json_valid(data) THEN
            (SELECT CASE WHEN count(*)=1 AND min(type)='text' AND min(value) IN ('native-effect','publication-http','governed-role','governed-check','publication-judgment')
             THEN 0 ELSE 1 END FROM json_each(r.data) WHERE key='kind')
        ELSE 1 END LIMIT 2`, actor.workId, run.epoch, run.generation);
    if (candidates.length !== 1 || candidates[0].id !== actor.runId)
        throw Error('Original ordinary run ordinal correspondence is ambiguous');
    return run;
}
const immutable = (data: Record<string, unknown>) => {
    const { authorityRecovery, cancellationSource, reentries, result, resultId, error, publishedForInputId, launchResultUnavailable, ...rest } = data;
    if (data.contextAssignment)
        delete rest.contextReentry;
    return rest;
};
export function originalGovernedAssignment(store: Store, id: string, archive = true) {
    return readOriginalAssignment(store, id, archive, false);
}
/** The assignment's task conversation keeps its work cursor across owner
 * feedback. A separate role view or direct change does not own that cursor. */
export function assignedChangeId(store: Store, conversation: string, work: string | null): string | undefined {
    if (!work) return;
    return store.one(`SELECT json_extract(w.data,'$.invocation.assignmentId') AS assignment
        FROM works w JOIN conversations c ON c.project=w.project
        WHERE w.id=? AND c.id=? AND json_extract(w.data,'$.kind')='governed-change'
        AND json_extract(w.data,'$.invocation.kind')='agent-governed-assignment'
        AND json_extract(w.data,'$.invocation.conversationId')=c.id`, work, conversation)?.assignment;
}
function readOriginalAssignment(store: Store, id: string, archive: boolean, reentry: boolean) {
    const assignment = store.one(`SELECT id,source_conversation,target,work,state,${archive ? boundedSqlText('data', 65536) : envelope()} AS data FROM conversation_assignments WHERE id=?`,
        id);
    if (!assignment?.data || !assignment.work)
        throw Error('Original bounded governed assignment unavailable');
    const data = object(assignment.data),
        work = store.one(`SELECT id,project,source,lineage,predecessor,state,epoch,generation,${boundedSqlText('data', 1048576)} AS data FROM works WHERE id=?`,
            assignment.work);
    if (!work?.data)
        throw Error('Original bounded assigned work unavailable');
    const value = object(work.data),
        source = store.one(`SELECT id,conversation,${boundedSqlText('origin', 65536)} AS origin,${boundedSqlText('raw', 131072)} AS raw FROM sources WHERE id=?`,
            work.source),
        instructions = store.one(`SELECT id,conversation,${boundedSqlText('origin', 65536)} AS origin,${boundedSqlText('raw', 131072)} AS raw FROM sources WHERE id=?`,
            data.instructionsSource);
    if (data.operation !== 'change' || value.kind !== 'governed-change' || value.invocation?.assignmentId !== id ||
        value.invocation?.conversationId !== assignment.target || value.invocation?.sourceEvent !== data.instructionsSource ||
        hash(value.invocation?.actor) !== hash(data.source) || data.source?.conversationId !== assignment.source_conversation ||
        work.project !== data.projectId || !source?.origin || !source.raw?.trim() || !instructions?.origin || !instructions.raw?.trim() ||
        hash(object(source.origin)) !== hash(value.invocation))
        throw Error('Original assigned task/source correspondence unavailable');
    const initial = store.one(`SELECT conversation,work,source,generation,state,mode,${boundedSqlText('text', 131072)} AS text,
        ${boundedSqlText('data', 65536)} AS data FROM conversation_inputs WHERE id=?`,
        data.inputId),
        instructionOrigin = object(instructions.origin);
    if (instructions.conversation !== assignment.target || instructionOrigin.kind !== 'agent-assignment' || instructionOrigin.event !== id ||
        hash(instructionOrigin.actor) !== hash(data.source) || source.raw !== instructions.raw || !initial?.data ||
        initial.conversation !== assignment.target || initial.work !== work.id || initial.source !== instructions.id ||
        initial.generation !== data.targetGeneration || object(initial.data).assignment !== id)
        throw Error('Original assignment instructions/input correspondence unavailable');
    const delivery = object(initial.data);
    if (initial.state === 'CONFLICTED') {
        const refused = delivery.terminalAssignment?.kind === 'initial-dispatch-interrupted'
            ? stoppedInitialDispatch(store, work.id, instructions.raw) : failedFirstCapture(store, work.id, instructions.raw);
        if (!refused || initial.mode !== 'idle' || initial.text !== instructions.raw ||
            !delivery.terminalAssignment || delivery.governedWork !== undefined ||
            hash(refused) !== hash(delivery.terminalAssignment))
            throw Error('Original assignment capture failure unavailable');
    } else if (initial.state !== 'CONSUMED' || delivery.terminalAssignment !== undefined)
        throw Error('Original assignment instructions/input correspondence unavailable');
    if (reentry && (initial.mode !== 'idle' || initial.text !== instructions.raw || value.raw !== instructions.raw ||
        !matchesChangeRequest(store, work.id, work.source, instructions.raw)))
        throw Error('Original governed request changed');
    return {
        assignment, data, work, value, instructions: instructions.raw as string,
        proof: hash({ source, instructions, invocation: value.invocation, model: value.applicationModelBaseline ?? null })
    };
}
/** A same-task retry can replace the latest result. Verify the matching
 * delivery before using that result for a Goal or an ordinary WAIT. */
export function readReentryDelivery(store: Store, saved: ReturnType<typeof originalGovernedAssignment>, reader: PublicationReader) {
    const { assignment, data } = saved, id = assignment.id;
    const entry = Array.isArray(data.reentries) && data.reentries.length <= 64 && data.reentries.at(-1);
    if (!entry?.inputId || !entry.source || !sameNativeIdentity(entry.actor, reader.identity))
        throw Error('Original assignment reentry actor unavailable');
    const { inputId, source: sourceId, ...dispatch } = entry;
    const { input, source } = governedInputSource(store, inputId, sourceId);
    const delivered = object(input.data), origin = object(source.origin);
    const { kind, originalWork, assignmentId, ...operands } = origin;
    if (input.conversation !== assignment.target || source.conversation !== assignment.target || input.source !== sourceId ||
        input.work !== assignment.work || input.mode !== 'reentry' || delivered.assignment !== id ||
        kind !== 'agent-governed-reentry' || originalWork !== assignment.work || assignmentId !== id || hash(dispatch) !== hash(operands))
        throw Error('Original assignment reentry instructions and task delivery differ');
    const direction = store.one(`SELECT revision,${boundedSqlText('data', 65536)} AS data FROM conversation_directions
        WHERE conversation=? AND source=?`, assignment.target, sourceId);
    if (Object.hasOwn(entry, 'resumeResultId')) {
        if (direction || typeof entry.resumeResultId !== 'string' || source.raw !== JSON.stringify({ resumeResult: entry.resumeResultId }))
            throw Error('Original assignment same-task resume unavailable');
    } else {
        const admitted = direction?.data && object(direction.data);
        if (admitted?.inputId !== inputId || admitted.affectedAssignmentId !== id || admitted.affectedWorkId !== assignment.work)
            throw Error('Original assignment task direction unavailable');
    }
    if (assignment.state === 'COMPLETE') {
        const resultId = currentAssignmentResultId(data);
        const latest = latestWaitResult(store, assignment.target, id);
        const recorded = resultId && latest?.id === resultId && latest.work === assignment.work && latest.data &&
            recordedAssignmentResult(publicationView(store, latest, object(latest.data), reader), assignment, resultId);
        if (input.state !== 'CONSUMED' || delivered.governedWork !== assignment.work || !recorded ||
            recorded.snapshot.reviewReady !== true || recorded.publicationHash !== hash(data.result) ||
            resultId !== 'result-' + hash([assignment.target, ['structured', id, data.result]]))
            throw Error('Current assignment reentry result unavailable. Inspect the original assignment and its latest delivery.');
    }
    return { sourceId, inputId, source, input, direction };
}

/** An omitted assignment selector still has to address the original delegated task. */
export function retainedAssignmentMatches(store: Store, id: string, workId: string, actor: NativeIdentity, capturedRoot?: string) {
    try {
        // Reentry uses the bounded dispatch record including the current outcome.
        // The historical envelope omits the fields that distinguish a stopped launch.
        const { work, data, value } = readOriginalAssignment(store, id, true, true);
        if (work.id !== workId) return false;
        if (data.contextAssignment || data.contextReentry) return true; // Separate inherited-context scope checks.
        const root = capturedRoot ?? store.one(`SELECT json_extract(data,'$.delegation.rootWorkId') AS root FROM works
            WHERE id=? AND json_extract(data,'$.conversation')=?`, actor.workId, actor.conversationId)?.root;
        if (!root || root !== value.invocation.delegationRoot || root !== data.delegationRoot)
            return false;
        if (work.state === 'INTERRUPTED' || data.launchResultUnavailable && !data.resultId)
            return actor.workId === data.source.workId && actor.conversationId === data.source.conversationId;
        return true;
    } catch { return false; }
}
/** Interruption requeues the caller even if it already assigned a task. A
 * retry or a sibling dispatch may advance the input again. Only the original
 * witnessed run proves historical delivery, never authority to dispatch. */
export function interruptedAssignmentInput(store: Store, actor: NativeIdentity) {
    return settledAssignmentInput(store, actor, false);
}

/** A delivered caller may leave a proven recovery instruction behind if the
 * controller stops after its reply but before driving the task. */
export function settledAssignmentInput(store: Store, actor: NativeIdentity, recoveryInstruction: boolean): {
    id: string; state: string; generation: number; withdrawal: string | null; outcome: 'interrupted' | 'delivered';
} | undefined {
    if (actor.launchId !== null || !Number.isSafeInteger(actor.generation) || actor.generation < 1) return;
    return store.one(`SELECT i.id,i.state,i.generation,json_extract(r.data,'$.outcome') AS outcome,
        CASE WHEN i.state='CONFLICTED' AND i.mode IN ('idle','steer','follow-up')
            AND json_extract(i.data,'$.ownerRecovery.previousState')='QUEUED'
            AND json_extract(i.data,'$.ownerRecovery.previousGeneration')=i.generation
            AND length(json_extract(i.data,'$.ownerRecovery.reviewedContext'))=64
            THEN json_extract(i.data,'$.ownerRecovery.reviewedContext') END AS withdrawal
        FROM runs r JOIN conversation_inputs i ON i.work=r.work
        JOIN conversations c ON c.id=i.conversation
        WHERE r.id=? AND r.work=? AND i.conversation=? AND i.id=?
        AND json_extract(r.data,'$.initialInputId')=i.id AND json_extract(r.data,'$.conversation')=i.conversation
        AND json_extract(r.data,'$.kind')='ordinary-conversation' AND json_type(r.data,'$.attainedNative')='true'
        AND json_extract(r.data,'$.ordinaryRoleBinding.sourceRunId')=r.id
        AND json_extract(r.data,'$.ordinaryRoleBinding.conversationId')=i.conversation
        AND json_extract(r.data,'$.raw')=i.text AND json_type(r.data,'$.nativeInputObserved')='true'
        AND r.phase='SETTLED' AND r.reservation='consumed'
        AND json_extract(r.data,'$.cleanup') IN ('removed','unbound') AND json_type(r.data,'$.modelDispatchAttempted')='true'
        AND typeof(i.generation)='integer' AND i.generation BETWEEN ? AND c.generation
        AND ((json_extract(r.data,'$.outcome')='interrupted'
            AND (i.generation>? OR json_extract(i.data,'$.interruptedRun')=r.id)
            AND (i.state='QUEUED' OR i.state='CONFLICTED' AND json_extract(i.data,'$.ownerRecovery.action')='withdraw'
                OR i.generation>? AND i.state IN ('INITIAL_RESERVED','NATIVE_PENDING','CONSUMED')))
            OR (?=1 AND i.generation=? AND i.state='CONSUMED' AND json_extract(r.data,'$.outcome')='delivered'))
        AND EXISTS (SELECT 1 FROM observations o WHERE o.run=r.id AND json_extract(o.data,'$.type')='native-user-boundary'
            AND json_extract(o.data,'$.initialInputId')=i.id)`,
        actor.runId, actor.workId, actor.conversationId, actor.initialInputId, actor.generation, actor.generation, actor.generation,
        Number(recoveryInstruction), actor.generation);
}

/** Historical operands only; never resolves or restores current caller authority. */
export function historicalGovernedAssignment(store: Store, id: string, archive = false, purpose?: 'direct-stop') {
    const saved = originalGovernedAssignment(store, id, archive), actor = saved.data.source;
    const run = ordinaryActorRun(store, actor), data = object(run.data);
    const input = actor?.initialInputId
        ? store.one('SELECT conversation,work,generation,state FROM conversation_inputs WHERE id=?', actor.initialInputId)
        : null;
    if (!data || run.work !== actor.workId || !Number.isSafeInteger(run.epoch) || run.epoch < 1 || run.phase !== 'SETTLED' ||
        run.reservation !== 'consumed' || data.kind !== 'ordinary-conversation' || data.conversation !== actor.conversationId ||
        data.initialInputId !== actor.initialInputId || !data.attainedNative || data.ordinaryRoleBinding?.sourceRunId !== actor.runId ||
        data.ordinaryRoleBinding?.conversationId !== actor.conversationId || !input || input.conversation !== actor.conversationId ||
        input.work !== actor.workId || (input.generation !== actor.generation || input.state !== 'CONSUMED') &&
        (purpose !== 'direct-stop' || saved.data.delegationRoot !== actor.workId || saved.data.contextAssignment ||
            saved.data.contextReentry || !interruptedAssignmentInput(store, actor)) ||
        saved.data.contextAssignment && saved.data.contextAssignment.targetOrigin?.effects?.sourceEpoch !== run.epoch)
        throw Error('Original assignment native caller/run/input correspondence unavailable');
    return saved;
}
export function readAssignmentAuthority(store: Store, id: string, allowRecoveryReady: boolean): {
    actor: NativeIdentity;
    saved?: ReturnType<typeof originalGovernedAssignment>;
    proof?: {
        sourceId: string;
        fingerprint: string;
        epoch: number;
        fromEpoch: number;
        toEpoch: number;
        context: any;
        events: number;
    };
} {
    const row = store.one(`SELECT state,${envelope()} AS data FROM conversation_assignments WHERE id=?`, id);
    if (!row)
        throw Error('Original assignment unavailable');
    if (!row.data) throw Error('Original assignment source unavailable');
    const metadata = object(row.data);
    if (row.state === 'RECOVERY_READY' && !allowRecoveryReady)
        throw Error('Recovered assignment requires explicit same-assignment queued reentry before execution');
    if (!Object.hasOwn(metadata, 'authorityRecovery')) {
        if (!metadata.source || typeof metadata.source !== 'object' || Array.isArray(metadata.source))
            throw Error('Original assignment source unavailable');
        return { actor: metadata.source as NativeIdentity };
    }
    const saved = originalGovernedAssignment(store, id, false), { assignment, work } = saved;
    let current = saved.data, bytes = 0, events = 0, latest: any = null, laterFrom = Infinity, laterRoot = Infinity;
    const seen = new Set<string>();
    while (Object.hasOwn(current, 'authorityRecovery')) {
        const pointer = current.authorityRecovery;
        if (!pointer || pointer.version !== 1 || typeof pointer.sourceId !== 'string' || seen.has(pointer.sourceId) || ++events > 64)
            throw Error('Original assignment authority history unavailable');
        seen.add(pointer.sourceId);
        const source = store.one(`SELECT id,conversation,${boundedSqlText('origin', 65536)} AS origin,${boundedSqlText('raw', 131072)} AS raw FROM sources WHERE id=?`,
            pointer.sourceId);
        if (!source?.origin || !source.raw)
            throw Error('Original assignment authority event unavailable');
        bytes += Buffer.byteLength(source.origin) + Buffer.byteLength(source.raw);
        if (bytes > 1048576)
            throw Error('Original assignment authority history exceeds its bounded profile');
        const origin = object(source.origin), event = object(source.raw), previous = event.previous, actor = origin.actor as NativeIdentity;
        if (origin.kind !== 'agent-assignment-recovery' || source.conversation !== assignment.source_conversation || origin.assignmentId !== id ||
            event.version !== 1 || event.assignmentId !== id || event.workId !== work.id || event.proof !== saved.proof || !previous ||
            previous.id !== id || previous.work !== work.id || previous.target !== assignment.target ||
            previous.source_conversation !== assignment.source_conversation || previous.state !== 'CANCELLED' || typeof previous.data !== 'string' ||
            Buffer.byteLength(previous.data) > 65536 || !isOwnerRecoveryReason(event.reason) ||
            !Number.isSafeInteger(event.fromEpoch) || event.fromEpoch < 1 ||
            event.toEpoch !== event.fromEpoch + 1 || event.root?.id !== saved.data.source?.workId || actor?.workId !== event.root.id ||
            actor.conversationId !== assignment.source_conversation || !Number.isSafeInteger(event.root.direction) || event.root.direction < 0 ||
            hash(event.delegation) !== hash(saved.data.delegation))
            throw Error('Original assignment authority event correspondence changed');
        if (!Number.isSafeInteger(event.toEpoch) || !Number.isSafeInteger(event.root.epoch) || event.root.epoch < 1 || event.toEpoch >= laterFrom ||
            event.root.epoch > laterRoot)
            throw Error('Original assignment recovery transition order changed');
        laterFrom = event.fromEpoch;
        laterRoot = event.root.epoch;
        const prior = object(previous.data);
        if (hash(immutable(current)) !== hash(immutable(prior)))
            throw Error('Original assignment authority cannot change task operands');
        const run = ordinaryActorRun(store, actor),
            runData = object(run.data),
            input = store.one('SELECT work,conversation,generation FROM conversation_inputs WHERE id=?', actor.initialInputId);
        if (!runData || run.work !== event.root.id || run.epoch !== event.root.epoch || runData.kind !== 'ordinary-conversation' ||
            runData.conversation !== actor.conversationId || runData.initialInputId !== actor.initialInputId || !input || input.work !== run.work ||
            input.conversation !== actor.conversationId || input.generation !== actor.generation)
            throw Error('Original recovery caller admission unavailable');
        latest ??= { sourceId: source.id, origin, event };
        current = prior;
    }
    const root = store.one('SELECT state,epoch,source FROM works WHERE id=?', latest.event.root.id);
    if (!root || !['ACTIVE', 'DELIVERED'].includes(root.state) || root.epoch !== latest.event.root.epoch ||
        root.source !== latest.event.root.source || assignment.state === 'CANCELLED' ||
        ['CANCELLED', 'UNKNOWN', 'INTERRUPTED'].includes(work.state) || work.epoch < latest.event.toEpoch)
        throw Error('Recovered assignment authority is stale; recover its original task');
    return {
        actor: latest.origin.actor as NativeIdentity, saved,
        proof: {
            sourceId: latest.sourceId,
            fingerprint: hash({ sourceId: latest.sourceId, origin: latest.origin, event: latest.event, original: saved.proof }),
            epoch: latest.event.root.epoch, fromEpoch: latest.event.fromEpoch, toEpoch: latest.event.toEpoch,
            context: latest.event.contextAuthority ?? null, events
        }
    };
}
