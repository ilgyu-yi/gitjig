import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { openController } from '../../dist/controller/index.js';
import { configureOwnedPublicationFixture } from '../../.qualification/controller-testing.js';
import { publicationServer, target } from './publication-fixture.mjs';
import { cancelAtResponseEnd } from '../platform/repository-configuration-fixture.mjs';
import { settledRoot } from './effect-fixture.mjs';
const temporaryRoot = os.tmpdir(); let serial = 0;
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
function scripted(targetId, observed, { finding = false, wrongHash = false, retryFinding = false, samePayload = false, rejectFinding = false, distinctAfterRejection = false, multiAction = false, unknownFlow = false, reconcileFlow = false, beforeReconcile = () => {}, afterReconcile = () => {}, onRoleDispatch = () => {} } = {}) {
    // Leave room for the full retained contracts in the independent judgment.
    const turns = new Map();
    return {
        provider: 'publication-core-fixture-' + (++serial), modelId: 'fixture', definition: {
            api: 'publication-fixture-api', apiKey: 'fixture-only', baseUrl: 'http://unused.invalid', models: [{
                id: 'fixture',
                name: 'fixture',
                reasoning: false,
                input: ['text'],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 300000,
                maxTokens: 20000
            }], streamSimple(m, context) {
                const user = context.messages.find(m => m.role === 'user'),
                    text = user.content.filter(c => c.type === 'text').map(c => c.text).join(''),
                    role = text.match(/assigned (\w+) task/)?.[1],
                    turn = turns.get(text) ?? 0;
                turns.set(text, turn + 1);
                let tool, result;
                if (role) {
                    const body = JSON.parse(text.split('\n')[1]);
                    onRoleDispatch(body);
                    observed.push({ role, body });
                    result = JSON.stringify({
                        version: 1,
                        summary: 'Independent current payload/source examination',
                        findings: (finding || retryFinding && !body.context.occurrences.length && !(distinctAfterRejection && text.includes('Distinct after rejected finding'))) ? [{
                            requirementId: 'publication-intent',
                            severity: 'blocking',
                            repair: 'unknown',
                            description: 'Publication intent remains consequentially ambiguous',
                            evidence: ['actual supplied raw owner source']
                        }] : [],
                        assessedScope: body.requiredScope,
                        decisions: retryFinding ? body.context.occurrences.map(o => ({
                            occurrenceId: o.id,
                            disposition: rejectFinding ? 'rejected' : 'upheld',
                            ...(!rejectFinding ? { resolution: 'repaired' } : {}),
                            reason: rejectFinding ? 'Independent reading of actual explicit source and unchanged scoped bootstrap bytes rejects the previous unsupported ambiguity finding' : 'Actual newly sealed payload changes the erroneous body; fresh independent judgment checks the exact corrected bytes against retained raw source',
                            witnesses: [body.sources[0].id]
                        })) : [],
                        inputDecisions: (body.context.sourceInputChain ?? []).filter(i => i.data.effectHold).map(i => ({
                            inputId: i.input_id,
                            directionRevision: i.revision,
                            impact: 'explanation',
                            reason: 'Exact supplied initial owner request is consistent with this scoped bootstrap payload',
                            requirementIds: ['publication-intent']
                        })),
                        payloadDecision: {
                            payloadHash: wrongHash ? '0'.repeat(64) : body.context.payloadHash,
                            sourceFingerprint: body.context.sourceFingerprint,
                            verdict: 'fit',
                            reason: 'Actual final title/body preserve the explicit raw source and bootstrap status'
                        }
                    });
                }
                else if (reconcileFlow && turn === 2) {
                    const original = observed.filter(o => o.queued).at(-1).queued;
                    beforeReconcile(original.operationId);
                    tool = { name: 'effect_reconcile', arguments: { operationId: original.operationId } };
                }
                else if (reconcileFlow && turn === 3) {
                    afterReconcile(context);
                    result = 'Original read result is retained; continue ordinary dialogue without another send.';
                }
                else if (unknownFlow && [2, 3, 4].includes(turn)) tool = {
                    name: 'conversation_publish',
                    arguments: {
                        targetId,
                        action: turn === 2 ? { kind: 'create-issue', title: 'Changed title cannot reset UNKNOWN', body: 'Different body' } : {
                            kind: 'create-comment',
                            parent: { kind: 'issue', number: turn === 3 ? 1 : 2, nodeId: turn === 3 ? 'I100' : 'OTHER' },
                            purpose: 'bootstrap',
                            body: 'Changed class/parent cannot reset UNKNOWN'
                        }
                    }
                };
                else if (turn === 0 || retryFinding && turn === 2 || distinctAfterRejection && turn === 5 || multiAction && [2, 4, 5, 6].includes(turn)) tool = {
                    name: 'conversation_publish',
                    arguments: {
                        targetId,
                        action: {
                            kind: 'create-issue',
                            title: distinctAfterRejection && turn === 5 ? 'Distinct after rejected finding' : multiAction && turn === 6 ? 'Third distinct intent' : multiAction && [2, 4].includes(turn) ? 'Second distinct intent' : 'Agent bootstrap',
                            body: retryFinding && !samePayload && turn === 2 ? 'Corrected unreviewed bootstrap for retained source' : 'Unreviewed bootstrap for retained source'
                        }
                    }
                };
                else if (turn === 1 || retryFinding && turn === 3 || distinctAfterRejection && turn === 6 || multiAction && turn === 3) {
                    const r = context.messages.filter(m => m.role === 'toolResult' && m.toolName === 'conversation_publish').at(-1),
                        receipt = JSON.parse(r.content.filter(c => c.type === 'text').map(c => c.text).join(''));
                    observed.push({ queued: receipt });
                    tool = { name: 'conversation_wait', arguments: { resultHandles: [receipt.assignmentId] } };
                }
                else result = 'The retained publication result is available; this says nothing about software review or landing.';
                const stream = createAssistantMessageEventStream();
                queueMicrotask(() => {
                    const message = {
                        role: 'assistant',
                        content: tool ? [{ type: 'toolCall', id: 'tool-' + turn, name: tool.name, arguments: tool.arguments }] : [{ type: 'text', text: result }],
                        api: m.api,
                        provider: m.provider,
                        model: m.id,
                        usage,
                        stopReason: tool ? 'toolUse' : 'stop',
                        timestamp: Date.now()
                    };
                    stream.push({ type: 'done', reason: message.stopReason, message });
                    stream.end(message);
                });
                return stream;
            }
        }
    };
}
const sharedRoot = await fs.realpath(await fs.mkdtemp(path.join(temporaryRoot, 'gitjig-publication-agent-')));
let allPassed = true;
after(async () => {
    if (allPassed) await fs.rm(sharedRoot, { recursive: true, force: true });
    else console.error('Retained publication agent fixture ' + sharedRoot);
});

