import { effective, hash } from './change-files.js';
import type { Manifest } from './capture.js';
import type { Store } from './store.js';
import type { EvidenceVersion } from './verification-strategies.js';
import type { GitFile, IntegrationResult, ProjectionResult } from '../effects/types.js';
import { readSourcePublication, registeredSourcePull } from './integration-start.js';

interface NativeProjection {
    baseVersion: string;
    targetId: string;
    basisCommit: string;
    headCommit: string;
    integrationCommit: string;
    tree: string;
    receiptId: string;
    sourceAdvancement?: string;
}
interface Version extends EvidenceVersion {
    work: string;
    kind: string;
    predecessor: string | null;
    data: EvidenceVersion['data'] & {
        derived?: string;
        producer?: string;
        native?: NativeProjection;
    };
}
interface ReceiptRow {
    id: string;
    sequence: number;
    operation: string;
    kind: string;
    data: string;
}
export interface ProjectionRoot {
    candidate: string;
    digest: string;
    predecessor: string;
    predecessorDigest: string;
    operation: string;
    projectionReceipt: string;
    projectionReceiptHash: string;
    integrationReceipt: string;
    integrationReceiptHash: string;
    tree: string;
    sourceAdvancement?: { id: string; hash: string; runId: string; prior: string; base: string; head: string };
}
export interface ScopeBaseView {
    baseId: string;
    baseDigest: string;
    peerReceivers?: PeerReceiver[];
    proof: {
        kind: 'native-administrative-elision/v1' | 'native-synchronized-source/v1';
        roots: ProjectionRoot[];
        lineageDigest: string;
        omittedEntries: number;
    };
}
type StoreRead = Pick<Store, 'one' | 'all'>;
type VersionReader = (id: string) => Version;
interface PeerReceiver {
    previousOperationId: string;
    before: readonly GitFile[];
    after: readonly GitFile[];
    author: Manifest;
}

const administrative = (name: string) => name === '.git' || name.startsWith('.git/');
function selectEntries(manifest: Manifest, administration: boolean) {
    return {
        files: manifest.files.filter(file => administrative(file.path) === administration),
        directories: manifest.directories.filter(directory => administrative(directory.path) === administration),
        dependencyLinks: (manifest.dependencyLinks ?? []).filter(link => administrative(link.path) === administration),
    };
}
function entryIdentity(manifest: Manifest, administration: boolean) {
    // Effective identity reads only these entries, not capture bookkeeping.
    return hash(effective(selectEntries(manifest, administration) as Manifest));
}
function hasAdministration(manifest: Manifest) {
    return [...manifest.files, ...manifest.directories, ...(manifest.dependencyLinks ?? [])]
        .some(entry => administrative(entry.path));
}
function candidateAncestry(work: string, base: Version, candidate: Version, version: VersionReader) {
    const chain: Version[] = [];
    const seen = new Set<string>();
    let node = candidate;
    while (node.id !== base.id) {
        if (seen.has(node.id) || node.work !== work || node.kind !== 'candidate')
            throw Error('Native scope projection ancestry unavailable');
        seen.add(node.id);
        chain.push(node);
        if (!node.predecessor) {
            if (chain.some(value => value.data.derived))
                throw Error('Native scope projection ancestry lacks original BASE');
            break;
        }
        node = version(node.predecessor);
    }
    return chain;
}
function matchingProjectionReceipts(store: StoreRead, projected: Version, previous: Version, base: Version, integration: ReceiptRow | undefined) {
    const native = projected.data.native;
    const receipts: ReceiptRow[] = integration && Number.isSafeInteger(integration.sequence) && integration.sequence > 0
        ? store.all("SELECT rowid AS sequence,* FROM effect_receipts WHERE operation=? AND kind='projection' AND rowid<? ORDER BY rowid",
            projected.data.producer!, integration.sequence)
        : [];
    // Parse every prior receipt before selecting the oldest match. Later malformed
    // prior records must still refuse; receipts after integration cannot rewrite it.
    return receipts.filter(row => {
        const result: ProjectionResult = JSON.parse(row.data);
        const receipt = result.kind === 'projected' ? result.receipt : undefined;
        return Number.isSafeInteger(row.sequence) && row.sequence > 0 && row.sequence < integration!.sequence &&
            result.kind === 'projected' && receipt?.operationId === projected.data.producer &&
            receipt!.sourceVersions?.base === base.id && receipt!.sourceVersions?.candidate === previous.id &&
            receipt!.sourceDigests?.base === base.hash && receipt!.sourceDigests?.candidate === previous.hash &&
            receipt!.basisCommit === native?.basisCommit && receipt!.projectedCommit === native?.headCommit &&
            receipt!.projectedTree === native?.tree;
    });
}
function manifestFiles(manifest: Manifest) {
    return manifest.files.map(file => ({ path: file.path, sha256: file.sha256, executable: file.effectiveMode & 0o111 }))
        .sort((a, b) => a.path.localeCompare(b.path));
}
function integrationFiles(result: Extract<IntegrationResult, { kind: 'candidate' }>) {
    if (!Array.isArray(result.files)) return null;
    return result.files.map(file => {
        if (!['100644', '100755'].includes(file.mode))
            throw Error('Native scope projection regular-file profile unavailable');
        return { path: file.path, sha256: file.sha256, executable: Number.parseInt(file.mode, 8) & 0o111 };
    }).sort((a, b) => a.path.localeCompare(b.path));
}

