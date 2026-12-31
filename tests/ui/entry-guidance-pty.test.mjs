import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);

for (const locale of ['en','ko']) for (const columns of [40,80]) test(`first conversation keeps one setup explanation and the composer visible · ${locale} · ${columns}`,{timeout:14000},async t=>{
    const root=await temporaryDirectory('first-conversation-screen'),home=path.join(root,'home');
    const file=path.join(root,'driver.json'),output=file+'.terminal',observation=file+'.current';
    let passed=false;
    t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained first conversation screen '+root);});
    const ko=locale==='ko',model=ko?'모델: 선택되지 않음':'Model: not selected';
    const title=ko?'새 대화':'New conversation';
    const setup=ko?'전송 전 설정 필요':'Setup needed before sending';
    await fs.writeFile(file,JSON.stringify({
        command:[process.execPath,'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),path.resolve('dist/cli/entry.js')],
        env:{HOME:root,GITJIG_HOME:home,PATH:path.dirname(process.execPath),TERM:'xterm-256color',LANG:ko?'ko_KR.UTF-8':'en_US.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation},
        columns,rows:18,output,observation,timeoutSeconds:8,database:path.join(home,'state/controller.sqlite'),
        steps:[{wait:model,frame:{contains:[title,model,setup],excludes:['Control conversation','Blocked: no model selected','진행 불가: 모델 미선택'],editorFocused:true,draft:''},send:'\x07q'}],
    }));
    const receipt=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:11000,maxBuffer:2**20})).stdout);
    assert.equal(receipt.exitCode,0);assert.equal(receipt.stages,1);assert.equal(receipt.terminalRestored,true);
    const frame=JSON.parse(await fs.readFile(output+'.frame-0.json','utf8')).frame.join('\n');
    assert.equal(frame.split(setup).length-1,1);
    passed=true;
});

for (const locale of ['en', 'ko']) test('first conversation shows selected and invalid process limits before setup · ' + locale, {timeout: 14000}, async t => {
    const root = await temporaryDirectory('startup-limits-screen'), home = path.join(root, 'home');
    const file = path.join(root, 'driver.json'), output = file + '.terminal', observation = file + '.current';
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained process limits screen ' + root);
    });
    const ko = locale === 'ko', model = ko ? '모델: 선택되지 않음' : 'Model: not selected';
    const title = ko ? '실행 한도' : 'Execution limits', secret = 'DO_NOT_ECHO_INVALID_LIMIT';
    const steps = [
        {wait: model, frame: {editorFocused: true}, send: '/settings limits\x1b\r'},
        {wait: title, frame: {contains: [
            title, 'hostedOperationMs = 120000 · GITJIG_HOSTED_OPERATION_MS',
            'nativeCacheBytes = 0 · GITJIG_NATIVE_CACHE_BYTES',
            ko ? 'nativeCacheEntries = 설정 오류' : 'nativeCacheEntries = invalid',
            'GITJIG_NATIVE_CACHE_ENTRIES', '3600000', ko ? '다시 시작' : 'Restart',
        ], excludes: [secret]}, send: '\x1b[6~'},
        {wait: '', frame: {contains: [title, 'captureTimeoutMs = 3600000'], excludes: [secret]}, send: '\x1b'},
        {wait: '', frame: {editorFocused: true, draft: '', contains: [model], excludes: [title]},
            assertDraft: '', queries: [{sql: 'SELECT COUNT(*) FROM runs', rows: [[0]]}], send: '\x07q'},
    ];
    await fs.writeFile(file, JSON.stringify({
        command: [process.execPath, '--import', path.resolve('tests/ui/inspection-pty-observer.mjs'),
            process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js')],
        env: {HOME: root, GITJIG_HOME: home, PATH: path.dirname(process.execPath), TERM: 'xterm-256color',
            LANG: ko ? 'ko_KR.UTF-8' : 'en_US.UTF-8', NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation,
            GITJIG_HOSTED_OPERATION_MS: '120000', GITJIG_NATIVE_CACHE_BYTES: '0', GITJIG_NATIVE_CACHE_ENTRIES: secret},
        columns: 80, rows: 24, output, observation, timeoutSeconds: 8, database: path.join(home, 'state/controller.sqlite'), steps,
    }));
    const receipt = JSON.parse((await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 11000})).stdout);
    assert.equal(receipt.exitCode, 0);
    assert.equal(receipt.stages, steps.length);
    assert.equal(receipt.terminalRestored, true);
    const opened = JSON.parse(await fs.readFile(output + '.frame-0.json', 'utf8'));
    const closed = JSON.parse(await fs.readFile(output + '.frame-3.json', 'utf8'));
    assert.equal(closed.ledger, opened.ledger);
    assert.equal(closed.selected, opened.selected);
    assert.ok(!(await fs.readFile(output, 'utf8')).includes(secret));
    passed = true;
});

