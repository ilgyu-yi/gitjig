import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {ApplicationKeybindings} from '../../dist/app/keybindings.js';
import {ApplicationModels} from '../../dist/app/models.js';
import {uiText} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {prepareNativeSeed} from '../../dist/controller/native-seed.js';
import {nativeCheckpoint} from '../../dist/controller/history.js';

const execute = promisify(execFile);
const cli = path.resolve(process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js');
const moduleGuard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
const paste = text => '\x1b[200~' + text + '\x1b[201~';
const draft = '  Keep my exact draft · 초안  ';
const noAdmission = ['works', 'runs', 'conversation_inputs', 'budgets'].map(table => ({sql: 'SELECT COUNT(*) AS n FROM ' + table, rows: [[0]]}));

async function world(t, locale, columns, seed) {
    const root = await temporaryDirectory('composer-entry'), home = path.join(root, 'home');
    const database = path.join(home, 'state/controller.sqlite');
    let launch = 0;
    let passed = false;
    t.after(async () => {
        if (passed && process.env.GITJIG_RETAIN_UI_FIXTURE !== '1') await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained composer entry ' + root);
    });
    const controller = await openController({installationHome: home});
    let data;
    try { data = await seed(controller, root); }
    finally { await controller.close(); }
    const read = fn => {
        const db = new DatabaseSync(database, {readOnly: true});
        try { return fn(db); }
        finally { db.close(); }
    };
    const run = async (steps, {guard = path.resolve('tests/ui/readiness-no-execution.mjs'), rows = 30} = {}) => {
        const file = path.join(root, 'case-' + launch++ + '.json');
        const observation = file + '.frame', output = file + '.terminal';
        const language = locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8';
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', guard, '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'), cli],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', TERM: 'xterm-256color',
                LANG: language, LC_ALL: language, NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
            cwd: process.cwd(), rows, columns, steps, database, observation, output, timeoutSeconds: 9, noForceKill: true, gracefulShutdownSeconds: 3,
        }), {mode: 0o600});
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 14000, maxBuffer: 2**20});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        return Promise.all(steps.map((step, index) => fs.readFile(output + '.frame-' + index + '.json', 'utf8').then(JSON.parse)));
    };
    return {...data, root, home, read, run, pass() { passed = true; }};
}

async function modelFixture(controller, {provider = 'fixture', account = true, endpoint = 'http://127.0.0.1:9/v1'} = {}) {
    await ApplicationAccounts.open(controller).configure({providers: {
        [provider]: {api: 'openai-completions', ...(account ? {apiKey: 'UNUSED_FIXTURE_KEY'} : {}), baseUrl: endpoint, models: [{id: 'owner-model'}]},
    }});
    const models = new ApplicationModels(controller);
    return {models, choice: await models.choice(provider, 'owner-model')};
}

function screen(selected, draft, editorFocused, {contains = [], excludes = [], autocomplete, queries = noAdmission} = {}, send = '') {
    return {wait: '', frame: {selected, draft, editorFocused, contains, excludes, ...(autocomplete === undefined ? {} : {autocomplete})}, queries, send};
}

async function localResponses(t, replies) {
    const requests = [], errors = [], sockets = new Set();
    const server = http.createServer(async (req, res) => {
        try {
            assert.equal(req.method, 'POST');
            assert.equal(req.url, '/v1/chat/completions');
            const parts = [];
            for await (const part of req) parts.push(part);
            const reply = replies[requests.length];
            assert.ok(reply, 'Unexpected additional provider request');
            requests.push(JSON.parse(Buffer.concat(parts).toString()));
            res.writeHead(200, {'content-type': 'text/event-stream'});
            const chunk = (delta, finish_reason = null) => ({
                id: 'composer', object: 'chat.completion.chunk', created: 1, model: 'owner-model', choices: [{index: 0, delta, finish_reason}],
            });
            res.end('data: ' + JSON.stringify(chunk({role: 'assistant', content: reply})) + '\n\n' +
                'data: ' + JSON.stringify(chunk({}, 'stop')) + '\n\ndata: [DONE]\n\n');
        } catch (error) {
            errors.push(error);
            res.destroy(error);
        }
    });
    server.on('connection', socket => {sockets.add(socket); socket.on('close', () => sockets.delete(socket));});
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise(resolve => server.close(resolve));
    });
    return {requests, errors, endpoint: 'http://127.0.0.1:' + server.address().port + '/v1'};
}

