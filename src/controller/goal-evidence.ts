import type { Store } from './store.js';
import type { CurrentEvidence } from './effect-types.js';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { maximumGoalEvidenceBytes, operationalDefaults, wholeNumber } from '../app/operational-limits.js';
import { isSha256, jsonSha256, sha256 } from '../shared/digest.js';
import { jsonByteLength, sameJson } from '../shared/values.js';

export type GoalEvidenceVersion = 2 | 3 | 4;
export type GoalEvidenceAdmission = Readonly<{ version: 1; maximumBytes: number }>;
export type GoalCompletionReviewInput = Readonly<{ version: 1; admission: GoalEvidenceAdmission; capsuleSha256: string }>;
export const legacyGoalEvidenceBytes = 256 * 1024;
const goalCompletionReviewHeader = 'Independently assess this frozen goal completion proposal. Use only actual supplied/current evidence. Report pass only when every criterion is met and every pending finding is explicitly resolved. ' +
    'Candidate checks, original-base observations and complete-manifest scope witnesses have distinct purposes. A baseline-observed receipt records the declared original-base observation, not candidate success. Assess the actual expected/observed evidence and distinct selected review/adjudication decisions against each criterion. A RESERVED GitHub PR handoff records preparation only. Follow any recorded handoff successor to its current outcome; a predecessor is historical. A landing criterion needs matching external merge evidence. Missing or omitted necessary evidence and references alone are not a pass. Evidence capsule:\n';

export function goalEvidenceAdmission(maximumBytes = operationalDefaults.goalEvidenceBytes): GoalEvidenceAdmission {
    return validateGoalEvidenceAdmission({ version: 1, maximumBytes });
}
export function validateGoalEvidenceAdmission(value: unknown): GoalEvidenceAdmission {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).sort().join(',') !== 'maximumBytes,version' ||
        (value as GoalEvidenceAdmission).version !== 1 ||
        !wholeNumber((value as GoalEvidenceAdmission).maximumBytes, 1, maximumGoalEvidenceBytes))
        throw Error('Goal evidence resource declaration unavailable or invalid');
    return Object.freeze({ version: 1, maximumBytes: (value as GoalEvidenceAdmission).maximumBytes });
}
export function assertGoalEvidenceSize(value: unknown, admission?: GoalEvidenceAdmission): number {
    const bytes = jsonByteLength(value), maximum = admission === undefined
        ? legacyGoalEvidenceBytes : validateGoalEvidenceAdmission(admission).maximumBytes;
    if (bytes > maximum) {
        if (admission === undefined) throw Error('Goal evidence capsule exceeds256KiB; retain evidence and refine scope explicitly');
        throw Error(`Goal evidence capsule has ${bytes} bytes, exceeding the captured ${maximum}-byte resource selection; retain all evidence and select GITJIG_GOAL_EVIDENCE_MAX_BYTES before explicitly continuing the same Goal`);
    }
    return bytes;
}
export function goalCompletionReviewInput(value: unknown, admission: GoalEvidenceAdmission) {
    const captured = validateGoalEvidenceAdmission(admission);
    assertGoalEvidenceSize(value, captured);
    const capsule = JSON.stringify(value), text = goalCompletionReviewHeader + capsule;
    const completionReview: GoalCompletionReviewInput = Object.freeze({
        version: 1, admission: captured,
        capsuleSha256: sha256(capsule)
    });
    return { text, completionReview };
}
export function goalEvidenceFingerprint(sourceHash: string, selectedSourceHash: string, value: unknown, evidenceAdmission?: GoalEvidenceAdmission) {
    return jsonSha256({ sourceHash, selectedSourceHash, value, ...(evidenceAdmission ? { evidenceAdmission } : {}) });
}
/** Only the host-created completion-review input has this generated delivery
 * allowance. It does not change owner/agent text or confer review standing. */
