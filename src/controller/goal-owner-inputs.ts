import path from 'node:path';
import { readOriginalGoalObjective, singleText } from './captured-input-presentation.js';
import { hash } from './change-files.js';
import { assignmentWaitCaller, sameGoalProjectWait } from './consumed-wait.js';
import { inspectCapturedInputSource, retainedPreparedInput, type InputContextManifest } from './input-context.js';
import { nativeHistoryIdentity, readNativeHistoryWitness, type NativeHistoryCheckpoint } from './history.js';
import { sameNativeIdentity } from './native-identity.js';
import { privateFile } from './ownership.js';
import type { NativeIdentity } from './interaction-types.js';
import type { Store } from './store.js';
import { sameJson } from '../shared/values.js';

interface OwnerSubmission {
    inputId: string;
    sourceId: string;
    goalRevision: number;
    directionRevision: number;
    matchesCurrentDefinition: boolean | null;
    text: string;
}

interface GoalScope { id: string; conversation: string; revision: number }
interface AssignmentScope { ordinal: number; workId: string; rootSource: string; project: string }

// An unbound goal can coordinate multiple projects. An automatic turn
// after a WAIT must respect the same boundary as the WAIT continuation.
function firstProjectTurn(store: Store, goal: string, oldest: number, assignment: AssignmentScope) {
    const waits = store.all(`SELECT a.ordinal,a.run,a.input,json_extract(a.data,'$.identity') AS actor,
        json_extract(r.data,'$.waitInputDigest') AS digest,json_extract(r.data,'$.goalWaitDigest') AS goalDigest FROM goal_attempts a
        JOIN runs r ON r.id=a.run JOIN conversation_inputs i ON i.id=a.input JOIN sources s ON s.id=i.source
        WHERE a.goal=? AND a.kind='author' AND a.ordinal>? AND a.ordinal<=? AND r.work=?
        AND json_extract(s.origin,'$.kind')='agent-conversation-input' ORDER BY a.ordinal DESC`,
        goal, oldest, assignment.ordinal, assignment.workId);
    const consumed = new Set<string>();
    for (const wait of waits) {
        // An undispatched attempt can be followed by a charged retry on
        // this exact input. Only its verified consuming run delivered it.
        if (consumed.has(wait.input)) continue;
        const actor = JSON.parse(wait.actor);
        if (actor?.workId !== assignment.workId || actor.runId !== wait.run || actor.initialInputId !== wait.input ||
            !(wait.goalDigest ? sameGoalProjectWait(store, actor, wait.goalDigest, goal, assignment.project) :
                wait.digest && assignmentWaitCaller(store, actor, wait.digest, assignment.project))) return wait.ordinal as number;
        consumed.add(wait.input);
    }
    return 1;
}

export function goalOwnerInputs(store: Store, goal: GoalScope, project: string | null, definitionHash: string) {
    const inputs: OwnerSubmission[] = [], manifests: InputContextManifest[] = [], proofs: string[] = [];
    for (const { input, value, proof } of verifiedGoalInputs(store, goal, project, definitionHash)) {
        inputs.push(input);
        if (value?.files.length) manifests.push(value);
        proofs.push(proof);
    }
    return inputs.length ? { inputs, manifests, proof: hash(proofs) } : undefined;
}

interface OwnerAdmission {
    id: string;
    run: string;
    input: string;
    revision: number;
    inputId: string;
    identity: string;
    continuation: string | null;
}

