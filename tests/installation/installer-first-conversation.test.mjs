import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {checkout, inventory, offlineSourceInstallation} from './offline-source-fixture.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';

test('offline Korean installer hands off from optional runtime to an unsent first conversation', {timeout: sourceTimeoutMs.firstConversation}, async t => {
    // After the initial installation, the terminal performs another full
    // installation and opens setup and the first conversation.
    const terminalSeconds = sourceTimeoutMs.firstConversationTerminal / 1000;
    const f = await offlineSourceInstallation(t, 'installer-handoff');
    const initialOutput = f.invocations.find(entry => entry.label === 'install').out;
    assert.doesNotMatch(initialOutput, /Prepare a Docker\/Colima|Launch gitjig now/u);

    const {uiText} = await import(pathToFileURL(path.join(f.payload, 'dist/ui/i18n.js')));
    const text = key => uiText('ko', key);
    const installer = path.join(f.source, 'install.mjs');
    const observer = pathToFileURL(path.join(checkout, 'tests/ui/inspection-pty-observer.mjs')).href;
    const npm = await fs.realpath(path.join(path.dirname(process.execPath), 'npm'));
    const guard = path.join(f.root, 'handoff-guard.mjs');

    // The parent runs real offline npm and the two exact installed terminal entries.
    // The installed children admit only their own imports and the read-only screen observer.
    await fs.writeFile(guard, `import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import {pathToFileURL} from 'node:url';
import {registerHooks, syncBuiltinESMExports} from 'node:module';
const {command, prefix, installer, source, npm, observer, cache, root} = JSON.parse(process.env.GITJIG_HANDOFF);
const role = process.env.GITJIG_HANDOFF_ROLE || 'installer';
const calls = [], denied = [], imports = [];
const deny = category => {denied.push(category); throw Error('Unexpected installer handoff effect: ' + category);};
const denyNetwork = () => deny('network');
globalThis.fetch = http.request = http.get = https.request = https.get = denyNetwork;
net.connect = net.createConnection = tls.connect = net.Socket.prototype.connect = denyNetwork;
const {spawn, spawnSync} = cp;
for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[key] = () => deny(key);
const versionEntry = entry => {
    const relative = path.relative(path.join(prefix, 'lib/gitjig-versions'), entry).split(path.sep);
    return /^[a-f0-9-]{36}$/u.test(relative[0]) && relative.slice(1).join('/') === 'lib/node_modules/gitjig/dist/cli/entry.js';
};
process.on('exit', () => {
    fs.writeFileSync(path.join(root, role + '.trace.json'), JSON.stringify({calls, denied, imports}));
    if (denied.length && !process.exitCode) process.exitCode = 1;
});
if (role === 'installer') {
    if (process.argv[1] !== installer) deny('installer identity');
    cp.spawnSync = (binary, args, options) => {
        if (binary !== process.execPath) return deny('synchronous binary');
        if (args[0] === npm) {
            const phase = args[1];
            const environment = options.env;
            if (options.cwd !== source || environment.npm_config_offline !== 'true' || environment.npm_config_cache !== cache ||
                environment.npm_config_userconfig !== path.join(root, 'empty-npmrc') || environment.npm_config_globalconfig !== path.join(root, 'empty-global-npmrc') ||
                (phase === 'run' ? args.length !== 3 || args[2] !== 'build' : !['ci', 'pack', 'install'].includes(phase) || !args.includes('--ignore-scripts'))) return deny('npm admission');
            calls.push({kind: 'npm', phase});
        } else {
            if (args.length !== 2 || args[1] !== '--version' || !versionEntry(args[0])) return deny('version admission');
            calls.push({kind: 'version', entry: args[0]});
        }
        return spawnSync(binary, args, options);
    };
    cp.spawn = (binary, args, options) => {
        const entry = fs.realpathSync(command);
        if (!versionEntry(entry) || binary !== process.execPath || args.length !== 1 || options.detached || options.stdio !== 'inherit') return deny('terminal admission');
        const payload = path.resolve(path.dirname(entry), '../..');
        const kind = args[0] === path.join(payload, 'runtime/setup.mjs') ? 'helper' : args[0] === entry ? 'application' : null;
        if (!kind) return deny('terminal entry');
        const child = spawn(binary, ['--import', import.meta.url, ...args], {
            ...options, env: {...options.env, GITJIG_HANDOFF_ROLE: kind, GITJIG_HANDOFF_PAYLOAD: payload},
        });
        const receipt = {kind, entry: args[0], pid: child.pid};
        calls.push(receipt);
        child.on('close', (status, signal) => Object.assign(receipt, {status, signal}));
        return child;
    };
} else {
    const base = pathToFileURL(process.env.GITJIG_HANDOFF_PAYLOAD + '/').href;
    let usedObserver = false;
    registerHooks({resolve(specifier, context, next) {
        const result = next(specifier, context);
        if (result.url.startsWith('file:') && !result.url.startsWith(base)) {
            if (role !== 'application' || result.url !== observer || context.parentURL !== import.meta.url || usedObserver)
                return deny('foreign import ' + result.url);
            usedObserver = true;
        }
        if (imports.length >= 8192) return deny('import trace limit');
        imports.push(result.url);
        return result;
    }});
}
syncBuiltinESMExports();
if (role === 'application') await import(observer);
`, {mode: 0o600});

    const scenario = path.join(f.root, 'interactive.json'), output = scenario + '.terminal', observation = scenario + '.frame';
    const database = path.join(f.home, 'state/controller.sqlite');
    const draft = '다음에 무엇을 하면 좋을지 알려 주세요.';
    const noWork = ['projects', 'works', 'runs', 'conversation_inputs', 'budgets', 'goals', 'sources'].map(table => ({sql: 'SELECT COUNT(*) AS n FROM ' + table, rows: [[0]]}));
    const launch = '검증된 설치본으로 지금 gitjig를 실행할까요? [예/아니요, 기본: 예]:';
    const steps = [
        {wait: '3 취소', send: '3\r'},
        {wait: launch, send: '네\r'},
        {wait: 'Ctrl+G', frame: {editorFocused: true, draft: '', contains: [text('model.unselected')]}, queries: noWork, send: draft + '\r'},
        {wait: text('ready.loginNext'), frame: {editorFocused: false, draft, contains: [text('ready.loginNext')]}, queries: noWork, send: '\x1b'},
        {wait: '', frame: {editorFocused: true, draft, contains: [draft]}, queries: noWork, send: '\x07q'},
    ];
    await fs.writeFile(scenario, JSON.stringify({
        command: [process.execPath, '--import', guard, installer, '--prefix', f.prefix, '--setup-runtime'],
        cwd: f.cwd,
        env: {...f.env, LANG: 'ko_KR.UTF-8', LC_ALL: 'ko_KR.UTF-8',
            npm_config_cache: f.cache, npm_config_offline: 'true', npm_config_update_notifier: 'false',
            npm_config_userconfig: path.join(f.root, 'empty-npmrc'), npm_config_globalconfig: path.join(f.root, 'empty-global-npmrc'),
            npm_config_logs_dir: path.join(f.root, 'npm-logs'),
            GITJIG_HANDOFF: JSON.stringify({command: f.command, prefix: f.prefix, installer, source: f.source, npm, observer, cache: f.cache, root: f.root}),
            GITJIG_RESULT_OBSERVATION: observation},
        columns: 80, rows: 30, steps, output, observation, database, timeoutSeconds: terminalSeconds, noForceKill: true, gracefulShutdownSeconds: 12,
    }), {mode: 0o600});
    const result = JSON.parse(await f.run('/usr/bin/python3', [path.join(checkout, 'tests/cli/fork-ui-pty.py'), scenario], 'interactive', {timeout: terminalSeconds * 1000 + 17_000}));
    assert.deepEqual([result.exitCode, result.stages, result.terminalRestored, result.alternateEntered, result.alternateExited], [0, steps.length, true, true, true]);
    const transcript = await fs.readFile(output, 'utf8');
    const ordered = ['첫 대화: 하고 싶은 일을 입력하세요.', '3 취소', text('runtime.install.notSaved'), launch, '\x1b[?1049h', '\x1b[?1049l', '제거:', '보관된 프로그램 버전:'];
    let previous = -1;
    for (const cue of ordered) {
        const current = transcript.indexOf(cue);
        assert.ok(current > previous, 'Missing or out-of-order installer handoff: ' + cue);
        previous = current;
    }
    assert.ok(!transcript.includes(text('runtime.install.saved')));
    const entry = await fs.realpath(f.command);
    const payload = path.resolve(path.dirname(entry), '../..');
    assert.notEqual(payload, f.payload);
    const trace = async role => JSON.parse(await fs.readFile(path.join(f.root, role + '.trace.json'), 'utf8'));
    const parent = await trace('installer');
    assert.deepEqual(parent.denied, []);
    assert.deepEqual(parent.calls.filter(call => call.kind === 'npm').map(call => call.phase), ['ci', 'run', 'pack', 'install']);
    assert.deepEqual(parent.calls.filter(call => call.kind === 'version').map(call => call.entry), [entry, entry]);
    const children = parent.calls.filter(call => call.kind === 'helper' || call.kind === 'application');
    assert.deepEqual(children.map(({kind, entry, status, signal}) => ({kind, entry, status, signal})), [
        {kind: 'helper', entry: path.join(payload, 'runtime/setup.mjs'), status: 0, signal: null},
        {kind: 'application', entry, status: 0, signal: null},
    ]);
    for (const {kind, pid} of children) {
        assert.throws(() => process.kill(pid, 0), {code: 'ESRCH'});
        const child = await trace(kind);
        assert.deepEqual(child.denied, []);
        assert.ok(child.imports.includes(pathToFileURL(path.join(payload, 'dist/ui/i18n.js')).href));
        if (kind === 'application') assert.ok(child.imports.includes(pathToFileURL(path.join(payload, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href));
    }
    const db = new DatabaseSync(database, {readOnly: true});
    try {
        assert.deepEqual(db.prepare('SELECT project FROM conversations').all().map(row => row.project), [null]);
        assert.deepEqual(db.prepare('SELECT draft FROM conversation_views').all().map(row => row.draft), [draft]);
        for (const {sql} of noWork) assert.equal(db.prepare(sql).get().n, 0);
    } finally { db.close(); }
    for (const config of ['auth.json', 'startup.json', 'models.json']) await assert.rejects(fs.access(path.join(f.home, 'config', config)), {code: 'ENOENT'});
    assert.deepEqual(await inventory(f.payload), f.payloadBefore);
    await f.assertCurrent();
    assert.equal(f.groups.size, 0);
    f.pass();
});
