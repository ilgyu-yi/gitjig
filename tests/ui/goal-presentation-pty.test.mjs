import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {ApplicationModels} from '../../dist/app/models.js';
import {translator} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {wireResponse} from '../pi/provider-wire-fixture.mjs';

const execute = promisify(execFile);
const cli = process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js';
const moduleGuard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
const key = 'dummy-local-goal-presentation';
const authorReply = 'OBSERVED-AUTHOR-ANSWER';
const reviewerReply = 'INDEPENDENT-REVIEW-SETTLED';
const proposalNext = 'AUDIT-ORIGINAL-PROPOSAL';
const duplicateError = 'One provisional goal report is permitted per admitted turn';
const rawReport = '{"recorded":true,"provisional":true,"completed":false}';

async function fixture(t, locale, completion) {
    const root = await temporaryDirectory('goal-presentation-ui');
    const home = path.join(root, 'home');
    const database = path.join(home, 'state/controller.sqlite');
    const guard = path.join(root, 'loopback-only.mjs');
    const requests = [], failures = [], sockets = new Set();
    const question = locale === 'ko' ? '어떤 색인가요?' : 'Dark or light?';
    let passed = false, owner, goal;
    const server = http.createServer(async (request, response) => {
        try {
            const ordinal = requests.length;
            let raw = '';
            for await (const chunk of request) {
                raw += chunk;
                assert.ok(raw.length <= 1024 * 1024);
            }
            assert.equal(request.url, '/v1/chat/completions');
            assert.equal(request.method, 'POST');
            assert.equal(request.headers.authorization, 'Bearer ' + key);
            const body = JSON.parse(raw);
            const tools = body.tools.map(tool => tool.function.name).sort();
            requests.push(tools);
            const review = completion && ordinal >= 2;
            if (review) assert.deepEqual(tools, ['goal_review', 'goal_status', 'read']);
            else assert.ok(tools.includes('goal_progress') && !tools.includes('goal_review'));
            if (ordinal === 1 || completion && ordinal === 3)
                assert.equal(body.messages.at(-1).content, rawReport, 'The SDK wire carries the original literal receipt');
            if (completion && ordinal === 2) {
                const db = new DatabaseSync(database, {readOnly: true});
                try {
                    assert.deepEqual(Object.values(db.prepare("SELECT state,json_extract(data,'$.acceptedReview') FROM goals WHERE id=?").get(goal.goalId)),
                        ['REVIEWING', null]);
                } finally { db.close(); }
                assert.ok(JSON.stringify(body.messages).includes(authorReply), 'Original answer is in the independent frozen evidence');
            }
            if (!completion && ordinal === 2)
                assert.match(body.messages.at(-1).content, /One provisional goal report is permitted/);
            const progress = {tool: {name: 'goal_progress', arguments: {
                disposition: completion ? 'propose-completion' : 'need-owner',
                plan: 'Keep the exact observed answer',
                nextAction: completion ? proposalNext : question,
                reason: 'The original current evidence determines the next step',
                resultIds: [],
            }}};
            const pass = {tool: {name: 'goal_review', arguments: {
                verdict: 'pass', reason: 'Frozen original evidence meets the criterion', findings: [], resolvedFindingIds: [],
            }}};
            const script = completion
                ? [progress, {text: authorReply}, pass, {text: reviewerReply}]
                : [progress, progress, {text: 'Waiting.'}];
            assert.ok(script[ordinal], 'No undeclared provider request');
            const stream = wireResponse('openai-completions', body.model, script[ordinal]);
            response.writeHead(200, {'content-type': 'text/event-stream'});
            response.end((await stream.text()).replaceAll('call_owned', 'goal_call_' + ordinal));
        } catch (error) {
            failures.push(error);
            response.destroy(error);
        }
    });
    server.on('connection', socket => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    t.after(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise(resolve => server.close(resolve));
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained goal presentation terminal ' + root);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const endpoint = 'http://127.0.0.1:' + server.address().port;
    await fs.writeFile(guard, `const original = fetch;
globalThis.fetch = (resource, options) => {
    const url = new URL(typeof resource === 'string' || resource instanceof URL ? resource : resource.url);
    if (url.href !== ${JSON.stringify(endpoint + '/v1/chat/completions')})
        throw Error('No outbound service is allowed in the fixture');
    return original(resource, options);
};
`, {mode: 0o600});
    const controller = await openController({installationHome: home});
    try {
        const accounts = ApplicationAccounts.open(controller);
        await accounts.configure({providers: {'goal-presentation': {
            api: 'openai-completions', baseUrl: endpoint + '/v1', apiKey: key,
            models: [{id: 'fixture', name: 'Local original goal fixture', reasoning: false, input: ['text'], contextWindow: 32768, maxTokens: 2048}],
        }}});
        await accounts.setDefault('goal-presentation', 'fixture');
        owner = (await new ApplicationModels(controller).newConversation()).conversationId;
        controller.setConversationView({selectedId: owner});
        controller.setConversationLanguage({conversationId: owner, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        goal = controller.createGoal({endpoint:'response',conversationId: owner, objective: 'Explain the fixture observation',
            criteria: ['Keep original observed answer'], turnLimit: 5});
    } finally { await controller.close(); }

    const settled = completion ? 'COMPLETED' : 'WAITING_INPUT';
    const attempts = completion ? 2 : 1;
    const goalQueries = [
        {sql: "SELECT state,json_extract(data,'$.startedAttempts') FROM goals WHERE id=?", params: [goal.goalId], rows: [[settled, attempts]]},
        {sql: 'SELECT kind,state FROM goal_attempts ORDER BY ordinal', rows: completion ? [['author', 'SETTLED'], ['reviewer', 'SETTLED']] : [['author', 'SETTLED']]},
        {sql: 'SELECT COUNT(*) FROM runs', rows: [[attempts]]},
        {sql: 'SELECT COUNT(*) FROM runs WHERE phase=? AND reservation=?', params: ['SETTLED', 'consumed'], rows: [[attempts]]},
    ];
    async function run(label, columns, stages) {
        const file = path.join(root, label + '.json'), observation = file + '.frame', output = file + '.terminal';
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', guard, '--import', './tests/ui/inspection-pty-observer.mjs', cli],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: path.join(home, 'artifacts'), PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '',
                GITJIG_RESULT_OBSERVATION: observation},
            database, output, observation, columns, rows: 34, timeoutSeconds: 12, noForceKill: true,
            steps: stages.map(({reviewer, ...step}) => ({...step, queries: step.queries ?? goalQueries,
                frame: {...(!reviewer ? {selected: owner} : {}), ...step.frame}})),
        }), {mode: 0o600});
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 15500});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, stages.length, true]);
        return Promise.all(stages.map(async (_, index) =>
            JSON.parse(await fs.readFile(output + '.frame-' + index + '.json', 'utf8'))));
    }
    async function check() {
        assert.deepEqual(failures, [], 'Every actual provider attempt satisfied the local wire guard');
        assert.equal(requests.length, completion ? 4 : 3);
        const controller = await openController({installationHome: home});
        try {
            const retained = controller.inspectGoal(goal.goalId);
            assert.equal(retained.state, settled);
            assert.equal(retained.startedAttempts, attempts);
            assert.equal(retained.events.filter(event => event.kind === 'provisional-report').length, attempts);
            for (const attempt of retained.attempts) {
                const {sessionManager} = await controller.getConversationHistory(attempt.conversationId);
                const name = attempt.kind === 'author' ? 'goal_progress' : 'goal_review';
                const outcomes = sessionManager.getEntries().filter(entry => entry.type === 'message' &&
                    entry.message.role === 'toolResult' && entry.message.toolName === name).map(entry => entry.message);
                assert.deepEqual(outcomes.filter(message => !message.isError).map(message => message.content),
                    [[{type: 'text', text: rawReport}]], 'The retained SDK receipt is byte-exact original text');
                if (!completion) {
                    assert.equal(outcomes.length, 2);
                    assert.equal(outcomes[1].isError, true);
                    assert.equal(outcomes[1].content[0].text, duplicateError);
                }
            }
            if (completion) {
                const reviewer = retained.attempts.at(-1);
                assert.equal(retained.acceptedReview.runId, reviewer.runId);
                assert.notEqual(reviewer.conversationId, owner);
                assert.equal(controller.inspectConversation(reviewer.conversationId).parentId, owner);
            } else {
                assert.equal(retained.nextAction, question);
                assert.equal(retained.acceptedReview, undefined);
                assert.ok(controller.inspectGoalOwnerInput(owner));
                assert.equal(controller.inspectConversation(owner).draft.text, 'A proposed answer');
            }
        } finally { await controller.close(); }
        passed = true;
    }
    return {owner, question, run, check};
}

