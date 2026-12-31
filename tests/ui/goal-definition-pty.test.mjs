import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {defaultGoalTurns} from '../../dist/controller/goal-allowance.js';
import {translator} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const execute = promisify(execFile);
const cli = process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js';
const moduleGuard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
const noExecution = ['goal_attempts', 'works', 'runs', 'conversation_inputs', 'budgets', 'capacity_leases'].map(table => ({
    sql: 'SELECT COUNT(*) FROM ' + table, rows: [[0]],
}));
const definitionRows = (...rows) => ({
    sql: "SELECT revision,state,json_extract(data,'$.objective'),json_extract(data,'$.criteria'),json_extract(data,'$.turnLimit'),json_extract(data,'$.startedAttempts'),json_extract(data,'$.endpoint') FROM goals",
    rows: rows.map(([revision, objective, criteria, limit, endpoint = 'response']) => [revision, 'READY', objective, JSON.stringify(criteria), limit, 0, endpoint]),
});
const events = (...rows) => ({
    sql: "SELECT kind,json_extract(data,'$.reason'),json_extract(data,'$.units') FROM goal_events ORDER BY rowid", rows,
});
const createdEvent = ['created', null, null];
const noGoal = [definitionRows(), events()];
const separateDraft = 'Keep the separate draft · 한글';
const clearField = '\x01\x0b';

async function setup(t, locale, {draft = '', retained, legacy = false, externalModel = false} = {}) {
    const root = await temporaryDirectory('goal-definition-ui');
    const home = path.join(root, 'home');
    const file = path.join(root, 'terminal.json');
    const observation = file + '.frame';
    const output = file + '.terminal';
    const controller = await openController({installationHome: home});
    let passed = false, conversation, goal;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained goal definition terminal ' + root);
    });
    try {
        conversation = controller.createConversation().conversationId;
        controller.setConversationView({selectedId: conversation});
        controller.setConversationLanguage({conversationId: conversation, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        if (draft) controller.setDraft({conversationId: conversation, expectedRevision: 0, text: draft});
        if (retained) {
            goal = controller.createGoal({endpoint:'response',conversationId: conversation, ...retained});
            if (legacy) {
                controller.store.run("UPDATE goals SET data=json_remove(data,'$.endpoint') WHERE id=?",goal.goalId);
                controller.store.run("UPDATE goal_events SET data=json_remove(data,'$.endpoint') WHERE goal=? AND kind='created'",goal.goalId);
            }
        }
    } finally { await controller.close(); }

    async function run(columns, steps, rows = 22) {
        const args = [];
        if (externalModel) {
            const authPath = path.join(root, 'auth.json'), profile = path.join(root, 'model.json');
            await fs.writeFile(authPath, JSON.stringify({openrouter: {type: 'api_key', key: 'DUMMY-GOAL-MENU'}}), {mode: 0o600});
            await fs.writeFile(profile, JSON.stringify({provider: 'openrouter', modelId: 'openai/gpt-4.1-mini',
                native: {kind: 'pi-stored', credentialType: 'api_key', authPath}}), {mode: 0o600});
            args.push('conversation', 'ui', '--home', home, '--conversation', conversation, '--model-profile', profile);
        }
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...moduleGuard, '--import', './tests/ui/readiness-no-execution.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', cli, ...args],
            env: {HOME: root, GITJIG_HOME: home, TMPDIR: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '', GITJIG_RESULT_OBSERVATION: observation},
            database: path.join(home, 'state/controller.sqlite'), output, observation, columns, rows,
            timeoutSeconds: 8, noForceKill: true,
            steps: steps.map(step => ({...step, queries: [...noExecution, ...step.queries], frame: {selected: conversation, ...step.frame}})),
        }));
        const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 11000});
        const result = JSON.parse(stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
        passed = true;
    }
    return {run, goal};
}

function step(wait, send, queries, draft, editorFocused, contains = wait ? [wait] : []) {
    return {wait, send, queries, frame: {draft, editorFocused, contains}};
}

function palette(tr, send, queries, draft) {
    return step(tr('command.discovery.title').split(' · ')[0], send, queries, draft, false);
}

