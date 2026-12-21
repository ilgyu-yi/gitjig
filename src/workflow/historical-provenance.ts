import { basename, isAbsolute, join } from 'node:path';
import { indexedJsonRecords, INDEXED_INPUT_EVIDENCE_LIMIT } from './indexed-json.js';
import { isSha256, jsonSha256, sha256 } from '../shared/digest.js';
import { isRecord, sameJson, jsonByteLength } from '../shared/values.js';

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).sort().join(',') === keys.sort().join(',');
const invalid = (): never => { throw Error('Historical producer provenance unavailable or changed'); };
const meaning = 'Known run/session/raw-digest, checkpoint and initial-message size/hash proof details may be read-bound. Missing proof fields mean read-bound, never absent or verified by the reader. Native/user entry IDs, full materialSource, roles/status/epochs/version tuples, presentation modes, all INITIAL source/body/normative memberships and unknown fields remain literal. indexLines maps each producer in order to its exact original full-record locator. Records use the unchanged common census representation, bound by censusSha256, not raw Native messages. Read any needed proof detail or hold; availability proves no comprehension, validity, independence or closure.';
const membershipMeaning = 'Version2 keeps producer/source/role/status/version tuples, materialSource, user entry, source-set correspondence and unknown fields literal. Each producer.readBoundFields contains zero-based positions in readBoundPaths naming its exact omitted original fields; an absent field without that map entry is original absence, and a literal empty array stays empty. Known INITIAL body rosters and normative-membership lists may be read-bound along with custody proof. Read any needed original exposure or normative membership from that exact full record or hold. Decode retrieved index vectors only against the unchanged ordered census/dictionaries bound by censusSha256. No unread field was initially supplied, understood, validated or resolved; never infer old exposure from current claims. indexLines locates unchanged full derived records, not raw Native messages.';
const custodyFields = ['/runId', '/nativeSessionId', '/outputRawSha256', '/checkpoint', '/initialView/textUtf8Bytes', '/initialView/textSha256',
    '/initialView/metadataIdentities/fieldFootprintSha256', '/initialView/workflowCriteria/sha256', '/initialView/workflowCriteria/operatingSha256'];
const membershipFields = ['/initialView/occurrenceIndexes', '/initialView/findingBodySuppliedIndexes', '/initialView/findingBodyOmittedIndexes',
    '/initialView/workflowCriteria/eagerRecordIds', '/initialView/workflowCriteria/readBoundRecordIds',
    '/initialView/workflowCriteria/sharedCurrentRecords'];
