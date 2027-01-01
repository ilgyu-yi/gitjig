/** Owner process defaults, never project preferences or procedure authority.
 * Read once on module initialization; new admissions retain their chosen values.
 * Historical evidence validators must not use these mutable operational choices. */
import { constants as bufferConstants } from 'node:buffer';

export const maximumTimerMs = 2 ** 31 - 1;
// A multi-step operation can contain many HTTP reads or several bulk transfers.
// These are foreground allowances. Read freshness and teardown use their own clocks.
export const defaultOperationTimeoutMs = 60 * 60_000;
export const defaultTransferTimeoutMs = 10 * 60_000;
export const defaultServiceRequestTimeoutMs = 2 * 60_000;
export const maximumNativeGitCommandTimeoutMs = 3_600_000;
export const maximumGitOutputBytes = 16 * 1024 ** 2;
// These consumers materialize UTF-8 text. A Buffer-only limit overstates support.
export const maximumTextBytes = Math.min(bufferConstants.MAX_STRING_LENGTH, bufferConstants.MAX_LENGTH - 1);
// Project reads return base64 inside a JSON stdout envelope.
export const maximumReadBytes = Math.floor((maximumTextBytes - 1024) * 3 / 4);
export const maximumAllowance = Number.MAX_SAFE_INTEGER - 2;
// Supported generated-review resource profile. Native framing and model-context
// admission remain separate and can refuse an otherwise valid resource choice.
export const maximumGoalEvidenceBytes = 8 * 1024 ** 2;
// This is a supported input profile, independent of model and Native history capacity.
export const maximumRolePromptBytes = 8 * 1024 ** 2;

export function wholeNumber(value: unknown, minimum = 1, maximum = Number.MAX_SAFE_INTEGER): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

type LimitDefinition = readonly [variable: string, defaultValue: number, maximum: number, minimum?: number];
const definitions = {
    goalTurns: ['GITJIG_GOAL_TURNS', 256, maximumAllowance],
    goalEvidenceBytes: ['GITJIG_GOAL_EVIDENCE_MAX_BYTES', 1024 ** 2, maximumGoalEvidenceBytes],
    rolePromptBytes: ['GITJIG_ROLE_PROMPT_MAX_BYTES', 4 * 1024 ** 2, maximumRolePromptBytes],
    // Size for 256 turns with several checks and recovery per turn. These are
    // independent startup defaults. Changing one limit never increases another.
    workExecution: ['GITJIG_WORK_EXECUTION_LIMIT', 8192, maximumAllowance],
    driveSteps: ['GITJIG_MAX_DRIVE_STEPS', 4096, maximumAllowance],
    baseRepairs: ['GITJIG_BASE_REPAIRS', 128, maximumAllowance],
    technicalReentries: ['GITJIG_TECHNICAL_REENTRIES', 128, maximumAllowance],
    providerRequests: ['GITJIG_MAX_PROVIDER_REQUESTS', 1000, maximumAllowance],
    captureEntries: ['GITJIG_CAPTURE_MAX_ENTRIES', 1_000_000, maximumAllowance],
    captureBytes: ['GITJIG_CAPTURE_MAX_BYTES', 8 * 1024 ** 3, maximumAllowance],
    hostedOperationMs: ['GITJIG_HOSTED_OPERATION_MS', defaultOperationTimeoutMs, maximumTimerMs],
    captureTimeoutMs: ['GITJIG_CAPTURE_TIMEOUT_MS', defaultOperationTimeoutMs, maximumTimerMs],
    scopeFreeDiskBytes: ['GITJIG_SCOPE_FREE_DISK_BYTES', 1024 ** 3, Number.MAX_SAFE_INTEGER, 0],
    readBytes: ['GITJIG_MAX_READ_BYTES', 16 * 1024 ** 2, maximumReadBytes],
    resultBytes: ['GITJIG_RESULT_MAX_BYTES', 256 * 1024 ** 2, maximumTextBytes],
    artifactTimeoutMs: ['GITJIG_ARTIFACT_TIMEOUT_MS', defaultTransferTimeoutMs, maximumTimerMs],
    inputQueue: ['GITJIG_INPUT_QUEUE_LIMIT', 1000, maximumAllowance],
    nativeCacheBytes: ['GITJIG_NATIVE_CACHE_BYTES', 256 * 1024 ** 2, maximumAllowance, 0],
    nativeCacheEntries: ['GITJIG_NATIVE_CACHE_ENTRIES', 32, maximumAllowance, 0],
} as const satisfies Record<string, LimitDefinition>;

type Name = keyof typeof definitions;
type Environment = Readonly<Record<string, string | undefined>>;
type LimitSetting = Readonly<{
    value: number | null;
    source: string;
    default: number;
    minimum: number;
    maximum: number;
    diagnostic: string | null;
}>;

function readSetting(key: Name, environment: Environment): LimitSetting {
    const [name, fallback, maximum, minimum = 1] = definitions[key];
    const raw = environment[name];
    const value = raw === undefined ? fallback : /^\d+$/u.test(raw) ? Number(raw) : NaN;
    let diagnostic = null;
    if (!wholeNumber(value, minimum, maximum)) {
        diagnostic = `${name} must be a whole number from ${minimum} to ${maximum}; correct this startup environment variable`;
        if (key === 'nativeCacheBytes' || key === 'nativeCacheEntries')
            diagnostic += '; decoded caching is disabled and historical reads remain available';
    }
    return Object.freeze({
        value: diagnostic ? null : value, source: raw === undefined ? 'default' : name,
        default: fallback, minimum, maximum, diagnostic
    });
}

function inspectOperationalLimits(environment: Environment) {
    const settings = {} as Record<Name, LimitSetting>;
    for (const key of Object.keys(definitions) as Name[])
        settings[key] = readSetting(key, environment);
    return Object.freeze(settings);
}

function selectedValue(setting: LimitSetting): number {
    if (setting.value === null) throw Error(setting.diagnostic!);
    return setting.value;
}

export function resolveOperationalLimits(environment: Environment) {
    const settings = inspectOperationalLimits(environment);
    for (const setting of Object.values(settings)) selectedValue(setting);
    return settings;
}

export const operationalLimitSettings = inspectOperationalLimits(process.env);

// Validate only the setting an operation uses. Inspection and history stay available
// even when a different operation needs a corrected environment variable.
function lazyDefaults(settings: typeof operationalLimitSettings) {
    const defaults = {} as Record<Name, number>;
    for (const key of Object.keys(settings) as Name[]) {
        Object.defineProperty(defaults, key, {
            enumerable: true,
            get: () => selectedValue(settings[key])
        });
    }
    return Object.freeze(defaults);
}

export const operationalDefaults = lazyDefaults(operationalLimitSettings);
