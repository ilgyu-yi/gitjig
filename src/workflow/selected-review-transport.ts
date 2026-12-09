import { createHash } from 'node:crypto';
import { maximumRolePromptBytes, wholeNumber } from '../app/operational-limits.js';
import { parseUniqueJson } from './json.js';
import { restoreMetadataIdentities } from './metadata-identities.js';
import { readRolePromptAdmission } from './role-prompt-admission.js';
import type { Role } from './types.js';

const legacyWireLimit = 256 * 1024;
const legacyLogicalLimit = 2 * 1024 * 1024;
const logicalReviewLimit = 32 * 1024 * 1024;
const rangeLimit = 4096;
const arrayLimit = 262144;

export type SelectedReviewTransport = Readonly<{ version: 2 } | { version: 3; maximumBytes: number }>;
const legacyTransport: SelectedReviewTransport = Object.freeze({ version: 2 });

type Review = Record<string, unknown> & { launchId: string };
type ReviewEnvelope = Record<string, unknown> & { semantics: string; binding: string };
type SourceSide = 'base' | 'candidate';
type ExposureProducer = 'prompt' | 'read';
type SourceTuple = [sourceId: string, version: string, side: SourceSide, path: string, sourceSha256: string];
type ExposureRow = [
    sourceIndex: number, startLine: number, endLine: number, rangeSha256: string, producer: ExposureProducer,
    ...toolCall: [present: 0] | [present: 1, id: string],
];

const reviewFields = ['version', 'semantics', 'binding', 'reviews'];
const wireFields = [...reviewFields, 'logicalSha256'];
const exposureFields = ['launchId', 'sourceId', 'version', 'side', 'path', 'startLine', 'endLine', 'sourceSha256', 'rangeSha256', 'producer'];
const exposureFieldsWithToolCall = [...exposureFields, 'toolCallId'];

function isObject(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
function hasExactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
    return isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function isDenseArray(value: unknown): value is unknown[] {
    if (!Array.isArray(value) || value.length > arrayLimit || Object.keys(value).length !== value.length) return false;
    for (let index = 0; index < value.length; index++) if (!Object.hasOwn(value, index)) return false;
    return true;
}
const isText = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 32768;
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const isSide = (value: unknown): value is SourceSide => value === 'base' || value === 'candidate';
const isProducer = (value: unknown): value is ExposureProducer => value === 'prompt' || value === 'read';
const isToolCall = (value: unknown): value is string => typeof value === 'string' && Buffer.byteLength(value) <= 32768;

function sortedJson(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sortedJson);
    if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedJson(value[key])]));
    return value;
}
const canonical = (value: unknown) => JSON.stringify(sortedJson(value));
const digest = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');

function invalid(): never {
    throw Error('SELECTED_REVIEW_EVIDENCE_UNAVAILABLE: original selected-review transport unavailable or changed; no evidence omitted');
}
function transportLimits(profile: SelectedReviewTransport) {
    if (profile.version === 2) return { wireLimit: legacyWireLimit, logicalLimit: legacyLogicalLimit };
    if (profile.version !== 3 || !wholeNumber(profile.maximumBytes, 1, maximumRolePromptBytes)) invalid();
    return { wireLimit: profile.maximumBytes, logicalLimit: logicalReviewLimit };
}
export function readSelectedReviewTransport(role: Role | undefined, context: Record<string, unknown>): SelectedReviewTransport | undefined {
    if (!Object.hasOwn(context, 'selectedReviewEvidenceInput')) return undefined;
    const declaration = context.selectedReviewEvidenceInput;
    if (role !== 'adjudicator' || context.stage !== 'review-adjudication' || !hasExactKeys(declaration, ['version'])) invalid();
    if (declaration.version === 2) return legacyTransport;
    const admission = readRolePromptAdmission(context);
    if (declaration.version !== 3 || !admission) invalid();
    return { version: 3, maximumBytes: admission.maximumBytes };
}

