// Integration follows publication on the same active home.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { installedQualificationModule } from './qualification-sidecar.mjs';
import { copyHostedFixtures, readIntegrationConsumer } from './normal-installed-fixtures.mjs';
import {
    assertCurrentBinding, assertRetainedRows, installedSession, readInstalledTarget, readPriorOperation, sha,
} from './normal-installed-session.mjs';
import { validateInstalledNormalTrace } from './normal-integration-trace.mjs';

test('installed CLI integration preserves earlier publication across a fresh dispatch', { timeout: 120000 }, async t => {
    const target = await readInstalledTarget();
    assert.ok(process.env.GITJIG_DOCKER_CONTEXT && process.env.GITJIG_RUNTIME_IMAGE, 'Explicit owned runtime required');
    const { home, payloadId, receiptPath, payload, node } = target;
    const { file: priorPath, receipt: prior } = await readPriorOperation(target, process.env.GITJIG_INSTALLED_NORMAL_PUBLICATION_RECEIPT);
    assert.equal(prior.status, 'PASSED OWNED INSTALLED NORMAL A');

    const session = await installedSession('integration', target);
    const { root, io, url, adaptations, run, recordRuntime, readLedger, tracePrelude, retain } = session;
    const { read, write, replace } = io;
    t.diagnostic('Retained installed CLI integration harness: ' + root);
    const suffix = sha(root).slice(0, 10);
    const projectId = 'P-installed-normal-B-' + suffix;
    const repository = 'installed-b-' + suffix;
    const repositoryId = 100000000 + parseInt(suffix.slice(0, 6), 16);
    const repositoryNodeId = 'Installed-B-' + suffix;
    const files = {};
    const evidence = {
        status: 'PREPARED', receiptPath, priorPath, home, payloadId, payload, root, node,
        projectId, repository, repositoryId, repositoryNodeId, ...adaptations,
        scope: 'Owned installed normal public B transport composition; no real GitHub call, credential or provider/P7 acceptance',
    };

    try {
        await recordRuntime(evidence, [
            'dist/cli/main.js', 'dist/cli/arguments.js', 'dist/cli/target-profile.js',
            'dist/controller/index.js', 'dist/controller/controller.js', 'dist/controller/effects.js',
            'dist/controller/hostedintegration.js', 'dist/controller/change-core.js',
            'dist/controller/capture-worker.js', 'dist/effects/index.js', 'dist/effects/native-git.js',
            'dist/effects/git-process-child.js', 'dist/platform/github-capability.js',
            'dist/platform/github-policy.js', 'dist/platform/github-classic.js',
            'node_modules/@earendil-works/pi-ai/dist/compat.js',
            'node_modules/@earendil-works/pi-coding-agent/dist/index.js',
        ]);
        const workIds = [prior.ownerPublication.prepared.workId, prior.ownerConfiguration.applied.workId, ...prior.agentPublication.works];
        assert.ok(workIds.every(id => typeof id === 'string' && id));
        evidence.before = await readLedger('before', 'retained-A-prerequisite', { workIds, projectId });
        assert.equal(await fs.realpath(evidence.before.runtimeNode), await fs.realpath(node));

        await copyHostedFixtures(io, { payload, home, projectId, repository, repositoryId, repositoryNodeId });
        let model = await read('tests/cli/normal-hosted-model.mjs');
        model = replace('SSE model existing deterministic role fixture only', model, "'../controller/effect-fixture.mjs'", "'./effect-fixture.mjs'");
        files.model = await write('normal-hosted-model.mjs', model);
        files.noSDK = await write('no-sdk-loader.mjs', await read('tests/cli/no-sdk-loader.mjs'));
        files.guard = await write('no-external.mjs', await read('tests/normal-hosted/no-external.mjs'));
        let adapter = await read('tests/cli/normal-hosted-adapter.mjs');
        adapter = replace('adapter exact external-network guard', adapter, "'../normal-hosted/no-external.mjs'", "'./no-external.mjs'");
        adapter = replace('adapter actual installed Controller prototype', adapter, "'../../dist/controller/controller.js'", JSON.stringify(url('dist/controller/controller.js')));
        adapter = replace('adapter actual installed finite normal testing seam', adapter, "'../../.qualification/controller-testing.js'", JSON.stringify(installedQualificationModule(payload, 'controller-testing.js')));
        const cliTrace = path.join(root, 'cli-runtime.jsonl');
        const trace = await tracePrelude(cliTrace, {
            controllerModule: url('dist/controller/controller.js'),
            testingModule: installedQualificationModule(payload, 'controller-testing.js'),
        });
        adaptations.substitutions.push({
            label: 'actual copied CLI process/runtime module trace, no resolver remapping',
            operation: 'append', from: null, to: trace, count: 1,
        });
        files.adapter = await write('normal-hosted-adapter.mjs', adapter + trace);

        let consumer = await readIntegrationConsumer(io, root);
        consumer = replace('consumer actual installed Controller inspection', consumer, "'../../dist/controller/index.js'", JSON.stringify(url('dist/controller/index.js')));
        consumer = replace('consumer exact local subject import', consumer, "'../controller/hosted-core-fixture.mjs'", "'./hosted-core-fixture.mjs'");
        consumer = replace('consumer same installed home', consumer, "home = path.join(f.native.root, 'home')", 'home = ' + JSON.stringify(home));
        consumer = replace('consumer project namespace', consumer, "'P'", JSON.stringify(projectId));
        consumer = replace('consumer copied-node installed CLI entry', consumer, "path.resolve('dist/cli/main.js')", JSON.stringify(path.join(payload, 'dist/cli/main.js')));
        consumer = replace('consumer no-SDK preload', consumer, "path.resolve('tests/cli/no-sdk-loader.mjs')", JSON.stringify(files.noSDK));
        consumer = replace('consumer normal transport preload', consumer, "path.resolve('tests/cli/normal-hosted-adapter.mjs')", JSON.stringify(files.adapter));
        const outcome = path.join(root, 'normal-outcome.json');
        const record = "await fs.writeFile(path.join(f.native.root, 'normal-cli-receipt.json'), JSON.stringify(receipt, null, 2));";
        consumer = replace('retain outcome path only, original landing assertions unchanged', consumer, record,
            record + "await fs.writeFile(" + JSON.stringify(outcome) + ",JSON.stringify(receipt,null,2));");
        files.consumer = await write('normal-consumer.test.mjs', consumer);
        const forbidden = ["../runtime/profile.mjs", "../../dist/", "path.resolve('dist/cli/", "../controller/", "@earendil-works/pi-ai/compat"];
        const fixtures = ['effect-fixture.mjs', 'hosted-integration-fixture.mjs', 'hosted-core-fixture.mjs'];
        for (const file of [...fixtures.map(name => path.join(root, name)), files.model, files.adapter, files.consumer]) {
            const body = await fs.readFile(file, 'utf8');
            for (const token of forbidden)
                assert.equal(body.includes(token), false, 'Checkout product/SDK reference retained: ' + file + ' ' + token);
        }
        await fs.writeFile(path.join(root, 'adaptations.json'), JSON.stringify(adaptations, null, 2));
        await run('actual-installed-normal-public-B', ['--import', files.guard, '--test', '--test-concurrency=1', files.consumer], 100000);
        evidence.outcome = JSON.parse(await fs.readFile(outcome, 'utf8'));
        assert.equal(evidence.outcome.home, home);
        assert.equal(evidence.outcome.phase, 'CONFIRMED');
        assert.equal(evidence.outcome.nativePushes, 1);
        assert.equal(evidence.outcome.separateCliProcesses, true);
        assert.equal(evidence.outcome.sourcePreserved, true);
        assert.notEqual(evidence.outcome.oldCapture, evidence.outcome.newCapture);
        assert.ok(evidence.outcome.actualOfficialHttpRoles.some(row => row.role === 'reviewer'));
        evidence.nativeWorld = await fs.realpath(evidence.outcome.root);
        assert.ok(evidence.nativeWorld.startsWith(root + path.sep), 'Actual native fixture must be owned by this harness');
        evidence.ownerInputs = {};
        for (const name of ['normal-target.json', 'normal-model.json', 'normal-credential.json']) {
            const file = path.join(evidence.nativeWorld, name);
            const stat = await fs.lstat(file);
            assert.ok(stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o077) === 0, 'Actual owner profile must remain private');
            evidence.ownerInputs[name] = { sha256: sha(await fs.readFile(file)), mode: stat.mode & 0o777 };
        }
        evidence.nativeReceipts = {};
        for (const name of ['normal-cli-receipt.json', 'normal-cli-calls.json'])
            evidence.nativeReceipts[name] = sha(await fs.readFile(path.join(evidence.nativeWorld, name)));
        evidence.cliRuntime = (await fs.readFile(cliTrace, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
        evidence.runtimeProjection = await validateInstalledNormalTrace(evidence.cliRuntime, { payload, node });

        evidence.after = await readLedger('after', 'preserved-same-home-A-and-B', { workIds });
        assert.equal(await fs.realpath(evidence.after.runtimeNode), await fs.realpath(node));
        assertRetainedRows(evidence);
        assert.ok(evidence.after.projects.some(row => row.id === projectId));
        assert.ok(evidence.after.operations.some(row => row.id === evidence.outcome.operationId && row.phase === 'CONFIRMED'));
        assert.equal(evidence.after.activeRuns, 0);
        await assertCurrentBinding(target);
        evidence.status = 'PASSED OWNED INSTALLED NORMAL B AFTER A';
    } catch (error) {
        evidence.status = 'FAILED; exact partial world retained, no DB reset';
        evidence.error = String(error.message);
        throw error;
    } finally {
        await retain(evidence, process.env.GITJIG_INSTALLED_NORMAL_INTEGRATION_RECEIPT);
    }
});
