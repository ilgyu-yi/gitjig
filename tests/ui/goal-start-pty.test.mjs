import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {translator} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);
const cli = process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js';
const moduleGuard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
const objective = 'Retain this exact goal';
const originalRequest = 'Prior queued goal direction';
const testKey = 'dummy-local-goal-credential';

async function setup(t, locale, action) {
    const root = await temporaryDirectory('goal-start-ui');
    const home = path.join(root, 'home');
    const file = path.join(root, 'terminal.json');
    const observation = file + '.frame', output = file + '.terminal';
    const controller = await openController({installationHome: home});
    let passed = false, conversation, queries, initialModel, selectedModel;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained goal start terminal ' + root);
    });
    try {
        await ApplicationAccounts.open(controller).configure({providers: {openai: {
            api: 'openai-completions', baseUrl: 'http://127.0.0.1:9/v1',
            ...(action === 'resume' ? {apiKey: testKey} : {}),
            models: [{id: 'fixture', name: 'Local fixture model', input: ['text'], reasoning: false, contextWindow: 32768, maxTokens: 2048}],
        }}});
        conversation = controller.createConversation().conversationId;
        controller.setConversationView({selectedId: conversation});
        controller.setConversationLanguage({conversationId: conversation, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        const goal = controller.createGoal({endpoint:'response',conversationId: conversation, objective, criteria: ['Verify the retained owner outcome'], turnLimit: 5});
        if (action === 'resume') {
            await controller.pauseGoal({goalId: goal.goalId, expectedRevision: goal.revision, reason: 'Held by original owner'});
            const input = await controller.queueConversationInput({conversationId: conversation, expectedGeneration: 0, text: originalRequest, mode: 'idle'});
            assert.deepEqual(controller.pendingGoalInput(goal.goalId).map(row => row.inputId), [input.inputId]);
        }
        queries = ['goals', 'goal_events', 'goal_attempts', 'works', 'runs', 'sources', 'conversation_inputs', 'budgets',
            'capacity_leases', 'conversation_directions'].map(table => {
            const sql = 'SELECT * FROM ' + table + ' ORDER BY rowid';
            return {sql, rows: controller.store.all(sql).map(Object.values)};
        });
        const sql = "SELECT json_extract(data,'$.modelChoice.kind'),json_extract(data,'$.modelChoice.provider'),json_extract(data,'$.modelChoice.modelId'),json_extract(data,'$.modelChoice.revision') FROM conversation_state WHERE conversation=?";
        initialModel = {sql, params: [conversation], rows: [Object.values(controller.store.one(sql, conversation))]};
        assert.equal(controller.getConversationModelChoice(conversation).kind, 'unbound');
        selectedModel = {...initialModel, rows: [['managed', 'openai', 'fixture', controller.getConversationModelChoice(conversation).revision + 1]]};
    } finally { await controller.close(); }

    async function launch(columns, steps) {
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', './tests/ui/readiness-no-execution.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', cli],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
            database: path.join(home, 'state/controller.sqlite'), output, observation, columns, rows: 24,
            timeoutSeconds: 9, noForceKill: true, secret: testKey, authFile: path.join(home, 'config/auth.json'),
            steps: steps.map(({modelSelected, ...step}) => ({...step, queries: [...queries, modelSelected ? selectedModel : initialModel],
                frame: {selected: conversation, ...step.frame}})),
        }), {mode: 0o600});
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 12500});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        assert.ok(!(await fs.readFile(output, 'utf8')).includes(testKey), 'The fixture credential stays hidden');
        passed = true;
    }
    return {launch};
}

function screen(wait, send, draft, editorFocused, contains = wait ? [wait] : [], modelSelected = false) {
    return {wait, send, modelSelected, frame: {draft, editorFocused, contains}};
}

for (const locale of ['en', 'ko']) for (const action of ['start', 'resume']) test(
    `typed goal ${action} keeps the same goal through model setup · ${locale}`, {timeout: 15000}, async t => {
        const resume = action === 'resume';
        const tr = translator(locale), fixture = await setup(t, locale, action);
        const draft = '/goal ' + action, columns = resume ? 80 : 40;
        const proceed = tr(`goal.${action}`), back = tr('goal.close');
        const overview = tr('goal.overviewTitle', {state: tr(resume ? 'goal.state.PAUSED' : 'goal.state.READY')});
        const kept = tr('goal.setupKept').slice(0, 19);
        const recommended = key => tr(key).slice(0, columns === 40 && locale === 'ko' ? 18 : 25);
        const focused = (label, send, contains, modelSelected) => screen(label, send, draft, false, contains, modelSelected);
        const recommendation = (key, send, modelSelected = false) => {
            const label = recommended(key);
            return focused(label, send, ['→ ' + label], modelSelected);
        };
        const selectedModel = recommendation('ready.goalNext', '\r', true);
        selectedModel.frame.contains.push(tr('model.selected'));
        selectedModel.frame.excludes = [tr('input.recoveryModelSelected')];

        const steps = [
            screen('/ready', draft + '\x1b\r', '', true),
            ...(!resume ? [
                ...(locale === 'en' ? [
                    recommendation('ready.loginNext', '\x1b'),
                    screen(kept, '\x1b\r', draft, true),
                ] : []),
                recommendation('ready.loginNext', '\r'),
                focused(tr('bridge.accountChoice'), tr('bridge.directAccount') + '\r'),
                focused(tr('account.title', {operation: tr('account.login')}).split(' · ')[0], 'openai\r'),
                focused(tr('account.method', {provider: 'openai'}), 'OpenAI API key\r'),
                focused(tr('account.secret'), testKey + '\r'),
            ] : []),
            {...recommendation('ready.modelNext', '\r'), ...(!resume ? {assertStored: true} : {})},
            focused(tr('model.title'), 'openai/fixture\r'),
            selectedModel,
            screen(kept, resume ? '\x1b\r' : '\x07/', draft, true, [kept], true),
            ...(resume ? [
                focused(tr('goal.inputReview'), '\x1b', [tr('goal.inputReview'), originalRequest], true),
            ] : [
                focused(tr('command.discovery.title').split(' · ')[0], '/goal\r', undefined, true),
                focused(overview, '\x1b', [overview, objective, proceed, '→ ' + back], true),
            ]),
            screen('', '\x07q', draft, true, [], true),
        ];
        await fixture.launch(columns, steps);
    });