for (const locale of ['en', 'ko']) test('first Start explains software requirements before spending · '+locale, {timeout:14000}, async t=>{
    const tr=translator(locale),draft=separateDraft;
    const retained={endpoint:'landed-change',objective:'Deliver this change',criteria:['Confirmed result'],turnLimit:4};
    const fixture=await setup(t,locale,{draft,retained,externalModel:true});
    const before=[definitionRows([1,retained.objective,retained.criteria,4,retained.endpoint]),events(createdEvent)];
    await fixture.run(40,[
        step('','\x07/',before,draft,true,[]),
        palette(tr,'/goal\r',before,draft),
        step(tr('goal.start'),tr('goal.start')+'\r',before,draft,false),
        step(tr('goal.endpoint.limited'),'\r',before,draft,false,[tr('goal.endpoint.limited'),'--delegate-projects PROJECT_ID',
            tr('goal.endpoint.startup').slice(0,12),'/setup runtime','→ '+tr('input.recoveryBackUnchanged'),
            tr('goal.endpoint.select'),tr('goal.endpoint.proceed')]),
        step(tr('goal.start'),'\r',before,draft,false),
        step('','\x07q',before,draft,true,[]),
    ],18);
});

for (const locale of ['en', 'ko']) for (const columns of [40, 80]) test(
    `correct objective and criteria in the same goal form · ${locale} · ${columns}`, {timeout: 14000}, async t => {
        const menu = columns === 80, draft = menu ? separateDraft : '';
        const fixture = await setup(t, locale, {draft});
        const tr = translator(locale);
        const formalDraft = menu ? draft : '/goal create';
        const objective = locale === 'ko' ? '원래 목표를 보존하기' : 'Retain this exact objective';
        const criteria = locale === 'ko' ? ['첫 기준을 유지함', '두 번째 기준을 확인함'] : ['Keep the first criterion', 'Verify the second criterion'];
        const objectiveTitle = tr('goal.objectiveInput');
        const criterionTitle = index => tr('goal.criterionInput', {index}).split(' · ')[0];
        const required = tr('goal.textRequired');
        const checkByteLimit = locale === 'en' && columns === 40;
        const oversized = '한'.repeat(683) + 'RETAINED_TAIL';
        const lengthIssue = tr('goal.textTooLong', {limit: 2048}).slice(0, 22);
        const original = (wait, send, contains) => step(wait, send, noGoal, formalDraft, false, contains);
        const corrected = (title, answer) => original(required, answer, [title, required]);
        const steps = [
            step('/ready', menu ? '\x07/' : '/goal create\x1b\r', noGoal, draft, true),
            ...(menu ? [
                palette(tr, '/goal\r', noGoal, draft),
                original(tr('goal.empty'), tr('goal.createEntry') + '\r'),
            ] : []),
            original(objectiveTitle, '  \r'),
            corrected(objectiveTitle, clearField + objective + '\r'),
            original(criterionTitle(1), criteria[0] + '\r'),
            original(tr('goal.criteriaInput'), tr('goal.criteriaAdd') + '\r'),
            original(criterionTitle(2), checkByteLimit ? '\x1b[200~' + oversized + '\x1b[201~\r' : '\r'),
            ...(checkByteLimit ? [original(lengthIssue, clearField + '\r', [criterionTitle(2), lengthIssue, 'RETAINED_TAIL'])] : []),
            corrected(criterionTitle(2), criteria[1] + '\r'),
            original(tr('goal.criteriaInput'), '\r', [tr('goal.criteriaInput'), tr('goal.saveDefault', {limit: defaultGoalTurns})]),
            original(tr('goal.endpoint.choose').slice(0,16), tr('goal.endpoint.response') + '\r'),
            step(tr('goal.saved').split(' · ')[0], '\x07q',
                [definitionRows([1, objective, criteria, defaultGoalTurns]), events(createdEvent)], draft, true),
        ];
        await fixture.run(columns, steps);
    });

test('cancelling a criterion correction returns to the empty goal and keeps its conversation draft', {timeout: 14000}, async t => {
    const draft = separateDraft, fixture = await setup(t, 'ko', {draft}), tr = translator('ko');
    const field = (wait, send, contains) => step(wait, send, noGoal, draft, false, contains);
    const criterion = tr('goal.criterionInput', {index: 1}).split(' · ')[0], required = tr('goal.textRequired');
    await fixture.run(40, [
        step('/ready', '\x07/', noGoal, draft, true),
        palette(tr, '/goal\r', noGoal, draft),
        field(tr('goal.empty'), tr('goal.createEntry') + '\r'),
        field(tr('goal.objectiveInput'), '저장하지 않을 목표\r'),
        field(criterion, '\r'),
        field(required, '\x1b', [criterion, required]),
        field(tr('goal.empty'), '\x1b'),
        step('', '\x07q', noGoal, draft, true),
    ]);
});

