import type { Store } from './store.js';
import { sameNativeIdentity } from './native-identity.js';
import { historicalGovernedAssignment, interruptedAssignmentInput } from './assignment-recovery-history.js';
import { assignmentDispatchToken, captureGovernedAssignmentInput, governedInputSource } from './assignment-dispatch.js';
import { failedFirstCapture, interruptedAssignmentCapture, matchesChangeRequest, stoppedInitialDispatch } from './change-request.js';
import { boundedSqlText } from './sql-bounds.js';
import { runSettlementRows, recoveredRoleRun, originalCallerRun, governedRoleProtection } from './run-census.js';
import { confirmedProtectionChange } from './protection.js';
import { inspectAssignmentResultMetadata } from './assignment-publication.js';
import { currentAssignmentResultId } from './assignment-result-attempt.js';
import { prepareInputQueue } from './input-queue.js';
import { parseUniqueJson } from '../workflow/json.js';
import { jsonSha256 } from '../shared/digest.js';
import { roleInputUnbound } from './terminal-role-input.js';
import { submittedOwnerSource } from './owner-change-feedback.js';
import { maximumRequirementSourceIds } from '../workflow/role-input.js';


const interruptedClean = (value: unknown) => ['removed', 'not-allocated', 'unbound'].includes(value as string);
const interruptedObject = (value: unknown, maximum = 65536): Record<string, any> => {
    if (typeof value !== 'string' || Buffer.byteLength(value) > maximum) throw Error('Recovered assignment metadata unavailable');
    const data = parseUniqueJson(value); if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Recovered assignment object unavailable');
    return data as Record<string, any>;
};

/** A controller can stop with its first capture charged but no role launched.
 * Only the exact dispatch recorded at admission can retire an undelivered input.
 * The caller rolls back this whole transition if the historical caller fails validation. */
export function reconcileInitialAssignment(store: Store, id: string) {
    const row = store.one(`SELECT a.target,a.work,w.state,w.source,c.base,c.phase,t.direction,p.generation,
        ${boundedSqlText('a.data', 65536)} AS data,${boundedSqlText("json_extract(r.data,'$.assignmentDispatch')", 1024)} AS dispatch
        FROM conversation_assignments a JOIN works w ON w.id=a.work JOIN change_state c ON c.work=w.id
        JOIN runs r ON r.work=w.id JOIN conversations p ON p.id=a.target JOIN conversation_state t ON t.conversation=p.id
        WHERE a.id=? AND a.state='RUNNING' AND w.state IN ('ACTIVE','INTERRUPTED') AND w.lineage=w.id AND w.predecessor IS NULL
            AND w.generation=1 AND w.epoch=1 AND c.epoch=1 AND c.candidate IS NULL AND c.plan IS NULL AND c.verification IS NULL
            AND t.work=w.id AND t.resource='IDLE' AND t.archived=0 AND p.project=w.project
            AND json_extract(t.data,'$.lifecycle.deleted') IS NULL AND json_extract(t.data,'$.nativeInputRecovery') IS NULL
            AND NOT EXISTS (SELECT 1 FROM runs WHERE work=w.id AND id<>r.id)
            AND NOT EXISTS (SELECT 1 FROM role_launches WHERE work=w.id)
            AND NOT EXISTS (SELECT 1 FROM check_runs WHERE work=w.id)
            AND NOT EXISTS (SELECT 1 FROM capacity_leases WHERE work=w.id)
            AND EXISTS (SELECT 1 FROM budgets WHERE lineage=w.id AND kind='execution' AND consumed=1 AND reserved=0)
            AND EXISTS (SELECT 1 FROM budgets WHERE lineage=w.id AND kind='resolution' AND consumed=0 AND reserved=0)`, id);
    if (!row?.dispatch) return;
    const data = interruptedObject(row.data), dispatch = interruptedObject(row.dispatch);
    if (data.operation !== 'change' || data.contextAssignment || data.contextReentry || data.authorityRecovery ||
        data.reentries || data.resultId || data.result || data.publishedForInputId || data.error || data.launchResultUnavailable ||
        data.targetGeneration !== row.generation || data.observedTargetRevision !== row.direction ||
        dispatch.dispatchToken !== assignmentDispatchToken(store, id)) return;
    const input = store.one(`SELECT state,work,mode,${boundedSqlText('text', 131072)} AS text,${boundedSqlText('data', 65536)} AS data
        FROM conversation_inputs WHERE id=?`, data.inputId);
    if (!input || input.mode !== 'idle' || !matchesChangeRequest(store, row.work, row.source, input.text)) return;
    const receipt = row.base ? stoppedInitialDispatch(store, row.work, input.text) : failedFirstCapture(store, row.work, input.text);
    if (!receipt || (row.base ? row.phase !== 'BASE_CAPTURED' : row.phase !== 'BLOCKED') ||
        (receipt.kind === 'initial-capture-interrupted') !== (row.state === 'INTERRUPTED')) return;
    const delivery = interruptedObject(input.data);
    if (input.state === 'QUEUED') {
        if (jsonSha256(captureGovernedAssignmentInput(store, id)) !== jsonSha256(dispatch)) return;
        store.run("UPDATE conversation_inputs SET state='CONFLICTED',work=?,data=? WHERE id=?", row.work,
            JSON.stringify({ ...delivery, terminalAssignment: receipt }), data.inputId);
    } else if (row.base ? input.state !== 'CONSUMED' || delivery.governedWork !== row.work : input.state !== 'CONFLICTED') return;
    const original = historicalGovernedAssignment(store, id, false, 'direct-stop');
    if (original.instructions !== input.text || original.value.raw !== input.text || original.value.contextOrigin || original.value.contextFamilyRoot)
        throw Error('Initial assignment source unavailable');
    const error = row.base
        ? 'The controller stopped after baseline capture and before a role started. The original baseline is retained.'
        : 'The controller stopped before the initial baseline was saved. Inspect the original work and explicitly resume capture.';
    const next = JSON.stringify({ ...data, launchResultUnavailable: true, error });
    if (Buffer.byteLength(next) > 65536) throw Error('Initial assignment stop exceeds its record bound');
    store.run("UPDATE conversation_assignments SET state='UNAVAILABLE',data=? WHERE id=?", next, id);
    return original.assignment.source_conversation as string;
}

