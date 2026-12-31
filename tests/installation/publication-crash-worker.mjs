import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { openController } from '../../dist/controller/index.js';
import { configureOwnedPublicationFixture } from '../../.qualification/controller-testing.js';

const { home, payloadId, origin, target, action } = JSON.parse(await fs.readFile('options.json', 'utf8'));
const draft = '  한글 복구 초안  ';
const mode = process.argv[2];
assert.ok(['prepare', 'send', 'recover'].includes(mode));

async function prepare(controller) {
    const { conversationId } = controller.createConversation();
    controller.setDraft({ conversationId, expectedRevision: 0, text: draft });
    const { targetId } = controller.registerPublicationTarget({ target, visibility: 'public' });
    const operation = await controller.prepareOwnerPublication({ targetId, action });
    assert.equal(operation.phase, 'RESERVED');
    await fs.writeFile('operation.json', JSON.stringify({ ...operation, conversationId }), { flag: 'wx' });
}

async function recover(controller, { operationId, workId, conversationId }) {
    const before = controller.inspectPublication(operationId);
    const work = controller.inspectWork(workId);
    assert.equal(before.phase, 'UNKNOWN');
    assert.equal(before.transportOutcome, 'uncertain');
    assert.equal(work.allowance.consumed, 2);
    assert.equal(work.allowance.reserved, 0);
    assert.equal(work.state, 'INTERRUPTED');
    const rawDraft = controller.inspectConversation(conversationId).draft.text;
    assert.equal(rawDraft, draft);
    const receipts = controller.store.one(
        "SELECT COUNT(*) n FROM effect_receipts WHERE operation=? AND kind='publication-send'", operationId
    );
    assert.equal(receipts.n, 0);
    const after = await controller.reconcilePublication({ operationId });
    assert.equal(after.phase, 'CONFIRMED');
    assert.equal(after.transportOutcome, 'uncertain');
    assert.equal(controller.store.one('SELECT COUNT(*) n FROM effect_operations WHERE id=?', operationId).n, 1);
    const evidence = { home, payloadId, operationId, workId, before, after, allowance: work.allowance, rawDraft };
    await fs.writeFile('recovery.json', JSON.stringify(evidence), { flag: 'wx' });
}

const controller = await openController({ installationHome: home });
try {
    const token = mode === 'recover' ? 'fixture-weak' : 'fixture-original';
    configureOwnedPublicationFixture(controller, { origin, token });
    if (mode === 'prepare') await prepare(controller);
    else {
        const operation = JSON.parse(await fs.readFile('operation.json', 'utf8'));
        if (mode === 'send') await controller.dispatchPublication({ operationId: operation.operationId });
        else await recover(controller, operation);
    }
} finally {
    await controller.close();
}
