import { sameNativeIdentity } from './native-identity.js';
import { isDeepStrictEqual } from 'node:util';
import { hash } from './change-files.js';
import { parseFileReferences } from './input-context.js';
import { hasPendingOwnerInput } from './input-queue.js';
import { readMergeWaitDiagnostic } from './merge-wait.js';
import { readPublicationWaitDiagnostic } from './publication-wait.js';
import { inspectConversationResult } from './conversation-results.js';
import { assertWaitProfile } from './application-model.js';
import { ordinaryWaitDiagnosticDigest, queuedChangeHandoff } from './original-wait-outcome.js';
import type { PiModelSelection } from '../pi/session.js';
import { explicitWaitResultPrefix, latestWaitResult, readWaitInput } from './wait-input.js';
import type { NativeIdentity } from './interaction-types.js';
import type { Store } from './store.js';
import { acceptedWaitDirection, assignmentSteering } from './wait-direction.js';
import { inputDeliveryRuns, originalCallerRun, originalWaitRun, undispatchedInputHistory, waitRunProfile } from './run-census.js';
import { interruptedAssignmentInput, originalGovernedAssignment, readReentryDelivery } from './assignment-recovery-history.js';
import { boundedSqlText } from './sql-bounds.js';
import { sha256 } from '../shared/digest.js';
import { currentAssignmentResultId } from './assignment-result-attempt.js';
import { goalReentry } from './goal-reentry.js';
import { recordedAssignmentResult } from './assignment-publication.js';


function unavailable(): never { throw Error('Consumed wait correspondence is unavailable; retain its original continuation records'); }
function object(raw: unknown): any {
    if (typeof raw !== 'string') unavailable();
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) unavailable();
    return value;
}
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 64 &&
    value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128) && new Set(value).size === value.length;
const identity = (value: any) => value &&
    ['conversationId', 'workId', 'runId', 'initialInputId'].every(key => typeof value[key] === 'string' && value[key].length > 0 && value[key].length <= 128) &&
    value.launchId === null && Number.isSafeInteger(value.generation) && value.generation >= 0 && Number.isSafeInteger(value.directionRevision) &&
    value.directionRevision >= 0;

function waitResult(store: Store, id: string) {
    return store.one(`SELECT conversation,work,${boundedSqlText('data', 131072)} AS data FROM conversation_results WHERE id=?`, id);
}

// The active continuation is replaced on a subsequent WAIT. Keep only the
// immutable part of the verified delivery on its own successor run.
function waitInputDigest(runId: string, input: NonNullable<ReturnType<typeof readWaitInput>>, revision: number, results: unknown[], steering?: string) {
    return hash([runId, input.id, input.source, input.origin, input.raw, revision, results, steering]);
}

/** A generated message by itself is never evidence of a predecessor. */
function consumedCaller(store: Store, successor: NativeIdentity, retainedAssignment = false) {
    const source = store.one(`SELECT json_extract(s.origin,'$.actor') AS actor FROM conversation_inputs i
        JOIN sources s ON s.id=i.source WHERE i.id=?`, successor.initialInputId);
    if (!source?.actor) unavailable();
    const actor = object(source.actor) as NativeIdentity;
    if (!identity(actor) || actor.workId !== successor.workId || actor.conversationId !== successor.conversationId ||
        actor.generation >= successor.generation || actor.directionRevision >= successor.directionRevision) unavailable();
    const input = readWaitInput(store, actor, successor.initialInputId);
    if (!input || input.mode !== 'idle' || !input.entries.length) unavailable();
    // Interrupting the coordinator can requeue this input after it assigned
    // the task. Only that retained task can use the original native delivery.
    if ((input.state !== 'CONSUMED' || input.generation !== successor.generation) &&
        !(retainedAssignment && interruptedAssignmentInput(store, successor))) unavailable();
    const waiting = originalWaitRun(store, actor.runId), prior = object(waiting?.data);
    if (waiting.work !== actor.workId || waiting.phase !== 'SETTLED' || waiting.reservation !== 'consumed' ||
        prior.kind !== 'ordinary-conversation' || prior.outcome !== 'waiting' || prior.conversation !== actor.conversationId ||
        prior.initialInputId !== actor.initialInputId) unavailable();
    return { actor, input };
}

/** A nonblocking dispatch can precede its WAIT by several turns. Neither
 * ordinary nor Goal turns inherit dispatches from another author scope. */
function earlierDispatch(store: Store, author: NonNullable<ReturnType<typeof waitAuthor>>, actor: NativeIdentity, dispatch: NativeIdentity) {
    if (!identity(dispatch) || dispatch.conversationId !== actor.conversationId || dispatch.workId !== actor.workId ||
        dispatch.generation >= actor.generation || dispatch.directionRevision > actor.directionRevision) return false;
    const prior = waitAuthor(store, dispatch);
    if (author === 'ordinary' ? prior !== 'ordinary' :
        !prior || prior === 'ordinary' || prior.goal !== author.goal || prior.ordinal >= author.ordinal) return false;
    const run = originalCallerRun(store, dispatch.runId), data = run?.data && object(run.data);
    const input = store.one('SELECT generation,state FROM conversation_inputs WHERE id=? AND work=? AND conversation=?',
        dispatch.initialInputId, actor.workId, actor.conversationId);
    return run?.work === actor.workId && run.phase === 'SETTLED' && run.reservation === 'consumed' &&
        data?.kind === 'ordinary-conversation' && data.conversation === actor.conversationId && data.initialInputId === dispatch.initialInputId &&
        data.ordinaryRoleBinding?.sourceRunId === dispatch.runId && data.ordinaryRoleBinding?.conversationId === actor.conversationId &&
        (input?.generation === dispatch.generation && input.state === 'CONSUMED' || !!interruptedAssignmentInput(store, dispatch));
}

