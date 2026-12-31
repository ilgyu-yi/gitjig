import { sameNativeIdentity } from './native-identity.js';
import { isDeepStrictEqual } from 'node:util';
import { hash } from './change-files.js';
import { parseFileReferences } from './input-context.js';
import { readMergeWaitDiagnostic } from './merge-wait.js';
import { readPublicationWaitDiagnostic } from './publication-wait.js';
import { explicitWaitResultPrefix, readWaitAttempts, readWaitInput } from './wait-input.js';
import type { Store } from './store.js';
import { acceptedWaitDirection } from './wait-direction.js';
import { originalWaitRun } from './run-census.js';
import { boundedSqlText } from './sql-bounds.js';
import { sha256 } from '../shared/digest.js';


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

function waitRecoveryCurrent(store: Store, workId: string, currentRunId: string, recovery: { runId: string; epoch: number; generation: number },
    reserving: boolean) {
    const work = store.one('SELECT epoch,generation FROM works WHERE id=?', workId);
    return currentRunId === recovery.runId && work?.epoch === recovery.epoch && work.generation === recovery.generation + Number(reserving);
}
/** Exact undispatched successor, for the existing retained-input recovery action. */
export function queuedWaitContinuation(store: Store, conversationId: string, inputId: string, reservingRunId?: string) {
    try {
        const owner = store.one(`SELECT c.generation,s.direction,s.resource,s.archived,s.work,s.data
            FROM conversations c JOIN conversation_state s ON s.conversation=c.id WHERE c.id=?`, conversationId);
        const state = object(owner?.data), receipt = state.explicitContinuation, actor = receipt?.sourceIdentity;
        if (owner.resource !== 'IDLE' || owner.archived || state.lifecycle?.deleted || state.continuationAuthorized !== false ||
            receipt?.inputId !== inputId || receipt.directionRevision !== owner.direction ||
            !identity(actor) || actor.conversationId !== conversationId || actor.workId !== owner.work || receipt.runId !== actor.runId ||
            receipt.acceptedWaitDirection !== undefined && receipt.directionRevision !== (acceptedWaitDirection(store, actor, receipt) ?? -2) + 1 ||
            !ids(receipt.waitHandles) || !ids(receipt.resultIds) || receipt.waitHandles.length !== receipt.resultIds.length) return;
        const waiting = originalWaitRun(store, receipt.runId);
        const prior = object(waiting?.data);
        if (waiting.work !== owner.work || waiting.phase !== 'SETTLED' || prior.kind !== 'ordinary-conversation' ||
            prior.conversation !== conversationId || prior.outcome !== 'waiting' || prior.initialInputId !== actor.initialInputId) return;
        const input = readWaitInput(store, actor, inputId);
        if (!input || input.state !== 'QUEUED' || input.mode !== 'idle' || input.generation !== owner.generation || input.source !== receipt.sourceId ||
            store.one("SELECT id FROM conversation_inputs WHERE conversation=? AND id<>? AND state IN ('QUEUED','INITIAL_RESERVED','NATIVE_PENDING','RECONCILIATION_REQUIRED') LIMIT 1",
                conversationId, inputId))
            return;
        const history = readWaitAttempts(store, owner.work, conversationId, input, receipt, reservingRunId);
        if (!history) return;
        const { attempts, recoveredOwner } = history;
        if (recoveredOwner && !waitRecoveryCurrent(store, owner.work, state.runId, recoveredOwner, reservingRunId !== undefined)) return;
        const direction = store.one(`SELECT source,data FROM conversation_directions WHERE conversation=? AND revision=?`, conversationId, owner.direction);
        if (direction?.source !== input.source || object(direction.data).inputId !== inputId) return;
        if (input.entries.length !== receipt.resultIds.length) return;
        const results = [], mergeDiagnostics: string[] = [];
        let refusedSummary = false;
        for (const [index, entry] of input.entries.entries()) {
            if (entry?.assignmentId !== receipt.waitHandles[index] || entry.resultId !== receipt.resultIds[index] ||
                !['COMPLETE', 'UNAVAILABLE'].includes(entry.outcome)) return;
            const row = store.one(`SELECT conversation,work,${boundedSqlText('data', 131072)} AS data FROM conversation_results WHERE id=?`, entry.resultId);
            if (row?.conversation !== entry.conversationId || row.work !== entry.workId) return;
            const { result, assignmentId } = object(row.data);
            if (assignmentId !== entry.assignmentId) return;
            if (result?.purpose === 'reviewed-summary') {
                if (entry.outcome === 'UNAVAILABLE' && result.phase === 'REFUSED') refusedSummary = true;
                else if (entry.outcome !== 'COMPLETE' || result.phase !== 'CONFIRMED') return;
            }
            if (result?.sourceAdvanceRequired) {
                if (entry.outcome !== 'UNAVAILABLE' || !readMergeWaitDiagnostic(store, actor, entry.assignmentId, entry.resultId, true, recoveredOwner)) return;
                mergeDiagnostics.push(entry.assignmentId);
            }
            results.push(row);
        }
        if (!isDeepStrictEqual(mergeDiagnostics, receipt.mergeDiagnosticAssignments ?? [])) return;
        const publicationDiagnostic = refusedSummary ? publicationDiagnosticCurrent(store, receipt) : undefined;
        if (refusedSummary !== Object.hasOwn(receipt, 'publicationDiagnosticDigest') || refusedSummary && !publicationDiagnostic) return;
        return {
            digest: hash([owner, waiting, input, direction, results, attempts]), hasMergeDiagnostics: mergeDiagnostics.length > 0,
            recoveredOwner, publicationDiagnostic: publicationDiagnostic || undefined
        };
    } catch { return undefined; }
}