/** Measure JSON before cloning/stringifying or expanding shared rows. */
function jsonBytes(value: unknown, limit: number, exceeds = invalid): number {
    let used = 0;
    const active = new Set<object>();
    function add(count: number) {
        used += count;
        if (used > limit) exceeds();
    }
    function measureString(text: string) {
        if (Buffer.byteLength(text) > limit) exceeds();
        add(Buffer.byteLength(JSON.stringify(text)));
    }
    function visit(node: unknown, depth: number) {
        if (depth > 100) invalid();
        if (node === null) { add(4); return; }
        if (typeof node === 'string') { measureString(node); return; }
        if (typeof node === 'number') {
            if (!Number.isFinite(node)) invalid();
            add(String(node).length);
            return;
        }
        if (typeof node === 'boolean') { add(node ? 4 : 5); return; }
        if ((!isObject(node) && !Array.isArray(node)) || active.has(node) || Object.getOwnPropertySymbols(node).length) invalid();
        active.add(node);
        if (Array.isArray(node)) {
            if (node.length > limit || !isDenseArray(node)) invalid();
            add(2 + Math.max(0, node.length - 1));
            for (const item of node) visit(item, depth + 1);
        } else {
            const keys = Object.keys(node);
            add(2 + Math.max(0, keys.length - 1));
            for (const key of keys) {
                measureString(key);
                add(1);
                visit(node[key], depth + 1);
            }
        }
        active.delete(node);
    }
    visit(value, 0);
    return used;
}
function wireBytes(wire: unknown, profile: SelectedReviewTransport, limit: number): number {
    return jsonBytes(wire, limit, profile.version === 3 ? () => {
        throw Error(`SELECTED_REVIEW_EVIDENCE_UNAVAILABLE: complete selected-review input exceeds the captured role prompt maximum (${limit} bytes). Inspect the original review and select a larger GITJIG_ROLE_PROMPT_MAX_BYTES before an authorized continuation.`);
    } : undefined);
}

function reviewWithScopes(value: unknown): Review {
    if (!isObject(value) || !isText(value.launchId) || typeof value.raw !== 'string' || Buffer.byteLength(value.raw) > 128 * 1024 ||
        !isDenseArray(value.requiredScope) || value.requiredScope.length > rangeLimit ||
        !isDenseArray(value.assessedScope) || value.assessedScope.length > rangeLimit) invalid();
    return value as Review;
}
function readEnvelope(value: unknown, version: number, compact: boolean) {
    if (!hasExactKeys(value, compact ? wireFields : reviewFields) || value.version !== version ||
        typeof value.semantics !== 'string' || !isText(value.binding) ||
        (compact && !isHash(value.logicalSha256)) || !isDenseArray(value.reviews) || value.reviews.length > 64) invalid();
    return { body: value as ReviewEnvelope, reviews: value.reviews };
}

function encodeReview(value: unknown): Review & { exposures: { version: 1; sources: SourceTuple[]; rows: ExposureRow[] } } {
    const review = reviewWithScopes(value);
    if (!isDenseArray(review.exposures) || review.exposures.length > rangeLimit) invalid();
    const sources: SourceTuple[] = [];
    const indices = new Map<string, number>();
    const rows = review.exposures.map((exposure): ExposureRow => {
        const hasToolCall = Object.hasOwn(exposure ?? {}, 'toolCallId');
        if (!hasExactKeys(exposure, hasToolCall ? exposureFieldsWithToolCall : exposureFields) || exposure.launchId !== review.launchId) invalid();
        const { sourceId, version, side, path, sourceSha256, rangeSha256, producer, startLine, endLine, toolCallId } = exposure;
        if (!isText(sourceId) || !isText(version) || !isSide(side) || !isText(path) || !isHash(sourceSha256) ||
            !isHash(rangeSha256) || !isProducer(producer) ||
            !wholeNumber(startLine) || !wholeNumber(endLine, startLine) || (hasToolCall && !isToolCall(toolCallId))) invalid();

        const source: SourceTuple = [sourceId, version, side, path, sourceSha256];
        const key = canonical(source);
        let index = indices.get(key);
        if (index === undefined) {
            index = sources.length;
            indices.set(key, index);
            sources.push(source);
        }
        return hasToolCall
            ? [index, startLine, endLine, rangeSha256, producer, 1, toolCallId as string]
            : [index, startLine, endLine, rangeSha256, producer, 0];
    });
    return { ...structuredClone(review), exposures: { version: 1, sources, rows } };
}

/** Share source identities while retaining raw bodies and ordered exposure rows. */
export function encodeSelectedReviewEvidence(value: unknown, profile: SelectedReviewTransport = legacyTransport) {
    const { wireLimit, logicalLimit } = transportLimits(profile);
    const { body, reviews } = readEnvelope(value, 1, false);
    jsonBytes(body, logicalLimit);
    const encodedReviews = reviews.map(encodeReview);
    const wire = { ...structuredClone(body), version: profile.version, reviews: encodedReviews, logicalSha256: digest(body) };
    wireBytes(wire, profile, wireLimit);
    return wire;
}

