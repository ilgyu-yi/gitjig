import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { scripted, settledRoot } from './effect-fixture.mjs';
import { withPublicationProject, startSummary, summaryStep } from './publication-runtime-fixture.mjs';

test('a reviewed summary carries the current candidate digest and the independent payload judgment', { timeout: 180_000 }, () =>
    withPublicationProject({}, async ({ c, server, source, targetId, initial }) => {
        const model = scripted((context, turn) => turn < 4 ? summaryStep(context, turn, targetId)
            : { text: 'The verified summary was published. Landing is separate.' });
        const { conversationId, first } = await startSummary(c, model);
        await c.ordinaryCore.drain();
        assert.ok(settledRoot(c, conversationId, first.workId, 3));
        const ops = c.store.all('SELECT * FROM effect_operations');
        assert.equal(ops.length, 2);
        const summary = ops.find(o => o.id !== initial.operationId);
        const data = JSON.parse(summary.data);
        assert.equal(summary.phase, 'CONFIRMED', summary.data);
        assert.ok(data.evidence.candidateDigest);
        assert.ok(data.action.body.includes('Controller verification: review-ready (not landed).'));
        assert.ok(data.action.body.includes(data.evidence.candidateDigest));
        assert.equal(server.rows.length, 2);
        assert.ok(server.rows[1].body.includes(data.action.body));
        const launch = c.store.one("SELECT id FROM role_launches WHERE work=? AND json_extract(data,'$.stage')='publication-payload-fit'", summary.work);
        assert.equal(data.judgedAuthorization.launchId, launch.id);
        assert.ok(c.inspectChange(summary.work).reviewReady);
        assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), 'module.exports=2;\n');
    }));
