import type { Store } from './store.js';
import { hash } from './change-files.js';
import { inspectCapturedInputSource } from './input-context.js';
import { nativeHistoryIdentity, readExpandedNativeCheckpointEntries, readSelectedRoleInitialInput, readSelectedRoleOutput } from './history.js';
import { planningProposalApproval } from '../workflow/role-input.js';
import { parseCapturedRoleOutput, capturedRoleConstraints } from '../workflow/captured-role-output.js';
import { restorePlanningDomains } from '../workflow/planning-domains.js';
import { metadataIdentityInput, restoreMetadataIdentities, metadataIdentityFootprint } from '../workflow/metadata-identities.js';
import { operationalLimitSettings } from '../app/operational-limits.js';
import { directChangeOwner, submittedOwnerSource } from './owner-change-feedback.js';
import { isUuid } from '../shared/values.js';
import type { ConversationView } from './interaction-types.js';

/** Pending input and scope navigation only. An applied governed direction need not have been
 * delivered to its old Native conversation. Never rewrite that delivery state,
 * authorize a retry, or use this projection as workflow/source acceptance. */
const caches = new WeakMap<Store, Map<string, { key: string; protocol: any; chain: any[] }>>();
const decode = (row: any) => row ? JSON.parse(row.data) : null;
function producerRows(store: Store, id: string) {
    const launch = store.one('SELECT * FROM role_launches WHERE id=?', id), run = launch && store.one('SELECT * FROM runs WHERE id=?', launch.run);
    const outputs = launch ? store.all('SELECT * FROM role_outputs WHERE launch=? ORDER BY rowid', id) : [];
    return { launch, run, outputs };
}
function producer(store: Store, id: string, work: string, role: 'adjudicator' | 'planner', fences: Array<() => void>) {
    const rows = producerRows(store, id),
        { launch, run, outputs } = rows,
        ld = decode(launch),
        rd = decode(run),
        output = outputs.length === 1 ? outputs[0] : null,
        md = decode(output);
    const identity = nativeHistoryIdentity(rd?.historyRef), key = hash([rows, identity]);
    const owner = store.one('SELECT epoch,generation FROM works WHERE id=?', work);
    if (!launch || launch.work !== work || launch.role !== role || launch.status !== 'COMPLETE' || !run || run.work !== work || run.epoch !== launch.epoch ||
        !owner || !Number.isSafeInteger(launch.epoch) || launch.epoch < 1 || launch.epoch > owner.epoch || !Number.isSafeInteger(run.generation) ||
        run.generation < 0 || run.generation > owner.generation ||
        run.phase !== 'SETTLED' || run.reservation !== 'consumed' || ld.cleanup !== 'removed' || rd.cleanup !== 'removed' ||
        rd.kind !== 'governed-role' || rd.launchId !== id || rd.role !== role ||
        !output || output.status !== 'usable' || typeof output.raw !== 'string' || Buffer.byteLength(output.raw) > 128 * 1024 ||
        md.terminal !== 'complete' || md.rawFinalTruncated !== false || md.omittedFindingCount !== 0 || !Array.isArray(md.issues) ||
        md.issues.length !== 0 ||
        !identity || !rd.nativeCheckpoint || !rd.nativeSessionId || ld.nativeSessionId !== rd.nativeSessionId || ld.historyRef !== rd.historyRef ||
        md.historyRef !== rd.historyRef)
        throw Error('Applied input producer unavailable');
    const current = () => { if (hash([producerRows(store, id), nativeHistoryIdentity(rd.historyRef)]) !== key) throw Error('Applied input producer changed'); };
    fences.push(current);
    let cache = caches.get(store); if (!cache) { cache = new Map(); caches.set(store, cache); }
    let fact = cache.get(id);
    if (fact?.key !== key) {
        const parsed = parseCapturedRoleOutput(output.raw, role, ld).value;
        if (!parsed || hash(parsed) !== hash(md.protocol)) throw Error('Applied input protocol mismatch');
        const entries = readExpandedNativeCheckpointEntries(rd.historyRef, rd.nativeCheckpoint);
        if (readSelectedRoleOutput(entries,
            {
                entryId: md.nativeEntryId, sessionId: rd.nativeSessionId, launchId: id, role, checkpointLeafId: rd.nativeCheckpoint.leafId,
                nativeIntent: ld.nativeRoleIntent, stage: ld.stage
            },
            md.nativeSource) !== output.raw)
            throw Error('Applied input Native output mismatch');
        const { input } = readSelectedRoleInitialInput(entries, role, ld);
        if (hash(input.context?.stage) !== hash(ld.stage) || !Array.isArray(input.context?.sourceInputChain)) throw Error('Applied input domain unavailable');
        input.context = restorePlanningDomains(role, input.context, ld.planningVerificationProfile?.version, ld.inputVersions?.plan, ld.plannerPlanReference);
        if (hash(metadataIdentityInput(role, ld) ?? null) !== hash(metadataIdentityInput(role, input.context) ?? null))
            throw Error('Applied input identity declaration changed');
        if (metadataIdentityInput(role, ld)) {
            input.context = restoreMetadataIdentities(role, input.context);
            if (metadataIdentityFootprint(role, input.context) !== ld.metadataIdentityHash) throw Error('Applied input original identities changed');
        }
        if (hash(capturedRoleConstraints(role, ld)) !== hash(capturedRoleConstraints(role, input.context)))
            throw Error('Applied input captured grammar changed');
        for (const [field, kind] of [['baseVersion', 'base'], ['candidateVersion', 'candidate'], ['planVersion', 'plan'],
        ['verificationVersion', 'verification']]) {
            if (input.context[field!] !== ld.inputVersions?.[kind!]) throw Error('Applied input original tuple changed');
        }
        if (rd.sourceInputHash !== hash(input.context.sourceInputChain.map((item: any) => [item.input_id, item.revision, item.source])))
            throw Error('Applied input captured source chain changed');
        // Keep only bounded hashes of the actual captured domain, not growing
        // Native transcripts or a second persistent receipt system.
        const chain = input.context.sourceInputChain.map((item: any) => ({
            inputId: item.input_id, conversation: item.conversation,
            revision: item.revision, source: item.source, textHash: hash(item.text), data: item.data
        }));
        fact = { key, protocol: parsed, chain }; current();
        if (cache.size >= 32) cache.delete(cache.keys().next().value!); cache.set(id, fact);
    }
    return { launch, run, ld, rd, output, protocol: fact.protocol, chain: fact.chain };
}
function inputRows(store: Store, conversation: string) {
    return store.all("SELECT * FROM conversation_inputs WHERE conversation=? AND state IN ('QUEUED','INITIAL_RESERVED','NATIVE_PENDING','RECONCILIATION_REQUIRED') ORDER BY rowid",
        conversation);
}

