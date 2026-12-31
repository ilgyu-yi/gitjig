import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { localFixtureGit } from '../helpers/local-git.mjs';
import { openController } from '../../dist/controller/index.js';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { cleanupFixture, scripted, withValueCases } from './effect-fixture.mjs';

const inventory = ['consumer.cjs', 'check.cjs'];
const ref = 'refs/heads/main';

export async function localIntegration(t, {
    capacityLimit, delta = ['consumer.cjs'], home: installedHome, projectId = 'P',
} = {}) {
    const runtimeProfile = configuredRuntimeProfile();
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'effect-core-'));
    const { git, gitBinary } = await localFixtureGit(root);
    const home = installedHome ?? path.join(root, 'home');
    const source = path.join(root, 'source'), seed = path.join(root, 'seed');
    const previousTemp = process.env.TMPDIR;
    let c;
    t.after(async () => {
        try {
            if (c && installedHome) await c.close();
            else if (c) await cleanupFixture(c, root, t.passed);
            else t.diagnostic('Retained incomplete integration fixture ' + root);
        } finally {
            if (previousTemp === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = previousTemp;
        }
    });

    async function reopen(delegations = {}) {
        await c?.close();
        c = await openController({
            installationHome: home, runtimeProfile, effectsProfile: { gitBinary }, capacityLimit, ...delegations,
        });
        return c;
    }
    async function addReceiver(name) {
        const receiver = path.join(root, name);
        await git('init', '--bare', receiver);
        await git('-C', seed, 'push', receiver, 'HEAD:' + ref);
        const { targetId } = await c.registerLocalTarget({
            projectId, path: receiver, ref, basisCommit, publicationInventory: inventory,
            authorizedDeltaPaths: delta,
        });
        return { receiver, targetId };
    }

    // Keep the user's independent edit apart from the change that goes to the receiver.
    const initial = '// User local choice: 10\n' + Array.from({ length: 8 }, (_, i) => '// Context ' + i + '\n').join('') +
        'module.exports=2;\n';
    const dirty = initial.replace('choice: 10', 'choice: 11');
    const checker = withValueCases("console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n");
    for (const dir of [source, seed]) {
        await fs.mkdir(dir);
        await fs.writeFile(path.join(dir, 'consumer.cjs'), dir === source ? dirty : initial);
        await fs.writeFile(path.join(dir, 'check.cjs'), checker);
    }
    await git('init', '--initial-branch=main', seed);
    await git('-C', seed, 'add', ...inventory);
    await git('-C', seed, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial consumer');
    const basisCommit = (await git('-C', seed, 'rev-parse', 'HEAD')).trim();
    await reopen();
    process.env.TMPDIR = path.join(home, 'artifacts');
    await c.registerProject({ id: projectId, sourceRoot: source });
    return {
        c, root, home, projectId, git, gitBinary, seed, source, initial, dirty, basisCommit, reopen, addReceiver,
        ...await addReceiver('receiver.git'),
    };
}

export async function prepareReviewedIntegration({ c, git, projectId, receiver, basisCommit, targetId, initial }) {
    const model = scripted();
    const { workId } = await c.beginChange({
        projectId, request: 'Export3; publish only agent delta, keep user local edit local',
        executionLimit: 64, resolutionLimit: 16,
    });
    const ready = await c.driveChange({ workId, model });
    assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
    await assert.rejects(c.prepareIntegration({ workId, targetId, model }), /No actual current owner grant/);
    c.delegateIntegration({ workId, targetId, mode: 'ordinary', operationLimit: 4 });
    const prepared = await c.prepareIntegration({ workId, targetId, model });
    assert.equal(prepared.phase, 'RESERVED', JSON.stringify(prepared));

    const derived = c.inspectChange(workId);
    assert.notEqual(derived.candidateVersion, ready.candidateVersion);
    const passingCheck = view => view.checks.find(r => r.candidate === view.candidateVersion && r.status === 'pass');
    const originalCases = passingCheck(ready), derivedCases = passingCheck(derived);
    assert.ok(derivedCases);
    assert.equal(derivedCases.data.caseResults.complete, true);
    assert.equal(derivedCases.data.parsed.value.cases.length, 2);
    assert.notEqual(originalCases.data.caseDescriptor.cases[0].inputDigest, derivedCases.data.caseDescriptor.cases[0].inputDigest);
    assert.ok(derived.launches.some(l => l.role === 'reviewer' && l.data.inputVersions.candidate === derived.candidateVersion));
    const rootView = derived.versions.find(v => v.id === derived.candidateVersion);
    assert.equal(await fs.readFile(path.join(rootView.artifact, 'consumer.cjs'), 'utf8'), initial.replace('exports=2', 'exports=3'));
    assert.equal((await git('--git-dir=' + receiver, 'rev-parse', ref)).trim(), basisCommit);
    return { workId, model, prepared, derived };
}
