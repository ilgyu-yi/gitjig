// Module relocation and installed-SDK binding only; no installed product/engine qualification.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertCurrentBinding, assertRetainedRows, readInstalledBundle, readInstalledTarget, readPriorOperation, sha } from './normal-installed-session.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { writeFixtureReceipts } from './fixture-receipts.mjs';
import { removeManagedFixture } from './fixture-directory.mjs';
import { createManagedFixture, prepareInstalledPreload, withInstalledManagedFixture } from './managed-installed-fixture.mjs';
import { runProviderCase } from './installed-provider-case.mjs';
import { assertControllerTrace } from './installed-controller-fixture.mjs';
import { installedQualification } from './qualification-sidecar.mjs';
import { installedSourceDigests } from './normal-installed-sources.mjs';
import { copyEffectFixture, copyHostedFixtures, installedFixtureIO, installedFixtureLanes, readIntegrationConsumer } from './normal-installed-fixtures.mjs';

test('every installed consumer reads the reviewed bytes for its complete source roster', async () => {
    const originals = {};
    for (const lane of installedFixtureLanes) {
        const io = installedFixtureIO({ lane, originals });
        for (const file of io.sources)
            await io.read(file);
    }
    assert.deepEqual(originals, installedSourceDigests);
});

test('a stopped bundle cannot replace an earlier receipt or publish a new handoff', async t => {
    const root = await temporaryDirectory('bundle-receipts');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const local = path.join(root, 'stage.json'), handoff = path.join(root, 'selected.json');
    await fs.writeFile(handoff, 'previous bundle');
    const stop = new AbortController();
    const cancelled = { toJSON() { stop.abort(); return { payloadId: 'cancelled' }; } };
    await assert.rejects(writeFixtureReceipts(stop.signal, [[local, { files: 3 }], [handoff, cancelled]]), {
        name: 'AbortError',
    });
    assert.deepEqual(await fs.readdir(root), ['selected.json']);
    assert.equal(await fs.readFile(handoff, 'utf8'), 'previous bundle');

    const record = { payloadId: 'current' };
    await writeFixtureReceipts(t.signal, [[local, { ...record, files: 5 }], [handoff, record]]);
    assert.deepEqual(JSON.parse(await fs.readFile(local, 'utf8')), { ...record, files: 5 });
    assert.deepEqual(JSON.parse(await fs.readFile(handoff, 'utf8')), record);
});

test('managed cleanup opens sealed directories only in the original installation', async () => {
    const parent = await temporaryDirectory('managed-cleanup');
    const root = path.join(parent, 'installed'), saved = path.join(parent, 'saved'), outside = path.join(parent, 'other');
    await fs.mkdir(root);
    const owned = await fs.lstat(root, { bigint: true });
    await fs.rename(root, saved);
    await fs.mkdir(root);
    await assert.rejects(removeManagedFixture(root, owned), /directory changed/);
    await fs.rmdir(root);
    await fs.rename(saved, root);
    const payload = path.join(root, 'payload');
    await fs.mkdir(payload);
    await fs.mkdir(outside, { mode: 0o500 });
    await fs.symlink(outside, path.join(payload, 'link'));
    await fs.writeFile(path.join(payload, 'entry.js'), '', { mode: 0o400 });
    await fs.chmod(payload, 0o500);
    await removeManagedFixture(root, owned);
    await assert.rejects(fs.lstat(root), { code: 'ENOENT' });
    assert.equal((await fs.stat(outside)).mode & 0o777, 0o500);
    await fs.rm(parent, { recursive: true });
});