/** Later owner corrections and instructions that never reached the workflow
 * remain held in original order. They cannot replace the interrupted dispatch. */
function laterDirections(store: Store, assignment: { id: string; target: string; work: string; source_conversation: string },
    project: string, generation: number, from: number, through: number, queued: Record<string, any>[], callerWork: string,
    policyDispatch?: string) {
    if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(through) || through < from || through - from > maximumRequirementSourceIds)
        throw Error('Interrupted assignment direction range unavailable');
    const seen = new Set<string>(), proof = [];
    let index = 0, applied: Set<string> | undefined;
    for (let revision = from + 1; revision <= through; revision++) {
        const row = store.one(`SELECT source,${boundedSqlText('data', 65536)} AS data FROM conversation_directions
            WHERE conversation=? AND revision=?`, assignment.target, revision);
        const direction = interruptedObject(row?.data);
        if (typeof direction.inputId !== 'string' || seen.has(direction.inputId) || direction.affectedAssignmentId !== assignment.id ||
            direction.affectedWorkId !== assignment.work || direction.affectedGeneration !== generation || direction.affectedRunId !== null ||
            direction.classification !== 'unknown' || direction.inherited)
            throw Error('Interrupted assignment feedback changed');
        seen.add(direction.inputId);
        // An owner message can arrive after dispatch but still be assessed by
        // the published attempt. Only a proved, earlier decision can be skipped.
        if (policyDispatch && !proof.length && direction.effectHold === false) {
            applied ??= new Set(prepareInputQueue(store, assignment.target).appliedInputIds);
            if (applied.has(direction.inputId)) continue;
        }
        if (direction.effectHold !== true || direction.decision) throw Error('Interrupted assignment feedback changed');
        const next = queued[index];
        if (next && next.source === row.source) {
            const { input, source } = governedInputSource(store, next.inputId, row.source);
            const event = interruptedObject(source.origin), record = interruptedObject(input.data);
            const consumed = input.state === 'CONSUMED' && record.governedWork === assignment.work;
            const waiting = input.state === 'DISPATCHED_WORKFLOW' && record.governedWork === undefined;
            if (!waiting && !(policyDispatch && consumed) || policyDispatch && next === queued.at(-1) &&
                (policyDispatch === 'RUNNING' && !consumed || policyDispatch === 'QUEUED' && !waiting))
                throw Error('Original recovery instruction delivery changed');
            if (direction.inputId !== next.inputId || input.mode !== 'reentry' ||
                input.conversation !== assignment.target || input.work !== assignment.work || input.generation !== generation ||
                record.assignment !== assignment.id || source.conversation !== assignment.target ||
                event.kind !== 'agent-governed-reentry' || event.assignmentId !== assignment.id || event.originalWork !== assignment.work ||
                next.resumeResultId !== undefined || event.resumeResultId !== undefined || event.interruptedRunId !== next.interruptedRunId ||
                event.protectionCorrection !== next.protectionCorrection || event.protectionSource !== next.protectionSource ||
                typeof event.resultDependency !== 'boolean' || event.resultDependency !== next.resultDependency ||
                next.actor?.conversationId !== assignment.source_conversation || next.actor.workId !== callerWork ||
                next.actor.launchId !== null || !sameNativeIdentity(event.actor, next.actor))
                throw Error('Pending original recovery instruction unavailable');
            proof.push(jsonSha256([row, input, source]));
            index++;
            continue;
        }
        const text = store.one(`SELECT ${boundedSqlText('text', 524288)} AS text FROM conversation_inputs
            WHERE id=? AND state='QUEUED' AND mode='idle' AND work=? AND generation=?`, direction.inputId, assignment.work, generation)?.text;
        const source = typeof text === 'string' && submittedOwnerSource(store, project,
            { conversation: assignment.target, source: row.source, input_id: direction.inputId, text });
        if (!source || source.data.assignment || source.data.goalId || source.value && source.value.submissionGeneration !== generation)
            throw Error('Interrupted assignment owner source unavailable');
        proof.push(jsonSha256([row, source.row]));
    }
    if (index !== queued.length) throw Error('Pending original recovery direction unavailable');
    return proof;
}

