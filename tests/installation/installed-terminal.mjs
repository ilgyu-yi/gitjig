import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { checkout } from './offline-source-fixture.mjs';
import { guardedTerminalTimeout, installedTerminalTimeout } from './source-timeouts.mjs';

const driver = path.join(checkout, 'tests/cli/fork-ui-pty.py');

async function runTerminal(run, label, file, config, {
    script = driver, environment, timeout = installedTerminalTimeout, usePath = false,
} = {}) {
    const output = file + '.terminal';
    await fs.writeFile(file, JSON.stringify({
        ...config, output,
        timeoutSeconds: timeout.sessionSeconds,
        gracefulShutdownSeconds: timeout.shutdownSeconds,
    }), { mode: 0o600 });

    // Only the local check uses the verifier's Python. The CLI always runs
    // with the private environment captured in the terminal configuration.
    const python = usePath ? 'python3' : '/usr/bin/python3';
    const args = usePath ? ['-I', script, file] : [script, file];
    const receipt = JSON.parse(await run(python, args, label, { timeout: timeout.driverMs, environment }));
    assert.equal(receipt.exitCode, 0, label);
    assert.equal(receipt.stages, config.steps.length, label);
    assert.equal(receipt.terminalRestored, true, label);

    let progress;
    if (config.noForceKill) {
        progress = JSON.parse(await fs.readFile(output + '.progress.json', 'utf8'));
        assert.equal(progress.forceKilled, false, label);
        assert.equal(progress.outputTruncated, false, label);
        assert.equal(progress.exitCode, 0, label);
    }
    return { file, output, receipt, progress };
}

export async function installedTerminal({ root, home, command, run }, label, steps, {
    env, args = [], columns, expectedInputs = 0, cwd, noForceKill, pythonEnvironment,
}) {
    const file = path.join(root, label + '.json');
    const { output } = await runTerminal(run, label, file, {
        command: [command, ...args], cwd, env, steps, columns, noForceKill,
        database: path.join(home, 'state/controller.sqlite'), expectedInputs,
    }, { environment: pythonEnvironment, usePath: pythonEnvironment !== undefined });
    return fs.readFile(output, 'utf8');
}

// These conversations run the copied driver and its child under the same
// import and process guards. Each locale has its own directory and home.
export function guardedConversationTerminal({ command, run }, { signal, control, directory, home, env, locale }) {
    return async (label, args, steps, timeout = guardedTerminalTimeout) => {
        signal.throwIfAborted();
        const file = path.join(directory, label + '.json');
        const result = await runTerminal(run, locale + '-' + label, file, {
            command: [command, 'conversation', 'ui', '--home', home, ...args],
            cwd: directory, env, steps, noForceKill: true, expectedInputs: 0,
            database: path.join(home, 'state/controller.sqlite'),
        }, { script: path.join(control, 'terminal.py'), environment: env, timeout });
        assert.equal(result.receipt.alternateEntered, true);
        assert.equal(result.receipt.alternateExited, true);
        return result;
    };
}