const readBoundPaths = [...custodyFields, ...membershipFields];
function fieldAt(value: Record<string, unknown>, path: string): { parent: Record<string, unknown>; key: string } | undefined {
    const parts = path.slice(1).split('/'); let parent = value;
    for (const key of parts.slice(0, -1)) { if (!isRecord(parent[key])) return; parent = parent[key]; }
    return { parent, key: parts.at(-1)! };
}
export interface HistoricalProvenanceManifest {
    version: 1 | 2; kind: 'historical-producer-provenance'; id: string; workId: string; epoch: number;
    role: 'adjudicator'; stage: 'planning-adjudication' | 'review-adjudication'; path: string;
    sha256: string; bytes: number; records: number; arraySha256: string; censusSha256: string;
    encoding: 'utf8-json-chunks-v1'; indexStartLine: 2; indexLines: number;
}
const censusHash = (history: Record<string, unknown>) => jsonSha256({
    present: Object.hasOwn(history, 'censusEncoding') && history.censusEncoding !== undefined,
    value: history.censusEncoding ?? null
});
export function historicalProvenanceInputId(context: Record<string, unknown>): string | undefined {
    if (!Object.hasOwn(context, 'historicalProvenanceInput')) return;
    const value = context.historicalProvenanceInput;
    if ((context.stage !== 'planning-adjudication' && context.stage !== 'review-adjudication') || !isRecord(value) || !exact(value, ['version', 'id']) ||
        !(value.version === 1 || value.version === 2 && context.stage === 'planning-adjudication') || !uuid(value.id)) return invalid();
    return value.id;
}
export function captureHistoricalProvenanceManifest(input: unknown): HistoricalProvenanceManifest {
    const value = input as HistoricalProvenanceManifest;
    if (!isRecord(value) ||
        !exact(value,
            ['version', 'kind', 'id', 'workId', 'epoch', 'role', 'stage', 'path', 'sha256', 'bytes', 'records', 'arraySha256', 'censusSha256',
                'encoding', 'indexStartLine', 'indexLines']) ||
        !(value.version === 1 || value.version === 2 && value.stage === 'planning-adjudication') ||
        value.kind !== 'historical-producer-provenance' || !uuid(value.id) || typeof value.workId !== 'string' || !value.workId.trim() ||
        !Number.isSafeInteger(value.epoch) || value.epoch < 1 ||
        value.role !== 'adjudicator' || (value.stage !== 'planning-adjudication' && value.stage !== 'review-adjudication') ||
        typeof value.path !== 'string' || !isAbsolute(value.path) || basename(value.path) !== `role-provenance-${value.id}.jsonl` ||
        !isSha256(value.sha256) || !isSha256(value.arraySha256) || !isSha256(value.censusSha256) || !Number.isSafeInteger(value.bytes) ||
        value.bytes < 1 || value.bytes > INDEXED_INPUT_EVIDENCE_LIMIT ||
        !Number.isSafeInteger(value.records) || value.records < 1 || value.indexStartLine !== 2 || value.indexLines !== value.records ||
        value.encoding !== 'utf8-json-chunks-v1')
        return invalid();
    return Object.freeze({ ...value });
}
/** Partial delivery is explicit. This never restores unread original proof. */
export function historicalProvenanceManifest(context: Record<string, unknown>): HistoricalProvenanceManifest | undefined {
    const id = historicalProvenanceInputId(context), history = context.historicalPlanningOperands;
    // Unknown legacy keys without the new declaration keep their literal meaning.
    if (!id || !isRecord(history) || !Object.hasOwn(history, 'producerProvenance')) return;
    const view = history.producerProvenance;
    const version = (context.historicalProvenanceInput as { version: 1 | 2 }).version;
    if (!isRecord(view) || !exact(view, version === 2
        ? ['version', 'meaning', 'manifest', 'indexLines', 'readBoundPaths']
        : ['version', 'meaning', 'manifest', 'indexLines']) || view.version !== version ||
        view.meaning !== (version === 2 ? membershipMeaning : meaning) || !Array.isArray(history.producers) || !Array.isArray(view.indexLines))
        return invalid();
    const manifest = captureHistoricalProvenanceManifest(view.manifest), rows = Array.from(history.producers);
    if (manifest.id !== id || manifest.version !== version || manifest.stage !== context.stage || manifest.censusSha256 !== censusHash(history) ||
        rows.length !== manifest.records || view.indexLines.length !== rows.length ||
        new Set(view.indexLines).size !== rows.length ||
        Array.from(view.indexLines).some(line => !Number.isSafeInteger(line) || line < 2 || line >= manifest.records + 2) ||
        rows.some(row => !isRecord(row) || typeof row.outputId !== 'string' || !row.outputId || !isRecord(row.initialView) ||
            ['runId', 'nativeSessionId', 'outputRawSha256'].some(key => Object.hasOwn(row, key)) ||
            ['textUtf8Bytes', 'textSha256'].some(key => Object.hasOwn(row.initialView as Record<string, unknown>, key))) ||
        new Set(rows.map(row => (row as Record<string, unknown>).outputId)).size !== rows.length)
        return invalid();
    if (version === 2 && (!sameJson(view.readBoundPaths, readBoundPaths) || rows.some(row => {
        const fields = (row as Record<string, unknown>).readBoundFields;
        return !Array.isArray(fields) || new Set(fields).size !== fields.length || Array.from(fields).some(index => {
            if (!Number.isSafeInteger(index) || index < 0 || index >= readBoundPaths.length) return true;
            const slot = fieldAt(row as Record<string, unknown>, readBoundPaths[index]!);
            return !slot || Object.hasOwn(slot.parent, slot.key);
        });
    }))) return invalid();
    return manifest;
}
function header(producer: unknown): Record<string, unknown> | undefined {
    if (!isRecord(producer) ||
        !['outputId', 'launchId', 'nativeEntryId', 'role', 'stage', 'producerStatus', 'launchStatus', 'runId', 'nativeSessionId'].every(key => typeof producer[key] === 'string' && !!producer[key]) ||
        !isSha256(producer.outputRawSha256) || !isRecord(producer.initialView) || typeof producer.initialView.userEntryId !== 'string' ||
        !producer.initialView.userEntryId ||
        !Number.isSafeInteger(producer.initialView.textUtf8Bytes) || (producer.initialView.textUtf8Bytes as number) < 0 ||
        !isSha256(producer.initialView.textSha256))
        return;
    const result = structuredClone(producer), initial = result.initialView as Record<string, unknown>;
    for (const key of ['runId', 'nativeSessionId', 'outputRawSha256']) delete result[key];
    const checkpoint = result.checkpoint;
    // Unknown checkpoint fields are never deleted or assigned new meaning.
    if (isRecord(checkpoint) && exact(checkpoint, ['sessionId', 'leafId', 'bytes', 'sha256']) && typeof checkpoint.sessionId === 'string' &&
        checkpoint.sessionId && typeof checkpoint.leafId === 'string' && checkpoint.leafId &&
        Number.isSafeInteger(checkpoint.bytes) && (checkpoint.bytes as number) >= 0 && isSha256(checkpoint.sha256)) delete result.checkpoint;
    delete initial.textUtf8Bytes; delete initial.textSha256;
    if (isRecord(initial.metadataIdentities) && isSha256(initial.metadataIdentities.fieldFootprintSha256))
        delete initial.metadataIdentities.fieldFootprintSha256;
    if (isRecord(initial.workflowCriteria))
        for (const key of ['sha256', 'operatingSha256'])
            if (isSha256(initial.workflowCriteria[key]))
                delete initial.workflowCriteria[key];
    return result;
}
function captured(value: unknown, evidence: { manifest: HistoricalProvenanceManifest; contents: string } | undefined, canonical: unknown) {
    const delivered = jsonSha256({ value: value ?? null }), source = jsonSha256({ value: canonical ?? null });
    const artifact = jsonSha256(evidence ?? null);
    return {
        value, evidence, assertCurrent: (current: unknown) => {
            if (jsonSha256({ value: current ?? null }) !== delivered || jsonSha256({ value: value ?? null }) !== delivered ||
                jsonSha256({ value: canonical ?? null }) !== source || jsonSha256(evidence ?? null) !== artifact)
                return invalid();
        }
    };
}
/** Same derived records/census, one authenticated artifact; no second authority store. */
export function prepareHistoricalProvenance(canonical: unknown,
    input: { id: string; workId: string; epoch: number; stage: string; artifactRoot: string; version?: 1 | 2 }) {
    if (!uuid(input.id) || !input.workId.trim() || !Number.isSafeInteger(input.epoch) || input.epoch < 1 ||
        (input.stage !== 'planning-adjudication' && input.stage !== 'review-adjudication'))
        return invalid();
    const version = input.version ?? 1;
    if (version !== 1 && (version !== 2 || input.stage !== 'planning-adjudication')) return invalid();
    if (!isRecord(canonical) || !Array.isArray(canonical.producers) || !canonical.producers.length) return captured(canonical, undefined, canonical);
    if (Object.hasOwn(canonical, 'producerProvenance')) return invalid();
    const records = Array.from(canonical.producers, producer => structuredClone(producer)), producers = records.map(header);
    if (producers.some(row => row === undefined) || new Set(records.map(row => row.outputId)).size !== records.length)
        return captured(canonical, undefined, canonical);
    if (version === 2) {
        if (records.some(row => Object.hasOwn(row, 'readBoundFields'))) return captured(canonical, undefined, canonical);
        const census = isRecord(canonical.censusEncoding) ? canonical.censusEncoding : undefined, dictionary = census?.occurrenceIdDictionary;
        producers.forEach((row, i) => {
            for (const path of membershipFields) {
                const slot = fieldAt(row!, path); if (!slot) continue; const value = slot.parent[slot.key];
                if (!Array.isArray(value) || !value.length) continue;
                const safe = path.endsWith('Indexes') ? Array.isArray(dictionary) && Array.from(value).every(v => Number.isSafeInteger(v) &&
                    v >= 0 && v < dictionary.length)
                    : path.endsWith('sharedCurrentRecords') ? Array.from(value).every(v => isRecord(v) && exact(v, ['id', 'sharedWith']) &&
                        typeof v.id === 'string' && !!v.id && typeof v.sharedWith === 'string' && !!v.sharedWith)
                        : Array.from(value).every(v => typeof v === 'string' && !!v);
                if (safe) delete slot.parent[slot.key];
            }
            row!.readBoundFields = readBoundPaths.flatMap((path, index) => {
                const before = fieldAt(records[i], path), after = fieldAt(row!, path);
                return before && Object.hasOwn(before.parent, before.key) && (!after || !Object.hasOwn(after.parent, after.key)) ? [index] : [];
            });
        });
    }
    const common = {
        version, kind: 'historical-producer-provenance' as const, id: input.id, workId: input.workId, epoch: input.epoch,
        role: 'adjudicator' as const, stage: input.stage,
        records: records.length, arraySha256: jsonSha256(records), censusSha256: censusHash(canonical), encoding: 'utf8-json-chunks-v1' as const,
        indexStartLine: 2 as const, indexLines: records.length
    };
    const encoded = indexedJsonRecords(records, record => record.outputId, common), bytes = Buffer.byteLength(encoded.contents);
    // An optional representation must not make an existing literal input unavailable.
    if (bytes > INDEXED_INPUT_EVIDENCE_LIMIT) return captured(canonical, undefined, canonical);
    const manifest = captureHistoricalProvenanceManifest({
        ...common, path: join(input.artifactRoot, `role-provenance-${input.id}.jsonl`), bytes,
        sha256: sha256(encoded.contents)
    });
    const indexLines = records.map(record => encoded.index.findIndex(locator => locator.id === record.outputId) + 2);
    const value = {
        ...canonical, producers,
        producerProvenance: {
            version, meaning: version === 2 ? membershipMeaning : meaning, manifest, indexLines,
            ...(version === 2 ? { readBoundPaths } : {})
        }
    };
    if (jsonByteLength(value) >= jsonByteLength(canonical)) return captured(canonical, undefined, canonical);
    historicalProvenanceManifest({ stage: input.stage, historicalProvenanceInput: { version, id: input.id }, historicalPlanningOperands: value });
    return captured(value, { manifest, contents: encoded.contents }, canonical);
}
