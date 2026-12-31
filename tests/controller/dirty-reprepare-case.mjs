import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { configureCreatedAcceptance } from '../../.qualification/controller-acceptance.js';
import { createOwnedAcceptanceSetup } from '../../dist/platform/hosted-context.js';
import { gitFixture, command, git, createdReceiverIdentity } from '../platform/acceptance-git-fixture.mjs';
import { configuredRuntimeProfile } from '../runtime/profile.mjs';
import { scripted, withValueCases } from './effect-fixture.mjs';

const initial = '// User local choice: 10\n' + Array.from({ length: 8 }, (_, i) => '// Context ' + i + '\n').join('') + 'module.exports=2;\n';
const checker = withValueCases("console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n");

export async function exerciseDirtyReprepare(t, { home: installedHome, projectId = 'P' } = {}) {
    const f = await gitFixture();
    let c, setup;
    t.after(() => {
        if (!t.passed) t.diagnostic('Retained receiver at ' + f.gitRoot);
        return f.close({ controller: c, setup, preserve: Boolean(installedHome) || !t.passed });
    });
    const run = (args, input) => command(f.gitRoot, f.receiver, args, input);
    let rows = '';
    for (const [name, value] of Object.entries({ 'consumer.cjs': initial, 'check.cjs': checker, 'README.md': 'Synthetic readme\n' })) {
        const blob = (await run(['hash-object', '-w', '--stdin'], Buffer.from(value))).toString().trim();
        rows += `100644 blob ${blob}\t${name}\n`;
    }
    const tree = (await run(['mktree'], Buffer.from(rows))).toString().trim(),
        basis = (await run(['commit-tree', tree, '-p', f.B], Buffer.from('Synthetic governed fixture basis'))).toString().trim();
    await run(['update-ref', 'refs/heads/main', basis]);
    f.state.native = { command: run };
    const home = installedHome ?? path.join(f.gitRoot, 'controller');
    const source = path.join(f.gitRoot, 'source');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), initial.replace('choice: 10', 'choice: 11'));
    await fs.writeFile(path.join(source, 'check.cjs'), checker);
    await fs.writeFile(path.join(source, 'README.md'), 'Synthetic readme\nOwner-only local note\n');
    const previous = process.env.TMPDIR;
    t.after(() => {
        if (previous === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previous;
    });
    process.env.TMPDIR = path.join(home, 'artifacts');
    setup = await createOwnedAcceptanceSetup({ ...f.setupOptions, ownedHttps: f.ownedHttps });
    const context = await setup.create();
    c = await openController({
        installationHome: home,
        runtimeProfile: configuredRuntimeProfile(),
        effectsProfile: { gitBinary: git }
    });
    await c.registerProject({ id: projectId, sourceRoot: source });
    configureCreatedAcceptance(c, context);
    const model = scripted(),
        { workId } = await c.beginChange({
            projectId,
            request: 'Export3; publish only agent delta and preserve local owner choice in source',
            executionLimit: 64,
            resolutionLimit: 24
        }),
        ready = await c.driveChange({ workId, model });
    assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
    const { targetId } = await c.registerHostedIntegrationTarget({
        projectId,
        ...createdReceiverIdentity(context.target),
        ref: 'refs/heads/main',
        basisCommit: basis,
        publicationInventory: ['consumer.cjs', 'check.cjs', 'README.md'],
        authorizedDeltaPaths: ['consumer.cjs']
    });
    await assert.rejects(c.prepareIntegration({ workId, targetId, model }), /delegation|grant/i);
    assert.equal(f.requests.filter(x => x.path.endsWith('/git-receive-pack')).length, 0);
    c.delegateHostedIntegration({ workId, targetId, mode: 'ordinary', operationLimit: 3 });
    const prepared = await c.prepareIntegration({ workId, targetId, model });
    assert.equal(prepared.phase, 'RESERVED', JSON.stringify(prepared));
    const derived = c.inspectChange(workId);
    assert.notEqual(derived.candidateVersion, ready.candidateVersion);
    assert.ok(derived.checks.some(x => x.candidate === derived.candidateVersion && x.status === 'pass' && x.data.caseResults.complete));
    assert.ok(derived.launches.some(x => x.role === 'reviewer' && x.data.inputVersions.candidate === derived.candidateVersion));
    const peerBlob = (await run(['hash-object', '-w', '--stdin'], Buffer.from('Actual independent peer addition\n'))).toString().trim(),
        oldTree = (await run(['ls-tree', basis])).toString();
    const peerTree = (await run(['mktree'], Buffer.from(oldTree + `100644 blob ${peerBlob}\tpeer.txt\n`))).toString().trim(),
        peer = (await run(['commit-tree', peerTree, '-p', basis], Buffer.from('Independent peer'))).toString().trim();
    f.advanceBeforePush(basis, peer);
    const rejected = await c.dispatchIntegration({ operationId: prepared.operationId });
    assert.ifError(f.gitState.advertisementError);
    assert.equal(rejected.phase, 'REFUSED', JSON.stringify(rejected));
    assert.equal(rejected.transportOutcome, 'native-rejection');
    assert.equal((await run(['rev-parse', 'refs/heads/main'])).toString().trim(), peer);
    assert.equal(setup.inspect().counters.nativePushes, 1);
    const rebuilt = await c.prepareIntegration({ workId, targetId, model, operationId: prepared.operationId });
    assert.equal(rebuilt.phase, 'RESERVED', JSON.stringify(rebuilt));
    assert.equal(rebuilt.operationId, prepared.operationId);
    assert.equal(rebuilt.expectedBase, peer);
    const fresh = c.inspectChange(workId);
    assert.notEqual(fresh.candidateVersion, derived.candidateVersion);
    assert.ok(fresh.checks.some(x => x.candidate === fresh.candidateVersion && x.status === 'pass' && x.data.caseResults.complete));
    assert.ok(fresh.launches.some(x => x.role === 'reviewer' && x.data.inputVersions.candidate === fresh.candidateVersion));
    assert.equal(await fs.readFile(path.join(source, 'README.md'), 'utf8'), 'Synthetic readme\nOwner-only local note\n');
    await c.close();
    c = await openController({
        installationHome: home,
        runtimeProfile: configuredRuntimeProfile(),
        effectsProfile: { gitBinary: git }
    });
    configureCreatedAcceptance(c, context);
    const peer2Blob = (await run(['hash-object', '-w', '--stdin'], Buffer.from('Second actual peer addition\n'))).toString().trim(),
        peerTreeRows = (await run(['ls-tree', peer])).toString(),
        peer2Tree = (await run(['mktree'], Buffer.from(peerTreeRows + `100644 blob ${peer2Blob}\tpeer2.txt\n`))).toString().trim(),
        peer2 = (await run(['commit-tree', peer2Tree, '-p', peer], Buffer.from('Second independent peer'))).toString().trim();
    f.advanceBeforePush(peer, peer2);
    const rejectedAgain = await c.dispatchIntegration({ operationId: prepared.operationId });
    assert.ifError(f.gitState.advertisementError);
    assert.equal(rejectedAgain.phase, 'REFUSED', JSON.stringify(rejectedAgain));
    assert.equal(rejectedAgain.transportOutcome, 'native-rejection');
    const preparedAgain = await c.prepareIntegration({ workId, targetId, model, operationId: prepared.operationId });
    assert.equal(preparedAgain.phase, 'RESERVED', JSON.stringify(preparedAgain));
    assert.equal(preparedAgain.operationId, prepared.operationId);
    assert.equal(preparedAgain.expectedBase, peer2);
    const latest = c.inspectChange(workId);
    assert.notEqual(latest.candidateVersion, fresh.candidateVersion);
    assert.ok(latest.checks.some(x => x.candidate === latest.candidateVersion && x.status === 'pass' && x.data.caseResults.complete));
    assert.ok(latest.launches.some(x => x.role === 'reviewer' && x.data.inputVersions.candidate === latest.candidateVersion));
    const sent = await c.dispatchIntegration({ operationId: prepared.operationId });
    assert.equal(sent.phase, 'CONFIRMED', JSON.stringify(sent));
    assert.equal((await run(['show', 'refs/heads/main:consumer.cjs'])).toString(), initial.replace('exports=2', 'exports=3'));
    assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), initial.replace('choice: 10', 'choice: 11'));
    assert.equal(f.requests.filter(x => x.path.endsWith('/git-receive-pack')).length, 1);
    assert.ok(f.requests.every(x => x.authorized));
    assert.equal(setup.inspect().counters.nativePushes, 3);
    assert.equal((await run(['show', 'refs/heads/main:README.md'])).toString(), 'Synthetic readme\n');
    assert.equal((await run(['show', 'refs/heads/main:peer.txt'])).toString(), 'Actual independent peer addition\n');
    assert.equal((await run(['show', 'refs/heads/main:peer2.txt'])).toString(), 'Second actual peer addition\n');
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', targetId).n, 1);
    assert.equal(c.inspectWork(workId).allowance.reserved, 0);
    const evidence = {
        workId, operationId: sent.operationId, candidateVersion: derived.candidateVersion, home,
        counters: setup.inspect().counters, actualAcceptedPushes: 1, actualNativePushAttempts: 3,
        controllerRestart: true, rejectedPhase: rejected.phase,
        rebuiltCandidate: latest.candidateVersion, intermediateCandidate: fresh.candidateVersion,
        realProvider: false
    };
    const receipt = path.join(f.gitRoot, 'actual-dirty-derived-reprepare-receipt.json');
    await fs.writeFile(receipt, JSON.stringify(evidence, null, 2) + '\n');
    t.diagnostic(JSON.stringify({ receipt, counters: evidence.counters }));
    return { receipt, evidence };
}
