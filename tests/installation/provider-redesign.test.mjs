// Original installed consumers with local wire responses and a substitute native process.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { nativeOwnerHistory } from '../pi/native-owner-history.mjs';
import { bundleCaseMs, bundleTimeoutMs } from './bundle-timeouts.mjs';
import { runProviderCase } from './installed-provider-case.mjs';
import { installedFixtureIO } from './normal-installed-fixtures.mjs';
import { assertCurrentBinding, readInstalledBundle, sha } from './normal-installed-session.mjs';

const json = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const target = await readInstalledBundle();
const { bundleRoot, payload, node, payloadId } = target;
const base = await json(path.join(bundleRoot, 'bundle.json'));
assert.equal(base.payloadId, payloadId);
assert.equal(sha(await fs.readFile(node)), base.platform.sha256);

function providerFiles(root) {
    const adaptations = [];
    const io = installedFixtureIO({ lane: 'provider', root, originals: {}, generated: {}, substitutions: [] });

    async function copy(source, name, change = text => text) {
        const original = await io.read(source);
        const adapted = change(original);
        const file = await io.write(name, adapted);
        adaptations.push({
            source, target: file, originalSha256: sha(original), adaptedSha256: sha(adapted),
            changed: original !== adapted, original, adapted,
        });
        return file;
    }

    async function guardFor(name, installed, fixtures) {
        const trace = path.join(root, name + '-trace.json');
        const guard = await copy('tests/installation/installed-provider-guard.mjs', name + '-guard.mjs');
        const config = JSON.stringify({ payload: installed, fixtures, trace });
        await fs.writeFile(guard + '.json', config, { mode: 0o600, flag: 'wx' });
        return { guard, trace, sha256: sha(await fs.readFile(guard)), configSha256: sha(config) };
    }
    return { adaptations, copy, guardFor };
}

async function traces({ guard, trace, sha256, configSha256 }, expectedNode) {
    const config = await fs.readFile(guard + '.json');
    assert.equal(sha(config), configSha256);
    assert.equal(sha(await fs.readFile(guard)), sha256);
    const { payload: expected } = JSON.parse(config);
    const records = [];
    for (const name of await fs.readdir(path.dirname(trace))) {
        if (!name.startsWith(path.basename(trace) + '.')) continue;
        const row = await json(path.join(path.dirname(trace), name));
        assert.equal(row.node, expectedNode);
        assert.equal(row.payload, expected);
        records.push(row);
    }
    assert.ok(records.length);
    return {
        records,
        attempts: records.reduce((n, row) => n + row.attempts, 0),
        verifiedInstalledFiles: records.reduce((n, row) => n + row.verifiedInstalledFiles, 0),
        urls: [...new Set(records.flatMap(row => row.urls))],
    };
}

