import test from 'node:test';
import { managedCaseMs } from './bundle-timeouts.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stripVTControlCharacters } from 'node:util';
import { installedAgentEndpoint } from './managed-agent-endpoint.mjs';
import { managedFixtureInputs, receiverBase, receiverCandidate, sourceBase, withInstalledManagedFixture } from './managed-installed-fixture.mjs';

const messageText = message => typeof message.content === 'string' ? message.content :
    message.content.filter(part => part.type === 'text').map(part => part.text).join('');
const paste = value => '\x1b[200~' + value + '\x1b[201~';
const resumedPrefix = 'Explicitly resumed authorized dependency outcomes (outcome is not success): ';

test('installed project conversation delivers a plain request and reads its original outcome after reopening', { timeout: managedCaseMs.conversation }, async t => {
    const inputs = await managedFixtureInputs();
    await withInstalledManagedFixture(t, inputs, async fixture => {
        const { root, home, project, run, terminal, requests, roles, reviews, setOrdinaryResponder } = fixture;
        const dbPath = path.join(home, 'state/controller.sqlite');
        const read = (sql, ...params) => {
            const db = new DatabaseSync(dbPath, { readOnly: true });
            try { return db.prepare(sql).all(...params).map(row => ({ ...row })); } finally { db.close(); }
        };
        const request = 'Make the consumer return 3, verify and review the change, and deliver just this change to the configured shared branch. Keep my local edits.';
        const draft = '  A separate unsent note 한국어  ';
        const followup = 'What exactly changed, and did the same change reach the shared branch? Please just explain.';
        const reply = 'The consumer now returns 3.';
        const deliveryReply = 'The shared branch contains that change.';
        const sourceBytes = await fs.readFile(path.join(project, 'consumer.cjs'));
        const owner = read('SELECT c.id,c.project FROM interaction_view v JOIN conversations c ON v.selected=c.id')[0];
        assert.equal(owner.project, 'P');
        assert.equal(read('SELECT COUNT(*) AS n FROM works')[0].n, 0);

        // An owned receiver already contains a different local comment. Gitjig
        // must land only the governed delta and leave the project itself alone.
        const git = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git');
        const seed = path.join(root, 'receiver seed');
        await fs.mkdir(seed, { mode: 0o700 });
        await fs.writeFile(path.join(seed, 'consumer.cjs'), receiverBase);
        await fs.copyFile(path.join(project, 'check.cjs'), path.join(seed, 'check.cjs'));
        await run(git, ['init', '--initial-branch=main', seed], 'conversation-receiver-seed');
        await run(git, ['-C', seed, 'add', 'consumer.cjs', 'check.cjs'], 'conversation-receiver-stage');
        await run(git, ['-C', seed, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false',
            'commit', '-m', 'Original shared branch basis'], 'conversation-receiver-basis');
        // Owner request, assigned child request, six initial governed inputs,
        // two receiver-fit governed inputs and two parent WAIT continuations.
        const expectedInputs = 12;
        const endpoint = await installedAgentEndpoint({
            ...fixture, receiverBase, receiverCandidate, sourceBase,
            fresh: { conversationId: owner.id, request, draft, expectedInputs }
        });
        assert.equal(endpoint.parentConversation, owner.id);
        assert.equal(read('SELECT draft FROM conversation_views WHERE conversation=?', owner.id)[0].draft, draft);
        const originalInput = read('SELECT id,text,state FROM conversation_inputs WHERE conversation=? AND text=?', owner.id, request);
        assert.equal(originalInput.length, 1);
        assert.equal(originalInput[0].state, 'CONSUMED');

        const procedureTables = ['requirements', 'change_state', 'change_versions', 'check_runs', 'role_launches', 'role_outputs',
            'effect_targets', 'effect_delegations', 'effect_operations', 'effect_receipts', 'conversation_assignments', 'conversation_dependencies'];
        const procedure = () => Object.fromEntries(procedureTables.map(table => [table, read('SELECT * FROM ' + table + ' ORDER BY rowid')]));
        const budgets = () => read('SELECT * FROM budgets ORDER BY rowid');
        const workRoster = () => read('SELECT id,project,lineage FROM works ORDER BY rowid');
        const runs = () => read('SELECT * FROM runs ORDER BY rowid');
        const before = {
            procedure: procedure(), budgets: budgets(), work: workRoster(), runs: runs(),
            wire: requests.length, roles: roles.length, reviews: reviews.length
        };
        const inputCount = read('SELECT COUNT(*) AS n FROM conversation_inputs')[0].n;
        assert.equal(inputCount, expectedInputs);
        const ownerWork = before.work.find(work => work.id === endpoint.parentWork);
        assert.equal(ownerWork.project, 'P');
        const draftCheck = { assertDraft: draft, expectedSelected: owner.id, expectedInputs: inputCount };
        const screen = { columns: 40, rows: 24 };
        const pure = [
            { sql: 'SELECT COUNT(*) FROM runs', rows: [[before.runs.length]] },
            { sql: 'SELECT * FROM budgets ORDER BY rowid', rows: before.budgets.map(Object.values) },
            {
                sql: "SELECT id,work,target,phase FROM effect_operations WHERE phase='CONFIRMED'",
                rows: [[endpoint.operationId, endpoint.workId, endpoint.targetId, 'CONFIRMED']]
            },
        ];

        // No responder is installed for this cold launch. Any provider request
        // is recorded as unexpected by the fixture, even if the parser proceeds.
        await terminal('ordinary-managed-cold-inspection', [
            { wait: 'Model: original', ...draftCheck, queries: pure, send: '\x07' },
            { wait: 'Commands · Ctrl+G', ...draftCheck, queries: pure, send: 'q' },
        ], 15, [], screen);
        assert.equal(requests.length, before.wire);
        for (const [table, rows] of Object.entries(procedure())) assert.deepEqual(rows, before.procedure[table], table);
        assert.deepEqual(budgets(), before.budgets);
        assert.deepEqual(workRoster(), before.work);
        assert.deepEqual(runs(), before.runs);

        let stage = 0, recorded;
        const readTools = [];
        setOrdinaryResponder(body => {
            const step = stage++;
            assert.ok(step < 4, 'Bounded follow-up uses only exact recorded-result reads');
            const user = body.messages.filter(message => message.role === 'user').map(messageText);
            assert.ok(user.includes(request) && user.includes(followup), 'The same native parent has both owner messages');
            assert.ok(!user.includes(draft), 'The unsent draft is never submitted');
            const calls = new Map(body.messages.flatMap(message => (message.tool_calls ?? []).map(call => [call.id, call.function.name])));
            const tool = name => {
                const message = body.messages.findLast(message => message.role === 'tool' && calls.get(message.tool_call_id) === name);
                assert.ok(message, 'Missing actual SDK evidence for ' + name);
                return JSON.parse(messageText(message));
            };
            const assignment = tool('conversation_assign'), integration = tool('conversation_integrate');
            assert.equal(assignment.assignmentId, endpoint.assignmentId);
            assert.equal(integration.assignmentId, endpoint.aliasId);
            assert.equal(integration.operationId, endpoint.operationId);
            const dependencies = user.filter(text => text.startsWith(resumedPrefix)).flatMap(text => JSON.parse(text.slice(resumedPrefix.length)));
            const verified = dependencies.find(receipt => receipt.assignmentId === assignment.assignmentId);
            const landed = dependencies.find(receipt => receipt.assignmentId === integration.assignmentId);
            for (const [receipt, related] of [[verified, assignment], [landed, integration]]) {
                assert.equal(receipt.outcome, 'COMPLETE');
                assert.equal(receipt.conversationId, related.conversationId);
                assert.equal(receipt.workId, endpoint.workId);
            }
            const ask = (name, arguments_) => {
                assert.ok(body.tools.some(entry => entry.function.name === name), 'The original SDK exposes ' + name);
                readTools.push({ name, arguments: arguments_ });
                return { tool: { name, arguments: arguments_ } };
            };
            if (step === 0) return ask('conversation_status', { conversationId: assignment.conversationId });
            if (step === 1) {
                const status = tool('conversation_status').recordedResult;
                assert.equal(status.state, 'available');
                assert.equal(status.temporalScope, 'publication-only');
                assert.equal(status.assignmentId, assignment.assignmentId);
                assert.equal(status.resultId, verified.resultId);
                recorded = status.snapshot.recordedResult;
                assert.equal(recorded.workId, endpoint.workId);
                assert.equal(recorded.reviewReady, true);
                return ask('conversation_result', { resultId: status.resultId });
            }
            if (step === 2) {
                const original = tool('conversation_result');
                assert.equal(original.resultId, verified.resultId);
                assert.equal(original.assignmentId, assignment.assignmentId);
                assert.equal(original.workId, endpoint.workId);
                assert.deepEqual(original.result.recordedResult, recorded);
                assert.ok(recorded.checks.entries.some(check => check.status === 'pass'));
                assert.ok(recorded.reviews.entries.some(review => review.outcome === 'clear'));
                return ask('conversation_result', { resultId: landed.resultId });
            }
            const delivery = tool('conversation_result');
            assert.equal(delivery.resultId, landed.resultId);
            assert.equal(delivery.assignmentId, integration.assignmentId);
            assert.equal(delivery.result.operationId, integration.operationId);
            assert.equal(delivery.result.phase, 'CONFIRMED');
            assert.equal(delivery.result.observedOutcome, 'contains-integration');
            assert.equal(delivery.result.integrationCommit, endpoint.head);
            return { text: `${reply} ${deliveryReply} Your original project files are unchanged.` };
        });
        try {
            await terminal('ordinary-managed-retained-follow-up', [
                { wait: 'Model: original', ...draftCheck, queries: pure, send: '\x15' + paste(followup) + '\r' },
                { wait: reply, waitIdle: true, assertDraft: '', expectedSelected: owner.id, expectedInputs: inputCount + 1, send: '\x07' },
                { wait: 'Commands · Ctrl+G', expectedSelected: owner.id, expectedInputs: inputCount + 1, send: 'q' },
            ], 45, [], screen);
        } finally { setOrdinaryResponder(null); }
        assert.equal(stage, 4);
        assert.equal(requests.length, before.wire + 4);
        assert.ok(requests.every(request => request.model === 'original'));
        assert.equal(roles.length, before.roles);
        assert.equal(reviews.length, before.reviews);
        const acknowledged = read('SELECT state,source FROM conversation_inputs WHERE conversation=? AND text=?', owner.id, followup);
        assert.equal(acknowledged.length, 1);
        assert.equal(acknowledged[0].state, 'CONSUMED');
        const { requirements, ...unchangedProcedure } = procedure();
        for (const [table, rows] of Object.entries(unchangedProcedure)) assert.deepEqual(rows, before.procedure[table], table);
        const previousRequirements = before.procedure.requirements;
        assert.deepEqual(requirements.slice(0, previousRequirements.length), previousRequirements);
        const newRequirements = requirements.slice(previousRequirements.length);
        const previousOwnerRequirement = previousRequirements.findLast(row => row.work === endpoint.parentWork);
        assert.deepEqual(newRequirements.map(row => ({ ...row, interpretation: JSON.parse(row.interpretation) })), [{
            work: endpoint.parentWork, version: previousOwnerRequirement.version + 1, raw: followup,
            interpretation: { status: 'unconfirmed', sourceId: acknowledged[0].source },
        }]);
        assert.deepEqual(workRoster(), before.work);
        assert.deepEqual(budgets(), before.budgets.map(row => row.lineage === ownerWork.lineage && row.kind === 'execution' ?
            { ...row, consumed: row.consumed + 1 } : row));
        const finalRuns = runs();
        assert.deepEqual(finalRuns.slice(0, before.runs.length), before.runs);
        const newRuns = finalRuns.slice(before.runs.length);
        assert.deepEqual(newRuns.map(run => [run.work, run.phase, run.reservation]), [[endpoint.parentWork, 'SETTLED', 'consumed']]);
        assert.equal(read('SELECT COUNT(*) AS n FROM conversation_inputs WHERE text=?', draft)[0].n, 0);
        const answerScreen = await fs.readFile(path.join(root, 'ordinary-managed-retained-follow-up.json.terminal'), 'utf8');
        const compact = value => stripVTControlCharacters(value).replace(/\s/gu, '');
        assert.ok(compact(answerScreen).includes(compact(reply)) && compact(answerScreen).includes(compact(deliveryReply)));
        assert.deepEqual(await fs.readFile(path.join(project, 'consumer.cjs')), sourceBytes);
        assert.equal((await run(git, ['--git-dir=' + path.join(root, 'agent-receiver.git'), 'rev-parse', 'refs/heads/main'],
            'conversation-receiver-after-follow-up')).trim(), endpoint.head);
        return {
            ordinaryManagedContinuation: {
                ...endpoint, readTools, originalInput: originalInput[0].id,
                followupRun: newRuns[0].id, pureReopen: true
            }
        };
    });
});
