import '../normal-hosted/no-external.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {landingRechecks} from '../../dist/controller/goal-landing.js';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedContributionFixture, configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {initial, subject} from '../controller/hosted-core-fixture.mjs';
import {mergeFixture} from '../platform/merge-fixture.mjs';
import {configuredRuntimeProfile, runtimeFixtureRoot} from '../runtime/profile.mjs';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../../dist/cli/entry.js', import.meta.url));
const transport = fileURLToPath(new URL('./goal-handoff-transport.mjs', import.meta.url));

for (const [answer, scenario] of [
    [false, 'independent merge confirmation'],
    ['confirmation', 'an explicit owner answer and same-task review'],
    ['change', 'a changed requirement and a new candidate on that same task']
]) test('a landed Goal follows its reviewed branch through PR handoff and restart with ' + scenario,
    {timeout: 150_000}, async t => {
    const runtime = configuredRuntimeProfile(), ref = 'refs/heads/feature/path';
    const fixtureRoot = await runtimeFixtureRoot(), oldTemp = process.env.TMPDIR;
    t.after(() => { if (oldTemp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldTemp; });
    const policy = {normalNative: true, ref, sets: [], native: {fixtureRoot}};
    const f = await subject(policy);
    const root = f.native.root, home = path.join(root, 'home');
    let c = f.c;
    t.after(async () => { await c.close(); await f.close(); });
    await f.native.command(['update-ref', ref, f.native.B]);
    f.configure();
    const {targetId: branchTarget} = await c.registerHostedIntegrationTarget({...f.registration, ref});
    policy.ref = 'refs/heads/other';
    await f.native.command(['update-ref', policy.ref, f.native.B]);
    const {targetId: other} = await c.registerHostedIntegrationTarget({...f.registration, ref: policy.ref});
    policy.ref = ref;
    assert.notEqual(other, branchTarget);
    const native = await mergeFixture(t, {fixtureRoot, nativeRepository: {bare: f.native.receiver}, checkFile: 'consumer.cjs'});
    const handoff = {origin: native.origin, token: 'owned-native-merge-only'};
    configureOwnedContributionFixture(c, handoff);
    configureOwnedMergeFixture(c, handoff);
    const resource = await c.trackRepositoryResource({kind: 'pull-request', number: 12,
        repository: {owner: 'owner', repository: 'repo', repositoryId: 9, repositoryNodeId: 'R9'}});
    const {targetId: prTarget} = await c.registerMergeTarget({resourceId: resource.resourceId,
        sourceBranchTargetId: branchTarget, baseRef: 'main'});
    const bound = c.createGoal({conversationId: c.createConversation({projectId: 'P'}).conversationId,
        endpoint: 'landed-change', objective: 'Retain the pending PR target', criteria: ['Recover the queued startup grants']});
    const {conversationId} = c.createConversation();
    const goal = c.createGoal({conversationId, endpoint: 'landed-change', turnLimit: 10,
        objective: 'Export3 and land the reviewed result through the original PR. Keep the user choice local.',
        criteria: ['Verify the actual changed candidate', 'Confirm the PR merge of that same candidate']});
    await c.close();

    const file = async (name, data) => {
        const dest = path.join(root, name + '.json');
        await fs.writeFile(dest, JSON.stringify(data), {mode: 0o600});
        return dest;
    };
    const branch = await file('branch', {token: f.native.token}), read = await file('handoff', {token: handoff.token});
    const authPath = await file('auth', {openrouter: {type: 'api_key', key: 'DUMMY-GOAL-HANDOFF'}});
    const model = await file('model', {provider: 'openrouter', modelId: 'openai/gpt-4.1-mini',
        native: {kind: 'pi-stored', credentialType: 'api_key', authPath}});
    const grant = ['--delegate-pr-handoffs', 'P:' + prTarget + ':1'];
    const targets = [
        {kind: 'branch', projectId: 'P', targetId: branchTarget, operationLimit: 1},
        {kind: 'pr-handoff', projectId: 'P', targetId: prTarget, operationLimit: 1}
    ];
    const inspect = async id => {
        const {stdout} = await execute(process.execPath, [cli, 'goal', 'inspect', '--home', home, '--goal', id]);
        const view = JSON.parse(stdout);
        assert.equal(view.goalId, id);
        return view;
    };
    const inspectGrants = async id => (await inspect(id)).startupGrants;
    let reviewed;
    const invoke = async (current, options, prepared) => {
        const fixture = {answer, branchTarget, prTarget, reviewed, prepared, branchAPI: f.rest.origin, handoffAPI: native.origin,
            https: {origin: f.native.origin, caFile: f.native.ca, execPath: f.native.execPath}};
        const engine = current.goalId === bound.goalId ? [] : ['--docker-binary', runtime.dockerBinary,
            '--docker-context', runtime.dockerContext, '--docker-config-directory', runtime.dockerConfigDirectory, '--image', runtime.image];
        const args = ['--import', transport, cli, 'goal', reviewed || options.includes('--input') ? 'resume' : 'run', '--home', home,
            '--goal', current.goalId, '--revision', String(current.revision), '--model-profile', model,
            ...engine, ...options];
        const result = await execute(process.execPath, args, {signal: t.signal, timeout: 120_000, maxBuffer: 12 * 1024 * 1024,
            env: {...process.env, GITJIG_TEST_HANDOFF: JSON.stringify(fixture)}}).catch(error => error);
        if (result.code && result.code !== 2) throw result;
        return {code: result.code ?? 0, ...JSON.parse(result.stdout || result.stderr.split('\n').find(line => line.startsWith('{')))};
    };
    const credentials = ['--pr-handoff-credential-profile', read];
    const scope = ['--delegate-projects', 'P', ...credentials];
    const allGrants = [...scope, ...grant, '--credential-profile', branch, '--git-binary', '/opt/homebrew/bin/git',
        '--delegate-integrations', 'P:' + branchTarget + ':1'];
    if (!answer) {
        assert.equal((await invoke(goal, [...grant, ...credentials])).error, 'GOAL_GRANT_PROJECT');
        const wrongKind = await invoke(goal, allGrants.map(value => value === 'P:' + branchTarget + ':1' ? grant[1] : value));
        assert.match(wrongKind.message ?? wrongKind.reason, /[Bb]ranch integration target/);
        c = await openController({installationHome: home});
        assert.deepEqual(c.inspectGoal(goal.goalId), goal);
        assert.deepEqual(c.pendingGoalInput(goal.goalId), []);
        await c.close();

        // Leave a project-bound first start queued without a runtime. It can only reuse its captured profile.
        const held = await invoke(bound, allGrants);
        assert.equal(held.startedAttempts, 0, held.message ?? held.reason);
        assert.match(held.reason, /runtime profile required/);
        c = await openController({installationHome: home});
        const [pending] = c.pendingGoalInput(bound.goalId);
        assert.equal(c.inspectConversation(bound.conversationId).workId, null);
        assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_delegations').n, 0);
        await c.close();
        assert.deepEqual(await inspectGrants(bound.goalId), {state: 'pending', inputId: pending.inputId, targets});
        const retry = [...allGrants, '--input', pending.inputId];
        const wrong = retry.map(value => value === grant[1] ? 'P:' + prTarget + ':2' : value);
        const rejected = await invoke(held, wrong);
        assert.equal(rejected.error, 'GOAL_GRANT_INPUT', rejected.message ?? rejected.reason);
        const replay = await invoke(held, retry);
        assert.equal(replay.startedAttempts, 0, replay.message ?? replay.reason);
        assert.match(replay.reason, /runtime profile required/);
        c = await openController({installationHome: home});
        assert.deepEqual(c.pendingGoalInput(bound.goalId).map(item => item.inputId), [pending.inputId]);
        assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_delegations').n, 0);
        await c.close();
    }

    // Stop the unbound Goal after independent change review, before first publication.
    const before = await invoke(goal, allGrants);
    assert.equal(before.state, 'WAITING_INPUT', before.reason);
    c = await openController({installationHome: home});
    const assignment = c.store.one('SELECT id,state,target FROM conversation_assignments WHERE source_conversation=?', conversationId);
    assert.equal(assignment.state, 'COMPLETE');
    reviewed = {assignmentId: assignment.id, target: assignment.target};
    const rootWork = c.inspectConversation(conversationId).workId;
    const recorded = used => ({state: 'recorded', workId: rootWork,
        targets: targets.map(item => ({...item, usage: {used, remaining: 1 - used, currentEpoch: true}}))});
    assert.deepEqual(c.inspectGoalStartupGrants(goal.goalId), recorded(0));
    assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 0);
    await c.close();
    const again = [...scope, '--credential-profile', branch, '--git-binary', '/opt/homebrew/bin/git'];
    const mismatch = await invoke(before, [...again, '--delegate-integrations', 'P:' + other + ':1']);
    assert.equal(mismatch.error, 'GOAL_GRANT_ENTRY');
    for (const name of [ref, 'refs/heads/other'])
        assert.equal((await f.native.command(['rev-parse', name])).toString().trim(), f.native.B);

    const waiting = await invoke(before, again);
    assert.equal(waiting.code, 2);
    assert.equal(waiting.state, 'WAITING_INPUT', waiting.reason);
    c = await openController({installationHome: home});
    const grants = () => c.store.all('SELECT * FROM effect_delegations ORDER BY id');
    const retained = grants(), original = c.store.one('SELECT * FROM effect_operations WHERE target=?', prTarget);
    assert.equal(retained.length, 2);
    assert.ok(retained.every(g => g.root === c.inspectConversation(conversationId).workId && JSON.parse(g.data).operationLimit === 1));
    assert.equal(original.phase, 'RESERVED');
    assert.equal(c.store.one('SELECT COUNT(*) n FROM goal_reviews').n, 0);
    const head = (await f.native.command(['rev-parse', ref])).toString().trim();
    assert.equal(c.inspectMerge(original.id).ownerHandoff.headCommit, head);
    assert.equal((await f.native.command(['rev-parse', 'refs/heads/main'])).toString().trim(), f.native.B);
    await c.close();
    assert.equal((await invoke(waiting, [...scope, ...grant], original.id)).error, 'GOAL_GRANT_ENTRY');
    if (!answer) assert.deepEqual(await inspectGrants(goal.goalId), recorded(1));

    const actual = await native.mergeAsMaintainer();
    let current = waiting, retryOptions = scope;
    if (answer) {
        const question = (await inspect(goal.goalId)).ownerQuestion;
        assert.ok(question);
        assert.deepEqual(question, waiting.ownerQuestion);
        const text = answer === 'change' ?
            'I merged the original reviewed PR. Now change the consumer to export value4 instead, verify and deliver this new version.' :
            'I merged the reviewed PR. Verify GitHub and finish the original goal.';
        const save = fingerprint => execute(process.execPath, [cli, 'goal', 'answer', '--home', home,
            '--goal', goal.goalId, '--revision', String(waiting.revision), '--fingerprint', fingerprint, '--message', text],
            {signal: t.signal});
        const changedQuestion = error => error.code === 2 && error.stderr.includes('GOAL_OWNER_INPUT_CHANGED');
        assert.ok(before.ownerQuestion);
        await assert.rejects(save(before.ownerQuestion.fingerprint), changedQuestion);
        const receipt = JSON.parse((await save(question.fingerprint)).stdout);
        assert.equal(receipt.state, 'QUEUED');
        assert.equal(receipt.attemptId, question.attemptId);
        assert.equal(receipt.conversationId, conversationId);
        await assert.rejects(save(question.fingerprint), changedQuestion);
        current = await inspect(goal.goalId);
        assert.equal(current.ownerQuestion, undefined);
        assert.deepEqual(current.pendingConversationInputIds, [receipt.inputId]);
        assert.equal(current.startedAttempts, waiting.startedAttempts);
        assert.equal(current.revision, waiting.revision);
        retryOptions = [...scope, '--input', receipt.inputId];
    }
    const done = await invoke(current, retryOptions, original.id);
    const changed = answer === 'change';
    assert.equal(done.state, changed ? 'WAITING_INPUT' : 'COMPLETED', done.reason);
    assert.equal(done.code, changed ? 2 : 0);
    if (!changed) assert.ok(done.acceptedReview?.runId);
    assert.equal(native.puts(), 0);
    c = await openController({installationHome: home, runtimeProfile: runtime});
    assert.deepEqual(grants(), retained);
    assert.equal(c.inspectMerge(original.id).mergedCommit, actual);
    assert.equal((await f.native.command(['show', '-s', '--format=%P', actual])).toString().trim(), f.native.B + ' ' + head);
    assert.equal(c.store.one('SELECT COUNT(*) n FROM budgets WHERE reserved<>0').n, 0);
    if (changed) {
        const currentChange = c.inspectChange(original.work);
        assert.equal(currentChange.reviewReady, true);
        assert.equal(currentChange.developmentAllowance.repairs.used, 1);
        assert.notEqual(currentChange.candidateVersion, JSON.parse(original.data).evidence.versions.candidate);
        const result = c.changeCore.version(currentChange.candidateVersion);
        assert.equal(await fs.readFile(path.join(result.artifact, 'consumer.cjs'), 'utf8'), initial.replace('exports=2', 'exports=4'));
        assert.equal(await fs.readFile(path.join(f.source, 'consumer.cjs'), 'utf8'), initial.replace('choice: 10', 'choice: 11'));
        assert.equal((await f.native.command(['show', 'refs/heads/main:consumer.cjs'])).toString(), initial.replace('exports=2', 'exports=3'));
        assert.equal(c.store.one('SELECT COUNT(*) n FROM goal_reviews').n, 0);
        assert.equal(c.store.one('SELECT COUNT(*) n FROM effect_operations').n, 2);
        const task = c.store.one('SELECT state,work,data FROM conversation_assignments WHERE id=?', reviewed.assignmentId);
        assert.equal(task.work, original.work);
        assert.equal(task.state, 'COMPLETE');
        assert.equal(JSON.parse(task.data).reentries.length, 2);
        const failures = c.store.all(`SELECT id FROM conversation_results WHERE conversation=?
            AND json_extract(data,'$.assignmentId')=? AND json_extract(data,'$.result.phase')='BLOCKED'`, reviewed.target, reviewed.assignmentId);
        assert.equal(failures.length, 1);
        assert.equal(c.store.one(`SELECT COUNT(*) n FROM conversation_inputs WHERE conversation=? AND state='CONSUMED'
            AND instr(text,?)>0`, conversationId, failures[0].id).n, 1);
    } else {
        assert.equal(c.inspectChange(original.work).developmentAllowance.repairs.used, 0);
        if (answer) {
            await checkRecheckEvidence(c, goal.goalId, original.id, other);
            await c.changeConversationProject({conversationId, projectId: 'P',
                expectedGeneration: c.inspectConversation(conversationId).generation});
            const next = c.createGoal({conversationId, endpoint: 'response', objective: 'Inspect a new project scope',
                criteria: ['Use the selected project']});
            assert.equal(c.inspectGoalStartupGrants(next.goalId), undefined);
            assert.deepEqual(c.inspectGoalStartupGrants(goal.goalId), recorded(1));
        } else {
            const next = c.createGoal({conversationId, endpoint: 'response', objective: 'Explain the delivered change',
                criteria: ['Use the original review']});
            assert.deepEqual(c.inspectGoalStartupGrants(next.goalId), recorded(1));
            assert.deepEqual(c.inspectGoalStartupGrants(goal.goalId), recorded(1));
            const rollback = Error('Discard the changed inspection records');
            assert.throws(() => c.store.tx(() => {
                c.store.run(`UPDATE sources SET raw='{}' WHERE id=(SELECT json_extract(data,'$.source')
                    FROM effect_delegations WHERE root=? AND target=?)`, rootWork, branchTarget);
                const partial = recorded(1);
                partial.targets[0].usage = null;
                assert.deepEqual(c.inspectGoalStartupGrants(goal.goalId), partial);
                c.store.run("UPDATE works SET data=json_set(data,'$.ownerRootActivation.fingerprint','changed') WHERE id=?", rootWork);
                assert.deepEqual(c.inspectGoalStartupGrants(next.goalId), {state: 'unavailable'});
                throw rollback;
            }), error => error === rollback);
            assert.deepEqual(c.inspectGoalStartupGrants(goal.goalId), recorded(1));
        }
    }
    native.pass(); f.pass();
});