test('a newer goal revision cannot be overwritten from an open reason correction', {timeout: 14000}, async t => {
    const tr = translator('en'), draft = separateDraft;
    const retained = {objective: 'Original objective', criteria: ['Original criterion'], turnLimit: 4};
    const fixture = await setup(t, 'en', {draft, retained});
    const before = [definitionRows([1, retained.objective, retained.criteria, 4]), events(createdEvent)];
    const currentObjective = 'Another owner has revised the goal';
    const after = [definitionRows([2, currentObjective, retained.criteria, 4]), events(createdEvent)];
    const required = tr('goal.textRequired'), reason = tr('goal.revisionReason');
    const changed = tr('goal.definitionChanged').slice(0, 29);
    const field = (wait, send, contains) => step(wait, send, before, draft, false, contains);
    await fixture.run(80, [
        step('/ready', '\x07/', before, draft, true),
        palette(tr, '/goal\r', before, draft),
        field(tr('goal.more'), tr('goal.more') + '\r'),
        field(tr('goal.backToOverview'), tr('goal.revise') + '\r'),
        field(tr('goal.objectiveInput'), clearField + 'Stale revision must not save\r'),
        field(tr('goal.criterionInput', {index: 1}), '\r'),
        field(tr('goal.criteriaInput'), tr('goal.criteriaUse') + '\r'),
        field(tr('goal.endpoint.choose').slice(0,16), tr('goal.endpoint.response') + '\r'),
        field(reason, '\r'),
        {
            ...field(required, 'Corrected reason for stale change\r', [reason, required]),
            mutations: [{sql: "UPDATE goals SET revision=2,data=json_set(data,'$.objective',?) WHERE id=?",
                params: [currentObjective, fixture.goal.goalId]}],
        },
        step(changed, '\x07q', after, draft, true),
    ]);
});

for (const locale of ['en', 'ko']) test(`pasting multiline or tabbed text leaves the existing field editable · ${locale}`, {timeout: 14000}, async t => {
    const tr = translator(locale), draft = separateDraft, fixture = await setup(t, locale, {draft});
    const objective = locale === 'ko' ? '입력했던 목표' : 'Keep this objective';
    const corrected = locale === 'ko' ? objective + ' 보완' : 'This is the corrected objective';
    const safeEdit = locale === 'ko' ? '\x1b[200~ 보완\x1b[201~' : clearField + corrected;
    const invalid = locale === 'ko' ? '거부대상\r\n다음줄\t탭' : 'REJECTED\tTABBED';
    const objectiveTitle = tr('goal.objectiveInput'), criterion = tr('goal.criterionInput', {index: 1}).split(' · ')[0];
    const warning = tr('goal.textSingleLine').slice(0, 22);
    const completion = ['Verified expected outcome'];
    await fixture.run(40, [
        step('/ready', '\x07/', noGoal, draft, true),
        palette(tr, '/goal\r', noGoal, draft),
        step(tr('goal.empty'), tr('goal.createEntry') + '\r', noGoal, draft, false),
        step(objectiveTitle, objective + '\x1b[200~' + invalid + '\x1b[201~', noGoal, draft, false),
        {
            ...step(warning, '\r', noGoal, draft, false, [objectiveTitle, objective, warning]),
            frame: {draft, editorFocused: false, contains: [objectiveTitle, objective, warning], excludes: [invalid.split(/[\r\t]/u)[0]]},
        },
        step('', safeEdit + '\r', noGoal, draft, false, [objectiveTitle, objective, warning]),
        step(criterion, completion[0] + '\r', noGoal, draft, false),
        step(tr('goal.criteriaInput'), '\r', noGoal, draft, false),
        step(tr('goal.endpoint.choose').slice(0,16), tr('goal.endpoint.response') + '\r', noGoal, draft, false),
        step(tr('goal.saved').split(' · ')[0], '\x07q', [definitionRows([1, corrected, completion, defaultGoalTurns]), events(createdEvent)], draft, true),
    ]);
});

for (const locale of ['en', 'ko']) test('remove a selected criterion from a revision at 40 columns · ' + locale, {timeout: 14000}, async t => {
    const draft = separateDraft, tr = translator(locale);
    const retained = {objective: 'Retained goal', criteria: ['Keep outcome', 'Remove outcome'], turnLimit: 4};
    const fixture = await setup(t, locale, {draft, retained});
    const reason = 'A single outcome is sufficient';
    const before = [definitionRows([1, retained.objective, retained.criteria, 4]), events(createdEvent)];
    const after = [definitionRows([2, retained.objective, ['Keep outcome'], 4]),
        events(createdEvent, ['state', reason, null], ['owner-definition', reason, null])];
    const field = (wait, send, contains) => step(wait, send, before, draft, false, contains);
    await fixture.run(40, [
        step('/ready', '\x07/', before, draft, true),
        palette(tr, '/goal\r', before, draft),
        field(tr('goal.more'), tr('goal.more') + '\r'),
        field(tr('goal.backToOverview'), tr('goal.revise') + '\r'),
        field(tr('goal.objectiveInput'), '\r'),
        field(tr('goal.criteriaInput'), '2.\r', ['1. "Keep outcome"', '2. "Remove outcome"']),
        field(tr('goal.criteriaBack'), tr('goal.criterionRemove') + '\r'),
        field(tr('goal.criterionRemoval', {index: 2}), '\r', ['Remove outcome']),
        field(tr('goal.criteriaInput'), tr('goal.criteriaUse') + '\r', ['1. "Keep outcome"']),
        field(tr('goal.endpoint.choose').slice(0,16), tr('goal.endpoint.response') + '\r'),
        field(tr('goal.revisionReason'), reason + '\r'),
        step(tr('goal.revisedNotice', {count: 0}).split(' · ')[0], '\x07q', after, draft, true),
    ]);
});

