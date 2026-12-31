import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { runIsolatedCase } from '../helpers/isolated-cases.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);

async function fixture(t) {
    const dir = await temporaryDirectory('isolated-cases');
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const helper = new URL('../helpers/isolated-cases.mjs', import.meta.url);
    const report = path.join(dir, 'executions');
    await fs.writeFile(path.join(dir, 'worker.mjs'), `
        import { appendFileSync } from 'node:fs';
        import assert from 'node:assert/strict';
        import test from 'node:test';
        import { isolatedCases } from ${JSON.stringify(helper.href)};
        const { test: scenario, suite } = isolatedCases();
        function record(t) {
            if (process.env.PARENT_PID) assert.equal(process.ppid, Number(process.env.PARENT_PID));
            const row = [t.name, process.pid, process.ppid];
            appendFileSync('executions', JSON.stringify(row) + '\\n');
            if (process.env.MODE === 'skip') t.skip();
            if (process.env.MODE === 'fail') throw Error('Rejected case');
        }
        if (process.env.MODE === 'extra' && process.argv[1] === import.meta.filename) test('unexpected', () => {});
        scenario('one', record);
        scenario('two', record);
        export const run = suite(import.meta.filename, 'PROBE_CASE');
    `);
    await fs.writeFile(path.join(dir, 'suite.mjs'), `
        import { run } from './worker.mjs';
        process.env.PARENT_PID = String(process.pid);
        run();
    `);
    const run = (file = 'suite.mjs', mode = '', selected = 'two') => execute(process.execPath, [
        '--test-reporter=tap', file,
    ], {
        cwd: dir, timeout: 30_000, env: { MODE: mode, PROBE_CASE: selected },
    });
    return {
        run,
        rows: async () => (await fs.readFile(report, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line)),
    };
}

test('each Pi case has a fresh direct child even with an inherited selector', async t => {
    const { run, rows } = await fixture(t);
    await run();
    const results = await rows();
    assert.deepEqual(results.map(row => row[0]), ['one', 'two']);
    assert.notEqual(results[0][1], results[1][1]);
    assert.equal(results[0][2], results[1][2]);
});

test('a direct worker only runs the requested case and refuses unknown selectors', async t => {
    const { run, rows } = await fixture(t);
    await run('worker.mjs');
    assert.deepEqual((await rows()).map(row => row[0]), ['two']);
    await assert.rejects(run('worker.mjs', '', 'unknown'), error => error.stderr.includes('Select one known case'));
    assert.equal((await rows()).length, 1);
});

test('cancelling an isolated case joins its worker and live subprocess', {
    skip: process.platform === 'win32', timeout: 30_000
}, async t => {
    const dir = await temporaryDirectory('isolated-cancel');
    const worker = path.join(dir, 'worker.mjs');
    const ready = path.join(dir, 'ready');
    const subprocess = `
        const fs = require('node:fs');
        const file = ${JSON.stringify(ready)};
        setTimeout(() => process.exit(97), 30_000);
        fs.writeFileSync(file + '.tmp', JSON.stringify([process.ppid, process.pid]));
        fs.renameSync(file + '.tmp', file);
    `;
    await fs.writeFile(worker, `
        import { spawn } from 'node:child_process';
        spawn(process.execPath, ['-e', ${JSON.stringify(subprocess)}], { stdio: 'ignore' });
    `);
    const cancel = new AbortController();
    const owner = { signal: AbortSignal.any([t.signal, cancel.signal]), after: hook => t.after(hook) };
    const pending = runIsolatedCase(owner, worker, 'PROBE_CASE', 'live');
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    let ids;
    try {
        while (!ids) {
            try {
                ids = JSON.parse(await fs.readFile(ready, 'utf8'));
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
                await Promise.race([pending, wait(25, undefined, { signal: t.signal })]);
            }
        }
    } finally {
        cancel.abort();
        await assert.rejects(pending, error => error.cause?.reason === 'cancelled');
    }
    for (const pid of ids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

for (const mode of ['skip', 'extra', 'fail']) {
    test('an isolated worker cannot pass with ' + mode, async t => {
        const { run, rows } = await fixture(t);
        await assert.rejects(run('suite.mjs', mode), error => {
            assert.equal(error.code, 1);
            assert.match(error.stdout, /^# fail 2$/m);
            if (mode === 'fail') assert.match(error.stdout, /Rejected case/);
            return true;
        });
        assert.deepEqual((await rows()).map(row => row[0]), ['one', 'two']);
    });
}
