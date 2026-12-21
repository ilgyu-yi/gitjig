import { assertSourceReadObservations, assertSourceReadSelectedFinalTail } from '../workflow/source-read-observations.js';
import { nativeHistoryByteLimit, nativeRoleEntries } from '../workflow/native-role-records.js';
import { nativeRoleIntentReceipt, readNativeRoleOutput, type NativeRoleEntry } from '../workflow/native-role-output.js';
import { historicalRoleInputBody } from '../workflow/role-input.js';
import { restoreSourceInventory } from '../workflow/source-inventory.js';
import { legacyRolePromptBytes, nativeRolePromptDeclaration, readRolePromptAdmission } from '../workflow/role-prompt-admission.js';
import { parseUniqueJson } from '../workflow/json.js';
import type { Role } from '../workflow/types.js';
import fs from 'node:fs/promises';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { operationalLimitSettings } from '../app/operational-limits.js';
import type { FileEntry } from '@earendil-works/pi-coding-agent';
import { expandNativeTransport } from '../workflow/native-transport.js';
import { jsonSha256, sha256 } from '../shared/digest.js';
import { jsonByteLength, sameJson } from '../shared/values.js';
export interface NativeHistoryCheckpoint {
    sessionId: string;
    leafId: string;
    bytes: number;
    sha256: string;
}
interface NativeHistoryRecovery { sessionId: string; ownerInput: string }
/** Entries and checkpoint describe the same bounded bytes, without reopening the path. */
export async function readNativeHistorySnapshot(file: string, expected?: NativeHistoryCheckpoint, recovery?: NativeHistoryRecovery) {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const chunks: Buffer[] = [];
    let bytes = 0;
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > nativeHistoryByteLimit)
            throw new Error('native history unsupported/empty');
        while (true) {
            const buffer = Buffer.alloc(64 * 1024), read = await handle.read(buffer, 0, buffer.length, null);
            if (!read.bytesRead)
                break;
            bytes += read.bytesRead;
            if (bytes > nativeHistoryByteLimit)
                throw new Error('native history exceeds bound');
            chunks.push(buffer.subarray(0, read.bytesRead));
        }
    }
    finally {
        await handle.close();
    }
    return parseNativeHistory(Buffer.concat(chunks), expected, recovery);
}
function parseNativeHistory(buffer: Buffer, expected?: NativeHistoryCheckpoint, recovery?: NativeHistoryRecovery) {
    const bytes = buffer.length, text = buffer.toString('utf8'), lines = text.trim().split('\n').filter(line => line.trim());
    if (lines.length < 2)
        throw new Error('incomplete/corrupt native history');
    let entries: FileEntry[];
    try {
        entries = lines.map(line => JSON.parse(line));
    } catch {
        throw new Error('incomplete/corrupt native history');
    }
    const header = entries[0];
    if (header?.type !== 'session')
        throw new Error('native session header absent');
    if (expected) {
        if (header.id !== expected.sessionId || buffer.length < expected.bytes || sha256(buffer.subarray(0, expected.bytes)) !== expected.sha256 ||
            !entries.some(entry => entry.type !== 'session' && entry.id === expected.leafId))
            throw new Error('native checkpoint identity/content lost');
    }
    if (recovery && (header.id !== recovery.sessionId || !entries.some(entry => entry.type === 'message' && entry.message.role === 'user' &&
        (typeof entry.message.content === 'string'
            ? entry.message.content
            : entry.message.content.filter(c => c.type === 'text').map(c => c.text).join('')) === recovery.ownerInput)))
        throw new Error('partial native history source/session mismatch');
    const leafId = entries.filter(entry => entry.type !== 'session').at(-1)?.id;
    if (!leafId)
        throw new Error('native history leaf absent');
    return { entries, checkpoint: { leafId, sessionId: header.id, bytes, sha256: sha256(buffer) } };
}
/** Always read the actual sealed prefix, including on a decoded-cache hit. */
function readNativeCheckpointPrefix(file: string, expected: NativeHistoryCheckpoint) {
    if (!Number.isSafeInteger(expected?.bytes) || expected.bytes < 1 || expected.bytes > nativeHistoryByteLimit)
        throw new Error('Invalid original native checkpoint size');
    const identity = nativeHistoryIdentity(file);
    if (!identity) throw new Error('Original native checkpoint file is unavailable');
    const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const bytes = Buffer.alloc(expected.bytes);
    try {
        const stat = fstatSync(descriptor);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size < bytes.length)
            throw new Error('Original native checkpoint bytes are unavailable');
        let read = 0;
        while (read < bytes.length) {
            const count = readSync(descriptor, bytes, read, bytes.length - read, read);
            if (!count) throw new Error('Short original native checkpoint');
            read += count;
        }
    } finally {
        closeSync(descriptor);
    }
    if (identity !== nativeHistoryIdentity(file)) throw new Error('Native history changed during checkpoint read');
    return bytes;
}
/** A synchronous eligibility read only needs the original sealed checkpoint prefix. */
export function readNativeCheckpointEntries(file: string, expected: NativeHistoryCheckpoint) {
    return parseNativeHistory(readNativeCheckpointPrefix(file, expected), expected).entries;
}

