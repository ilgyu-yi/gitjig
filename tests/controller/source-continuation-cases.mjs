export const continuationCases = Object.freeze([
    'explanation', 'scope', 'ambiguous', 'drift', 'checks', 'checks-scope',
    'review', 'implement', 'author-failed', 'complete', 'complete-finding', 'complete-stale',
]);

// Each case starts a fresh Pi process. Reserve one more minute for opening
// and closing the private homes and collecting the reports.
export const continuationCaseMs = 60_000;
export const continuationSuiteMs = continuationCases.length * continuationCaseMs + 60_000;
