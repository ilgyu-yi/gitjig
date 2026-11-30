import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { openController } from '../../dist/controller/index.js';
import { uiText } from '../../dist/ui/i18n.js';

for (const [drift, locale, columns] of [['language', 'ko', 40], ['model', 'en', 80]]) {
    test(`cancelled account prompt preserves its typed command after ${drift} changes`, { timeout: 12000 }, async t => {
        const root = await temporaryDirectory('account-source');
        const home = path.join(root, 'home');
        const configuration = path.join(root, 'terminal.json');
        const guard = path.join(root, 'account-source-guard.mjs');
        const draft = '/login openai api_key';
        const secret = 'DUMMY_ABANDONED_ACCOUNT_SOURCE';
        const output = configuration + '.terminal';
        const observation = configuration + '.frame';
        let passed = false;
        t.after(async () => {
            if (passed) await fs.rm(root, { recursive: true, force: true });
            else t.diagnostic('Retained account source fixture ' + root);
        });

        const controller = await openController({ installationHome: home });
        const cid = controller.createConversation().conversationId;
        await controller.setConversationLanguage({
            conversationId: cid, expectedGeneration: 0, expectedRevision: 0, replyLanguage: 'en',
        });
        await controller.close();

        // Retain the real protected prompt, cancellation and status read. Change
        // only the original conversation while the status response is returning.
        await fs.writeFile(guard, `
import { ApplicationAccounts } from ${JSON.stringify(new URL('../../dist/app/accounts.js', import.meta.url).href)};
const login = ApplicationAccounts.prototype.login, status = ApplicationAccounts.prototype.status;
const cid = ${JSON.stringify(cid)}, drift = ${JSON.stringify(drift)};
let changeSourceOnStatus = false;
ApplicationAccounts.prototype.login = async function(provider, method, interaction) {
    try {
        return await login.call(this, provider, method, interaction);
    } finally {
        changeSourceOnStatus = interaction.signal.aborted;
    }
};
ApplicationAccounts.prototype.status = async function() {
    const result = await status.call(this);
    if (!changeSourceOnStatus) return result;
    changeSourceOnStatus = false;
    const controller = this.controller;
    const { generation } = controller.inspectConversation(cid);
    if (drift === 'language') {
        const { revision } = controller.getConversationLanguage(cid);
        controller.setConversationLanguage({
            conversationId: cid, expectedGeneration: generation, expectedRevision: revision, replyLanguage: 'ko',
        });
    } else {
        const { revision } = controller.getConversationModelChoice(cid);
        await controller.setConversationModelChoice({
            conversationId: cid, expectedGeneration: generation, expectedRevision: revision,
            choice: { kind: 'unbound', reason: 'Independent owner model change' },
        });
    }
    return result;
};
`, { mode: 0o600 });

        const text = (key, values) => uiText(locale, key, values);
        const empty = ['works', 'runs', 'conversation_inputs'].map(table => ({
            sql: 'SELECT COUNT(*) FROM ' + table, rows: [[0]],
        }));
        const cancelled = text('interaction.commandCancelled', { submit: 'Enter' }).split(' · ')[0];
        const editor = { selected: cid, editorFocused: true, draft };
        const steps = [
            { wait: 'Ctrl+G', send: draft + '\x1b\r' },
            { wait: 'Secret input (hidden)', send: secret },
            { wait: '••••', frame: { editorFocused: false, draft }, queries: empty, assertStored: false, send: '\x1b' },
            { wait: cancelled, frame: { ...editor, contains: [cancelled], excludes: ['Sign in cancelled', 'Sign-in saved'] },
                queries: empty, assertStored: false, send: '\x07/' },
            { wait: text('command.discovery.title').split(' · ')[0], send: '/accounts\r' },
            { wait: text('account.statusTitle'), frame: { editorFocused: false, draft,
                contains: [text('account.empty').slice(0, 16)] }, queries: empty, assertStored: false, send: '\x1b' },
            { wait: '', frame: editor, queries: empty, send: '\x07q' },
        ];
        await fs.writeFile(configuration, JSON.stringify({
            command: [process.execPath, '--import', path.resolve('tests/cli/account-ui-no-network.mjs'),
                '--import', guard, '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'),
                path.resolve('dist/cli/entry.js'), 'conversation', 'ui', '--home', home, '--conversation', cid],
            env: { HOME: root, GITJIG_HOME: home, TMPDIR: path.join(home, 'artifacts'),
                PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', TERM: 'xterm-256color', LANG: 'C.UTF-8',
                NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation },
            columns, rows: 28, steps, output, observation, secret, authFile: path.join(home, 'config/auth.json'),
            database: path.join(home, 'state/controller.sqlite'), timeoutSeconds: 7, noForceKill: true,
        }), { mode: 0o600 });
        const outputData = await promisify(execFile)('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', configuration], { timeout: 9500 });
        const result = JSON.parse(outputData.stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        assert.ok(!(await fs.readFile(output, 'utf8')).includes(secret));

        const reopened = await openController({ installationHome: home });
        try {
            assert.equal(reopened.inspectConversation(cid).draft.text, draft);
            assert.equal(reopened.getConversationLanguage(cid).replyLanguage, locale);
            assert.equal(reopened.getConversationModelChoice(cid).revision, Number(drift === 'model'));
            assert.equal(reopened.store.one('SELECT COUNT(*) AS count FROM conversation_inputs').count, 0);
        } finally { await reopened.close(); }
        passed = true;
    });
}
