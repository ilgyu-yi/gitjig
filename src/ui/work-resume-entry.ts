import type { Controller } from '../controller/controller.js';
import { inspectDepletedContinuationAllowance } from './work-allowance-presentation.js';
import { availableWorkAllowance, isWorkSettlementUnconfirmed } from '../controller/work-recovery.js';

export function workOriginLifecycle(origin: ReturnType<Controller['inspectConversation']> | undefined) {
    return origin && [origin.conversationId, origin.generation, origin.projectId, origin.archived, origin.deleted, origin.lifecycle?.lastAction?.actionId];
}

/** Observe the original work for navigation. The resume command owns confirmation and admission. */
export function inspectWorkResumeEntry(controller: Controller, work: ReturnType<Controller['inspectWorkRecovery']>, canExecute: boolean) {
    let origin: ReturnType<Controller['inspectConversation']> | undefined;
    if (work.conversationId) {
        try { origin = controller.inspectConversation(work.conversationId); }
        catch { /* Original evidence stays readable when its conversation is unavailable. */ }
    }
    const originOpen = !!origin && !origin.archived && !origin.deleted;
    const originBlocked = !!work.conversationId && !originOpen;
    const originHeld = !!work.sourceConversationId && originBlocked;
    const live = work.governed && controller.hasLiveChangeOperation(work.workId);
    let developmentAllowance: ReturnType<Controller['inspectChangeDevelopmentAllowance']> | undefined;
    let developmentHold: string | undefined;
    if (work.governed) {
        try {
            developmentAllowance = controller.inspectChangeDevelopmentAllowance(work.workId);
            developmentHold = developmentAllowance.allowance.hold ?? undefined;
        } catch {
            developmentHold = 'Original development allowance is unavailable; inspect this original work before execution';
        }
    }
    const settlementHeld = isWorkSettlementUnconfirmed(work.state) || work.recoveryHold?.kind === 'settlement' ||
        developmentAllowance?.allowance.activity === 'unconfirmed';
    const eligible = canExecute && work.governed && !work.predecessorRecovery && work.recoveryHold?.kind !== 'unavailable' &&
        !work.recoveryHold?.workflowCriteriaBlocksResume &&
        (['ACTIVE', 'BLOCKED', 'INTERRUPTED', 'CANCELLED'].includes(work.state) ||
            work.state === 'DELIVERED' && work.heldDirectionCount > 0);
    // A fresh managed start uses its ordinary source's balance. A local retry uses its original work's balance.
    const executionHeld = !work.governed && !settlementHeld &&
        (work.kind === 'ordinary-conversation' && work.state === 'ACTIVE' ||
            work.kind === 'command-observation' && ['DELIVERED', 'BLOCKED', 'CANCELLED', 'INTERRUPTED'].includes(work.state)) &&
        availableWorkAllowance(work.execution) === 0;
    const allowanceHold = eligible && !live ? inspectDepletedContinuationAllowance(controller, work.workId, work)
        : executionHeld ? 'execution' as const : undefined;
    const allowanceExtension = allowanceHold ? controller.inspectWorkAllowanceExtension(work.workId) : undefined;
    const allowanceUnsettled = !!allowanceExtension?.unsettled;
    const activationGuide = !live && !settlementHeld && work.activationPending && ['ACTIVE', 'INTERRUPTED', 'CANCELLED'].includes(work.state);
    const runtime = activationGuide ? controller.options.runtimeProfile : undefined;
    const resumeAvailable = eligible && !settlementHeld && !live && !originHeld && !allowanceHold && !developmentHold && (!activationGuide || !!runtime);
    return {
        origin, originOpen, originBlocked, originHeld, live, settlementHeld, allowanceHold, allowanceUnsettled, allowanceExtension,
        activationGuide, runtime, resumeAvailable, developmentAllowance, developmentHold
    };
}
