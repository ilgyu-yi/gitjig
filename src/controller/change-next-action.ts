/** Preserve historical raw evidence separately from current execution guidance. */
export function changeBlockerText(reason: string): string {
    const legacy = 'Accepted source scope change requires fresh planning; resume this same work with planChange';
    const current = 'Accepted source scope change requires fresh planning on this same work';
    if (reason === legacy) return current;
    if (reason === 'Error: ' + legacy) return 'Error: ' + current;
    return reason;
}

export const pendingDirectionReview = 'New directions require independent review before the previous result can be used.';
export function pendingDirectionAction(workId: string): string {
    return `Inspect the pending directions in /result ${workId}. Open /work ${workId} to review whether this task can resume.`;
}

export function historyRecoveryAction(workId: string, state: string): string {
    const stopped = state === 'CANCELLED' || state === 'INTERRUPTED' ? `Work is ${state.toLowerCase()}. ` : '';
    return stopped + `Restore the exact native history for the original findings or publication decision. ` +
        `Inspect /work ${workId}. When ready, use /change resume ${workId} or change resume --work ${workId} to recheck the original evidence. ` +
        'A replacement response cannot clear the missing evidence.';
}

const legacyImplementationAllowanceAction = 'Extend retained execution allowance; explicit resume implementChange';
const stageSelectors = ['capture', 'planChange', 'implementChange', 'checkChange', 'reviewChange', 'resolveChange', 'repairChange', 'confirmNit'];
const stageSelectorPrefix = new RegExp('^(?:' + stageSelectors.join('|') + ')(?:\\b|$)');
// Operation failures store a bare name. Matching prefixes here would replace
// written instructions such as "review the original evidence".
const operationStages = new Set([
    'plan', 'implement', 'repair', 'checks', 'review', 'resolve', 'confirm',
    'recover', 'raw-assessment', 'source-fit', 'source-fit-ready',
]);

export function isRecordedChangeStageSelector(value: string): boolean {
    return operationStages.has(value) || stageSelectors.includes(value);
}

/** Translate historical stage selectors at the read boundary, without changing
 * their stored meaning or granting execution eligibility. Stronger current
 * settlement, authority, evidence and allowance holds remain the caller's duty. */
export function changeNextAction(workId: string, state: string, phase: string, recorded: string): string {
    if (['CANCELLED', 'INTERRUPTED'].includes(state)) {
        if (recorded === historyRecoveryAction(workId, state)) return recorded;
        return `Work is ${state.toLowerCase()}; execution is stopped. Review original evidence in /work ${workId} or change inspect --work ${workId}. ` +
            `Explicit change resume --work ${workId} continues this same work after settlement, current holds, model/runtime prerequisites and shared allowance permit it. Original findings and consumed usage remain retained.`;
    }
    if (recorded === 'source-fit')
        return `Inspect the pending directions and original request in /result ${workId}. Only verified owner input can change the requirements. ` +
            `Open /work ${workId} to review whether this task can resume.`;
    if (operationStages.has(recorded)) {
        const restore = recorded === 'recover' ? 'If history is missing, restore the original session history. ' : '';
        return `Inspect the blockers and retained evidence in /work ${workId} or gitjig change inspect --work ${workId}. ` +
            restore + `After resolving the blockers, use gitjig change resume --work ${workId} only if you intend to continue this work.`;
    }
    const recordedStageAction = recorded === legacyImplementationAllowanceAction || stageSelectorPrefix.test(recorded);
    if (state === 'DELIVERED' && phase === 'REVIEW_READY' && (recorded === 'local review-ready only' || recordedStageAction))
        return `Inspect the saved candidate with change inspect --work ${workId}, or open /result ${workId} for reviewed delivery actions. Review-ready does not grant delivery authority.`;
    if (recordedStageAction)
        return `Inspect original work with change inspect --work ${workId}. ` +
            `Use change resume --work ${workId} with the original model configuration and execution runtime after current holds are resolved and shared allowance is available.`;
    return recorded;
}
