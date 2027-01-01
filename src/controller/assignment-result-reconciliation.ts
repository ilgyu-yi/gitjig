import { matchesPublishedOwnerHandoff, readConfirmedOwnerHandoff, readPendingOwnerHandoff } from './merge-handoff.js';
import { effectAssignmentProfiles } from './effect-assignment-provenance.js';
import { sameNativeIdentity } from './native-identity.js';
import type { Store } from './store.js';
import { inspectConversationResult } from './conversation-results.js';
import { inspectAssignedWorkObligations } from './assigned-work-provenance.js';
import { nativeInputRecoveryRequired, runResourceColumns, runResourcesSettled } from './completed-resources.js';
import {
    interruptedAssignmentMarker, interruptedGovernedAssignment, interruptedRoleBeforeInput, protectionCorrection, reconcileInitialAssignment
} from './assignment-interruption.js';
import { unallocatedProducerSql } from './capacity-settlement.js';
import { jsonSha256 } from '../shared/digest.js';
import { coordinationBytes } from './coordination-limits.js';


function object(raw: unknown, limit = coordinationBytes): any {
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > limit) throw Error('Unbounded assignment result correspondence');
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Assignment result correspondence unavailable');
    return value;
}

function resourcesSettled(store: Store, work: any): boolean {
    const runs = store.all(`SELECT ${runResourceColumns('r')} FROM runs r WHERE r.work=?`, work.id);
    if (!runs.length || runs.some(run => !runResourcesSettled(store, run)) ||
        store.one("SELECT id FROM capacity_leases WHERE work=? AND state NOT IN ('RELEASED','CANCELLED') LIMIT 1", work.id)) return false;
    const byId = new Map(runs.map(run => [run.id, run]));
    const launches = store.all(`SELECT id,run,status,resolution_reservation,
        CASE WHEN json_valid(data) THEN json_type(data)='object' ELSE 0 END AS valid,
        CASE WHEN json_valid(data) THEN ${unallocatedProducerSql('data')} ELSE 0 END AS noProducer,
        CASE WHEN json_valid(data) THEN json_extract(data,'$.cleanup') ELSE NULL END AS cleanup
        FROM role_launches WHERE work=?`, work.id);
    for (const launch of launches) {
        const run = byId.get(launch.run);
        if (!run || !launch.valid || !['COMPLETE', 'UNUSABLE', 'INTERRUPTED', 'CANCELLED'].includes(launch.status) ||
            !['none', 'consumed', 'released'].includes(launch.resolution_reservation)) return false;
        if (!['removed', 'not-allocated', 'unbound'].includes(launch.cleanup)) {
            if (!launch.noProducer || run.phase !== 'INTERRUPTED' || run.reservation !== 'released' || run.admission !== 'never-admitted' || !run.noProducer)
                return false;
        }
    }
    // Effect aliases and role conversations can share the original subject work.
    // A later owner of a conversation is not this historical producer.
    const owners = store.all('SELECT conversation,resource FROM conversation_state WHERE work=?', work.id);
    return owners.every(owner => owner.resource === 'IDLE' && !nativeInputRecoveryRequired(store, owner.conversation));
}

/** Explicit reclaim only, inside its lifecycle preflight transaction. Old structured
 * callbacks could publish an accepted result without resolving its wait. Reuse that
 * immutable publication; never manufacture a result or change producer authority.
 * Unprovable records retain their existing hold and explicit cancellation path.
 */
