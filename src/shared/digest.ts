import { createHash } from 'node:crypto';

/** Lowercase hexadecimal SHA-256 of UTF-8 text or raw bytes. */
export function sha256(data: string | Uint8Array): string {
    return createHash('sha256').update(data).digest('hex');
}

/** SHA-256 of a value's JSON serialization; equal serializations share one identity. */
export function jsonSha256(value: unknown): string {
    return sha256(JSON.stringify(value));
}

/** Whether a value is a lowercase hexadecimal SHA-256 digest. */
export function isSha256(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
}
