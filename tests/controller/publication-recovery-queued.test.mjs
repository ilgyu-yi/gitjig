import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { settledRoot } from './effect-fixture.mjs';
import { withRefusedSummary } from './publication-recovery-fixture.mjs';
import { inputCommands } from '../../dist/ui/input-commands.js';
import { translator } from '../../dist/ui/i18n.js';

async function reviewRefusal(fixture, locale, select) {
    const { c, conversationId, alias, op, occurrence } = fixture;
    const t = translator(locale);
    let reviewed = 0, choices = 0, queued = 0;
    const [command] = inputCommands({
        controller: c,
        isCurrent: id => id === conversationId,
        locale: () => locale,
        notice(text) {
            assert.equal(text, t('input.refusedSummaryQueued'));
            queued++;
        },
        async show(title, text, action) {
            assert.ok(title.includes(t('input.refusedSummary')));
            assert.ok(text.includes(op.id) && text.includes(alias.id) && text.includes(occurrence.id));
            assert.ok(text.includes('github.com/owner/repo/issues/1'));
            assert.ok(text.includes(JSON.parse(occurrence.data).finding.description));
            assert.ok(text.includes(t('input.refusedSummaryQueueNext')));
            assert.equal(action.label, t('input.recoveryOpenActions'));
            reviewed++;
            await action.run();
        },
        async choose(_title, actions) {
            assert.deepEqual(actions, [t('input.recoveryBackUnchanged'), t('input.refusedSummaryQueue')]);
            choices++;
            return actions[Number(select)];
        },
        async chooseItems(_title, items, focus) {
            // A second choice is required for delivery. Leave the queued item intact.
            assert.equal(queued, 1);
            assert.equal(focus, items[0].value);
            assert.ok(items[0].label.includes(t('input.refusedSummary')));
            assert.ok(items[0].label.includes('github.com/owner/repo/issues/1'));
            return 'back';
        },
        async retry() { assert.fail('Queueing must not dispatch'); },
    });
    assert.equal(command.name, 'inputs');
    assert.equal(await command.run('', conversationId), select ? 'completed' : 'cancelled');
    assert.deepEqual([reviewed, choices, queued], [1, 1, Number(select)]);
}

async function queueForReview(fixture) {
    const { c, conversationId, first, agent, server, alias } = fixture;
    const draft = c.setDraft({ conversationId, expectedRevision: c.inspectConversation(conversationId).draft.revision,
        text: 'Keep this unsent draft' });
    const allowance = c.inspectWork(first.workId).allowance;
    for (const locale of ['en', 'ko']) {
        await reviewRefusal(fixture, locale, false);
        assert.equal(c.inspectConversation(conversationId).state, 'WAITING');
        assert.deepEqual(c.inspectConversationInputs(conversationId), []);
    }
    await reviewRefusal(fixture, 'ko', true);
    const [pending, extra] = c.inspectConversationInputs(conversationId);
    assert.ok(pending.waitDelivery && pending.retryEligible && !pending.withdrawEligible);
    assert.equal(extra, undefined);
    assert.equal(c.inspectConversation(conversationId).draft.revision, draft.revision);
    assert.deepEqual(c.inspectWork(first.workId).allowance, allowance);
    assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', alias.id).state, 'PENDING');
    assert.deepEqual([agent.judgments, server.rows.length], [1, 1]);
    return pending.inputId;
}

async function deliver(c, conversationId, inputId, model, op) {
    const t = translator('en');
    let dispatched = 0;
    const [command] = inputCommands({
        controller: c,
        isCurrent: id => id === conversationId,
        notice: text => assert.fail(text),
        async chooseItems(_title, items) {
            assert.equal(items[0].value, 'input:' + inputId);
            return items[0].value;
        },
        async show(_title, text, action) {
            assert.ok(text.includes(op.id));
            assert.ok(text.includes('github.com/owner/repo/issues/1'));
            assert.ok(!text.includes('Explicitly resumed') && !text.includes(t('input.recoveryNoFailure')));
            assert.ok(text.includes(t('input.refusedSummaryDeliver')));
            await action.run();
        },
        async choose(_title, actions) {
            assert.deepEqual(actions, [t('input.recoveryBackUnchanged'), t('input.recoveryWaitDeliver')]);
            return actions[1];
        },
        async retry(id, input) {
            assert.equal(id, conversationId);
            assert.equal(input.inputId, inputId);
            c.recoverConversationInput({ conversationId, inputId, action: 'retry', expectedContext: input.fingerprint });
            dispatched++;
            const result = await c.runConversation({ conversationId, initialInputId: inputId, model });
            assert.equal(result.status, 'waiting');
        },
    });
    assert.equal(await command.run('', conversationId), 'started');
    assert.equal(dispatched, 1);
}

