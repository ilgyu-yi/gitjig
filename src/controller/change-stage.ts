import type { Role } from '../workflow/types.js';
const resolutionRoles = new Set<Role>(['challenger', 'adjudicator', 'reviewer', 'confirmer']);
type ProducerContinuation = 'plan' | 'implement' | 'repair' | 'review' | 'resolve' | 'confirm';
const producerStages = new Map<string, { role: Role; resume: ProducerContinuation }>([
    ['planning', { role: 'planner', resume: 'plan' }],
    ['planning-challenge', { role: 'challenger', resume: 'plan' }],
    ['planning-adjudication', { role: 'adjudicator', resume: 'plan' }],
    ['implementation', { role: 'implementer', resume: 'implement' }],
    ['substantive-repair', { role: 'repairer', resume: 'repair' }],
    ['fresh-review', { role: 'reviewer', resume: 'review' }],
    ['consumer-control-proposal', { role: 'reviewer', resume: 'review' }],
    ['review-adjudication', { role: 'adjudicator', resume: 'resolve' }],
    ['exact-nit-confirmation', { role: 'confirmer', resume: 'confirm' }],
]);
const legacyRoleContinuation: Readonly<Record<Role, ProducerContinuation>> = {
    planner: 'plan', challenger: 'plan', adjudicator: 'resolve', implementer: 'implement',
    repairer: 'repair', reviewer: 'review', confirmer: 'confirm',
};
const auxiliaryAdjudications = new Set(['source-fit', 'raw-assessment', 'publication-payload-fit']);

function producerStage(stage: unknown) {
    return typeof stage === 'string' ? producerStages.get(stage) : undefined;
}
export function isPlanningLaunchStage(stage: unknown): boolean {
    return producerStage(stage)?.resume === 'plan';
}
export function producerContinuation(role: Role, stage: unknown): ProducerContinuation | undefined {
    const producer = producerStage(stage);
    return producer && producer.role === role ? producer.resume : undefined;
}
/** Auxiliary judgments keep the existing continuation. Older launches may only identify the role. */
export function interruptedProducerContinuation(role: Role, stage: unknown): ProducerContinuation | null | undefined {
    if (role === 'adjudicator' && typeof stage === 'string' && auxiliaryAdjudications.has(stage)) return null;
    return producerContinuation(role, stage) ?? (Object.hasOwn(legacyRoleContinuation, role) ? legacyRoleContinuation[role] : undefined);
}
/** A recorded next action may include guidance following its original stage selector. */
export function continuationFromAction(action: string): ProducerContinuation | 'checks' | undefined {
    if (action.startsWith('check')) return 'checks';
    return (['plan', 'implement', 'repair', 'review', 'resolve', 'confirm'] as const).find(stage => action.startsWith(stage));
}
/** Only an actual planning/authoring receiver may treat absent plan paths as future outputs. */
export function rolePreparesCandidate(role: Role | undefined, stage: unknown): boolean {
    const producer = producerStage(stage);
    return !!producer && producer.role === role &&
        (producer.resume === 'plan' || producer.resume === 'implement' || producer.resume === 'repair');
}
export function roleUsesResolutionAllowance(role: Role | null): boolean {
    return role !== null && resolutionRoles.has(role);
}
/** Stage selection shared by execution and read-only prerequisite inspection. */
export function nextChangeStage(row: {
    phase: string;
    base: unknown;
    plan: unknown;
}, resume: string | null, retainedCandidateStage?: 'checks' | 'held'): string | undefined {
    return !row.plan && row.base ? 'plan' : resume ?? ({
        BASE_CAPTURED: 'plan',
        PLANNING: 'plan',
        PLAN_READY: retainedCandidateStage ?? 'implement',
        CANDIDATE_CAPTURED: 'checks',
        CHECKED: 'review',
        REVIEWING: 'review',
        RESOLVING: 'resolve',
        REPAIR_REQUIRED: 'repair',
        NIT_AUTHORIZED: 'confirm',
        // Legacy: nothing writes NIT_CHECKED now; retained rows still confirm.
        NIT_CHECKED: 'confirm',
        // Readiness evidence decides the actual continuation (ChangeCore.continuationStage).
        NIT_CONFIRMED: 'complete',
    } as Record<string, string>)[row.phase];
}
/** Mandatory model producers within a healthy stage; checks and capture use no model. */
export function changeStageRoles(stage: string | undefined): readonly Role[] {
    return ({
        plan: ['planner', 'challenger', 'adjudicator'],
        implement: ['implementer'],
        repair: ['repairer'],
        review: ['reviewer'],
        resolve: ['adjudicator'],
        confirm: ['confirmer'],
        'source-fit': ['adjudicator'],
        'raw-assessment': ['adjudicator'],
    } as Record<string, Role[]>)[stage ?? ''] ?? [];
}