test('installed scenarios release only their own directories after the enclosing test passes', async t => {
    const shared = await temporaryDirectory('managed-release');
    t.after(() => fs.rm(shared, { recursive: true }));
    for (const outcome of ['failed', 'aborted', 'passed']) {
        const controller = new AbortController(), hooks = [];
        const context = { signal: controller.signal, after: fn => hooks.push(fn), diagnostic() {} };
        const first = await createManagedFixture(context, shared, 'first-');
        const second = await createManagedFixture(context, shared, 'second-');
        first.releaseOnPass();
        second.releaseOnPass();
        assert.ok((await fs.stat(first.root)).isDirectory());
        context.passed = outcome !== 'failed';
        if (outcome === 'aborted') controller.abort();
        for (const hook of hooks) await hook();
        for (const { root } of [first, second]) {
            if (outcome === 'passed' && process.env.GITJIG_RETAIN_INSTALLATION_FIXTURE !== '1')
                await assert.rejects(fs.stat(root), { code: 'ENOENT' });
            else assert.ok((await fs.stat(root)).isDirectory());
        }
    }
});

test('cancelling a managed activation joins the child and retains a failed receipt', async t => {
    const root = await temporaryDirectory('managed-cancel');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    // Shell redirection creates the file before printf writes the PID.
    const install = `#!/bin/sh
set -e
printf "%s" "$$" > "$3/activation.pid"
: > "$3/ready"
exec /bin/sleep 60
`;
    await fs.writeFile(path.join(root, 'install'), install, { mode: 0o700 });
    let join;
    const abort = new AbortController();
    const context = { signal: abort.signal, after(fn) { join = fn; }, diagnostic() {} };
    const inputs = { shared: root, built: { destination: root } };
    const run = withInstalledManagedFixture(context, inputs, () => assert.fail('Cancelled activation admitted work'));
    const refusal = assert.rejects(run, { name: 'AbortError' });
    const end = performance.now() + 10_000;
    try {
        while (!(await fs.readdir(root)).includes('ready')) {
            assert.ok(performance.now() < end, 'The activation did not start');
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    } finally {
        abort.abort();
        await join();
        await refusal;
    }
    const pid = Number(await fs.readFile(path.join(root, 'activation.pid'), 'utf8'));
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    assert.throws(() => process.kill(-pid, 0), { code: 'ESRCH' });
    const world = (await fs.readdir(root)).find(name => name.startsWith('installed-managed-'));
    const receipt = JSON.parse(await fs.readFile(path.join(root, world, 'receipt.json'), 'utf8'));
    assert.equal(receipt.passed, false);
    assert.deepEqual(receipt.cleanup, []);
    assert.equal(receipt.invocations.length, 1);
    assert.equal(receipt.invocations[0].pid, pid);
    assert.equal(receipt.invocations[0].cancelled, true);
    assert.equal(receipt.invocations[0].groupSettled, true);
    await assert.rejects(withInstalledManagedFixture(context, inputs, () => assert.fail()), { name: 'AbortError' });
    assert.equal((await fs.readdir(root)).filter(name => name.startsWith('installed-managed-')).length, 1);
});

test('a cancelled provider check waits for its process and cannot publish a late receipt', async t => {
    const abort = new AbortController();
    let root, join, pid, finished = false;
    const context = { signal: abort.signal, after(fn) { join = fn; }, diagnostic() {} };
    const run = runProviderCase(context, 'late', async fixture => {
        root = fixture.root;
        t.after(() => fs.rm(root, { recursive: true, force: true }));
        const child = fixture.command(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
            started(id) { pid = id; abort.abort(); },
        });
        await assert.rejects(child, { name: 'AbortError' });
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
        await assert.rejects(fixture.command(process.execPath, ['--version']), { name: 'AbortError' });
        finished = true;
        return { complete: true };
    });
    const refusal = assert.rejects(run, { name: 'AbortError' });
    await join();
    assert.equal(finished, true);
    await refusal;
    await assert.rejects(fs.access(path.join(root, 'late-receipt.json')), { code: 'ENOENT' });
});