async function localRequestGuard(root, endpoint) {
    const guard = path.join(root, 'owned-endpoint.mjs');
    await fs.writeFile(guard, `import cp from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import {syncBuiltinESMExports} from 'node:module';
let denied = 0;
const deny = () => {denied++; throw Error('Only the fixture model endpoint may be used');};
for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[key] = deny;
http.request = http.get = https.request = https.get = deny;
const fetch = globalThis.fetch;
globalThis.fetch = (input, ...args) => {
    if (new URL(typeof input === 'string' || input instanceof URL ? input : input.url).href !== ${JSON.stringify(endpoint + '/chat/completions')}) return deny();
    return fetch(input, ...args);
};
syncBuiltinESMExports();
process.on('exit', () => {if (denied) process.exitCode = 1;});
`, {mode: 0o600});
    return guard;
}

for (const {profile, locale, columns} of [
    {profile: 'unbound', locale: 'ko', columns: 40},
    {profile: 'project', locale: 'en', columns: 40},
    {profile: 'account', locale: 'en', columns: 80},
    {profile: 'runtime', locale: 'ko', columns: 80},
]) {
    test(`composer keeps its original setup and unsent request · ${profile} · ${locale} · ${columns}`, {timeout: 16000}, async t => {
        const project = profile === 'project' || profile === 'runtime';
        const bound = profile === 'account' || profile === 'runtime';
        const provider = profile === 'account' ? 'local fixture' : 'fixture';
        const f = await world(t, locale, columns, async (c, root) => {
            if (project) {
                const sourceRoot = path.join(root, 'project');
                await fs.mkdir(sourceRoot);
                await c.registerProject({id: 'P', sourceRoot});
            }
            const options = project ? {projectId: 'P'} : {};
            let view;
            if (bound) {
                const {models, choice} = await modelFixture(c, {provider, account: profile === 'runtime'});
                view = await models.newConversation({...options, choice});
            } else view = c.createConversation(options);
            c.setConversationView({selectedId: view.conversationId});
            return {cid: view.conversationId};
        });
        const text = (key, values) => uiText(locale, key, values);
        const model = bound ? text('model.footer', {model: 'owner-model', provider}) : text('model.unselected').split(' · ')[0];
        const causes = project ? [text('entrySetup.runtime')] : bound ? [text('entrySetup.account', {provider: JSON.stringify(provider)})] : [];
        const redundant = [
            text('blocker.model').split(' · ')[0], text('blocker.runtime').split(' · ')[0],
            text('blocker.account', {command: '/login local fixture'}).split(' · ')[0], '/login local fixture',
        ];
        const setupOptions = [text('activity.setup', {submit: 'Enter'}), text('activity.setupShort', {submit: 'Enter'})];
        const make = (draft, focused, expected, send) => screen(f.cid, draft, focused, expected, send);
        // Both setup labels end with the kept-request note; waiting for it (not only the key name, which other hints
        // also show) keeps the observed frame after the setup action has rendered.
        const setupKept = text('activity.setupShort', {submit: 'Enter'}).split(' · ').at(-1);
        const composer = (draft, send) => make(draft, true, {
            contains: [model, ...causes, ...(draft ? ['Enter', setupKept] : [text('activity.setupBlocked')])],
            excludes: [...redundant, ...(!bound ? [text('entrySetup.model')] : [])],
            autocomplete: false,
        }, send);
        const start = [composer('', profile === 'unbound' ? '\r' : paste(draft))];
        if (profile === 'unbound') {
            const submitCommand = text('activity.command', {submit: 'Enter'});
            start.push(
                composer('', '/'),
                make('/', true, {autocomplete: true, excludes: [...setupOptions, submitCommand]}, '\x1b'),
                make('/', true, {autocomplete: false, contains: [submitCommand], excludes: [...setupOptions, text('activity.setupBlocked')]}, '\x15' + paste(draft)),
            );
        }
        const next = profile === 'runtime' ? text('runtime.title')
            : profile === 'account' ? text('ready.chooseAccountFor', {provider})
                : profile === 'project' ? text('ready.loginNext').slice(0, 32) : text('ready.loginNext');
        const requestTitle = text('ready.requestTitle');
        const stages = [
            ...start,
            composer(draft, '\r'),
            make(draft, false, {contains: [next, ...(profile === 'runtime' ? [] : [requestTitle])],
                excludes: [model, ...(profile === 'runtime' ? [requestTitle] : [])]}, '\x1b'),
            composer(draft, '\x07'),
            make(draft, false, {contains: [text('command.title', {key: 'Ctrl+G'}).split(' · ')[0]], excludes: setupOptions}, '\x1b'),
            composer(draft, '\x07q'),
        ];
        const observed = await f.run(stages);
        for (const index of [start.length, start.length + 2, stages.length - 1])
            assert.ok(setupOptions.some(label => observed[index].frame.join('\n').includes(label)), 'Setup action must fit the current pane');
        f.read(db => {
            assert.equal(db.prepare('SELECT draft FROM conversation_views WHERE conversation=?').get(f.cid).draft, draft);
            assert.equal(db.prepare('SELECT project FROM conversations WHERE id=?').get(f.cid).project, project ? 'P' : null);
            if (bound) {
                const choice = JSON.parse(db.prepare('SELECT data FROM conversation_state WHERE conversation=?').get(f.cid).data).modelChoice;
                assert.deepEqual([choice.provider, choice.modelId], [provider, 'owner-model']);
            }
        });
        for (const config of ['auth.json', 'startup.json']) await assert.rejects(fs.access(path.join(f.home, 'config', config)), {code: 'ENOENT'});
        f.pass();
    });
}

