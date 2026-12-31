/** Bind an installed feedback run to this checkout's source and emitted files. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const criteria = ['MISSION.md', 'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md'];
const shippingRoots = ['src', 'runtime', 'dist', 'docs'];
const shippingFiles = ['package.json', 'package-lock.json', ...criteria, 'README.md', 'THIRD_PARTY_NOTICES.md'];

function digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function shippingInventory(root) {
    const entries = [];
    function visit(relative) {
        const file = path.join(root, relative);
        const info = fs.lstatSync(file);
        if (info.isSymbolicLink())
            throw Error('Shipping input symlink unsupported');
        if (info.isDirectory()) {
            entries.push([relative, 'directory']);
            for (const name of fs.readdirSync(file).sort())
                visit(relative + '/' + name);
        } else if (info.isFile()) {
            entries.push([relative, 'file', digest(fs.readFileSync(file))]);
        } else {
            throw Error('Special shipping input unsupported');
        }
    }
    for (const relative of [...shippingRoots, ...shippingFiles])
        visit(relative);
    if (fs.existsSync(path.join(root, 'LICENSE')))
        visit('LICENSE');
    return entries;
}

function staleBundle() {
    throw Error('STALE_OR_UNBOUND_BUNDLE: rebuild the explicit bundle from these current shipping inputs/dist/package/lock/criteria before fresh activation');
}

function assertPayload(bundle, manifest, current) {
    const assets = new Map();
    for (const asset of manifest.assets) {
        if (!asset || typeof asset.path !== 'string' || assets.has(asset.path))
            staleBundle();
        assets.set(asset.path, asset);
    }

    // Source participates in the frozen checkout comparison. Only emitted files ship.
    const expected = [];
    for (const [relative, kind, sha256] of current) {
        if (kind !== 'file' || relative === 'src' || relative.startsWith('src/'))
            continue;
        expected.push(relative);
        const asset = assets.get(relative);
        if (asset?.kind !== 'file' || asset.sha256 !== sha256)
            staleBundle();
        if (digest(fs.readFileSync(path.join(bundle, 'payload', relative))) !== sha256)
            staleBundle();
    }
    const actual = manifest.assets
        .filter(asset => asset.kind === 'file' && !asset.path.startsWith('node_modules/'))
        .map(asset => asset.path);
    if (JSON.stringify(expected.sort()) !== JSON.stringify(actual.sort()))
        staleBundle();
}

function assertSource(root, source) {
    if (source?.lockSha256 !== digest(fs.readFileSync(path.join(root, 'package-lock.json'))))
        staleBundle();
    if (JSON.stringify(Object.keys(source.criteria ?? {}).sort()) !== JSON.stringify([...criteria].sort()))
        staleBundle();
    for (const name of criteria) {
        if (source.criteria[name] !== digest(fs.readFileSync(path.join(root, name))))
            staleBundle();
    }
}

export function assertCurrentBundle(root, frozenSourceRoot, receiptFile) {
    if (!frozenSourceRoot || !receiptFile || fs.realpathSync(root) === fs.realpathSync(frozenSourceRoot))
        staleBundle();
    const current = shippingInventory(root);
    if (JSON.stringify(current) !== JSON.stringify(shippingInventory(frozenSourceRoot)))
        staleBundle();

    const { destination, payloadId } = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
    if (typeof destination !== 'string' || !path.isAbsolute(destination) || fs.realpathSync(destination) !== destination)
        staleBundle();
    const manifest = JSON.parse(fs.readFileSync(path.join(destination, 'bundle.json'), 'utf8'));
    // Match the installation inventory identity without loading checkout code before the build.
    if (!Array.isArray(manifest.assets) || manifest.payloadId !== payloadId
        || payloadId !== digest(JSON.stringify(manifest.assets)))
        staleBundle();
    assertPayload(destination, manifest, current);
    assertSource(root, manifest.source);
    return {
        scope: 'Declared frozen source-root provenance + exact current/bundled emitted shipping bytes; not a release/semantic impact oracle',
        bundle: destination, payloadId, shippingInputCount: current.length,
        shippingInputHash: digest(JSON.stringify(current)), sourceRoot: frozenSourceRoot,
    };
}
