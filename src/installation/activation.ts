import { assertInstallationBinding, assertNoPendingReset, installationState, type InstallationBinding as Binding } from './gate.js';
import { runInstallationCommand, reconcileInstallationChildren } from './child.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { acquireOwner, privateDirectory, privateFile } from '../controller/ownership.js';
import { stageBundleCandidate, readBoundManifest, entryExists, syncDirectory, writeOwnedJson, backupOwnedDatabase } from './transaction.js';
import { databaseFile, measureDatabase, moveDatabase, requireClosedDatabase, requireDatabaseFile } from './database.js';
import { assetIdentity, copyAssetTree, inventoryTree, matchesAssetInventory, type Asset } from './tree.js';
import { installationSdkVersion } from './handshake.js';
import { readPrivateBytes } from './private-files.js';
import { sha256 } from '../shared/digest.js';
import { sameJson } from '../shared/values.js';
type Phase = 'PREPARED' | 'SNAPSHOT' | 'VERIFIED' | 'PROMOTING_DB' | 'DB_PROMOTED' | 'BOUND' | 'COMMITTED' | 'ROLLBACK';
interface Journal {
    oldControllerMarker?: Record<string, unknown>;
    childProfile?: 'installation-child/v1';
    format: 1;
    id: string;
    phase: Phase;
    payloadId: string;
    oldBinding: Binding | null;
    hadDatabase: boolean;
    databasePromoted: boolean;
    snapshotSha256: string | null;
    cloneSha256?: string;
    originalSha256?: string;
    failure?: string;
}
async function optionalJson(file: string) {
    await privateFile(file);
    try {
        return JSON.parse(await fs.readFile(file, 'utf8'));
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT')
            return undefined;
        throw e;
    }
}
const journalFile = (home: string) => path.join(home, 'activation.json');
const parts = (home: string, j: Journal) => ({
    directory: path.join(home, 'state', 'activation-' + j.id),
    live: path.join(home, 'state/controller.sqlite'), snapshot: path.join(home, 'state', 'activation-' + j.id, 'snapshot.sqlite'),
    clone: path.join(home, 'state', 'activation-' + j.id, 'candidate.sqlite'),
    original: path.join(home, 'state', 'activation-' + j.id, 'original.sqlite')
});
function validateJournal(value: unknown): Journal {
    const j = value as Journal;
    if (!j || j.format !== 1 || typeof j.id !== 'string' || !/^[a-f0-9-]{36}$/.test(j.id) || typeof j.payloadId !== 'string' ||
        !/^[a-f0-9]{64}$/.test(j.payloadId) ||
        !['PREPARED', 'SNAPSHOT', 'VERIFIED', 'PROMOTING_DB', 'DB_PROMOTED', 'BOUND', 'COMMITTED', 'ROLLBACK'].includes(j.phase) ||
        typeof j.hadDatabase !== 'boolean' || typeof j.databasePromoted !== 'boolean')
        throw Error('Unrecognized activation journal; retain for explicit repair');
    return j;
}
async function checkpoint(home: string, j: Journal, phase: Phase) { j.phase = phase; await writeOwnedJson(journalFile(home), j); }
async function namespace(home: string, id: string) {
    const root = path.join(home, 'state', 'health-' + id);
    await privateDirectory(root);
    for (const name of ['state', 'work', 'artifacts'])
        await privateDirectory(path.join(root, name));
    return root;
}
async function candidateCommand(home: string, payloadId: string, module: string, args: readonly string[], temp?: string) {
    if (args.length !== 1 || !['migrate.js', 'handshake.js'].includes(module))
        throw Error('Fixed installation child command required');
    const kind = module === 'migrate.js' ? 'migrate' : 'handshake',
        name = path.basename(kind === 'migrate' ? path.dirname(args[0]!) : args[0]!),
        id = kind === 'migrate'
            ? name.slice('activation-'.length)
            : name.slice('health-'.length, ('health-'.length) + 36),
        namespace = kind === 'handshake' ? name.slice('health-'.length) : undefined;
    const expected = kind === 'migrate' ? path.join(home, 'state', 'activation-' + id, 'candidate.sqlite') : path.join(home, 'state', 'health-' + namespace);
    if (args[0] !== expected || kind === 'handshake' && temp !== path.join(expected, 'artifacts'))
        throw Error('Installation child input scope differs');
    return runInstallationCommand({ home, ownerId: id, payloadId, kind, ...(namespace ? { namespace } : {}) });
}
async function handshake(home: string, payloadId: string, id: string) {
    const root = await namespace(home, id);
    const output = await candidateCommand(home, payloadId, 'handshake.js', [root], path.join(root, 'artifacts'));
    const receipt = JSON.parse(output.stdout);
    const payload = path.join(home, 'versions', payloadId);
    const manifest = JSON.parse((await readPrivateBytes(path.join(home, 'manifests', payloadId + '.json'), 16 * 1024 * 1024)).toString('utf8'));
    if (manifest.payloadId !== payloadId || !Array.isArray(manifest.assets) || assetIdentity(manifest.assets) !== payloadId)
        throw Error('Handshake payload inventory differs');
    const asset = (manifest.assets as Asset[]).find(entry => entry.path === 'package.json' && entry.kind === 'file');
    const packageBytes = await readPrivateBytes(path.join(payload, 'package.json'), 1024 * 1024);
    if (asset?.kind !== 'file' || packageBytes.length !== asset.bytes || sha256(packageBytes) !== asset.sha256 ||
        receipt.payloadRoot !== payload || receipt.liveStanding !== false || receipt.sdk?.version !== installationSdkVersion(packageBytes) ||
        receipt.sdk.packageDir !== path.join(payload, 'node_modules/@earendil-works/pi-coding-agent') || receipt.roles?.length !== 7)
        throw Error('Incomplete actual installed handshake');
    await writeOwnedJson(path.join(root, 'receipt.json'), receipt);
    return root;
}
async function archive(home: string, j: Journal, suffix: string) {
    const directory = path.join(home, 'activation-history');
    await privateDirectory(directory);
    const { live } = parts(home, j);
    const promoted = j.phase === 'COMMITTED' && j.databasePromoted;
    const checkpointed = promoted || j.phase === 'ROLLBACK' && j.originalSha256 !== undefined;
    const expected = checkpointed
        ? await verifiedDatabase(live, promoted ? j.cloneSha256 : j.originalSha256, promoted ? 'Promoted' : 'Original')
        : databaseFile(live);
    if (!!expected !== (promoted || j.hadDatabase))
        throw Error('Live database presence differs from activation history. Retain the activation journal for inspection.');
    await writeOwnedJson(path.join(directory, j.id + '-' + suffix + '.json'), j);
    if (checkpointed) requireClosedDatabase(live);
    requireDatabaseFile(live, expected);
    await fs.unlink(journalFile(home));
}
async function settleChildren(home: string, j: Journal) {
    if (j.childProfile !== 'installation-child/v1' && !['PREPARED', 'COMMITTED'].includes(j.phase) &&
        !(j.phase === 'ROLLBACK' && j.hadDatabase && !j.databasePromoted && j.snapshotSha256 === null))
        throw Error('Legacy activation child lifetime unobserved; retain gate for explicit owned-child inspection');
    const proof = await reconcileInstallationChildren(home, j.id);
    if (proof.cleanup !== 'confirmed')
        throw Error('Installation child cleanup UNKNOWN; retain activation gate: ' + JSON.stringify(proof));
}
function previouslyRemoved(marker: Record<string, unknown> | undefined, binding: Binding | null) {
    if (marker !== undefined && marker?.format !== 'gitjig-controller-1')
        throw Error('Actual Controller marker unavailable');
    const state = installationState(marker?.installation);
    if (binding !== null || state !== undefined)
        assertInstallationBinding(binding);
    return state === 'removed';
}
async function verifyRemovedPredecessor(home: string, j: Journal, previous: Binding) {
    await readBoundManifest(home, previous);
    const late = j.databasePromoted && ['DB_PROMOTED', 'BOUND', 'ROLLBACK'].includes(j.phase);
    const current = await optionalJson(path.join(home, 'binding.json'));
    const rebound = !sameJson(current, previous);
    if (!rebound && j.phase === 'BOUND')
        throw Error('Retained installation binding differs from activation history');
    if (rebound) {
        assertInstallationBinding(current);
        if (!late || current.payloadId !== j.payloadId || current.previous !== previous.payloadId ||
            current.generation !== previous.generation + 1)
            throw Error('Retained installation binding differs from activation history');
        await readBoundManifest(home, current);
    }
    const marker = await optionalJson(path.join(home, 'controller.json'));
    const active = { ...j.oldControllerMarker, installation: { format: 1, state: 'active' } };
    if (!sameJson(marker, j.oldControllerMarker) && !(rebound && j.phase !== 'DB_PROMOTED' && sameJson(marker, active)))
        throw Error('Retained Controller marker differs from activation history');
}
async function verifiedDatabase(file: string, digest: string | undefined, label: 'Original' | 'Promoted') {
    requireClosedDatabase(file);
    const measured = digest && databaseFile(file) ? await measureDatabase(file) : undefined;
    if (!measured || measured.sha256 !== digest)
        throw Error(label + ' database missing or changed at ' + file + '. Retain the activation journal and database files for inspection.');
    return measured.stat;
}
async function restoreDatabase(home: string, j: Journal, p: ReturnType<typeof parts>) {
    const original = databaseFile(p.original), live = databaseFile(p.live);
    // PROMOTING_DB is durable before either rename. On a rollback retry the
    // original digest survives even if databasePromoted was never recorded.
    const promoting = ['PROMOTING_DB', 'DB_PROMOTED', 'BOUND'].includes(j.phase) ||
        j.phase === 'ROLLBACK' && (j.databasePromoted || j.originalSha256 !== undefined || !j.hadDatabase && !!j.cloneSha256);
    if (!promoting) {
        // An earlier failure can leave a normal live WAL containing committed work.
        if (original || j.databasePromoted || !!live !== j.hadDatabase)
            throw Error('Unexpected database before promotion. Retain the activation journal for inspection.');
        await checkpoint(home, j, 'ROLLBACK');
        return;
    }
    requireClosedDatabase(p.live);
    requireClosedDatabase(p.original);
    if (j.hadDatabase) await verifiedDatabase(original ? p.original : p.live, j.originalSha256, 'Original');
    else if (original) throw Error('Unexpected original database on first activation. Retain the activation journal for inspection.');
    const failed = path.join(p.directory, j.hadDatabase ? 'failed-promoted.sqlite' : 'failed-first.sqlite');
    const setAside = live && (original || !j.hadDatabase);
    if (setAside) {
        requireClosedDatabase(failed);
        if (await entryExists(failed))
            throw Error('Previous database retained at ' + failed + '. Inspect it before recovering this activation.');
        await verifiedDatabase(p.live, j.cloneSha256, 'Promoted');
    }
    await checkpoint(home, j, 'ROLLBACK');
    if (setAside) await moveDatabase(p.live, failed, live);
    if (original) await moveDatabase(p.original, p.live, original);
}
async function restoreBeforeAdmission(home: string, j: Journal) {
    await settleChildren(home, j);
    const removed = previouslyRemoved(j.oldControllerMarker, j.oldBinding);
    if (removed && j.oldBinding)
        await verifyRemovedPredecessor(home, j, j.oldBinding);
    const p = parts(home, j);
    await privateDirectory(p.directory);
    await restoreDatabase(home, j, p);
    await syncDirectory(path.dirname(p.live));
    await syncDirectory(p.directory);
    if (j.oldControllerMarker)
        await writeOwnedJson(path.join(home, 'controller.json'), j.oldControllerMarker);
    if (j.oldBinding) {
        await writeOwnedJson(path.join(home, 'binding.json'), j.oldBinding);
        if (!removed) {
            await verifyRestoredVersion(home, j.oldBinding);
            await handshake(home, j.oldBinding.payloadId, j.id + '-rollback');
        }
    }
    else if (await entryExists(path.join(home, 'binding.json')))
        await fs.rename(path.join(home, 'binding.json'), path.join(p.directory, 'failed-binding.json'));
    await archive(home, j, 'rolled-back');
    return {
        recovered: 'pre-admission-rollback', previousPayload: j.oldBinding?.payloadId ?? null,
        previousInstalledHandshake: removed ? 'previously-removed' : j.oldBinding ? 'passed' : 'no-prior-installed-version',
        stateRetained: true
    };
}
/** Absent activation is a read-only observation. Recheck recovery under the existing owner lock. */
export async function recoverActivation(home: string) {
    await privateDirectory(home, { create: false });
    await assertNoPendingReset(home);
    if (!await entryExists(journalFile(home)))
        return { recovered: 'nothing-pending' };
    const state = path.join(home, 'state');
    if (!await entryExists(state))
        throw Error('Owned state directory is missing. Retain the pending activation journal at ' + journalFile(home));
    await privateDirectory(state, { create: false });
    const release = await acquireOwner(state);
    try {
        await assertNoPendingReset(home);
        const saved = await optionalJson(journalFile(home));
        if (saved === undefined)
            return { recovered: 'nothing-pending' };
        const j = validateJournal(saved);
        if (j.phase === 'COMMITTED') {
            await settleChildren(home, j);
            await handshake(home, j.payloadId, j.id + '-committed-recovery');
            const binding = await optionalJson(path.join(home, 'binding.json'));
            assertInstallationBinding(binding);
            if (binding.payloadId !== j.payloadId || (j.databasePromoted
                ? binding.previous !== (j.oldBinding?.payloadId ?? null) || binding.generation !== (j.oldBinding?.generation ?? 0) + 1
                : !sameJson(binding, j.oldBinding)))
                throw Error('Committed installation binding differs from activation history');
            await readBoundManifest(home, binding);
            const marker = await optionalJson(path.join(home, 'controller.json'));
            if (!sameJson(marker, { ...j.oldControllerMarker, installation: { format: 1, state: 'active' } }))
                throw Error('Committed Controller marker differs from activation history');
            await archive(home, j, 'committed-recovered');
            return { recovered: 'committed-activation-finalized', payloadId: j.payloadId, stateRetained: true };
        }
        return await restoreBeforeAdmission(home, j);
    }
    finally {
        await release();
    }
}
async function installedInventory(root: string) {
    await privateDirectory(root, { create: false });
    return inventoryTree(root, { exclusive: true });
}

