import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {translator} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);
const cli = process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js';
const moduleGuard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
const originalGoal = 'Keep the retained goal';
const originalRequest = 'Prior retained request';
const separateDraft = 'Separate unsent draft · 한글';
const createCommand = '/goal create';
const unresolved = {format: 'gitjig-native-input-recovery-1', runId: 'original-unavailable', generation: 0, reason: 'queue-disposition-uncertain'};

async function setup(t, locale, blocker, draft = '') {
    const root = await temporaryDirectory('goal-creation-ui');
    const home = path.join(root, 'home');
    const file = path.join(root, 'terminal.json');
    const observation = file + '.frame';
    const output = file + '.terminal';
    const controller = await openController({installationHome: home});
    let passed = false, conversation, queries, input, receipt;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained goal creation terminal ' + root);
    });
    try {
        conversation = controller.createConversation().conversationId;
        controller.setConversationView({selectedId: conversation});
        controller.setConversationLanguage({conversationId: conversation, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        if (draft) controller.setDraft({conversationId: conversation, expectedRevision: 0, text: draft});
        if (blocker === 'goal') {
            controller.createGoal({endpoint:'response',conversationId: conversation, objective: originalGoal, criteria: ['Keep the earlier criterion']});
        } else if (blocker === 'conversation') {
            controller.store.run("UPDATE conversation_state SET resource='UNKNOWN',data=json_set(data,'$.nativeInputRecovery',json(?)) WHERE conversation=?",
                JSON.stringify(unresolved), conversation);
        } else {
            input = await controller.queueConversationInput({conversationId: conversation, expectedGeneration: 0, text: originalRequest, mode: 'idle'});
            if (blocker === 'unreadable') {
                controller.store.run('UPDATE conversation_inputs SET data=? WHERE id=?', 'Unreadable retained receipt', input.inputId);
                assert.throws(() => controller.inspectConversationInputs(conversation));
            } else receipt = controller.inspectConversationInputs(conversation)[0];
        }
        assert.equal(controller.inspectConversation(conversation).state, blocker === 'conversation' ? 'UNKNOWN' : 'IDLE');
        queries = ['goals', 'goal_events', 'goal_attempts', 'works', 'runs', 'sources', 'conversation_inputs', 'budgets',
            'capacity_leases', 'conversation_directions'].map(table => {
            const sql = 'SELECT * FROM ' + table + ' ORDER BY rowid';
            return {sql, rows: controller.store.all(sql).map(Object.values)};
        });
        queries.push({
            sql: "SELECT resource,work,json_extract(data,'$.nativeInputRecovery') FROM conversation_state WHERE conversation=?", params: [conversation],
            rows: [[blocker === 'conversation' ? 'UNKNOWN' : 'IDLE', null, blocker === 'conversation' ? JSON.stringify(unresolved) : null]],
        });
    } finally { await controller.close(); }

    async function launch(columns, steps) {
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', './tests/ui/readiness-no-execution.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', cli],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
            database: path.join(home, 'state/controller.sqlite'), output, observation, columns, rows: 22,
            timeoutSeconds: 8, noForceKill: true,
            steps: steps.map(step => ({...step, queries: step.queries ?? queries, frame: {selected: conversation, ...step.frame}})),
        }));
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 11000});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        const terminal = await fs.readFile(output, 'utf8');
        const tr = translator(locale);
        assert.ok(!terminal.includes(tr('goal.objectiveInput')), 'Blocked creation never presents an objective form');
        assert.ok(!terminal.includes(tr('goal.criterionInput', {index: 1}).split(' · ')[0]), 'Blocked creation never presents a criterion form');
        assert.ok(!terminal.includes(tr('goal.saveDefault', {limit: 64})), 'Blocked creation never reaches Save');
        passed = true;
    }
    return {launch, input, queries, receipt};
}

function screen(wait, send, draft, editorFocused, contains = wait ? [wait] : [], excludes = []) {
    return {wait, send, frame: {draft, editorFocused, contains, excludes}};
}
function dialog(wait, send, draft, contains, excludes) {
    return screen(wait, send, draft, false, contains, excludes);
}
function commandPalette(tr, send, draft) {
    return dialog(tr('command.discovery.title').split(' · ')[0], send, draft);
}
function hold(tr, reason, action, send, draft) {
    const title = tr(reason).slice(0, 16);
    return dialog(title, send, draft, [title, '→ ' + tr('goal.back'), tr(action)],
        [tr('goal.createEntry'), tr('goal.new')]);
}

for (const locale of ['en', 'ko']) for (const columns of [40, 80]) test(
    `an unfinished goal is explained before typed create can collect a replacement · ${locale} · ${columns}`, {timeout: 14000}, async t => {
        const tr = translator(locale), fixture = await setup(t, locale, 'goal');
        const overview = tr('goal.overviewTitle', {state: tr('goal.state.READY')});
        const action = 'goal.openExisting';
        await fixture.launch(columns, [
            screen('/ready', createCommand + '\x1b\r', '', true),
            hold(tr, 'goal.createBlockedGoal', action, tr(action) + '\r', createCommand),
            dialog(overview, '\x1b', createCommand, [overview, originalGoal, '→ ' + tr('goal.close')]),
            screen('', '\x07q', createCommand, true),
        ]);
    });

