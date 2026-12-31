import type { Store } from './store.js';
import { sealPublicationPayload } from '../platform/github-publication.js';
import { matchesRetainedPayload, reviewedSummary } from './publication-payload.js';
import type { NativeIdentity } from './interaction-types.js';
import { sameNativeIdentity } from './native-identity.js';
import { currentAssignmentResultId } from './assignment-result-attempt.js';
import { inspectEffectAssignmentObligations } from './effect-assignment-provenance.js';
import { inspectAssignmentResultMetadata, inspectConversationResult } from './conversation-results.js';
import { coordinationBytes } from './coordination-limits.js';
import { hash } from './change-files.js';
import { runCensus, standardRunCleanup } from './run-census.js';
import { boundedSqlText } from './sql-bounds.js';
import { parseUniqueJson } from '../workflow/json.js';

function record(raw: string, limit = 1048576): Record<string, any> {
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > limit) throw Error('Publication diagnostic metadata unavailable');
    const data = parseUniqueJson(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid publication diagnostic metadata');
    return data as Record<string, any>;
}

function waitingCoordinator(s: Store, actor: NativeIdentity, owner: any, reservedInputId?: string) {
    if (owner.generation !== actor.generation + Number(reservedInputId !== undefined)) return;
    const waiting = s.one('SELECT * FROM runs WHERE id=? AND work=?', actor.runId, actor.workId);
    if (!waiting || waiting.epoch !== owner.epoch || waiting.generation !== actor.generation ||
        waiting.reservation !== 'consumed' || waiting.phase !== 'SETTLED' || actor.launchId !== null) return;
    const data = record(waiting.data);
    if (data.conversation !== actor.conversationId || data.initialInputId !== actor.initialInputId ||
        data.kind !== 'ordinary-conversation' || data.outcome !== 'waiting' || !standardRunCleanup(data) ||
        !data.modelIdentity || s.one('SELECT 1 FROM goal_attempts WHERE run=?', actor.runId)) return;
    const initial = s.one('SELECT * FROM conversation_inputs WHERE id=?', actor.initialInputId);
    if (initial?.work !== owner.id || initial.conversation !== actor.conversationId || initial.generation !== actor.generation ||
        initial.state !== 'CONSUMED' || initial.text !== data.raw) return;
    const root = s.one('SELECT * FROM sources WHERE id=?', owner.source);
    const directions = s.all(`SELECT d.*,i.id AS input,i.text,p.raw,p.origin FROM conversation_directions d
        JOIN conversation_inputs i ON i.id=json_extract(d.data,'$.inputId') AND i.conversation=d.conversation AND i.source=d.source
        JOIN sources p ON p.id=d.source AND p.conversation=d.conversation
        WHERE d.conversation=? AND d.revision<=? ORDER BY d.revision`, actor.conversationId, actor.directionRevision);
    const last = directions.at(-1);
    if (root?.conversation !== actor.conversationId || last?.revision !== actor.directionRevision ||
        last.input !== initial.id || last.raw !== initial.text) return;
    const requirements = s.all('SELECT * FROM requirements WHERE work=? ORDER BY version', owner.id);
    // Reservation appends exactly one requirement for the generated result. All
    // preceding instructions, including the first owner request, stay in the digest.
    if (reservedInputId !== undefined) {
        const next = s.one(`SELECT i.text,i.source FROM conversation_inputs i
            JOIN conversation_directions d ON d.conversation=i.conversation AND d.source=i.source AND json_extract(d.data,'$.inputId')=i.id
            WHERE i.conversation=? AND i.work=? AND i.id=? AND d.revision=?`,
            actor.conversationId, owner.id, reservedInputId, actor.directionRevision + 1);
        const added = requirements.pop();
        if (!next || added?.raw !== next.text || record(added.interpretation).sourceId !== next.source) return;
    }
    return { waiting, initial, root, directions, requirements, modelIdentity: data.modelIdentity as string };
}