// Reopen the same home across cases. A failed setup or close must still release the server
// and keep the home available for inspection.
function publicationTest(name, { timeout, operationLimit = 1, ...serverOptions }, action) {
    test(name, { timeout }, async t => {
        const home = path.join(sharedRoot, 'home');
        const previousTmp = process.env.TMPDIR;
        let c, f, passed = false;
        async function open() {
            f = await publicationServer(serverOptions);
            c = await openController({ installationHome: home });
            process.env.TMPDIR = path.join(home, 'artifacts');
            const registration = c.registerPublicationTarget({ target, visibility: 'public' });
            c.configurePublicationDelegations([{
                targetId: registration.targetId, actions: ['create-issue'], operationLimit, projectIds: [null],
            }]);
            configureOwnedPublicationFixture(c, { origin: f.origin, token: 'fixture-original' });
            return { f, root: sharedRoot, home, c, t: registration };
        }

        // The case can time out while one of the resources is still opening.
        const opening = open();
        t.after(async () => {
            let closed = false;
            try {
                // The original await reports setup errors. Join here before reading the handles.
                await opening.catch(() => {});
                try {
                    await c?.close();
                } finally {
                    await f?.close();
                }
                closed = true;
            } finally {
                if (previousTmp === undefined) delete process.env.TMPDIR;
                else process.env.TMPDIR = previousTmp;
                if (!passed || !closed) allPassed = false;
            }
        });
        await action(await opening, t);
        passed = true;
    });
}
async function waitUntil(predicate, label) {
    for (let n = 0; n < 1000; n++) {
        if (predicate()) return;
        await new Promise(r => setTimeout(r, 5));
    }
    throw Error('Timed out: ' + label);
}
publicationTest('actual two native coordinators queue immediate publication handles, WAIT releases capacity2, distinct fresh same-W judgments publish exact payload then authorized parents finish', { timeout: 15_000 }, async x => {
    const observed = [],
        parents = [x.c.createConversation(), x.c.createConversation()],
        models = parents.map(() => scripted(x.t.targetId, observed, {
            onRoleDispatch() {
                const active = x.c.store.all("SELECT l.data AS launchData,r.data AS runData FROM role_launches l JOIN runs r ON r.id=l.run WHERE l.status='RUNNING'");
                assert.ok(active.length);
                for (const row of active) {
                    assert.deepEqual(JSON.parse(row.launchData).bounds, { timeoutMs: null, maxProviderRequests: 1000 });
                    assert.deepEqual(JSON.parse(row.runData).bounds, { timeoutMs: null, maxProviderRequests: 1000 });
                }
            }
        }));
    for (let i = 0; i < parents.length; i++)await x.c.queueConversationInput({
        conversationId: parents[i].conversationId,
        expectedGeneration: 0,
        text: 'Create an explicitly unreviewed bootstrap issue from this owner source',
        mode: 'idle'
    });
    const first = await Promise.all(parents.map((p, i) => x.c.runConversation({ conversationId: p.conversationId, model: models[i] })));
    assert.ok(first.every(r => r.status === 'waiting'), JSON.stringify(first));
    await waitUntil(() => first.every((r, i) => settledRoot(x.c, parents[i].conversationId, r.workId, 5)), 'both actual final parent results/cleanup');
    const ops = x.c.store.all('SELECT * FROM effect_operations');
    assert.equal(ops.length, 2);
    assert.ok(ops.every(o => o.phase === 'CONFIRMED'), JSON.stringify(ops));
    for (const op of ops) {
        const retained = x.c.inspectRetainedPublication(op.id);
        assert.equal(retained.entry.state, 'RETAINED', JSON.stringify(retained));
        assert.equal(retained.view.phase, 'CONFIRMED');
    }
    assert.equal(x.f.rows.length, 2);
    assert.equal(observed.filter(o => o.role === 'adjudicator').length, 2);
    assert.equal(observed.filter(o => o.queued).length, 2);
    for (const r of first) {
        const w = x.c.inspectWork(r.workId);
        assert.equal(w.allowance.reserved, 0);
        assert.ok(w.allowance.consumed >= 5);
        const launches = x.c.store.all('SELECT * FROM role_launches WHERE work=?', r.workId);
        assert.equal(launches.length, 1);
        assert.equal(launches[0].role, 'adjudicator');
        assert.equal(launches[0].status, 'COMPLETE');
        assert.deepEqual(JSON.parse(launches[0].data).bounds, { timeoutMs: null, maxProviderRequests: 1000 });
        assert.deepEqual(JSON.parse(x.c.store.one('SELECT data FROM runs WHERE id=?', launches[0].run).data).bounds, { timeoutMs: null, maxProviderRequests: 1000 });
        assert.equal(x.c.store.one('SELECT * FROM budgets WHERE lineage=? AND kind=?', r.workId, 'resolution').consumed, 1);
    }
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM change_state').n, 0);
    assert.equal(x.c.listProjects().length, 0);
});
for (const world of ['finding', 'wrongHash']) publicationTest('actual fresh payload J ' + world + ' cannot become publication permission or bypass raw occurrence totality', { timeout: 10_000 }, async x => {
    const observed = [], model = scripted(x.t.targetId, observed, { [world]: true }), p = x.c.createConversation();
    await x.c.queueConversationInput({ conversationId: p.conversationId, expectedGeneration: 0, text: 'Retain source uncertainty', mode: 'idle' });
    const first = await x.c.runConversation({ conversationId: p.conversationId, model });
    assert.equal(first.status, 'waiting');
    await waitUntil(() => x.c.store.one("SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=? AND state='UNAVAILABLE'", p.conversationId).n === 1, 'refused assignment');
    assert.equal(x.f.rows.length, 0);
    assert.equal(x.f.requests.filter(r => r.method === 'POST').length, 0);
    const op = x.c.store.one('SELECT * FROM effect_operations WHERE work=?', first.workId);
    assert.equal(op.phase, 'REFUSED');
    if (world === 'finding') {
        assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM finding_occurrences WHERE work=?', first.workId).n, 1);
        assert.equal(JSON.parse(x.c.store.one('SELECT * FROM obligations WHERE work=?', first.workId).data).state, 'pending');
    }
});

