import test from 'node:test';
import { managedCaseMs } from './bundle-timeouts.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { managedFixtureInputs, withInstalledManagedFixture, receiverBase, receiverCandidate, sourceBase, prepareInstalledPreload } from './managed-installed-fixture.mjs';
import { writeFixtureReceipts } from './fixture-receipts.mjs';
import { assertAgentStanding } from './managed-agent-endpoint.mjs';

for (const stale of (process.env.GITJIG_GOAL_ENDPOINT_CASE === 'positive' ? [false] : process.env.GITJIG_GOAL_ENDPOINT_CASE === 'stale' ? [true] : [false, true])) test(stale ? 'fresh installed goal refuses stale child evidence during actual distinct completion review' : 'fresh installed goal drives actual governed child and native endpoint before distinct completion review', { timeout: managedCaseMs.recovery }, async t => {
    const inputs = await managedFixtureInputs();
    await withInstalledManagedFixture(t, inputs, async ({ root, home, project, payload, env, run, cli, setOrdinaryResponder, setRoleResponseGate }) => {
        const git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git'),
            seed = path.join(root, 'goal receiver seed'),
            receiver = path.join(root, 'goal-receiver.git');
        await fs.mkdir(seed, { mode: 0o700 });
        await fs.writeFile(path.join(seed, 'consumer.cjs'), receiverBase);
        await fs.copyFile(path.join(project, 'check.cjs'), path.join(seed, 'check.cjs'));
        await run(git, ['init', '--initial-branch=main', seed], 'goal-receiver-seed-init');
        await run(git, ['-C', seed, 'add', 'consumer.cjs', 'check.cjs'], 'goal-receiver-seed-add');
        await run(git, [
            '-C', seed, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c',
            'commit.gpgsign=false', 'commit', '-m', 'Original goal native receiver basis'
        ], 'goal-receiver-seed-commit');
        await run(git, ['init', '--bare', receiver], 'goal-receiver-init');
        await run(git, ['-C', seed, 'push', receiver, 'HEAD:refs/heads/main'], 'goal-receiver-basis');
        const basis = (await run(git, ['--git-dir=' + receiver, 'rev-parse', 'refs/heads/main'], 'goal-native-basis')).trim(),
            profile = path.join(root, 'goal-target.json');
        await fs.writeFile(profile, JSON.stringify({
            projectId: 'P',
            path: receiver,
            ref: 'refs/heads/main',
            basisCommit: basis,
            publicationInventory: ['consumer.cjs', 'check.cjs'],
            authorizedDeltaPaths: ['consumer.cjs']
        }), { mode: 0o600 });
        const { targetId } = await cli(['effect', 'register-target', '--target-profile', profile, '--git-binary', git], 'goal-target-registration');
        const driver = path.join(root, 'goal-driver.mjs'), receipts = path.join(root, 'fixture-receipts.mjs');
        const trace = path.join(root, 'goal-trace.mjs'), createdFile = path.join(root, 'goal-created.json');
        const receiptSource = await fs.readFile('tests/installation/fixture-receipts.mjs');
        await fs.writeFile(receipts, receiptSource, { flag: 'wx', mode: 0o400 });
        await fs.copyFile('tests/installation/goal-endpoint-driver.mjs', driver);
        await prepareInstalledPreload(trace, 'managed-trace.mjs', { kind: 'goal', root, payload, drivers: [driver, receipts] });
        env.TMPDIR = path.join(home, 'artifacts');
        await run(path.join(home, 'bootstrap/node'), ['--import', trace, driver, payload, home, targetId, git, createdFile], 'goal-owner-create', 25000);
        const original = JSON.parse(await fs.readFile(createdFile, 'utf8'));
        const database = path.join(home, 'state/controller.sqlite'),
            read = fn => {
                const db = new DatabaseSync(database, { readOnly: true });
                try { return fn(db); } finally { db.close(); }
            };
        let authorTurn = 0, reviewCalls = 0, assigned, integrated, capsule, waitBarrier, heldError;
        const value = (body, name) => {
            const names = new Map(body.messages.flatMap(message => (message.tool_calls ?? []).map(call => [call.id, call.function.name]))),
                row = body.messages.findLast(message => message.role === 'tool' && names.get(message.tool_call_id) === name);
            assert.ok(row, 'Actual goal SDK result ' + name);
            const text = typeof row.content === 'string' ? row.content : row.content.filter(part => part.type === 'text').map(part => part.text).join('');
            try { return JSON.parse(text); } catch { return { error: text }; }
        };
        setRoleResponseGate(async ({ text, answer }) => {
            if (waitBarrier || !text.startsWith('Perform the assigned implementer task') || answer.tool) return;
            const goal = read(db => db.prepare('SELECT * FROM goals WHERE id=?').get(original.goal.goalId));
            assert.equal(goal.state, 'WAITING_DEPENDENCY');
            assert.equal(JSON.parse(goal.data).startedAttempts, 1);
            assert.equal(JSON.parse(goal.data).acceptedReview, undefined);
            assert.equal(read(db => db.prepare('SELECT COUNT(*) n FROM effect_operations').get().n), 0);
            assert.equal(read(db => db.prepare('SELECT COUNT(*) n FROM goal_reviews').get().n), 0);
            waitBarrier = { goalId: goal.id, state: goal.state, startedAttempts: 1, noEffect: true };
            await fs.writeFile(path.join(root, 'goal-child-wait-barrier.json'), JSON.stringify(waitBarrier), { mode: 0o600 });
        });
        setOrdinaryResponder(async body => {
            if (body.tools.some(tool => tool.function.name === 'goal_review')) {
                assert.deepEqual(body.tools.map(tool => tool.function.name).sort(), ['goal_review', 'goal_status', 'read']);
                reviewCalls++;
                if (body.messages.at(-1).role === 'tool') return { text: 'Independent installed goal criterion review settled' };
                const first = body.messages.find(message => message.role === 'user'),
                    text = typeof first.content === 'string' ? first.content : first.content.filter(part => part.type === 'text').map(part => part.text).join('');
                capsule = JSON.parse(text.split('Evidence capsule:\n')[1]);
                assert.equal(capsule.goal, original.goal.goalId);
                assert.equal(capsule.operations.length, 1);
                assert.equal(capsule.operations[0].phase, 'CONFIRMED');
                assert.equal(capsule.operations[0].target, targetId);
                assert.ok(capsule.governed.length);
                if (stale) {
                    // Both readers poll for the name. A visible file must contain a complete record.
                    await writeFixtureReceipts(t.signal, [[createdFile + '.command', { assignmentId: assigned.assignmentId }]]);
                    let commandReceipt;
                    for (let attempt = 0; attempt < 400; attempt++) {
                        try {
                            commandReceipt = JSON.parse(await fs.readFile(createdFile + '.command-receipt', 'utf8'));
                            break;
                        } catch (error) {
                            if (error.code !== 'ENOENT') throw error;
                        }
                        await delay(25, undefined, { signal: t.signal });
                    }
                    assert.ok(commandReceipt, 'Original public owner direction completed before releasing held review');
                    assert.equal(commandReceipt.goalState, 'REVIEWING');
                    assert.equal(
                        read(db => db.prepare('SELECT direction FROM conversation_state WHERE conversation=?').get(original.conversation.conversationId).direction),
                        commandReceipt.parent.directionRevision
                    );
                    assert.equal(
                        read(db => db.prepare('SELECT direction FROM conversation_state WHERE conversation=?').get(commandReceipt.child.conversationId).direction),
                        commandReceipt.child.directionRevision + 1
                    );
                }
                return {
                    tool: {
                        name: 'goal_review',
                        arguments: {
                            verdict: 'pass',
                            reason: 'Frozen current governed proof and original confirmed native endpoint meet both criteria',
                            findings: [],
                            resolvedFindingIds: []
                        }
                    }
                };
            }
            if (heldError) return { text: 'Original goal requires owner input: ' + heldError };
            const needOwner = error => {
                heldError = error;
                return {
                    tool: {
                        name: 'goal_progress',
                        arguments: {
                            disposition: 'need-owner',
                            plan: 'Preserve original explicit goal and scope',
                            nextAction: 'Inspect original owner delegation and current task',
                            reason: error,
                            resultIds: []
                        }
                    }
                };
            };
            switch (authorTurn++) {
                case 0: return {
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
                case 1: assigned = value(body, 'conversation_assign'); if (assigned.error) return needOwner(assigned.error); return { tool: { name: 'conversation_wait', arguments: { resultHandles: [assigned.assignmentId] } } };
                case 2: return { tool: { name: 'conversation_integrate', arguments: { reviewedAssignmentId: assigned.assignmentId, targetId } } };
                case 3: integrated = value(body, 'conversation_integrate'); if (integrated.error) return needOwner(integrated.error); return { tool: { name: 'conversation_wait', arguments: { resultHandles: [integrated.assignmentId] } } };
                case 4: return {
                    tool: {
                        name: 'goal_progress',
                        arguments: {
                            disposition: 'propose-completion',
                            plan: 'Original child procedure and native outcome are settled',
                            nextAction: 'Distinct criterion completion review',
                            reason: 'Actual original endpoint is confirmed; completion remains provisional',
                            resultIds: []
                        }
                    }
                };
                case 5: return { text: 'Author proposal awaits independent completion review' };
                default: throw Error('Finite goal author HTTP request limit');
            }
        });
        const done = JSON.parse(await (stale ? run(path.join(home, 'bootstrap/node'), ['--import', trace, driver, payload, home, targetId, git, createdFile, 'run-stale'], 'goal-stale-completion-review', 100000) : run(path.join(home, 'bootstrap/node'), [
            '--import', trace, path.join(payload, 'dist/cli/entry.js'), 'goal', 'run', '--home', home,
            '--goal', original.goal.goalId, '--revision', String(original.goal.revision),
            '--delegate-projects', 'P', '--max-assignments', '2', '--delegate-integrations',
            'P:' + targetId + ':1', '--git-binary', git
        ], 'goal-current-native-endpoint', 100000)));
        setRoleResponseGate(null);
        const executionLabel = stale ? 'goal-stale-completion-review' : 'goal-current-native-endpoint',
            invocation = JSON.parse(await fs.readFile(path.join(root, executionLabel + '.result.json'), 'utf8'));
        const executionTrace = JSON.parse(await fs.readFile(path.join(root, 'goal-loaded-' + invocation.pid + '.json'), 'utf8'));
        assert.equal(executionTrace.node, path.join(home, 'bootstrap/node'));
        assert.ok(executionTrace.modules.length);
        for (const module of executionTrace.modules) assert.ok(module.startsWith(payload + '/'));
        for (const module of [
            'dist/controller/goals.js', 'dist/controller/ordinary.js', 'dist/controller/coordination.js',
            'dist/pi/goal-tools.js',
            'node_modules/@earendil-works/pi-coding-agent/dist/core/agent-session.js'
        ]) assert.ok(executionTrace.modules.includes(path.join(payload, module)));
        if (!stale) assert.ok(executionTrace.modules.includes(path.join(payload, 'dist/cli/entry.js')));
        assert.deepEqual(await fs.readFile(receipts), receiptSource);
        const driverHash = createHash('sha256').update(await fs.readFile(driver)).digest('hex');
        assert.equal(driverHash, createHash('sha256').update(await fs.readFile('tests/installation/goal-endpoint-driver.mjs')).digest('hex'));
        assert.equal(done.state, stale ? 'BLOCKED' : 'COMPLETED', done.reason);
        assert.equal(done.startedAttempts, 4);
        assert.deepEqual(done.attempts.map(attempt => attempt.kind), ['author', 'author', 'author', 'reviewer']);
        assert.equal(authorTurn, 6);
        assert.equal(reviewCalls, stale ? 1 : 2);
        assert.ok(waitBarrier && capsule);
        if (stale) assert.equal(done.acceptedReview, undefined); else assert.ok(done.acceptedReview);
        assert.notEqual(done.reviewConversationId, original.conversation.conversationId);
        const displayedInputs = read(db => db.prepare(`SELECT json_extract(o.data,'$.kind') AS kind
            FROM goal_attempts a JOIN observations o ON o.run=a.run WHERE a.goal=?
            AND json_extract(o.data,'$.kind') IN ('goal-start','wait-resume') ORDER BY a.ordinal`).all(done.goalId));
        assert.deepEqual(displayedInputs.map(item => item.kind), ['goal-start', 'wait-resume', 'wait-resume']);
        const childWork = assigned.workId ?? read(db => db.prepare('SELECT work FROM conversation_assignments WHERE id=?').get(assigned.assignmentId).work);
        const child = await cli(['change', 'inspect', '--work', childWork], 'goal-child-current');
        assert.equal(child.reviewReady, !stale);
        if (stale) {
            assert.equal(done.reason, 'Independent completion review did not produce a usable result');
            const reviewer = done.attempts.at(-1), result = reviewer.data.result;
            assert.equal(reviewer.state, 'UNAVAILABLE');
            assert.equal(result.runId, reviewer.runId);
            assert.equal(result.conversationId, reviewer.conversationId);
            assert.match(result.failure, /A request affecting this work is still pending/);
            assert.ok(result.failure.includes('/work ' + childWork));
        }
        const s = new DatabaseSync(database, { readOnly: true });
        try {
            const a = s.prepare('SELECT * FROM conversation_assignments WHERE id=?').get(assigned.assignmentId),
                alias = s.prepare('SELECT * FROM conversation_assignments WHERE id=?').get(integrated.assignmentId),
                op = s.prepare('SELECT * FROM effect_operations WHERE id=?').get(JSON.parse(alias.data).effectOperationId),
                grant = s.prepare('SELECT * FROM effect_delegations WHERE id=?').get(op.grant_id),
                parent = s.prepare('SELECT work FROM conversation_state WHERE conversation=?').get(original.conversation.conversationId),
                selected = JSON.parse(s.prepare('SELECT data FROM change_state WHERE work=?').get(a.work).data),
                review = child.launches.find(launch => launch.id === selected.selection.general);
            assert.equal(a.state, 'COMPLETE');
            assert.equal(alias.state, 'COMPLETE');
            assert.equal(op.phase, 'CONFIRMED');
            assert.equal(grant.root, parent.work);
            assert.equal(JSON.parse(grant.data).operationLimit, 1);
            if (!stale) assertAgentStanding(s, { parentWork: parent.work, grant, review, selected });
            assert.equal(s.prepare("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").get().n, 1);
            assert.equal(s.prepare("SELECT COUNT(*) n FROM runs WHERE phase!='SETTLED'").get().n, 0);
            assert.equal(s.prepare("SELECT COUNT(*) n FROM capacity_leases WHERE state!='RELEASED'").get().n, 0);
            assert.equal(s.prepare('SELECT COUNT(*) n FROM budgets WHERE reserved!=0').get().n, 0);
            const head = (await run(git, ['--git-dir=' + receiver, 'rev-parse', 'refs/heads/main'], 'goal-final-native-head')).trim();
            assert.equal(head, JSON.parse(op.data).integrationCommit);
            assert.equal(await run(git, ['--git-dir=' + receiver, 'show', head + ':consumer.cjs'], 'goal-final-native-consumer'), receiverCandidate);
            assert.equal(await fs.readFile(path.join(project, 'consumer.cjs'), 'utf8'), sourceBase);
            await fs.writeFile(path.join(root, 'goal-endpoint.json'), JSON.stringify({ goal: done, original, assignment: a, operation: op, grant, head, capsule, waitBarrier, stale, executionTrace, driverHash }, null, 2), { mode: 0o600 });
            return {
                goalEndpoint: {
                    stale,
                    goalId: done.goalId,
                    parentWork: parent.work,
                    workId: a.work,
                    assignmentId: a.id,
                    operationId: op.id,
                    head,
                    scope: 'Actual fresh installed goal entry, SDK WAIT child/procedures/native endpoint and distinct completion reviewer; owned scripted HTTP judgment only'
                }
            };
        } finally { s.close(); }
    });
});
