import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import { ChildProcess } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import {
    assertInstalledAssets, assertInstalledDependencies, digest, installationGroupAbsent, installationProcessRunner, inventory, offlineSourceInstallation,
    waitForReleasedGroup,
} from './offline-source-fixture.mjs';
import { installedTerminal } from './installed-terminal.mjs';

test('npm can make a declared bin executable before creation or after extraction', () => {
    const bins = new Set(['dist/cli/entry.js']);
    const entry = { path: 'cli/entry.js', kind: 'file', mode: 0o100644, sha256: 'original' };
    for (const [mask, mode] of [[0o022, 0o100755], [0o077, 0o100700], [0o077, 0o100711], [0o027, 0o100750], [0o027, 0o100751]])
        assertInstalledAssets('dist/', [entry], [{ ...entry, mode }], bins, mask);
});

test('npm bin exceptions cannot hide permission, roster, type or content drift', () => {
    const bins = new Set(['dist/cli/entry.js']);
    const entry = { path: 'cli/entry.js', kind: 'file', mode: 0o100600, sha256: 'original' };
    const installed = { ...entry, mode: 0o100711 };
    const reject = (source, actual) => assert.throws(() => assertInstalledAssets('dist/', [source], actual, bins, 0o077), { code: 'ERR_ASSERTION' });
    for (const mode of [0o100600, 0o100611, 0o100701, 0o100710, 0o100755, 0o100733, 0o104711])
        reject(entry, [{ ...entry, mode }]);
    assert.throws(() => assertInstalledAssets('dist/', [entry], [entry], bins, 0o177), { code: 'ERR_ASSERTION' });
    reject(entry, []);
    reject(entry, [installed, installed]);
    for (const changed of [{ path: 'cli/other.js' }, { kind: 'directory' }, { sha256: 'changed' }])
        reject(entry, [{ ...installed, ...changed }]);
    const other = { ...entry, path: 'tools/entry.js' };
    reject(other, [{ ...other, mode: 0o100711 }]);
    const directory = { path: entry.path, kind: 'directory', mode: 0o40700 };
    reject(directory, [{ ...directory, mode: 0o40711 }]);
});

test('invalid fixture limits and group IDs fail before admitting a process', async () => {
    for (const n of [0, -1, 0.5, '1', NaN, Infinity, 2 ** 31]) {
        await assert.rejects(offlineSourceInstallation({}, 'invalid', { installTimeoutMs: n }), /positive source installation timeout/);
        assert.throws(() => installationGroupAbsent(n), /positive process group ID/);
    }
    for (const pid of [1, process.pid]) assert.throws(() => installationGroupAbsent(pid), /detached child/);
    assert.throws(() => installationProcessRunner({ stopSignal: 'SIGTERM' }), { code: 'ERR_ASSERTION' });
});

