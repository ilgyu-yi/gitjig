import test from 'node:test';
import path from 'node:path';
import { localEvidenceRuntimeJourney } from './local-evidence-runtime-journey.mjs';

test('local evidence binds staged source, detects hidden and ignored changes and retains spending on the same work',
    { timeout: 90_000 }, async t => {
        await localEvidenceRuntimeJourney(t, {
            entry: [process.execPath, '--import', path.resolve('tests/cli/no-sdk-loader.mjs'), path.resolve('dist/cli/main.js')],
        });
    });
