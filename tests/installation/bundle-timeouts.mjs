import { scopeRemovalCaseMs } from '../runtime/scope-removal-journey.mjs';

// Test deadlines for an already built local bundle. A cold CLI command may verify
// the entire inventory. Activation also copies and validates a new installation.
const action = 60_000;
const activation = 3 * action;
const session = 2 * action; // One terminal session can also launch a same-home peer.
const driver = session + 10_000; // Wait for the terminal and save the transcript.

export const bundleTimeoutMs = Object.freeze({ action, activation, session, driver });

// Give serial children their own limits plus time for fixture preparation and cleanup.
export function bundleCaseMs({ activations = 0, actions = 0, terminals = 0, preparation = action }) {
    return preparation + activations * activation + actions * action + terminals * driver;
}

// The controller case has a 180 s test deadline inside the copied Node process.
// Allow a cold start and a clean exit before the outer test inspects the receipts.
export const controllerProcessMs = 180_000 + action;
export const controllerCaseMs = controllerProcessMs + action;

export const installedCaseMs = Object.freeze({
    activation: bundleCaseMs({ activations: 1, actions: 7 }),
    'claude-foundation': bundleCaseMs({ actions: 1 }),
    workflow: bundleCaseMs({ actions: 4 }),
    integration: controllerCaseMs,
    terminal: bundleCaseMs({ actions: 4, terminals: 1 }),
});

// Both history checks run goal cancel/list/inspect and conversation inputs,
// with a terminal session on either side of the repair.
const goalHistory = bundleCaseMs({ actions: 4, terminals: 2 });
export const goalHistoryCaseMs = Object.freeze({
    source: goalHistory,
    installed: goalHistory + activation + action, // Activation and a cold health check.
});

// The shared fixture starts a private installation, registers the project,
// configures the models, inspects setup and saves the runtime in a terminal.
// Each scenario keeps its own time for the work after that setup.
const managedSetup = bundleCaseMs({ activations: 1, actions: 4, terminals: 1 });
// The installed merge procedure has its own 110 s test, followed by process exit.
export const mergeProcedureMs = 120_000;

// The second installed merge command runs these component files serially.
// Use the same roster for relocation, execution and the enclosing deadline.
export const mergeComponents = Object.freeze([
    'tests/ui/merge-delegation.test.mjs',
    'tests/controller/merge-native.test.mjs',
    'tests/controller/merge-owner-preparation.test.mjs',
    'tests/ui/merge-start.test.mjs',
    'tests/ui/merge-reconcile.test.mjs',
    'tests/controller/merge-read-close.test.mjs',
    'tests/ui/merge-send.test.mjs',
    'tests/controller/merge-send-admission.test.mjs',
]);
export const mergeComponentsMs = mergeComponents.length * action;

export const managedCaseMs = Object.freeze({
    runtimeRepair: managedSetup + 2 * action,
    conversation: managedSetup + 3 * action,
    recovery: managedSetup + 4 * action,
    firstDelivery: managedSetup + 6 * action,

    // These cases use the same frozen inputs but perform their own setup.
    discovery: bundleCaseMs({ activations: 1, terminals: 3 }),
    scopeRemoval: bundleCaseMs({ activations: 1 }) + scopeRemovalCaseMs,
    // A fresh activation and procedure for each of merge, recovery and refusal.
    ownerMerge: 3 * (bundleCaseMs({ activations: 1, actions: 4 }) + mergeProcedureMs),
    delegatedMerge: bundleCaseMs({ activations: 1, actions: 7 }) + mergeProcedureMs + mergeComponentsMs,
});