/** Only consider the fully selected, all-success WAIT at reservation. Later
 * changes to a task must not rewrite what was delivered to this author. */
function scopedDelivery(store: Store, actor: NativeIdentity, input: NonNullable<ReturnType<typeof readWaitInput>>,
    results: ReturnType<typeof waitResult>[]) {
    const author = waitAuthor(store, actor);
    if (!author) return;
    const parent = store.one("SELECT project,json_extract(data,'$.delegation') AS delegation FROM works WHERE id=?", actor.workId);
    if (!parent || author !== 'ordinary' && parent.project !== null) return;
    let project: string | undefined, change = false, delayed = false;
    for (const [index, entry] of input.entries.entries()) {
        const publication = object(results[index]?.data);
        const row = store.one(`SELECT w.project,w.source,${boundedSqlText('a.data', 1048576)} AS data FROM conversation_assignments a
            JOIN works w ON w.id=a.work WHERE a.id=? AND a.source_conversation=? AND a.work=? AND a.target=? AND a.state='COMPLETE'`,
            entry.assignmentId, actor.conversationId, entry.workId, entry.conversationId);
        if (!row?.data) return;
        const task = object(row.data);
        project ??= row.project;
        if (!project || parent.project !== null && parent.project !== project ||
            project !== row.project || project !== task.projectId || project !== publication.projectId ||
            task.contextAssignment || task.contextReentry || task.delegationRoot !== actor.workId ||
            !Array.isArray(publication.audience) || !publication.audience.some((recipient: any) =>
                recipient?.conversationId === actor.conversationId && recipient.rootWorkId === actor.workId && recipient.projectId === project)) return;
        const latest = task.operation === 'change' && task.reentries?.at(-1);
        const dispatch = latest ? latest.actor : task.source;
        if (!sameNativeIdentity(dispatch, actor)) {
            if (!earlierDispatch(store, author, actor, dispatch)) return;
            if (!latest) {
                const source = store.one(`SELECT ${boundedSqlText('origin', 65536)} AS origin FROM sources WHERE id=?`, row.source);
                const origin = source?.origin && object(source.origin);
                if (!sameNativeIdentity(origin?.actor, dispatch) || (task.operation === 'change'
                    ? origin.kind !== 'agent-governed-assignment' || origin.assignmentId !== entry.assignmentId
                    : origin.kind !== 'agent-assignment' || origin.event !== entry.assignmentId)) return;
            }
            delayed = true;
        }
        if (task.operation === 'change') {
            // A legacy inline result or a publication without a current
            // pointer can still satisfy WAIT. Neither proves a new transfer.
            const recorded = recordedAssignmentResult({ ...publication, resultId: entry.resultId, conversationId: entry.conversationId, workId: entry.workId },
                { id: entry.assignmentId, target: entry.conversationId, work: entry.workId }, entry.resultId);
            if (currentAssignmentResultId(task) !== entry.resultId || recorded?.snapshot.reviewReady !== true ||
                recorded.publicationHash !== hash(task.result)) return;
            if (author === 'ordinary') {
                const saved = originalGovernedAssignment(store, entry.assignmentId);
                if (saved.data.source.workId !== actor.workId || saved.data.source.conversationId !== actor.conversationId ||
                    saved.data.source.launchId !== null || saved.value.invocation.delegationRoot !== actor.workId) return;
                if (latest) readReentryDelivery(store, saved, { identity: dispatch, delegation: object(parent.delegation) });
            } else if (latest) goalReentry(store, author.goal, entry.assignmentId);
            change = true;
        } else if (task.operation !== 'investigate' ||
            publication.result?.coordinatorReport?.kind !== 'ordinary-coordinator-report/v1' ||
            publication.result.coordinatorReport.state !== 'delivered') return;
    }
    // Immediate investigations keep their existing steering and input proof.
    if (project && (change || delayed)) return { project, change, goal: author === 'ordinary' ? null : author.goal };
}

// Older receipts proved only same-turn investigations. Never expand their
// scope on reopen, even if the retained assignment now looks eligible.
const priorInvestigation = 'prior-investigation/v1:';
const changeWait = 'change-wait/v1:';
function ordinaryWaitDigest(project: string, digest: string, change: boolean) {
    return change ? changeWait + hash([changeWait, project, digest]) : priorInvestigation + hash([project, digest]);
}

/** A Goal can retain earlier decisions across a successful WAIT without
 * granting an ordinary task access to its caller's messages. */
export function sameGoalProjectWait(store: Store, successor: NativeIdentity, digest: string, goal: string, project: string) {
    const { actor, input } = consumedCaller(store, successor);
    const author = waitAuthor(store, actor);
    if (!author || author === 'ordinary' || author.goal !== goal) unavailable();
    const results = input.entries.map(entry => waitResult(store, entry.resultId));
    const selected = object(results[0]?.data).projectId;
    if (hash([goal, selected, waitInputDigest(successor.runId, input, successor.directionRevision, results)]) !== digest) unavailable();
    return selected === project;
}