function entryMessage(mode) {
    switch (mode) {
        case 'model': return 'Model: not selected';
        case 'runtime': return 'Set up the project runtime';
        case 'managed-runtime': return 'Blocked: project runtime is not active';
        case 'account': return 'Connect account';
        case 'managed-account': return 'Blocked: account missing';
        case 'broken': return 'Inspect account settings';
        default: return 'Model: fixture';
    }
}
function entrySteps(mode, wait, secret) {
    switch (mode) {
        case 'managed-account': return [
            { wait, send: '/ready\r' },
            { wait: 'Next step · Inspect original work model/account prerequisites', send: '\r' },
            {
                wait: 'Account and role-setting changes are currently held',
                queries: [{ sql: 'SELECT COUNT(*) FROM works', rows: [[1]] }],
                terminate: true,
                send: '',
            },
        ];
        case 'ready': return [
            { wait, send: 'Begin working\r' },
            { wait: 'Ready to work with your request.', waitIdle: true, send: '/quit\r' },
        ];
        case 'account': return [
            { wait, send: '/login openai api_key\r' },
            { wait: 'Secret input (hidden)', send: secret + '\r' },
            { wait: 'Sign-in saved', assertStored: true, send: '/logout openai\r' },
            { wait: 'Connect account', assertStored: false, send: '/quit\r' },
        ];
        case 'managed-runtime': return [
            { wait, send: '/ready\r' },
            { wait: 'Next step · Prepare the project execution environment', send: '\r' },
            {
                wait: 'Runtime setup · staged',
                queries: [{ sql: 'SELECT COUNT(*) FROM works', rows: [[1]] }],
                terminate: true,
                send: '',
            },
        ];
        default: return [{ wait, send: '/quit\r' }];
    }
}
test('entry explains actual missing settings while an unbound configured conversation accepts a request directly', { timeout: 25000 }, async (t) => {
    const root = await temporaryDirectory('entry-guidance');
    let passed = false;
    t.after(async () => {
        if (passed)
            await fs.rm(root, { recursive: true, force: true });
        else
            t.diagnostic('Retained entry guidance ' + root);
    });
    for (const mode of ['model', 'runtime', 'ready', 'account', 'literal', 'broken', 'managed-runtime', 'managed-account']) {
        const home = path.join(root, mode);
        const source = path.join(root, 'source-' + mode);
        const file = path.join(root, mode + '.json');
        const receipt = file + '.receipt';
        await fs.mkdir(source);
        await fs.writeFile(path.join(source, 'hello.txt'), 'owned');
        const secret = 'DUMMY_ACCOUNT_SECRET';
        const steps = entrySteps(mode, entryMessage(mode), secret);
        await fs.writeFile(file, JSON.stringify({
            home,
            source,
            mode,
            receipt,
            secret,
            authFile: path.join(home, 'config/auth.json'),
            command: [
                process.execPath,
                '--import',
                path.resolve('tests/ui/readiness-no-execution.mjs'),
                path.resolve('tests/ui/entry-guidance-child.mjs'),
                file
            ],
            env: {
                PATH: path.dirname(process.execPath),
                HOME: root,
                GITJIG_HOME: home,
                TMPDIR: path.join(home, 'artifacts'),
                TERM: 'xterm-256color',
                LANG: 'C.UTF-8',
                NODE_OPTIONS: '',
                NODE_PATH: ''
            },
            steps,
            timeoutSeconds: 6,
            gracefulShutdownSeconds: 3,
            database: path.join(home, 'state/controller.sqlite'),
            output: file + '.terminal'
        }));
        const result = JSON.parse((await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], { timeout: 9500, maxBuffer: 2 ** 20 })).stdout);
        assert.equal(result.exitCode, 0);
        assert.equal(result.stages, steps.length);
        assert.equal(result.terminalRestored, true);
        const actual = JSON.parse(await fs.readFile(receipt, 'utf8'));
        const screen = await fs.readFile(file + '.terminal', 'utf8');
        assert.ok(!screen.includes(secret));
        assert.ok(!screen.includes('DUMMY_LITERAL_SECRET'));
        assert.ok(!screen.includes('PRIVATE_BROKEN_AUTH'));
        if (mode === 'ready') {
            assert.equal(actual.calls, 1);
            assert.equal(actual.works, 1);
            assert.equal(actual.inputs[0].state, 'CONSUMED');
            assert.equal(actual.inputs[0].text, 'Begin working');
            assert.ok(!screen.includes('Blocked:'));
            assert.ok(!screen.includes('Type a question or describe'));
            assert.ok(!screen.includes('Setup and next actions'));
        }
        else if (mode === 'literal') {
            assert.equal(actual.calls, 0);
            assert.equal(actual.works, 0);
            assert.ok(!screen.includes('Blocked:'));
            assert.ok(!screen.includes('Type a question or describe'));
        }
        else {
            assert.equal(actual.calls, 0);
            assert.equal(actual.works, ['managed-runtime', 'managed-account'].includes(mode) ? 1 : 0);
            assert.ok(screen.includes('/ready'));
            if (mode === 'model')
                assert.ok(screen.includes('/model'));
            if (mode === 'account') {
                assert.equal(actual.accountPresent, false);
                assert.ok(screen.includes('/login openai'));
            }
            if (mode === 'broken')
                assert.ok(screen.includes('/model-repair'));
        }
    }
    passed = true;
});