function screen(wait, send, contains, excludes = []) {
    return {wait, send, frame: {draft: '', editorFocused: true, contains, excludes}};
}
const unspaced = text => text.replace(/\s+/gu, '');
const receiptIn = frame => unspaced(frame.frame.join('')).includes(rawReport);
function assertCurrentGoalNotices(frames, locale) {
    const setup = translator(locale)('goal.setupKept').split('.')[0];
    const started = locale === 'ko' ? '목표 시작됨 · 현재 실행' : 'Goal started · continue navigating';
    for (const {frame} of frames) {
        const text = unspaced(frame.join(''));
        for (const notice of [setup, started])
            assert.ok(!text.includes(unspaced(notice)), 'The current Goal frame leaves out stale notice: ' + notice);
    }
}

for (const [locale, columns] of [['en', 40], ['ko', 80]]) test(
    `real goal completion keeps current state separate from provisional transcript receipts · ${locale} · ${columns}`, {timeout: 23000}, async t => {
        const tr = translator(locale), world = await fixture(t, locale, true);
        const receipt = tr('tool.goalReportRecorded').slice(0, locale === 'en' ? 11 : 7);
        const completion = tr('task.goal.COMPLETED').slice(0, 18);
        const turns = tr('task.goal.turns', {used: 2, limit: 5});
        const condensed = (send, wait = '') => screen(wait, send, [completion, turns, tr('tool.goalProgress'), receipt, authorReply],
            ['"provisional":true', '"completed":false', proposalNext, 'Goal completed with current independent review']);
        const live = await world.run('completion', columns, [
            {...screen('/ready', '/goal start\x1b\r', ['/ready']), queries: []},
            condensed('\x0f', authorReply),
            screen('goal_progress', '\x0f', [completion, turns, 'goal_progress', proposalNext, '"provisional":true']),
            condensed(columns === 40 ? '\x1b[1;2B' : '\x07q'),
            ...(columns === 40 ? [
                // The longer review title leaves fewer visible cells for its receipt at 40 columns.
                {...screen(reviewerReply, '\x0f', [tr('tool.goalReview') + ' · ' + receipt.slice(0, 8), reviewerReply], ['"completed":false']), reviewer: true},
                {...screen('goal_review', '\x1b[1;2A', ['goal_review', '"provisional":true']), reviewer: true},
                condensed('\x07q'),
            ] : []),
        ]);
        assert.deepEqual(live.slice(1).map(receiptIn), columns === 40 ? [false, true, false, false, true, false] : [false, true, false]);
        const [cold] = await world.run('cold', columns, [condensed('\x07q', authorReply)]);
        assert.equal(receiptIn(cold), false);
        assertCurrentGoalNotices([...live.slice(1), cold], locale);
        await world.check();
    });

