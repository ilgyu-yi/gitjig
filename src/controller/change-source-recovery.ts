import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isOwnerRecoveryReason } from '../shared/delegation.js';
import { sameJson } from '../shared/values.js';
import { privateFile } from './ownership.js';
import { nativeCheckpoint, nativeHistoryIdentity, readNativeCheckpointEntries } from './history.js';
import { currentNativeHeader } from './native-seed.js';
import { ownerChangeRoute, ownerScopeEvent } from './context-coordination.js';
import { originalWork, protectionReset } from './change-source-scope.js';
import type { Store } from './store.js';
import { changeSourceIdentity, changeSourceProof, consumedChangeSource, recordedChangeSource } from './change-source-proof.js';
import { recordedFamilySource, validatedContextOrigin } from './context-origin.js';
import { workAllowance, workFamilyUnsettled } from './work-recovery.js';
import { ordinaryRunCensus, unsettledLineageRun } from './run-census.js';
import { conversationModelChoice } from './model-choice.js';
import { projectProtection } from './protection.js';
import { pendingChangeFeedback, prepareInputQueue } from './input-queue.js';
import { boundedSqlString } from './sql-bounds.js';
import { jsonSha256 } from '../shared/digest.js';


function originalHistory(s: Store, work: any, history: string, sessionId: string) {
    const records = ordinaryRunCensus(s, work.id), native = records.latestNative;
    if (!records.valid || !native || native.nativeSessionId !== sessionId || native.historyRef !== history)
        throw Error('The original native history and its recorded session must correspond');
    return {
        workId: work.id as string, runId: native.id, checkpoint: native.checkpoint, runs: records.count,
        digest: records.digest
    };
}

/** Do not require delivery through the stale reply. Restoring the source must
 * leave each unstarted correction and its independent assessment intact. */
function pendingCorrections(s: Store, conversation: any, view: any, workId: string) {
    const queue = prepareInputQueue(s, conversation.id);
    const cursor = { conversationId: conversation.id, generation: conversation.generation, projectId: conversation.project, workId: view.work };
    const state = JSON.parse(view.data);
    return queue.pending.map(input => {
        const directions = queue.directionsFor(input.id), direction = directions[0];
        const submitted = directions.length === 1 && pendingChangeFeedback(s, input, direction, cursor, state, workId);
        if (!submitted || s.one("SELECT 1 FROM runs WHERE json_extract(data,'$.initialInputId')=? LIMIT 1", input.id))
            throw Error('Only unstarted owner feedback on the original work can remain queued during source recovery');
        return { inputId: input.id as string, digest: jsonSha256([input, direction, submitted]) };
    });
}

/** A navigation hint only. A damaged or obsolete decision must never make the
 * ordinary resume command look like a way to repair a predecessor. */
export function needsChangeSourceReview(s: Store, id: string) {
    const work = s.one(`SELECT w.* FROM works w JOIN works p ON p.id=w.predecessor JOIN change_state c ON c.work=w.id
        WHERE w.id=? AND w.project=p.project AND w.lineage=p.id AND w.state='INTERRUPTED'
        AND json_extract(w.data,'$.contextContinuation.kind')='family-source'
        AND json_extract(w.data,'$.contextContinuation.sourceEpoch')<p.epoch
        AND json_extract(c.data,'$.protectionChange.source') IS NOT NULL`, id);
    if (!work) return false;
    try { changeSourceProof(s, work, recordedFamilySource(s, work)); return false; }
    catch { return true; }
}

function capture(s: Store, id: string, busy: (id: string) => boolean) {
    const work = originalWork(s, id), saved = recordedFamilySource(s, work), source = saved.prior;
    const cid = saved.family.rootConversationId, project = work.project;
    const conversation = s.one('SELECT * FROM conversations WHERE id=?', cid);
    const view = s.one(`SELECT work,resource,archived,direction,native_id,${boundedSqlString('data', 65536)} AS data
        FROM conversation_state WHERE conversation=?`, cid);
    const state = view?.data && JSON.parse(view.data);
    if (!conversation || conversation.project !== project || !conversation.history || !view?.native_id ||
        !state || !view.work || view.resource !== 'IDLE' || view.archived || state.lifecycle?.deleted ||
        state.dialogs?.length || state.continuationAuthorized || state.waitHandles?.length ||
        Object.hasOwn(state, 'role') || Object.hasOwn(state, 'nativeInputRecovery') || validatedContextOrigin(s, cid) ||
        s.one("SELECT 1 FROM goals WHERE conversation=? AND state NOT IN ('COMPLETED','CANCELLED') LIMIT 1", cid) ||
        s.one("SELECT 1 FROM conversation_assignments WHERE source_conversation=? OR target=? LIMIT 1", cid, cid))
        throw Error('Restore and settle the original owner conversation, assignments and goals first');

    const change = protectionReset(s, work);
    const policy = projectProtection(s, project);
    const previous = recordedChangeSource(s, work);
    if (previous && previous.event.sourceEpoch >= source.epoch)
        throw Error('The original source already has a recovery decision at this epoch');

    const family = s.all('SELECT id,source,state,epoch,generation FROM works WHERE lineage=? ORDER BY rowid LIMIT 129', source.id);
    if (family.length > 128 || workFamilyUnsettled(s, source.id, busy) || unsettledLineageRun(s, source.id))
        throw Error('The original family, producers, cleanup or reservations are unsettled or exceed the recovery profile');
    const allowance = workAllowance(s, id);
    const root = originalHistory(s, source, conversation.history, view.native_id);
    const authority = changeSourceIdentity(s, work, saved, root.runId), histories = [root];
    const reply = view.work !== id ? originalWork(s, view.work, project) : null;
    if (reply) {
        const edge = recordedFamilySource(s, reply).edge, data = JSON.parse(reply.data);
        const latest = originalHistory(s, reply, conversation.history, view.native_id);
        latest.digest = jsonSha256([latest.digest, consumedChangeSource(s, reply, cid).digest]);
        const transition = data.scopeTransition;
        if (reply.project !== project && (!ownerScopeEvent(s, cid, transition) || transition.priorWorkId !== id ||
            transition.projectId !== reply.project || !ownerScopeEvent(s, cid, state.scopeTransition) ||
            state.scopeTransition.priorWorkId !== reply.id || state.scopeTransition.projectId !== project ||
            state.scopeTransition.toGeneration !== conversation.generation || state.scopeTransition.fromGeneration <= transition.toGeneration))
            throw Error('The original project selection and return must match this historical reply');
        if (edge.sourceWorkId !== id || edge.sourceEpoch < 1 || edge.sourceEpoch >= work.epoch ||
            reply.lineage !== source.id || data.kind !== 'ordinary-conversation' || data.conversation !== cid ||
            data.assignmentId != null || latest.checkpoint.bytes <= root.checkpoint.bytes)
            throw Error('Only the same owner’s direct ordinary reply can follow the interrupted change');
        histories.push(latest);
    }
    const pending = pendingCorrections(s, conversation, view, id);
    const choice = conversationModelChoice(s, cid), projectRoot = s.one('SELECT root,profile FROM projects WHERE id=?', project);
    const review = {
        workId: id, epoch: work.epoch, project, conversationId: cid, request: authority.request,
        sourceWorkId: source.id, sourceEpoch: source.epoch, original: authority.original,
        policy, replyWorkId: reply?.id ?? null, replyProject: reply?.project ?? null, pendingInputIds: pending.map(input => input.inputId),
        producers: histories.map(({ workId, runId, runs }) => ({ workId, runId, runs })),
        execution: allowance.execution, resolution: allowance.resolution
    };
    const fingerprint = jsonSha256([review, work, authority.identity, change, reply, conversation, view, family, choice, projectRoot, pending, histories, allowance]);
    return { review, fingerprint, histories, history: conversation.history as string, identity: authority.identity, previous: previous?.pointer ?? null };
}

