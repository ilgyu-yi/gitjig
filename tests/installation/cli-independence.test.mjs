// Fresh immutable installed entry. Original APIs/codec, only synthetic localhost responses.
import { bundleCaseMs, bundleTimeoutMs } from './bundle-timeouts.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { inventoryTree, assetIdentity } from '../../dist/installation/tree.js';

const repo = fileURLToPath(new URL('../../', import.meta.url)),
    sha = bytes => createHash('sha256').update(bytes).digest('hex');

const scenario = bundleCaseMs({ activations: 1, actions: 20, terminals: 3 });

test('fresh immutable installed CLI owns accounts models setup and resumed original-codec UI', { timeout: scenario }, async () => {
    const buildFile = process.env.GITJIG_CLI_FINAL_BUILD_RECEIPT;
    assert.ok(buildFile, 'Explicit frozen final bundle receipt required');
    const built = JSON.parse(await fs.readFile(buildFile, 'utf8')),
        bundle = built.destination,
        manifest = JSON.parse(await fs.readFile(path.join(bundle, 'bundle.json'), 'utf8'));
    assert.equal(sha(await fs.readFile(path.join(bundle, 'bundle.json'))), built.manifestSha256);
    assert.deepEqual(await inventoryTree(path.join(bundle, 'payload')), manifest.assets);
    const root = await temporaryDirectory('final-installed'),
        home = path.join(root, 'app'),
        project = path.join(root, 'project'),
        launcher = path.join(home, 'gitjig'),
        started = performance.now(),
        deadline = started + scenario - bundleTimeoutMs.action,
        invocations = [],
        ptyPids = [],
        requests = [],
        sockets = new Set();
    let server, failure, receipt;
    console.log('Retained final installed world: ' + root);
    for (const name of ['project', 'user', 'stock', 'agent', 'agent/home', 'host', 'native-account']) await fs.mkdir(path.join(root, name), { recursive: true, mode: 0o700 });
    await fs.mkdir(path.join(project, '.pi/extensions'), { recursive: true });
    await fs.writeFile(path.join(project, 'context.txt'), 'OWNED_CONTEXT_COMPLETION_ONLY');
    const canary = path.join(project, '.pi/extensions/canary.mjs'), marker = path.join(root, 'MUST_NOT_EXECUTE');
    await fs.writeFile(canary, 'import fs from"node:fs";fs.writeFileSync(' + JSON.stringify(marker) + ',"UNSELECTED_RESOURCE");', { mode: 0o600 });
    const stockSettings = path.join(root, 'stock/settings.json'),
        stockAuth = path.join(root, 'stock/auth.json'),
        stockProject = path.join(project, '.pi/settings.json');
    let stockBytes = '{"defaultProvider":"STOCK_WRONG","defaultModel":"WRONG","theme":"light"}';
    await fs.writeFile(stockSettings, stockBytes, { mode: 0o600 });
    await fs.writeFile(stockProject, stockBytes, { mode: 0o600 });
    const stockAuthBytes = '{"openai":{"type":"api_key","key":"DUMMY_STOCK_UNSELECTED"}}';
    await fs.writeFile(stockAuth, stockAuthBytes, { mode: 0o600 });
    const env = {
        PATH: '/usr/bin:/bin', HOME: path.join(root, 'user'), USER: 'owned', LOGNAME: 'owned',
        LANG: 'C.UTF-8', TERM: 'xterm-256color', SHELL: '/bin/sh',
        PI_CODING_AGENT_DIR: path.join(root, 'stock'),
        PI_CODING_AGENT_SESSION_DIR: path.join(root, 'stock'),
        NODE_OPTIONS: '--import=' + new URL('file://' + canary).href, NODE_PATH: project,
        PI_PACKAGE_DIR: project, OPENAI_API_KEY: 'DUMMY_AMBIENT_UNSELECTED'
    };
    const run = async (binary, args, label, { expected = 0, timeout = bundleTimeoutMs.action, environment = env } = {}) => {
        timeout = Math.min(timeout, deadline - performance.now());
        assert.ok(timeout > 0, 'Final operation deadline; no further child');
        await fs.writeFile(path.join(root, label + '.invocation.json'), JSON.stringify({ binary, args, environment, cwd: project }));
        timeout = Math.min(timeout, deadline - performance.now());
        assert.ok(timeout > 0);
        const child = spawn(binary, args, { cwd: project, env: environment, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '', bytes = 0, expired = false, overflow = false;
        const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
        const timer = setTimeout(() => {
            expired = true;
            stop();
        }, timeout);
        child.stdout.on('data', b => {
            bytes += b.length;
            if (bytes > 1048576) {
                overflow = true;
                stop();
            } else out += b;
        });
        child.stderr.on('data', b => {
            bytes += b.length;
            if (bytes > 1048576) {
                overflow = true;
                stop();
            } else err += b;
        });
        let result;
        try {
            result = await new Promise((resolve, reject) => {
                child.once('error', reject);
                child.once('close', (code, signal) => resolve({ code, signal }));
            });
        } finally { clearTimeout(timer); }
        const row = { label, pid: child.pid, ...result, expired, overflow, out, err };
        invocations.push(row);
        await fs.writeFile(path.join(root, label + '.result.json'), JSON.stringify(row));
        assert.equal(expired, false, err);
        assert.equal(overflow, false);
        assert.equal(result.signal, null);
        assert.equal(result.code, expected, err);
        return out;
    };
    const cli = async (args, label, options) => JSON.parse(await run(launcher, args, label, options));
    const dbRead = action => {
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try { return action(db); } finally { db.close(); }
    },
        snapshot = () => dbRead(db => Object.fromEntries([
            'conversations', 'conversation_state', 'conversation_inputs', 'conversation_views', 'works',
            'runs', 'budgets', 'capacity_leases', 'obligations', 'conversation_relations',
            'interaction_view'
        ].map(table => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()])));
    const pty = async (label, words, steps, options = {}) => {
        const file = path.join(root, label + '.json'), pidFile = file + '.pid';
        await fs.writeFile(file, JSON.stringify({
            command: [launcher, ...words],
            env,
            steps,
            timeoutSeconds: bundleTimeoutMs.session / 1000,
            peerTimeoutSeconds: bundleTimeoutMs.action / 1000,
            database: path.join(home, 'state/controller.sqlite'),
            output: file + '.terminal',
            pidFile,
            ...options
        }), { mode: 0o600 });
        const result = JSON.parse(await run('/usr/bin/python3', [path.join(repo, 'tests/cli/managed-ui-pty.py'), file], label, { timeout: bundleTimeoutMs.driver }));
        ptyPids.push(Number(await fs.readFile(pidFile, 'utf8')));
        assert.equal(result.exitCode, 0);
        assert.equal(result.stages, steps.length);
        assert.equal(result.terminalRestored, true);
        assert.equal(result.alternateEntered, true);
        assert.equal(result.alternateExited, true);
        return file;
    };
    try {
        const activated = JSON.parse(await run(path.join(bundle, 'install'), ['activate', '--home', home, '--bundle', bundle], 'activate', { timeout: bundleTimeoutMs.activation }));
        assert.equal(activated.active, true);
        assert.equal(activated.payloadId, built.payloadId);
        assert.equal(activated.installedHandshake, 'passed');
        const database = path.join(home, 'state/controller.sqlite'),
            readDatabase = () => fs.readFile(database).catch(error => {
                if (error.code === 'ENOENT') return undefined;
                throw error;
            }),
            beforeBare = await readDatabase();
        assert.match(await run(launcher, [], 'bare-nonterminal'), /auth login/);
        assert.deepEqual(await readDatabase(), beforeBare);
        await assert.rejects(fs.access(path.join(root, 'user/.gitjig')), { code: 'ENOENT' });
        const payload = path.join(home, 'versions', built.payloadId), node = path.join(home, 'bootstrap/node');
        assert.equal(sha(await fs.readFile(node)), manifest.platform.sha256);
        const identity = await cli(['--version'], 'version');
        assert.equal(identity.application, 'gitjig');
        assert.equal(identity.piSdkVersion, '1.6.1');
        assert.match(await run(launcher, ['--help'], 'help'), /auth login/);
        await cli(['auth', 'status'], 'auth-initial');
        await cli(['setup', 'inspect'], 'setup-empty');
        await cli(['project', 'register', '--id', 'CONTEXT', '--root', project], 'project');
        // Only the original local API-key method is selected; no OAuth/service login.
        const secretFile = path.join(root, 'synthetic-key.private'),
            secret = 'DUMMY_FINAL_MASKED_' + sha(Buffer.from(root)).slice(0, 20);
        await fs.writeFile(secretFile, secret, { mode: 0o600 });
        // A raw Escape followed by Enter can be decoded as Alt+Enter in one PTY write.
        const submit = text => text + '\u001b[27u\r';
        const authTerminal = await pty('accounts', ['conversation', 'ui', '--project', 'CONTEXT'], [
            { wait: 'Model: not selected', send: '@context\t' }, { wait: 'context.txt', assertDraft: '@context.txt ', send: submit('\u0015/copy') },
            { wait: 'No assistant text to copy', assertDraft: '/copy', send: submit('\u0015/login openai api_key') },
            { wait: 'Secret input (hidden)', sendSecret: true }, { wait: '••••', assertStored: false, send: '\r' },
            { wait: 'Sign-in saved', assertStored: true, probePeer: true, send: submit('/accounts') }, { wait: 'Saved credential: API key', assertStored: true, send: '\r' },
            { wait: 'INPUT · ', send: submit('/logout openai') }, { wait: 'Saved sign-in removed', assertStored: false, send: submit('/login openai') },
            { wait: 'Login method', send: '\u001b' }, { wait: 'Command cancelled · draft kept', assertDraft: '/login openai', send: submit('\u0015/login openai api_key') },
            { wait: 'Secret input (hidden)', sendSecret: true }, { wait: '••••', assertStored: false, send: '\u001b' },
            {
                wait: 'Sign in cancelled · stored credential: none',
                assertDraft: '/login openai api_key',
                assertStored: false,
                send: submit('\u0015/quit')
            },
        ], {
            secretFile,
            authFile: path.join(home, 'config/auth.json'),
            expectedInputs: 0,
            peerCommand: [launcher, 'auth', 'status'],
            peerFile: path.join(root, 'account-peer.json')
        });
        assert.equal((await fs.readFile(authTerminal + '.terminal')).includes(Buffer.from(secret)), false);
        const peer = JSON.parse(await fs.readFile(path.join(root, 'account-peer.json'), 'utf8'));
        assert.equal(peer.code, 2);
        assert.throws(() => process.kill(peer.pid, 0), error => error.code === 'ESRCH');
        await cli(['auth', 'status'], 'auth-after');
        server = http.createServer(async (req, res) => {
            try {
                const chunks = [];
                let size = 0;
                for await (const part of req) {
                    size += part.length;
                    if (size > 1048576) throw Error('Installed request bound');
                    chunks.push(part);
                }
                const body = JSON.parse(Buffer.concat(chunks));
                if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || requests.length >= 2) throw Error('Unallocated installed request');
                if (req.headers.authorization !== 'Bearer DUMMY_LOOPBACK_ONLY') throw Error('Wrong installed credential source');
                const ordinal = requests.length + 1;
                requests.push({ ordinal, model: body.model, reasoning: body.reasoning_effort, messages: body.messages, authorizationMatched: true });
                res.writeHead(200, { 'content-type': 'text/event-stream' });
                const frame = (delta, finish_reason = null) => ({
                    id: 'installed-' + ordinal,
                    object: 'chat.completion.chunk',
                    created: 1,
                    model: body.model,
                    choices: [{ index: 0, delta, finish_reason }]
                });
                res.write('data: ' + JSON.stringify(frame({ role: 'assistant', content: 'INSTALLED_ORIGINAL_REPLY_' + ordinal })) + '\n\n');
                res.write('data: ' + JSON.stringify(frame({}, 'stop')) + '\n\n');
                res.end('data: [DONE]\n\n');
            } catch (error) {
                requests.push({ unexpected: true, error: String(error) });
                res.destroy(error);
            }
        });
        server.on('connection', socket => {
            sockets.add(socket);
            socket.on('close', () => sockets.delete(socket));
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const configFile = path.join(root, 'models.private.json');
        await fs.writeFile(configFile, JSON.stringify({
            providers: {
                'installed-fixture': {
                    api: 'openai-completions',
                    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
                    apiKey: 'DUMMY_LOOPBACK_ONLY',
                    models: [
                        { id: 'alpha', reasoning: true, compat: { supportsReasoningEffort: true }, contextWindow: 8192, maxTokens: 256 },
                        { id: 'beta', reasoning: false, contextWindow: 8192, maxTokens: 256 }
                    ]
                }
            }
        }), { mode: 0o600 });
        await cli(['models', 'configure', '--file', configFile], 'configure');
        await cli(['models', 'default', '--provider', 'installed-fixture', '--model', 'alpha'], 'default');
        await cli(['settings', 'set', '--key', 'defaultThinkingLevel', '--value', '"high"'], 'thinking');
        await cli(['models', 'scope', '--patterns', '["installed-fixture/alpha:high","installed-fixture/beta"]'], 'scope');
        await cli(['models', 'role-set', '--role', 'reviewer', '--provider', 'installed-fixture', '--model', 'beta'], 'role');
        const roles = await cli(['models', 'roles'], 'roles');
        assert.equal(roles.find(row => row.role === 'reviewer').selection.modelId, 'beta');
        await pty('first', [], [
            // The account session can leave a selected model. Select the loopback model explicitly.
            { wait: 'INPUT · Project CONTEXT', send: submit('/model installed-fixture/alpha') },
            { wait: 'Model: alpha', send: 'INSTALLED_FIRST_USER\r' },
            { wait: 'Runtime setup · staged values', assertDraft: 'INSTALLED_FIRST_USER', expectedInputs: 0, send: '\u001b' },
            {
                wait: 'Setup needed · Enter for options',
                assertDraft: 'INSTALLED_FIRST_USER',
                expectedInputs: 0,
                send: submit('\u0015/new root')
            },
            { wait: 'Independent conversation opened · unbound', send: 'INSTALLED_FIRST_USER\r' },
            { wait: 'INSTALLED_ORIGINAL_REPLY_1', waitIdle: true, send: submit('/settings editorPaddingX 2') },
            { wait: 'Saved application preference: editorPaddingX', send: submit('/reload') },
            { wait: 'Application presentation reloaded', send: submit('/session') },
            { wait: 'Gitjig session · page', send: '\r' },
            { wait: 'INPUT ·', assertDraft: '', expectedInputs: 1, send: submit('/tree') },
            { wait: 'Session Tree', send: '\u001b' },
            {
                wait: 'Command cancelled · draft kept',
                assertDraft: '/tree',
                expectedInputs: 1,
                send: submit('\u0015/name INSTALLED_ROOT')
            },
            { wait: 'Conversation name saved', send: submit('/quit') }
        ]);
        const first = snapshot(), mainRun = first.runs.find(row => JSON.parse(row.data).kind === 'ordinary-conversation');
        assert.ok(mainRun);
        assert.equal(mainRun.phase, 'SETTLED');
        assert.equal(JSON.parse(mainRun.data).outcome, 'delivered');
        const cid = JSON.parse(mainRun.data).conversation,
            history = first.conversations.find(row => row.id === cid).history,
            oldHistory = await fs.readFile(history);
        await fs.writeFile(path.join(root, 'first-history.jsonl'), oldHistory);
        // Save fixed bridge context, then prove compatible direct execution survives it.
        const native = await fs.realpath(path.join(payload, 'node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude')),
            nativeSha = sha(await fs.readFile(native));
        await fs.writeFile(path.join(root, 'agent/claude-bridge.json'), '{"askClaude":{"enabled":false},"provider":{"strictMcpConfig":true,"autoMemoryEnabled":false}}', { mode: 0o600 });
        const setupFile = path.join(root, 'startup.private.json'),
            setup = {
                version: 1,
                bridge: {
                    profile: {
                        kind: 'installed-claude-bridge',
                        cwd: path.join(root, 'host'),
                        agentDir: path.join(root, 'agent'),
                        executable: { file: native, sha256: nativeSha }
                    },
                    nativeAccountDirectory: path.join(root, 'native-account')
                }
            };
        await fs.writeFile(setupFile, JSON.stringify(setup), { mode: 0o600 });
        await cli(['setup', 'save', '--file', setupFile], 'setup-save');
        assert.deepEqual((await cli(['setup', 'inspect'], 'setup-saved')).saved, setup);
        const pendingWorker = path.join(root, 'pending.mjs');
        await fs.writeFile(pendingWorker, `const{initializeApplicationEnvironment}=await import(${JSON.stringify('file://' + payload + '/dist/app/environment.js')});initializeApplicationEnvironment();const{openController}=await import(${JSON.stringify('file://' + payload + '/dist/controller/index.js')});const c=await openController({installationHome:${JSON.stringify(home)}});try{const v=c.createConversation();await c.queueConversationInput({conversationId:v.conversationId,expectedGeneration:0,text:'INSTALLED_RETAIN_SIBLING_PENDING',mode:'idle'});console.log(JSON.stringify({conversationId:v.conversationId}));}finally{await c.close();}`, { mode: 0o600 });
        const helperEnv = { ...env, NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '', TMPDIR: path.join(home, 'artifacts') };
        const pending = JSON.parse(await run(node, [pendingWorker], 'pending', { environment: helperEnv })), retained = snapshot();
        await fs.writeFile(path.join(root, 'before-relaunch.json'), JSON.stringify(retained));
        stockBytes = '{"defaultProvider":"STOCK_CHANGED","defaultModel":"beta","theme":"dark","defaultThinkingLevel":"off"}';
        await fs.writeFile(stockSettings, stockBytes, { mode: 0o600 });
        await fs.writeFile(stockProject, stockBytes, { mode: 0o600 });
        await pty('second', ['conversation', 'ui', '--conversation', cid], [
            { wait: 'Model: alpha', send: submit('/model-next') },
            { wait: 'Next scoped model selected', send: 'INSTALLED_SECOND_USER\r' },
            { wait: 'INSTALLED_ORIGINAL_REPLY_2', waitIdle: true, send: submit('/clone') },
            { wait: 'Created clone', assertParent: cid, send: submit('/name INSTALLED_CHILD') },
            { wait: 'Conversation name saved', send: '\u001b[1;2A' },
            { wait: '', waitSelected: cid, send: '\u001b[1;2B' }, { wait: '', waitParent: cid, send: '\u0007s' },
            { wait: 'choose the second pane', send: '\u001b[200~' + cid + '\u001b[201~\r' },
            { wait: 'VIEW · #' + cid.slice(0, 8), waitSecond: cid, waitParent: cid, send: '\u0007s' },
            { wait: '', waitSecond: null, waitParent: cid, send: submit('/quit') }
        ], { env: { ...env, OPENAI_API_KEY: '' } });
        const after = snapshot();
        await fs.writeFile(path.join(root, 'after-relaunch.json'), JSON.stringify(after));
        assert.equal(requests.length, 2);
        assert.equal(JSON.stringify(requests).includes(secret), false);
        assert.deepEqual(requests.map(row => row.model), ['alpha', 'beta']);
        assert.equal(requests[0].reasoning, 'high');
        assert.equal(requests[1].reasoning, undefined);
        assert.ok(requests[1].messages.some(message => JSON.stringify(message).includes('INSTALLED_FIRST_USER')));
        assert.ok(requests[1].messages.some(message => JSON.stringify(message).includes('INSTALLED_SECOND_USER')));
        const actualRuns = after.runs.filter(row => JSON.parse(row.data).kind === 'ordinary-conversation');
        assert.equal(actualRuns.length, 2);
        assert.deepEqual(actualRuns[0], mainRun);
        for (const row of actualRuns) {
            assert.equal(row.work, mainRun.work);
            assert.equal(row.phase, 'SETTLED');
            assert.equal(row.reservation, 'consumed');
            assert.equal(JSON.parse(row.data).outcome, 'delivered');
        }
        const newHistory = await fs.readFile(history);
        assert.ok(newHistory.subarray(0, oldHistory.length).equals(oldHistory));
        assert.ok(newHistory.includes(Buffer.from('INSTALLED_SECOND_USER')));
        assert.equal(JSON.parse(after.conversation_state.find(row => row.conversation === cid).data).modelChoice.modelId, 'beta');
        for (const table of ['conversations', 'conversation_state', 'conversation_inputs']) {
            const key = table === 'conversations' ? 'id' : 'conversation';
            assert.deepEqual(after[table].filter(row => row[key] === pending.conversationId), retained[table].filter(row => row[key] === pending.conversationId));
        }
        assert.equal(after.conversation_inputs.find(row => row.conversation === pending.conversationId).state, 'QUEUED');
        assert.ok(after.capacity_leases.every(row => row.state === 'RELEASED'));
        const budget = after.budgets.find(row => row.lineage === mainRun.work && row.kind === 'execution');
        assert.equal(budget.consumed, 2);
        assert.equal(budget.reserved, 0);
        const child = after.conversation_relations.find(row => row.parent === cid);
        assert.ok(child);
        assert.equal(after.conversation_state.find(row => row.conversation === child.child).work, null);
        assert.ok(JSON.parse(after.conversation_state.find(row => row.conversation === child.child).data).contextOrigin);
        assert.equal((await cli(['settings', 'inspect'], 'settings-final')).global.editorPaddingX, 2);
        const foreign = path.join(root, 'FOREIGN_HOME');
        await run(launcher, ['project', 'list', '--home', foreign], 'foreign-option', { expected: 2 });
        await run(launcher, ['project', 'list'], 'foreign-env', { expected: 2, environment: { ...env, GITJIG_HOME: foreign } });
        const option = JSON.parse(invocations.find(row => row.label === 'foreign-option').err);
        const environment = JSON.parse(invocations.find(row => row.label === 'foreign-env').err);
        assert.equal(option.error, 'INSTALLATION_ENTRY_UNAVAILABLE');
        assert.equal(environment.error, 'INSTALLATION_ENTRY_UNAVAILABLE');
        assert.equal(option.message, 'Installed launcher binds --home to its own canonical installation');
        assert.match(environment.message, /^GITJIG_HOME conflicts with this bound installation/);
        await assert.rejects(fs.lstat(foreign), { code: 'ENOENT' });
        await assert.rejects(fs.access(path.join(root, 'user/.gitjig')), { code: 'ENOENT' });
        await assert.rejects(fs.access(marker), { code: 'ENOENT' });
        assert.equal(await fs.readFile(stockSettings, 'utf8'), stockBytes);
        assert.equal(await fs.readFile(stockProject, 'utf8'), stockBytes);
        assert.equal(await fs.readFile(stockAuth, 'utf8'), stockAuthBytes);
        for (const directory of ['state', 'artifacts', 'config']) {
            const scan = async folder => {
                for (const item of await fs.readdir(folder, { withFileTypes: true })) {
                    const file = path.join(folder, item.name);
                    if (item.isDirectory()) await scan(file); else if (item.isFile()) assert.equal((await fs.readFile(file)).includes(Buffer.from(secret)), false, 'Masked key leaked into product state/log');
                }
            };
            await scan(path.join(home, directory));
        }
        for (const name of ['accounts', 'first', 'second']) assert.equal((await fs.readFile(path.join(root, name + '.json.terminal'))).includes(Buffer.from(secret)), false);
        const health = await cli(['health'], 'health-final');
        assert.equal(health.installed, 'matching-manifest');
        assert.equal(health.payloadId, built.payloadId);
        assert.deepEqual(await inventoryTree(payload), manifest.assets);
        assert.deepEqual(await inventoryTree(path.join(bundle, 'payload')), manifest.assets);
        assert.equal(sha(await fs.readFile(native)), nativeSha);
        for (const pid of ptyPids) assert.throws(() => process.kill(pid, 0), error => error.code === 'ESRCH');
        receipt = {
            complete: true, root, home, payloadId: built.payloadId, buildReceipt: buildFile, identity,
            activated, health, mainConversation: cid, mainWork: mainRun.work, pending, child, requests,
            ptyPids,
            copyScope: 'Actual empty-history refusal plus frozen accepted source/backend carry; no host clipboard access',
            roleScope: 'Installed preference persistence plus frozen accepted role consumers; no installed app-role dispatch',
            scope: 'Immutable installed unbound ordinary conversation via original-codec synthetic HTTP; project turn without runtime refuses with draft retained before explicit /new root; no project/managed execution, real provider or native model query'
        };
    } catch (error) {
        failure = error;
        throw error;
    } finally {
        for (const socket of sockets) socket.destroy();
        if (server) await new Promise(resolve => server.close(resolve));
        const absent = (pid, group = false) => {
            try {
                process.kill(group ? -pid : pid, 0);
                return false;
            } catch (error) { return error.code === 'ESRCH'; }
        },
            cleanupDeadline = performance.now() + 5000;
        for (const name of ['accounts', 'first', 'second']) {
            const pid = Number(await fs.readFile(path.join(root, name + '.json.pid'), 'utf8').catch(() => 0));
            if (pid && !ptyPids.includes(pid)) ptyPids.push(pid);
        }
        const groups = invocations.filter(row => ['accounts', 'first', 'second', 'activate'].includes(row.label)).map(row => row.pid);
        if (failure) for (const pid of groups) if (!absent(pid, true)) try { process.kill(-pid, 'SIGTERM'); } catch {}
        for (const pid of groups) {
            while (performance.now() < cleanupDeadline && !absent(pid, true)) await new Promise(resolve => setTimeout(resolve, 20));
            if (failure && !absent(pid, true)) try { process.kill(-pid, 'SIGKILL'); } catch {}
        }
        const cleanup = { groups: groups.map(pid => ({ pid, absent: absent(pid, true) })), ui: ptyPids.map(pid => ({ pid, absent: absent(pid) })) };
        const cleanupFailure = !failure && [...cleanup.groups, ...cleanup.ui].some(row => !row.absent) ? Error('Installed owned process cleanup unresolved; retain state') : undefined;
        await fs.writeFile(path.join(root, 'receipt.json'), JSON.stringify({
            ...(receipt ?? { root, home }),
            complete: !!receipt?.complete && !failure && !cleanupFailure,
            failure: failure ? String(failure) : cleanupFailure ? String(cleanupFailure) : null,
            requests,
            ptyPids,
            cleanup,
            invocations
        }, null, 2), { mode: 0o600 });
        if (cleanupFailure) throw cleanupFailure;
    }
});
