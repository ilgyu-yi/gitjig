import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const driver = fileURLToPath(new URL('./managed-ui-pty.py', import.meta.url));

export async function runManagedTerminal(input, timeout) {
    const { stdout } = await execute('python3', ['-I', driver, input], { timeout, maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout);
}
