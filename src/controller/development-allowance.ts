import { maximumAllowance, operationalDefaults, operationalLimitSettings } from '../app/operational-limits.js';
/** Owner development episodes are separate from legacy run reservations. The
 * only writer is the host admission transaction; original runs keep history. */
export interface DevelopmentPolicy {
    version: 1;
    baseRepairs: number;
    conditionalRepairs: 0 | 1;
    technicalReentries: number;
    activeTimeMs: null;
    providerRequests: null;
    cost: 'unavailable';
}
export const defaultDevelopmentPolicy: Readonly<DevelopmentPolicy> = Object.freeze({
    version: 1, baseRepairs: operationalLimitSettings.baseRepairs.value ?? operationalLimitSettings.baseRepairs.default,
    conditionalRepairs: 1, technicalReentries: operationalLimitSettings.technicalReentries.value ?? operationalLimitSettings.technicalReentries.default,
    activeTimeMs: null, providerRequests: null, cost: 'unavailable',
});
/** Fresh admission validates relevant explicit settings; display/old reads stay available. */
export function configuredDevelopmentPolicy(): DevelopmentPolicy {
    return { ...defaultDevelopmentPolicy, baseRepairs: operationalDefaults.baseRepairs, technicalReentries: operationalDefaults.technicalReentries };
}
interface DevelopmentEpisode {
    id: string;
    kind: 'development' | 'repair';
    ordinal: number;
    firstRun: string;
    lastRun: string;
    startingCandidate: string | null;
    producedCandidate: string | null;
    needsRepair: boolean;
}
export interface DevelopmentProgressProof {
    kind: 'check-improvement';
    before: string;
    after: string;
    fingerprint: string;
}
export interface DevelopmentState {
    version: 1;
    source: string;
    origin: string;
    policy: DevelopmentPolicy;
    developmentConsumed: 0 | 1;
    repairsConsumed: number;
    lastRun: string | null;
    reentries: { checkpoint: string; run: string }[];
    current: DevelopmentEpisode | null;
    conditional: DevelopmentProgressProof | null;
}
export interface DevelopmentAllowanceView {
    format: 'development-episodes-v1' | 'legacy-role-allowance';
    status: 'not-started' | 'open' | 'held' | 'needs-repair' | 'ready' | 'stopped' | 'unavailable';
    development: { used: number; limit: 1 } | null;
    repairs: { used: number; baseLimit: number; conditionalLimit: number; hardLimit: number; conditionalUsed: boolean } | null;
    technicalReentries: { used: number; limit: number } | null;
    current: Pick<DevelopmentEpisode, 'id' | 'kind' | 'ordinal' | 'startingCandidate' | 'producedCandidate'> | null;
    candidateVersion: string | null;
    activity: 'owned-operation' | 'idle' | 'unconfirmed';
    activeTimeMs: null;
    providerRequests: null;
    cost: 'unavailable';
    modelDiagnosis: 'disabled';
    hold: string | null;
    diagnosis: { kind: 'retained-host-evidence'; failureKind: 'producer' | 'candidate-check' | 'review-findings'; runId: string; launchId: string | null; checkId: string | null; state: string; cleanup: string | null; issues: string[]; receiptId: string | null; findingIds: string[]; omitted: number } | null;
    nextAction: string;
}
function object(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Development allowance object unavailable');
    if (![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.getOwnPropertySymbols(value).length ||
        Object.getOwnPropertyNames(value).length !== Object.keys(value).length ||
        Object.values(Object.getOwnPropertyDescriptors(value)).some(field => !Object.hasOwn(field, 'value')))
        throw Error('Plain retained development allowance data required');
    return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: string[]) {
    if (Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key)))
        throw Error('Development allowance metadata unsupported');
}
function integer(value: unknown, maximum: number): value is number {
    return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= maximum;
}
function id(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.length <= 512; }
export function developmentPolicy(value: unknown): DevelopmentPolicy {
    const v = object(value);
    keys(v, ['version', 'baseRepairs', 'conditionalRepairs', 'technicalReentries', 'activeTimeMs', 'providerRequests', 'cost']);
    if (v.version !== 1 || !integer(v.baseRepairs, maximumAllowance) || !integer(v.conditionalRepairs, 1) || !integer(v.technicalReentries, maximumAllowance) ||
        v.activeTimeMs !== null || v.providerRequests !== null || v.cost !== 'unavailable') throw Error('Finite supported development policy required');
    return structuredClone(v) as unknown as DevelopmentPolicy;
}
export function developmentState(value: unknown): DevelopmentState {
    const v = object(value);
    keys(v, ['version', 'source', 'origin', 'policy', 'developmentConsumed', 'repairsConsumed', 'lastRun', 'reentries', 'current', 'conditional']);
    const policy = developmentPolicy(v.policy);
    if (v.version !== 1 || !id(v.source) || !id(v.origin) || !integer(v.developmentConsumed, 1) || !integer(v.repairsConsumed, repairLimit(policy)) ||
        v.lastRun !== null && !id(v.lastRun) || !Array.isArray(v.reentries) || v.reentries.length > policy.technicalReentries)
        throw Error('Original development allowance unavailable');
    const seen = new Set<string>();
    if (Object.getPrototypeOf(v.reentries) !== Array.prototype || Object.getOwnPropertyNames(v.reentries).length !== v.reentries.length + 1 ||
        Object.getOwnPropertySymbols(v.reentries).length ||
        Object.values(Object.getOwnPropertyDescriptors(v.reentries)).some(field => !Object.hasOwn(field, 'value')))
        throw Error('Dense retained technical reentry data required');
    for (const entry of v.reentries) {
        const e = object(entry); keys(e, ['checkpoint', 'run']);
        if (typeof e.checkpoint !== 'string' || !/^[a-f0-9]{64}$/u.test(e.checkpoint) || !id(e.run) || seen.has(e.checkpoint))
            throw Error('Original technical reentry accounting unavailable');
        seen.add(e.checkpoint);
    }
    if (v.current !== null) {
        const e = object(v.current); keys(e, ['id', 'kind', 'ordinal', 'firstRun', 'lastRun', 'startingCandidate', 'producedCandidate', 'needsRepair']);
        if (!id(e.id) || !['development', 'repair'].includes(e.kind as string) || !integer(e.ordinal, Number.MAX_SAFE_INTEGER) || e.ordinal < 1 ||
            !id(e.firstRun) || !id(e.lastRun) ||
            e.startingCandidate !== null && !id(e.startingCandidate) || e.producedCandidate !== null && !id(e.producedCandidate) ||
            typeof e.needsRepair !== 'boolean' ||
            e.ordinal !== 1 + (v.repairsConsumed as number) || (e.kind === 'development') !== (e.ordinal === 1) || v.developmentConsumed !== 1)
            throw Error('Original development episode unavailable');
        if (e.lastRun !== v.lastRun || e.needsRepair && e.producedCandidate === null)
            throw Error('Original produced candidate or technical run correspondence lost');
    } else if (v.developmentConsumed !== 0 || v.repairsConsumed !== 0) throw Error('Charged development episode lost');
    if (v.conditional !== null) {
        const p = object(v.conditional); keys(p, ['kind', 'before', 'after', 'fingerprint']);
        if (p.kind !== 'check-improvement' || !id(p.before) || !id(p.after) || p.before === p.after || typeof p.fingerprint !== 'string' ||
            !/^[a-f0-9]{64}$/u.test(p.fingerprint) || policy.conditionalRepairs !== 1 || (v.repairsConsumed as number) < 1)
            throw Error('Conditional development progress unavailable');
    } else if ((v.repairsConsumed as number) > policy.baseRepairs) throw Error('Conditional repair lacks original progress');
    return structuredClone(v) as unknown as DevelopmentState;
}
export function initialDevelopmentState(source: string, policy: DevelopmentPolicy): DevelopmentState {
    return {
        version: 1, source, origin: source, policy: developmentPolicy(policy), developmentConsumed: 0, repairsConsumed: 0, lastRun: null,
        reentries: [], current: null, conditional: null
    };
}