test('split panels advertise submit keys only for their actual keyboard owner', {timeout: 14000}, async t => {
    const first = 'Primary retained draft', second = 'Companion retained draft', provider = 'fixture';
    const f = await world(t, 'en', 120, async c => {
        const {models, choice} = await modelFixture(c, {provider});
        const a = (await models.newConversation({choice})).conversationId, b = c.createConversation().conversationId;
        c.setConversationName({conversationId: a, expectedGeneration: 0, name: 'BOUND PRIMARY'});
        c.setConversationName({conversationId: b, expectedGeneration: 0, name: 'UNBOUND COMPANION'});
        c.setDraft({conversationId: a, expectedRevision: 0, text: first});
        c.setDraft({conversationId: b, expectedRevision: 0, text: second});
        c.setConversationView({selectedId: a, secondId: b});
        return {a, b};
    });
    const text = (key, values) => uiText('en', key, values), submit = {submit: 'Enter'};
    const send = text('activity.ready', submit), setup = text('activity.setup', submit), compact = text('activity.setupShort', submit);
    const identity = text('model.footer', {provider, model: 'owner-model'});
    const panes = ['BOUND PRIMARY', 'UNBOUND COMPANION', first, second];
    const before = screen(f.a, first, true, {contains: [...panes, identity, text('entrySetup.model'), send],
        excludes: [setup, compact]}, '\x07w');
    const focus = screen(f.b, second, true, {contains: [...panes, setup],
        excludes: [send, text('entrySetup.model'), identity]}, '\r');
    const review = screen(f.b, second, false, {contains: [text('ready.requestTitle'), text('ready.modelNext')], excludes: [send, setup, compact]}, '\x1b');
    await f.run([before, focus, review, {...focus, send: '\x07q'}]);
    f.read(db => {
        const persisted = db.prepare('SELECT draft FROM conversation_views WHERE conversation=?');
        assert.equal(persisted.get(f.a).draft, first);
        assert.equal(persisted.get(f.b).draft, second);
        const view = db.prepare('SELECT selected,second FROM interaction_view').get();
        assert.deepEqual([view.selected, view.second], [f.b,f.a]);
    });
    f.pass();
});

