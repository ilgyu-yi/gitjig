import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { dockerContextInspection } from '../helpers/docker-context-inspection.mjs';
import { installationCaseRunner } from './offline-source-fixture.mjs';
import { installedTerminal } from './installed-terminal.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';

test('packed runtime helper and original prepared editor resolve entirely inside the shipped payload', { timeout: sourceTimeoutMs.runtimePreparation }, async t => {
    const source = await fs.realpath('.'),
        root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-preparation-package-')));
    assert.ok(!root.startsWith(source + path.sep), 'Package consumer must not resolve dependencies through checkout ancestry');
    const owner = path.join(root, 'owner');
    await fs.mkdir(owner, { mode: 0o700 });
    const env = {
        ...process.env, HOME: owner, TMPDIR: root, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', NODE_OPTIONS: '',
        NODE_PATH: '', npm_config_offline: 'true', npm_config_cache: path.join(root, 'npm-cache'),
        npm_config_userconfig: path.join(root, 'empty-npmrc')
    };
    const npm = await fs.realpath(path.join(path.dirname(process.execPath), 'npm'));
    const run = installationCaseRunner(t, { root, env, cwd: source, streamLimit: 2 ** 20 });
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained preparation package ' + root);
    });

    const packed = await run(process.execPath, [
        npm, 'pack', '--ignore-scripts', '--quiet', '--pack-destination', root,
    ], 'pack', { timeout: sourceTimeoutMs.packaging });
    assert.equal(packed.trim(), 'gitjig-0.0.0.tgz');
    const extracted = path.join(root, 'payload');
    await fs.mkdir(extracted);
    await run('/usr/bin/tar', ['-xf', path.join(root, packed.trim()), '-C', extracted], 'extract');
    const payload = path.join(extracted, 'package');
    for (const name of ['setup.mjs', 'Dockerfile', 'Dockerfile.dockerignore', 'io-helper.mjs']) assert.deepEqual(await fs.readFile(path.join(payload, 'runtime', name)), await fs.readFile(path.join(source, 'runtime', name)));
    const probe = path.join(payload, 'resolve-sdk.mjs');
    await fs.writeFile(probe, "console.log(import.meta.resolve('@earendil-works/pi-coding-agent'));\n");
    const resolved = (await run(process.execPath, [probe], 'resolve-sdk')).trim();
    assert.ok(resolved.startsWith(pathToFileURL(path.join(payload, 'node_modules') + path.sep).href));
    const helper = path.resolve(path.dirname(path.join(payload, 'dist/cli/entry.js')), '../../runtime/setup.mjs');
    assert.equal(helper, path.join(payload, 'runtime/setup.mjs'));
    assert.match(await run(process.execPath, [helper, '--help'], 'help'), /Interactive existing-Docker\/Colima preparation/);
    const { openController } = await import(pathToFileURL(path.join(payload, 'dist/controller/index.js')).href);
    const { ApplicationStartup } = await import(pathToFileURL(path.join(payload, 'dist/app/startup.js')).href);
    const home = path.join(root, 'app'),
        config = path.join(root, 'docker'),
        receipt = path.join(root, 'receipt'),
        binary = path.join(root, 'docker-client'),
        image = 'sha256:' + 'c'.repeat(64);
    await fs.mkdir(config, { mode: 0o700 });
    await fs.writeFile(binary, `#!${process.execPath}
import fs from 'node:fs';
const args = process.argv.slice(2);
${await dockerContextInspection(config)}
if (args.includes('version')) {
    console.log(JSON.stringify('owned-engine'));
    process.exit(0);
}
if (args.includes('image') && args.includes('inspect')) {
    console.log(JSON.stringify(args.at(-1)));
    process.exit(0);
}
const context = args.at(-1);
fs.writeFileSync(${JSON.stringify(receipt)}, JSON.stringify({ args, files: fs.readdirSync(context) }));
fs.writeFileSync(args[args.indexOf('--iidfile') + 1], ${JSON.stringify(image)});
`, { mode: 0o700 });
    const c = await openController({ installationHome: home });
    const savedPath = path.join(home, 'config/startup.json');
    try {
        const startup = ApplicationStartup.open(c), edit = await startup.prepareRuntimeEdit();
        const route = { dockerBinary: binary, dockerConfigDirectory: config, dockerContext: 'owned' };
        const built = await edit.buildImage(route, () => {}, t.signal, () => {});
        assert.equal(built.image, image);
        assert.equal((await startup.inspect()).saved, null);
        const selected = { ...built };
        const pending = edit.checkRuntime(selected, () => {}, t.signal, () => {});
        selected.image = 'sha256:' + 'd'.repeat(64);
        assert.equal((await pending).image, image);
        assert.equal((await startup.inspect()).saved, null);
        t.signal.throwIfAborted();
        await edit.save(built);
        assert.equal((await startup.inspect()).saved.runtime.image, image);
        const call = JSON.parse(await fs.readFile(receipt));
        assert.deepEqual(call.files.sort(), ['Dockerfile', 'Dockerfile.dockerignore', 'io-helper.mjs']);
        assert.deepEqual(call.args.slice(0, 5), ['--config', config, '--context', 'owned', 'build']);
        await assert.rejects(fs.access(call.args.at(-1)));
        for (const table of ['works', 'runs', 'conversation_inputs']) assert.equal(c.store.one('SELECT COUNT(*) AS n FROM ' + table).n, 0);
    } finally { await c.close(); }
    const [saved, buildReceipt] = await Promise.all([fs.readFile(savedPath), fs.readFile(receipt)]);
    const fixture = { root, home, command: process.execPath, run };
    const steps = [
        { wait: 'Choose [4]:', send: '2\r' },
        { wait: 'Choose [4]:', send: '1\r' },
        { wait: 'Choose [3]:', send: '4\r' },
        { wait: 'Choose [3]:', send: '\r' },
        { wait: 'Choose [4]:', send: '\r' },
        { wait: 'Check this connection and image without building or saving?', send: '\r' },
        { wait: 'Choose [4]:', send: '\r' },
        { wait: 'Check this connection and image without building or saving?', send: 'y\r' },
        { wait: 'Keeping the current execution image', send: '' },
    ];
    const output = await installedTerminal(fixture, 'repeat', steps, {
        env, args: [helper, '--home', home], noForceKill: true,
    });
    assert.match(output, /Engine owned-engine · image/);
    assert.match(output, /This run did not save runtime settings/);
    assert.deepEqual(await fs.readFile(savedPath), saved);
    assert.deepEqual(await fs.readFile(receipt), buildReceipt);
    const { uiText } = await import(pathToFileURL(path.join(payload, 'dist/ui/i18n.js')).href);
    for (const locale of ['en', 'ko']) {
        const skipHome = path.join(root, 'skipped-' + locale);
        const localeEnv = { ...env, LANG: locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8', LC_ALL: locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8' };
        const noNative = path.join(root, 'no-native-' + locale + '.mjs');
        await fs.writeFile(noNative, `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import http from 'node:http';
import https from 'node:https';

let attempted = 0;
function deny() {
    attempted++;
    throw Error('Skipping runtime preparation cannot start a native process or request');
}
for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[key] = deny;
http.request = deny;
https.request = deny;
globalThis.fetch = deny;
syncBuiltinESMExports();
process.on('exit', () => { if (attempted) process.exitCode = 1; });
`);
        const skip = [{ wait: locale === 'ko' ? '3 취소' : '3 Cancel', send: '3\r' }];
        const shown = await installedTerminal({ ...fixture, home: skipHome }, 'skip-' + locale, skip, {
            env: localeEnv, args: ['--import', noNative, helper, '--home', skipHome], noForceKill: true,
        });
        assert.ok(shown.includes(uiText(locale, 'runtime.install.notSaved')));
        assert.ok(!shown.includes(uiText(locale, 'runtime.install.saved')));
        await assert.rejects(fs.access(path.join(skipHome, 'config/startup.json')), { code: 'ENOENT' });
        assert.deepEqual(await fs.readFile(savedPath), saved);
        assert.deepEqual(await fs.readFile(receipt), buildReceipt);
    }
    passed = true;
});