async function verifyRestoredVersion(home: string, binding: Binding) {
    const prior = await readBoundManifest(home, binding);
    if (!sameJson(await installedInventory(path.join(home, 'bootstrap')), prior.bootstrap))
        throw Error('Retained bootstrap differs from the original installation. Restore the owned bootstrap before recovery.');
    const assets = await installedInventory(path.join(home, 'versions', binding.payloadId));
    if (!matchesAssetInventory(assets, prior.assets, binding.payloadId))
        throw Error('Retained payload differs from the original installation. Restore the owned payload before recovery.');
}

export class PinnedBootstrapMismatch extends Error {
    constructor(readonly home: string, readonly bundle: string) {
        super('The current pinned bootstrap differs from this bundle. The previous installation is unchanged.');
    }
}

async function publishBootstrap(home: string, bundle: string, expected: readonly Asset[], id: string) {
    await copyAssetTree(path.join(bundle, 'bootstrap'), path.join(home, '.bootstrap-' + id),
        { destination: path.join(home, 'bootstrap'), expectedIdentity: assetIdentity(expected) });
    await syncDirectory(home);
}

/** A known mismatch must not enter rollback and use the suspect bootstrap to diagnose itself. */
async function prepareBootstrap(home: string, bundle: string, expected: readonly Asset[], binding: Binding | null, removed: boolean) {
    const root = path.join(home, 'bootstrap');
    const prior = binding && await readBoundManifest(home, binding);
    if (!await entryExists(root)) {
        if (prior && !removed) {
            if (!sameJson(prior.bootstrap, expected))
                throw Error('Installed bootstrap is missing. Activate a bundle with the original pinned bootstrap to restore it.');
            // Recovery needs the previous runtime. Restore its exact inventory before starting an activation.
            await publishBootstrap(home, bundle, expected, randomUUID());
        }
        return;
    }
    const current = await installedInventory(root);
    if (prior && !removed && !sameJson(current, prior.bootstrap))
        throw Error('Installed bootstrap differs from its ownership manifest. Retain the original assets for inspection.');
    if (sameJson(current, expected))
        return;
    if (prior && !removed) {
        const launcher = prior.bootstrap.find(a => a.path === 'launcher');
        const file = path.join(home, 'gitjig'), version = path.join(home, 'versions', prior.payloadId);
        if (launcher?.kind === 'file' && ((await fs.lstat(file)).mode & 0o777) === launcher.mode &&
            sha256(await readPrivateBytes(file, launcher.bytes)) === launcher.sha256 &&
            matchesAssetInventory(await installedInventory(version), prior.assets, prior.payloadId))
            throw new PinnedBootstrapMismatch(home, bundle);
    }
    throw Error('Incompatible bootstrap without a matching installed inventory. Retain this home and inspect the existing files.');
}