// The process can die after the assistant responds but before the host collects
// its finding. Only a journaled recovery of those actual entries qualifies.
function settledJudgment(s: Store, work: any, operationId: string, launchId: string,
    sourceFingerprint: string, payloadHash: string) {
    const launch = s.one('SELECT * FROM role_launches WHERE id=? AND work=?', launchId, work.id);
    if (!launch || launch.role !== 'adjudicator' || launch.epoch !== work.epoch || launch.resolution_reservation !== 'consumed') return;
    const metadata = record(launch.data);
    if (metadata.stage !== 'publication-payload-fit' || metadata.operationId !== operationId ||
        metadata.actionFamily !== 'create-comment:reviewed-summary' || metadata.inputVersions?.sourceFingerprint !== sourceFingerprint ||
        metadata.inputVersions.payloadHash !== payloadHash) return;
    const run = s.one('SELECT * FROM runs WHERE id=? AND work=?', launch.run, work.id);
    if (!run || run.epoch !== work.epoch || run.generation !== work.generation || run.reservation !== 'consumed') return;
    const data = record(run.data);
    if (data.kind !== 'publication-judgment' || data.operationId !== operationId || data.sourceFingerprint !== sourceFingerprint ||
        data.modelDispatchAttempted !== true || !data.historyRef || !data.nativeSessionId || data.cleanup !== 'unbound') return;
    const interrupted = run.phase === 'INTERRUPTED' && launch.status === 'UNUSABLE' && work.state === 'INTERRUPTED' &&
        data.publicationHistoryRecovery === 'actual-native-entries-collected';
    const completed = run.phase === 'SETTLED' && launch.status === 'COMPLETE' && work.state === 'ACTIVE' &&
        metadata.cleanup === 'unbound' && metadata.historyRef === data.historyRef && metadata.nativeSessionId === data.nativeSessionId;
    if (!interrupted && !completed) return;
    const lease = s.one('SELECT * FROM capacity_leases WHERE id=?', data.capacityId);
    if (lease?.state !== 'RELEASED' || lease.run !== run.id || lease.epoch !== work.epoch || lease.work !== work.id ||
        record(lease.data).receipt?.settled !== true) return;
    const census = runCensus(s, work.id, (r, d) => r.reservation === 'consumed' && standardRunCleanup(d) &&
        (r.phase === 'SETTLED' || interrupted && r.id === run.id));
    const budgets = s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage);
    if (!census.valid || budgets.length !== 2 || budgets.some(b => b.reserved !== 0 || b.consumed < 1 || b.consumed > b.lim) ||
        s.one("SELECT id FROM capacity_leases WHERE work=? AND state<>'RELEASED' LIMIT 1", work.id)) return;
    return { launch, lease, census, budgets };
}

function waitContext(s: Store, actor: NativeIdentity, assignmentId: string, resultId: string, reservedInputId?: string) {
    const alias = s.one('SELECT * FROM conversation_assignments WHERE id=?', assignmentId);
    if (alias?.state !== 'UNAVAILABLE' || alias.source_conversation !== actor.conversationId || !alias.work) return;
    const task = record(alias.data, coordinationBytes);
    if (task.operation !== 'effect-publication' || currentAssignmentResultId(task) !== resultId ||
        !sameNativeIdentity(task.source, actor) || task.delegationRoot !== actor.workId) return;
    const [edge, extra] = s.all('SELECT * FROM conversation_dependencies WHERE assignment=? LIMIT 2', assignmentId);
    if (extra || edge?.state !== 'PENDING' || edge.waiting !== actor.conversationId || edge.target !== alias.target ||
        !sameNativeIdentity(record(edge.data).source, actor)) return;
    const target = s.one('SELECT * FROM conversation_state WHERE conversation=?', alias.target);
    const work = s.one('SELECT * FROM works WHERE id=?', alias.work);
    const owner = s.one('SELECT * FROM works WHERE id=?', actor.workId);
    if (!owner || !work || owner.state !== 'ACTIVE' || work.lineage !== work.id || work.predecessor !== null ||
        target?.resource !== 'IDLE' || target.archived || target.work !== work.id || record(target.data).lifecycle?.deleted) return;
    const coordinator = waitingCoordinator(s, actor, owner, reservedInputId);
    if (!coordinator || owner.predecessor !== null || owner.lineage !== owner.id) return;
    const { delegation, conversation } = record(owner.data);
    if (conversation !== actor.conversationId || delegation?.rootWorkId !== actor.workId ||
        !Array.isArray(delegation.projectIds) || !delegation.projectIds.includes(work.project)) return;
    const reader = { identity: actor, delegation };
    const latest = s.one(`SELECT id, ${boundedSqlText('data', coordinationBytes)} AS data
        FROM conversation_results WHERE conversation=? ORDER BY rowid DESC LIMIT 1`, alias.target);
    if (!latest?.data || latest.id !== resultId) return;
    const publication = inspectConversationResult(s, resultId, reader), raw = publication.result;
    if (publication.assignmentId !== assignmentId || publication.workId !== work.id || publication.projectId !== work.project ||
        publication.conversationId !== alias.target || publication.publicationHash !== hash(raw) || hash(task.result) !== hash(raw) ||
        resultId !== 'result-' + hash([alias.target, ['structured', assignmentId, raw]]) ||
        raw?.phase !== 'REFUSED' || raw.action !== 'create-comment' || raw.purpose !== 'reviewed-summary' ||
        raw.operationId !== task.effectOperationId || raw.workId !== work.id || raw.transportOutcome !== null ||
        raw.observedOutcome !== 'not-observed' || raw.relatedBlockerIds?.length !== 0 || raw.receiptIds?.length !== 0) return;
    return { alias, edge, target, work, owner, coordinator, reader, publication };
}

