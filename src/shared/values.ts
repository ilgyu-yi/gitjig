/** A plain JSON-style object: not null and not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The value itself when it is a plain object record, otherwise undefined. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
    return isRecord(value) ? value : undefined;
}

/** A lowercase hexadecimal UUID of any version. */
export function isUuid(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);
}

/** A lowercase random (version 4) UUID, as produced by `crypto.randomUUID`. */
export function isUuidV4(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value);
}

/** Retained list pages share a size range. Each reader chooses its default and validates its own cursor. */
export function isPageSize(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 100;
}

/** Freeze an acyclic JSON value in place, including nested arrays and records. */
export function freezeJson<T>(value: T): T {
    if (value && typeof value === 'object') {
        for (const child of Object.values(value)) freezeJson(child);
        Object.freeze(value);
    }
    return value;
}

/** UTF-8 byte length of a value's JSON serialization. */
export function jsonByteLength(value: unknown): number {
    return Buffer.byteLength(JSON.stringify(value));
}

/** Whether two values have the same JSON serialization. */
export function sameJson(left: unknown, right: unknown): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
}