export function assignmentWaitCaller(store: Store, successor: NativeIdentity, digest: string, project: string, retainedAssignment = false) {
    const { actor, input } = consumedCaller(store, successor, retainedAssignment);
    const change = digest.startsWith(changeWait), prior = change || digest.startsWith(priorInvestigation);
    if (prior && (waitAuthor(store, actor) !== 'ordinary' || waitAuthor(store, successor) !== 'ordinary')) unavailable();
    for (const entry of input.entries) {
        const assignment = store.one(`SELECT source_conversation,target,work,json_extract(data,'$.operation') AS operation,
            json_extract(data,'$.projectId') AS project,json_extract(data,'$.source') AS caller
            FROM conversation_assignments WHERE id=?`, entry.assignmentId);
        if (!assignment || assignment.source_conversation !== actor.conversationId || assignment.target !== entry.conversationId ||
            assignment.work !== entry.workId) unavailable();
        if (assignment.operation !== 'investigate' && !(change && assignment.operation === 'change') || assignment.project !== project ||
            !prior && !sameNativeIdentity(object(assignment.caller), actor)) return;
    }
    // An unbound conversation can work across projects. Only a chain in
    // this target project contributes instructions to this assignment.
    const results = input.entries.map(entry => waitResult(store, entry.resultId));
    const steering = assignmentSteering(store, actor, project);
    const observed = waitInputDigest(successor.runId, input, successor.directionRevision, results, steering?.link.sourceDigest);
    if ((prior ? ordinaryWaitDigest(project, observed, change) : observed) !== digest) unavailable();
    return { actor, inputs: steering?.inputs ?? [], via: change ? 'change-wait' as const : 'investigation-wait' as const };
}

function waitRecoveryCurrent(store: Store, workId: string, currentRunId: string, recovery: { runId: string; epoch: number; generation: number },
    reserving: boolean) {
    const work = store.one('SELECT epoch,generation FROM works WHERE id=?', workId);
    return currentRunId === recovery.runId && work?.epoch === recovery.epoch && work.generation === recovery.generation + Number(reserving);
}
/** A later owner message can close delivery while the original generated
 * input still needs to be identified for cancellation. */
function waitSelection(store: Store, conversationId: string, receipt: any, mode: 'deliver' | 'withdraw' = 'deliver') {
    const actor = receipt?.sourceIdentity;
    if (!identity(actor) || actor.conversationId !== conversationId || receipt.runId !== actor.runId ||
        typeof receipt.inputId !== 'string' || !ids(receipt.waitHandles) || !ids(receipt.resultIds) ||
        receipt.waitHandles.length !== receipt.resultIds.length) return;
    const waiting = originalWaitRun(store, receipt.runId), prior = object(waiting?.data);
    if (waiting.work !== actor.workId || waiting.phase !== 'SETTLED' || prior.kind !== 'ordinary-conversation' ||
        prior.conversation !== conversationId || prior.outcome !== 'waiting' || prior.initialInputId !== actor.initialInputId) return;
    const input = readWaitInput(store, actor, receipt.inputId);
    if (!input || input.mode !== 'idle' || input.source !== receipt.sourceId || input.entries.length !== receipt.resultIds.length) return;
    const direction = store.one('SELECT source,data FROM conversation_directions WHERE conversation=? AND revision=?', conversationId, receipt.directionRevision);
    if (direction?.source !== input.source || object(direction.data).inputId !== input.id) return;
    const results: ReturnType<typeof waitResult>[] = [], links: string[] = [];
    const priorHandoffs: string[] = [];
    for (const [index, entry] of input.entries.entries()) {
        if (entry.assignmentId !== receipt.waitHandles[index] || entry.resultId !== receipt.resultIds[index] ||
            !['COMPLETE', 'UNAVAILABLE'].includes(entry.outcome)) return;
        // Completed assignments can predate the result pointer. Resolve the
        // same latest publication used to capture the completed handle.
        const row = entry.outcome === 'COMPLETE' ? latestWaitResult(store, entry.conversationId, entry.assignmentId) :
            waitResult(store, entry.resultId);
        if (entry.outcome === 'COMPLETE' && row?.id !== entry.resultId) return;
        if (row?.conversation !== entry.conversationId || row.work !== entry.workId) return;
        const publication = object(row.data);
        if (publication.assignmentId !== entry.assignmentId) return;
        results.push({ conversation: row.conversation, work: row.work, data: row.data });
        // A successful preparation can replace the current PR result. All
        // callers verify the retained source refusal with readMergeWaitDiagnostic.
        if (publication.result?.sourceAdvanceRequired && entry.outcome === 'UNAVAILABLE' &&
            ids(receipt.mergeDiagnosticAssignments) && receipt.mergeDiagnosticAssignments.includes(entry.assignmentId)) continue;
        const assignment = store.one(`SELECT a.source_conversation,w.epoch,w.generation,w.source,w.project,
            ${boundedSqlText('a.data', 1048576)} AS data FROM conversation_assignments a
            LEFT JOIN works w ON w.id=a.work WHERE a.id=? AND a.target=? AND a.work IS ? AND a.state=?
            AND (a.work IS NULL OR w.state NOT IN ('CANCELLED','UNKNOWN','QUARANTINED')) AND (a.source_conversation=? OR EXISTS (
                SELECT 1 FROM conversation_dependencies d WHERE d.waiting=? AND d.assignment=a.id AND d.target=a.target
                AND d.state IN ('PENDING','RESOLVED')))`,
            entry.assignmentId, entry.conversationId, entry.workId, entry.outcome, conversationId, conversationId);
        if (!assignment?.data || entry.outcome !== 'COMPLETE' && currentAssignmentResultId(object(assignment.data)) !== entry.resultId) return;
        if (mode === 'deliver' && entry.outcome === 'UNAVAILABLE' && entry.workId && object(assignment.data).operation === 'change') {
            const prior = queuedChangeHandoff(store, receipt, entry.assignmentId, entry.workId);
            if (prior) priorHandoffs.push(prior);
        }
        links.push(hash(assignment));
    }
    if (mode === 'deliver' && !isDeepStrictEqual(priorHandoffs, receipt.priorHandoffs ?? [])) return;
    const { newRunId, ...original } = receipt;
    const profile = waitRunProfile(store, actor.workId, actor.runId);
    let digest: string | undefined;
    const delivery = (runId = newRunId) => {
        const fence = receipt.ordinaryDiagnosticFence;
        digest ??= hash([original, input.origin, input.raw, results, links, profile, fence &&
            ordinaryWaitDiagnosticDigest(store, conversationId, actor, fence.assignmentIds, input.id, fence.requestLimitAssignmentIds, 'delivery')]);
        return hash([digest, runId]);
    };
    return { input, waiting, direction, results, delivery, profile };
}