function synchronizedSourceEntries(store: StoreRead, projected: Version, previous: Version, operation: any,
    integration: ReceiptRow, result: Extract<IntegrationResult, { kind: 'candidate' }>) {
    const receipt: ReceiptRow | undefined = store.one(`SELECT rowid AS sequence,id,operation,kind,
        CASE WHEN length(CAST(data AS BLOB))<=1048576 THEN data END AS data FROM effect_receipts WHERE id=?`, projected.data.native!.sourceAdvancement!);
    if (!receipt?.data || receipt.operation !== operation.id || receipt.kind !== 'source-publication-advancement' || receipt.sequence <= integration.sequence)
        throw Error('Exact synchronized source receipt unavailable');
    const advanced = JSON.parse(receipt.data), op = JSON.parse(operation.data);
    const run = store.one(`SELECT work,phase,reservation,CASE WHEN length(CAST(data AS BLOB))<=65536 THEN data END AS data FROM runs WHERE id=?`,
        advanced.runId);
    const runData = typeof run?.data === 'string' && JSON.parse(run.data);
    const pull = registeredSourcePull(store, operation.target, operation.work, { id: advanced.mergeTargetId, observationId: advanced.mergeObservationId });
    const previousPublication = readSourcePublication(store, operation.work, operation.target, advanced.previousOperationId);
    const synced = advanced.synchronization;
    if (op.kind !== 'github-existing-ref' || op.previousOperationId !== advanced.previousOperationId ||
        op.sourceMergeTarget?.id !== advanced.mergeTargetId || op.sourceMergeTarget.observationId !== advanced.mergeObservationId ||
        previousPublication.grantId !== operation.grant_id || previousPublication.commit !== advanced.previousCommit ||
        previousPublication.fingerprint !== advanced.previousPublicationFingerprint || previousPublication.fingerprint !== op.previousPublicationFingerprint ||
        advanced.mergeTargetId !== pull.id || advanced.readIdentity?.ref !== pull.headRef || advanced.baseIdentity?.ref !== pull.baseRef ||
        synced?.oldHead !== advanced.previousCommit || synced.base !== advanced.baseIdentity?.commit || synced.currentHead !== advanced.currentCommit ||
        synced.tree !== advanced.currentTree || advanced.readIdentity?.commit !== advanced.currentCommit || result.expectedBase !== advanced.currentCommit ||
        !Array.isArray(advanced.files) || !Array.isArray(synced.commands) || !synced.commands.length ||
        run?.work !== operation.work || run.phase !== 'SETTLED' || run.reservation !== 'consumed' || runData?.kind !== 'native-effect' ||
        runData.operationId !== operation.id || runData.cleanup !== 'removed' ||
        runData.sourcePublicationAdvancement?.id !== receipt.id || runData.sourcePublicationAdvancement.hash !== hash(advanced))
        throw Error('Synchronized source correspondence with original publication, PR base or settled proof unavailable');

    const peer: PeerReceiver = {
        previousOperationId: advanced.previousOperationId, before: previousPublication.integration.files,
        after: advanced.files, author: previous.data.manifest
    };
    return {
        peer, proof: {
            id: receipt.id, hash: hash(receipt.data),
            runId: advanced.runId, prior: advanced.previousCommit, base: synced.base, head: advanced.currentCommit
        }
    };
}

