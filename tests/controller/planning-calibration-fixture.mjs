import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fixtureDirectoryOutsideCheckout } from '../helpers/temporary-directory.mjs';

export async function validateCalibrationPaths(parent, original) {
    assert.ok(parent && path.isAbsolute(parent) && await fs.realpath(parent) === parent, 'Use a canonical output directory');
    assert.ok(original && path.isAbsolute(original) && await fs.realpath(original) === original, 'Use a canonical source directory');
    fixtureDirectoryOutsideCheckout(parent);
    const relative = path.relative(original, parent);
    assert.ok(path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep),
        'Calibration output must stay outside the original source');
    const info = await fs.stat(parent);
    assert.ok(info.isDirectory() && info.uid === process.getuid() && (info.mode & 0o777) === 0o700,
        'Use a private output directory (0700)');
    assert.ok((await fs.stat(original)).isDirectory(), 'Expected a source directory');
}

export async function writeReceipt(file, report, signal) {
    signal.throwIfAborted();
    const pending = file + '.' + randomUUID() + '.pending';
    try {
        await fs.writeFile(pending, JSON.stringify(report, null, 2) + '\n', { signal, flag: 'wx' });
        signal.throwIfAborted();
        renameSync(pending, file);
    } catch (error) {
        await fs.rm(pending, { force: true });
        throw error;
    }
}

const checkEnvironment = (home, input) => ({
    PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
    HOME: home,
    TMPDIR: home,
    LANG: 'C.UTF-8',
    GITJIG_HISTORICAL_INPUT: input
});

export async function runDeclaredCheck(command, settings, { cwd, home, input }) {
    settings.signal?.throwIfAborted();
    const out = await promisify(execFile)('/bin/bash', ['-c', command], {
        cwd, env: checkEnvironment(home, input), timeout: settings.timeoutMs,
        maxBuffer: 1024 * 1024, signal: settings.signal
    });
    return { exitCode: 0, stdout: out.stdout, stderr: out.stderr };
}
