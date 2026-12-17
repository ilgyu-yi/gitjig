// The supervisor records settlement after stopping its worker group on a
// handled signal. An unhandled termination can leave the receipt missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {runInstallationCommand, reconcileInstallationChildren} from '../../dist/installation/child.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(read, ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const value = await read(); if (value) return value; await delay(20); }
    throw Error('Supervisor barrier not reached');
}
async function fixture(t, source) {
    const home = await temporaryDirectory('supervisor-signal'), ownerId = randomUUID(), payloadId = 'a'.repeat(64), kind = 'migrate';
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(home, {recursive: true, force: true});
        else t.diagnostic('Retained supervisor evidence: ' + home);
    });
    for (const p of ['bootstrap', 'state', `state/activation-${ownerId}`, `versions/${payloadId}/dist/installation`]) await fs.mkdir(path.join(home, p), {recursive: true, mode: 0o700});
    await fs.copyFile(process.execPath, path.join(home, 'bootstrap/node'));
    await fs.chmod(path.join(home, 'bootstrap/node'), 0o500);
    await fs.copyFile(new URL('../../dist/installation/child-supervisor.js', import.meta.url), path.join(home, 'bootstrap/child-supervisor.js'));
    await fs.writeFile(path.join(home, 'package.json'), '{"type":"module"}', {mode: 0o600});
    await fs.writeFile(path.join(home, `versions/${payloadId}/dist/installation/${kind}.js`), source, {mode: 0o600});
    return {home, ownerId, input: {home, ownerId, payloadId, kind}, pass: () => { passed = true; }};
}
const command = async f => {
    const root = path.join(f.home, 'state/installation-children', f.ownerId);
    const [id] = await fs.readdir(root).catch(() => []);
    return id && path.join(root, id);
};
const json = file => fs.readFile(file, 'utf8').then(JSON.parse, () => null);
const gone = pid => { try { process.kill(pid, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };

for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM']) test(`a ${signal} to the supervisor settles its worker with confirmed cleanup`, {timeout: 20000}, async t => {
    const f = await fixture(t, "import fs from 'node:fs';fs.writeFileSync('worker-started',String(process.pid));setInterval(()=>{},1000);");
    const running = runInstallationCommand(f.input);
    void running.catch(() => {});
    const directory = await until(async () => { const d = await command(f); return d && await json(path.join(d, 'worker.json')) ? d : undefined; });
    const {supervisorPid} = await json(path.join(directory, 'identity.json'));
    const {workerPid} = await json(path.join(directory, 'worker.json'));
    process.kill(supervisorPid, signal);
    await assert.rejects(running);
    const terminal = await until(() => json(path.join(directory, 'terminal.json')));
    assert.equal(terminal.cleanup, 'confirmed');
    assert.match(terminal.reason, new RegExp(`Supervisor received ${signal}`));
    assert.equal((await reconcileInstallationChildren(f.home, f.ownerId)).cleanup, 'confirmed');
    await until(() => gone(supervisorPid) && gone(workerPid) && gone(-workerPid), 3000);
    f.pass();
});

test('a terminal interrupt to the caller group leaves its detached supervisor able to settle', {timeout: 20000}, async t => {
    const f = await fixture(t, "setInterval(()=>{},1000);");
    const entry = fileURLToPath(new URL('./child-parent.mjs', import.meta.url));
    const caller = spawn(process.execPath, [entry, JSON.stringify(f.input)], {detached:true, stdio:'ignore'});
    const closed = once(caller, 'close');
    t.after(async () => { if (caller.exitCode === null && caller.signalCode === null) caller.kill('SIGKILL'); await closed; });
    const directory = await until(async () => {
        const d = await command(f);
        return d && await json(path.join(d, 'worker.json')) ? d : undefined;
    });
    const {supervisorPid} = await json(path.join(directory, 'identity.json'));
    const {workerPid} = await json(path.join(directory, 'worker.json'));
    process.kill(-caller.pid, 'SIGINT');
    assert.equal((await closed)[1], 'SIGINT');
    const terminal = await until(() => json(path.join(directory, 'terminal.json')));
    assert.equal(terminal.cleanup, 'confirmed');
    assert.match(terminal.reason, /Parent lifeline ended/);
    assert.equal((await reconcileInstallationChildren(f.home, f.ownerId)).cleanup, 'confirmed');
    await until(() => gone(-caller.pid) && gone(supervisorPid) && gone(workerPid) && gone(-workerPid));
    f.pass();
});

test('a SIGKILL to the supervisor still leaves cleanup UNKNOWN (documented residual)', {timeout: 20000}, async t => {
    const f = await fixture(t, "import fs from 'node:fs';fs.writeFileSync('worker-started',String(process.pid));setInterval(()=>{},1000);");
    const running = runInstallationCommand(f.input);
    void running.catch(() => {});
    const directory = await until(async () => { const d = await command(f); return d && await json(path.join(d, 'worker.json')) ? d : undefined; });
    const {supervisorPid} = await json(path.join(directory, 'identity.json'));
    const {workerPid} = await json(path.join(directory, 'worker.json'));
    process.kill(supervisorPid, 'SIGKILL');
    await assert.rejects(running);
    try {
        assert.equal(await json(path.join(directory, 'terminal.json')), null);
        assert.equal((await reconcileInstallationChildren(f.home, f.ownerId)).cleanup, 'unknown', 'a missing receipt is never treated as cleanup');
    } finally {
        try { process.kill(-workerPid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
        await until(() => gone(supervisorPid) && gone(workerPid) && gone(-workerPid), 3000);
    }
    f.pass();
});
