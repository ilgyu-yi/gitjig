// New captures use a stable order. Older captures retain their original digest.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {freeze, materialize, matchesRetained, sameEffectiveCapture, sameCapturePayload, effective, hash} from '../../dist/controller/change-files.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const names = ['README.md', 'package.json', 'a-b', 'a_b', 'a.b', 'B', 'a', '가.txt'];
const bytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

async function tree(t) {
    const root = await temporaryDirectory('capture-order');
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const source = path.join(root, 'source');
    await fs.mkdir(path.join(source, 'dir'), {recursive: true});
    for (const name of names) await fs.writeFile(path.join(source, name), name + '\n');
    await fs.writeFile(path.join(source, 'dir', '가'), 'nested\n');
    return {root, source};
}
/** The order capture used before byte order: localeCompare under the given locale. */
function legacy(manifest, locale) {
    const collator = new Intl.Collator(locale);
    const order = (a, b) => collator.compare(a.path, b.path);
    return {...manifest, files: [...manifest.files].sort(order), directories: [...manifest.directories].sort(order)};
}

test('two processes with different locales capture one tree with one digest, in byte order', async t => {
    const {root, source} = await tree(t);
    const script = `const {freeze}=await import(${JSON.stringify(new URL('../../dist/controller/change-files.js', import.meta.url).href)});const r=await freeze(process.argv[2],process.argv[3],{});console.log(JSON.stringify({locale:Intl.DateTimeFormat().resolvedOptions().locale,digest:r.digest,manifest:r.manifest.digest,files:r.manifest.files.map(f=>f.path)}));`;
    // A script file, not --eval: the capture worker inherits execArgv and cannot start under --input-type.
    const probe = path.join(root, 'probe.mjs');
    await fs.writeFile(probe, script);
    const run = async (locale, index) => JSON.parse((await execute(process.execPath, [probe, source, path.join(root, 'out' + index)],
        {cwd: repository, env: {...process.env, LC_ALL: locale, LANG: locale}, timeout: 30000})).stdout);
    const [korean, english] = [await run('ko_KR.UTF-8', 1), await run('en_US.UTF-8', 2)];
    if (korean.locale === english.locale) return t.skip(`Both child processes resolved locale ${korean.locale}; this host cannot show a locale difference`);
    assert.equal(korean.digest, english.digest);
    assert.equal(korean.manifest, english.manifest);
    assert.deepEqual(korean.files, [...korean.files].sort(bytes));
});

test('a retained version stored in a locale order still materializes; a different tree does not', async t => {
    const {root, source} = await tree(t);
    const current = await freeze(source, path.join(root, 'frozen'), {});
    for (const locale of ['en-US', 'ko-KR']) {
        const stored = legacy(current.manifest, locale), retained = {hash: hash(effective(stored)), manifest: stored};
        assert.notEqual(retained.hash, current.digest, `${locale} order must differ from byte order for this fixture`);
        const target = path.join(root, 'materialized-' + locale);
        const receipt = await materialize(path.join(root, 'frozen'), target, {}, retained);
        assert.equal(receipt.digest, current.digest);
        assert.ok(sameEffectiveCapture(stored, receipt.manifest));
        await assert.rejects(materialize(path.join(root, 'frozen'), path.join(root, 'bare-' + locale), {}, retained.hash), /materialized effective input mismatch/);
    }
    await fs.writeFile(path.join(source, 'a'), 'changed\n');
    const changed = await freeze(source, path.join(root, 'changed'), {});
    const stored = legacy(current.manifest, 'ko-KR');
    assert.equal(matchesRetained(changed, {hash: hash(effective(stored)), manifest: stored}), false);
    // A retained manifest that does not match its own digest is never accepted by content.
    assert.equal(matchesRetained(current, {hash: 'f'.repeat(64), manifest: stored}), false);
});

test('a capture payload stored in a locale order is the same payload', async t => {
    const {root, source} = await tree(t);
    const current = await freeze(source, path.join(root, 'frozen'), {});
    const stored = {...legacy(current.manifest, 'ko-KR'), digest: 'legacy-payload-digest'};
    assert.equal(sameCapturePayload(current.manifest, stored), true);
    assert.equal(sameCapturePayload(current.manifest, {...stored, bytes: stored.bytes + 1}), false);
});

