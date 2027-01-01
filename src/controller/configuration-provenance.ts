import type { Store } from './store.js';
import type { RepositoryConfigurationView } from './configuration-types.js';
import type { ConfigurationTarget, ConfigurationReceipt } from '../platform/github-configuration-types.js';
import { hash } from './change-files.js';
import { policyCanonical, policyHash } from '../platform/github-policy-schema.js';
import { isSha256 } from '../shared/digest.js';
interface Repository {
    host: string;
    repositoryId: number;
    repositoryNodeId: string;
}
export class RulesetEvidenceError extends Error {
    constructor() {
        super('Original GitHub ruleset creation evidence is missing or inconsistent');
    }
}
function check(value: unknown): asserts value {
    if (!value)
        throw new RulesetEvidenceError();
}
const same = (a: unknown, b: unknown) => policyCanonical(a) === policyCanonical(b);
const hint = (value: any) => value && Number.isSafeInteger(value.id) && value.id > 0 && typeof value.nodeId === 'string' && value.nodeId.length > 0;
function runBinding(store: Store, id: string, work: string, operation: string, revision: number, stage: string, fresh: boolean) {
    const run = store.one('SELECT * FROM runs WHERE id=? AND work=?', id, work);
    check(run && run.reservation === 'consumed' && (fresh ? run.phase === 'SETTLED' : ['SETTLED', 'INTERRUPTED'].includes(run.phase)));
    const data = JSON.parse(run.data);
    check(data.kind === 'configuration-http' && data.operationId === operation && data.revision === revision && data.stage === stage);
    check(fresh
        ? data.cleanup === 'in-process-configuration-http-settled'
        : ['in-process-configuration-http-settled', 'in-process-owner-restarted'].includes(data.cleanup));
    return run;
}
function nativeReceipt(row: any, method: string, route: string, status: number) {
    return row?.method === method && row.route === route && row.status === status && isSha256(row.bodyHash) && Number.isSafeInteger(row.bodyBytes) &&
        row.bodyBytes > 0;
}
/** An older writer could commit the response before linking it to the step.
 * All observations constrain the identity. Only the original POST can establish ownership. */
