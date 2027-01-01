import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runtimeFixtureRoot } from '../runtime/profile.mjs';
import { installedQualification } from './qualification-sidecar.mjs';
import { assertCurrentBinding, installedSession, readInstalledTarget, sha } from './normal-installed-session.mjs';
import { controllerProcessMs } from './bundle-timeouts.mjs';

const traceSource = 'tests/installation/normal-installed-trace.mjs';

// A fork inherits --import from its parent. Check the capture worker separately so
// neither a missing driver nor an unrelated entry can satisfy the expected exit count.
export function assertControllerTrace(modules, { entry, exits, node, payload, engine, requireCapture = engine }) {
    const installed = pathToFileURL(payload + path.sep).href;
    const controller = installed + 'dist/controller/index.js';
    const capture = path.join(payload, 'dist/controller/capture-worker.js');
    let drivers = 0, captures = 0;
    for (const row of modules) {
        assert.equal(row.node, node);
        for (const url of [...row.product, ...row.sdk]) assert.ok(url.startsWith(installed), url);
        if (engine && row.entry === capture) {
            assert.ok(row.product.includes(pathToFileURL(capture).href));
            captures++;
        } else {
            assert.equal(row.entry, entry);
            assert.ok(row.product.includes(controller));
            if (engine) assert.ok(row.sdk.length > 0);
            drivers++;
        }
    }
    assert.equal(drivers, exits);
    if (requireCapture) assert.ok(captures > 0, 'Missing installed capture worker');
}

// Keep the reviewed import graph intact. Only the product, its dependencies and the
// external qualification sidecar are linked into this private worker directory.
export async function prepareControllerWorker(t, lane, activationFile) {
    const target = await readInstalledTarget(activationFile);
    const { home, payload, payloadId, node } = target;
    const session = await installedSession(lane, target);
    const { root, io, adaptations } = session;
    t.diagnostic('Installed ' + lane + ' worker at ' + root);
    for (const source of io.sources) {
        if (source !== traceSource) await io.write(source, await io.read(source));
    }
    const trace = path.join(root, 'modules.jsonl');
    await io.write('trace.mjs', await session.tracePrelude(trace));
    for (const directory of ['dist', 'node_modules']) {
        const original = path.join(payload, directory);
        assert.equal(await fs.realpath(original), original);
        await fs.symlink(original, path.join(root, directory), 'dir');
    }
    const args = ['--import', './tests/normal-hosted/no-external.mjs', '--import', './trace.mjs'];
    let qualification;
    if (['publication-crash', 'contributions', 'derived-reprepare'].includes(lane)) {
        const sidecar = installedQualification(payload);
        await fs.symlink(sidecar.record.root, path.join(root, '.qualification'), 'dir');
        args.push('--import', sidecar.preload);
        qualification = sidecar.record;
    }

    const worker = io.sources.filter(file => file.endsWith('-worker.mjs'));
    assert.equal(worker.length, 1, 'Expected one reviewed worker entry');
    const entry = path.join(root, worker[0]);
    args.push(entry);
    const engine = !['publication-crash', 'contributions'].includes(lane);
    async function verify(exits, requireCapture = engine) {
        await assertCurrentBinding(target);
        const modules = (await fs.readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
        assertControllerTrace(modules, { entry, exits, node, payload, engine, requireCapture });
        return { home, payloadId, root, modules, qualification, inputs: adaptations.originals };
    }
    return { ...session, args, target, verify };
}

export async function runControllerCase(t, lane) {
    // Validate against this checkout before the relocated helper checks its own directory.
    await runtimeFixtureRoot();
    const session = await prepareControllerWorker(t, lane);
    const { root, io, target, args, run, verify } = session;
    const prefix = 'installed-' + lane + '-' + sha(root).slice(0, 12);
    const options = { home: target.home, projectId: prefix, neighborId: prefix + '-B' };
    await io.write('options.json', JSON.stringify(options));
    await run('actual', [...args, lane], controllerProcessMs);
    const evidence = await verify(1);
    const result = JSON.parse(await fs.readFile(path.join(root, 'result.json'), 'utf8'));
    const actual = JSON.parse(await fs.readFile(result.receipt, 'utf8'));
    assert.deepEqual(actual, result.observations ?? result.evidence);
    assert.equal(actual.home, target.home);
    if (lane !== 'derived-reprepare') assert.equal(actual.projectId, options.projectId);
    if (lane === 'protection') assert.equal(actual.neighborId, options.neighborId);
    return { evidence, result, retain: session.retain };
}
