// Candidate admission uses synthetic manifests and a real store. The nit
// path also exercises capture on the host filesystem.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {effective, freeze, delta, hash} from '../../dist/controller/change-files.js';
import {protectedEntryChanges, projectProtection} from '../../dist/controller/protection.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const file = (p, sha = 'a', mode = 0o644) => ({path: p, sha256: sha, effectiveMode: mode});
const manifest = (files, directories = []) => ({files, directories: directories.map(p => ({path: p}))});

test('rename-and-recreate, removal, exec and kind changes under a protected path are reported', () => {
    const before = manifest([file('a/b/secret.txt', 's1'), file('a/other.txt')], ['a', 'a/b']);
    assert.deepEqual(protectedEntryChanges(['a/b/secret.txt'], before, manifest([file('a/b/secret.txt', 's2'), file('z/b/secret.txt', 's1'), file('a/other.txt')], ['a', 'a/b', 'z', 'z/b'])),
        [{path: 'a/b/secret.txt', change: 'content'}]);
    assert.deepEqual(protectedEntryChanges(['a/b/secret.txt'], before, manifest([file('a/other.txt')], ['a', 'a/b'])), [{path: 'a/b/secret.txt', change: 'removed'}]);
    assert.deepEqual(protectedEntryChanges(['a/b/secret.txt'], before, manifest([file('a/b/secret.txt', 's1', 0o755), file('a/other.txt')], ['a', 'a/b'])), [{path: 'a/b/secret.txt', change: 'exec'}]);
    assert.deepEqual(protectedEntryChanges(['a/b'], before, manifest([file('a/b'), file('a/other.txt')], ['a'])),
        [{path: 'a/b', change: 'kind'}, {path: 'a/b/secret.txt', change: 'removed'}]);
});

test('an ordinary change beside a protected path is allowed', () => {
    const before = manifest([file('a/b/secret.txt'), file('a/other.txt', 'o1')], ['a', 'a/b']);
    assert.deepEqual(protectedEntryChanges(['a/b/secret.txt'], before, manifest([file('a/b/secret.txt'), file('a/other.txt', 'o2'), file('a/new.txt')], ['a', 'a/b'])), []);
    assert.deepEqual(protectedEntryChanges([], before, manifest([])), []);
});

test('alias spellings of a protected name are matched by normalized key', () => {
    const before = manifest([file('config/secret.json'), file('café.txt', 'c1')], ['config']);
    assert.deepEqual(protectedEntryChanges(['config/secret.json'], before, manifest([file('config/secret.json'), file('config/SECRET.json', 'x'), file('café.txt', 'c1')], ['config'])),
        [{path: 'config/SECRET.json', change: 'added'}]);
    assert.deepEqual(protectedEntryChanges(['café.txt'], before, manifest([file('config/secret.json'), file('café.txt', 'c2')], ['config'])),
        [{path: 'café.txt', change: 'added'}, {path: 'café.txt', change: 'removed'}]);
    assert.deepEqual(protectedEntryChanges(['config/secret.json'], before, manifest([file('config/secret.json'), file('café.txt', 'c1'), file('Config2/secret.json')], ['config', 'Config2'])), []);
});

test('only the authoring scope may be writable; the others stay read-only', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const calls = [];
    for (const name of ['src/controller/change-core.ts', 'src/controller/controller.ts', 'src/controller/ordinary.ts']) {
        const tree = ts.createSourceFile(name, await fs.readFile(path.join(root, name), 'utf8'), ts.ScriptTarget.Latest, true);
        const visit = node => {
            if (ts.isAwaitExpression(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(tree) === 'createScope') {
                const options = node.expression.arguments[0];
                const readOnly = options && ts.isObjectLiteralExpression(options) &&
                    options.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(tree) === 'readOnlyWork');
                calls.push([name, readOnly ? readOnly.initializer.getText(tree) : undefined]);
            }
            ts.forEachChild(node, visit);
        };
        visit(tree);
    }
    assert.deepEqual(calls.map(([, mode]) => mode).sort(), ['!writable', 'true', 'true', 'true'], JSON.stringify(calls));
    assert.deepEqual(calls.find(([, mode]) => mode === '!writable')[0], 'src/controller/change-core.ts');
});