/** Index one snapshot, retaining every match so ambiguity still blocks acceptance.
 * Admission reads a fresh projection of the applied directions before commit. */
function inputDirections(store: Store, conversation: string, ids: string[]) {
    const byInput = new Map<string, any[]>();
    for (const { input, ...direction } of store.all(`SELECT *,json_extract(data,'$.inputId') AS input
        FROM conversation_directions WHERE conversation=? AND json_extract(data,'$.inputId') IN (SELECT value FROM json_each(?))
        ORDER BY revision`, conversation, JSON.stringify(ids))) {
        const rows = byInput.get(input);
        if (rows) rows.push(direction);
        else byInput.set(input, [direction]);
    }
    return byInput;
}

/** Authenticate historical application before entering the enqueue transaction.
 * Its detached fences recheck DB and Native identity synchronously at commit. */
export function prepareInputQueue(store: Store, conversation: string, scope: 'conversation' | 'direct-owner' = 'conversation') {
    const inputs = inputRows(store, conversation), appliedInputIds: string[] = [], fences: Array<() => void> = [];
    let index: ReturnType<typeof inputDirections> | undefined;
    const directionsFor = (id: string) => (index ??= inputDirections(store, conversation, inputs.map(input => input.id))).get(id) ?? [];
    const selected = new Map<string, ReturnType<typeof producer> | null>();
    for (const input of inputs) {
        if (input.state !== 'QUEUED' || input.mode !== 'idle' || !input.work) continue;
        try {
            const directions = directionsFor(input.id);
            if (directions.length !== 1) continue;
            const direction = directions[0], data = decode(direction), decision = data.decision;
            if (data.effectHold !== false || !decision || decision.inputId !== input.id || decision.directionRevision !== direction.revision ||
                !['explanation', 'scope-change'].includes(decision.impact) || typeof decision.launch !== 'string') continue;
            const work = store.one('SELECT * FROM works WHERE id=?', input.work), wd = decode(work);
            if (!work || wd.kind !== 'governed-change') continue;
            // An owner action cannot dismiss a delivery to an assignment or a role.
            if (scope === 'direct-owner' && directChangeOwner(store, work.id)?.conversation !== conversation) continue;
            // A later project selection cannot change the scope of an assessed direction.
            const source = store.one('SELECT * FROM sources WHERE id=?', input.source),
                captured = inspectCapturedInputSource(store, input.id, { kind: 'historical', projectId: work.project }),
                origin = captured.origin;
            const assignmentId = wd?.invocation?.assignmentId ?? wd?.assignmentId ?? null, assignment = assignmentId
                ? store.one('SELECT * FROM conversation_assignments WHERE id=?', assignmentId)
                : null;
            if (source?.conversation !== conversation || origin.kind !== 'owner-conversation-input' ||
                origin.uid !== process.getuid?.() ||
                !captured.value && source.raw !== input.text || direction.source !== input.source || data.inputId !== input.id ||
                data.affectedWorkId !== work.id || data.affectedGeneration !== input.generation ||
                data.affectedAssignmentId !== assignmentId ||
                assignmentId && (!assignment || assignment.work !== work.id || assignment.target !== conversation)) continue;
            if (!selected.has(decision.launch)) {
                try {
                    selected.set(decision.launch, producer(store, decision.launch, work.id, 'adjudicator', fences));
                } catch { selected.set(decision.launch, null); }
            }
            const proof = selected.get(decision.launch);
            if (!proof || proof.launch.work !== work.id ||
                !['source-fit', 'planning-adjudication', 'review-adjudication'].includes(proof.ld.stage) ||
                proof.protocol.ownerDecisionRequired?.length)
                continue;
            // An unapplied final-J changed-scope/C193 result confers no capacity.
            if (proof.ld.stage === 'review-adjudication' && decision.impact !== 'explanation') continue;
            const { launch: _, ...literal } = decision,
                domain = proof.chain.filter(item => item.inputId === input.id && item.conversation === conversation && item.revision === direction.revision);
            const matches = (proof.protocol.inputDecisions ?? []).filter((item: any) => hash(item) === hash(literal));
            if (matches.length !== 1 || domain.length !== 1 || domain[0].source !== input.source || domain[0].textHash !== hash(input.text) ||
                domain[0].data?.effectHold !== true)
                continue;
            const { effectHold: held, decision: old, ...originalData } = domain[0].data, { effectHold: applied, decision: now, ...currentData } = data;
            if (hash(originalData) !== hash(currentData)) continue;
            const heldDomain = proof.chain.filter(item => item.data?.effectHold === true), decisions = proof.protocol.inputDecisions;
            if (!Array.isArray(decisions) || decisions.length !== heldDomain.length ||
                new Set(decisions.map((item: any) => hash([item.inputId, item.directionRevision]))).size !== decisions.length ||
                heldDomain.some(item => decisions.filter((d: any) => d.inputId === item.inputId && d.directionRevision === item.revision &&
                    ['explanation', 'scope-change'].includes(d.impact)).length !== 1))
                continue;
            const plans = proof.ld.stage === 'planning-adjudication'
                ? store.all("SELECT * FROM change_versions WHERE work=? AND kind='plan' AND json_extract(data,'$.decisionLaunch')=?", work.id, proof.launch.id)
                : [];
            if (proof.ld.stage === 'planning-adjudication') {
                if (plans.length !== 1 || proof.protocol.planAccepted !== true) continue;
                const pd = decode(plans[0]), approval = planningProposalApproval('adjudicator', proof.ld);
                const accepted = proof.protocol.acceptedPlan ?? approval?.proposal ?? (!proof.ld.planningVerificationProfile?.supported
                    ? proof.ld.planProposal
                    : undefined);
                if (!accepted || plans[0].hash !== hash(accepted) || hash(pd.plan) !== plans[0].hash) continue;
                if (approval) {
                    const author = producer(store, pd.authorLaunch, work.id, 'planner', fences);
                    const scope = proof.ld.plannerInputScope, { outputId, ...boundScope } = scope ?? {};
                    const outputHash = hash([author.output.id, author.output.launch, author.output.raw, author.output.status, author.output.data]);
                    if (author.output.id !== approval.plannerOutputId || outputHash !== approval.plannerOutputHash ||
                        author.launch.epoch !== proof.launch.epoch || hash(author.protocol.plan) !== approval.proposalHash ||
                        hash(approval.proposal) !== approval.proposalHash ||
                        scope?.workId !== work.id || scope.launchId !== author.launch.id || scope.runId !== author.run.id ||
                        scope.epoch !== author.launch.epoch || outputId !== author.output.id ||
                        hash(boundScope) !== hash(author.ld.inputScope) || hash(scope.inputVersions) !== hash(author.ld.inputVersions) ||
                        author.ld.inputVersions?.base !== proof.ld.inputVersions?.base ||
                        author.ld.inputVersions?.contracts !== proof.ld.inputVersions?.contracts)
                        continue;
                }
            }
            const snapshot = hash([work, source, assignment, plans]);
            fences.push(() => {
                if (hash([store.one('SELECT * FROM works WHERE id=?', work.id),
                store.one('SELECT * FROM sources WHERE id=?', input.source), assignmentId
                    ? store.one('SELECT * FROM conversation_assignments WHERE id=?', assignmentId)
                    : null,
                proof.ld.stage === 'planning-adjudication'
                    ? store.all("SELECT * FROM change_versions WHERE work=? AND kind='plan' AND json_extract(data,'$.decisionLaunch')=?", work.id,
                        proof.launch.id)
                    : []]) !== snapshot) throw Error('Applied input capacity changed');
            });
            appliedInputIds.push(input.id);
        } catch {/* Unknown/mutated proof stays pending; inspection never clears it. */ }
    }
    const original = hash(inputs), applied = new Set(appliedInputIds), pending = inputs.filter(input => !applied.has(input.id));
    const directionSnapshot = applied.size ? hash(appliedInputIds.map(directionsFor)) : undefined;
    const setting = operationalLimitSettings.inputQueue;
    const observation = {
        conversationId: conversation, queued: pending.filter(input => input.state === 'QUEUED').length, pending: pending.length,
        historicalApplied: applied.size, limit: setting.value, source: setting.source, diagnostic: setting.diagnostic
    };
    const assertCurrent = () => {
        if (hash(inputRows(store, conversation)) !== original) throw Error('Input queue changed before admission');
        if (directionSnapshot) {
            const next = inputDirections(store, conversation, appliedInputIds);
            if (hash(appliedInputIds.map(id => next.get(id))) !== directionSnapshot) throw Error('Applied input capacity changed');
        }
        for (const check of fences) check();
    };
    // An unverified decision still occupies a slot. Loss of its proof cannot
    // turn a historical direction into a new delivery or withdrawal request.
    const unverifiedDecisions = () => {
        const held = new Set<string>();
        if (!pending.length) return held;
        const rows = store.all(`SELECT source,json_extract(data,'$.inputId') AS input FROM conversation_directions d WHERE conversation=?
                AND (json_type(data,'$.decision') IS NOT NULL OR
                    (json_extract(data,'$.effectHold')=0 AND EXISTS (SELECT 1 FROM sources s
                        WHERE s.id=d.source AND json_extract(s.origin,'$.kind')='owner-conversation-input')))
                AND (json_extract(data,'$.inputId') IN (SELECT value FROM json_each(?))
                    OR source IN (SELECT value FROM json_each(?)))`,
            conversation, JSON.stringify(pending.map(input => input.id)), JSON.stringify(pending.map(input => input.source)));
        const ids = new Set(rows.map(row => row.input)), sources = new Set(rows.map(row => row.source));
        for (const input of pending)
            if (ids.has(input.id) || sources.has(input.source)) held.add(input.id);
        return held;
    };
    const assertDeliveryCurrent = () => {
        assertCurrent();
        if (unverifiedDecisions().size)
            throw Error('Original governed input decision unavailable. Inspect the retained requests and work before delivery.');
    };
    return { inputs, pending, appliedInputIds, observation, assertCurrent, assertDeliveryCurrent, unverifiedDecisions, directionsFor };
}

