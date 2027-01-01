import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { commandTasks } from '../../dist/ui/command-tasks.js';
import { commandInputNotice, HostCommandInputError, HostCommands } from '../../dist/ui/host-commands.js';
import { initTheme } from '@earendil-works/pi-coding-agent';
import { TuiAltScreen } from '@earendil-works/pi-tui';
import { createNativeEditorFactory, handleHostEditorConfirmation } from '../../dist/ui/native-editor.js';
import { projectAutocomplete } from '../../dist/ui/project-autocomplete.js';

test('closing a command host waits for work added by a settling command', async () => {
    const tasks = commandTasks();
    const start = Promise.withResolvers(), child = Promise.withResolvers();
    const [command] = tasks.trackCommands([{
        name: 'inspect',
        async run(argument, target) {
            assert.deepEqual([argument, target], ['original', 'owner']);
            await start.promise;
            assert.equal(tasks.track(child.promise), child.promise);
            return 'completed';
        },
    }]);

    const result = command.run('original', 'owner');
    let closed = false;
    const closing = tasks.drain().then(() => { closed = true; });
    start.resolve();
    assert.equal(await result, 'completed');
    await nextTurn();
    assert.equal(closed, false);
    child.resolve();
    await closing;
    assert.equal(closed, true);
});

test('a host retains distinct cleanup failures across close and keeps ordinary errors local to their commands', async () => {
    const tasks = commandTasks({ codes: ['CLEANUP_UNKNOWN'], message: 'Inspect ' });
    const other = commandTasks();
    const first = Object.assign(new Error('a'), { code: 'CLEANUP_UNKNOWN', recovery: 'first' });
    const second = Object.assign(new Error('b'), { code: 'CLEANUP_UNKNOWN', recovery: 'second' });
    const ordinary = Object.assign(new Error('no'), { code: 'REFUSED' });
    const reject = (host, error) => assert.rejects(host.track(Promise.reject(error)), actual => actual === error);

    await reject(tasks, ordinary);
    await tasks.drain();
    await reject(other, first);
    await other.drain();
    await reject(tasks, first);
    await reject(tasks, first);
    await assert.rejects(tasks.drain(), error => error === first);
    await reject(tasks, second);
    await assert.rejects(tasks.drain(), error => {
        assert.ok(error instanceof AggregateError);
        assert.deepEqual(error.errors, [first, second]);
        assert.equal(error.message, 'Inspect first | second');
        return true;
    });
});

function hostEditor(commands, locale = 'en', bindings = {}) {
    initTheme('dark', false);
    const terminal = {columns:80,rows:24,kittyProtocolActive:false,start(){},stop(){},async drainInput(){},write(){},moveBy(){},
        hideCursor(){},showCursor(){},clearLine(){},clearFromCursor(){},clearScreen(){},setTitle(){},setProgress(){},setProgramStatus(){}};
    const editor = createNativeEditorFactory(bindings)(new TuiAltScreen(terminal, true));
    editor.disableSubmit = true;
    editor.onSubmit = () => assert.fail('Native submission must remain disabled');
    editor.setAutocompleteProvider(new HostCommands(commands).autocompleteFor(() => locale));
    return editor;
}
async function completionReady(editor) {
    const deadline = Date.now() + 500;
    while (!editor.isShowingAutocomplete() && Date.now() < deadline) await new Promise(resolve=>setImmediate(resolve));
    assert.equal(editor.isShowingAutocomplete(),true);
}