async function protectedNit(t, legacy = false) {
    const root = await temporaryDirectory('protected-nit');
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const home = path.join(root, 'home'), original = path.join(root, 'original'), patched = path.join(root, 'patched');
    await fs.mkdir(path.join(home, 'inputs'), {recursive: true});
    await fs.mkdir(original); await fs.mkdir(patched);
    await fs.writeFile(path.join(original, 'doc.md'), 'teh cat\n');
    await fs.writeFile(path.join(patched, 'doc.md'), 'the cat\n');
    if (legacy) for (const base of [original, patched]) {
        await fs.mkdir(path.join(base, 'a'));
        await fs.mkdir(path.join(base, 'z'));
    }
    const before = await freeze(original, path.join(root, 'before'), {}), after = await freeze(patched, path.join(root, 'after'), {});
    if (legacy) for (const capture of [before, after]) {
        capture.manifest.directories.reverse();
        capture.digest = hash(effective(capture.manifest));
    }
    const s = new Store(':memory:');
    t.after(() => s.close());
    s.run('INSERT INTO projects(id,root,profile,execution_policy) VALUES(?,?,?,?)', 'P', original, '{}', JSON.stringify({version: 1, revision: 1, protectedPaths: [legacy ? 'a' : 'doc.md'], sourceEventId: 'E'}));
    s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S', null, '{}', 'Owner request');
    s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'W', 'P', 'S', null, 'W', 'ACTIVE', 1, 1, null, '{}');
    const verification = {checks: [{id: 'doc', fixturePaths: ['doc.md']}], reviewRoles: []};
    for (const [id, kind, data, artifact, digest] of [['K', 'contracts', {}], ['B', 'base', {manifest: before.manifest}], ['PL', 'plan', {plan: {verification}}], ['V', 'verification', {verification}], ['C0', 'candidate', {manifest: before.manifest}, path.join(root, 'before'), before.digest]])
        s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', id, 'W', kind, null, artifact ?? null, digest ?? hash(id), JSON.stringify(data));
    const binding = projectProtection(s, 'P');
    for (const id of ['J', 'RV']) {
        s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', id + 'Run', 'W', 1, 1, 'SETTLED', 'fixture', 'consumed', JSON.stringify({kind: 'governed-role', projectProtection: binding}));
        s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', id, 'W', id + 'Run', id === 'J' ? 'adjudicator' : 'reviewer', 1, 'COMPLETE', 'none', JSON.stringify({inputVersions: {base: 'B', candidate: 'C0', contracts: 'K', requirements: null, plan: 'PL', verification: 'V'}}));
    }
    s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)', 'O', 'RV', '{}', 'usable', '{}');
    s.run('INSERT INTO finding_occurrences VALUES(?,?,?,?,?)', 'F1', 'O', 0, 'W', JSON.stringify({finding: {mechanicalPatch: {path: 'doc.md', oldText: 'teh', newText: 'the'}}}));
    s.run('INSERT INTO obligations VALUES(?,?,?)', 'F1', 'W', JSON.stringify({kind: 'finding', occurrence: 'F1', state: 'pending'}));
    const difference = delta(before.manifest, after.manifest);
    const nit = {beforeCandidate: 'C0', beforeDigest: before.digest, afterDigest: after.digest, deltaHash: hash(difference), consumerCheckIds: ['doc'], artifact: path.join(root, 'after'), manifest: after.manifest, delta: difference, occurrences: ['F1'], patches: [], authorization: 'J', originalReview: {review: 'RV'}};
    s.run('INSERT INTO change_state VALUES(?,?,?,?,?,?,?,?)', 'W', 'NIT_AUTHORIZED', 'B', 'C0', 'PL', 'V', 1, JSON.stringify({contractsVersion: 'K', selection: {review: 'RV'}, pendingNit: nit, blocked: [], nextAction: 'confirmNit'}));
    const core = new ChangeCore({store: s, sourceImpacts: () => [], assertOpen() {}, options: {installationHome: home}});
    core.inspect = work => ({phase: core.row(work).phase, blocked: core.row(work).data.blocked});
    core.strategies = () => undefined;
    return {s, core, home};
}

test('a nit aimed at a protected path is no nit and creates nothing on the host', async t => {
    const f = await protectedNit(t);
    assert.equal(await f.core.nitPreview('W'), null);
    assert.deepEqual(await fs.readdir(path.join(f.home, 'inputs')), []);
});

test('a retained nit authorization that changes a protected path is void, not a candidate', async t => {
    const f = await protectedNit(t);
    f.core.checksInner = async () => assert.fail('A protected nit must not reach checks');
    await f.core.confirmInner({workId: 'W'});
    const r = f.core.row('W');
    assert.equal(r.phase, 'REPAIR_REQUIRED');
    assert.equal(r.candidate, 'C0');
    assert.equal(r.data.pendingNit, null);
    assert.equal(f.s.all("SELECT id FROM change_versions WHERE kind='candidate'").length, 1);
});

test('an unchanged legacy nit with a differently ordered directory manifest reaches checks', async t => {
    const f = await protectedNit(t, true);
    let checked = false;
    f.core.checksInner = async () => { checked = true; throw Error('Stop after observing the selected candidate'); };
    await f.core.confirmInner({workId: 'W'});
    const r = f.core.row('W');
    assert.equal(checked, true, JSON.stringify(r.data.blocked));
    assert.notEqual(r.candidate, 'C0');
    assert.equal(f.core.version(r.candidate).hash, r.data.pendingNit.afterDigest);
});