publicationTest('explicit agent retry keeps same W/op/grant counters and fresh independent J dispositions old raw finding before successful scoped publication', { timeout: 10_000 }, async x => {
    const observed = [], model = scripted(x.t.targetId, observed, { retryFinding: true }), p = x.c.createConversation();
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: 0,
        text: 'Create only the explicit scoped unreviewed issue; retain source',
        mode: 'idle'
    });
    const first = await x.c.runConversation({ conversationId: p.conversationId, model });
    assert.equal(first.status, 'waiting');
    await waitUntil(() => x.c.store.one("SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=? AND state='UNAVAILABLE'", p.conversationId).n === 1, 'first failed action retained without automatic paid retry');
    const before = x.c.inspectWork(first.workId).allowance.consumed;
    assert.equal(before, 2);
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: x.c.inspectConversation(p.conversationId).generation,
        text: 'Explicitly retry the SAME retained publication with corrected body and a fresh independent judgment; retain the earlier finding',
        mode: 'idle'
    });
    const resumed = await x.c.runConversation({ conversationId: p.conversationId, model });
    assert.equal(resumed.workId, first.workId);
    assert.equal(resumed.status, 'waiting');
    await waitUntil(() => settledRoot(x.c, p.conversationId, first.workId, 7), 'same-W repaired publication and final parent settlement');
    const ops = x.c.store.all('SELECT * FROM effect_operations WHERE work=?', first.workId);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].phase, 'CONFIRMED', ops[0].data);
    assert.equal(x.f.rows.length, 1);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM effect_delegations WHERE root=?', first.workId).n, 1);
    const launches = x.c.store.all('SELECT * FROM role_launches WHERE work=?', first.workId);
    assert.equal(launches.length, 2);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM finding_occurrences WHERE work=?', first.workId).n, 1);
    assert.equal(JSON.parse(x.c.store.one('SELECT data FROM obligations WHERE work=?', first.workId).data).state, 'resolved');
    assert.equal(x.c.store.one('SELECT consumed FROM budgets WHERE lineage=? AND kind=?', first.workId, 'resolution').consumed, 2);
});

