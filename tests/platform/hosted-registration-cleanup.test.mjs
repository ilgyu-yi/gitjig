import '../normal-hosted/no-external.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { createOwnedAcceptanceSetup, createdAcceptanceSession } from '../../dist/platform/hosted-context.js';
import { NativeGitCleanupError } from '../../dist/effects/native-git.js';
import { gitFixture, git, createdReceiverIdentity } from './acceptance-git-fixture.mjs';
import { openController } from '../../dist/controller/index.js';
import { configureCreatedAcceptance } from '../../.qualification/controller-acceptance.js';
import { snapshot } from '../controller/integration-registry-fixture.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { heldInitializer, assertGone } from '../ui/integration-initialization-fixture.mjs';
import { waitFile } from '../ui/integration-send-fixture.mjs';

test('created captured session preserves typed initialization cleanup uncertainty and original counters', { timeout: 12000 }, async t => {
    const f = await gitFixture(temporaryDirectory),
        setup = await createOwnedAcceptanceSetup({ ...f.setupOptions, ownedHttps: f.ownedHttps }),
        context = await setup.create(),
        session = createdAcceptanceSession(context),
        held = await heldInitializer({ root: f.gitRoot, git }, 'init'),
        root = path.join(f.gitRoot, 'held-created-cleanup'),
        abort = new AbortController(),
        before = setup.inspect().counters.nativeOperations;
    const task = session.openNativeGit({ gitBinary: held.binary, ownedClientRoot: root, commandTimeoutMs: 20000 }, abort.signal);
    void task.catch(() => {});
    await waitFile(held.marker);
    const open = fsSync.openSync;
    fsSync.openSync = (file, ...args) => {
        if (String(file).startsWith(root + '/runs/') && String(file).endsWith('/terminal.json')) {
            const error = Error('Owned fixture denies created terminal evidence');
            error.code = 'EPERM';
            throw error;
        }
        return open(file, ...args);
    };
    try {
        abort.abort(Error('Cancel created initialization'));
        await assert.rejects(task, error => error instanceof NativeGitCleanupError && error.recovery.includes(root));
    } finally { fsSync.openSync = open; }
    try {
        await assertGone(held.pids);
        assert.equal(setup.inspect().counters.nativeOperations, before + 1);
        assert.equal(setup.inspect().counters.nativePushes, 0);
        await assert.rejects(setup.close(), error => error.message.includes(root));
    } finally { await f.close({ preserve: true }); }
    t.diagnostic('Preserved owned uncertainty evidence ' + root);
});

test('both loopback listeners close and the original setup failure survives cleanup', async () => {
    const f = await gitFixture(temporaryDirectory);
    const failure = Error('Native cleanup uncertain');
    const setup = { close() { throw failure; } };
    await assert.rejects(f.close({ setup }), error => error === failure);
    assert.ok(fsSync.existsSync(f.directory));
    for (const origin of [f.ownedHttps.origin, f.setupOptions.origin]) {
        const server = net.createServer();
        try {
            await new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(Number(new URL(origin).port), '127.0.0.1', resolve);
            });
        } finally {
            if (server.listening) await new Promise(resolve => server.close(resolve));
        }
    }
    await fsSync.promises.rm(f.directory, { recursive: true });
});

test('created receivers keep only repository identity and remain inspectable across restart', async t => {
    const f = await gitFixture(temporaryDirectory);
    let setup, controller;
    t.after(() => f.close({ controller, setup, preserve: !t.passed }));
    setup = await createOwnedAcceptanceSetup({ ...f.setupOptions, ownedHttps: f.ownedHttps });
    const context = await setup.create();
    const open = async () => {
        controller = await openController({
            installationHome: path.join(f.gitRoot, 'controller'), effectsProfile: { gitBinary: git },
        });
        configureCreatedAcceptance(controller, context);
    };
    await open();
    const sourceRoot = path.join(f.gitRoot, 'project');
    fsSync.mkdirSync(sourceRoot);
    await controller.registerProject({ id: 'P', sourceRoot });
    const identity = createdReceiverIdentity(context.target);
    // Historical registration compares serialized values, including property order.
    const repository = { visibility: identity.repository.visibility, ...identity.repository };
    const request = {
        repository, expectedUserId: identity.expectedUserId, projectId: 'P', ref: 'refs/heads/main', basisCommit: f.B,
        publicationInventory: ['file.txt', 'a'.repeat(4096), '.gitignore', '.github/workflow.yml'], authorizedDeltaPaths: ['file.txt'],
    };
    const before = snapshot(controller);
    const starts = t.mock.method(controller.effects, 'client');
    const counters = setup.inspect().counters;
    const overlong = 'p'.repeat(4097);
    for (const fields of [
        { repository: { ...repository, actorUserId: request.expectedUserId } },
        { repository: { ...repository, host: context.target.host } },
        { repository: { ...repository, repositoryNodeId: 'R\n1' } },
        { repository: { ...repository, repositoryNodeId: overlong } },
        { ref: 'refs/heads/' + 'a'.repeat(4086) },
        { publicationInventory: ['file.txt', 'other\tfile'] },
        { publicationInventory: ['file.txt', overlong] },
        { publicationInventory: ['file.txt', 'nested/.GIT./config'] },
        { publicationInventory: ['file.txt', 'git~1/config'] },
        { publicationInventory: ['file.txt', '.git:stream'] },
        { authorizedDeltaPaths: ['unpublished'] },
        { authorizedDeltaPaths: Array(1) },
    ]) {
        await assert.rejects(controller.registerHostedIntegrationTarget({ ...request, ...fields }),
            /identity required|existing branch ref|literal relative paths|within publication inventory/);
    }
    assert.equal(starts.mock.callCount(), 0);
    assert.deepEqual(setup.inspect().counters, counters);
    assert.equal(snapshot(controller), before);

    const { targetId } = await controller.registerHostedIntegrationTarget(request);
    assert.equal(starts.mock.callCount(), 1);
    await controller.close();
    await open();
    const retained = snapshot(controller);
    const observed = controller.inspectIntegrationTarget(targetId);
    assert.equal(observed.state, 'RETAINED');
    assert.equal(JSON.stringify(observed.configuration.repository), JSON.stringify(repository));
    assert.equal(snapshot(controller), retained);
    assert.deepEqual(await controller.registerHostedIntegrationTarget(request), { targetId });

    const previous = structuredClone(observed.configuration);
    previous.publicationInventory.push('nested/.GIT./config');
    controller.store.run('UPDATE effect_targets SET data=? WHERE id=?', JSON.stringify(previous), targetId);
    const previousState = snapshot(controller);
    assert.deepEqual(controller.inspectIntegrationTarget(targetId).configuration, previous);
    assert.equal(snapshot(controller), previousState);

    const unsupported = structuredClone(observed.configuration);
    unsupported.repository.actorUserId = request.expectedUserId;
    controller.store.run('UPDATE effect_targets SET data=? WHERE id=?', JSON.stringify(unsupported), targetId);
    const history = snapshot(controller);
    assert.equal(controller.inspectIntegrationTarget(targetId).state, 'UNAVAILABLE');
    await assert.rejects(controller.registerHostedIntegrationTarget(request), /already bound/);
    assert.equal(snapshot(controller), history);
    assert.equal(setup.inspect().counters.nativePushes, 0);
});