function repairLimit(policy: DevelopmentPolicy): number {
    return policy.baseRepairs + policy.conditionalRepairs;
}

function baseRepairsConsumed(state: DevelopmentState): number {
    return state.repairsConsumed - (state.conditional ? 1 : 0);
}

export function minimumDevelopmentCeilings(state?: DevelopmentState) {
    return {
        baseRepairs: state ? baseRepairsConsumed(state) : 0,
        conditionalRepairs: state?.conditional ? 1 : 0,
        technicalReentries: state?.reentries.length ?? 0,
    };
}

export function assertDevelopmentPolicyPreservesUsage(state: DevelopmentState | undefined, policy: DevelopmentPolicy) {
    const minimum = minimumDevelopmentCeilings(state);
    if (policy.baseRepairs < minimum.baseRepairs || policy.conditionalRepairs < minimum.conditionalRepairs ||
        policy.technicalReentries < minimum.technicalReentries) {
        throw Error('A development policy cannot erase spent episodes or conditional progress');
    }
}

export function developmentUsage(state: DevelopmentState): Pick<DevelopmentAllowanceView, 'development' | 'repairs' | 'technicalReentries' | 'current'> {
    const { policy, current } = state;
    return {
        development: { used: state.developmentConsumed, limit: 1 },
        repairs: {
            used: state.repairsConsumed, baseLimit: policy.baseRepairs, conditionalLimit: policy.conditionalRepairs,
            hardLimit: repairLimit(policy), conditionalUsed: state.conditional !== null,
        },
        technicalReentries: { used: state.reentries.length, limit: policy.technicalReentries },
        current: current && {
            id: current.id, kind: current.kind, ordinal: current.ordinal,
            startingCandidate: current.startingCandidate, producedCandidate: current.producedCandidate,
        },
    };
}