/** Retire an undispatched diagnostic superseded by a newer direct owner input. */
function supersededMergeDiagnostic(store: Store, conversationId: string, workId: string, inputId: string, runId: string) {
    try {
        const owner = store.one(`SELECT s.direction,s.data,c.generation FROM conversation_state s JOIN conversations c ON c.id=s.conversation
            WHERE s.conversation=? AND s.work=? AND s.resource='IDLE' AND NOT s.archived`, conversationId, workId);
        const state = object(owner?.data), receipt = state.explicitContinuation, actor = receipt?.sourceIdentity;
        if (state.lifecycle?.deleted || receipt?.inputId !== inputId || receipt.newRunId !== runId || !identity(actor) || actor.workId !== workId ||
            actor.conversationId !== conversationId || receipt.runId !== actor.runId ||
            receipt.directionRevision !== (acceptedWaitDirection(store, actor, receipt) ?? -2) + 1 ||
            owner.direction <= receipt.directionRevision || !ids(receipt.mergeDiagnosticAssignments)) return;
        const input = readWaitInput(store, actor, inputId);
        if (!input || input.state !== 'QUEUED' || input.source !== receipt.sourceId || input.generation !== owner.generation) return;
        const recovered = readWaitAttempts(store, workId, conversationId, input, receipt)?.recoveredOwner;
        if (!recovered || !waitRecoveryCurrent(store, workId, state.runId, recovered, false)) return;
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
        return recovered;
    } catch { return; }
}

/** Preserve the original work epoch for an exact retained diagnostic after startup joins its interrupted run. */
export function recoverInterruptedMergeDiagnostic(store: Store, conversationId: string, workId: string, inputId: string, runId: string) {
    const delivered = queuedWaitContinuation(store, conversationId, inputId);
    const recovered = delivered?.hasMergeDiagnostics ? delivered.recoveredOwner :
        supersededMergeDiagnostic(store, conversationId, workId, inputId, runId);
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

export function assertWaitDiagnosticAdmission(store: Store, conversationId: string, inputId: string, runId: string) {
    const state = store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId);
    const receipt = state && object(state.data).explicitContinuation;
    if (receipt?.inputId !== inputId) return;
    if (Object.hasOwn(receipt, 'publicationDiagnosticDigest')) {
        if (!queuedWaitContinuation(store, conversationId, inputId, runId))
            throw Error('Original publication diagnostic changed before reservation');
        return hash(receipt);
    }
    if (!Object.hasOwn(receipt, 'mergeDiagnosticAssignments')) return;
    if (!queuedWaitContinuation(store, conversationId, inputId, runId)?.hasMergeDiagnostics)
        throw Error('Original PR source diagnostic scope changed before reservation');
    return hash(receipt);
}