publicationTest('new J cannot call identical sealed payload repaired merely because a new role/source revision exists', { timeout: 10_000 }, async x => {
    const observed = [],
        model = scripted(x.t.targetId, observed, { retryFinding: true, samePayload: true }),
        p = x.c.createConversation();
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: 0,
        text: 'Create the scoped issue while preserving material findings',
        mode: 'idle'
    });
    const first = await x.c.runConversation({ conversationId: p.conversationId, model });
    await waitUntil(() => x.c.store.one("SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=? AND state='UNAVAILABLE'", p.conversationId).n === 1, 'first action refused');
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: x.c.inspectConversation(p.conversationId).generation,
        text: 'Explicitly retry but do not change the payload bytes or discard the original finding',
        mode: 'idle'
    });
    await x.c.runConversation({ conversationId: p.conversationId, model });
    await waitUntil(() => x.c.store.one("SELECT COUNT(*) AS n FROM role_launches WHERE work=? AND status='COMPLETE'", first.workId).n === 2 && x.c.store.one("SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=? AND state='UNAVAILABLE'", p.conversationId).n === 1, 'second unchanged payload repair refused');
    const op = x.c.store.one('SELECT * FROM effect_operations WHERE work=?', first.workId);
    assert.equal(op.phase, 'REFUSED');
    assert.match(JSON.parse(op.data).blocked.join(), /changed exact sealed bytes/);
    assert.equal(x.f.rows.length, 0);
    assert.equal(JSON.parse(x.c.store.one('SELECT data FROM obligations WHERE work=?', first.workId).data).state, 'pending');
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', first.workId).n, 1);
});