function exposureSource(launchId: string, [sourceId, version, side, path, sourceSha256]: SourceTuple) {
    return { launchId, sourceId, version, side, path, sourceSha256 };
}
function exposureRange([, startLine, endLine, rangeSha256, producer, present, toolCallId]: ExposureRow) {
    return { startLine, endLine, rangeSha256, producer, ...(present === 1 ? { toolCallId } : {}) };
}

/** Validate and account for the expansion before constructing complete receipts. */
function measureExpandedReview(value: unknown, expandedBytes: number, wireLimit: number, logicalLimit: number) {
    const review = reviewWithScopes(value);
    const exposures = review.exposures;
    if (!hasExactKeys(exposures, ['version', 'sources', 'rows']) || exposures.version !== 1 ||
        !isDenseArray(exposures.sources) || exposures.sources.length > rangeLimit ||
        !isDenseArray(exposures.rows) || exposures.rows.length > rangeLimit) invalid();

    const sources = exposures.sources.map((source): SourceTuple => {
        if (!isDenseArray(source) || source.length !== 5 || !isText(source[0]) || !isText(source[1]) ||
            !isSide(source[2]) || !isText(source[3]) || !isHash(source[4])) invalid();
        return source as SourceTuple;
    });
    const sourceBytes = sources.map(source => jsonBytes(exposureSource(review.launchId, source), logicalLimit));
    expandedBytes -= jsonBytes(exposures, wireLimit);
    expandedBytes += 2 + Math.max(0, exposures.rows.length - 1);
    const rows = exposures.rows.map((row): ExposureRow => {
        if (!isDenseArray(row) || !(row.length === 6 && row[5] === 0 || row.length === 7 && row[5] === 1) ||
            !wholeNumber(row[0], 0, sources.length - 1) || !wholeNumber(row[1]) || !wholeNumber(row[2], row[1]) ||
            !isHash(row[3]) || !isProducer(row[4]) || (row[5] === 1 && !isToolCall(row[6]))) invalid();
        const receipt = row as ExposureRow;
        expandedBytes += sourceBytes[receipt[0]]! + jsonBytes(exposureRange(receipt), logicalLimit) - 1;
        if (expandedBytes > logicalLimit) invalid();
        return receipt;
    });
    return { review, sources, rows, expandedBytes };
}
export function decodeSelectedReviewEvidence(wire: unknown, profile: SelectedReviewTransport = legacyTransport) {
    const { wireLimit, logicalLimit } = transportLimits(profile);
    const { body, reviews } = readEnvelope(wire, profile.version, true);
    let expandedBytes = wireBytes(body, profile, wireLimit) - (jsonBytes({ logicalSha256: body.logicalSha256 }, wireLimit) - 1);
    const measured = reviews.map(review => {
        const result = measureExpandedReview(review, expandedBytes, wireLimit, logicalLimit);
        expandedBytes = result.expandedBytes;
        return result;
    });
    const { logicalSha256, ...header } = body;
    const value = {
        ...structuredClone(header),
        version: 1,
        reviews: measured.map(({ review, sources, rows }) => ({
            ...structuredClone(review),
            exposures: rows.map(row => {
                const { sourceSha256, ...source } = exposureSource(review.launchId, sources[row[0]]!);
                const { startLine, endLine, ...range } = exposureRange(row);
                return { ...source, startLine, endLine, sourceSha256, ...range };
            }),
        })),
    };
    if (digest(value) !== logicalSha256 || canonical(encodeSelectedReviewEvidence(value, profile)) !== canonical(body)) invalid();
    return value;
}

/** Strict JSON entry point for standalone original-wire inspection. */
export function parseSelectedReviewEvidence(text: string, profile?: SelectedReviewTransport) {
    return decodeSelectedReviewEvidence(parseUniqueJson(text), profile);
}

/** Restore shared identities before interpreting the original review envelope. */
function readSelectedReviewInput(role: Role, context: Record<string, unknown>) {
    const restored = restoreMetadataIdentities(role, context);
    const wire = restored.selectedReviewEvidence as any;
    const profile = readSelectedReviewTransport(role, restored);
    if (profile) return { profile, wire, logical: decodeSelectedReviewEvidence(wire, profile) };
    if (wire !== undefined && wire?.version !== 1) invalid();
    return { profile, wire, logical: wire };
}
export function readSelectedReviewEvidence(role: Role, context: Record<string, unknown>) {
    return readSelectedReviewInput(role, context).logical;
}
/** Prospective capture. Absence retains the original v1 interpretation/hash. */
export function selectedReviewEvidenceFootprint(role: Role, context: Record<string, unknown>): string | undefined {
    const input = readSelectedReviewInput(role, context);
    if (!Object.hasOwn(context, 'selectedReviewEvidenceInput')) return undefined;
    return digest(input);
}
