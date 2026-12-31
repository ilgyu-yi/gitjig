import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { scripted } from './effect-fixture.mjs';
import { toolReceipt } from './assignment-steps-fixture.mjs';
import { requestSummary, startSummary, summaryStep, withPublicationProject } from './publication-runtime-fixture.mjs';

const incorrect = 'Consumer exports4 (deliberately incorrect for the reviewed export3 candidate)';
const corrected = 'Consumer exports3 (corrected from actual independent finding';

export function recoveryAgent(targetId) {
    let judgments = 0;
    const model = scripted((context, turn) => {
        const latest = context.messages.findLast(m => m.role === 'toolResult');
        // The same history is used by a fresh provider instance on restart.
        if (!context.messages.some(m => m.role === 'toolResult' && m.toolName === 'conversation_publish')) {
            return summaryStep(context, turn, targetId, incorrect);
        }
        if (latest.toolName === 'effect_inspect') {
            const { findingProjection } = toolReceipt(context, 'effect_inspect');
            const finding = findingProjection.rows.find(f => f.requirementId === 'publication-intent');
            const expected = [...finding.description.matchAll(/export(\d+)/g)].at(-1)[1];
            return requestSummary(context, targetId, 'Consumer exports' + expected +
                ' (corrected from actual independent finding ' + finding.occurrenceId + ')');
        }
        if (latest.toolName === 'conversation_publish') return summaryStep(context, 3, targetId);
        if (!context.messages.some(m => m.role === 'toolResult' && m.toolName === 'effect_inspect')) {
            const { operationId } = toolReceipt(context, 'conversation_publish');
            return { tool: { name: 'effect_inspect', arguments: { operationId } } };
        }
        return { text: 'Corrected summary recorded. Software evidence remains independently reviewable.' };
    }, ({ role, body, result, context }) => {
        if (role !== 'adjudicator' || body.context.stage !== 'publication-payload-fit') return;
        judgments++;
        const raw = context.messages.find(m => m.role === 'user').content.filter(c => c.type === 'text').map(c => c.text).join('');
        if (!raw.includes(corrected)) {
            result.findings = [{
                requirementId: 'publication-intent', severity: 'blocking', repair: 'substantive',
                description: 'The body says export4 while the current candidate and check require export3',
                evidence: ['Final payload and export3 source and check context'],
            }];
        } else {
            result.decisions = body.context.occurrences.map(o => ({
                occurrenceId: o.id, disposition: 'upheld', resolution: 'repaired',
                reason: 'The revised payload now reports export3 for the unchanged candidate.', witnesses: [body.sources[0].id],
            }));
        }
    });
    return { model, get judgments() { return judgments; } };
}

function assertPendingWait(c, op) {
    const alias = c.store.one('SELECT * FROM conversation_assignments WHERE id=?', JSON.parse(op.data).assignmentId);
    const state = c.store.one('SELECT * FROM conversation_state WHERE conversation=?', alias.source_conversation);
    const data = JSON.parse(state.data);
    assert.equal(state.resource, 'WAITING');
    assert.equal(data.continuationAuthorized, true);
    assert.deepEqual(data.waitHandles, [alias.id]);
    assert.deepEqual(data.sourceIdentity, JSON.parse(alias.data).source);
    const edge = c.store.one('SELECT * FROM conversation_dependencies WHERE assignment=?', alias.id);
    assert.equal(edge.state, 'PENDING');
    assert.equal(edge.waiting, alias.source_conversation);
    assert.equal(edge.target, alias.target);
    return alias;
}

function interruptBeforeCollection({ c, root, home }, marker) {
    const readEntries = c.changeCore.nativeEntries.bind(c.changeCore);
    c.changeCore.nativeEntries = async runId => {
        const entries = await readEntries(runId);
        const run = JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?', runId).data);
        if (run.kind !== 'publication-judgment') return entries;
        const messages = entries.filter(e => e.type === 'message' && e.message?.role === 'assistant');
        if (!messages.some(e => JSON.stringify(e.message.content).includes('export4'))) return entries;
        const op = c.store.one('SELECT * FROM effect_operations WHERE id=?', run.operationId);
        const alias = assertPendingWait(c, op);
        await fs.writeFile(marker, JSON.stringify({
            root, home, operationId: op.id, workId: op.work, parentId: alias.source_conversation, runId,
            launchId: c.store.one('SELECT id FROM role_launches WHERE run=?', runId).id,
            nativeEntries: messages.map(e => e.id),
        }), { flag: 'wx' });
        process.kill(process.pid, 'SIGKILL');
    };
}

export function withRefusedSummary(run, { origin, marker } = {}) {
    return withPublicationProject({ origin }, async fixture => {
        const { c, server, targetId } = fixture;
        if (marker) interruptBeforeCollection(fixture, marker);
        const agent = recoveryAgent(targetId);
        const { conversationId, first } = await startSummary(c, agent.model);
        await c.ordinaryCore.drain();
        assert.ok(!marker, 'A native payload finding must have reached the interruption boundary');
        const op = c.store.one("SELECT * FROM effect_operations WHERE json_extract(data,'$.assignmentId') IS NOT NULL");
        assert.equal(op.phase, 'REFUSED');
        const alias = assertPendingWait(c, op);
        assert.equal(alias.state, 'UNAVAILABLE');
        assert.equal(agent.judgments, 1);
        assert.equal(server.rows.length, 1);
        const occurrence = c.store.one('SELECT * FROM finding_occurrences WHERE work=?', op.work);
        assert.ok(occurrence);
        await run({ ...fixture, conversationId, first, agent, alias, occurrence, op });
    });
}

export async function queueDiagnostic(t, { c, conversationId, agent, alias, first }) {
    const interrupt = new AbortController();
    const validate = c.validatePredecessor.bind(c);
    let inputId;
    const stub = t.mock.method(c, 'validatePredecessor', async work => {
        await validate(work);
        const state = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId).data);
        const receipt = state.explicitContinuation;
        if (work === first.workId && receipt?.waitHandles?.includes(alias.id)) {
            inputId = receipt.inputId;
            interrupt.abort(new Error('Stop after the diagnostic is queued'));
        }
    });
    try {
        const before = c.inspectWork(first.workId).allowance;
        await assert.rejects(c.runConversation({ conversationId, model: agent.model, signal: interrupt.signal }), /Stop after the diagnostic is queued/);
        assert.ok(inputId);
        assert.deepEqual(c.inspectWork(first.workId).allowance, before);
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', inputId).state, 'QUEUED');
        assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', alias.id).state, 'PENDING');
        return inputId;
    } finally {
        stub.mock.restore();
    }
}