test('reopening a queued publication refusal revalidates the original model and native history', { timeout: 180_000 }, () =>
    withRefusedSummary(async fixture => {
        const { conversationId, agent, op, first, reopen, server } = fixture;
        const inputId = await queueForReview(fixture);
        const c = await reopen();
        const before = c.inspectWork(first.workId).allowance;
        const resume = (model = agent.model) => c.runConversation({ conversationId, initialInputId: inputId, model });
        await assert.rejects(c.admitConversation({ conversationId, initialInputId: inputId, model: agent.model }, 'goal'),
            /explicit continuation/);
        const firstRequest = c.store.one('SELECT raw FROM requirements WHERE work=? AND version=1', first.workId);
        c.store.run('UPDATE requirements SET raw=? WHERE work=? AND version=1', 'Changed earlier owner instruction', first.workId);
        try {
            await assert.rejects(resume(), /dependency result|judgment|original/i);
        } finally {
            c.store.run('UPDATE requirements SET raw=? WHERE work=? AND version=1', firstRequest.raw, first.workId);
        }
        for (const work of [first.workId, op.work]) {
            const source = c.store.one('SELECT id,raw FROM sources WHERE id=(SELECT source FROM works WHERE id=?)', work);
            c.store.run("UPDATE sources SET raw='Different source' WHERE id=?", source.id);
            try {
                await assert.rejects(resume(), /dependency result|judgment|original/i);
                assert.ok(!c.inspectConversationInputs(conversationId).some(input => input.retryEligible));
            } finally {
                c.store.run('UPDATE sources SET raw=? WHERE id=?', source.raw, source.id);
            }
        }
        const original = c.store.one('SELECT data FROM conversation_state WHERE conversation=?', conversationId);
        c.store.run("UPDATE conversation_state SET data=json_remove(data,'$.explicitContinuation') WHERE conversation=?", conversationId);
        try {
            await assert.rejects(resume(), /original WAIT|dependency result/i);
        } finally {
            c.store.run('UPDATE conversation_state SET data=? WHERE conversation=?', original.data, conversationId);
        }
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', inputId).state, 'QUEUED');
        const other = { ...agent.model, definition: { ...agent.model.definition, baseUrl: 'http://different.invalid' } };
        await assert.rejects(resume(other), /original model|original profile/);
        assert.deepEqual(c.inspectWork(first.workId).allowance, before);

        const judgment = c.store.one("SELECT data FROM runs WHERE work=? AND json_extract(data,'$.kind')='publication-judgment'", op.work);
        const { historyRef } = JSON.parse(judgment.data);
        await fs.rename(historyRef, historyRef + '.held');
        try {
            await assert.rejects(resume(), /history|ENOENT/i);
            assert.equal(server.rows.length, 1);
            assert.equal(agent.judgments, 1);
            assert.deepEqual(c.inspectWork(first.workId).allowance, before);
        } finally {
            await fs.rename(historyRef + '.held', historyRef);
        }
        const pending = c.inspectConversationInputs(conversationId);
        assert.ok(pending.some(input => input.waitDelivery && input.retryEligible));
        await deliver(c, conversationId, inputId, agent.model, op);
        await c.ordinaryCore.drain();
        assert.ok(settledRoot(c, conversationId, first.workId, 4));
        assert.equal(c.inspectConversation(conversationId).draft.text, 'Keep this unsent draft');
        assert.equal(server.rows.length, 2);
        assert.equal(c.inspectPublication(op.id).phase, 'CONFIRMED');
        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', inputId).state, 'CONSUMED');
    }));