function mergeDiagnosticProofs(store: Store, receipt: any) {
    const { mergeDiagnosticAssignments, waitHandles, resultIds, sourceIdentity } = receipt;
    if (!ids(mergeDiagnosticAssignments) || !ids(waitHandles) || !ids(resultIds) || waitHandles.length !== resultIds.length) return;
    const proofs = mergeDiagnosticAssignments.map(assignmentId => {
        const resultId = resultIds[waitHandles.indexOf(assignmentId)];
        return resultId ? readMergeWaitDiagnostic(store, sourceIdentity, assignmentId, resultId, true) : undefined;
    });
    if (proofs.every(proof => proof !== undefined)) return proofs;
}

/** The resource setup awaits can outlast the original diagnostic's authority. */
export function assertWaitDiagnosticDispatch(store: Store, conversationId: string, originalReceipt?: string) {
    if (!originalReceipt) return;
    const state = store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId);
    const receipt = state && object(state.data).explicitContinuation;
    if (receipt && Object.hasOwn(receipt, 'publicationDiagnosticDigest')) {
        if (hash(receipt) !== originalReceipt || !publicationDiagnosticCurrent(store, receipt))
            throw Error('Original publication diagnostic changed before dispatch');
        return;
    }
    if (!receipt || hash(receipt) !== originalReceipt || !mergeDiagnosticProofs(store, receipt))
        throw Error('Original PR source diagnostic scope changed before dispatch');
}

/** Called inside the transaction cancelling the exact linked work or assignment. */
export function withdrawUndispatchedWaitDiagnostic(store: Store, conversationId: string, assignmentId: string) {
    const state = store.one(`SELECT resource,CASE WHEN json_valid(data) THEN json_extract(data,'$.runId') END AS activeRun,
        CASE WHEN length(CAST(data AS BLOB))<=131072 AND json_valid(data) THEN
        CASE WHEN json_type(data,'$.explicitContinuation')='object' THEN json_extract(data,'$.explicitContinuation') END END AS receipt
        FROM conversation_state WHERE conversation=?`, conversationId);
    if (typeof state?.receipt !== 'string') return;
    const receipt = object(state.receipt);
    const publication = receipt?.publicationDiagnosticDigest && receipt.waitHandles?.[0] === assignmentId;
    if (!publication && (!ids(receipt?.mergeDiagnosticAssignments) || !receipt.mergeDiagnosticAssignments.includes(assignmentId))) return;
    const key = publication ? '$.cancelledPublicationDependency' : '$.cancelledMergeDependency';
    const queued = state.resource === 'IDLE' ? queuedWaitContinuation(store, conversationId, receipt.inputId) : undefined;
    if (publication ? queued?.publicationDiagnostic : queued?.hasMergeDiagnostics) {
        store.run(`UPDATE conversation_inputs SET state='CANCELLED',data=json_set(data,?,?)
            WHERE id=? AND conversation=? AND state='QUEUED'`, key, assignmentId, receipt.inputId, conversationId);
    } else if (typeof receipt.newRunId === 'string' && state.activeRun === receipt.newRunId &&
        (publication ? publicationDiagnosticCurrent(store, receipt) : mergeDiagnosticProofs(store, receipt))) {
        const input = store.one(`UPDATE conversation_inputs SET state='CANCELLED',data=json_set(data,?,?)
            WHERE id=? AND conversation=? AND source=? AND state='INITIAL_RESERVED' AND EXISTS (SELECT 1 FROM runs r
            WHERE r.id=? AND r.work=conversation_inputs.work AND CASE WHEN json_valid(r.data) THEN
                json_extract(r.data,'$.initialInputId')=conversation_inputs.id AND json_type(r.data,'$.nativePromptAttempted') IS NULL END)
            RETURNING work`,
            key, assignmentId, receipt.inputId, conversationId, receipt.sourceId, receipt.newRunId);
        return input?.work as string | undefined;
    }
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
