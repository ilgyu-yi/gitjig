import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

// Each command opens the home in a fresh process. Share ten seconds per cold
// start and one interval for setup and teardown across the entire case.
const duration = starts => (starts + 1) * 10_000;
export const managementCaseMs = Object.freeze({
    scope: duration(8),
    nextAction: duration(9),
    policy: duration(14),
    settlement: duration(2 + 6 * 4),
});

export function managementCli(t, root, {
    entry = process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js'),
    maxBuffer = 2 ** 20,
} = {}) {
    const env = { ...process.env, HOME: root, TMPDIR: root, NODE_OPTIONS: '', NODE_PATH: '' };
    const home = path.join(root, 'home');
    // Management commands run serially. Keep the next case behind the final
    // child's close even if the test runner has already reported a timeout.
    let closed;
    t.after(() => closed);
    return async (...args) => {
        const { signal } = t;
        signal.throwIfAborted();
        const command = execute(process.execPath, [entry, ...args, '--home', home], { env, maxBuffer });
        const child = command.child;
        const finished = new Promise(resolve => child.once('close', () => resolve()));
        closed = finished;
        let escalation;
        const stop = () => {
            if (child.kill('SIGTERM')) escalation = setTimeout(() => child.kill('SIGKILL'), 2000);
        };
        signal.addEventListener('abort', stop, { once: true });
        try {
            const { stdout } = await command;
            signal.throwIfAborted();
            return JSON.parse(stdout);
        } finally {
            await finished;
            signal.removeEventListener('abort', stop);
            clearTimeout(escalation);
        }
    };
}