const longProject = 'release-dashboard-long-running-maintainer-project';
for (const [locale, columns, retained, projectId] of [
    ['en',40,true,longProject],['ko',40,false,longProject],['en',80,false,longProject],['ko',80,true,longProject],
    ['en',40,false,'gitjig'],['ko',40,true,'gitjig'],['en',80,true,'gitjig'],['ko',80,false,'gitjig'],
]) {
    test(`cold pane heading keeps project scope before long details · ${locale} · ${columns} · ${projectId}`, {timeout:14000}, async t => {
        const title = 'Owner heading with enough words to obscure the project under the old render order';
        const original = 'Earlier retained request, never sent';
        const f = await world(t,locale,columns,async (c,root) => {
            const sourceRoot = path.join(root,'source');
            await fs.mkdir(sourceRoot);
            await c.registerProject({id:projectId,sourceRoot});
            const {conversationId:cid} = c.createConversation({projectId});
            c.setConversationName({conversationId:cid,expectedGeneration:0,name:title});
            c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
            if(retained)await c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:original,mode:'idle'});
            c.setDraft({conversationId:cid,expectedRevision:0,text:draft});
            c.setConversationView({selectedId:cid});
            return {cid};
        });
        const text = (key,args) => uiText(locale,key,args);
        const pane = text('pane.input') + ' · ';
        const scope = pane + (projectId===longProject ? '[release' : columns===40 ? '[gitjig]' : text('pane.project',{id:projectId}));
        const activity = retained ? text('activity.retained').split(' · ')[0] : 'Owner heading';
        const queries = [...noAdmission.filter(query => !query.sql.includes('conversation_inputs')),
            {sql:'SELECT id,project FROM conversations',rows:[[f.cid,projectId]]},
            {sql:'SELECT text,state FROM conversation_inputs',rows:retained?[[original,'QUEUED']]:[]}];
        const initial = screen(f.cid,draft,true,{contains:[scope,activity],queries},'\x07q');
        const [frame] = await f.run([initial]);
        const heading = frame.frame.find(line => line.startsWith(pane));
        assert.ok(heading?.startsWith(scope) && heading.includes(activity),heading);
        if(projectId===longProject) {
            assert.ok(heading.includes('…] · '),'A long project ID is explicitly shortened inside the scope marker');
            assert.ok(!heading.includes(projectId),'Long project label leaves room for current status or title');
        }
        f.read(db => {
            assert.equal(db.prepare('SELECT draft FROM conversation_views WHERE conversation=?').get(f.cid).draft,draft);
            assert.equal(db.prepare('SELECT selected FROM interaction_view').get().selected,f.cid);
        });
        f.pass();
    });
}

test('split headings keep the respective bound project when keyboard focus moves', {timeout:14000}, async t => {
    const first = 'First project draft', second = 'Second project draft';
    const f = await world(t,'en',120,async (c,root) => {
        for(const id of ['P','Q']) {
            const sourceRoot = path.join(root,id);
            await fs.mkdir(sourceRoot);
            await c.registerProject({id,sourceRoot});
        }
        const {conversationId:a} = c.createConversation({projectId:'P'});
        const {conversationId:b} = c.createConversation({projectId:'Q'});
        for(const [id,text] of [[a,first],[b,second]]) {
            c.setConversationName({conversationId:id,expectedGeneration:0,name:'Same name in both projects'});
            c.setDraft({conversationId:id,expectedRevision:0,text});
        }
        c.setConversationView({selectedId:a,secondId:b});
        return {a,b};
    });
    const text = (key,args) => uiText('en',key,args);
    const heading = (key,id,cid) => `${text(key)} · ${text('pane.project',{id})} · #${cid.slice(0,8)}`;
    const active = (selected,other,currentDraft,primary,secondary) => screen(selected,currentDraft,true,{
        contains:[primary,secondary,first,second],queries:[...noAdmission,
            {sql:'SELECT selected,second FROM interaction_view',rows:[[selected,other]]},
            {sql:'SELECT project FROM conversations ORDER BY rowid',rows:[['P'],['Q']]}],
    },selected===f.a?'\x07w':'\x07q');
    await f.run([
        active(f.a,f.b,first,heading('pane.input','P',f.a),heading('pane.view','Q',f.b)),
        active(f.b,f.a,second,heading('pane.input','Q',f.b),heading('pane.view','P',f.a)),
    ]);
    f.read(db => {
        const readDraft = db.prepare('SELECT draft FROM conversation_views WHERE conversation=?');
        assert.equal(readDraft.get(f.a).draft,first);
        assert.equal(readDraft.get(f.b).draft,second);
    });
    f.pass();
});

