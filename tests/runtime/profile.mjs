import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fixtureDirectoryOutsideCheckout, temporaryDirectory} from '../helpers/temporary-directory.mjs';

// Explicit fixture selection, never a fallback to a developer's engine/account.
export function runtimeFixtureProfile(env = process.env) {
    const dockerBinary = env.GITJIG_DOCKER_BINARY;
    const dockerContext = env.GITJIG_DOCKER_CONTEXT;
    const image = env.GITJIG_RUNTIME_IMAGE;
    assert.ok(typeof dockerBinary === 'string' && path.isAbsolute(dockerBinary), 'Explicit absolute GITJIG_DOCKER_BINARY required');
    assert.ok(typeof dockerContext === 'string' && dockerContext.trim(), 'Explicit GITJIG_DOCKER_CONTEXT required');
    assert.match(image ?? '', /^sha256:[a-f0-9]{64}$/, 'Explicit immutable GITJIG_RUNTIME_IMAGE required');
    return { dockerBinary, dockerContext, image };
}

export function runtimeFixtureConfig(env = process.env) {
    const directory = env.GITJIG_DOCKER_CONFIG_DIRECTORY;
    assert.ok(typeof directory === 'string' && path.isAbsolute(directory), 'Explicit absolute GITJIG_DOCKER_CONFIG_DIRECTORY required');
    return directory;
}

/** A test launching the engine must also select its private client configuration. */
export function configuredRuntimeProfile(env = process.env) {
    return { ...runtimeFixtureProfile(env), dockerConfigDirectory: runtimeFixtureConfig(env) };
}

/** Keep Pi's temporary files alongside the shared controller home, even
 * when the test process itself uses a directory outside the engine. */
export async function runtimeFixtureHome(t, prefix) {
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), prefix));
    const home = path.join(root, 'home');
    const previous = process.env.TMPDIR;
    t.after(() => {
        if (previous === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previous;
    });
    process.env.TMPDIR = path.join(home, 'artifacts');
    return { root, home };
}

/** A recorded runtime remains usable without a startup profile. Make only
 * this test's route unavailable while the fixture client can still inspect it. */
export async function disposableRuntimeRoute(t, env = process.env) {
    const original = runtimeFixtureConfig(env), {dockerContext: context} = runtimeFixtureProfile(env);
    assert.equal(fixtureDirectoryOutsideCheckout(original), original);
    const info = await fs.stat(original);
    assert.ok(info.isDirectory() && info.uid === process.getuid() && (info.mode & 0o777) === 0o700,
        'Expected an owner-private Docker configuration directory');
    // Never copy config.json, certificates, other contexts or arbitrary metadata.
    // A named local context needs just the selected Unix socket.
    let relative, endpoint;
    if (context === 'default') {
        assert.ok(!['DOCKER_HOST','DOCKER_CERT_PATH','DOCKER_TLS','DOCKER_TLS_VERIFY'].some(key => env[key]),
            'Use an explicit local context without inherited endpoint settings');
    } else {
        relative = path.join('contexts/meta', createHash('sha256').update(context).digest('hex'), 'meta.json');
        const metadata = path.join(original, relative);
        assert.equal(await fs.realpath(metadata), metadata, 'Expected canonical Docker context metadata');
        assert.ok((await fs.lstat(metadata)).isFile());
        const selected = JSON.parse(await fs.readFile(metadata, 'utf8'));
        const host = selected.Endpoints?.docker?.Host;
        assert.ok(selected.Name === context && typeof host === 'string' && host.startsWith('unix:///'),
            'Expected the selected local Docker context with an absolute Unix socket');
        endpoint = {Name: context, Metadata: {}, Endpoints: {docker: {Host: host, SkipTLSVerify: false}}};
    }
    const root = await temporaryDirectory('abrupt-runtime');
    const directory = path.join(root, 'client'), held = path.join(root, 'held');
    t.after(async () => {
        if (t.passed) await fs.rm(root, {recursive:true, force:true});
        else t.diagnostic('Retained runtime route ' + root);
    });
    await fs.mkdir(directory, {mode:0o700});
    if (relative) {
        const metadata = path.join(directory, relative);
        await fs.mkdir(path.dirname(metadata), {recursive:true, mode:0o700});
        await fs.writeFile(metadata, JSON.stringify(endpoint), {mode:0o600, flag:'wx'});
    }
    return {original, directory, async whileUnavailable(action) {
        await fs.rename(directory, held);
        try { return await action(); }
        finally { await fs.rename(held, directory); }
    }};
}

/** A real engine needs explicitly selected, already-shared storage. */
export async function runtimeFixtureRoot(env = process.env) {
    const root = env.GITJIG_RUNTIME_FIXTURE_ROOT;
    assert.ok(typeof root === 'string' && path.isAbsolute(root), 'Explicit absolute GITJIG_RUNTIME_FIXTURE_ROOT required');
    assert.equal(fixtureDirectoryOutsideCheckout(root), root, 'GITJIG_RUNTIME_FIXTURE_ROOT must be canonical');
    const info = await fs.stat(root);
    assert.ok(info.isDirectory() && info.uid === process.getuid() && (info.mode & 0o777) === 0o700,
        'GITJIG_RUNTIME_FIXTURE_ROOT must be an owned private directory (0700)');
    return root;
}
