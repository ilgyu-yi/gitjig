import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { firstWorld, firstChoices } from './integration-start-fixture.mjs';
import { readCommand } from './integration-command-fixture.mjs';
import { receiverSnapshot } from './integration-read-fixture.mjs';
import { heldInitializer, assertGone } from './integration-initialization-fixture.mjs';
import { nativePreparationMs } from './integration-preparation-timeouts.mjs';

const request = f => ({
    workId: f.workId,
    targetId: f.target,
    model: f.model,
    expectedContext: f.c.inspectFirstIntegrationPreparation(f.workId, f.target).contextFingerprint
});

async function waitForEntry(file, signal) {
    for (;;) {
        signal.throwIfAborted();
        try {
            if (await fs.readFile(file, 'utf8') === 'entered') return;
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        await wait(10, undefined, { signal });
    }
}

for (const [stage, unknown] of [['--version', false], ['init', false], ['init', true]]) {
    test('host close aborts common ' + stage + ' initialization; cleanup unknown=' + unknown, { timeout: nativePreparationMs }, async t => {
        const f = await firstWorld(t), held = await heldInitializer(f, stage), bytes = await receiverSnapshot(f.receiver);
        f.c.options.effectsProfile = { gitBinary: held.binary, commandTimeoutMs: 20_000 };
        f.c.changeCore.drive = () => { throw Error('No model drive may follow closing initialization'); };
        const h = readCommand(f, firstChoices(f), [], {
            model: f.model,
            acceptReviewPages: title => title !== 'First integration preparation retained'
        });
        const task = h.run();
        const waiting = new AbortController();
        try {
            await Promise.race([
                waitForEntry(held.marker, AbortSignal.any([t.signal, waiting.signal])),
                task.then(() => assert.fail('Initialization ended before Git entered ' + stage))
            ]);
        } catch (error) {
            await h.ui.close();
            await Promise.allSettled([task]);
            throw error;
        } finally {
            waiting.abort();
        }
        const open = fsSync.openSync;
        if (unknown) fsSync.openSync = (file, ...args) => {
            if (String(file).startsWith(f.home + '/effects/') && String(file).endsWith('/terminal.json')) {
                const error = Error('Owned fixture denies terminal cleanup observation');
                error.code = 'EPERM';
                throw error;
            }
            return open(file, ...args);
        };
        const started = performance.now();
        try {
            await h.ui.close();
            await Promise.allSettled([task]);
        } finally { fsSync.openSync = open; }
        assert.ok(performance.now() - started < 3000, 'Close must abort initialization before the 20 s command timeout');
        await assertGone(held.pids);
        const op = f.c.store.one('SELECT id,data FROM effect_operations');
        assert.equal(f.c.inspectEffect(op.id).phase, 'REFUSED');
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind IN ('send','projection')").n, 0);
        const runs = f.c.store.all("SELECT id,phase,reservation,data FROM runs WHERE work=? AND json_extract(data,'$.kind')='native-effect'", f.workId);
        assert.equal(runs.length, 1);
        assert.equal(runs[0].phase, unknown ? 'UNKNOWN' : 'SETTLED');
        assert.equal(runs[0].reservation, 'consumed');
        assert.equal(JSON.parse(runs[0].data).cleanup, unknown ? 'quarantined' : 'removed');
        assert.equal(f.c.store.one('SELECT state FROM works WHERE id=?', f.workId).state, unknown ? 'UNKNOWN' : 'ACTIVE');
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM capacity_leases WHERE run=? AND state='QUARANTINED'", runs[0].id).n, unknown ? 1 : 0);
        if (unknown) assert.equal(JSON.parse(runs[0].data).clientRoot, JSON.parse(op.data).clientRoot);
        assert.deepEqual(await receiverSnapshot(f.receiver), bytes);
        f.pass();
    });
}

for (const mode of ['fresh', 'resumed', 'missing-resumed', 'missing-pointer']) {
    test('abort in common preownership trust preserves ' + mode + ' cleanup meaning', { timeout: nativePreparationMs }, async t => {
        const f = await firstWorld(t);
        let id, root, bytes;
        if (mode !== 'fresh') {
            const result = await f.c.prepareFirstIntegration(request(f));
            assert.equal(result.phase, 'RESERVED');
            id = result.operationId;
            root = JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', id).data).clientRoot;
            bytes = await receiverSnapshot(root);
            if (mode === 'missing-resumed' || mode === 'missing-pointer') await fs.rename(root, root + '.retained-fixture');
            if (mode === 'missing-pointer') f.c.store.run("UPDATE effect_operations SET data=json_remove(data,'$.clientRoot') WHERE id=?", id);
        }
        const trust = f.c.effects.trustedProfile.bind(f.c.effects);
        let enter, release;
        const entered = new Promise(resolve => enter = resolve), held = new Promise(resolve => release = resolve);
        f.c.effects.trustedProfile = async (...args) => {
            const result = await trust(...args);
            if (f.c.store.one('SELECT COUNT(*) n FROM effect_operations').n) {
                enter();
                await held;
            }
            return result;
        };
        const abort = new AbortController();
        t.signal.throwIfAborted();
        t.signal.addEventListener('abort', release, { once: true });
        let task, closing;
        try {
            task = mode === 'fresh'
                ? f.c.prepareFirstIntegration(request(f))
                : f.c.effects.nativeRun(id, 'reconcile', abort.signal, () => {
                    throw Error('No native body after cancelled initialization');
                });
            await Promise.race([
                entered,
                task.then(() => assert.fail('Initialization returned before checking trust'))
            ]);
            if (mode === 'fresh') closing = f.c.close();
            else abort.abort(Error('Owner cancelled resumed initialization'));
        } finally {
            t.signal.removeEventListener('abort', release);
            release();
        }
        await Promise.allSettled([task]);
        if (closing) await closing;
        const db = mode === 'fresh' ? new DatabaseSync(path.join(f.home, 'state/controller.sqlite'), { readOnly: true }) : undefined;
        try {
            const store = db ? { all: (sql, ...args) => db.prepare(sql).all(...args), one: (sql, ...args) => db.prepare(sql).get(...args) } : f.c.store;
            const runs = store.all("SELECT phase,reservation,data FROM runs WHERE work=? AND json_extract(data,'$.kind')='native-effect' ORDER BY rowid", f.workId),
                last = runs.at(-1);
            assert.equal(last.reservation, 'consumed');
            assert.equal(last.phase, mode.startsWith('missing-') ? 'UNKNOWN' : 'SETTLED');
            assert.equal(JSON.parse(last.data).cleanup, mode === 'fresh' ? 'not-allocated' : mode === 'resumed' ? 'removed' : 'quarantined');
            if (mode === 'fresh') {
                root = JSON.parse(last.data).clientRoot;
                await assert.rejects(fs.lstat(root), { code: 'ENOENT' });
                assert.notEqual(store.one('SELECT state FROM works WHERE id=?', f.workId).state, 'UNKNOWN');
            } else {
                assert.deepEqual(await receiverSnapshot(mode === 'resumed' ? root : root + '.retained-fixture'), bytes);
                assert.equal(JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', id).data).clientInitialized, true);
            }
            assert.equal(store.one("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").n, 0);
        } finally {
            db?.close();
        }
        f.pass();
    });
}
