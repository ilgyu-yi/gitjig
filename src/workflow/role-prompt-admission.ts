import { maximumRolePromptBytes, operationalDefaults, wholeNumber } from '../app/operational-limits.js';

export const legacyRolePromptBytes = 2 * 1024 ** 2;
export type RolePromptAdmission = Readonly<{ version: 1; maximumBytes: number }>;

function assertMaximum(value: unknown): asserts value is number {
    if (!wholeNumber(value, 1, maximumRolePromptBytes))
        throw Error('Original role prompt resource selection is invalid');
}

export function captureRolePromptAdmission(): RolePromptAdmission {
    return Object.freeze({ version: 1, maximumBytes: operationalDefaults.rolePromptBytes });
}

/** Absence retains the original profile. Readers must use the authenticated
 * capture, never the current process default. */
export function readRolePromptAdmission(context: Record<string, unknown>): RolePromptAdmission | undefined {
    if (!Object.hasOwn(context, 'rolePromptAdmission')) return;
    const value = context.rolePromptAdmission as RolePromptAdmission;
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).sort().join(',') !== 'maximumBytes,version' || value.version !== 1)
        throw Error('Original role prompt resource declaration is invalid');
    assertMaximum(value.maximumBytes);
    return value;
}

export function nativeRolePromptDeclaration(binding: Record<string, string>): number | undefined {
    if (!Object.hasOwn(binding, 'rolePromptMaximumBytes')) return;
    const raw = binding.rolePromptMaximumBytes;
    if (typeof raw !== 'string' || !/^[1-9][0-9]*$/u.test(raw))
        throw Error('Original native role prompt resource selection is invalid');
    const maximum = Number(raw);
    assertMaximum(maximum);
    return maximum;
}

export function nativeRolePromptMaximum(binding: Record<string, string>): number {
    return nativeRolePromptDeclaration(binding) ?? legacyRolePromptBytes;
}
