import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { localIntegration } from './local-integration-fixture.mjs';
import { exerciseLocalIntegration } from './local-integration-case.mjs';

test('fixture setup leaves a caller-selected Git index alone', async t => {
    const caller = await temporaryDirectory('git-caller');
    t.after(() => fs.rm(caller, { recursive: true, force: true }));
    const index = path.join(caller, 'index');
    const previous = process.env.GIT_INDEX_FILE;
    process.env.GIT_INDEX_FILE = index;
    try {
        await localIntegration(t);
    } finally {
        if (previous === undefined) delete process.env.GIT_INDEX_FILE;
        else process.env.GIT_INDEX_FILE = previous;
    }
    await assert.rejects(fs.lstat(index), { code: 'ENOENT' });
});

test('local integration rechecks the projected candidate and enforces agent provenance and grant limits', {
    timeout: 180_000,
}, exerciseLocalIntegration);
