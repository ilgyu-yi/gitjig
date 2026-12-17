// Terminal rendering treats shell output, summaries, custom messages and
// sign-in prompts as display text while preserving their stored values.
import test from 'node:test';
import assert from 'node:assert/strict';
const sdk = await import('@earendil-works/pi-coding-agent');
sdk.initTheme('dark', false);
const tui = await import('@earendil-works/pi-tui');
const {nativeMessageGroups} = await import('../../dist/ui/native-messages.js');
const {promptText, noticeText} = await import('../../dist/cli/account-interaction.js');

const terminal = {columns: 100, rows: 24, kittyProtocolActive: false, start() {}, stop() {}, async drainInput() {}, write() {}, moveBy() {}, hideCursor() {}, showCursor() {}, clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {}, setProgramStatus() {}};
const screen = new tui.TuiAltScreen(terminal, true);
const payload = 'before\x1b]52;c;ZXZpbA==\x07\x1b[2J\x1b]8;;https://e.example\x07link\x1b]8;;\x07\x08after';
const forbidden = ['\x1b]52;', '\x1b[2J', '\x1b]8;;https://e.example', '\x07', '\x08'];
const timestamp = Date.now();

function rendered(messages) {
    const lines = nativeMessageGroups(messages, screen, '/unused', true).content.render(100);
    return lines.join('\n');
}
function assertClean(text, label) {
    for (const sequence of forbidden) assert.ok(!text.includes(sequence), `${label} shows ${JSON.stringify(sequence)}`);
    const visible = tui.stripTerminalSequences(text);
    assert.match(visible, /before/, label);
    assert.match(visible, /after/, label);
}

test('shell command and output are shown without terminal sequences, keeping their lines', () => {
    const text = rendered([{role: 'bashExecution', command: 'echo one\necho two\nprintf ' + payload, output: 'out ' + payload + '\n10%\r20%\rdone\n',
        exitCode: 0, cancelled: false, truncated: false, timestamp, excludeFromContext: false}]);
    assertClean(text, 'bash');
    const lines = tui.stripTerminalSequences(text).split('\n');
    assert.ok(lines.some(line => /echo one/.test(line) && !/echo two/.test(line)), 'the multi-line command keeps its lines');
    assert.ok(!text.includes('\\u000a'), 'line breaks are not shown as escapes');
    for (const step of ['10%', '20%', 'done']) assert.ok(lines.some(line => line.trim() === step), `progress step ${step} keeps its own line`);
});

test('branch and compaction summaries are shown without terminal sequences', () => {
    for (const message of [
        {role: 'branchSummary', summary: 'Branch ' + payload, fromId: 'entry', timestamp},
        {role: 'compactionSummary', summary: 'Compaction ' + payload, tokensBefore: 100, timestamp},
    ]) {
        const folded = nativeMessageGroups([message], screen, '/unused', false);
        assert.equal(folded.hasToolDetails, true, 'the folded summary exposes the detail shortcut');
        assert.doesNotMatch(folded.content.render(100).join('\n'), /before/);
        assertClean(rendered([message]), message.role);
    }
});

test('a displayed custom message is shown without terminal sequences', () => {
    assertClean(rendered([{role: 'custom', customType: 'note', content: 'Custom ' + payload, display: true, timestamp}]), 'custom string');
    assertClean(rendered([{role: 'custom', customType: 'note', content: [{type: 'text', text: 'Custom ' + payload}], display: true, timestamp}]), 'custom blocks');
});

test('recorded custom labels and saved shell output locations keep their visible identity', () => {
    const customType = 'owner\tlabel';
    const custom = {role: 'custom', customType, content: 'Visible note', display: true, timestamp};
    assert.match(rendered([custom]), /owner\\u0009label/);
    assert.equal(custom.customType, customType);
    const bash = {role: 'bashExecution', command: 'local check', output: 'short retained excerpt',
        exitCode: 0, cancelled: false, truncated: true, timestamp};
    assert.match(rendered([{...bash, fullOutputPath: '/artifacts/log\tfile'}]), /\/artifacts\/log\\u0009file/);
    assert.match(rendered([{...bash, fullOutputError: 'Disk full\bwhile saving'}]), /Disk full while saving/);
    assert.doesNotMatch(rendered([{...bash, truncated: false}]), /Output truncated/);
});

test('tool results that are not folded stay clean (guard)', () => {
    const call = (id, name) => ({role: 'assistant', content: [{type: 'toolCall', id, name, arguments: {path: 'a.txt'}}], timestamp});
    const result = (id, name, isError) => ({role: 'toolResult', toolCallId: id, toolName: name, isError, content: [{type: 'text', text: 'Result ' + payload}], timestamp});
    assertClean(rendered([call('c1', 'conversation_wait'), result('c1', 'conversation_wait', false)]), 'non-file tool');
    assertClean(rendered([call('c2', 'read'), result('c2', 'read', true)]), 'failed read');
});

test('sign-in prompts and notices are cleaned; addresses keep visible escapes', () => {
    const select = promptText({type: 'select', message: 'Choose ' + payload, options: [{id: 'a', label: 'Label ' + payload, description: 'Detail ' + payload}]});
    const notices = [
        noticeText({type: 'auth_url', url: 'https://sign.example/?q=1', instructions: 'Open ' + payload}),
        noticeText({type: 'device_code', verificationUri: 'https://device.example', userCode: 'CODE' + payload}),
        noticeText({type: 'info', message: 'Info ' + payload, links: [{label: 'Help ' + payload, url: 'https://help.example'}]}),
    ];
    for (const [index, text] of [select, promptText({type: 'text', message: 'Name ' + payload}), ...notices].entries()) {
        for (const sequence of forbidden) assert.ok(!text.includes(sequence), `${index} shows ${JSON.stringify(sequence)}`);
        assert.match(text, /before/);
        assert.match(text, /after/);
    }
    assert.match(notices[0], /https:\/\/sign\.example\/\?q=1/);
    const escaped = noticeText({type: 'auth_url', url: 'https://sign.example/\x1b]52;x\x07'});
    assert.ok(!escaped.includes('\x1b') && !escaped.includes('\x07'));
    assert.match(escaped, /https:\/\/sign\.example\/\\u001b\]52;x\\u0007/);
});
