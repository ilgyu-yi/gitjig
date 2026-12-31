import { isSha256 } from '../shared/digest.js';
import { isRecord } from '../shared/values.js';
import type { NativeCheckpoint } from './types.js';

export const nativeHistoryByteLimit = 32 * 1024 * 1024;

/** Stored shape only. Each reader still binds its session and verifies the bytes it consumes. */
export function isNativeCheckpoint(value: unknown): value is NativeCheckpoint {
    return isRecord(value) && typeof value.sessionId === 'string' && value.sessionId.length > 0 &&
        typeof value.leafId === 'string' && value.leafId.length > 0 &&
        typeof value.bytes === 'number' && Number.isSafeInteger(value.bytes) && value.bytes > 0 &&
        value.bytes <= nativeHistoryByteLimit && isSha256(value.sha256);
}

/** One owned vocabulary for physical records and logical SDK projection. */
export const nativeRoleEntries = Object.freeze({
    intent: 'gitjig.native-role-intent/v1', sdk: 'gitjig.native-role-sdk/v1',
    settlement: 'gitjig.native-role-settlement/v1', material: 'gitjig.native-role-material/v1', final: 'gitjig.native-role-final/v1',
    recovery: 'gitjig.native-role-recovery/v1', staging: 'gitjig.native-role-staging/v1', capture: 'gitjig.native-role-capture/v2'
});
export interface NativeRecord { id: string; parentId?: string | null; type: string; customType?: string; data?: any; message?: any }
