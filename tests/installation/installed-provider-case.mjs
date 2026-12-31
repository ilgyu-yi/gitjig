import { writeFixtureReceipts } from './fixture-receipts.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runTestCommand } from '../../tools/feedback-process.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { bundleTimeoutMs } from './bundle-timeouts.mjs';

// Test cancellation can finish the runner's wait while the body still owns a child.
// Keep the next case behind the original close, verification and cleanup.
export function runProviderCase(t, name, exercise) {
    const pending = run(t, name, exercise);
    t.after(() => pending.catch(() => {}));
    return pending;
}

async function run(t, name, exercise) {
    const root = await temporaryDirectory('installed-provider');
    t.diagnostic('Retained installed provider case ' + root);
    const { signal } = t;
    const environment = { PATH: '/usr/bin:/bin', HOME: root, USER: 'owned', LOGNAME: 'owned', LANG: 'C', SHELL: '/bin/sh' };
    let execution = 0;

    async function command(file, args, { timeout = bundleTimeoutMs.action, env = environment, started } = {}) {
        signal.throwIfAborted();
        const number = execution++;
        try {
            // Allow the same graceful stop as the native guardian before escalation.
            return await runTestCommand(file, args, {
                cwd: root, env, timeoutMs: timeout, graceMs: 2000, streamLimit: 2 ** 20, signal, started,
            });
        } catch (error) {
            const { code, killed, stdout, stderr } = error;
            await fs.writeFile(path.join(root, 'failed-execution-' + number + '.json'), JSON.stringify({
                command: file, args, code, signal: error.signal, killed, stdout, stderr,
            }, null, 2));
            throw error;
        }
    }

    signal.throwIfAborted();
    const result = await exercise({ command, root, signal });
    signal.throwIfAborted();
    const receipt = path.join(root, name + '-receipt.json');
    await writeFixtureReceipts(signal, [[receipt, result]]);
    return receipt;
}