for (const locale of ['en', 'ko']) for (const columns of [40, 80]) test(
    `pending original input remains discoverable before creating a goal · ${locale} · ${columns}`, {timeout: 14000}, async t => {
        const menu = columns === 80;
        const tr = translator(locale), draft = menu ? separateDraft : '', callerDraft = menu ? separateDraft : createCommand;
        const fixture = await setup(t, locale, 'inputs', draft);
        const reason = 'goal.createBlockedInputs', action = 'goal.inspectInputs';
        const list = tr('input.recoveryList').split(' · ')[0], review = tr('input.recoveryReview');
        const chooseInputs = hold(tr, reason, action, tr(action) + '\r', callerDraft);
        await fixture.launch(columns, [
            screen('/ready', menu ? '\x07/' : createCommand + '\x1b\r', draft, true),
            ...(menu ? [commandPalette(tr, '/goal\r', draft)] : []),
            chooseInputs,
            dialog(list, '\r', callerDraft, [list]),
            dialog(review, '\x1b', callerDraft, [review, originalRequest]),
            dialog(list, '\x1b', callerDraft, [list]),
            ...(menu ? [hold(tr, reason, action, '\x1b', callerDraft)] : []),
            screen('', '\x07q', callerDraft, true),
        ]);
    });

test('unreadable retained input still holds creation and offers the original inspection fallback', {timeout: 14000}, async t => {
    const tr = translator('en'), fixture = await setup(t, 'en', 'unreadable', separateDraft);
    const reason = 'goal.createBlockedInputs', action = 'goal.inspectInputs';
    const unavailable = tr('input.recoveryListUnavailable');
    await fixture.launch(80, [
        screen('/ready', '\x07/', separateDraft, true),
        commandPalette(tr, '/goal\r', separateDraft),
        hold(tr, reason, action, tr(action) + '\r', separateDraft),
        dialog(unavailable, '\x1b', separateDraft, [unavailable, tr('input.recoveryRefresh')]),
        hold(tr, reason, action, '\r', separateDraft),
        screen('', '\x07q', separateDraft, true),
    ]);
});

test('changed creation prerequisites refuse a stale recovery route and do not open the form', {timeout: 14000}, async t => {
    const tr = translator('en'), fixture = await setup(t, 'en', 'inputs');
    const reason = 'goal.createBlockedInputs', action = 'goal.inspectInputs';
    const withdrawal = {action: 'withdraw', previousState: 'QUEUED', previousGeneration: 0, reviewedContext: fixture.receipt.fingerprint};
    const afterWithdrawal = fixture.queries.filter(query => !query.sql.startsWith('SELECT * FROM conversation_inputs'));
    afterWithdrawal.push({sql: "SELECT id,state,text,json_extract(data,'$.ownerRecovery.action') FROM conversation_inputs",
        rows: [[fixture.input.inputId, 'CONFLICTED', originalRequest, 'withdraw']]});
    const changed = tr('goal.createChanged').slice(0, 29);
    await fixture.launch(80, [
        screen('/ready', createCommand + '\x1b\r', '', true),
        {
            ...hold(tr, reason, action, tr(action) + '\r', createCommand),
            mutations: [{sql: "UPDATE conversation_inputs SET state='CONFLICTED',data=json_set(data,'$.ownerRecovery',json(?)) WHERE id=?",
                params: [JSON.stringify(withdrawal), fixture.input.inputId]}],
        },
        {...screen(changed, '\x07q', createCommand, true), queries: afterWithdrawal},
    ]);
});

test('an unknown conversation with no original record leads to readiness without suggesting empty inputs', {timeout: 14000}, async t => {
    const tr = translator('ko'), fixture = await setup(t, 'ko', 'conversation', separateDraft);
    const reason = 'goal.createBlockedConversation', action = 'goal.setup';
    const next = tr('ready.unknownNext'), title = tr('error.unresolvedTitle');
    const body = tr('error.unresolvedWithoutRecord').slice(0, 16);
    const blocked = hold(tr, reason, action, tr(action) + '\r', separateDraft);
    blocked.frame.excludes.push(tr('goal.inspectInputs'));
    await fixture.launch(40, [
        screen('/ready', '\x07/', separateDraft, true),
        commandPalette(tr, '/goal\r', separateDraft),
        blocked,
        dialog(next, '\r', separateDraft),
        dialog(title, '\x1b', separateDraft, [title, body]),
        dialog(next, '\x1b', separateDraft, [next], [title]),
        {...blocked, send: '\x1b'},
        screen('', '\x07q', separateDraft, true),
    ]);
});