/** Read immutable ancestry and receipts. Current operation phase cannot rewrite a historical projection. */
export function nativeAdministrativeScopeView(store: StoreRead, work: string, base: Version, candidate: Version, version: VersionReader,
    ordinarySatisfied = false): ScopeBaseView | undefined {
    if (base.work !== work || base.kind !== 'base' || candidate.work !== work || candidate.kind !== 'candidate')
        throw Error('Scope projection selected versions belong to another work or kind');
    const administration = hasAdministration(base.data.manifest);
    const chain = candidateAncestry(work, base, candidate, version);
    const projections = chain.filter(value => value.data.derived).reverse();
    if (!projections.length) return undefined;
    const synchronized = projections.some(value => !!value.data.native?.sourceAdvancement);
    if (!administration && !synchronized) {
        if (projections.every(value => value.data.derived === 'base-integration' ||
            ordinarySatisfied && value.data.derived === 'publication-projection')) return undefined;
        throw Error('Unqualified native context projection requires original evidence inspection; no author repair inferred');
    }

    const roots: ProjectionRoot[] = [], peerReceivers: PeerReceiver[] = [];
    for (const projected of projections) {
        if (!administration && synchronized && !projected.data.native?.sourceAdvancement &&
            ['base-integration', 'publication-projection'].includes(projected.data.derived!)) continue;
        const previous = version(projected.predecessor!);
        const native = projected.data.native;
        const operation = store.one('SELECT * FROM effect_operations WHERE id=? AND work=?', projected.data.producer!, work);
        const integration: ReceiptRow | undefined = native && store.one('SELECT rowid AS sequence,* FROM effect_receipts WHERE id=?', native.receiptId);
        const result: IntegrationResult | undefined = integration && JSON.parse(integration.data);
        if (projected.data.derived !== 'publication-projection' || previous.kind !== 'candidate' || previous.work !== work ||
            !operation || operation.work !== work || !native || operation.target !== native.targetId || native.baseVersion !== base.id ||
            !integration || integration.operation !== operation.id || integration.kind !== 'integration' ||
            result?.kind !== 'candidate' || result.tree !== native.tree || result.commit !== native.integrationCommit ||
            result.head !== native.headCommit)
            throw Error('Native scope projection receipt correspondence unavailable');
        const source = native.sourceAdvancement ? synchronizedSourceEntries(store, projected, previous, operation, integration, result) : undefined;
        const projection = source ? undefined : matchingProjectionReceipts(store, projected, previous, base, integration)[0];
        if (!source && !projection)
            throw Error('Native scope projection receipt correspondence unavailable');
        if (hash(manifestFiles(projected.data.manifest)) !== hash(integrationFiles(result)) ||
            (projected.data.manifest.dependencyLinks?.length ?? 0) ||
            !source && entryIdentity(previous.data.manifest, false) !== entryIdentity(projected.data.manifest, false) ||
            projected.data.manifest.files.some(file => administrative(file.path)) ||
            projected.data.manifest.directories.some(directory => administrative(directory.path)))
            throw Error('Native scope projection is not an exact administrative elision');
        if (administration && !roots.length && (!base.data.manifest.directories.some(directory => directory.path === '.git') ||
            entryIdentity(base.data.manifest, true) !== entryIdentity(previous.data.manifest, true)))
            throw Error('Native scope projection cannot hide an authored administrative change');
        if (roots.length && (previous.data.manifest.files.some(file => administrative(file.path)) ||
            previous.data.manifest.directories.some(directory => administrative(directory.path))))
            throw Error('Native scope projection cannot hide recreated administration');

        if (source) peerReceivers.push(source.peer);
        roots.push({
            candidate: projected.id, digest: projected.hash,
            predecessor: previous.id, predecessorDigest: previous.hash, operation: operation.id,
            projectionReceipt: projection?.id ?? source!.proof.id, projectionReceiptHash: projection ? hash(projection.data) : source!.proof.hash,
            integrationReceipt: integration.id, integrationReceiptHash: hash(integration.data), tree: native.tree,
            ...(source ? { sourceAdvancement: source.proof } : {}),
        });
    }
    return {
        baseId: base.id, baseDigest: base.hash, ...(synchronized ? { peerReceivers } : {}),
        proof: {
            kind: synchronized ? 'native-synchronized-source/v1' : 'native-administrative-elision/v1', roots,
            lineageDigest: hash(chain.map(value => [value.id, value.hash, value.predecessor])),
            omittedEntries: base.data.manifest.files.filter(file => administrative(file.path)).length
                + base.data.manifest.directories.filter(directory => administrative(directory.path)).length,
        },
    };
}

