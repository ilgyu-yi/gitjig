// Exact original route consumers; no provider or native model execution.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const [root, home, binary, configDirectory, context] = process.argv.slice(2), calls = [], original = cp.spawn;
cp.spawn = function(command, args, options) {
    assert.equal(command, binary);
    assert.deepEqual(args.slice(0, 4), ['--config', configDirectory, '--context', context]);
    calls.push({ command, args });
    return original.call(this, command, args, options);
};
syncBuiltinESMExports();
const { openController } = await import('../../dist/controller/index.js'),
    { prepareApplicationStartup } = await import('../../dist/app/startup.js'),
    { validateApplicationStartup } = await import('../../dist/cli/application-startup.js'),
    { createScope, reconcileScope } = await import('../../dist/execution/container-scope.js');
const originalEnvironment = { ...process.env }, originalDirectory = process.cwd();
let c, scope, prepared, failure, cleanup;
try {
    c = await openController({ installationHome: home }, {
        prepareStartup: async value => {
            prepared = await prepareApplicationStartup(value.installationHome, value.projectRoots);
            await validateApplicationStartup(prepared, home);
            return { runtimeProfile: prepared.configuration.runtime };
        }
    });
    assert.deepEqual({ ...process.env }, originalEnvironment);
    assert.equal(process.cwd(), originalDirectory);
    const selected = c.options.runtimeProfile;
    assert.equal(selected.dockerConfigDirectory, configDirectory);
    const workRoot = path.join(root, 'direct-work'), stateRoot = path.join(root, 'direct-runtime');
    await fs.mkdir(workRoot, { mode: 0o700 });
    await fs.mkdir(stateRoot, { mode: 0o700 });
    await fs.writeFile(path.join(workRoot, 'route.txt'), 'SAVED_ROUTE');
    scope = await createScope({ ...selected, workRoot, stateRoot, workId: 'startup-route', runId: 'startup-route-run' });
    const files = await fs.readdir(stateRoot);
    assert.equal(files.length, 1);
    const journal = path.join(stateRoot, files[0]), before = await fs.readFile(journal), saved = JSON.parse(before);
    assert.equal(saved.dockerConfigDirectory, configDirectory);
    const inspected = await new Promise((resolve, reject) => {
        const child = cp.spawn(binary, ['--config', configDirectory, '--context', context, 'inspect', scope.containerId], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '', bytes = 0;
        const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
        child.stdout.on('data', b => {
            bytes += b.length;
            if (bytes > 262144) child.kill('SIGKILL'); else out += b;
        });
        child.stderr.on('data', b => {
            err += b;
            if (err.length > 65536) child.kill('SIGKILL');
        });
        child.once('error', reject);
        child.once('close', (code, signal) => {
            clearTimeout(timer);
            if (code !== 0 || signal) reject(Error('Live owned inspect failed: ' + err)); else try { resolve(JSON.parse(out)[0]); } catch (error) { reject(error); }
        });
    });
    assert.equal(inspected.Id, scope.containerId);
    assert.equal(inspected.Config.Labels['gitjig.scope'], saved.nonce);
    assert.equal(inspected.Config.Labels['gitjig.work'], 'startup-route');
    assert.equal(inspected.Config.Labels['gitjig.run'], 'startup-route-run');
    assert.equal(inspected.Config.User, selected.uid + ':' + selected.gid);
    assert.equal(inspected.HostConfig.NetworkMode, 'none');
    assert.equal(inspected.HostConfig.ReadonlyRootfs, true);
    assert.ok(inspected.HostConfig.CapDrop.includes('ALL'));
    assert.ok(inspected.HostConfig.SecurityOpt.includes('no-new-privileges'));
    const { runtimeDefaults } = await import('../../dist/execution/runtime-profile.js');
    const { memoryMiB, cpus, pidsLimit, scratchMiB } = runtimeDefaults;
    assert.equal(inspected.HostConfig.Memory, memoryMiB * 1024 * 1024);
    assert.equal(inspected.HostConfig.MemorySwap, inspected.HostConfig.Memory);
    assert.equal(inspected.HostConfig.PidsLimit, pidsLimit);
    assert.equal(inspected.HostConfig.NanoCpus, cpus * 1e9);
    for (const mount of ['/tmp', '/scratch']) {
        assert.ok(inspected.HostConfig.Tmpfs[mount].split(',').includes('size=' + scratchMiB + 'm'));
    }
    await fs.writeFile(path.join(root, 'live-inspect.json'), JSON.stringify(inspected, null, 2));
    const executed = await scope.execute("test \"$(cat /work/route.txt)\" = SAVED_ROUTE && printf DIRECT_ROUTE_OK");
    assert.equal(executed.exitCode, 0);
    assert.equal(executed.stdout, 'DIRECT_ROUTE_OK');
    const wrong = path.join(root, 'wrong-docker');
    await fs.mkdir(wrong, { mode: 0o700 });
    const count = calls.length;
    await assert.rejects(reconcileScope(journal, binary, wrong), /configuration route differs/);
    assert.equal(calls.length, count);
    assert.ok((await fs.readFile(journal)).equals(before));
    cleanup = await reconcileScope(journal, binary, configDirectory);
    assert.equal(cleanup.state, 'removed');
    assert.equal((await scope.close()).state, 'removed');
    assert.equal((await reconcileScope(journal, binary, wrong)).state, 'removed');
    await fs.writeFile(
        path.join(root, 'direct-result.json'),
        JSON.stringify({
            complete: true, prepared, actualRuntime: selected, journal, original: saved, inspected,
            executed, wrongRouteZeroSpawn: true, wrongRouteJournalUnchanged: true, cleanup, calls
        }, null, 2)
    );
} catch (error) {
    failure = error;
    throw error;
} finally {
    if (scope) try { cleanup = await scope.close(); } catch (error) { cleanup = { state: 'UNKNOWN', error: String(error) }; }
    await c?.close();
    await fs.writeFile(path.join(root, 'direct-final.json'), JSON.stringify({ calls, failure: failure ? String(failure) : null, cleanup }, null, 2));
    cp.spawn = original;
    syncBuiltinESMExports();
}
