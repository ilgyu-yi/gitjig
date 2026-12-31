export type GoalEndpoint = 'response' | 'review-ready-change' | 'landed-change';
export type GoalState = 'READY' | 'ACTIVE' | 'REVIEWING' | 'PAUSED' | 'WAITING_INPUT' | 'WAITING_DEPENDENCY' | 'BLOCKED' | 'BUDGET_EXHAUSTED' | 'INTERRUPTED' | 'COMPLETED' | 'CANCELLED';
export type GoalCreationHold = { kind: 'goal'; goalId: string } | { kind: 'inputs' } | { kind: 'conversation' };
export interface GoalProgress {
    disposition: 'continue' | 'need-owner' | 'wait-external' | 'propose-completion';
    plan: string;
    nextAction: string;
    reason: string;
    resultIds: string[];
}
export interface GoalVerdict {
    verdict: 'pass' | 'reject';
    reason: string;
    findings: {
        criterion: number;
        description: string;
    }[];
    resolvedFindingIds: string[];
}
export interface GoalFinding {
    id: string;
    attemptId: string;
    criterion: number;
    description: string;
    state: 'pending' | 'resolved' | 'owner-superseded';
    resolution?: {
        attemptId?: string;
        reason: string;
    };
}
export type GoalInputHold = { conversationId: string; inputId: string; runId: string; workId: string };
export interface GoalView {
    goalId: string;
    conversationId: string;
    projectId: string | null;
    revision: number;
    state: GoalState;
    externalWait: boolean;
    /** Null preserves a historical goal with no owner-selected endpoint. */
    endpoint: GoalEndpoint | null;
    objective: string;
    criteria: string[];
    turnLimit: number;
    startedAttempts: number;
    /** Current guidance for an exhausted goal or an extension after an exhaustion stop. */
    turnGuidance?: string;
    nextAction: string;
    reason: string;
    plan: string;
    findings: GoalFinding[];
    pendingInputId: string | null;
    reviewConversationId: string | null;
    /** Review history remains inspectable even when findings no longer match. */
    findingHistoryHold?: string;
    /** Delivery of the interrupted attempt's original input still needs reconciliation. */
    authorInputHold?: GoalInputHold;
    reviewInputHold?: GoalInputHold;
    /** A stopped runner's admitted attempt is retained until an accepted start. */
    attemptRecovery?: 'ready' | 'held';
    /** A settled retry and the owner's pending direction on the same turn. */
    skippableRetry?: { inputId: string; ownerInputId: string; runId: string; fingerprint: string; recordedOwner?: true };
    attempts: {
        attemptId: string;
        ordinal: number;
        kind: 'author' | 'reviewer';
        conversationId: string;
        inputId: string;
        runId: string;
        state: string;
        data: unknown;
    }[];
    events: {
        eventId: string;
        kind: string;
        data: unknown;
    }[];
    acceptedReview?: {
        attemptId: string;
        runId: string;
        proposalHash: string;
    };
}
export type GoalStopResult = GoalView | (GoalSummary & { historyUnavailable: { reason: string; nextAction: string } });
export type GoalSummary = Omit<GoalView, 'attempts' | 'events' | 'externalWait' | 'authorInputHold' | 'reviewInputHold' | 'attemptRecovery' | 'skippableRetry' | 'findingHistoryHold'>;
/** Read-only current owner question; the input receipt and explicit resume own admission. */
export interface GoalOwnerInputRequest {
    goalId: string;
    revision: number;
    conversationId: string;
    workId: string;
    attemptId: string;
    fingerprint: string;
}