test('a cancelled unstarted Goal keeps the original draft and its own setup and submit action', {timeout: 16000}, async t => {
    const provider = 'fixture', objective = 'Original goal to coordinate';
    const f = await world(t, 'en', 80, async c => {
        await modelFixture(c, {provider});
        const {conversationId: cid} = c.createConversation();
        const goal = c.createGoal({endpoint:'response',conversationId: cid, objective, criteria: ['Keep the original outcome'], turnLimit: 5});
        const keys = new ApplicationKeybindings(c).file;
        await fs.mkdir(path.dirname(keys), {recursive: true, mode: 0o700});
        await fs.writeFile(keys, JSON.stringify({'tui.input.submit': 'ctrl+t'}), {mode: 0o600});
        c.setConversationView({selectedId: cid});
        c.setDraft({conversationId: cid, expectedRevision: 0, text: draft});
        return {cid, goal};
    });
    const text = (key, values) => uiText('en', key, values), submit = {submit: 'Ctrl+T'};
    const setup = text('activity.setupShort', submit), send = text('activity.ready', submit);
    const recorded = text('task.goal.CANCELLED'), model = text('model.footer', {provider, model: 'owner-model'});
    const setupRoute = text('ready.requestTitle');
    const status = (state, modelKind) => [
        ...noAdmission,
        {sql: 'SELECT state FROM goals WHERE id=?', params: [f.goal.goalId], rows: [[state]]},
        {sql: 'SELECT COUNT(*) FROM goal_attempts', rows: [[0]]},
        {sql: "SELECT json_extract(data,'$.modelChoice.kind') FROM conversation_state WHERE conversation=?", params: [f.cid], rows: [[modelKind]]},
    ];
    const make = (focused, contains, send, {state = 'READY', modelKind = null, excludes = []} = {}) =>
        screen(f.cid, draft, focused, {contains, excludes, queries: status(state, modelKind)}, send);
    const cancelled = {state: 'CANCELLED'};
    const overviewTitle = text('goal.overviewTitle', {state: text('goal.state.READY')});
    const stages = [
        make(true, [text('task.goal.READY')], '\x07/', {excludes: [setup, send]}),
        make(false, [text('command.discovery.title').split(' · ')[0]], '/goal\r'),
        make(false, [overviewTitle, objective, text('goal.more')], text('goal.more') + '\r'),
        make(false, [text('goal.more'), text('goal.cancel')], text('goal.cancel') + '\r'),
        make(false, [text('goal.cancelScope'), text('goal.confirmCancel')], text('goal.confirmCancel') + '\r'),
        make(true, [recorded, text('task.goal.turns', {used: 0, limit: 5}), setup], '\x14', {...cancelled, excludes: [send, 'Enter for options', text('goal.cancelledNotice')]}),
        make(false, [setupRoute, text('ready.modelNext')], '\r', {...cancelled,excludes:[text('goal.cancelledNotice')]}),
        make(false, [text('model.title'), provider + '/owner-model'], provider + '/owner-model\r', cancelled),
        make(true, [recorded, model, send], '\x07q', {...cancelled, modelKind: 'managed', excludes: [setup, 'Enter send', text('goal.cancelledNotice')]}),
    ];
    await f.run(stages);
    f.read(db => {
        assert.equal(db.prepare('SELECT draft FROM conversation_views WHERE conversation=?').get(f.cid).draft, draft);
        assert.equal(db.prepare('SELECT state FROM goals WHERE id=?').get(f.goal.goalId).state, 'CANCELLED');
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM goal_attempts').get().n, 0);
        const row = db.prepare('SELECT data FROM conversation_state WHERE conversation=?').get(f.cid);
        const choice = JSON.parse(row.data).modelChoice;
        assert.deepEqual([choice.kind, choice.provider, choice.modelId], ['managed', provider, 'owner-model']);
    });
    f.pass();
});

