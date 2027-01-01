import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { offlineSourceInstallation, inventory } from './offline-source-fixture.mjs';
import { conversationTerminalTimeout, sourceTimeoutMs } from './source-timeouts.mjs';
import { wireResponse } from '../pi/provider-wire-fixture.mjs';

// A public private-prefix installation and real SDK HTTP conversation. The
// compatible endpoint is a localhost fixture, not live-provider qualification.
test('installed conversation, managed setup and goal entry preserve state without a project runtime', { timeout: sourceTimeoutMs.conversationStart }, async t => {
    const f = await offlineSourceInstallation(t, 'conversation-start'), requests = [], goalRequests = [], sockets = new Set();
    const secret = 'DUMMY_INSTALLED_CONVERSATION_KEY';
    const server = http.createServer(async (req, res) => {
        try {
            assert.equal(req.url, '/v1/chat/completions');
            assert.equal(req.headers.authorization, 'Bearer ' + secret);
            const parts = [];
            for await (const part of req) parts.push(part);
            const body = JSON.parse(Buffer.concat(parts).toString());
            assert.equal(body.model, 'fixture');
            const toolNames = body.tools?.map(tool => tool.function.name) ?? [];
            if (toolNames.includes('goal_progress') || toolNames.includes('goal_review')) {
                goalRequests.push(body);
                assert.ok(goalRequests.length <= 8);
                const stage = (goalRequests.length - 1) % 4, locale = goalRequests.length <= 4 ? 'en' : 'ko';
                const context = JSON.stringify(body.messages), answer = 'INSTALLED-GOAL-ANSWER-' + locale;
                assert.ok(context.includes('Return the observed fixture marker · ' + locale));
                assert.ok(context.includes('The retained answer contains ' + answer));
                assert.ok(toolNames.includes(stage < 2 ? 'goal_progress' : 'goal_review'));
                if (stage >= 2) {
                    assert.deepEqual(toolNames.slice().sort(), ['goal_review', 'goal_status', 'read']);
                    assert.ok(context.includes(answer));
                }
                const response = wireResponse('openai-completions', body.model, stage === 0 ? {
                    tool: {
                        name: 'goal_progress', arguments: {
                            disposition: 'propose-completion', plan: 'Explain the observed fixture', nextAction: 'Independent completion review',
                            reason: 'The controlled fixture provides the requested observable answer', resultIds: [],
                        }
                    }
                } : stage === 2 ? {
                    tool: {
                        name: 'goal_review',
                        arguments: { verdict: 'pass', reason: 'The retained answer satisfies the original criterion', findings: [], resolvedFindingIds: [] }
                    }
                } : { text: stage === 1 ? answer : 'Independent fixture review settled' });
                res.writeHead(200, { 'content-type': 'text/event-stream' });
                res.end(await response.text());
                return;
            }
            requests.push(body);
            assert.ok(requests.length <= 4);
            const content = 'INSTALLED-REPLY-' + requests.length;
            const chunk = (delta, finish_reason = null) => ({
                id: 'installed-conversation',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'fixture',
                choices: [{ index: 0, delta, finish_reason }]
            });
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            res.write('data: ' + JSON.stringify(chunk({ role: 'assistant', content })) + '\n\n');
            res.write('data: ' + JSON.stringify(chunk({}, 'stop')) + '\n\n');
            res.end('data: [DONE]\n\n');
        } catch (error) { res.destroy(error); }
    });
    server.on('connection', socket => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise(resolve => server.close(resolve));
    });
    const endpoint = `http://127.0.0.1:${server.address().port}`;
    const guard = path.join(f.root, 'installed-conversation-guard.mjs');
    await fs.writeFile(guard, `import fs from 'node:fs';import {registerHooks} from 'node:module';
const payload=${JSON.stringify(pathToFileURL(f.payload + path.sep).href)},endpoint=${JSON.stringify(endpoint)};
let imported=0,fetches=0,denied=0,holdOutcome='not-entered';
registerHooks({resolve(specifier,context,next){const result=next(specifier,context);
 if(result.url?.startsWith('file:')&&(result.url.includes('/dist/')||result.url.includes('/node_modules/'))){
  if(!result.url.startsWith(payload)){denied++;throw Error('Foreign product/dependency import refused: '+result.url);}imported++;
 }return result;}});
const fetch=globalThis.fetch;
globalThis.fetch=async function(input,...args){const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url);
 if(url.origin!==endpoint||url.pathname!=='/v1/chat/completions'){denied++;throw Error('Unselected fixture endpoint refused');}
 fetches++;return fetch.call(this,input,...args);
};
const {Controller}=await import(payload+'dist/controller/controller.js');
const queue=Controller.prototype.queueConversationInputWithContext;
Controller.prototype.queueConversationInputWithContext=async function(...args){
 if(process.env.GITJIG_FIRST_SUBMISSION&&args[0].text===process.env.GITJIG_FIRST_SUBMISSION){
  fs.writeFileSync(process.env.GITJIG_CONVERSATION_HELD,'held');
  const deadline=Date.now()+5000;
  try{
   while(!fs.existsSync(process.env.GITJIG_CONVERSATION_RELEASE)){
    args[1].throwIfAborted();
    if(Date.now()>=deadline)throw Error('Controlled first-submission release timed out');
    await new Promise(resolve=>setTimeout(resolve,10));
   }
   holdOutcome='released';
  }catch(error){holdOutcome=args[1].aborted?'aborted':'deadline';throw error;}
 }
 return queue.apply(this,args);
};
process.on('exit',()=>{fs.writeFileSync(process.env.GITJIG_CONVERSATION_TRACE,JSON.stringify({imported,fetches,denied,holdOutcome}));if(denied)process.exitCode=1;});
`, { mode: 0o600 });
    const models = path.join(f.root, 'endpoint.json');
    await fs.writeFile(models, JSON.stringify({
        providers: {
            openai: {
                api: 'openai-completions',
                baseUrl: endpoint + '/v1',
                models: [{ id: 'fixture', name: 'Local conversation fixture', reasoning: false, input: ['text'], contextWindow: 32768, maxTokens: 2048 }]
            }
        }
    }), { mode: 0o600 });
    const { uiText } = await import(pathToFileURL(path.join(f.payload, 'dist/ui/i18n.js')).href);
    const rows = (database, sql, parameters = []) => {
        const db = new DatabaseSync(database, { readOnly: true });
        try { return db.prepare(sql).all(...parameters); } finally { db.close(); }
    };
    for (const [index, locale] of ['en', 'ko'].entries()) {
        const home = path.join(f.root, 'conversation-' + locale), database = path.join(home, 'state/controller.sqlite');
        const text = (key, args) => uiText(locale, key, args),
            first = 'Please explain the next step · ' + locale,
            second = 'Continue this conversation · ' + locale,
            draft = 'Unsent follow-up · 아직 보내지 않음';
        const held = path.join(f.root, locale + '-held'), release = path.join(f.root, locale + '-release');
        await f.run(process.execPath, [f.command, 'models', 'configure', '--home', home, '--file', models], locale + '-endpoint');
        const run = async (label, steps, conversationId) => {
            const { sessionSeconds, shutdownSeconds, driverMs } = conversationTerminalTimeout;
            const lang = locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8';
            const submitting = label === locale + '-first-conversation' || label === locale + '-aborted-submission';
            const file = path.join(f.root, label + '.json'), trace = file + '.trace';
            await fs.writeFile(file, JSON.stringify({
                command: [
                    process.execPath, '--import', guard, '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'),
                    f.command, ...(conversationId ? ['conversation', 'ui', '--conversation', conversationId] : []),
                ],
                cwd: f.cwd,
                env: {
                    ...f.env, GITJIG_HOME: home, LANG: lang, LC_ALL: lang,
                    GITJIG_RESULT_OBSERVATION: file + '.frame', GITJIG_CONVERSATION_TRACE: trace,
                    GITJIG_FIRST_SUBMISSION: submitting ? first : '',
                    GITJIG_CONVERSATION_HELD: held, GITJIG_CONVERSATION_RELEASE: release,
                },
                columns: 80, rows: 30,
                steps: steps.map(step => ({ ...step, frame: { contains: step.wait ? [step.wait] : [], ...step.frame } })),
                timeoutSeconds: sessionSeconds, noForceKill: true, gracefulShutdownSeconds: shutdownSeconds,
                database, observation: file + '.frame', output: file + '.terminal', secret, authFile: path.join(home, 'config/auth.json')
            }), { mode: 0o600 });
            const result = JSON.parse(await f.run('/usr/bin/python3', [path.resolve('tests/cli/fork-ui-pty.py'), file], label, { timeout: driverMs }));
            assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
            const observed = JSON.parse(await fs.readFile(trace, 'utf8'));
            assert.equal(observed.denied, 0);
            assert.ok(observed.imported > 10);
            assert.equal((await fs.readFile(file + '.terminal', 'utf8')).includes(secret), false, 'Account input must stay hidden');
            return observed;
        };
        const empty = ['works', 'runs', 'conversation_inputs'].map(table => ({ sql: 'SELECT COUNT(*) FROM ' + table, rows: [[0]] }));
        const settled = n => [
            { sql: 'SELECT COUNT(*) FROM runs WHERE phase=?', params: ['SETTLED'], rows: [[n]] },
            { sql: "SELECT COUNT(*) FROM conversation_inputs WHERE state='CONSUMED'", rows: [[n]] }
        ];
        const observed = await run(locale + '-first-conversation', [
            { wait: 'Ctrl+G', send: first + '\r' },
            { wait: text('ready.loginNext'), queries: empty, send: '\r' },
            { wait: text('bridge.accountChoice'), queries: empty, send: text('bridge.directAccount') + '\r' },
            { wait: text('account.title', { operation: text('account.login') }).split(' · ')[0], queries: empty, send: 'openai\r' },
            { wait: text('account.method', { provider: 'openai' }), queries: empty, send: 'OpenAI API key\r' },
            { wait: text('account.secret'), queries: empty, send: secret + '\r' },
            { wait: text('ready.modelNext'), assertStored: true, queries: empty, send: '\r' },
            {
                wait: text('model.title'),
                frame: {
                    contains: [text('model.route.current', { model: text('value.unselected') }), text('model.allProviders')],
                    excludes: ['anthropic/', 'google/', text('model.unselected')]
                },
                queries: empty,
                send: 'openai/fixture\r'
            },
            { wait: text('requestSetup.kept', { submit: 'Enter' }), assertDraft: first, queries: empty, send: '\r' },
            { wait: '', frame: { editorFocused: true, draft: first }, waitFiles: [{ path: held, value: 'held' }], queries: empty, send: '\x1bOQ' },
            { wait: text('navigation.title'), frame: { editorFocused: false, draft: first }, queries: empty, releaseFile: release, send: '' },
            {
                wait: '',
                frame: { editorFocused: false, draft: '', excludes: [text('requestSetup.kept', { submit: 'Enter' })] },
                queries: settled(1),
                send: '\x1b'
            },
            {
                wait: 'INSTALLED-REPLY-' + (index * 2 + 1),
                frame: { editorFocused: true, draft: '', excludes: [text('requestSetup.kept', { submit: 'Enter' })] },
                waitIdle: true,
                queries: settled(1),
                send: '\x07/'
            },
            {
                wait: text('command.discovery.title').split(' · ')[0],
                frame: { editorFocused: false, draft: '' },
                queries: settled(1),
                send: '/accounts\r'
            },
            {
                wait: text('account.storedCredential', { state: text('account.credential.api_key') }),
                frame: {
                    editorFocused: false,
                    draft: '',
                    contains: [text('account.statusTitle'), 'openai'],
                    excludes: ['stored api_key', 'Pi accounts']
                },
                queries: settled(1),
                assertStored: true,
                send: '\r'
            },
            { wait: '', frame: { editorFocused: true, draft: '' }, queries: settled(1), send: second + '\r' },
            {
                wait: 'INSTALLED-REPLY-' + (index * 2 + 2),
                frame: { excludes: [text('requestSetup.kept', { submit: 'Enter' })] },
                waitIdle: true,
                queries: settled(2),
                send: draft
            },
            { wait: draft, frame: { editorFocused: true, draft }, queries: settled(2), send: '\x07q' },
        ]);
        assert.equal(observed.fetches, 2);
        assert.equal(observed.holdOutcome, 'released');
        const conversations = rows(database, 'SELECT id,project FROM conversations');
        assert.equal(conversations.length, 1);
        assert.equal(conversations[0].project, null);
        assert.equal(rows(database, 'SELECT COUNT(*) AS n FROM projects')[0].n, 0);
        const cid = conversations[0].id;
        const before = rows(database, 'SELECT * FROM conversation_inputs ORDER BY rowid');
        assert.deepEqual(before.map(row => row.text), [first, second]);
        const cold = await run(locale + '-reopened', [
            {
                wait: '',
                frame: { selected: cid, editorFocused: true, draft, contains: [text('pane.input') + ' · ' + first, 'INSTALLED-REPLY-' + (index * 2 + 2)] },
                queries: settled(2),
                send: '\x07q'
            },
        ]);
        assert.equal(cold.fetches, 0);
        assert.deepEqual(rows(database, 'SELECT * FROM conversation_inputs ORDER BY rowid'), before);
        if (locale === 'en') {
            await fs.rm(held);
            await fs.rm(release);
            const abort = await run(locale + '-aborted-submission', [
                { wait: '', frame: { selected: cid, editorFocused: true, draft }, queries: settled(2), send: '\x15' + first + '\r' },
                {
                    wait: '', frame: { selected: cid, editorFocused: true, draft: first }, waitFiles: [{ path: held, value: 'held' }],
                    queries: [...settled(2), { sql: 'SELECT COUNT(*) FROM runs', rows: [[2]] }], terminate: true, send: ''
                },
            ]);
            assert.equal(abort.fetches, 0);
            assert.equal(abort.holdOutcome, 'aborted');
            assert.equal(rows(database, 'SELECT COUNT(*) AS n FROM runs')[0].n, 2);
            assert.deepEqual(rows(database, 'SELECT * FROM conversation_inputs ORDER BY rowid'), before);
            assert.equal(rows(database, 'SELECT draft FROM conversation_views WHERE conversation=?', [cid])[0].draft, first);
        }
        assert.deepEqual(rows(database, "SELECT consumed,reserved FROM budgets WHERE kind='execution'").map(row => [row.consumed, row.reserved]), [[2, 0]]);
        const startup = await f.run(process.execPath, [f.command, 'setup', 'inspect', '--home', home], locale + '-setup');
        assert.equal(JSON.parse(startup).saved?.runtime, undefined);

        const project = path.join(f.root, locale + '-project');
        await fs.mkdir(project);
        await fs.writeFile(path.join(project, 'README.md'), 'Local managed-start review fixture');
        const git = await fs.realpath((await f.run('/usr/bin/which', ['git'], locale + '-git-route')).trim());
        const gitEnv = { ...f.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
        await f.run(git, ['init', '--template=', '-b', 'feat/installed-local'], locale + '-git-init', { workdir: project, environment: gitEnv });
        await f.run(git, ['add', '--', 'README.md'], locale + '-git-stage', { workdir: project, environment: gitEnv });
        await fs.writeFile(path.join(project, 'untracked.txt'), 'Separate untracked content');
        const projectBefore = await inventory(project);
        await f.run(process.execPath, [f.command, 'project', 'register', '--home', home, '--id', 'P', '--root', project], locale + '-project-register');
        const localTarget = JSON.parse(await f.run(process.execPath, [f.command, 'conversation', 'create', '--home', home], locale + '-local-conversation')).conversationId;
        const localDraft = 'Keep this local draft · 로컬 초안';
        const unchanged = ['works', 'runs', 'budgets', 'conversation_inputs'].map(table => ({
            sql: 'SELECT * FROM ' + table + ' ORDER BY rowid', rows: rows(database, 'SELECT * FROM ' + table + ' ORDER BY rowid').map(Object.values),
        }));
        const localScope = attached => [
            ...unchanged,
            {
                sql: 'SELECT project,generation FROM conversations WHERE id=?',
                params: [localTarget],
                rows: [[attached ? 'P' : null, attached ? 1 : 0]]
            }
        ];
        const localMenu = text('local.menu', { project: 'P', root: project }).split(' · ')[0];
        const local = await run(locale + '-local-project-setup', [
            { wait: 'Ctrl+G', frame: { selected: localTarget, editorFocused: true, draft: '' }, queries: localScope(false), send: localDraft },
            {
                wait: localDraft,
                frame: { selected: localTarget, editorFocused: true, draft: localDraft },
                queries: localScope(false),
                send: '\x07/'
            },
            {
                wait: text('command.discovery.title').split(' · ')[0],
                frame: { selected: localTarget, editorFocused: false, draft: localDraft },
                queries: localScope(false),
                send: '/local\r'
            },
            {
                wait: text('local.projectRequired'),
                frame: { selected: localTarget, editorFocused: false, draft: localDraft, contains: ['→ ' + text('local.back')] },
                queries: localScope(false),
                send: text('local.selectProject') + '\r'
            },
            {
                wait: text('project.title', { project: text('value.none') }),
                frame: { selected: localTarget, editorFocused: false, draft: localDraft },
                queries: localScope(false),
                send: 'P ·\r'
            },
            {
                wait: localMenu,
                frame: { selected: localTarget, editorFocused: false, draft: localDraft, contains: [text('localCheck.entry.new')] },
                queries: localScope(true),
                send: text('local.git') + '\r'
            },
            {
                wait: text('local.gitInput'),
                frame: { selected: localTarget, editorFocused: false, draft: localDraft },
                queries: localScope(true),
                send: '\x15' + git + '\r'
            },
            {
                wait: text('localGit.title'),
                frame: {
                    selected: localTarget,
                    editorFocused: false,
                    draft: localDraft,
                    contains: [
                        text('localGit.staged', { change: text('localGit.added') }), 'README.md',
                        text('localGit.untracked'), 'untracked.txt', 'feat/installed-local'
                    ],
                    excludes: [text('local.reading', { project: 'P' }), text('model.unselected')]
                },
                queries: localScope(true),
                send: '\x1b'
            },
            {
                wait: localMenu,
                frame: { selected: localTarget, editorFocused: false, draft: localDraft, excludes: [text('local.reading', { project: 'P' })] },
                queries: localScope(true),
                send: text('localCheck.entry.new') + '\r'
            },
            {
                wait: text('localCheck.runtimeRequired'),
                frame: {
                    selected: localTarget,
                    editorFocused: false,
                    draft: localDraft,
                    contains: ['→ ' + text('local.back'), text('requestSetup.openRuntime')],
                    excludes: [text('ready.loginNext')]
                },
                queries: localScope(true),
                send: text('requestSetup.openRuntime') + '\r'
            },
            {
                wait: text('runtime.title'),
                frame: { selected: localTarget, editorFocused: false, draft: localDraft, excludes: [text('model.unselected')] },
                queries: localScope(true),
                send: '\x1b'
            },
            {
                wait: localMenu,
                frame: { selected: localTarget, editorFocused: false, draft: localDraft },
                queries: localScope(true),
                send: '\x1b'
            },
            {
                wait: localDraft,
                frame: {
                    selected: localTarget,
                    editorFocused: true,
                    draft: localDraft,
                    contains: [text('model.unselected')],
                    excludes: [localMenu]
                },
                queries: localScope(true),
                send: '\x07q'
            },
        ], localTarget);
        assert.equal(local.fetches, 0);
        assert.equal(local.holdOutcome, 'not-entered');
        assert.deepEqual(await inventory(project), projectBefore, 'Installed local inspection leaves all project and Git files unchanged');
        const fresh = JSON.parse(await f.run(process.execPath, [f.command, 'conversation', 'create', '--home', home], locale + '-managed-conversation'));
        const managed = '/change start Improve this project · 원래 요청', target = fresh.conversationId;
        const retained = ['works', 'runs', 'budgets', 'conversation_inputs'].map(table => ({
            sql: 'SELECT * FROM ' + table + ' ORDER BY rowid', rows: rows(database, 'SELECT * FROM ' + table + ' ORDER BY rowid').map(Object.values),
        }));
        const scoped = [...retained, { sql: 'SELECT project FROM conversations WHERE id=?', params: [target], rows: [['P']] }];
        const kept = text('change.startSetupKept');
        const review = await run(locale + '-managed-project-setup', [
            { wait: 'Ctrl+G', frame: { selected: target, editorFocused: true, draft: '' }, queries: retained, send: managed + '\r' },
            {
                wait: text('change.startProjectRequired'),
                frame: { selected: target, editorFocused: false, draft: managed, contains: [text('change.startProjectSelect')] },
                queries: retained,
                send: '\r'
            },
            { wait: '', frame: { selected: target, editorFocused: true, draft: managed }, queries: retained, send: '\r' },
            {
                wait: text('change.startProjectRequired'),
                frame: { selected: target, editorFocused: false, draft: managed },
                queries: retained,
                send: text('change.startProjectSelect') + '\r'
            },
            {
                wait: text('project.title', { project: text('value.none') }),
                frame: { selected: target, editorFocused: false, draft: managed, contains: ['P · '] },
                queries: retained,
                send: '\r'
            },
            { wait: kept, frame: { selected: target, editorFocused: true, draft: managed, excludes: ['/error'] }, queries: scoped, send: '\r' },
            {
                wait: text('change.startModelRequired'),
                frame: { selected: target, editorFocused: false, draft: managed },
                queries: scoped,
                send: text('model.title') + '\r'
            },
            {
                wait: text('model.title'),
                frame: { selected: target, editorFocused: false, draft: managed, contains: [text('model.allProviders')] },
                queries: scoped,
                send: 'openai/fixture\r'
            },
            { wait: kept, frame: { selected: target, editorFocused: true, draft: managed, excludes: ['/error'] }, queries: scoped, send: '\r' },
            {
                wait: text('change.runtimeRequired'),
                frame: { selected: target, editorFocused: false, draft: managed, contains: [text('requestSetup.openRuntime')] },
                queries: scoped,
                send: '\r'
            },
            { wait: '', frame: { selected: target, editorFocused: true, draft: managed }, queries: scoped, send: '\x07q' },
        ], target);
        assert.equal(review.fetches, 0);
        assert.equal(review.holdOutcome, 'not-entered');
        assert.deepEqual(rows(database, 'SELECT * FROM conversation_inputs ORDER BY rowid'), before);

        const objective = 'Keep  improving this project', suffix = ' · 검증된 흐름', criterion = 'Users can finish the original task';
        const noGoal = { sql: 'SELECT COUNT(*) FROM goals', rows: [[0]] };
        const form = { selected: target, editorFocused: false, draft: managed };
        const goal = await run(locale + '-goal-correction', [
            { wait: 'Ctrl+G', frame: { selected: target, editorFocused: true, draft: managed }, queries: [...retained, noGoal], send: '\x07/' },
            { wait: text('command.discovery.title').split(' · ')[0], frame: form, queries: [...retained, noGoal], send: '/goal\r' },
            { wait: text('goal.empty'), frame: form, queries: [...retained, noGoal], send: text('goal.createEntry') + '\r' },
            { wait: text('goal.objectiveInput'), frame: form, queries: [...retained, noGoal], send: objective },
            {
                wait: objective,
                frame: { ...form, contains: [objective] },
                queries: [...retained, noGoal],
                send: '\x1b[200~bad\nPASTE_MUST_NOT_BE_ADOPTED\x1b[201~\r'
            },
            {
                wait: text('goal.textSingleLine'),
                frame: { ...form, contains: [objective, text('goal.textSingleLine')], excludes: ['PASTE_MUST_NOT_BE_ADOPTED'] },
                queries: [...retained, noGoal],
                send: '\x1b[200~' + suffix + '\x1b[201~\r'
            },
            { wait: text('goal.criterionInput', { index: 1 }), frame: form, queries: [...retained, noGoal], send: '\r' },
            {
                wait: text('goal.textRequired'),
                frame: { ...form, contains: [text('goal.criterionInput', { index: 1 }), text('goal.textRequired')] },
                queries: [...retained, noGoal],
                send: criterion + '\r'
            },
            { wait: text('goal.saveDefault', { limit: 256 }), frame: form, queries: [...retained, noGoal], send: '\r' },
            {
                wait: text('goal.endpoint.choose'), frame: { ...form, contains: ['→ ' + text('goal.endpoint.reviewed').split(' — ')[0]] },
                queries: [...retained, noGoal], send: '\r'
            },
            {
                wait: text('goal.saved'), frame: { selected: target, editorFocused: true, draft: managed }, queries: [...retained,
                {
                    sql: "SELECT conversation,state,json_extract(data,'$.objective'),json_extract(data,'$.criteria'),json_extract(data,'$.turnLimit'),json_extract(data,'$.startedAttempts'),json_extract(data,'$.endpoint') FROM goals",
                    rows: [[target, 'READY', objective + suffix, JSON.stringify([criterion]), 256, 0, 'review-ready-change']]
                },
                { sql: 'SELECT COUNT(*) FROM goal_attempts', rows: [[0]] },
                ], send: '\x07q'
            },
        ], target);
        assert.equal(goal.fetches, 0);
        assert.equal(goal.holdOutcome, 'not-entered');
        assert.deepEqual(rows(database, 'SELECT * FROM conversation_inputs ORDER BY rowid'), before);

        const command = '/goal create', goalState = ['goals', 'goal_events', 'goal_attempts', 'sources', 'conversation_directions'].map(table => ({
            sql: 'SELECT * FROM ' + table + ' ORDER BY rowid', rows: rows(database, 'SELECT * FROM ' + table + ' ORDER BY rowid').map(Object.values),
        }));
        const preserved = [...scoped, ...goalState], overview = text('goal.overviewTitle', { state: text('goal.state.READY') });
        const blocked = await run(locale + '-goal-existing-prerequisite', [
            {
                wait: 'Ctrl+G',
                frame: { selected: target, editorFocused: true, draft: managed },
                queries: preserved,
                send: '\x15' + command + '\x1b[27u\r'
            },
            {
                wait: text('goal.createBlockedGoal'), frame: {
                    selected: target, editorFocused: false, draft: command,
                    contains: ['→ ' + text('goal.back'), text('goal.openExisting')], excludes: [text('goal.objectiveInput')]
                },
                queries: preserved, send: text('goal.openExisting') + '\r'
            },
            {
                wait: overview, frame: {
                    selected: target, editorFocused: false, draft: command,
                    contains: [(objective + suffix).replace(/\s+/gu, ' '), '→ ' + text('goal.close')], excludes: [text('goal.objectiveInput')]
                }, queries: preserved, send: '\x1b'
            },
            { wait: '', frame: { selected: target, editorFocused: true, draft: command }, queries: preserved, send: '\x07q' },
        ], target);
        assert.equal(blocked.fetches, 0);
        assert.equal(blocked.holdOutcome, 'not-entered');
        assert.deepEqual(rows(database, 'SELECT * FROM conversation_inputs ORDER BY rowid'), before);

        const owner = JSON.parse(await f.run(process.execPath, [f.command, 'conversation', 'create', '--home', home], locale + '-goal-owner')).conversationId;
        const intent = 'Return the observed fixture marker · ' + locale,
            completionCriterion = 'The retained answer contains INSTALLED-GOAL-ANSWER-' + locale;
        const created = JSON.parse(await f.run(process.execPath, [f.command, 'goal', 'create', '--endpoint', 'response', '--home', home, '--conversation', owner,
            '--objective', intent, '--criteria', JSON.stringify([completionCriterion])], locale + '-goal-definition'));
        const readyGoal = {
            sql: 'SELECT state,json_extract(data,\'$.startedAttempts\') FROM goals WHERE id=?',
            params: [created.goalId],
            rows: [['READY', 0]]
        };
        const beforeStart = [readyGoal, ...['goals', 'goal_attempts', 'goal_events', 'runs', 'works', 'sources', 'conversation_inputs', 'budgets'].map(table => ({
            sql: 'SELECT * FROM ' + table + ' ORDER BY rowid', rows: rows(database, 'SELECT * FROM ' + table + ' ORDER BY rowid').map(Object.values),
        }))];
        const complete = [{
            sql: 'SELECT state,json_extract(data,\'$.startedAttempts\') FROM goals WHERE id=?',
            params: [created.goalId],
            rows: [['COMPLETED', 2]]
        },
        {
            sql: 'SELECT kind,state FROM goal_attempts WHERE goal=? ORDER BY rowid',
            params: [created.goalId],
            rows: [['author', 'SETTLED'], ['reviewer', 'SETTLED']]
        }];
        const start = '/goal start',
            answer = 'INSTALLED-GOAL-ANSWER-' + locale,
            completion = text('goal.overviewTitle', { state: text('goal.state.COMPLETED') });
        const completed = await run(locale + '-goal-setup-to-completion', [
            { wait: 'Ctrl+G', frame: { selected: owner, editorFocused: true, draft: '' }, queries: beforeStart, send: start + '\x1b[27u\r' },
            {
                wait: text('ready.modelNext'),
                frame: { selected: owner, editorFocused: false, draft: start },
                queries: beforeStart,
                send: '\r'
            },
            {
                wait: text('model.title'),
                frame: { selected: owner, editorFocused: false, draft: start },
                queries: beforeStart,
                send: 'openai/fixture\r'
            },
            {
                wait: text('ready.goalNext'), frame: {
                    selected: owner, editorFocused: false, draft: start,
                    contains: [text('model.selected')], excludes: [text('input.recoveryModelSelected')]
                }, queries: beforeStart, send: '\r'
            },
            {
                wait: text('goal.setupKept').slice(0, 24),
                frame: { selected: owner, editorFocused: true, draft: start },
                queries: beforeStart,
                send: '\r'
            },
            {
                wait: answer, frame: {
                    selected: owner, editorFocused: true, draft: '', contains: [text('task.goal.COMPLETED').split(' · ')[0], text('tool.goalReportRecorded')],
                    excludes: ['"completed":false', 'Next: Goal completed', '다음: Goal completed', text('goal.setupKept'),
                        'Goal started · continue navigating', '목표 시작됨 · 현재 실행을 멈추려면']
                }, waitIdle: true, queries: complete, send: '\x07/'
            },
            {
                wait: text('command.discovery.title').split(' · ')[0],
                frame: { selected: owner, editorFocused: false, draft: '' },
                queries: complete,
                send: '/goal\r'
            },
            {
                wait: completion,
                frame: { selected: owner, editorFocused: false, draft: '', contains: [intent] },
                queries: complete,
                send: text('goal.details') + '\r'
            },
            {
                wait: text('goal.details'),
                frame: { selected: owner, editorFocused: false, draft: '', contains: [completionCriterion.slice(0, 32)] },
                queries: complete,
                send: '\x1b'
            },
            { wait: completion, frame: { selected: owner, editorFocused: false, draft: '' }, queries: complete, send: '\x1b' },
            { wait: '', frame: { selected: owner, editorFocused: true, draft: '' }, queries: complete, send: '\x07q' },
        ], owner);
        assert.equal(completed.fetches, 4);
        assert.equal(completed.holdOutcome, 'not-entered');
        const attempts = rows(database, 'SELECT conversation,run FROM goal_attempts WHERE goal=? ORDER BY rowid', [created.goalId]);
        assert.equal(attempts.length, 2);
        assert.notEqual(attempts[1].conversation, owner);
        assert.equal(rows(database, "SELECT json_extract(data,'$.acceptedReview.runId') AS run FROM goals WHERE id=?", [created.goalId])[0].run, attempts[1].run);

        // Seed one retained original through the installed public controller.
        // The installed terminal alone owns inspection and conversation navigation.
        const blockerName = 'Retained account setup blocker · ' + locale, blockerDraft = 'Separate original draft · ' + locale;
        const seed = path.join(f.root, locale + '-account-hold-seed.mjs'), seedTrace = seed + '.trace';
        await fs.writeFile(seed, `import {openController} from ${JSON.stringify(pathToFileURL(path.join(f.payload, 'dist/controller/index.js')).href)};
const c=await openController({installationHome:${JSON.stringify(home)}});
try {const {conversationId}=c.createConversation();
c.setConversationName({conversationId,expectedGeneration:0,name:${JSON.stringify(blockerName)}});
c.setDraft({conversationId,expectedRevision:0,text:${JSON.stringify(blockerDraft)}});
await c.queueConversationInput({conversationId,expectedGeneration:0,text:'Retain this original account setup request',mode:'idle'});
console.log(JSON.stringify({conversationId}));} finally {await c.close();}
`, { mode: 0o600 });
        const blocker = JSON.parse(await f.run(process.execPath, ['--import', guard, seed], locale + '-account-hold-seed', {
            environment: { ...f.env, GITJIG_CONVERSATION_TRACE: seedTrace },
        })).conversationId;
        const seedObserved = JSON.parse(await fs.readFile(seedTrace, 'utf8'));
        assert.equal(seedObserved.denied, 0);
        assert.equal(seedObserved.fetches, 0);
        const heldLedger = [
            'goals', 'goal_attempts', 'goal_events', 'runs', 'works', 'sources', 'conversation_inputs',
            'budgets', 'conversation_directions'
        ].map(table => ({
            sql: 'SELECT * FROM ' + table + ' ORDER BY rowid', rows: rows(database, 'SELECT * FROM ' + table + ' ORDER BY rowid').map(Object.values),
        }));
        const logout = '/logout openai', hold = text('delegated.accountSetupHeld'), open = text('delegated.openAccountBlocker');
        const accountHold = await run(locale + '-account-hold-navigation', [
            {
                wait: 'Ctrl+G',
                frame: { selected: owner, editorFocused: true, draft: '' },
                queries: heldLedger,
                assertStored: true,
                send: logout + '\x1b[27u\r'
            },
            {
                wait: hold, frame: { selected: owner, editorFocused: false, draft: logout, contains: [blockerName, '→ ' + text('input.recoveryBack'), open] },
                queries: heldLedger, assertStored: true, send: '\r'
            },
            {
                wait: logout,
                frame: { selected: owner, editorFocused: true, draft: logout, excludes: [hold] },
                queries: heldLedger,
                assertStored: true,
                send: '\r'
            },
            {
                wait: hold,
                frame: { selected: owner, editorFocused: false, draft: logout, contains: [blockerName] },
                queries: heldLedger,
                assertStored: true,
                send: open + '\r'
            },
            {
                wait: blockerDraft,
                frame: { selected: blocker, editorFocused: true, draft: blockerDraft, contains: [blockerName], excludes: [hold] },
                queries: heldLedger,
                assertStored: true,
                send: '\x1bOQ'
            },
            {
                wait: text('navigation.title'),
                frame: { selected: blocker, editorFocused: false, draft: blockerDraft },
                queries: heldLedger,
                assertStored: true,
                send: owner + '\r'
            },
            {
                wait: logout,
                frame: { selected: owner, editorFocused: true, draft: logout, excludes: [hold, text('navigation.title')] },
                queries: heldLedger,
                assertStored: true,
                send: '\x07q'
            },
        ], owner);
        assert.equal(accountHold.fetches, 0);
        assert.equal(accountHold.holdOutcome, 'not-entered');
    }
    assert.equal(requests.length, 4);
    assert.equal(goalRequests.length, 8);
    for (const [index, locale] of ['en', 'ko'].entries()) {
        const contains = (request, role, text) => request.messages.some(message => message.role === role && JSON.stringify(message.content).includes(text));
        assert.ok(contains(requests[index * 2], 'user', 'Please explain the next step · ' + locale));
        assert.ok(contains(requests[index * 2 + 1], 'user', 'Continue this conversation · ' + locale));
        assert.ok(contains(requests[index * 2 + 1], 'user', 'Please explain the next step · ' + locale));
        assert.ok(contains(requests[index * 2 + 1], 'assistant', 'INSTALLED-REPLY-' + (index * 2 + 1)));
    }
    assert.deepEqual(await inventory(f.payload), f.payloadBefore);
    await f.assertCurrent();
    assert.equal(f.groups.size, 0);
    f.pass();
});
