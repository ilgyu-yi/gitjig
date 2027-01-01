import test from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { aliasPlan, feedbackCommands } from '../../tools/verify-changed.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { runFeedbackCommand } from '../../tools/feedback-process.mjs';

const run = (script, options = {}) => runFeedbackCommand(['--input-type=module', '-e', script], {
    cwd: process.cwd(), env: { PATH: '/usr/bin:/bin' }, timeoutMs: 15_000, graceMs: 200, ...options,
});
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const listeners = () => signals.map(name => process.listenerCount(name));

test('feedback keeps both output streams and the original failure code, then releases signal handlers', async () => {
    const before = listeners();
    const script = "process.stdout.write('한글'); process.stderr.write('diagnostic');";
    assert.deepEqual(await run(script), { stdout: '한글', stderr: 'diagnostic' });
    await assert.rejects(run(script + 'process.exitCode = 9;'), {
        code: 9, stdout: '한글', stderr: 'diagnostic', killed: false,
    });
    assert.deepEqual(listeners(), before);
});

test('a command that returns zero in response to its deadline still fails', async () => {
    await assert.rejects(run(`
        process.on('SIGTERM', () => { console.log('joined'); process.exitCode = 0; clearInterval(hold); });
        const hold = setInterval(() => {}, 1000);
    `, { timeoutMs: 1200 }), { reason: 'deadline', stdout: 'joined\n', killed: true });
});

test('only an independently terminated child can satisfy an expected signal', async () => {
    const expected = { code: null, signal: 'SIGKILL' };
    const receipts = [];
    const record = status => receipts.push(status);
    await run("process.kill(process.pid, 'SIGKILL')", { expected, record });
    assert.equal(receipts[0].signal, 'SIGKILL');
    assert.equal(receipts[0].groupSettled, true);
    assert.equal(receipts[0].cancelled, false);
    await assert.rejects(run("process.exit(0)", { expected }), { signal: null });
    await assert.rejects(run("process.kill(process.pid, 'SIGKILL')"), { signal: 'SIGKILL' });
    await assert.rejects(run(
        "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);",
        { expected, record, timeoutMs: 1200 }
    ), { reason: 'deadline', signal: 'SIGKILL' });
    assert.equal(receipts[1].expired, true);
    assert.equal(receipts[1].groupSettled, true);
    assert.throws(() => process.kill(-receipts[1].pid, 0), { code: 'ESRCH' });
});

test('a shared output limit applies across both streams before a receipt is accepted', async () => {
    let receipt;
    await assert.rejects(run("process.stdout.write('ab'); process.stderr.write('cd');", {
        combinedLimit: 3,
        record(status) { receipt = status; },
    }), { reason: 'output limit' });
    assert.equal(receipt.overflow, true);
    assert.equal(receipt.stdout.length + receipt.stderr.length, 3);
    assert.equal(receipt.groupSettled, true);
});

test('feedback refuses partial output when either stream exceeds the capture bound', async () => {
    for (const stream of ['stdout', 'stderr']) {
        await assert.rejects(run(`process.${stream}.write(Buffer.alloc(8 * 1024 * 1024 + 1, 65));`), error => {
            assert.equal(error.reason, 'output limit');
            assert.equal(Buffer.byteLength(error[stream]), 8 * 1024 * 1024);
            return true;
        });
    }
});

// The worker confirms readiness to the command leader before the leader exits.
// The final timer is only a safety stop if this test itself is interrupted.
function simulateExitingGroup(t) {
    // The kernel may reject group probes in the turn that sent SIGKILL.
    // Keep all later probes real, including checks for surviving workers.
    const send = process.kill.bind(process);
    let exiting;
    t.mock.method(process, 'kill', (target, signal) => {
        if (target < 0 && signal === 'SIGKILL') {
            exiting = target;
            process.nextTick(() => { exiting = undefined; });
        }
        if (target === exiting && signal === 0)
            throw Object.assign(Error('group exiting'), { code: 'EPERM' });
        return send(target, signal);
    });
}

