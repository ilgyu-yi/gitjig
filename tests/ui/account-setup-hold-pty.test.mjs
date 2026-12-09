import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {translator} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);
const cli = process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js';
const moduleGuard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
const sourceName = 'SETUP-SOURCE';
const blockerName = 'NAMED-ORIGINAL';
const sourceDraft = 'Keep this separate draft · 한글';
const blockerDraft = 'Keep the original editor draft';
const originalRequest = 'Prior retained owner request';
const goalObjective = 'Retain the original goal';
const secret = 'dummy-local-account-hold';

async function setup(t, locale, mode = 'foreign') {
    const late = mode === 'late-hold' || mode === 'cancel-late';
    const root = await temporaryDirectory('account-setup-hold-ui');
    const home = path.join(root, 'home');
    const file = path.join(root, 'terminal.json');
    const observation = file + '.frame', output = file + '.terminal';
    const controller = await openController({installationHome: home});
    let passed = false, source, blocker, input, originalInput, base, modelQuery, initialModel, unavailableFlag, preload;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained account setup hold terminal ' + root);
    });
    try {
        await ApplicationAccounts.open(controller).configure({providers: {openai: {
            api: 'openai-completions', baseUrl: 'http://127.0.0.1:9/v1',
            models: [{id: 'fixture', name: 'Local fixture model', input: ['text'], reasoning: false, contextWindow: 32768, maxTokens: 2048}],
        }}});
        source = controller.createConversation().conversationId;
        blocker = mode === 'goal' ? source : controller.createConversation().conversationId;
        for (const [id, name] of new Map([[blocker, blockerName], [source, sourceName]])) {
            controller.setConversationName({conversationId: id, expectedGeneration: 0, name});
            controller.setConversationLanguage({conversationId: id, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        }
        controller.setConversationView({selectedId: source});
        if (mode === 'goal') {
            const goal = controller.createGoal({endpoint:'response',conversationId: source, objective: goalObjective, criteria: ['Check the original outcome'], turnLimit: 5});
            await controller.pauseGoal({goalId: goal.goalId, expectedRevision: goal.revision, reason: 'Original owner pauses'});
        } else {
            controller.setDraft({conversationId: blocker, expectedRevision: 0, text: blockerDraft});
            if (mode === 'foreign')
                controller.setDraft({conversationId: source, expectedRevision: 0, text: sourceDraft});
        }
        if (late) {
            assert.equal(controller.inspectApplicationMutationBlocker(), undefined);
        } else {
            input = await controller.queueConversationInput({conversationId: blocker, expectedGeneration: 0, mode: 'idle', text: originalRequest});
            originalInput = controller.store.one('SELECT * FROM conversation_inputs WHERE id=?', input.inputId);
            const hold = controller.inspectApplicationMutationBlocker();
            assert.equal(hold.kind, 'conversation');
            assert.equal(hold.conversationId, blocker);
            assert.equal(hold.next, 'inputs');
        }
        base = ['goals', 'goal_events', 'goal_attempts', 'works', 'runs', 'sources', 'budgets', 'capacity_leases', 'conversation_directions'].map(table => {
            const sql = 'SELECT * FROM ' + table + ' ORDER BY rowid';
            return {sql, rows: controller.store.all(sql).map(Object.values)};
        });
        modelQuery = "SELECT json_extract(data,'$.modelChoice.provider'),json_extract(data,'$.modelChoice.modelId'),json_extract(data,'$.modelChoice.revision') FROM conversation_state WHERE conversation=?";
        initialModel = [Object.values(controller.store.one(modelQuery, source))];
    } finally { await controller.close(); }
    if (late) {
        const accountsModule = new URL('../app/accounts.js', pathToFileURL(await fs.realpath(cli))).href;
        preload = path.join(root, 'late-hold.mjs');
        await fs.writeFile(preload, `import {ApplicationAccounts} from ${JSON.stringify(accountsModule)};
const login = ApplicationAccounts.prototype.login;
ApplicationAccounts.prototype.login = async function (provider, method, interaction) {
    await this.controller.queueConversationInput({conversationId: ${JSON.stringify(blocker)}, expectedGeneration: 0,
        mode: 'idle', text: ${JSON.stringify(originalRequest)}});
    if (${mode === 'cancel-late'} && !interaction.signal.aborted)
        await new Promise(resolve => interaction.signal.addEventListener('abort', resolve, {once: true}));
    return login.call(this, provider, method, interaction);
};
`);
    } else if (mode === 'unavailable') {
        unavailableFlag = path.join(root, 'allow-read');
        const controllerModule = new URL('../controller/controller.js', pathToFileURL(await fs.realpath(cli))).href;
        preload = path.join(root, 'unavailable.mjs');
        await fs.writeFile(preload, `import {existsSync} from 'node:fs';
import {Controller} from ${JSON.stringify(controllerModule)};
const read = Controller.prototype.inspectApplicationMutationBlocker;
Controller.prototype.inspectApplicationMutationBlocker = function () {
    if (!existsSync(${JSON.stringify(unavailableFlag)})) throw Error('Controlled unavailable blocker read');
    return read.call(this);
};
`);
    }

    function checks(withdrawn, chosen, lateHeld) {
        const neverChanged = lateHeld ? base.filter(query => !['SELECT * FROM sources ORDER BY rowid',
            'SELECT * FROM conversation_directions ORDER BY rowid'].includes(query.sql)) : base;
        return [
            ...neverChanged,
            ...(lateHeld ? [
                {sql: 'SELECT conversation,raw FROM sources', rows: [[blocker, originalRequest]]},
                {sql: 'SELECT conversation,state,text FROM conversation_inputs', rows: [[blocker, 'QUEUED', originalRequest]]},
                {sql: 'SELECT COUNT(*) FROM conversation_directions', rows: [[1]]},
            ] : [withdrawn ? {
                sql: "SELECT id,state,text,json_extract(data,'$.ownerRecovery.action'),json_extract(data,'$.ownerRecovery.previousState') FROM conversation_inputs",
                rows: [[input.inputId, 'CONFLICTED', originalRequest, 'withdraw', 'QUEUED']],
            } : {sql: 'SELECT * FROM conversation_inputs', rows: originalInput ? [Object.values(originalInput)] : []}]),
            {sql: modelQuery, params: [source], rows: chosen ? [['openai', 'fixture', 1]] : initialModel},
            ...(mode === 'foreign' ? [
                {sql: 'SELECT draft FROM conversation_views WHERE conversation=?', params: [source], rows: [[sourceDraft]]},
                {sql: 'SELECT draft FROM conversation_views WHERE conversation=?', params: [blocker], rows: [[blockerDraft]]},
            ] : []),
        ];
    }
    async function run(columns, steps) {
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', './tests/ui/readiness-no-execution.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', ...(preload ? ['--import', preload] : []), cli],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
            database: path.join(home, 'state/controller.sqlite'), output, observation, columns, rows: 25,
            timeoutSeconds: 12, noForceKill: true, secret, authFile: path.join(home, 'config/auth.json'),
            steps: steps.map(({at = source, withdrawn, chosen, lateHeld, ...step}) => ({...step, queries: checks(withdrawn, chosen, lateHeld),
                frame: {selected: at, ...step.frame}})),
        }), {mode: 0o600});
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 15500});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        const terminal = await fs.readFile(output, 'utf8');
        assert.ok(!terminal.includes(secret), 'The account credential stays hidden');
        assert.ok(!terminal.includes('Settle active, queued or retained'), 'Recovery exposes the localized hold instead of a late raw account error');
        if (late) {
            assert.ok(!terminal.includes(translator(locale)('account.secret')), 'A late hold also keeps the secret field closed');
        } else if (mode !== 'foreign') {
            const tr = translator(locale);
            for (const label of [tr('account.title', {operation: tr('account.login')}), tr('account.method', {provider: 'openai'}), tr('account.secret')])
                assert.ok(!terminal.includes(label), 'No blocked attempt reaches provider, method or secret selection');
        }
        passed = true;
    }
    return {run, source, blocker, input, unavailableFlag};
}