type ReadDevelopmentProgress = () => DevelopmentProgressProof | undefined;
type DevelopmentAdmission = { hold: string; progress?: never } | { hold: null; progress?: DevelopmentProgressProof };

/** Read progress only when it can admit a repair. The host owns evidence authentication. */
export function evaluateDevelopmentAdmission(state: DevelopmentState, options: {
    technicalCheckpoint?: string | undefined;
    admitEpisode?: boolean | undefined;
    readProgress?: ReadDevelopmentProgress;
}): DevelopmentAdmission {
    const checkpoint = options.technicalCheckpoint;
    if (checkpoint) {
        if (state.reentries.some(entry => entry.checkpoint === checkpoint))
            return { hold: 'This original failure already used its one qualified technical reentry' };
        if (state.reentries.length >= state.policy.technicalReentries)
            return { hold: 'Development technical reentry ceiling exhausted' };
    }

    if (options.admitEpisode === false || !state.current?.needsRepair) return { hold: null };
    if (state.repairsConsumed >= repairLimit(state.policy)) return { hold: 'Development repair episode ceiling exhausted' };
    if (baseRepairsConsumed(state) < state.policy.baseRepairs) return { hold: null };

    const progress = state.conditional ? undefined : options.readProgress?.();
    return progress ? { hold: null, progress } : { hold: 'Conditional repair requires new authenticated check improvement' };
}

/** The caller binds the original checkpoint and commits the transition with its run. */
export function reserveDevelopmentEpisode(state: DevelopmentState, input: {
    runId: string; episodeId: string; candidate: string | null; technicalCheckpoint?: string | undefined;
    progress?: DevelopmentProgressProof; admitEpisode?: boolean;
}, readProgress: ReadDevelopmentProgress = () => input.progress): DevelopmentState {
    const next = developmentState(state);
    const admission = evaluateDevelopmentAdmission(next, {
        technicalCheckpoint: input.technicalCheckpoint,
        admitEpisode: input.admitEpisode,
        readProgress,
    });
    if (admission.hold !== null) throw Error(admission.hold);
    if (input.technicalCheckpoint)
        next.reentries.push({ checkpoint: input.technicalCheckpoint, run: input.runId });
    next.lastRun = input.runId;
    if (input.admitEpisode !== false && (!next.current || next.current.needsRepair)) {
        const repair = !!next.current;
        if (repair) {
            if (admission.progress) next.conditional = structuredClone(admission.progress);
            next.repairsConsumed++;
        } else next.developmentConsumed = 1;
        next.current = {
            id: input.episodeId, kind: repair ? 'repair' : 'development', ordinal: 1 + next.repairsConsumed,
            firstRun: input.runId, lastRun: input.runId, startingCandidate: input.candidate, producedCandidate: null, needsRepair: false
        };
    } else if (next.current) next.current.lastRun = input.runId;
    return developmentState(next);
}