test('installed traces accept spaces and refuse product or SDK fallback to a sibling tree', async t => {
    const root = await temporaryDirectory('installed-managed-trace');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const payload = path.join(root, 'installed payload');
    const outside = payload + ' backup';
    const product = 'dist/entry.mjs', sdk = 'node_modules/@earendil-works/fixture/index.mjs';
    const driver = path.join(root, 'driver.mjs');
    await fs.writeFile(driver, 'export const fixture = true;');
    for (const directory of [payload, outside]) {
        for (const module of [product, sdk]) {
            const file = path.join(directory, module);
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, 'export const selected = true;');
        }
    }
    const url = (directory, file) => pathToFileURL(path.join(directory, file)).href;
    const load = file => 'import(' + JSON.stringify(file) + ')';
    for (const kind of ['context', 'goal', 'abrupt', 'merge']) {
        const guard = path.join(root, kind + '.mjs');
        const strict = kind === 'goal' || kind === 'context';
        await prepareInstalledPreload(guard, 'managed-trace.mjs', { kind, payload, root, drivers: [driver] });
        const source = [
            "import assert from 'node:assert/strict';",
            'assert.equal((await ' + load(driver) + ').fixture, true);',
        ];
        for (const file of [product, sdk]) {
            source.push('assert.equal((await ' + load(url(payload, file)) + ').selected, true);');
            source.push('await assert.rejects(' + load(url(outside, file)) + ', /refused/);');
        }
        if (strict) {
            const other = path.join(root, 'other.mjs');
            await fs.writeFile(other, 'export {};');
            source.push('await assert.rejects(' + load(other) + ', /refused/);');
        }
        const job = promisify(execFile)(process.execPath, ['--import', guard, '--input-type=module', '-e', source.join('\n')], {
            cwd: root, env: { HOME: root }, timeout: 10_000,
        });
        await job;
        const pid = job.child.pid;
        const file = kind === 'merge' ? 'loaded-modules.json.' + pid : kind + '-loaded-' + pid + '.json';
        const record = JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
        assert.equal(record.pid, pid);
        assert.equal(kind === 'context' ? record.execPath : record.node, process.execPath);
        const expected = [product, sdk].map(file => strict ? path.join(payload, file) : url(payload, file));
        assert.deepEqual(strict ? record.modules : record.loaded, expected.sort());
    }
});

test('the installed provider guard accepts only the selected files and their original hashes', async t => {
    const root = await temporaryDirectory('installed-provider-guard');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const io = installedFixtureIO({ lane: 'provider', root, originals: {}, generated: {}, substitutions: [] });
    const guard = await io.write('guard.mjs', await io.read('tests/installation/installed-provider-guard.mjs'));
    const contents = 'export const selected = true;';
    const allowed = await io.write('versions/selected/valid.mjs', contents);
    const drifted = await io.write('versions/selected/changed.mjs', "throw Error('Modified module was loaded');");
    const outside = await io.write('versions/previous/valid.mjs', "throw Error('Wrong version was loaded');");
    const assets = ['valid.mjs', 'changed.mjs'].map(file => ({ kind: 'file', path: file, sha256: sha(contents) }));
    await io.write('manifests/selected.json', JSON.stringify({ assets }));
    const payload = path.dirname(allowed);
    const trace = path.join(root, 'modules.json');
    await io.write('guard.mjs.json', JSON.stringify({ payload, trace, fixtures: [] }));
    const source = [
        "import assert from 'node:assert/strict';",
        'assert.equal((await import(' + JSON.stringify(allowed) + ')).selected, true);',
        'await assert.rejects(import(' + JSON.stringify(drifted) + '), /INSTALLED_LOADED_HASH_MISMATCH/);',
        'await assert.rejects(import(' + JSON.stringify(outside) + '), /INSTALLED_SOURCE_FALLBACK_REFUSED/);',
    ].join('\n');
    const job = promisify(execFile)(process.execPath, ['--import', guard, '--input-type=module', '-e', source], {
        cwd: root, env: { HOME: root }, timeout: 10000,
    });
    await job;
    const record = JSON.parse(await fs.readFile(trace + '.' + job.child.pid + '.json', 'utf8'));
    assert.deepEqual(record.urls, [pathToFileURL(allowed).href]);
    assert.equal(record.verifiedInstalledFiles, 1);
    assert.equal(record.attempts, 0);
});