/** A missing attempt cannot turn a recorded goal admission into an ordinary WAIT.
 * Read only the actor, even if the attempt also retains a large report. */
export function waitAuthor(store: Store, actor: NativeIdentity):
    'ordinary' | { goal: string; ordinal: number; state: string } | undefined {
    if (!identity(actor)) return;
    const author = store.one(`SELECT goal,ordinal,state,kind,conversation,input,
        CASE WHEN json_valid(data) THEN (SELECT CASE WHEN count(*)=1 AND type='object' THEN ${boundedSqlText('value', 4096)}
            END FROM json_each(data) WHERE key='identity') END AS identity
        FROM goal_attempts WHERE run=?`, actor.runId);
    if (!author) {
        if (store.one(`SELECT 1 FROM goal_events e JOIN goals g ON g.id=e.goal
            WHERE g.conversation=? AND e.kind='admitted' AND CASE WHEN json_valid(e.data)
            THEN json_extract(e.data,'$.identity.runId')=? END LIMIT 1`, actor.conversationId, actor.runId)) return;
        return 'ordinary';
    }
    if (author.kind === 'author' && author.conversation === actor.conversationId && author.input === actor.initialInputId &&
        author.identity && sameNativeIdentity(object(author.identity), actor)) return author;
}

/** Only an uninterrupted chain of charged author attempts on the exact same
 * input can extend the original goal WAIT. The caller also checks non-delivery. */
function interruptedGoalWait(store: Store, receipt: any, selection: NonNullable<ReturnType<typeof waitSelection>>,
    attempts: NonNullable<ReturnType<typeof undispatchedInputHistory>>['attempts'], currentRun: string, reserving: boolean) {
    const actor: NativeIdentity = receipt.sourceIdentity;
    const { input, waiting, delivery, profile } = selection;
    const author = waitAuthor(store, actor);
    if (!author || author === 'ordinary' || author.state !== 'CONTINUED' || !profile ||
        input.generation !== actor.generation + attempts.length || waiting.reservation !== 'consumed') return false;
    // A single result can be interrupted many times. Require exactly one
    // author per reservation and detect a surplus without loading its reports.
    const successors = store.all(`SELECT run,input,conversation,kind,state,
        CASE WHEN json_valid(data) THEN (SELECT CASE WHEN count(*)=1 AND type='object' THEN ${boundedSqlText('value', 4096)}
            END FROM json_each(data) WHERE key='identity') END AS identity
        FROM goal_attempts WHERE goal=? AND ordinal>? ORDER BY ordinal LIMIT ?`, author.goal, author.ordinal, attempts.length + 1);
    if (successors.length !== attempts.length) return false;
    for (const [index, run] of attempts.entries()) {
        const next = successors[index], data = object(run.data);
        if (run.epoch !== waiting.epoch || run.generation !== waiting.generation + index + 1 ||
            next.run !== run.id || next.input !== input.id || next.kind !== 'author' || next.conversation !== actor.conversationId ||
            !['UNAVAILABLE', 'RECOVERED', 'RUNNING'].includes(next.state) ||
            !sameNativeIdentity(object(next.identity), {
                ...actor, runId: run.id, initialInputId: input.id, generation: actor.generation + index + 1,
                directionRevision: receipt.directionRevision
            }) || data.waitDeliveryDigest !== delivery(run.id) || !data.modelIdentity ||
            profile.conversationModelMode.kind === 'explicit' && data.modelIdentity !== profile.modelIdentity) return false;
    }
    const latest = attempts.at(-1);
    return waitRecoveryCurrent(store, actor.workId, currentRun, {
        runId: latest.id, epoch: latest.epoch, generation: latest.generation
    }, reserving);
}

