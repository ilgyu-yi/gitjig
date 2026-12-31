import type { GoalEndpoint } from './goal-types.js';

const goalEndpoints: readonly GoalEndpoint[] = Object.freeze(['response', 'review-ready-change', 'landed-change']);
export function goalEndpoint(value: unknown): GoalEndpoint {
    if (!goalEndpoints.includes(value as GoalEndpoint))
        throw Error('Choose an explicit goal endpoint: response, review-ready-change or landed-change');
    return value as GoalEndpoint;
}

/** Shared definition limits; byte bounds apply before the accepted text is trimmed. */
export const goalTextLimits = Object.freeze({ objective: 8192, criterion: 2048, reason: 4096 });

export function goalTextIssue(value: unknown, limit: number = goalTextLimits.reason): 'required' | 'tooLong' | 'unsafe' | undefined {
    if (typeof value !== 'string' || !value.trim()) return 'required';
    if (Buffer.byteLength(value) > limit) return 'tooLong';
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value)) return 'unsafe';
    return undefined;
}

export function goalText(value: unknown, limit: number = goalTextLimits.reason): string {
    if (goalTextIssue(value, limit)) throw Error('Goal text is empty, unsafe or exceeds its finite bound');
    return (value as string).trim();
}

export const maximumGoalCriteria = 16;
export function goalCriteria(value: unknown): string[] {
    if (!Array.isArray(value) || !value.length || value.length > maximumGoalCriteria)
        throw Error('Provide one to sixteen explicit completion criteria');
    return value.map(item => goalText(item, goalTextLimits.criterion));
}