test('a collapsed paste keeps its expanded command or request mode for file completion', async () => {
    for (const start of [' !notes', '/help', 'read']) {
        const editor = hostEditor([]);
        const pasted = start + '\nline'.repeat(12);
        editor.handleInput('\x1b[200~' + pasted + '\x1b[201~');
        editor.handleInput(' @ag');
        assert.equal(editor.getExpandedText(), pasted + ' @ag');
        const lines = editor.getLines(), { line, col } = editor.getCursor();
        assert.equal(lines.length, 1);
        const reads = [];
        const controller = {
            inspectConversation: () => ({ projectId: 'P', generation: 0, draft: { revision: 0 } }),
            async completeConversationFiles({ prefix }) {
                reads.push(prefix);
                return { paths: [{ path: 'agenda.txt', directory: false }], bounded: false };
            },
        };
        const provider = projectAutocomplete({ controller, conversationId: 'C', slash: new HostCommands([]).autocomplete,
            getExpandedText: () => editor.getExpandedText(), locale: () => 'en', isCurrent: () => true,
            revision: () => 0, captureNotice: () => assert.fail });
        const result = await provider.getSuggestions(lines, line, col, { signal: new AbortController().signal, force: true });
        if (start === 'read') {
            const applied = provider.applyCompletion(lines, line, col, result.items[0], result.prefix);
            assert.deepEqual(applied.lines, [lines[0].slice(0, -3) + '@agenda.txt ']);
            assert.deepEqual(reads, ['ag']);
        } else {
            assert.equal(result, null);
            assert.deepEqual(reads, []);
        }
        assert.equal(provider.shouldTriggerFileCompletion(lines, line, col), start === 'read');
    }
});

test('original public slash completion and host dispatch share explicit commands without file discovery', async () => {
    const calls = [], registry = new HostCommands([
        { name: 'help', descriptionId: 'command.description.help', run: async (_argument, target) => { calls.push(target); } },
        { name: 'cancel', descriptionId: 'command.description.error', run: async () => 'cancelled' },
        { name: 'model', descriptionId: 'command.description.model', argumentHint: '[provider/model]',
            getArgumentCompletions: prefix => ['owned/alpha', 'owned/beta'].filter(value => value.startsWith(prefix)).map(value => ({ value, label: value })),
            run: async (argument, target) => { calls.push({ argument, target }); } },
    ]);
    const get = (text, force = false) => registry.autocomplete.getSuggestions([text], 0, text.length, { signal: new AbortController().signal, force });
    assert.equal((await get('/mo', true)).items[0].value, 'model');
    const argument = await get('/model owned/a');
    assert.equal(argument.items[0].value, 'owned/alpha');
    assert.equal(registry.autocomplete.applyCompletion(['/model owned/a'], 0, 14, argument.items[0], argument.prefix).lines[0], '/model owned/alpha');
    const newDraft = ['/model owned/ax'];
    assert.deepEqual(registry.autocomplete.applyCompletion(newDraft, 0, 15, argument.items[0], argument.prefix), { lines: newDraft, cursorLine: 0, cursorCol: 15 });
    let locale = 'ko';
    const pane = registry.autocompleteFor(() => locale);
    const paneModel = async () => (await pane.getSuggestions(['/mo'], 0, 3, { signal: new AbortController().signal })).items[0];
    const korean = await paneModel();
    assert.deepEqual(korean, { value: 'model', label: 'model', description: '[provider/model] — 이 대화의 모델 선택 또는 모델 연결 경로 확인' });
    assert.match(registry.help('ko'), /\/model \[provider\/model\] — 이 대화의 모델 선택/);
    assert.match((await get('/mo')).items[0].description, /Select this conversation model/);
    locale = 'en';
    const unchanged = {lines:['/mo'],cursorLine:0,cursorCol:3};
    assert.deepEqual(pane.applyCompletion(['/mo'], 0, 3, korean, '/mo'), unchanged);
    assert.deepEqual(pane.applyCompletion(['/mo'], 0, 3, {...await paneModel()}, '/mo'), unchanged);
    assert.match((await paneModel()).description, /Select this conversation model/);
    for (const text of ['@/etc/', '/model @/etc/', '//literal', 'ordinary text']) assert.equal(await get(text, true), null);
    for (const text of ['/model PRIVATE_ARGUMENT', '/ㅡㅐㅇㄷㅣ PRIVATE_ARGUMENT'])
        assert.equal(registry.commandName(text), 'model');
    for (const text of ['/unknown PRIVATE_ARGUMENT', '//model PRIVATE_ARGUMENT', 'ordinary text', '/model\nPRIVATE_ARGUMENT'])
        assert.equal(registry.commandName(text), undefined);
    assert.equal(registry.commandName('/help unexpected'), 'help'); // Identity does not admit invalid arguments.
    assert.deepEqual(calls, []);
    await assert.rejects(registry.execute('/unknown', 'A'), /Unknown command/);
    await assert.rejects(registry.execute('/help accidental-input', 'A'), /does not accept arguments/);
    assert.equal(await registry.execute('//literal', 'A'), 'not-command');
    assert.equal(await registry.execute('ordinary', 'A'), 'not-command');
    assert.equal(await registry.execute('/cancel', 'A'), 'cancelled');
    assert.equal(await registry.execute('/model owned/beta', 'B'), 'completed');
    assert.deepEqual(calls, [{ argument: 'owned/beta', target: 'B' }]);
    assert.match(registry.help(), /\/help — Search commands and run the selected action/);
});