/** Exact undispatched successor, for the existing retained-input recovery action. */
export function queuedWaitContinuation(store: Store, conversationId: string, inputId: string, reservingRunId?: string) {
    try {
        const owner = store.one(`SELECT c.generation,s.direction,s.resource,s.archived,s.work,s.data
            FROM conversations c JOIN conversation_state s ON s.conversation=c.id WHERE c.id=?`, conversationId);
        const state = object(owner?.data), receipt = state.explicitContinuation, actor = receipt?.sourceIdentity;
        if (owner.resource !== 'IDLE' || owner.archived || state.lifecycle?.deleted || state.continuationAuthorized !== false ||
            receipt?.inputId !== inputId || receipt.directionRevision !== owner.direction ||
            actor?.workId !== owner.work || receipt.acceptedWaitDirection !== undefined &&
            receipt.directionRevision !== (acceptedWaitDirection(store, actor, receipt) ?? -2) + 1) return;
        const selection = waitSelection(store, conversationId, receipt);
        if (!selection) return;
        const { input, waiting, direction, results } = selection;
        if (input.state !== 'QUEUED' || input.generation !== owner.generation || hasPendingOwnerInput(store, conversationId, inputId)) return;
        const history = undispatchedInputHistory(store, owner.work, conversationId, input, receipt.newRunId,
            reservingRunId ? { reserving: reservingRunId } : undefined);
        if (!history) return;
        const { attempts, recoveredOwner } = history;
        if (recoveredOwner && !waitRecoveryCurrent(store, owner.work, state.runId, recoveredOwner, reservingRunId !== undefined)) return;
        const mergeDiagnostics: string[] = [];
        // Carry a direction gap only with the verified same-run steering receipt.
        const aligned = actor.directionRevision + 1 === owner.direction || !!receipt.acceptedWaitDirection;
        let refusedSummary = false, investigation = aligned;
        for (const [index, entry] of input.entries.entries()) {
            const { result } = object(results[index]!.data);
            if (entry.outcome !== 'COMPLETE' || result?.coordinatorReport?.kind !== 'ordinary-coordinator-report/v1' ||
                result.coordinatorReport.state !== 'delivered') investigation = false;
            if (result?.purpose === 'reviewed-summary') {
                if (entry.outcome === 'UNAVAILABLE' && result.phase === 'REFUSED') refusedSummary = true;
                else if (entry.outcome !== 'COMPLETE' || result.phase !== 'CONFIRMED') return;
            }
            if (result?.sourceAdvanceRequired) {
                if (entry.outcome !== 'UNAVAILABLE' || !readMergeWaitDiagnostic(store, actor, entry.assignmentId, entry.resultId, true, recoveredOwner)) return;
                mergeDiagnostics.push(entry.assignmentId);
            }
        }
        if (!isDeepStrictEqual(mergeDiagnostics, receipt.mergeDiagnosticAssignments ?? [])) return;
        // The retained PR proof covers only its own source refusals. Mixed
        // inputs must bind every other result to the interrupted author too.
        const retry = attempts.length > 0 && (mergeDiagnostics.length < input.entries.length || Object.hasOwn(receipt, 'ordinaryDiagnosticFence'));
        if (retry && !interruptedGoalWait(store, receipt, selection, attempts, state.runId, reservingRunId !== undefined)) return;
        const publicationDiagnostic = refusedSummary ? publicationDiagnosticCurrent(store, receipt) : undefined;
        if (refusedSummary !== Object.hasOwn(receipt, 'publicationDiagnosticDigest') || refusedSummary && !publicationDiagnostic) return;
        return {
            digest: hash([owner, waiting, input, direction, results, attempts]),
            retryOf: retry ? history.latest.id as string : undefined,
            delivery: reservingRunId ? selection.delivery() : undefined,
            // Bind once, at reservation. Ordinary results remain
            // deliverable even when a future governed role cannot take the
            // owner's full input. Such a link can never authorize partial reuse.
            bindDelivery: aligned && input.entries.every(entry => entry.outcome === 'COMPLETE') ? (runId: string) => {
                const scope = scopedDelivery(store, actor, input, results);
                if (scope?.goal) return { goalWaitDigest: hash([scope.goal, scope.project, waitInputDigest(runId, input, owner.direction, results)]) };
                if (!investigation && !scope?.change) return;
                let digest: string;
                try {
                    digest = waitInputDigest(runId, input, owner.direction, results, assignmentSteering(store, actor)?.link.sourceDigest);
                } catch { digest = 'unavailable'; }
                return { delivered: scope ? ordinaryWaitDigest(scope.project, digest, scope.change) : digest };
            } : undefined,
            hasMergeDiagnostics: mergeDiagnostics.length > 0,
            recoveredOwner, publicationDiagnostic: publicationDiagnostic || undefined
        };
    } catch { return undefined; }
}

/** Retire an undispatched diagnostic superseded by a newer direct owner input. */
export function supersedeInterruptedWait(store: Store, conversationId: string, workId: string, inputId: string, runId: string) {
    try {
        const owner = store.one(`SELECT s.direction,s.data,c.generation FROM conversation_state s JOIN conversations c ON c.id=s.conversation
            WHERE s.conversation=? AND s.work=? AND s.resource='IDLE' AND NOT s.archived`, conversationId, workId);
        const state = object(owner?.data), receipt = state.explicitContinuation, actor = receipt?.sourceIdentity;
        if (state.lifecycle?.deleted || receipt?.inputId !== inputId || receipt.newRunId !== runId || !identity(actor) || actor.workId !== workId ||
            actor.conversationId !== conversationId || receipt.runId !== actor.runId ||
            receipt.directionRevision !== (acceptedWaitDirection(store, actor, receipt) ?? -2) + 1 ||
            owner.direction <= receipt.directionRevision) return;
        const input = readWaitInput(store, actor, inputId);
        if (!input || input.state !== 'QUEUED' || input.source !== receipt.sourceId || input.generation !== owner.generation) return;
        const history = undispatchedInputHistory(store, workId, conversationId, input, receipt.newRunId);
        if (!history?.latest) return;
        if (ids(receipt.mergeDiagnosticAssignments)) {
            const { id, epoch, generation } = history.latest;
            if (!waitRecoveryCurrent(store, workId, state.runId, { runId: id, epoch, generation }, false)) return;
        } else {
            const selection = waitSelection(store, conversationId, receipt, 'withdraw');
            if (!selection || !interruptedGoalWait(store, receipt, selection, history.attempts, state.runId, false)) return;
        }
        const revision = receipt.directionRevision + 1;
        const direction = store.one(`SELECT d.data,s.origin FROM conversation_directions d
            JOIN sources s ON s.id=d.source AND s.conversation=d.conversation
            JOIN conversation_inputs i ON i.source=s.id AND i.conversation=d.conversation AND i.work=? AND i.generation=? AND i.state='QUEUED'
            WHERE d.conversation=? AND d.revision=? AND CASE WHEN json_valid(d.data) THEN json_extract(d.data,'$.inputId')=i.id END`,
            workId, owner.generation, conversationId, revision);
        const binding = object(direction?.data), origin = object(direction?.origin);
        if (origin.kind !== 'owner-conversation-input' || !Number.isSafeInteger(origin.uid) || origin.uid !== process.getuid?.() ||
            binding.affectedWorkId !== workId || binding.affectedRunId !== runId || binding.affectedGeneration !== owner.generation) return;
        store.run('UPDATE conversation_inputs SET state=?,data=? WHERE id=?', 'CONFLICTED', JSON.stringify({
            ...object(input.data),
            reason: 'New direct owner direction supersedes unconsumed parent input', newRevision: revision
        }), inputId);
        return history.recoveredOwner;
    } catch { return; }
}