async function checkRecheckEvidence(c, goalId, operationId, other) {
    const s = c.store;
    c.inspectGoal(goalId);
    const goals = c.goalCore;
    const gather = () => {
        const links = goals.links(goalId);
        const ops = goals.handoffEvidence(links).operations;
        const proofs = landingRechecks(s, c.interactions, goals.h.retainedVerification, goalId, links, ops);
        return {links, proofs};
    };
    const {links, proofs} = gather();
    assert.equal(proofs?.length, 1);
    const [match] = proofs;
    assert.equal(match.operationId, operationId);
    assert.notEqual(match.originalAdjudication, match.currentAdjudication);
    assert.deepEqual(match.explanations.map(item => item.impact), ['explanation', 'explanation']);
    const current = await c.changes.currentEvidence(match.workId);
    const accept = (evidence, proof) => goals.assertEndpointEvidence('landed-change', links, [evidence], proof);
    assert.throws(() => accept(current), /confirmed merged-candidate/);
    assert.doesNotThrow(() => accept(current, proofs));
    const held = (sql, ...args) => {
        const rollback = Error('Roll back the adverse test');
        assert.throws(() => s.tx(() => {
            s.run(sql, ...args);
            assert.throws(() => accept(current, gather().proofs), /confirmed merged-candidate/);
            throw rollback;
        }), error => error === rollback);
    };
    for (const judge of [match.originalAdjudication, match.currentAdjudication])
        held("UPDATE role_outputs SET raw='{}' WHERE launch=? AND status='usable'", judge);
    held("UPDATE conversation_directions SET data=json_set(data,'$.decision.impact','scope-change') WHERE json_extract(data,'$.inputId')=?",
        match.explanations[0].inputId);
    held("UPDATE conversation_inputs SET data=json_set(data,'$.effectOperationId','other') WHERE id=?", match.explanations[0].inputId);
    held("UPDATE role_launches SET data=json_set(data,'$.sourceFitReferences.inputs[0].inputId','wrong') WHERE id=?", match.currentAdjudication);
    held("UPDATE effect_operations SET data=json_set(data,'$.tree','other') WHERE work=? AND json_extract(data,'$.kind')='github-existing-ref'",
        match.workId);
    held("DELETE FROM effect_receipts WHERE operation=? AND kind='inherited-owner-source'", operationId);
    held("UPDATE effect_receipts SET data=json_set(data,'$.sourceId','other') WHERE operation=? AND kind='inherited-owner-source'", operationId);
    held("INSERT INTO effect_receipts SELECT 'duplicate',operation,kind,data FROM effect_receipts WHERE operation=? AND kind='inherited-owner-source'", operationId);
    held("UPDATE conversation_directions SET data=json_set(data,'$.affectedAssignmentId','other') WHERE json_extract(data,'$.inputId')=?",
        match.explanations[0].inputId);
    held("UPDATE effect_operations SET target=? WHERE work=? AND json_extract(data,'$.kind')='github-existing-ref'", other, match.workId);
    held("UPDATE effect_delegations SET target=? WHERE json_extract(data,'$.kind')='github-existing-ref'", other);
    held("UPDATE effect_targets SET data=json_set(data,'$.sourceBranchTargetId',?) WHERE json_extract(data,'$.kind')='github-merge'", other);
    assert.deepEqual(gather().proofs, proofs);
}