publicationTest('configured finite root grant supports two distinct explicit actions after confirmation, exact duplicate reuses result, third distinct action refuses cumulative cap', { timeout: 10_000, operationLimit: 2 }, async x => {
    const observed = [], model = scripted(x.t.targetId, observed, { multiAction: true }), p = x.c.createConversation();
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: 0,
        text: 'Create exactly the two separately requested unreviewed issues and preserve original operation records',
        mode: 'idle'
    });
    const first = await x.c.runConversation({ conversationId: p.conversationId, model });
    x.c.extendExecutionAllowance({
        workId: first.workId,
        additional: 8,
        reason: 'Finite owner allowance for two explicitly delegated independent publication procedures and duplicate/cap verification'
    });
    await waitUntil(() => settledRoot(x.c, p.conversationId, first.workId, 9), 'actual final root settlement');
    const ops = x.c.store.all('SELECT * FROM effect_operations WHERE work=?', first.workId);
    assert.equal(ops.length, 2);
    assert.ok(ops.every(o => o.phase === 'CONFIRMED'));
    assert.equal(x.f.rows.length, 2);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM role_launches WHERE work=?', first.workId).n, 2);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM effect_delegations WHERE root=?', first.workId).n, 1);
    const ends = x.c.store.all(
        "SELECT o.data FROM observations o JOIN runs r ON r.id=o.run WHERE r.work=? AND json_extract(o.data,'$.type')='tool_execution_end' ORDER BY o.rowid",
        first.workId
    ).map(o => JSON.parse(o.data).result.content.filter(c => c.type === 'text').map(c => c.text).join(''));
    const receipts = ends.flatMap(text => {
        try {
            const v = JSON.parse(text);
            return v.operationId ? [v] : [];
        } catch { return []; }
    });
    assert.equal(receipts.length, 4);
    assert.deepEqual(receipts.map(r => r.operationId), [ops[0].id, ops[1].id, ops[1].id, ops[0].id]);
    assert.ok(receipts.slice(2).every(r => r.state === 'COMPLETE' && r.reused));
    assert.ok(ends.some(t => t.includes('Cumulative publication operation limit exhausted')));
});

publicationTest('UNKNOWN original send bars new operation across explicit changed title, action class and parent while retaining original bytes/counters', { timeout: 10_000, operationLimit: 4, drop: true }, async x => {
    const observed = [], model = scripted(x.t.targetId, observed, { unknownFlow: true }), p = x.c.createConversation();
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: 0,
        text: 'Create one scoped issue and preserve any uncertain remote outcome',
        mode: 'idle'
    });
    const first = await x.c.runConversation({ conversationId: p.conversationId, model });
    await waitUntil(() => x.c.store.one("SELECT COUNT(*) AS n FROM effect_operations WHERE work=? AND phase='UNKNOWN'", first.workId).n === 1, 'original uncertain POST');
    const original = x.c.store.one('SELECT * FROM effect_operations WHERE work=?', first.workId);
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: x.c.inspectConversation(p.conversationId).generation,
        text: 'Inspect the uncertain publication; different title, kind or parent must not mint replacement identities',
        mode: 'idle'
    });
    const resumed = await x.c.runConversation({ conversationId: p.conversationId, model });
    assert.equal(resumed.status, 'delivered');
    assert.equal(resumed.workId, first.workId);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', first.workId).n, 1);
    assert.equal(x.c.store.one('SELECT id FROM effect_operations WHERE work=?', first.workId).id, original.id);
    assert.equal(x.c.inspectPublication(original.id).phase, 'UNKNOWN');
    assert.equal(x.f.requests.filter(r => r.method === 'POST').length, 1);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM role_launches WHERE work=?', first.workId).n, 1);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=?', p.conversationId).n, 1);
});