// This cache contains only immutable, content-derived wire facts. Every caller
// still reads/hashes the original prefix and independently checks its current
// database, selected source, admission and interpretation operands.
// Optional acceleration, never evidence authority or a new history format.
// Invalid/disabled owner resource choices keep the correct uncached path usable.
const checkpointDecodeLimit = operationalLimitSettings.nativeCacheBytes.value ?? 0,
    checkpointDecodeCount = operationalLimitSettings.nativeCacheEntries.value ?? 0;
interface DecodedCheckpoint { entries: any[]; sessionId: string; physicalIds: ReadonlySet<string>; weight: number; sourceReadBinding?: string }
const decodedCheckpoints = new Map<string, DecodedCheckpoint>();
let checkpointDecodeBytes = 0;
function immutableEntries(entries: any[]): any[] {
    const pending: object[] = [entries];
    while (pending.length) {
        const value = pending.pop()!;
        if (Object.isFrozen(value)) continue;
        for (const child of Object.values(value)) if (child !== null && typeof child === 'object') pending.push(child);
        Object.freeze(value);
    }
    return entries;
}
/** Pure decoding/transport expansion may be reused only after actual byte
 * authentication. Requested session/leaf semantics are checked on every call;
 * no selected-output, source-exposure admission or workflow decision is cached. */
export function readExpandedNativeCheckpointEntries(file: string, expected: NativeHistoryCheckpoint): any[] {
    const bytes = readNativeCheckpointPrefix(file, expected), digest = sha256(bytes);
    if (digest !== expected.sha256) throw Error('native checkpoint identity/content lost');
    const key = `expanded-native-checkpoint/v1:${bytes.length}:${digest}`;
    let decoded = decodedCheckpoints.get(key);
    if (!decoded) {
        const physical = parseNativeHistory(bytes, expected).entries;
        const entries = immutableEntries(expandNativeTransport(physical));
        decoded = {
            entries, sessionId: (physical[0] as any).id,
            physicalIds: new Set(physical.filter(entry => entry.type !== 'session').map(entry => entry.id)),
            weight: bytes.length + jsonByteLength(entries)
        };
        if (checkpointDecodeCount > 0 && decoded.weight <= checkpointDecodeLimit) {
            while (decodedCheckpoints.size >= checkpointDecodeCount || decoded.weight > checkpointDecodeLimit - checkpointDecodeBytes) {
                const oldest = decodedCheckpoints.keys().next().value!;
                checkpointDecodeBytes -= decodedCheckpoints.get(oldest)!.weight; decodedCheckpoints.delete(oldest);
            }
            decodedCheckpoints.set(key, decoded); checkpointDecodeBytes += decoded.weight;
        }
    } else {
        decodedCheckpoints.delete(key); decodedCheckpoints.set(key, decoded);
    }
    if (decoded.sessionId !== expected.sessionId || !decoded.physicalIds.has(expected.leafId)) throw Error('native checkpoint identity/content lost');
    return decoded.entries;
}
/** A successful census validation is a pure fact about these exact immutable
 * bytes and three identities. Only views issued by our bounded authenticated
 * decoder qualify; a frozen caller-created array never supplies this proof. */
function assertCheckpointSourceReadObservations(entries: any[], expected: { launchId: string; sessionId: string; checkpointLeafId: string }): void {
    const operands = [expected.launchId, expected.sessionId, expected.checkpointLeafId];
    const binding = operands.every(value => typeof value === 'string' && value.length <= 200) ? JSON.stringify(operands) : undefined;
    const decoded = binding === undefined ? undefined : [...decodedCheckpoints.values()].find(value => value.entries === entries);
    if (decoded?.sourceReadBinding === binding && binding !== undefined) return;
    assertSourceReadObservations(entries, expected);
    if (decoded && binding !== undefined) decoded.sourceReadBinding = binding;
}
export async function nativeCheckpoint(file: string, expected?: NativeHistoryCheckpoint, recovery?: NativeHistoryRecovery) {
    return (await readNativeHistorySnapshot(file, expected, recovery)).checkpoint;
}

/** Decode INITIAL within the authenticated launch's captured resource profile.
 * The caller owns checkpoint and selected output custody. The prompt cannot
 * choose or enlarge its own limit. Historical absence preserves the old bound. */
