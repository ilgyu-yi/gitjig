import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {translator} from '../../dist/ui/i18n.js';
import {workAllowanceText} from '../../dist/ui/work-allowance-presentation.js';
import {inspectWorkResumeEntry} from '../../dist/ui/work-resume-entry.js';
import {workCommands} from '../../dist/ui/work-commands.js';
import {managedWorld} from './managed-change-fixture.mjs';

const execute = promisify(execFile);
const workId = 'retained-ordinary';
const draft = '/change start Keep this request';
const submit = '\x1b[13u';
const escape = '\x1b';

async function exhaustedOrdinary(t, locale, {familyHeld = false, state = 'ACTIVE'} = {}) {
    const f = await managedWorld(t);
    const s = f.c.store;
    const addWork = (id, source, state, predecessor) => {
        s.run('INSERT INTO sources VALUES(?,?,?,?)', source, f.cid, '{}', 'Original owned work');
        s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', id, 'P', source, predecessor, workId, state, 1, 1, null,
            JSON.stringify({kind: 'ordinary-conversation', conversation: f.cid,
                delegation: {rootWorkId: workId, projectIds: ['P'], maxAssignments: 4}}));
        s.run('INSERT INTO requirements VALUES(?,?,?,?)', id, 1, 'Original owned work', '{}');
    };
    addWork(workId, 'retained-source', state, null);
    if (familyHeld)
        addWork('related-work', 'related-source', 'UNKNOWN', workId);
    f.c.setConversationLanguage({conversationId: f.cid, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
    f.c.setDraft({conversationId: f.cid, expectedRevision: 0, text: familyHeld ? '/work ' + workId : draft});
    s.run('UPDATE conversation_state SET work=? WHERE conversation=?', workId, f.cid);
    s.run('INSERT INTO budgets VALUES(?,?,?,?,?)', workId, 'execution', 7, 7, 0);
    s.run('INSERT INTO budgets VALUES(?,?,?,?,?)', workId, 'resolution', 4, 0, 0);
    return f;
}

async function terminal(f, locale, columns, steps) {
    await f.c.close();
    const file = path.join(f.root, 'ordinary-allowance.json'), output = file + '.terminal', observation = file + '.frame';
    await fs.writeFile(file, JSON.stringify({
        cid: f.cid, observation, output, steps, columns, rows: 30, timeoutSeconds: 10,
        command: [process.execPath, '--import', path.resolve('tests/ui/readiness-no-execution.mjs'),
            '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'),
            process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js'),
            'conversation', 'ui', '--home', f.home, '--conversation', f.cid],
        env: {HOME: f.root, GITJIG_HOME: f.home, TMPDIR: f.root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
            TERM: 'xterm-256color', LANG: locale === 'ko' ? 'ko_KR.UTF-8' : 'en_US.UTF-8',
            NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
    }));
    const result = JSON.parse((await execute('/usr/bin/python3', ['tests/ui/inspection-pty.py', file],
        {timeout: 13500, maxBuffer: 2 ** 20})).stdout);
    assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
    return JSON.parse(await fs.readFile(output + '.frames.json', 'utf8')).snapshots;
}

for (const locale of ['en', 'ko']) for (const columns of [40, 80]) {
    test(`exhausted ordinary work offers an immediate shared execution review · ${locale} · ${columns}`, {timeout: 15000}, async t => {
        const f = await exhaustedOrdinary(t, locale);
        const allowance = f.c.inspectWorkAllowance(workId);
        const text = translator(locale);
        const [balance, available] = workAllowanceText(locale, 'execution', allowance.execution).split(' · ');
        const error = text('error.title').split(' · ')[0], held = text('change.startExecutionExhausted').slice(0, 20);
        const extension = text('workRecovery.execution');
        const availablePreview = locale === 'ko' && columns === 40 ? available.slice(0, 4) : available;
        const summary = [balance.slice(0, 18), availablePreview, extension, text('workRecovery.more')];
        const editor = {editorFocused: true, draft, unchanged: true};
        const picker = {...editor, editorFocused: false};
        const review = text('workRecovery.additional', {kind: text('workRecovery.executionKind'), available: 0}).split(' · ')[0];
        const stages = [
            {...editor, unchanged: false, baseline: true, send: submit},
            {...editor, contains: [held], send: '\x07e'},
            {...picker, contains: [error], send: text('error.work', {id: workId}) + '\r'},
            {...picker, contains: summary, send: '\x1b[B\r'},
            {...picker, contains: [review], send: escape},
            {...picker, contains: summary, send: '\r'},
            {...picker, contains: [error], send: escape},
            {...editor, contains: [held], send: '\x07q'},
        ];
        const frames = await terminal(f, locale, columns, stages);
        assert.ok(frames[3].frame.map(line => line.trimEnd()).join('').includes(available));
        assert.ok(frames[3].frame.some((line, i, lines) =>
            line.includes('→ ' + text('workRecovery.backToSource')) && lines[i + 1]?.trim() === extension), frames[3].frame.join('\n'));
        const reopened = await openController({installationHome: f.home});
        try {
            assert.deepEqual(reopened.inspectWorkAllowance(workId), allowance);
            assert.equal(reopened.inspectConversation(f.cid).draft.text, draft);
            for (const table of ['runs', 'conversation_inputs'])
                assert.equal(reopened.store.one('SELECT COUNT(*) AS count FROM ' + table).count, 0);
        } finally { await reopened.close(); }
        f.pass();
    });
}

for (const locale of ['en', 'ko']) {
    test(`unsettled family work takes precedence over exhausted ordinary allowance · ${locale}`, {timeout: 15000}, async t => {
        const f = await exhaustedOrdinary(t, locale, {familyHeld: true});
        const text = translator(locale);
        const state = f.c.inspectWorkRecovery(workId);
        assert.equal(inspectWorkResumeEntry(f.c, state, true).allowanceExtension.holdingWorkId, 'related-work');
        const editor = {editorFocused: true, draft: '', unchanged: true};
        const picker = {...editor, editorFocused: false};
        const related = text('workRecovery.inspectSharedWork'), extension = text('workRecovery.execution');
        const steps = [
            {...editor, draft: '/work ' + workId, unchanged: false, baseline: true, send: submit},
            {...picker, contains: [text('workRecovery.allowanceWaiting'), related], absent: [extension], send: '\x1b[B\r'},
            {...picker, contains: [text('workRecovery.title', {id: 'related-work', state: 'UNKNOWN'})], send: escape},
            {...picker, contains: [related], absent: [extension], send: escape},
            {...editor, send: '\x07q'},
        ];
        await terminal(f, locale, 80, steps);
        f.pass();
    });
}

for (const state of ['INTERRUPTED', 'CANCELLED']) {
    test(`zero execution does not replace original ${state} ordinary recovery`, async t => {
        const f = await exhaustedOrdinary(t, 'en', {state});
        const view = f.c.inspectWorkRecovery(workId);
        assert.equal(view.state, state);
        const entry = inspectWorkResumeEntry(f.c, view, true);
        assert.equal(entry.allowanceHold, undefined);
        assert.equal(entry.allowanceExtension, undefined);
        assert.equal(entry.originBlocked, false);
        let seen = false;
        const text = translator('en');
        const [work] = workCommands({
            controller: f.c, locale: () => 'en', isCurrent: () => true,
            choose: async (_title, rows) => {
                seen = true;
                assert.deepEqual(rows.slice(0, 2), [text('workRecovery.backToSource'), text('workRecovery.ordinary')]);
                return rows[0];
            },
            input: async () => assert.fail('Opened an allowance edit'),
            show: async () => assert.fail('Opened a review'),
            activate: async () => assert.fail('Changed conversation'),
            notice: () => assert.fail('Changed work'),
        });
        assert.equal(await work.run(workId, f.cid), 'cancelled');
        assert.equal(seen, true);
        f.pass();
    });
}
