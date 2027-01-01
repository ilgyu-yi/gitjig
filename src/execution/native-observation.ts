import { spawn } from 'node:child_process';
import { defaultServiceRequestTimeoutMs, maximumGitOutputBytes } from '../app/operational-limits.js';
import { ControllerError } from '../controller/types.js';
/** Finite owner-requested native read, not an agent sandbox. Own the process group and pipes. */
interface NativeObservationOptions {
    cwd: string;
    env: NodeJS.ProcessEnv;
    signal: AbortSignal;
    kind: 'Git' | 'Docker discovery' | 'Claude setup';
    allowedExitCodes?: readonly number[];
    rejectStderrContaining?: string;
}
class ObservationCancelled extends Error {
    override name = 'AbortError';
}
/** Native output can contain private data. Expose only the observed stop
 * condition and the configured limit, never command arguments or output. */
export class NativeObservationFailure extends Error {
    constructor(readonly failure: 'exit' | 'group' | 'timeout' | 'output' | 'diagnostic', message: string) { super(message); }
}
function cancellation(kind: NativeObservationOptions['kind'], signal: AbortSignal): Error {
    const reason = signal.reason;
    return reason instanceof Error && !(reason instanceof DOMException && reason.name === 'AbortError' && reason.message === 'This operation was aborted')
        ? reason
        :
        new ObservationCancelled(kind + ' observation cancelled', { cause: reason });
}
export function isObservationCancellation(error: unknown, signal?: AbortSignal): boolean {
    return !!signal?.aborted && (error === signal.reason || error instanceof ObservationCancelled && error.cause === signal.reason);
}
export async function readNativeObservation(file: string, args: string[], options: NativeObservationOptions): Promise<Buffer> {
    return (await readNativeObservationResult(file, args, options)).stdout;
}
export function readNativeObservationResult(file: string, args: string[], options: NativeObservationOptions): Promise<{ stdout: Buffer; exitCode: number }> {
    const name = options.kind, cleanupCode = name === 'Git'
        ? 'LOCAL_GIT_CLEANUP_UNKNOWN'
        : name === 'Claude setup' ? 'CLAUDE_SETUP_CLEANUP_UNKNOWN' : 'RUNTIME_DISCOVERY_CLEANUP_UNKNOWN';
    if (process.platform === 'win32')
        return Promise.reject(Error('Native Windows process-group ownership unavailable'));
    if (options.signal.aborted)
        return Promise.reject(options.signal.reason ?? Error(name + ' observation cancelled'));
    return new Promise((resolve, reject) => {
        const child = spawn(file, args, { cwd: options.cwd, env: options.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let closed = false, finished = false, reason: Error | undefined, bytes = 0, exitCode = -1, diagnostic = false;
        const marker = options.rejectStderrContaining && Buffer.from(options.rejectStderrContaining);
        let tail = Buffer.alloc(0);
        const accepted = (code: number | null) => code !== null && (options.allowedExitCodes ?? [0]).includes(code);
        const output: Buffer[] = [];
        let cleanup: ReturnType<typeof setTimeout> | undefined, poll: ReturnType<typeof setInterval> | undefined;
        const gone = () => {
            if (!child.pid)
                return true;
            try {
                process.kill(-child.pid, 0);
                return false;
            }
            catch (error) {
                return (error as NodeJS.ErrnoException).code === 'ESRCH';
            }
        };
        const kill = () => {
            if (child.pid)
                try {
                    process.kill(-child.pid, 'SIGKILL');
                }
                catch { /* Settlement requires independent confirmation that the group is gone. */ }
        };
        const finish = () => {
            if (finished || !closed || !gone())
                return;
            finished = true;
            clearTimeout(deadline);
            clearTimeout(cleanup);
            clearInterval(poll);
            options.signal.removeEventListener('abort', cancel);
            if (reason)
                reject(reason);
            else if (diagnostic)
                reject(new NativeObservationFailure('diagnostic', name + ' reported a diagnostic'));
            else
                resolve({ stdout: Buffer.concat(output), exitCode });
        };
        const stop = (failure: Error) => {
            if (finished)
                return;
            reason ??= failure;
            kill();
            if (!cleanup) {
                poll = setInterval(finish, 20);
                cleanup = setTimeout(() => {
                    if (finished)
                        return;
                    kill();
                    if (closed && gone()) {
                        finish();
                        return;
                    }
                    finished = true;
                    clearTimeout(deadline);
                    clearInterval(poll);
                    options.signal.removeEventListener('abort', cancel);
                    child.stdout.destroy();
                    child.stderr.destroy();
                    child.unref();
                    reject(new ControllerError(cleanupCode, 'Native ' + name + ' observation cleanup could not be confirmed',
                        'Inspect only the recorded native process group ' + (child.pid ?? 'not-started') + ' on this host before retrying. No complete observation, rollback or successful cleanup is claimed.'));
                }, 2000);
            }
            finish();
        };
        // A plain abort carries the generic AbortError ("This operation was aborted"); report it as a
        // cancellation of this observation. A caller's own Error reason is returned unchanged.
        const cancel = () => stop(cancellation(name, options.signal));
        const timeoutMs = name === 'Git' ? 5000 : defaultServiceRequestTimeoutMs;
        const deadline = setTimeout(() => stop(new NativeObservationFailure('timeout',
            name + ' observation exceeded its ' + timeoutMs / 1000 + '-second deadline')), timeoutMs);
        const outputLimit = name === 'Git' ? maximumGitOutputBytes : 1024 * 1024;
        const collect = (chunk: Buffer, stdout: boolean) => {
            bytes += chunk.length;
            if (bytes > outputLimit) {
                stop(new NativeObservationFailure('output', name + ' observation exceeded ' + outputLimit / (1024 * 1024) + ' MiB'));
                return;
            }
            if (stdout)
                output.push(chunk);
            else if (marker && !diagnostic) {
                // A diagnostic can span reads. Retain only the overlap needed
                // to recognize the marker. Never return private stderr.
                const block = tail.length ? Buffer.concat([tail, chunk]) : chunk;
                diagnostic = block.includes(marker);
                tail = Buffer.from(block.subarray(Math.max(0, block.length - marker.length + 1)));
            }
        };
        child.stdout.on('data', chunk => collect(chunk, true));
        child.stderr.on('data', chunk => collect(chunk, false));
        child.on('error', error => stop(error));
        const failed = () => new NativeObservationFailure('exit', 'Native ' + name + ' observation failed');
        const unsettled = () => new NativeObservationFailure('group', 'Native ' + name + ' observation left an unsettled process group');
        child.on('exit', (code, signal) => {
            if (!accepted(code) || signal)
                stop(failed());
            else if (!gone())
                stop(unsettled());
        });
        child.on('close', (code, signal) => {
            closed = true;
            exitCode = code ?? -1;
            if (!accepted(code) || signal)
                reason ??= failed();
            if (!gone())
                stop(unsettled());
            finish();
        });
        options.signal.addEventListener('abort', cancel, { once: true });
        if (options.signal.aborted)
            cancel();
    });
}