/** Check the last consumed instruction and all subsequent directions before
 * distinguishing an interrupted producer from a policy edit after delivery. */
function interruptedAssignmentDispatch(store: Store, id: string, state: string,
    cause: 'producer' | 'protection') {
    const original = historicalGovernedAssignment(store, id, true, 'direct-stop'), { assignment, work, data } = original;
    const reactivated = cause === 'protection' && state !== 'COMPLETE' && work.state === 'ACTIVE';
    if (assignment.state !== state || work.state !== 'INTERRUPTED' && !reactivated || work.predecessor || work.lineage !== work.id ||
        data.contextAssignment || data.contextReentry || data.authorityRecovery) throw Error('Original interrupted direct assignment unavailable');
    const entries = data.reentries ?? []; if (!Array.isArray(entries) || entries.length > 64) throw Error('Original dispatch unavailable');
    const marker = state === 'RUNNING' || cause === 'protection' ? undefined : data.recoveredInterruption;
    let dispatched = entries.length;
    // The last consumed reentry can refer to the same interrupted role as a
    // later queued one. Keep it in the dispatch identified by the receipt.
    while (marker?.runId && dispatched && entries[dispatched - 1]?.inputId !== marker.inputId &&
        entries[dispatched - 1]?.interruptedRunId === marker.runId) dispatched--;
    if (cause === 'protection') {
        while (dispatched && entries[dispatched - 1]?.inputId !== data.publishedForInputId &&
            typeof entries[dispatched - 1]?.protectionCorrection === 'string') dispatched--;
        if ((state === 'COMPLETE') !== (dispatched === entries.length) ||
            (dispatched ? entries[dispatched - 1]?.inputId !== data.publishedForInputId : data.publishedForInputId != null))
            throw Error('Original completed assignment dispatch unavailable');
    }
    if (state === 'QUEUED' && dispatched === entries.length) throw Error('Interrupted task reentry unavailable');
    const last = entries[dispatched - 1],
        inputId = last?.inputId ?? data.inputId,
        sourceId = last?.source ?? data.instructionsSource,
        actor = last?.actor ?? data.source;
    const caller = actor?.runId ? originalCallerRun(store, actor.runId) : null, callerData = interruptedObject(caller?.data);
    const callerInput = actor?.initialInputId
        ? store.one('SELECT conversation,work,generation,state FROM conversation_inputs WHERE id=?', actor.initialInputId)
        : null;
    const callerWork = actor?.workId ? store.one('SELECT epoch,generation FROM works WHERE id=?', actor.workId) : null;
    if (actor.conversationId !== assignment.source_conversation || actor.workId !== data.source.workId || actor.workId !== data.delegationRoot ||
        actor.launchId !== null ||
        !Number.isSafeInteger(actor.generation) || actor.generation < 1 || !Number.isSafeInteger(actor.directionRevision) || actor.directionRevision < 0 ||
        !callerWork || caller?.work !== actor.workId || caller.phase !== 'SETTLED' || caller.reservation !== 'consumed' ||
        !Number.isSafeInteger(caller.epoch) || caller.epoch < 1 || caller.epoch > callerWork.epoch || !Number.isSafeInteger(caller.generation) ||
        caller.generation < 1 || caller.generation > callerWork.generation ||
        callerData.kind !== 'ordinary-conversation' || callerData.conversation !== actor.conversationId || callerData.initialInputId !== actor.initialInputId ||
        callerData.attainedNative !== true || callerData.ordinaryRoleBinding?.sourceRunId !== actor.runId ||
        callerData.ordinaryRoleBinding?.conversationId !== actor.conversationId ||
        !callerInput || callerInput.conversation !== actor.conversationId || callerInput.work !== actor.workId ||
        (callerInput.generation !== actor.generation || callerInput.state !== 'CONSUMED') && !interruptedAssignmentInput(store, actor))
        throw Error('Current assigning native caller unavailable');
    const input = store.one(`SELECT id,conversation,generation,work,source,state,mode,
        CASE WHEN length(CAST(text AS BLOB))<=524288 THEN text END AS text,
        CASE WHEN length(CAST(data AS BLOB))<=65536 THEN data END AS data FROM conversation_inputs WHERE id=?`, inputId);
    const source = store.one(`SELECT conversation,CASE WHEN length(CAST(origin AS BLOB))<=65536 THEN origin END AS origin,
        CASE WHEN length(CAST(raw AS BLOB))<=524288 THEN raw END AS raw FROM sources WHERE id=?`, sourceId);
    const target = store.one(`SELECT c.project,c.generation,s.work,s.resource,s.direction,s.archived,
        CASE WHEN length(CAST(s.data AS BLOB))<=65536 THEN s.data END AS data
        FROM conversations c JOIN conversation_state s ON s.conversation=c.id WHERE c.id=?`, assignment.target);
    const origin = interruptedObject(source?.origin), delivery = interruptedObject(input?.data), targetData = interruptedObject(target?.data);
    if (!target || target.work !== work.id || target.project !== work.project || target.resource !== 'IDLE' || target.archived ||
        targetData.lifecycle?.deleted ||
        targetData.nativeInputRecovery || !input || input.conversation !== assignment.target || input.work !== work.id ||
        input.generation !== target.generation ||
        input.source !== sourceId || input.state !== 'CONSUMED' || delivery.assignment !== id || delivery.governedWork !== work.id ||
        source?.conversation !== assignment.target || typeof source.raw !== 'string' || source.raw !== input.text || !source.raw.trim() ||
        !sameNativeIdentity(origin.actor, actor)) throw Error('Current interrupted dispatch correspondence unavailable');
    let dispatchedRevision = data.observedTargetRevision;
    if (last) {
        if (input.mode !== 'reentry' || origin.kind !== 'agent-governed-reentry' || origin.assignmentId !== id || origin.originalWork !== work.id ||
            origin.interruptedRunId !== last.interruptedRunId || origin.protectionCorrection !== last.protectionCorrection || origin.protectionSource !== last.protectionSource ||
            origin.resultDependency !== last.resultDependency ||
            last.interruptedRunId !== undefined && typeof last.resultDependency !== 'boolean')
            throw Error('Current reentry unavailable');
        if (last.resumeResultId !== undefined) {
            if (origin.resumeResultId !== last.resumeResultId || origin.observedDirectionRevision !== last.observedDirectionRevision)
                throw Error('Current resume direction unavailable');
            dispatchedRevision = last.observedDirectionRevision;
        } else {
            const rows = store.all('SELECT revision,data FROM conversation_directions WHERE conversation=? AND source=? LIMIT 2', assignment.target, sourceId);
            const direction = rows.length === 1 ? interruptedObject(rows[0].data) : null;
            if (!direction || rows[0].revision > target.direction || direction.inputId !== input.id || direction.affectedWorkId !== work.id ||
                direction.affectedAssignmentId !== id || direction.affectedGeneration !== target.generation)
                throw Error('Current reentry direction unavailable');
            dispatchedRevision = rows[0].revision;
        }
    } else if (input.mode !== 'idle' || origin.kind !== 'agent-assignment' || origin.event !== id)
        throw Error('Original dispatch direction unavailable');
    const feedback = laterDirections(store, assignment, work.project, target.generation, dispatchedRevision, target.direction,
        entries.slice(dispatched), actor.workId, cause === 'protection' ? state : undefined);
    const change = store.one('SELECT * FROM change_state WHERE work=?', work.id), changeData = interruptedObject(change?.data, 1048576);
    if (change.epoch + Number(reactivated) !== work.epoch) throw Error('Interrupted work epoch differs');
    const runs = runSettlementRows(store, work.id), lastRun = runs.at(-1);
    if (!runs.length || runs.length > 1024 || runs.some(run => !['SETTLED', 'INTERRUPTED'].includes(run.phase) ||
        !['consumed', 'released'].includes(run.reservation) || !run.data || !interruptedClean(interruptedObject(run.data).cleanup)))
        throw Error('Interrupted run census unavailable');
    return { assignment, data, work, inputId, entries, dispatched, change, changeData, runs, lastRun, feedback };
}

