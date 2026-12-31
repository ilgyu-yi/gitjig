import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);
const python = '/usr/bin/python3';
const driver = path.resolve('tests/cli/fork-ui-pty.py');

async function terminal(t, worker, steps, { run = [], expectedExit = 0 } = {}) {
    const root = await temporaryDirectory('pty-action-time');
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained original PTY timing ' + root);
    });

    const file = path.join(root, 'pty.json');
    const output = path.join(root, 'terminal');
    await fs.writeFile(file, JSON.stringify({
        command: [python, '-c', worker],
        env: { HOME: root, PATH: '/usr/bin:/bin', TERM: 'xterm-256color' },
        cwd: root, steps, output, expectedExit,
        timeoutSeconds: 5, noForceKill: true, gracefulShutdownSeconds: 3,
    }));
    const { stdout } = await execute(python, [...run, driver, file], {
        cwd: root, timeout: 12_000, killSignal: 'SIGINT', signal: t.signal,
    });
    const result = JSON.parse(stdout);
    const progress = JSON.parse(await fs.readFile(output + '.progress.json', 'utf8'));
    assert.equal(result.terminalRestored, true);
    assert.equal(result.exitCode, progress.exitCode);
    assert.equal(result.stages, progress.stage);
    assert.equal(progress.actionElapsedSeconds.length, progress.stage);
    assert.equal(progress.actionOutputOffsets.length, progress.stage);
    assert.equal(progress.forceKilled, false);
    assert.equal(progress.outputTruncated, false);
    return {
        progress, root, text: await fs.readFile(output, 'utf8'),
        pass() { passed = true; },
    };
}

test('actual PTY records monotonic action times across a controlled delay without changing input or cleanup',
    { timeout: 15_000 }, async t => {
        const session = await terminal(t, String.raw`
import sys, time, termios, tty
original = termios.tcgetattr(0)
tty.setraw(0)
print('outside ready', flush=True)
assert sys.stdin.readline() == 'one\n'
print('work', end='', flush=True)
time.sleep(.05)
print('ing', flush=True)
print('second', flush=True)
assert sys.stdin.readline() == 'two\n'
termios.tcsetattr(0, termios.TCSANOW, original)
print('done', flush=True)
`, [
            { wait: 'ready', send: 'one\n' },
            { wait: 'second', send: 'two\n', observe: { work: 'working', earlier: 'outside' } },
            { wait: 'done', send: '' },
        ]);
        const { exitCode, stage, actionElapsedSeconds: times, observedOutputSeconds: seen } = session.progress;
        assert.equal(exitCode, 0);
        assert.equal(stage, 3);
        assert.ok(times[0] >= 0);
        assert.ok(times[1] - times[0] >= .025);
        assert.ok(times[2] >= times[1]);
        assert.deepEqual(Object.keys(seen), ['work']);
        assert.ok(seen.work >= times[0] && seen.work <= times[1]);
        session.pass();
    });

// Let the real child exit while the reader has only the prefix. The rest of the
// marker stays in the kernel buffer until the driver observes the original exit.
const splitRead = String.raw`
import os, runpy, subprocess, sys
from pathlib import Path

sys.argv = sys.argv[1:]
read, start = os.read, subprocess.Popen
received = bytearray()

def launch(*args, **kwargs):
    global child
    child = start(*args, **kwargs)
    return child

def pause_reader(fd, size):
    data = read(fd, size)
    received.extend(data)
    if received.endswith(b'fin'):
        Path(sys.argv[1]).with_name('release').touch()
        child.wait(timeout=3)
    return data

subprocess.Popen = launch
os.read = pause_reader
runpy.run_path(sys.argv[0], run_name='__main__')
`;

for (const [label, extra, stages, status = 0, expectedExit = 0] of [
    ['passive marker', {}, 2],
    ['prior marker only', { wait: 'earlier' }, 1],
    ['nonempty input', { send: 'y' }, 1],
    ['unverified state', { queries: [{ sql: 'SELECT 1', rows: [[2]] }] }, 1],
    ['file mutation', { releaseFile: 'forbidden' }, 1],
    ['unrecognized field', { futureAction: true }, 1],
    ['unexpected refusal', {}, 1, 1],
    ['expected refusal', {}, 2, 1, 1],
]) {
    test('terminal exit with buffered output preserves ' + label, { timeout: 15_000 }, async t => {
        const worker = String.raw`
import os, sys, termios, time, tty
from pathlib import Path

original = termios.tcgetattr(0)
tty.setraw(0)
os.write(1, b'earlier ready')
assert os.read(0, 1) == b'x'
os.write(1, b'fin')
end = time.monotonic() + 4
while not Path('release').exists() and time.monotonic() < end:
    time.sleep(.005)
assert Path('release').is_file()
os.write(1, b'ished')
termios.tcsetattr(0, termios.TCSANOW, original)
sys.exit(` + status + ')';
        const session = await terminal(t, worker, [
            { wait: 'ready', send: 'x' },
            { wait: 'finished', send: '', observe: { last: extra.wait ?? 'finished' }, ...extra },
        ], { run: ['-I', '-c', splitRead], expectedExit });
        const { stage, actionOutputOffsets, exitCode, observedOutputSeconds } = session.progress;
        assert.equal(exitCode, status);
        assert.equal(stage, stages);
        assert.equal(session.text, 'earlier readyfinished');
        assert.deepEqual(actionOutputOffsets, stages === 2 ? [13, 21] : [13]);
        assert.equal(Object.hasOwn(observedOutputSeconds, 'last'), stages === 2);
        await assert.rejects(fs.access(path.join(session.root, 'forbidden')), { code: 'ENOENT' });
        session.pass();
    });
}
