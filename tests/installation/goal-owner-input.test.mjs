import test from 'node:test';
import { managedCaseMs } from './bundle-timeouts.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { managedFixtureInputs, withInstalledManagedFixture } from './managed-installed-fixture.mjs';

const paste = text => '\x1b[200~' + text + '\x1b[201~';
const messageText = message => typeof message.content === 'string' ? message.content :
    message.content.filter(part => part.type === 'text').map(part => part.text).join('');

for (const [locale, columns] of [['en', 40], ['ko', 80]]) {
    test(`installed project goal ${locale === 'ko' ? 'retains and explicitly resumes' : 'continues directly from'} an owner answer · ${locale} · ${columns}`, { timeout: managedCaseMs.conversation }, async t => {
        const inputs = await managedFixtureInputs();
        await withInstalledManagedFixture(t, inputs, async ({ root, home, project, payload, cli, terminal, requests, setOrdinaryResponder }) => {
            const database = path.join(home, 'state/controller.sqlite');
            const read = (sql, ...parameters) => {
                const db = new DatabaseSync(database, { readOnly: true });
                try { return db.prepare(sql).all(...parameters); } finally { db.close(); }
            };
            const { uiText } = await import(pathToFileURL(path.join(payload, 'dist/ui/i18n.js')).href);
            const text = (key, arguments_) => uiText(locale, key, arguments_);
            const ko = locale === 'ko', initialLimit = ko ? 1 : 8;
            const screen = { columns, rows: 24, locale: ko ? 'ko_KR.UTF-8' : 'C.UTF-8' };
            const owner = read('SELECT selected FROM interaction_view')[0].selected;
            assert.equal(read('SELECT project FROM conversations WHERE id=?', owner)[0].project, 'P');
            const source = path.join(project, 'consumer.cjs'), sourceBytes = await fs.readFile(source);
            const objective = ko ? '소유자가 고른 원래 예시 값 설명' : 'Explain the original fixture value the owner chooses';
            const criterion = ko ? '답변이 소유자의 선택 B를 정확히 명시한다.' : 'The answer states the owner’s exact fixture choice B.';
            const question = ko ? 'A와 B 중 무엇을 설명할까요?' : 'Should I explain A or B?';
            const answer = ko ? '  원래 예시에서 B를 설명해 주세요.  ' : '  Please explain fixture value B.  ';
            const reply = ko ? '선택 B를 설명했습니다.' : 'I explained fixture value B.';
            const unrelated = '  Keep another question 한국어  ';
            const { goalId } = await cli(['goal', 'create', '--endpoint', 'response', '--conversation', owner, '--objective', objective,
                '--criteria', JSON.stringify([criterion]), '--turn-limit', String(initialLimit)], 'goal-owner-definition');
            const progressive = (disposition, reason) => ({
                tool: {
                    name: 'goal_progress', arguments: {
                        disposition, plan: 'Follow the owner’s selected fixture value', nextAction: 'Use the exact owner choice', reason, resultIds: [],
                    }
                }
            });
            const kinds = [], authorInputs = [];
            const continuation = 'Continue the retained goal.';
            setOrdinaryResponder(body => {
                const stage = kinds.length, tools = body.tools.map(tool => tool.function.name).sort();
                const transcript = body.messages.filter(message => message.role === 'user').map(messageText).join('\n');
                assert.ok(stage < 8, 'Finite installed Goal HTTP exchange');
                if (stage < 6) {
                    const inputs = body.messages.filter(message => message.role === 'user').map(messageText);
                    if (stage % 2 === 0) authorInputs.push(inputs.at(-1));
                    assert.deepEqual(inputs, authorInputs);
                    assert.ok(tools.includes('goal_progress'), 'No ordinary response may consume the owner answer');
                    assert.ok(!tools.includes('goal_review'));
                    if (stage < 2) {
                        const system = body.messages.filter(message => message.role === 'system').map(messageText).join('\n');
                        assert.ok(system.includes(objective));
                        assert.ok(system.includes(criterion));
                    } else assert.ok(transcript.includes(answer));
                    kinds.push('author');
                    if (stage === 0) return progressive('need-owner', question);
                    if (stage === 1) return { text: question };
                    // Leave a real automatic continuation between the owner's answer and review.
                    if (stage === 2) return progressive('continue', 'The owner specified fixture value B');
                    if (stage === 3) return { text: ko ? '선택한 예시를 확인하겠습니다.' : 'I will check the selected fixture.' };
                    if (stage === 4) {
                        assert.ok(inputs.at(-1).startsWith(continuation));
                        return progressive('propose-completion', 'The original fixture matches choice B');
                    }
                    return { text: reply };
                }
                assert.deepEqual(tools, ['goal_review', 'goal_status', 'read']);
                const capsule = JSON.parse(transcript.split('Evidence capsule:\n')[1]);
                assert.equal(capsule.goal, goalId);
                assert.ok(JSON.stringify(capsule).includes(reply));
                assert.equal(body.messages.filter(message => message.role === 'user').length, 1,
                    'The independent reviewer gets only its generated evidence request');
                kinds.push('reviewer');
                return stage === 6 ? {
                    tool: {
                        name: 'goal_review', arguments: {
                            verdict: 'pass', reason: 'The retained final answer identifies the owner’s fixture choice B', findings: [], resolvedFindingIds: [],
                        }
                    }
                } : { text: 'Independent fixture criterion review finished' };
            });
            const state = (status, count) => [{
                sql: "SELECT state,json_extract(data,'$.startedAttempts') FROM goals WHERE id=?",
                params: [goalId],
                rows: [[status, count]]
            },
            ...['goal_attempts', 'runs'].map(table => ({ sql: 'SELECT COUNT(*) FROM ' + table, rows: [[count]] }))];
            const ready = state('READY', 0), asked = state('WAITING_INPUT', 1);
            const queued = [
                ...asked,
                {
                    sql: 'SELECT state FROM conversation_inputs WHERE conversation=? AND text=?',
                    params: [owner, answer],
                    rows: [['QUEUED']]
                }
            ];
            const done = [
                ...state('COMPLETED', 4),
                {
                    sql: 'SELECT state FROM conversation_inputs WHERE conversation=? AND text=?',
                    params: [owner, answer],
                    rows: [['CONSUMED']]
                }
            ];
            const title = status => text('goal.overviewTitle', { state: text('goal.state.' + status) });
            const model = text('model.footer', { model: 'original', provider: 'installed-managed' }).split(' · ')[0];
            const picker = text('command.discovery.title').split(' · ')[0],
                commands = text('command.title', { key: 'Ctrl+G' }).split(' · ')[0] + ' · Ctrl+G';
            const resume = text('goal.resume'), confirm = text('goal.inputConfirmTitle');
            const saved = text('pane.goalRequestSaved'), completed = text('task.goal.COMPLETED').split(' · ')[0];
            const preserved = (draft, inputs) => ({ assertDraft: draft, expectedSelected: owner, expectedInputs: inputs });
            const goalPicker = queries => ({ wait: picker, queries, send: '/goal\r' });

            await terminal('answer-current-goal-question', [
                { wait: model, queries: ready, ...preserved('', 0), send: '\x07/' },
                goalPicker(ready),
                { wait: title('READY'), queries: ready, send: '\r' },
                { wait: model, queries: ready, ...preserved('', 0), send: '\x07/' },
                goalPicker(ready),
                { wait: title('READY'), queries: ready, send: text('goal.start') + '\r' },
                {
                    wait: text(ko ? 'footer.goalAnswerSave' : 'footer.goalAnswer', { submit: 'Enter' }),
                    queries: asked, waitIdle: true, ...preserved('', 1), send: paste(answer) + '\r'
                },
                ...ko ? [
                    {
                        wait: text('goal.overviewTitle', { state: text('goal.requestSaved') }),
                        queries: queued,
                        ...preserved('', 2),
                        send: '\r'
                    },
                    { wait: saved, queries: queued, ...preserved('', 2), send: '\x07' },
                    { wait: commands, queries: queued, ...preserved('', 2), send: 'q' },
                ] : [
                    // No review or second approval keystroke. The visibly
                    // labeled answer-and-continue input completes the same goal.
                    { wait: completed, queries: done, waitIdle: true, ...preserved('', 4), send: paste(unrelated) + '\x07' },
                    { wait: commands, queries: done, ...preserved(unrelated, 4), send: 'q' },
                ],
            ], 65, [], screen);
            const transcriptFile = path.join(root, 'answer-current-goal-question.json.terminal');
            const offsets = JSON.parse(await fs.readFile(transcriptFile + '.progress.json', 'utf8')).actionOutputOffsets;
            const beforeAnswerEnter = (await fs.readFile(transcriptFile)).subarray(0, offsets[6]);
            assert.ok(beforeAnswerEnter.includes(text(ko ? 'footer.goalAnswerSave' : 'footer.goalAnswer', { submit: 'Enter' })),
                'The actual submit cue must have appeared before Enter was sent');
            assert.ok(beforeAnswerEnter.includes(question), 'The authored question appears before its answer');
            assert.ok(beforeAnswerEnter.includes(text('pane.goalStarted', { objective: '' }).trim()),
                'The native author entry identifies the accepted goal instead of model instructions');
            assert.ok(!beforeAnswerEnter.includes(continuation) && !beforeAnswerEnter.includes('"goalRevision"'),
                'Internal continuation instructions must not become a user message or title');
            const questionAttempt = read('SELECT * FROM goal_attempts WHERE goal=? AND ordinal=1', goalId)[0];
            assert.equal(JSON.parse(questionAttempt.data).report.reason, question);
            const pending = read('SELECT * FROM conversation_inputs WHERE conversation=? AND text=?', owner, answer)[0];
            assert.equal(pending.state, ko ? 'QUEUED' : 'CONSUMED');
            if (ko) {
                assert.equal(requests.length, 2, 'Saving an exhausted Goal answer has no new model request');
                const extended = [...queued, { sql: "SELECT json_extract(data,'$.turnLimit') FROM goals WHERE id=?", params: [goalId], rows: [[8]] }];
                await terminal('goal-owner-reopen-and-resume', [
                    { wait: model, queries: queued, ...preserved('', 2), send: paste(unrelated) + '\x07/' },
                    goalPicker(queued),
                    {
                        wait: text('goal.overviewTitle', { state: text('goal.requestSaved') }),
                        queries: queued,
                        ...preserved(unrelated, 2),
                        send: text('goal.extend') + '\r'
                    },
                    {
                        wait: text('goal.additionalTurnsInput').split(' · ')[0],
                        queries: queued,
                        ...preserved(unrelated, 2),
                        send: '7\r'
                    },
                    {
                        wait: text('goal.extensionReason'),
                        queries: queued,
                        ...preserved(unrelated, 2),
                        send: 'Keep the original choice and allow independent review\r'
                    },
                    { wait: text('goal.extendedNotice').split(' · ')[0], queries: extended, ...preserved(unrelated, 2), send: '\x07/' },
                    goalPicker(extended),
                    {
                        wait: text('goal.overviewTitle', { state: text('goal.requestSaved') }),
                        queries: extended,
                        ...preserved(unrelated, 2),
                        send: resume + '\r'
                    },
                    { wait: text('review.openConfirmation'), queries: extended, ...preserved(unrelated, 2), send: '\r' },
                    { wait: confirm, queries: extended, ...preserved(unrelated, 2), send: '\r' },
                    {
                        wait: text('goal.overviewTitle', { state: text('goal.requestSaved') }),
                        queries: extended,
                        ...preserved(unrelated, 2),
                        send: resume + '\r'
                    },
                    { wait: text('review.openConfirmation'), queries: extended, ...preserved(unrelated, 2), send: '\r' },
                    { wait: confirm, queries: extended, ...preserved(unrelated, 2), send: text('goal.inputConfirm') + '\r' },
                    { wait: completed, queries: done, waitIdle: true, ...preserved(unrelated, 4), send: '\x07' },
                    { wait: commands, queries: done, ...preserved(unrelated, 4), send: 'q' },
                ], 65, [], screen);
            }
            assert.equal(requests.length, 8);
            assert.deepEqual(kinds, [...Array(6).fill('author'), 'reviewer', 'reviewer']);
            assert.deepEqual(JSON.parse(authorInputs[0]), {goalId, goalRevision: 1, uid: process.getuid?.(), objective, criteria: [criterion], endpoint: 'response'});
            assert.equal(authorInputs[1], answer);
            const goal = await cli(['goal', 'inspect', '--goal', goalId], 'goal-owner-completion');
            assert.equal(goal.state, 'COMPLETED');
            assert.equal(goal.startedAttempts, 4);
            assert.equal(goal.turnLimit, 8);
            assert.deepEqual(goal.attempts.map(attempt => [attempt.kind, attempt.state]),
                [['author', 'SETTLED'], ['author', 'SETTLED'], ['author', 'SETTLED'], ['reviewer', 'SETTLED']]);
            assert.equal(goal.attempts[0].attemptId, questionAttempt.id);
            assert.equal(goal.attempts[1].conversationId, owner);
            assert.equal(goal.attempts[1].inputId, pending.id);
            assert.equal(goal.events.filter(event => event.kind === 'owner-resume').at(-1).data.inputId, pending.id);
            assert.equal(goal.attempts[2].conversationId, owner);
            const reviewer = goal.attempts[3];
            assert.notEqual(reviewer.conversationId, owner);
            assert.equal(goal.acceptedReview.attemptId, reviewer.attemptId);
            assert.equal(goal.acceptedReview.runId, reviewer.runId);
            const consumed = read('SELECT * FROM conversation_inputs WHERE id=?', pending.id)[0];
            assert.equal(consumed.source, pending.source);
            assert.equal(consumed.text, answer);
            assert.equal(read('SELECT raw FROM sources WHERE id=?', pending.source)[0].raw, answer);
            const runs = read('SELECT * FROM runs ORDER BY rowid');
            assert.deepEqual(runs.map(run => run.id), goal.attempts.map(attempt => attempt.runId));
            assert.equal(runs[0].work, runs[1].work);
            assert.equal(runs[1].work, runs[2].work);
            assert.notEqual(runs[2].work, runs[3].work);
            const runtimeJournals = await Promise.all((await fs.readdir(path.join(home, 'state/runtime'))).filter(name => name.endsWith('.json'))
                .map(async name => JSON.parse(await fs.readFile(path.join(home, 'state/runtime', name), 'utf8'))));
            for (const run of runs) {
                const data = JSON.parse(run.data), receipt = runtimeJournals.find(row => row.runId === run.id);
                assert.equal(run.reservation, 'consumed');
                assert.equal(data.cleanup, 'removed');
                assert.match(data.containerId, /^[a-f0-9]{64}$/u);
                assert.equal(data.runtimeProfile.image, inputs.runtime.image);
                assert.equal(receipt?.id, data.containerId);
                assert.equal(receipt.state, 'removed');
            }
            assert.equal(runtimeJournals.length, 4);
            assert.deepEqual(await fs.readFile(source), sourceBytes);
            assert.equal(read('SELECT COUNT(*) n FROM effect_operations')[0].n, 0);
            assert.equal(read('SELECT SUM(consumed) n FROM budgets WHERE kind=\'execution\'')[0].n, 4);
            const retained = ['goals', 'goal_attempts', 'goal_events', 'goal_reviews', 'runs', 'budgets', 'sources', 'conversation_inputs'].map(table => ({
                sql: 'SELECT * FROM ' + table + ' ORDER BY rowid', rows: read('SELECT * FROM ' + table + ' ORDER BY rowid').map(Object.values),
            }));
            await terminal('goal-owner-completion-reopen', [
                { wait: model, queries: retained, ...preserved(unrelated, 4), send: '\x07/' },
                goalPicker(retained),
                { wait: title('COMPLETED'), queries: retained, ...preserved(unrelated, 4), send: text('goal.details') + '\r' },
                { wait: text('goal.details'), queries: retained, ...preserved(unrelated, 4), send: '\x1b' },
                { wait: title('COMPLETED'), queries: retained, ...preserved(unrelated, 4), send: '\r' },
                { wait: model, queries: retained, ...preserved(unrelated, 4), send: '\x07' },
                { wait: commands, queries: retained, ...preserved(unrelated, 4), send: 'q' },
            ], 25, [], screen);
            assert.equal(requests.length, 8, 'Cold review of the complete goal ran no model');
            const conversation = await cli(['conversation', 'inspect', '--conversation', owner], 'goal-owner-final-history');
            const history = await fs.readFile(conversation.historyRef, 'utf8');
            for (const value of [question, answer, reply]) assert.ok(history.includes(value), 'Owner history keeps ' + value);
            assert.equal(conversation.label, objective, 'The first owner goal input uses the accepted objective as title');
            const nativeInputs = history.trim().split('\n').map(line => JSON.parse(line).message)
                .filter(message => message?.role === 'user').map(messageText);
            assert.deepEqual(nativeInputs, authorInputs, 'Native history keeps the exact goal definition, owner reply and continuation');
            const terminalInputs = [continuation, '"goalRevision"'];
            for (const label of ['answer-current-goal-question', 'goal-owner-completion-reopen', ...(ko ? ['goal-owner-reopen-and-resume'] : [])]) {
                const terminalBytes = await fs.readFile(path.join(root, label + '.json.terminal'));
                for (const internal of terminalInputs)
                    assert.ok(!terminalBytes.includes(internal), 'Current and cold conversation views must not display internal goal instructions');
            }
            assert.equal(conversation.draft.text, unrelated);
            return {
                clarification: {
                    locale, columns, goalId, owner, inputId: pending.id,
                    reviewConversation: reviewer.conversationId, runs: runs.map(run => run.id), exactDraftRetained: true
                }
            };
        });
    });
}