/** A consumed delivery and an interrupted delivery must agree with the same original author evidence. */
function readOwnerDelivery(store: Store, goal: GoalScope, project: string | null, candidate: OwnerAdmission, historical: boolean) {
    const { row, origin, value, data } = inspectCapturedInputSource(store, candidate.inputId,
        historical ? { kind: 'historical', projectId: project } : undefined);
    const actor: NativeIdentity = JSON.parse(candidate.identity);
    const run = store.one('SELECT r.id,r.work,r.data,w.project FROM runs r JOIN works w ON w.id=r.work WHERE r.id=?', candidate.run);
    const admitted = run && JSON.parse(run.data);
    const direction = store.one(`SELECT d.* FROM conversation_directions d JOIN sources s
        ON s.id=d.source AND s.conversation=d.conversation WHERE d.conversation=? AND d.source=?`, goal.conversation, row.source);
    const binding = direction && JSON.parse(direction.data);
    if (origin.kind !== 'owner-conversation-input' || origin.uid !== process.getuid?.() || !value && row.source_raw !== row.text || row.conversation !== goal.conversation ||
        actor.conversationId !== goal.conversation || actor.workId !== row.work || actor.runId !== candidate.run ||
        actor.initialInputId !== candidate.input || actor.generation !== row.generation || run?.work !== actor.workId ||
        run.project !== project || admitted.kind !== 'ordinary-conversation' || admitted.conversation !== goal.conversation ||
        admitted.initialInputId !== candidate.input || binding?.inputId !== row.id || !['idle', 'steer', 'follow-up'].includes(row.mode))
        throw Error('Original goal owner input or author admission changed');
    const initial = row.id === candidate.input;
    if (initial && data.ownerGoalStart && (data.ownerGoalStart.goalId !== goal.id ||
        !readOriginalGoalObjective(store, goal.conversation, {
            id: row.id, source: row.source, text: row.text, goalStart: JSON.stringify(data.ownerGoalStart)
        }))) throw Error('Original goal definition input changed');
    const proof = candidate.continuation === null ? null : JSON.parse(candidate.continuation);
    // Original-format attempts have no continuation pointer. The preceding
    // resume event can attribute a delivered answer, never a new grant.
    const event = proof ? store.one('SELECT id,goal,kind,data FROM goal_events WHERE id=?', proof.eventId)
        : store.one(`SELECT id,goal,kind,data FROM goal_events WHERE goal=? AND kind='owner-resume' AND rowid<(
            SELECT rowid FROM goal_events WHERE goal=? AND kind='admitted' AND json_extract(data,'$.attemptId')=?)
            ORDER BY rowid DESC LIMIT 1`, goal.id, goal.id, candidate.id);
    const accepted = event && JSON.parse(event.data);
    if (!event || event.goal !== goal.id || event.kind !== 'owner-resume' || accepted.uid !== origin.uid ||
        candidate.revision > goal.revision || (proof
            ? proof.version !== 1 || proof.eventFingerprint !== hash(event) || proof.goalId !== goal.id ||
            proof.conversationId !== goal.conversation || proof.goalRevision !== candidate.revision || accepted.version !== 1 ||
            accepted.conversationId !== goal.conversation || accepted.acceptedGoalRevision !== candidate.revision ||
            accepted.definitionHash !== proof.definitionHash || accepted.turnLimit !== proof.turnLimit
            : Object.keys(accepted).some(key => !['uid', 'inputId', 'ownerGoalStart'].includes(key))))
        throw Error('Original goal owner continuation changed');
    if (initial) {
        if (accepted.inputId !== row.id || direction.revision > actor.directionRevision || accepted.ownerGoalStart && !data.ownerGoalStart ||
            admitted.raw !== row.text || !sameJson(admitted.inputContext ?? null, value ?? null))
            throw Error('Original goal owner answer changed');
    } else {
        const routes = admitted.routedInputs?.filter((route: any) => route.inputId === row.id);
        if (routes?.length !== 1 || routes[0].sourceId !== row.source || routes[0].generation !== actor.generation ||
            !sameJson(routes[0].context ?? null, value ?? null) || !['steer', 'follow-up'].includes(row.mode) ||
            direction.revision <= actor.directionRevision || binding.affectedWorkId !== actor.workId ||
            binding.affectedRunId !== actor.runId || binding.affectedGeneration !== actor.generation)
            throw Error('Original live goal owner input changed');
    }
    if (historical && (admitted.nativeInputObserved !== true || admitted.ordinaryRoleBinding?.sourceRunId !== run.id || binding.inherited))
        throw Error('Original goal owner delivery cannot be verified');
    return { row, value, data, actor, admitted, run, direction, binding, event, accepted, proof, initial };
}

