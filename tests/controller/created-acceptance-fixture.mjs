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
const local = initial.replace('choice: 10', 'choice: 11');
const checker = withValueCases("console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n");

function reviewedCandidate(change, previous) {
    const { candidateVersion, checks, launches } = change;
    assert.notEqual(candidateVersion, previous);
    assert.ok(checks.some(row => row.candidate === candidateVersion && row.status === 'pass' && row.data.caseResults.complete));
    assert.ok(launches.some(row => row.role === 'reviewer' && row.data.inputVersions.candidate === candidateVersion));
    return candidateVersion;
}

/** Governed work against an owned TLS Git receiver. Only model decisions are scripted. */
export async function prepareCreatedIntegration(t, { operationLimit, home: installedHome, projectId = 'P', readme }) {
    const receiver = await gitFixture();
    const home = installedHome ?? path.join(receiver.gitRoot, 'controller');
    const source = path.join(receiver.gitRoot, 'source');
    const previous = process.env.TMPDIR;
    let controller, setup;
    t.after(async () => {
        if (!t.passed) t.diagnostic('Retained receiver at ' + receiver.gitRoot);
        try {
            await receiver.close({ controller, setup, preserve: Boolean(installedHome) || !t.passed });
        } finally {
            if (previous === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = previous;
        }
    });

    const gitCommand = (args, input) => command(receiver.gitRoot, receiver.receiver, args, input);
    const run = async (args, input) => (await gitCommand(args, input === undefined ? undefined : Buffer.from(input))).toString();
    async function blob(name, value) {
        const id = (await run(['hash-object', '-w', '--stdin'], value)).trim();
        return `100644 blob ${id}\t${name}\n`;
    }
    async function commit(rows, parent, message) {
        const tree = (await run(['mktree'], rows)).trim();
        return (await run(['commit-tree', tree, '-p', parent], message)).trim();
    }

    const files = { 'consumer.cjs': initial, 'check.cjs': checker };
    if (readme) files['README.md'] = readme.base;
    let rows = '';
    for (const [name, value] of Object.entries(files)) rows += await blob(name, value);
    const basis = await commit(rows, receiver.B, 'Synthetic governed fixture basis');
    await run(['update-ref', 'refs/heads/main', basis]);
    receiver.state.native = { command: gitCommand };

    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), local);
    await fs.writeFile(path.join(source, 'check.cjs'), checker);
    if (readme) await fs.writeFile(path.join(source, 'README.md'), readme.local);
    process.env.TMPDIR = path.join(home, 'artifacts');
    setup = await createOwnedAcceptanceSetup({ ...receiver.setupOptions, ownedHttps: receiver.ownedHttps });
    const context = await setup.create();
    const open = () => openController({
        installationHome: home, runtimeProfile: configuredRuntimeProfile(), effectsProfile: { gitBinary: git },
    });
    controller = await open();
    await controller.registerProject({ id: projectId, sourceRoot: source });
    configureCreatedAcceptance(controller, context);
    const model = scripted();
    const { workId } = await controller.beginChange({
        projectId, request: 'Export3; publish only agent delta and preserve local owner choice in source',
        executionLimit: 64, resolutionLimit: 24,
    });
    const ready = await controller.driveChange({ workId, model });
    assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
    const { targetId } = await controller.registerHostedIntegrationTarget({
        projectId, ...createdReceiverIdentity(context.target), ref: 'refs/heads/main', basisCommit: basis,
        publicationInventory: Object.keys(files), authorizedDeltaPaths: ['consumer.cjs'],
    });
    const pushes = () => receiver.requests.filter(request => request.path.endsWith('/git-receive-pack')).length;
    await assert.rejects(controller.prepareIntegration({ workId, targetId, model }), /delegation|grant/i);
    assert.equal(pushes(), 0);
    controller.delegateHostedIntegration({ workId, targetId, mode: 'ordinary', operationLimit });
    const prepared = await controller.prepareIntegration({ workId, targetId, model });
    assert.equal(prepared.phase, 'RESERVED', JSON.stringify(prepared));
    const { operationId } = prepared;
    const candidateVersion = reviewedCandidate(controller.inspectChange(workId), ready.candidateVersion);
    let currentBase = basis, currentCandidate = candidateVersion, refusals = 0;

    async function restart() {
        await controller.close();
        controller = await open();
        configureCreatedAcceptance(controller, context);
    }

    async function rebuildAfterPeer(name, contents, message) {
        const tree = await run(['ls-tree', currentBase]);
        const peer = await commit(tree + await blob(name, contents), currentBase, message);
        receiver.advanceBeforePush(currentBase, peer);
        const rejected = await controller.dispatchIntegration({ operationId });
        assert.ifError(receiver.gitState.advertisementError);
        assert.equal(rejected.phase, 'REFUSED', JSON.stringify(rejected));
        assert.equal(rejected.transportOutcome, 'native-rejection');
        assert.equal((await run(['rev-parse', 'refs/heads/main'])).trim(), peer);
        refusals++;
        assert.equal(setup.inspect().counters.nativePushes, refusals);
        assert.equal(pushes(), 0);

        const rebuilt = await controller.prepareIntegration({ workId, targetId, model, operationId });
        assert.equal(rebuilt.phase, 'RESERVED', JSON.stringify(rebuilt));
        assert.equal(rebuilt.operationId, operationId);
        assert.equal(rebuilt.expectedBase, peer);
        currentBase = peer;
        currentCandidate = reviewedCandidate(controller.inspectChange(workId), currentCandidate);
        return { rejectedPhase: rejected.phase, candidateVersion: currentCandidate };
    }

    const published = file => run(['show', 'refs/heads/main:' + file]);
    async function confirm(expectedAttempts) {
        const sent = await controller.dispatchIntegration({ operationId });
        assert.equal(sent.phase, 'CONFIRMED', JSON.stringify(sent));
        assert.equal(sent.operationId, operationId);
        assert.equal(await published('consumer.cjs'), initial.replace('exports=2', 'exports=3'));
        assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), local);
        assert.equal(pushes(), 1);
        assert.ok(receiver.requests.every(request => request.authorized));
        const { counters } = setup.inspect();
        assert.equal(counters.nativePushes, expectedAttempts);
        assert.equal(controller.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE target=?', targetId).n, 1);
        assert.equal(controller.inspectWork(workId).allowance.reserved, 0);
        return { workId, operationId, candidateVersion, home, counters, realProvider: false };
    }

    async function record(name, evidence) {
        const receipt = path.join(receiver.gitRoot, name);
        await fs.writeFile(receipt, JSON.stringify(evidence, null, 2) + '\n');
        t.diagnostic(JSON.stringify({ receipt, counters: evidence.counters }));
        return { receipt, evidence };
    }
    return { source, restart, rebuildAfterPeer, published, confirm, record };
}