/** A known WAIT receipt can exclude itself only. All other pending delivery
 * still takes precedence over the original continuation. */
export function hasPendingOwnerInput(store: Store, conversation: string, except?: string) {
    const queue = prepareInputQueue(store, conversation, 'direct-owner');
    if (queue.pending.some(row => row.id !== except)) return true;
    queue.assertCurrent();
    return false;
}

type Cursor = Pick<ConversationView, 'conversationId' | 'generation' | 'projectId' | 'workId'>;
type DeliveryState = { pendingOwnerDeliveries?: { runId: string; generation: number } };
type DeliveryRow = { id: string; state: string; mode: string; generation: number; work: string | null };
const deliveryKey = (row: DeliveryRow, view: Cursor, runId: string) =>
    'pending-owner-delivery:' + hash([runId, view.conversationId, view.projectId, view.workId, row]);
const deliveryData = (row: DeliveryRow) => JSON.stringify({ kind: 'pending-owner-delivery', inputId: row.id });

/** The input retains its original submission for independent assessment. A separate
 * delivery belongs only to the ordinary successor that admitted this batch. */
export function carriedOwnerDelivery(store: Store, row: DeliveryRow, view: Cursor, state: DeliveryState) {
    const batch = state.pendingOwnerDeliveries;
    return row.state === 'QUEUED' && row.mode === 'idle' && row.generation < view.generation &&
        batch?.generation === view.generation && typeof batch.runId === 'string' &&
        !!store.one(`SELECT o.id FROM observations o JOIN runs r ON r.id=o.run JOIN works w ON w.id=r.work
            WHERE o.id=? AND o.run=? AND o.data=? AND w.id=? AND w.predecessor=? AND w.project IS ?
            AND json_extract(r.data,'$.kind')='ordinary-conversation' AND json_extract(r.data,'$.conversation')=?`,
            deliveryKey(row, view, batch.runId), batch.runId, deliveryData(row), view.workId, row.work, view.projectId, view.conversationId);
}