export function reconcileCompletedAssignmentResults(store: Store, conversationId: string): void {
    const dependencies = store.all(`SELECT d.* FROM conversation_dependencies d
        JOIN conversation_assignments a ON a.id=d.assignment
        WHERE d.waiting=? AND d.state='PENDING' AND a.state='COMPLETE' ORDER BY d.rowid LIMIT 65`, conversationId);
    if (dependencies.length > 64) return;
    const proven: string[] = [];
    for (const dependency of dependencies) {
        try {
            const assignment = store.one('SELECT * FROM conversation_assignments WHERE id=?', dependency.assignment);
            const data = object(assignment.data), raw = data.result, actor = data.source;
            const waitingActor = object(dependency.data).source;
            const work = store.one('SELECT * FROM works WHERE id=?', assignment.work);
            const coordinator = actor?.workId ? store.one('SELECT * FROM works WHERE id=?', actor.workId) : null;
            if (!work || !coordinator || ['CANCELLED', 'UNKNOWN', 'INTERRUPTED'].includes(work.state) ||
                !raw || typeof raw !== 'object' || Array.isArray(raw) || raw.runId || raw.workId !== work.id ||
                dependency.target !== assignment.target || assignment.source_conversation !== conversationId ||
                actor?.conversationId !== conversationId || !sameNativeIdentity(waitingActor, actor)) continue;
            const wd = object(work.data, 1048576), cd = object(coordinator.data, 1048576);
            if (cd.conversation !== conversationId || !cd.delegation?.rootWorkId ||
                !cd.delegation.projectIds?.includes(work.project) ||
                !store.one("SELECT id FROM works WHERE id=? AND state NOT IN ('CANCELLED','UNKNOWN')", cd.delegation.rootWorkId) ||
                !resourcesSettled(store, work)) continue;
            if (data.operation === 'change') {
                if (raw.reviewReady !== true || raw.phase !== 'REVIEW_READY' || raw.assignmentHold || raw.epoch !== work.epoch ||
                    wd.kind !== 'governed-change' || !inspectAssignedWorkObligations(store, work.id).includes(assignment.id)) continue;
                const instruction = store.one('SELECT origin FROM sources WHERE id=?', data.instructionsSource);
                const original = store.one('SELECT origin FROM sources WHERE id=?', work.source);
                if (!instruction || !original || !sameNativeIdentity(object(instruction.origin).actor, actor) ||
                    !sameNativeIdentity(object(original.origin).actor, actor)) continue;
            }
            else {
                const kinds = effectAssignmentProfiles[data.operation];
                const op = kinds && store.one('SELECT * FROM effect_operations WHERE id=?', data.effectOperationId ?? null);
                if (!op || op.work !== work.id || raw.operationId !== op.id) continue;
                const metadata = object(op.data, 1048576);
                const handoff = data.operation === 'effect-merge' && Object.hasOwn(metadata, 'handoffMode');
                if (handoff ? !(op.phase === 'CONFIRMED' ? readConfirmedOwnerHandoff(store, op.id, metadata) :
                    op.phase === 'RESERVED' && readPendingOwnerHandoff(store, op.id, metadata)) ||
                    !matchesPublishedOwnerHandoff(store, op.id, metadata, raw) :
                    op.phase !== 'CONFIRMED' || raw.phase !== 'CONFIRMED') continue;
                const grant = store.one('SELECT root FROM effect_delegations WHERE id=?', op.grant_id);
                if (!kinds.includes(metadata.kind ?? 'local-git') || metadata.assignmentId !== assignment.id ||
                    metadata.conversationId !== assignment.target || !sameNativeIdentity(metadata.origin?.identity, actor) ||
                    !grant || grant.root !== data.delegationRoot || data.reviewedWorkId !== undefined && data.reviewedWorkId !== work.id) continue;
                if (data.reviewedAssignmentId !== undefined) {
                    const reviewed = store.one('SELECT work FROM conversation_assignments WHERE id=?', data.reviewedAssignmentId);
                    if (!reviewed || reviewed.work !== work.id || metadata.reviewedAssignmentId !== data.reviewedAssignmentId) continue;
                }
            }
            const expectedId = 'result-' + jsonSha256([assignment.target, ['structured', assignment.id, raw]]);
            if (data.resultId !== undefined && data.resultId !== expectedId) continue;
            const publication = inspectConversationResult(store, expectedId);
            if (publication.assignmentId !== assignment.id || publication.conversationId !== assignment.target ||
                publication.workId !== work.id || publication.projectId !== work.project ||
                publication.publicationHash !== jsonSha256(raw) || jsonSha256(publication.result) !== jsonSha256(raw) ||
                !Array.isArray(publication.audience) || !publication.audience.some((recipient: any) =>
                    recipient.conversationId === conversationId && recipient.rootWorkId === cd.delegation.rootWorkId &&
                    recipient.projectId === work.project)) continue;
            proven.push(dependency.id);
        }
        catch {
            // Malformed, absent, oversized or conflicting evidence retains its hold.
        }
    }
    for (const id of proven)
        store.run("UPDATE conversation_dependencies SET state='RESOLVED' WHERE id=? AND waiting=? AND state='PENDING'", id, conversationId);
}


/** Called only after normal startup run, role, capacity and conversation recovery.
 * Preserve historical publication/error and all work/dependency/evidence rows. */
export function reconcileInterruptedGovernedAssignments(store: Store): string[] {
    const coordinators = new Set<string>();
    // No launcher survives restart. A policy correction can also have been
    // consumed before the first new producer. Preserve its actual delivery.
    for (const row of store.all(`SELECT id,work,state,source_conversation FROM conversation_assignments
        WHERE state IN ('QUEUED','RUNNING') AND work IS NOT NULL AND CASE WHEN json_valid(data) THEN
            (state='QUEUED' AND json_type(data,'$.reentries[#-1].interruptedRunId')='text') OR json_type(data,'$.reentries[#-1].protectionCorrection')='text'
            END ORDER BY rowid LIMIT 1024`)) {
        const stopped = store.tx(() => {
            if (protectionCorrection(store, row.id, row.work, row.state))
                store.run(`UPDATE conversation_assignments SET state='UNAVAILABLE',
                    data=json_set(data,'$.launchResultUnavailable',json('true')) WHERE id=? AND state=?`, row.id, row.state);
            else if (row.state === 'QUEUED' && interruptedRoleBeforeInput(store, row.id, row.work, 'QUEUED'))
                store.run("UPDATE conversation_assignments SET state='UNAVAILABLE' WHERE id=? AND state='QUEUED'", row.id);
            else return false;
            return true;
        });
        if (stopped) coordinators.add(row.source_conversation);
    }
    for (const row of store.all("SELECT id FROM conversation_assignments WHERE state='RUNNING' ORDER BY rowid LIMIT 1025").slice(0, 1024)) {
        try {
            const coordinator = store.tx(() => {
                const initial = reconcileInitialAssignment(store, row.id);
                if (initial) return initial;
                const stopped = interruptedGovernedAssignment(store, row.id, 'RUNNING');
                const recoveredInterruption = interruptedAssignmentMarker(stopped);
                const next = JSON.stringify({ ...stopped.data, launchResultUnavailable: true, recoveredInterruption });
                if (Buffer.byteLength(next) > 65536) return;
                store.run("UPDATE conversation_assignments SET state='UNAVAILABLE',data=? WHERE id=? AND state='RUNNING'", next, row.id);
                return stopped.assignment.source_conversation;
            });
            if (coordinator) coordinators.add(coordinator);
        } catch { /* Unproven, active, unknown or superseded producers keep their hold. */ }
    }
    return [...coordinators];
}
