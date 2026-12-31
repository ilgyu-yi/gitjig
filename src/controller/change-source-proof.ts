import type { Store } from './store.js';
import type { recordedFamilySource } from './context-origin.js';
import { ownerRootActivation } from './owner-activation.js';
import { isDirectChangeOwner, submittedOwnerSource } from './owner-change-feedback.js';
import { confirmedProtectionChange } from './protection.js';
import { originalChangeSourceRun } from './run-census.js';
import { boundedSqlString } from './sql-bounds.js';
import { isOwnerRecoveryReason } from '../shared/delegation.js';
import { jsonSha256 } from '../shared/digest.js';
import { isUuid } from '../shared/values.js';
import { parseUniqueJson } from '../workflow/json.js';

type FamilySource = ReturnType<typeof recordedFamilySource>;

function ownerSource(s: Store, id: string) {
    const row = s.one(`SELECT id,conversation,${boundedSqlString('origin', 65536)} AS origin,${boundedSqlString('raw', 131072)} AS raw
        FROM sources WHERE id=?`, id);
    if (!row?.origin || !row.raw?.trim())
        throw Error('Original owner source unavailable');
    const actor = parseUniqueJson(row.origin) as any;
    if (actor?.uid !== process.getuid?.())
        throw Error('Original owner differs');
    return { ...row, actor };
}

/** Later turns may have another initial input. The first native producer
 * must still identify the consumed input that admitted this ordinary work. */
export function consumedChangeSource(s: Store, work: any, cid: string) {
    const source = ownerSource(s, work.source);
    const inputs = s.all(`SELECT id AS input_id,conversation,source,state,work,${boundedSqlString('text', 131072)} AS text
        FROM conversation_inputs WHERE conversation=? AND source=? LIMIT 2`, cid, work.source);
    const original = inputs[0], submitted = original?.text && submittedOwnerSource(s, work.project, original);
    const first = s.one(`SELECT id,json_extract(data,'$.kind') AS kind,json_extract(data,'$.conversation') AS conversation,
        (SELECT count(*)=1 AND min(type)='text' AND min(value)=? FROM json_each(data) WHERE key='initialInputId') AS exactInput,
        (SELECT count(*)=1 AND min(type)='text' AND min(value)=? FROM json_each(data) WHERE key='raw') AS exactText
        FROM runs WHERE work=? AND json_extract(data,'$.attainedNative')=1 ORDER BY rowid LIMIT 1`,
        original?.input_id ?? null, original?.text ?? null, work.id);
    if (inputs.length !== 1 || original.work !== work.id || original.state !== 'CONSUMED' || !submitted ||
        original.text !== JSON.parse(work.data).raw || !isUuid(source.actor.event) ||
        first?.kind !== 'ordinary-conversation' || first.conversation !== cid || !first.exactInput || !first.exactText)
        throw Error('The original consumed owner input must match its first native run');
    return { raw: source.raw as string, digest: jsonSha256([submitted.row, first]) };
}

/** Bind the original direct owner edge. A later explicit change resume advances
 * the target epoch and consumes the reset, neither of which rewrites its source. */
export function changeSourceIdentity(s: Store, work: any, { edge, prior, family, event }: FamilySource, runId: string) {
    const cid = family.rootConversationId, project = work.project, data = JSON.parse(work.data), root = JSON.parse(prior.data);
    const source = consumedChangeSource(s, prior, cid), request = ownerSource(s, work.source);
    const ceiling = root.delegation, delegation = data.delegation;
    if (!project || prior.project !== project || edge.effects !== 'original-lineage' || edge.sourceEpoch < 1 ||
        [family.budgetAnchorWorkId, family.budgetLineage, family.delegationRootWorkId, work.lineage, prior.lineage,
        ceiling?.rootWorkId, delegation?.rootWorkId].some(value => value !== prior.id) ||
        !Number.isSafeInteger(ceiling.maxAssignments) || !Number.isSafeInteger(delegation.maxAssignments) ||
        delegation.maxAssignments < 0 || delegation.maxAssignments > ceiling.maxAssignments ||
        !Array.isArray(ceiling.projectIds) || !Array.isArray(delegation.projectIds) ||
        delegation.projectIds.some((id: string) => !ceiling.projectIds.includes(id)) ||
        root.kind !== 'ordinary-conversation' || prior.predecessor || root.assignmentId != null || root.conversation !== cid ||
        ['invocation', 'contextOrigin', 'contextContinuation'].some(key => Object.hasOwn(root, key)) ||
        ownerRootActivation(root)?.state !== 'COMPLETE' ||
        data.raw !== request.raw || data.kind !== 'governed-change' || data.assignmentId != null ||
        !isDirectChangeOwner(s, work.id, cid, project))
        throw Error('Select the direct owner change and its independent ordinary predecessor in the same project');

    const run = originalChangeSourceRun(s, prior.id, runId);
    const detail = run?.data && parseUniqueJson(run.data) as any;
    const policy = detail && confirmedProtectionChange(s, project, detail.projectProtection);
    if (!policy || detail.kind !== 'ordinary-conversation' || detail.conversation !== cid || !detail.attainedNative ||
        prior.state !== 'INTERRUPTED' || run.epoch !== edge.sourceEpoch || run.generation !== prior.generation ||
        !Number.isSafeInteger(prior.epoch) || prior.epoch - run.epoch !== policy.current - policy.previous)
        throw Error('Only recorded project protection changes may advance the original predecessor epoch');
    const identity = jsonSha256([cid, project, family, edge, event, prior, source, run, work.id, request, delegation, policy]);
    return { identity, policy, request: request.raw as string, original: source.raw as string };
}

/** Each policy change needs its own decision. Earlier decisions are historical,
 * never a substitute for an owner review of the currently protected source. */
export function recordedChangeSource(s: Store, work: any) {
    const data = JSON.parse(work.data), pointer = data.changeSourceRecovery;
    const latest = s.one(`SELECT id FROM sources WHERE conversation=? AND json_valid(origin)
        AND json_extract(origin,'$.kind')='owner-change-source-recovery' AND json_extract(origin,'$.workId')=?
        ORDER BY rowid DESC LIMIT 1`, data.conversation, work.id);
    if (!latest && !Object.hasOwn(data, 'changeSourceRecovery')) return;
    if (!latest || pointer?.sourceId !== latest.id)
        throw Error('Original change source recovery pointer unavailable');
    const source = ownerSource(s, latest.id), event = parseUniqueJson(source.raw) as any;
    if (pointer.digest !== jsonSha256([source.id, source.origin, source.raw]) || event?.version !== 1 ||
        event.workId !== work.id || event.conversationId !== data.conversation || !isOwnerRecoveryReason(event.reason) ||
        !Number.isSafeInteger(event.epoch) || event.epoch < 1 || event.epoch > work.epoch ||
        !Number.isSafeInteger(event.sourceEpoch) || event.sourceEpoch < 1 ||
        typeof event.runId !== 'string' || !event.runId)
        throw Error('Original change source recovery evidence changed');
    return { pointer, event };
}

export function changeSourceProof(s: Store, work: any, saved: FamilySource) {
    const recorded = recordedChangeSource(s, work);
    const event = recorded?.event;
    if (!recorded || event.sourceEpoch !== saved.prior.epoch ||
        event.identity !== changeSourceIdentity(s, work, saved, event.runId).identity)
        throw Error('Original change source protection changed. Review this change in /work ' + work.id);
    return recorded.pointer;
}
