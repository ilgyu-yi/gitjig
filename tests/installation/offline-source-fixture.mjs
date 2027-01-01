import assert from 'node:assert/strict';
import { createReadStream, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setImmediate, setTimeout as wait } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sourceTimeoutMs } from './source-timeouts.mjs';

export const checkout = await fs.realpath(fileURLToPath(new URL('../../', import.meta.url)));
export const digest = data => createHash('sha256').update(data).digest('hex');
function signalGroup(pid, signal) {
    assert.ok(Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid && pid <= 2 ** 31 - 1, 'Expected a positive process group ID of a detached child');
    try {
        process.kill(-pid, signal);
        return true;
    } catch (error) {
        if (error.code === 'ESRCH') return false;
        throw error;
    }
}

export const installationGroupAbsent = pid => !signalGroup(pid, 0);
// Private installations contain thousands of small files. Keep their reads local to each
// visit, yield between short batches and stream large assets so timers and child exits run.
async function fileDigest(file, size) {
    if (size <= 512 * 1024) return digest(readFileSync(file));
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file, { highWaterMark: 256 * 1024 })) hash.update(chunk);
    return hash.digest('hex');
}

export async function inventory(root) {
    const rows = [];
    let nextYield = performance.now() + 10;
    async function visit(relative) {
        if (performance.now() >= nextYield) {
            await setImmediate();
            nextYield = performance.now() + 10;
        }
        const file = path.join(root, relative), stat = lstatSync(file);
        if (stat.isSymbolicLink()) rows.push({ path: relative, kind: 'link', mode: stat.mode, target: readlinkSync(file) });
        else if (stat.isDirectory()) {
            rows.push({ path: relative, kind: 'directory', mode: stat.mode });
            for (const name of readdirSync(file).sort()) await visit(path.join(relative, name));
        }
        else {
            assert.ok(stat.isFile());
            rows.push({ path: relative, kind: 'file', mode: stat.mode, sha256: await fileDigest(file, stat.size) });
        }
    }
    await visit('');
    return rows;
}

export function assertInstalledAssets(name, source, installed, declaredBins, umask) {
    assert.equal(installed.length, source.length, name + ' installed asset count');
    for (const [index, entry] of source.entries()) {
        const file = path.join(name, entry.path);
        const { mode: original, ...expected } = entry;
        const { mode, ...actual } = installed[index];
        assert.deepEqual(actual, expected, file + ' installed current asset');
        if (entry.kind === 'file' && declaredBins.has(file)) {
            // npm can mark a bin executable in the archive or chmod it after extraction.
            const before = (original | 0o111) & ~umask;
            const after = (original & ~umask) | 0o111;
            assert.ok(mode & 0o100, file + ' owner execute');
            assert.ok(mode === before || mode === after, file + ' installed bin mode ' + mode.toString(8));
        } else assert.equal(mode, original & ~umask, file + ' installed mode');
    }
}

// Close and group disappearance are independent. A failed command can leave
// workers in the group or open pipes outside it. Wait only for our group and
// streams, without promoting a failed run or escalating a soft interruption.
const joinMs = 5_000;
const outputLimit = 4 * 1024 * 1024;