test('invalid host command input suggests only a unique registered name and never forwards an argument', async () => {
    const command = name => ({ name, descriptionId: 'command.description.model', run: async () => assert.fail('Invalid input dispatched') });
    const registry = new HostCommands(['model', 'modal', 'help'].map(command));
    const issue = (text, expected) => {
        assert.throws(() => registry.prepare(text), error => {
            assert.ok(error instanceof HostCommandInputError);
            assert.deepEqual(error.issue, expected);
            for (const locale of ['en', 'ko'])
                assert.doesNotMatch(commandInputNotice(error.issue, locale, 'Ctrl+P'), /PRIVATE|mdoel|modol/);
            return true;
        });
    };
    for (const name of ['mdoel', 'ㅡㅇㅐㄷㅣ', 'modle', 'modeel'])
        issue('/' + name + ' PRIVATE_ARGUMENT', { kind: 'unknown', suggestion: 'model' });
    issue('/modol PRIVATE_ARGUMENT', { kind: 'unknown' });
    issue('/' + 'x'.repeat(200) + ' PRIVATE_ARGUMENT', { kind: 'unknown' });
    issue('/help PRIVATE_ARGUMENT', { kind: 'arguments', command: 'help' });
    issue('/help\nPRIVATE_ARGUMENT', { kind: 'multiline' });
    assert.equal(registry.prepare('//PRIVATE_ARGUMENT'), undefined);
    await assert.rejects(registry.execute('/mdoel PRIVATE_ARGUMENT', 'A'), error => error.issue?.suggestion === 'model');
});

test('command-specific grammar rejects input before dispatch and preserves valid arguments', async () => {
    const calls = [];
    const registry = new HostCommands([{ name: 'model', descriptionId: 'command.description.model',
        argumentHint: '[provider/model]', acceptsArgument: text => /^fixture\/.+$/u.test(text),
        run: async (argument, target) => { calls.push({ argument, target }); } }]);
    await assert.rejects(registry.execute('/model PRIVATE_ARGUMENT', 'A'), error => {
        assert.deepEqual(error.issue, { kind: 'usage', syntax: '/model [provider/model]' });
        assert.doesNotMatch(commandInputNotice(error.issue, 'ko', 'Ctrl+P'), /PRIVATE_ARGUMENT/);
        return true;
    });
    assert.deepEqual(calls, []);
    await registry.execute('/model fixture/path/to/model', 'A');
    await registry.execute('/model', 'B');
    assert.deepEqual(calls, [{ argument: 'fixture/path/to/model', target: 'A' }, { argument: '', target: 'B' }]);
});

test('original autocomplete confirmation admits a bare host command without native draft clearing', async () => {
    const editor = hostEditor([{name:'model',descriptionId:'command.description.model',run:async()=>{}}]);
    editor.handleInput('/mod');
    await completionReady(editor);
    assert.equal(handleHostEditorConfirmation(editor, '\r', [{ name: 'model' }]), true);
    assert.equal(editor.getExpandedText(), '/model ');
    assert.equal(editor.isShowingAutocomplete(), false);
});

test('localized description discovery inserts a canonical command without executing it on the same Enter', async () => {
    for (const [locale, query, name] of [['en','/Exit','quit'],['ko','/종료','quit'],['ko','/설정','settings']]) {
        let dispatches = 0;
        const commands = [
            {name:'quit',descriptionId:'command.description.quit',run:async()=>{dispatches++;}},
            {name:'settings',descriptionId:'command.description.settings',run:async()=>{dispatches++;}},
        ];
        const registry = new HostCommands(commands), editor = hostEditor(commands,locale);
        let changed;
        editor.onChange = text => { changed = text; };
        editor.handleInput(query);
        await completionReady(editor);
        if (handleHostEditorConfirmation(editor, '\r', commands)) await registry.execute(editor.getExpandedText(), 'A');
        assert.equal(dispatches, 0, query);
        assert.equal(editor.getExpandedText(), '/' + name + ' ');
        assert.equal(changed, '/' + name + ' ');
        assert.equal(editor.isShowingAutocomplete(), false);
        assert.equal(handleHostEditorConfirmation(editor, '\r', commands), true);
        await registry.execute(editor.getExpandedText(), 'A');
        assert.equal(dispatches, 1);
    }
});

