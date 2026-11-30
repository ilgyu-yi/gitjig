import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {ApplicationModels} from '../../dist/app/models.js';
import {createForwardNoLaunchFault} from '../helpers/forward-no-launch-fault.mjs';
import {candidateWorld, capturedSubject} from './integration-prepare-fixture.mjs';
import {execute} from './integration-read-fixture.mjs';
import {translator} from '../../dist/ui/i18n.js';

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const branch = 'refs/heads/main', draft = 'Unrelated draft · 원래 초안';

async function preparedWorld(t, locale, columns, mode) {
    // Preparation and dispatch use the real local Git path. The candidate's procedure evidence is the existing controlled checkpoint.
    const f = await candidateWorld(t), {operationId, workId, targetId} = f.op;
    new ApplicationModels(f.c).install({resumeAuthorized: false});
    capturedSubject(f);
    const binary = path.join(f.root, 'reviewed-git'), pushes = path.join(f.root, 'push-count');
    await fs.writeFile(binary, '#!/bin/sh\nfor arg do\n if [ "$arg" = push ]; then printf "push\\n" >> ' + quote(pushes) +
        '\n fi\ndone\nexec ' + quote(f.git) + ' "$@"\n', {mode: 0o700});
    const previous = f.c.inspectIntegrationPreparation(operationId);
    const prepared = await f.c.prepareRetainedIntegration({
        ...f.c.retainedWorkModelOperation(workId), operationId, targetId,
        expectedContext: previous.contextFingerprint, gitProfile: {gitBinary: binary},
    });
    assert.equal(prepared.phase, 'RESERVED', JSON.stringify(prepared));
    const initial = f.c.store.one('SELECT * FROM effect_operations WHERE id=?', operationId);
    const clientRoot = JSON.parse(initial.data).clientRoot;
    const fault = await createForwardNoLaunchFault(f.root, {gitBinary: binary, clientRoot, mode});
    const execution = f.c.inspectIntegrationDispatch(operationId).context.execution;
    const unchanged = ['effect_operations', 'effect_delegations', 'works', 'sources', 'runs', 'budgets', 'effect_receipts', 'conversation_inputs'].map(table => {
        const sql = 'SELECT * FROM ' + table + ' ORDER BY rowid';
        return {sql, rows: f.c.store.all(sql).map(Object.values)};
    });
    const scope = Object.fromEntries(['effect_delegations', 'sources', 'conversation_inputs'].map(table =>
        [table, f.c.store.all('SELECT * FROM ' + table + ' ORDER BY rowid').map(Object.values)]));
    f.c.setConversationView({selectedId: f.conversation});
    f.c.setConversationLanguage({conversationId: f.conversation, expectedGeneration: 0, expectedRevision: 0, replyLanguage: locale});
    f.c.setDraft({conversationId: f.conversation, expectedRevision: 0, text: draft});
    await f.c.close();

    const database = path.join(f.home, 'state/controller.sqlite'), checkpoint = path.join(f.root, 'procedure-checkpoint.json');
    await fs.writeFile(checkpoint, JSON.stringify({workId, evidence: f.evidence}), {mode: 0o600});
    const entry = path.resolve(process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js');
    const guard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
    const lang = locale === 'ko' ? 'ko_KR.UTF-8' : 'C.UTF-8';
    async function terminal(label, steps) {
        const file = path.join(f.root, label + '.json'), output = file + '.terminal', observation = file + '.frame';
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, '--import', fault.parentPreload, ...guard, '--import', './tests/ui/integration-prepare-checkpoint.mjs',
                '--import', './tests/ui/inspection-pty-observer.mjs', entry],
            env: {HOME: f.root, GITJIG_HOME: f.home, TMPDIR: f.root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
                TERM: 'xterm-256color', LANG: lang, LC_ALL: lang, NODE_OPTIONS: '', NODE_PATH: '',
                GITJIG_TEST_PREPARATION_CHECKPOINT: checkpoint, GITJIG_RESULT_OBSERVATION: observation,
                ...(process.env.GITJIG_TEST_CLI_ENTRY ? {GITJIG_TEST_CLI_ENTRY: entry} : {})},
            columns, rows: 24, steps, database, output, observation, timeoutSeconds: 18, gracefulShutdownSeconds: 3, noForceKill: true,
        }), {mode: 0o600});
        const result = JSON.parse((await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 23000, maxBuffer: 2**20})).stdout);
        assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
    }
    const read = inspect => {
        const db = new DatabaseSync(database, {readOnly: true});
        try { return inspect(db); }
        finally { db.close(); }
    };
    const head = async () => (await execute(f.git, ['--git-dir='+f.receiver, 'rev-parse', branch], {env: f.env})).stdout.trim();
    return {...f, operationId, workId, targetId, initial, binary, pushes, fault, execution, unchanged, scope, terminal, read, head};
}