/** Preserve the original work epoch for an exact retained diagnostic after startup joins its interrupted run. */
export function recoverInterruptedWait(store: Store, conversationId: string, workId: string, inputId: string, runId: string) {
    const delivered = queuedWaitContinuation(store, conversationId, inputId);
    const recovered = delivered ? delivered.recoveredOwner :
        supersedeInterruptedWait(store, conversationId, workId, inputId, runId);
    if (recovered)
        store.run("UPDATE works SET state='ACTIVE' WHERE id=? AND state='INTERRUPTED' AND epoch=? AND generation=?",
            workId, recovered.epoch, recovered.generation);
}

/** Final reservation check after ordinary admission binds the effective delegation. */
function publicationDiagnosticCurrent(store: Store, receipt: any) {
    const { sourceIdentity: actor, inputId, publicationDiagnosticDigest: digest } = receipt;
    if (typeof digest !== 'string' || !ids(receipt.waitHandles) || receipt.waitHandles.length !== 1 ||
        !ids(receipt.resultIds) || receipt.resultIds.length !== 1 || receipt.directionRevision !== actor.directionRevision + 1) return false;
    const diagnostic = readPublicationWaitDiagnostic(store, actor, receipt.waitHandles[0], receipt.resultIds[0],
        receipt.newRunId === undefined ? undefined : inputId);
    if (!diagnostic || digest !== diagnostic.publicationDiagnostic.digest) return false;
    const { publicationDiagnostic, ...entry } = diagnostic;
    const input = readWaitInput(store, actor, inputId);
    const state = store.one('SELECT direction FROM conversation_state WHERE conversation=?', actor.conversationId);
    return state?.direction === receipt.directionRevision && input?.source === receipt.sourceId &&
        input?.text === explicitWaitResultPrefix + JSON.stringify([entry]) && publicationDiagnostic;
}

/** The current activation profile can narrow a goal's original audience. */
function assertGoalWaitAuthority(store: Store, receipt: any, admission?: { explicit: PiModelSelection | undefined }) {
    const actor: NativeIdentity = receipt.sourceIdentity;
    const author = waitAuthor(store, actor);
    if (!author) unavailable();
    if (author === 'ordinary') return;
    if (admission) assertWaitProfile(store, actor.workId, actor.runId, admission.explicit);
    const { delegation } = object(store.one('SELECT data FROM works WHERE id=?', actor.workId)?.data);
    for (const [index, resultId] of receipt.resultIds.entries()) {
        if (receipt.mergeDiagnosticAssignments?.includes(receipt.waitHandles[index])) continue;
        inspectConversationResult(store, resultId, { identity: actor, delegation });
    }
}

export function assertWaitDiagnosticAdmission(store: Store, conversationId: string, inputId: string, runId: string, explicit?: PiModelSelection) {
    const state = store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId);
    const receipt = state && object(state.data).explicitContinuation;
    if (receipt?.inputId !== inputId) return;
    const queued = queuedWaitContinuation(store, conversationId, inputId, runId);
    if (Object.hasOwn(receipt, 'publicationDiagnosticDigest') && !queued?.publicationDiagnostic)
        throw Error('Original publication diagnostic changed before reservation');
    if (Object.hasOwn(receipt, 'mergeDiagnosticAssignments') && !queued?.hasMergeDiagnostics)
        throw Error('Original PR source diagnostic scope changed before reservation');
    if (!queued?.delivery) throw Error('Original dependency result changed before reservation');
    assertGoalWaitAuthority(store, receipt, { explicit });
    return queued.delivery;
}

function mergeDiagnosticProofs(store: Store, receipt: any, recoveredOwner?: { epoch: number; generation: number }) {
    const { mergeDiagnosticAssignments, waitHandles, resultIds, sourceIdentity } = receipt;
    if (!ids(mergeDiagnosticAssignments) || !ids(waitHandles) || !ids(resultIds) || waitHandles.length !== resultIds.length) return;
    const proofs = mergeDiagnosticAssignments.map(assignmentId => {
        const resultId = resultIds[waitHandles.indexOf(assignmentId)];
        return resultId ? readMergeWaitDiagnostic(store, sourceIdentity, assignmentId, resultId, true, recoveredOwner) : undefined;
    });
    if (proofs.every(proof => proof !== undefined)) return proofs;
}

/** The resource setup awaits can outlast the original diagnostic's authority. */
export function assertWaitDiagnosticDispatch(store: Store, conversationId: string, originalReceipt?: string) {
    if (!originalReceipt) return;
    const state = store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId);
    const receipt = state && object(state.data).explicitContinuation;
    if (receipt && Object.hasOwn(receipt, 'publicationDiagnosticDigest') && !publicationDiagnosticCurrent(store, receipt))
        throw Error('Original publication diagnostic changed before dispatch');
    if (receipt && Object.hasOwn(receipt, 'mergeDiagnosticAssignments') && !mergeDiagnosticProofs(store, receipt))
        throw Error('Original PR source diagnostic scope changed before dispatch');
    if (waitSelection(store, conversationId, receipt)?.delivery() !== originalReceipt)
        throw Error('Original dependency result changed before dispatch');
    assertGoalWaitAuthority(store, receipt);
}