/** A pause can requeue the initial request after Pi has already recorded it.
 * Never use this proof for automatic cancellation or for an undispatched request. */
export function recordedOwnerRetry(store: Store, goal: GoalScope, project: string | null, ordinal: number) {
    const last = store.one(`SELECT a.* FROM goal_attempts a JOIN runs r ON r.id=a.run
        WHERE a.goal=? AND a.conversation=? AND a.ordinal=? AND a.kind='author' AND a.state IN ('UNAVAILABLE','RECOVERED')
        AND r.phase='SETTLED' AND r.reservation='consumed' AND NOT EXISTS (SELECT 1 FROM goal_attempts WHERE goal=a.goal AND ordinal>a.ordinal)`,
        goal.id, goal.conversation, ordinal);
    if (!last) return;
    const { identity, result, ownerContinuation } = JSON.parse(last.data);
    if (!ownerContinuation || result?.status !== 'interrupted' || result.runId !== last.run ||
        result.conversationId !== goal.conversation || !['removed', 'unbound'].includes(result.cleanup)) return;
    const { row: input, data, admitted, direction, event, binding } = readOwnerDelivery(store, goal, project, {
        ...last, inputId: last.input, identity: JSON.stringify(identity), continuation: JSON.stringify(ownerContinuation)
    }, false);
    if (input.state !== 'QUEUED' || data.interruptedRun !== last.run || result.workId !== input.work || binding.inherited ||
        !sameNativeIdentity(identity, {
            conversationId: goal.conversation, workId: input.work, runId: last.run,
            launchId: null, generation: input.generation, directionRevision: direction.revision, initialInputId: input.id
        }) ||
        admitted.nativePromptAttempted !== true || admitted.nativeInputObserved !== true || admitted.modelDispatchAttempted !== true ||
        admitted.outcome !== 'interrupted' || admitted.cleanup !== result.cleanup || !admitted.nativeCheckpoint ||
        admitted.nativeCheckpoint.sessionId !== admitted.nativeSessionId || admitted.ordinaryRoleBinding?.sourceRunId !== last.run) return;
    const boundaries = store.all(`SELECT id,data FROM observations WHERE run=? AND json_extract(data,'$.type')='native-user-boundary' LIMIT 2`, last.run);
    if (boundaries.length !== 1 || JSON.parse(boundaries[0].data).initialInputId !== input.id) return;
    // A missing checkpoint cannot turn a later turn into the start of a session.
    const prior = store.one(`SELECT json_extract(data,'$.nativeCheckpoint') AS checkpoint FROM runs
        WHERE work=? AND rowid<(SELECT rowid FROM runs WHERE id=?) AND json_extract(data,'$.nativeSessionId')=?
        AND (json_type(data,'$.nativeCheckpoint') IS NOT NULL OR json_extract(data,'$.attainedNative')=1
            OR json_extract(data,'$.nativeInputObserved')=1) ORDER BY rowid DESC LIMIT 1`, input.work, last.run, admitted.nativeSessionId);
    const previous: NativeHistoryCheckpoint | undefined = prior && JSON.parse(prior.checkpoint);
    if (prior && (!previous?.leafId || previous.sessionId !== admitted.nativeSessionId ||
        !Number.isSafeInteger(previous.bytes) || previous.bytes < 1 || previous.bytes >= admitted.nativeCheckpoint.bytes)) return;
    return {
        input, last, identity: identity as NativeIdentity, routes: admitted.routedInputs,
        proof: { admitted, direction, event, boundary: boundaries[0], previous }
    };
}