/** A policy save can displace a delivered task even without a new message.
 * Verify the last publication, every later direction and the current policy.
 * A fresh corrective instruction is mandatory even after a lost dispatch. */
export function protectionCorrection(store: Store, id: string, workId: string, state: string) {
    if (!['COMPLETE', 'QUEUED', 'RUNNING', 'UNAVAILABLE'].includes(state)) return;
    try {
        const { assignment, work, data, inputId, entries, dispatched, change, changeData, runs, lastRun } =
            interruptedAssignmentDispatch(store, id, state, 'protection');
        const pending = entries.slice(dispatched);
        if (work.id !== workId || data.cancellationSource || data.source.workId !== data.delegationRoot ||
            change.phase !== 'BLOCKED' || change.plan !== null || change.verification !== null ||
            changeData.resumeStage !== 'plan' || !changeData.protectionChange ||
            store.one("SELECT 1 FROM capacity_leases WHERE work=? AND state NOT IN ('RELEASED','CANCELLED') LIMIT 1", workId) ||
            store.one('SELECT 1 FROM budgets WHERE lineage=? AND reserved<>0 LIMIT 1', work.lineage)) return;
        const recorded = inspectAssignmentResultMetadata(store, assignment, data.resultId, { identity: data.source, delegation: data.delegation });
        if (recorded.state !== 'available' || recorded.publicationHash !== jsonSha256(data.result)) return;
        const result = recorded.snapshot;
        if (!result.reviewReady || result.phase !== 'REVIEW_READY' || result.state !== 'DELIVERED' ||
            result.baseVersion !== change.base || result.candidateVersion !== change.candidate ||
            lastRun.epoch !== result.epoch || lastRun.phase !== 'SETTLED' ||
            runs.some(run => run.epoch > result.epoch)) return;
        const bound = governedRoleProtection(store, work.id, lastRun.id);
        const policy = confirmedProtectionChange(store, work.project, bound);
        // Each policy save advances only the work epoch. A consumed correction
        // may also have reactivated it before the next producer was allocated.
        const activations = work.generation - lastRun.generation;
        if (!policy || activations < Number(work.state === 'ACTIVE') || activations > pending.length ||
            work.epoch - result.epoch !== policy.current - policy.previous + activations ||
            changeData.protectionChange.source !== policy.sourceEventId || changeData.protectionChange.revision !== policy.current) return;
        const proof = jsonSha256([id, inputId, recorded.resultId, recorded.publicationHash, workId, result.epoch, bound.hash]);
        const consumed = new Set<string>();
        for (const entry of pending) {
            if (entry.protectionCorrection !== proof || entry.interruptedRunId !== undefined || typeof entry.protectionSource !== 'string') return;
            if (entry.protectionSource !== policy.sourceEventId && !store.one(`SELECT 1 FROM sources WHERE id=? AND conversation IS NULL
                AND CASE WHEN json_valid(origin) THEN json_extract(origin,'$.kind')='owner-project-protection'
                AND json_extract(origin,'$.projectId')=? AND json_extract(origin,'$.uid')=?
                AND json_extract(origin,'$.previousRevision') BETWEEN ? AND ? END`,
                entry.protectionSource, work.project, process.getuid?.() ?? null, policy.previous, policy.current - 2)) return;
            if (store.one("SELECT 1 FROM conversation_inputs WHERE id=? AND state='CONSUMED'", entry.inputId))
                consumed.add(entry.protectionSource);
        }
        if (activations > consumed.size || work.state === 'ACTIVE' && !consumed.has(policy.sourceEventId)) return;
        return { proof, source: policy.sourceEventId };
    } catch {
        return;
    }
}

