import type { Store } from './store.js';
import { sameNativeIdentity } from './native-identity.js';
import { historicalGovernedAssignment } from './assignment-recovery-history.js';
import { assignmentDispatchToken } from './assignment-authority.js';
import { runSettlementRows, recoveredRoleRun, originalCallerRun } from './run-census.js';
import { parseUniqueJson } from '../workflow/json.js';
import { jsonSha256 } from '../shared/digest.js';


const interruptedClean = (value: unknown) => ['removed', 'not-allocated', 'unbound'].includes(value as string);
const interruptedObject = (value: unknown, maximum = 65536): Record<string, any> => {
    if (typeof value !== 'string' || Buffer.byteLength(value) > maximum) throw Error('Recovered assignment metadata unavailable');
    const data = parseUniqueJson(value); if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Recovered assignment object unavailable');
    return data as Record<string, any>;
};
/** Startup settlement and readonly diagnosis share the exact original stop proof.
 * This proves no current execution; it grants neither cleanup nor resume authority. */
export function interruptedGovernedAssignment(store: Store, id: string, state: 'RUNNING' | 'UNAVAILABLE') {
    const original = historicalGovernedAssignment(store, id, true), { assignment, work, data } = original;
    if (assignment.state !== state || work.state !== 'INTERRUPTED' || work.predecessor || work.lineage !== work.id ||
        data.contextAssignment || data.contextReentry || data.authorityRecovery) throw Error('Original interrupted direct assignment unavailable');
    const entries = data.reentries ?? []; if (!Array.isArray(entries) || entries.length > 64) throw Error('Original dispatch unavailable');
    const last = entries.at(-1),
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
        callerInput.generation !== actor.generation || callerInput.state !== 'CONSUMED')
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
    if (last) {
        if (input.mode !== 'reentry' || origin.kind !== 'agent-governed-reentry' || origin.assignmentId !== id || origin.originalWork !== work.id)
            throw Error('Current reentry unavailable');
        if (last.resumeResultId !== undefined) {
            if (origin.resumeResultId !== last.resumeResultId || origin.observedDirectionRevision !== target.direction ||
                last.observedDirectionRevision !== target.direction)
                throw Error('Current resume direction unavailable');
        } else {
            const rows = store.all('SELECT revision,data FROM conversation_directions WHERE conversation=? AND source=? LIMIT 2', assignment.target, sourceId);
            const direction = rows.length === 1 ? interruptedObject(rows[0].data) : null;
            if (!direction || rows[0].revision > target.direction || direction.inputId !== input.id || direction.affectedWorkId !== work.id ||
                direction.affectedAssignmentId !== id || direction.affectedGeneration !== target.generation)
                throw Error('Current reentry direction unavailable');
        }
    } else if (input.mode !== 'idle' || origin.kind !== 'agent-assignment' || origin.event !== id || target.direction !== data.observedTargetRevision)
        throw Error('Original dispatch direction unavailable');
    const change = store.one('SELECT * FROM change_state WHERE work=?', work.id), changeData = interruptedObject(change?.data, 1048576);
    if (change.epoch !== work.epoch) throw Error('Interrupted work epoch differs');
    const runs = runSettlementRows(store, work.id), lastRun = runs.at(-1);
    if (!runs.length || runs.length > 1024 || runs.some(run => !['SETTLED', 'INTERRUPTED'].includes(run.phase) ||
        !['consumed', 'released'].includes(run.reservation) || !run.data || !interruptedClean(interruptedObject(run.data).cleanup)))
        throw Error('Interrupted run census unavailable');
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
    return {
        assignment, data, work, inputId, runId: run.id, dispatch: assignmentDispatchToken(store, id), versions,
        cleanupUnconfirmed: roles.some(role => !interruptedClean(role.cleanup)), cleanupProof: jsonSha256([runs, roles])
    };
}

export function inspectRecoveredGovernedInterruption(store: Store, id: string): { reason?: string; proof: string; cleanupUnconfirmed: boolean } | undefined {
    // Present unsupported metadata is not legacy absence. Keep an uncertainty
    // hold while refusing its diagnosis; never poison a later active attempt.
    const row = store.one(`SELECT a.state,w.state AS workState,
        CASE WHEN json_valid(a.data) THEN EXISTS(SELECT 1 FROM json_each(a.data) WHERE key='recoveredInterruption') ELSE 0 END AS present,
        CASE WHEN json_valid(a.data) THEN json_extract(a.data,'$.launchResultUnavailable') END AS launchUnavailable,
        CASE WHEN length(CAST(a.data AS BLOB))<=65536 THEN a.data END AS data
        FROM conversation_assignments a JOIN works w ON w.id=a.work WHERE a.id=?`, id);
    if (!row?.present || row.launchUnavailable !== 1 || row.state !== 'UNAVAILABLE' || row.workState !== 'INTERRUPTED') return;
    const unavailable = { proof: jsonSha256(['unverified-recovered-interruption', row.data ?? null]), cleanupUnconfirmed: true };
    try {
        const stopped = interruptedGovernedAssignment(store, id, 'UNAVAILABLE'), marker = stopped.data.recoveredInterruption;
        const fact = { proof: jsonSha256([marker, stopped.cleanupProof]), cleanupUnconfirmed: stopped.cleanupUnconfirmed };
        if (!marker || marker.version !== 1 || jsonSha256(marker) !== jsonSha256({
            version: 1, runId: stopped.runId, inputId: stopped.inputId, epoch: stopped.work.epoch,
            generation: stopped.work.generation, dispatch: stopped.dispatch, versions: stopped.versions
        })) return fact;
        return {
            ...fact, reason: 'The original governed execution was interrupted before a current result was published. Inspect /work ' + stopped.work.id +
                ' for the interrupted producer, cleanup and explicit owner recovery. Work remains INTERRUPTED; sufficient original allowance is required. No retry is running.'
        };
    } catch { return unavailable; }
}
