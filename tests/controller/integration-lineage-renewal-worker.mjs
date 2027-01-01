import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openController } from '../../dist/controller/index.js';
import { coordination } from '../../dist/controller/coordination.js';
import { integrationGrantHistory } from '../../dist/controller/integration-grant-history.js';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { snapshot } from './integration-registry-fixture.mjs';
import { browseIntegrationDelegation } from '../../dist/ui/integration-delegation-browser.js';
import { isolatedCases } from '../helpers/isolated-cases.mjs';

const { test, suite } = isolatedCases();

const execute = promisify(execFile), ledger = c => createHash('sha256').update(snapshot(c)).digest('hex');

export async function world(t, { startup = true, assignmentLimit = 8, runtimeProfile, beforeFirstInput } = {}) {
    const root = await fs.realpath(await fs.mkdtemp('/tmp/gitjig-lineage-renewal-'));
    const home = path.join(root, 'home');
    const source = path.join(root, 'source');
    const receiver = path.join(root, 'receiver.git');
    const git = await fs.realpath('/opt/homebrew/bin/git');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'file.txt'), 'Original source');
    const env = {
        PATH: '/usr/bin:/bin',
        HOME: root,
        LANG: 'C',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.invalid'
    };
    await execute(git, ['init', '--initial-branch=main', source], { env });
    await execute(git, ['-C', source, 'add', 'file.txt'], { env });
    await execute(git, ['-C', source, '-c', 'commit.gpgsign=false', 'commit', '-m', 'Owned initial basis'], { env });
    const basis = (await execute(git, ['-C', source, 'rev-parse', 'HEAD'], { env })).stdout.trim();
    await execute(git, ['clone', '--bare', '--template=', source, receiver], { env });
    await execute(git, ['--git-dir=' + receiver, 'config', '--remove-section', 'remote.origin'], { env });
    let c = await openController({ installationHome: home, effectsProfile: { gitBinary: git }, ...(runtimeProfile ? { runtimeProfile } : {}) }),
        passed = false,
        calls = 0,
        identity,
        action = () => ({ text: 'Observed original ordinary root' });
    const previousTmp = process.env.TMPDIR;
    t.after(async () => {
        await c.close();
        if (previousTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTmp;
        if (passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained lineage renewal world: ' + root);
    });
    await c.registerProject({ id: 'P', sourceRoot: source });
    const target = (await c.registerLocalTarget({
        projectId: 'P',
        path: receiver,
        ref: 'refs/heads/main',
        basisCommit: basis,
        publicationInventory: ['file.txt'],
        authorizedDeltaPaths: ['file.txt']
    })).targetId;
    await c.close();
    c = await openController({
        installationHome: home,
        effectsProfile: { gitBinary: git },
        ...(runtimeProfile ? { runtimeProfile } : {}),
        effectDelegations: startup ? [{ projectId: 'P', targetId: target, operationLimit: 3 }] : [],
        interactionDelegation: { projectIds: ['P'], maxAssignments: assignmentLimit }
    });
    const cid = c.createConversation().conversationId;
    let modelConversation = cid;
    const provider = 'lineage-renewal-' + randomUUID();
    const api = 'lineage-renewal-api-' + randomUUID();
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    const model = {
        provider,
        modelId: 'fixture',
        definition: {
            api,
            apiKey: 'fixture-only',
            baseUrl: 'http://unused.invalid',
            models: [{
                id: 'fixture',
                name: 'fixture',
                reasoning: false,
                input: ['text'],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 100000,
                maxTokens: 20000
            }],
            streamSimple(m, context) {
                const stream = createAssistantMessageEventStream();
                queueMicrotask(async () => {
                    try {
                        calls++;
                        identity = { ...c.getNativeHandle(modelConversation).identity };
                        const result = await action(context);
                        const message = {
                            role: 'assistant',
                            content: result.tool ? [{ type: 'toolCall', id: randomUUID(), name: result.tool.name, arguments: result.tool.arguments }] : [{ type: 'text', text: result.text }],
                            api: m.api,
                            provider: m.provider,
                            model: m.id,
                            usage,
                            stopReason: result.tool ? 'toolUse' : 'stop',
                            timestamp: Date.now()
                        };
                        stream.push({ type: 'done', reason: message.stopReason, message });
                        stream.end(message);
                    } catch (error) {
                        const message = {
                            role: 'assistant',
                            content: [],
                            api: m.api,
                            provider: m.provider,
                            model: m.id,
                            usage,
                            stopReason: 'error',
                            errorMessage: String(error),
                            timestamp: Date.now()
                        };
                        stream.push({ type: 'error', reason: 'error', error: message });
                        stream.end(message);
                    }
                });
                return stream;
            }
        }
    };
    process.env.TMPDIR = path.join(home, 'artifacts');
    await beforeFirstInput?.({ c, cid, root, home, source, target, model });
    await c.queueConversationInput({
        conversationId: cid,
        expectedGeneration: c.inspectConversation(cid).generation,
        text: 'Unbound owner root with an explicit project P integration ceiling',
        mode: 'idle'
    });
    const result = await c.runConversation({ conversationId: cid, model });
    assert.equal(result.status, 'delivered', JSON.stringify(result));
    const wid = result.workId;
    const s = c.store;
    const grant = s.one('SELECT * FROM effect_delegations WHERE root=? AND target=?', wid, target);
    if (startup) {
        assert.ok(grant);
        assert.equal(JSON.parse(grant.data).scope, 'delegation-lineage');
    }
    const request = () => ({
        workId: wid,
        targetId: target,
        expectedContext: c.inspectIntegrationGrantRenewal(wid, target).fingerprint,
        reason: 'Renew unchanged original lineage ceiling'
    });
    const recover = async () => {
        await c.cancelWork({ workId: wid });
        const context = c.inspectOrdinaryWorkRecovery(wid);
        assert.equal(context.eligible, true, JSON.stringify(context.holds));
        c.recoverOrdinaryWorkAdmission({ workId: wid, expectedContext: context.fingerprint, reason: 'Restore the same original owner admission' }, () => {});
    };
    const child = async () => {
        // Actual assignment ledger and source capture, with a controlled completed
        // result/procedure premise. This is not actual governed model completion.
        const controls = coordination({
            store: s,
            interactions: c.interactionCore,
            identity,
            entry() {},
            delegation: { projectIds: ['P'], maxAssignments: 8, rootWorkId: wid },
            modelMode: { kind: 'explicit', provider: model.provider, modelId: model.modelId },
            launch() {},
            onWait() {}
        });
        const assignment = controls.assign({ projectId: 'P', instructions: 'Controlled reviewed child for ceiling admission only', operation: 'change' });
        const a = s.one('SELECT * FROM conversation_assignments WHERE id=?', assignment.assignmentId);
        const data = JSON.parse(a.data);
        const work = await c.changes.begin({ projectId: 'P', request: 'Controlled reviewed child for ceiling admission only' }, {
            kind: 'agent-governed-assignment',
            actor: data.source,
            delegationRoot: wid,
            sourceEvent: data.instructionsSource,
            conversationId: a.target,
            assignmentId: a.id
        });
        s.run("UPDATE conversation_assignments SET state='COMPLETE' WHERE id=?", a.id);
        s.run('UPDATE conversation_state SET work=? WHERE conversation=?', work.workId, a.target);
        const evidence = {
            workId: work.workId,
            epoch: 1,
            generation: 1,
            versions: { candidate: 'CONTROLLED-CURRENT-CANDIDATE' },
            fingerprint: 'CONTROLLED-' + work.workId
        };
        return { workId: work.workId, assignmentId: a.id, conversationId: a.target, evidence };
    };
    return {
        c, s, root, home, cid, wid, target, grant, model, git, receiver, env, request, recover,
        child, calls: () => calls, identity: () => identity, setAction(fn) { action = fn; },
        setModelConversation(id) { modelConversation = id; }, pass() { passed = true; }
    };
}

test('actual unbound ordinary root recovers and renews its original cross-project lineage grant without resetting usage', async t => {
    const f = await world(t), child = await f.child();
    const op = f.c.effects.allocate(child.workId, f.target, child.evidence, {
        origin: f.c.effects.sourceToken(f.identity()),
        ownerRoot: f.c.effects.ownerToken(f.wid),
        reviewedAssignmentId: child.assignmentId
    }, { identity: f.identity(), reviewedAssignmentId: child.assignmentId });
    await f.recover();
    const work = f.s.one('SELECT * FROM works WHERE id=?', f.wid);
    const before = f.s.all('SELECT * FROM budgets ORDER BY rowid');
    const runs = f.s.all('SELECT * FROM runs ORDER BY rowid');
    const old = f.s.one('SELECT * FROM effect_operations WHERE id=?', op);
    const context = f.c.inspectIntegrationGrantRenewal(f.wid, f.target);
    assert.equal(context.eligible, true, JSON.stringify(context.holds));
    assert.equal(context.projectId, null);
    assert.equal(context.receiverProjectId, 'P');
    assert.equal(context.existing.used, 1);
    const renewed = f.c.renewOwnerIntegration(f.request(), () => {});
    const row = f.s.one('SELECT * FROM effect_delegations WHERE id=?', f.grant.id);
    assert.equal(renewed.delegationId, f.grant.id);
    assert.equal(renewed.used, 1);
    assert.equal(renewed.operationLimit, 3);
    assert.equal(integrationGrantHistory(f.s, row).events, 1);
    assert.equal(JSON.parse(row.data).scope, 'delegation-lineage');
    assert.equal(JSON.parse(row.data).source, JSON.parse(f.grant.data).source);
    assert.deepEqual(f.s.one('SELECT * FROM works WHERE id=?', f.wid), work);
    assert.deepEqual(f.s.all('SELECT * FROM budgets ORDER BY rowid'), before);
    assert.deepEqual(f.s.all('SELECT * FROM runs ORDER BY rowid'), runs);
    assert.deepEqual(f.s.one('SELECT * FROM effect_operations WHERE id=?', op), old);
    assert.equal(f.calls(), 1);
    const frozen = ledger(f.c);
    assert.throws(() => f.c.effects.refreshSourceFit(f.c.effects.op(op)), /Cancellation\/root authority/);
    assert.equal(ledger(f.c), frozen);
    f.pass();
});

test('long ordinary history permits original clone recovery and original integration grant renewal', async t => {
    const f = await world(t);
    const turn = async cid => {
        f.setModelConversation(cid);
        await f.c.queueConversationInput({
            conversationId: cid, expectedGeneration: f.c.inspectConversation(cid).generation,
            text: 'Retain the original ordinary context', mode: 'idle'
        });
        const outcome = await f.c.runConversation({ conversationId: cid, model: f.model });
        assert.equal(outcome.status, 'delivered', JSON.stringify(outcome));
        await f.c.ordinaryCore.drain();
        return outcome;
    };
    const clone = await f.c.forkConversation({
        kind: 'clone', conversationId: f.cid,
        expectedGeneration: f.c.inspectConversation(f.cid).generation, expectedModelRevision: f.c.getConversationModelChoice(f.cid).revision
    });
    const child = await turn(clone.conversationId);
    for (let i = 1; i < 129; i++) assert.equal((await turn(f.cid)).workId, f.wid);
    assert.equal(f.s.one('SELECT COUNT(*) AS n FROM runs WHERE work=?', f.wid).n, 129);
    await f.recover();
    const before = f.c.inspectWorkAllowance(f.wid).execution;
    assert.equal(before.consumed, 130);
    const context = () => f.c.inspectContextWorkRecovery(child.workId);
    const renewal = () => f.c.inspectIntegrationGrantRenewal(f.wid, f.target);
    const originalContext = context(), originalRenewal = renewal();
    assert.equal(originalContext.eligible, true, JSON.stringify(originalContext.holds));
    assert.equal(originalRenewal.eligible, true, JSON.stringify(originalRenewal.holds));
    const oldest = f.s.one('SELECT id,data FROM runs WHERE work=? ORDER BY rowid LIMIT 1', f.wid);
    f.s.run("UPDATE runs SET data=json_set(data,'$.cleanup','unknown') WHERE id=?", oldest.id);
    assert.equal(context().eligible, false);
    assert.equal(renewal().eligible, false);
    f.s.run("UPDATE runs SET data=json_set(?,'$.reviewNote','old admitted record changed') WHERE id=?", oldest.data, oldest.id);
    await assert.rejects(f.c.recoverContextWorkAdmission({
        workId: child.workId, expectedContext: originalContext.fingerprint,
        reason: 'Recover the same original clone'
    }, () => {}), /changed/);
    assert.throws(() => f.c.renewOwnerIntegration({ ...f.request(), expectedContext: originalRenewal.fingerprint }, () => {}), /changed|held/);
    await f.c.recoverContextWorkAdmission({
        workId: child.workId, expectedContext: context().fingerprint,
        reason: 'Recover the same original clone'
    }, () => {});
    const renewed = f.c.renewOwnerIntegration(f.request(), () => {});
    assert.equal(renewed.delegationId, f.grant.id);
    assert.equal(renewed.used, 0);
    assert.deepEqual(f.c.inspectWorkAllowance(f.wid).execution, before);
    assert.equal((await turn(clone.conversationId)).workId, child.workId);
    f.pass();
});

test('lineage renewal registry discovers unbound original roots once and preserves its target-scoped cursor', async t => {
    const f = await world(t);
    const other = await f.c.beginChange({ projectId: 'P', request: 'Independent governed work remains discoverable' });
    await f.recover();
    const before = ledger(f.c), page = f.c.listIntegrationDelegationWorks(f.target, { limit: 1 });
    assert.equal(page.works[0].workId, other.workId);
    assert.equal(page.nextCursor, other.workId);
    const older = f.c.listIntegrationDelegationWorks(f.target, { limit: 1, before: page.nextCursor });
    assert.equal(older.works[0].workId, f.wid);
    assert.equal(older.works[0].recordedPhase, 'ordinary conversation');
    assert.equal(older.works[0].eligible, false);
    assert.equal(older.nextCursor, null);
    assert.equal(ledger(f.c), before);
    f.pass();
});

test('ordinary lineage renewal UI preserves Back/reason cancellation and reviews root and receiver projects separately', async t => {
    const f = await world(t);
    await f.recover();
    const before = ledger(f.c);
    const run = async (choices, reason) => {
        const shown = [];
        const host = {
            guard() {},
            choose: async (title, rows) => {
                if (title === 'Confirm exact original grant renewal') assert.equal(rows[0], 'Back without renewal');
                const pick = choices.shift();
                return rows.find(row => row.includes(pick ?? 'NO_PICK'));
            },
            input: async () => reason,
            show: async (title, text, primary) => {
                shown.push({ title, text });
                await primary?.run();
            }
        };
        const completed = await browseIntegrationDelegation(host, f.c, f.target);
        return { shown, completed };
    };
    for (const [choices, reason] of [
        [[f.wid, 'Review renewal of this original grant', 'Back without renewal', 'Back'], 'Owner reason'],
        [[f.wid, 'Review renewal of this original grant', 'Back'], undefined]
    ]) {
        await run(choices, reason);
        assert.equal(ledger(f.c), before);
    }
    const result = await run([f.wid, 'Review renewal of this original grant', 'Renew this original grant', 'Back'], 'Owner keeps exact original scope');
    assert.equal(result.completed, true);
    const review = JSON.parse(result.shown.find(row => row.title.startsWith('Review exact original grant renewal')).text);
    assert.equal(review.rootProject, 'unbound');
    assert.equal(review.receiverProject, 'P');
    assert.equal(f.calls(), 1);
    assert.equal(f.c.inspectIntegrationDelegation(f.wid, f.target).existing.delegationId, f.grant.id);
    f.pass();
});

test('renewed original ceiling is usable by an actual current Pi coordinator without reviving its prior native identity', async t => {
    const f = await world(t);
    await f.recover();
    f.c.renewOwnerIntegration(f.request(), () => {});
    const priorIdentity = f.identity();
    const core = f.c.changeCore;
    const load = core.currentEvidence;
    const assertEvidence = core.assertCurrentEvidence;
    let subject;
    core.currentEvidence = async id => {
        assert.equal(id, subject.workId);
        return subject.evidence;
    };
    core.assertCurrentEvidence = evidence => assert.deepEqual(evidence, subject.evidence);
    let emitted = false, launches = 0, caller;
    const ordinary = f.c.ordinaryCore, launch = ordinary.h.launchEffect;
    ordinary.h.launchEffect = async assignmentId => {
        launches++;
        const assignment = f.s.one('SELECT work,data FROM conversation_assignments WHERE id=?', assignmentId);
        return {
            operationId: JSON.parse(assignment.data).effectOperationId,
            workId: assignment.work,
            phase: 'REFUSED',
            fixture: 'STOP_AFTER_ACTUAL_QUEUE_ADMISSION'
        };
    };
    f.setAction(async () => {
        caller = f.identity();
        if (!emitted) {
            emitted = true;
            subject = await f.child();
            return { tool: { name: 'conversation_integrate', arguments: { reviewedAssignmentId: subject.assignmentId, targetId: f.target } } };
        }
        return { text: 'Actual native coordinator received its original queued handle' };
    });
    try {
        const view = f.c.inspectConversation(f.cid);
        await f.c.queueConversationInput({
            conversationId: f.cid,
            expectedGeneration: view.generation,
            text: 'Use the renewed ceiling for the controlled current reviewed subject',
            mode: 'idle'
        });
        const result = await f.c.runConversation({ conversationId: f.cid, model: f.model });
        assert.equal(result.status, 'delivered', JSON.stringify(result));
        await f.c.ordinaryCore.drain();
    } finally {
        ordinary.h.launchEffect = launch;
        core.currentEvidence = load;
        core.assertCurrentEvidence = assertEvidence;
    }
    assert.equal(launches, 1);
    const outcome = JSON.parse(f.s.one("SELECT data FROM conversation_assignments WHERE work=? AND json_extract(data,'$.operation')='effect-prepare'", subject.workId).data);
    assert.equal(outcome.result.phase, 'REFUSED');
    assert.equal(outcome.result.fixture, 'STOP_AFTER_ACTUAL_QUEUE_ADMISSION');
    assert.equal(outcome.resultPublicationError, undefined);
    assert.notEqual(caller.runId, priorIdentity.runId);
    const op = f.s.one('SELECT * FROM effect_operations WHERE work=?', subject.workId);
    assert.ok(op);
    assert.equal(op.grant_id, f.grant.id);
    assert.equal(JSON.parse(op.data).grantEpoch, f.grant.epoch + 1);
    assert.equal(JSON.parse(op.data).origin.identity.runId, caller.runId);
    assert.equal(f.s.one("SELECT COUNT(*) AS n FROM effect_receipts WHERE kind='send'").n, 0);
    f.pass();
});

test('ordinary roots without an original grant cannot gain a new ceiling through owner recovery', async t => {
    const f = await world(t, { startup: false });
    await f.recover();
    const context = f.c.inspectIntegrationDelegation(f.wid, f.target), before = ledger(f.c);
    assert.equal(context.eligible, false);
    assert.throws(() => f.c.delegateOwnerIntegration({ workId: f.wid, targetId: f.target, operationLimit: 3, expectedContext: context.fingerprint }, () => {}), /held/);
    assert.equal(f.c.listIntegrationDelegationWorks(f.target).works.length, 0);
    assert.equal(ledger(f.c), before);
    f.pass();
});

test('lineage renewal uses retained provenance without requiring the old startup delegation settings', async t => {
    const f = await world(t);
    await f.recover();
    await f.c.close();
    const c = await openController({ installationHome: f.home });
    try {
        const context = c.inspectIntegrationGrantRenewal(f.wid, f.target);
        assert.equal(context.eligible, true, JSON.stringify(context.holds));
        const renewed = c.renewOwnerIntegration({
            workId: f.wid,
            targetId: f.target,
            expectedContext: context.fingerprint,
            reason: 'Keep original ceiling without a startup recipe'
        }, () => {});
        assert.equal(renewed.delegationId, f.grant.id);
        assert.equal(renewed.operationLimit, 3);
        assert.equal(f.calls(), 1);
    } finally { await c.close(); }
    f.pass();
});

for (const operand of ['owner source', 'original issuer conversation', 'original scope', 'root epoch', 'conversation direction', 'budget']) test('lineage renewal rechecks ' + operand + ' inside its transaction and rolls back owner decision', async t => {
    const f = await world(t);
    await f.recover();
    const request = f.request(), before = ledger(f.c);
    let calls = 0;
    assert.throws(() => f.c.renewOwnerIntegration(request, () => {
        if (++calls !== 2) return;
        if (operand === 'owner source') f.s.run("UPDATE sources SET raw=raw||' changed' WHERE id=(SELECT source FROM works WHERE id=?)", f.wid); else if (operand === 'original issuer conversation') f.s.run('UPDATE sources SET conversation=? WHERE id=?', f.cid, JSON.parse(f.grant.data).source); else if (operand === 'original scope') f.s.run("UPDATE effect_delegations SET data=json_set(data,'$.scope','work') WHERE id=?", f.grant.id); else if (operand === 'root epoch') f.s.run('UPDATE works SET epoch=epoch+1 WHERE id=?', f.wid); else if (operand === 'conversation direction') f.s.run('UPDATE conversation_state SET direction=direction+1 WHERE conversation=?', f.cid); else f.s.run("UPDATE budgets SET consumed=consumed+1 WHERE lineage=? AND kind='execution'", f.wid);
    }), /changed|held/);
    assert.equal(calls, 2);
    assert.equal(ledger(f.c), before);
    assert.equal(f.calls(), 1);
    f.pass();
});

for (const operand of ['pending input', 'native input recovery', 'waiting continuation', 'unfinished goal']) test('ordinary lineage renewal holds ' + operand + ' without restoring admission or authority', async t => {
    const f = await world(t);
    await f.recover();
    if (operand === 'pending input') await f.c.queueConversationInput({
        conversationId: f.cid,
        expectedGeneration: f.c.inspectConversation(f.cid).generation,
        text: 'Explicit pending owner input',
        mode: 'idle'
    }); else if (operand === 'native input recovery') f.s.run("UPDATE conversation_state SET data=json_set(data,'$.nativeInputRecovery',json('null')) WHERE conversation=?", f.cid); else if (operand === 'waiting continuation') f.s.run("UPDATE conversation_state SET resource='WAITING',data=json_set(data,'$.continuationAuthorized',json('true')) WHERE conversation=?", f.cid); else f.c.createGoal({
        endpoint: 'response',
        conversationId: f.cid,
        objective: 'Preserve separate goal recovery',
        criteria: ['No permission from renewal'],
        turnLimit: 1
    });
    const before = ledger(f.c);
    assert.equal(f.c.inspectIntegrationGrantRenewal(f.wid, f.target).eligible, false);
    assert.throws(() => f.c.renewOwnerIntegration(f.request(), () => {}), /held/);
    assert.equal(ledger(f.c), before);
    assert.equal(f.calls(), 1);
    f.pass();
});

test('a real cloned context remains stale after original root recovery and lineage renewal', async t => {
    const f = await world(t);
    const view = f.c.inspectConversation(f.cid);
    const choice = f.c.getConversationModelChoice(f.cid);
    const clone = await f.c.forkConversation({ conversationId: f.cid, expectedGeneration: view.generation, expectedModelRevision: choice.revision, kind: 'clone' });
    f.setModelConversation(clone.conversationId);
    await f.c.queueConversationInput({
        conversationId: clone.conversationId,
        expectedGeneration: clone.generation,
        text: 'Actual cloned context turn before root cancellation',
        mode: 'idle'
    });
    const result = await f.c.runConversation({ conversationId: clone.conversationId, model: f.model });
    assert.equal(result.status, 'delivered', JSON.stringify(result));
    f.setModelConversation(f.cid);
    assert.ok(f.c.effects.grantContext(result.workId).integration.some(grant => grant.grantId === f.grant.id));
    await f.recover();
    f.c.renewOwnerIntegration(f.request(), () => {});
    const before = ledger(f.c);
    assert.throws(() => f.c.effects.grantContext(result.workId), /effect source epoch/);
    assert.equal(ledger(f.c), before);
    assert.equal(f.calls(), 2);
    f.pass();
});

test('fully used lineage renewal preserves zero remaining operations for an actual current coordinator', async t => {
    const f = await world(t), old = await f.child();
    for (let i = 0; i < 3; i++)f.c.effects.allocate(old.workId, f.target, old.evidence, {
        origin: f.c.effects.sourceToken(f.identity()),
        ownerRoot: f.c.effects.ownerToken(f.wid),
        reviewedAssignmentId: old.assignmentId
    });
    await f.recover();
    const renewed = f.c.renewOwnerIntegration(f.request(), () => {});
    assert.equal(renewed.used, 3);
    assert.equal(f.c.inspectIntegrationDelegation(f.wid, f.target).existing.remaining, 0);
    const core = f.c.changeCore;
    const load = core.currentEvidence;
    const assertEvidence = core.assertCurrentEvidence;
    const ordinary = f.c.ordinaryCore;
    const launch = ordinary.h.launchEffect;
    let subject, emitted = false, launches = 0;
    ordinary.h.launchEffect = async () => {
        launches++;
        throw Error('Exhausted ceiling cannot launch');
    };
    core.currentEvidence = async id => {
        assert.equal(id, subject.workId);
        return subject.evidence;
    };
    core.assertCurrentEvidence = evidence => assert.deepEqual(evidence, subject.evidence);
    f.setAction(async () => {
        if (!emitted) {
            emitted = true;
            subject = await f.child();
            return { tool: { name: 'conversation_integrate', arguments: { reviewedAssignmentId: subject.assignmentId, targetId: f.target } } };
        }
        return { text: 'The original finite ceiling is exhausted' };
    });
    try {
        const view = f.c.inspectConversation(f.cid);
        await f.c.queueConversationInput({
            conversationId: f.cid,
            expectedGeneration: view.generation,
            text: 'Check the exact exhausted original ceiling',
            mode: 'idle'
        });
        const result = await f.c.runConversation({ conversationId: f.cid, model: f.model });
        assert.equal(result.status, 'delivered', JSON.stringify(result));
        await ordinary.drain();
    } finally {
        ordinary.h.launchEffect = launch;
        core.currentEvidence = load;
        core.assertCurrentEvidence = assertEvidence;
    }
    assert.equal(launches, 0);
    assert.equal(f.s.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?', f.grant.id).n, 3);
    assert.equal(f.s.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', subject.workId).n, 0);
    const history = (await f.c.getConversationHistory(f.cid)).sessionManager.getEntries();
    assert.ok(JSON.stringify(history).includes('Cumulative original-root integration operation allowance exhausted'));
    f.pass();
});

test('actual source terminal renews the original unbound lineage grant without native or model execution', async t => {
    const f = await world(t);
    await f.recover();
    const work = f.s.one('SELECT * FROM works WHERE id=?', f.wid);
    const budgets = f.s.all('SELECT * FROM budgets ORDER BY rowid');
    const runs = f.s.all('SELECT * FROM runs ORDER BY rowid');
    const file = path.join(f.root, 'lineage-ui.json');
    const draft = 'KEEP 한국어';
    await f.c.close();
    const steps = [
        { wait: 'Model: not selected', send: draft + '\x07t' },
        { wait: 'Setup and next actions', send: 'More settings and details\r' },
        { wait: 'More settings and details · current and saved configuration', send: 'Repository management\r' },
        { wait: 'Repository management · owner actions', send: 'Integration targets\r' },
        { wait: 'Integration targets · retained observations', send: f.target + '\r' },
        { wait: 'Original integration target · actions', send: 'Delegate ordinary integration to owner work\r' },
        { wait: 'Integration delegation · select original owner work', send: f.wid + '\r' },
        { wait: 'Original integration delegation held', send: '\x1b' },
        { wait: 'Original grant is stale', send: 'Review renewal of this original grant\r' },
        { wait: 'Owner reason to renew the same integration grant', send: 'Retain original target project and scope\r' },
        { wait: 'Review exact original grant renewal', send: '\r' },
        { wait: 'Confirm exact original grant renewal', send: 'Renew this original grant\r' },
        {
            wait: 'Original integration grant renewed',
            queries: [
                { sql: 'SELECT epoch FROM effect_delegations WHERE id=?', params: [f.grant.id], rows: [[f.grant.epoch + 1]] },
                { sql: 'SELECT * FROM works WHERE id=?', params: [f.wid], rows: [Object.values(work)] },
                { sql: 'SELECT * FROM budgets ORDER BY rowid', rows: budgets.map(Object.values) },
                { sql: 'SELECT * FROM runs ORDER BY rowid', rows: runs.map(Object.values) }
            ],
            send: '\x1b'
        },
        { wait: 'Integration delegation · select original owner work', send: 'Back\r' },
        { wait: 'Integration targets · retained observations', send: 'Back\r' },
        { wait: 'Repository management · owner actions', send: 'Close\r' },
        { wait: 'More settings and details · current and saved configuration', send: 'Return to request\r' },
        { wait: draft, assertDraft: draft, send: '\x15/quit\x1b[27u\r' }
    ];
    const env = {
        ...process.env,
        HOME: f.root,
        GITJIG_HOME: f.home,
        TMPDIR: f.root,
        PATH: path.dirname(process.execPath),
        TERM: 'xterm-256color',
        LANG: 'C.UTF-8',
        NODE_OPTIONS: '',
        NODE_PATH: ''
    };
    delete env.NODE_TEST_CONTEXT;
    await fs.writeFile(
        file,
        JSON.stringify({
            command: [
                process.execPath, '--import', './tests/ui/reopen-no-dispatch.mjs', 'dist/cli/entry.js',
                'conversation', 'ui', '--conversation', f.cid
            ],
            env,
            steps,
            timeoutSeconds: 8,
            gracefulShutdownSeconds: 2,
            expectedInputs: 1,
            database: path.join(f.home, 'state/controller.sqlite'),
            output: file + '.terminal'
        })
    );
    const result = JSON.parse((await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], { env, timeout: 11000, maxBuffer: 1048576 })).stdout);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stages, steps.length);
    assert.equal(result.terminalRestored, true);
    assert.equal(f.calls(), 1);
    f.pass();
});

export const run = suite(import.meta.filename, 'GITJIG_LINEAGE_RENEWAL_CASE');