publicationTest('independent rejection of unsupported payload finding can complete SAME unchanged bytes without falsely claiming content repair', { timeout: 10_000, operationLimit: 2 }, async x => {
    const observed = [],
        model = scripted(x.t.targetId, observed, { retryFinding: true, samePayload: true, rejectFinding: true, distinctAfterRejection: true }),
        p = x.c.createConversation();
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: 0,
        text: 'Create this scoped unreviewed bootstrap issue; no review or landing claim',
        mode: 'idle'
    });
    const first = await x.c.runConversation({ conversationId: p.conversationId, model });
    await waitUntil(() => x.c.store.one("SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=? AND state='UNAVAILABLE'", p.conversationId).n === 1, 'initial independent ambiguity finding');
    const op = x.c.store.one('SELECT * FROM effect_operations WHERE work=?', first.workId),
        beforeHash = JSON.parse(op.data).payloadHash;
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: x.c.inspectConversation(p.conversationId).generation,
        text: 'The explicit scoped unreviewed issue is the entire requested action; independently assess the prior unsupported ambiguity against these SAME payload bytes',
        mode: 'idle'
    });
    await x.c.runConversation({ conversationId: p.conversationId, model });
    await waitUntil(() => settledRoot(x.c, p.conversationId, first.workId, 7), 'fresh independent rejection and actual settled final result');
    assert.equal(x.c.inspectPublication(op.id).phase, 'CONFIRMED');
    assert.equal(x.c.inspectPublication(op.id).payloadHash, beforeHash);
    assert.equal(x.f.rows.length, 1);
    const d = x.c.store.one('SELECT * FROM finding_dispositions ORDER BY rowid DESC LIMIT 1');
    assert.equal(d.status, 'rejected');
    assert.equal(JSON.parse(d.data).resolution, undefined);
    assert.equal(JSON.parse(x.c.store.one('SELECT data FROM obligations WHERE work=?', first.workId).data).state, 'resolved');
    x.c.extendExecutionAllowance({
        workId: first.workId,
        additional: 8,
        reason: 'Explicit finite owner allowance for distinct subsequent publication under same cumulative two-operation grant'
    });
    await x.c.queueConversationInput({
        conversationId: p.conversationId,
        expectedGeneration: x.c.inspectConversation(p.conversationId).generation,
        text: 'Now create the distinct second issue after the previous finding was independently rejected; retain the prior immutable result',
        mode: 'idle'
    });
    await x.c.runConversation({ conversationId: p.conversationId, model });
    await waitUntil(() => settledRoot(x.c, p.conversationId, first.workId, 12), 'distinct action after resolved sibling finding');
    assert.equal(x.f.rows.length, 2);
    assert.equal(x.c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', first.workId).n, 2);
    const lastJudge = observed.filter(o => o.role === 'adjudicator').at(-1);
    assert.equal(lastJudge.body.context.occurrences.length, 0);
});