// The fixture has already released this worker by file. During exit macOS can
// briefly deny the group probe. Only ESRCH establishes absence.
export async function waitForReleasedGroup(pid) {
    const deadline = performance.now() + joinMs;
    for (;;) {
        let denied;
        try {
            if (installationGroupAbsent(pid)) return;
        } catch (error) {
            if (error.code !== 'EPERM') throw error;
            denied = error;
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw denied ?? Error('Released process group did not exit: ' + pid);
        await wait(Math.min(25, remaining));
    }
}

function watchInstallation(child, groups, signal, stopSignal, timeout, streamLimit) {
    const { pid } = child;
    const { promise, resolve } = Promise.withResolvers();
    const stdout = [], stderr = [];
    const deadline = performance.now() + timeout;
    let remaining = outputLimit;
    let closed, failed, interrupted = false;
    let expired = false, overflow = false, aborted = false;
    let absent = !pid, unavailable = false, probeError;
    if (pid) groups.add(pid);

    function address(request) {
        if (absent || unavailable) return;
        try {
            if (!signalGroup(pid, request)) {
                absent = true;
                groups.delete(pid);
            }
        } catch (error) {
            // On macOS a worker can become unobservable while exiting. After
            // interruption we only check for disappearance. EPERM is never
            // proof of absence and never authorizes another stop.
            if (request === 0 && interrupted && error.code === 'EPERM') {
                probeError = error;
                return;
            }
            unavailable = true;
            failed ??= error;
            resolve();
        }
    }

    function interrupt(error) {
        failed ??= error;
        if (interrupted) return;
        interrupted = true;
        address(stopSignal);
        resolve();
    }

    function collect(stream, chunks) {
        let available = streamLimit;
        stream.on('error', interrupt);
        stream.on('data', chunk => {
            const room = Math.min(available, remaining);
            if (room > 0) chunks.push(chunk.subarray(0, room));
            available -= chunk.length;
            remaining -= chunk.length;
            if (chunk.length > room) {
                overflow = true;
                interrupt();
            }
        });
    }

    function cancel() {
        aborted = true;
        interrupt();
    }

    collect(child.stdout, stdout);
    collect(child.stderr, stderr);
    child.once('error', interrupt);
    // Probes during a signal-induced exit can fail while the kernel is
    // dismantling the group. Once interrupted, only the join probes it.
    const probe = () => { if (!interrupted) address(0); };
    child.once('exit', probe);
    child.once('close', (code, signal) => {
        closed = { code, signal };
        probe();
        resolve();
    });
    const timer = setTimeout(() => {
        expired = true;
        interrupt();
    }, timeout);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();

    async function finish() {
        await promise;
        clearTimeout(timer);
        if (performance.now() >= deadline) expired = true;
        const residual = !!closed && !interrupted && !absent && !unavailable;
        if (residual) interrupt();
        const until = performance.now() + joinMs;
        while ((!closed || (!absent && !unavailable)) && performance.now() < until) {
            await wait(25);
            address(0);
        }
        if (!absent && probeError) failed ??= probeError;
        signal?.removeEventListener('abort', cancel);
        if (!closed) {
            child.stdout.destroy();
            child.stderr.destroy();
            child.unref();
        }
        return {
            failed,
            result: {
                pid, code: closed?.code ?? null, signal: closed?.signal ?? null,
                expired, overflow, aborted, closed: !!closed, groupSettled: absent,
                residual, ...probeError && { probeError: probeError.code },
                out: Buffer.concat(stdout).toString(), err: Buffer.concat(stderr).toString(),
            },
        };
    }
    return { finish, interrupt };
}

/** Owned fixture processes share the test's aggregate admission/cancellation boundary. */
export function installationProcessRunner({
    root, env, invocations = [], groups = new Set(), signal, cwd = root, stopSignal = 'SIGINT', streamLimit = outputLimit,
}) {
    assert.ok(stopSignal === 'SIGINT' || stopSignal === 'SIGKILL');
    assert.ok(Number.isSafeInteger(streamLimit) && streamLimit > 0 && streamLimit <= outputLimit);
    return async (binary, args, label, {
        environment = env, timeout = sourceTimeoutMs.action, expected = 0, workdir = cwd,
    } = {}) => {
        signal?.throwIfAborted();
        assert.ok(Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 2 ** 31 - 1,
            'Use a representable positive command timeout');
        const child = spawn(binary, args, { cwd: workdir, env: environment, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const watcher = watchInstallation(child, groups, signal, stopSignal, timeout, streamLimit);
        const started = { pid: child.pid, binary, args, timeout };
        try {
            await fs.writeFile(path.join(root, label + '.started.json'), JSON.stringify(started), { mode: 0o600 });
        } catch (error) {
            watcher.interrupt(error);
        }
        const { result, failed } = await watcher.finish();
        const receipt = { label, ...result };
        if (failed) receipt.error = failed.message;
        invocations.push(receipt);
        const save = () => fs.writeFile(path.join(root, label + '.result.json'), JSON.stringify(receipt, null, 2), { mode: 0o600 });
        await save();
        if (signal?.aborted && !receipt.aborted) {
            receipt.aborted = true;
            await save();
        }
        if (failed) throw failed;
        const join = receipt.groupSettled && receipt.closed ? '' : ' (cleanup incomplete)';
        assert.equal(receipt.aborted, false, label + ' aggregate cancellation' + join);
        assert.equal(receipt.expired, false, label + ' deadline' + join);
        assert.equal(receipt.overflow, false, label + ' output limit' + join);
        assert.ok(receipt.groupSettled && !receipt.residual && receipt.closed, label + ' original process group not joined');
        assert.equal(result.signal, null, label + ' ' + result.err);
        assert.equal(result.code, expected, label + ' ' + result.err + result.out);
        return result.out;
    };
}

// Node may start teardown while the command is still handling cancellation.
// Register the join before the fixture registers its own cleanup hook.
export function installationCaseRunner(t, options) {
    const invoke = installationProcessRunner({ ...options, signal: t.signal });
    const pending = new Set();
    t.after(() => Promise.allSettled(pending));
    return (...args) => {
        const task = invoke(...args);
        pending.add(task);
        return task.finally(() => pending.delete(task));
    };
}

/** Resolve from the installed payload with the same environment as this journey. */
export async function assertInstalledDependencies({ run, payload }, environment) {
    const names = [
        '@earendil-works/pi-coding-agent', '@earendil-works/pi-ai',
        '@earendil-works/pi-tui', '@gitjig/pi-claude-bridge-host',
    ];
    const probe = `console.log(JSON.stringify(${JSON.stringify(names)}.map(name => import.meta.resolve(name))))`;
    const result = await run(process.execPath, ['--input-type=module', '-e', probe],
        'installed-dependencies', { workdir: payload, environment });
    const entries = JSON.parse(result);
    assert.ok(Array.isArray(entries));
    assert.equal(entries.length, names.length, 'Missing installed dependency');
    const modules = path.join(payload, 'node_modules') + path.sep;
    for (const [index, uri] of entries.entries()) {
        const actual = await fs.realpath(fileURLToPath(uri));
        assert.ok(actual.startsWith(modules), names[index] + ' resolved outside the installed dependencies');
    }
}

/** Public source installation mechanics only; no application standing or actions. */
export async function offlineSourceInstallation(t, label = 'status', {
    beforeCleanup, fixtureRoot, retain = false, installTimeoutMs = sourceTimeoutMs.install, stopSignal = 'SIGINT',
} = {}) {
    assert.ok(Number.isSafeInteger(installTimeoutMs) && installTimeoutMs > 0 && installTimeoutMs <= 2 ** 31 - 1,
        'Use a representable positive source installation timeout');
    if (beforeCleanup !== undefined && typeof beforeCleanup !== 'function') throw Error('Fixture cleanup must be a function');
    assert.equal(typeof retain, 'boolean', 'Fixture retention must be boolean');
    if (fixtureRoot !== undefined) assert.ok(path.isAbsolute(fixtureRoot), 'Fixture root must be absolute');
    assert.match(label, /^[a-z-]+$/u);
    assert.ok(process.env.npm_config_cache, 'Explicit prepared offline npm_config_cache required; no personal-cache fallback');
    const cache = await fs.realpath(process.env.npm_config_cache);
    const parent = await fs.realpath(fixtureRoot ?? process.env.GITJIG_INSTALLATION_FIXTURE_ROOT ?? os.tmpdir());
    if (fixtureRoot !== undefined) assert.equal(parent, fixtureRoot, 'Fixture root must be canonical');
    assert.ok(parent !== checkout && !parent.startsWith(checkout + path.sep), 'Installation fixture parent must be outside checkout ancestry');
    const root = await fs.realpath(await fs.mkdtemp(path.join(parent, 'gitjig-installed-' + label + '-')));
    t.diagnostic('Installed source fixture: ' + root);
    const owned = await fs.lstat(root, { bigint: true });
    await fs.chmod(root, 0o700);
    assert.ok(!root.startsWith(checkout + path.sep), 'Installed world must be outside checkout ancestry');
    const source = path.join(root, 'source snapshot'),
        prefix = path.join(root, 'prefix with spaces'),
        user = path.join(root, 'user'),
        cwd = path.join(root, 'outside checkout'),
        home = path.join(root, 'application');
    for (const dir of [source, user, cwd]) await fs.mkdir(dir, { mode: 0o700 });
    const npmrc = path.join(root, 'empty-npmrc'), globalNpmrc = path.join(root, 'empty-global-npmrc');
    await fs.writeFile(npmrc, '', { mode: 0o600 });
    await fs.writeFile(globalNpmrc, '', { mode: 0o600 });
    const env = {
        PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', HOME: user, USER: 'gitjig-fixture', LOGNAME: 'gitjig-fixture',
        LANG: 'C.UTF-8', TERM: 'xterm-256color', SHELL: '/bin/sh', TMPDIR: root, GITJIG_HOME: home, NODE_OPTIONS: '', NODE_PATH: ''
    };
    const invocations = [], groups = new Set();
    const run = installationCaseRunner(t, { root, env, invocations, groups, cwd, stopSignal });
    let passed = false;
    t.after(async () => {
        await beforeCleanup?.();
        // The runner only leaves unresolved groups here. Never address these numeric IDs again.
        if (groups.size) t.diagnostic('Retaining evidence for unsettled original process groups ' + [...groups].join(','));
        if (!passed || t.passed !== true || t.signal.aborted || groups.size || retain ||
            process.env.GITJIG_RETAIN_INSTALLATION_FIXTURE === '1') return;
        const current = await fs.lstat(root, { bigint: true });
        assert.ok(current.isDirectory() && current.dev === owned.dev && current.ino === owned.ino,
            'Source fixture directory changed before cleanup');
        await fs.rm(root, { recursive: true });
    });
    // The installer builds only this exact private source snapshot, never checkout dist/node_modules.
    const pkg = JSON.parse(await fs.readFile(path.join(checkout, 'package.json'), 'utf8'));
    const names = [...new Set([
        'src', 'qualification', 'tools/build.mjs', 'tsconfig.json', 'tsconfig.qualification.json',
        'package.json', 'package-lock.json', 'install.mjs', 'install.sh', 'vendor',
        ...pkg.files.filter(file => file !== 'dist/').map(file => file.replace(/\/$/u, ''))
    ])];
    const inputs = [];
    for (const name of names) {
        const before = await inventory(path.join(checkout, name));
        await fs.mkdir(path.dirname(path.join(source, name)), { recursive: true });
        await fs.cp(path.join(checkout, name), path.join(source, name), { recursive: true, force: false, errorOnExist: true });
        assert.deepEqual(await inventory(path.join(source, name)), before, name + ' private snapshot');
        assert.deepEqual(await inventory(path.join(checkout, name)), before, name + ' changed during snapshot');
        inputs.push({ name, entries: before });
    }
    const assertCurrent = async () => {
        for (const input of inputs) assert.deepEqual(await inventory(path.join(checkout, input.name)), input.entries, 'Current source drift: ' + input.name);
    };
    await fs.writeFile(path.join(root, 'source-inputs.json'), JSON.stringify(inputs), { mode: 0o600 });
    await run(process.execPath, [path.join(source, 'install.mjs'), '--prefix', prefix], 'install', {
        timeout: installTimeoutMs,
        environment: {
            ...env,
            PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH,
            npm_config_cache: cache,
            npm_config_offline: 'true',
            npm_config_update_notifier: 'false',
            npm_config_userconfig: npmrc,
            npm_config_globalconfig: globalNpmrc,
            npm_config_logs_dir: path.join(root, 'npm-logs')
        }
    });
    const command = path.join(prefix, 'bin/gitjig'), actualEntry = await fs.realpath(command);
    const payload = path.resolve(path.dirname(actualEntry), '../..');
    assert.equal(actualEntry, path.join(payload, 'dist/cli/entry.js'));
    assert.ok(payload.startsWith(path.join(prefix, 'lib/gitjig-versions') + path.sep));
    assert.ok((await fs.realpath(command)).startsWith(payload + path.sep));
    await assert.rejects(fs.access(home), { code: 'ENOENT' });
    for (const name of [
        'src', 'tests', 'qualification', '.qualification', 'development', '.git', 'AGENTS.md',
        'CONTRIBUTING.md', 'node_modules/typescript'
    ]) await assert.rejects(fs.access(path.join(payload, name)), { code: 'ENOENT' });
    // Installation may mask permissions and make declared bins executable.
    // Compare every shipped path, file type and byte against the private build.
    const declaredBins = new Set(Object.values(pkg.bin));
    const umask = process.umask();
    assert.ok((await fs.stat(actualEntry)).mode & 0o100, 'Installed entry is executable by its owner');
    for (const name of pkg.files) {
        assertInstalledAssets(name, await inventory(path.join(source, name)), await inventory(path.join(payload, name)), declaredBins, umask);
    }
    const payloadBefore = await inventory(payload);
    await fs.writeFile(path.join(root, 'payload-before.json'), JSON.stringify(payloadBefore), { mode: 0o600 });
    return {
        root, source, prefix, user, cwd, home, env, run, pkg, inputs, assertCurrent, command,
        payload, payloadBefore, cache, invocations, groups, pass: () => { passed = true; }
    };
}
