import { subjectActionInputVersion } from './subject-actions.js';
import type { Role } from './types.js';

const sampleFields = ['path', 'sha256', 'size', 'mode', 'effectiveMode'] as const;
export const sourceInventoryFileSampleLimit = 100;
type FileSample = [path: string, sha256: string, size: number, mode: number, effectiveMode: number];

export function sourceInventoryInput(role: Role, context: Record<string, unknown>): 1 | undefined {
    if (!Object.hasOwn(context, 'sourceInventoryInput')) return undefined;
    const input = context.sourceInventoryInput;
    if (role !== 'adjudicator' || context.stage !== 'review-adjudication' || subjectActionInputVersion(role, context) !== 2 ||
        !input || typeof input !== 'object' || Object.keys(input).length !== 1 || !('version' in input) || input.version !== 1)
        throw Error('Invalid source inventory input declaration');
    return 1;
}

function inventoryOf(context: Record<string, unknown>) {
    const inventory = context.sourceInventory;
    if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory))
        throw Error('Invalid source inventory');
    return inventory as Record<string, unknown>;
}

function mapSamples<Row>(inventory: Record<string, unknown>, transform: (entry: unknown) => Row) {
    const map = (sample: unknown) => {
        if (!Array.isArray(sample) || sample.length > sourceInventoryFileSampleLimit) throw Error('Invalid source inventory sample');
        return sample.map(transform);
    };
    return { baseSample: map(inventory.baseSample), candidateSample: map(inventory.candidateSample) };
}

function readFileSample(values: unknown): FileSample {
    if (!Array.isArray(values) || values.length !== sampleFields.length ||
        typeof values[0] !== 'string' || !values[0] || typeof values[1] !== 'string' || !/^[a-f0-9]{64}$/.test(values[1]) ||
        values.slice(2).some(value => !Number.isSafeInteger(value) || value < 0))
        throw Error('Invalid source inventory row');
    return values as FileSample;
}

function encodeFileSample(entry: unknown): FileSample {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).length !== sampleFields.length ||
        !sampleFields.every(field => Object.hasOwn(entry, field)))
        throw Error('Invalid source inventory row');
    const file = entry as Record<(typeof sampleFields)[number], unknown>;
    return readFileSample(sampleFields.map(field => file[field]));
}

function decodeFileSample(entry: unknown) {
    const [path, sha256, size, mode, effectiveMode] = readFileSample(entry);
    return { path, sha256, size, mode, effectiveMode };
}

/** Encode samples for the native prompt. All metadata remains on its original side. */
export function presentSourceInventory(role: Role, context: Record<string, unknown>) {
    if (!sourceInventoryInput(role, context)) return context;
    const inventory = inventoryOf(context);
    if (Object.hasOwn(inventory, 'fileSampleFields')) throw Error('Source inventory is already encoded');
    return { ...context, sourceInventory: { fileSampleFields: sampleFields, ...inventory, ...mapSamples(inventory, encodeFileSample) } };
}

export function restoreSourceInventory(role: Role, context: Record<string, unknown>, launch: Record<string, unknown>) {
    const version = sourceInventoryInput(role, context);
    if (sourceInventoryInput(role, launch) !== version) throw Error('Original source inventory declaration changed');
    if (!version) {
        if (context.sourceInventory && typeof context.sourceInventory === 'object' &&
            Object.hasOwn(context.sourceInventory, 'fileSampleFields'))
            throw Error('Original source inventory declaration is unavailable');
        return context;
    }
    const { fileSampleFields, ...inventory } = inventoryOf(context);
    if (!Array.isArray(fileSampleFields) || fileSampleFields.length !== sampleFields.length ||
        !sampleFields.every((field, index) => field === fileSampleFields[index]))
        throw Error('Original source inventory sample fields changed');
    return { ...context, sourceInventory: { ...inventory, ...mapSamples(inventory, decodeFileSample) } };
}
