import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { scripted } from './effect-fixture.mjs';
import { localIntegration } from './local-integration-fixture.mjs';
import { contextAuthoritySnapshot } from '../../dist/controller/context-origin.js';
import { changeCommands } from '../../dist/ui/change-commands.js';
import { projectCommands } from '../../dist/ui/project-commands.js';
import { workCommands } from '../../dist/ui/work-commands.js';
import { HostCommands } from '../../dist/ui/host-commands.js';
import { uiText } from '../../dist/ui/i18n.js';

const model = scripted(() => ({ text: 'Explained the original checker.' }));

test('recover interrupted owner changes after project protection edits', async t => {
    const fixture = await localIntegration(t);
    await t.test('reconnect the same direct change without restoring its original Git grant', t => reconnectChange(t, fixture));
    await t.test('return to the owner project without adopting a later project or sending its draft', t => returnToProject(t, fixture));
});

async function reconnectChange(t, fixture) {
    const { projectId, source, targetId, reopen } = fixture;
    // Exceed the inline run metadata bound with a real capture manifest.
    const files = path.join(source, 'notes');
    await fs.mkdir(files);
    for (let n = 0; n < 256; n++) await fs.writeFile(path.join(files, 'a'.repeat(150) + n), 'Original note\n');
    let c = await reopen({ effectDelegations: [{ projectId, targetId, operationLimit: 1 }] });
    const { conversationId } = c.createConversation({ projectId });
    const owner = () => ({
        conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        expectedModelRevision: c.getConversationModelChoice(conversationId).revision, model, signal: t.signal
    });
    const queue = text => c.queueConversationInputWithContext({
        conversationId, expectedGeneration: owner().expectedGeneration, mode: 'idle', text
    });
    const raw = '//help explain the checker to @@team';
    await queue(raw);
    const first = await c.runConversation({ conversationId, model, signal: t.signal });
    assert.equal(first.status, 'delivered');
    const root = first.workId;
    const initial = await c.startConversationChange({ ...owner(), projectId, request: 'Change consumer.cjs to export3. Verify with check.cjs.' });
    assert.ok(initial.reviewReady, JSON.stringify(initial.blocked));
    const { workId } = initial;
    const grant = c.effects.grant(workId, targetId);
    assert.equal(grant.root, root);
    const work = id => c.store.one('SELECT * FROM works WHERE id=?', id);
    const edge = JSON.parse(work(workId).data).contextContinuation;
    assert.notEqual(JSON.parse(work(root).data).raw, raw);
    const protectedPaths = ['check.cjs'];
    const protect = expectedRevision => c.setProjectProtection({ projectId, expectedRevision, protectedPaths });
    const pending = await queue('Keep the original check and the value3 requirement.');
    const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', pending.inputId);
    const direction = () => c.store.one('SELECT * FROM conversation_directions WHERE source=?', input().source);
    const original = input(), obligation = direction();
    await protect(0);
    c = await reopen();
    const inspect = () => c.inspectChangeSourceRecovery(workId);
    const authorize = (review, validate = () => {}) => c.recoverChangeSource({
        workId, expectedContext: review.fingerprint, reason: 'Keep the original owner source and the updated protection.'
    }, validate);
    assert.throws(() => c.conversationChange(conversationId), /family source/);
    assert.throws(() => c.queueConversationInputWithContext({
        conversationId, expectedGeneration: owner().expectedGeneration, mode: 'idle', text: 'What remains?'
    }, undefined, 'dispatch'), { code: 'CHANGE_SOURCE_RECOVERY_REQUIRED', workId });
    assert.equal(c.inspectConversationInputs(conversationId)[0].withdrawEligible, false);
    const old = inspect();
    assert.ok(old.eligible, JSON.stringify(old.review));
    assert.equal(old.review.original, raw);
    assert.ok(c.store.one('SELECT length(data) AS bytes FROM runs WHERE id=?', old.review.producers[0].runId).bytes > 65536);
    await protect(1);
    await assert.rejects(authorize(old), /held or changed/);

    const review = inspect();
    assert.ok(review.eligible, JSON.stringify(review.review));
    const producer = review.review.producers[0];
    const consumed = c.store.one("SELECT id FROM conversation_inputs WHERE work=? AND state='CONSUMED'", root);
    const ledger = () => ({
        root: work(root), work: { ...work(workId) }, input: input(), direction: direction(),
        runs: c.store.one('SELECT count(*) AS count FROM runs'), allowance: c.inspectWorkAllowance(workId),
        sources: c.store.one('SELECT count(*) AS count FROM sources').count,
        grants: c.store.all('SELECT * FROM effect_delegations'), operations: c.store.all('SELECT * FROM effect_operations')
    });
    const before = ledger();
    const history = c.inspectConversation(conversationId).historyRef;
    await fs.rename(history, history + '.saved');
    try { await assert.rejects(authorize(review)); }
    finally { await fs.rename(history + '.saved', history); }
    assert.deepEqual(ledger(), before);
    const rollback = Error('Rollback controlled ledger drift');
    const held = mutate => assert.throws(() => c.store.tx(() => {
        mutate();
        assert.equal(inspect().eligible, false);
        throw rollback;
    }), error => error === rollback);
    held(() => c.store.run("UPDATE works SET state='CANCELLED' WHERE id=?", root));
    held(() => c.store.run("UPDATE works SET epoch=epoch+1 WHERE id=?", root));
    held(() => c.store.run("UPDATE budgets SET reserved=1 WHERE lineage=? AND kind='execution'", root));
    held(() => c.store.run("UPDATE sources SET origin=json_set(origin,'$.uid',-1) WHERE id=?", review.review.policy.sourceEventId));
    held(() => c.store.run("UPDATE sources SET origin=json_set(origin,'$.targetWorkId',?) WHERE id=?", root, edge.sourceEventId));
    held(() => c.store.run("UPDATE conversation_inputs SET state='INITIAL_RESERVED' WHERE id=?", pending.inputId));
    held(() => c.store.run("UPDATE runs SET data=json_set(data,'$.initialInputId',?) WHERE id=?", pending.inputId, producer.runId));
    assert.deepEqual(ledger(), before);
    const raced = await Promise.allSettled([authorize(review), authorize(review)]);
    assert.equal(raced.filter(r => r.status === 'fulfilled').length, 1, JSON.stringify(raced));
    const { value } = raced.find(r => r.status === 'fulfilled');
    const after = ledger();
    const { changeSourceRecovery, ...unchanged } = JSON.parse(after.work.data);
    assert.deepEqual(unchanged, JSON.parse(before.work.data));
    assert.deepEqual(after, { ...before, work: { ...before.work, data: after.work.data }, sources: before.sources + 1 });
    assert.equal(value.sourceId, changeSourceRecovery.sourceId);
    assert.equal(value.pending, 1);
    assert.deepEqual(input(), original);
    c = await reopen();
    assert.equal(c.conversationChange(conversationId).workId, workId);
    assert.doesNotThrow(() => c.assertConversationRequestContext(conversationId));
    assert.throws(() => c.store.tx(() => {
        c.store.run("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?", consumed.id);
        assert.throws(() => c.conversationChange(conversationId), /original consumed owner input/i);
        throw rollback;
    }), error => error === rollback);
    assert.throws(() => c.effects.grant(workId, targetId), /No actual current owner grant/);
    assert.ok(JSON.stringify(contextAuthoritySnapshot(c.store, [workId, root])).includes(value.sourceId));
    assert.throws(() => c.store.tx(() => {
        c.store.run("UPDATE sources SET raw=json_set(raw,'$.reason','Replaced') WHERE id=?", value.sourceId);
        assert.throws(() => c.conversationChange(conversationId), /source recovery/);
        assert.equal(c.inspectConversationInputs(conversationId)[0].withdrawEligible, false);
        throw rollback;
    }), error => error === rollback);

    const [delivery] = c.inspectConversationInputs(conversationId);
    assert.equal(delivery.ownerDelivery, 'feedback');
    assert.equal(delivery.withdrawEligible, true);
    assert.equal(delivery.retryEligible, false);
    c.recoverConversationInput({
        conversationId, inputId: pending.inputId, expectedContext: delivery.fingerprint, action: 'withdraw'
    });
    assert.deepEqual(direction(), obligation);
    const planned = await c.resumeConversationChange({ ...owner(), workId, expectedEpoch: value.epoch, maximumSteps: 1 });
    assert.equal(planned.phase, 'PLAN_READY', JSON.stringify(planned.blocked));
    assert.equal(planned.candidateVersion, initial.candidateVersion);
    assert.deepEqual(c.inspectChangeModelPrerequisites(workId), { stage: 'implement', roles: ['implementer'] });
    const plan = c.store.one('SELECT * FROM change_versions WHERE id=?', planned.planVersion);
    const judge = JSON.parse(plan.data).decisionLaunch;
    const launch = c.store.one('SELECT * FROM role_launches WHERE id=?', judge);
    assert.equal(JSON.parse(launch.data).planningVerificationProfile.supported, false);
    const refuse = (mutate, expected = { stage: 'held', roles: [] }) => assert.throws(() => c.store.tx(() => {
        mutate();
        assert.equal(c.changeCore.retainedCandidateStage(workId), 'held');
        assert.deepEqual(c.inspectChangeModelPrerequisites(workId), expected);
        throw rollback;
    }), error => error === rollback);
    // A missing profile also invalidates coverage. Only fresh independent planning can proceed.
    refuse(() => c.store.run("UPDATE role_launches SET data=json_remove(data,'$.planningVerificationProfile') WHERE id=?", judge),
        { stage: 'plan', roles: ['planner', 'challenger', 'adjudicator'] });
    refuse(() => c.store.run("UPDATE change_versions SET hash='different' WHERE id=?", planned.verificationVersion));
    refuse(() => c.store.run("UPDATE change_state SET candidate=base WHERE work=?", workId));
    c = await reopen();
    const ready = await c.driveChange({ workId, model, signal: t.signal });
    assert.ok(ready.reviewReady, JSON.stringify(ready.blocked));
    assert.notEqual(ready.candidateVersion, initial.candidateVersion);
    assert.ok(ready.checks.some(check => check.status === 'pass' && check.verification === planned.verificationVersion));
    assert.throws(() => c.effects.grant(workId, targetId), /No actual current owner grant/);
    assert.equal((await fixture.git('-C', fixture.receiver, 'rev-parse', 'refs/heads/main')).trim(), fixture.basisCommit);

    // One unsent item stays on the original change. The next advances with its ordinary reply.
    const leaveSibling = async (question, instruction) => {
        const selected = await queue(question), sibling = await queue(instruction);
        const reply = await c.runConversation({ conversationId, initialInputId: selected.inputId, model, signal: t.signal });
        await c.ordinaryCore.drain();
        assert.equal(reply.status, 'delivered');
        return sibling.inputId;
    };
    const carried = await leaveSibling('Explain the check.', 'Keep the original check.');
    const advanced = await leaveSibling('Explain the implementation.', 'Keep the value3 requirement.');
    await protect(2);
    assert.throws(() => c.conversationChange(conversationId), /protection changed/);
    assert.equal(c.inspectWorkRecovery(workId).predecessorRecovery, true);
    held(() => c.store.run("DELETE FROM observations WHERE id LIKE 'pending-owner-delivery:%' AND json_extract(data,'$.inputId')=?", carried));
    held(() => c.store.run("UPDATE conversation_directions SET data=json_remove(data,'$.affectedRunId') WHERE json_extract(data,'$.inputId')=?", advanced));
    const again = await authorize(inspect());
    assert.notEqual(again.sourceId, value.sourceId);
    assert.equal(again.pending, 2);
    assert.equal(c.conversationChange(conversationId).workId, workId);
    for (const inputId of [carried, advanced]) {
        const row = c.inspectConversationInputs(conversationId).find(entry => entry.inputId === inputId);
        assert.equal(row.retryEligible, false);
        assert.equal(row.withdrawEligible, true);
        c.recoverConversationInput({ conversationId, inputId, expectedContext: row.fingerprint, action: 'withdraw' });
    }
    assert.equal(c.inspectConversationInputs(conversationId).length, 0);
}

