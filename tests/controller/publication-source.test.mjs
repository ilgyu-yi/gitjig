import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { scripted, settledRoot } from './effect-fixture.mjs';
import { withPublicationProject, startSummary, summaryStep } from './publication-runtime-fixture.mjs';
import { replanAfterRevision, reviseAssignment } from './assignment-steps-fixture.mjs';

test('new owner scope stops a reviewed summary until the same child replans and verifies the revised candidate', { timeout: 180_000 }, t =>
    withPublicationProject({}, async ({ c, server, source, targetId }) => {
        const entered = Promise.withResolvers();
        let hold;
        const model = scripted((context, turn) => {
            if (turn === 2) {
                hold = server.holdNextUser();
                entered.resolve(hold.entered);
            }
            if (turn < 4) return summaryStep(context, turn, targetId);
            if (turn < 10) return reviseAssignment(context, turn - 4);
            if (turn < 12) return summaryStep(context, turn - 8, targetId);
            return { text: 'The updated verification summary was published for the original task.' };
        });
        const { conversationId, first } = await startSummary(c, model);
        const abort = () => { hold?.release(); entered.resolve(); };
        t.signal.addEventListener('abort', abort, { once: true });
        let pending, workId, oldCandidate, oldBaseline, revision;
        try {
            await Promise.race([entered.promise, c.ordinaryCore.drain()]);
            t.signal.throwIfAborted();
            assert.ok(hold, 'The parent settled before publication preflight');
            pending = c.store.one("SELECT * FROM effect_operations WHERE json_extract(data,'$.assignmentId') IS NOT NULL");
            workId = pending.work;
            const ready = c.inspectChange(workId);
            assert.equal(ready.reviewReady, true);
            oldCandidate = ready.candidateVersion;
            oldBaseline = JSON.parse(pending.data).procedureBaseline;
            assert.ok(oldBaseline);
            revision = await c.queueConversationInput({
                conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, mode: 'idle',
                text: 'The consumer must now export value4 and the published summary must describe value4. Preserve the original task.',
            });
        } finally {
            hold?.release();
            t.signal.removeEventListener('abort', abort);
        }
        await c.ordinaryCore.drain();
        assert.equal(c.inspectPublication(pending.id).phase, 'REFUSED');
        assert.equal(server.rows.length, 1);
        assert.equal(c.inspectChange(workId).reviewReady, false);
        const impacts = () => c.interactionCore.impacts(workId).filter(i => i.source === revision.sourceId);
        assert.ok(impacts().some(i => i.data.effectHold));

        c.extendResolutionAllowance({ workId, additional: 8, reason: 'Reassess the owner revision and review the new plan.' });
        await replanAfterRevision(c, { conversationId, model, workId, revision });
        assert.ok(settledRoot(c, conversationId, first.workId, 6));
        const ops = c.store.all('SELECT * FROM effect_operations');
        assert.equal(ops.length, 2);
        const summary = ops.find(o => o.id === pending.id), data = JSON.parse(summary.data);
        assert.equal(summary.phase, 'CONFIRMED', summary.data);
        assert.equal(summary.work, workId);
        assert.notEqual(c.inspectChange(workId).candidateVersion, oldCandidate);
        assert.equal(server.rows.length, 2);
        assert.ok(data.action.body.includes(data.evidence.candidateDigest));
        assert.ok(server.rows[1].body.includes(data.action.body));
        assert.notEqual(data.procedureBaseline.candidateDigest, oldBaseline.candidateDigest);
        assert.equal(data.procedureBaseline.candidateDigest, data.evidence.candidateDigest);
        assert.deepEqual(data.procedureBaseline.versions, data.evidence.versions);
        assert.equal(data.procedureBaselineDelivered, true);
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_delegations WHERE root=?', first.workId).n, 1);
        assert.ok(c.inspectWork(workId).allowance.consumed > 8);
        assert.ok(impacts().some(i => !i.data.effectHold));
        assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), 'module.exports=2;\n');
    }));
