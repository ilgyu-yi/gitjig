import { isDeepStrictEqual } from 'node:util';
import type { SessionManager } from '@earendil-works/pi-coding-agent';
import type { SourceExposure, RoleObservation } from './types.js';
import { isSha256, jsonSha256, sha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';

const profileType = 'gitjig.source-read-observation-profile/v1';
const censusType = 'gitjig.source-read-observation-census/v1';
const referenceKind = 'authenticated-native-source-read/v1';
const object = (value: any) => !!value && typeof value === 'object' && !Array.isArray(value);
const exact = (value: any, keys: readonly string[]) => object(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
const identity = (value: any) => typeof value === 'string' && value.length > 0 && value.length <= 4096;
function fail(): never { throw Error('SOURCE_READ_OBSERVATION_UNAVAILABLE: original authenticated Read correspondence unavailable'); }
type Entry = { id: string; parentId?: string | null; type: string; customType?: string; data?: any; message?: any };
type Args = { path: string; offset?: number; limit?: number };
type SourceReadProof = { kind: 'registered-input'; receiptEntryId: string; receipt: any } | { kind: 'project-source'; exposures: SourceExposure[] };
type Reference = { version: 1; id: string; launchId: string; sessionId: string; callEntryId: string; toolCallId: string; args: Args; resultSha256: string; resultBytes: number; renderedSha256: string; renderedBytes: number; proof: SourceReadProof };
const custom = (entry: Entry | undefined, type: string) => entry?.type === 'custom' && entry.customType === type;
function readArgs(value: any): Args | null {
    if (!object(value) || Object.keys(value).some(key => !['path', 'offset', 'limit'].includes(key)) || !identity(value.path)) return null;
    for (const key of ['offset', 'limit']) if (Object.hasOwn(value, key) && (!Number.isSafeInteger(value[key]) || value[key] < 1)) return null;
    return {
        path: value.path, ...(Object.hasOwn(value, 'offset') ? { offset: value.offset } : {}),
        ...(Object.hasOwn(value, 'limit') ? { limit: value.limit } : {})
    };
}
/** This is an exact public SDK transport shape, not a regenerated renderer. */
function rendered(value: any): { text: string; hash: string; bytes: number } | null {
    if (!(exact(value, ['content', 'structuredContent']) || exact(value, ['content', 'structuredContent', 'details']) && value.details === undefined) ||
        !Array.isArray(value.content) || value.content.length !== 1 ||
        !exact(value.content[0], ['type', 'text']) || value.content[0].type !== 'text' || typeof value.content[0].text !== 'string' ||
        value.structuredContent !== value.content[0].text) return null;
    return {
        text: value.structuredContent, hash: jsonSha256({ content: value.content, structuredContent: value.structuredContent }),
        bytes: jsonByteLength(value)
    };
}
function bindings(proof: SourceReadProof, launch: string, call: string): boolean {
    const range = (value: any) => object(value) && value.launchId === launch && value.toolCallId === call && Number.isSafeInteger(value.startLine) &&
        value.startLine >= 1 && Number.isSafeInteger(value.endLine) && value.endLine >= value.startLine && isSha256(value.rangeSha256);
    if (proof?.kind === 'registered-input')
        return exact(proof, ['kind', 'receiptEntryId', 'receipt']) && identity(proof.receiptEntryId) && range(proof.receipt) &&
            proof.receipt.boundary === 'host-rendered' && identity(proof.receipt.manifestId) && isSha256(proof.receipt.sha256);
    return proof?.kind === 'project-source' && exact(proof, ['kind', 'exposures']) && Array.isArray(proof.exposures) && proof.exposures.length > 0 &&
        proof.exposures.length <= 64 &&
        proof.exposures.every(value => range(value) && value.producer === 'read' && ['base', 'candidate'].includes(value.side) &&
            identity(value.sourceId) && identity(value.version) && identity(value.path) && isSha256(value.sourceSha256));
}
function activeEntries(entries: Entry[], leaf: string): Set<string> {
    const map = new Map(entries.filter(entry => entry.type !== 'session').map(entry => [entry.id, entry]));
    if (map.size !== entries.filter(entry => entry.type !== 'session').length) fail();
    const active = new Set<string>(); let cursor: string | null | undefined = leaf;
    while (cursor) { if (active.has(cursor)) fail(); const entry = map.get(cursor); if (!entry) fail(); active.add(cursor); cursor = entry.parentId; }
    return active;
}
/** A tool ID may be reused. Each call owns its following results up to
 * the next same-ID call in physical order, including inactive branches.
 * Build this index anew for each synchronous read of the mutable session. */
function readIndex(entries: Entry[], leaf: string, references: readonly { reference: Reference }[]) {
    const positions = new Map<string, number>(), calls = new Map<string, string>();
    const results = new Map<string, Map<string, number>>();
    for (const item of references) {
        const tool = item?.reference?.toolCallId;
        if (!identity(tool)) fail();
        if (!results.has(tool)) results.set(tool, new Map());
    }
    for (const [index, entry] of entries.entries()) {
        if (!positions.has(entry.id)) positions.set(entry.id, index);
        if (entry.type !== 'message') continue;
        const message = entry.message;
        if (message?.role === 'assistant' && Array.isArray(message.content)) {
            for (const part of message.content)
                if (part?.type === 'toolCall' && results.has(part.id)) calls.set(part.id, entry.id);
        } else if (message?.role === 'toolResult') {
            const call = calls.get(message.toolCallId), matches = results.get(message.toolCallId);
            if (call && matches) matches.set(call, matches.has(call) ? -1 : index);
        }
    }
    return { entries, active: activeEntries(entries, leaf), positions, results };
}
function resolve(index: ReturnType<typeof readIndex>, reference: Reference, expected: { launchId: string; sessionId: string }): string {
    if (!exact(reference,
        ['version', 'id', 'launchId', 'sessionId', 'callEntryId', 'toolCallId', 'args', 'resultSha256', 'resultBytes', 'renderedSha256',
            'renderedBytes', 'proof']) ||
        reference.version !== 1 || reference.launchId !== expected.launchId || reference.sessionId !== expected.sessionId ||
        !identity(reference.id) || !identity(reference.callEntryId) || !identity(reference.toolCallId) || !readArgs(reference.args) ||
        !isSha256(reference.resultSha256) || !isSha256(reference.renderedSha256) || !Number.isSafeInteger(reference.resultBytes) ||
        reference.resultBytes < 0 || reference.resultBytes > 2 * 1024 * 1024 || !Number.isSafeInteger(reference.renderedBytes) ||
        reference.renderedBytes < 0 || !bindings(reference.proof, expected.launchId, reference.toolCallId))
        fail();
    const { id, ...record } = reference; if (id !== jsonSha256(record)) fail();
    const { entries, active, positions, results } = index;
    const callIndex = positions.get(reference.callEntryId) ?? -1, call = entries[callIndex];
    if (call?.type !== 'message' || call.message?.role !== 'assistant' || call.message.stopReason !== 'toolUse' ||
        !Array.isArray(call.message.content) || !active.has(call.id)) fail();
    const calls = call.message.content.filter((part: any) => part?.type === 'toolCall' && part.id === reference.toolCallId);
    if (calls.length !== 1 || calls[0].name !== 'read' || !isDeepStrictEqual(readArgs(calls[0].arguments), reference.args)) fail();
    const resultIndex = results.get(reference.toolCallId)?.get(call.id) ?? -1;
    const result = entries[resultIndex];
    if (resultIndex <= callIndex || !result || !active.has(result.id)) fail();
    const message = result.message;
    if (message.toolName !== 'read' || message.isError !== false || !Array.isArray(message.content) || message.content.length !== 1 ||
        !exact(message.content[0], ['type', 'text']) || message.content[0].type !== 'text' || typeof message.content[0].text !== 'string')
        fail();
    const text = message.content[0].text;
    if (sha256(text) !== reference.renderedSha256 || Buffer.byteLength(text) !== reference.renderedBytes ||
        jsonSha256({ content: message.content, structuredContent: text }) !== reference.resultSha256 ||
        jsonByteLength({ content: message.content, structuredContent: text }) !== reference.resultBytes)
        fail();
    const proof = reference.proof;
    if (proof.kind === 'registered-input') {
        const receiptIndex = positions.get(proof.receiptEntryId) ?? -1, receipt = entries[receiptIndex];
        if (!custom(receipt, 'gitjig.role-input-evidence-read') || !isDeepStrictEqual(receipt!.data, proof.receipt) || !active.has(receipt!.id) ||
            receiptIndex <= callIndex || receiptIndex >= resultIndex)
            fail();
    }
    return result.id;
}

/** Validate original persisted bodies and the complete host-sealed reference census.
 * Old histories without this profile retain their original interpretation. */
export function assertSourceReadObservations(entries: Entry[], expected: { launchId: string; sessionId: string; checkpointLeafId: string }): void {
    const profiles = entries.filter(entry => custom(entry, profileType)), seals = entries.filter(entry => custom(entry, censusType));
    if (!profiles.length && !seals.length) return;
    const headers = entries.filter(entry => entry.type === 'session');
    if (headers.length !== 1 || headers[0]!.id !== expected.sessionId || profiles.length !== 1 || seals.length !== 1) fail();
    const profile = profiles[0]!, seal = seals[0]!, data = seal.data;
    if (!exact(profile.data, ['version', 'launchId', 'sessionId']) || profile.data.version !== 1 || profile.data.launchId !== expected.launchId ||
        profile.data.sessionId !== expected.sessionId ||
        !exact(data, ['version', 'launchId', 'sessionId', 'profileEntryId', 'selectedFinalEntryId', 'references', 'sha256']) || data.version !== 1 ||
        data.launchId !== expected.launchId || data.sessionId !== expected.sessionId || data.profileEntryId !== profile.id ||
        !Array.isArray(data.references) || data.references.length > 1024 || jsonSha256(data.references) !== data.sha256)
        fail();
    const index = readIndex(entries, expected.checkpointLeafId, data.references);
    const profileIndex = entries.indexOf(profile), sealIndex = entries.indexOf(seal);
    if (!index.active.has(profile.id) || !index.active.has(seal.id) || profileIndex >= sealIndex) fail();
    if (data.selectedFinalEntryId !== null) {
        const selected = entries.find(entry => entry.id === data.selectedFinalEntryId);
        if (!identity(data.selectedFinalEntryId) || selected?.type !== 'message' || selected.message?.role !== 'assistant' ||
            selected.message.stopReason !== 'stop' || seal.parentId !== selected.id || sealIndex !== entries.indexOf(selected) + 1)
            fail();
    }
    const ids = new Set<string>(), tools = new Set<string>();
    for (const item of data.references) {
        if (!exact(item, ['reference', 'toolResultEntryId']) || ids.has(item.reference?.id) || tools.has(item.toolResultEntryId) ||
            !identity(item.toolResultEntryId) || (index.positions.get(item.reference?.callEntryId) ?? -1) <= profileIndex)
            fail();
        if (resolve(index, item.reference, expected) !== item.toolResultEntryId || (index.positions.get(item.toolResultEntryId) ?? -1) >= sealIndex)
            fail();
        ids.add(item.reference.id); tools.add(item.toolResultEntryId);
    }
}

/** Only diagnostics are projected. Original tool/model/history bytes and exposure
 * receipts are left untouched. No per-read native entry or second store is added. */
export class SourceReadObservations {
    private readonly profileEntryId: string;
    private readonly sessionId: string;
    private readonly pending: { reference: Reference; projected: boolean }[] = [];
    private attempted = false;
    private referenceBytes = 0;
    constructor(private readonly manager: SessionManager, private readonly launchId: string) {
        this.sessionId = manager.getSessionId();
        this.profileEntryId = manager.appendCustomEntry(profileType, { version: 1, launchId, sessionId: this.sessionId });
    }
    capture(observation: { toolCallId: string; args: Args; result: unknown }, proof: SourceReadProof): void {
        const actual = rendered(observation.result),
            args = readArgs(observation.args),
            branch = this.manager.getBranch() as Entry[],
            call = branch.findLast(entry => entry.type === 'message' && entry.message?.role === 'assistant');
        if (!actual || !args || !bindings(proof, this.launchId, observation.toolCallId) || !call || !Array.isArray(call.message.content)) return;
        const blocks = call.message.content.filter((part: any) => part?.type === 'toolCall' && part.id === observation.toolCallId);
        if (blocks.length !== 1 || blocks[0].name !== 'read' || !isDeepStrictEqual(readArgs(blocks[0].arguments), args)) return;
        const record = {
            version: 1 as const, launchId: this.launchId, sessionId: this.sessionId, callEntryId: call.id,
            toolCallId: observation.toolCallId, args, resultSha256: actual.hash, resultBytes: actual.bytes, renderedSha256: sha256(actual.text),
            renderedBytes: Buffer.byteLength(actual.text), proof: structuredClone(proof)
        };
        const reference = { ...record, id: jsonSha256(record) };
        const bytes = jsonByteLength(reference);
        if (this.pending.length >= 1024 || bytes > 64 * 1024 || this.referenceBytes + bytes + 128 > 2 * 1024 * 1024) return;
        this.referenceBytes += bytes + 128;
        this.pending.push({ reference, projected: false });
    }
    project(event: RoleObservation): RoleObservation {
        if (event.type !== 'tool_execution_end' || event.toolName !== 'read' || event.isError !== false) return event;
        const actual = rendered(event.result); if (!actual) return event;
        const pending = this.pending.filter(value => !value.projected && value.reference.toolCallId === event.toolCallId &&
            value.reference.resultSha256 === actual.hash);
        if (pending.length !== 1) return event;
        pending[0]!.projected = true; const reference = pending[0]!.reference;
        return {
            ...event,
            result: {
                kind: referenceKind, referenceId: reference.id, launchId: this.launchId, sessionId: this.sessionId,
                toolCallId: reference.toolCallId, renderedSha256: reference.renderedSha256, renderedBytes: reference.renderedBytes
            }
        };
    }
    validatePersisted(): void {
        const entries = this.manager.getEntries() as Entry[], leaf = this.manager.getLeafId();
        if (!leaf) fail();
        const projected = this.pending.filter(value => value.projected);
        if (!projected.length) return;
        const index = readIndex(entries, leaf, projected);
        for (const { reference } of projected)
            resolve(index, reference, { launchId: this.launchId, sessionId: this.sessionId });
    }
    seal(): void {
        if (this.attempted) return; this.attempted = true;
        const entries = this.manager.getEntries() as Entry[], leaf = this.manager.getLeafId(); if (!leaf) fail();
        const expected = { launchId: this.launchId, sessionId: this.sessionId };
        const projected = this.pending.filter(value => value.projected);
        const index = readIndex(entries, leaf, projected);
        const references = projected.map(({ reference }) => ({ reference, toolResultEntryId: resolve(index, reference, expected) }));
        if (jsonByteLength(references) > 2 * 1024 * 1024) fail();
        const last = entries.at(-1);
        const selectedFinalEntryId = last?.type === 'message' && last.message?.role === 'assistant' && last.message.stopReason === 'stop' ? last.id : null;
        this.manager.appendCustomEntry(censusType,
            { version: 1, ...expected, profileEntryId: this.profileEntryId, selectedFinalEntryId, references, sha256: jsonSha256(references) });
        assertSourceReadObservations([this.manager.getHeader()!, ...this.manager.getEntries()] as Entry[],
            { ...expected, checkpointLeafId: this.manager.getLeafId()! });
    }
}

/** A successful new-profile role permits precisely its authenticated census tail. */
export function assertSourceReadSelectedFinal(entries: Entry[],
    expected: { launchId: string; sessionId: string; checkpointLeafId: string; entryId: string }): void {
    assertSourceReadObservations(entries, expected);
    assertSourceReadSelectedFinalTail(entries, expected);
}
/** Only the final-tail relation. Callers must first authenticate the complete
 * census for the exact launch/session/leaf; this function grants no such proof. */
export function assertSourceReadSelectedFinalTail(entries: Entry[], expected: { checkpointLeafId: string; entryId: string }): void {
    const profiles = entries.filter(entry => custom(entry, profileType));
    if (!profiles.length) return;
    const seal = entries.find(entry => custom(entry, censusType));
    if (!seal || seal.id !== expected.checkpointLeafId || seal.parentId !== expected.entryId || seal.data.selectedFinalEntryId !== expected.entryId) fail();
}
/** Reopen the exact original public result wrapper for diagnostics. */
export function readSourceReadObservationResult(entries: Entry[], referenceId: string,
    expected: { launchId: string; sessionId: string; checkpointLeafId: string }): unknown {
    assertSourceReadObservations(entries, expected);
    const seal = entries.find(entry => custom(entry, censusType));
    const items = seal?.data.references.filter((item: any) => item.reference.id === referenceId);
    if (items?.length !== 1) fail();
    const original = entries.find(entry => entry.id === items[0].toolResultEntryId)!;
    return { content: structuredClone(original.message.content), structuredContent: original.message.content[0].text };
}
