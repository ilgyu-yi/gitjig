import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {disposableRuntimeRoute, runtimeFixtureRoot} from '../runtime/profile.mjs';

const execute = promisify(execFile);
const allocator = new URL('../helpers/temporary-directory.mjs', import.meta.url);

test('ordinary fixtures are canonical private roots, including a symlinked temporary parent', async t => {
    const root = await temporaryDirectory('allocation');
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    assert.equal(await fs.realpath(root), root);
    assert.equal((await fs.stat(root)).mode & 0o777, 0o700);
    const parent = path.join(root, 'parent'), alias = path.join(root, 'alias');
    await fs.mkdir(parent);
    await fs.symlink(parent, alias);
    const result = await execute(process.execPath, ['--input-type=module', '-e',
        `import {temporaryDirectory} from ${JSON.stringify(allocator.href)}; console.log(await temporaryDirectory('alias'));`],
    {timeout: 5000, env: {PATH: '/usr/bin:/bin', TMPDIR: alias, TMP: alias, TEMP: alias}});
    const allocated = result.stdout.trim();
    assert.equal(path.dirname(allocated), parent);
    assert.equal((await fs.stat(allocated)).mode & 0o777, 0o700);
});

test('ordinary allocation rejects a checkout temporary parent before writing a fixture', async () => {
    const checkout = fileURLToPath(new URL('../../', import.meta.url));
    const result = execute(process.execPath, ['--input-type=module', '-e',
        `import {temporaryDirectory} from ${JSON.stringify(allocator.href)}; await temporaryDirectory('must-not-create');`],
    {timeout: 5000, env: {PATH: '/usr/bin:/bin', TMPDIR: checkout, TMP: checkout, TEMP: checkout}});
    await assert.rejects(result, /temporary storage outside the checkout/);
    assert.ok(!(await fs.readdir(checkout)).some(name => name.startsWith('gitjig-must-not-create-')));
});

test('ordinary fixture names cannot select a parent or personal path', async () => {
    for (const prefix of ['', '../account', '/absolute', 'a/b', 'a\n', 'x'.repeat(81)])
        await assert.rejects(temporaryDirectory(prefix), /plain name/);
});

test('real-engine fixture roots are explicit canonical private storage outside the checkout', async t => {
    const checkout = fileURLToPath(new URL('../../', import.meta.url));
    const root = await temporaryDirectory('engine-storage');
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const alias = path.join(root, 'checkout-alias'), externalAlias = path.join(root, 'external-alias');
    const loose = path.join(root, 'loose'), missing = path.join(root, 'missing'), file = path.join(root, 'file');
    await fs.symlink(checkout, alias);
    await fs.symlink(root, externalAlias);
    await fs.mkdir(loose);
    await fs.chmod(loose, 0o755);
    await fs.writeFile(file, '');
    const read = value => runtimeFixtureRoot({GITJIG_RUNTIME_FIXTURE_ROOT: value});
    await assert.rejects(read(undefined), /Explicit absolute/);
    await assert.rejects(read('relative'), /Explicit absolute/);
    await assert.rejects(read(checkout), /outside the checkout/);
    await assert.rejects(read(alias), /outside the checkout/);
    await assert.rejects(read(externalAlias), /canonical/);
    await assert.rejects(read(loose), /private directory/);
    await assert.rejects(read(file), /private directory/);
    await assert.rejects(read(missing), {code: 'ENOENT'});
    await assert.rejects(fs.lstat(missing), {code: 'ENOENT'});
    assert.equal(await read(root), root);
    assert.equal((await fs.stat(loose)).mode & 0o777, 0o755);
});

test('abrupt recovery isolates only the selected local socket and restores it even after failure', async t => {
    const original = await temporaryDirectory('context'), context = 'local-fixture';
    t.after(() => fs.rm(original, {recursive:true, force:true}));
    const env = {GITJIG_DOCKER_CONFIG_DIRECTORY: original, GITJIG_DOCKER_CONTEXT: context,
        GITJIG_DOCKER_BINARY: '/fixture/docker', GITJIG_RUNTIME_IMAGE: 'sha256:' + '0'.repeat(64)};
    const relative = path.join('contexts/meta', createHash('sha256').update(context).digest('hex'), 'meta.json');
    const file = path.join(original, relative), socket = 'unix:///fixture.sock';
    await fs.mkdir(path.dirname(file), {recursive:true});
    await fs.writeFile(path.join(original, 'config.json'), 'private settings');
    await fs.mkdir(path.join(original, 'contexts/tls'));
    const metadata = (host, name=context) => JSON.stringify({Name:name, Metadata:{other:'private settings'},
        Endpoints:{docker:{Host:host}, other:{Host:'private settings'}}});
    const valid = metadata(socket);
    await fs.writeFile(file, valid);
    const route = await disposableRuntimeRoute(t, env), copy = path.join(route.directory, relative);
    assert.deepEqual(await fs.readdir(route.directory), ['contexts']);
    assert.deepEqual(await fs.readdir(path.join(route.directory, 'contexts')), ['meta']);
    assert.deepEqual(JSON.parse(await fs.readFile(copy, 'utf8')),
        {Name:context, Metadata:{}, Endpoints:{docker:{Host:socket, SkipTLSVerify:false}}});
    await assert.rejects(route.whileUnavailable(async () => {
        await assert.rejects(fs.stat(route.directory), {code:'ENOENT'});
        assert.equal(await fs.readFile(file, 'utf8'), valid);
        throw Error('fixture interrupted');
    }), /fixture interrupted/);
    assert.equal(JSON.parse(await fs.readFile(copy, 'utf8')).Endpoints.docker.Host, socket);
    for (const invalid of [metadata('tcp://localhost:2375'), metadata(socket, 'another-context')]) {
        await fs.writeFile(file, invalid);
        await assert.rejects(disposableRuntimeRoute(t, env), /selected local Docker context/);
    }
    await fs.unlink(file);
    await fs.symlink(copy, file);
    await assert.rejects(disposableRuntimeRoute(t, env), /canonical Docker context/);
    const builtin = {...env, GITJIG_DOCKER_CONTEXT:'default'};
    await assert.rejects(disposableRuntimeRoute(t, {...builtin, DOCKER_HOST:'tcp://localhost:2375'}), /inherited/);
    assert.deepEqual(await fs.readdir((await disposableRuntimeRoute(t, builtin)).directory), []);
});

test('the shared work registry refuses checkout TMPDIR before opening application state', async () => {
    const checkout = fileURLToPath(new URL('../../', import.meta.url));
    const fixture = new URL('../controller/change-registry-fixture.mjs', import.meta.url);
    const sdkGuard = fileURLToPath(new URL('../cli/no-sdk-loader.mjs', import.meta.url));
    await assert.rejects(execute(process.execPath, ['--import', sdkGuard, '--input-type=module', '-e',
        `import {registryWorld} from ${JSON.stringify(fixture.href)};
        const endings=[];
        try { await registryWorld({after: action => endings.push(action)}, 'must-not-create'); }
        finally { for (const end of endings.reverse()) await end(); }`],
    {timeout: 5000, env: {PATH: '/usr/bin:/bin', TMPDIR: checkout, TMP: checkout, TEMP: checkout}}), /temporary storage outside the checkout/);
});