type WaitContext = NonNullable<ReturnType<typeof waitContext>>;

function originalRefusal(s: Store, context: WaitContext) {
    const { alias, work, owner, reader: { identity: actor }, publication: { result: raw } } = context;
    const assignmentId = alias.id;
    const op = s.one(`SELECT id,work,target,grant_id,phase,${boundedSqlText('data', 1048576)} AS data
        FROM effect_operations WHERE id=?`, raw.operationId);
    if (op?.phase !== 'REFUSED' || op.work !== work.id || op.target !== raw.targetId ||
        s.one('SELECT id FROM effect_receipts WHERE operation=? LIMIT 1', op.id)) return;
    const data = record(op.data), grant = s.one('SELECT * FROM effect_delegations WHERE id=?', op.grant_id);
    if (!grant || grant.root !== owner.id || grant.target !== op.target || grant.epoch !== data.grantEpoch) return;
    const scope = record(grant.data), origin = data.origin, root = data.ownerRoot;
    if (scope.kind !== 'publication' || scope.scope !== 'delegation-lineage' || scope.rootEpoch !== owner.epoch ||
        !Array.isArray(scope.actions) || !scope.actions.includes('create-comment:reviewed-summary') ||
        !Array.isArray(scope.projectIds) || !scope.projectIds.includes(work.project)) return;
    if (data.kind !== 'publication' || data.assignmentId !== assignmentId || data.conversationId !== alias.target ||
        data.action?.kind !== 'create-comment' || data.action.purpose !== 'reviewed-summary' ||
        data.payloadHash !== raw.payloadHash || data.dispatchIntent || data.resource || data.judgedAuthorization ||
        data.epoch !== work.epoch || data.generation !== work.generation || root?.workId !== owner.id ||
        root.epoch !== owner.epoch || root.source !== owner.source || root.conversationId !== actor.conversationId ||
        root.direction !== actor.directionRevision || !sameNativeIdentity(origin?.identity, actor) || origin.direction !== root.direction ||
        origin.source !== root.source || origin.rootSource !== root.source || origin.epoch !== root.epoch || origin.workEpoch !== root.epoch ||
        origin.sourceFingerprint !== root.sourceFingerprint || !inspectEffectAssignmentObligations(s, new Set([work.id])).some(a =>
            a.assignmentId === assignmentId && a.resource === 'IDLE')) return;
    const input = { operationId: op.id, target: data.target, carrierPolicy: data.carrierPolicy, action: data.action };
    if (hash(data.action) !== hash(data.requestedAction) || !matchesRetainedPayload(input, data)) return;
    return { op, data, grant, input };
}

type Refusal = NonNullable<ReturnType<typeof originalRefusal>>;

function reviewedAssignment(s: Store, { reader, owner, work }: WaitContext, { data }: Refusal) {
    const actor = reader.identity;
    // The publication alias points to the operation. The reviewed assignment
    // is recorded on that operation and must independently match its work.
    const reviewed = s.one('SELECT * FROM conversation_assignments WHERE id=?', data.reviewedAssignmentId);
    if (reviewed?.work !== work.id || reviewed.state !== 'COMPLETE' || reviewed.source_conversation !== actor.conversationId) return;
    const assigned = record(reviewed.data), invocation = record(work.data).invocation;
    if (assigned.operation !== 'change' || invocation?.assignmentId !== reviewed.id || invocation.conversationId !== reviewed.target ||
        !sameNativeIdentity(invocation.actor, assigned.source) || invocation.actor.workId !== owner.id) return;
    const read = inspectAssignmentResultMetadata(s, reviewed, currentAssignmentResultId(assigned), reader);
    const baseline = data.procedureBaseline, current = s.one('SELECT * FROM change_state WHERE work=?', work.id);
    if (read.state !== 'available' || !read.snapshot.reviewReady || read.snapshot.epoch !== work.epoch ||
        read.snapshot.candidateVersion !== current?.candidate || current.phase !== 'REVIEW_READY' || current.epoch !== work.epoch ||
        baseline?.workId !== work.id || baseline.epoch !== work.epoch || baseline.generation !== work.generation ||
        baseline.versions?.candidate !== current.candidate || baseline.versions.plan !== current.plan ||
        baseline.versions.verification !== current.verification || baseline.versions.base !== current.base) return;
    const source = s.one('SELECT * FROM sources WHERE id=?', work.source);
    if (!source) return;
    return { reviewed, read, current, source };
}