export function readSelectedRoleInitialInput(entries: readonly NativeRoleEntry[], role: Role, launch: Record<string, unknown>) {
    const user = entries.find(entry => entry.type === 'message' && entry.message.role === 'user');
    const content = user?.type === 'message' ? user.message.content : undefined;
    const text = typeof content === 'string' ? content : Array.isArray(content) && content.length === 1 && content[0].type === 'text' ? content[0].text : null;
    const admission = readRolePromptAdmission(launch)?.maximumBytes;
    if (!user || typeof text !== 'string' || Buffer.byteLength(text) > (admission ?? legacyRolePromptBytes))
        throw Error('Original role initial input unavailable');
    const body = historicalRoleInputBody(text, role);
    if (body === null) throw Error('Original role initial input unavailable');
    const input = parseUniqueJson(body) as Record<string, any>;
    if (readRolePromptAdmission(input?.context ?? {})?.maximumBytes !== admission)
        throw Error('Original role prompt resource capture changed');
    const intents = entries.filter(entry => entry.type === 'custom' && entry.customType === nativeRoleEntries.intent);
    if (launch.nativeRoleIntent !== undefined && launch.nativeRoleIntent !== null) {
        const request = intents[0]?.data?.request;
        if (intents.length !== 1 || !request ||
            !sameJson(nativeRoleIntentReceipt(request), launch.nativeRoleIntent) ||
            nativeRolePromptDeclaration(request.binding) !== admission)
            throw Error('Original native role prompt resource binding changed');
    } else if (intents.some(entry => Object.hasOwn(entry.data?.request?.binding ?? {}, 'rolePromptMaximumBytes'))) {
        throw Error('Original native role prompt resource binding is unavailable');
    }
    const context = restoreSourceInventory(role, input.context ?? {}, launch);
    if (input.context) input.context = context;
    return { input, text, userEntryId: user.id };
}

/** Select an explicit role source. A native carrier record never falls back to
 * the last conversational assistant; historical assistant semantics stay local. */
export function readSelectedRoleOutput(entries: any[], expected: {
    entryId: string; sessionId: string; launchId: string; role: string; checkpointLeafId: string;
    stage?: string; nativeIntent?: import('../workflow/native-role-output.js').NativeRoleIntentReceipt; allowLegacyString?: boolean; strictLegacyBlocks?: boolean;
}, source?: import('../workflow/native-role-output.js').NativeRoleSource | null): string {
    assertCheckpointSourceReadObservations(entries, expected);
    const declaredNative = entries.some(entry => entry.type === 'custom' && entry.customType === nativeRoleEntries.intent &&
        entry.data?.request?.binding?.launchId === expected.launchId && Object.hasOwn(entry.data.request.binding, 'nativeEvidencePolicy'));
    if ((expected.nativeIntent !== undefined || declaredNative) && !source)
        throw Error('NATIVE_FORMAT_SOURCE_UNAVAILABLE: captured native intent requires its original carrier source');
    if (source) {
        const receipt = expected.nativeIntent;
        if (!receipt || receipt.version !== 1 || receipt.launchId !== expected.launchId || receipt.role !== expected.role ||
            typeof receipt.stage !== 'string' || !receipt.stage || expected.stage !== undefined && receipt.stage !== expected.stage ||
            !Number.isSafeInteger(receipt.maxNativeTurns) || receipt.maxNativeTurns < 1 || receipt.maxNativeTurns > 100 ||
            [receipt.inputDigest, receipt.schemaDigest, receipt.requestDigest].some(value => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)))
            throw Error('NATIVE_FORMAT_SOURCE_UNAVAILABLE: original controller dispatch intent missing or changed');
        return readNativeRoleOutput(entries, expected.entryId, {
            ...expected, stage: receipt.stage, inputDigest: receipt.inputDigest,
            schemaDigest: receipt.schemaDigest, requestDigest: receipt.requestDigest
        }, source);
    }
    assertSourceReadSelectedFinalTail(entries, expected);
    const selected = entries.filter(entry => entry.id === expected.entryId);
    const entry = selected.length === 1 ? selected[0] : null;
    if (entry?.type !== 'message' || entry.message?.role !== 'assistant' || entry.message.stopReason !== 'stop')
        throw Error('Selected role assistant source unavailable');
    const content = entry.message.content;
    if (typeof content === 'string' && expected.allowLegacyString) return content;
    if (!Array.isArray(content) || expected.strictLegacyBlocks && !content.every((b: any) =>
        b?.type === 'text' && typeof b.text === 'string' || b?.type === 'thinking' && typeof b.thinking === 'string'))
        throw Error('Selected role assistant content unavailable');
    const texts = content.filter((b: any) => b?.type === 'text');
    if (texts.length !== 1 || typeof texts[0].text !== 'string') throw Error('Selected role assistant text unavailable');
    return texts[0].text;
}

/** Same fingerprint used by source accounting; a later change invalidates the witness. */
export function nativeHistoryIdentity(history: unknown): string | null {
    try {
        if (typeof history !== 'string') return null;
        const stat = lstatSync(history, { bigint: true });
        if (stat.isFile() && stat.nlink === 1n) return jsonSha256([stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String));
    } catch { /* Missing/replaced evidence is not current. */ }
    return null;
}
/** Entries, checkpoint and fingerprint must be consumed as one original observation. */
export async function readNativeHistoryWitness(file: string, expected?: NativeHistoryCheckpoint) {
    const historyIdentity = nativeHistoryIdentity(file);
    if (!historyIdentity) throw Error('Native history identity unavailable');
    const snapshot = await readNativeHistorySnapshot(file, expected);
    if (nativeHistoryIdentity(file) !== historyIdentity) throw Error('Native history changed during witnessed read');
    return { ...snapshot, historyIdentity };
}
