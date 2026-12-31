import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runIsolatedCase } from '../helpers/isolated-cases.mjs';
import path from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { openController } from '../../dist/controller/index.js';
import { coordination } from '../../dist/controller/coordination.js';
import { ordinaryWaitDiagnosticInputDigest } from '../../dist/controller/original-wait-outcome.js';
import { configureOwnedMergeFixture } from '../../.qualification/controller-testing.js';
import { subject } from './merge-controller-fixture.mjs';

// Actual public Pi SDK/native actor/root activation/tool/alias/budget/native
// merge are exercised. Successful software procedures and prior branch delivery
// remain EXPLICIT CONTROLLED premises, not installed workflow qualification.
// Control only when the private host may answer. The coordinator still has
// to admit the wait and the real merge reader still has to refuse the old head.
function mergeOrder(t) {
    const admitted = Promise.withResolvers();
    const refused = Promise.withResolvers();
    let hold = false;
    t.after(() => {
        admitted.resolve();
        refused.resolve();
    });
    return {
        async intercept({ req }) {
            if (hold && req.method === 'GET' && req.url === '/repos/owner/repo/pulls/12') {
                await admitted.promise;
            }
            return false;
        },
        observe(store, conversation, early) {
            hold = !early;
            store.db.function('record_merge_wait', (owner, assignment) => {
                if (owner === conversation) {
                    hold = false;
                    admitted.resolve(assignment);
                }
                return 0;
            });
            store.db.function('record_merge_refusal', (owner, assignment) => {
                if (owner === conversation) refused.resolve(assignment);
                return 0;
            });
            store.db.exec(`
                CREATE TEMP TRIGGER observe_merge_wait AFTER UPDATE OF resource ON conversation_state
                WHEN NEW.resource='WAITING'
                BEGIN SELECT record_merge_wait(NEW.conversation, json_extract(NEW.data,'$.waitHandles[0]')); END;
                CREATE TEMP TRIGGER observe_merge_refusal AFTER UPDATE OF state ON conversation_assignments
                WHEN NEW.state='UNAVAILABLE' AND json_extract(NEW.data,'$.operation')='effect-merge'
                BEGIN SELECT record_merge_refusal(NEW.source_conversation, NEW.id); END;
            `);
        },
        refused: refused.promise,
        admitted: admitted.promise,
    };
}

const isolatedScenario = process.env.GITJIG_MERGE_SDK_SCENARIO;
const scenarios = [
    'ready', 'ci-recovery', 'stale-source-wait', 'queued-source-retry', 'ci-to-source',
    'ci-to-source-restart', 'goal-queued-source', 'goal-refusal-before-wait',
    'cancel-before-diagnostic-dispatch', 'pause-before-diagnostic-dispatch',
    'cancel-paused-diagnostic', 'supersede-paused-diagnostic', 'cancel-goal-before-reservation',
    'cancel-diagnostic-waiting-capacity', 'cold-goal-before-prompt',
    'cold-goal-waiting-capacity', 'cold-goal-new-owner-direction',
    'cold-goal-new-owner-direction-mixed', 'cold-goal-after-prompt', 'cold-goal-cancel'
];
if (isolatedScenario) assert.ok(scenarios.includes(isolatedScenario), 'Choose a declared SDK merge scenario');

