/** One finite admission limit shared by controller validation and owner input correction. */
import { maximumAllowance, operationalDefaults, operationalLimitSettings, wholeNumber } from '../app/operational-limits.js';
export const maximumGoalTurns = maximumAllowance;
// The display remains available when a default is invalid; admission must use
// configuredGoalTurns so an invalid explicit environment never silently falls back.
export const defaultGoalTurns = operationalLimitSettings.goalTurns.value ?? operationalLimitSettings.goalTurns.default;
export const configuredGoalTurns = () => operationalDefaults.goalTurns;
export function goalAllowance(value: number): number {
    if (!wholeNumber(value, 1, maximumGoalTurns))
        throw Error(`Goal allowance must be 1..${maximumGoalTurns} admitted turns`);
    return value;
}