function screen(wait, send, draft, editorFocused, contains = wait ? [wait] : [], excludes = []) {
    return {wait, send, frame: {draft, editorFocused, contains, excludes}};
}

function setupHold(tr, send, draft, action, extra = []) {
    const title = tr('delegated.accountSetupHeld');
    return screen(title, send, draft, false, [title, '→ ' + tr('input.recoveryBack'), tr(action).slice(0, 24), ...extra]);
}

function accountSteps(tr, draft) {
    return [
        screen(tr('account.title', {operation: tr('account.login')}).split(' · ')[0], 'openai\r', draft, false),
        screen(tr('account.method', {provider: 'openai'}), 'OpenAI API key\r', draft, false),
        screen(tr('account.secret'), secret + '\r', draft, false),
    ];
}

test('direct sign-in reports the original blocker before provider choice and retains the command on Back', {timeout: 17500}, async t => {
    const tr = translator('en'), fixture = await setup(t, 'en', 'direct'), draft = '/login';
    await fixture.run(40, [
        screen('/ready', draft + '\x1b\r', '', true),
        {...setupHold(tr, '\r', draft, 'delegated.openAccountBlocker', [blockerName]), assertStored: false},
        {...screen('', '\x07q', draft, true), assertStored: false},
    ]);
});

test('named foreign hold preserves both drafts and permits separate account and model setup after explicit withdrawal', {timeout: 20000}, async t => {
    const tr = translator('ko'), fixture = await setup(t, 'ko');
    const navigation = tr('navigation.title'), login = tr('ready.loginNext'), chooser = tr('bridge.accountChoice');
    const direct = tr('bridge.directAccount'), action = tr('delegated.openAccountBlocker');
    const heldDirect = tr('account.directHeld', {account: direct});
    const model = tr('ready.modelNext'), list = tr('input.recoveryList'), review = tr('input.recoveryReview');
    const withdraw = tr('input.recoveryWithdraw'), withdrawn = tr('input.recoveryWithdrawn').split('.')[0];
    const original = step => ({...step, at: fixture.blocker});
    const after = step => ({...step, withdrawn: true});
    const source = (wait, send, editor = false, contains, excludes) => screen(wait, send, sourceDraft, editor, contains, excludes);
    await fixture.run(80, [
        source(sourceDraft, '\x07t', true),
        source(login, '\r', false, ['→ ' + login]),
        source(chooser, heldDirect + '\r', false, [chooser, heldDirect, tr('bridge.nativeAccount'), blockerName]),
        {...setupHold(tr, action + '\r', sourceDraft, 'delegated.openAccountBlocker', [blockerName]), assertStored: false},
        original(screen('', '\x07/', blockerDraft, true, [blockerName], [tr('delegated.accountSetupHeld')])),
        original(screen(tr('command.discovery.title').split(' · ')[0], '/inputs\r', blockerDraft, false)),
        original(screen(list, '\r', blockerDraft, false, [list, originalRequest])),
        original(screen(review, '\r', blockerDraft, false, [review, originalRequest])),
        original(screen(withdraw, withdraw + '\r', blockerDraft, false)),
        after(original(screen(withdrawn, '\x1bOQ', blockerDraft, true))),
        after(original(screen(navigation, fixture.source + '\r', blockerDraft, false))),
        after(source('', '\x07t', true, [sourceName], [navigation])),
        after(source(login, '\r', false, ['→ ' + login])),
        after(source(chooser, direct + '\r')),
        ...accountSteps(tr, sourceDraft).map(after),
        {...after(source(model, '\r', false, ['→ ' + model])), assertStored: true},
        after(source(tr('model.title'), 'openai/fixture\r')),
        {...after(source(tr('ready.returnRequest'), tr('ready.returnRequest') + '\r')), chosen: true},
        {...after(source(sourceDraft, '\x07q', true)), chosen: true, assertStored: true},
    ]);
});