export async function verifyRecordedOwnerRetry(store: Store, stateRoot: string, retry: NonNullable<ReturnType<typeof recordedOwnerRetry>>) {
    const { input, last, proof: { admitted, previous } } = retry;
    const file = admitted.historyRef;
    if (path.dirname(file) !== path.join(stateRoot, 'sessions')) throw Error('Original session is outside the history directory');
    await privateFile(file);
    const expected = await retainedPreparedInput(store, stateRoot, input.id, last.run, admitted);
    // Check the previous prefix and the complete interrupted turn in the same read.
    const { entries, checkpoint, historyIdentity } = await readNativeHistoryWitness(file, previous ?? admitted.nativeCheckpoint);
    if (!sameJson(checkpoint, admitted.nativeCheckpoint)) throw Error('Original session checkpoint changed');
    // Only the last user message on the active branch, beyond the previous
    // checkpoint, can establish this delivery. Identical older text cannot.
    let parent = checkpoint.leafId;
    for (let i = entries.length - 1; i > 0; i--) {
        const entry = entries[i]!;
        if (entry.type === 'session') break;
        if (entry.id === previous?.leafId) break;
        if (entry.id !== parent) continue;
        if (entry.type === 'message' && entry.message.role === 'user') {
            if (singleText(entry.message) !== expected) break;
            return () => {
                if (nativeHistoryIdentity(file) !== historyIdentity) throw Error('Original session changed during request review');
            };
        }
        if (!entry.parentId) break;
        parent = entry.parentId;
    }
    throw Error('Original recorded request is missing from the current conversation');
}

/** A conversation and its work can predate the goal. Only an actual author
 * admission or a consumed route on that run gives an input this audience. */
export function* verifiedGoalInputs(store: Store, goal: GoalScope, project: string | null, definitionHash: string,
    before?: AssignmentScope) {
    const candidates = store.all(`SELECT a.ordinal,a.id,a.run,a.input,a.revision,i.id AS inputId,
        json_extract(a.data,'$.identity') AS identity,json_extract(a.data,'$.ownerContinuation') AS continuation
        FROM goal_attempts a JOIN conversation_inputs i ON i.conversation=a.conversation
            AND i.generation=json_extract(a.data,'$.identity.generation')
        JOIN sources s ON s.id=i.source AND json_extract(s.origin,'$.kind')='owner-conversation-input'
        WHERE a.goal=? AND a.kind='author' AND i.state='CONSUMED'
        ${before ? `AND i.source<>? AND a.ordinal<? AND json_extract(a.data,'$.identity.workId')=?
            AND json_extract(a.data,'$.ownerContinuation.definitionHash')=?` : ''}
        ORDER BY a.ordinal,i.rowid`, goal.id, ...(before ? [before.rootSource, before.ordinal, before.workId, definitionHash] : []));
    const first = before && project === null && candidates.length ? firstProjectTurn(store, goal.id, candidates[0].ordinal, before) : undefined;
    for (const { ordinal, ...candidate } of candidates) {
        if (first !== undefined && ordinal < first) continue;
        const { row, value, data, run, direction, binding, event, accepted, proof, initial } =
            readOwnerDelivery(store, goal, project, candidate, !!before);
        if (initial && data.ownerGoalStart) continue;
        const input: OwnerSubmission = {
            inputId: row.id, sourceId: row.source, goalRevision: candidate.revision, directionRevision: direction.revision,
            matchesCurrentDefinition: proof ? accepted.definitionHash === definitionHash : null, text: row.source_raw
        };
        // Completion checks the current evidence. A child keeps the delivery
        // it received even when its parent later acknowledges that input.
        const delivery = before
            ? hash([ordinal, candidate, row, direction.revision, binding.affectedWorkId, binding.affectedRunId, binding.affectedGeneration, event])
            : hash({ candidate, row, direction, event, run });
        yield { input, value, mode: row.mode, proof: delivery };
    }
}
