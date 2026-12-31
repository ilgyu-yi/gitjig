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
const noActivity = ['works', 'runs', 'budgets', 'role_launches', 'effect_operations', 'conversation_inputs', 'goals'].map(table => ({
    sql: 'SELECT COUNT(*) FROM ' + table, rows: [[0]],
}));
const draft = 'Unsent source draft · 한글';
const stagedPath = 'owned.txt', newPath = 'untracked.txt';

async function localWorld(t, locale, observeGit, {alreadyRegistered = true} = {}) {
    const root = await temporaryDirectory('local-entry-ui');
    const home = path.join(root, 'home'), project = path.join(root, 'project');
    const file = path.join(root, 'terminal.json'), observation = file + '.frame', output = file + '.terminal';
    const git = await fs.realpath((await execute('/usr/bin/which', ['git'])).stdout.trim());
    await fs.mkdir(project, {mode: 0o700});
    const readGitFiles = () => Promise.all(['index', 'HEAD', 'config'].map(name => fs.readFile(path.join(project, '.git', name))));
    let gitBefore;
    if (observeGit) {
        const native = (...args) => execute(git, args, {cwd: project, timeout: 5000,
            env: {HOME: root, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null'}});
        await native('init', '--template=', '-b', 'feat/local-entry');
        await fs.writeFile(path.join(project, stagedPath), 'Original staged content\n');
        await native('add', '--', stagedPath);
        await fs.writeFile(path.join(project, newPath), 'Separate untracked content\n');
        gitBefore = await readGitFiles();
    }

    const c = await openController({installationHome: home});
    let passed = false, conversation;
    t.after(async () => {
        if (passed && process.env.GITJIG_RETAIN_UI_FIXTURE !== '1') await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained local entry terminal ' + root);
    });
    try {
        if (alreadyRegistered) await c.registerProject({id: 'P', sourceRoot: project});
        conversation = c.createConversation().conversationId;
        c.setConversationView({selectedId: conversation});
        c.setConversationLanguage({conversationId: conversation, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        c.setDraft({conversationId: conversation, expectedRevision: 0, text: draft});
    } finally { await c.close(); }

    async function run(columns, steps) {
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', './tests/ui/local-no-execution.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', cli],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '',
                GITJIG_RESULT_OBSERVATION: observation, GITJIG_LOCAL_GIT_BINARY: git},
            database: path.join(home, 'state/controller.sqlite'), output, observation, columns, rows: 28,
            timeoutSeconds: 9, noForceKill: true,
            steps: steps.map(({attached, wrappedText, ...step}) => ({...step, queries: [
                ...noActivity,
                {sql: 'SELECT id,project,generation FROM conversations', rows: [[conversation, attached ? 'P' : null, attached ? 1 : 0]]},
                {sql: 'SELECT id,root FROM projects', rows: attached || alreadyRegistered ? [['P', project]] : []},
            ], frame: {selected: conversation, draft, ...step.frame}})),
        }));
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 12500});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        const unspaced = text => text.replace(/\s+/gu, '');
        for (const [index, step] of steps.entries()) {
            if (!step.wrappedText) continue;
            const {frame} = JSON.parse(await fs.readFile(output + '.frame-' + index + '.json', 'utf8'));
            assert.ok(unspaced(frame.join('')).includes(unspaced(step.wrappedText)), 'The full next instruction remains visible through wrapping');
        }
        for (const setting of ['auth.json', 'models.json', 'startup.json'])
            assert.ok(!await fs.stat(path.join(home, 'config', setting)).catch(() => null), 'No unrelated setting is written: ' + setting);
        if (observeGit) {
            assert.deepEqual(await readGitFiles(), gitBefore);
            assert.equal(await fs.readFile(path.join(project, stagedPath), 'utf8'), 'Original staged content\n');
            assert.equal(await fs.readFile(path.join(project, newPath), 'utf8'), 'Separate untracked content\n');
        }
        const terminal = await fs.readFile(output, 'utf8'), tr = translator(locale);
        assert.ok(!terminal.includes(tr('ready.loginNext')));
        assert.ok(!terminal.includes(tr('model.title')));
        assert.ok(!terminal.includes('Choose a recovery entry'));
        passed = true;
    }
    return {run, git, project};
}

function frame(wait, send, editorFocused, attached, contains = wait ? [wait] : [], excludes = []) {
    return {wait, send, attached, frame: {editorFocused, contains, excludes}};
}

