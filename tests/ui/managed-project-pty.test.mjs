import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {translator} from '../../dist/ui/i18n.js';
import {managedWorld} from './managed-change-fixture.mjs';

const execute = promisify(execFile);
const request = 'Add a managed feature';
const draft = '/change start ' + request;
const enter = '\x1b[13u';
const escape = '\x1b';

async function source(t, locale, {withGoal = false} = {}) {
    const f = await managedWorld(t);
    const cid = f.c.createConversation().conversationId;
    f.c.setConversationLanguage({conversationId: cid, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
    f.c.setDraft({conversationId: cid, expectedRevision: 0, text: draft});
    const goal = withGoal ? f.c.createGoal({endpoint:'response',
        conversationId: cid, objective: 'Keep the original objective', criteria: ['Keep the original project scope'], turnLimit: 2,
    }) : undefined;
    await f.c.close();
    const file = path.join(f.root, 'managed-project.json'), output = file + '.terminal', observation = file + '.frame';
    const command = [
        process.execPath, '--import', path.resolve('tests/ui/readiness-no-execution.mjs'),
        '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'),
        process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js'),
        'conversation', 'ui', '--home', f.home, '--conversation', cid,
    ];
    const env = {
        HOME: f.root, GITJIG_HOME: f.home, TMPDIR: f.root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
        TERM: 'xterm-256color', LANG: locale === 'ko' ? 'ko_KR.UTF-8' : 'en_US.UTF-8',
        NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation,
    };
    return {f, cid, goal, file, output, observation, command, env, text: translator(locale)};
}

for (const locale of ['en', 'ko']) for (const columns of [40, 80]) {
    test(`managed start keeps the exact request through project selection and review · ${locale} · ${columns}`, {timeout: 17000}, async t => {
        const {f, cid, file, output, observation, command, env, text} = await source(t, locale);
        const projectTitle = text('project.title', {project: text('value.none')}).split(' · ')[0];
        const setupKept = text('change.startSetupKept').split(' · ')[0];
        const projectNeeded = text('change.startProjectRequired').split(' · ')[0];
        const setup = [projectNeeded, '→ ' + text('change.reviewBack'), text('change.startProjectSelect')];
        const safe = {draft, unchanged: true, absent: ['/error ·']};
        const editor = {...safe, editorFocused: true};
        const picker = {...safe, editorFocused: false};
        const model = 'managed-fixture/original';
        const selectProject = [
            {...picker, contains: setup, send: '\x1b[B\r'},
            {...picker, contains: [projectTitle, '→ P ·'], send: '\r'},
        ];
        const steps = [
            {...editor, unchanged: false, baseline: true, send: enter},
            {...picker, contains: setup, send: '\r'},
            {...editor, send: enter},
            selectProject[0],
            {...selectProject[1], send: escape},
            {...editor, send: enter},
            ...selectProject,
            {...editor, unchanged: false, baseline: true, contains: [setupKept], absent: [...safe.absent, projectNeeded], send: enter},
            {...picker, contains: [text('change.startModelRequired').slice(0, 15), '→ ' + text('change.reviewBack')], send: '\x1b[B\r'},
            {...picker, contains: [text('model.title')], send: model + '\r'},
            {...editor, contains: [setupKept], send: enter},
            {...picker, contains: [text('change.startTitle', {project: 'P', model}).split(' · ')[0], request], send: escape},
            {...editor, send: '\x07q'},
        ];
        await fs.writeFile(file, JSON.stringify({cid, observation, output, steps, columns, rows: 30, timeoutSeconds: 12, command, env}));
        const result = JSON.parse((await execute('/usr/bin/python3', ['tests/ui/inspection-pty.py', file],
            {timeout: 15500, maxBuffer: 2 ** 20})).stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        const reopened = await openController({installationHome: f.home});
        try {
            const retained = reopened.inspectConversation(cid);
            assert.equal(retained.projectId, 'P');
            assert.equal(retained.draft.text, draft);
            assert.equal(reopened.getConversationModelChoice(cid).modelId, 'original');
            for (const table of ['works', 'runs', 'budgets', 'conversation_inputs'])
                assert.equal(reopened.store.one('SELECT COUNT(*) AS count FROM ' + table).count, 0);
            const transitions = reopened.store.all('SELECT origin,raw FROM sources WHERE conversation=?', cid).map(row => {
                const {priorProjectId, projectId} = JSON.parse(row.raw);
                return [JSON.parse(row.origin).kind, priorProjectId, projectId];
            });
            assert.deepEqual(transitions, [['owner-scope-transition', null, 'P']]);
        } finally { await reopened.close(); }
        f.pass();
    });
}

for (const locale of ['en', 'ko']) {
    test(`managed start respects an unfinished goal when choosing a project · ${locale}`, {timeout: 17000}, async t => {
        const {f, cid, goal, file, output, observation, command, env, text} = await source(t, locale, {withGoal: true});
        const unchanged = [
            {sql: 'SELECT project FROM conversations WHERE id=?', params: [cid], rows: [[null]]},
            {sql: 'SELECT draft FROM conversation_views WHERE conversation=?', params: [cid], rows: [[draft]]},
            {sql: 'SELECT id,conversation,revision,state FROM goals', rows: [[goal.goalId, cid, goal.revision, goal.state]]},
            ...['works', 'runs', 'budgets', 'goal_attempts', 'conversation_inputs'].map(table =>
                ({sql: 'SELECT COUNT(*) FROM ' + table, rows: [[0]]})),
        ];
        const step = (wait, send) => ({wait, send, queries: unchanged, expectedSelected: cid, assertDraft: draft});
        const independent = text('error.independentSelectedProject', {project: 'P'});
        const steps = [
            step(draft, enter),
            step(text('change.startProjectRequired'), '\x1b[B\r'),
            step(text('project.title', {project: text('value.none')}), '\r'),
            {...step(independent, independent + '\r'), frame: {
                selected: cid, editorFocused: false, draft, contains: [text('project.goalPending'), independent],
            }},
            {wait: text('newConversation.opened', {project: 'P'}).split(' · ')[0], send: '\x07q', assertDraft: '', queries: [
                ...unchanged,
                {sql: 'SELECT project FROM conversations JOIN interaction_view ON selected=conversations.id', rows: [['P']]},
            ]},
        ];
        await fs.writeFile(file, JSON.stringify({command, env, steps, observation, columns: 110, rows: 32, timeoutSeconds: 12,
            database: path.join(f.home, 'state/controller.sqlite'), output, expectedInputs: 0}));
        const result = JSON.parse((await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file],
            {timeout: 15500, maxBuffer: 2 ** 20})).stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        const reopened = await openController({installationHome: f.home});
        try {
            assert.deepEqual(reopened.inspectGoal(goal.goalId), goal);
        } finally { await reopened.close(); }
        f.pass();
    });
}
