// Stable diagnostic/launch entry. Imports only Node built-ins and the owned tree primitive.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { installationRecovery, runInstallationCommand } from './child.js';
import { inventoryTree, matchesAssetInventory } from './tree.js';
import { readPrivateBytes, readPrivateJson } from './private-files.js';
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const maxMetadataBytes = 16 * 1024 * 1024;
async function privateRoot(root: string, allowMissing = false) {
    const s = await fs.lstat(root).catch(error => {
        if (!allowMissing || error.code !== 'ENOENT')
            throw error;
    });
    if (!s)
        return;
    if (!s.isDirectory() || s.isSymbolicLink() || s.uid !== process.getuid?.() || (s.mode & 0o077) !== 0 || await fs.realpath(root) !== root)
        throw Error('Installation root must be canonical owner-only storage');
}
async function inspectInstallation(root: string) {
    await privateRoot(root);
    const marker = await readPrivateJson(path.join(root, 'controller.json'), maxMetadataBytes);
    if (marker.format !== 'gitjig-controller-1')
        throw Error('Owned Controller marker differs');
    if (marker.installation !== undefined && (marker.installation.format !== 1 || !['active', 'removed'].includes(marker.installation.state)))
        throw Error('Managed installation marker differs');
    const binding = await readPrivateJson(path.join(root, 'binding.json'), maxMetadataBytes);
    if (binding.format !== 1 || !Number.isSafeInteger(binding.generation) || binding.generation < 1 || typeof binding.payloadId !== 'string' ||
        !/^[a-f0-9]{64}$/.test(binding.payloadId) || typeof binding.manifestSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(binding.manifestSha256))
        throw Error('Unsupported installation binding');
    const manifestFile = path.join(root, 'manifests', binding.payloadId + '.json');
    const bytes = await readPrivateBytes(manifestFile, maxMetadataBytes);
    if (hash(bytes) !== binding.manifestSha256)
        throw Error('Bound manifest changed');
    const manifest = JSON.parse(bytes.toString());
    if (manifest.format !== 1 || manifest.payloadId !== binding.payloadId || manifest.platform?.version !== '24.22.0' ||
        manifest.platform?.platform !== process.platform || manifest.platform?.arch !== process.arch || process.version !== 'v24.22.0')
        throw Error('Installation/runtime profile differs');
    const payload = path.join(root, 'versions', binding.payloadId), actual = await inventoryTree(payload);
    if (!matchesAssetInventory(actual, manifest.assets, binding.payloadId))
        throw Error('Installed payload assets missing or changed');
    const runtime = await fs.realpath(process.execPath);
    const bootstrap = await inventoryTree(path.join(root, 'bootstrap'));
    if (JSON.stringify(bootstrap) !== JSON.stringify(manifest.bootstrap))
        throw Error('Installed bootstrap assets missing or changed');
    const node = bootstrap.find(asset => asset.path === 'node');
    if (runtime !== path.join(root, 'bootstrap/node') || node?.kind !== 'file' || node.sha256 !== manifest.platform.sha256)
        throw Error('Actual loaded Node differs from bound bootstrap');
    const launcherPath = path.join(root, 'gitjig'), launcherStat = await fs.lstat(launcherPath);
    if (!launcherStat.isFile() || launcherStat.isSymbolicLink() || launcherStat.nlink !== 1 || launcherStat.uid !== process.getuid?.())
        throw Error('Owned launcher type/identity differs');
    const launcher = bootstrap.find(asset => asset.path === 'launcher');
    if (launcher?.kind !== 'file' || (launcherStat.mode & 0o777) !== launcher.mode || launcherStat.size !== launcher.bytes ||
        hash(await readPrivateBytes(launcherPath, launcher.bytes)) !== launcher.sha256)
        throw Error('Owned launcher differs');
    let activation: unknown = null;
    try {
        activation = await readPrivateJson(path.join(root, 'activation.json'), maxMetadataBytes);
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
            throw e;
    }
    return {
        format: 1, root, managedState: marker.installation?.state ?? 'legacy-bound', payloadId: binding.payloadId,
        generation: binding.generation, payload, source: { current: 'unavailable-without-source-inspection', recorded: manifest.source },
        installed: 'matching-manifest', bound: 'matching',
        loaded: { node: process.execPath, version: process.version, sdk: 'not-loaded-by-stable-health' }, activation,
        customization: path.join(root, 'config'), state: path.join(root, 'state'), artifacts: path.join(root, 'artifacts'),
        externalPrerequisites: { git: 'not-probed', executionEngine: 'not-probed' }, liveEligibility: 'not-established-by-health'
    };
}
async function bootstrapMain(args: readonly string[]): Promise<number> {
    const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
    if (['NODE_OPTIONS', 'NODE_PATH', 'PI_PACKAGE_DIR'].some(name => process.env[name]))
        throw Error('Use owned launcher which clears ambient preload/package overrides before Node startup');
    const report = await inspectInstallation(root);
    if (args[0] === 'health') {
        if (args.length !== 1 && (args.length !== 2 || args[1] !== '--loaded'))
            throw Error('Use health [--loaded]');
        if (args[1] === '--loaded' && !report.activation && report.managedState !== 'removed') {
            const actual = await runInstallationCommand({ home: root, ownerId: randomUUID(), payloadId: report.payloadId, kind: 'loaded-health' });
            console.log(JSON.stringify({ ...report, loaded: JSON.parse(actual.stdout) }, null, 2));
        }
        else
            console.log(JSON.stringify(report, null, 2));
        return report.activation || report.managedState === 'removed' ? 2 : 0;
    }
    if (report.activation)
        throw Error('Installation activation is undecided; recover it before admitting work');
    if (report.managedState === 'removed')
        throw Error('Installed assets were removed; reinstall a compatible owned bundle before product entry');
    if (args.length === 1 && args[0] === '--resolve') {
        // All-data reset moves this root. The controller recreates it under the
        // owner lock; maintenance must be reachable without recreating it here.
        await privateRoot(report.artifacts, true);
        console.log(report.payloadId);
        return 0;
    }
    throw Error('Use the owned launcher for product commands, or health [--loaded]');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        process.exitCode = await bootstrapMain(process.argv.slice(2));
    }
    catch (e) {
        const recovery = installationRecovery(e, 'Inspect owned installation health or recover the retained activation; no work admitted by bootstrap');
        console.error(JSON.stringify({ error: 'INSTALLATION_UNAVAILABLE', message: (e as Error).message, recovery }));
        process.exitCode = 2;
    }
}
