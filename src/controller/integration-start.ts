import { integrationTransmissionHolds } from './integration-transmission.js';
import type { Store } from './store.js';
import type { EffectsProfile } from './effect-types.js';
import { integrationDelegation } from './integration-delegation.js';
import { hash } from './change-files.js';
import { mergeBranchName } from '../platform/github-merge-protocol.js';
export function registeredSourcePull(store: Pick<Store, 'one' | 'all'>, targetId: string, workId?: string, exact?: { id: string; observationId: string }) {
    const source = store.one(`SELECT project,CASE WHEN length(CAST(data AS BLOB))<=131072 THEN data END AS data FROM effect_targets WHERE id=?`, targetId);
    if (typeof source?.data !== 'string')
        throw Error('Registered hosted source unavailable');
    const targets = `SELECT t.id,CASE WHEN length(CAST(t.data AS BLOB))<=131072 THEN t.data END AS data FROM effect_targets t WHERE t.project=? AND
        CASE WHEN json_valid(t.data) THEN json_extract(t.data,'$.kind')='github-merge' AND json_extract(t.data,'$.sourceBranchTargetId')=? END`;
    const associated = !exact && workId
        ? store.all(`${targets} AND EXISTS(SELECT 1 FROM effect_operations o WHERE o.work=? AND o.target=t.id) LIMIT 2`, source.project, targetId, workId)
        : [];
    const matches = exact
        ? store.all(`${targets} AND t.id=? LIMIT 2`, source.project, targetId, exact.id)
        : associated.length ? associated : store.all(`${targets} LIMIT 2`, source.project, targetId);
    if (typeof source?.data !== 'string' || matches.length !== 1 || typeof matches[0].data !== 'string')
        throw Error('A unique registered PR target is required for this hosted source continuation');
    const receiver = JSON.parse(source.data), row = matches[0], merge = JSON.parse(row.data), identity = merge.identity;
    const observation = store.one(`SELECT id,CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data FROM authority_observations
        WHERE target=? AND (? IS NULL OR id=?) ORDER BY rowid DESC LIMIT 1`, row.id, exact?.observationId ?? null, exact?.observationId ?? null);
    const retained = typeof observation?.data === 'string' && JSON.parse(observation.data);
    if (receiver.kind !== 'github-existing-ref' || receiver.repository?.visibility !== 'public' || !identity ||
        identity.expectedUserId !== receiver.expectedUserId || hash(identity.target) !== hash(receiver.repository) ||
        hash(merge.repository) !== hash(receiver.repository) || receiver.target.ref !== 'refs/heads/' + mergeBranchName(identity.headRef) ||
        merge.target?.ref !== 'refs/heads/' + mergeBranchName(identity.baseRef) || merge.target.ref === receiver.target.ref ||
        retained?.kind !== 'merge-target-identity-only' || hash(retained.observed?.identity) !== hash(identity))
        throw Error('Original registered PR/source/base identity differs');
    return {
        id: row.id as string, observationId: observation.id as string, headRef: receiver.target.ref as string,
        baseRef: merge.target.ref as string, fingerprint: hash([source, row, observation])
    };
}
/** Recover one immutable hosted publication and its exact native proofs. */
export function readSourcePublication(store: Pick<Store, 'one'>, workId: string, targetId: string, previousId: string) {
    const row = store.one(`SELECT id,work,target,grant_id,phase,CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data
        FROM effect_operations WHERE id=? AND work=? AND target=?`, previousId, workId, targetId);
    if (row?.id !== previousId || row.phase !== 'CONFIRMED' || typeof row.data !== 'string')
        throw Error('Original confirmed hosted publication unavailable');
    const data = JSON.parse(row.data);
    const oid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{40}$/u.test(value);
    const candidate = data.evidence?.versions?.candidate;
    if (data.kind !== 'github-existing-ref' || data.evidence?.workId !== workId || typeof candidate !== 'string' ||
        !oid(data.integrationCommit) || !oid(data.tree) || !oid(data.expectedBase) || typeof data.integrationReceipt !== 'string' ||
        data.confirmed?.kind !== 'contains-integration' || !oid(data.confirmed.targetCommit))
        throw Error('Original confirmed publication operands unavailable');
    const receipt = store.one(`SELECT CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data
        FROM effect_receipts WHERE id=? AND operation=? AND kind='integration'`, data.integrationReceipt, previousId);
    const readback = store.one(`SELECT CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data FROM effect_receipts
        WHERE operation=? AND kind IN ('readback','reconciliation') ORDER BY rowid DESC LIMIT 1`, previousId);
    const integration = receipt?.data && JSON.parse(receipt.data);
    if (!integration || integration.kind !== 'candidate' || integration.commit !== data.integrationCommit || integration.tree !== data.tree ||
        integration.expectedBase !== data.expectedBase || !Array.isArray(integration.files) || !readback?.data ||
        hash(JSON.parse(readback.data)) !== hash(data.confirmed))
        throw Error('Original hosted publication integration and readback receipts do not correspond');
    const grant = store.one(`SELECT CASE WHEN length(CAST(data AS BLOB))<=65536 AND json_valid(data)
        THEN json_extract(data,'$.mode') END AS mode FROM effect_delegations WHERE id=? AND target=?`, row.grant_id, targetId);
    if (grant?.mode !== 'ordinary')
        throw Error('Publication continuation requires the existing ordinary receiver grant');
    return {
        id: row.id as string, grantId: row.grant_id as string, candidate, commit: data.integrationCommit as string, integration,
        fingerprint: hash([row, receipt, readback])
    };
}
export function sourcePublicationPredecessor(store: Store, workId: string, targetId: string, previousId: string, operationId?: string) {
    const latest = store.one(`SELECT id FROM effect_operations WHERE work=? AND target=? AND (? IS NULL OR id!=?) ORDER BY rowid DESC LIMIT 1`,
        workId, targetId, operationId ?? null, operationId ?? null);
    if (latest?.id !== previousId)
        throw Error('Select the latest confirmed hosted publication for this same work and receiver');
    return readSourcePublication(store, workId, targetId, previousId);
}
/** Pure first-operation context. Existing identities always win over a new allocation. */
export function integrationStart(store: Store, workId: string, targetId: string, busy: boolean, gitProfile: EffectsProfile | undefined,
    previousOperationId?: string) {
    const delegation = integrationDelegation(store, workId, targetId, busy),
        change = store.one('SELECT phase,base,candidate,plan,verification,epoch FROM change_state WHERE work=? AND length(CAST(phase AS BLOB))<=128 AND (base IS NULL OR length(CAST(base AS BLOB))<=4096) AND (candidate IS NULL OR length(CAST(candidate AS BLOB))<=4096) AND (plan IS NULL OR length(CAST(plan AS BLOB))<=4096) AND (verification IS NULL OR length(CAST(verification AS BLOB))<=4096)',
            workId),
        work = store.one('SELECT lineage FROM works WHERE id=?', workId),
        budgets = store.all('SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? AND kind IN (\'execution\',\'resolution\') ORDER BY kind',
            work.lineage);
    const originals = store.all('SELECT id,CASE WHEN length(CAST(phase AS BLOB))<=128 THEN phase ELSE NULL END AS phase FROM effect_operations WHERE work=? AND target=? ORDER BY rowid LIMIT 101',
        workId, targetId);
    // Bound before JSON inspection; malformed and possible-handoff records hold the target.
    const targetHolds = integrationTransmissionHolds(store, targetId), holds = [...delegation.holds];
    if (!delegation.existing)
        holds.push('Explicit current owner integration grant required; use the separate delegation action');
    else if (delegation.existing.remaining < 1)
        holds.push('Original integration operation allowance exhausted; no new grant or reset is available here');
    if (!change)
        holds.push('Original bounded candidate state unavailable');
    let predecessor: { id: string; commit: string; fingerprint: string; merge: ReturnType<typeof registeredSourcePull> } | null = null;
    if (previousOperationId !== undefined) {
        try {
            if (delegation.target.state !== 'RETAINED' || delegation.target.family !== 'github-existing-ref')
                throw Error('Publication continuation requires the same registered hosted receiver');
            const old = sourcePublicationPredecessor(store, workId, targetId, previousOperationId);
            if (old.grantId !== delegation.existing?.delegationId)
                throw Error('Original hosted publication grant differs');
            predecessor = { id: old.id, commit: old.commit, fingerprint: old.fingerprint, merge: registeredSourcePull(store, targetId, workId) };
        } catch (error) {
            holds.push(error instanceof Error ? error.message : 'Previous hosted publication unavailable');
        }
    } else if (originals.length)
        holds.push('An original integration already exists for this work and target; inspect that original instead of allocating another');
    if (targetHolds.length)
        holds.push('Target has unresolved or unavailable original transmission; reconcile its named original first');
    const execution = budgets.find(row => row.kind === 'execution'), resolution = budgets.find(row => row.kind === 'resolution');
    if (!execution || execution.consumed + execution.reserved >= execution.lim)
        holds.push('Original execution allowance exhausted or unavailable');
    if (!resolution)
        holds.push('Original resolution allowance unavailable');
    const current = {
        delegation, change, execution: execution ?? null, resolution: resolution ?? null, originals: originals.slice(0, 100),
        originalOverflow: originals.length > 100, targetHolds: targetHolds.slice(0, 128), targetHoldOverflow: targetHolds.length > 128,
        gitProfile: gitProfile ? structuredClone(gitProfile) : null,
        ...(previousOperationId === undefined ? {} : { previousOperationId, predecessor })
    };
    return { ...current, holds, eligible: holds.length === 0, contextFingerprint: hash(current) };
}