function bindImports(text) {
    return text.replace(/(['"])\.\.\/\.\.\/dist\/([^'"]+)\1/gu,
        (_, quote, relative) => JSON.stringify(pathToFileURL(path.join(payload, 'dist', relative)).href));
}

const networkProbe = [
    "import net from 'node:net'; import http from 'node:http'; import dns from 'node:dns';",
    "try { await fetch('http://127.0.0.1:1'); } catch {}",
    "try { new net.Socket().connect(1, '127.0.0.1'); } catch {}",
    "try { http.get('http://127.0.0.1:1'); } catch {}",
    "try { dns.lookup('localhost', () => {}); } catch {}",
].join('\n');

async function direct({ root, command }) {
    await fs.symlink(path.join(payload, 'node_modules'), path.join(root, 'node_modules'), 'dir');
    const { copy, guardFor, adaptations } = providerFiles(root);
    const profiles = await copy('tests/pi/builtin-provider-profiles.test.mjs', 'tests/pi/profiles.test.mjs', bindImports);
    const ordinary = await copy('tests/controller/builtin-provider-ordinary.test.mjs', 'tests/controller/ordinary.test.mjs', bindImports);
    const wire = await copy('tests/pi/provider-wire-fixture.mjs', 'tests/pi/provider-wire-fixture.mjs');

    const control = await guardFor('tripwire', payload, []);
    await assert.rejects(command(node, ['--import', control.guard, '--input-type=module', '-e', networkProbe]), {
        code: 1, reason: undefined, signal: null, killed: false,
    });
    assert.equal((await traces(control, node)).attempts, 4);

    const guard = await guardFor('direct', payload, [profiles, ordinary, wire]);
    const actual = await command(node, ['--import', guard.guard, '--test', '--test-concurrency=1', profiles, ordinary]);
    await fs.writeFile(path.join(root, 'direct.log'), actual.stdout + actual.stderr);
    const trace = await traces(guard, node);
    assert.equal(trace.attempts, 0);
    assert.ok(trace.verifiedInstalledFiles > 0);
    assert.ok(trace.urls.some(url => url.endsWith('/dist/pi/native-provider.js')));
    assert.ok(trace.urls.some(url => url.endsWith('/dist/controller/ordinary.js')));
    await assertCurrentBinding(target);
    return { payloadId, root, guard, trace, adaptations };
}

const nativeRelative = 'node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude';
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

async function prepareVariant({ root, command, signal }, mode, copy) {
    const { copyAssetTree, inventoryTree, assetIdentity } =
        await import(pathToFileURL(path.join(payload, 'dist/installation/tree.js')).href);
    const variant = path.join(root, 'variant-' + mode), copied = path.join(variant, 'payload');
    await fs.mkdir(variant, { mode: 0o700 });
    await copyAssetTree(path.join(bundleRoot, 'payload'), copied);
    signal.throwIfAborted();
    await copyAssetTree(path.join(bundleRoot, 'bootstrap'), path.join(variant, 'bootstrap'));
    const installer = path.join(variant, 'install');
    await fs.copyFile(path.join(bundleRoot, 'install'), installer);
    await fs.chmod(installer, 0o500);
    const protocol = await copy('tests/pi/owned-runtime-auxiliary-protocol.mjs', 'protocol-' + mode + '.mjs');
    const wrapper = '#!/bin/sh\nexec ' + quote(node) + ' ' + quote(protocol) + ' ' + quote(mode) + ' "$@"\n';
    const native = path.join(copied, nativeRelative);
    await fs.chmod(native, 0o700);
    await fs.writeFile(native, wrapper);
    await fs.chmod(native, 0o500);

    const assets = await inventoryTree(copied);
    const manifest = { ...base, assets, payloadId: assetIdentity(assets) };
    const originals = new Map(base.assets.map(asset => [asset.path, asset]));
    const changed = assets.filter(asset => JSON.stringify(asset) !== JSON.stringify(originals.get(asset.path)))
        .map(asset => asset.path);
    assert.deepEqual(changed, [nativeRelative]);
    assert.equal(assets.length, base.assets.length);
    await fs.writeFile(path.join(variant, 'bundle.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o400 });

    const home = path.join(root, 'installed-' + mode);
    const activation = await command(installer, ['activate', '--bundle', variant, '--home', home], {
        timeout: bundleTimeoutMs.activation, env: { PATH: '/usr/bin:/bin', HOME: root },
    });
    assert.equal(JSON.parse(activation.stdout).payloadId, manifest.payloadId);
    const installed = path.join(home, 'versions', manifest.payloadId);
    const runtime = path.join(home, 'bootstrap/node');
    assert.equal(sha(await fs.readFile(runtime)), base.platform.sha256);
    return { home, installed, runtime, variantPayloadId: manifest.payloadId, changed, digest: sha(wrapper) };
}

// On host exit the native guardian owns group termination. Give it the five-second
// stop window and a second for exit. A missing receipt still fails the case.
async function nativeReceipts(world, installed, hostPid, digest) {
    const { readRecord, absent } = await import(pathToFileURL(path.join(installed, 'dist/pi/native-owner-records.js')).href);
    const owners = path.join(world, 'state/runtime/native-owners/v1');
    const journals = [];
    const deadline = performance.now() + 6000;
    for (const { dir, nonce } of await nativeOwnerHistory(owners)) {
        const admission = readRecord(dir, 'admission.json');
        assert.equal(admission.nonce, nonce);
        assert.equal(admission.hostPid, hostPid);
        assert.equal(admission.executableSha256, digest);
        assert.equal(admission.purpose, 'summary');
        const birth = readRecord(dir, 'birth.json', admission);
        assert.ok(birth.nativePid > 1 && admission.guardianPid > 1);
        const joined = () => absent(birth.nativePid, true) && absent(admission.guardianPid);
        while (!joined() && performance.now() < deadline) await wait(20);
        assert.ok(joined(), 'Native provider scope still present');
        const settlement = readRecord(dir, 'settlement.json', admission);
        const physical = readRecord(dir, 'recovery.json', admission);
        for (const item of [settlement, physical]) {
            assert.equal(item.nativePid, birth.nativePid);
            assert.equal(item.pgid, birth.pgid);
        }
        assert.equal(physical.outcome, 'active-owner-scope-joined');
        assert.equal(settlement.cleanup, 'confirmed');
        journals.push({ admission, birth, settlement, physical });
    }
    return journals;
}

async function auxiliary(context, mode) {
    const { root, command } = context;
    const { copy, guardFor, adaptations } = providerFiles(root);
    const variant = await prepareVariant(context, mode, copy);
    const { home, installed, runtime, variantPayloadId, changed, digest } = variant;
    const world = path.join(root, 'world-' + mode);
    await fs.mkdir(world, { mode: 0o700 });
    const driver = mode === 'healthy' ? 'claude-auxiliary-owned-child' : 'owned-runtime-auxiliary-eof-child';
    const child = await copy('tests/pi/' + driver + '.mjs', 'tests/pi/' + mode + '-child.mjs');
    const noExternal = await copy('tests/normal-hosted/no-external.mjs', 'tests/normal-hosted/no-external.mjs');
    const guard = await guardFor(mode, installed, [child, noExternal]);
    let hostPid, journals;
    try {
        const actual = await command(runtime, ['--import', guard.guard, child, installed, world], {
            started: pid => { hostPid = pid; },
        });
        await fs.writeFile(path.join(root, mode + '.log'), actual.stdout + actual.stderr);
    } finally {
        if (hostPid) journals = await nativeReceipts(world, installed, hostPid, digest);
    }

    const result = await json(path.join(world, 'receipt.json'));
    assert.equal(result.complete, true);
    assert.equal(result.cleanup, 'joined');
    const trace = await traces(guard, runtime);
    assert.equal(trace.attempts, 0);
    for (const suffix of [
        '/dist/pi/owned-runtime.js', '/dist/pi/claude-runtime.js',
        '/@anthropic-ai/claude-agent-sdk/sdk.mjs', '/@gitjig/pi-claude-bridge-host/dist/index.js',
    ]) assert.ok(trace.urls.some(url => url.endsWith(suffix)), suffix);
    assert.equal(journals.length, mode === 'healthy' ? result.actualNativeChildren : 1);
    if (mode === 'eof') {
        assert.equal(journals[0].settlement.exitCode, 0);
        assert.equal(journals[0].settlement.signal, null);
        assert.equal(result.historyCompactionsAfter, result.historyCompactionsBefore);
    }
    const original = base.assets.find(asset => asset.path === nativeRelative);
    assert.equal(sha(await fs.readFile(path.join(payload, nativeRelative))), original.sha256);
    await assertCurrentBinding({ home, payloadId: variantPayloadId });
    await assertCurrentBinding(target);
    return {
        scope: 'Only the native executable was replaced. No live Claude service was used.',
        basePayloadId: base.payloadId, variantPayloadId, changed, home, guard, trace, result, journals, adaptations,
    };
}

test('exact installed builtin profiles, official codecs and public ordinary/history consumers',
    { timeout: bundleCaseMs({ actions: 2 }) }, t => runProviderCase(t, 'direct', direct));

// Each variant copies and inventories the entire bundle before activation.
const variantMs = bundleCaseMs({ activations: 1, actions: 1, preparation: bundleTimeoutMs.activation });
for (const mode of ['healthy', 'eof']) {
    test('clean installed native-only ' + mode + ' variant exercises original auxiliary seam', { timeout: variantMs },
        t => runProviderCase(t, mode, context => auxiliary(context, mode)));
}