for (const [mode, locale, columns] of [
    ['no-launch', 'en', 40], ['no-launch', 'ko', 80],
    ['missing-terminal', 'en', 80], ['conflicting-terminal', 'ko', 40],
]) test(`real late Git refusal can recover only with complete original evidence · ${mode} · ${locale} · ${columns}`,
    {timeout: 42000}, async t => {
        const f = await preparedWorld(t, locale, columns, mode), known = mode === 'no-launch', tr = translator(locale);
        const leading = id => tr(id).split(' · ')[0];
        const view = tr('integration.menu', {id: f.operationId.slice(0, 6)}), repo = tr('repository.menu.title').slice(0, 28);
        const list = leading('integration.list') + ' ·', prepare = tr('integration.choice.prepareReview');
        const send = tr('integration.choice.sendReview'), read = tr('integration.choice.readReview');
        const sendReview = tr('integration.sendReviewTitle').slice(0, 21), sendConfirm = tr('integration.sendConfirmTitle').slice(0, 22);
        const sendOutcome = tr('integration.sendOutcomeTitle').slice(0, 20);
        const shortNoLaunch = tr('integration.notice.noLaunch'), prepareLine = prepare.slice(0, 20);
        const sendLine = send.slice(0, 20), readLine = read.slice(0, 20);
        const ledger = (phase, noLaunches, sends, spend) => [
            {sql: 'SELECT id,work,target,grant_id,phase FROM effect_operations', rows: [[f.operationId, f.workId, f.targetId, f.initial.grant_id, phase]]},
            {sql: "SELECT COUNT(*) FROM effect_receipts WHERE operation=? AND kind='no-launch'", params: [f.operationId], rows: [[noLaunches]]},
            ...(sends === undefined ? [] : [{sql: "SELECT COUNT(*) FROM effect_receipts WHERE operation=? AND kind='send'", params: [f.operationId], rows: [[sends]]}]),
            ...(spend === undefined ? [] : [{sql: "SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",
                params: [f.workId], rows: [[f.execution.consumed + spend, 0]]}]),
        ];
        const failure = [...ledger(known ? 'REFUSED' : 'UNKNOWN', Number(known), known ? 0 : undefined, known ? 1 : undefined),
            {sql: "SELECT json_type(data,'$.dispatchRun') IS NULL FROM effect_operations WHERE id=?", params: [f.operationId], rows: [[Number(known)]]}];
        const stage = (contains, send, {queries = f.unchanged, editorFocused = false, excludes = []} = {}) => ({
            wait: '', frame: {selected: f.conversation, draft, editorFocused, contains, excludes}, queries, send,
        });
        const open = queries => [
            stage([leading('model.unselected')], '\x07/', {queries, editorFocused: true}),
            stage([leading('command.discovery.title')], '/repo\r', {queries}),
            stage([repo], tr('repository.menu.integrations') + '\r', {queries}),
            stage([list], 'local-git\r', {queries}),
        ];
        const reviewSend = (queries, key = '\r') => stage([sendReview, tr('integration.sendReviewProceed')], key, {queries});
        const confirmSend = (queries, key = '\r') => stage([sendConfirm, branch, '→ ' + tr('integration.choice.sendBack')], key, {queries});
        const leave = (queries, notice) => [
            stage([list], tr('integration.choice.listBack') + '\r', {queries}),
            stage([repo], tr('repository.menu.close') + '\r', {queries}),
            stage([draft, notice], '\x07q', {queries, editorFocused: true}),
        ];
        const failureMessage = known ? tr('integration.noLaunch').slice(0, 21) : leading('integration.phase.unknown');
        const failureNotice = known ? shortNoLaunch : tr('integration.notice.uncertain');
        await f.terminal('first-send', [
            ...open(f.unchanged),
            stage([view, branch], send + '\r'), reviewSend(f.unchanged, '\x1b'),
            stage([view, branch], send + '\r'), reviewSend(f.unchanged), confirmSend(f.unchanged),
            stage([view, branch], send + '\r'), reviewSend(f.unchanged), confirmSend(f.unchanged, tr('integration.choice.send') + '\r'),
            stage([sendOutcome, failureMessage], '\x1b', {queries: failure, excludes: known ? [] : [shortNoLaunch]}),
            stage([view, branch, known ? prepareLine : readLine, failureNotice], tr('integration.choice.back') + '\r',
                {queries: failure, excludes: known ? [sendLine] : [prepareLine, sendLine, shortNoLaunch]}),
            ...leave(failure, failureNotice),
        ]);
        const marker = JSON.parse(await fs.readFile(f.fault.faultMarker, 'utf8'));
        const native = JSON.parse(await fs.readFile(path.join(marker.directory, 'result.json'), 'utf8'));
        assert.equal(marker.mode, mode);
        assert.equal(native.identity.pid, marker.supervisorPid);
        assert.deepEqual([native.gitStarted, native.gitPid, native.cleanup], [false, null, 'confirmed']);
        assert.equal(await f.head(), f.basis);
        await assert.rejects(fs.access(f.pushes), {code: 'ENOENT'});
        await assert.rejects(fs.access(path.join(marker.directory, 'git-start.json')), {code: 'ENOENT'});

        let originalReceipt;
        if (known) {
            const frame = JSON.parse(await fs.readFile(path.join(f.root, 'first-send.json.terminal.frame-12.json'), 'utf8'));
            const compact = value => value.replace(/\s/gu, '');
            const visible = compact(frame.frame.join('\n'));
            assert.ok(visible.includes(compact(native.stderr)), 'The first outcome viewport must explain the actual recorded failure');
            assert.ok(visible.includes(compact(tr('integration.transport.noLaunch'))));
            assert.ok(!visible.includes(compact(tr('integration.transport.none'))));
            originalReceipt = f.read(db => db.prepare("SELECT id,data FROM effect_receipts WHERE operation=? AND kind='no-launch'").get(f.operationId));
            const retained = JSON.parse(originalReceipt.data);
            assert.equal(retained.intent.id, f.operationId);
            assert.equal(retained.intent.phase, 'INVOKING');
            assert.equal(retained.result.noLaunch.commandId, marker.commandId);
            assert.equal(retained.result.noLaunch.launcherPid, marker.supervisorPid);
            const run = f.read(db => db.prepare('SELECT work,phase,reservation FROM runs WHERE id=?').get(retained.runId));
            assert.deepEqual(Object.values(run), [f.workId, 'SETTLED', 'consumed']);
            await fs.writeFile(f.binary, f.fault.originalBinaryContents);
            assert.equal(String((await fs.lstat(f.binary)).ino), marker.inode);

            const ready = ledger('RESERVED', 1, 0, 2), sent = ledger('CONFIRMED', 1, 1, 3);
            const prepReview = (key = '\r') => stage(['Review original integration', tr('review.confirm')], key, {queries: failure});
            const prepConfirm = key => stage(['Confirm original integration', '→ ' + tr('integration.choice.prepareBack')], key, {queries: failure});
            await f.terminal('reprepare-and-send', [
                ...open(failure),
                stage([view, branch, prepareLine], prepare + '\r', {queries: failure}),
                prepReview(), prepConfirm('\r'),
                stage([view, branch, prepareLine], prepare + '\r', {queries: failure}),
                prepReview(), prepConfirm(tr('integration.choice.prepare') + '\r'),
                stage([tr('integration.git.preparation').slice(0, 16)], f.binary + '\r', {queries: failure}),
                stage(['Original integration preparation', leading('integration.phase.reserved')], '\x1b', {queries: ready}),
                stage([view, branch, sendLine], send + '\r', {queries: ready}),
                reviewSend(ready), confirmSend(ready, tr('integration.choice.send') + '\r'),
                stage([sendOutcome, tr('integration.phase.confirmed')], '\x1b', {queries: sent}),
                stage([view, branch, tr('integration.phase.confirmed')], tr('integration.choice.back') + '\r', {queries: sent, excludes: [sendLine]}),
                ...leave(sent, tr('integration.notice.confirmed')),
            ]);
            const finalHead = await f.head();
            const recording = f.read(db => JSON.parse(db.prepare('SELECT data FROM effect_operations WHERE id=?').get(f.operationId).data));
            assert.equal(finalHead, recording.integrationCommit);
            assert.notEqual(finalHead, f.basis);
            assert.equal((await execute(f.git, ['--git-dir='+f.receiver, 'show', branch+':file.txt'], {env: f.env})).stdout, 'Actual candidate delta\n');
            assert.equal(await fs.readFile(f.pushes, 'utf8'), 'push\n');
            assert.deepEqual(f.read(db => db.prepare('SELECT id,data FROM effect_receipts WHERE id=?').get(originalReceipt.id)), originalReceipt);
        }
        f.read(db => {
            assert.equal(db.prepare('SELECT draft FROM conversation_views WHERE conversation=?').get(f.conversation).draft, draft);
            for (const [table, expected] of Object.entries(f.scope))
                assert.deepEqual(db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all().map(Object.values), expected);
            assert.equal(db.prepare('SELECT COUNT(*) AS n FROM effect_operations').get().n, 1);
        });
        if (process.env.GITJIG_RETAIN_UI_FIXTURE !== '1') f.pass();
    });
