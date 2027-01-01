import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { changeCommands } from '../../dist/ui/change-commands.js';
import { workCommands } from '../../dist/ui/work-commands.js';
import { reviewChangeFeedback, reviewConversationInputs } from '../../dist/ui/input-commands.js';
import { HostCommands } from '../../dist/ui/host-commands.js';
import { uiText } from '../../dist/ui/i18n.js';
import { configuredRuntimeProfile, runtimeFixtureHome } from '../runtime/profile.mjs';
import { cleanupFixture, scripted, withValueCases } from './effect-fixture.mjs';
import { toolReceipt } from './assignment-steps-fixture.mjs';

const runtimeProfile = configuredRuntimeProfile();
const delegate = 'Delegate a new investigation of the checker.';
function investigationModel(onContinuation) {
    return scripted(({ messages }) => {
        const turn = messages.slice(messages.findLastIndex(m => m.role === 'user'));
        const request = turn[0].content.map(part => part.text).join('');
        if (request.startsWith('Explicitly resumed authorized dependency outcomes')) onContinuation();
        if (!request.includes(delegate)) return { text: 'Run the local check.' };
        if (turn.some(m => m.role === 'toolResult' && m.toolName === 'conversation_assign')) {
            const receipt = toolReceipt({ messages }, 'conversation_assign');
            return { tool: { name: 'conversation_wait', arguments: { resultHandles: [receipt.assignmentId] } } };
        }
        return { tool: { name: 'conversation_assign', arguments: {
            projectId: 'P', operation: 'investigate', instructions: 'Describe the local check.', resultDependency: true
        } } };
    });
}

async function saveChangeFeedback(c, conversationId, workId, signal) {
    const view = () => c.inspectConversation(conversationId);
    const before = c.inspectWorkAllowance(workId);
    const pending = () => c.inspectPendingOwnerInstructions(workId, conversationId).entries
        .map(row => [row.inputId, row.text, row.withdrawn]);
    const earlier = pending();
    const text = 'Double-check the same requirement before handoff.';
    const draft = c.setDraft({ conversationId, expectedRevision: view().draft.revision, text });
    const submit = async intent => c.queueConversationInputWithContext({
        conversationId, expectedGeneration: view().generation, draftRevision: draft.revision, mode: 'idle', text
    }, signal, intent, true);
    await assert.rejects(submit('dispatch'), { code: 'MANAGED_REPLY_CHANGED', workId });
    const review = async (locale, save) => reviewChangeFeedback({
        controller: c, isCurrent: id => id === conversationId, locale: () => locale,
        show: async (_title, body, action) => {
            for (const part of [text, workId, '/new project']) assert.ok(body.includes(part));
            await action.run();
        },
        choose: async (_title, actions) => {
            assert.deepEqual(actions, ['input.recoveryBackUnchanged', 'input.keepChangeFeedback'].map(key => uiText(locale, key)));
            return actions[save ? 1 : 0];
        }
    }, conversationId, text, () => true);
    assert.equal(await review('ko', false), undefined);
    const reviewed = await review('en', true);
    await assert.rejects(submit({ ...reviewed, workId: view().workId }), /feedback target changed/);
    c.store.run(`CREATE TEMP TRIGGER fail_feedback BEFORE UPDATE OF state ON conversation_inputs
        WHEN NEW.state='CONFLICTED' BEGIN SELECT RAISE(ABORT,'Storage fault'); END`);
    try { await assert.rejects(submit(reviewed), { code: 'DRAFT_ACKNOWLEDGEMENT_UNAVAILABLE', workId }); }
    finally { c.store.run('DROP TRIGGER fail_feedback'); }
    assert.deepEqual({ conversationId, ...view().draft }, draft);
    assert.deepEqual(c.inspectConversationInputs(conversationId), []);
    assert.deepEqual(pending(), earlier);
    const saved = await submit(reviewed);
    assert.equal(saved.state, 'CONFLICTED');
    assert.equal(saved.acknowledgedDraft.text, '');
    assert.deepEqual(c.inspectConversationInputs(conversationId), []);
    assert.deepEqual(pending(), [...earlier, [saved.inputId, text, true]]);
    assert.deepEqual(c.inspectWorkAllowance(workId), before);
    assert.equal(c.inspectChange(workId).reviewReady, false);
}