test('installed traces require the driver and only its own nested capture workers', () => {
    const payload = '/private/home/payload with spaces';
    const installed = pathToFileURL(payload + path.sep).href;
    const target = { payload, node: '/private/home/bootstrap/node', entry: '/fixture/driver.mjs', exits: 1, engine: true };
    const driver = {
        node: target.node, entry: target.entry,
        sdk: [installed + 'node_modules/@earendil-works/pi-ai/index.js'],
        product: [installed + 'dist/controller/index.js'],
    };
    const entry = path.join(payload, 'dist/controller/capture-worker.js');
    const capture = { node: target.node, entry, sdk: [], product: [pathToFileURL(entry).href] };
    assertControllerTrace([capture, capture, driver], target);
    for (const rows of [
        [capture], [driver], [driver, driver, capture],
        [driver, { ...capture, entry: '/checkout/dist/controller/capture-worker.js' }],
        [driver, { ...capture, node: process.execPath }],
        [driver, { ...capture, product: [...capture.product, 'file:///checkout/dist/controller/index.js'] }],
        [{ ...driver, sdk: [] }, capture],
        [{ ...driver, sdk: ['file:///checkout/node_modules/@earendil-works/pi-ai/index.js'] }, capture],
    ]) assert.throws(() => assertControllerTrace(rows, target), assert.AssertionError);
    assert.throws(() => assertControllerTrace([driver, capture], { ...target, engine: false }), assert.AssertionError);
});

test('installed checks bind each prior receipt to the canonical active home and copied Node', async t => {
    const home = await temporaryDirectory('operation-binding');
    t.after(() => fs.rm(home, { recursive: true, force: true }));
    const payloadId = 'a'.repeat(64);
    const activation = path.join(home, 'activation.json');
    const binding = path.join(home, 'binding.json');
    const prior = path.join(home, 'operation.json');
    const node = path.join(home, 'bootstrap/node');
    await fs.mkdir(path.dirname(node));
    await fs.writeFile(node, 'regular fixture file');
    await fs.writeFile(activation, JSON.stringify({ home, payloadId }));
    await fs.writeFile(binding, JSON.stringify({ payloadId }));

    const target = await readInstalledTarget(activation);
    assert.equal(target.node, node);
    assert.equal(target.payload, path.join(home, 'versions', payloadId));
    await assert.rejects(readInstalledBundle(activation), /name its bundle/);
    const bundleRoot = path.join(home, 'bundle');
    await fs.mkdir(bundleRoot);
    await fs.writeFile(activation, JSON.stringify({ home, payloadId, bundleRoot }));
    const manifest = path.join(bundleRoot, 'bundle.json');
    await fs.writeFile(manifest, JSON.stringify({ payloadId: 'b'.repeat(64) }));
    await assert.rejects(readInstalledBundle(activation), /match the active installation/);
    await fs.writeFile(manifest, JSON.stringify({ payloadId }));
    assert.equal((await readInstalledBundle(activation)).bundleRoot, bundleRoot);
    const bytes = JSON.stringify({ home, payloadId, status: 'retained' }, null, 2) + '\n';
    await fs.writeFile(prior, bytes);
    const result = await readPriorOperation(target, prior);
    assert.deepEqual(result, { file: prior, receipt: JSON.parse(bytes), sha256: sha(bytes) });

    await fs.writeFile(prior, JSON.stringify({ home: home + '-other', payloadId }));
    await assert.rejects(readPriorOperation(target, prior), /same installed home/);
    await fs.writeFile(prior, JSON.stringify({ home, payloadId: 'b'.repeat(64) }));
    await assert.rejects(readPriorOperation(target, prior), /same payload/);
    await fs.unlink(node);
    await fs.symlink(process.execPath, node);
    await assert.rejects(readInstalledTarget(activation), /regular copied Node/);
    await fs.writeFile(binding, JSON.stringify({ payloadId: 'b'.repeat(64) }));
    await assert.rejects(assertCurrentBinding(target), /current binding/);
    await assert.rejects(readInstalledTarget(activation), /current binding/);
    await fs.writeFile(activation, JSON.stringify({ home: path.join(home, 'bootstrap') + '/..', payloadId }));
    await assert.rejects(readInstalledTarget(activation), /Canonical installed home/);
});

