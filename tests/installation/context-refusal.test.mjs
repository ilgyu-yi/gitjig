import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { offlineSourceInstallation, digest, inventory, checkout } from './offline-source-fixture.mjs';
import { guardedConversationTerminal } from './installed-terminal.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';

test('fresh installed ENKO context refusal explains the cause and preserves the original work and draft on reopen', { timeout: sourceTimeoutMs.contextRefusal }, async t => {
    let finishOwned = async () => {};
    const fixture = await offlineSourceInstallation(t, 'context-refusal', { beforeCleanup: () => finishOwned() }),
        { root, payload, command } = fixture;
    const control = path.join(root, 'control');
    await fs.mkdir(control, { mode: 0o700 });
    const config = path.join(control, 'docker-config');
    await fs.mkdir(config, { mode: 0o700 });
    // This original preflight must not allocate or invoke any engine or provider.
    const runtime = {
        dockerBinary: '/usr/bin/false',
        dockerConfigDirectory: config,
        dockerContext: 'NEVER_EXECUTE_CONTEXT_PREFLIGHT',
        image: 'sha256:' + '0'.repeat(64)
    };
    const controls = [];
    for (const [source, name] of [
        ['tests/installation/source-discovery-install-guard.mjs', 'guard.mjs'],
        ['tests/cli/guarded-process-method.mjs', 'guarded-process-method.mjs'],
        ['tests/cli/fork-ui-pty.py', 'terminal.py']
    ]) {
        const bytes = await fs.readFile(path.join(checkout, source)), file = path.join(control, name);
        await fs.writeFile(file, bytes, { mode: 0o600 });
        controls.push({ path: file, sha256: digest(bytes), source });
    }
    const manifestFile = path.join(root, 'manifest.json'), trace = path.join(root, 'trace.jsonl');
    await fs.writeFile(manifestFile, JSON.stringify({ payload, controls, trace, runtime, port: 0 }), { mode: 0o600 });
    const env = {
        ...fixture.env,
        NODE_OPTIONS: '--import=' + pathToFileURL(path.join(control, 'guard.mjs')).href,
        GITJIG_DISCOVERY_MANIFEST: manifestFile
    };
    const { run, invocations } = fixture, cases = [];
    finishOwned = async () => {
        await fs.writeFile(path.join(root, 'completion.json'), JSON.stringify({
            completedCases: cases.map(({ locale, workId, cid }) => ({ locale, workId, cid })),
            invocations: invocations.map(({ out, err, ...rest }) => rest),
            aborted: t.signal.aborted
        }), { mode: 0o600 });
    };
    for (const locale of ['en', 'ko']) {
        const directory = path.join(root, locale), project = path.join(directory, 'project'), home = path.join(directory, 'app');
        await fs.mkdir(project, { recursive: true, mode: 0o700 });
        await fs.writeFile(path.join(project, 'README.md'), 'Owned immutable source.\n');
        const caseEnv = {
            ...env,
            LANG: locale === 'ko' ? 'ko_KR.UTF-8' : 'en_US.UTF-8',
            LC_ALL: locale === 'ko' ? 'ko_KR.UTF-8' : 'en_US.UTF-8',
            GITJIG_HOME: home
        };
        const cli = async (args, label) => JSON.parse(await run(command, [...args, '--home', home], locale + '-' + label, { environment: caseEnv }));
        await cli(['project', 'register', '--id', 'P', '--root', project], 'project');
        const startup = path.join(directory, 'startup.json');
        await fs.writeFile(startup, JSON.stringify({ version: 1, runtime }), { mode: 0o600 });
        await cli(['setup', 'save', '--file', startup], 'setup');
        const models = path.join(directory, 'models.json');
        await fs.writeFile(models, JSON.stringify({
            providers: {
                'context-hold': {
                    api: 'openai-completions',
                    apiKey: 'UNUSED_CONTEXT_ONLY',
                    baseUrl: 'http://127.0.0.1:9/v1',
                    models: [{ id: 'original', contextWindow: 8192, maxTokens: 1000 }]
                }
            }
        }), { mode: 0o600 });
        await cli(['models', 'configure', '--file', models], 'models');
        await cli(['models', 'default', '--provider', 'context-hold', '--model', 'original'], 'default');
        const catalogue = await cli(['models', 'list'], 'catalogue'),
            selectedModel = catalogue.models.find(model => model.provider === 'context-hold' && model.id === 'original');
        assert.equal(selectedModel.contextWindow, 8192);
        assert.equal(selectedModel.maxTokens, 1000);
        const terminal = guardedConversationTerminal(fixture, {
            signal: t.signal, control, directory, home, env: caseEnv, locale,
        });
        const words = locale === 'ko' ? {
            start: '관리형 작업 시작',
            work: '작업 복구 · ACTIVE · #',
            footer: 'Ctrl+G 명령',
            palette: '명령 · Ctrl+G',
            cause: '모델 처리 한도 초과로 중단된 요청 기록',
            reason: '출력에 필요한 여유'
        } : {
            start: 'Start managed work',
            work: 'Work recovery · ACTIVE · #',
            footer: 'Ctrl+G commands',
            palette: 'Commands · Ctrl+G',
            cause: 'Recorded request exceeded the model',
            reason: 'retaining response room'
        };
        // With no accepted plan or other action, Enter opens the original work directly.
        const first = await terminal('start', ['--project', 'P'], [
            { wait: locale === 'ko' ? '모델: original' : 'Model: original', send: '/change start Preserve original 한국어 request\x1b\r' },
            { wait: locale === 'ko' ? '시작 확인 열기' : 'Open start confirmation', send: '\r' },
            { wait: words.start, send: '\x1b[B\r' }, { wait: words.cause, send: '/result\x1b\r', waitIdle: true },
            { wait: words.reason, send: '\r' }, { wait: words.work, send: '\x1b' },
            { wait: words.reason, send: '\x1b' }, { wait: words.footer, send: '/quit\x1b[27u\r', waitIdle: true }
        ]);
        const changes = await cli(['change', 'list'], 'list');
        assert.equal(changes.changes.length, 1);
        const workId = changes.changes[0].workId, change = await cli(['change', 'inspect', '--work', workId], 'inspect');
        assert.equal(change.phase, 'BLOCKED');
        assert.match(change.blocked.join(' '), /MODEL_CONTEXT_LIMIT/);
        assert.equal(change.modelContextFailure, 'MODEL_CONTEXT_LIMIT');
        assert.deepEqual(change.execution, { limit: 8192, consumed: 1, reserved: 0 });
        assert.ok((await fs.readFile(first.output, 'utf8')).includes(words.work + workId));
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        let cid;
        try {
            const work = db.prepare('SELECT data FROM works WHERE id=?').get(workId);
            cid = JSON.parse(work.data).applicationModelBaseline.source.conversationId;
            assert.equal(db.prepare('SELECT COUNT(*) AS n FROM role_launches').get().n, 0);
        } finally { db.close(); }
        const domain = () => {
            const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
            try {
                return Object.fromEntries([
                    'works', 'sources', 'requirements', 'budgets', 'obligations', 'runs', 'results',
                    'change_state', 'change_versions', 'role_launches', 'role_outputs', 'finding_occurrences',
                    'finding_dispositions', 'check_runs', 'conversation_inputs', 'conversation_directions',
                    'conversation_assignments', 'conversation_dependencies', 'conversation_results',
                    'capacity_leases'
                ].map(table => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()]));
            } finally { db.close(); }
        };
        const beforeReopen = domain(), draft = '  Follow-up 한국어 {capacity}  ';
        const reopened = await terminal('reopen', ['--conversation', cid], [
            { wait: words.cause, send: '\x1b[200~' + draft + '\x1b[201~' },
            { wait: 'Follow-up 한국어 {capacity}', send: '\x07' }, { wait: words.palette, send: 'r' },
            { wait: words.reason, send: '\r' }, { wait: words.work + workId, send: '\x1b' },
            { wait: words.reason, send: '\x1b' }, { wait: words.footer, send: '\x07', waitIdle: true },
            { wait: words.palette, send: 'q' }
        ]);
        const afterReopen = domain();
        assert.deepEqual(afterReopen, beforeReopen);
        assert.equal(await fs.readFile(path.join(project, 'README.md'), 'utf8'), 'Owned immutable source.\n');
        const finalDb = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try {
            assert.equal(finalDb.prepare('SELECT draft FROM conversation_views WHERE conversation=?').get(cid).draft, draft);
        } finally { finalDb.close(); }
        const text = await fs.readFile(reopened.output, 'utf8');
        assert.ok(text.includes(words.cause));
        assert.ok(text.includes(words.reason));
        const proof = { locale, workId, cid, home, first, reopened, change, selectedModel, beforeReopen, afterReopen, draft };
        const proofFile = path.join(directory, 'context-refusal-proof.json');
        await fs.writeFile(proofFile, JSON.stringify(proof, null, 2), { mode: 0o600 });
        cases.push({ locale, workId, cid, home, first, reopened, proofFile });

    }
    const probes = [];
    for (const [label, code, boundary] of [
        [
            'checkout',
            `await import(${JSON.stringify(pathToFileURL(path.join(checkout, 'dist/controller/index.js')).href)})`,
            'module outside installed payload'
        ],
        ['process', "(await import('node:child_process')).spawn('/usr/bin/true',[])", 'spawn'],
        [
            'socket',
            "const net=await import('node:net');await new Promise((resolve,reject)=>{const socket=net.createConnection({host:'127.0.0.1',port:1});socket.once('error',reject);socket.once('connect',()=>{socket.end();resolve();});});",
            'socket outside owned model fixture'
        ],
    ]) {
        await run(process.execPath, ['--input-type=module', '-e', code], 'deny-' + label, { environment: env, expected: 1 });
        probes.push({ label, pid: invocations.at(-1).pid, boundary });
    }
    const events = (await fs.readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(events.some(event => event.kind === 'model-socket'), false);
    assert.equal(events.some(event => event.kind === 'engine'), false);
    assert.equal(events.filter(event => event.kind === 'denied').length, 3);
    for (const probe of probes) assert.deepEqual(events.filter(event => event.pid === probe.pid && event.kind === 'denied').map(event => event.boundary), [probe.boundary]);
    const loaded = (pid, file) => events.some(event => event.pid === pid && event.kind === 'module' && event.file === path.join(payload, file));
    for (const c of cases) {
        const first = c.first.progress.childPid, reopened = c.reopened.progress.childPid;
        for (const file of [
            'dist/controller/change-core.js', 'dist/controller/controller.js',
            'dist/ui/change-result.js', 'dist/ui/model-context-presentation.js',
            'dist/ui/task-presentation.js'
        ]) {
            assert.ok(loaded(first, file), 'Initial inspection imports ' + file);
            assert.ok(loaded(reopened, file), 'Cold inspection imports ' + file);
        }
        assert.ok(loaded(first, 'dist/pi/context-budget.js'), 'Initial admission checks model context');
        assert.equal(loaded(reopened, 'dist/pi/context-budget.js'), false, 'Cold result inspection needs no model context estimate');
    }
    for (const file of controls) assert.equal(digest(await fs.readFile(file.path)), file.sha256);
    await fixture.assertCurrent();
    assert.deepEqual(await inventory(payload), fixture.payloadBefore);
    const receipt = {
        scope: 'Fresh public offline source/npm installed ENKO context refusal and cold result/draft reopen; actual known small-model preflight, no engine/provider invocation or automatic retry; not late-hold/live/general support',
        root, payload, command, runtime, cases, trace, controls, probes,
        invocations: invocations.map(({ out, err, ...rest }) => rest)
    };
    const receiptFile = path.join(root, 'qualification.json');
    await fs.writeFile(receiptFile, JSON.stringify(receipt, null, 2), { mode: 0o600 });
    t.diagnostic(JSON.stringify({ root, receipt: receiptFile }));
    fixture.pass();
});