test('the same goal hold reviews its retained input without requesting credentials', {timeout: 17500}, async t => {
    const tr = translator('ko'), fixture = await setup(t, 'ko', 'goal'), draft = '/goal resume';
    const readiness = tr('ready.loginNext'), chooser = tr('bridge.accountChoice'), direct = tr('bridge.directAccount');
    const heldDirect = tr('account.directHeld', {account: direct});
    const list = tr('input.recoveryList'), review = tr('input.recoveryReview');
    await fixture.run(40, [
        screen('/ready', draft + '\x1b\r', '', true),
        screen(readiness, '\r', draft, false, ['→ ' + readiness]),
        screen(chooser, heldDirect + '\r', draft, false, [chooser, direct, tr('bridge.nativeAccount'), tr('delegated.accountSetupHeld')]),
        {...setupHold(tr, tr('error.inputs') + '\r', draft, 'error.inputs'), assertStored: false},
        screen(list, '\r', draft, false),
        screen(review, '\x1b', draft, false, [review, originalRequest]),
        screen(list, '\x1b', draft, false),
        screen(readiness, '\x1b', draft, false, [readiness]),
        {...screen('', '\x07q', draft, true), assertStored: false},
    ]);
});

test('a settled stale blocker is never opened and cannot trigger automatic sign-in', {timeout: 17500}, async t => {
    const tr = translator('en'), fixture = await setup(t, 'en', 'stale'), draft = '/login';
    const notice = tr('account.holdChanged').slice(0, 32);
    // External disposition arrives while the original blocker choice is visible.
    const changed = {action: 'withdraw', previousState: 'QUEUED'};
    await fixture.run(80, [
        screen('/ready', draft + '\x1b\r', '', true),
        {
            ...setupHold(tr, tr('delegated.openAccountBlocker') + '\r', draft, 'delegated.openAccountBlocker', [blockerName]),
            mutations: [{sql: "UPDATE conversation_inputs SET state='CONFLICTED',data=json_set(data,'$.ownerRecovery',json(?)) WHERE id=?",
                params: [JSON.stringify(changed), fixture.input.inputId]}],
        },
        {...screen(notice, '\x07q', draft, true), withdrawn: true, assertStored: false},
    ]);
});

