// Each phase starts in a new process. Product and Pi imports come from the installed payload.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const payload = process.env.GITJIG_INSTALLED_PAYLOAD;
const root = process.env.GITJIG_INSTALLED_ROOT;
const home = process.env.GITJIG_HOME;
const mode = process.env.GITJIG_INSTALLED_MODE;
const manifest = path.join(root, 'original.json');
const { openController } = await import(pathToFileURL(path.join(payload, 'dist/controller/index.js')).href);
const sdkRoot = path.join(payload, 'node_modules/@earendil-works/pi-ai');
const sdk = JSON.parse(await fs.readFile(path.join(sdkRoot, 'package.json'), 'utf8'));
const compat = sdk.exports['./compat'].import;
assert.ok(compat.startsWith('./') && !compat.includes('..'));
const { createAssistantMessageEventStream } = await import(pathToFileURL(path.join(sdkRoot, compat)).href);

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
let calls = 0;
const model = {
    provider: 'installed-ordinary-recovery',
    modelId: 'fixture',
    definition: {
        api: 'installed-ordinary-recovery-api',
        apiKey: 'fixture-only',
        baseUrl: 'http://unused.invalid',
        models: [{
            id: 'fixture', name: 'fixture', reasoning: false, input: ['text'],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 100000, maxTokens: 20000,
        }],
        streamSimple(m) {
            calls++;
            const stream = createAssistantMessageEventStream();
            const message = {
                role: 'assistant',
                content: [{ type: 'text', text: 'Installed original ordinary conversation' }],
                api: m.api, provider: m.provider, model: m.id,
                usage: {
                    input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                },
                stopReason: 'stop',
                timestamp: Date.now(),
            };
            queueMicrotask(() => {
                stream.push({ type: 'done', reason: 'stop', message });
                stream.end(message);
            });
            return stream;
        },
    },
};

async function registerTarget() {
    const gitBinary = process.env.GITJIG_TEST_GIT_BINARY;
    const controller = await openController({ installationHome: home, effectsProfile: { gitBinary } });
    try {
        await controller.registerProject({ id: 'P', sourceRoot: path.join(root, 'project') });
        const target = await controller.registerLocalTarget({
            projectId: 'P',
            path: path.join(root, 'receiver.git'),
            ref: 'refs/heads/main',
            basisCommit: process.env.GITJIG_INSTALLED_BASIS,
            publicationInventory: ['file.txt'],
            authorizedDeltaPaths: ['file.txt'],
        });
        return target.targetId;
    } finally {
        await controller.close();
    }
}

async function turn(controller, conversationId, expectedGeneration, text) {
    await controller.queueConversationInput({ conversationId, expectedGeneration, text, mode: 'idle' });
    const result = await controller.runConversation({ conversationId, model });
    assert.equal(result.status, 'delivered', JSON.stringify(result));
    assert.equal(calls, 1);
    return result.workId;
}

async function seed(controller, targetId) {
    process.env.TMPDIR = path.join(home, 'artifacts');
    const { conversationId } = controller.createConversation();
    const workId = await turn(controller, conversationId, 0, 'Original unbound installed owner request');
    await controller.cancelWork({ workId });

    const store = controller.store;
    const work = store.one('SELECT * FROM works WHERE id=?', workId);
    const grant = store.one('SELECT * FROM effect_delegations WHERE root=?', workId);
    const view = controller.inspectConversation(conversationId);
    const conversation = store.one('SELECT * FROM conversations WHERE id=?', conversationId);
    const native = store.one('SELECT * FROM conversation_state WHERE conversation=?', conversationId);
    assert.equal(work.project, null);
    assert.equal(work.state, 'CANCELLED');
    assert.equal(JSON.parse(grant.data).scope, 'delegation-lineage');
    assert.equal(controller.inspectOrdinaryWorkRecovery(work.id).eligible, true);
    assert.ok(conversation.history);
    const original = {
        conversationId, targetId, work, grant, view, native, conversation,
        historyHash: sha(await fs.readFile(conversation.history)),
        budgets: store.all('SELECT * FROM budgets ORDER BY rowid'),
        runs: store.all('SELECT * FROM runs ORDER BY rowid'),
        inputs: store.all('SELECT * FROM conversation_inputs ORDER BY rowid'),
        used: store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?', grant.id).n,
    };
    assert.equal(original.used, 0);
    await fs.writeFile(manifest, JSON.stringify(original), { mode: 0o600 });
}