test('earlier spending stays attached to its own lineage and allowance across installed operations', () => {
    const before = {
        projects: [{ id: 'p' }], works: [{ id: 'w' }], operations: [{ id: 'op', phase: 'CONFIRMED' }],
        budgets: [
            { lineage: 'a', kind: 'execution', consumed: 7 },
            { lineage: 'a', kind: 'resolution', consumed: 2 },
            { lineage: 'b', kind: 'execution', consumed: 1 },
        ],
    };
    const after = structuredClone(before);
    after.budgets.reverse();
    after.operations.push({ id: 'new', phase: 'CONFIRMED' });
    assertRetainedRows({ before, after });
    after.budgets[0].consumed = 0;
    assert.throws(() => assertRetainedRows({ before, after }), /changed in budgets/);
    after.budgets[0].consumed = 1;
    after.works = [];
    assert.throws(() => assertRetainedRows({ before, after }), /changed in works/);
});

test('relocated module trace refuses a checkout SDK or product before loading it', async t => {
    const root = await temporaryDirectory('installed-trace');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const payload = path.join(root, 'installed payload');
    const installedRoot = pathToFileURL(payload + path.sep).href;
    const originals = {}, generated = {}, substitutions = [];
    const io = installedFixtureIO({ lane: 'agent-integration', root, originals, generated, substitutions });
    await io.write('trace.mjs', await io.read('tests/installation/normal-installed-trace.mjs'));
    const execute = promisify(execFile);
    for (const [file, message] of [
        ['node_modules/@earendil-works/example/test.mjs', 'Checkout SDK fallback refused'],
        ['dist/controller/test.mjs', 'Checkout product fallback refused'],
        ['dist/effects/test.mjs', 'Checkout product fallback refused'],
    ]) {
        const traceFile = path.join(root, 'trace.jsonl');
        const installed = pathToFileURL(await io.write(path.join('installed payload', file), 'export {};')).href;
        const outside = pathToFileURL(await io.write(file, "throw Error('Unexpected module load');")).href;
        const consumer = await io.write('consumer.mjs', `
import { traceInstalledModules } from './trace.mjs';
import assert from 'node:assert/strict';
traceInstalledModules(${JSON.stringify({ installedRoot, traceFile })});
await import(${JSON.stringify(installed)});
await assert.rejects(import(${JSON.stringify(outside)}), { message: ${JSON.stringify(message)} });
`);
        await execute(process.execPath, [consumer], { cwd: root, env: { HOME: root, NODE_OPTIONS: '', NODE_PATH: '' } });
        const row = JSON.parse(await fs.readFile(traceFile, 'utf8'));
        assert.deepEqual([...row.sdk, ...row.product], [installed]);
        await fs.unlink(traceFile);
    }
});

test('qualification sidecars stay outside the checkout and retain their module type', async t => {
    const harness = await temporaryDirectory('qualification-relocation');
    t.after(() => fs.rm(harness, { recursive: true, force: true }));
    const payload = path.join(harness, 'installed payload');
    await fs.mkdir(payload);
    const sidecar = installedQualification(payload);
    t.after(() => fs.rm(sidecar.record.root, { recursive: true, force: true }));
    const checkout = await fs.realpath(fileURLToPath(new URL('../../', import.meta.url)));
    const root = await fs.realpath(sidecar.record.root);
    assert.equal(root, sidecar.record.root);
    assert.ok(path.relative(checkout, root).startsWith('..' + path.sep));
    assert.equal((await fs.stat(root)).mode & 0o777, 0o700);
    assert.equal(JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).type, 'module');
    assert.equal(typeof (await import(sidecar.url('acceptance-synthetic.js'))).assertAcceptanceSynthetic, 'function');
    assert.equal(installedQualification(payload), sidecar);

    const alias = path.join(harness, 'checkout alias');
    await fs.symlink(checkout, alias);
    assert.throws(() => installedQualification(payload, alias), /outside the checkout/);
});