async function world(t, signal, stopSignal) {
    const root = await fs.mkdtemp(path.join(process.env.GITJIG_INSTALLATION_FIXTURE_ROOT ?? os.tmpdir(), 'installation-runner-')),
        invocations = [],
        groups = new Set();
    t.after(async () => {
        await fs.writeFile(path.join(root, 'runner-evidence.json'), JSON.stringify({ invocations, remainingGroups: [...groups] }, null, 2), { mode: 0o600 });
        if (t.passed === true && !t.signal.aborted && !groups.size && process.env.GITJIG_RETAIN_INSTALLATION_FIXTURE !== '1')
            await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained owned runner evidence: ' + root);
    });
    const env = { PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', HOME: root, TMPDIR: root };
    return { root, invocations, groups, run: installationProcessRunner({ root, env, invocations, groups, signal, stopSignal }) };
}

test('private inventory retains empty paths, literal links, modes and the last byte of a large file', async t => {
    const { root } = await world(t);
    const file = path.join(root, 'data'), bytes = Buffer.alloc(512 * 1024 + 1, 0x61);
    await fs.writeFile(file, bytes);
    await fs.chmod(file, 0o700);
    await fs.symlink('missing', path.join(root, 'alias'));
    await fs.mkdir(path.join(root, 'empty'));
    await fs.writeFile(path.join(root, 'zero'), '');
    const rows = await inventory(root);
    assert.deepEqual(rows.map(r => [r.path, r.kind]), [
        ['', 'directory'], ['alias', 'link'], ['data', 'file'], ['empty', 'directory'], ['zero', 'file'],
    ]);
    assert.equal(rows[1].target, 'missing');
    assert.equal(rows[2].mode, (await fs.stat(file)).mode);
    assert.equal(rows[2].sha256, digest(bytes));
    assert.equal(rows[4].sha256, digest(''));
    bytes[bytes.length - 1]++;
    await fs.writeFile(file, bytes);
    assert.notEqual((await inventory(root))[2].sha256, rows[2].sha256);
});

test('the installed dependency probe checks all four real paths, including symlink targets', async t => {
    const { root, run } = await world(t, t.signal);
    const payload = path.join(root, 'payload with spaces');
    const names = [
        '@earendil-works/pi-coding-agent', '@earendil-works/pi-ai',
        '@earendil-works/pi-tui', '@gitjig/pi-claude-bridge-host',
    ];
    for (const name of names) {
        const dir = path.join(payload, 'node_modules', name);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, 'package.json'), '{"exports":"./entry.js"}');
        await fs.writeFile(path.join(dir, 'entry.js'), '');
    }
    await assertInstalledDependencies({ run, payload });
    await assert.rejects(assertInstalledDependencies({ run: async () => '[]', payload }), /Missing installed dependency/);

    const entry = path.join(payload, 'node_modules', names.at(-1), 'entry.js');
    const other = path.join(payload, 'node_modules-copy.js');
    await fs.rename(entry, other);
    await fs.symlink(other, entry);
    await assert.rejects(assertInstalledDependencies({ run, payload }), /pi-claude-bridge-host resolved outside/);
});

test('the runner records the full cold-action allowance and preserves a shorter explicit choice', async t => {
    const fixture = await world(t, t.signal);
    const command = ['-e', 'process.stdout.write("ready")'];
    for (const [label, options, expected] of [['cold', {}, 60_000], ['limited', { timeout: 2_000 }, 2_000]]) {
        assert.equal(await fixture.run(process.execPath, command, label, options), 'ready');
        const receipt = JSON.parse(await fs.readFile(path.join(fixture.root, label + '.started.json'), 'utf8'));
        assert.equal(receipt.timeout, expected);
    }
    assert.equal(fixture.groups.size, 0);
});

test('hard-stop fixtures join their own group and report cancellation even before the child starts work', async t => {
    const controller = new AbortController();
    const fixture = await world(t, controller.signal, 'SIGKILL');
    const processDone = fixture.run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 'cancelled');
    controller.abort();
    await assert.rejects(processDone, /aggregate cancellation/);
    assert.equal(fixture.groups.size, 0);
    assert.equal(fixture.invocations.length, 1);
    const receipt = fixture.invocations[0];
    assert.equal(receipt.signal, 'SIGKILL');
    assert.equal(receipt.aborted, true);
    assert.equal(receipt.expired, false);
    assert.ok(installationGroupAbsent(receipt.pid));
});

