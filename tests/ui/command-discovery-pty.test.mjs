import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {uiText} from '../../dist/ui/i18n.js';

const execute = promisify(execFile);

for (const locale of ['en', 'ko']) for (const columns of [40, 80]) {
    test(`command discovery keeps full commands in the editor · ${locale} · ${columns}`, {timeout: 15000}, async t => {
        const root = await temporaryDirectory('command-discovery');
        const home = path.join(root, 'home'), config = path.join(root, 'terminal.json');
        const observation = path.join(root, 'current'), output = path.join(root, 'terminal');
        let passed = false;
        t.after(async () => {
            if (passed) await fs.rm(root, {recursive: true, force: true});
            else t.diagnostic('Retained command discovery terminal ' + root);
        });
        const controller = await openController({installationHome: home});
        const draft = 'Keep my original draft · 한글';
        let cid;
        try {
            cid = controller.createConversation().conversationId;
            controller.setConversationLanguage({conversationId: cid, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
            controller.setDraft({conversationId: cid, expectedRevision: 0, text: draft});
        } finally { await controller.close(); }

        const palette = uiText(locale, 'command.discovery.title').split(' · ')[0];
        const setup = uiText(locale, 'ready.title').split(' · ')[0];
        const argumentHint = uiText(locale, 'command.discovery.arguments').slice(0, 17);
        const login = '/login openai';
        const setupSelection = '→ /ready —';
        const guide = locale === 'ko' ? '사용 안내서' : 'User guide';
        const chapter = locale === 'ko' ? '결과 전달' : 'Deliver results';
        const description = locale === 'ko' ? '실행 환경을 확인' : 'Inspect project, account';
        const editor = {editorFocused: true, draft, unchanged: true};
        const search = {...editor, editorFocused: false};
        const blockedQuery = {...search, contains: [login, argumentHint, '0/'], absent: ['→ /']};
        const steps = [
            {...editor, unchanged: false, baseline: true, send: '\x07/'},
            {...search, contains: [palette], send: login},
            {...blockedQuery, send: '\r'},
            {...blockedQuery, send: '\x15/rea'},
            {...search, contains: [setupSelection], send: '\r'},
            {...search, contains: [setup], send: '\x1b'},
            {...editor, send: '\x07/'},
            {...search, contains: [palette], send: '/ㄱㄷㅁㅇㅛ'},
            {...search, contains: ['/ㄱㄷㅁㅇㅛ', setupSelection], send: '\x1b'},
            {...editor, send: '\x07/'},
            {...search, contains: [palette], send: description},
            {...search, contains: [description, setupSelection], send: '\r'},
            {...search, contains: [setup], send: '\x1b'},
            {...editor, send: '\x07/'},
            {...search, contains: [palette], send: '/guide'},
            {...search, contains: ['→ /guide —'], send: '\r'},
            {...search, contains: [guide], send: 'integrations'},
            {...search, contains: ['→ ' + chapter], send: '\r'},
            {...search, contains: ['# Deliver reviewed results', locale === 'ko' ? '1/2쪽' : 'page 1 of 2'], send: '\r'},
            {...search, contains: [locale === 'ko' ? '2/2쪽' : 'page 2 of 2'], send: '\x1b'},
            {...search, contains: [guide, '→ ' + chapter], send: '\x1b'},
            {...editor, send: '\x15' + login},
            {...editor, draft: login, unchanged: false, send: '\x1b[13u'},
            {...search, draft: login, unchanged: false, contains: [uiText(locale, 'account.method', {provider: 'openai'})], send: '\x1b'},
            {...editor, draft: login, unchanged: false, send: '\x07q'},
        ];
        await fs.writeFile(config, JSON.stringify({
            cid, observation, output, columns, rows: 30, steps, timeoutSeconds: 10,
            command: [process.execPath, '--import', path.resolve('tests/ui/readiness-no-execution.mjs'),
                '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'),
                path.resolve('dist/cli/entry.js'), 'conversation', 'ui', '--home', home, '--conversation', cid],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: locale === 'ko' ? 'ko_KR.UTF-8' : 'en_US.UTF-8',
                NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
        }));
        const result = JSON.parse((await execute('/usr/bin/python3', ['tests/ui/inspection-pty.py', config],
            {timeout: 14000, maxBuffer: 2 ** 20})).stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);

        const reopened = await openController({installationHome: home});
        try {
            assert.equal(reopened.inspectConversation(cid).draft.text, login);
            for (const table of ['works', 'runs', 'conversation_inputs'])
                assert.equal(reopened.store.one('SELECT COUNT(*) AS count FROM ' + table).count, 0);
            await assert.rejects(fs.access(path.join(home, 'config/auth.json')), {code: 'ENOENT'});
        } finally { await reopened.close(); }
        passed = true;
    });
}
