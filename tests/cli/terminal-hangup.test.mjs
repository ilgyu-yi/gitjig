import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { openController } from '../../dist/controller/index.js';
import { DatabaseSync } from 'node:sqlite';
import { criteriaWorld } from '../controller/criteria-refresh-fixture.mjs';

test('interrupting a CLI criteria read preserves the original work until an explicit retry', {timeout:15000}, async t => {
    const f = await criteriaWorld(t), home = path.join(f.root, 'home');
    await f.change();
    const before = f.ledger();
    await f.c.close();
    const preload = path.join(f.root, 'interrupt.mjs');
    await fs.writeFile(preload, `
        import fs from 'node:fs/promises';
        import {once} from 'node:events';
        const read = fs.readFile;
        fs.readFile = async function(file, ...args) {
            if (file instanceof URL && file.pathname.endsWith('/MISSION.md')) {
                fs.readFile = read;
                const interrupted = once(process, 'SIGINT');
                process.channel.ref();
                process.send('reading');
                await interrupted;
                process.channel.unref();
            }
            return read.call(this, file, ...args);
        };
    `);
    const cli = path.join(f.payload, 'dist/cli/main.js');
    const args = ['change','refresh-criteria','--home',home,'--work',f.workId,'--reason','Apply the updated workflow rules'];
    const launch = async interrupt => {
        const child = fork(cli, args, {execArgv:interrupt ? ['--import',preload] : [], silent:true});
        const closed = once(child, 'close'), messages = [], stderr = [];
        t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; });
        child.stdout.resume();
        child.stderr.on('data', data => stderr.push(data));
        child.on('message', value => { messages.push(value); if (value === 'reading') child.kill('SIGINT'); });
        const [code, signal] = await closed;
        const diagnostic = Buffer.concat(stderr).toString();
        assert.equal(signal, null, diagnostic);
        assert.deepEqual(messages, interrupt ? ['reading'] : [], diagnostic);
        assert.equal(code, interrupt ? 2 : 0, diagnostic);
        if (interrupt) assert.match(diagnostic, /abort/i);
    };
    await launch(true);
    const db = new DatabaseSync(path.join(home,'state/controller.sqlite'), {readOnly:true});
    try {
        for (const [table, rows] of Object.entries(before))
            assert.deepEqual(db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all(), rows, table);
        await launch(false);
        assert.equal(db.prepare('SELECT epoch FROM works WHERE id=?').get(f.workId).epoch, before.works[0].epoch + 1);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sources WHERE json_extract(origin,'$.kind')='owner-criteria-refresh'").get().n, 1);
    } finally { db.close(); }
    f.pass();
});

test('SIGHUP aborts the active CLI operation and waits for controller cleanup', {timeout: 15000}, async t => {
    const root = await temporaryDirectory('cli-hangup');
    t.after(() => fs.rm(root, {recursive:true, force:true}));
    const home = path.join(root, 'home'), sourceRoot = path.join(root, 'source');
    await fs.mkdir(sourceRoot);
    const setup = await openController({ installationHome: home });
    try { await setup.registerProject({ id: 'local', sourceRoot }); }
    finally { await setup.close(); }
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
    const child = fork(cli, ['change','prepare','--home',home,'--project','local','--message','Hold for terminal close'], {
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