test('a delivered reply gives the focused ordinary follow-up its real submit key', {timeout: 17000}, async t => {
    const replies = ['LOCAL-COMPOSER-ONE', 'LOCAL-COMPOSER-TWO'];
    const fixture = await localResponses(t, replies);
    const f = await world(t, 'en', 40, async c => {
        const {models, choice} = await modelFixture(c, {endpoint: fixture.endpoint});
        const {conversationId: cid} = await models.newConversation({choice});
        const keys = new ApplicationKeybindings(c).file;
        await fs.mkdir(path.dirname(keys), {recursive: true, mode: 0o700});
        await fs.writeFile(keys, JSON.stringify({'tui.input.submit': 'ctrl+t'}), {mode: 0o600});
        c.setConversationView({selectedId: cid});
        return {cid};
    });
    const text = (key, values) => uiText('en', key, values);
    const first = 'What comes first?', second = 'What should I do next?';
    const settled = n => [
        {sql: "SELECT COUNT(*) FROM runs WHERE phase='SETTLED'", rows: [[n]]},
        {sql: "SELECT COUNT(*) FROM conversation_inputs WHERE state='CONSUMED'", rows: [[n]]},
    ];
    const done = text('response.delivered');
    const followup = text('activity.completedSend', {submit: 'Ctrl+T'});
    const stages = [
        screen(f.cid, '', true, {contains: [text('activity.ready', {submit: 'Ctrl+T'})]}, paste(first) + '\x14'),
        screen(f.cid, '', true, {contains: [replies[0], done], excludes: [followup], queries: settled(1)}, paste(second)),
        screen(f.cid, second, true, {contains: [followup], excludes: ['Enter send'], queries: settled(1)}, '\x07'),
        screen(f.cid, second, false, {contains: [text('command.title', {key: 'Ctrl+G'}).split(' · ')[0]],
            excludes: [followup], queries: settled(1)}, '\x1b'),
        screen(f.cid, second, true, {contains: [followup], queries: settled(1)}, '\x14'),
        screen(f.cid, '', true, {contains: [replies[1], done], excludes: [followup], queries: settled(2)}, '\x07q'),
    ];
    await f.run(stages, {guard: await localRequestGuard(f.root, fixture.endpoint)});
    assert.deepEqual(fixture.errors, []);
    assert.equal(fixture.requests.length, 2);
    const latest = request => request.messages.findLast(message => message.role === 'user').content;
    assert.ok(JSON.stringify(latest(fixture.requests[0])).includes(first));
    assert.ok(JSON.stringify(latest(fixture.requests[1])).includes(second));
    assert.ok(fixture.requests[1].messages.some(message => message.role === 'assistant' && JSON.stringify(message.content).includes(replies[0])));
    f.read(db => {
        assert.deepEqual(db.prepare('SELECT phase FROM runs ORDER BY rowid').all().map(row => row.phase), ['SETTLED','SETTLED']);
        assert.deepEqual(db.prepare('SELECT text FROM conversation_inputs ORDER BY rowid').all().map(row => row.text), [first,second]);
        assert.equal(db.prepare('SELECT draft FROM conversation_views WHERE conversation=?').get(f.cid).draft, '');
    });
    f.pass();
});

