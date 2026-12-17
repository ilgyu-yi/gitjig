// A protected entry whose name a read-only --mount cannot carry is refused
// when set, stays readable when already stored, and is refused at scope build
// with guidance. A local Docker client fixture exercises scope preparation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {Store} from '../../dist/controller/store.js';
import {ProjectProtection, projectProtection} from '../../dist/controller/protection.js';
import {createScope} from '../../dist/execution/container-scope.js';

async function project(t, rootName = 'project') {
    const root = await temporaryDirectory('protection-spelling');
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const projectRoot = path.join(root, rootName);
    await fs.mkdir(projectRoot);
    for (const name of ['a"b', 'a\nb', 'plain.txt']) await fs.writeFile(path.join(projectRoot, name), 'x');
    const s = new Store(':memory:');
    t.after(() => s.close());
    s.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)', 'P', projectRoot, '{}');
    return {root, projectRoot, s, protection: new ProjectProtection(s, () => {}, async () => {})};
}

test('new protected entries with a quote or control character are refused with the reason', async t => {
    const f = await project(t);
    for (const name of ['a"b', 'a\nb'])
        await assert.rejects(f.protection.set({projectId: 'P', expectedRevision: 0, protectedPaths: [name]}), /quote or control character/);
    const view = await f.protection.set({projectId: 'P', expectedRevision: 0, protectedPaths: ['plain.txt']});
    assert.deepEqual(view.protectedPaths, ['plain.txt']);
});

async function scopeOptions(f, protectedPaths) {
    const workRoot = f.projectRoot, stateRoot = path.join(f.root, 'runtime');
    await fs.mkdir(stateRoot, {mode: 0o700});
    const calls = path.join(f.root, 'native-calls'), dockerBinary = path.join(f.root, 'docker.mjs');
    await fs.writeFile(dockerBinary, '#!' + process.execPath + '\nimport fs from "node:fs";fs.appendFileSync(' + JSON.stringify(calls) + ',JSON.stringify(process.argv.slice(2))+"\\n");process.exitCode=17;\n', {mode: 0o700});
    return {calls, stateRoot, options: {dockerBinary, dockerContext: 'fixture', image: 'sha256:' + '1'.repeat(64), workRoot, stateRoot, workId: 'owned-work', runId: 'owned-run', protectedPaths}};
}

test('a stored entry with a quote stays readable and the scope build refuses it before Docker', async t => {
    const f = await project(t);
    f.s.run('UPDATE projects SET execution_policy=? WHERE id=?', JSON.stringify({version: 1, revision: 1, protectedPaths: ['a"b'], sourceEventId: 'E1'}), 'P');
    assert.deepEqual(projectProtection(f.s, 'P').protectedPaths, ['a"b']);
    const {calls, stateRoot, options} = await scopeOptions(f, ['a"b']);
    await assert.rejects(createScope(options, () => assert.fail('no creation journal')), /PROTECTED_PATH_UNSUPPORTED: the stored protected path "a\\"b"/);
    assert.deepEqual(await fs.readdir(stateRoot), []);
    await assert.rejects(fs.stat(calls), {code: 'ENOENT'});
});

test("a project directory whose own path has ' or = is not refused by the protected-entry rule", async t => {
    const f = await project(t, "owner's=project");
    const {options} = await scopeOptions(f, ['plain.txt']);
    // The fake engine then fails; the refusal must come from it, not from the spelling rule.
    await assert.rejects(createScope(options), error => !/PROTECTED_PATH_UNSUPPORTED|comma unsupported/.test(String(error?.message)));
});
