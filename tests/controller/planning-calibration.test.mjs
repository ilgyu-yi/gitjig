import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createEditToolDefinition } from '@earendil-works/pi-coding-agent';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { runDeclaredCheck, validateCalibrationPaths, writeReceipt } from './planning-calibration-fixture.mjs';

test('calibration rejects outputs inside its original source before writing a file', async t => {
    const root = await temporaryDirectory('calibration-paths');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const source = path.join(root, 'source');
    const nested = path.join(source, 'nested');
    const sibling = path.join(root, 'source-results');
    for (const directory of [source, nested, sibling]) await fs.mkdir(directory, { mode: 0o700 });
    for (const output of [source, nested]) {
        await assert.rejects(validateCalibrationPaths(output, source), /outside the original source/);
    }
    assert.deepEqual(await fs.readdir(nested), []);
    await validateCalibrationPaths(sibling, source);
});

test('calibration executor uses the public native Edit byte contract and a non-login isolated check environment', async t => {
    const root = await temporaryDirectory('source-rich-executor');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const file = path.join(root, 'consumer.txt');
    await fs.writeFile(file, 'Before');
    const tool = createEditToolDefinition(root, { operations: { readFile: p => fs.readFile(p), writeFile: (p, text) => fs.writeFile(p, text), access: p => fs.access(p) } });
    await tool.execute('actual-edit-contract', { path: file, edits: [{ oldText: 'Before', newText: 'After' }] });
    assert.equal(await fs.readFile(file, 'utf8'), 'After');
    const home = path.join(root, 'check-home'), input = path.join(root, 'input');
    await fs.mkdir(home);
    await fs.mkdir(input);
    const forbidden = path.join(root, 'profile-was-executed'), profile = path.join(root, 'host-profile');
    await fs.writeFile(profile, `echo unexpected > ${JSON.stringify(forbidden)}\n`);
    await fs.copyFile(profile, path.join(home, '.bash_profile'));
    const previous = { BASH_ENV: process.env.BASH_ENV, SOURCE_RICH_SECRET_PROBE: process.env.SOURCE_RICH_SECRET_PROBE };
    process.env.BASH_ENV = profile;
    process.env.SOURCE_RICH_SECRET_PROBE = 'controlled-not-a-credential';
    try {
        const code = "console.log(JSON.stringify({secret:process.env.SOURCE_RICH_SECRET_PROBE??null,bashEnv:process.env.BASH_ENV??null,input:process.env.GITJIG_HISTORICAL_INPUT}))",
            result = await runDeclaredCheck(`${JSON.stringify(process.execPath)} -e ${JSON.stringify(code)}`, { timeoutMs: 5000 }, { cwd: root, home, input });
        assert.deepEqual(JSON.parse(result.stdout), { secret: null, bashEnv: null, input });
        const settings = { timeoutMs: 5000, signal: AbortSignal.abort() };
        await assert.rejects(runDeclaredCheck('exit 0', settings, { cwd: root, home, input }), { name: 'AbortError' });
        await assert.rejects(fs.access(forbidden), { code: 'ENOENT' });
    } finally {
        for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
});

test('cancelled calibration cannot publish a result', async t => {
    const root = await temporaryDirectory('cancelled-calibration');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const file = path.join(root, 'calibration-result.json');
    const controller = new AbortController();
    const writing = writeReceipt(file, { status: 'CALIBRATION_ONLY' }, controller.signal);
    controller.abort();
    await assert.rejects(writing, { name: 'AbortError' });
    assert.deepEqual(await fs.readdir(root), []);
});
