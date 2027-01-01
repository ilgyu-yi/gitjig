import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const cases = {
    'protection': async () => (await import('../controller/protection-case.mjs')).exerciseProtection,
    'derived-reprepare': async () => (await import('../controller/dirty-reprepare-case.mjs')).exerciseDirtyReprepare,
    'local-integration': async () => (await import('../controller/local-integration-case.mjs')).exerciseLocalIntegration,
};
const lane = process.argv[2];
assert.ok(Object.hasOwn(cases, lane));
const exercise = await cases[lane]();

test(lane, { timeout: 180_000 }, async t => {
    const options = JSON.parse(await fs.readFile('options.json', 'utf8'));
    const result = await exercise(t, options);
    await fs.writeFile('result.json', JSON.stringify(result), { flag: 'wx' });
});
