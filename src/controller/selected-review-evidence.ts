import { encodeSelectedReviewEvidence, decodeSelectedReviewEvidence, type SelectedReviewTransport } from '../workflow/selected-review-transport.js';
import { sourceScopeVersion } from '../workflow/source-scope.js';
import { historicalRoleInputBody } from '../workflow/role-input.js';
import { readRolePromptAdmission } from '../workflow/role-prompt-admission.js';
import { isNativeCheckpoint } from '../workflow/native-role-records.js';
import { parseUniqueJson } from '../workflow/json.js';
import { readSelectedRoleOutput } from './history.js';
import { parseRoleOutput } from '../workflow/protocol.js';
import { exposureIssues } from '../workflow/exposure.js';
import type { InputBundle, PlanProposal, SourceExposure } from '../workflow/types.js';
import { hash } from './change-files.js';
import { sha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';
export const REVIEW_EVIDENCE_LIMITS = Object.freeze({ rawBytes: 128 * 1024, serializedBytes: 256 * 1024, references: 64, scopeRanges: 4096 });
export function reviewEvidenceHold(reason: string): never {
    throw new Error(`SELECTED_REVIEW_EVIDENCE_UNAVAILABLE: ${reason}; restore the exact current selected reviewer/native record or perform an explicitly authorized fresh review; no evidence omitted`);
}
const requireEvidence = (value: unknown, reason: string): void => {
    if (!value)
        reviewEvidenceHold(reason);
};

type ReviewPosition = Pick<PlanProposal['verification']['reviewRoles'][number], 'key' | 'purpose' | 'requiredPaths'>;

/** Historical plans recorded only a reviewer key. Keep the original assignment defaults. */
export function reviewPosition(position: ReviewPosition | string): ReviewPosition {
    return typeof position === 'string' ? { key: position, purpose: 'general', requiredPaths: [] } : position;
}

/** These recorded facts alone cannot establish native correspondence or source coverage. */
export function validReviewText(raw: unknown): raw is string {
    return typeof raw === 'string' && Buffer.from(raw, 'utf8').toString('utf8') === raw &&
        Buffer.byteLength(raw) <= REVIEW_EVIDENCE_LIMITS.rawBytes;
}

export function completeReviewFinal(metadata: Record<string, unknown>) {
    return metadata.terminal === 'complete' && metadata.rawFinalTruncated === false && metadata.omittedFindingCount === 0 &&
        Array.isArray(metadata.issues) && metadata.issues.length === 0;
}

export function recordedReviewProtocol(raw: string, expected: unknown) {
    const parsed = parseRoleOutput(raw, 'reviewer');
    return parsed.value && parsed.issues.length === 0 && hash(parsed.value) === hash(expected) ? parsed.value : null;
}

/** Pure projection of host-retained records. Only Changes supplies actual rows/native entries/bundle. */
function projectSelectedReviewInner(input: {
    workId: string;
    epoch: number;
    generation: number;
    versions: Record<string, string | null>;
    reviewKey: string;
    purpose: string;
    requiredPaths: readonly string[];
    launch: any;
    run: any;
    outputs: any[];
    entries: any[];
    bundle: InputBundle;
}) {
    const { launch, run, outputs, entries, bundle } = input;
    requireEvidence(launch && run && outputs.length <= REVIEW_EVIDENCE_LIMITS.references, 'missing launch/run or output roster exceeds64');
    const ld = JSON.parse(launch.data), rd = JSON.parse(run.data);
    requireEvidence(launch.work === input.workId && run.work === input.workId && launch.run === run.id && launch.epoch === input.epoch &&
        run.epoch === input.epoch && run.generation === input.generation,
        'foreign/stale work or epoch');
    requireEvidence(launch.role === 'reviewer' && launch.status === 'COMPLETE' && ld.stage === 'fresh-review' && ld.reviewKey === input.reviewKey &&
        ld.purpose === input.purpose && hash(ld.requiredPaths) === hash(input.requiredPaths) && hash(ld.inputVersions) === hash(input.versions),
        'wrong reviewer/roster/current tuple');
    requireEvidence(run.phase === 'SETTLED' && run.reservation === 'consumed' && ld.cleanup === 'removed' && rd.cleanup === 'removed',
        'review run not settled/consumed/removed');
    const selected = outputs.filter(o => o.launch === launch.id && o.status === 'usable');
    requireEvidence(selected.length === 1, 'selected usable final missing or ambiguous');
    const output = selected[0], metadata = JSON.parse(output.data), raw = output.raw;
    requireEvidence(validReviewText(raw), 'raw unsupported or exceeds128KiB');
    requireEvidence(completeReviewFinal(metadata), 'selected final incomplete/known loss/validation issues');
    requireEvidence(rd.historyRef && ld.historyRef === rd.historyRef && metadata.historyRef === rd.historyRef && rd.nativeSessionId &&
        ld.nativeSessionId === rd.nativeSessionId && rd.nativeCheckpoint?.sessionId === rd.nativeSessionId,
        'native history/session/checkpoint mismatch');
    const checkpoint = rd.nativeCheckpoint;
    requireEvidence(isNativeCheckpoint(checkpoint), 'native checkpoint shape unavailable');
    requireEvidence(typeof metadata.nativeEntryId === 'string', 'selected native entry missing');
    requireEvidence(readSelectedRoleOutput(entries, {
        entryId: metadata.nativeEntryId, sessionId: rd.nativeSessionId, launchId: launch.id, role: 'reviewer',
        checkpointLeafId: checkpoint.leafId, nativeIntent: ld.nativeRoleIntent, stage: 'fresh-review', strictLegacyBlocks: true
    }, metadata.nativeSource) === raw, 'native raw differs from selected source');
    // New assessment coordinates must stay bound to the actual original input,
    // including when a stored declaration is lost. Legacy inputs keep their
    // existing proof requirements and LF-fragment semantics.
    const user = entries.find(entry => entry.type === 'message' && entry.message.role === 'user')?.message.content;
    const text = typeof user === 'string' ? user : Array.isArray(user) && user.length === 1 && user[0].type === 'text' ? user[0].text : null;
    const body = typeof text === 'string' ? historicalRoleInputBody(text, 'reviewer') : null;
    const originalContext = body ? (parseUniqueJson(body) as { context?: Record<string, unknown> }).context ?? {} : {};
    const promptAdmission = readRolePromptAdmission(ld)?.maximumBytes;
    requireEvidence(promptAdmission === readRolePromptAdmission(originalContext)?.maximumBytes &&
        promptAdmission === readRolePromptAdmission(bundle.context)?.maximumBytes &&
        (promptAdmission === undefined || text !== null && Buffer.byteLength(text) <= promptAdmission),
        'original role prompt resource declaration changed or unavailable');
    const scopeVersion = sourceScopeVersion(ld);
    requireEvidence(scopeVersion === sourceScopeVersion(bundle.context) && scopeVersion === sourceScopeVersion(originalContext) &&
        (scopeVersion !== 2 || body !== null),
        'original source scope declaration changed or unavailable');
    const protocol = recordedReviewProtocol(raw, metadata.protocol);
    if (!protocol) reviewEvidenceHold('raw/protocol validation mismatch');
    const assessedScope = protocol.assessedScope, exposures = metadata.exposures as SourceExposure[];
    requireEvidence(Array.isArray(exposures) && exposures.length <= REVIEW_EVIDENCE_LIMITS.scopeRanges &&
        assessedScope.length <= REVIEW_EVIDENCE_LIMITS.scopeRanges && bundle.requiredScope.length <= REVIEW_EVIDENCE_LIMITS.scopeRanges,
        'scope/exposure ranges exceed4096');
    for (const exposure of exposures) {
        const source = bundle.sources.find(s => s.id === exposure.sourceId);
        requireEvidence(source && exposure.launchId === launch.id && exposure.version === source.version && exposure.side === source.side &&
            exposure.path === source.path && exposure.sourceSha256 === source.sha256 && ['prompt', 'read'].includes(exposure.producer),
            'foreign exposure/source');
        const lines = source!.content.split('\n');
        requireEvidence(Number.isSafeInteger(exposure.startLine) && Number.isSafeInteger(exposure.endLine) && exposure.startLine >= 1 &&
            exposure.endLine >= exposure.startLine && exposure.endLine <= lines.length &&
            sha256(lines.slice(exposure.startLine - 1, exposure.endLine).join('\n')) === exposure.rangeSha256,
            'exposure range differs');
    }
    requireEvidence(exposureIssues(assessedScope, bundle.requiredScope, bundle, exposures).length === 0, 'assessed/required scope unsupported');
    return {
        reviewKey: input.reviewKey, purpose: input.purpose, requiredPaths: input.requiredPaths,
        launchId: launch.id, runId: run.id, outputId: output.id, epoch: input.epoch, generation: input.generation, inputVersions: input.versions,
        validation: {
            launchStatus: launch.status, outputStatus: output.status, terminal: metadata.terminal,
            rawFinalTruncated: metadata.rawFinalTruncated, omittedFindingCount: metadata.omittedFindingCount, issues: metadata.issues
        },
        native: {
            sessionId: rd.nativeSessionId,
            checkpoint: { sessionId: checkpoint.sessionId, leafId: checkpoint.leafId, bytes: checkpoint.bytes, sha256: checkpoint.sha256 },
            selectedEntryId: metadata.nativeEntryId,
            proof: 'Original nativeEntries validated owned run checkpoint/session and exact selected native final; no private history path exposed'
        },
        raw, rawSha256: sha256(raw), rawUtf8Bytes: Buffer.byteLength(raw), requiredScope: bundle.requiredScope, assessedScope,
        exposures: exposures.map(e => ({
            launchId: e.launchId, sourceId: e.sourceId, version: e.version, side: e.side, path: e.path,
            startLine: e.startLine, endLine: e.endLine, sourceSha256: e.sourceSha256, rangeSha256: e.rangeSha256, producer: e.producer,
            ...(e.toolCallId === undefined ? {} : { toolCallId: e.toolCallId })
        }))
    };
}
export function projectSelectedReview(input: Parameters<typeof projectSelectedReviewInner>[0]) {
    try {
        return projectSelectedReviewInner(input);
    }
    catch (error) {
        if (error instanceof Error && error.message.startsWith('SELECTED_REVIEW_EVIDENCE_UNAVAILABLE:'))
            throw error;
        reviewEvidenceHold('malformed selected review/native/scope record');
    }
}
type Review = ReturnType<typeof projectSelectedReview>;
type SelectedEvidence = { version: number; semantics: string; binding: string; reviews: Review[] };
type EncodedEvidence = ReturnType<typeof encodeSelectedReviewEvidence>;
export function boundSelectedReviews(binding: string, reviews: Review[]): SelectedEvidence;
export function boundSelectedReviews(binding: string, reviews: Review[], transport: SelectedReviewTransport | undefined): SelectedEvidence | EncodedEvidence;
export function boundSelectedReviews(binding: string, reviews: Review[], transport?: SelectedReviewTransport): SelectedEvidence | EncodedEvidence {
    if (reviews.length > REVIEW_EVIDENCE_LIMITS.references)
        reviewEvidenceHold('selected review references exceed64');
    const evidence = {
        version: 1,
        semantics: 'Verbatim actual current selected independent reviews; epoch/generation are original producer provenance, not current action authority, a host verdict or automatic repair authority',
        binding, reviews
    };
    if (transport) {
        const wire = encodeSelectedReviewEvidence(evidence, transport);
        decodeSelectedReviewEvidence(wire, transport);
        return wire;
    }
    if (jsonByteLength(evidence) > REVIEW_EVIDENCE_LIMITS.serializedBytes)
        reviewEvidenceHold('complete projection exceeds256KiB');
    return evidence;
}