test('an unavailable account-hold inspection can refresh without opening any credential prompt', {timeout: 17500}, async t => {
    const tr = translator('en'), fixture = await setup(t, 'en', 'unavailable'), draft = '/login';
    const refresh = tr('error.refreshProjectRecovery'), openBlocker = tr('delegated.openAccountBlocker');
    const unavailable = tr('account.holdUnavailable').slice(0, 30);
    await fixture.run(80, [
        screen('/ready', draft + '\x1b\r', '', true),
        {...screen(refresh, refresh + '\r', draft, false, [refresh, unavailable], [openBlocker]), releaseFile: fixture.unavailableFlag, assertStored: false},
        {...setupHold(tr, '\r', draft, 'delegated.openAccountBlocker', [blockerName]), wait: '', assertStored: false},
        {...screen('', '\x07q', draft, true), assertStored: false},
    ]);
});

for (const cancel of [false, true]) test(`a late real account hold reaches the correct UI outcome · cancel=${cancel}`, {timeout: 17500}, async t => {
    const tr = translator('en'), fixture = await setup(t, 'en', cancel ? 'cancel-late' : 'late-hold'), draft = '/login';
    const after = step => ({...step, lateHeld: true, assertStored: false});
    const cancelled = tr('account.cancelled', {operation: tr('account.login'), state: tr('account.credential.none')}).slice(0, 30);
    const waiting = tr('account.waiting');
    await fixture.run(80, [
        screen('/ready', draft + '\x1b\r', '', true),
        screen(tr('account.title', {operation: tr('account.login')}).split(' · ')[0], 'openai\r', draft, false),
        screen(tr('account.method', {provider: 'openai'}), 'OpenAI API key\r', draft, false),
        ...(cancel ? [
            after(screen(waiting, '\x1b', draft, false)),
            after(screen(cancelled, '\x07q', draft, true, [cancelled], [tr('delegated.accountSetupHeld')])),
        ] : [
            after(setupHold(tr, '\r', draft, 'delegated.openAccountBlocker', [blockerName])),
            after(screen('', '\x07q', draft, true)),
        ]),
    ]);
});