test('installed drivers share a reviewed relocation of the report producer and its verification fixture', async () => {
    const root = await temporaryDirectory('relocated-fixture');
    try {
        for (const lane of ['publication', 'integration', 'agent-integration']) {
            const originals = {}, generated = {}, substitutions = [];
            const io = installedFixtureIO({ lane, root, originals, generated, substitutions });
            await copyEffectFixture(io, 'effect-fixture.mjs', import.meta.resolve('@earendil-works/pi-ai/compat'));
            assert.deepEqual(Object.keys(originals).sort(),
                ['tests/controller/effect-fixture.mjs', 'tests/workflow/current-verification-fixture.mjs']);
            assert.deepEqual(Object.keys(generated).sort(), ['current-verification-fixture.mjs', 'effect-fixture.mjs']);
            assert.deepEqual(substitutions.map(substitution => substitution.count), [1, 1]);
            await assert.rejects(io.read('tests/installation/normal-installed-fixtures.mjs'), /not in the reviewed/);
        }
        await fs.writeFile(path.join(root, 'consumer.mjs'), `import assert from 'node:assert/strict';import {scripted} from './effect-fixture.mjs';let calls=0;const producer=scripted(()=>{calls++;return{text:'Original English result'};});const model={api:'fixture-api',provider:'fixture',id:'fixture'},messages=[{role:'system',content:'Assigned fixture',timestamp:0,toolsAdded:[{name:'conversation_report',description:'Report',parameters:{type:'object',properties:{text:{type:'string'}},required:['text']}}]},{role:'user',content:[{type:'text',text:'Original assignment'}],timestamp:1}];const first=await producer.definition.streamSimple(model,{messages}).result();assert.equal(first.content[0].name,'conversation_report');assert.equal(first.content[0].arguments.text,'Original English result');const final=await producer.definition.streamSimple(model,{messages}).result();assert.equal(final.content[0].text,'Original English result');assert.equal(calls,1);console.log('relocated-report-producer-passed');`);
        const actual = await promisify(execFile)(process.execPath, [path.join(root, 'consumer.mjs')], { cwd: root, env: { PATH: path.dirname(process.execPath), HOME: root, NODE_OPTIONS: '', NODE_PATH: '' }, timeout: 10000, maxBuffer: 65536 });
        assert.equal(actual.stdout.trim(), 'relocated-report-producer-passed');
    }
    finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});

test('both installed integration lanes apply their reviewed hosted-fixture adaptations', async t => {
    const root = await temporaryDirectory('relocated-hosted-fixtures'), payload = path.join(root, 'payload');
    await fs.mkdir(payload);
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const sidecar = installedQualification(payload);
    t.after(() => fs.rm(sidecar.record.root, { recursive: true, force: true }));
    for (const lane of ['integration', 'agent-integration']) {
        const output = path.join(root, lane), originals = {}, generated = {}, substitutions = [];
        const io = installedFixtureIO({ lane, root: output, originals, generated, substitutions });
        if (lane === 'integration') {
            const consumer = await readIntegrationConsumer(io, output);
            assert.ok(!consumer.includes('../runtime/profile.mjs'));
            assert.ok(consumer.includes(JSON.stringify(path.join(output, '.runtime-fixtures'))));
            assert.ok(consumer.includes('native: { fixtureRoot }'));
            assert.equal(substitutions.length, 1);
            assert.equal(substitutions[0].count, 1);
        } else {
            await assert.rejects(readIntegrationConsumer(io, output), /not in the reviewed/);
        }
        await copyHostedFixtures(io, {
            payload, home: path.join(root, 'home'), projectId: 'OWNED', repository: 'reviewed', repositoryId: 99, repositoryNodeId: 'REVIEWED_NODE',
        });
        assert.deepEqual(Object.keys(generated).sort(),
            ['current-verification-fixture.mjs', 'effect-fixture.mjs', 'hosted-core-fixture.mjs', 'hosted-integration-fixture.mjs']);
        const native = await fs.readFile(path.join(output, 'hosted-integration-fixture.mjs'), 'utf8');
        assert.ok(!native.includes('owner/repo'));
        assert.ok(native.includes('owner/reviewed'));
        assert.ok(native.includes('REVIEWED_NODE'));
    }
});
