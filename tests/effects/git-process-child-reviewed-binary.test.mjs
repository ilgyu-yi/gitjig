import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const stdinHash = createHash('sha256').update('').digest('hex');

async function readJson(directory, name) {
    return JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'));
}

async function awaitReady(root, child) {
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline && child.exitCode === null && child.signalCode === null) {
        try {
            const lifecycle = await readJson(root, 'lifecycle.json');
            assert.equal(lifecycle.phase, 'HELPER_READY');
            return lifecycle;
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            await pause(15);
        }
    }
    assert.fail('Owned supervisor did not enter its pre-Git credential-envelope gate');
}

async function join(completed) {
    let timer;
    try {
        return await Promise.race([completed, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Supervisor did not settle after the local envelope')), 2500);
        })]);
    } finally { clearTimeout(timer); }
}

for (const mode of ['same-inode-change', 'removed', 'symlink', 'malformed-expected', 'unchanged']) {
    test('real Git supervisor preserves reviewed binary identity at fork · ' + mode, {timeout: 9500}, async t => {
        const root = await temporaryDirectory('reviewed-git-binary'), binary = path.join(root, 'owned-git-wrapper');
        const trace = path.join(root, 'git-started'), descriptor = path.join(root, 'descriptor.json');
        const entry = await fs.realpath(process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js');
        const supervisor = path.resolve(path.dirname(entry), '../effects/git-process-child.js');
        const commandId = 'reviewed-binary-' + mode;
        let child, completed, passed = false;
        t.after(async () => {
            if (child?.exitCode === null && child?.signalCode === null) child.kill('SIGKILL');
            await completed?.catch(() => {});
            if (passed && process.env.GITJIG_RETAIN_UI_FIXTURE !== '1') await fs.rm(root, {recursive: true, force: true});
            else t.diagnostic('Retained reviewed Git supervisor ' + root);
        });
        await fs.writeFile(binary, '#!/bin/sh\nprintf "started\\n" >> ' + shellQuote(trace) + '\nprintf "owned wrapper\\n"\n', {mode: 0o700});
        const stat = await fs.lstat(binary);
        const expectedBinary = {device: String(stat.dev), inode: String(stat.ino), ownerUid: stat.uid, mode: stat.mode,
            nlink: stat.nlink, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs};
        if (mode === 'malformed-expected') delete expectedBinary.mtimeMs;
        await fs.writeFile(path.join(root, 'stdin.bin'), '', {mode: 0o600});
        await fs.writeFile(descriptor, JSON.stringify({
            version: 1, parentPid: process.pid, commandId, directory: root, binary, expectedBinary,
            authProfile: 'fd4-config-env-v1', argv: [], cwd: root, env: {PATH: '/usr/bin:/bin', HOME: root, LANG: 'C'},
            timeoutMs: 6000, maxStdout: 1024, excerptBytes: 1024, inputBytes: 0, inputSha256: stdinHash,
        }), {mode: 0o600});
        child = spawn(process.execPath, [supervisor, descriptor], {
            env: {PATH: '/usr/bin:/bin', HOME: root, LANG: 'C'}, stdio: ['ignore', 'ignore', 'pipe', 'ipc', 'pipe'],
        });
        let diagnostic = '';
        child.stderr.on('data', bytes => { if (diagnostic.length < 8192) diagnostic += bytes; });
        child.stdio[4].on('error', () => {}); // Closure and the exact receipt report pipe/worker failures.
        completed = new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('close', (code, signal) => resolve({code, signal}));
        });
        void completed.catch(() => {});
        const ready = await awaitReady(root, child);
        assert.equal(ready.pid, child.pid);
        assert.equal(ready.commandId, commandId);
        assert.equal(ready.gitPid, null);
        await assert.rejects(fs.access(trace), {code: 'ENOENT'});

        if (mode === 'same-inode-change') {
            await fs.appendFile(binary, '# Same inode, different executable bytes\n');
            const current = await fs.lstat(binary);
            assert.equal(current.ino, stat.ino);
            assert.notEqual(current.size, stat.size);
        } else if (mode === 'removed') {
            await fs.unlink(binary);
        } else if (mode === 'symlink') {
            const moved = binary + '-moved';
            await fs.rename(binary, moved);
            await fs.symlink(moved, binary);
        }
        const token = Buffer.from('synthetic-local-gate');
        const envelope = Buffer.alloc(4 + token.length);
        envelope.writeUInt32BE(token.length);
        token.copy(envelope, 4);
        child.stdio[4].end(envelope);
        const positive = mode === 'unchanged';
        assert.deepEqual(await join(completed), {code: positive ? 0 : 2, signal: null}, diagnostic);
        const result = await readJson(root, 'result.json'), terminal = await readJson(root, 'terminal.json');
        assert.equal(result.identity.pid, child.pid);
        assert.equal(result.identity.commandId, commandId);
        assert.equal(terminal.pid, child.pid);
        assert.equal(terminal.commandId, commandId);
        assert.deepEqual([result.gitStarted, result.cleanup, result.settled, result.timedOut], [positive, 'confirmed', true, false]);
        assert.deepEqual([terminal.gitStarted, terminal.cleanup, terminal.gitPid], [positive, 'confirmed', result.gitPid]);
        assert.ok(!result.stderr.includes(token.toString()), 'Local envelope data never appears in the result');
        if (positive) {
            assert.equal(result.exitCode, 0);
            assert.equal(result.aborted, false);
            assert.equal(await fs.readFile(trace, 'utf8'), 'started\n');
            assert.equal(result.stdout, 'owned wrapper\n');
            assert.ok(Number.isSafeInteger(result.gitPid) && result.gitPid > 0);
            assert.throws(() => process.kill(-result.gitPid, 0), {code: 'ESRCH'});
        } else {
            assert.equal(result.exitCode, null);
            assert.equal(result.gitPid, null);
            assert.equal(result.aborted, true);
            assert.equal(result.stdoutBytes, 0);
            assert.equal(result.stdoutSha256, stdinHash);
            assert.equal(await fs.readFile(path.join(root, 'stdout.bin'), 'utf8'), '');
            assert.equal(await fs.readFile(path.join(root, 'stderr.bin'), 'utf8'), result.stderr);
            assert.match(result.stderr, mode === 'removed' ? /ENOENT/u : /Reviewed Git executable metadata|Original initialized binary metadata/u);
            for (const absent of [trace, path.join(root, 'git-start.json')]) await assert.rejects(fs.access(absent), {code: 'ENOENT'});
        }
        passed = true;
    });
}
