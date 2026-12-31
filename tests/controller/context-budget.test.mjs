import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { runCaseCommand } from '../../tools/feedback-process.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

// Allow a cold SDK start and three local turns, then leave time to join the worker.
const workerMs = 30_000;

test('actual concurrent Ordinary admissions share one context budget and preserve attribution/ceiling',
    { timeout: workerMs + 10_000 }, async t => {
        const root = await temporaryDirectory('context-budget');
        let passed = false;
        t.after(async () => {
            if (passed) await fs.rm(root, { recursive: true, force: true });
            else t.diagnostic('Retained failed context world: ' + root);
        });
        const home = path.join(root, 'app');
        const user = path.join(root, 'user');
        await fs.mkdir(user, { mode: 0o700 });
        const controller = await openController({ installationHome: home });
        await controller.close();

        const { stdout } = await runCaseCommand(t, process.execPath, [
            '--import', './tests/cli/account-ui-no-network.mjs', 'tests/controller/context-budget-worker.mjs', root
        ], {
            timeoutMs: workerMs, streamLimit: 1024 * 1024,
            env: {
                HOME: user, TMPDIR: path.join(home, 'artifacts'), PATH: path.dirname(process.execPath),
                LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '',
            },
        });
        assert.deepEqual(JSON.parse(stdout), {
            outcome: 'passed', syntheticRequests: 3, socketAttempts: 0,
            registration: 'fixture metadata only', dispatch: 'actual Ordinary/original codec',
        });
        passed = true;
    });