test('separate confirmation saves once, preserves suffixes and never acts as a submission', async () => {
    const commands = [{name:'model',descriptionId:'command.description.model',argumentHint:'[provider/model]',
        getArgumentCompletions:()=>[{value:'owned/alpha',label:'owned/alpha'}],run:async()=>assert.fail('Unexpected dispatch')}];
    for (const config of [
        {bindings:{'tui.input.submit':'super+enter'},confirm:'\r',submit:'\x1b[13;9u'},
        {bindings:{'tui.select.confirm':'ctrl+shift+enter'},confirm:'\x1b[13;6u',submit:'\r'},
    ]) {
        for (const source of ['/mod','/model owned/a','/mod tail']) {
            const editor = hostEditor(commands,'en',config.bindings);
            let stored, writes = 0;
            editor.onChange = text => {stored = text; writes++;};
            editor.handleInput(source);
            if (source.endsWith(' tail')) {
                for (let i=0;i<5;i++) editor.handleInput('\x1b[D');
                editor.handleInput('\t');
            }
            await completionReady(editor);
            writes = 0;
            assert.equal(handleHostEditorConfirmation(editor,config.confirm,commands),false);
            assert.equal(writes,1,source);
            const expected = source.endsWith(' tail')?'/model  tail':source.includes(' ')?'/model owned/alpha':'/model ';
            assert.equal(stored,expected);
            assert.equal(editor.getExpandedText(),expected);
            assert.equal(editor.isShowingAutocomplete(),false);
            if (source.endsWith(' tail')) assert.deepEqual(editor.getCursor(),{line:0,col:7});
            assert.equal(handleHostEditorConfirmation(editor,config.submit,commands),true);
            assert.equal(writes,1);
        }
    }
});

test('a failed draft notification restores the original callback and cannot become a submission', async () => {
    const commands=[{name:'model',descriptionId:'command.description.model',argumentHint:'[provider/model]',
        getArgumentCompletions:()=>[{value:'owned/alpha',label:'owned/alpha'}],run:async()=>assert.fail('Unexpected dispatch')}];
    for(const source of ['/mod','/model owned/a']) {
        const editor=hostEditor(commands);
        editor.handleInput(source);
        await completionReady(editor);
        let writes=0;
        const failure=()=>{writes++;throw Error('Controlled draft write failure');};
        editor.onChange=failure;
        assert.throws(()=>handleHostEditorConfirmation(editor,'\r',commands),/Controlled draft write failure/);
        assert.equal(editor.onChange,failure);
        assert.equal(writes,1);
    }
});

test('description suggestions preserve exact completion source and never complete arguments or other lines', async () => {
    let locale = 'ko';
    const registry = new HostCommands([{name:'settings',descriptionId:'command.description.settings',run:async()=>assert.fail('Discovery dispatched')}]);
    const provider = registry.autocompleteFor(()=>locale), original = ['/설정'];
    const get = (lines, column = lines[0].length) => provider.getSuggestions(lines,0,column,{signal:new AbortController().signal});
    const found = await get(original);
    assert.equal(found.items[0].value,'settings');
    assert.equal(provider.applyCompletion(original,0,3,found.items[0],found.prefix).lines[0],'/settings ');
    assert.deepEqual(provider.applyCompletion(['/설정x'],0,4,found.items[0],found.prefix),{lines:['/설정x'],cursorLine:0,cursorCol:4});
    locale = 'en';
    assert.deepEqual(provider.applyCompletion(original,0,3,found.items[0],found.prefix),{lines:original,cursorLine:0,cursorCol:3});
    locale = 'ko';
    for (const lines of [['/설정 unwanted'],['/설정','literal'],['//설정'],['/settings @/etc/']]) assert.equal(await get(lines),null);
    assert.equal(await get(['/설정 tail'],3),null);
    assert.equal((await get(['/se'])).items[0].value,'settings');
});