async function inspectRestored(controller, original) {
    const store = controller.store;
    const work = store.one('SELECT * FROM works WHERE id=?', original.work.id);
    const grant = store.one('SELECT * FROM effect_delegations WHERE id=?', original.grant.id);
    const native = store.one('SELECT * FROM conversation_state WHERE conversation=?', original.conversationId);

    assert.deepEqual(plain(work), { ...original.work, state: 'ACTIVE', epoch: original.work.epoch + 1 });
    assert.equal(grant.epoch, original.grant.epoch + 1);
    assert.equal(JSON.parse(grant.data).rootEpoch, work.epoch);
    const { rootEpoch, renewal, ...data } = JSON.parse(grant.data);
    const { rootEpoch: oldRootEpoch, ...oldData } = JSON.parse(original.grant.data);
    assert.deepEqual(data, oldData);
    assert.equal(store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?', grant.id).n, original.used);
    assert.deepEqual(plain(store.all('SELECT * FROM budgets ORDER BY rowid')), original.budgets);
    assert.deepEqual(plain(store.all('SELECT * FROM runs ORDER BY rowid')), original.runs);
    assert.deepEqual(plain(store.all('SELECT * FROM conversation_inputs ORDER BY rowid')), original.inputs);

    const { human_used, ...nativeStanding } = native;
    const { human_used: originalHumanUsed, ...originalStanding } = original.native;
    assert.ok(Number.isSafeInteger(human_used) && human_used >= originalHumanUsed,
        'UI navigation may only advance human activity time');
    assert.deepEqual(plain(nativeStanding), originalStanding);
    const conversation = store.one('SELECT * FROM conversations WHERE id=?', original.conversationId);
    assert.deepEqual(plain(conversation), original.conversation);
    assert.equal(sha(await fs.readFile(original.conversation.history)), original.historyHash);

    for (const kind of ['owner-ordinary-admission-recovery', 'owner-effect-grant-renewal']) {
        const row = store.one("SELECT COUNT(*) AS n FROM sources WHERE json_extract(origin,'$.kind')=?", kind);
        assert.equal(row.n, 1);
    }
    assert.equal(controller.inspectIntegrationDelegation(work.id, original.targetId).eligible, true);
    assert.equal(calls, 0);
}

async function continueWork(controller, original) {
    process.env.TMPDIR = path.join(home, 'artifacts');
    const workId = await turn(controller, original.conversationId, original.view.generation,
        'Explicit separate installed continuation after recovery');
    assert.equal(workId, original.work.id);
    const grant = controller.store.one('SELECT id FROM effect_delegations WHERE root=?', workId);
    assert.equal(grant.id, original.grant.id);
}

if (mode === 'seed') {
    const targetId = await registerTarget();
    const controller = await openController({
        installationHome: home,
        effectDelegations: [{ projectId: 'P', targetId, operationLimit: 3 }],
    });
    try {
        await seed(controller, targetId);
    } finally {
        await controller.close();
    }
} else {
    assert.ok(mode === 'inspect' || mode === 'continue');
    const original = JSON.parse(await fs.readFile(manifest, 'utf8'));
    const controller = await openController({ installationHome: home });
    try {
        await inspectRestored(controller, original);
        if (mode === 'continue') await continueWork(controller, original);
    } finally {
        await controller.close();
    }
}
