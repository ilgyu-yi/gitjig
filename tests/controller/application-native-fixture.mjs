import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { openController } from '../../dist/controller/index.js';
import { scopeJournalsRemoved } from '../runtime/fixture-cleanup.mjs';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';

const execute = promisify(execFile);
const timeout = 50_000;
const defaultScope = 'actual original codecs/local engine with synthetic model decisions; native files retained for binding';

/** Check each produced scope against its original journal, independently of the worker exit. */
async function checkScopes(root, state, expectedCount) {
    assert.equal(await scopeJournalsRemoved(state), true, 'Owned scope journals must establish removal');
    const produced = JSON.parse(await fs.readFile(path.join(root, 'produced-scopes.json'), 'utf8'));
    assert.ok(produced.length > 0, 'Expected original engine-produced run records');
    if (expectedCount !== undefined) assert.equal(produced.length, expectedCount);
    const journals = [];
    for (const name of await fs.readdir(state)) {
        if (name.endsWith('.json')) journals.push(JSON.parse(await fs.readFile(path.join(state, name), 'utf8')));
    }
    assert.equal(journals.length, produced.length);
    for (const run of produced) {
        const matching = journals.filter(row =>
            row.runId === run.runId && row.workId === run.workId && row.id === run.containerId);
        assert.equal(matching.length, 1);
        assert.equal(matching[0].state, 'removed');
        assert.equal(run.cleanup, 'removed');
    }
    await fs.writeFile(path.join(root, 'cleanup-correlation.json'), JSON.stringify({ produced, journals }));
}

async function observeJournals(state) {
    const entries = [];
    try {
        for (const name of await fs.readdir(state)) {
            if (!name.endsWith('.json') && !name.endsWith('.json.next')) continue;
            const file = path.join(state, name), info = await fs.lstat(file);
            const regular = info.isFile() && !info.isSymbolicLink();
            const entry = { name, regular };
            if (regular && info.size <= 65_536) entry.raw = await fs.readFile(file, 'utf8');
            entries.push(entry);
        }
    } catch (error) {
        entries.push({ unavailable: String(error) });
    }
    return entries;
}

export async function runNativeApplication(t, worker, expected, scope = defaultScope) {
    const runtime = configuredRuntimeProfile();
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'app-'));
    const home = path.join(root, 'app'), user = path.join(root, 'user'), state = path.join(home, 'state/runtime');
    const env = {
        HOME: user, TMPDIR: path.join(home, 'artifacts'), PATH: path.dirname(process.execPath),
        LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '',
        DOCKER_CONFIG: runtime.dockerConfigDirectory, GITJIG_DOCKER_CONFIG_DIRECTORY: runtime.dockerConfigDirectory,
        GITJIG_DOCKER_BINARY: runtime.dockerBinary, GITJIG_DOCKER_CONTEXT: runtime.dockerContext, GITJIG_RUNTIME_IMAGE: runtime.image,
    };
    try {
        await fs.mkdir(user, { mode: 0o700 });
        const controller = await openController({ installationHome: home });
        await controller.close();
        await fs.writeFile(path.join(root, 'selection.json'), JSON.stringify({ worker, env, timeout, requests: expected.requests }));
        const { stdout, stderr } = await execute(process.execPath,
            ['--import', './tests/cli/account-ui-no-network.mjs', worker, root], { env, timeout, maxBuffer: 2 * 1024 * 1024 });
        await fs.writeFile(path.join(root, 'execution.json'), JSON.stringify({ exit: 0, stdout, stderr }));
        const result = JSON.parse(stdout);
        assert.deepEqual(result, expected);
        await checkScopes(root, state, expected.scopes);
        t.diagnostic(JSON.stringify({ root, result, scope }));
    } catch (error) {
        t.diagnostic('Retained actual native qualification world ' + root);
        await fs.writeFile(path.join(root, 'failure-runtime-disposition.json'), JSON.stringify({
            disposition: 'UNKNOWN until exact owned journals and processes are reconciled; worker exit is not cleanup proof',
            observedJournals: await observeJournals(state),
        }));
        await fs.writeFile(path.join(root, 'execution-failure.json'), JSON.stringify({
            code: error.code, stdout: error.stdout, stderr: error.stderr,
        }));
        throw error;
    }
}