for (const [locale, columns] of [['en', 80], ['ko', 40]]) test(
    `a real Goal tool error and authored owner question remain visible beside the compact receipt · ${locale} · ${columns}`, {timeout: 20000}, async t => {
        const tr = translator(locale), world = await fixture(t, locale, false);
        const receipt = tr('tool.goalReportRecorded').slice(0, locale === 'en' ? 11 : 7);
        const needsOwner = tr('task.goal.WAITING_INPUT').slice(0, 17);
        const errorPrefix = duplicateError.slice(0, 25);
        const [, held, editing] = await world.run('owner-question', columns, [
            {...screen('/ready', '/goal start\x1b\r', ['/ready']), queries: []},
            screen(errorPrefix, 'A proposed answer', [receipt, errorPrefix, world.question, needsOwner, 'Waiting.'], ['"completed":false']),
            {...screen('', '\x07q', [tr('footer.goalAnswer', {submit: 'Enter'}), world.question]),
                frame: {draft: 'A proposed answer', editorFocused: true, contains: [tr('footer.goalAnswer', {submit: 'Enter'}), world.question]}},
        ]);
        assert.equal(receiptIn(held), false);
        assert.ok(unspaced(held.frame.join('')).includes(unspaced(duplicateError)));
        assertCurrentGoalNotices([held, editing], locale);
        await world.check();
    });
