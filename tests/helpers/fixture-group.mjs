import {setTimeout as wait} from 'node:timers/promises';

/** Signal only the fixture's own process group, once. Only ESRCH proves it is gone. */
export async function stopFixtureGroup(group, timeoutMs, {allowAbsent = false} = {}) {
    if (!Number.isSafeInteger(group) || group <= 1) throw Error('Expected an owned fixture process group');
    try { process.kill(-group, 'SIGKILL'); }
    catch (error) {
        if (allowAbsent && error.code === 'ESRCH') return;
        throw error;
    }
    const deadline = performance.now() + timeoutMs;
    for (;;) {
        try { process.kill(-group, 0); }
        catch (error) {
            if (error.code === 'ESRCH') return;
            // macOS can report EPERM on a zero-signal probe while killed children exit.
            if (error.code !== 'EPERM' || performance.now() >= deadline) throw error;
        }
        if (performance.now() >= deadline) throw Error('Fixture process group still present: ' + group);
        await wait(10);
    }
}