test('owner corrections still gate the reviewed change after ordinary conversation takes over', { timeout: 120_000 }, async t => {
    const { root, home } = await runtimeFixtureHome(t, 'owner-corrections-');
    const project = path.join(root, 'project'), destination = path.join(root, 'delivery');
    await fs.mkdir(project);
    await fs.writeFile(path.join(project, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(path.join(project, 'check.cjs'), withValueCases(
        "console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n"));
    const open = () => openController({ installationHome: home, runtimeProfile });
    let c = await open(), passed = false;
    try {
        await c.registerProject({ id: 'P', sourceRoot: project });
        await t.test('replacing a wait checks the original scope and any newer owner direction', async t => {
            const { conversationId } = c.createConversation({ projectId: null });
            let continuations = 0;
            const model = investigationModel(() => continuations++);
            const owner = () => ({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation});
            const queue = text => c.queueConversationInputWithContext({...owner(), text, mode:'idle'});
            const send = input => c.runConversation({conversationId, initialInputId: input.inputId, model, signal: t.signal});
            const pending = input => c.inspectConversationInputs(conversationId).find(row => row.inputId === input.inputId);
            const check = (input, alter) => {
                const expectedContext = pending(input).fingerprint;
                const review = () => c.recoverConversationInput({conversationId, inputId: input.inputId, expectedContext, action:'retry'});
                assert.equal(pending(input).replaceWait, true);
                const rollback = Error('Restore original wait');
                assert.throws(() => c.store.tx(() => {
                    alter();
                    assert.equal(pending(input).retryEligible, false);
                    assert.throws(review);
                    throw rollback;
                }), e => e === rollback);
                review();
            };
            const previous = await send(await queue('Explain the project setup.'));
            assert.equal(previous.status, 'delivered');
            await c.changeConversationProject({...owner(), projectId:'P'});
            const start = await queue(delegate);
            const skipped = await queue('Show the project setup again.');
            const next = await queue('Explain @consumer.cjs in the selected project.');
            const message = await queue('Explain @check.cjs in this project.');
            const first = await send(start);
            assert.equal(first.status, 'waiting');
            await c.ordinaryCore.drain();
            check(message, () => c.store.run('UPDATE works SET predecessor=NULL WHERE id=?', first.workId));
            const answer = await send(message);
            assert.equal(answer.status, 'delivered');
            const capture = JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?', answer.runId).data).inputContext;
            assert.equal(capture.projectId, 'P');
            assert.deepEqual(capture.files.map(file => file.path), ['check.cjs']);

            await c.close();
            c = await open();
            const old = c.inspectWorkAllowance(previous.workId).execution;
            const current = c.inspectWorkAllowance(answer.workId).execution;
            const recover = (input, action) => {
                const request = pending(input);
                assert.equal(request.workId, previous.workId);
                assert.equal(request.replyWorkId, answer.workId);
                assert.equal(request.replaceWait, undefined);
                c.recoverConversationInput({conversationId, inputId: input.inputId, action, expectedContext: request.fingerprint});
            };
            recover(skipped, 'withdraw');
            recover(next, 'retry');
            assert.deepEqual(c.inspectWorkAllowance(answer.workId).execution, current);
            const delivered = await send(next);
            assert.equal(delivered.status, 'delivered');
            assert.equal(delivered.workId, answer.workId);
            assert.deepEqual(c.inspectWorkAllowance(previous.workId).execution, old);
            assert.equal(c.inspectWorkAllowance(answer.workId).execution.consumed, current.consumed + 1);

            const second = await send(await queue(delegate));
            assert.equal(second.status, 'waiting');
            const newer = await queue('Use this question before returning the delegated result.');
            await c.ordinaryCore.drain();
            await c.close();
            c = await open();
            assert.equal(c.inspectConversationWait(conversationId), undefined);
            check(newer, () => c.store.run("UPDATE conversation_directions SET data=json_set(data,'$.affectedRunId',?) WHERE source=?",
                first.runId, newer.sourceId));
            assert.equal((await send(newer)).status, 'delivered');
            assert.equal(continuations, 0);
            assert.deepEqual(c.inspectConversationInputs(conversationId), []);
        });
        await t.test('pending questions survive a reply until answered, withdrawn or assessed', async t => {
            const { conversationId } = c.createConversation({ projectId: 'P' });
            let continuations = 0;
            const model = investigationModel(() => continuations++);
            const owner = () => ({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation });
            const queue = text => c.queueConversationInputWithContext({ ...owner(), text, mode: 'idle' });
            const { workId, reviewReady } = await c.startConversationChange({
                ...owner(), projectId: 'P', model, expectedModelRevision: c.getConversationModelChoice(conversationId).revision,
                request: 'Change consumer.cjs to export3. Verify with check.cjs.'
            });
            assert.equal(reviewReady, true);
            const first = await queue(delegate);
            const second = await queue('How do I run the check locally?');
            const stop = await queue('Keep the original consumer requirement.');
            const later = await queue('Keep exporting value3.');
            const latest = await queue('Explain how the check passed.');
            const row = input => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', input.inputId);
            const submitted = row(later);
            const send = initialInputId => c.runConversation({ conversationId, initialInputId, model, signal: t.signal });
            assert.equal((await send(first.inputId)).status, 'waiting');
            await c.ordinaryCore.drain();
            const wait = c.inspectConversationWait(conversationId);
            assert.equal(wait.targets[0].state, 'COMPLETE');
            assert.equal(continuations, 0);
            await c.close();
            c = await open();
            const reviewed = c.inspectConversationInputs(conversationId).filter(input => input.replaceWait);
            assert.deepEqual(reviewed.map(input => input.inputId), [latest.inputId]);
            const control = {conversationId, inputId: latest.inputId, expectedContext: reviewed[0].fingerprint};
            assert.throws(() => c.recoverConversationInput({...control, action: 'withdraw'}));
            await assert.rejects(send(second.inputId), /owner attribution/);
            const before = row(latest), allowance = c.inspectWorkAllowance(wait.workId);
            const host = {
                controller: c, isCurrent: id => id === conversationId,
                show: async (_title, body, action) => {
                    assert.ok(body.includes(before.text));
                    assert.ok(body.includes(uiText('en', 'input.replaceWaitNext')));
                    await action.run();
                },
                choose: async (_title, actions) => {
                    assert.deepEqual(actions, ['Back without changes', 'Send message and end wait']);
                    return actions[1];
                },
                retry: async (id, input) => {
                    assert.equal(id, conversationId);
                    assert.equal(input.inputId, latest.inputId);
                    c.recoverConversationInput({...control, action: 'retry'});
                    assert.deepEqual(row(latest), before);
                    assert.equal((await send(input.inputId)).status, 'delivered');
                }
            };
            const preview = {...host, locale: () => 'ko', show: async (_title, body) => {
                assert.ok(body.includes(uiText('ko', 'input.replaceWaitNext')));
                assert.ok(!body.includes(reviewed[0].explanation));
            }};
            const selection = {originalInput: reviewed[0]};
            assert.equal(await reviewConversationInputs(preview, conversationId, selection), 'cancelled');
            assert.deepEqual(c.inspectWorkAllowance(wait.workId), allowance);
            assert.deepEqual(c.inspectConversationWait(conversationId), wait);
            assert.equal(await reviewConversationInputs(host, conversationId, selection), 'started');
            assert.equal(c.inspectConversationWait(conversationId), undefined);
            assert.equal(continuations, 0);
            const pending = () => c.inspectConversationInputs(conversationId).find(input => input.inputId === stop.inputId);
            const held = pending();
            assert.equal(held.ownerDelivery, 'feedback');
            assert.equal(held.retryEligible, false);
            assert.equal(held.withdrawEligible, true);
            const withdraw = () => c.recoverConversationInput({
                conversationId, inputId: stop.inputId, action: 'withdraw', expectedContext: held.fingerprint
            });
            const receipt = c.store.one(`SELECT * FROM observations WHERE json_extract(data,'$.kind')='pending-owner-delivery'
                AND json_extract(data,'$.inputId')=?`, stop.inputId);
            c.store.run('UPDATE observations SET data=? WHERE id=?', '{}', receipt.id);
            assert.equal(pending().withdrawEligible, false);
            assert.throws(withdraw);
            await assert.rejects(send(stop.inputId), /generation/);
            c.store.run('UPDATE observations SET data=? WHERE id=?', receipt.data, receipt.id);
            const original = row(second);
            c.store.run('UPDATE conversation_inputs SET text=? WHERE id=?', 'Different request', second.inputId);
            await assert.rejects(send(second.inputId), /generation/);
            c.store.run('UPDATE conversation_inputs SET text=? WHERE id=?', original.text, second.inputId);
            withdraw();
            assert.equal(row(stop).generation, submitted.generation);
            assert.equal((await send(second.inputId)).status, 'delivered');
            assert.deepEqual(row(later), submitted);
            assert.equal((await c.driveChange({ workId, model, signal: t.signal })).reviewReady, true);
            assert.deepEqual(row(later), submitted);
            assert.deepEqual(c.inspectConversationInputs(conversationId), []);
            assert.equal(c.inspectConversationInputCapacity(conversationId).historicalApplied, 1);
            for (const input of [stop, later])
                assert.equal(c.interactionCore.impacts(workId).find(row => row.input_id === input.inputId)?.data.decision?.impact, 'explanation');
            const followup = await queue(delegate);
            assert.equal((await send(followup.inputId)).status, 'waiting');
            await c.ordinaryCore.drain();
            assert.equal(c.inspectConversation(conversationId).state, 'IDLE');
            assert.equal(continuations, 1);
            assert.deepEqual(c.store.all('SELECT state FROM conversation_assignments WHERE source_conversation=?', conversationId)
                .map(row => row.state), ['COMPLETE', 'COMPLETE']);
            assert.deepEqual(row(later), submitted);
            assert.deepEqual(c.inspectConversationInputs(conversationId), []);
        });
        const { conversationId } = c.createConversation({ projectId: 'P' });
        const correctionContexts = [];
        const model = scripted(() => ({ text: 'Owner input received.' }), ({role, body, result}) => {
            if (body?.context.sourceInputChain?.some(input => input.text.includes('@decision.txt'))) {
                correctionContexts.push({ stage: body.context.stage, files: body.context.ownerInputFiles });
            }
            if (role === 'planner') result.plan.intent = result.plan.requirements[0].text;
        });
        const owner = () => ({
            conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
            expectedModelRevision: c.getConversationModelChoice(conversationId).revision, model, signal: t.signal
        });
        const queue = text => c.queueConversationInputWithContext({
            conversationId, expectedGeneration: owner().expectedGeneration, text, mode: 'idle'
        });
        const reply = async () => {
            const response = await c.runConversation({conversationId, model, signal: t.signal});
            assert.equal(response.status, 'delivered');
        };
        const request = 'Change consumer.cjs to export3. Verify with check.cjs.';
        const initial = await c.startConversationChange({...owner(), projectId: 'P', request});
        assert.equal(initial.reviewReady, true, JSON.stringify(initial.blocked));
        const { workId } = initial;
        const instructions = () => c.inspectPendingOwnerInstructions(workId, conversationId);
        const resume = () => c.resumeConversationChange({...owner(), workId, expectedEpoch: c.inspectWork(workId).epoch});
        const other = path.join(root, 'other');
        await fs.mkdir(other);
        await c.registerProject({id: 'Q', sourceRoot: other});
        const move = projectId => c.changeConversationProject({conversationId, expectedGeneration: owner().expectedGeneration, projectId});
        const withdrawDelivery = async (text, kind) => {
            const input = await queue(text);
            const inspect = () => c.inspectConversationInputs(conversationId).find(row => row.inputId === input.inputId);
            const pending = inspect();
            assert.equal(pending.ownerDelivery, kind);
            assert.equal(pending.retryEligible, false);
            assert.equal(pending.withdrawEligible, true);
            const control = {conversationId, inputId: input.inputId, expectedContext: pending.fingerprint};
            assert.throws(() => c.recoverConversationInput({...control, action: 'retry'}));
            const direction = () => c.store.one('SELECT * FROM conversation_directions WHERE source=?', input.sourceId);
            const before = direction(), allowance = c.inspectWorkAllowance(workId);
            const rollback = Error('Restore the original test fixture');
            assert.throws(() => c.store.tx(() => {
                c.store.run("UPDATE conversation_directions SET data=json_set(data,'$.affectedGeneration',-1) WHERE source=?", input.sourceId);
                assert.equal(inspect().withdrawEligible, false);
                assert.throws(() => c.recoverConversationInput({...control, action: 'withdraw'}));
                throw rollback;
            }), error => error === rollback);
            const host = {
                controller: c, isCurrent: id => id === conversationId,
                show: async (_title, body, action) => {
                    assert.ok(body.includes(text));
                    assert.match(body, kind === 'feedback' ? /independent assessment/ : /separate from the earlier project/);
                    await action.run();
                },
                choose: async (_title, actions) => {
                    assert.deepEqual(actions, ['Back without changes', 'Withdraw conversation delivery only']);
                    return actions[1];
                },
                notice: message => assert.match(message, kind === 'feedback' ? /original change/ : /Request withdrawn/)
            };
            const preview = { ...host, locale: () => 'ko', show: async (_title, body) => {
                assert.ok(body.includes(uiText('ko', kind === 'feedback' ? 'input.ownerChangeNext' : 'input.separateScopeNext')));
                assert.ok(!body.includes(pending.explanation));
            } };
            assert.equal(await reviewConversationInputs(preview, conversationId, { originalInput: pending }), 'cancelled');
            assert.deepEqual(inspect(), pending);
            assert.equal(await reviewConversationInputs(host, conversationId, { originalInput: pending }), 'completed');
            assert.deepEqual(direction(), before);
            assert.deepEqual(c.inspectWorkAllowance(workId), allowance);
            assert.equal(inspect(), undefined);
            return input;
        };
        // Independent assessment can precede ordinary delivery. The original
        // QUEUED row remains evidence even when it no longer needs a reply.
        const applied = await queue('Keep exporting value3. Leave the check unchanged.');
        assert.equal((await c.driveChange({ workId, model, signal: t.signal })).reviewReady, true);
        const appliedRow = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', applied.inputId);
        const retained = appliedRow();
        assert.equal(retained.state, 'QUEUED');
        await c.close();
        c = await open();
        assert.equal(c.inspectConversationInputCapacity(conversationId).historicalApplied, 1);
        await assert.rejects(c.runConversation({ conversationId, model, initialInputId: applied.inputId }), /already applied/);
        c.store.run('UPDATE conversation_inputs SET work=NULL WHERE id=?', applied.inputId);
        const [damaged] = c.inspectConversationInputs(conversationId);
        assert.equal(damaged.retryEligible, false);
        assert.equal(damaged.withdrawEligible, false);
        await assert.rejects(c.runConversation({ conversationId, model }), /decision unavailable/);
        c.store.run('UPDATE conversation_inputs SET work=? WHERE id=?', workId, applied.inputId);
        const assessedDirection = c.store.one('SELECT data FROM conversation_directions WHERE source=?', applied.sourceId);
        c.store.run("UPDATE conversation_directions SET data=json_remove(data,'$.decision') WHERE source=?", applied.sourceId);
        await assert.rejects(c.runConversation({ conversationId, model }), /decision unavailable/);
        c.store.run('UPDATE conversation_directions SET data=? WHERE source=?', assessedDirection.data, applied.sourceId);
        assert.deepEqual(appliedRow(), retained);
        // No ordinary turn has replaced the direct managed cursor yet.
        const early = await withdrawDelivery('Check my earlier instructions before delivery.', 'feedback');
        assert.equal(c.inspectChange(workId).reviewReady, false);
        assert.deepEqual(instructions().entries.map(row => [row.inputId, row.withdrawn]), [[early.inputId, true]]);
        assert.equal((await resume()).reviewReady, true);
        await move('Q');
        const separate = await withdrawDelivery('This question only concerns Q.', 'separate');
        await move('P');
        assert.equal(c.inspectChange(workId).reviewReady, true);
        assert.ok(!c.interactionCore.impacts(workId).some(row => row.input_id === separate.inputId));
        const guidance = 'Use the original project conventions.';
        await fs.writeFile(path.join(project, 'AGENTS.md'), guidance);
        const explanation = await queue('Explain the check. Keep the requirement unchanged.');
        await reply();
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', explanation.inputId).state, 'CONSUMED');
        assert.deepEqual(appliedRow(), retained);
        assert.deepEqual(c.inspectConversationInputs(conversationId), []);
        assert.equal(instructions().entries[0].text, 'Explain the check. Keep the requirement unchanged.');
        const cursor = c.inspectConversation(conversationId).workId;
        assert.notEqual(cursor, workId);
        assert.equal(c.inspectConversation(conversationId).label, request);
        const explained = await resume();
        assert.equal(explained.reviewReady, true, JSON.stringify(explained.blocked));
        assert.equal(explained.candidateVersion, initial.candidateVersion);
        const prepare = () => c.prepareReviewedFolderCopy({workId, destination});
        const preview = await prepare();
        const attachment = path.join(project, 'decision.txt');
        const decision = 'Use value4 in the same change and update the check.';
        await fs.writeFile(attachment, decision);
        const correction = await queue('Apply the revised requirement in @decision.txt before delivery.');
        await fs.writeFile(attachment, 'Use value9 instead.');
        assert.equal(c.inspectChange(workId).reviewReady, false, 'The old result is held even before the ordinary reply');
        await reply();
        const direction = () => c.store.one('SELECT * FROM conversation_directions WHERE source=?', correction.sourceId);
        const ordinary = direction();
        assert.equal(JSON.parse(ordinary.data).affectedWorkId, cursor);
        assert.equal(c.inspectChange(workId).reviewReady, false);
        assert.throws(() => preview.assertCurrent());
        await assert.rejects(preview.copy(t.signal, () => {}));
        await c.close();
        c = await open();
        const held = c.inspectChange(workId);
        assert.equal(held.phase, 'BLOCKED');
        assert.equal(held.recordedPhase, 'REVIEW_READY');
        assert.deepEqual(held.execution, explained.execution);
        assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 1);
        await assert.rejects(prepare());
        await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
        const { context } = JSON.parse(c.store.one('SELECT data FROM conversation_inputs WHERE id=?', correction.inputId).data);
        const artifact = path.join(home, 'state', 'input-context', context.operationId, context.files.find(file => file.path === 'decision.txt').artifactId);
        await fs.rename(artifact, artifact + '.held');
        try {
            const unavailable = await resume();
            assert.equal(unavailable.reviewReady, false);
            assert.equal(unavailable.phase, 'BLOCKED');
            assert.ok(unavailable.blocked.some(reason => reason.includes('Cannot verify submitted files for owner input ' + correction.inputId)));
            assert.ok(unavailable.blocked.every(reason => !reason.includes(home)));
            assert.deepEqual(correctionContexts, []);
            assert.deepEqual(c.inspectChange(workId).execution, held.execution);
            assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 1);
            await assert.rejects(prepare());
        } finally {
            await fs.rename(artifact + '.held', artifact);
        }
        const revised = await resume();
        assert.equal(revised.reviewReady, true, JSON.stringify(revised.blocked));
        for (const stage of ['source-fit', 'planning', 'planning-challenge', 'planning-adjudication', 'implementation', 'fresh-review', 'review-adjudication'])
            assert.ok(correctionContexts.some(sent => sent.stage === stage), stage);
        for (const sent of correctionContexts) assert.deepEqual(sent.files, [
            { path: 'AGENTS.md', text: guidance, inputIds: [explanation.inputId, correction.inputId] },
            { path: 'decision.txt', text: decision, inputIds: [correction.inputId] }
        ], sent.stage);
        assert.notEqual(revised.candidateVersion, initial.candidateVersion);
        assert.ok(revised.execution.consumed > held.execution.consumed);
        assert.ok(revised.checks.some(check => check.candidate === revised.candidateVersion && check.status === 'pass' && check.check_id === 'value4'));
        assert.ok(revised.launches.some(role => role.role === 'reviewer' && role.status === 'COMPLETE' && role.data.inputVersions.candidate === revised.candidateVersion));
        assert.deepEqual(direction(), ordinary, 'Managed assessment preserves the original dialogue and wait evidence');
        await c.close();
        c = await open();
        assert.equal(c.inspectChange(workId).reviewReady, true);
        assert.equal(c.inspectConversation(conversationId).label,request);
        const linked = c.inspectNotifications(conversationId,{presentRoles:true}).filter(row=>row.linkedRole);
        for (const role of ['planner','implementer','reviewer']) assert.ok(linked.some(row=>row.linkedRole===role));
        const history = (await c.getConversationHistory(conversationId)).sessionManager.getBranch();
        const delivered = history.filter(row=>row.type==='custom_message' && row.customType==='gitjig.coordination-notice');
        assert.ok(delivered.length>0);
        for (const row of delivered) {
            const link = linked.find(notice=>notice.id===row.details.noticeId);
            assert.ok(link);
            assert.equal(c.inspectCoordinationNoticePresentation(conversationId,row.details,row.content)?.linkedRole,link.linkedRole);
        }
        const copy = await prepare();
        assert.equal(copy.review.candidateVersion, revised.candidateVersion);
        // Use the actual planning, check and independent review evidence. The
        // synthetic folder fixture cannot exercise the selected version reads.
        const version = t.mock.method(c.changeCore, 'versionRecord'), quality = t.mock.method(c.changeCore, 'selectedEvidence');
        try {
            for (let i = 0; i < 12; i++) copy.assertCurrent();
            assert.ok(quality.mock.callCount() >= 12);
            const reads = () => version.mock.calls.filter(call => call.result.kind === 'contracts').length;
            assert.ok(reads() <= 1, 'Unchanged review must not reload the complete contracts payload for each guard');
            const before = reads();
            c.store.run('UPDATE works SET data=data WHERE id=?', workId);
            copy.assertCurrent();
            assert.ok(reads() > before, 'A changed database requires fresh proof');
            await copy.copy(t.signal, () => {});
        } finally {
            quality.mock.restore();
            version.mock.restore();
        }
        assert.equal(await fs.readFile(path.join(destination, 'consumer.cjs'), 'utf8'), 'module.exports=4;\n');
        assert.equal(await fs.readFile(path.join(project, 'consumer.cjs'), 'utf8'), 'module.exports=2;\n');

        await move('Q');
        assert.equal(instructions(), undefined);
        assert.notEqual(c.inspectConversation(conversationId).label, request);
        await fs.writeFile(path.join(other, 'AGENTS.md'), 'Private guidance for Q.');
        const unrelated = await queue('Inspect only Q. It has no consumer.cjs.');
        assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 0);
        await reply();
        assert.equal(c.inspectChange(workId).reviewReady, true);
        await move('P');
        assert.equal(c.conversationChange(conversationId).workId, workId);
        assert.equal(c.listConversations().find(view => view.conversationId === conversationId).label, request);
        const next = await c.prepareReviewedFolderCopy({workId, destination: path.join(root, 'next')});
        const hold = 'Hold the copy until you confirm the reviewed value is still correct.';
        const withdrawn = await queue(hold);
        const pending = c.inspectConversationInputs(conversationId).find(row => row.inputId === withdrawn.inputId);
        assert.equal(pending?.withdrawEligible, true);
        assert.throws(() => next.assertCurrent());
        c.recoverConversationInput({conversationId, inputId: withdrawn.inputId, expectedContext: pending.fingerprint, action: 'withdraw'});
        await c.close();
        c = await open();
        assert.equal(c.inspectChange(workId).reviewReady, false, 'Withdrawing delivery cannot restore standing');
        assert.ok(!c.inspectConversationInputs(conversationId).some(row => row.inputId === withdrawn.inputId));
        const before = c.inspectChange(workId);
        const heldInstructions = c.inspectChangeResumeDirections(workId);
        let summaries = 0, inspections = 0;
        const reader = new HostCommands(changeCommands({
            controller: c, isCurrent: id => id === conversationId, controls: {},
            execute: async () => assert.fail('Inspection cannot launch another command'),
            choose: async (_title, rows) => {
                const action = uiText('en', 'result.readInstructions');
                assert.ok(rows.includes(action));
                return action;
            },
            show: async (title, text, action) => {
                if (title === uiText('en', 'result.title')) {
                    assert.ok(!text.includes(hold));
                    if (++summaries === 1) await action.run();
                    return;
                }
                inspections++;
                assert.ok(text.includes(hold) && text.includes(uiText('en', 'result.instructionWithdrawn')));
                assert.ok(!text.includes('Inspect only Q.'));
            }
        }));
        await reader.execute('/result ' + workId, conversationId);
        assert.equal(inspections, 1);
        assert.equal(summaries, 2);
        assert.deepEqual(c.inspectChangeResumeDirections(workId), heldInstructions);
        assert.deepEqual(c.inspectChange(workId), before);
        await assert.rejects(c.prepareReviewedFolderCopy({workId, destination: path.join(root, 'next')}));
        await assert.rejects(fs.stat(path.join(root, 'next')), {code:'ENOENT'});
        const returned = await queue('Explain the project layout. The requirement is unchanged.');
        const chain = c.interactionCore.impacts(workId, true);
        assert.ok(!chain.some(row => row.input_id === unrelated.inputId));
        assert.deepEqual(chain.filter(row => row.data.effectHold).map(row => row.input_id), [withdrawn.inputId, returned.inputId]);
        assert.deepEqual(instructions().entries.map(row => [row.inputId, row.withdrawn]), [[withdrawn.inputId, true], [returned.inputId, false]]);
        // A work-level resume can assess this direction before ordinary delivery.
        const assessed = await c.driveChange({workId, model, signal: t.signal});
        assert.equal(assessed.reviewReady, true, JSON.stringify(assessed.blocked));
        assert.deepEqual(correctionContexts.at(-1).files, [
            { path: 'AGENTS.md', text: guidance, inputIds: [explanation.inputId, correction.inputId, withdrawn.inputId, returned.inputId] },
            { path: 'decision.txt', text: decision, inputIds: [correction.inputId] }
        ]);
        await reply();
        assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 0);
        assert.deepEqual(instructions(), { entries: [], omitted: 0 });
        assert.equal(c.inspectChange(workId).reviewReady, true);
        assert.equal(c.interactionCore.impacts(workId).find(row => row.input_id === withdrawn.inputId)?.data.decision?.impact, 'explanation');
        assert.deepEqual(c.inspectChange(workId).execution, assessed.execution);
        const reviewer = revised.launches.find(launch => launch.role === 'reviewer' && launch.data.inputVersions.candidate === revised.candidateVersion);
        const roleConversation = c.store.one("SELECT conversation FROM conversation_state WHERE json_extract(data,'$.runId')=?", reviewer.run).conversation;
        await fs.writeFile(attachment, 'Review the earlier decision. Keep the requirement unchanged.');
        const question = await c.queueConversationInputWithContext({
            conversationId: roleConversation, expectedGeneration: c.inspectConversation(roleConversation).generation,
            text: 'Explain the check in light of @decision.txt', mode: 'idle'
        });
        assert.equal(c.inspectChange(workId).reviewReady, false);
        const replyToRole = await c.runConversation({ conversationId: roleConversation, initialInputId: question.inputId, model, signal: t.signal });
        assert.equal(replyToRole.status, 'delivered');
        assert.notEqual(c.inspectConversation(roleConversation).workId, workId);
        await c.close();
        c = await open();
        assert.equal(c.inspectChange(workId).reviewReady, false);
        // Two valid captures with the same paths cannot be interchanged after the ordinary answer.
        const original = c.store.one('SELECT i.data,s.origin FROM conversation_inputs i JOIN sources s ON s.id=i.source WHERE i.id=?', question.inputId);
        const setQuestion = (data, origin) => c.store.tx(() => {
            c.store.run('UPDATE conversation_inputs SET data=? WHERE id=?', data, question.inputId);
            c.store.run('UPDATE sources SET origin=? WHERE id=?', origin, question.sourceId);
        });
        const substitute = raw => {
            const entry = JSON.parse(raw);
            entry.context.operationId = context.operationId;
            entry.context.files = context.files;
            return JSON.stringify(entry);
        };
        const beforeSwap = c.inspectChange(workId).execution;
        setQuestion(substitute(original.data), substitute(original.origin));
        try {
            const mismatch = await resume();
            assert.equal(mismatch.reviewReady, false);
            assert.match(mismatch.blocked.join(' '), /Original owner feedback/);
            assert.deepEqual(mismatch.execution, beforeSwap);
            assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 1);
        } finally {
            setQuestion(original.data, original.origin);
        }
        const answered = await resume();
        assert.equal(answered.reviewReady, true, JSON.stringify(answered.blocked));
        assert.equal(answered.candidateVersion, revised.candidateVersion);
        assert.deepEqual(correctionContexts.at(-1).files.filter(file => file.path === 'decision.txt'), [
            { path: 'decision.txt', text: decision, inputIds: [correction.inputId] },
            { path: 'decision.txt', text: 'Review the earlier decision. Keep the requirement unchanged.', inputIds: [question.inputId] }
        ]);
        await queue('Stop delivery of value4. Revise the original project again.');
        await reply();
        assert.equal(c.inspectChange(workId).reviewReady, false);
        assert.equal(await fs.readFile(path.join(destination, 'consumer.cjs'), 'utf8'), 'module.exports=4;\n');
        c.setConversationName({conversationId,expectedGeneration:owner().expectedGeneration,name:'Consumer follow-up'});
        await c.close();
        c = await open();
        assert.equal(c.inspectConversation(conversationId).label,'Consumer follow-up');
        assert.equal(c.inspectChange(workId).reviewReady,false);
        assert.deepEqual(appliedRow(), retained);
        assert.equal(c.inspectConversationInputCapacity(conversationId).historicalApplied, 1);
        let retainedReply;
        for (const scenario of ['ordinary turn', 'clone', 'protection change'])
            await t.test('retain the owner change across an ordinary reply · ' + scenario, async t => {
                const { conversationId } = c.createConversation({ projectId: 'P' });
                const current = () => ({
                    conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
                    expectedModelRevision: c.getConversationModelChoice(conversationId).revision
                });
                const say = async text => {
                    const { inputId } = await c.queueConversationInputWithContext({
                        conversationId, expectedGeneration: current().expectedGeneration, mode: 'idle', text
                    });
                    const turn = await c.runConversation({ conversationId, initialInputId: inputId, model, signal: t.signal });
                    assert.equal(turn.status, 'delivered');
                    return turn.workId;
                };
                if (scenario === 'ordinary turn') await say('Explain the local checker.');
                const initial = await c.startConversationChange({ ...current(), projectId: 'P', request, model, signal: t.signal });
                assert.equal(initial.reviewReady, true, JSON.stringify(initial.blocked));
                const { workId } = initial;
                const clone = scenario !== 'ordinary turn' && await c.forkConversation({ ...current(), kind: 'clone' });
                if (!clone) {
                    await c.queueConversationInputWithContext({
                        conversationId, expectedGeneration: current().expectedGeneration, mode: 'idle',
                        text: 'Keep exporting value3. Leave the check unchanged.'
                    });
                    assert.equal((await c.driveChange({ workId, model, signal: t.signal })).reviewReady, true);
                    assert.equal(c.inspectConversationInputCapacity(conversationId).historicalApplied, 1);
                }
                const successor = await say('Explain the check. Keep the requirement unchanged.');
                const row = () => c.store.one('SELECT * FROM works WHERE id=?', successor);
                const reply = row(), edge = JSON.parse(reply.data).contextContinuation;
                assert.equal(edge.sourceWorkId, workId);
                if (scenario === 'protection change') {
                    await c.setProjectProtection({ projectId: 'P', expectedRevision: 0, protectedPaths: ['check.cjs'] });
                    assert.equal(row().state, 'INTERRUPTED');
                    assert.equal(c.inspectChange(workId).phase, 'BLOCKED');
                    await saveChangeFeedback(c, conversationId, workId, t.signal);
                    return;
                }
                const recover = resumeCancelled => c.resumeConversationChange({
                    ...current(), model, workId, expectedEpoch: c.inspectWork(workId).epoch, resumeCancelled, signal: t.signal
                });
                if (clone) {
                    c.store.run('INSERT INTO obligations VALUES(?,?,?)', 'raw-incomplete-old-entry', workId,
                        JSON.stringify({ kind: 'raw-findings-incomplete', state: 'pending', launchId: 'old', nativeEntryId: 'entry' }));
                } else {
                    assert.equal((await recover(false)).reviewReady, true);
                    assert.ok(c.inspectWork(workId).epoch > edge.sourceEpoch);
                    assert.equal(c.conversationChange(conversationId).workId, workId);
                }
                await c.cancelWork({ workId });
                await c.close();
                c = await open();
                const stopped = c.inspectWork(workId), allowance = c.inspectWorkAllowance(workId);
                assert.equal(c.conversationChange(conversationId).workId, workId);
                const source = c.store.one('SELECT origin FROM sources WHERE id=?', edge.sourceEventId);
                try {
                    c.store.run("UPDATE sources SET origin=json_set(origin,'$.targetWorkId',?) WHERE id=?", workId, edge.sourceEventId);
                    await assert.rejects(recover(true), /family source event/);
                } finally {
                    c.store.run('UPDATE sources SET origin=? WHERE id=?', source.origin, edge.sourceEventId);
                }
                assert.deepEqual(c.inspectWork(workId), stopped);
                assert.deepEqual(c.inspectWorkAllowance(workId), allowance);
                const recovered = await recover(true);
                if (clone) {
                    assert.match(recovered.nextAction, /Restore the exact native history/);
                    assert.deepEqual(c.inspectWork(workId), stopped);
                    assert.deepEqual(c.inspectWorkAllowance(workId), allowance);
                    assert.throws(() => c.conversationChange(clone.conversationId), /Context origin unavailable/);
                } else {
                    assert.equal(recovered.reviewReady, true, JSON.stringify(recovered.blocked));
                    await saveChangeFeedback(c, conversationId, workId, t.signal);
                    assert.equal((await recover(false)).reviewReady, true);
                    assert.equal(c.inspectConversationInputCapacity(conversationId).historicalApplied, 1);
                    const previous = await c.queueConversationInputWithContext({
                        conversationId, expectedGeneration: current().expectedGeneration, text: 'Review this again.', mode: 'idle'
                    });
                    const [pending] = c.inspectConversationInputs(conversationId);
                    assert.equal(pending.inputId, previous.inputId);
                    assert.equal(pending.ownerDelivery, 'feedback');
                    assert.equal(pending.withdrawEligible, true);
                    assert.equal(pending.retryEligible, false);
                    assert.throws(() => c.recoverConversationInput({
                        conversationId, inputId: pending.inputId, expectedContext: pending.fingerprint, action: 'retry'
                    }));
                    retainedReply = { conversationId, workId, pending };
                }
                assert.deepEqual(row(), reply);
                assert.throws(() => c.effects.grantContext(successor), /Context origin unavailable/);
            });
        // The protection change invalidated both predecessor links of the
        // first family. Its pending message must still be readable on reopen.
        await c.close();
        c = await open();
        const [heldReply] = c.inspectConversationInputs(retainedReply.conversationId);
        assert.equal(heldReply.inputId, retainedReply.pending.inputId);
        assert.equal(heldReply.text, retainedReply.pending.text);
        assert.equal(heldReply.heldChangeId, retainedReply.workId);
        assert.equal(heldReply.retryEligible, false);
        assert.equal(heldReply.withdrawEligible, false);
        assert.equal(c.inspectChangeFeedbackTarget(retainedReply.conversationId), undefined);
        await t.test('reconnect only the original change and retain the queued instruction for independent assessment', async () => {
            const { conversationId, workId } = retainedReply;
            const view = () => c.inspectConversation(conversationId);
            const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', heldReply.inputId);
            const row = id => c.store.one('SELECT * FROM works WHERE id=?', id);
            const subject = row(workId), source = row(subject.predecessor), reply = row(view().workId);
            const before = input(), allowance = c.inspectWorkAllowance(workId);
            const review = c.inspectChangeSourceRecovery(workId);
            assert.ok(review.eligible, JSON.stringify(review.review));
            assert.deepEqual(review.review.pendingInputIds, [before.id]);
            assert.deepEqual(review.review.producers.map(item => item.workId), [source.id, reply.id]);
            assert.throws(() => c.assertConversationRequestContext(conversationId), {
                code: 'CHANGE_SOURCE_RECOVERY_REQUIRED', workId
            });
            const opened = [];
            const commands = new HostCommands(changeCommands({
                controller: c, locale: () => 'ko', isCurrent: id => id === conversationId, controls: {},
                execute: async (command, target) => { opened.push([command, target]); return 'cancelled'; }
            }));
            await commands.execute('/change resume ' + workId, conversationId);
            assert.deepEqual(opened, [['/work ' + workId, conversationId]]);
            const reason = 'Continue the original request with the new checker protection.';
            const choose = async (locale, confirm) => {
                const text = (key, data) => uiText(locale, 'workRecovery.' + key, data);
                let step = 0, notice, pages = '';
                const [command] = workCommands({
                    controller: c, locale: () => locale, isCurrent: id => id === conversationId,
                    execute: async () => assert.fail('Relinking cannot start execution'),
                    activate: async () => assert.fail('Relinking cannot navigate'),
                    input: async title => { assert.equal(title, text('changeSourceReason')); return reason; },
                    show: async (_title, page, action) => { pages += page; await action.run(); },
                    notice: message => { notice = message; },
                    choose: async (title, choices) => {
                        if (step++ === 0) {
                            assert.ok(title.includes(text('changeSourceHint')));
                            assert.equal(choices[1], text('changeSource'));
                            assert.ok(!choices.includes(text('resumeRoute')));
                            return choices[1];
                        }
                        if (step === 2) {
                            assert.equal(title, text('confirmChangeSource'));
                            assert.deepEqual(choices, [text('backRecovery'), text('restoreChangeSource')]);
                            return choices[confirm ? 1 : 0];
                        }
                        return undefined;
                    }
                });
                assert.equal(await command.run(workId, conversationId), confirm ? 'completed' : 'cancelled');
                for (const value of [workId, source.id, reply.id, reason, before.id]) assert.ok(pages.includes(value), value);
                assert.equal(notice, confirm ? text('changeSourcePending', { id: workId }) : undefined);
            };
            await choose('ko', false);
            assert.deepEqual(row(workId), subject);
            await choose('en', true);
            await c.close();
            c = await open();
            assert.equal(c.conversationChange(conversationId).workId, workId);
            assert.deepEqual(row(source.id), source);
            assert.deepEqual(row(reply.id), reply);
            assert.deepEqual(input(), before);
            assert.deepEqual(c.inspectWorkAllowance(workId), allowance);
            assert.throws(() => c.effects.grantContext(reply.id), /Context origin unavailable/);
            const [pending] = c.inspectConversationInputs(conversationId);
            assert.throws(() => c.assertConversationRequestContext(conversationId), { code: 'MANAGED_REPLY_CHANGED', workId });
            assert.equal(pending.ownerDelivery, 'feedback');
            assert.equal(pending.retryEligible, false);
            assert.equal(pending.withdrawEligible, true);
            c.recoverConversationInput({ conversationId, inputId: before.id, expectedContext: pending.fingerprint, action: 'withdraw' });
            assert.equal(input().state, 'CONFLICTED');
            assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 1);
            const result = await c.resumeConversationChange({
                workId, conversationId, model, expectedEpoch: subject.epoch, expectedGeneration: view().generation,
                expectedModelRevision: c.getConversationModelChoice(conversationId).revision, signal: t.signal
            });
            assert.equal(result.reviewReady, true, JSON.stringify(result.blocked));
            assert.equal(result.workId, workId);
            assert.equal(c.inspectWorkRecovery(workId).heldDirectionCount, 0);
            assert.throws(() => c.effects.grantContext(reply.id), /Context origin unavailable/);
        });
        passed = true;
    } finally {
        await cleanupFixture(c, root, passed && !t.signal.aborted);
    }
});