type ScopeEntry = { kind: 'file'; entry: Manifest['files'][number] } | { kind: 'directory'; entry: Manifest['directories'][number] } |
{ kind: 'link'; entry: NonNullable<Manifest['dependencyLinks']>[number] };
function manifestEntries(manifest: Pick<Manifest, 'files' | 'directories' | 'dependencyLinks'>) {
    return new Map<string, ScopeEntry>([
        ...manifest.files.map(entry => [entry.path, { kind: 'file', entry }] as const),
        ...manifest.directories.map(entry => [entry.path, { kind: 'directory', entry }] as const),
        ...(manifest.dependencyLinks ?? []).map(entry => [entry.path, { kind: 'link', entry }] as const),
    ]);
}
function gitEntries(files: readonly GitFile[]) {
    const entries = new Map<string, ScopeEntry>();
    for (const file of files) {
        if (administrative(file.path) || !['100644', '100755'].includes(file.mode) || !/^[a-f0-9]{64}$/u.test(file.sha256) ||
            !Number.isSafeInteger(file.size) || file.size < 0 || entries.has(file.path))
            throw Error('Exact synchronized Git tree file census unavailable');
        const mode = Number.parseInt(file.mode, 8) & 0o777, effectiveMode = 0o600 | (mode & 0o111);
        entries.set(file.path, { kind: 'file', entry: { path: file.path, sha256: file.sha256, size: file.size, mode, effectiveMode } });
        let parent = file.path;
        while (parent.includes('/')) {
            parent = parent.slice(0, parent.lastIndexOf('/'));
            if (entries.get(parent)?.kind === 'file')
                throw Error('Synchronized Git tree has a file/directory collision');
            entries.set(parent, { kind: 'directory', entry: { path: parent, mode: 0o700, effectiveMode: 0o700 } });
        }
    }
    return entries;
}
function compareEntry(entry?: ScopeEntry) {
    return entry?.kind === 'file' ? ['file', entry.entry.sha256, entry.entry.effectiveMode & 0o111] :
        entry?.kind === 'directory' ? ['directory', entry.entry.effectiveMode] : entry?.kind === 'link' ? ['link', entry.entry.target] : null;
}

/** Virtual comparison input only. The original captured BASE and actual candidate stay unchanged. */
export function administrativeScopeBaseline(base: Manifest, peerReceivers?: ScopeBaseView['peerReceivers'], unchangedPaths: readonly string[] = []) {
    const result = structuredClone(base);
    const selected = selectEntries(base, false);
    result.files = selected.files;
    result.directories = selected.directories;
    if (peerReceivers) {
        const entries = manifestEntries(selected), snapshots = new Map<string, Map<string, ScopeEntry>>(), unchanged = new Set(unchangedPaths);
        for (const receiver of peerReceivers) {
            const before = snapshots.get(receiver.previousOperationId) ?? gitEntries(receiver.before);
            const after = gitEntries(receiver.after), author = manifestEntries(receiver.author);
            snapshots.set(receiver.previousOperationId, after);
            for (const name of new Set([...before.keys(), ...after.keys()])) {
                if (unchanged.has(name)) continue;
                const expected = hash(compareEntry(before.get(name))), next = after.get(name);
                if (expected === hash(compareEntry(next)) || expected !== hash(compareEntry(entries.get(name))) ||
                    expected !== hash(compareEntry(author.get(name)))) continue;
                if (next) entries.set(name, next);
                else entries.delete(name);
            }
        }
        const ordered = [...entries].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);
        result.files = ordered.flatMap(value => value.kind === 'file' ? [value.entry] : []);
        result.directories = ordered.flatMap(value => value.kind === 'directory' ? [value.entry] : []);
    }
    if (base.dependencyLinks) result.dependencyLinks = selected.dependencyLinks;
    result.entries = result.files.length + result.directories.length + (result.dependencyLinks?.length ?? 0);
    result.bytes = result.files.reduce((sum, file) => sum + file.size, 0)
        + (result.dependencyLinks ?? []).reduce((sum, link) => sum + Buffer.byteLength(link.target), 0);
    const { digest: _digest, passes: _passes, ...input } = result;
    result.digest = hash(input);
    return result;
}