/** Unsent feedback can remain on the change's original batch, or advance with
 * another reply on the same ordinary work. Neither moves its owner direction. */
export function pendingChangeFeedback(store: Store, input: any, direction: any, view: Cursor, state: DeliveryState, change: string) {
    const detail = decode(direction), generation = detail?.affectedGeneration;
    if (!direction || direction.conversation !== view.conversationId || direction.source !== input.source ||
        input.state !== 'QUEUED' || input.mode !== 'idle' || !input.work || input.conversation !== view.conversationId ||
        detail?.inputId !== input.id || detail.affectedWorkId !== input.work || detail.affectedAssignmentId !== null ||
        detail.effectHold !== true || detail.decision || !Number.isSafeInteger(generation) || generation < 0 ||
        generation > input.generation) return;
    if (input.work !== view.workId) {
        if (input.work !== change || input.generation !== generation || !carriedOwnerDelivery(store, input, view, state)) return;
    } else {
        if (input.generation !== view.generation) return;
        if (generation !== input.generation && (input.work === change || !store.one(`SELECT 1 FROM runs r
            JOIN conversation_inputs i ON i.id=json_extract(r.data,'$.initialInputId') AND i.work=r.work
            WHERE r.id=? AND r.work=? AND json_extract(r.data,'$.kind')='ordinary-conversation'
            AND json_extract(r.data,'$.conversation')=i.conversation AND i.conversation=? AND i.generation=? AND i.state='CONSUMED'`,
            detail.affectedRunId, input.work, view.conversationId, generation))) return;
    }
    try {
        const source = submittedOwnerSource(store, view.projectId, { ...input, input_id: input.id });
        if (source && isUuid(JSON.parse(source.row.source_origin).event) && !source.data.assignment && !source.data.goalId &&
            (!source.value || source.value.submissionGeneration === generation))
            return source;
    } catch { /* A missing original cannot authorize withdrawal. */ }
}

