import test from 'node:test';
import { managedCaseMs } from './bundle-timeouts.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { managedFixtureInputs, withInstalledManagedFixture, receiverBase, receiverCandidate, sourceBase, sourceCandidate, prepareInstalledPreload } from './managed-installed-fixture.mjs';
import { contextAdmissionSteps, installedAgentEndpoint } from './managed-agent-endpoint.mjs';
import { disposableRuntimeRoute } from '../runtime/profile.mjs';

for (const historyMissing of [false, true]) test(historyMissing ? 'fresh installed original inherited abrupt recovery refuses missing history then retries the same task' : 'fresh installed original inherited SDK write survives SIGKILL and reaches its same-task endpoint', { timeout: managedCaseMs.recovery }, async t => {
    const inputs = await managedFixtureInputs();
    const runtime = await disposableRuntimeRoute(t);
    await withInstalledManagedFixture(t, { ...inputs, runtime: { ...inputs.runtime, dockerConfigDirectory: runtime.directory } }, async fixture => {
        const { root, home, project, payload, env, run, runCleanup, requests, setOrdinaryResponder, setRoleResponseGate } = fixture;
        const git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git'),
            seed = path.join(root, 'receiver seed');
        await fs.mkdir(seed, { mode: 0o700 });
        await fs.writeFile(path.join(seed, 'consumer.cjs'), receiverBase);
        await fs.copyFile(path.join(project, 'check.cjs'), path.join(seed, 'check.cjs'));
        await run(git, ['init', '--initial-branch=main', seed], 'context-seed-init');
        await run(git, ['-C', seed, 'add', 'consumer.cjs', 'check.cjs'], 'context-seed-add');
        await run(git, [
            '-C', seed, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c',
            'commit.gpgsign=false', 'commit', '-m', 'Original context endpoint basis'
        ], 'context-seed-commit');
        const driver = path.join(root, 'context-driver.mjs'), trace = path.join(root, 'context-trace.mjs');
        await fs.copyFile('tests/installation/context-assignment-abrupt-driver.mjs', driver);
        await prepareInstalledPreload(trace, 'managed-trace.mjs', { kind: 'context', root, payload, drivers: [driver], crashOnSignal: true });
        env.NODE_OPTIONS = '--import=' + JSON.stringify(trace);
        env.TMPDIR = path.join(home, 'artifacts');
        const boundTerminal = async (label, steps, timeoutSeconds = 12, args = []) => {
            const file = path.join(root, label + '.json');
            await fs.writeFile(file, JSON.stringify({
                command: [path.join(home, 'bootstrap/node'), '--import', trace, path.join(payload, 'dist/cli/entry.js'), ...args, '--home', home],
                env,
                steps,
                timeoutSeconds,
                expectedInputs: 0,
                database: path.join(home, 'state/controller.sqlite'),
                output: file + '.terminal',
                gracefulShutdownSeconds: 8
            }), { mode: 0o600 });
            const receipt = JSON.parse(await run('/usr/bin/python3', [path.resolve('tests/cli/fork-ui-pty.py'), file], label, (timeoutSeconds + 12) * 1000));
            assert.equal(receipt.exitCode, 0);
            assert.equal(receipt.stages, steps.length);
            assert.equal(receipt.terminalRestored, true);
        };
        let original, barrier;
        const database = path.join(home, 'state/controller.sqlite'),
            read = fn => {
                const db = new DatabaseSync(database, { readOnly: true });
                try { return fn(db); } finally { db.close(); }
            },
            until = async fn => {
                const deadline = Date.now() + 30000;
                for (; ;) {
                    const value = await fn();
                    if (value) return value;
                    if (Date.now() > deadline) throw Error('Actual inherited abrupt barrier unavailable');
                    await new Promise(resolve => setTimeout(resolve, 20));
                }
            };
        const profile = JSON.parse(await fs.readFile(path.join(home, 'config/startup.json'), 'utf8')).runtime,
            route = ['--config', runtime.original, '--context', profile.dockerContext];

        let endpoint;
        try {
            endpoint = await installedAgentEndpoint({
                ...fixture, terminal: boundTerminal, receiverBase, receiverCandidate, sourceBase, prepareCoordinator: async ({ targetId }) => {
                    let seedPhase = 0;
                    setOrdinaryResponder(body => {
                        if (!body.messages.some(message => JSON.stringify(message.content).includes('Admit original inherited task'))) return { text: 'Original installed context before cancellation' };
                        if (seedPhase++ === 0) return {
                            tool: {
                                name: 'conversation_assign',
                                arguments: {
                                    projectId: 'P',
                                    instructions: 'Export3 using the existing consumer; publish only agent delta and keep the user local edit local',
                                    operation: 'change',
                                    resultDependency: true
                                }
                            }
                        };
                        const names = new Map(body.messages.flatMap(message => (message.tool_calls ?? []).map(call => [call.id, call.function.name]))),
                            result = body.messages.findLast(message => message.role === 'tool' && names.get(message.tool_call_id) === 'conversation_assign'),
                            receipt = JSON.parse(typeof result.content === 'string' ? result.content : result.content.filter(p => p.type === 'text').map(p => p.text).join(''));
                        return { tool: { name: 'conversation_wait', arguments: { resultHandles: [receipt.assignmentId] } } };
                    });
                    const file = path.join(root, 'context-original.json');
                    setRoleResponseGate(async ({ text, body, answer, response }) => {
                        if (barrier || !text.startsWith('Perform the assigned implementer task') || answer.tool) return;
                        const call = body.messages.flatMap(message => message.tool_calls ?? []).find(call => call.function.name === 'write'),
                            returned = body.messages.find(message => message.role === 'tool' && message.tool_call_id === call?.id);
                        assert.ok(call && returned);
                        assert.match(JSON.stringify(returned.content), /Successfully wrote/);
                        const saved = await until(async () => {
                            try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) {
                                if (error.code === 'ENOENT') return null;
                                throw error;
                            }
                        }),
                            actor = JSON.parse(saved.assignment.data).source;
                        const parent = await until(() => read(db => {
                            const run = db.prepare('SELECT * FROM runs WHERE id=?').get(actor.runId);
                            return run?.phase === 'SETTLED' && run.reservation === 'consumed' ? run : null;
                        }));
                        assert.equal(JSON.parse(parent.data).outcome, 'waiting');
                        const view = read(db => db.prepare('SELECT * FROM conversation_state WHERE conversation=?').get(saved.conversationId)),
                            scheduler = JSON.parse(view.data);
                        assert.equal(view.resource, 'WAITING');
                        assert.deepEqual(scheduler.sourceIdentity, actor);
                        assert.deepEqual(scheduler.waitHandles, [saved.assignmentId]);
                        assert.equal(scheduler.continuationAuthorized, true);
                        const deps = read(db => db.prepare('SELECT * FROM conversation_dependencies WHERE assignment=?').all(saved.assignmentId));
                        assert.equal(deps.length, 1);
                        assert.equal(deps[0].state, 'PENDING');
                        assert.deepEqual(JSON.parse(deps[0].data).source, actor);
                        const launch = read(db => db.prepare("SELECT * FROM role_launches WHERE work=? AND role='implementer' ORDER BY rowid DESC LIMIT 1").get(saved.child.id)),
                            run = read(db => db.prepare('SELECT * FROM runs WHERE id=?').get(launch.run)),
                            data = JSON.parse(run.data);
                        assert.equal(run.epoch, launch.epoch);
                        assert.equal(run.reservation, 'reserved');
                        assert.equal(data.launchId, launch.id);
                        assert.equal(JSON.parse(call.function.arguments).path, 'consumer.cjs');
                        assert.equal(JSON.parse(call.function.arguments).content, sourceCandidate);
                        const history = await fs.readFile(data.historyRef),
                            entries = history.toString().trim().split('\n').map(line => JSON.parse(line)),
                            nativeCall = entries.flatMap(e => e.type === 'message' && e.message.role === 'assistant' ? e.message.content.filter(part => part.type === 'toolCall' && part.id === call.id) : []),
                            nativeResult = entries.find(e => e.type === 'message' && e.message.role === 'toolResult' && e.message.toolCallId === call.id);
                        assert.equal(nativeCall.length, 1);
                        assert.deepEqual(nativeCall[0].arguments, JSON.parse(call.function.arguments));
                        assert.ok(nativeResult);
                        assert.equal(nativeResult.message.isError, false);
                        assert.match(JSON.stringify(nativeResult), /Successfully wrote/);
                        assert.equal(createHash('sha256').update(history.subarray(0, data.nativeCheckpoint.bytes)).digest('hex'), data.nativeCheckpoint.sha256);
                        assert.equal(await fs.readFile(path.join(run.staging, 'consumer.cjs'), 'utf8'), nativeCall[0].arguments.content);
                        assert.equal(data.runtimeProfile.dockerConfigDirectory, runtime.directory);
                        const journal = await until(async () => {
                            for (const name of await fs.readdir(path.join(home, 'state/runtime'))) {
                                if (!name.endsWith('.json')) continue;
                                const file = path.join(home, 'state/runtime', name), value = JSON.parse(await fs.readFile(file, 'utf8'));
                                if (value.runId === run.id && value.workId === saved.child.id && value.id) return { file, value };
                            }
                        }),
                            container = JSON.parse(await runNative(profile.dockerBinary, [...route, 'inspect', journal.value.id], 'inherited-owned-before'))[0];
                        assert.equal(container.State.Running, true);
                        for (const [key, value] of [['gitjig.scope', journal.value.nonce], ['gitjig.work', saved.child.id], ['gitjig.run', run.id]]) assert.equal(container.Config.Labels[key], value);
                        const processId = JSON.parse(await fs.readFile(path.join(root, 'context-seed-process.json'), 'utf8')).pid;
                        barrier = { saved, parent, view, deps, launch, run, data, journal, history: history.toString('base64'), pid: processId };
                        await fs.writeFile(path.join(root, 'inherited-abrupt-barrier.json'), JSON.stringify(barrier, null, 2), { mode: 0o600 });
                        const closed = new Promise(resolve => response.once('close', resolve));
                        process.kill(processId, 'SIGUSR2');
                        await closed;
                    });
                    const runNative = run;
                    try {
                        await run(path.join(home, 'bootstrap/node'), [driver, payload, home, targetId, git, file, 'cut'], 'context-original-abrupt', 70000, { code: null, signal: 'SIGKILL' });
                    } finally { setRoleResponseGate(null); }
                    assert.ok(barrier);
                    assert.throws(() => process.kill(barrier.pid, 0), { code: 'ESRCH' });
                    const probe = async (mode, label) => JSON.parse(await run(path.join(home, 'bootstrap/node'), [driver, payload, home, targetId, git, file, mode], label, 25000));
                    const unknown = await runtime.whileUnavailable(async () => {
                        const snapshot = await probe('missing', 'inherited-runtime-unavailable');
                        const old = snapshot.runs.find(r => r.id === barrier.run.id);
                        assert.equal(snapshot.work.state, 'UNKNOWN');
                        assert.equal(old.reservation, 'consumed');
                        assert.equal(JSON.parse(old.data).cleanup, 'quarantined-runtime-unavailable');
                        const live = JSON.parse(await runNative(profile.dockerBinary, [...route, 'inspect', barrier.journal.value.id], 'inherited-owned-quarantined'))[0];
                        assert.equal(live.State.Running, true);
                        assert.equal(live.Config.Labels['gitjig.run'], barrier.run.id);
                        return snapshot;
                    });
                    const restored = await probe('cleanup', 'inherited-runtime-restored');
                    assert.equal(restored.work.state, 'INTERRUPTED');
                    assert.deepEqual(restored.budgets, unknown.budgets);
                    assert.deepEqual(restored.coordinator, unknown.coordinator);
                    assert.equal(JSON.parse(restored.runs.find(r => r.id === barrier.run.id).data).cleanup, 'removed');
                    assert.deepEqual(await fs.readFile(barrier.data.historyRef), Buffer.from(barrier.history, 'base64'));
                    await run(path.join(home, 'bootstrap/node'), [driver, payload, home, targetId, git, file, 'restore'], 'context-original-owner-recovery', 25000);
                    original = JSON.parse(await fs.readFile(file, 'utf8'));
                    assert.ok(requests.length > 4);
                    original.retainedInterruptedRunIds = [barrier.run.id];
                    const unchanged = [
                        { sql: 'SELECT epoch FROM works WHERE id=?', params: [original.workId], rows: [[original.cancelledEpoch]] },
                        { sql: 'SELECT COUNT(*) FROM runs', rows: [[original.runs.length]] },
                        { sql: 'SELECT COUNT(*) FROM effect_operations', rows: [[0]] }
                    ];
                    const prepared = {
                        ...original,
                        readyWait: 'admission recovered · retained histories verified · no execution',
                        readyQueries: [
                            { sql: 'SELECT epoch FROM works WHERE id=?', params: [original.workId], rows: [[original.cancelledEpoch + 1]] },
                            { sql: 'SELECT COUNT(*) FROM runs', rows: [[original.runs.length]] },
                            { sql: 'SELECT COUNT(*) FROM effect_operations', rows: [[0]] }
                        ],
                        steps: contextAdmissionSteps(original.workId, 'CANCELLED', unchanged)
                    };
                    if (!historyMissing) return prepared;
                    const moved = path.join(root, 'temporarily-missing-inherited-producer.jsonl'),
                        childId = original.child.id,
                        before = {
                            requests: requests.length,
                            launches: read(db => db.prepare('SELECT COUNT(*) n FROM role_launches WHERE work=?').get(childId).n),
                            budgets: read(db => db.prepare('SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind').all(childId)),
                            shared: read(db => db.prepare('SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind').all(original.rootWorkId))
                        };
                    let negativeTurn = 0;
                    const value = (body, name) => {
                        const names = new Map(body.messages.flatMap(message => (message.tool_calls ?? []).map(call => [call.id, call.function.name]))),
                            row = body.messages.findLast(message => message.role === 'tool' && names.get(message.tool_call_id) === name);
                        assert.ok(row, 'Actual missing-history SDK result ' + name);
                        return JSON.parse(typeof row.content === 'string' ? row.content : row.content.filter(part => part.type === 'text').map(part => part.text).join(''));
                    };
                    setOrdinaryResponder(body => {
                        switch (negativeTurn++) {
                            case 0: return { tool: { name: 'conversation_status', arguments: { conversationId: original.assignment.target } } };
                            case 1: {
                                const observed = value(body, 'conversation_status');
                                return {
                                    tool: {
                                        name: 'conversation_recover_assignment',
                                        arguments: {
                                            assignmentId: original.assignmentId,
                                            expectedWorkEpoch: observed.workEpoch,
                                            observedDirectionRevision: observed.directionRevision,
                                            reason: 'Recover same original inherited task before checking missing producer history'
                                        }
                                    }
                                };
                            }
                            case 2: assert.equal(value(body, 'conversation_recover_assignment').state, 'RECOVERY_READY'); return { tool: { name: 'conversation_status', arguments: { conversationId: original.assignment.target } } };
                            case 3: return {
                                tool: {
                                    name: 'conversation_assign',
                                    arguments: {
                                        conversationId: original.assignment.target,
                                        observedDirectionRevision: value(body, 'conversation_status').directionRevision,
                                        projectId: 'P',
                                        instructions: 'Export3 using the existing consumer; publish only agent delta and keep the user local edit local',
                                        operation: 'change'
                                    }
                                }
                            };
                            case 4: assert.equal(value(body, 'conversation_assign').assignmentId, original.assignmentId); return { text: 'INHERITED_HISTORY_ATTEMPT_SUBMITTED' };
                            default: throw Error('Finite missing-history coordinator request limit');
                        }
                    });
                    const held = [
                        {
                            sql: 'SELECT state FROM conversation_assignments WHERE id=?',
                            params: [original.assignmentId],
                            rows: [['UNAVAILABLE']]
                        },
                        {
                            sql: "SELECT COUNT(*) FROM change_state WHERE work=? AND phase='BLOCKED' AND json_extract(data,'$.blocked') LIKE '%Required interrupted native history missing/empty%'",
                            params: [childId],
                            rows: [[1]]
                        },
                        {
                            sql: "SELECT COUNT(*) FROM obligations WHERE work=? AND json_extract(data,'$.kind')='interrupted-producer' AND json_extract(data,'$.runId')=? AND json_extract(data,'$.state')='pending'",
                            params: [childId, barrier.run.id],
                            rows: [[1]]
                        },
                        { sql: 'SELECT COUNT(*) FROM role_launches WHERE work=?', params: [childId], rows: [[before.launches]] },
                        { sql: 'SELECT COUNT(*) FROM effect_operations', rows: [[0]] },
                        {
                            sql: 'SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind',
                            params: [childId],
                            rows: before.budgets.map(row => [row.kind, row.lim, row.consumed, row.reserved])
                        },
                        { sql: "SELECT COUNT(*) FROM capacity_leases WHERE work=? AND state!='RELEASED'", params: [childId], rows: [[0]] }
                    ];
                    await fs.rename(barrier.data.historyRef, moved);
                    try {
                        await boundTerminal('inherited-history-refusal', [
                            ...prepared.steps,
                            {
                                wait: prepared.readyWait,
                                queries: prepared.readyQueries,
                                send: 'Recover and reenter this same original task; preserve unavailable producer evidence\r'
                            },
                            { wait: 'INHERITED_HISTORY_ATTEMPT_SUBMITTED', queries: held, waitIdle: true, send: '/quit\x1b[27u\r' }
                        ], 45, [
                            'conversation', 'ui', '--delegate-projects', 'P', '--max-assignments', '2',
                            '--delegate-integrations', 'P:' + targetId + ':1', '--git-binary', git, '--conversation',
                            original.conversationId
                        ]);
                    } finally { await fs.rename(moved, barrier.data.historyRef); }
                    assert.equal(negativeTurn, 5);
                    assert.equal(requests.length, before.requests + 5);
                    assert.equal(read(db => db.prepare('SELECT COUNT(*) n FROM role_launches WHERE work=?').get(childId).n), before.launches);
                    assert.deepEqual(read(db => db.prepare('SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind').all(childId)), before.budgets);
                    const shared = read(db => db.prepare('SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind').all(original.rootWorkId));
                    assert.equal(shared[0].lim, before.shared[0].lim);
                    assert.equal(shared[0].consumed, before.shared[0].consumed + 1);
                    assert.equal(shared[0].reserved, 0);
                    original.assignmentAlreadyRestored = true;
                    original.priorOutcomes = [...original.priorOutcomes, 'delivered'];
                    original.runs = read(db => db.prepare('SELECT * FROM runs').all());
                    original.historyRefusal = {
                        before,
                        after: { requests: requests.length, shared },
                        terminal: 'inherited-history-refusal.json.terminal.progress.json',
                        sameAssignment: original.assignmentId,
                        missingHistory: barrier.data.historyRef,
                        oldRun: barrier.run.id
                    };
                    await fs.writeFile(file, JSON.stringify(original, null, 2), { mode: 0o600 });
                    return {
                        ...original,
                        steps: [],
                        readyWait: 'Model: original',
                        readyQueries: [
                            { sql: 'SELECT epoch FROM works WHERE id=?', params: [original.workId], rows: [[original.cancelledEpoch + 1]] },
                            { sql: 'SELECT COUNT(*) FROM runs', rows: [[original.runs.length]] },
                            { sql: 'SELECT COUNT(*) FROM effect_operations', rows: [[0]] }
                        ]
                    };

                }
            });
        } catch (error) {
            setRoleResponseGate(null);
            try {
                // The temporary route is restored before this catch. Even a timed-out
                // case must reconcile its own interrupted runtime before returning.
                await runCleanup(path.join(home, 'bootstrap/node'), [
                    driver, payload, home, 'cleanup', git, path.join(root, 'context-original.json'), 'cleanup-only',
                ], 'inherited-failed-owned-reconciliation', 25_000);
            } catch (cleanupError) {
                throw new AggregateError([error, cleanupError], 'Inherited abrupt qualification and exact owned reconciliation failed');
            }
            throw error;
        }
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try {
            const work = db.prepare('SELECT * FROM works WHERE id=?').get(original.workId), data = JSON.parse(work.data);
            assert.equal(work.source, original.original.work.source);
            assert.equal(work.lineage, original.rootWorkId);
            assert.equal(work.epoch, original.cancelledEpoch + 1);
            assert.deepEqual(data.contextOrigin, original.original.origin);
            assert.deepEqual(data.contextContinuation, JSON.parse(original.original.work.data).contextContinuation);
            assert.deepEqual({ ...db.prepare('SELECT * FROM sources WHERE id=?').get(original.original.event.id) }, original.original.event);
            const proof = JSON.parse(db.prepare('SELECT raw FROM sources WHERE id=?').get(data.contextAdmissionRecoverySource).raw);
            assert.equal(proof.histories.length, 2);
            assert.equal(proof.previousSource, null);
            const task = db.prepare('SELECT * FROM works WHERE id=?').get(original.child.id),
                assignment = db.prepare('SELECT * FROM conversation_assignments WHERE id=?').get(original.assignmentId);
            assert.equal(endpoint.assignmentId, original.assignmentId);
            assert.equal(endpoint.workId, original.child.id);
            assert.equal(assignment.state, 'COMPLETE');
            assert.equal(task.source, original.child.source);
            assert.deepEqual(JSON.parse(task.data).invocation, JSON.parse(original.child.data).invocation);
            assert.deepEqual(JSON.parse(task.data).contextOrigin, JSON.parse(original.child.data).contextOrigin);
            assert.equal(proof.cancelledWait.assignmentId, original.assignmentId);
            assert.deepEqual(await fs.readFile(barrier.data.historyRef), Buffer.from(barrier.history, 'base64'));
            assert.equal(await fs.readFile(path.join(barrier.run.staging, 'consumer.cjs'), 'utf8'), sourceCandidate);
            const old = db.prepare('SELECT * FROM runs WHERE id=?').get(barrier.run.id),
                producer = db.prepare('SELECT * FROM role_launches WHERE id=?').get(barrier.launch.id);
            assert.equal(old.phase, 'INTERRUPTED');
            assert.equal(old.reservation, 'consumed');
            assert.equal(old.epoch, barrier.run.epoch);
            assert.equal(JSON.parse(old.data).cleanup, 'removed');
            assert.equal(producer.run, barrier.run.id);
            assert.equal(producer.work, original.child.id);
            assert.equal(producer.epoch, barrier.launch.epoch);
            const recovered = db.prepare("SELECT data FROM obligations WHERE work=? AND json_extract(data,'$.kind')='interrupted-producer' AND json_extract(data,'$.runId')=?").all(
                original.child.id,
                barrier.run.id
            );
            assert.equal(recovered.length, 1);
            assert.equal(JSON.parse(recovered[0].data).state, 'resolved');
            assert.equal(JSON.parse(recovered[0].data).method, 'validated-native-entries-collected-before-replacement');
            assert.ok(original.ownerAllowanceExtension);
            const grant = db.prepare('SELECT * FROM effect_delegations WHERE id=?').get(original.grantId);
            assert.equal(grant.epoch, 2);
            assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_operations WHERE grant_id=?').get(grant.id).n, 1);
            for (const h of original.original.histories) {
                const bytes = await fs.readFile(h.historyRef), verified = proof.histories.find(p => p.historyRef === h.historyRef).verified;
                assert.equal(createHash('sha256').update(bytes.subarray(0, verified.bytes)).digest('hex'), verified.sha256);
            }
        } finally { db.close(); }
        const traces = [];
        for (const file of await fs.readdir(root)) if (file.startsWith('context-loaded-')) {
            const value = JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
            assert.equal(await fs.realpath(value.execPath), await fs.realpath(path.join(home, 'bootstrap/node')));
            assert.ok(value.modules.length);
            assert.ok(value.modules.every(file => file.startsWith(payload + path.sep)));
            traces.push(value);
        }
        assert.ok(traces.length >= 2);
        assert.ok(traces.some(value => value.modules.includes(path.join(payload, 'dist/controller/context-admission-recovery.js'))));
        return {
            retainedInterruptedRunIds: [barrier.run.id],
            contextRecovery: {
                ...endpoint,
                sourceRoot: original.rootWorkId,
                contextWork: original.workId,
                proofPreservesOriginal: true,
                boundPids: traces.map(v => v.pid),
                scope: 'Fresh installed original coordinator cancelled WAIT recovery, actual SDK same original inherited assignment/task recovery and reentry, real procedures and one original finite local send. Actual inherited implementer SDK write/result, settled original parent WAIT, SIGKILL, missing/restored exact runtime, same-A/D recovery, real current procedures and one local send. Scripted HTTP; no live-provider qualification.'
            }
        };
    });
});
