import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readInstalledTarget, assertCurrentBinding } from './normal-installed-session.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { bundleTimeoutMs, installedCaseMs } from './bundle-timeouts.mjs';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

test('actual installed launcher under checkout denial drives official provider/native terminal and retains exact Unicode history without cancelling W', {
    timeout: installedCaseMs.terminal,
}, async t => {
    const installed = await readInstalledTarget();
    const { home } = installed;
    const sourceRoot = await fs.realpath(path.resolve('.'));
    const root = await temporaryDirectory('installed-terminal');
    const requests = [], sockets = new Set(), marker = 'INSTALLED_NATIVE_PTY_COMPLETE';
    let closed = 0;
    const server = http.createServer(async (req, res) => {
        try {
            const chunks = [];
            let n = 0;
            for await (const c of req) {
                n += c.length;
                if (n > 1024 * 1024) throw Error('Owned request cap');
                chunks.push(c);
            }
            requests.push(JSON.parse(Buffer.concat(chunks).toString()));
            res.on('close', () => closed++);
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            const chunk = (delta, finish_reason = null) => ({
                id: 'installed-owned-pty',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'fixture',
                choices: [{ index: 0, delta, finish_reason }]
            });
            res.write(`data: ${JSON.stringify(chunk({ role: 'assistant', content: marker }))}\n\n`);
            res.write(`data: ${JSON.stringify(chunk({}, 'stop'))}\n\n`);
            res.end('data: [DONE]\n\n');
        } catch (e) { res.destroy(e); }
    });
    server.on('connection', s => {
        sockets.add(s);
        s.once('close', () => sockets.delete(s));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
        for (const s of sockets) s.destroy();
        await new Promise(resolve => server.close(resolve));
    });
    const profile = path.join(root, 'model.json');
    await fs.writeFile(profile, JSON.stringify({
        provider: 'installed-owned-pty',
        modelId: 'fixture',
        definition: {
            api: 'openai-completions',
            baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
            apiKey: 'owned-no-external-provider',
            models: [{
                id: 'fixture',
                name: 'Owned installed native PTY',
                reasoning: false,
                input: ['text'],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: 100000,
                maxTokens: 1000
            }]
        }
    }), { mode: 0o600 });
    const sandbox = `(version 1) (allow default) (deny file-read-data (require-all (subpath ${JSON.stringify(sourceRoot)}) (require-not (subpath ${JSON.stringify(home)}))))`,
        launcher = path.join(home, 'gitjig'),
        command = ['/usr/bin/sandbox-exec', '-p', sandbox, launcher];
    const cli = async (...args) => JSON.parse((await execute(command[0], [...command.slice(1), ...args], { cwd: root, timeout: bundleTimeoutMs.action, maxBuffer: 2 ** 20 })).stdout);
    await assert.rejects(
        execute(command[0], ['-p', sandbox, '/bin/cat', path.join(sourceRoot, 'MISSION.md')], { cwd: root, timeout: bundleTimeoutMs.action }),
        error => error.stderr.includes('Operation not permitted')
    );
    const conversation = await cli('conversation', 'create');
    assert.equal(conversation.projectId, null);
    const input = '  설치본 원문 공백 유지  ', config = path.join(root, 'driver.json');
    await fs.writeFile(
        config,
        JSON.stringify({
            input,
            marker,
            timeoutSeconds: bundleTimeoutMs.session / 1000,
            artifacts: path.join(home, 'artifacts'),
            output: path.join(root, 'terminal.bin'),
            command: [...command, 'conversation', 'ui', '--conversation', conversation.conversationId, '--model-profile', profile]
        })
    );
    const actual = JSON.parse((await execute('python3', [path.resolve('tests/cli/conversation-pty.py'), config], { cwd: root, timeout: bundleTimeoutMs.driver, maxBuffer: 2 ** 20 })).stdout);
    assert.equal(actual.exitCode, 0, JSON.stringify(actual));
    for (const key of ['sent', 'left', 'terminalRestored', 'alternateScreenEntered', 'alternateScreenExited']) assert.equal(actual[key], true, key);
    assert.equal(actual.humanImeAcceptance, false);
    assert.equal(requests.length, 1);
    assert.equal(closed, 1);
    const user = requests[0].messages.filter(m => m.role === 'user').at(-1),
        raw = typeof user.content === 'string' ? user.content : user.content.filter(x => x.type === 'text').map(x => x.text).join('');
    assert.equal(raw, input);
    const reopened = await cli('conversation', 'inspect', '--conversation', conversation.conversationId);
    assert.equal(reopened.draft.text, '');
    assert.ok(reopened.historyRef);
    assert.equal(reopened.state, 'IDLE');
    const work = await cli('work', 'inspect', '--work', reopened.workId);
    assert.notEqual(work.state, 'CANCELLED');
    assert.equal(work.allowance.reserved, 0);
    assert.equal(work.allowance.consumed, 1);
    assert.ok((await fs.readFile(reopened.historyRef, 'utf8')).includes(input));
    await assertCurrentBinding(installed);
    const receipt = {
        home, payloadId: installed.payloadId,
        root,
        conversationId: reopened.conversationId,
        workId: reopened.workId,
        ...actual,
        actualOfficialHttpRequests: requests.length,
        externalCalls: 0,
        checkoutDeniedExceptExactInstalledHome: true,
        humanImeAcceptance: false
    };
    if (process.env.GITJIG_TERMINAL_RECEIPT) await fs.writeFile(process.env.GITJIG_TERMINAL_RECEIPT, JSON.stringify(receipt, null, 2));
    t.diagnostic(JSON.stringify(receipt));
});
