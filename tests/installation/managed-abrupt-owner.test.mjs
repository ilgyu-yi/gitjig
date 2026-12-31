import test from 'node:test';
import { managedCaseMs } from './bundle-timeouts.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { disposableRuntimeRoute } from '../runtime/profile.mjs';
import { managedFixtureInputs, withInstalledManagedFixture, sourceBase, sourceCandidate, prepareInstalledPreload } from './managed-installed-fixture.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function until(read, timeout = 30000) {
    const end = Date.now() + timeout;
    while (true) {
        const value = await read();
        if (value) return value;
        if (Date.now() > end) throw Error('Installed durable abrupt-write barrier unavailable');
        await new Promise(resolve => setTimeout(resolve, 20));
    }
}

test('fresh installed CLI survives actual SIGKILL after durable SDK write, restores original runtime/history and replans the same work', { timeout: managedCaseMs.conversation }, async t => {
    const inputs = await managedFixtureInputs();
    const runtime = await disposableRuntimeRoute(t), dockerConfig = runtime.directory;
    await withInstalledManagedFixture(t, { ...inputs, runtime: { ...inputs.runtime, dockerConfigDirectory: dockerConfig } }, async ({ root, home, project, payload, run, runCleanup, terminal, requests, result, setRoleResponseGate }) => {
        const node = path.join(home, 'bootstrap/node'),
            entry = path.join(payload, 'dist/cli/entry.js'),
            prefix = pathToFileURL(payload + path.sep).href,
            trace = path.join(root, 'abrupt-trace.mjs'),
            start = path.join(root, 'abrupt-start.json'),
            database = path.join(home, 'state/controller.sqlite'),
            read = fn => {
                const db = new DatabaseSync(database, { readOnly: true });
                try { return fn(db); } finally { db.close(); }
            };
        await prepareInstalledPreload(trace, 'managed-trace.mjs', { kind: 'abrupt', root, payload, crashOnSignal: true });
        const cleanup = path.join(root, 'abrupt-owned-cleanup.mjs');
        await fs.writeFile(cleanup, `import fs from'node:fs';import path from'node:path';import{openController}from${JSON.stringify(pathToFileURL(path.join(payload, 'dist/controller/index.js')).href)};const home=${JSON.stringify(home)},runtimeProfile=JSON.parse(fs.readFileSync(path.join(home,'config/startup.json'),'utf8')).runtime,c=await openController({installationHome:home,runtimeProfile});await c.close();for(const name of fs.readdirSync(path.join(home,'state/runtime')))if(name.endsWith('.json')){const value=JSON.parse(fs.readFileSync(path.join(home,'state/runtime',name),'utf8'));if(value.state!=='removed')throw Error('Owned abrupt scope remains '+value.state);}console.log('Exact owned test journals reconciled');`, { mode: 0o600 });
        try {
            const installed = (args, label, expected = 0) => run(node, ['--import', trace, entry, ...args, '--home', home], label, 70000, expected),
                profile = JSON.parse(await fs.readFile(path.join(home, 'config/startup.json'), 'utf8')).runtime,
                route = ['--config', inputs.runtime.dockerConfigDirectory, '--context', profile.dockerContext],
                request = 'Actual abrupt installed SDK write must recover the same work and export3';
            let barrier, responseClosed = false;
            setRoleResponseGate(async ({ text, body, answer, response }) => {
                if (barrier || !text.startsWith('Perform the assigned implementer task') || answer.tool) return;
                const call = body.messages.flatMap(message => message.tool_calls ?? []).find(call => call.function.name === 'write');
                assert.ok(call);
                const returned = body.messages.find(message => message.role === 'tool' && message.tool_call_id === call.id);
                assert.ok(returned);
                assert.match(JSON.stringify(returned.content), /Successfully wrote/);
                const launch = read(db => db.prepare("SELECT * FROM role_launches WHERE role='implementer' ORDER BY rowid DESC LIMIT 1").get()),
                    original = read(db => db.prepare('SELECT * FROM runs WHERE id=?').get(launch.run)),
                    data = JSON.parse(original.data),
                    history = await fs.readFile(data.historyRef),
                    entries = history.toString().trim().split('\n').map(line => JSON.parse(line)),
                    nativeCall = entries.flatMap(e => e.type === 'message' && e.message.role === 'assistant' ? e.message.content.filter(part => part.type === 'toolCall' && part.id === call.id) : []),
                    nativeResult = entries.find(e => e.type === 'message' && e.message.role === 'toolResult' && e.message.toolCallId === call.id);
                assert.equal(nativeCall.length, 1);
                const write = JSON.parse(call.function.arguments);
                assert.equal(write.path, 'consumer.cjs');
                assert.equal(write.content, sourceCandidate);
                assert.deepEqual(nativeCall[0].arguments, write);
                assert.ok(nativeResult);
                assert.equal(nativeResult.message.isError, false);
                assert.match(JSON.stringify(nativeResult), /Successfully wrote/);
                assert.equal(sha(history.subarray(0, data.nativeCheckpoint.bytes)), data.nativeCheckpoint.sha256);
                assert.equal(await fs.readFile(path.join(original.staging, 'consumer.cjs'), 'utf8'), sourceCandidate);
                assert.equal(original.reservation, 'reserved');
                const journal = await until(async () => {
                    for (const file of await fs.readdir(path.join(home, 'state/runtime'))) {
                        if (!file.endsWith('.json')) continue;
                        const name = path.join(home, 'state/runtime', file), value = JSON.parse(await fs.readFile(name, 'utf8'));
                        if (value.runId === original.id && value.workId === launch.work && value.id) return { name, value };
                    }
                    return null;
                }),
                    container = JSON.parse(await run(profile.dockerBinary, [...route, 'inspect', journal.value.id], 'abrupt-owned-container-before'))[0];
                assert.equal(container.State.Running, true);
                for (const [key, value] of [['gitjig.scope', journal.value.nonce], ['gitjig.work', launch.work], ['gitjig.run', original.id]]) assert.equal(container.Config.Labels[key], value);
                barrier = {
                    workId: launch.work,
                    launch,
                    original,
                    data,
                    history: history.toString('base64'),
                    journal,
                    call,
                    returned,
                    process: JSON.parse(await fs.readFile(start, 'utf8'))
                };
                await fs.writeFile(path.join(root, 'abrupt-durable-barrier.json'), JSON.stringify(barrier, null, 2), { mode: 0o600 });
                const closed = new Promise(resolve => {
                    if (response.destroyed) {
                        responseClosed = true;
                        resolve();
                    } else response.once('close', () => {
                        responseClosed = true;
                        resolve();
                    });
                });
                process.kill(barrier.process.pid, 'SIGUSR2');
                await closed;
            });
            try {
                await installed([
                    'change', 'start', '--project', 'P', '--message', request, '--provider', 'installed-managed',
                    '--model', 'original', '--execution-limit', '80', '--resolution-limit', '24'
                ], 'actual-installed-abrupt-write', { code: null, signal: 'SIGKILL' });
            } finally { setRoleResponseGate(null); }
            assert.ok(barrier);
            assert.equal(responseClosed, true);
            assert.throws(() => process.kill(barrier.process.pid, 0), { code: 'ESRCH' });
            const probe = path.join(root, 'abrupt-public-reopen.mjs');
            await fs.writeFile(probe, `import fs from'node:fs';import path from'node:path';import{openController}from${JSON.stringify(pathToFileURL(path.join(payload, 'dist/controller/index.js')).href)};const home=process.argv[2],runtime=process.argv[3]==='restore'?JSON.parse(fs.readFileSync(path.join(home,'config/startup.json'),'utf8')).runtime:null,c=await openController({installationHome:home,...runtime?{runtimeProfile:runtime}:{}});try{const work=${JSON.stringify(barrier.workId)},run=c.store.one('SELECT * FROM runs WHERE id=?',${JSON.stringify(barrier.original.id)});console.log(JSON.stringify({work:c.inspectWork(work),run,budgets:c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',work)}));}finally{await c.close();}`, { mode: 0o600 });
            const startup = path.join(home, 'config/startup.json'), heldStartup = path.join(root, 'held-runtime.json');
            const beforeCleanupInspection = requests.length;
            let quarantined;
            await fs.rename(startup, heldStartup);
            try {
                await runtime.whileUnavailable(async () => {
                    quarantined = JSON.parse(await run(node, ['--import', trace, probe, home], 'installed-abrupt-missing-runtime'));
                    assert.equal(quarantined.work.state, 'UNKNOWN');
                    assert.equal(JSON.parse(quarantined.run.data).cleanup, 'quarantined-runtime-unavailable');
                    assert.equal(quarantined.run.reservation, 'consumed');
                    assert.deepEqual(await fs.readFile(barrier.data.historyRef), Buffer.from(barrier.history, 'base64'));
                    assert.equal(JSON.parse(await run(profile.dockerBinary, [...route, 'inspect', barrier.journal.value.id], 'abrupt-quarantined-container'))[0].State.Running, true);
                    const unchanged = [
                        { sql: 'SELECT state,epoch FROM works WHERE id=?', params: [barrier.workId], rows: [['UNKNOWN', quarantined.work.epoch]] },
                        {
                            sql: 'SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind',
                            params: [barrier.workId],
                            rows: quarantined.budgets.map(row => [row.kind, row.lim, row.consumed, row.reserved])
                        },
                        {
                            sql: 'SELECT phase,reservation FROM runs WHERE id=?',
                            params: [barrier.original.id],
                            rows: [[quarantined.run.phase, 'consumed']]
                        },
                    ];
                    await terminal('installed-abrupt-cleanup-recovery', [
                        { wait: 'Model: original', queries: unchanged, send: '/change resume ' + barrier.workId + '\x1b\r' },
                        { wait: 'Original cleanup needs recovery', queries: unchanged, send: '\r' },
                        { wait: 'Cleanup or settlement is unconfirmed.', queries: unchanged, send: '\x1b' },
                        { wait: 'Command cancelled · draft kept', queries: unchanged, send: '\x07q' },
                    ], 20);
                });
            } finally { await fs.rename(heldStartup, startup); }
            assert.equal(requests.length, beforeCleanupInspection);
            assert.equal(
                JSON.parse(await run(profile.dockerBinary, [...route, 'inspect', barrier.journal.value.id], 'abrupt-scope-after-pure-inspection'))[0].State.Running,
                true
            );
            const restored = JSON.parse(await run(node, ['--import', trace, probe, home, 'restore'], 'installed-abrupt-runtime-restored'));
            assert.equal(restored.work.state, 'INTERRUPTED');
            assert.equal(JSON.parse(restored.run.data).cleanup, 'removed');
            assert.deepEqual(restored.budgets, quarantined.budgets);
            assert.equal(JSON.parse(await fs.readFile(barrier.journal.name, 'utf8')).state, 'removed');
            assert.equal(await fs.readFile(path.join(barrier.original.staging, 'consumer.cjs'), 'utf8'), sourceCandidate);
            const missing = path.join(root, 'temporarily-missing-original.jsonl'),
                count = requests.length,
                launchCount = read(db => db.prepare('SELECT COUNT(*) n FROM role_launches WHERE work=?').get(barrier.workId).n);
            let hold;
            await fs.rename(barrier.data.historyRef, missing);
            try {
                hold = JSON.parse(await installed(['change', 'resume', '--work', barrier.workId], 'installed-abrupt-history-held', 2));
            } finally { await fs.rename(missing, barrier.data.historyRef); }
            assert.equal(hold.reviewReady, false);
            assert.ok(hold.blocked.some(reason => reason.includes('Required interrupted native history missing/empty')));
            assert.equal(hold.recordedNextAction, 'recover');
            assert.match(hold.nextAction, /restore.*original.*history/i);
            assert.ok(hold.nextAction.includes('change resume --work ' + barrier.workId));
            assert.equal(requests.length, count);
            assert.equal(read(db => db.prepare('SELECT COUNT(*) n FROM role_launches WHERE work=?').get(barrier.workId).n), launchCount);
            assert.deepEqual(read(db => db.prepare('SELECT * FROM budgets WHERE lineage=? ORDER BY kind').all(barrier.workId)).map(row => ({ ...row })), restored.budgets);
            const ready = JSON.parse(await installed(['change', 'resume', '--details', '--work', barrier.workId], 'installed-abrupt-same-work-ready'));
            assert.equal(ready.workId, barrier.workId);
            assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
            const selected = read(db => JSON.parse(db.prepare('SELECT data FROM change_state WHERE work=?').get(barrier.workId).data)),
                review = ready.launches.find(row => row.role === 'reviewer' && row.data.inputVersions.candidate === ready.candidateVersion),
                author = ready.launches.findLast(row => row.role === 'implementer' && row.status === 'COMPLETE');
            assert.ok(review && author);
            assert.notEqual(review.run, author.run);
            assert.equal(review.data.inputVersions.requirements, selected.requirementVersion);
            assert.equal(review.data.inputVersions.contracts, selected.contractsVersion);
            const checks = ready.checks.filter(row => row.candidate === ready.candidateVersion && row.verification === ready.verificationVersion);
            assert.ok(checks.length);
            for (const check of checks) {
                assert.equal(check.status, 'pass');
                assert.equal(check.data.actual.exitCode, 0);
                assert.equal(check.data.caseResults.complete, true);
                assert.deepEqual(check.data.caseResults.mismatches, []);
            }
            assert.equal(await fs.readFile(path.join(project, 'consumer.cjs'), 'utf8'), sourceBase);
            assert.deepEqual(await fs.readFile(barrier.data.historyRef), Buffer.from(barrier.history, 'base64'));
            const old = read(db => db.prepare('SELECT * FROM runs WHERE id=?').get(barrier.original.id));
            assert.equal(old.reservation, 'consumed');
            assert.equal(old.phase, 'INTERRUPTED');
            assert.equal(JSON.parse(old.data).cleanup, 'removed');
            const traces = [];
            for (const file of await fs.readdir(root)) if (file.startsWith('abrupt-loaded-')) {
                const value = JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
                assert.equal(await fs.realpath(value.node), await fs.realpath(node));
                assert.ok(value.loaded.length && value.loaded.every(url => url.startsWith(prefix)));
                traces.push(value);
            }
            assert.ok(traces.some(value => value.pid === barrier.process.pid));
            for (const required of ['/dist/controller/change-core.js', '/node_modules/@earendil-works/pi-coding-agent/']) assert.ok(traces.some(value => value.loaded.some(url => url.includes(required))), required);
            result.retainedInterruptedRunIds = [barrier.original.id];
            return {
                scope: 'Actual installed CLI/application model HTTP codec, SDK write and SIGKILL; owned runtime missing/restored, exact history hold/restore and original same-work normal replan/checks/review. Scripted judgment; no actual provider or remote send.',
                payload: path.basename(payload), workId: barrier.workId, producer: barrier.launch.id,
                originalRun: barrier.original.id, initialBudgets: quarantined.budgets,
                finalBudgets: read(db => db.prepare('SELECT * FROM budgets WHERE lineage=? ORDER BY kind').all(barrier.workId)),
                historyHold: hold.blocked, candidateVersion: ready.candidateVersion, trace: traces,
                preloadSha256: sha(await fs.readFile(trace)), retainedInterruptedRunIds: [barrier.original.id]
            };
        } catch (error) {
            setRoleResponseGate(null);
            try {
                await runCleanup(node, ['--import', trace, cleanup], 'abrupt-failed-world-owned-reconciliation', 20000);
                result.abruptFailureCleanup = 'Exact owned public-runtime reconciliation completed; failed world preserved';
            } catch (cleanupError) {
                throw new AggregateError([error, cleanupError], 'Abrupt qualification and exact owned reconciliation failed; preserve original journals');
            }
            throw error;
        }

    });
});
