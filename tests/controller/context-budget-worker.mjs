import assert from 'node:assert/strict';
import path from 'node:path';
import net from 'node:net';
import { openController } from '../../dist/controller/index.js';
import { ApplicationAccounts } from '../../dist/app/accounts.js';
import { ApplicationModels } from '../../dist/app/models.js';
import { initializeApplicationEnvironment } from '../../dist/app/environment.js';
import { contextBinding } from '../../dist/controller/context-origin.js';
import { wireResponse } from '../pi/provider-wire-fixture.mjs';

initializeApplicationEnvironment();
let requests = 0, sockets = 0;
net.Socket.prototype.connect = function () {
    sockets++;
    throw Error('No socket in context budget fixture');
};
globalThis.fetch = async (_url, options) => {
    assert.ok(requests < 3, 'Three original-codec fixture request ceiling');
    requests++;
    const body = JSON.parse(options.body);
    return wireResponse('openai-completions', body.model, { text: 'ACTUAL_CONTEXT_TURN_' + requests });
};
const root = process.argv[2];
const controller = await openController({ installationHome: path.join(root, 'app') });
const store = controller.store;
const data = cid => JSON.parse(store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
const write = (cid, value) => store.run('UPDATE conversation_state SET data=? WHERE conversation=?', JSON.stringify(value), cid);

// Seed family metadata directly. Public registration, role authority and review are outside this test.
function recordFamily(source, strict, branch) {
    const familyRoot = source.conversationId;
    write(familyRoot, {
        ...data(familyRoot), contextFamilyRoot: familyRoot,
        contextFamily: {
            version: 1, rootConversationId: familyRoot, budgetAnchorWorkId: null,
            budgetLineage: null, delegationRootWorkId: null,
        },
    });
    for (const [view, max] of [[strict, 0], [branch, 8]]) {
        const cid = view.conversationId;
        const contextOrigin = {
            version: 1, kind: 'clone', familyRoot, sourceConversationId: familyRoot,
            sourceGeneration: 0, sourceWorkId: null,
            sourceChoiceRevision: controller.getConversationModelChoice(familyRoot).revision,
            sourceEventId: 'fixture-context-' + max,
            effects: { ceiling: 'none', sourceEpoch: null }, continuation: { kind: 'first-family-work' },
            delegationCeiling: { projectIds: [], maxAssignments: max, rootWorkId: null },
        };
        write(cid, { ...data(cid), contextFamilyRoot: familyRoot, contextOrigin });
        store.run('INSERT INTO sources VALUES(?,?,?,?)', contextOrigin.sourceEventId, cid,
            JSON.stringify({ kind: 'unexecuted-fixture-context', contextOrigin }), 'Controlled origin snapshot');
    }
}

async function admitFamily(models) {
    const views = [await models.newConversation(), await models.newConversation(), await models.newConversation()];
    const [source, strict, branch] = views;
    recordFamily(source, strict, branch);
    models.install({ resumeAuthorized: false });
    for (const { conversationId } of views) {
        await controller.queueConversationInput({
            conversationId, expectedGeneration: 0, text: 'Actual separately attributable context turn', mode: 'idle',
        });
    }
    const outcomes = await Promise.all(views.map(view => controller.runConversation({
        conversationId: view.conversationId, ...models.conversationOperation(view.conversationId),
    })));
    assert.deepEqual(outcomes.map(o => o.status), ['delivered', 'delivered', 'delivered']);
    const works = views.map(({ conversationId }) =>
        store.one('SELECT * FROM works WHERE id=?', controller.inspectConversation(conversationId).workId));
    const family = data(source.conversationId).contextFamily;
    const anchor = works.find(w => w.id === family.budgetAnchorWorkId);
    assert.ok(anchor);
    assert.equal(new Set(works.map(w => w.id)).size, 3);
    assert.equal(new Set(works.map(w => w.lineage)).size, 1);
    assert.equal(anchor.lineage, family.budgetLineage);
    assert.equal(store.one('SELECT COUNT(*) AS n FROM budgets').n, 2);
    const execution = store.one('SELECT lim,consumed,reserved FROM budgets WHERE lineage=? AND kind=?', anchor.lineage, 'execution');
    assert.deepEqual({ ...execution }, { lim: 8192, consumed: 3, reserved: 0 });
    assert.equal(new Set(works.map(w => JSON.parse(w.data).delegation.rootWorkId)).size, 1);
    const clones = works.slice(1);
    for (const [work, view, max] of [[clones[0], strict, 0], [clones[1], branch, 8]]) {
        const retained = JSON.parse(work.data);
        assert.equal(retained.conversation, view.conversationId);
        assert.equal(retained.delegation.maxAssignments, max);
        assert.equal(retained.continuationSourceWorkId, anchor.id);
    }
    const histories = await Promise.all(views.map(v => controller.getConversationHistory(v.conversationId)));
    assert.equal(new Set(histories.map(h => h.sessionManager.getSessionId())).size, 3);
    for (const history of histories)
        assert.ok(history.sessionManager.buildSessionProjection().messages.some(m => m.role === 'assistant'));

    // The first admitted conversation owns the shared budget. A different clone must
    // encounter the family hold without first failing its own predecessor check.
    const dependent = clones.findLast(work => work.id !== anchor.id);
    assert.ok(dependent);
    return { anchor, dependent };
}

async function pendingTurn(work) {
    const { conversation } = JSON.parse(work.data);
    const { workId, generation } = controller.inspectConversation(conversation);
    assert.equal(workId, work.id);
    const { inputId } = await controller.queueConversationInput({
        conversationId: conversation, expectedGeneration: generation, mode: 'idle',
        text: 'Must stay queued when original admission is unavailable',
    });
    const read = () => store.one('SELECT * FROM conversation_inputs WHERE id=?', inputId);
    const queued = read();
    assert.equal(queued.state, 'QUEUED');
    return { conversation, assertQueued: () => assert.deepEqual(read(), queued) };
}

async function checkRefusals(models, { anchor, dependent }) {
    const original = await pendingTurn(anchor);
    const pending = await pendingTurn(dependent);
    const target = pending.conversation;
    const countRuns = () => store.one('SELECT COUNT(*) AS n FROM runs').n;
    const before = countRuns();
    async function rejected(pattern, turn = pending) {
        const conversationId = turn.conversation;
        await assert.rejects(controller.runConversation({
            conversationId, ...models.conversationOperation(conversationId),
        }), pattern);
        assert.equal(requests, 3);
        assert.equal(countRuns(), before);
        original.assertQueued();
        pending.assertQueued();
    }

    const lineage = anchor.lineage;
    store.run('UPDATE budgets SET lim=3 WHERE lineage=? AND kind=?', lineage, 'execution');
    await rejected(/allowance exhausted/);
    store.run('UPDATE budgets SET lim=8 WHERE lineage=? AND kind=?', lineage, 'execution');

    store.run('UPDATE works SET state=? WHERE id=?', 'UNKNOWN', anchor.id);
    await rejected({ code: 'CLEANUP_UNKNOWN', workId: anchor.id }, original);
    await rejected({ code: 'CONTEXT_WORK_SETTLEMENT_HELD', workId: anchor.id, message: /recover original work/ });
    store.run('UPDATE works SET state=? WHERE id=?', 'CANCELLED', anchor.id);
    await rejected({ message: 'Context origin unavailable; recover original work ' + anchor.id });
    store.run('UPDATE works SET state=? WHERE id=?', anchor.state, anchor.id);

    const resolution = store.one('SELECT * FROM budgets WHERE lineage=? AND kind=?', lineage, 'resolution');
    store.run('UPDATE budgets SET reserved=? WHERE lineage=? AND kind=?', resolution.lim + 1, lineage, 'resolution');
    await rejected(/recover original budget/);
    store.run('UPDATE budgets SET reserved=? WHERE lineage=? AND kind=?', resolution.reserved, lineage, 'resolution');
    store.run('DELETE FROM budgets WHERE lineage=? AND kind=?', lineage, 'resolution');
    await rejected(/recover original budget/);
    store.run('INSERT INTO budgets VALUES(?,?,?,?,?)', lineage, 'resolution', resolution.lim, resolution.consumed, resolution.reserved);

    const targetData = data(target);
    for (const malformed of [null, false]) {
        write(target, { ...targetData, contextOrigin: malformed });
        await rejected(/recover original record shape/);
    }
    write(target, { ...targetData, contextFamilyRoot: 'missing-family' });
    await rejected(/recover original root reference/);
    const cycle = structuredClone(targetData);
    cycle.contextOrigin.sourceConversationId = target;
    write(target, cycle);
    await rejected(/recover original source conversation/);
    write(target, targetData);

    const run = store.one('SELECT id,data FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1', anchor.id);
    const quarantined = { ...JSON.parse(run.data), cleanup: 'quarantined-fixture' };
    store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify(quarantined), run.id);
    await rejected({ code: 'CONTEXT_WORK_SETTLEMENT_HELD', workId: anchor.id, message: /recover original quarantined work/ });
    store.run('UPDATE runs SET data=? WHERE id=?', run.data, run.id);

    store.run('UPDATE works SET lineage=? WHERE id=?', 'missing-lineage', dependent.id);
    await rejected(/retained work lineage/);
    store.run('UPDATE works SET lineage=? WHERE id=?', dependent.lineage, dependent.id);
    assert.equal(store.one('SELECT data FROM works WHERE id=?', dependent.id).data, dependent.data);
    const spent = store.one('SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind=?', lineage, 'execution');
    assert.deepEqual({ ...spent }, { consumed: 3, reserved: 0 });
}

try {
    const accounts = ApplicationAccounts.open(controller);
    const models = new ApplicationModels(controller);
    await accounts.configure({
        providers: {
            'context-fixture': {
                api: 'openai-completions', apiKey: 'DUMMY_CONTEXT_KEY', baseUrl: 'http://127.0.0.1:9/v1',
                models: [{ id: 'owned', contextWindow: 8192, maxTokens: 256 }],
            },
        },
    });
    await accounts.setDefault('context-fixture', 'owned');
    const family = await admitFamily(models);
    await checkRefusals(models, family);
    assert.equal(contextBinding(store, (await models.newConversation()).conversationId), null);
    assert.equal(sockets, 0);
} finally {
    await controller.close();
}
console.log(JSON.stringify({
    outcome: 'passed', syntheticRequests: requests, socketAttempts: sockets,
    registration: 'fixture metadata only', dispatch: 'actual Ordinary/original codec',
}));