/** Store each sibling once in the reservation transaction. The conversation
 * cursor must stay bounded even when the owner fills the entire queue. */
export function advancePendingDeliveries(store: Store, view: Cursor, state: DeliveryState, nextWork: string, runId: string,
    initialInput: string, pending: readonly string[]) {
    const next = { ...view, workId: nextWork, generation: view.generation + 1 };
    let batch: string | undefined;
    if (pending.length > 1) {
        const direct = view.workId && directChangeOwner(store, view.workId)?.conversation === view.conversationId;
        const advance: string[] = [];
        for (const row of store.all(`SELECT * FROM conversation_inputs WHERE conversation=? AND id<>?
            AND state='QUEUED' AND id IN (SELECT value FROM json_each(?))`, view.conversationId, initialInput, JSON.stringify(pending))) {
            if (direct && row.work === view.workId && row.mode === 'idle' && row.generation === view.generation) {
                store.run('INSERT INTO observations VALUES(?,?,?)', deliveryKey(row, next, runId), runId, deliveryData(row));
                batch = runId;
            }
            else if (row.generation === view.generation)
                advance.push(row.id);
            else if (!batch && nextWork === view.workId && carriedOwnerDelivery(store, row, view, state))
                batch = state.pendingOwnerDeliveries?.runId;
        }
        if (advance.length)
            store.run('UPDATE conversation_inputs SET generation=? WHERE id IN (SELECT value FROM json_each(?))',
                next.generation, JSON.stringify(advance));
    }
    if (batch) state.pendingOwnerDeliveries = { runId: batch, generation: next.generation };
    else delete state.pendingOwnerDeliveries;
}
export function assertInputQueueCapacity(prepared: ReturnType<typeof prepareInputQueue>) {
    prepared.assertCurrent(); const { queued, limit, diagnostic } = prepared.observation;
    if (diagnostic) throw Error(diagnostic);
    if (limit === null || queued >= limit)
        throw Error(`Input queue has ${queued} unresolved queued requests (limit ${limit}). Inspect /inputs; resolve original pending delivery or set GITJIG_INPUT_QUEUE_LIMIT before reopening. Historical applied directions remain retained.`);
}
