import type { CapacityLease } from './interaction-types.js';

/** A settled process does not establish that a retained request was never attempted. */
const attemptFields = ['nativePromptAttempted', 'nativeInputObserved', 'modelDispatchAttempted',
    'nativeManualAttempted', 'nativeUserBashAttempted', 'interruptedInputRetry'];
export const hasNativeInputAttempt = (data: Record<string, unknown>) => attemptFields.some(key => Object.hasOwn(data, key) && data[key] !== false);
export const nativeInputAttemptSql = (column: string) => `EXISTS (SELECT 1 FROM json_each(${column})
    WHERE key IN (${attemptFields.map(key => `'${key}'`).join(',')}) AND type<>'false')`;

/** A clean host receipt releases capacity only after its synchronous durable settlement commits. */
export function settleWithCapacity<T>(lease: CapacityLease | undefined, cleanup: string, commit: () => T, producerSettled = true): T {
    let result: T;
    try {
        result = commit();
    } catch (error) {
        try { lease?.release({ cleanup, settled: false }); }
        catch (releaseError) {
            throw new AggregateError([error, releaseError], 'Capacity settlement and its quarantine receipt both failed', { cause: error });
        }
        throw error;
    }
    lease?.release({ cleanup, settled: producerSettled });
    return result;
}
/** Evidence fields already used by governed/native recovery to distinguish
 * a never-allocated producer from an attempt requiring original cleanup. */
const allocationFlags = [
    'attainedCapture', 'allocatedNative', 'attainedNative', 'nativeClientInitialized',
    'modelDispatchAttempted', 'nativeInputObserved', 'nativePromptAttempted',
    'nativeManualAttempted', 'nativeUserBashAttempted',
] as const;
const allocationRecords = ['manifest', 'containerId', 'historyRef', 'nativeSessionId', 'nativeCheckpoint'] as const;
export function hasNoAllocatedProducer(data: Record<string, unknown>): boolean {
    return allocationFlags.every(key => data[key] === undefined || data[key] === null || data[key] === false) &&
        allocationRecords.every(key => data[key] === undefined || data[key] === null);
}
export const unallocatedProducerSql = (column: string) => [
    ...allocationFlags.map(key => `COALESCE(json_type(${column},'$.${key}'),'null') IN ('null','false')`),
    ...allocationRecords.map(key => `COALESCE(json_type(${column},'$.${key}'),'null')='null'`),
].join(' AND ');
/** Shared proof for historical queue refunds. Cancelled/released labels alone
 * do not establish cleanup. Admitted producers retain their family-specific
 * cleanup/recovery rules in their original consumers. Parameter: original work. */
export const cancelledCapacitySettlement = `WITH cancelled AS (
                SELECT r.id AS run,c.id AS lease FROM runs r JOIN capacity_leases c ON c.run=r.id AND c.work=r.work AND c.epoch=r.epoch
                WHERE r.work=? AND r.phase IN ('SETTLED','INTERRUPTED') AND r.reservation='released' AND c.state='CANCELLED'
                AND NOT EXISTS (SELECT 1 FROM capacity_leases other WHERE other.run=r.id AND other.id IS NOT c.id)
                AND CASE WHEN json_valid(r.data) AND json_valid(c.data) THEN
                    json_extract(r.data,'$.admission')='never-admitted' AND json_extract(r.data,'$.capacityId')=c.id
                    AND (json_extract(r.data,'$.cleanup')='not-allocated' OR
                        json_extract(r.data,'$.cleanup')='unbound' AND json_extract(r.data,'$.kind')='publication-judgment' AND json_type(r.data,'$.unbound')='true') AND json_type(c.data,'$.admitted')='false'
                    AND ${unallocatedProducerSql('r.data')} ELSE 0 END
            )`;
