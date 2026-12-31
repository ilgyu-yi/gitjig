/** These bounds also describe recorded delegations. Keep historical readers on their original ranges. */
export function isDelegationLimit(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 100;
}

/** Ordinary owner turns default to their bound project. An explicit list replaces that default. */
export function assignmentProjects(project: string | null, configured?: readonly string[]): readonly string[] {
    return configured ?? (project ? [project] : []);
}

/** Check for blank input after trimming, but count and retain the exact original bytes. */
export function isOwnerRecoveryReason(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0 && Buffer.byteLength(value) <= 4096;
}