for (const locale of ['en', 'ko']) test(`correct revision and extension reasons without re-entering accepted fields · ${locale}`, {timeout: 14000}, async t => {
    const draft = separateDraft, tr = translator(locale);
    const retained = {objective: 'Original goal objective', criteria: ['Original criterion'], turnLimit: 4};
    const fixture = await setup(t, locale, {draft, retained});
    const objective = 'Corrected goal objective', criteria = ['Corrected criterion'];
    const revisionReason = 'Clarify what to verify', extensionReason = 'Check a second outcome';
    const before = [definitionRows([1, retained.objective, retained.criteria, 4]), events(createdEvent)];
    const revisedEvents = [createdEvent, ['state', revisionReason, null], ['owner-definition', revisionReason, null]];
    const afterRevision = [definitionRows([2, objective, criteria, 4]), events(...revisedEvents)];
    const afterExtension = [definitionRows([3, objective, criteria, 6]),
        events(...revisedEvents, ['owner-extension', extensionReason, 2])];
    const field = (wait, send, queries, contains) => step(wait, send, queries, draft, false, contains);
    const required = tr('goal.textRequired');
    const openAction = (action, queries) => [
        palette(tr, '/goal\r', queries, draft),
        field(tr('goal.more'), tr('goal.more') + '\r', queries),
        field(tr('goal.backToOverview'), tr(action) + '\r', queries),
    ];
    const reviseReasonTitle = tr('goal.revisionReason'), extendReasonTitle = tr('goal.extensionReason');
    await fixture.run(80, [
        step('/ready', '\x07/', before, draft, true),
        ...openAction('goal.revise', before),
        field(tr('goal.objectiveInput'), clearField + objective + '\r', before, [tr('goal.objectiveInput'), retained.objective]),
        field(tr('goal.criterionInput', {index: 1}), clearField + criteria[0] + '\r', before, [retained.criteria[0]]),
        field(tr('goal.criteriaInput'), tr('goal.criteriaUse') + '\r', before),
        field(tr('goal.endpoint.choose').slice(0,16), tr('goal.endpoint.response') + '\r', before),
        field(reviseReasonTitle, '\r', before, [reviseReasonTitle, tr('goal.revisionImpact').slice(0,18)]),
        field(required, revisionReason + '\r', before, [reviseReasonTitle, required]),
        step(tr('goal.revisedNotice',{count:0}), '\x07/', afterRevision, draft, true),
        ...openAction('goal.extend', afterRevision),
        field(tr('goal.additionalTurnsInput').split(' · ')[0], '2\r', afterRevision),
        field(extendReasonTitle, '  \r', afterRevision),
        field(required, clearField + extensionReason + '\r', afterRevision, [extendReasonTitle, required]),
        step(tr('goal.extendedNotice').split(' · ')[0], '\x07q', afterExtension, draft, true),
    ]);
});


for (const locale of ['en','ko']) test('legacy goal selects its development endpoint in the terminal before separate Start · '+locale,{timeout:14000},async t=>{
    const tr=translator(locale),draft=separateDraft,retained={objective:'Keep the original development request',criteria:['Produce the current reviewed candidate'],turnLimit:4};
    const fixture=await setup(t,locale,{draft,retained,legacy:true});
    const before=[definitionRows([1,retained.objective,retained.criteria,4,null]),events(createdEvent)];
    const reason='Owner selected the explicit goal completion endpoint';
    const after=[definitionRows([2,retained.objective,retained.criteria,4,'review-ready-change']),events(createdEvent,['state',reason,null],['owner-definition',reason,null])];
    await fixture.run(80,[
        step('/ready','\x07/',before,draft,true),
        palette(tr,'/goal\r',before,draft),
        step(tr('goal.endpoint.select'),tr('goal.endpoint.select')+'\r',before,draft,false),
        step(tr('goal.endpoint.choose').slice(0,16),tr('goal.endpoint.reviewed')+'\r',before,draft,false),
        step(tr('goal.endpoint.saved').slice(0,16),'\x07q',after,draft,true),
    ]);
});
