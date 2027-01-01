/** Installed one-command native Git supervisor. No daemon or project resource. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { maximumGitOutputBytes, maximumNativeGitCommandTimeoutMs } from '../app/operational-limits.js';
import { assertNativeGitBinaryMetadata } from './native-initialized.js';
import { assertReceiverBranch, assertSourceReferences, sourceConfigFacts } from './source-policy.js';
import type { NativeGitFileMetadata } from './types.js';
import { sha256 } from '../shared/digest.js';
import { sameJson } from '../shared/values.js';
interface Descriptor {
    version: 1;
    authProfile?: 'fd4-config-env-v1';
    sourcePolicyOutput?: { targetPath: string };
    sourceDiagnostics?: true;
    sourceCreation?: { destinationRef: string; integrationCommit: string };
    localForward?: { kind: 'forward'; destinationRef: string; integrationCommit: string };
    parentPid: number;
    commandId: string;
    directory: string;
    binary: string;
    expectedBinary?: NativeGitFileMetadata;
    argv: string[];
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
    maxStdout: number;
    excerptBytes: number;
    inputBytes: number;
    inputSha256: string;
}
let disconnected = !process.connected, cancelled = false, stopping = false;
let authStream: fs.ReadStream | undefined;
let secretLiterals: string[] = [];
const sanitize = (bytes: Buffer): Buffer => {
    let value = bytes.toString('utf8');
    for (const literal of secretLiterals)
        value = value.split(literal).join('[REDACTED]');
    return Buffer.from(value);
};
let stopChild: () => void = () => {};
process.on('disconnect', () => { disconnected = true; stopChild(); });
process.on('message', value => {
    if (value && typeof value === 'object' && 'type' in value && value.type === 'cancel') {
        cancelled = true;
        stopChild();
    }
});
// A terminal or direct signal is a cancellation: stop Git and write the owned
// receipt instead of dying without one (cleanup would otherwise stay UNKNOWN).
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, () => { cancelled = true; stopChild(); });
const descriptorPath = process.argv[2];
let admitted: Descriptor | undefined, admittedIdentity: Record<string, unknown> | undefined, actualGitStarted = false;
let deadline: NodeJS.Timeout | undefined;
function ownedFile(file: string, max: number): Buffer {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > max)
            throw new Error('Unowned supervisor input');
        const bytes = Buffer.alloc(stat.size + 1);
        let count = 0;
        while (count < bytes.length) {
            const n = fs.readSync(fd, bytes, count, bytes.length - count, count);
            if (!n)
                break;
            count += n;
        }
        if (count !== stat.size)
            throw new Error('Supervisor input changed');
        return bytes.subarray(0, count);
    }
    finally {
        fs.closeSync(fd);
    }
}
function atomic(directory: string, name: string, value: unknown) {
    const temp = path.join(directory, name + '.tmp'), fd = fs.openSync(temp, 'wx', 0o600);
    try {
        fs.writeFileSync(fd, JSON.stringify(value));
        fs.fsyncSync(fd);
    }
    finally {
        fs.closeSync(fd);
    }
    fs.renameSync(temp, path.join(directory, name));
    const parent = fs.openSync(directory, 'r');
    try {
        fs.fsyncSync(parent);
    }
    finally {
        fs.closeSync(parent);
    }
}
function writeBytes(file: string, bytes: Buffer) {
    const fd = fs.openSync(file, 'wx', 0o600);
    try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
    }
    finally {
        fs.closeSync(fd);
    }
}
try {
    if (!descriptorPath || !path.isAbsolute(descriptorPath))
        throw new Error('Missing installed supervisor descriptor');
    const descriptorBytes = ownedFile(descriptorPath, 1024 * 1024);
    const d = JSON.parse(descriptorBytes.toString('utf8')) as Descriptor;
    const dir = fs.lstatSync(d.directory);
    const parentGone = () => disconnected || !process.connected ||
        Number(execFileSync('/bin/ps', ['-p', String(process.pid), '-o', 'ppid='],
            { env: { PATH: '/usr/bin:/bin', LANG: 'C' }, encoding: 'utf8', timeout: 1000 }).trim()) !== d.parentPid;
    if (d.version !== 1 || !/^[-a-z0-9]+$/.test(d.commandId) || !dir.isDirectory() || dir.isSymbolicLink() || dir.uid !== process.getuid?.() ||
        (dir.mode & 0o077) || fs.realpathSync(d.directory) !== d.directory || descriptorPath !== path.join(d.directory, 'descriptor.json'))
        throw new Error('Invalid owned command descriptor');
    if (!path.isAbsolute(d.binary) || (d.expectedBinary === undefined
        ? fs.realpathSync(d.binary) !== d.binary
        : path.resolve(d.binary) !== d.binary || d.binary.includes('\0')) || !Array.isArray(d.argv) ||
        d.argv.some(v => typeof v !== 'string' || v.includes('\0')) || !Number.isSafeInteger(d.timeoutMs) || d.timeoutMs < 1 ||
        d.timeoutMs > maximumNativeGitCommandTimeoutMs || !Number.isSafeInteger(d.maxStdout) || d.maxStdout < 1 || d.maxStdout > 512 * 1024 * 1024 + 1 ||
        !Number.isSafeInteger(d.excerptBytes) || d.excerptBytes < 1 || d.excerptBytes > maximumGitOutputBytes)
        throw new Error('Unsupported supervisor command bounds');
    if (d.sourcePolicyOutput && (d.authProfile || !path.isAbsolute(d.sourcePolicyOutput.targetPath) ||
        !sameJson(d.argv.slice(-6), ['config', '--null', '--show-origin', '--show-scope', '--list', '--includes'])))
        throw Error('Unsupported source policy output profile');
    const identity = {
        commandId: d.commandId, pid: process.pid, uid: process.getuid?.(),
        startIdentity: execFileSync('/bin/ps', ['-p', String(process.pid), '-o', 'lstart=', '-o', 'command='],
            { env: { PATH: '/usr/bin:/bin', LANG: 'C' }, encoding: 'utf8', timeout: 1000 }).trim(),
        ...(d.expectedBinary === undefined ? {} : { descriptorSha256: sha256(descriptorBytes) })
    };
    atomic(d.directory, 'lifecycle.json', { ...identity, phase: 'HELPER_READY', gitPid: null });
    admitted = d;
    admittedIdentity = identity;
    let auth: Buffer | undefined;
    if (d.authProfile !== undefined) {
        if (d.authProfile !== 'fd4-config-env-v1')
            throw Error('Unsupported auth profile');
        auth = await new Promise<Buffer>((resolve, reject) => {
            const chunks: Buffer[] = [];
            let length = 0, done = false;
            // The local credential pipe does not need the full network transfer time.
            const timer = setTimeout(() => finish(Error('Credential envelope deadline')), Math.min(d.timeoutMs, 120_000));
            const finish = (error?: Error) => {
                if (done)
                    return;
                done = true;
                clearTimeout(timer);
                authStream?.destroy();
                if (error) {
                    reject(error);
                    return;
                }
                const frame = Buffer.concat(chunks);
                if (frame.length < 5 || frame.readUInt32BE(0) !== frame.length - 4 || frame.length > 8196) {
                    reject(Error('Credential envelope incomplete'));
                    return;
                }
                resolve(Buffer.from(frame.subarray(4)));
                frame.fill(0);
            };
            authStream = fs.createReadStream('', { fd: 4, autoClose: true });
            const stop = () => finish(Error('Credential owner disconnected/cancelled'));
            stopChild = stop;
            authStream.on('data', (chunk: Buffer | string) => {
                const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                length += bytes.length;
                if (length > 8196) {
                    finish(Error('Credential envelope over limit'));
                    return;
                }
                chunks.push(bytes);
            });
            authStream.once('end', () => finish());
            authStream.once('error', () => finish(Error('Credential pipe unavailable')));
            if (parentGone() || cancelled)
                stop();
        });
        const token = auth.toString('utf8');
        if (!token || /[\x00-\x20\x7f]/.test(token))
            throw Error('Credential envelope invalid');
        const encoded = Buffer.from('x-access-token:' + token).toString('base64');
        secretLiterals = [token, encoded, 'Basic ' + encoded, 'Authorization: Basic ' + encoded];
        // The launcher environment and durable descriptor never contain this value.
        d.env = { ...d.env, GITJIG_HTTP_AUTH: 'Authorization: Basic ' + encoded };
        auth.fill(0);
    }
    let gitPid: number | null = null, gitStarted = false, done = false, aborted = false, timedOut = false, truncated = false, settled = false;
    let cleanupObservation: { reason: 'group-absent' | 'probe-unavailable' | 'group-present'; lastErrorCode: 'EPERM' | 'EACCES' | 'EINVAL' | 'OTHER' | null; elapsedMs: number } | undefined;
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    let stdoutBytes = 0, stderrBytes = 0;
    const stdoutHash = createHash('sha256');
    let forceTimer: NodeJS.Timeout | undefined, unknownTimer: NodeJS.Timeout | undefined;
    let child: ReturnType<typeof spawn> | undefined;
    const finish = (exitCode: number | null, cleanup: 'confirmed' | 'unknown') => {
        if (done)
            return;
        done = true;
        clearTimeout(deadline);
        if (forceTimer)
            clearTimeout(forceTimer);
        if (unknownTimer)
            clearTimeout(unknownTimer);
        if (cleanup === 'unknown') {
            // Descendants can retain these pipes after the leader exits. An
            // unavailable group must not keep the supervisor alive indefinitely.
            child?.stdin?.destroy();
            child?.stdout?.destroy();
            child?.stderr?.destroy();
        }
        const rawOut = Buffer.concat(stdout), rawErrors = Buffer.concat(stderr);
        const bytes = d.sourcePolicyOutput
            ? Buffer.from(JSON.stringify(sourceConfigFacts(rawOut, d.sourcePolicyOutput.targetPath)))
            : d.authProfile ? sanitize(rawOut) : rawOut;
        const errors = d.sourceDiagnostics || d.sourcePolicyOutput
            ? Buffer.from(JSON.stringify({ kind: 'source-policy-diagnostic/v1', bytes: rawErrors.length, sha256: sha256(rawErrors) }))
            : d.authProfile ? sanitize(rawErrors) : rawErrors;
        writeBytes(path.join(d.directory, 'stdout.bin'), bytes);
        writeBytes(path.join(d.directory, 'stderr.bin'), errors);
        atomic(d.directory, 'result.json',
            {
                identity, gitPid, gitStarted, cleanup, exitCode, stdout: bytes.subarray(0, d.excerptBytes).toString('utf8'),
                stderr: errors.toString('utf8'), stdoutBytes: d.authProfile || d.sourcePolicyOutput ? bytes.length : stdoutBytes,
                stdoutSha256: d.authProfile || d.sourcePolicyOutput
                    ? sha256(bytes)
                    : stdoutHash.digest('hex'),
                sanitizedAuthDiagnostics: !!d.authProfile, sanitizedPolicyDiagnostics: !!d.sourcePolicyOutput,
                stdoutExcerpted: bytes.length > d.excerptBytes, truncated, timedOut, aborted, settled,
                ...cleanupObservation ? { cleanupObservation } : {}
            });
        atomic(d.directory, 'terminal.json', { ...identity, gitPid, gitStarted, cleanup });
        if (process.connected)
            process.disconnect();
        process.exitCode = cleanup === 'confirmed' ? 0 : 2;
    };
    const kill = (force: boolean) => {
        try {
            if (gitPid && process.platform !== 'win32')
                process.kill(-gitPid, force ? 'SIGKILL' : 'SIGTERM');
            else
                child?.kill(force ? 'SIGKILL' : 'SIGTERM');
        }
        catch { /* close/owned result determines cleanup */ }
    };
    stopChild = () => {
        if (done)
            return;
        aborted = cancelled || disconnected;
        if (!gitStarted) {
            stopping = true;
            return;
        }
        kill(false);
        if (!forceTimer)
            forceTimer = setTimeout(() => kill(true), 500);
        if (!unknownTimer)
            unknownTimer = setTimeout(() => finish(null, 'unknown'), 2000);
    };
    deadline = setTimeout(() => { timedOut = true; stopChild(); }, d.timeoutMs);
    if (parentGone() || cancelled || stopping) {
        aborted = true;
        settled = true;
        finish(null, 'confirmed');
    }
    else {
        const input = ownedFile(path.join(d.directory, 'stdin.bin'), d.maxStdout > d.inputBytes ? d.maxStdout : d.inputBytes);
        if (input.length !== d.inputBytes || sha256(input) !== d.inputSha256)
            throw new Error('Command stdin changed');
        // Parent lifeline is IPC fd3; Git receives ONLY these three explicit
        // streams and cannot retain the lifeline through a native descendant.
        if (parentGone() || cancelled || stopping) {
            aborted = true;
            settled = true;
            finish(null, 'confirmed');
        }
        else {
            if (d.sourceCreation !== undefined || d.localForward !== undefined) {
                try {
                    const { destinationRef, integrationCommit } = d.sourceCreation ?? d.localForward!, root = d.argv.at(-2);
                    if (d.authProfile || (d.sourceCreation !== undefined) !== !!d.sourceDiagnostics ||
                        (d.sourceCreation !== undefined) === (d.localForward !== undefined) || !root || !path.isAbsolute(root) || d.argv.at(-3) !== '--' ||
                        d.argv.at(-1) !== integrationCommit + ':' + destinationRef || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(integrationCommit))
                        throw Error('Invalid local branch operands');
                    const format = integrationCommit.length === 64 ? 'sha256' : 'sha1';
                    if (d.sourceCreation)
                        assertSourceReferences(path.join(root, '.git'), destinationRef, format, true);
                    else
                        assertReceiverBranch(root, destinationRef, format);
                } catch {
                    throw Error('Literal local branch or worktree reservation unavailable before Git start');
                }
            }
            if (d.expectedBinary !== undefined)
                assertNativeGitBinaryMetadata(d.binary, d.expectedBinary);
            child = spawn(d.binary, d.argv, { cwd: d.cwd, env: d.env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
            gitPid = child.pid ?? null;
            gitStarted = gitPid !== null;
            actualGitStarted = gitStarted;
            atomic(d.directory, 'git-start.json', { ...identity, gitPid, gitStarted });
            child.stdout!.on('data', (chunk: Buffer) => {
                stdoutBytes += chunk.length;
                stdoutHash.update(chunk);
                if (stdoutBytes <= d.maxStdout)
                    stdout.push(chunk);
                else {
                    truncated = true;
                    stopChild();
                }
            });
            child.stderr!.on('data', (chunk: Buffer) => {
                stderrBytes += chunk.length;
                if (stderrBytes <= d.excerptBytes)
                    stderr.push(chunk);
                else {
                    truncated = true;
                    stopChild();
                }
            });
            child.once('error', error => { stderr.push(Buffer.from(String(error))); });
            // Leader exit and closed stdio do not establish group cleanup: a
            // helper may close its pipes and continue after Git has exited.
            child.once('exit', () => stopChild());
            child.once('close', async (code) => {
                settled = true;
                const started = performance.now(), until = started + 1500;
                let lastErrorCode: NonNullable<typeof cleanupObservation>['lastErrorCode'] = null;
                while (!done && gitPid && process.platform !== 'win32') {
                    let unavailable = false;
                    try {
                        process.kill(-gitPid, 0);
                    }
                    catch (error) {
                        const observed = (error as NodeJS.ErrnoException).code;
                        if (observed === 'ESRCH') {
                            cleanupObservation = { reason: 'group-absent', lastErrorCode, elapsedMs: performance.now() - started };
                            finish(code, 'confirmed');
                            return;
                        }
                        unavailable = true;
                        lastErrorCode = observed === 'EPERM' || observed === 'EACCES' || observed === 'EINVAL' ? observed : 'OTHER';
                    }
                    cleanupObservation = { reason: unavailable ? 'probe-unavailable' : 'group-present', lastErrorCode, elapsedMs: performance.now() - started };
                    if (performance.now() >= until) {
                        finish(code, 'unknown');
                        return;
                    }
                    await new Promise(resolve => setTimeout(resolve, 20));
                }
                finish(code, 'confirmed');
            });
            child.stdin!.on('error', () => {});
            child.stdin!.end(input);
            if (parentGone() || cancelled)
                stopChild();
        }
    }
}
catch (error) {
    // The caller joins this helper. A failed preflight has no Git process
    // to supervise and must not retain the entire command allowance.
    if (!actualGitStarted)
        clearTimeout(deadline);
    if (admitted && admittedIdentity && !actualGitStarted) {
        try {
            const empty = Buffer.alloc(0), diagnostic = sanitize(Buffer.from(String(error))).toString('utf8');
            writeBytes(path.join(admitted.directory, 'stdout.bin'), empty);
            writeBytes(path.join(admitted.directory, 'stderr.bin'), Buffer.from(diagnostic));
            atomic(admitted.directory, 'result.json',
                {
                    identity: admittedIdentity, gitPid: null, gitStarted: false, cleanup: 'confirmed', exitCode: null, stdout: '', stderr: diagnostic,
                    stdoutBytes: 0, stdoutSha256: sha256(empty), stdoutExcerpted: false, truncated: false, timedOut: false, aborted: true,
                    settled: true
                });
            atomic(admitted.directory, 'terminal.json', { ...admittedIdentity, gitPid: null, gitStarted: false, cleanup: 'confirmed' });
        }
        catch { /* Missing exact receipt remains UNKNOWN, never inferred clean. */ }
    }
    process.stderr.write('Owned Git supervisor unavailable: ' + sanitize(Buffer.from(String(error))).toString('utf8') + '\n');
    process.exitCode = 2;
    if (process.connected)
        process.disconnect();
}