/** A stopped correction can already have reactivated the work without ever
 * starting a producer. It still requires the original assignment selector. */
export function requiresAssignmentRecovery(state: string, data: Record<string, any>) {
    return state === 'INTERRUPTED' || state === 'ACTIVE' && Array.isArray(data.reentries) &&
        data.reentries.at(-1)?.protectionCorrection !== undefined && !currentAssignmentResultId(data);
}

/** Offer the coordinator only the interruption routes supported at dispatch. */
export function interruptedAssignmentReentry(store: Store, id: string, workId: string, state: string) {
    if (interruptedAssignmentCapture(store, id, workId)) return { kind: 'capture' as const };
    if (state === 'UNAVAILABLE' && interruptedRoleBeforeInput(store, id, workId, state)) return { kind: 'role' as const };
    const correction = protectionCorrection(store, id, workId, state);
    if (correction) return { kind: 'protection' as const, ...correction };
}

/** Startup settlement and readonly diagnosis share the exact original stop proof.
 * This proves no current execution; it grants neither cleanup nor resume authority. */
export function interruptedGovernedAssignment(store: Store, id: string, state: 'RUNNING' | 'UNAVAILABLE' | 'QUEUED') {
    const { assignment, data, work, inputId, entries, dispatched, change, changeData, runs, lastRun, feedback } =
        interruptedAssignmentDispatch(store, id, state, 'producer');
    const run = lastRun && recoveredRoleRun(store, lastRun.id), rd = interruptedObject(run?.data);
    if (!run || run.work !== work.id || run.epoch !== work.epoch || run.generation !== work.generation || run.phase !== 'INTERRUPTED' ||
        run.reservation !== 'consumed' || rd.kind !== 'governed-role' || !Number.isSafeInteger(rd.recoveredAt) || rd.recoveredAt < 1 ||
        !interruptedClean(rd.cleanup))
        throw Error('Current startup interruption unavailable');
    const roles = store.all(`SELECT id,run,role,epoch,status,resolution_reservation,
        CASE WHEN json_valid(data) THEN json_type(data)='object' AND
            (SELECT count(*) FROM json_each(data) WHERE key='cleanup')<=1 ELSE 0 END AS valid,
        CASE WHEN json_valid(data) THEN CASE WHEN json_type(data,'$.cleanup')='text' AND length(CAST(json_extract(data,'$.cleanup') AS BLOB))<=64
            THEN json_extract(data,'$.cleanup') END END AS cleanup
        FROM role_launches WHERE work=? ORDER BY rowid LIMIT 1025`, work.id);
    if (!roles.length || roles.length > 1024 || roles.some(role => !role.valid || !['COMPLETE', 'UNUSABLE', 'INTERRUPTED', 'CANCELLED'].includes(role.status) ||
        !['none', 'consumed', 'released'].includes(role.resolution_reservation))) throw Error('Interrupted role census unavailable');
    const launch = store.one(`SELECT id,work,run,role,epoch,status,
        CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data FROM role_launches WHERE id=?`, rd.launchId),
        ld = interruptedObject(launch?.data, 1048576);
    const versions = {
        contracts: changeData.contractsVersion, requirements: changeData.requirementVersion ?? null, base: change.base,
        candidate: change.candidate, plan: change.plan, verification: change.verification
    };
    if (!launch || roles.at(-1)?.id !== launch.id || launch.work !== work.id || launch.run !== run.id || launch.epoch !== work.epoch ||
        launch.role !== rd.role ||
        launch.status !== 'INTERRUPTED' || jsonSha256(ld.inputVersions) !== jsonSha256(versions)) throw Error('Current interrupted producer versions differ');
    const budgets = store.all('SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind LIMIT 3', work.lineage);
    if (budgets.length !== 2 || jsonSha256(budgets.map(row => row.kind)) !== jsonSha256(['execution', 'resolution']) || budgets.some(row =>
        !Number.isSafeInteger(row.lim) || !Number.isSafeInteger(row.consumed) || row.consumed < 0 || row.consumed > row.lim || row.reserved !== 0) ||
        store.one("SELECT id FROM capacity_leases WHERE work=? AND state NOT IN ('RELEASED','CANCELLED') LIMIT 1", work.id))
        throw Error('Interrupted producer settlement remains held');
    const stoppedBeforeInput = ld.stoppedBeforeRoleInput === run.id && !Object.hasOwn(ld, 'pendingRoleInput') &&
        ld.cleanup === 'not-allocated' && rd.cleanup === 'not-allocated' && roleInputUnbound(store, work.id, run.id, launch.id);
    return {
        assignment, data, work, inputId, runId: run.id, dispatch: assignmentDispatchToken(store, id, dispatched), versions,
        recoveryInstruction: entries.at(-1)?.interruptedRunId === run.id ? entries.at(-1) : undefined,
        launchId: launch.id, stoppedBeforeInput: stoppedBeforeInput && change.phase === 'BLOCKED',
        cleanupUnconfirmed: roles.some(role => !interruptedClean(role.cleanup)) || Object.hasOwn(ld, 'stoppedBeforeRoleInput') && !stoppedBeforeInput,
        cleanupProof: jsonSha256([runs, roles, feedback, stoppedBeforeInput])
    };
}

