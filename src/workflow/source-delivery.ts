import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join } from 'node:path';
import { assessedLineCount } from './source-scope.js';
import { INDEXED_INPUT_EVIDENCE_LIMIT } from './indexed-json.js';
import { isOwnedRelativeInputPath } from './owned-input-path.js';
import { firstOverlongReadLine } from '../pi/read-range.js';
import type { InputBundle, Role, SourceInput } from './types.js';
import { sha256 } from '../shared/digest.js';
import { isRecord, jsonByteLength } from '../shared/values.js';

export const SOURCE_DELIVERY_FILE_LIMIT = INDEXED_INPUT_EVIDENCE_LIMIT;
// The existing captured-workspace catalogue bounds also bound host source custody.
export const SOURCE_DELIVERY_TOTAL_LIMIT = 512 * 1024 * 1024;
const roles: readonly string[] = ['planner', 'challenger', 'adjudicator', 'implementer', 'reviewer', 'repairer', 'confirmer'];
const exact = (value: object, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const id = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && Buffer.byteLength(value) <= 32768 &&
    Buffer.from(value).toString('utf8') === value;
const unavailable = (): never => { throw Error('Original read-bound source delivery unavailable or changed'); };

/** Raw original UTF-8 source, distinct from criteria/history evidence. */
export interface SourceDeliveryManifest {
    version: 1; kind: 'source-text'; id: string; workId: string; epoch: number; role: Role; stage: string;
    path: string; sha256: string; bytes: number;
    sourceId: string; sourceVersion: string; sourceSide: 'base' | 'candidate'; sourcePath: string;
    lineCount: number; assessedLineCount: number;
}
interface SourceDelivery { version: 1; sources: SourceDeliveryManifest[]; }
interface SourceDeliveryReadLimits { maxBytes: number; maxLineBytes: number; }

function rankedSources(sources: SourceInput[]) {
    return sources.map((source, index) => ({ source, index, bytes: Buffer.byteLength(source.content) }))
        .sort((a, b) => b.bytes - a.bytes || a.index - b.index);
}

function deferredReadIssue(item: { source: SourceInput; bytes: number }, limits?: SourceDeliveryReadLimits): string | undefined {
    if (!limits) return;
    const { source, bytes } = item;
    const identity = JSON.stringify(source.id);
    if (bytes > limits.maxBytes)
        return `${identity} is ${bytes} bytes and the selected artifact read limit is ${limits.maxBytes} bytes`;
    const line = firstOverlongReadLine(source.content, limits.maxLineBytes);
    if (line !== undefined)
        return `${identity} has a physical line ${line} beyond the owned reader limit of ${limits.maxLineBytes} bytes`;
}

function cannotDefer(issue: string): never {
    throw Error(`SOURCE_DELIVERY_UNREADABLE: ${issue}. The required source cannot fit inline. Inspect the original role inputs and resolve the source or read limit before continuing.`);
}

/** Prospective host assembly policy. Historical absence keeps its old recipe. */
export function sourcePromptInput(role: Role | undefined, context: Record<string, unknown>) {
    if (!Object.hasOwn(context, 'sourcePromptInput')) return undefined;
    const value = context.sourcePromptInput;
    if (!role || !roles.includes(role) || !id(context.stage) || !isRecord(value) ||
        !exact(value, ['version']) || value.version !== 1) unavailable();
    return { version: 1 as const };
}

function sourceEvidence(s: SourceInput, input: {
    workId: string; epoch: number; role: Role; stage: string; artifactRoot: string; context: Record<string, unknown>;
}) {
    const manifestId = randomUUID();
    const manifest: SourceDeliveryManifest = {
        version: 1, kind: 'source-text', id: manifestId, workId: input.workId, epoch: input.epoch, role: input.role, stage: input.stage,
        path: join(input.artifactRoot, `role-source-${manifestId}.txt`), sha256: s.sha256, bytes: Buffer.byteLength(s.content),
        sourceId: s.id, sourceVersion: s.version, sourceSide: s.side, sourcePath: s.path, lineCount: s.content.split('\n').length,
        assessedLineCount: assessedLineCount(s.content, input.context)
    };
    return { manifest, contents: s.content };
}

/** One pure assembly step. Preserve existing identities and every source byte;
 * the caller must recheck the actual complete framing and model lower bound. */
export function deferSourcePrompt(bundle: InputBundle, input: {
    workId: string; epoch: number; role: Role; stage: string; artifactRoot: string; readLimits?: SourceDeliveryReadLimits;
}) {
    if (!sourcePromptInput(input.role, bundle.context) || bundle.context.stage !== input.stage) unavailable();
    const prior = validateSourceDelivery(bundle);
    if (prior.some(m => m.workId !== input.workId || m.epoch !== input.epoch || m.role !== input.role || m.stage !== input.stage)) unavailable();
    let firstIssue: string | undefined;
    const candidates = rankedSources(bundle.sources).filter(item => item.source.exposeInPrompt && item.bytes > 0);
    const selected = candidates.find(item => {
        const issue = deferredReadIssue(item, input.readLimits);
        firstIssue ??= issue;
        return issue === undefined;
    });
    if (!selected) {
        if (firstIssue) cannotDefer(firstIssue);
        return;
    }
    const evidence = sourceEvidence(selected.source, { ...input, context: bundle.context });
    const sources = bundle.sources.map((source, index) => index === selected.index ? { ...source, exposeInPrompt: false } : source);
    const delivery: SourceDelivery = { version: 1, sources: [...prior, evidence.manifest] };
    validateSourceDelivery({ ...bundle, sources, context: { ...bundle.context, sourceDelivery: delivery } });
    return { sources, delivery, evidence };
}

/** Detached receiver declaration. Absence retains the original eager input limits. */
export function sourceDeliveryManifests(context: Record<string, unknown>): SourceDeliveryManifest[] {
    if (!Object.hasOwn(context, 'sourceDelivery')) return [];
    const value = context.sourceDelivery;
    if (!isRecord(value) || !exact(value, ['version', 'sources']) || value.version !== 1 || !Array.isArray(value.sources) ||
        !value.sources.length || value.sources.length > 100000 || jsonByteLength(value) > INDEXED_INPUT_EVIDENCE_LIMIT) unavailable();
    const seen = new Set<string>(), paths = new Set<string>(), ids = new Set<string>();
    let total = 0;
    const manifests = ((value as SourceDelivery).sources as unknown[]).map(input => {
        if (!isRecord(input) || !exact(input,
            ['version', 'kind', 'id', 'workId', 'epoch', 'role', 'stage', 'path', 'sha256', 'bytes', 'sourceId', 'sourceVersion', 'sourceSide',
                'sourcePath', 'lineCount', 'assessedLineCount']))
            unavailable();
        const m = input as unknown as SourceDeliveryManifest;
        if (m.version !== 1 || m.kind !== 'source-text' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(m.id) ||
            !id(m.workId) || !Number.isSafeInteger(m.epoch) || m.epoch < 1 || !roles.includes(m.role) || !id(m.stage) || m.stage !== context.stage ||
            !id(m.path) || !isAbsolute(m.path) || basename(m.path) !== `role-source-${m.id}.txt` || !/^[a-f0-9]{64}$/.test(m.sha256) ||
            !Number.isSafeInteger(m.bytes) || m.bytes < 1 || m.bytes > SOURCE_DELIVERY_FILE_LIMIT || !id(m.sourceVersion) ||
            !['base', 'candidate'].includes(m.sourceSide) || m.sourceVersion !== context[m.sourceSide === 'base' ? 'baseVersion' : 'candidateVersion'] ||
            !id(m.sourcePath) || !isOwnedRelativeInputPath(m.sourcePath) || m.sourceId !== `${m.sourceSide}:${m.sourcePath}` ||
            !Number.isSafeInteger(m.lineCount) || m.lineCount < 1 || !Number.isSafeInteger(m.assessedLineCount) || m.assessedLineCount < 1 ||
            m.assessedLineCount > m.lineCount ||
            seen.has(m.sourceId) || paths.has(m.path) || ids.has(m.id)) unavailable();
        seen.add(m.sourceId); paths.add(m.path); ids.add(m.id); total += m.bytes;
        if (total > SOURCE_DELIVERY_TOTAL_LIMIT) unavailable();
        return Object.freeze({ ...m });
    });
    const first = manifests[0]!;
    if (manifests.some(m => m.workId !== first.workId || m.epoch !== first.epoch || m.role !== first.role || m.stage !== first.stage)) unavailable();
    return manifests;
}

/** Header correspondence is also usable when authenticating a cold original prompt. */
export function assertSourceDeliveryHeaders(context: Record<string, unknown>, sources: readonly {
    id: string; version: string; side: string; path: string; sha256: string; exposeInPrompt: boolean; lineCount?: number; assessedLineCount?: number;
}[]): SourceDeliveryManifest[] {
    const manifests = sourceDeliveryManifests(context);
    const byId = new Map<string, typeof sources[number] | null>();
    for (const source of sources) byId.set(source.id, byId.has(source.id) ? null : source);
    for (const m of manifests) {
        const s = byId.get(m.sourceId);
        if (!s || s.version !== m.sourceVersion || s.side !== m.sourceSide || s.path !== m.sourcePath ||
            s.sha256 !== m.sha256 || s.exposeInPrompt !== false || s.lineCount !== m.lineCount ||
            (Object.hasOwn(context, 'sourceScopeInput') ? s.assessedLineCount !== m.assessedLineCount : m.assessedLineCount !== m.lineCount)) unavailable();
    }
    return manifests;
}

export function validateSourceDelivery(bundle: InputBundle): SourceDeliveryManifest[] {
    if (!Object.hasOwn(bundle.context, 'sourceDelivery')) return [];
    if (bundle.sources.length > 100000 || bundle.sources.reduce((n, s) => n + Buffer.byteLength(s.content), 0) > SOURCE_DELIVERY_TOTAL_LIMIT) unavailable();
    const manifests = assertSourceDeliveryHeaders(bundle.context, bundle.sources.map(source => ({
        ...source,
        lineCount: source.content.split('\n').length,
        ...(Object.hasOwn(bundle.context, 'sourceScopeInput') ? { assessedLineCount: assessedLineCount(source.content, bundle.context) } : {})
    })));
    const byId = new Map(bundle.sources.map(source => [source.id, source]));
    for (const m of manifests) {
        const s = byId.get(m.sourceId)!;
        if (Buffer.byteLength(s.content) !== m.bytes || sha256(s.content) !== m.sha256 || assessedLineCount(s.content, bundle.context) !== m.assessedLineCount)
            unavailable();
    }
    return manifests;
}

/** Estimation only: the mandatory deferred physical-line content that must
 * still enter this role's noncompacting context. Omit LF separators because
 * separate one-line Reads need not return them; union overlapping duties once.
 * These bounded blocks never enter the actual prompt or establish exposure. */
export function mandatoryDeferredSourceContent(bundle: InputBundle): { type: 'text'; text: string }[] {
    const manifests = validateSourceDelivery(bundle), deferred = new Set(manifests.map(manifest => manifest.sourceId));
    const required = new Map<string, InputBundle['requiredScope']>();
    for (const scope of bundle.requiredScope) if (deferred.has(scope.sourceId)) {
        const ranges = required.get(scope.sourceId) ?? []; ranges.push(scope); required.set(scope.sourceId, ranges);
    }
    const sources = new Map(bundle.sources.map(source => [source.id, source])), blocks: { type: 'text'; text: string }[] = [];
    for (const manifest of manifests) {
        const ranges = required.get(manifest.sourceId);
        if (!ranges?.length) continue;
        const merged: { startLine: number; endLine: number }[] = [];
        for (const range of [...ranges].sort((a, b) => a.startLine - b.startLine)) {
            if (!Number.isSafeInteger(range.startLine) || !Number.isSafeInteger(range.endLine) || range.startLine < 1 ||
                range.endLine < range.startLine || range.endLine > manifest.assessedLineCount) unavailable();
            const last = merged.at(-1);
            if (last && range.startLine <= last.endLine + 1) last.endLine = Math.max(last.endLine, range.endLine);
            else merged.push({ startLine: range.startLine, endLine: range.endLine });
        }
        const lines = sources.get(manifest.sourceId)!.content.split('\n');
        const text = merged.map(range => lines.slice(range.startLine - 1, range.endLine).join('')).join('');
        if (text) blocks.push({ type: 'text', text });
    }
    return blocks;
}

/** Defer exact selected source text only when the original eager profile overflows.
 * Required scopes are constructed by the caller from the unchanged full roster. */
export function prepareSourceDelivery(sources: SourceInput[], input: {
    workId: string; epoch: number; role: Role; stage: string; artifactRoot: string; context: Record<string, unknown>;
    readLimits?: SourceDeliveryReadLimits;
}) {
    if (Object.hasOwn(input.context, 'sourceDelivery')) unavailable();
    let eagerBytes = sources.reduce((n, s) => n + Buffer.byteLength(s.content), 0);
    if (eagerBytes > SOURCE_DELIVERY_TOTAL_LIMIT || sources.length > 100000 || sources.some(s => Buffer.byteLength(s.content) > SOURCE_DELIVERY_FILE_LIMIT))
        unavailable();
    if (eagerBytes <= SOURCE_DELIVERY_FILE_LIMIT) return { sources, delivery: undefined, evidence: [] };
    const deferred = new Set<string>();
    let firstIssue: string | undefined;
    for (const item of rankedSources(sources)) {
        if (eagerBytes <= SOURCE_DELIVERY_FILE_LIMIT) break;
        const issue = deferredReadIssue(item, input.readLimits);
        if (issue) {
            firstIssue ??= issue;
            continue;
        }
        deferred.add(item.source.id);
        eagerBytes -= item.bytes;
    }
    if (eagerBytes > SOURCE_DELIVERY_FILE_LIMIT && firstIssue) cannotDefer(firstIssue);
    const selected = sources.map(s => deferred.has(s.id) ? { ...s, exposeInPrompt: false } : s);
    const evidence = selected.filter(s => deferred.has(s.id)).map(s => sourceEvidence(s, input));
    const delivery: SourceDelivery = { version: 1, sources: evidence.map(snapshot => snapshot.manifest) };
    validateSourceDelivery({ requirements: [], contracts: '', context: { ...input.context, sourceDelivery: delivery }, sources: selected, requiredScope: [] });
    return { sources: selected, delivery, evidence };
}