/** Called inside the transaction cancelling the exact linked work or assignment. */
export function withdrawUndispatchedWaitDiagnostic(store: Store, conversationId: string, assignmentId: string) {
    const state = store.one(`SELECT work,resource,CASE WHEN json_valid(data) THEN json_extract(data,'$.runId') END AS activeRun,
        CASE WHEN length(CAST(data AS BLOB))<=131072 AND json_valid(data) THEN
        CASE WHEN json_type(data,'$.explicitContinuation')='object' THEN json_extract(data,'$.explicitContinuation') END END AS receipt
        FROM conversation_state WHERE conversation=?`, conversationId);
    if (typeof state?.receipt !== 'string') return;
    const receipt = object(state.receipt);
    if (!ids(receipt.waitHandles) || !receipt.waitHandles.includes(assignmentId)) return;
    let input, key: string;
    try {
        const selection = waitSelection(store, conversationId, receipt, 'withdraw');
        if (!selection || state.work !== receipt.sourceIdentity.workId) return;
        input = selection.input;
        object(input.data);
        let recoveredOwner;
        if (input.state === 'QUEUED' && state.resource === 'IDLE') {
            const history = undispatchedInputHistory(store, state.work, conversationId, input, receipt.newRunId);
            if (!history) return;
            recoveredOwner = history.recoveredOwner;
        } else {
            if (input.state !== 'INITIAL_RESERVED' || typeof receipt.newRunId !== 'string' || state.activeRun !== receipt.newRunId) return;
            const attempts = inputDeliveryRuns(store, input);
            if (attempts.at(-1)?.id !== receipt.newRunId || attempts.some(run =>
                run.work !== state.work || !run.exactText || run.attempted || run.observed ||
                object(run.data).kind !== 'ordinary-conversation' || object(run.data).conversation !== conversationId)) return;
        }
        const publication = Object.hasOwn(receipt, 'publicationDiagnosticDigest');
        const merge = Object.hasOwn(receipt, 'mergeDiagnosticAssignments');
        if (publication && !publicationDiagnosticCurrent(store, receipt) ||
            merge && !mergeDiagnosticProofs(store, receipt, recoveredOwner)) return;
        key = publication ? '$.cancelledPublicationDependency' :
            merge && receipt.mergeDiagnosticAssignments.includes(assignmentId) ? '$.cancelledMergeDependency' : '$.cancelledWaitDependency';
    } catch { return; } // Ambiguous delivery evidence must not prevent the owner's cancellation.
    store.run(`UPDATE conversation_inputs SET state='CANCELLED',data=json_set(data,?,?)
        WHERE id=? AND conversation=? AND state=?`, key, assignmentId, input.id, conversationId, input.state);
    if (input.state === 'INITIAL_RESERVED') return state.work as string;
}

/** Called at the native user boundary in the transaction consuming the original continuation. */
export function settleConsumedMergeDiagnostics(store: Store, actor: import('./interaction-types.js').NativeIdentity, inputId: string) {
    const state = store.one('SELECT data FROM conversation_state WHERE conversation=?', actor.conversationId);
    const receipt = state && object(state.data).explicitContinuation;
    if (receipt?.inputId !== inputId || receipt?.newRunId !== actor.runId) return;
    for (const { resultId, dependencyId } of mergeDiagnosticProofs(store, receipt) ?? [])
        store.run(`UPDATE conversation_dependencies SET state='RESOLVED',data=json_set(data,'$.mergeDiagnostic',json(?))
            WHERE id=? AND state='PENDING'`, JSON.stringify({ resultId, inputId, runId: actor.runId }), dependencyId);
}

/** Read-only proof for pre-fix IDLE records. A false authorization flag alone
 * never establishes that their retained scheduler token was actually consumed.
 * Called only by the original owner's separately reviewed admission recovery.
 */
