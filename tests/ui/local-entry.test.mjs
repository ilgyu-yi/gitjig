import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {localCommands} from '../../dist/ui/local-commands.js';
import {translator} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const t = translator('en');
const originalDraft = 'Keep this original draft';

for (const outcome of ['registered only', 'language changed', 'focus changed', 'draft changed', 'second scope change',
    'started', 'source now offline']) test(`local entry rechecks the original project selection before opening tools · ${outcome}`, async testContext => {
    const root = await temporaryDirectory('local-entry-guard'), home = path.join(root, 'home');
    const project = path.join(root, 'project'), otherProject = path.join(root, 'other-project');
    await fs.mkdir(project);
    await fs.mkdir(otherProject);
    const controller = await openController({installationHome: home});
    let local;
    testContext.after(async () => {
        await local?.close();
        await controller.close();
        await fs.rm(root, {recursive: true, force: true});
    });
    const source = controller.createConversation().conversationId;
    const other = controller.createConversation().conversationId;
    controller.setConversationView({selectedId: source});
    controller.setDraft({conversationId: source, expectedRevision: 0, text: originalDraft});
    const attach = (projectId, expectedGeneration) => controller.setConversationProject({conversationId: source, projectId, expectedGeneration});
    const context = {submission: {conversationId: source, text: '/local', revision: 1},
        acknowledgeSubmission: () => assert.fail('Project setup must not acknowledge the outer command')};
    let choices = 0, calls = 0, selected = source;
    local = localCommands({
        controller,
        isCurrent: target => target === selected,
        choose: async (title, rows) => {
            if (++choices === 1) {
                assert.equal(title, t('local.projectRequired'));
                assert.equal(rows[0], t('local.back'));
                return t('local.selectProject') + ' · /project';
            }
            assert.equal(outcome, 'source now offline');
            assert.ok(title.includes(t('local.sourceUnavailable')));
            assert.ok(rows.includes(t('localCheck.entry.retained')));
            assert.ok(!rows.includes(t('local.git')));
            assert.ok(!rows.includes(t('localCheck.entry.new')));
            return t('local.close');
        },
        execute: async (command, target, receivedContext) => {
            calls++;
            assert.equal(command, '/project');
            assert.equal(target, source);
            assert.equal(receivedContext, undefined);
            if (outcome === 'started') return 'started';
            await controller.registerProject({id: 'P', sourceRoot: project});
            if (outcome === 'registered only') return 'completed';
            attach('P', 0);
            if (outcome === 'language changed')
                controller.setConversationLanguage({conversationId: source, expectedGeneration: 1, expectedRevision: 0, replyLanguage: 'ko'});
            if (outcome === 'focus changed') {
                controller.setConversationView({selectedId: other});
                selected = other;
            }
            if (outcome === 'draft changed')
                controller.setDraft({conversationId: source, expectedRevision: 1, text: 'A newer unsent draft'});
            if (outcome === 'second scope change') {
                await controller.registerProject({id: 'Q', sourceRoot: otherProject});
                attach('Q', 1);
            }
            if (outcome === 'source now offline')
                await fs.rename(project, project + '-offline');
            return 'completed';
        },
        input: async () => assert.fail('No local action field should open'),
        show: async () => assert.fail('No local operation ran'),
        notice: () => assert.fail('Selection does not announce a local action'),
    });
    assert.equal(await local.commands[0].run('', source, context), outcome === 'started' ? 'started' : 'cancelled');
    assert.equal(calls, 1);
    assert.equal(choices, outcome === 'source now offline' ? 2 : 1);
    const retained = controller.inspectConversation(source);
    assert.equal(retained.projectId, ['registered only', 'started'].includes(outcome) ? null : outcome === 'second scope change' ? 'Q' : 'P');
    assert.equal(retained.draft.text, outcome === 'draft changed' ? 'A newer unsent draft' : originalDraft);
    assert.equal(controller.store.one('SELECT COUNT(*) AS n FROM runs').n, 0);
    assert.equal(controller.store.one('SELECT COUNT(*) AS n FROM conversation_inputs').n, 0);
});