test('installed terminal wraps the original command, prompt sequence and graceful shutdown', async t => {
    const { root } = await world(t, t.signal);
    const command = path.join(root, 'gitjig');
    const home = path.join(root, 'home');
    const steps = [{ wait: 'Confirm', send: 'Back' }];
    const options = { env: { HOME: root }, args: ['conversation', 'ui'], columns: 112 };
    const success = { exitCode: 0, stages: 1, terminalRestored: true };
    const run = (result, expectedInputs = 0) => async (binary, [driver, file], label, { timeout }) => {
        assert.equal(binary, '/usr/bin/python3');
        assert.equal(path.basename(driver), 'fork-ui-pty.py');
        assert.equal(file, path.join(root, label + '.json'));
        const config = JSON.parse(await fs.readFile(file, 'utf8'));
        assert.deepEqual(config.command, [command, ...options.args]);
        assert.deepEqual(config.env, options.env);
        assert.equal(config.database, path.join(home, 'state/controller.sqlite'));
        assert.equal(config.columns, options.columns);
        assert.equal(config.expectedInputs, expectedInputs);
        assert.deepEqual(config.steps, steps);
        assert.equal(config.timeoutSeconds, 60);
        assert.equal(config.gracefulShutdownSeconds, 3);
        assert.ok(timeout >= (config.timeoutSeconds + 1 + config.gracefulShutdownSeconds + 5) * 1000);
        await fs.writeFile(config.output, 'observed');
        return JSON.stringify(result);
    };
    const invoke = result => installedTerminal({ root, home, command, run: run(result) }, 'original', steps, options);
    assert.equal(await invoke(success), 'observed');
    const recovery = { root, home, command, run: run(success, 1) };
    assert.equal(await installedTerminal(recovery, 'recovery', steps, { ...options, expectedInputs: 1 }), 'observed');
    for (const failure of [{ exitCode: 1 }, { stages: 0 }, { terminalRestored: false }]) {
        await assert.rejects(invoke({ ...success, ...failure }), /original/);
    }
});

test('owned installation runner observes fast original completions before receipt IO finishes', async t => {
    const f = await world(t, t.signal);
    for (let i = 0; i < 10; i++) assert.equal(await f.run(process.execPath, ['-e', "process.stdout.write('fast')"], 'fast-' + i), 'fast');
    assert.equal(f.invocations.length, 10);
    assert.equal(f.groups.size, 0);
});

async function waitForReady(root) {
    const deadline = Date.now() + 10_000;
    while (true) {
        try {
            await fs.access(path.join(root, 'ready'));
            break;
        } catch (error) {
            assert.equal(error.code, 'ENOENT');
            assert.ok(Date.now() < deadline, 'original child did not start');
            await wait(10);
        }
    }
}

test('aggregate abort interrupts and joins the original fixture process and seals later admission', async t => {
    const controller = new AbortController(), f = await world(t, controller.signal);
    const pending = f.run(process.execPath, [
        '--input-type=module', '-e',
        "import fs from 'node:fs';process.on('SIGINT',()=>process.exit(0));fs.writeFileSync('ready','ready');setInterval(()=>{},1000);"
    ], 'original', { timeout: 3000 });
    const failed = assert.rejects(pending, /aggregate cancellation/);
    try {
        await waitForReady(f.root);
    } finally {
        controller.abort();
        await failed;
    }
    assert.equal(f.groups.size, 0);
    assert.equal(f.invocations.length, 1);
    assert.equal(f.invocations[0].aborted, true);
    assert.equal(f.invocations[0].expired, false);
    for (const pid of [f.invocations[0].pid, -f.invocations[0].pid]) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    await assert.rejects(f.run(process.execPath, ['-e', "process.stdout.write('later')"], 'later'), { name: 'AbortError' });
    await assert.rejects(fs.access(path.join(f.root, 'later.started.json')), { code: 'ENOENT' });
    assert.equal(f.invocations.length, 1);
});