function pendingFindings(s: Store, context: WaitContext, { op, data, input }: Refusal) {
    const { work, publication: { result: raw } } = context;
    const projection = raw.findingProjection;
    if (projection?.complete !== true || !projection.total || projection.omitted !== 0 || projection.retainedLaunchIds?.length !== 1 ||
        projection.rows?.length !== projection.total) return;
    const [launchId] = projection.retainedLaunchIds;
    // Only the judgment sees the appended evidence. The original request above keeps its own seal.
    const judged = sealPublicationPayload({ ...input, action: reviewedSummary(data.requestedAction, data.procedureBaseline) });
    const producer = settledJudgment(s, work, op.id, launchId, data.sourceFingerprint, judged.payloadHash);
    if (!producer) return;
    const findings = s.all(`SELECT f.*,o.data AS obligation FROM finding_occurrences f
        JOIN obligations o ON o.id=f.id AND o.work=f.work
        JOIN role_outputs r ON r.id=f.output AND r.launch=?
        WHERE f.work=? AND json_extract(f.data,'$.launchId')=? ORDER BY f.rowid LIMIT ?`,
        launchId, work.id, launchId, projection.total + 1);
    if (findings.length !== projection.total || findings.some((row, i) => {
        const observed = projection.rows[i], actual = record(row.data).finding, obligation = record(row.obligation);
        return observed.occurrenceId !== row.id || observed.launchId !== launchId || observed.state !== 'pending' ||
            obligation.kind !== 'finding' || obligation.occurrence !== row.id || obligation.state !== 'pending' ||
            actual?.requirementId !== 'publication-intent' || typeof actual.description !== 'string' ||
            observed.requirementId !== actual.requirementId || observed.description !== actual.description;
    })) return;
    return { producer, findings };
}

export type PublicationDiagnostic = NonNullable<ReturnType<typeof readPublicationWaitDiagnostic>>['publicationDiagnostic'];

/** Corroborate a direct coordinator's original, unsent reviewed-summary refusal.
 * This grants no delivery authority. The pending edge survives inspection.
 */
export function readPublicationWaitDiagnostic(s: Store, actor: NativeIdentity, assignmentId: string, resultId: string,
    reservedInputId?: string) {
    try {
        const context = waitContext(s, actor, assignmentId, resultId, reservedInputId);
        if (!context) return;
        const refusal = originalRefusal(s, context);
        if (!refusal) return;
        const review = reviewedAssignment(s, context, refusal);
        if (!review) return;
        const pending = pendingFindings(s, context, refusal);
        if (!pending) return;
        const { alias, work, coordinator, edge, target, publication } = context;
        const { op, grant, data } = refusal;
        const { parent } = data.action;
        const repository = [data.target.host, data.target.owner, data.target.repository].join('/');
        const destination = [repository, parent.kind === 'issue' ? 'issues' : 'pull', parent.number].join('/');
        const entry = {
            assignmentId, resultId, conversationId: alias.target as string, workId: work.id as string, outcome: 'UNAVAILABLE' as const,
        };
        const findings = pending.findings.map(row => ({ id: row.id as string, description: record(row.data).finding.description as string }));
        return {
            ...entry,
            publicationDiagnostic: {
                digest: hash({ coordinator, alias, edge, target, work, op, grant, publication, review, pending }),
                projectId: work.project as string, operationId: op.id as string,
                review: { ...entry, operationId: op.id as string, destination, findings },
                modelIdentity: coordinator.modelIdentity, resultHash: publication.publicationHash as string,
            }
        };
    } catch { return; }
}
