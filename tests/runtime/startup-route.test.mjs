import { runtimeFixtureProfile, runtimeFixtureConfig, runtimeFixtureRoot } from './profile.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url)),
    sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('saved execution setup uses explicit Docker config across private HOME and live reconciliation', { timeout: 60000 }, async () => {
    const { dockerBinary: selectedBinary, dockerContext: context, image } = runtimeFixtureProfile(),
        configDirectory = runtimeFixtureConfig(),
        shared = await runtimeFixtureRoot();
    const binary = await fs.realpath(selectedBinary); // Match the production trusted-client normalization, including symlinked package-manager entries.
    const root = await fs.realpath(await fs.mkdtemp(path.join(shared, 'startup-route-'))),
        home = path.join(root, 'app'),
        source = path.join(root, 'source'),
        main = path.join(repo, 'dist/cli/main.js'),
        started = performance.now(),
        invocations = [];
    let failure, receipt, cleanupDeadline;
    console.log('Retained startup engine world: ' + root);
    for (const name of ['source', 'host', 'agent', 'agent/home', 'native-account', 'user', 'stock']) await fs.mkdir(path.join(root, name), { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(source, 'answer.txt'), '42');
    await fs.writeFile(path.join(root, 'stock/settings.json'), '{"defaultModel":"NEVER_INHERIT"}', { mode: 0o600 });
    const env = {
        PATH: '/usr/bin:/bin',
        HOME: path.join(root, 'user'),
        USER: 'owned',
        LOGNAME: 'owned',
        LANG: 'C',
        SHELL: '/bin/sh',
        PI_CODING_AGENT_DIR: path.join(root, 'stock'),
        PI_PACKAGE_DIR: path.join(root, 'BAD_PACKAGE'),
        TMPDIR: path.join(home, 'artifacts')
    };
    const guard = path.join(root, 'guard.mjs');
    const prefix = ['--config', configDirectory, '--context', context];
    await fs.writeFile(guard, `import fs from 'node:fs';
import cp from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const original = cp.spawn, calls = [];
let denied = 0;
function deny() {
    denied++;
    throw Error('ENGINE_NO_PROVIDER');
}
globalThis.fetch = deny;
net.Socket.prototype.connect = deny;
for (const api of [http, https]) {
    api.request = deny;
    api.get = deny;
}
cp.spawn = function (command, args, options) {
    if (command !== ${JSON.stringify(binary)} ||
        JSON.stringify(args.slice(0, 4)) !== ${JSON.stringify(JSON.stringify(prefix))}) return deny();
    calls.push({ command, args });
    return original.call(this, command, args, options);
};
for (const key of ['spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[key] = deny;
syncBuiltinESMExports();
process.on('exit', () => {
    fs.appendFileSync(${JSON.stringify(path.join(root, 'producer-observations.jsonl'))},
        JSON.stringify({ pid: process.pid, denied, calls }) + '\\n');
    if (denied) process.exitCode = 1;
});
`, { mode: 0o600 });
    const run = async (binaryPath, args, label, timeout = 8000, cleaning = false) => {
        timeout = Math.min(timeout, (cleaning ? cleanupDeadline : started + 35000) - performance.now());
        assert.ok(timeout > 0);
        await fs.writeFile(path.join(root, label + '.invocation.json'), JSON.stringify({ binary: binaryPath, args, env }));
        timeout = Math.min(timeout, (cleaning ? cleanupDeadline : started + 35000) - performance.now());
        assert.ok(timeout > 0);
        const child = spawn(binaryPath, args, { cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '', expired = false, bytes = 0;
        const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
        const timer = setTimeout(() => {
            expired = true;
            stop();
        }, timeout);
        child.stdout.on('data', b => {
            bytes += b.length;
            if (bytes > 262144) stop(); else out += b;
        });
        child.stderr.on('data', b => {
            bytes += b.length;
            if (bytes > 262144) stop(); else err += b;
        });
        let result;
        try {
            result = await new Promise((resolve, reject) => {
                child.once('error', reject);
                child.once('close', (code, signal) => resolve({ code, signal }));
            });
        } finally { clearTimeout(timer); }
        const record = { label, pid: child.pid, ...result, expired, out, err };
        invocations.push(record);
        await fs.writeFile(path.join(root, label + '.result.json'), JSON.stringify(record));
        assert.equal(expired, false, err);
        assert.equal(result.signal, null);
        assert.equal(result.code, 0, err);
        return out;
    };
    const docker = async (args, label) => run(binary, [...prefix, ...args], label, 5000),
        cli = async (words, label) => JSON.parse(await run(process.execPath, ['--import', guard, main, ...words, '--home', home], label, 10000));
    try {
        await run(process.execPath, ['--check', guard], 'guard-syntax', 2000);
        // Fresh read-only identity checks do not provision a daemon or pull an image.
        const observeDaemon = async label => {
            const format = '{{.ID}}|{{.ServerVersion}}|{{.OSType}}|{{.Architecture}}|{{.CgroupVersion}}';
            const fields = (await docker(['info', '--format', format], label)).trim().split('|');
            assert.equal(fields.length, 5);
            const [id, version, os, arch, cgroup] = fields;
            assert.match(id, /^[!-~]{1,256}$/);
            assert.ok(version.length);
            assert.deepEqual([os, arch, cgroup], ['linux', 'aarch64', '2']);
            return { id, version, os, arch, cgroup };
        };
        const daemon = await observeDaemon('daemon');
        assert.equal((await docker(['image', 'inspect', image, '--format', '{{.Id}}|{{.Os}}|{{.Architecture}}'], 'image')).trim(), image + '|linux|arm64');
        await cli(['setup', 'inspect'], 'bootstrap');
        const executable = await fs.realpath(process.execPath),
            profile = {
                kind: 'installed-claude-bridge',
                cwd: path.join(root, 'host'),
                agentDir: path.join(root, 'agent'),
                executable: { file: executable, sha256: sha(await fs.readFile(executable)) }
            },
            runtime = { dockerBinary: binary, dockerConfigDirectory: configDirectory, dockerContext: context, image };
        await fs.writeFile(path.join(root, 'agent/claude-bridge.json'), '{"askClaude":{"enabled":false},"provider":{"strictMcpConfig":true,"autoMemoryEnabled":false}}', { mode: 0o600 });
        const setupFile = path.join(root, 'setup.json');
        await fs.writeFile(setupFile, JSON.stringify({ version: 1, runtime, bridge: { profile, nativeAccountDirectory: path.join(root, 'native-account') } }), { mode: 0o600 });
        await cli(['setup', 'save', '--file', setupFile], 'save');
        await cli(['project', 'register', '--id', 'P', '--root', source], 'register');
        const result = await cli(['local', 'check', '--project', 'P', '--command', "test \"$(cat /work/answer.txt)\" = 42 && printf CLI_ROUTE_OK"], 'check');
        assert.equal(result.status, 'succeeded');
        assert.equal(result.stdout, 'CLI_ROUTE_OK');
        assert.equal(result.cleanup, 'removed');
        assert.equal(await fs.readFile(path.join(source, 'answer.txt'), 'utf8'), '42');
        await run(process.execPath, [
            '--import', guard, path.join(repo, 'tests/runtime/startup-route-worker.mjs'), root, home,
            binary, configDirectory, context
        ], 'direct', 20000);
        const direct = JSON.parse(await fs.readFile(path.join(root, 'direct-result.json'), 'utf8'));
        assert.equal(direct.complete, true);
        assert.equal(direct.wrongRouteZeroSpawn, true);
        const journals = [];
        for (const folder of [path.join(home, 'state/runtime'), path.join(root, 'direct-runtime')]) for (const name of await fs.readdir(folder)) {
            if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
            const file = path.join(folder, name), row = JSON.parse(await fs.readFile(file, 'utf8'));
            if (!row.nonce) continue;
            assert.equal(row.state, 'removed');
            assert.equal(row.dockerConfigDirectory, configDirectory);
            journals.push({ file, row });
        }
        assert.equal(journals.length, 2);
        assert.deepEqual(await observeDaemon('daemon-after'), daemon);
        for (const { row } of journals) {
            assert.equal(row.creationBinding.state, 'VERIFIED');
            assert.equal(row.creationBinding.daemonId, daemon.id);
            assert.equal((await docker(['ps', '-aq', '--filter', 'id=' + row.id, '--filter', 'label=gitjig.scope=' + row.nonce], 'absent-' + row.nonce)).trim(), '');
        }
        const observed = (await fs.readFile(path.join(root, 'producer-observations.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
        assert.ok(observed.every(row => row.denied === 0));
        assert.equal(observed.flatMap(row => row.calls).filter(call => call.args[4] === 'create').length, 2);
        assert.equal(await fs.readFile(path.join(root, 'stock/settings.json'), 'utf8'), '{"defaultModel":"NEVER_INHERIT"}');
        receipt = { complete: true, root, home, runtime, daemon, journals, direct, observed, invocations };
    } catch (error) {
        failure = error;
        throw error;
    } finally {
        cleanupDeadline = performance.now() + 15000;
        const retained = [], cleanup = [];
        for (const directory of [path.join(home, 'state/runtime'), path.join(root, 'direct-runtime')]) for (const name of await fs.readdir(directory).catch(() => [])) {
            if (!/^[a-f0-9-]{36}\.json(?:\.next)?$/.test(name)) continue;
            const file = path.join(directory, name);
            try {
                const info = await fs.lstat(file);
                if (!info.isFile() || info.isSymbolicLink() || info.size > 131072) throw Error('Untrusted retained journal');
                const bytes = await fs.readFile(file);
                let value;
                try { value = JSON.parse(bytes); } catch {}
                retained.push({ file, sha256: sha(bytes), bytes: bytes.toString('utf8'), value });
            } catch (error) { retained.push({ file, error: String(error) }); }
        }
        await fs.writeFile(path.join(root, 'retained-journals.json'), JSON.stringify(retained, null, 2));
        if (failure) {
            const cleanupWorker = path.join(root, 'cleanup.mjs');
            const scopeModule = new URL('../../dist/execution/container-scope.js', import.meta.url);
            await fs.writeFile(cleanupWorker, `import fs from 'node:fs/promises';
import { reconcileScope } from ${JSON.stringify(scopeModule.href)};
const [file, binary, config, output] = process.argv.slice(2);
let result;
try {
    result = await reconcileScope(file, binary, config);
} catch (error) {
    result = { state: 'UNKNOWN', error: String(error) };
}
await fs.writeFile(output, JSON.stringify(result));
console.log(JSON.stringify(result));
`, { mode: 0o600 });
            for (const item of retained) {
                if (item.file.endsWith('.next')) {
                    if (!retained.some(other => other.file === item.file.slice(0, -5))) cleanup.push({ file: item.file, state: 'UNKNOWN', reason: 'Only .next remains; never promote uncommitted journal' });
                    continue;
                }
                if (item.value?.state === 'removed') continue;
                if (!item.value || item.value.version !== 1 || item.value.context !== context || item.value.dockerConfigDirectory !== configDirectory || !item.value.nonce || !item.value.workId || !item.value.runId) {
                    cleanup.push({ file: item.file, state: 'UNKNOWN', reason: 'No complete original owned journal; never promote .next' });
                    continue;
                }
                if (performance.now() >= cleanupDeadline) {
                    cleanup.push({ file: item.file, state: 'UNKNOWN', reason: 'Cleanup deadline reached' });
                    continue;
                }
                const label = 'failure-cleanup-' + cleanup.length, output = path.join(root, label + '.json');
                try {
                    const text = await run(process.execPath, ['--import', guard, cleanupWorker, item.file, binary, configDirectory, output], label, 7000, true);
                    cleanup.push({ file: item.file, ...JSON.parse(text) });
                } catch (error) { cleanup.push({ file: item.file, state: 'UNKNOWN', error: String(error) }); }
            }
        }
        await fs.writeFile(
            path.join(root, 'receipt.json'),
            JSON.stringify({ ...(receipt ?? { complete: false, root, home }), failure: failure ? String(failure) : null, retained, cleanup, invocations }, null, 2)
        );
    }
});
