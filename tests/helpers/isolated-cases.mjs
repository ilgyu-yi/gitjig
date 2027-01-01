import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';
import { runCaseCommand } from '../../tools/feedback-process.mjs';

// The longest engine case allows two minutes inside its own test. Include a
// minute for loading Pi and closing the home. A group still has its own limit.
const workerTimeoutMs = 180_000;

// Most workers select by test name. Some expose a shorter scenario key.
export async function runIsolatedCase(t, file, selector, name, selection = name) {
    const env = { ...process.env, [selector]: selection };
    delete env.NODE_TEST_CONTEXT;
    // The test owns the worker and its subprocesses until the group has stopped.
    const { stdout } = await runCaseCommand(t, process.execPath, ['--test-reporter=tap', file], {
        env, timeoutMs: workerTimeoutMs, streamLimit: 4 * 1024 * 1024,
    }).catch(error => {
        throw new Error([error.message, error.stdout, error.stderr].filter(Boolean).join('\n'), { cause: error });
    });
    const lines = stdout.split(/\r?\n/u);
    const counts = lines.filter(line => /^# (tests|pass|fail|cancelled|skipped|todo) /u.test(line));
    assert.deepEqual(counts, ['# tests 1', '# pass 1', '# fail 0', '# cancelled 0', '# skipped 0', '# todo 0'], stdout);
    assert.ok(lines.includes('ok 1 - ' + name), stdout);
    return stdout;
}

// Pi selects one helper home per process. Importing a worker only collects
// its cases, so sharing a fixture cannot run tests from a second family.
export function isolatedCases() {
    const cases = new Map();

    function test(name, ...args) {
        assert.ok(!cases.has(name), 'Duplicate case ' + name);
        cases.set(name, args);
    }

    function suite(file, selector) {
        assert.ok(cases.size, 'Empty worker ' + file);
        if (process.argv[1] === file) {
            const selected = process.env[selector];
            assert.ok(cases.has(selected), 'Select one known case with ' + selector);
            nodeTest(selected, ...cases.get(selected));
        }
        return function run({ diagnostics = false } = {}) {
            for (const name of cases.keys()) {
                nodeTest(name, async t => {
                    const output = await runIsolatedCase(t, file, selector, name);
                    if (diagnostics) t.diagnostic(output);
                });
            }
        };
    }

    return { test, suite };
}
