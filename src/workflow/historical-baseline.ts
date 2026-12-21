import type { HistoricalBaselineDecision, HistoricalBaselineInput } from './types.js';
import { jsonSha256 } from '../shared/digest.js';
import { jsonByteLength } from '../shared/values.js';

// The existing complete role-input envelope, not a larger transport allowance.
const maximumBytes = 2 * 1024 * 1024;
const fail = (message: string): never => { throw Error('Historical BASE input unavailable: ' + message); };
type ObjectValue = Record<string, unknown>;
type Budget = { bytes: number };
function add(budget: Budget, bytes: number) {
    budget.bytes += bytes;
    if (budget.bytes > maximumBytes) fail('complete declaration exceeds role input bound');
}
function object(value: unknown, required: string[], optional: string[], budget: Budget): ObjectValue {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('expected object');
    const row = value as ObjectValue, keys = Object.keys(row);
    if (![Object.prototype, null].includes(Object.getPrototypeOf(row)) || Object.getOwnPropertyNames(row).length !== keys.length ||
        Object.values(Object.getOwnPropertyDescriptors(row)).some(field => !Object.hasOwn(field, 'value')) ||
        Object.getOwnPropertySymbols(row).length || required.some(key => !Object.hasOwn(row, key)) ||
        keys.some(key => !required.includes(key) && !optional.includes(key)))
        fail('unknown or missing field');
    add(budget, 2 + Math.max(0, keys.length - 1));
    for (const key of keys) add(budget, jsonByteLength(key) + 1);
    return row;
}
function text(value: unknown, budget: Budget, empty = false): asserts value is string {
    if (typeof value !== 'string' || !empty && !value.trim() || value.length > 32768 || Buffer.byteLength(value) > 32768 ||
        Buffer.from(value).toString('utf8') !== value)
        fail('invalid UTF-8 text');
    add(budget, jsonByteLength(value));
}
function sha(value: unknown, budget: Budget) {
    text(value, budget);
    if (!/^[a-f0-9]{64}$/.test(value)) fail('invalid SHA256');
}
function integer(value: unknown, budget: Budget) {
    if (!Number.isSafeInteger(value) || (value as number) < 0) fail('invalid integer');
    add(budget, String(value).length);
}
function array(value: unknown, budget: Budget, max = 1024): unknown[] {
    if (!Array.isArray(value)) fail('invalid dense array');
    const rows = value as unknown[];
    if (Object.getPrototypeOf(rows) !== Array.prototype || Object.getOwnPropertyNames(rows).length !== rows.length + 1 ||
        Object.values(Object.getOwnPropertyDescriptors(rows)).some(field => !Object.hasOwn(field, 'value')) || rows.length > max ||
        Object.getOwnPropertySymbols(rows).length || Object.keys(rows).length !== rows.length ||
        Array.from({ length: rows.length }, (_, index) => !Object.hasOwn(rows, index)).some(Boolean))
        fail('invalid dense array');
    add(budget, 2 + Math.max(0, rows.length - 1));
    return rows;
}
function distinct(values: string[], label: string) {
    if (new Set(values).size !== values.length) fail('duplicate ' + label);
}
function tuple(value: unknown, budget: Budget) {
    const row = object(value,
        ['planVersion', 'verificationVersion', 'requirementsVersion', 'contractsVersion', 'planHash', 'planningLaunchId', 'planningOutputId',
            'planningOutputHash'],
        [], budget);
    for (const key of ['planVersion', 'verificationVersion', 'requirementsVersion', 'contractsVersion', 'planningLaunchId', 'planningOutputId'])
        text(row[key], budget);
    sha(row.planHash, budget); sha(row.planningOutputHash, budget);
    return row;
}
/** Structural observation validation; original raw/parser/native comparison stays host-owned. */
function observation(value: unknown, budget: Budget) {
    const row = object(value, ['version', 'assertions'], ['cases'], budget);
    if (row.version !== 1) fail('unknown observation version');
    integer(row.version, budget);
    const ids: string[] = [];
    for (const item of array(row.assertions, budget)) {
        const entry = object(item, ['id', 'passed'], ['actual'], budget);
        text(entry.id, budget); ids.push(entry.id);
        if (typeof entry.passed !== 'boolean') fail('invalid assertion');
        add(budget, entry.passed ? 4 : 5);
        if (Object.hasOwn(entry, 'actual')) text(entry.actual, budget);
    }
    distinct(ids, 'assertion');
    if (Object.hasOwn(row, 'cases')) {
        const cases: string[] = [];
        for (const item of array(row.cases, budget, 64)) {
            const entry = object(item, ['id', 'inputDigest', 'observed'], [], budget);
            text(entry.id, budget); cases.push(entry.id); sha(entry.inputDigest, budget);
            const actual = object(entry.observed, ['kind', 'value'], [], budget);
            if (!['return', 'rejection'].includes(actual.kind as string)) fail('invalid case observation');
            text(actual.kind, budget);
            text(actual.value, budget, true);
            if (Buffer.byteLength(actual.value) > 16384) fail('case observation exceeds original parser bound');
        }
        distinct(cases, 'case observation');
    }
}
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as ObjectValue)[key])]));
    return value;
}
function freeze<T>(value: T): T {
    if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
    return value;
}
function capture(value: unknown, sealed: boolean): HistoricalBaselineInput {
    const version = (value as { version?: unknown } | null)?.version;
    const budget = { bytes: 0 },
        row = object(value,
            ['version', 'workId', 'taskSourceId', 'base', 'refresh', 'original', 'previous', 'duties', 'witnesses', 'dutyProjectionHash',
                ...(version === 2 ? ['originalCriteria', 'previousCarry'] : []), ...(sealed ? ['inputHash'] : [])],
            [], budget);
    if (row.version !== 1 && row.version !== 2) fail('unknown version'); integer(row.version, budget);
    text(row.workId, budget); text(row.taskSourceId, budget);
    const base = object(row.base, ['versionId', 'digest'], [], budget); text(base.versionId, budget); sha(base.digest, budget);
    const refresh = object(row.refresh, ['sourceId', 'fromContractsVersion', 'fromContractsHash', 'toContractsVersion', 'toContractsHash'], [], budget);
    for (const key of ['sourceId', 'fromContractsVersion', 'toContractsVersion']) text(refresh[key], budget);
    sha(refresh.fromContractsHash, budget); sha(refresh.toContractsHash, budget);
    if (refresh.fromContractsVersion === refresh.toContractsVersion || refresh.fromContractsHash === refresh.toContractsHash)
        fail('refresh has no changed rules');
    const original = tuple(row.original, budget), previous = tuple(row.previous, budget);
    if (row.version === 1 && (original.contractsVersion !== refresh.fromContractsVersion || previous.contractsVersion !== refresh.fromContractsVersion))
        fail('only one direct old-criteria transition is supported');
    if (row.version === 2) {
        const originalCriteria = object(row.originalCriteria, ['versionId', 'digest'], [], budget);
        text(originalCriteria.versionId, budget);
        sha(originalCriteria.digest, budget);
        if (originalCriteria.versionId !== original.contractsVersion || originalCriteria.versionId === refresh.fromContractsVersion ||
            previous.contractsVersion !== refresh.fromContractsVersion)
            fail('original fact and latest previous criteria correspondence changed');
        const carry = object(row.previousCarry, ['sourceId', 'sourceHash', 'inputHash', 'carryHash'], [], budget);
        text(carry.sourceId, budget);
        for (const key of ['sourceHash', 'inputHash', 'carryHash']) sha(carry[key], budget);
        if (carry.sourceId === refresh.sourceId) fail('previous adoption cannot be the current refresh');
    }
    const duties = array(row.duties, budget), dutyKeys: string[] = [], referenced = new Set<string>();
    if (!duties.length) fail('missing original duties');
    for (const item of duties) {
        const entry = object(item, ['requirementId', 'checkId', 'caseIds', 'reviewKey', 'receiptId'], [], budget);
        for (const key of ['requirementId', 'checkId', 'reviewKey', 'receiptId']) text(entry[key], budget);
        const ids = array(entry.caseIds, budget, 64); if (!ids.length) fail('missing original cases');
        for (const id of ids) text(id, budget); distinct(ids as string[], 'duty case');
        dutyKeys.push(JSON.stringify([entry.requirementId, entry.checkId, entry.reviewKey])); referenced.add(JSON.stringify([entry.checkId, entry.receiptId]));
    }
    distinct(dutyKeys, 'duty');
    const witnesses = array(row.witnesses, budget), witnessKeys: string[] = [];
    for (const item of witnesses) {
        const entry = object(item, ['checkId', 'receiptId', 'receiptHash', 'runId', 'runHash', 'observation', 'stdoutSha256', 'stdoutBytes'], [], budget);
        for (const key of ['checkId', 'receiptId', 'runId']) text(entry[key], budget);
        for (const key of ['receiptHash', 'runHash', 'stdoutSha256']) sha(entry[key], budget);
        integer(entry.stdoutBytes, budget); observation(entry.observation, budget);
        witnessKeys.push(JSON.stringify([entry.checkId, entry.receiptId]));
    }
    distinct(witnessKeys, 'witness');
    if (witnessKeys.length !== referenced.size || witnessKeys.some(key => !referenced.has(key))) fail('incomplete or unreferenced witnesses');
    sha(row.dutyProjectionHash, budget); if (sealed) sha(row.inputHash, budget);
    const { inputHash, ...body } = row;
    const expected = jsonSha256(canonical(body));
    if (sealed && inputHash !== expected) fail('declaration hash mismatch');
    // Include the seal in the same complete envelope before cloning.
    if (!sealed) add(budget, Buffer.byteLength('"inputHash":"' + expected + '",'));
    return freeze(JSON.parse(JSON.stringify({ ...body, inputHash: expected }))) as HistoricalBaselineInput;
}
type Unsealed<T> = T extends unknown ? Omit<T, 'inputHash'> : never;
export function sealHistoricalBaselineInput(value: Unsealed<HistoricalBaselineInput>): HistoricalBaselineInput { return capture(value, false); }
export function captureHistoricalBaselineInput(value: unknown): HistoricalBaselineInput { return capture(value, true); }
export function captureHistoricalBaselineDecision(value: unknown, input: HistoricalBaselineInput): HistoricalBaselineDecision {
    const budget = { bytes: 0 }, row = object(value, ['version', 'inputHash', 'verdict', 'reason'], [], budget);
    if (row.version !== input.version || row.inputHash !== input.inputHash || !['compatible', 'incompatible', 'needs-owner'].includes(row.verdict as string))
        fail('compatibility decision differs from captured input');
    integer(row.version, budget); sha(row.inputHash, budget); text(row.verdict, budget); text(row.reason, budget);
    return Object.freeze({ version: input.version, inputHash: input.inputHash, verdict: row.verdict, reason: row.reason }) as HistoricalBaselineDecision;
}