for (const world of [
    'match', 'missing', 'other-producer', 'caller-cleanup', 'caller-capacity', 'caller-identity',
    'duplicate-capacity', 'other-capacity', 'exhausted', 'cancel', 'close'
]) publicationTest('actual same-work agent reconciliation ' + world + ' preserves original ownership and charges', { timeout: 15_000, drop: true, readbackFailure: true }, async x => {
    let held, holdId, extraLease, closed = false;
    try {
        let before, active, identity, otherLease, continued = false;
        const observed = [], model = scripted(x.t.targetId, observed, {
            reconcileFlow: true, beforeReconcile: id => {
                const op = x.c.inspectPublication(id);
                identity = x.c.interactions.getHandle(p.conversationId).identity;
                active = x.c.active.get(op.workId);
                assert.ok(active);
                assert.equal(x.c.inspectPublicationReconciliation(id).unsettled, true);
                if (world === 'other-producer') {
                    holdId = 'controlled-other-producer';
                    x.c.store.run(
                        'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
                        holdId,
                        op.workId,
                        1,
                        1,
                        'INTERRUPTED',
                        x.root,
                        'consumed',
                        '{"kind":"publication-http","cleanup":"quarantined-cleanup"}'
                    );
                }
                if (world === 'caller-cleanup') x.c.store.run("UPDATE runs SET data=json_set(data,'$.cleanup','quarantined-cleanup') WHERE id=?", identity.runId);
                if (world === 'caller-capacity') x.c.store.run("UPDATE capacity_leases SET state='QUARANTINED' WHERE run=?", identity.runId);
                if (world === 'caller-identity') {
                    const engine = x.c.publicationEngine, scopedReconcile = engine.scopedReconcile;
                    // Present the mismatch to this effect call only. A later Pi model request
                    // independently validates its native owner before entering the producer.
                    engine.scopedReconcile = async function(...args) {
                        const live = x.c.interactions.getHandle(p.conversationId);
                        assert.equal(live.identity, identity);
                        live.identity = { ...identity, generation: identity.generation + 1 };
                        try { return await scopedReconcile.apply(this, args); }
                        finally {
                            live.identity = identity;
                            engine.scopedReconcile = scopedReconcile;
                        }
                    };
                }
                if (world === 'duplicate-capacity') {
                    extraLease = 'controlled-duplicate-capacity';
                    const sequence = x.c.store.one('SELECT MAX(sequence) n FROM capacity_leases').n + 1;
                    x.c.store.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)', extraLease, op.workId, identity.runId, 1, sequence, 'ADMITTED', '{"admitted":true}');
                }
                if (world === 'other-capacity') {
                    otherLease = x.c.store.one("SELECT id FROM capacity_leases WHERE work=? AND run<>? LIMIT 1", op.workId, identity.runId).id;
                    x.c.store.run("UPDATE capacity_leases SET state='SETTLING' WHERE id=?", otherLease);
                }
                if (world === 'exhausted') x.c.store.run("UPDATE budgets SET lim=consumed+reserved WHERE lineage=? AND kind='execution'", op.workId);
                before = {
                    calls: x.f.requests.length,
                    budget: x.c.inspectWork(op.workId).allowance,
                    op: x.c.store.one('SELECT * FROM effect_operations WHERE id=?', id),
                    grants: x.c.store.all('SELECT * FROM effect_delegations WHERE root=?', op.workId),
                    runs: x.c.store.one('SELECT COUNT(*) n FROM runs WHERE work=?', op.workId).n - (holdId ? 1 : 0)
                };
            }, afterReconcile: context => {
                continued = true;
                assert.equal(x.c.active.get(identity.workId), active);
                assert.equal(x.c.interactions.getHandle(identity.conversationId).identity.runId, identity.runId);
                const toolResult = context.messages.findLast(m => m.role === 'toolResult' && m.toolName === 'effect_reconcile');
                assert.ok(toolResult);
                if (world === 'caller-identity') {
                    assert.equal(toolResult.isError, true);
                    assert.match(toolResult.content.map(item => item.text).join(''), /Actual healthy live ordinary reconciliation caller required/);
                }
                // Remove only deliberately injected holds so ordinary fixture settlement remains real.
                if (extraLease) x.c.store.run('DELETE FROM capacity_leases WHERE id=?', extraLease);
                if (otherLease) x.c.store.run("UPDATE capacity_leases SET state='RELEASED' WHERE id=?", otherLease);
                if (holdId) x.c.store.run('DELETE FROM runs WHERE id=?', holdId);
                if (world === 'caller-cleanup') x.c.store.run("UPDATE runs SET data=json_remove(data,'$.cleanup') WHERE id=?", identity.runId);
                if (world === 'caller-capacity') x.c.store.run("UPDATE capacity_leases SET state='ACTIVE' WHERE run=?", identity.runId);
            }
        }), p = x.c.createConversation();
        await x.c.queueConversationInput({
            conversationId: p.conversationId,
            expectedGeneration: 0,
            text: 'Publish only the explicit unreviewed issue; preserve uncertain original ownership and never resend',
            mode: 'idle'
        });
        const first = await x.c.runConversation({ conversationId: p.conversationId, model });
        assert.equal(first.status, 'waiting');
        await waitUntil(() => x.c.store.one("SELECT COUNT(*) n FROM effect_operations WHERE work=? AND phase='UNKNOWN'", first.workId).n === 1, 'retained original uncertainty');
        x.f.allowReadback();
        if (world === 'missing') x.f.rows.length = 0;
        if (['cancel', 'close'].includes(world)) held = x.f.holdNextUser();
        await x.c.queueConversationInput({
            conversationId: p.conversationId,
            expectedGeneration: x.c.inspectConversation(p.conversationId).generation,
            text: 'Reconcile the uncertain original through read requests only, retaining original scope and charges',
            mode: 'idle'
        });
        const abort = new AbortController(),
            task = x.c.runConversation({ conversationId: p.conversationId, model, signal: abort.signal });
        void task.catch(() => {});
        if (held) {
            await Promise.race([held.entered, task.then(() => assert.fail('Reconciliation ended before the held read'))]);
            assert.equal(x.c.active.get(first.workId), active);
            const requestCount = x.f.requests.length, execution = x.c.inspectWork(first.workId).allowance;
            await assert.rejects(x.c.reconcilePublication({ operationId: before.op.id }), /unsettled/);
            await assert.rejects(x.c.publicationEngine.scopedReconcile(before.op.id, identity, () => x.c.entry(identity.runId)), /unsettled|already active/);
            assert.equal(x.f.requests.length, requestCount);
            assert.deepEqual(x.c.inspectWork(first.workId).allowance, execution);
            assert.equal(x.c.active.get(first.workId), active);
            if (world === 'close') {
                await x.c.close();
                closed = true;
            } else abort.abort(new Error('Actual owner abort during reconciliation read'));
        }
        const result = await Promise.allSettled([task]);
        held?.release();
        if (closed) {
            const { DatabaseSync } = await import('node:sqlite');
            const db = new DatabaseSync(path.join(x.home, 'state', 'controller.sqlite'), { readOnly: true });
            try {
                assert.equal(db.prepare("SELECT COUNT(*) n FROM runs WHERE phase='RUNNING' OR reservation='reserved'").get().n, 0);
                assert.equal(db.prepare('SELECT phase FROM effect_operations WHERE id=?').get(before.op.id).phase, 'UNKNOWN');
                assert.equal(db.prepare("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'").get(first.workId).consumed, before.budget.consumed + 2);
            } finally { db.close(); }
        }
        else {
            if (!held) {
                assert.equal(result[0].status, 'fulfilled');
                assert.equal(result[0].value.status, 'delivered');
                assert.ok(continued);
            }
            const op = x.c.inspectPublication(before.op.id),
                budget = x.c.inspectWork(first.workId).allowance,
                refused = [
                    'other-producer', 'caller-cleanup', 'caller-capacity', 'caller-identity',
                    'duplicate-capacity', 'other-capacity', 'exhausted'
                ].includes(world);
            assert.equal(op.phase, world === 'match' ? 'CONFIRMED' : 'UNKNOWN');
            assert.equal(op.transportOutcome, 'uncertain');
            assert.equal(op.payloadHash, JSON.parse(before.op.data).payloadHash);
            assert.equal(budget.consumed, before.budget.consumed + (refused ? 1 : 2));
            assert.equal(budget.reserved, 0);
            assert.equal(x.c.store.one('SELECT COUNT(*) n FROM runs WHERE work=?', first.workId).n, before.runs + (refused ? 0 : 1));
            assert.deepEqual(x.c.store.all('SELECT * FROM effect_delegations WHERE root=?', first.workId), before.grants);
            assert.equal(x.c.active.has(first.workId), false);
            if (refused) assert.equal(x.f.requests.length, before.calls);
        }
        assert.equal(x.f.requests.filter(row => row.method === 'POST').length, 1);
    } finally {
        held?.release();
        if (extraLease && !closed) x.c.store.run('DELETE FROM capacity_leases WHERE id=?', extraLease);
        if (holdId && !closed) x.c.store.run('DELETE FROM runs WHERE id=?', holdId);
    }
});