async function returnToProject(t, { root, source, reopen }) {
    const projectId = 'Original', project = path.join(root, 'original');
    await fs.mkdir(project);
    for (const file of ['consumer.cjs', 'check.cjs']) await fs.copyFile(path.join(source, file), path.join(project, file));
    const other = path.join(root, 'other');
    await fs.mkdir(other);
    let c = await reopen();
    await c.registerProject({ id: projectId, sourceRoot: project });
    await c.registerProject({ id: 'Q', sourceRoot: other });
    const { conversationId } = c.createConversation({ projectId });
    const view = () => c.inspectConversation(conversationId);
    const owner = () => ({
        conversationId, expectedGeneration: view().generation,
        expectedModelRevision: c.getConversationModelChoice(conversationId).revision, model, signal: t.signal
    });
    const queue = text => c.queueConversationInputWithContext({ conversationId, expectedGeneration: view().generation, mode: 'idle', text });
    const answer = async input => {
        const reply = await c.runConversation({ conversationId, initialInputId: input.inputId, model, signal: t.signal });
        assert.equal(reply.status, 'delivered');
        return reply.workId;
    };
    await answer(await queue('Explain this check.'));
    const initial = await c.startConversationChange({ ...owner(), projectId, request: 'Change consumer.cjs to export3. Verify with check.cjs.' });
    assert.ok(initial.reviewReady, JSON.stringify(initial.blocked));
    const { workId } = initial;
    const move = destination => c.changeConversationProject({ conversationId, projectId: destination, expectedGeneration: view().generation });
    await move('Q');
    const question = await queue('Describe the other project.');
    const carried = await queue('For Q only, keep the current entry point.');
    const reply = await answer(question);
    const latest = await queue('For Q only, simplify the output.');
    const draft = c.setDraft({ conversationId, expectedRevision: view().draft.revision, text: 'A separate request for Q.' });
    await c.setProjectProtection({ projectId, expectedRevision: 0, protectedPaths: ['check.cjs'] });
    c = await reopen();
    assert.throws(() => c.assertConversationRequestContext(conversationId), { code: 'CHANGE_SOURCE_RECOVERY_REQUIRED', workId });
    const pending = () => c.inspectConversationInputs(conversationId);
    const allowance = c.inspectWorkAllowance(workId);
    const transition = JSON.parse(c.store.one('SELECT data FROM works WHERE id=?', reply).data).scopeTransition;
    const original = c.store.one('SELECT * FROM sources WHERE id=?', transition.sourceId);
    c.store.run("UPDATE sources SET origin=json_set(origin,'$.uid',-1) WHERE id=?", original.id);
    try { assert.ok(pending().every(item => !item.withdrawEligible)); }
    finally { c.store.run('UPDATE sources SET origin=? WHERE id=?', original.origin, original.id); }
    await assert.rejects(move(projectId), /LIFECYCLE_HELD: input:/);
    for (const item of [carried, latest]) {
        const row = pending().find(entry => entry.inputId === item.inputId);
        assert.equal(row.ownerDelivery, 'separate');
        assert.equal(row.withdrawEligible, true);
        assert.equal(row.retryEligible, false);
        const control = { conversationId, inputId: item.inputId, expectedContext: row.fingerprint };
        assert.throws(() => c.recoverConversationInput({ ...control, action: 'retry' }));
        c.recoverConversationInput({ ...control, action: 'withdraw' });
    }
    const before = view();
    c.store.run("UPDATE sources SET origin=json_set(origin,'$.uid',-1) WHERE id=?", original.id);
    try { await assert.rejects(move(projectId), /LIFECYCLE_HELD: governed/); }
    finally { c.store.run('UPDATE sources SET origin=? WHERE id=?', original.origin, original.id); }
    assert.deepEqual(view(), before);
    const language = 'ko', routed = [];
    let select = false;
    const host = {
        controller: c, locale: () => language, isCurrent: id => id === conversationId, notice() {}, refresh: async () => {},
        controls: { draft: () => view().draft.text, launch: () => assert.fail('A return cannot run the change') },
        execute: (command, target, context) => {
            routed.push(command);
            assert.ok(routed.length <= 4);
            return commands.execute(command, target, context);
        },
        choose: async (_title, rows) => {
            if (view().projectId === projectId) {
                assert.equal(rows[1], uiText(language, 'workRecovery.changeSource'));
                return rows[0];
            }
            if (rows[0] === uiText(language, 'change.reviewBack')) {
                assert.equal(rows[1], uiText(language, 'change.selectOriginalProject', { project: projectId }));
                return rows[Number(select)];
            }
            assert.equal(rows[1], uiText(language, 'workRecovery.reviewProjectReturn', { project: projectId }));
            return rows[1];
        }
    };
    const commands = new HostCommands([...changeCommands(host), ...projectCommands(host), ...workCommands(host)]);
    assert.equal(await commands.execute('/change resume ' + workId, conversationId), 'cancelled');
    assert.deepEqual(view(), before);
    select = true;
    await commands.execute('/work ' + workId, conversationId);
    assert.deepEqual(routed, ['/change resume ' + workId, '/project ' + projectId, '/work ' + workId]);
    assert.equal(view().projectId, projectId);
    assert.equal(view().generation, before.generation + 1);
    assert.equal(view().workId, reply);
    assert.equal(view().draft.text, draft.text);
    assert.equal(view().draft.revision, draft.revision);
    assert.deepEqual(c.inspectWorkAllowance(workId), allowance);
    assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 0);
    const review = c.inspectChangeSourceRecovery(workId);
    assert.ok(review.eligible, JSON.stringify(review.review));
    assert.equal(review.review.replyProject, 'Q');
    const restored = await c.recoverChangeSource({ workId, expectedContext: review.fingerprint, reason: 'Review the original change.' }, () => {});
    assert.throws(() => c.effects.grantContext(reply), /Context origin unavailable/);
    const ready = await c.resumeConversationChange({ ...owner(), workId, expectedEpoch: restored.epoch });
    assert.ok(ready.reviewReady, JSON.stringify(ready.blocked));
    await assert.rejects(async () => c.queueConversationInputWithContext({
        conversationId, expectedGeneration: view().generation, mode: 'idle', text: draft.text, draftRevision: draft.revision
    }, t.signal, 'dispatch', true), { code: 'MANAGED_REPLY_CHANGED', workId });
    assert.deepEqual(view().draft, before.draft);
    assert.equal(c.inspectConversationInputs(conversationId).length, 0);
}