/** Activate one prebuilt owned version; no remote requests or system installation. */
export async function activateBundle(input: {
    bundleRoot: string;
    installationHome: string;
}) {
    const { receipt: staged, manifest } = await stageBundleCandidate(input);
    const home = staged.installationHome, release = await acquireOwner(path.join(home, 'state'));
    let journal: Journal | undefined;
    try {
        await assertNoPendingReset(home);
        if (await entryExists(journalFile(home)))
            throw Error('Recover undecided activation before activation');
        const savedBinding = await optionalJson(path.join(home, 'binding.json'));
        const oldBinding = (savedBinding === undefined ? null : savedBinding) as Binding | null;
        const oldControllerMarker = await optionalJson(path.join(home, 'controller.json')) as Record<string, unknown>;
        if (!oldControllerMarker || savedBinding === null)
            throw Error('Controller marker or installation binding unavailable');
        const removed = previouslyRemoved(oldControllerMarker, oldBinding);
        await prepareBootstrap(home, input.bundleRoot, manifest.bootstrap, oldBinding, removed);
        const initial = databaseFile(path.join(home, 'state/controller.sqlite'));
        journal = {
            oldControllerMarker, childProfile: 'installation-child/v1', format: 1, id: randomUUID(), phase: 'PREPARED',
            payloadId: manifest.payloadId, oldBinding, hadDatabase: !!initial,
            databasePromoted: false, snapshotSha256: null
        };
        const p = parts(home, journal);
        await privateDirectory(p.directory);
        await writeOwnedJson(journalFile(home), journal);
        const bootstrap = path.join(home, 'bootstrap');
        if (await entryExists(bootstrap)) {
            if (!sameJson(await installedInventory(bootstrap), manifest.bootstrap))
                throw Error('Installed bootstrap changed during activation. Inspect the retained installation before recovery.');
        }
        else
            await publishBootstrap(home, input.bundleRoot, manifest.bootstrap, journal.id);
        const launcher = path.join(home, 'gitjig');
        if (await entryExists(launcher)) {
            await privateFile(launcher);
            if (sha256(await fs.readFile(launcher)) !== sha256(await fs.readFile(path.join(bootstrap, 'launcher'))))
                throw Error('Owned launcher was changed; retain it for explicit repair');
        }
        else {
            await fs.copyFile(path.join(bootstrap, 'launcher'), launcher, fs.constants.COPYFILE_EXCL);
            await fs.chmod(launcher, 0o500);
        }
        if (oldBinding?.payloadId === manifest.payloadId && !removed) {
            const observed = await runInstallationCommand({ home, ownerId: journal.id, payloadId: manifest.payloadId, kind: 'stable-health' });
            const health = JSON.parse(observed.stdout);
            if (health.payloadId !== manifest.payloadId || health.installed !== 'matching-manifest' || health.activation?.id !== journal.id)
                throw Error('Repeated activation lacks actual current installed identity');
            await handshake(home, manifest.payloadId, journal.id + '-repeat');
            await writeOwnedJson(path.join(home, 'controller.json'), { ...oldControllerMarker, installation: { format: 1, state: 'active' } });
            await checkpoint(home, journal, 'COMMITTED');
            await archive(home, journal, 'committed-repeat');
            return {
                active: true, payloadId: manifest.payloadId, unchanged: true, installedHandshake: 'passed',
                liveEligibility: 'not-established-by-installation'
            };
        }
        requireDatabaseFile(p.live, initial);
        const snapshot = await backupOwnedDatabase(p.live, p.snapshot);
        if (snapshot.exists !== journal.hadDatabase)
            throw Error('Database changed during activation backup');
        journal.snapshotSha256 = snapshot.sha256;
        await checkpoint(home, journal, 'SNAPSHOT');
        if (snapshot.exists) {
            await fs.copyFile(p.snapshot, p.clone, fs.constants.COPYFILE_EXCL);
            await fs.chmod(p.clone, 0o600);
        }
        else {
            const db = new DatabaseSync(p.clone);
            db.close();
            await fs.chmod(p.clone, 0o600);
        }
        const migration = await candidateCommand(home, manifest.payloadId, 'migrate.js', [p.clone]);
        await writeOwnedJson(path.join(p.directory, 'migration.json'), JSON.parse(migration.stdout));
        await handshake(home, manifest.payloadId, journal.id + '-candidate');
        requireClosedDatabase(p.clone);
        const clone = await measureDatabase(p.clone);
        journal.cloneSha256 = clone.sha256;
        await checkpoint(home, journal, 'VERIFIED');
        // Flush old WAL under the sole owner before renaming the main database. No new task can enter.
        requireDatabaseFile(p.live, initial);
        if (initial) {
            const db = new DatabaseSync(p.live);
            try {
                const result = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
                if (result && Object.values(result)[0] !== 0)
                    throw Error('Live database checkpoint busy; refuse promotion');
            }
            finally {
                db.close();
            }
        }
        requireClosedDatabase(p.live);
        const original = initial ? await measureDatabase(p.live) : undefined;
        if (original) journal.originalSha256 = original.sha256;
        await checkpoint(home, journal, 'PROMOTING_DB');
        if (original) await moveDatabase(p.live, p.original, original.stat);
        await moveDatabase(p.clone, p.live, clone.stat);
        await syncDirectory(path.dirname(p.live));
        await syncDirectory(p.directory);
        journal.databasePromoted = true;
        await checkpoint(home, journal, 'DB_PROMOTED');
        const manifestFile = path.join(home, 'manifests', manifest.payloadId + '.json'),
            binding: Binding = {
                format: 1, payloadId: manifest.payloadId, manifestSha256: sha256(await fs.readFile(manifestFile)),
                generation: (oldBinding?.generation ?? 0) + 1, previous: oldBinding?.payloadId ?? null
            };
        await writeOwnedJson(path.join(home, 'binding.json'), binding);
        await checkpoint(home, journal, 'BOUND');
        await handshake(home, manifest.payloadId, journal.id + '-bound');
        const stable = await runInstallationCommand({ home, ownerId: journal.id, payloadId: manifest.payloadId, kind: 'stable-health' });
        const observation = JSON.parse(stable.stdout);
        if (observation.payloadId !== manifest.payloadId || observation.installed !== 'matching-manifest')
            throw Error('Bound installed assets not observed');
        await writeOwnedJson(path.join(home, 'controller.json'), { ...oldControllerMarker, installation: { format: 1, state: 'active' } });
        await checkpoint(home, journal, 'COMMITTED');
        await archive(home, journal, 'committed');
        return {
            active: true, payloadId: manifest.payloadId, generation: binding.generation, source: staged.version, preAdmissionSnapshot: snapshot,
            installedHandshake: 'passed', liveEligibility: 'not-established-by-installation'
        };
    }
    catch (error) {
        if (journal && journal.phase !== 'COMMITTED') {
            journal.failure = (error as Error).message;
            try {
                await writeOwnedJson(journalFile(home), journal);
                await restoreBeforeAdmission(home, journal);
            }
            catch (recovery) {
                throw new AggregateError([error, recovery], 'Activation failed and remains undecided. ' + String(error) + ' · ' + String(recovery),
                    { cause: error });
            }
        }
        throw error;
    }
    finally {
        await release();
    }
}
