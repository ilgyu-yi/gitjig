import type { HostCommand } from './host-commands.js';

interface CleanupPolicy {
    codes: readonly string[];
    message: string;
}

/**
 * One command host owns its commands and any work they start. The host decides when to stop
 * accepting input and whether to abort. Its cleanup errors remain observable after settlement.
 */
export function commandTasks(cleanup?: CleanupPolicy) {
    const pending = new Set<Promise<unknown>>();
    const failures = new Set<unknown>();

    function track<T>(task: Promise<T>): Promise<T> {
        pending.add(task);
        void task.then(() => pending.delete(task), error => {
            pending.delete(task);
            if (cleanup?.codes.includes(error?.code))
                failures.add(error);
        });
        return task;
    }

    function trackCommands(commands: readonly HostCommand[]): HostCommand[] {
        return commands.map(command => ({
            ...command,
            run: (...args: Parameters<HostCommand['run']>) => track(Promise.resolve(command.run(...args))),
        }));
    }

    async function drain() {
        // A settling command may start another owned task.
        while (pending.size)
            await Promise.allSettled([...pending]);
        if (!cleanup || !failures.size)
            return;
        const errors = [...failures];
        if (errors.length === 1)
            throw errors[0];
        const details = errors.map(error => error && typeof error === 'object' && 'recovery' in error
            ? String(error.recovery)
            : String(error));
        throw new AggregateError(errors, cleanup.message + details.join(' | '));
    }

    return { track, trackCommands, drain };
}