export function interruptedAssignmentMarker(stopped: ReturnType<typeof interruptedGovernedAssignment>) {
    return {
        version: 1, runId: stopped.runId, inputId: stopped.inputId, epoch: stopped.work.epoch,
        generation: stopped.work.generation, dispatch: stopped.dispatch, versions: stopped.versions
    };
}

function pendingUnboundRole(store: Store, stopped: ReturnType<typeof interruptedGovernedAssignment>) {
    return stopped.stoppedBeforeInput && !stopped.cleanupUnconfirmed && !!store.one(`SELECT 1 FROM obligations WHERE work=? AND id=?
        AND json_extract(data,'$.kind')='interrupted-producer' AND json_extract(data,'$.state')='pending'
        AND json_extract(data,'$.runId')=? AND json_extract(data,'$.launchId')=?`,
        stopped.work.id, 'interrupted-' + stopped.launchId, stopped.runId, stopped.launchId);
}

/** A new instruction may enter the original charged recovery only if the
 * interrupted role never received an input. No native history can be skipped. */
export function interruptedRoleBeforeInput(store: Store, id: string, work: string, state: 'UNAVAILABLE' | 'QUEUED') {
    try {
        const stopped = interruptedGovernedAssignment(store, id, state);
        return stopped.work.id === work && stopped.data.launchResultUnavailable === true && !!stopped.data.recoveredInterruption &&
            (state !== 'QUEUED' || stopped.data.reentries.at(-1).interruptedRunId === stopped.runId) &&
            jsonSha256(stopped.data.recoveredInterruption) === jsonSha256(interruptedAssignmentMarker(stopped)) && pendingUnboundRole(store, stopped);
    } catch { return false; }
}