test('pre-aborted and first-await cancellation cannot leave an admitted process behind', async t => {
    const controller = new AbortController();
    controller.abort();
    const f = await world(t, controller.signal);
    await assert.rejects(f.run(process.execPath, ['-e', '0'], 'never'), { name: 'AbortError' });
    assert.equal(f.invocations.length, 0);
    assert.equal(f.groups.size, 0);
    const next = new AbortController(), g = await world(t, next.signal);
    queueMicrotask(() => next.abort());
    await assert.rejects(g.run(process.execPath, ['-e', 'setInterval(()=>{},1000)'], 'racing'), /aggregate cancellation/);
    assert.equal(g.invocations[0].aborted, true);
    assert.equal(g.groups.size, 0);
    for (const pid of [g.invocations[0].pid, -g.invocations[0].pid]) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('the original group must settle after cancellation even when its leader closes first', async t => {
    const controller = new AbortController();
    const f = await world(t, controller.signal);
    const send = process.kill.bind(process);
    let transient = false;
    t.mock.method(process, 'kill', (target, signal) => {
        if (f.groups.has(-target) && signal === 0 && !transient) {
            transient = true;
            throw Object.assign(Error('worker exiting'), { code: 'EPERM' });
        }
        return send(target, signal);
    });
    const worker = [
        "const fs = require('node:fs');",
        "process.on('SIGINT', () => setTimeout(() => {",
        "    fs.writeFileSync('finished', 'done');",
        "    process.exit(0);",
        "}, 250));",
        "fs.writeFileSync('ready.pending', String(process.pid));",
        "fs.renameSync('ready.pending', 'ready');",
        "setTimeout(() => process.exit(1), 15_000);",
    ].join('\n');
    const leader = [
        "process.on('SIGINT', () => process.exit(0));",
        "const { spawn } = require('node:child_process');",
        "spawn(process.execPath, ['-e', process.argv[1]], { stdio: 'ignore' }).unref();",
        "setTimeout(() => process.exit(1), 15_000);",
    ].join('\n');
    const failed = assert.rejects(f.run(process.execPath, ['-e', leader, worker], 'workers'), /aggregate cancellation/);
    try {
        await waitForReady(f.root);
    } finally {
        controller.abort();
        await failed;
    }
    assert.equal(await fs.readFile(path.join(f.root, 'finished'), 'utf8'), 'done');
    const [receipt] = f.invocations;
    assert.equal(receipt.aborted, true);
    assert.equal(receipt.expired, false);
    assert.equal(receipt.closed, true);
    assert.equal(receipt.probeError, 'EPERM');
    assert.equal(receipt.groupSettled, true);
    assert.equal(receipt.code, 0);
    assert.equal(f.groups.size, 0);
    assert.ok(installationGroupAbsent(receipt.pid));
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.root, 'workers.result.json'))), receipt);
});

test('an expected exit cannot conceal an expired command or excessive output', async t => {
    const f = await world(t, t.signal);
    await assert.rejects(f.run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 'late', { timeout: 250 }), /deadline/);
    const [late] = f.invocations;
    assert.equal(late.expired, true);
    assert.equal(late.signal, 'SIGINT');
    assert.equal(late.aborted, false);
    assert.equal(late.groupSettled, true);
    const command = "process.stdout.write(Buffer.alloc(4 * 1024 * 1024, 65)); process.stderr.write('extra');";
    await assert.rejects(f.run(process.execPath, ['-e', command], 'large'), /output limit/);
    const large = f.invocations[1];
    assert.equal(large.overflow, true);
    assert.equal(large.groupSettled, true);
    assert.equal(Buffer.byteLength(large.out + large.err), 4 * 1024 * 1024);
    assert.equal(f.groups.size, 0);
});

test('invalid timeouts and missing executables cannot launch a successful check', async t => {
    const f = await world(t, t.signal);
    for (const timeout of [0, -1, 0.5, '1000', NaN, Infinity, 2 ** 31]) {
        await assert.rejects(f.run(process.execPath, ['-e', '0'], 'invalid', { timeout }), /positive command timeout/);
    }
    assert.deepEqual(f.invocations, []);
    await assert.rejects(f.run(path.join(f.root, 'missing'), [], 'absent'), { code: 'ENOENT' });
    assert.match(f.invocations[0].error, /ENOENT/);
    assert.equal(f.groups.size, 0);
});

test('only the join probes an interrupted group during leader teardown', async t => {
    const controller = new AbortController();
    const f = await world(t, controller.signal, 'SIGKILL');
    const { spawn } = ChildProcess.prototype;
    const send = process.kill.bind(process);
    let exiting, exited;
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
    const running = f.run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 'teardown');
    controller.abort();
    await assert.rejects(running, /aggregate cancellation/);
    const [receipt] = f.invocations;
    assert.equal(exited, receipt.pid);
    assert.equal(receipt.signal, 'SIGKILL');
    assert.equal(receipt.aborted, true);
    assert.equal(receipt.groupSettled, true);
    assert.equal(f.groups.size, 0);
    assert.ok(installationGroupAbsent(receipt.pid));
});