for (const scenario of isolatedScenario ? [isolatedScenario] : scenarios) {
    const name = `actual SDK coordinator uses its captured merge grant (${scenario})`;
    if (!isolatedScenario) {
        test(name, async t => {
            await runIsolatedCase(t, import.meta.filename, 'GITJIG_MERGE_SDK_SCENARIO', name, scenario);
        });
        continue;
    }
    test(name, { timeout: 30_000 }, async t => {
        const order = mergeOrder(t);
        const f = await subject(t, { intercept: order.intercept }), oldTmp = process.env.TMPDIR;
        await f.c.close();
        const configs = [{ projectId: 'P', targetId: f.targetId, operationLimit: 1, notifications: 'allow-merge-notifications' }];
        const cancelWaitingCapacity = scenario === 'cancel-diagnostic-waiting-capacity';
        let c = await openController({
            installationHome: f.home, mergeDelegations: configs, interactionDelegation: { projectIds: ['P'], maxAssignments: 2 },
            ...(cancelWaitingCapacity ? { capacityLimit: 1 } : {})
        });
        t.after(() => c.close());
        configureOwnedMergeFixture(c, { token: 'owned-native-merge-only', origin: f.native.origin, limits: { requestTimeoutMs: 2000 } });
        process.env.TMPDIR = path.join(f.home, 'artifacts');
        t.after(() => { if (oldTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldTmp; });
        const waitingCapacity = scenario === 'cold-goal-new-owner-direction' || scenario === 'cold-goal-waiting-capacity';
        const initial = c.createConversation(waitingCapacity ? { projectId: 'P' } : {}),
            cid = initial.conversationId,
            provider = 'merge-sdk-' + randomUUID(),
            api = 'merge-sdk-api-' + randomUUID();
        let action = async () => ({ text: 'Retained original owner root' }), identity, child, queued, result, calls = 0;
        const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
        const model = {
            provider,
            modelId: 'fixture',
            definition: {
                api,
                apiKey: 'fixture-only',
                baseUrl: 'http://unused.invalid',
                models: [{
                    id: 'fixture',
                    name: 'fixture',
                    reasoning: false,
                    input: ['text'],
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                    contextWindow: 100000,
                    maxTokens: 20000
                }],
                streamSimple(m, context) {
                    const stream = createAssistantMessageEventStream();
                    queueMicrotask(async () => {
                        try {
                            calls++;
                            identity = { ...c.getNativeHandle(cid).identity };
                            const next = await action(context),
                                message = {
                                    role: 'assistant',
                                    content: next.tool ? [{ type: 'toolCall', id: randomUUID(), name: next.tool.name, arguments: next.tool.arguments }] : [{ type: 'text', text: next.text }],
                                    api: m.api,
                                    provider: m.provider,
                                    model: m.id,
                                    usage,
                                    stopReason: next.tool ? 'toolUse' : 'stop',
                                    timestamp: Date.now()
                                };
                            stream.push({ type: 'done', reason: message.stopReason, message });
                            stream.end(message);
                        } catch (error) {
                            const message = {
                                role: 'assistant',
                                content: [],
                                api: m.api,
                                provider: m.provider,
                                model: m.id,
                                usage,
                                stopReason: 'error',
                                errorMessage: String(error),
                                timestamp: Date.now()
                            };
                            stream.push({ type: 'error', reason: 'error', error: message });
                            stream.end(message);
                        }
                    });
                    return stream;
                }
            }
        };
        async function turn(text) {
            await c.queueConversationInput({ conversationId: cid, expectedGeneration: c.inspectConversation(cid).generation, text, mode: 'idle' });
            const observed = await c.runConversation({ conversationId: cid, model });
            assert.equal(observed.status, 'delivered', JSON.stringify(observed));
            await c.ordinaryCore.drain();
            return observed;
        }
        const coldGoal = scenario.startsWith('cold-goal-');
        const pauseBeforeDispatch = ['pause-before-diagnostic-dispatch', 'cancel-paused-diagnostic', 'supersede-paused-diagnostic'].includes(scenario) || coldGoal;
        const cancelGoalBeforeReservation = scenario === 'cancel-goal-before-reservation';
        const early = scenario === 'goal-refusal-before-wait';
        const inGoal = early || scenario === 'goal-queued-source' || pauseBeforeDispatch || cancelGoalBeforeReservation;
        // Model a prior scope restoration on the host. All admissions must retain the actual conversation generation.
        if (waitingCapacity) await c.changeScope({ conversationId: cid, expectedGeneration: initial.generation, projectId: null });
        const root = inGoal && !waitingCapacity ? null : await turn('Owner explicitly permits one existing PR merge under the configured original finite grant');
        function rootGrant(id) {
            const grant = c.store.one('SELECT * FROM effect_delegations WHERE root=? AND target=?', id, f.targetId);
            assert.ok(grant);
            assert.equal(JSON.parse(grant.data).scope, 'delegation-lineage');
            assert.equal(JSON.parse(c.store.one('SELECT data FROM works WHERE id=?', id).data).ownerRootActivation.state, 'COMPLETE');
            return grant;
        }
        const grant = root && rootGrant(root.workId);
        async function reprepareOriginal() {
            f.native.options.head = f.native.subject.expectedHead;
            const review = c.inspectRetainedMergePreparation(queued.operationId);
            assert.equal(review.eligible, true, JSON.stringify(review.holds));
            assert.ok((await c.prepareRetainedOwnerMerge({ operationId: queued.operationId, expectedContext: review.fingerprint }, () => {})).ownerHandoff);
            assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', queued.assignmentId).state, 'COMPLETE');
        }
        const resultRows = context => context.messages.filter(message => message.role === 'toolResult').flatMap(message => message.content.filter(value => value.type === 'text').map(value => { try { return JSON.parse(value.text); } catch { return null; } })).filter(Boolean);
        const cancelBeforeDispatch = scenario === 'cancel-before-diagnostic-dispatch';
        const staleSource = scenario === 'stale-source-wait' || scenario === 'queued-source-retry' || inGoal || cancelBeforeDispatch || cancelWaitingCapacity;
        const reclassified = scenario.startsWith('ci-to-source');
        if (staleSource || reclassified) order.observe(c.store, cid, early);
        let emitted = false, waiting = false, resumed = false, reported = false;
        action = async context => {
            if (waiting) {
                resumed = true;
                if (early && !reported) {
                    const outcome = resultRows(context).findLast(row => row.state === 'original-recovery');
                    assert.equal(outcome?.waiting, false, JSON.stringify(resultRows(context)));
                    assert.equal(outcome.outcomes[0].assignmentId, queued.assignmentId);
                }
                if (inGoal && !reported) {
                    reported = true;
                    return {
                        tool: {
                            name: 'goal_progress',
                            arguments: {
                                disposition: 'need-owner',
                                plan: 'Continue the original PR',
                                nextAction: 'Synchronize the source',
                                reason: 'The exact source changed',
                                resultIds: []
                            }
                        }
                    };
                }
                return { text: 'The original PR source must be synchronized before preparation can continue' };
            }
            if (emitted) {
                queued = resultRows(context).findLast(row => row.state === 'QUEUED' && row.operationId);
                assert.ok(queued, 'Actual SDK merge result supplies original operation handle');
                if (early) assert.equal(await order.refused, queued.assignmentId);
                if (staleSource || reclassified) {
                    waiting = true;
                    return { tool: { name: 'conversation_wait', arguments: { resultHandles: [queued.assignmentId] } } };
                }
                return { text: 'Original merge queued; native result not yet claimed' };
            }
            emitted = true;
            const rootWork = root?.workId ?? identity.workId;
            if (inGoal) rootGrant(rootWork);
            const controls = coordination({
                store: c.store,
                interactions: c.interactionCore,
                identity,
                entry() { c.entry(identity.runId); },
                delegation: JSON.parse(c.store.one('SELECT data FROM works WHERE id=?', rootWork).data).delegation,
                modelMode: { kind: 'explicit', provider, modelId: 'fixture' },
                launch() {},
                onWait() {}
            });
            const assignment = controls.assign({
                projectId: 'P',
                instructions: 'Controlled previously reviewed publication premise for native merge admission',
                operation: 'change'
            }),
                row = c.store.one('SELECT * FROM conversation_assignments WHERE id=?', assignment.assignmentId),
                data = JSON.parse(row.data);
            child = await c.changes.begin({ projectId: 'P', request: 'Controlled previously reviewed publication premise for native merge admission' }, {
                kind: 'agent-governed-assignment',
                actor: data.source,
                delegationRoot: rootWork,
                sourceEvent: data.instructionsSource,
                conversationId: row.target,
                assignmentId: row.id
            });
            c.store.run('UPDATE conversation_assignments SET state=? WHERE id=?', 'COMPLETE', row.id);
            c.store.run('UPDATE conversation_state SET work=? WHERE conversation=?', child.workId, row.target);
            const evidence = {
                workId: child.workId,
                epoch: 1,
                generation: 1,
                versions: { candidate: 'CONTROLLED-SDK-CANDIDATE' },
                fingerprint: 'CONTROLLED-' + child.workId
            };
            c.changes.currentEvidence = async work => {
                assert.equal(work, child.workId);
                return structuredClone(evidence);
            };
            c.changes.assertCurrentEvidence = value => assert.deepEqual(value, evidence, 'Only explicit controlled current software premise');
            const old = c.store.one('SELECT * FROM effect_operations WHERE id=?', f.branchOperationId),
                operation = randomUUID(),
                branchGrant = randomUUID();
            c.store.run(
                'INSERT INTO effect_delegations VALUES(?,?,?,?,?)',
                branchGrant,
                rootWork,
                old.target,
                1,
                JSON.stringify({ kind: 'github-existing-ref', mode: 'ordinary', scope: 'delegation-lineage', operationLimit: 1, rootEpoch: 1, projectId: 'P' })
            );
            c.store.run(
                'INSERT INTO effect_operations VALUES(?,?,?,?,?,?)',
                operation,
                child.workId,
                old.target,
                branchGrant,
                'CONFIRMED',
                JSON.stringify({ ...JSON.parse(old.data), evidence, reviewedAssignmentId: row.id })
            );
            return {
                tool: {
                    name: 'conversation_merge',
                    arguments: { reviewedAssignmentId: row.id, targetId: f.targetId, branchOperationId: operation }
                }
            };
        };
        async function startWait() {
            await c.queueConversationInput({
                conversationId: cid,
                expectedGeneration: c.inspectConversation(cid).generation,
                text: 'Queue the reviewed PR handoff and wait for its exact outcome',
                mode: 'idle'
            });
            const result = await c.runConversation({ conversationId: cid, model });
            assert.equal(result.status, 'waiting', JSON.stringify(result));
        }
        if (staleSource) {
            const reached = Promise.withResolvers(), release = Promise.withResolvers();
            t.signal.addEventListener('abort', () => release.resolve(), { once: true });
            c.store.db.exec(`CREATE TEMP TRIGGER require_observed_diagnostic BEFORE UPDATE ON conversation_dependencies
   WHEN NEW.state='RESOLVED' AND json_type(NEW.data,'$.mergeDiagnostic')='object' AND NOT EXISTS (
    SELECT 1 FROM observations WHERE run=json_extract(NEW.data,'$.mergeDiagnostic.runId')
    AND json_extract(data,'$.type')='native-user-boundary'
    AND json_extract(data,'$.initialInputId')=json_extract(NEW.data,'$.mergeDiagnostic.inputId'))
   BEGIN SELECT RAISE(ABORT, 'diagnostic dependency requires the original input observation'); END`);
            if (scenario === 'queued-source-retry' || inGoal && !pauseBeforeDispatch) {
                const ordinary = c.ordinary, run = ordinary.runInner.bind(ordinary);
                ordinary.runInner = async options => {
                    const state = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
                    if (state.explicitContinuation?.inputId === options.initialInputId && state.explicitContinuation?.mergeDiagnosticAssignments) {
                        reached.resolve();
                        await release.promise;
                    }
                    return run(options);
                };
            }
            if (cancelBeforeDispatch || pauseBeforeDispatch) {
                const interactions = c.interactionCore, deliver = interactions.deliverNotices.bind(interactions);
                let held = false;
                interactions.deliverNotices = async conversation => {
                    const state = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
                    if (!held && conversation === cid && state.explicitContinuation?.newRunId && state.explicitContinuation?.mergeDiagnosticAssignments) {
                        held = true;
                        reached.resolve(state.explicitContinuation);
                        await release.promise;
                    }
                    return deliver(conversation);
                };
            }
            let occupied, occupiedRun;
            if (cancelWaitingCapacity) {
                const ordinary = c.ordinary,
                    run = ordinary.runInner.bind(ordinary),
                    capacity = c.capacity,
                    acquire = capacity.acquire.bind(capacity);
                ordinary.runInner = async options => {
                    const receipt = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data).explicitContinuation;
                    if (receipt?.mergeDiagnosticAssignments && receipt.inputId === options.initialInputId) {
                        // Controlled unrelated work occupies the real capacity scheduler during continuation.
                        occupiedRun = randomUUID();
                        c.store.run("INSERT INTO runs VALUES (?,?,1,1,'CREATED',?,'reserved','{}')", occupiedRun, f.workId, f.home);
                        c.store.run("UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind='execution'", f.workId);
                        occupied = await acquire({ runId: occupiedRun, workId: f.workId, epoch: 1, kind: 'conversation' });
                    }
                    return run(options);
                };
                capacity.acquire = request => {
                    const lease = acquire(request);
                    const receipt = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data).explicitContinuation;
                    if (receipt?.newRunId === request.runId) reached.resolve(receipt);
                    return lease;
                };
            }
            f.native.options.head = f.native.options.base;
            if (inGoal) {
                const goal = c.createGoal({
                    endpoint: 'response',
                    conversationId: cid,
                    objective: 'Finish the original shared PR handoff',
                    criteria: ['The original reviewed work reaches the current handoff'],
                    turnLimit: 4
                });
                c.startGoal({ goalId: goal.goalId, expectedRevision: goal.revision, model });
                if (early) {
                    const observed = await c.waitGoal(goal.goalId);
                    assert.equal(observed.state, 'WAITING_INPUT');
                    assert.equal(observed.attempts.length, 1);
                    assert.equal(reported, true);
                    const assignment = c.store.one('SELECT state,data FROM conversation_assignments WHERE id=?', queued.assignmentId);
                    assert.equal(assignment.state, 'UNAVAILABLE');
                    const refused = c.inspectMerge(queued.operationId);
                    assert.equal(refused.phase, 'REFUSED');
                    assert.ok(refused.sourceAdvanceRequired?.runId, 'The original PR source must advance');
                    const result = JSON.parse(assignment.data).result;
                    assert.equal(result.operationId, queued.operationId);
                    assert.equal(result.sourceAdvanceRequired.runId, refused.sourceAdvanceRequired.runId);
                    assert.equal(refused.mergedCommit, null);
                    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs WHERE reservation=?', 'reserved').n, 0);
                    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM capacity_leases WHERE state!=?', 'RELEASED').n, 0);
                    assert.equal(f.native.puts(), 0);
                    f.native.pass();
                    return;
                }
                const receipt = await Promise.race([
                    reached.promise,
                    c.waitGoal(goal.goalId).then(view => {
                        throw Error('Goal reached ' + view.state + ' before the diagnostic pause');
                    }),
                ]);
                assert.equal(await order.admitted, queued.assignmentId);
                if (pauseBeforeDispatch) {
                    const started = c.inspectGoal(goal.goalId);
                    assert.equal(started.attempts.length, 2);
                    const correction = scenario === 'supersede-paused-diagnostic' && await c.queueConversationInput({
                        conversationId: cid, expectedGeneration: c.inspectConversation(cid).generation,
                        text: 'Keep this PR pending until I review the source', mode: 'idle'
                    });
                    const pause = c.pauseGoal({ goalId: goal.goalId, expectedRevision: started.revision, reason: 'Pause before the diagnostic prompt' });
                    release.resolve();
                    const paused = await pause;
                    assert.equal(paused.state, 'PAUSED');
                    assert.equal(resumed, false);
                    if (correction) {
                        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'CONFLICTED');
                        assert.deepEqual(c.inspectConversationInputs(cid).map(input => input.inputId), [correction.inputId]);
                        assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'PENDING');
                        assert.equal(paused.startedAttempts, 2);
                        assert.equal(f.native.puts(), 0);
                        f.native.pass();
                        return;
                    }
                    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'QUEUED');
                    if (scenario === 'cancel-paused-diagnostic') {
                        await c.cancelWork({ workId: child.workId });
                        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'CANCELLED');
                        assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'CANCELLED');
                        assert.equal(c.inspectGoal(goal.goalId).state, 'PAUSED');
                        assert.equal(resumed, false);
                        assert.equal(f.native.puts(), 0);
                        f.native.pass();
                        return;
                    }
                    let resume = paused;
                    if (coldGoal) {
                        // A controlled durable cut after reservation, before ordinary settlement. Startup and owner resume are real.
                        const old = c.store.one('SELECT * FROM runs WHERE id=?', receipt.newRunId), data = JSON.parse(old.data);
                        const mixed = scenario === 'cold-goal-new-owner-direction-mixed',
                            newerDirection = mixed || scenario === 'cold-goal-new-owner-direction';
                        const prompted = scenario === 'cold-goal-after-prompt';
                        if (waitingCapacity) {
                            const admitted = c.store.one('SELECT generation FROM conversation_inputs WHERE id=?', receipt.inputId).generation;
                            assert.notEqual(admitted, old.generation);
                            assert.equal(admitted, c.inspectConversation(cid).generation);
                            assert.equal(admitted, paused.attempts.at(-1).data.identity.generation);
                        }
                        for (const key of [
                            'cleanup', 'outcome', 'nativeSessionId', 'historyRef', 'nativeCheckpoint',
                            'nativeInputObserved', 'modelDispatchAttempted', 'allocatedNative', 'attainedNative',
                            'nativeClientInitialized', 'capacityId', 'admission'
                        ]) delete data[key];
                        assert.equal(data.nativePromptAttempted, undefined);
                        const phase = waitingCapacity ? 'WAITING_CAPACITY' : prompted ? 'RUNNING' : 'CREATED';
                        c.store.tx(() => {
                            c.store.run('DELETE FROM capacity_leases WHERE run=?', old.id);
                            if (waitingCapacity) {
                                data.capacityId = randomUUID();
                                data.admission = 'never-admitted';
                                c.store.run(
                                    "INSERT INTO capacity_leases VALUES (?,?,?,?,(SELECT COALESCE(MAX(sequence),0)+1 FROM capacity_leases),'QUEUED','{\"admitted\":false}')",
                                    data.capacityId,
                                    old.work,
                                    old.id,
                                    old.epoch
                                );
                            }
                            if (prompted) {
                                data.nativePromptAttempted = true;
                                data.unbound = true;
                            }
                            c.store.run("UPDATE budgets SET consumed=consumed-1,reserved=reserved+1 WHERE lineage=(SELECT lineage FROM works WHERE id=?) AND kind='execution'", old.work);
                            c.store.run("UPDATE runs SET phase=?,reservation='reserved',data=? WHERE id=?", phase, JSON.stringify(data), old.id);
                            c.store.run("UPDATE conversation_inputs SET state='INITIAL_RESERVED',data=json_remove(data,'$.interruptedRun') WHERE id=?", receipt.inputId);
                            c.store.run("UPDATE conversation_state SET resource='QUEUED' WHERE conversation=?", cid);
                            if (mixed) {
                                // Controlled sibling failure fence. The later owner selection must use the input's original digest.
                                const digest = ordinaryWaitDiagnosticInputDigest(c.store, receipt.inputId, { admittedGeneration: receipt.sourceIdentity.generation });
                                c.store.run(`UPDATE conversation_state SET data=json_set(data,
        '$.explicitContinuation.ordinaryDiagnosticFence',json(?),'$.explicitContinuation.ordinaryDiagnosticInputDigest',?) WHERE conversation=?`,
                                    JSON.stringify({ kind: 'ordinary-missing-report-wait/v1', assignmentIds: ['controlled-sibling'], digest: '0'.repeat(64) }), digest, cid);
                            }
                        });
                        const ownerInput = newerDirection ? await c.queueConversationInput({
                            conversationId: cid, expectedGeneration: c.inspectConversation(cid).generation,
                            text: 'Keep the original PR pending while I review the new source', mode: 'idle'
                        }) : undefined;
                        const previousCalls = calls, previousRequests = f.native.requests.length;
                        await c.close();
                        c = await openController({ installationHome: f.home, mergeDelegations: configs, interactionDelegation: { projectIds: ['P'], maxAssignments: 2 } });
                        const recovered = c.store.one('SELECT phase,reservation,data FROM runs WHERE id=?', old.id);
                        assert.equal(recovered.phase, 'INTERRUPTED');
                        assert.equal(recovered.reservation, waitingCapacity ? 'released' : 'consumed');
                        assert.equal(JSON.parse(recovered.data).cleanup, 'not-allocated');
                        assert.equal(calls, previousCalls);
                        assert.equal(f.native.requests.length, previousRequests);
                        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state,
                            ownerInput ? 'CONFLICTED' : prompted ? 'RECONCILIATION_REQUIRED' : 'QUEUED');
                        resume = c.inspectGoal(goal.goalId);
                        if (ownerInput) {
                            assert.deepEqual(c.store.all("SELECT id FROM conversation_inputs WHERE conversation=? AND state='QUEUED'", cid).map(row => row.id), [ownerInput.inputId]);
                            assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'PENDING');
                            assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', queued.assignmentId).state, 'UNAVAILABLE');
                            const allowance = () => c.store.one("SELECT reserved,consumed FROM budgets WHERE kind='execution' AND lineage=(SELECT lineage FROM works WHERE id=?)", old.work);
                            const settledAllowance = allowance();
                            await c.close();
                            c = await openController({ installationHome: f.home, mergeDelegations: configs, interactionDelegation: { projectIds: ['P'], maxAssignments: 2 } });
                            assert.deepEqual(allowance(), settledAllowance);
                            assert.equal(calls, previousCalls);
                            resume = c.inspectGoal(goal.goalId);
                            assert.throws(() => c.startGoal({ goalId: goal.goalId, expectedRevision: resume.revision, model }), /Explicit --input ID/);
                            if (mixed) {
                                const reportedRuns = new Set();
                                action = async () => {
                                    if (reportedRuns.has(identity.runId)) return { text: 'The original PR remains pending' };
                                    const disposition = reportedRuns.size ? 'need-owner' : 'continue';
                                    reportedRuns.add(identity.runId);
                                    return {
                                        tool: {
                                            name: 'goal_progress', arguments: {
                                                disposition, plan: 'Continue from the new owner direction',
                                                nextAction: 'Inspect the current source', reason: 'The original handoff stays pending', resultIds: []
                                            }
                                        }
                                    };
                                };
                            }
                            c.startGoal({ goalId: goal.goalId, expectedRevision: resume.revision, model, reconcileInputId: ownerInput.inputId });
                            const observed = await c.waitGoal(goal.goalId);
                            assert.equal(observed.state, 'WAITING_INPUT', JSON.stringify(observed));
                            assert.equal(observed.attempts.length, mixed ? 4 : 3);
                            assert.equal(observed.attempts[2].inputId, ownerInput.inputId);
                            assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'PENDING');
                            assert.equal(f.native.puts(), 0);
                            f.native.pass();
                            return;
                        }
                        if (prompted) {
                            assert.deepEqual(resume.authorInputHold, {
                                conversationId: cid, inputId: receipt.inputId, workId: old.work, runId: old.id
                            });
                            assert.throws(() => c.startGoal({ goalId: goal.goalId, expectedRevision: resume.revision, model }),
                                error => error.code === 'NATIVE_INPUT_RECOVERY_REQUIRED' && error.workId === old.work &&
                                    error.runId === old.id && error.message.includes(receipt.inputId) && error.recovery.includes(cid));
                            assert.deepEqual(c.inspectGoal(goal.goalId), resume);
                            assert.equal(calls, previousCalls);
                            assert.equal(f.native.requests.length, previousRequests);
                            assert.equal(resumed, false);
                            f.native.pass();
                            return;
                        }
                        assert.deepEqual(c.store.one('SELECT state,epoch,generation FROM works WHERE id=?', old.work),
                            c.store.one("SELECT 'ACTIVE' AS state,epoch,generation FROM runs WHERE id=?", old.id));
                        if (scenario === 'cold-goal-cancel') {
                            await c.pauseGoal({ goalId: goal.goalId, expectedRevision: resume.revision, reason: 'Cancel only the goal after recovery', cancel: true });
                            assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'CANCELLED');
                            configureOwnedMergeFixture(c, { token: 'owned-native-merge-only', origin: f.native.origin, limits: { requestTimeoutMs: 2000 } });
                            const evidence = JSON.parse(c.store.one('SELECT data FROM effect_operations WHERE id=?', queued.operationId).data).evidence;
                            c.changes.currentEvidence = async () => structuredClone(evidence);
                            c.changes.assertCurrentEvidence = value => assert.deepEqual(value, evidence);
                            await reprepareOriginal();
                            assert.equal(c.inspectGoal(goal.goalId).state, 'CANCELLED');
                            assert.equal(resumed, false);
                            assert.equal(f.native.puts(), 0);
                            f.native.pass();
                            return;
                        }
                    }
                    c.startGoal({ goalId: goal.goalId, expectedRevision: resume.revision, model });
                    const observed = await c.waitGoal(goal.goalId);
                    assert.equal(observed.state, 'WAITING_INPUT', JSON.stringify(observed));
                    assert.equal(observed.attempts.length, 3);
                    assert.equal(observed.attempts[2].inputId, receipt.inputId);
                    assert.ok(resumed && reported);
                    assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'RESOLVED');
                    assert.equal(f.native.puts(), 0);
                    f.native.pass();
                    return;
                }
                try {
                    const snapshot = c.inspectGoal(goal.goalId);
                    assert.equal(snapshot.state, 'WAITING_DEPENDENCY');
                    assert.equal(snapshot.attempts.length, 1);
                    assert.equal(c.inspectConversation(cid).state, 'IDLE');
                    c.goals.observeDependencies();
                    assert.equal(c.inspectGoal(goal.goalId).state, 'WAITING_DEPENDENCY');
                    if (cancelGoalBeforeReservation) {
                        const pending = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data).explicitContinuation;
                        const stopped = await c.pauseGoal({
                            goalId: goal.goalId,
                            expectedRevision: snapshot.revision,
                            reason: 'Cancel the goal while its diagnostic is queued',
                            cancel: true
                        });
                        assert.equal(stopped.state, 'CANCELLED');
                        assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', pending.inputId).state, 'CANCELLED');
                    }
                } finally { release.resolve(); }
                await c.ordinary.drain();
                if (cancelGoalBeforeReservation) {
                    assert.equal(c.inspectGoal(goal.goalId).attempts.length, 1);
                    assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', queued.assignmentId).state, 'UNAVAILABLE');
                    assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'PENDING');
                    assert.equal(resumed, false);
                    await reprepareOriginal();
                    assert.equal(c.inspectGoal(goal.goalId).state, 'CANCELLED');
                    assert.equal(f.native.puts(), 0);
                    f.native.pass();
                    return;
                }
                const observed = await c.waitGoal(goal.goalId);
                assert.equal(observed.state, 'WAITING_INPUT', JSON.stringify(observed));
                assert.equal(observed.attempts.length, 2);
                assert.equal(observed.attempts[0].state, 'CONTINUED');
                assert.equal(observed.attempts[1].data.report.disposition, 'need-owner');
                assert.ok(resumed && reported);
                assert.equal(f.native.puts(), 0);
                f.native.pass();
                return;
            }
            await startWait();
            if (cancelWaitingCapacity) {
                const receipt = await reached.promise;
                try {
                    assert.equal(c.store.one('SELECT phase FROM runs WHERE id=?', receipt.newRunId).phase, 'WAITING_CAPACITY');
                    await c.cancelWork({ workId: child.workId });
                    await c.ordinary.drain();
                    assert.equal(c.store.one('SELECT reservation FROM runs WHERE id=?', receipt.newRunId).reservation, 'released');
                    assert.equal(c.store.one('SELECT state FROM capacity_leases WHERE run=?', receipt.newRunId).state, 'CANCELLED');
                    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'CANCELLED');
                    assert.equal(resumed, false);
                } finally {
                    c.settleBudget(occupiedRun);
                    c.patchRun(occupiedRun, 'SETTLED', { cleanup: 'not-allocated' });
                    occupied.release({ cleanup: 'not-allocated', settled: true });
                }
                assert.equal(f.native.puts(), 0);
                f.native.pass();
                return;
            }
            if (cancelBeforeDispatch) {
                const receipt = await reached.promise;
                try { await c.cancelWork({ workId: child.workId }); } finally { release.resolve(); }
                await c.ordinary.drain();
                assert.equal(resumed, false);
                assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', queued.assignmentId).state, 'CANCELLED');
                assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'CANCELLED');
                assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state, 'CANCELLED');
                assert.equal(c.store.one("SELECT COUNT(*) AS n FROM observations WHERE run=? AND json_extract(data,'$.type')='native-user-boundary'", receipt.newRunId).n, 0);
                assert.equal(f.native.puts(), 0);
                f.native.pass();
                return;
            }
            if (scenario === 'queued-source-retry') await reached.promise;
            else await c.ordinaryCore.drain();
            try {
                const row = c.store.one('SELECT state,data FROM conversation_assignments WHERE id=?', queued.assignmentId);
                assert.equal(row.state, 'UNAVAILABLE');
                assert.ok(JSON.parse(row.data).result.sourceAdvanceRequired.runId);
                assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state,
                    scenario === 'queued-source-retry' ? 'PENDING' : 'RESOLVED');
                assert.equal(c.inspectMerge(queued.operationId).phase, 'REFUSED');
                const failureId = JSON.parse(row.data).resultId;
                if (scenario === 'queued-source-retry') {
                    const review = c.inspectRetainedMergePreparation(queued.operationId);
                    await assert.rejects(c.prepareRetainedOwnerMerge({ operationId: queued.operationId, expectedContext: review.fingerprint }, () => {}), /head differs/);
                    assert.notEqual(c.inspectMerge(queued.operationId).sourceAdvanceRequired.runId, JSON.parse(row.data).result.sourceAdvanceRequired.runId);
                    assert.deepEqual(c.store.one('SELECT state,data FROM conversation_assignments WHERE id=?', queued.assignmentId), row);
                }
                f.native.options.head = f.native.subject.expectedHead;
                const context = c.inspectRetainedMergePreparation(queued.operationId);
                assert.equal(context.eligible, true, JSON.stringify(context.holds));
                const prepared = await c.prepareRetainedOwnerMerge({ operationId: queued.operationId, expectedContext: context.fingerprint }, () => {});
                assert.ok(prepared.ownerHandoff);
                assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', queued.assignmentId).state, 'COMPLETE');
                assert.ok(c.inspectConversationResult(failureId).result.sourceAdvanceRequired);
            } finally { release.resolve(); }
            await c.ordinaryCore.drain();
            assert.ok(resumed, JSON.stringify(c.inspectConversation(cid)));
            assert.equal(f.native.puts(), 0);
            f.native.pass();
            return;
        }
        if (reclassified) {
            f.native.options.badCI = true;
            await startWait();
            await c.ordinaryCore.drain();
            const alias = () => c.store.one('SELECT state,data FROM conversation_assignments WHERE id=?', queued.assignmentId);
            const original = alias(), originalId = JSON.parse(original.data).resultId;
            const before = c.inspectConversationResult(originalId);
            assert.equal(original.state, 'UNAVAILABLE');
            const reprepare = () => {
                const context = c.inspectRetainedMergePreparation(queued.operationId);
                assert.equal(context.eligible, true, JSON.stringify(context.holds));
                return c.prepareRetainedOwnerMerge({ operationId: queued.operationId, expectedContext: context.fingerprint }, () => {});
            };
            await assert.rejects(reprepare(), /checks are not successful/);
            assert.deepEqual(alias(), original);
            f.native.options.badCI = false;
            f.native.options.head = f.native.options.base;
            if (scenario === 'ci-to-source-restart') {
                // Stop at the durable native refusal before the owner callback publishes.
                await assert.rejects(c.effects.merges.prepareRetained(queued.operationId), /head differs/);
                assert.deepEqual(alias(), original);
                const requests = f.native.requests.length;
                await c.close();
                c = await openController({ installationHome: f.home, mergeDelegations: configs });
                assert.equal(f.native.requests.length, requests);
                const diagnostic = JSON.parse(alias().data);
                assert.ok(diagnostic.result.sourceAdvanceRequired);
                assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'PENDING');
                const runs = c.store.one('SELECT COUNT(*) AS n FROM runs').n;
                await assert.rejects(c.runConversation({ conversationId: cid, model }), /Original PR source diagnostic scope changed/);
                assert.equal(resumed, false);
                assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs').n, runs);
                assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'PENDING');
                await c.close();
                c = await openController({ installationHome: f.home, mergeDelegations: configs, interactionDelegation: { projectIds: ['P'], maxAssignments: 2 } });
                assert.equal((await c.runConversation({ conversationId: cid, model })).status, 'delivered');
            } else await assert.rejects(reprepare(), /head differs/);
            await c.ordinary.drain();
            const diagnostic = JSON.parse(alias().data);
            assert.equal(alias().state, 'UNAVAILABLE');
            assert.equal(diagnostic.result.sourceAdvanceRequired.runId, c.inspectMerge(queued.operationId).sourceAdvanceRequired.runId);
            assert.notEqual(diagnostic.resultId, originalId);
            assert.equal(c.inspectConversationResult(diagnostic.resultId).previous, originalId);
            assert.deepEqual(c.inspectConversationResult(originalId), before);
            const oldCount = c.store.one('SELECT COUNT(*) AS n FROM conversation_results WHERE conversation=?', queued.conversationId).n;
            c.effects.recover();
            assert.equal(c.store.one('SELECT COUNT(*) AS n FROM conversation_results WHERE conversation=?', queued.conversationId).n, oldCount);
            assert.ok(resumed, JSON.stringify(c.inspectConversation(cid)));
            assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'RESOLVED');
            assert.equal(f.native.puts(), 0);
            f.native.pass();
            return;
        }
        if (scenario === 'ci-recovery') f.native.options.badCI = true;
        await turn('Use the controlled reviewed assignment/publication to exercise the real SDK merge entry');
        assert.ok(queued);
        assert.equal(f.native.puts(), 0);
        if (scenario === 'ci-recovery') {
            const alias = c.store.one('SELECT state,data FROM conversation_assignments WHERE id=?', queued.assignmentId);
            assert.equal(c.inspectMerge(queued.operationId).phase, 'REFUSED');
            assert.equal(alias.state, 'UNAVAILABLE');
            assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'PENDING');
            const failedResult = JSON.parse(alias.data).resultId,
                before = c.store.one('SELECT * FROM conversation_results WHERE id=?', failedResult);
            assert.ok(before);
            f.native.options.badCI = false;
            const context = c.inspectRetainedMergePreparation(queued.operationId);
            assert.equal(context.eligible, true, JSON.stringify(context));
            const prepared = await c.prepareRetainedOwnerMerge({ operationId: queued.operationId, expectedContext: context.fingerprint }, () => {});
            assert.ok(prepared.ownerHandoff);
            assert.deepEqual(c.store.one('SELECT * FROM conversation_results WHERE id=?', failedResult), before);
            assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'RESOLVED');
            // Recreate the durable boundary after recording a handoff and before publishing its retry result.
            c.store.run("UPDATE conversation_assignments SET state='UNAVAILABLE',data=? WHERE id=?", alias.data, queued.assignmentId);
            c.store.run("UPDATE conversation_dependencies SET state='PENDING' WHERE assignment=?", queued.assignmentId);
            const requests = f.native.requests.length;
            await c.close();
            c = await openController({ installationHome: f.home, mergeDelegations: configs });
            assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', queued.assignmentId).state, 'COMPLETE');
            assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', queued.assignmentId).state, 'RESOLVED');
            assert.equal(f.native.requests.length, requests);
        }
        assert.equal(c.inspectMerge(queued.operationId).phase, 'RESERVED');
        assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', queued.assignmentId).state, 'COMPLETE');
        const { operationId, assignmentId } = queued;
        const recorded = c.inspectMerge(operationId);
        c.store.run("UPDATE conversation_dependencies SET state='PENDING' WHERE assignment=?", assignmentId);
        await c.reclaimConversationResource({ conversationId: cid, expectedGeneration: c.inspectConversation(cid).generation });
        assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', assignmentId).state, 'RESOLVED');
        // Model the committed handoff just before settling its preparation run or publishing the alias.
        c.store.run("UPDATE conversation_assignments SET state='RUNNING',data=json_remove(data,'$.result','$.resultId') WHERE id=?", assignmentId);
        c.store.run("UPDATE conversation_dependencies SET state='PENDING' WHERE assignment=?", assignmentId);
        c.store.run("UPDATE conversation_state SET resource='RUNNING' WHERE conversation=?", queued.conversationId);
        const handoffRun = c.store.one("SELECT json_extract(data,'$.runId') AS id FROM effect_receipts WHERE operation=? AND kind='merge-native-preparation'", operationId).id;
        const lineage = c.store.one('SELECT lineage FROM works WHERE id=?', recorded.workId).lineage;
        c.store.run("UPDATE runs SET phase='RUNNING',reservation='reserved',data=json_remove(data,'$.cleanup') WHERE id=?", handoffRun);
        c.store.run("UPDATE budgets SET consumed=consumed-1,reserved=reserved+1 WHERE lineage=? AND kind='execution'", lineage);

        const beforeRecovery = f.native.requests.length;
        await c.close();
        c = await openController({ installationHome: f.home, mergeDelegations: configs });
        assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', assignmentId).state, 'COMPLETE');
        assert.equal(c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?', assignmentId).state, 'RESOLVED');
        assert.deepEqual(c.inspectMerge(operationId), recorded);
        assert.deepEqual({ ...c.store.one('SELECT phase,reservation FROM runs WHERE id=?', handoffRun) }, { phase: 'INTERRUPTED', reservation: 'consumed' });
        assert.equal(f.native.requests.length, beforeRecovery);

        // A damaged pending handoff does not obstruct startup recovery or cause
        // already-published originals to be republished.
        const badWork = randomUUID(),
            badTarget = randomUUID(),
            badGrant = randomUUID(),
            badOperation = randomUUID(),
            badAssignment = randomUUID();
        c.store.run('INSERT INTO works SELECT ?,project,source,NULL,?,state,epoch,generation,NULL,data FROM works WHERE id=?', badWork, badWork, recorded.workId);
        c.store.run("INSERT INTO effect_targets SELECT ?,project,'{}' FROM effect_targets WHERE id=?", badTarget, recorded.targetId);
        c.store.run("INSERT INTO effect_delegations VALUES (?,?,?,1,'{}')", badGrant, badWork, badTarget);
        c.store.run("INSERT INTO effect_operations VALUES (?,?,?,?,'RESERVED',?)", badOperation, badWork, badTarget, badGrant,
            JSON.stringify({ kind: 'github-merge', handoffMode: 'owner-github-pr/v1', assignmentId: badAssignment }));
        c.store.run("INSERT INTO conversation_assignments VALUES (?,?,?,?, 'RUNNING','{}')", badAssignment, cid, queued.conversationId, badWork);
        const beforeResults = c.store.one('SELECT COUNT(*) AS count FROM conversation_results').count;
        const inspect = c.effects.merges.inspect.bind(c.effects.merges), inspected = [];
        c.effects.merges.inspect = id => {
            inspected.push(id);
            return inspect(id);
        };
        try {
            c.effects.recover();
        } finally {
            c.effects.merges.inspect = inspect;
        }
        assert.deepEqual(inspected, [badOperation]);
        assert.equal(c.store.one('SELECT COUNT(*) AS count FROM conversation_results').count, beforeResults);
        assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', badAssignment).state, 'RUNNING');
        c.store.run('DELETE FROM conversation_assignments WHERE id=?', badAssignment);
        c.store.run('DELETE FROM effect_operations WHERE id=?', badOperation);
        c.store.run('DELETE FROM effect_delegations WHERE id=?', badGrant);
        c.store.run('DELETE FROM effect_targets WHERE id=?', badTarget);
        c.store.run('DELETE FROM works WHERE id=?', badWork);

        emitted = false;
        action = async context => {
            if (!emitted) {
                emitted = true;
                return { tool: { name: 'effect_inspect', arguments: { operationId: queued.operationId } } };
            }
            result = resultRows(context).findLast(row => row.operationId === queued.operationId && row.phase);
            assert.equal(result.phase, 'REFUSED');
            assert.match(result.blocked.join(' '), /source-fit/);
            return { text: 'Actual original PR handoff observed through the SDK' };
        };
        await turn('Inspect the original native merge result without another transmission');
        assert.equal(result.mergedCommit, null);
        assert.equal(result.ownerHandoff.baseRef, 'main');
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?', grant.id).n, 1);
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM budgets WHERE reserved!=0').n, 0);
        assert.equal(c.store.one("SELECT COUNT(*) AS n FROM runs WHERE phase NOT IN ('SETTLED','INTERRUPTED')").n, 0);
        assert.equal(f.native.puts(), 0);
        assert.equal(calls, 5);
        // A future process profile cannot issue another action grant on this original
        // root. It is selected for new roots; old spent authority remains historical.
        await c.close();
        c = await openController({
            installationHome: f.home,
            effectDelegations: [{ projectId: 'P', targetId: f.registration.sourceBranchTargetId, operationLimit: 1 }]
        });
        action = async () => ({ text: 'Existing root observes its original result without new authority' });
        await turn('Continue the original conversation after changing only future startup defaults');
        assert.equal(
            c.store.one('SELECT COUNT(*) AS n FROM effect_delegations WHERE root=? AND target=?', root.workId, f.registration.sourceBranchTargetId).n,
            1,
            'Retain the controlled original publication grant without adding or resetting authority'
        );
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE grant_id=?', grant.id).n, 1);
        assert.equal(f.native.puts(), 0);
        assert.equal(calls, 6);
        f.native.pass();
    });
}
