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

const legacyImplementationAllowanceAction = 'Extend retained execution allowance; explicit resume implementChange';
const stageSelectors = ['capture', 'planChange', 'implementChange', 'checkChange', 'reviewChange', 'resolveChange', 'repairChange', 'confirmNit'];
const stageSelectorPrefix = new RegExp('^(?:' + stageSelectors.join('|') + ')(?:\\b|$)');

export function isRecordedChangeStageSelector(value: string): boolean {
    return value === 'source-fit' || stageSelectors.includes(value);
}

/** Translate historical stage selectors at the read boundary, without changing
 * their stored meaning or granting execution eligibility. Stronger current
 * settlement, authority, evidence and allowance holds remain the caller's duty. */
export function changeNextAction(workId: string, state: string, phase: string, recorded: string): string {
    if (['CANCELLED', 'INTERRUPTED'].includes(state))
        return `Work is ${state.toLowerCase()}; execution is stopped. Review original evidence in /work ${workId} or change inspect --work ${workId}. ` +
            `Explicit change resume --work ${workId} continues this same work after settlement, current holds, model/runtime prerequisites and shared allowance permit it. Original findings and consumed usage remain retained.`;
    if (recorded === 'source-fit')
        return `Inspect the pending directions and original request in /result ${workId}. Only verified owner input can change the requirements. ` +
            `Open /work ${workId} to review whether this task can resume.`;
    const recordedStageAction = recorded === legacyImplementationAllowanceAction || stageSelectorPrefix.test(recorded);
    if (state === 'DELIVERED' && phase === 'REVIEW_READY' && (recorded === 'local review-ready only' || recordedStageAction))
        return `Inspect the saved candidate with change inspect --work ${workId}, or open /result ${workId} for reviewed delivery actions. Review-ready does not grant delivery authority.`;
    if (recordedStageAction)
        return `Inspect original work with change inspect --work ${workId}. ` +
            `Use change resume --work ${workId} with the original model configuration and execution runtime after current holds are resolved and shared allowance is available.`;
    return recorded;
}
