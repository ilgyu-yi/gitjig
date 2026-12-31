import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

// This case times out an already running worker. Give it time to install its
// signal handler before the driver starts the short interaction deadline.
const readyWorker = String.raw`
import runpy, subprocess, sys, time
from pathlib import Path

sys.argv = sys.argv[1:]
launch = subprocess.Popen

def start(*args, **kwargs):
    child = launch(*args, **kwargs)
    ready = Path(kwargs['cwd']) / 'ready'
    deadline = time.monotonic() + 10
    while child.poll() is None and time.monotonic() < deadline:
        if ready.exists():
            return child
        time.sleep(.01)
    # Return ownership to the driver for cleanup even if startup failed.
    ready.with_name('startup-failed').touch()
    return child

subprocess.Popen = start
runpy.run_path(sys.argv[0], run_name='__main__')
`;

for (const count of [262144, 2359296]) test(count + ' byte no-force PTY failure drains graceful shutdown and records its original child', { timeout: 25_000 }, async t => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-pty-graceful-'))),
        worker = path.join(root, 'worker.py'),
        config = path.join(root, 'pty.json'),
        output = path.join(root, 'terminal');
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained original PTY fixture: ' + root);
    });
    await fs.writeFile(worker, `import os, signal, sys, termios
# Bound this worker even if the launcher is interrupted before handoff.
signal.alarm(15)
original = termios.tcgetattr(0)

def finish(sig, frame):
    os.write(1, b'x' * ${count} + b'SHUTDOWN_COMPLETE')
    termios.tcsetattr(0, termios.TCSANOW, original)
    sys.exit(0)

signal.signal(signal.SIGTERM, finish)
print('ready', flush=True)
open('ready', 'x').close()
signal.pause()
`);
    await fs.writeFile(config, JSON.stringify({
        command: ['/usr/bin/python3', worker], cwd: root, env: { PATH: '/usr/bin:/bin', HOME: root, TERM: 'xterm-256color' },
        steps: [{ wait: 'SHUTDOWN_COMPLETE', send: '' }], timeoutSeconds: .2, noForceKill: true, gracefulShutdownSeconds: 3, output
    }));
    const args = ['-I', '-c', readyWorker, 'tests/cli/fork-ui-pty.py', config];
    await assert.rejects(execute('/usr/bin/python3', args, {
        timeout: 20_000, killSignal: 'SIGINT', maxBuffer: 1024 * 1024, signal: t.signal,
    }), error => error.code === 1);
    await fs.access(path.join(root, 'ready'));
    await assert.rejects(fs.access(path.join(root, 'startup-failed')), { code: 'ENOENT' });
    const progress = JSON.parse(await fs.readFile(output + '.progress.json', 'utf8'));
    assert.equal(progress.stage, 0);
    assert.equal(progress.forceKilled, false);
    assert.equal(progress.exitCode, 0);
    assert.match(progress.error, /TimeoutExpired/);
    assert.ok(Number.isSafeInteger(progress.childPid));
    assert.throws(() => process.kill(progress.childPid, 0), error => error.code === 'ESRCH');
    const text = await fs.readFile(output);
    assert.ok(text.includes(Buffer.from('ready')));
    assert.ok(text.length >= 262144);
    assert.equal(text.subarray(-17).equals(Buffer.from('SHUTDOWN_COMPLETE')), count === 262144);
    assert.equal(progress.outputTruncated, count > 2 * 1024 * 1024);
    assert.ok(text.length <= 2 * 1024 * 1024);
    passed = true;
});
