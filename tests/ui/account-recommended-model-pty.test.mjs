import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {uiText} from '../../dist/ui/i18n.js';

const recommended = 'openai/gpt-6.2-sol', other = {provider: 'anthropic', modelId: 'claude-opus-5-5'};
const adoptedDefaults = {defaultProvider: 'openai', defaultModel: 'gpt-6.2-sol'};
// Only a first sign-in chooses: no conversation model, no saved default and no custom provider route.
const cases = [
    {name: 'adopts it for a first sign-in', locale: 'en', columns: 80, adopted: true},
    {name: 'adopts it for a first sign-in', locale: 'ko', columns: 40, adopted: true},
    {name: 'keeps a saved default', locale: 'en', columns: 80, savedDefault: true},
    {name: 'keeps a selected conversation model', locale: 'en', columns: 80, selected: true},
    {name: 'keeps a customized provider route', locale: 'en', columns: 80, customized: true},
    {name: 'skips a conversation that changed during sign-in', locale: 'en', columns: 80, drift: true},
    {name: 'keeps the conversation choice when the default save is refused', locale: 'en', columns: 80, adopted: true, refuseDefault: true},
];

for (const c of cases) test(`a recommended model after sign-in ${c.name} · ${c.locale} · ${c.columns}`, {timeout: 20000}, async t => {
    const root = await temporaryDirectory('account-recommended'), home = path.join(root, 'home'), file = path.join(root, 'journey.json');
    const secret = 'DUMMY_RECOMMENDED_MODEL_SECRET', settingsFile = path.join(home, 'config/settings.json'), preload = path.join(root, 'drift.mjs');
    let passed = false;
    t.after(async () => { if (passed) await fs.rm(root, {recursive: true, force: true}); else t.diagnostic('Retained recommended-model home ' + root); });
    const controller = await openController({installationHome: home}), draft = 'Keep my question · 한글', cid = controller.createConversation().conversationId;
    try {
        controller.setConversationLanguage({conversationId: cid, expectedGeneration: 0, expectedRevision: 0, replyLanguage: c.locale});
        controller.setDraft({conversationId: cid, expectedRevision: 0, text: draft});
        if (c.selected)
            await controller.setConversationModelChoice({conversationId: cid, expectedGeneration: 0, expectedRevision: 0,
                choice: {kind: 'managed', ...other, thinkingLevel: 'off'}});
        if (c.savedDefault)
            await ApplicationAccounts.open(controller).setDefault(other.provider, other.modelId);
        if (c.customized)
            await ApplicationAccounts.open(controller).configure({providers: {openai: {api: 'openai-completions', baseUrl: 'http://127.0.0.1:9/v1',
                models: [{id: 'fixture', name: 'Local fixture model', input: ['text'], reasoning: false, contextWindow: 32768, maxTokens: 2048}]}}});
    } finally { await controller.close(); }
    // Drift: the owner changes the conversation language while the sign-in is choosing its model.
    // Refusal: the separate default save fails after the conversation choice was written.
    await fs.writeFile(preload, `import {ApplicationAccounts} from ${JSON.stringify(new URL('../../dist/app/accounts.js', import.meta.url).href)};
ApplicationAccounts.prototype.adoptRecommendedDefault = async () => { throw Error('Controlled default save refusal'); };
`, {mode: 0o600});
    if (c.drift) await fs.writeFile(preload, `import {ApplicationAccounts} from ${JSON.stringify(new URL('../../dist/app/accounts.js', import.meta.url).href)};
const choose = ApplicationAccounts.prototype.recommendedSignInModel;
ApplicationAccounts.prototype.recommendedSignInModel = async function (...args) {
    const result = await choose.apply(this, args);
    const {generation} = this.controller.inspectConversation(${JSON.stringify(cid)}), {revision} = this.controller.getConversationLanguage(${JSON.stringify(cid)});
    this.controller.setConversationLanguage({conversationId: ${JSON.stringify(cid)}, expectedGeneration: generation, expectedRevision: revision, replyLanguage: 'ko'});
    return result;
};
`, {mode: 0o600});
    const settingsBefore = await fs.readFile(settingsFile, 'utf8').catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    const text = (key, args) => uiText(c.locale, key, args), empty = ['works', 'runs', 'conversation_inputs'].map(table => ({sql: 'SELECT COUNT(*) FROM ' + table, rows: [[0]]}));
    const palette = text('command.discovery.title').split(' · ')[0], saved = text('account.signInSaved', {provider: 'openai'}).split(' · ')[0];
    const notices = ['en', 'ko'].flatMap(locale => ['account.recommendedModel', 'account.recommendedModelDefault'].map(key => uiText(locale, key, {model: recommended})));
    const adoptedNotice = text(c.refuseDefault ? 'account.recommendedModel' : 'account.recommendedModelDefault', {model: recommended});
    // At 40 columns the notice wraps; its first line still names the selected model.
    const shown = c.columns >= 80 ? adoptedNotice : adoptedNotice.slice(0, adoptedNotice.indexOf(recommended) + recommended.length);
    const finish = c.drift ? {wait: uiText('ko', 'footer.leave', {key: 'Ctrl+G'}), frame: {editorFocused: true, draft, excludes: [saved, ...notices]}}
        : {wait: saved, frame: {editorFocused: true, draft, ...c.adopted ? {contains: [shown], ...c.refuseDefault ? {excludes: [text('account.recommendedModelDefault', {model: recommended})]} : {}} : {excludes: notices}}};
    const steps = [
        {wait: 'Ctrl+G', frame: {editorFocused: true, draft}, send: '\x07/'},
        {wait: palette, frame: {editorFocused: false, draft}, queries: empty, send: '/login\r'},
        {wait: text('account.title', {operation: text('account.login')}).split(' · ')[0], frame: {editorFocused: false, draft}, queries: empty, send: 'openai\r'},
        {wait: text('account.method', {provider: 'openai'}), frame: {editorFocused: false, draft}, queries: empty, send: 'OpenAI API key\r'},
        {wait: text('account.secret'), frame: {editorFocused: false, draft}, queries: empty, send: secret + '\r'},
        {...finish, queries: empty, assertStored: true, send: '\x07q'},
    ];
    await fs.writeFile(file, JSON.stringify({command: [process.execPath, '--import', path.resolve('tests/cli/account-ui-no-network.mjs'), '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'),
        ...c.drift || c.refuseDefault ? ['--import', preload] : [], path.resolve('dist/cli/entry.js'), 'conversation', 'ui', '--home', home, '--conversation', cid],
    env: {HOME: root, GITJIG_HOME: home, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: file + '.frame'},
    columns: c.columns, rows: 30, steps, timeoutSeconds: 12, noForceKill: true, gracefulShutdownSeconds: 3, database: path.join(home, 'state/controller.sqlite'),
    observation: file + '.frame', output: file + '.terminal', secret, authFile: path.join(home, 'config/auth.json')}));
    const actual = JSON.parse((await promisify(execFile)('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 15500, maxBuffer: 2 ** 20})).stdout);
    assert.deepEqual([actual.exitCode, actual.stages, actual.terminalRestored], [0, steps.length, true]);
    assert.ok(!(await fs.readFile(file + '.terminal', 'utf8')).includes(secret));
    const reopened = await openController({installationHome: home});
    try {
        const choice = reopened.getConversationModelChoice(cid);
        const expected = c.adopted ? ['managed', 'openai', 'gpt-6.2-sol', 1] : c.selected ? ['managed', other.provider, other.modelId, 1] : ['unbound', undefined, undefined, 0];
        assert.deepEqual([choice.kind, choice.provider, choice.modelId, choice.revision], expected);
        assert.equal(reopened.inspectConversation(cid).draft.text, draft);
    } finally { await reopened.close(); }
    const settings = await fs.readFile(settingsFile, 'utf8').catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (c.adopted && !c.refuseDefault) assert.deepEqual(JSON.parse(settings), adoptedDefaults);
    else assert.equal(settings, settingsBefore);
    passed = true;
});