export function inspectRecoveredGovernedInterruption(store: Store, id: string): {
    reason?: string; proof: string; cleanupUnconfirmed: boolean;
    recoveryInstruction?: { inputId: string; resultDependency: boolean };
} | undefined {
    // Present unsupported metadata is not legacy absence. Keep an uncertainty
    // hold while refusing its diagnosis; never poison a later active attempt.
    const row = store.one(`SELECT a.state,a.work,w.state AS workState,
        CASE WHEN json_valid(a.data) THEN EXISTS(SELECT 1 FROM json_each(a.data) WHERE key='recoveredInterruption') ELSE 0 END AS present,
        CASE WHEN json_valid(a.data) THEN json_type(a.data,'$.reentries[#-1].protectionCorrection') END AS correction,
        CASE WHEN json_valid(a.data) THEN json_extract(a.data,'$.launchResultUnavailable') END AS launchUnavailable,
        CASE WHEN length(CAST(a.data AS BLOB))<=65536 THEN a.data END AS data
        FROM conversation_assignments a JOIN works w ON w.id=a.work WHERE a.id=?`, id);
    if (row?.launchUnavailable !== 1 || !row.present && !row.correction || row.state !== 'UNAVAILABLE' ||
        !['INTERRUPTED', 'ACTIVE'].includes(row.workState)) return;
    const unavailable = { proof: jsonSha256(['unverified-recovered-interruption', row.data ?? null]), cleanupUnconfirmed: true };
    try {
        const data = interruptedObject(row.data), last = data.reentries?.at(-1);
        if (last?.protectionCorrection && data.publishedForInputId !== last.inputId) {
            const proof = protectionCorrection(store, id, row.work, 'UNAVAILABLE');
            if (proof) return {
                proof: jsonSha256([proof, last]), cleanupUnconfirmed: false,
                recoveryInstruction: { inputId: last.inputId, resultDependency: last.resultDependency },
                reason: 'The policy correction stopped before a new producer ran. The instructions remain on the original task. Inspect /work ' +
                    row.work + ' and give the original coordinator fresh instructions for this assignment.'
            };
        }
        if (!row.present || row.workState !== 'INTERRUPTED') return;
        const stopped = interruptedGovernedAssignment(store, id, 'UNAVAILABLE'), marker = stopped.data.recoveredInterruption;
        const fact = { proof: jsonSha256([marker, stopped.cleanupProof]), cleanupUnconfirmed: stopped.cleanupUnconfirmed };
        if (!marker || marker.version !== 1 || jsonSha256(marker) !== jsonSha256(interruptedAssignmentMarker(stopped))) return fact;
        if (pendingUnboundRole(store, stopped)) {
            const instruction = stopped.recoveryInstruction;
            const reason = instruction ? 'The controller stopped before the original task could run the new instructions. They remain recorded for assessment.'
                : 'The controller stopped before the role received its input.';
            return {
                ...fact, ...(instruction && { recoveryInstruction: { inputId: instruction.inputId, resultDependency: instruction.resultDependency } }),
                reason: reason + ' Inspect /work ' + stopped.work.id +
                    ' and give the original coordinator updated instructions for this assignment. The reservation was charged. No retry is running.'
            };
        }
        return {
            ...fact, reason: 'The original governed execution was interrupted before a current result was published. Inspect /work ' + stopped.work.id +
                ' for the interrupted producer, cleanup and explicit owner recovery. Work remains INTERRUPTED; sufficient original allowance is required. No retry is running.'
        };
    } catch { return unavailable; }
}
