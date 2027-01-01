/** One finite admission limit shared by controller validation and owner input correction. */
import { maximumAllowance, operationalDefaults, operationalLimitSettings, wholeNumber } from '../app/operational-limits.js';
export const maximumGoalTurns = maximumAllowance;
// The display remains available when a default is invalid; admission must use
// configuredGoalTurns so an invalid explicit environment never silently falls back.
export const defaultGoalTurns = operationalLimitSettings.goalTurns.value ?? operationalLimitSettings.goalTurns.default;
export const configuredGoalTurns = () => operationalDefaults.goalTurns;
/** A stopped goal resumes with an author turn. Its old proposal cannot skip fresh review. */
export function stoppedGoalTurnGuidance({ startedAttempts, turnLimit }: { startedAttempts: number; turnLimit: number }): string {
    const remaining = turnLimit - startedAttempts;
    if (remaining > 1)
        return 'Turns added. Inspect the original evidence and resolve any holds before explicit resume.';
    if (remaining === 1)
        return 'One turn remains. A fresh author proposal and independent review need at least two turns.';
    if (turnLimit >= maximumGoalTurns)
        return 'The maximum goal turn allowance is exhausted. Inspect the recorded evidence.';
    if (turnLimit === maximumGoalTurns - 1)
        return 'Only one turn can be added. A fresh author proposal and independent review need at least two turns.';
    return 'Allow at least two more turns for a fresh author proposal and independent review. Resume separately.';
}
export function goalAllowance(value: number): number {
    if (!wholeNumber(value, 1, maximumGoalTurns))
        throw Error(`Goal allowance must be 1..${maximumGoalTurns} admitted turns`);
    return value;
}
