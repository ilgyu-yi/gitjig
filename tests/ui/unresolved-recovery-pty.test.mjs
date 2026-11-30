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
const draft = 'Keep this separate draft · 이어서';
const unreadableRequirement = 'Malformed original interpretation';

async function recoveryWorld(t, locale, work = null) {
    const root = await temporaryDirectory('unresolved-recovery');
    const home = path.join(root, 'home');
    const controller = await openController({installationHome: home});
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained unresolved recovery terminal ' + root);
    });
    let conversation;
    const hold = {format: 'gitjig-native-input-recovery-1', runId: 'unavailable-original', generation: 0, reason: 'queue-disposition-uncertain'};
    try {
        conversation = controller.createConversation().conversationId;
        controller.setConversationView({selectedId: conversation});
        controller.setConversationLanguage({conversationId: conversation, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        controller.setDraft({conversationId: conversation, expectedRevision: 0, text: draft});
        if (work) {
            controller.store.run('INSERT INTO sources VALUES(?,?,?,?)', 'original-source', conversation, '{}', 'Original request');
            controller.store.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', work, null, 'original-source', null, work,
                'UNKNOWN', 1, 0, null, JSON.stringify({kind: 'ordinary-conversation', conversation}));
            controller.store.run('INSERT INTO requirements VALUES(?,?,?,?)', work, 1, 'Original request', unreadableRequirement);
            assert.throws(() => controller.inspectWork(work), SyntaxError);
        }
        // Model-free retained uncertainty, without an original execution receipt.
        controller.store.run("UPDATE conversation_state SET resource='UNKNOWN',work=?,data=json_set(data,'$.nativeInputRecovery',json(?)) WHERE conversation=?",
            work, JSON.stringify(hold), conversation);
    } finally {
        await controller.close();
    }
    const file = path.join(root, 'terminal.json');
    const output = file + '.terminal';
    const observation = file + '.frame';
    const queries = [
        {sql: "SELECT resource,work,json_extract(data,'$.nativeInputRecovery') FROM conversation_state WHERE conversation=?",
            params: [conversation], rows: [['UNKNOWN', work, JSON.stringify(hold)]]},
        {sql: 'SELECT id,state FROM works', rows: work ? [[work, 'UNKNOWN']] : []},
        {sql: 'SELECT work,interpretation FROM requirements', rows: work ? [[work, unreadableRequirement]] : []},
        ...['runs', 'conversation_inputs', 'budgets', 'capacity_leases'].map(table => ({
            sql: 'SELECT COUNT(*) FROM ' + table, rows: [[0]],
        })),
    ];
    async function launch(columns, steps) {
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', './tests/ui/readiness-no-execution.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', cli],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
            database: path.join(home, 'state/controller.sqlite'), output, observation, columns, rows: 22,
            timeoutSeconds: 7, noForceKill: true,
            steps: steps.map(step => ({...step, queries, frame: {...step.frame, selected: conversation, draft}})),
        }));
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 10000});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
    }
    return {launch, output, pass() { passed = true; }};
}

for (const locale of ['en', 'ko']) for (const columns of [40, 80]) test(
    `unknown execution with no original record opens a read-only explanation · ${locale} · ${columns}`, {timeout: 13000}, async t => {
        const fixture = await recoveryWorld(t, locale);
        const tr = translator(locale);
        const title = tr('error.unresolvedTitle'), body = tr('error.unresolvedWithoutRecord'), next = tr('ready.unknownNext');
        const editor = {editorFocused: true};
        const readiness = {editorFocused: false, contains: [next], excludes: [title, body.slice(0, 15)]};
        const details = {editorFocused: false, contains: [title, body.slice(0, 15)], excludes: [next]};
        await fixture.launch(columns, [
            {wait: draft, frame: editor, send: '\x07t'},
            {wait: next, frame: readiness, send: '\r'},
            {wait: title, frame: details, send: '\x1b'},
            {wait: next, frame: readiness, send: '\x1b'},
            {wait: '', frame: editor, send: '\x07e'},
            {wait: title, frame: details, send: '\r'},
            {wait: '', frame: editor, send: '\x07q'},
        ]);
        const unspaced = text => text.replace(/\s+/gu, '');
        for (const index of [2, 5]) {
            const frame = JSON.parse(await fs.readFile(fixture.output + '.frame-' + index + '.json', 'utf8'));
            assert.ok(unspaced(frame.frame.join('\n')).includes(unspaced(body)), 'The full explanation fits the actual wrapped inspection');
        }
        fixture.pass();
    });

test('unknown execution with unreadable linked work allows recovery lookup without claiming an empty original', {timeout: 13000}, async t => {
    const fixture = await recoveryWorld(t, 'en', 'unreadable-original-work');
    const tr = translator('en');
    const unavailable = tr('error.projectWorkUnavailable');
    await fixture.launch(80, [
        {wait: draft, frame: {editorFocused: true}, send: '\x07e'},
        {wait: unavailable, frame: {editorFocused: false, contains: [unavailable, tr('error.refreshProjectRecovery'), tr('error.allWork')],
            excludes: [tr('error.unresolvedWithoutRecord')]}, send: '\x1b'},
        {wait: '', frame: {editorFocused: true}, send: '\x07q'},
    ]);
    fixture.pass();
});
