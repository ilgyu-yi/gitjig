/** A test process can exit before its workers or its output pipes close. */
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const defaultStreamLimit = 8 * 1024 * 1024;
const interrupts = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const groupsSupported = process.platform !== 'win32';
const groupPollMs = 50;

// A detached POSIX child leads a new process group. Stop addressing its numeric
// ID permanently as soon as the original group is known to be gone.
function commandGroup(child, unavailable) {
    const pid = child.pid;
    let gone = !Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid;
    return signal => {
        if (gone) return false;
        try {
            if (groupsSupported) return process.kill(-pid, signal);
            if (child.exitCode === null && child.signalCode === null) return child.kill(signal);
        } catch (error) {
            if (error.code !== 'ESRCH') unavailable(error);
        }
        gone = true;
        return false;
    };
}

function collect(stream, stop, streamLimit, combined, observe) {
    const chunks = [];
    let size = 0;
    stream.on('data', chunk => {
        const remaining = Math.min(streamLimit - size, combined.remaining);
        combined.remaining -= chunk.length;
        if (remaining > 0) {
            const retained = chunk.subarray(0, remaining);
            chunks.push(retained);
            observe(retained);
        }
        size += chunk.length;
        if (chunk.length > remaining) stop('output limit');
    });
    stream.on('error', () => stop('output read failure'));
    return () => Buffer.concat(chunks).toString('utf8');
}

// Bound the join even if a process outside our group inherited a pipe. Do not
// signal independent sessions or infer anything about their native resources.
async function stopGroup(signal, first, graceMs) {
    if (!signal(first)) return false;
    const end = performance.now() + graceMs;
    do {
        await wait(Math.min(groupPollMs, Math.max(0, end - performance.now())));
        if (!signal(0)) return true;
    } while (performance.now() < end);
    // The leader may have closed its pipes while another worker survived.
    // Use the same polling interval after escalation as after a graceful stop.
    if (signal('SIGKILL')) await wait(groupPollMs);
    return true;
}

export function runFeedbackCommand(args, options) {
    return runTestCommand(process.execPath, args, options);
}

// The case owns the child until its process group is gone, even on a test timeout.
export function runCaseCommand(t, file, args, options) {
    const pending = runTestCommand(file, args, { ...options, signal: t.signal, graceMs: 2_000 });
    t.after(() => pending.catch(() => {}));
    return pending;
}

// A crash fixture may expect a particular child exit. A stop initiated here
// always fails, even when the observed termination matches that expectation.
export async function runTestCommand(executable, args, {
    cwd, env, timeoutMs, graceMs = 30_000, streamLimit = defaultStreamLimit, combinedLimit = Infinity,
    signal: cancellation, started, onOutput, record, expected = { code: 0, signal: null },
}) {
    cancellation?.throwIfAborted();
    const deadline = Date.now() + timeoutMs;
    const child = spawn(executable, args, {
        cwd, env, detached: groupsSupported, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let failed, stopped, closed, complete, drainTimer;
    const finished = new Promise(resolve => { complete = resolve; });
    function stop(reason, request = 'SIGTERM') {
        if (stopped) return;
        stopped = { reason, request };
        complete();
    }
    const signal = commandGroup(child, error => {
        failed ??= error;
        stop('process group unavailable');
    });
    const combined = { remaining: combinedLimit };
    function observe(chunk) {
        try {
            onOutput?.(chunk);
        } catch (error) {
            onOutput = undefined;
            if (!stopped) failed ??= error;
            stop('output observer failed');
        }
    }
    const stdout = collect(child.stdout, stop, streamLimit, combined, observe);
    const stderr = collect(child.stderr, stop, streamLimit, combined, observe);
    child.once('error', error => { failed = error; stop('command error'); });
    // An independent process may keep a pipe open after the leader exits.
    // Check the original group now, before waiting for either stream to drain.
    const onExit = () => {
        // During shutdown stopGroup owns the probes. An extra probe in the
        // leader's exit callback can fail while the kernel tears down the group.
        if (stopped) return;
        if (signal(0)) stop('process group still running');
        else if (!stopped) drainTimer = setTimeout(() => stop('output still open after exit'), 5000);
    };
    child.once('exit', onExit);
    child.once('close', (code, signal) => {
        closed = { code, signal };
        complete();
    });
    const onInterrupt = name => stop('interrupted by ' + name, name);
    for (const name of interrupts) process.on(name, onInterrupt);
    const timer = setTimeout(() => stop('deadline'), timeoutMs);
    const cancel = () => stop('cancelled');
    cancellation?.addEventListener('abort', cancel, { once: true });
    try {
        try {
            if (child.pid) started?.(child.pid);
        } catch (error) {
            failed = error;
            stop('launch observer failed');
        }
        await finished;
        if (cancellation?.aborted) cancel();
        if (Date.now() >= deadline) stop('deadline');
        let killed = false;
        if (stopped) {
            killed = await stopGroup(signal, stopped.request, graceMs);
            const joinUntil = performance.now() + 5000;
            // Keep waiting for close even if an earlier probe found no survivors.
            while (performance.now() < joinUntil && ((!closed && !drainTimer) || signal(0))) await wait(groupPollMs);
        }
        const output = { stdout: stdout(), stderr: stderr() };
        if (record && child.pid) {
            await record({
                pid: child.pid, ...closed, ...output, reason: stopped?.reason,
                expired: stopped?.reason === 'deadline', overflow: stopped?.reason === 'output limit',
                cancelled: cancellation?.aborted ?? false, groupSettled: !signal(0) && !failed,
            });
            if (cancellation?.aborted) cancel();
        }
        if (failed || stopped || !closed || closed.code !== expected.code || closed.signal !== expected.signal) {
            const error = failed ?? Error(stopped?.reason ?? 'Feedback command failed');
            if (!failed && stopped?.reason === 'cancelled') error.name = 'AbortError';
            throw Object.assign(error, {
                code: failed?.code ?? (closed?.code || null),
                signal: closed?.signal ?? null,
                killed,
                reason: stopped?.reason,
                ...output,
            });
        }
        return output;
    } finally {
        cancellation?.removeEventListener('abort', cancel);
        clearTimeout(timer);
        clearTimeout(drainTimer);
        child.off('exit', onExit);
        for (const name of interrupts) process.off(name, onInterrupt);
        if (!closed) {
            child.stdout.destroy();
            child.stderr.destroy();
            child.unref();
        }
    }
}
