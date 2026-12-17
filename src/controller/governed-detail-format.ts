// These are archive format limits. Readers must also accept records written
// before a project selected a smaller publication limit.
export const governedDetailBytes = 16 * 1024 * 1024;
export const governedChunkBytes = 1024 * 1024;
export const governedChunkedDetailBytes = 2 ** 31 - 2;
export const governedIndexBytes = 1024 * 1024;
export const governedPageBytes = 4096;

export interface SingleDetailReference {
    kind: 'governed-work-detail/v1';
    sha256: string;
    bytes: number;
}
export interface ChunkedDetailReference {
    kind: 'governed-work-detail/v2';
    sha256: string;
    bytes: number;
    indexSha256: string;
    indexBytes: number;
}
export type GovernedDetailReference = SingleDetailReference | ChunkedDetailReference;
const chunkedReferenceFields = ['kind', 'sha256', 'bytes', 'indexSha256', 'indexBytes'] as const;

export function isDetailHash(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
}

export function isGovernedDetailSize(kind: GovernedDetailReference['kind'], bytes: unknown): bytes is number {
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes)) return false;
    return kind === 'governed-work-detail/v1' ? bytes > 0 && bytes <= governedDetailBytes
        : bytes > governedDetailBytes && bytes <= governedChunkedDetailBytes;
}

export function isGovernedDetailReference(value: unknown): value is GovernedDetailReference {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const ref = value as Record<string, unknown>;
    if ((ref.kind !== 'governed-work-detail/v1' && ref.kind !== 'governed-work-detail/v2') ||
        !isDetailHash(ref.sha256) || !isGovernedDetailSize(ref.kind, ref.bytes))
        return false;
    // V1 readers have always accepted additional metadata.
    if (ref.kind === 'governed-work-detail/v1') return true;
    return isDetailHash(ref.indexSha256) && typeof ref.indexBytes === 'number' && Number.isSafeInteger(ref.indexBytes) &&
        ref.indexBytes > 0 && ref.indexBytes <= governedIndexBytes &&
        Object.keys(ref).length === chunkedReferenceFields.length && chunkedReferenceFields.every(key => Object.hasOwn(ref, key));
}