export function changeSourceRecovery(s: Store, id: string, busy: (id: string) => boolean) {
    try {
        const captured = capture(s, id, busy);
        return { eligible: true as const, review: captured.review, fingerprint: captured.fingerprint, captured };
    } catch (error) {
        const review = { workId: id, hold: error instanceof Error ? error.message : 'Change source unavailable' };
        return { eligible: false as const, review, fingerprint: jsonSha256(review) };
    }
}

type Decision = { workId: string; expectedContext: string; reason: string; signal?: AbortSignal };

export async function recoverChangeSource(s: Store, stateRoot: string, decision: Decision,
    inspect: () => ReturnType<typeof changeSourceRecovery>, validate: () => void) {
    if (!isOwnerRecoveryReason(decision.reason)) throw Error('Enter an owner reason of 1 to 4,096 bytes');
    const current = () => {
        decision.signal?.throwIfAborted();
        validate();
        decision.signal?.throwIfAborted();
        const context = inspect();
        if (!context.eligible || context.fingerprint !== decision.expectedContext)
            throw Error('Original change source is held or changed. Reopen /work');
        return context.captured;
    };
    const { review, histories, history, identity, previous } = current();
    const root = histories[0]!, latest = histories.at(-1)!.checkpoint;
    const directory = path.join(stateRoot, 'sessions');
    if (path.dirname(history) !== directory || !path.basename(history).endsWith('_' + latest.sessionId + '.jsonl'))
        throw Error('Original session outside the retained history directory');
    const info = await fs.lstat(directory);
    current();
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || await fs.realpath(directory) !== directory)
        throw Error('Original session directory unavailable');
    current();
    const witness = nativeHistoryIdentity(history);
    const check = () => {
        current();
        if (!witness || nativeHistoryIdentity(history) !== witness)
            throw Error('Original owner history changed during recovery');
    };
    await privateFile(history);
    check();
    await currentNativeHeader(history, latest.sessionId);
    check();
    // Both producers append to one Pi session. Check the earlier prefix
    // separately and refuse extra unaccounted bytes after the latest turn.
    if (histories.length > 1) readNativeCheckpointEntries(history, root.checkpoint);
    const verified = await nativeCheckpoint(history, latest);
    check();
    if (!sameJson(verified, latest)) throw Error('The latest native history has unaccounted entries');
    return s.tx(() => {
        check();
        const sourceId = randomUUID(), { workId, conversationId, epoch, sourceEpoch } = review;
        const origin = JSON.stringify({ kind: 'owner-change-source-recovery', uid: process.getuid?.(), workId });
        const raw = JSON.stringify({
            version: 1, workId, conversationId, epoch, sourceEpoch, runId: root.runId, identity, histories, previous,
            review: decision.expectedContext, reason: decision.reason
        });
        const digest = jsonSha256([sourceId, origin, raw]);
        s.run('INSERT INTO sources VALUES(?,?,?,?)', sourceId, conversationId, origin, raw);
        s.run("UPDATE works SET data=json_set(data,'$.changeSourceRecovery',json(?)) WHERE id=?",
            JSON.stringify({ sourceId, digest }), workId);
        const route = ownerChangeRoute(s, conversationId, review.project);
        if (route.workId !== workId || route.snapshot.view.work !== (review.replyWorkId ?? workId) ||
            recordedChangeSource(s, originalWork(s, workId))?.pointer.sourceId !== sourceId || nativeHistoryIdentity(history) !== witness)
            throw Error('The original change route could not be restored');
        return { workId, sourceId, conversationId, epoch, pending: review.pendingInputIds.length };
    });
}
