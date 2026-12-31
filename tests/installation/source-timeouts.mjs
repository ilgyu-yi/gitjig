/**
 * Test deadlines for private npm installations. The installer has no wall-clock cap.
 * Installation includes checkout, build, pack, install, inventory, flush and activation.
 */
const action = 60_000;
const packaging = 3 * action;
const install = packaging + 5 * action;

// The terminal waits one second for exit before graceful shutdown. Its parent
// must also have time to start Python and collect the transcript and progress.
function terminal(sessionMs, shutdownSeconds) {
    const driverMs = sessionMs + (1 + shutdownSeconds + 6) * 1000;
    return Object.freeze({ sessionSeconds: sessionMs / 1000, shutdownSeconds, driverMs });
}

export const installedTerminalTimeout = terminal(action, 3);
export const conversationTerminalTimeout = terminal(action, 5);
export const guardedTerminalTimeout = terminal(action, 8);
export const discoveryTerminalTimeout = terminal(90_000, 8);
export const saveTerminalTimeout = terminal(2 * action, 5);

// The original terminal stays open during both replacements and removal.
// Reserve time for startup, version inventories and the final interaction.
const uninstall = action;
export const updateTerminalTimeout = terminal(2 * install + uninstall + 3 * action, 8);

// Allow every serial command and terminal to finish. Keep another minute for
// fixture setup, inventory comparisons and cleanup outside those processes.
function sourceCaseMs({ actions, terminals = 0, timeout = installedTerminalTimeout }) {
    return install + actions * action + terminals * timeout.driverMs + action;
}

const repository = sourceCaseMs({ actions: 21, terminals: 10 });
const repositoryGit = 10_000;
// A locale runs seven CLI commands, starts work and reopens the original.
// Three final probes exercise the import, process and network guards.
const guarded = sourceCaseMs({ actions: 2 * 7 + 3, terminals: 2, timeout: guardedTerminalTimeout });
// The driver registers and runs the change before opening the terminal,
// then inspects the saved tree, original work and source.
const sourceSaveDriver = 3 * action + saveTerminalTimeout.driverMs + action;
const firstConversationTerminal = install + action;

export const sourceTimeoutMs = Object.freeze({
    action,
    packaging,
    packagingDrift: packaging + 30_000,
    // Extract, resolve the SDK, probe help, prepare an image and open three sessions.
    runtimePreparation: packaging + 4 * action + 3 * installedTerminalTimeout.driverMs,
    install,
    standard: install + 150_000,
    ordinaryRecovery: sourceCaseMs({ actions: 11, terminals: 1 }),
    local: sourceCaseMs({ actions: 26, terminals: 3 }),
    contribution: sourceCaseMs({ actions: 9, terminals: 2 }),
    hostedReceiver: sourceCaseMs({ actions: 5, terminals: 8 }),
    publication: sourceCaseMs({ actions: 6, terminals: 8 }),
    integration: sourceCaseMs({ actions: 46, terminals: 30 }),
    integrationStatus: sourceCaseMs({ actions: 10, terminals: 2 }),
    repository,
    repositoryGit,
    // Each host adds the final plan, the developer CLI and native Git commands.
    repositoryLocal: repository + 2 * (13 * action + 21 * repositoryGit),
    conversationStart: sourceCaseMs({ actions: 22, terminals: 17, timeout: conversationTerminalTimeout }),
    contextRefusal: guarded + 2 * guardedTerminalTimeout.driverMs,
    sourceDiscovery: guarded + 2 * discoveryTerminalTimeout.driverMs,
    sourceSaveDriver,
    sourceSave: sourceCaseMs({ actions: 2 * 7 + 5 }) + 2 * sourceSaveDriver,
    limits: install + 720_000 + 90_000,
    firstConversationTerminal,
    firstConversation: install + firstConversationTerminal + 90_000,
    uninstall,
    update: sourceCaseMs({ actions: 4 }) + updateTerminalTimeout.driverMs,
});
