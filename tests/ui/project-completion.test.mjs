import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { openController } from '../../dist/controller/index.js';
import { projectAutocomplete } from '../../dist/ui/project-autocomplete.js';
import { HostCommands } from '../../dist/ui/host-commands.js';
import { uiText } from '../../dist/ui/i18n.js';
const cli = process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js');
const moduleGuard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import',process.env.GITJIG_UI_MODULE_GUARD] : [];

test('file completion replaces the whole quoted token and retains following text and directory cursor', async () => {
    const candidates = [{ path: 'src/alpha name.txt', directory: false }], notices = [];
    const controller = { inspectConversation: () => ({ projectId: 'P', generation: 0, draft: { revision: 0 } }), completeConversationFiles: async () => ({ paths: candidates, bounded: false }) };
    const provider = projectAutocomplete({ controller, conversationId: 'C', slash: new HostCommands([]).autocomplete, locale: () => 'en', isCurrent: () => true, revision: () => 0, captureNotice: () => text => notices.push(text) });
    const line = 'inspect @"src/alpha old.txt" tail', col = 'inspect @"src/alpha '.length;
    let result = await provider.getSuggestions([line], 0, col, { signal: new AbortController().signal });
    let applied = provider.applyCompletion([line], 0, col, result.items[0], result.prefix);
    assert.equal(applied.lines[0], 'inspect @"src/alpha name.txt" tail');
    candidates[0] = { path: 'space @name', directory: true };
    result = await provider.getSuggestions(['@space'], 0, 6, { signal: new AbortController().signal });
    applied = provider.applyCompletion(['@space'], 0, 6, result.items[0], result.prefix);
    assert.equal(applied.lines[0], '@"space @name/"'); assert.equal(applied.cursorCol, applied.lines[0].length - 1);
    const inside = '@"space @name/c"';
    result = await provider.getSuggestions([inside], 0, inside.length - 1, { signal: new AbortController().signal });
    assert.ok(result); assert.equal(result.prefix, inside.slice(0, -1));
});

