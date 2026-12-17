import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

test('SIGHUP aborts the active CLI operation and waits for controller cleanup', {timeout: 15000}, async t => {
    const root = await temporaryDirectory('cli-hangup');
    t.after(() => fs.rm(root, {recursive:true, force:true}));
    const preload = path.join(root, 'hold.mjs');
    const controller = new URL('../../dist/controller/index.js', import.meta.url).href;
    await fs.writeFile(preload, [
        `import { Controller } from ${JSON.stringify(controller)};`,
        "Controller.prototype.beginChange = async function ({signal}) {",
        "    const pending = setInterval(() => {}, 1000);",
        "    const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('CLI operation aborted on hangup')), {once:true}));",
        "    process.send('ready');",
        "    try { await aborted; } finally { clearInterval(pending); }",
        "};",
        "const close = Controller.prototype.close;",
        "Controller.prototype.close = async function () { await close.call(this); process.send('closed'); };",
    ].join('\n'));
    const cli = new URL('../../dist/cli/main.js', import.meta.url);
    const child = fork(cli, ['change','prepare','--home',path.join(root,'home'),'--project','local','--message','Hold for terminal close'], {
        execArgv: ['--import',preload], silent: true,
    });
    const closed = once(child, 'close');
    t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; });
    const messages = [], stderr = [];
    child.stderr.on('data', data => stderr.push(data));
    child.on('message', message => {
        messages.push(message);
        if (message === 'ready') child.kill('SIGHUP');
    });
    const [code, signal] = await closed;
    assert.deepEqual(messages, ['ready','closed'], Buffer.concat(stderr).toString());
    assert.equal(signal, null);
    assert.equal(code, 2);
    assert.match(Buffer.concat(stderr).toString(), /CLI operation aborted on hangup/);
});