for(const locale of ['en','ko'])for(const columns of [40,80])test(`ordinary tool history is folded and explicitly expandable without losing the draft · ${locale} · ${columns}`,{timeout:15000},async t=>{
    const answer=locale==='ko'?'요청하신 변경을 설명했습니다.':'I explained the requested change.';
    const f=await world(t,locale,columns,async(c,root)=>{
        const raw=c.createConversation(),view=c.createConversation(),directory=path.join(c.applicationHome(),'state/fixture-tools');
        await fs.mkdir(directory,{mode:0o700});
        const history=SessionManager.create(root,directory),usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
        history.appendMessage({role:'user',content:'Explain the retained work',timestamp:Date.now()});
        const tools=['read','write','edit','bash','conversation_result','read'];
        history.appendMessage({role:'assistant',api:'fixture-api',provider:'fixture',model:'never-executed',usage,stopReason:'toolUse',timestamp:Date.now(),
            content:[{type:'thinking',thinking:'FOLDED_REASONING '+('reasoning detail\n'.repeat(80))},...tools.map((name,i)=>({type:'toolCall',id:'retained-'+i,name,arguments:name==='bash'?{command:'echo retained'}:name==='conversation_result'?{resultId:'R',detail:'governed-work-detail/v1',fingerprint:'f'.repeat(64),cursor:0}:{path:'owned-file.txt',content:'FOLDED_ARGUMENT '+('line\n'.repeat(80))}}))]});
        const output='FOLDED_TOOL_OUTPUT\n'+('retained detail\n'.repeat(80))+'TAIL_TOOL_OUTPUT';
        const page={kind:'governed-work-detail-page/v1',resultId:'R',fingerprint:'f'.repeat(64),bytes:Buffer.byteLength(output)+1,
            cursor:0,nextCursor:Buffer.byteLength(output),encoding:'utf8',text:output};
        for(const [i,name]of tools.entries())history.appendMessage({role:'toolResult',toolCallId:'retained-'+i,toolName:name,isError:false,
            content:[{type:'text',text:name==='conversation_result'?JSON.stringify(page):output}],timestamp:Date.now()});
        history.appendMessage({role:'assistant',api:'fixture-api',provider:'fixture',model:'never-executed',usage,stopReason:'stop',timestamp:Date.now(),content:[{type:'text',text:answer}]});
        const seed=await prepareNativeSeed({stateRoot:path.join(c.applicationHome(),'state'),cwd:root,kind:'clone',destinationId:view.conversationId,
            source:{conversationId:raw.conversationId,generation:0,projectId:null,modelRevision:0,sessionId:history.getSessionId(),historyRef:history.getSessionFile(),checkpoint:await nativeCheckpoint(history.getSessionFile()),selectedLeaf:history.getLeafId()}});
        c.store.run('UPDATE conversations SET history=? WHERE id=?',seed.destination.historyRef,view.conversationId);
        c.store.run('UPDATE conversation_state SET native_id=?,data=? WHERE conversation=?',seed.destination.sessionId,JSON.stringify({nativeSeed:seed}),view.conversationId);
        c.setConversationLanguage({conversationId:view.conversationId,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
        c.setConversationView({selectedId:view.conversationId});c.setDraft({conversationId:view.conversationId,expectedRevision:0,text:draft});
        return {cid:view.conversationId,history:seed.destination.historyRef};
    });
    const before=await fs.readFile(f.history),text=(key)=>uiText(locale,key);
    const folded={contains:[answer,'Ctrl+O',text('tool.read'),text('tool.detailPage')],excludes:['TAIL_TOOL_OUTPUT','FOLDED_ARGUMENT','FOLDED_REASONING']};
    await f.run([
        screen(f.cid,draft,true,folded,'\x0f'),
        screen(f.cid,draft,true,{contains:[answer,'TAIL_TOOL_OUTPUT']},'\x0f'),
        screen(f.cid,draft,true,folded,'\x07q'),
    ],{rows:24});
    await f.run([screen(f.cid,draft,true,folded,'\x07q')],{rows:24});
    assert.deepEqual(await fs.readFile(f.history),before);f.pass();
});