test('an unobservable group stays unresolved and must not be signalled again', async t => {
    const controller = new AbortController();
    const f = await world(t, controller.signal, 'SIGKILL');
    const send = process.kill.bind(process);
    const requests = [];
    const kill = t.mock.method(process, 'kill', (target, signal) => {
        if (f.groups.has(-target)) {
            requests.push(signal);
            if (signal === 0) throw Object.assign(Error('group unavailable'), { code: 'EPERM' });
        }
        return send(target, signal);
    });
    const running = f.run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], 'unavailable');
    controller.abort();
    await assert.rejects(running, { code: 'EPERM' });
    const [receipt] = f.invocations;
    assert.deepEqual(requests.filter(signal => signal !== 0), ['SIGKILL']);
    assert.ok(requests.includes(0));
    assert.equal(receipt.probeError, 'EPERM');
    assert.equal(receipt.aborted, true);
    assert.equal(receipt.groupSettled, false);
    assert.equal(f.groups.has(receipt.pid), true);
    kill.mock.restore();
    assert.ok(installationGroupAbsent(receipt.pid));
    f.groups.delete(receipt.pid);
});

test('cancellation during the final receipt write also invalidates a clean exit', async t => {
    const controller = new AbortController();
    const f = await world(t, controller.signal);
    const result = path.join(f.root, 'saving.result.json');
    const write = fs.writeFile;
    t.mock.method(fs, 'writeFile', async (file, ...args) => {
        await write(file, ...args);
        if (file === result) controller.abort();
    });
    await assert.rejects(f.run(process.execPath, ['-e', '0'], 'saving'), /aggregate cancellation/);
    const receipt = JSON.parse(await fs.readFile(result));
    assert.deepEqual(receipt, f.invocations[0]);
    assert.equal(receipt.aborted, true);
    assert.equal(receipt.groupSettled, true);
    assert.equal(receipt.code, 0);
});

test('a released group needs a confirmed absence after a denied exit probe', async t => {
    const pid = process.pid + 1;
    const probes = ['EPERM', 'present', 'ESRCH', 'EIO'];
    t.mock.method(process, 'kill', (target, signal) => {
        assert.equal(target, -pid);
        assert.equal(signal, 0);
        const state = probes.shift();
        if (state === 'present') return true;
        throw Object.assign(Error('probe'), { code: state });
    });
    await waitForReleasedGroup(pid);
    await assert.rejects(waitForReleasedGroup(pid), { code: 'EIO' });
    assert.deepEqual(probes, []);
});

test('an inherited pipe cannot keep a cancelled installation open or authorize stopping another group', async t => {
    const controller = new AbortController();
    const f = await world(t, controller.signal);
    const worker = [
        "const fs = require('node:fs');",
        "setInterval(() => { if (fs.existsSync('release')) process.exit(0); }, 25);",
        "setTimeout(() => process.exit(1), 20_000);",
        "fs.writeFileSync('ready.pending', String(process.pid));",
        "fs.renameSync('ready.pending', 'ready');",
    ].join('\n');
    const command = [
        "const { spawn } = require('node:child_process');",
        "spawn(process.execPath, ['-e', process.argv[1]], { detached: true, stdio: 'inherit' }).unref();",
    ].join('\n');
    const failed = assert.rejects(f.run(process.execPath, ['-e', command, worker], 'pipe'), /aggregate cancellation.*cleanup incomplete/);
    let pid;
    try {
        await waitForReady(f.root);
        pid = Number(await fs.readFile(path.join(f.root, 'ready')));
        assert.ok(Number.isSafeInteger(pid) && pid > 1);
        controller.abort();
        await failed;
        assert.equal(f.invocations[0].closed, false);
        assert.equal(f.invocations[0].groupSettled, true);
        assert.equal(f.groups.size, 0);
        assert.equal(process.kill(pid, 0), true);
    } finally {
        controller.abort();
        await fs.writeFile(path.join(f.root, 'release'), 'release');
        try {
            await failed;
        } finally {
            if (pid) await waitForReleasedGroup(pid);
        }
    }
});