export function consumedWaitProof(store: Store, conversationId: string, workId: string, state: any) {
    const observations: unknown[] = [];
    let bytes = 0;
    const observe = <T>(value: T): T => {
        bytes += Buffer.byteLength(JSON.stringify(value) ?? 'null');
        if (bytes > 1048576) unavailable();
        observations.push(value); return value;
    };
    const handles = state.waitHandles, actor = state.sourceIdentity;
    if (state.continuationAuthorized !== false || !ids(handles) || !identity(actor) || actor.conversationId !== conversationId || actor.workId !== workId)
        unavailable();
    if (state.acceptedWaitDirection !== undefined) {
        if (acceptedWaitDirection(store, actor, state) === undefined) unavailable();
        observe(state.acceptedWaitDirection);
    }
    const waiting = observe(store.one(`SELECT id,work,phase,${boundedSqlText('data', 65536)} AS data FROM runs WHERE id=?`, actor.runId));
    const old = waiting && object(waiting.data);
    const original = observe(store.one('SELECT conversation,work,generation,state,source FROM conversation_inputs WHERE id=?', actor.initialInputId));
    if (!waiting || waiting.work !== workId || waiting.phase !== 'SETTLED' || old.kind !== 'ordinary-conversation' ||
        old.conversation !== conversationId || old.outcome !== 'waiting' ||
        old.initialInputId !== actor.initialInputId || !original || original.conversation !== conversationId || original.work !== workId ||
        original.generation !== actor.generation || original.state !== 'CONSUMED')
        unavailable();
    const originalDirection = observe(store.one(`SELECT source,${boundedSqlText('data', 65536)} AS data FROM conversation_directions WHERE conversation=? AND revision=?`,
        conversationId, actor.directionRevision));
    if (!originalDirection || originalDirection.source !== original.source || object(originalDirection.data).inputId !== actor.initialInputId) unavailable();
    const input = (id: string) => observe(store.one(`SELECT i.id,i.conversation,i.work,i.source,i.state,i.generation,${boundedSqlText('i.data', 65536)} AS inputData,${boundedSqlText('i.text', 131072)} AS text,${boundedSqlText('s.origin', 65536)} AS sourceOrigin,${boundedSqlText('s.raw', 131072)} AS sourceRaw,s.conversation AS sourceConversation
        FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.id=?`, id));
    const successor = (next: any, archive: any) => {
        if (!next || next.conversation !== conversationId || next.sourceConversation !== conversationId || next.work !== workId ||
            !['CONSUMED', 'CONFLICTED', 'CANCELLED'].includes(next.state) || typeof next.sourceRaw !== 'string')
            unavailable();
        const directions = observe(store.all(`SELECT revision,source,${boundedSqlText('data', 65536)} AS data FROM conversation_directions WHERE conversation=? AND source=? LIMIT 2`,
            conversationId, next.source));
        if (directions.length !== 1 || object(directions[0].data).inputId !== next.id ||
            archive.directionRevision !== undefined && archive.directionRevision !== directions[0].revision ||
            archive.sourceId !== undefined && archive.sourceId !== next.source) unavailable();
        const runs = observe(store.all(`SELECT id,work,phase,${boundedSqlText('data', 65536)} AS data FROM runs WHERE work=? AND json_valid(data)
            AND json_extract(data,'$.conversation')=? AND json_extract(data,'$.initialInputId')=? LIMIT 2`, workId, conversationId, next.id));
        if (runs.length !== 1 || !['SETTLED', 'INTERRUPTED'].includes(runs[0].phase) || archive.newRunId !== undefined && archive.newRunId !== runs[0].id)
            unavailable();
        const data = object(runs[0].data);
        if (data.kind !== 'ordinary-conversation' || data.raw !== next.text || typeof next.text !== 'string' ||
            !['removed', 'not-allocated', 'unbound', 'confirmed'].includes(data.cleanup) || runs[0].id === waiting.id)
            unavailable();
        const origin = object(next.sourceOrigin), context = object(next.inputData).context;
        if (context) {
            // Captured @file/@@ input retains different raw and model text. Bind
            // the three recorded manifests and their bytes; never reopen payloads.
            const parsed = parseFileReferences(next.sourceRaw);
            if (!isDeepStrictEqual(origin.context, context) || !isDeepStrictEqual(data.inputContext, context) ||
                context.format !== 'gitjig-input-context-1' || context.inputId !== next.id || context.sourceId !== next.source ||
                context.conversationId !== conversationId ||
                !Number.isSafeInteger(context.submissionGeneration) || context.submissionGeneration < 0 || context.submissionGeneration > next.generation ||
                context.rawSha256 !== sha256(next.sourceRaw) || context.textSha256 !== sha256(next.text) || parsed.text !== next.text ||
                !isDeepStrictEqual(parsed.references, context.references) || !Array.isArray(context.files) || context.files.length > 16) unavailable();
        }
        else if (origin.context || data.inputContext || next.sourceRaw !== next.text) unavailable();
        return { inputId: next.id as string, sourceId: next.source as string, newRunId: runs[0].id as string };
    };
    const proofs: { kind: 'superseded' | 'explicit'; runId: string; inputId: string; sourceId: string; newRunId: string }[] = [];
    const superseded = state.supersededContinuation;
    if (superseded?.runId === waiting.id) {
        if (!sameNativeIdentity(superseded.sourceIdentity, actor) || !isDeepStrictEqual(superseded.waitHandles, handles)) unavailable();
        const next = input(superseded.inputId), origin = next && object(next.sourceOrigin);
        if (!origin || origin.kind !== 'owner-conversation-input' || origin.uid !== process.getuid?.()) unavailable();
        proofs.push({ kind: 'superseded', runId: waiting.id, ...successor(next, superseded) });
    }
    const explicit = state.explicitContinuation;
    if (explicit?.runId === waiting.id) {
        if (!ids(explicit.resultIds)) unavailable();
        if (explicit.sourceIdentity !== undefined && !sameNativeIdentity(explicit.sourceIdentity, actor) ||
            explicit.waitHandles !== undefined && !isDeepStrictEqual(explicit.waitHandles, handles) || explicit.resultIds.length !== handles.length)
            unavailable();
        const refs = (next: any) => {
            const origin = object(next.sourceOrigin);
            if (origin.kind !== 'agent-conversation-input' || !sameNativeIdentity(origin.actor, actor) || !next.sourceRaw?.startsWith(explicitWaitResultPrefix))
                return null;
            const entries = JSON.parse(next.sourceRaw.slice(explicitWaitResultPrefix.length));
            if (!Array.isArray(entries) || entries.length !== handles.length ||
                !entries.every((entry: any, index: number) => entry?.assignmentId === handles[index] &&
                    entry.resultId === explicit.resultIds[index] && ['COMPLETE', 'UNAVAILABLE'].includes(entry.outcome)))
                return null;
            for (const entry of entries) {
                const result = observe(store.one(`SELECT conversation,work,${boundedSqlText('data', 131072)} AS data FROM conversation_results WHERE id=?`,
                    entry.resultId));
                if (!result || result.conversation !== entry.conversationId || result.work !== entry.workId ||
                    object(result.data).assignmentId !== entry.assignmentId)
                    unavailable();
            }
            return entries;
        };
        let matches: any[];
        if (explicit.inputId !== undefined) {
            const next = input(explicit.inputId); matches = next && refs(next) ? [next] : [];
        }
        else {
            const candidates = store.all(`SELECT i.id FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.conversation=?
                AND json_valid(s.origin) AND json_extract(s.origin,'$.kind')='agent-conversation-input'
                AND json_extract(s.origin,'$.actor.runId')=? LIMIT 129`, conversationId, waiting.id);
            if (candidates.length > 128) unavailable();
            matches = candidates.map(row => input(row.id)).filter(next => refs(next));
        }
        if (matches.length !== 1) unavailable();
        proofs.push({ kind: 'explicit', runId: waiting.id, ...successor(matches[0], explicit) });
    }
    if (proofs.length !== 1) unavailable();
    return { ...proofs[0]!, waitHandles: handles, sourceIdentity: actor, fingerprint: hash(observations) };
}