publicationTest('queued publication keeps one hosted deadline from approved preflight through automatic dispatch', { timeout: 15_000 }, async (x, t) => {
    const deadline = new AbortController(), timeout = AbortSignal.timeout.bind(AbortSignal);
    const observed = [], parent = x.c.createConversation(), model = scripted(x.t.targetId, observed);
    const limit = Number(process.env.GITJIG_HOSTED_OPERATION_MS ?? 3600000);
    let started = false;
    t.mock.method(AbortSignal, 'timeout', ms => {
        if (started || ms !== limit || !observed.some(o => o.role === 'adjudicator')) return timeout(ms);
        started = true;
        return deadline.signal;
    });
    cancelAtResponseEnd(t, deadline, req => req.method === 'GET' && !!x.c.store.one(
        "SELECT id FROM runs WHERE phase='RUNNING' AND json_extract(data,'$.kind')='publication-http' AND json_extract(data,'$.phase')='dispatch'"));
    await x.c.queueConversationInput({ conversationId: parent.conversationId, expectedGeneration: 0, text: 'Create one scoped issue only', mode: 'idle' });
    const first = await x.c.runConversation({ conversationId: parent.conversationId, model });
    const operation = () => x.c.store.one('SELECT * FROM effect_operations WHERE work=?', first.workId);
    await waitUntil(() => ['REFUSED', 'CONFIRMED', 'UNKNOWN'].includes(operation()?.phase), 'finished publication');
    const op = operation();
    assert.ok(started && deadline.signal.aborted);
    assert.equal(observed.filter(o => o.role === 'adjudicator').length, 1);
    assert.equal(observed.find(o => o.queued).queued.operationId, op.id);
    assert.equal(x.f.requests.filter(row => row.method === 'POST').length, 0);
    assert.equal(op.phase, 'REFUSED');
    assert.equal(JSON.parse(op.data).dispatchIntent, undefined);
    assert.doesNotMatch(op.data, /private owner reason/);
    assert.match(JSON.parse(op.data).blocked.join(), /deadline exceeded/);
    const runs = x.c.store.all("SELECT phase,reservation FROM runs WHERE work=? AND json_extract(data,'$.kind')='publication-http' ORDER BY rowid", first.workId);
    assert.deepEqual(runs.map(r => [r.phase, r.reservation]), [['SETTLED', 'consumed'], ['SETTLED', 'consumed']]);
    assert.equal(x.c.inspectWork(first.workId).allowance.reserved, 0);
});
