/** Scripted decisions with actual SDK reads, local engine checks and retained native history. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { operationalDefaults } from '../../dist/app/operational-limits.js';
import { openController } from '../../dist/controller/index.js';
import { readSelectedReviewEvidence } from '../../dist/workflow/selected-review-transport.js';
import { configuredRuntimeProfile, runtimeFixtureHome } from '../runtime/profile.mjs';
import { readFixtureSelectedReviewEvidence } from '../workflow/current-verification-fixture.mjs';
import { scripted, withValueCases } from './effect-fixture.mjs';

// Distinct receipts keep the compact evidence itself above the historical wire bound.
const readIds = Array.from({ length: 760 }, (_, i) => ('authenticated-review-read-' + (i + 1)).padEnd(280, 'x'));
const legacyBytes = 256 * 1024;
const messageText = message => message.content.filter(block => block.type === 'text').map(block => block.text).join('');

function reviewerRead(selected, id) {
    const stream = createAssistantMessageEventStream();
    const message = {
        role: 'assistant', api: selected.api, provider: selected.provider, model: selected.id,
        content: [{ type: 'toolCall', id, name: 'read', arguments: { path: 'consumer.cjs', offset: 1, limit: 1 } }],
        usage: {
            input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse', timestamp: Date.now(),
    };
    queueMicrotask(() => {
        stream.push({ type: 'done', reason: message.stopReason, message });
        stream.end(message);
    });
    return stream;
}

function adjudicatorEvidence(context, reviewRaw) {
    assert.deepEqual(context.selectedReviewEvidenceInput, { version: 3 });
    assert.equal(context.selectedReviewEvidence.version, 3);
    const evidence = readFixtureSelectedReviewEvidence(context);
    assert.deepEqual(readSelectedReviewEvidence('adjudicator', context), evidence);
    assert.equal(evidence.reviews.length, 1);
    const [review] = evidence.reviews;
    assert.equal(review.raw, reviewRaw);
    assert.equal(JSON.parse(review.raw).findings.length, 1);
    assert.equal(review.inputVersions.candidate, context.candidateVersion);
    assert.equal(review.launchId, context.reviews.general);
    assert.ok(review.outputId && review.native.selectedEntryId && review.native.sessionId);
    assert.ok(review.assessedScope.length && review.requiredScope.length);
    const observed = review.exposures.filter(entry => entry.producer === 'read');
    assert.deepEqual(observed.map(entry => entry.toolCallId), readIds);
    assert.ok(observed.every(entry => entry.path === 'consumer.cjs' && entry.startLine === 1 && entry.endLine === 1));
    assert.ok(Buffer.byteLength(JSON.stringify(evidence)) > legacyBytes);
    const wireBytes = Buffer.byteLength(JSON.stringify(context.selectedReviewEvidence));
    assert.ok(wireBytes > legacyBytes && wireBytes < context.rolePromptAdmission.maximumBytes);
    return evidence;
}

function reviewModel() {
    let nextRead = 0, reviewRaw, received;
    const model = scripted(undefined, ({ role, body, result }) => {
        if (role === 'reviewer') {
            result.summary = 'Review with repeated independent source reads';
            result.findings = [{
                requirementId: 'R1', severity: 'blocking', repair: 'unknown',
                description: 'Controlled finding to trace through adjudication', evidence: ['candidate:consumer.cjs:1'],
            }];
            result.outcome = 'findings';
        }
        if (role === 'adjudicator' && body.context.stage === 'review-adjudication') {
            received = adjudicatorEvidence(body.context, reviewRaw);
            result.decisions = body.context.occurrences.map(occurrence => ({
                occurrenceId: occurrence.id, disposition: 'rejected',
                reason: 'The controlled finding exercises evidence delivery only', witnesses: ['candidate:consumer.cjs:1'],
            }));
        }
    });
    const original = model.definition.streamSimple;
    model.definition.models[0].contextWindow = 500_000;
    model.definition.streamSimple = (selected, context, options) => {
        const user = context.messages.find(message => message.role === 'user');
        if (!messageText(user).startsWith('Perform the assigned reviewer task')) return original(selected, context, options);
        // Confirm each actual tool response before asking for the next receipt or finishing the review.
        if (nextRead > 0) {
            const result = context.messages.at(-1);
            assert.equal(result.role, 'toolResult');
            assert.equal(result.toolCallId, readIds[nextRead - 1]);
            const text = messageText(result);
            assert.equal(result.isError, false, 'Review read ' + nextRead + ' failed: ' + text.slice(0, 240));
            assert.equal(text.split('\n', 1)[0], 'module.exports=3;');
        }
        if (nextRead < readIds.length) return reviewerRead(selected, readIds[nextRead++]);
        const stream = original(selected, context, options);
        // Observe the actual serialized response, including the captured framing.
        void stream.result().then(message => { reviewRaw = messageText(message); });
        return stream;
    };
    return { model, evidence: () => received };
}

function selectedAdjudicator(controller, workId) {
    const selected = controller.store.one(`
        SELECT l.id,l.data,o.id AS output FROM role_launches l JOIN role_outputs o ON o.launch=l.id
        WHERE l.work=? AND json_extract(l.data,'$.stage')='review-adjudication' AND o.status='usable'
        ORDER BY o.rowid DESC LIMIT 1`, workId);
    assert.ok(selected);
    const metadata = JSON.parse(selected.data);
    assert.deepEqual(metadata.selectedReviewEvidenceInput, { version: 3 });
    assert.equal(metadata.rolePromptAdmission.maximumBytes, operationalDefaults.rolePromptBytes);
    assert.match(metadata.selectedReviewEvidenceHash, /^[a-f0-9]{64}$/);
    return selected;
}

async function checkRetainedInput(controller, workId, selected, received) {
    const read = () => controller.changeCore.historicalPlanningProducer(workId, selected.output);
    const cold = await read();
    assert.deepEqual(readSelectedReviewEvidence('adjudicator', cold.input.context), received);
    cold.assertCurrent();

    const update = data => controller.store.run('UPDATE role_launches SET data=? WHERE id=?', data, selected.id);
    try {
        for (const mutate of [
            data => { delete data.selectedReviewEvidenceInput; },
            data => { delete data.selectedReviewEvidenceHash; },
            data => { delete data.selectedReviewEvidenceInput; delete data.selectedReviewEvidenceHash; },
            data => { data.selectedReviewEvidenceInput = { version: 2 }; },
            data => { data.rolePromptAdmission.maximumBytes--; },
            data => { data.selectedReviewEvidenceHash = '0'.repeat(64); },
        ]) {
            const data = JSON.parse(selected.data);
            mutate(data);
            update(JSON.stringify(data));
            await assert.rejects(read(), /HISTORICAL_INITIAL_INPUT_UNAVAILABLE|selected.review|transport|capture|declaration/i);
        }
    } finally {
        update(selected.data);
    }
    (await read()).assertCurrent();
}

// Exercise only the current coverage reader. The controlled stop prevents plan adoption.
async function checkCoverageReader(controller, workId, model, review) {
    const before = controller.inspectChange(workId);
    const state = controller.store.one('SELECT data FROM change_state WHERE work=?', workId);
    const { selection } = JSON.parse(state.data);
    const output = controller.store.one("SELECT id,data FROM role_outputs WHERE launch=? AND status='usable'", selection.general);
    assert.equal(output.id, review.outputId);
    const retained = JSON.parse(output.data);
    assert.deepEqual(review.exposures, retained.exposures);
    const historyDigest = async () => createHash('sha256').update(await fs.readFile(retained.historyRef)).digest('hex');
    const nativeBefore = await historyDigest();
    const stop = 'Controlled stop after selected-review coverage authentication';
    let authenticated = false;
    const coverage = await controller.changeCore.planInner({ workId, model }, undefined, undefined, {
        subject: { producerOutputId: output.id },
        assertCurrent() {
            authenticated = true;
            throw Error(stop);
        },
    });
    assert.equal(authenticated, true);
    assert.ok(coverage.blocked.some(reason => reason.includes(stop)));
    assert.ok(!coverage.blocked.some(reason => reason.includes('exceeds256KiB')));
    const unchanged = controller.inspectChange(workId);
    for (const key of ['planVersion', 'candidateVersion', 'phase', 'execution', 'resolution']) {
        assert.deepEqual(unchanged[key], before[key], key);
    }
    assert.equal(await historyDigest(), nativeBefore);
}

test('adjudication and recovery preserve a complete selected review above the legacy wire limit', {
    timeout: 360_000,
}, async t => {
    const { root, home } = await runtimeFixtureHome(t, 'review-evidence-');
    t.diagnostic('Retained selected review at ' + root);
    const source = path.join(root, 'source');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(path.join(source, 'check.cjs'), withValueCases(
        "console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n"));
    const settings = { installationHome: home, runtimeProfile: configuredRuntimeProfile() };
    const { model, evidence } = reviewModel();
    let controller = await openController(settings);
    try {
        await controller.registerProject({ id: 'P', sourceRoot: source });
        const { workId } = await controller.beginChange({
            projectId: 'P', request: 'Export3 with real checks and independent review', executionLimit: 16, resolutionLimit: 8,
        });
        const after = await controller.driveChange({ workId, model, signal: t.signal });
        const received = evidence();
        assert.ok(received, JSON.stringify(after.blocked));
        assert.equal(after.reviewReady, true, JSON.stringify(after.blocked));
        await fs.writeFile(path.join(root, 'review-evidence-result.json'),
            JSON.stringify({ workId, after, evidence: received }, null, 2), { flag: 'wx', mode: 0o600 });
        const selected = selectedAdjudicator(controller, workId);
        await controller.close();
        controller = await openController(settings);
        await checkRetainedInput(controller, workId, selected, received);
        await checkCoverageReader(controller, workId, model, received.reviews[0]);
    } finally {
        await controller.close();
    }
});
