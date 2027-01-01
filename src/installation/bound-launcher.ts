import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Identify the current launcher for guidance. Admission verifies the binding separately. */
export function boundLauncher(home: string, node = process.execPath, payload = fileURLToPath(new URL('../../', import.meta.url))): string | undefined {
    if (node === join(home, 'bootstrap/node') && dirname(payload) === join(home, 'versions') && /^[a-f0-9]{64}$/.test(basename(payload)))
        return join(home, 'gitjig');
}

export function unsafeShellOperand(value: string): boolean {
    return /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(value);
}

export function quoteShellOperand(value: string): string {
    return "'" + value.replaceAll("'", "'\\''") + "'";
}