test('actual split project terminal preserves quoted directory continuation and focused project drafts without dispatch', { timeout: 16000 }, async t => {
    const root = await temporaryDirectory('project-completion'), home = path.join(root, 'app'), project = path.join(root, 'project');
    for (const name of ['user', 'tmp', 'project', 'project/src', 'project/many', 'project/space dir', 'other', 'other/dest']) await fs.mkdir(path.join(root, name), { mode: 0o700 });
    await fs.writeFile(path.join(project, 'space dir/c.txt'), 'DIRECTORY_TEXT');
    await fs.writeFile(path.join(project, '@agenda.txt'), 'EXPLICIT_FILE');
    await fs.writeFile(path.join(root, 'other/dest/목록 문서.txt'), 'OTHER_PROJECT');
    await fs.writeFile(path.join(project, 'src/한 글.txt'), 'TEXT'); await fs.writeFile(path.join(project, 'src/alpha name.txt'), 'TEXT');
    await Promise.all(Array.from({ length: 51 }, (_, i) => fs.writeFile(path.join(project, 'many/f' + String(i).padStart(2, '0')), 'TEXT')));
    let c = await openController({ installationHome: home }); await c.registerProject({ id: 'P', sourceRoot: project }); const view = c.createConversation({ projectId: 'P' });
    await c.registerProject({ id: 'Q', sourceRoot: path.join(root, 'other') }); const second = c.createConversation({ projectId: 'Q' });
    c.setConversationName({ conversationId: second.conversationId, expectedGeneration: 0, name: 'SECOND_PATH' });
    c.setConversationLanguage({ conversationId: second.conversationId, expectedGeneration: 0, expectedRevision: 0, replyLanguage: 'ko' });
    c.setDraft({ conversationId: second.conversationId, expectedRevision: 0, text: 'SIBLING_KEEP' });
    c.setConversationView({ selectedId: view.conversationId, secondId: second.conversationId });
    await fs.unlink(path.join(project, 'many/f50'));
    let bounded = await c.completeConversationFiles({ conversationId: view.conversationId, expectedGeneration: 0, draftRevision: 0, prefix: 'many/f' });
    assert.equal(bounded.paths.length, 50); assert.equal(bounded.bounded, false);
    await fs.writeFile(path.join(project, 'many/f50'), 'TEXT');
    bounded = await c.completeConversationFiles({ conversationId: view.conversationId, expectedGeneration: 0, draftRevision: 0, prefix: 'many/f' });
    assert.equal(bounded.paths.length, 50); assert.equal(bounded.bounded, true); await c.close();
    let passed = false; t.after(async () => { if (passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained completion PTY: ' + root); });
    const config = path.join(root, 'pty.json'), steps = [
        { wait: 'Model: not selected', send: 'inspect @src/한\t' },
        { wait: '한 글.txt', assertDraft: 'inspect @"src/한 글.txt" ', send: '\u0015inspect @"src/alpha old.txt" tail' + '\u001b[D'.repeat(13) + '\t' },
        { wait: 'alpha name.txt', assertDraft: 'inspect @"src/alpha name.txt" tail', send: '\u0005\u0015@space\t' },
        { wait: 'space dir/', assertDraft: '@"space dir/"', send: 'c\t' },
        { wait: 'space dir/c.txt', assertDraft: '@"space dir/c.txt" ', send: '\u0005\u0015@"@ag\t' },
        { wait: '@agenda.txt', assertDraft: '@"@agenda.txt" ', send: '\u0005\u0015@src/absent\t' },
        { wait: uiText('en','input.filesNoMatch'), assertDraft: '@src/absent', send:'\u0005\u0015@many/f\t' },
        { wait: uiText('en','input.filesBounded',{count:50}), assertDraft: '@many/f', queries: [{ sql: 'SELECT draft FROM conversation_views WHERE conversation=?', params: [second.conversationId], rows: [['SIBLING_KEEP']] }], send: '\u0007' },
        { wait: 'Commands · Ctrl+G, then a letter', send:'c' },
        { wait: 'Conversations', send:'SECOND_PATH\r' },
        { wait: 'SIBLING_KEEP', assertDraft: 'SIBLING_KEEP', expectedSelected: second.conversationId, send: '\u0005\u0015@dest/absent\t' },
        { wait: uiText('ko','input.filesNoMatch'), assertDraft: '@dest/absent', expectedSelected: second.conversationId, send:'\u0005\u0015@dest/목\t' },
        { wait: '목록 문서.txt', assertDraft: '@"dest/목록 문서.txt" ', expectedSelected: second.conversationId,
            queries: [{ sql: 'SELECT draft FROM conversation_views WHERE conversation=?', params: [view.conversationId], rows: [['@many/f']] }], send: '\u0005\u0015/quit\u001b\r' },
    ];
    await fs.writeFile(config, JSON.stringify({ command: [process.execPath, ...moduleGuard, '--import', './tests/cli/account-ui-no-network.mjs', cli, 'conversation', 'ui', '--home', home, '--conversation', view.conversationId],
        env: { HOME: path.join(root, 'user'), TMPDIR: path.join(root, 'tmp'), PATH: path.dirname(process.execPath), TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '' },
        database: path.join(home, 'state/controller.sqlite'), expectedInputs: 0, timeoutSeconds: 8, steps, output: config + '.terminal' }), { mode: 0o600 });
    const result = JSON.parse((await promisify(execFile)('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', config], { timeout: 13000, maxBuffer: 1024 * 1024 })).stdout);
    assert.equal(result.exitCode, 0); assert.equal(result.stages, steps.length); assert.equal(result.terminalRestored, true);
    c = await openController({ installationHome: home });
    try { assert.equal(c.store.one('SELECT COUNT(*) AS n FROM conversation_inputs').n, 0); assert.equal(c.store.one('SELECT COUNT(*) AS n FROM works').n, 0); assert.equal(c.getConversationModelChoice(view.conversationId).kind, 'unbound'); } finally { await c.close(); }
    passed = true;
});

test('a late file-completion notice cannot replace a newer navigation notice', {timeout:16000}, async t=>{
    const root=await temporaryDirectory('completion-notice'),home=path.join(root,'app'),project=path.join(root,'project');
    let passed=false;
    t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained completion notice '+root);});
    await fs.mkdir(project,{mode:0o700});
    await Promise.all(Array.from({length:51},(_,i)=>fs.writeFile(path.join(project,'f'+i),'fixture')));
    const controller=await openController({installationHome:home});
    await controller.registerProject({id:'P',sourceRoot:project});
    const {conversationId:cid}=controller.createConversation({projectId:'P'});
    controller.setConversationView({selectedId:cid});
    await controller.close();
    const entered=path.join(root,'entered'),release=path.join(root,'release'),guard=path.join(root,'hold.mjs');
    const controllerUrl=pathToFileURL(path.resolve(path.dirname(cli),'../controller/controller.js')).href;
    await fs.writeFile(guard,`import fs from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {Controller} from ${JSON.stringify(controllerUrl)};
const complete=Controller.prototype.completeConversationFiles;
Controller.prototype.completeConversationFiles=async function(...args){
 const result=await complete.apply(this,args);
 await fs.writeFile(${JSON.stringify(entered)},'entered');
 while (!await fs.access(${JSON.stringify(release)}).then(()=>true,()=>false)) await delay(10);
 return result;
};
`);
    const config=path.join(root,'driver.json'),observation=config+'.current',output=config+'.terminal';
    const navigation=uiText('en','navigation.parentUnavailable',{key:'Ctrl+G'});
    const step=(draft,extra)=>({editorFocused:true,draft,...extra});
    const steps=[
        step('',{contains:['/ready setup'],baseline:true,send:'@f\t'}),
        step('@f',{autocomplete:false,waitFiles:[{path:entered}],unchanged:true,send:'\x1b[1;2A'}),
        step('@f',{autocomplete:false,contains:[navigation],unchanged:true,releaseFile:release,send:''}),
        step('@f',{autocomplete:true,contains:[navigation,'Esc closes suggestions'],absent:[uiText('en','input.filesBounded',{count:50})],unchanged:true,send:'\x07q'}),
    ];
    await fs.writeFile(config,JSON.stringify({cid,observation,output,steps,timeoutSeconds:8,releaseFilesOnFailure:[release],
        command:[process.execPath,...moduleGuard,'--import',guard,'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),cli,'conversation','ui','--home',home,'--conversation',cid],
        env:{HOME:root,GITJIG_HOME:home,PATH:path.dirname(process.execPath),LANG:'C.UTF-8',TERM:'xterm-256color',GITJIG_RESULT_OBSERVATION:observation}}));
    const report=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/ui/inspection-pty.py',config],{timeout:13000,maxBuffer:2**20})).stdout);
    assert.equal(report.exitCode,0);assert.equal(report.stages,steps.length);assert.equal(report.terminalRestored,true);
    passed=true;
});

test('completion follows the submitted draft mode across line breaks', async () => {
    const reads = [];
    const controller = {
        inspectConversation: () => ({ projectId: 'P', generation: 0, draft: { revision: 0 } }),
        async completeConversationFiles({ prefix }) {
            reads.push(prefix);
            return { paths: [{ path: 'agenda.txt', directory: false }], bounded: false };
        },
    };
    const slash = new HostCommands([{ name: 'help', descriptionId: 'command.description.help', run: assert.fail }]).autocomplete;
    const provider = projectAutocomplete({ controller, conversationId: 'C', slash, locale: () => 'en',
        isCurrent: () => true, revision: () => 0, captureNotice: () => assert.fail });
    const suggest = (lines, force) => provider.getSuggestions(lines, lines.length - 1, lines.at(-1).length,
        { force, signal: new AbortController().signal });
    for (const lines of [['!notes', '@ag'], [' ', '  !!notes', '@ag'], [' /help', '@ag'], ['/help', '/he'], ['!notes', '/he']]) {
        for (const force of [false, true]) assert.equal(await suggest(lines, force), null);
        assert.equal(provider.shouldTriggerFileCompletion(lines, lines.length - 1, 3), false);
    }
    assert.equal((await suggest(['/he'], false)).items[0].value, 'help');
    assert.equal(await suggest(['describe', '/he'], false), null);
    assert.deepEqual(reads, []);
    for (const lines of [['describe', '@ag'], ['//literal @ag'], ['describe', '!note @ag']]) {
        assert.equal(provider.shouldTriggerFileCompletion(lines, lines.length - 1, lines.at(-1).length), true);
        assert.equal((await suggest(lines, false)).items[0].value, '@agenda.txt ');
    }
    assert.deepEqual(reads, ['ag', 'ag', 'ag']);
});

for (const locale of ['en','ko']) test('completion guidance distinguishes explicit references from passive typing in '+locale, async () => {
    const notices = [], t = (key, values) => uiText(locale,key,...values?[values]:[]);
    let projectId, result = {paths:[],bounded:false}, reads = 0;
    const controller = {
        inspectConversation: () => ({projectId,generation:0,draft:{revision:0}}),
        completeConversationFiles: async () => { reads++;return result; },
    };
    const provider = projectAutocomplete({controller,conversationId:'C',slash:new HostCommands([]).autocomplete,
        locale:()=>locale,isCurrent:()=>true,revision:()=>0,captureNotice:()=>text=>notices.push(text)});
    const suggest = (text, force) => provider.getSuggestions([text],0,text.length,{force,signal:new AbortController().signal});
    await suggest('@absent',false);
    await suggest('absent',true);
    assert.equal(reads,0);
    assert.deepEqual(notices,[]);
    await suggest('@absent',true);
    assert.deepEqual(notices.splice(0),[t('input.filesProjectRequired')]);
    projectId = 'P';
    await suggest('@absent',false);
    assert.deepEqual(notices,[]);
    assert.equal(await suggest('@absent',true),null);
    assert.deepEqual(notices.splice(0),[t('input.filesNoMatch')]);
    result = {paths:[{path:'한 글.txt',directory:false},{path:'폴더',directory:true}],bounded:true};
    const partial = await suggest('@',false);
    assert.deepEqual(notices,[t('input.filesBounded',{count:2})]);
    assert.deepEqual(partial.items.map(({value,label,description})=>[value,label,description]),[
        ['@"한 글.txt" ','한 글.txt',t('input.filesReference')],
        ['@폴더/','폴더/',t('input.filesDirectory')],
    ]);
});

test('cancelled or unfocused public-provider responses cannot insert candidates or publish capped notices', async () => {
    for (const cause of ['abort', 'focus']) {
        let release, entered, current = true; const notices = [], reached = new Promise(resolve => entered = resolve), delayed = new Promise(resolve => release = resolve);
        const controller = { inspectConversation: () => ({ projectId: 'P', generation: 0, draft: { revision: 0 } }),
            completeConversationFiles: async () => { entered(); await delayed; return { paths: [{ path: 'x', directory: false }], bounded: true }; } };
        const provider = projectAutocomplete({ controller, conversationId: 'C', slash: new HostCommands([]).autocomplete, locale: () => 'en', isCurrent: () => current, revision: () => 0, captureNotice: () => text => notices.push(text) });
        const abort = new AbortController(), pending = provider.getSuggestions(['@x'], 0, 2, { signal: abort.signal }); await reached;
        if (cause === 'abort') abort.abort(); else current = false;
        release(); assert.equal(await pending, null); assert.deepEqual(notices, []);
    }
});
