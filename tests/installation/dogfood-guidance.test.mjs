import test from 'node:test';
import path from 'node:path';
import { offlineSourceInstallation } from './offline-source-fixture.mjs';
import { managementCaseMs } from '../cli/management-cli.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';

test('fresh offline installation exposes supported prepared and cancelled CLI guidance', { timeout: sourceTimeoutMs.standard }, async t => {
    const f = await offlineSourceInstallation(t, 'dogfood-guidance', { retain: true });
    await f.run(process.execPath, ['--test', path.resolve('tests/cli/change-next-action.test.mjs')], 'installed-next-action', {
        environment: { ...f.env, GITJIG_TEST_CLI_ENTRY: f.command },
        timeout: managementCaseMs.nextAction + 20_000,
    });
    await f.assertCurrent();
    f.pass();
});
