import test from 'node:test';
import assert from 'node:assert/strict';
import {getKeybindings, KeybindingsManager, setKeybindings, stripTerminalSequences, TUI_KEYBINDINGS, truncateToWidth, visibleWidth} from '@earendil-works/pi-tui';
import {entryIssues, entrySetupSummary, isCommandDraft, isPlainRequest} from '../../dist/ui/entry-guidance.js';
import {ConversationActivity} from '../../dist/ui/conversation-activity.js';
import {uiText} from '../../dist/ui/i18n.js';
import {displayKeys} from '../../dist/ui/command-key.js';

const idle = {state: 'IDLE', projectId: null};
const setup = {runtime: false, bridge: false, managed: false};
const unbound = {kind: 'unbound', reason: 'unselected', revision: 0};
const managed = {kind: 'managed', provider: 'local fixture', modelId: 'owner-model', thinkingLevel: 'off', revision: 1};

test('ordinary setup causes remain machine-readable and only a runtime cause offers direct runtime repair', () => {
    for (const locale of ['en', 'ko']) {
        const issues = entryIssues({...idle, projectId: 'P'}, unbound, setup, locale);
        assert.deepEqual(issues.map(({kind, cause, repair}) => [kind, cause, repair]), [
            ['setup', 'model', undefined], ['setup', 'runtime', 'runtime'],
        ]);
        for (const issue of issues) {
            const explicit = {...issue, message: 'unrelated diagnostic literal'};
            assert.equal(entrySetupSummary(explicit, locale), uiText(locale, 'entrySetup.' + issue.cause));
        }
        const unavailable = entryIssues({...idle, state: 'UNKNOWN'}, unbound, setup, locale);
        assert.deepEqual(unavailable.map(issue => issue.kind), ['recovery']);
        assert.equal(entrySetupSummary(unavailable[0], locale), unavailable[0].message);
        assert.deepEqual(entryIssues({...idle, state: 'RUNNING'}, unbound, setup, locale), []);
    }
});

test('full account diagnostic offers a valid command for the exact selected provider', () => {
    for (const locale of ['en', 'ko']) {
        const missing = {...setup, account: 'missing'};
        const [named] = entryIssues(idle, managed, missing, locale);
        const [single] = entryIssues(idle, {...managed, provider: 'local'}, missing, locale);
        assert.equal(named.cause, 'account');
        assert.equal(single.cause, 'account');
        assert.equal(entrySetupSummary(named, locale), uiText(locale, 'entrySetup.account', {provider: '"local fixture"'}));
        assert.match(named.message, /\/login$/u);
        assert.match(single.message, /\/login local$/u);
        assert.equal(entryIssues(idle, managed, {...setup, account: 'unavailable'}, locale)[0].cause, 'config');
        assert.deepEqual(entryIssues(idle, managed, {...setup, account: 'present'}, locale), []);
    }
});

test('command text, an escaped slash and blank editor text retain distinct submit meanings', () => {
    assert.deepEqual(['', '  ', ' /ready', '/unknown', '//literal slash', '!printf', '  question  '].map(text =>
        [isCommandDraft(text), isPlainRequest(text)]), [
        [false, false], [false, false], [true, false], [true, false], [false, true], [false, false], [false, true],
    ]);
});

test('terminal Goal status keeps its focus-owned composer action through a narrow, long binding', () => {
    const previous = getKeybindings();
    const keys = ['ctrl+alt+shift+f10', 'ctrl+alt+shift+f11', 'ctrl+alt+shift+f12'];
    const activity = new ConversationActivity(() => {});
    setKeybindings(new KeybindingsManager(TUI_KEYBINDINGS, {'tui.input.submit': keys}));
    try {
        const width = 32, submit = displayKeys(keys), context = uiText('en', 'task.goal.CANCELLED');
        const displayedContext = stripTerminalSequences(truncateToWidth(context, width, '…'));
        const stripSpace = value => value.replace(/\s/gu, '');
        let keyOwner = 'composer';
        const options = {context, entryAction: 'message', editorKeyOwner: () => keyOwner};
        const visible = () => activity.render(width).map(stripTerminalSequences);
        const checkAction = label => {
            const lines = visible();
            assert.ok(lines.every(line => visibleWidth(line) <= width));
            assert.equal(lines[0].trim(), displayedContext);
            assert.ok(stripSpace(lines.join('')).includes(stripSpace(label)));
        };
        activity.update('IDLE', {...options, setupNeeded: true, setupHandoff: true});
        checkAction(uiText('en', 'activity.setupShort', {submit}));
        activity.update('IDLE', options);
        checkAction(uiText('en', 'activity.ready', {submit}));
        for (const owner of [undefined, 'completion']) {
            keyOwner = owner;
            assert.deepEqual(visible().map(line => line.trim()), [displayedContext]);
        }
        keyOwner = 'composer';
        activity.update('IDLE', {entryAction: 'message', editorKeyOwner: () => keyOwner});
        assert.ok(stripSpace(visible().join('')).includes(stripSpace(uiText('en', 'activity.ready', {submit}))));
    } finally {
        setKeybindings(previous);
        activity.dispose();
    }
});

test('required input, retained requests, errors and physical state take precedence over the submit hint', () => {
    const activity = new ConversationActivity(() => {});
    const context = uiText('en', 'task.goal.CANCELLED');
    const plain = {context, entryAction: 'message', editorKeyOwner: () => 'composer'};
    const options = {...plain, setupNeeded: true, setupHandoff: true};
    try {
        for (const [state, overrides, label] of [
            ['IDLE', {entryAction: undefined}, context],
            ['IDLE', {inputNeeded: true}, uiText('en', 'activity.inputNeeded')],
            ['IDLE', {pending: true}, uiText('en', 'activity.retained')],
            ['IDLE', {error: 'Inspect the original failure'}, 'Inspect the original failure'],
            ['UNKNOWN', {}, uiText('en', 'activity.unknown')],
            ['WAITING', {waitingStatus: 'Await original owner'}, 'Await original owner'],
        ]) {
            activity.update(state, {...options, ...overrides});
            const result = activity.render(80).map(stripTerminalSequences).join('\n');
            assert.ok(result.includes(label));
            assert.doesNotMatch(result, /Enter/iu);
        }
        const outcome = {status: 'delivered', cleanup: 'unknown'};
        activity.update('IDLE', {...plain, context: null, outcome});
        const shown = activity.render(80).map(stripTerminalSequences).join('\n');
        assert.ok(shown.includes(uiText('en', 'response.cleanup', {cleanup: outcome.cleanup})));
        assert.doesNotMatch(shown, /Enter/iu);
    } finally {activity.dispose();}
});