test('no new raw comparison of a fresh capture with a retained digest', async () => {
    // Each allowed comparison relates two digests of the same capture, or falls
    // back to an equivalence helper in the same condition. A new raw
    // comparison needs a deliberate entry here.
    const allowed = [
        {file: 'change-files.ts', comparison: /^receipt\.digest === retained\.hash$/},
        {file: 'context-status.ts', comparison: /^manifest\.digest !== comparison\.captureDigest$/},
        {file: 'local-evidence.ts', comparison: /^(observation\.data\.input|result\.captureRef) !== manifest\.digest$/},
        {file: 'local-candidate.ts', comparison: /^original\.manifest\.digest !== check\.capture$/},
        {file: 'ordinary.ts', comparison: /^manifest\.digest !== retry\.captureDigest$/, condition: /!this\.retainedCaptureMatches\(/},
        {file: 'source-snapshot-proposals.ts', comparison: /^body\.projection\.manifestDigests\.(base|candidate) !== body\.input\.\1\.manifest\.digest$/},
    ];
    const freshDigest = /\b(receipt|actual|materialized|manifest|copied|current)\b!?\.digest$/;
    const retainedDigest = /^[A-Za-z_.!]*\b(receipt|actual|materialized|manifest|copied)\b!?\.digest\b/;
    const equality = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);
    // The whole condition a comparison belongs to: its chain of operators, parentheses and negations.
    const condition = node => {
        while (ts.isBinaryExpression(node.parent) || ts.isParenthesizedExpression(node.parent) || ts.isPrefixUnaryExpression(node.parent))
            node = node.parent;
        return node;
    };
    const directory = path.join(repository, 'src/controller'), offenders = [], used = new Set();
    for (const name of await fs.readdir(directory)) {
        if (!name.endsWith('.ts')) continue;
        const tree = ts.createSourceFile(name, await fs.readFile(path.join(directory, name), 'utf8'), ts.ScriptTarget.Latest, true);
        const text = node => node.getText(tree).replace(/\s+/g, ' ').trim();
        const visit = node => {
            if (ts.isBinaryExpression(node) && equality.has(node.operatorToken.kind) &&
                (freshDigest.test(text(node.left)) || retainedDigest.test(text(node.right)))) {
                const entry = allowed.find(allowance => allowance.file === name && allowance.comparison.test(text(node)) &&
                    (!allowance.condition || allowance.condition.test(text(condition(node)))));
                if (entry) used.add(entry);
                else offenders.push(`${name}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`);
            }
            ts.forEachChild(node, visit);
        };
        visit(tree);
    }
    assert.deepEqual(offenders, []);
    assert.deepEqual(allowed.filter(allowance => !used.has(allowance)).map(allowance => allowance.file), [], 'Every allowance still matches a comparison');
});

test('a failed capture removes the partial copy it created and keeps its error', async t => {
    const {root, source} = await tree(t);
    await fs.writeFile(path.join(source, 'large.bin'), Buffer.alloc(64 * 1024));
    const target = path.join(root, 'partial');
    await assert.rejects(freeze(source, target, {maxBytes: 1024}), error => !/ENOENT/.test(String(error?.message)));
    await assert.rejects(fs.lstat(target), {code: 'ENOENT'});
    // A target that existed before the call is left for its owner.
    const existing = path.join(root, 'existing');
    await fs.mkdir(existing, {mode: 0o700});
    await assert.rejects(freeze(source, existing, {maxBytes: 1024}));
    assert.ok((await fs.lstat(existing)).isDirectory());
});

test('a failed capture preserves a target allocated by another initializer', async t => {
    const {root, source} = await tree(t);
    const target = path.join(root, 'concurrent-target');
    const originalMkdir = fs.mkdir.bind(fs);
    const marker = path.join(target, 'existing.txt');
    let provisioned = false;
    t.mock.method(fs, 'mkdir', async (directory, options) => {
        if (directory === target && !provisioned) {
            provisioned = true;
            await originalMkdir(target, {mode: 0o700});
            await fs.writeFile(marker, 'already allocated');
        }
        return originalMkdir(directory, options);
    });
    await assert.rejects(freeze(source, target, {maxBytes: 1}));
    assert.equal(await fs.readFile(marker, 'utf8'), 'already allocated');
});

test('storage monitoring counts dependency link text once against the same budget as capture', async t => {
    const {ScopeStorageMonitor} = await import('../../dist/execution/scope-storage.js');
    const {root,source} = await tree(t);
    const modules = path.join(source, 'node_modules');
    await fs.mkdir(path.join(modules, 'package'), {recursive:true});
    await fs.writeFile(path.join(modules, 'package', 'example.txt'), 'package contents');
    await fs.symlink('package', path.join(modules, 'alias'));
    const {manifest} = await freeze(source, path.join(root, 'reference'), {});
    assert.equal(manifest.dependencyLinks[0].target,'package');
    for (const maxBytes of [manifest.bytes, manifest.bytes - 1]) {
        const monitor = new ScopeStorageMonitor(source, {maxBytes, maxEntries:manifest.entries}, 0, assert.fail);
        try {
            if (maxBytes === manifest.bytes) await monitor.start();
            else await assert.rejects(monitor.start(), /capture byte limit/);
        } finally { await monitor.stop(); }
    }
});