function leavingWorker(detached, pipes = 'inherit') {
    const worker = `
        const fs = require('node:fs');
        process.on('SIGTERM', () => fs.writeFileSync('term', 'requested'));
        const done = () => {
            if (!fs.existsSync('release')) return;
            fs.writeFileSync('released.pending', 'joined');
            fs.renameSync('released.pending', 'released');
            process.exit(0);
        };
        setInterval(done, 30);
        setTimeout(() => process.exit(97), 30000);
        process.send(process.pid);
        done();
    `;
    return `
        import { spawn } from 'node:child_process';
        const child = spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], {
            detached: ${detached}, stdio: ['ignore', ${JSON.stringify(pipes)}, ${JSON.stringify(pipes)}, 'ipc'],
        });
        child.once('message', pid => process.stdout.write(JSON.stringify({ leader: process.pid, pid }), () => process.exit(0)));
    `;
}

const posix = { skip: process.platform === 'win32' };

test('cancelling a test command joins a worker that ignores the first termination request', posix, async t => {
    const cwd = await temporaryDirectory('feedback-cancel');
    t.after(() => fs.rm(cwd, { recursive: true, force: true }));
    const controller = new AbortController();
    const { signal } = controller;
    let pid;
    const started = id => { pid = id; };
    simulateExitingGroup(t);
    const pending = run(`
        import fs from 'node:fs';
        process.on('SIGTERM', () => fs.writeFileSync('stop', 'requested'));
        fs.writeFileSync('ready', 'running');
        setTimeout(() => process.exit(97), 10000);
    `, { cwd, signal, started });
    const failure = assert.rejects(pending, { name: 'AbortError', reason: 'cancelled', killed: true });
    try {
        const until = performance.now() + 5000;
        while (!(await fs.readdir(cwd)).includes('ready')) {
            assert.ok(performance.now() < until, 'Worker did not become ready');
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    } finally {
        controller.abort();
        await failure;
    }
    assert.equal(await fs.readFile(path.join(cwd, 'stop'), 'utf8'), 'requested');
    assert.ok(pid > 1);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    pid = undefined;
    await assert.rejects(run('process.exit(0)', { cwd, signal, started }), { name: 'AbortError' });
    assert.equal(pid, undefined);
});

test('a test command can select a smaller capture limit and fail a broken launch observer', async () => {
    const chunks = [];
    await assert.rejects(run("process.stderr.write('abcdef')", { streamLimit: 3, onOutput: chunk => chunks.push(chunk) }), {
        reason: 'output limit', stderr: 'abc',
    });
    assert.equal(Buffer.concat(chunks).toString(), 'abc');
    await assert.rejects(run('setInterval(() => {}, 1000)', {
        started() { throw Error('No ownership record'); },
    }), { reason: 'launch observer failed', message: 'No ownership record' });
});

test('a failed live log stops the command and preserves its captured output', async () => {
    let pid;
    await assert.rejects(run("process.stdout.write('diagnostic'); setInterval(() => {}, 1000)", {
        started(id) { pid = id; },
        onOutput() { throw Error('Cannot write transcript'); },
    }), { reason: 'output observer failed', message: 'Cannot write transcript', stdout: 'diagnostic', killed: true });
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

for (const pipes of ['inherit', 'ignore']) test(
    pipes === 'inherit' ? 'a surviving worker prevents success and a stuck original group is stopped'
        : 'a worker with closed output still requires a join after escalation',
    posix, async t => {
        simulateExitingGroup(t);
        const cwd = await temporaryDirectory('feedback-worker');
        t.after(async () => {
            await fs.writeFile(path.join(cwd, 'release'), 'end');
            await fs.rm(cwd, { recursive: true, force: true });
        });
        await assert.rejects(run(leavingWorker(false, pipes), { cwd }), asyncError => {
            assert.equal(asyncError.reason, 'process group still running');
            assert.equal(asyncError.code, null, asyncError.stack);
            const { leader, pid } = JSON.parse(asyncError.stdout);
            assert.throws(() => process.kill(-leader, 0), { code: 'ESRCH' });
            assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
            return true;
        });
        assert.equal(await fs.readFile(path.join(cwd, 'term'), 'utf8'), 'requested');
    }
);

test('a detached session holding a pipe cannot claim success or receive group signals', posix, async t => {
    const cwd = await temporaryDirectory('feedback-independent');
    t.after(async () => {
        await fs.writeFile(path.join(cwd, 'release'), 'end');
        const end = Date.now() + 5000;
        for (;;) {
            try {
                assert.equal(await fs.readFile(path.join(cwd, 'released'), 'utf8'), 'joined');
                break;
            } catch (error) {
                if (error.code !== 'ENOENT' || Date.now() >= end) throw error;
                await new Promise(resolve => setTimeout(resolve, 20));
            }
        }
        await fs.rm(cwd, { recursive: true, force: true });
    });
    await assert.rejects(run(leavingWorker(true), { cwd }), error => {
        assert.equal(error.reason, 'output still open after exit');
        assert.equal(error.killed, false);
        const { leader, pid } = JSON.parse(error.stdout);
        assert.throws(() => process.kill(-leader, 0), { code: 'ESRCH' });
        assert.equal(process.kill(pid, 0), true);
        return true;
    });
    await assert.rejects(fs.access(path.join(cwd, 'term')), { code: 'ENOENT' });
});

test('an interrupted verifier joins its own command and reports failure', posix, async () => {
    const runner = new URL('../../tools/feedback-process.mjs', import.meta.url).href;
    const script = `
        import { runFeedbackCommand } from ${JSON.stringify(runner)};
        const child = "if (process.ppid !== " + process.pid + ") throw Error('wrong parent');" +
            "process.on('SIGINT', () => process.exit(0));" +
            "console.log(process.pid);process.kill(process.ppid,'SIGINT');setInterval(()=>{}, 1000)";
        try {
            await runFeedbackCommand(['-e', child], { cwd: process.cwd(), env: {}, timeoutMs: 10000 });
        } catch (error) {
            console.log(JSON.stringify({ reason: error.reason, pid: Number(error.stdout), stderr: error.stderr, message: error.message }));
        }
    `;
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script], {
        timeout: 15_000, env: { PATH: '/usr/bin:/bin' },
    });
    const { reason, pid } = JSON.parse(stdout);
    assert.equal(reason, 'interrupted by SIGINT', stdout);
    assert.ok(Number.isInteger(pid) && pid > 1);
    assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' });
});

test('cancellation joins the group without probing inside the leader exit callback', posix, async t => {
    const controller = new AbortController();
    const { spawn } = ChildProcess.prototype;
    const send = process.kill.bind(process);
    let exiting, exited, receipt;
    t.mock.method(ChildProcess.prototype, 'spawn', function (...args) {
        const result = spawn.apply(this, args);
        this.once('exit', () => {
            exited = this.pid;
            exiting = -this.pid;
            process.nextTick(() => { exiting = undefined; });
        });
        return result;
    });
    t.mock.method(process, 'kill', (target, signal) => {
        if (target === exiting && signal === 0) throw Object.assign(Error('group exiting'), { code: 'EPERM' });
        return send(target, signal);
    });
    await assert.rejects(run('setInterval(() => {}, 1000)', {
        signal: controller.signal,
        started() { controller.abort(); },
        record(status) { receipt = status; },
    }), { name: 'AbortError', reason: 'cancelled', killed: true });
    assert.equal(exited, receipt.pid);
    assert.equal(receipt.cancelled, true);
    assert.equal(receipt.groupSettled, true);
    assert.throws(() => process.kill(-receipt.pid, 0), { code: 'ESRCH' });
});

test('failure to inspect an exiting group still preserves the final command status', posix, async t => {
    const { emit } = ChildProcess.prototype;
    const send = process.kill.bind(process);
    let leader, receipt;
    // Model a pipe that closes on the next turn after exit.
    t.mock.method(ChildProcess.prototype, 'emit', function (event, ...args) {
        if (event === 'close' && this.pid === leader) {
            setImmediate(() => emit.call(this, event, ...args));
            return true;
        }
        return emit.call(this, event, ...args);
    });
    t.mock.method(process, 'kill', (target, signal) => {
        if (target === -leader && signal === 0) throw Object.assign(Error('group unavailable'), { code: 'EPERM' });
        return send(target, signal);
    });
    await assert.rejects(run("console.log('finished'); process.exitCode = 7", {
        started(pid) { leader = pid; },
        record(status) { receipt = status; },
    }), { code: 'EPERM', reason: 'process group unavailable', stdout: 'finished\n' });
    assert.equal(receipt.code, 7);
    assert.equal(receipt.groupSettled, false);
    assert.equal(receipt.cancelled, false);
});

test('an unavailable process group keeps the original interruption and captured output', posix, async t => {
    const send = process.kill.bind(process);
    const attempts = [];
    t.mock.method(process, 'kill', (pid, signal) => {
        if (pid >= 0) return send(pid, signal);
        attempts.push(signal);
        if (signal === 0) throw Object.assign(Error('group unavailable'), { code: 'EPERM' });
        return send(pid, signal);
    });
    await assert.rejects(run(`
        process.on('SIGTERM', () => { console.log('stopped'); clearInterval(hold); });
        const hold = setInterval(() => {}, 1000);
    `, { timeoutMs: 1200 }), { code: 'EPERM', reason: 'deadline', killed: true, stdout: 'stopped\n' });
    assert.deepEqual(attempts, ['SIGTERM', 0]);
});

test('actual unit CLI completes a fake build and harmless focused fixtures without any bundle operand', async t => {
    const parent = await temporaryDirectory('verify-changed-unit');
    t.after(() => fs.rm(parent, { recursive: true, force: true }));
    const root = path.join(parent, 'checkout');
    const marker = path.join(root, 'observed.jsonl');
    const record = async (file, event) => {
        const target = path.join(root, file);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(marker)}, '${event}\\n');`);
    };
    await record('tools/build.mjs', 'BUILD');
    const testFiles = feedbackCommands(aliasPlan('unit')).flatMap(command =>
        command.args.filter(arg => arg.endsWith('.test.mjs')));
    await fs.mkdir(path.join(root, 'tests/normal-hosted'), { recursive: true });
    await fs.writeFile(path.join(root, 'tests/normal-hosted/no-external.mjs'), '');
    for (const file of testFiles) await record(file, 'FOCUSED');

    const cli = fileURLToPath(new URL('../../tools/verify-changed.mjs', import.meta.url));
    const verify = tmp => promisify(execFile)(process.execPath, [cli, '--group', 'unit'], {
        cwd: root, env: { PATH: '/usr/bin:/bin', TMPDIR: tmp }, timeout: 60_000,
    });
    const { stdout } = await verify(parent);
    const completion = JSON.parse(stdout.trim().split('\n').at(-1));
    assert.equal(completion.feedback, 'SELECTED_COMMANDS_COMPLETED');
    assert.doesNotMatch(stdout, /STALE_OR_UNBOUND_BUNDLE/);
    const before = await fs.readFile(marker);
    assert.deepEqual(before.toString().trimEnd().split('\n'), ['BUILD', ...testFiles.map(() => 'FOCUSED')]);
    const retained = await fs.realpath(completion.retained);
    assert.equal(path.dirname(retained), parent);
    assert.notEqual(retained, root);
    assert.equal((await fs.stat(retained)).mode & 0o077, 0);
    await fs.access(path.join(retained, 'results.json'));
    await assert.rejects(fs.lstat(path.join(root, '.runtime-fixtures')), { code: 'ENOENT' });

    const inside = path.join(root, 'temporary');
    await fs.mkdir(inside);
    await assert.rejects(verify(inside), /TMPDIR outside the checkout/);
    assert.deepEqual(await fs.readFile(marker), before);
});