export function recordedRuleset(store: Store, operationId: string, target: ConfigurationTarget,
    journal: RepositoryConfigurationView['steps'][number] & { intent?: { runId: string } | null }) {
    let { creationHint } = journal;
    if (creationHint) check(hint(creationHint));
    const route = '/repos/' + target.owner + '/' + target.repository + '/rulesets';
    const rows = store.all(`SELECT id, kind, data FROM effect_receipts WHERE operation=?
        AND kind IN ('configuration-creation-response','configuration-step-attempt')
        AND (json_extract(data,'$.stepJournalId')=? OR (json_extract(data,'$.revision')=? AND json_extract(data,'$.result.stepId')=?))
        LIMIT 3`, operationId, journal.journalId, journal.revision, journal.stepId);
    check(rows.length <= 2);
    let attempt: string | undefined, response: string | undefined, post: ConfigurationReceipt | undefined;
    for (const row of rows) {
        const { stepJournalId, revision, runId, result } = JSON.parse(row.data);
        check(stepJournalId === journal.journalId && revision === journal.revision && result?.operationId === operationId &&
            result.stepId === journal.stepId);
        if (row.kind === 'configuration-step-attempt' && result.creationHint === null) {
            check(rows.length === 1);
            continue;
        }
        check(hint(result.creationHint) && (!creationHint || same(creationHint, result.creationHint)) &&
            (!result.resourceObservation || same(result.resourceObservation.identity, result.creationHint)));
        creationHint = result.creationHint;
        let receipt;
        if (row.kind === 'configuration-step-attempt') {
            check(!attempt && result.handoff === 'request-created' && Array.isArray(result.receipts));
            const posts = result.receipts.filter((r: any) => r.method === 'POST');
            check(posts.length === 1);
            receipt = posts[0];
            attempt = row.id;
        }
        else {
            check(!response && runId && runId === journal.intent?.runId && journal.receiptIds.includes(row.id));
            receipt = result.creationResponse;
            response = row.id;
        }
        check(nativeReceipt(receipt, 'POST', route, 201) && (!post || same(post, receipt)));
        post = receipt;
    }
    const reads = store.all(`SELECT DISTINCT json_extract(data,'$.result.creationHint') AS identity,
        json_extract(data,'$.revision') AS revision, json_extract(data,'$.result.operationId') AS operationId,
        json_extract(data,'$.result.stepId') AS stepId FROM effect_receipts WHERE operation=?
        AND kind IN ('configuration-step-reconciliation','configuration-audit')
        AND json_extract(data,'$.stepJournalId')=? AND json_extract(data,'$.result.creationHint') IS NOT NULL LIMIT 2`,
        operationId, journal.journalId);
    if (reads.length) {
        const saved = reads[0], identity = JSON.parse(saved.identity);
        check(reads.length === 1 && saved.revision === journal.revision && saved.operationId === operationId &&
            saved.stepId === journal.stepId && hint(identity) && (!creationHint || same(identity, creationHint)));
        creationHint = identity;
    }
    return creationHint ? { creationHint, postReceiptId: attempt ?? response } : undefined;
}
/** Private pure join. Historical intent/equality never becomes current authority. */
function originalCreation(store: Store, operationId: string, expected: Repository, state: 'CONFIRMED' | 'UNKNOWN', journalId?: string) {
    const op = store.one('SELECT * FROM effect_operations WHERE id=?', operationId);
    check(op);
    const data = JSON.parse(op.data), targetRow = store.one('SELECT * FROM effect_targets WHERE id=?', op.target);
    check(targetRow && targetRow.project === null);
    const td = JSON.parse(targetRow.data), target = td.target;
    check(data.kind === 'configuration' && td.kind === 'github-configuration' && target.host === 'github.com' && target.host === expected.host &&
        target.repositoryId === expected.repositoryId && target.repositoryNodeId === expected.repositoryNodeId && same(data.target, target));
    const work = store.one('SELECT * FROM works WHERE id=?', op.work);
    check(work && work.project === null && JSON.parse(work.data).kind === 'repository-configuration' && JSON.parse(work.data).operationId === op.id);
    const journals = data.steps.filter((j: any) => {
        if (j.kind !== 'create-ruleset') return false;
        if (j.state === 'PENDING')
            return j.intent !== null || j.creationHint !== null || j.transportOutcome !== null || j.receiptIds.length !== 0;
        if (j.state !== 'REFUSED') return true;
        // A prepared request may expire after intent. Only a proved non-send
        // can be excluded when selecting the operation's one creation.
        check(j.intent?.revision === j.revision && j.transportOutcome === 'not-started' && j.creationHint === null &&
            j.receiptIds.length === 1 && !recordedRuleset(store, operationId, target, j));
        runBinding(store, j.intent.runId, op.work, op.id, j.revision, 'apply-step', false);
        const row = store.one("SELECT data FROM effect_receipts WHERE id=? AND operation=? AND kind='configuration-step-attempt'",
            j.receiptIds[0], op.id);
        check(row);
        const { stepJournalId, revision, result } = JSON.parse(row.data);
        check(stepJournalId === j.journalId && revision === j.revision && result.operationId === op.id && result.stepId === j.stepId &&
            result.handoff === 'not-started' && result.outcome === 'refused' && result.creationHint === null &&
            !result.resourceObservation && result.receipts.every((r: any) => r.method === 'GET'));
        return false;
    });
    check(journals.length === 1);
    const j = journals[0];
    check(j.state === state && (!journalId || j.journalId === journalId) && j.intent && Array.isArray(j.receiptIds));
    const revisions = data.revisions.filter((r: any) => r.revision === j.revision);
    check(revisions.length === 1);
    const revision = revisions[0], plan = revision.plan;
    check(plan && revision.planHash === hash(plan) && plan.operationId === op.id && same(plan.target, target) && plan.profileHash === policyHash(plan.profile));
    const steps = plan.steps.filter((s: any) => s.id === j.stepId && s.kind === 'create-ruleset');
    check(steps.length === 1);
    const step = steps[0], base = `/repos/${target.owner}/${target.repository}`;
    check(step.method === 'POST' && step.route === base + '/rulesets' && step.payloadHash === policyHash(step.payload) &&
        step.basisHash === policyHash(step.basis) && step.payload.name === `gitjig/${plan.profile.ruleset.name}/${op.id}`);
    const source = store.one('SELECT * FROM sources WHERE id=?', revision.source),
        requirement = store.one('SELECT * FROM requirements WHERE work=? AND version=?', op.work, j.revision);
    check(source && requirement);
    const origin = JSON.parse(source.origin);
    check(origin.kind === 'owner-repository-configuration' && origin.operationId === op.id && origin.targetId === op.target &&
        origin.revision === j.revision && origin.uid === td.ownerUid && origin.uid === process.getuid?.() && same(JSON.parse(source.raw), plan.profile) &&
        same(JSON.parse(requirement.raw), plan.profile) && JSON.parse(requirement.interpretation).sourceId === source.id);
    check(j.intent.revision === j.revision && j.intent.payloadHash === step.payloadHash && typeof j.intent.credentialSessionId === 'string' &&
        j.intent.credentialSessionId.length > 0);
    runBinding(store, j.intent.runId, op.work, op.id, j.revision, 'apply-step', false);
    const selection = recordedRuleset(store, operationId, target, j);
    check(selection && hint(j.creationHint) && same(selection.creationHint, j.creationHint));
    return { op, data, target, j, step, plan, revision, source, identity: j.creationHint, base, selection };
}
export function confirmedRuleset(store: Store, operationId: string, expected: Repository, requireOwnership: boolean) {
    const c = originalCreation(store, operationId, expected, 'CONFIRMED');
    check(!requireOwnership || c.selection.postReceiptId);
    const receipt = store.one(`SELECT id, data FROM effect_receipts WHERE operation=? AND id=?
        AND kind IN ('configuration-step-attempt','configuration-step-reconciliation')`, operationId, c.j.receiptIds.at(-1));
    check(receipt);
    const { stepJournalId, revision, result } = JSON.parse(receipt.data);
    check(stepJournalId === c.j.journalId && revision === c.j.revision && result.operationId === operationId &&
        result.stepId === c.step.id && result.outcome === 'confirmed' && same(result.creationHint, c.identity));
    return structuredClone(c.identity);
}
function creation(store: Store, operationId: string, expected: Repository, journalId?: string) {
    const c = originalCreation(store, operationId, expected, 'UNKNOWN', journalId);
    const attemptReceiptId = c.selection.postReceiptId;
    check(attemptReceiptId);
    return { ...c, attemptReceiptId };
}
function candidate(store: Store, operationId: string, expected: Repository, journalId: string, reconciliationReceiptId: string, reconciliationRunId: string) {
    const c = creation(store, operationId, expected, journalId);
    runBinding(store, reconciliationRunId, c.op.work, c.op.id, c.j.revision, 'reconcile', true);
    const receipt = store.one("SELECT * FROM effect_receipts WHERE id=? AND operation=? AND kind='configuration-step-reconciliation'",
        reconciliationReceiptId, c.op.id);
    check(receipt && c.j.receiptIds.includes(receipt.id));
    const saved = JSON.parse(receipt.data), r = saved.result, observation = r?.resourceObservation;
    check(saved.stepJournalId === c.j.journalId && saved.revision === c.j.revision && saved.runId === reconciliationRunId &&
        r.operationId === c.op.id && r.stepId === c.step.id && r.outcome === 'unknown');
    check(observation?.version === 'configuration-resource-observation/v1' && observation.kind === 'ruleset' && observation.supported === true &&
        observation.identitySource === 'retained-post-hint' && same(observation.identity, c.identity) && same(r.creationHint, c.identity) &&
        observation.sourceType === 'Repository' && observation.source === c.target.owner + '/' + c.target.repository &&
        observation.target === 'branch');
    check(same(observation.repository,
        {
            id: c.target.repositoryId, nodeId: c.target.repositoryNodeId, fullName: c.target.owner + '/' + c.target.repository,
            visibility: c.target.visibility, ownerId: c.target.actorUserId
        }));
    check(r.observed && Object.keys(r.observed).sort().join(',') === 'bypass_actors,conditions,enforcement,name,rules,target');
    check(Array.isArray(r.fieldObservations) && r.fieldObservations.length === c.step.fields.length);
    for (const field of c.step.fields) {
        const observations = r.fieldObservations.filter((o: any) => o.path === field.path);
        check(observations.length === 1 && ['matching', 'conflicting'].includes(observations[0].state) &&
            same(observations[0].actual, r.observed[field.path.replace(/^ruleset\./, '')]));
    }
    const detail = c.base + '/rulesets/' + c.identity.id + '?includes_parents=true';
    check(Array.isArray(r.receipts) && r.receipts.length === 2 && nativeReceipt(r.receipts[0], 'GET', detail, 200) &&
        nativeReceipt(r.receipts[1], 'GET', c.base, 200));
    const intentHash = hash(c.j.intent), stableKey = hash([c.op.id, c.j.journalId, intentHash, c.attemptReceiptId, c.identity]);
    return {
        version: 'configuration-native-resource-accounted/v1', stableKey, operationId: c.op.id, workId: c.op.work, targetId: c.op.target,
        target: c.target, journalId: c.j.journalId, revision: c.j.revision, sourceId: c.source.id, planHash: c.revision.planHash,
        payloadHash: c.step.payloadHash, intentHash, attemptReceiptId: c.attemptReceiptId, resource: c.identity, reconciliationReceiptId: receipt.id,
        reconciliationRunId
    };
}
/** Called only AFTER the existing read-only run has settled. Returns data, never a permit. */
export function buildCreatedResourceAccounting(store: Store, operationId: string, expected: Repository, journalId: string, receiptId: string, runId: string) {
    try {
        return candidate(store, operationId, expected, journalId, receiptId, runId);
    }
    catch {
        return null;
    }
}
/** Same exact proof validator for owned identity and pending-write exclusion. No native I/O. */
export function accountedCreatedResource(store: Store, operationId: string, expected: Repository, journalId?: string): {
    id: number;
    nodeId: string;
} | null {
    try {
        const c = creation(store, operationId, expected, journalId);
        const proofs = store.all("SELECT * FROM effect_receipts WHERE operation=? AND kind='configuration-native-resource-accounted'", operationId).filter(row => JSON.parse(row.data).journalId === c.j.journalId);
        check(proofs.length === 1);
        const proof = JSON.parse(proofs[0].data);
        const expectedProof = candidate(store, operationId, expected, c.j.journalId, proof.reconciliationReceiptId, proof.reconciliationRunId);
        check(same(proof, expectedProof));
        return structuredClone(c.identity);
    }
    catch {
        return null;
    }
}
