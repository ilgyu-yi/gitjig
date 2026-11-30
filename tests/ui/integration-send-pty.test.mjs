import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {integrationSendWorld} from './integration-send-fixture.mjs';
import {execute} from './integration-read-fixture.mjs';
import {translator} from '../../dist/ui/i18n.js';

const profiles = [
    {locale: 'en', columns: 140, checkpoint: false},
    {locale: 'en', columns: 40, checkpoint: true},
    {locale: 'ko', columns: 40, checkpoint: true},
    {locale: 'en', columns: 80, checkpoint: true},
    {locale: 'ko', columns: 80, checkpoint: true},
];
const compact = text => text.replace(/\s/gu, '');

for (const {locale, columns, checkpoint} of profiles) test(
    `actual terminal exact original send · ${locale} · ${columns} · synthetic procedure checkpoint=${checkpoint}`,
    {timeout: 16000}, async t => {
        const f = await integrationSendWorld(t, {gate: false});
        const file = path.join(f.root, 'original-send-ui.json'), checkpointFile = path.join(f.root, 'synthetic-checkpoint.json');
        const output = file + '.terminal', observation = file + '.frame', database = path.join(f.home, 'state/controller.sqlite');
        const branch = 'refs/heads/main', draft = 'Keep this original question · 원래 초안';
        f.c.setConversationView({selectedId: f.conversation});
        f.c.setConversationLanguage({conversationId: f.conversation, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
        f.c.setDraft({conversationId: f.conversation, expectedRevision: 0, text: draft});
        const context = f.c.inspectIntegrationDispatch(f.op.operationId);
        const unchanged = ['effect_operations', 'effect_delegations', 'works', 'runs', 'budgets', 'sources', 'effect_receipts'].map(table => {
            const sql = 'SELECT * FROM ' + table + ' ORDER BY rowid';
            return {sql, rows: f.c.store.all(sql).map(Object.values)};
        });
        await fs.writeFile(checkpointFile, JSON.stringify({operationId: f.op.operationId, evidence: f.evidence}), {mode: 0o600});
        await f.c.close();
        assert.equal(await f.head(), f.basis);

        const tr = translator(locale), leading = id => tr(id).split(' · ')[0];
        const repo = tr('repository.menu.title').slice(0, 28);
        const list = leading('integration.list') + ' ·';
        const details = leading('ready.detailsTitle') + ' ·';
        const sendAction = tr('integration.choice.sendReview'), sendReview = tr('integration.sendReviewTitle');
        const confirm = tr('integration.sendConfirmTitle'), approval = tr('integration.choice.send');
        const gitInput = tr('integration.git.send'), impact = tr('integration.sendReviewEffect');
        const previousGit = tr('integration.git.previous'), confirmedGit = tr('integration.git.executable');
        const outcome = leading('integration.sendOutcomeTitle');
        const status = tr(checkpoint ? 'integration.phase.confirmed' : 'integration.phase.refused');
        const noticeStatus = tr(checkpoint ? 'integration.notice.confirmed' : 'integration.notice.refused');
        const editorNotice = noticeStatus + ' · ' + branch;
        const recorded = [
            {sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [f.op.operationId], rows: [[checkpoint ? 'CONFIRMED' : 'REFUSED']]},
            {sql: 'SELECT COUNT(*) FROM effect_receipts WHERE operation=? AND kind=\'send\'', params: [f.op.operationId], rows: [[Number(checkpoint)]]},
            {sql: "SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'", params: [f.op.workId],
                rows: [[context.context.execution.consumed + Number(checkpoint), 0]]},
        ];
        const frame = (contains, send, {queries = unchanged, editorFocused = false, excludes = []} = {}) => ({
            wait: '', frame: {contains, excludes, draft, editorFocused, selected: f.conversation}, queries, send,
        });
        const identity = tr('integration.menu', {id: f.op.operationId.slice(0, 6)});
        const menu = [identity, branch];
        const selectSend = frame([...menu, leading('integration.phase.reserved')], sendAction + '\r');
        const review = frame([sendReview.slice(0, 28), tr('integration.sendReviewProceed'), previousGit], '\r');
        const firstReview = {...review, send: '\x1b'};
        const back = frame([confirm.slice(0, 28), branch, confirmedGit, '→ ' + tr('integration.choice.sendBack')], '\r');
        const approve = {...back, send: approval + '\r'};
        const outcomePage = frame([outcome.slice(0, 27), status], '\x1b', {queries: recorded});
        const refreshed = frame([...menu, status], tr('integration.choice.back') + '\r', {queries: recorded, excludes: [sendAction.slice(0, 26)]});
        const steps = [
            frame([leading('model.unselected')], '\x07t', {editorFocused: true}),
            frame([leading('ready.title')], tr('ready.more') + '\r'),
            frame([details], tr('ready.repo') + '\r'),
            frame([repo], tr('repository.menu.integrations') + '\r'),
            frame([list], 'local-git\r'),
            selectSend, firstReview,
            selectSend, review, back,
            selectSend, review, approve,
            outcomePage,
            refreshed,
            frame([list], tr('integration.choice.listBack') + '\r', {queries: recorded}),
            frame([repo], tr('repository.menu.close') + '\r', {queries: recorded}),
            frame([details], tr('ready.returnRequest') + '\r', {queries: recorded}),
            frame([editorNotice, draft], '\x07q', {queries: recorded, editorFocused: true}),
        ];
        const entry = process.env.GITJIG_TEST_CLI_ENTRY, guard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
        const language = locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8';
        const env = {
            PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', HOME: f.root, GITJIG_HOME: f.home, TMPDIR: f.root,
            TERM: 'xterm-256color', LANG: language, LC_ALL: language, NODE_OPTIONS: '', NODE_PATH: '',
            GITJIG_TEST_SEND_CHECKPOINT: checkpointFile, GITJIG_RESULT_OBSERVATION: observation,
            ...(entry ? {GITJIG_TEST_CLI_ENTRY: path.resolve(entry)} : {}),
        };
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...guard, '--import',
                checkpoint ? './tests/ui/integration-send-checkpoint.mjs' : './tests/ui/integration-read-native-only.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', entry ?? 'dist/cli/entry.js'],
            env, steps, columns, rows: 24, timeoutSeconds: 10, database, observation, output, gracefulShutdownSeconds: 3, noForceKill: true,
        }), {mode: 0o600});
        try {
            const result = JSON.parse((await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 14500, maxBuffer: 2**20})).stdout);
            assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
            const readFrame = async index => {
                const {frame} = JSON.parse(await fs.readFile(output + '.frame-' + index + '.json', 'utf8'));
                return frame.join('\n');
            };
            const leadingReview = compact(await readFrame(steps.indexOf(firstReview)));
            for (const cue of [branch, f.receiver, impact, previousGit, f.git])
                assert.ok(leadingReview.includes(compact(cue)), 'First unscrolled review should show ' + cue);
            for (const decision of [back, approve]) {
                const confirmation = compact(await readFrame(steps.indexOf(decision)));
                assert.ok(confirmation.includes(compact(confirmedGit + ' · ' + JSON.stringify(f.git))));
            }
            const outcomeIndex = steps.indexOf(outcomePage);
            const outcomeFrame = compact(await readFrame(outcomeIndex));
            if (checkpoint) {
                assert.ok(outcomeFrame.includes(compact(tr('integration.transport.success'))));
                assert.ok(outcomeFrame.includes(compact(tr('integration.observed.contains'))));
            }
            const editor = await readFrame(steps.length - 1);
            assert.ok(editor.split('\n').some(line => line.includes(editorNotice)), 'One editor notice shows the complete recorded result and branch');

            const bytes = await fs.readFile(output), terminal = bytes.toString('utf8');
            const {actionOutputOffsets: offsets} = JSON.parse(await fs.readFile(output + '.progress.json', 'utf8'));
            const nativeDispatch = bytes.subarray(offsets[steps.indexOf(approve)], offsets[outcomeIndex]).toString('utf8');
            assert.ok(!bytes.subarray(offsets[outcomeIndex]).toString('utf8').includes(tr('integration.activity.send')));
            if (checkpoint && columns >= 80) assert.ok(nativeDispatch.includes(tr('integration.activity.send')));
            assert.ok(!terminal.includes(gitInput.split(' · ')[0]), 'The reviewed original path needs no additional Git input');
            assert.equal(await f.head(), checkpoint ? f.integration : f.basis);
            const db = new DatabaseSync(database, {readOnly: true});
            try {
                assert.equal(db.prepare('SELECT draft FROM conversation_views WHERE conversation=?').get(f.conversation).draft, draft);
                assert.equal(db.prepare("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").get().n, Number(checkpoint));
                assert.equal(db.prepare("SELECT COUNT(*) n FROM runs WHERE reservation='reserved'").get().n, 0);
                if (checkpoint) {
                    const run = db.prepare('SELECT * FROM runs WHERE work=? ORDER BY rowid DESC LIMIT 1').get(f.op.workId);
                    assert.equal(JSON.parse(run.data).retainedIntegrationRead, undefined);
                    assert.equal(JSON.parse(run.data).cleanup, 'removed');
                }
            } finally { db.close(); }
            if (process.env.GITJIG_RETAIN_UI_FIXTURE !== '1') f.pass();
        } catch (error) {
            t.diagnostic((await fs.readFile(output, 'utf8').catch(() => '')).slice(-6500));
            throw error;
        }
    },
);
