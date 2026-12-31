import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { runtimeFixtureConfig, runtimeFixtureProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { subject as openSubject } from './hosted-core-fixture.mjs';

export { initial } from './hosted-core-fixture.mjs';

// The shared hosted fixture is also copied into installations. Its Docker binary is fixed.
// Keep the live options object so a test can replace native policy between prepare and send.
export async function subject(options = {}) {
    const profile = runtimeFixtureProfile();
    assert.equal(profile.dockerBinary, '/opt/homebrew/bin/docker');
    runtimeFixtureConfig();
    options.native = { ...options.native, fixtureRoot: await runtimeFixtureRoot() };
    return openSubject(options);
}

// Both policy fixtures interrupt the same owner. Reopen only after that child
// actually died from SIGKILL and its diagnostic pipes closed.
export async function interruptHostedOwner(t, native, request) {
    const { cut } = request;
    assert.ok(cut === 'before-launcher' || cut === 'after-accept');
    const owner = fork(new URL('./hosted-owner-child.mjs', import.meta.url), [], {
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let prepared, failure, exit;
    const errors = [];
    const closed = new Promise(resolve => owner.once('close', (code, signal) => {
        exit = { code, signal };
        resolve();
    }));
    owner.stderr.on('data', bytes => errors.push(bytes.toString()));
    owner.on('error', error => { failure = error; });
    owner.on('message', message => {
        if (message.phase === 'prepared') prepared = message;
        if (message.phase === 'error') failure = Error(message.error);
        if (message.phase === 'returned') failure = Error('Send finished before the selected interruption');
    });

    async function waitFor(description, ready) {
        const signal = AbortSignal.any([t.signal, AbortSignal.timeout(60_000)]);
        for (;;) {
            signal.throwIfAborted();
            if (failure) throw failure;
            const done = await ready(signal);
            signal.throwIfAborted();
            if (failure) throw failure;
            if (done) return;
            if (exit) throw Error('Owner exited before ' + description + ' ' + JSON.stringify(exit) + errors.join(''));
            await delay(10, undefined, { signal });
        }
    }

    try {
        owner.send(request);
        await waitFor('preparation', () => prepared);
        owner.send('go');
        if (cut === 'after-accept') {
            await waitFor('receiver acceptance', async signal => {
                const head = await native.command(['rev-parse', 'refs/heads/main'], undefined, signal);
                return String(head).trim() === prepared.I;
            });
            assert.ok(owner.kill('SIGKILL'), 'Owner already exited');
        }
        await waitFor('owner termination', () => exit);
        assert.deepEqual(exit, { code: null, signal: 'SIGKILL' }, errors.join('') || undefined);
        t.diagnostic(JSON.stringify({ cut, ...exit }));
        return prepared;
    } finally {
        if (owner.exitCode === null && owner.signalCode === null) owner.kill('SIGKILL');
        await closed;
    }
}