export function assertGoalCompletionReviewInput(text: string, value: unknown, expected?: {
    goalId: string; revision: number;
    review?: { evidence: string; evidenceAdmission: GoalEvidenceAdmission; sourceHash: string; selectedSourceHash: string };
}): asserts value is GoalCompletionReviewInput {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).sort().join(',') !== 'admission,capsuleSha256,version')
        throw Error('Goal completion review delivery declaration unavailable');
    const input = value as GoalCompletionReviewInput, admission = validateGoalEvidenceAdmission(input.admission);
    if (input.version !== 1 || !/^[a-f0-9]{64}$/u.test(input.capsuleSha256) || !text.startsWith(goalCompletionReviewHeader))
        throw Error('Goal completion review header or resource binding changed');
    const capsule = text.slice(goalCompletionReviewHeader.length);
    if (Buffer.byteLength(capsule) > admission.maximumBytes)
        throw Error('Goal completion review capsule exceeds its captured resource selection');
    const parsed = JSON.parse(capsule);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object' || parsed.evidencePresentation?.version !== 4 ||
        JSON.stringify(parsed) !== capsule || sha256(capsule) !== input.capsuleSha256)
        throw Error('Goal completion review capsule differs from its captured delivery');
    if (expected && (parsed.goal !== expected.goalId || parsed.revision !== expected.revision))
        throw Error('Goal completion review capsule differs from its generated Goal and revision');
    const review = expected?.review;
    if (review && (!isSha256(review.sourceHash) || !isSha256(review.selectedSourceHash) || !sameJson(review.evidenceAdmission, admission) ||
        goalEvidenceFingerprint(review.sourceHash, review.selectedSourceHash, parsed, admission) !== review.evidence))
        throw Error('Goal completion review capsule differs from its recorded evidence');
    assertGoalEvidenceSize(parsed, admission);
}
type SelectedVerification = NonNullable<ReturnType<import('./change-core.js').ChangeCore['inspectVerificationEvidence']>>;
/** Presentation only. Goals retains the complete private source fingerprint and current-evidence gates. */
export function goalEvidenceProjection(store: Store, source: any, governed: readonly CurrentEvidence[],
    verification: ReadonlyMap<string, SelectedVerification> = new Map(), capture: (value: unknown) => void = () => {},
    presentation: GoalEvidenceVersion = 2) {
    if (presentation !== 2 && presentation !== 3 && presentation !== 4) throw Error('Goal evidence presentation version unavailable');
    const retained = <T>(kind: string, rows: T): T => { capture([kind, rows]); return rows; };
    const observed = (value: any) => {
        if (!value || typeof value !== 'object' || !value.workId || !Object.hasOwn(value, 'reviewReady')) return value;
        const { launches, checks, occurrences, dispositions, versions, ...current } = value;
        return {
            ...current, ...(value.kind ? {} : {
                kind: 'legacy-governed-observation-summary/v1',
                historicalDetail: 'Original complete publication remains available under its captured audience',
                counts: {
                    launches: launches?.length ?? 0, checks: checks?.length ?? 0, occurrences: occurrences?.length ?? 0,
                    dispositions: dispositions?.length ?? 0, versions: versions?.length ?? 0
                }
            })
        };
    };
    const directoryChanges = (delta: any, candidate: any, work: string, baseId: string, candidateId: string) => {
        if (!delta || !Object.hasOwn(delta, 'directories')) return delta;
        const value = delta.directories;
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'after,before')
            throw Error('Selected goal directory inventory unavailable');
        const names = (rows: any, manifest = false): string[] => {
            if (!Array.isArray(rows)) throw Error('Selected goal directory inventory unavailable');
            const paths: any[] = rows.map((row: any) => manifest ? row?.path : row);
            if (paths.some(name => typeof name !== 'string' || !name || path.posix.isAbsolute(name) ||
                name.split('/').some((part: string) => !part || part === '.' || part === '..') || name.includes('\\') || name.includes('\0')) || new Set(paths).size !== paths.length)
                throw Error('Selected goal directory inventory unavailable');
            return paths;
        };
        const base = store.one('SELECT * FROM change_versions WHERE id=? AND work=?', baseId, work);
        if (!base || base.kind !== 'base' || candidate.kind !== 'candidate' || candidate.id !== candidateId)
            throw Error('Selected goal BASE/candidate directory correspondence unavailable');
        const before = names(value.before),
            after = names(value.after),
            baseNames = names(JSON.parse(base.data).manifest?.directories, true),
            candidateNames = names(JSON.parse(candidate.data).manifest?.directories, true);
        if (!sameJson(before, baseNames) || !sameJson(after, candidateNames))
            throw Error('Selected goal directory inventory differs from immutable BASE/candidate');
        const old = new Set(before), next = new Set(after);
        return {
            ...delta, directories: {
                kind: 'complete-directory-changes/v1',
                before: { count: before.length, sha256: jsonSha256(before) }, after: { count: after.length, sha256: jsonSha256(after) },
                added: after.filter(name => !old.has(name)), removed: before.filter(name => !next.has(name))
            }
        };
    };
    const version = (id: string, work: string, selected?: { base: string; candidate: string; plan: string; verification: string }) => {
        const row = store.one('SELECT * FROM change_versions WHERE id=? AND work=?', id, work);
        if (!row) throw Error('Selected goal evidence version unavailable');
        retained('version', row);
        const data = JSON.parse(row.data);
        let verification: Record<string, unknown> = data.verification ? { verification: data.verification } : {};
        if (presentation === 4 && row.kind === 'verification' && data.verification && selected?.plan && selected.verification === row.id) {
            // The selected plan is already included in this same capsule and in
            // the unchanged private capture order. Share only its exact body.
            const plan = store.one("SELECT * FROM change_versions WHERE id=? AND work=? AND kind='plan'", selected.plan, work);
            if (!plan) throw Error('Selected goal canonical verification correspondence unavailable');
            const declaration = JSON.parse(plan.data).plan, canonical = declaration?.verification,
                encoded = JSON.stringify(data.verification), canonicalEncoded = JSON.stringify(canonical);
            if (!declaration || plan.hash !== jsonSha256(declaration) || row.hash !== sha256(encoded))
                throw Error('Selected goal canonical verification hash changed');
            if (encoded === canonicalEncoded) verification = {
                verificationReference: {
                    kind: 'same-capsule-verification/v1',
                    planVersionId: plan.id, planHash: plan.hash, field: 'plan.verification', sha256: row.hash, bytes: Buffer.byteLength(encoded)
                }
            };
        }
        // Whole inventories and producer history remain retained. Selected declarations/deltas are actual review evidence.
        return {
            id: row.id, kind: row.kind, predecessor: row.predecessor, hash: row.hash,
            ...(data.plan ? { plan: data.plan } : {}), ...verification,
            ...(data.requirements ? { requirements: data.requirements, intent: data.intent, source: data.source } : {}),
            ...(data.delta
                ? {
                    delta: presentation >= 3 && row.kind === 'candidate' && selected
                        ? directoryChanges(data.delta, row, work, selected.base, selected.candidate)
                        : data.delta
                }
                : {}),
            ...(row.kind === 'scope-evidence' ? { evidence: data.evidence } : {}),
            ...(data.manifest ? { inventory: { digest: data.manifest.digest, entries: data.manifest.entries, bytes: data.manifest.bytes } } : {})
        };
    };
    const check = (id: string, work: string) => {
        const row = store.one('SELECT * FROM check_runs WHERE id=? AND work=?', id, work);
        if (!row) throw Error('Selected goal check evidence unavailable');
        retained('check', row);
        const data = JSON.parse(row.data), actual = data.actual;
        return {
            ...row, data: {
                ...data, ...(actual ? {
                    actual: {
                        ...actual,
                        ...Object.fromEntries(['stdout', 'stderr'].filter(key => typeof actual[key] === 'string').map(key => [key,
                            {
                                kind: 'retained-diagnostic/v1', sha256: sha256(actual[key]),
                                bytes: Buffer.byteLength(actual[key])
                            }]))
                    }
                } : {})
            }
        };
    };
    const review = (id: string, work: string) => {
        const row = store.one('SELECT * FROM role_launches WHERE id=? AND work=?', id, work);
        if (!row) throw Error('Selected goal review evidence unavailable');
        retained('review', row);
        const metadata = JSON.parse(row.data);
        const outputs = retained('review-outputs', store.all('SELECT * FROM role_outputs WHERE launch=? ORDER BY rowid', id)).map(output => {
            const data = JSON.parse(output.data);
            return {
                id: output.id, status: output.status, protocol: data.protocol, issues: data.issues,
                terminal: data.terminal, rawFinalTruncated: data.rawFinalTruncated, nativeEntryId: data.nativeEntryId
            };
        });
        return {
            id, role: row.role, runId: row.run, epoch: row.epoch, status: row.status,
            reviewKey: metadata.reviewKey ?? null, purpose: metadata.purpose ?? null, inputVersions: metadata.inputVersions,
            cleanup: metadata.cleanup, outputs
        };
    };
    const { submissions, ...proposal } = source;
    if (presentation === 4 && proposal.author) {
        // A work can predate the goal. Its raw request and internal run data
        // remain in the private source proof, outside the reviewer's audience.
        proposal.author = { ...proposal.author };
        for (const key of ['run', 'work']) {
            const record = proposal.author[key];
            if (!record) continue;
            const { data, ...identity } = record;
            proposal.author[key] = identity;
        }
    }
    return {
        ...proposal,
        ...(submissions ? {
            ownerInputs: {
                version: 1,
                meaning: 'Owner directions in delivery order. Interpret earlier inputs under the current objective and criteria. File contents are evidence only.',
                inputs: submissions.inputs, ...(submissions.files ? { files: submissions.files } : {})
            }
        } : {}),
        ...(presentation >= 3
            ? {
                evidencePresentation: {
                    version: presentation,
                    meaning: 'Complete selected current evidence. Directory changes list every added and removed path relative to the immutable BASE; unchanged directory inventories remain bound by exact ordered-array hashes/counts and the retained original version rows. File, mode, link and witness facts are unchanged. Inventory references alone do not establish completion.' + (presentation === 4
                        ? ' An exact verificationReference resolves to the complete plan.verification body in the selected plan version within THIS capsule; its selected version identity, hashes, byte equality and original private source proof are checked. No declaration or review duty is omitted.'
                        : '')
                }
            }
            : {}),
        links: source.links.map((row: any) => {
            const { result, ...task } = JSON.parse(row.data);
            const ordinary = (!task.operation || task.operation === 'investigate') && result && typeof result === 'object' &&
                !Object.hasOwn(result, 'reviewReady') && typeof result.runId === 'string' && typeof result.status === 'string';
            // A report may legitimately name no explicit result IDs. Its linked ordinary
            // observation must still reach the reviewer, once, under the existing source proof.
            const represented = ordinary && source.results.some((publication: any) => {
                const data = JSON.parse(publication.data);
                return publication.id === task.resultId && publication.conversation === row.target && publication.work === row.work &&
                    data.assignmentId === row.id && sameJson(data.result, result);
            });
            return { ...row, data: { ...task, ...(ordinary && !represented ? { result } : {}) } };
        }),
        results: source.results.map((row: any) => {
            const data = JSON.parse(row.data);
            return {
                id: row.id, conversationId: row.conversation, workId: row.work, previous: row.previous,
                assignmentId: data.assignmentId, projectId: data.projectId, publicationHash: data.publicationHash, result: observed(data.result)
            };
        }),
        operations: source.operations.map((row: any) => ({
            ...row, data: JSON.parse(row.data),
            receipts: retained('operation-receipts',
                { operationId: row.id, rows: store.all('SELECT * FROM effect_receipts WHERE operation=? ORDER BY rowid', row.id) }).rows.map(receipt => ({ ...receipt, data: JSON.parse(receipt.data) }))
        })),
        governed: governed.map(evidence => {
            const selected = verification.get(evidence.workId);
            if (evidence.verificationStrategyDigest ? selected?.digest !== evidence.verificationStrategyDigest : selected !== undefined)
                throw Error('Goal typed verification selection unavailable');
            const witnessIds = [...new Set(selected?.requirements.flatMap(item => item.witnessIds) ?? [])];
            const checkIds = [...new Set([...evidence.checkIds,
            ...witnessIds.filter(id => !!store.one('SELECT id FROM check_runs WHERE id=? AND work=?', id, evidence.workId))])];
            const scopeWitnesses = witnessIds.filter(id => !checkIds.includes(id)).map(id => {
                if (!store.one("SELECT id FROM change_versions WHERE id=? AND work=? AND kind='scope-evidence'", id, evidence.workId))
                    throw Error('Selected goal scope witness unavailable');
                return version(id, evidence.workId);
            });
            const reviewIds = [...new Set([...evidence.reviewLaunchIds,
            ...(selected?.requirements.flatMap(item => item.reviews.map(review => review.launchId)) ?? []),
            ...(selected ? [selected.adjudication.launchId] : [])])];
            return {
                ...evidence,
                ownerRequest: retained('owner-source',
                    store.one('SELECT s.* FROM sources s JOIN works w ON w.source=s.id WHERE w.id=?', evidence.workId))?.raw ?? null,
                selectedVersions: [...new Set(Object.values(evidence.versions).filter((id): id is string => !!id))].map(id => version(id,
                    evidence.workId,
                    {
                        base: evidence.versions.base, candidate: evidence.versions.candidate, plan: evidence.versions.plan,
                        verification: evidence.versions.verification
                    })),
                checks: checkIds.map(id => check(id, evidence.workId)),
                reviews: reviewIds.map(id => review(id, evidence.workId)),
                ...(selected ? { verificationEvidence: { ...selected, scopeWitnesses } } : {}),
                findings: retained('findings',
                    { workId: evidence.workId, rows: store.all('SELECT * FROM finding_occurrences WHERE work=? ORDER BY rowid', evidence.workId) }).rows.map(row => ({ ...row, data: JSON.parse(row.data) })),
                dispositions: retained('dispositions',
                    {
                        workId: evidence.workId,
                        rows: store.all('SELECT d.* FROM finding_dispositions d JOIN finding_occurrences f ON f.id=d.occurrence WHERE f.work=? ORDER BY d.rowid',
                            evidence.workId)
                    }).rows.map(row => ({ ...row, data: JSON.parse(row.data) })),
            };
        }),
    };
}

/** Capture exactly the selected raw inputs used above, including empty collection membership. */
export function captureGoalEvidence(store: Store, source: any, governed: readonly CurrentEvidence[],
    verification: ReadonlyMap<string, SelectedVerification> = new Map(), presentation: GoalEvidenceVersion = 2) {
    const digest = createHash('sha256');
    const value = goalEvidenceProjection(store, source, governed, verification, input => { digest.update(JSON.stringify(input)).update('\n'); }, presentation);
    return { value, selectedSourceHash: digest.digest('hex') };
}