for (const [locale, columns, observeGit] of [['en', 40, true], ['ko', 80, true], ['ko', 40, false], ['en', 80, false]]) test(
    `local tools carry project and runtime prerequisites without detouring through model setup · ${locale} · ${columns}`, {timeout: 16000}, async t => {
        const tr = translator(locale), world = await localWorld(t, locale, observeGit);
        const discovery = tr('command.discovery.title').split(' · ')[0];
        const commandOverlay = tr('command.title', {key: 'Ctrl+G'}).slice(0, 17);
        const modelStatus = tr('model.unselected').split(' · ')[0];
        const composerReadiness = [tr('entrySetup.runtime')];
        const required = tr('local.projectRequired').slice(0, 20), select = tr('local.selectProject');
        const picker = tr('project.title', {project: tr('value.none')}).slice(0, 20);
        const menu = tr('local.menu', {project: 'P', root: world.project, source: world.project, sourceRoot: world.project}).split(' · ')[0];
        const check = tr('localCheck.entry.new'), runtimeRequired = tr('localCheck.runtimeRequired').slice(0, 20);
        const configure = tr('requestSetup.openRuntime'), runtime = tr('runtime.title').slice(0, 18);
        const oldSetup = locale === 'ko' ? '설정과 다음 단계 확인' : 'Inspect setup and next steps';
        const oldReading = ['Reading local project', tr('local.reading', {project: 'P'}).split(' · ')[0]];
        const staged = tr('localGit.staged', {change: tr('localGit.added')}) + ': "' + stagedPath + '"';
        const untracked = tr('localGit.untracked') + ': "' + newPath + '"';
        const next = tr('localGit.nextChanges');
        const oldGitCopy = locale === 'ko' ? ['Local Git changes', 'Staged added:', 'Untracked:', 'Next: review the actual diff'] : [];
        const modal = (wait, send, attached, contains = [wait], excludes = []) =>
            frame(wait, send, false, attached, contains, [modelStatus, ...excludes]);
        const open = [
            frame(draft, '\x07', true, false, [draft, modelStatus]),
            frame(commandOverlay, '/', false, false, [commandOverlay, modelStatus]),
            modal(discovery, '/local\r', false),
        ];
        const needProject = send => modal(required, send, false, [required, '→ ' + tr('local.back'), select.slice(0, 19)]);
        const tools = (send, more = []) => modal(menu, send, true, [menu, check, ...more], oldReading);
        const stages = [
            ...open,
            ...(!observeGit ? [needProject('\r'), ...open] : []),
            needProject(select + '\r'),
            modal(picker, 'P ·\r', false, [picker, 'P · ']),
            tools(tr('local.rules') + '\r', [tr('local.rules')]),
            modal(tr('localRules.scope').split(' · ')[0], '\x1b', true, [
                tr('localRules.setup').split(' · ')[0], tr('localRules.scope').split(' · ')[0],
                tr('localRules.unconfigured'), '/work', '/scratch',
            ]),
            ...(observeGit ? [
                tools(tr('local.git') + '\r', [tr('local.git')]),
                modal(tr('local.gitInput').slice(0, 18), '\x15' + world.git + '\r', true),
                {...modal(stagedPath, '\x1b', true, [tr('localGit.title'), staged, untracked, 'feat/local-entry', next.slice(0, 24)],
                    [...oldReading, ...oldGitCopy]), wrappedText: next},
            ] : []),
            tools(check + '\r'),
            modal(runtimeRequired, configure + '\r', true,
                [runtimeRequired, '→ ' + tr('local.back'), configure], [oldSetup, ...oldReading]),
            modal(runtime, '\x1b', true, [runtime], oldReading),
            tools('\x1b'),
            frame('', '\x07q', true, true, [draft, modelStatus, ...composerReadiness], [menu, runtime, ...oldReading]),
        ];
        await world.run(columns, stages);
    });

test('first-time project registration continues into the same local tools before returning to the draft', {timeout: 16000}, async t => {
    const tr = translator('ko'), world = await localWorld(t, 'ko', false, {alreadyRegistered: false});
    const discovery = tr('command.discovery.title').split(' · ')[0];
    const modelStatus = tr('model.unselected').split(' · ')[0];
    const required = tr('local.projectRequired').slice(0, 20), select = tr('local.selectProject');
    const picker = tr('project.title', {project: tr('value.none')}).slice(0, 20);
    const menu = tr('local.menu', {project: 'P', root: world.project}).split(' · ')[0];
    const modal = (wait, send, attached = false, contains = [wait]) =>
        frame(wait, send, false, attached, contains, [modelStatus]);
    await world.run(40, [
        frame(draft, '\x07/', true, false, [draft, modelStatus]),
        modal(discovery, '/local\r'),
        modal(required, select + '\r', false, [required, '→ ' + tr('local.back'), select]),
        modal(picker, tr('project.register') + '\r', false, [picker, tr('project.register')]),
        modal(tr('project.directory'), '\x15' + world.project + '\r'),
        modal(tr('project.id').split(' · ')[0], '\x15P\r'),
        modal(menu, '\x1b', true, [menu + ' · P', tr('localCheck.entry.new')]),
        frame('', '\x07q', true, true, [draft, modelStatus, ...[tr('entrySetup.runtime')]], [menu]),
    ]);
});
