import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { installedFixtureIO, installedFixtureRoot } from './normal-installed-fixtures.mjs';

const execute = promisify(execFile);
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export async function assertCurrentBinding({ home, payloadId }) {
    const binding = JSON.parse(await fs.readFile(path.join(home, 'binding.json'), 'utf8'));
    assert.equal(binding.payloadId, payloadId, 'Installation receipt must match the current binding');
}

/** Use the copied Node and the payload selected by this installation throughout the sequence. */
export async function readInstalledTarget(file = process.env.GITJIG_INSTALL_RECEIPT) {
    assert.ok(file, 'Set GITJIG_INSTALL_RECEIPT to the activation receipt');
    const receiptPath = await fs.realpath(file);
    const { home, payloadId, bundleRoot } = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
    assert.ok(path.isAbsolute(home) && await fs.realpath(home) === home, 'Canonical installed home required');
    assert.match(payloadId, /^[a-f0-9]{64}$/);
    await assertCurrentBinding({ home, payloadId });
    const node = path.join(home, 'bootstrap/node');
    const stat = await fs.lstat(node);
    assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Expected a regular copied Node binary');
    return { home, payloadId, bundleRoot, receiptPath, node, payload: path.join(home, 'versions', payloadId) };
}

export async function readInstalledBundle(file) {
    const target = await readInstalledTarget(file);
    const { bundleRoot, payloadId } = target;
    assert.ok(bundleRoot && path.isAbsolute(bundleRoot), 'Activation must name its bundle');
    const manifest = JSON.parse(await fs.readFile(path.join(bundleRoot, 'bundle.json'), 'utf8'));
    assert.equal(manifest.payloadId, payloadId, 'Bundle must match the active installation');
    return target;
}

/** The caller verifies the phase-specific outcome. Hash the exact bytes it inspects. */
export async function readPriorOperation(target, input) {
    assert.ok(input, 'Expected a previous operation receipt');
    const file = await fs.realpath(input);
    const bytes = await fs.readFile(file);
    const receipt = JSON.parse(bytes);
    assert.equal(receipt.home, target.home, 'Prior operation must use the same installed home');
    assert.equal(receipt.payloadId, target.payloadId, 'Prior operation must use the same payload');
    return { file, receipt, sha256: sha(bytes) };
}

export function assertRetainedRows({ before, after }) {
    for (const key of ['works', 'operations', 'budgets', 'projects']) {
        assert.ok(Array.isArray(before[key]) && Array.isArray(after[key]));
        for (const old of before[key]) {
            const retained = after[key].find(row => key === 'budgets'
                ? row.lineage === old.lineage && row.kind === old.kind
                : row.id === old.id);
            assert.deepEqual(retained, old, 'Earlier installed state changed in ' + key);
        }
    }
}

export async function installedSession(lane, target) {
    const { home, node, payloadId, payload } = target;
    const root = await installedFixtureRoot();
    const adaptations = { originals: {}, generated: {}, substitutions: [] };
    const io = installedFixtureIO({ lane, root, ...adaptations });
    const url = relative => pathToFileURL(path.join(payload, relative)).href;
    const env = { ...process.env, TMPDIR: path.join(home, 'artifacts'), NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '' };
    delete env.NODE_TEST_CONTEXT;
    delete env.TEST_OWNED_NORMAL_ORIGIN;
    if (lane === 'publication') {
        delete env.GITJIG_UI_MODULE_GUARD;
        env.GITJIG_TEST_CLI_ENTRY = path.join(payload, 'dist/cli/main.js');
    } else {
        delete env.TEST_NORMAL_REST_ORIGIN;
        delete env.TEST_NORMAL_HTTPS_PROFILE;
    }

    async function run(label, args, timeout = 15000) {
        const log = path.join(root, label + '.log');
        const maxBuffer = (lane === 'publication' ? 3 : 6) * 2 ** 20;
        try {
            const result = await execute(node, args, { cwd: root, env, timeout, maxBuffer });
            await fs.writeFile(log, result.stdout + result.stderr);
            return result;
        } catch (error) {
            await fs.writeFile(log, String(error.stdout ?? '') + String(error.stderr ?? '') + '\n' + String(error.message));
            throw error;
        }
    }

    async function recordRuntime(evidence, files) {
        const label = lane === 'publication' ? 'bound-asset-resolve' : 'bootstrap-resolve';
        const resolved = await run(label, [path.join(home, 'bootstrap/bootstrap.js'), '--resolve']);
        assert.equal(resolved.stdout.trim(), payloadId);
        evidence.installedModules = Object.fromEntries(await Promise.all(files.map(async file =>
            [file, sha(await fs.readFile(path.join(payload, file)))])));
        evidence.nodeSha256 = sha(await fs.readFile(node));
    }

    async function readLedger(stage, label, { workIds, projectId } = {}) {
        const file = path.join(home, 'state/controller.sqlite');
        const output = path.join(root, stage + '.json');
        const options = { file, output, lane, stage, workIds, projectId };
        if (stage === 'before')
            await io.write('ledger.mjs', await io.read('tests/installation/normal-installed-ledger.mjs'));
        const script = await io.write(stage + '.mjs',
            "import { snapshot } from './ledger.mjs';\nsnapshot(" + JSON.stringify(options) + ");\n");
        await run(label, [script]);
        return JSON.parse(await fs.readFile(output, 'utf8'));
    }

    async function tracePrelude(traceFile, cli) {
        const installedRoot = pathToFileURL(payload + path.sep).href;
        await io.write('module-trace.mjs', await io.read('tests/installation/normal-installed-trace.mjs'));
        return "\nimport { traceInstalledModules } from './module-trace.mjs';\n" +
            'traceInstalledModules(' + JSON.stringify({ installedRoot, traceFile, cli }) + ');\n';
    }

    async function retain(evidence, destination) {
        const bytes = JSON.stringify(evidence, null, 2);
        await fs.writeFile(path.join(root, 'receipt.json'), bytes);
        await fs.writeFile(path.join(root, 'adaptations.json'), JSON.stringify(adaptations, null, 2));
        if (destination) await fs.writeFile(destination, bytes);
    }

    return { root, io, url, env, adaptations, run, recordRuntime, readLedger, tracePrelude, retain };
}
