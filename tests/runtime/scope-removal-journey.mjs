import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runTestCommand } from '../../tools/feedback-process.mjs';

// Crash, refusal, recovery and exact cleanup each need a full worker interval.
const workerMs = 45_000;
export const scopeRemovalCaseMs = 4 * workerMs + 60_000;

export function scopeRemovalJourney(t, options) {
    const pending = exercise(t.signal, options);
    t.after(() => pending.catch(() => {}));
    return pending;
}

// Public controller APIs. Cut the process just before the removed journal write.
async function exercise(signal, { root, payload, node, runtime, environment = process.env }) {
    signal.throwIfAborted();
    const worker = path.join(root, 'scope-removal-worker.mjs');
    await fs.copyFile(fileURLToPath(new URL('./scope-removal-worker.mjs', import.meta.url)), worker);
    const env = {
        ...environment,
        GITJIG_REMOVAL_RUNTIME: JSON.stringify(runtime),
        NODE_OPTIONS: '',
        NODE_PATH: '',
        PI_PACKAGE_DIR: ''
    };
    const invocations = [];
    const run = async mode => {
        const started = performance.now();
        let pid;
        await runTestCommand(node, [worker, payload, root, mode], {
            cwd: root, env, timeoutMs: workerMs, graceMs: 2_000, combinedLimit: 2 ** 20,
            signal: mode === 'cleanup' ? undefined : signal,
            expected: mode === 'crash' ? { code: null, signal: 'SIGKILL' } : undefined,
            async record(status) {
                pid = status.pid;
                invocations.push({ mode, milliseconds: performance.now() - started, ...status });
                await fs.writeFile(path.join(root, 'invocations.json'), JSON.stringify(invocations, null, 2), { mode: 0o600 });
            },
        });
        const modules = (await fs.readFile(path.join(root, mode + '-modules.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
        assert.ok(modules.length > 0);
        assert.ok(modules.every(row => row.pid === pid));
        assert.ok(modules.some(row => row.url.endsWith('/dist/execution/container-scope.js')));
    };
    let failure;
    try {
        await run('crash');
        const crash = JSON.parse(await fs.readFile(path.join(root, 'crash.json'), 'utf8'));
        const original = await fs.readFile(path.join(root, 'original-journal.json'));
        assert.deepEqual(await fs.readFile(crash.journal), original, 'SIGKILL preceded removed record');
        // Adverse retained evidence: a different original daemon must hold, even on a healthy current route.
        const wrong = { ...crash.saved, creationBinding: { ...crash.saved.creationBinding, daemonId: 'different-original-daemon' } };
        await fs.writeFile(crash.journal, JSON.stringify(wrong), { mode: 0o600 });
        await run('hold');
        await fs.writeFile(crash.journal, original, { mode: 0o600 });
        await run('recover');
        signal.throwIfAborted();
        return { root, payload, invocations };
    } catch (error) {
        failure = error;
        throw error;
    }
    finally {
        // Includes a replacement scope if recovery itself failed; no broad engine cleanup.
        try { await run('cleanup'); }
        catch (error) {
            throw failure ? new AggregateError([failure, error], 'Journey and exact cleanup failed') : error;
        }
        if (!failure) signal.throwIfAborted();
    }
}
