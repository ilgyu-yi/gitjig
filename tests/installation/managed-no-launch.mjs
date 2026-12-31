import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createForwardNoLaunchFault} from '../helpers/forward-no-launch-fault.mjs';

// The PTY driver waits for the complete label and quoted path in the raw
// output. A wrapped line inserts terminal controls inside that exact marker.
export function sendReviewLayout(git) {
    const quoted = JSON.stringify(git);
    const recorded = 'Git recorded for this delivery · ' + quoted;
    const executable = 'Git executable · ' + quoted;
    const columns = Math.max(140, Buffer.byteLength(recorded) + 8);
    assert.ok(columns <= 500, 'Choose a shorter private fixture root for the exact Git send review');
    return {recorded, executable, columns};
}

// All work, procedure and send records come from the installed application.
// The sole fault changes the fixture-owned Git wrapper after real worker readiness.
export async function failAndRecoverInstalledSend({root, home, workId, operationId, targetId,
    read, terminal, cli, head, basis, git, budgets, requests, reviews}) {
    const operation = () => read(db => db.prepare('SELECT * FROM effect_operations WHERE id=?').get(operationId));
    const original = operation(), before = budgets();
    const selected = read(db => db.prepare('SELECT selected FROM interaction_view').get().selected);
    const tables = ['sources', 'requirements', 'change_state', 'change_versions', 'check_runs', 'role_launches', 'role_outputs', 'effect_delegations', 'conversation_inputs'];
    const snapshot = () => read(db => tables.map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()));
    const procedures = snapshot(), requestCount = requests.length, reviewCount = reviews.length;
    const clientRoot = JSON.parse(original.data).clientRoot;
    const fault = await createForwardNoLaunchFault(root, {gitBinary: git, clientRoot});
    const draft = '  Keep this original delivery recovery question 한국어  ';
    const inputCount = read(db => db.prepare('SELECT COUNT(*) AS n FROM conversation_inputs').get().n);
    const preserved = {assertDraft: draft, expectedSelected: selected, expectedInputs: inputCount};
    const menu = 'Original integration · #' + operationId;
    const open = enter => [
        {wait: 'Model: original', send: enter ? '\x15\x1b[200~' + draft + '\x1b[201~\x07' : '\x07'},
        {wait: 'Commands · Ctrl+G', ...preserved, send: 'r'},
        {wait: 'Open result actions', ...preserved, send: '\r'},
        {wait: 'Next step for this result', ...preserved, send: 'Choose a delivery receiver\r'},
        {wait: 'Branch delivery scope for this result', ...preserved, send: 'Review receivers for this original result\r'},
        {wait: 'Branch delivery receivers', ...preserved, send: targetId + '\r'},
        {wait: 'Receiver actions', ...preserved, send: 'Review existing branch delivery\r'},
    ];
    const stopped = [
        {sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [operationId], rows: [['REFUSED']]},
        {sql: "SELECT COUNT(*) FROM effect_receipts WHERE operation=? AND kind='no-launch'", params: [operationId], rows: [[1]]},
        {sql: "SELECT COUNT(*) FROM effect_receipts WHERE operation=? AND kind='send'", params: [operationId], rows: [[0]]},
        {sql: "SELECT json_type(data,'$.dispatchRun') FROM effect_operations WHERE id=?", params: [operationId], rows: [[null]]},
    ];
    const {recorded, executable, columns} = sendReviewLayout(git);
    await terminal('original-send-verified-no-launch', [
        ...open(true),
        {wait: menu, ...preserved, send: 'Review and send original prepared integration\r'},
        {wait: recorded, ...preserved, send: '\r'},
        {wait: executable, ...preserved, send: 'Send this original prepared integration\r'},
        {wait: 'The send command did not start.', ...preserved, queries: stopped, send: '\x1b'},
        {wait: menu, ...preserved, queries: stopped, send: 'Back without action\r'},
        {wait: 'Send did not start · refs/heads/main', ...preserved, queries: stopped, send: '\x07'},
        {wait: 'Commands · Ctrl+G', ...preserved, send: 'q'},
    ], 30, [], {preload: fault.parentPreload, columns});
    const failed = await cli(['effect', 'inspect', '--operation', operationId], 'inspect-original-no-launch');
    assert.equal(failed.phase, 'REFUSED'); assert.equal(failed.lastAttempt, 'no-launch');
    assert.equal(failed.transportOutcome, null);
    assert.equal(await head('receiver-after-verified-no-launch'), basis);
    assert.equal(operation().grant_id, original.grant_id);
    assert.deepEqual(snapshot(), procedures);
    assert.equal(requests.length, requestCount); assert.equal(reviews.length, reviewCount);
    const receipt = read(db => db.prepare("SELECT * FROM effect_receipts WHERE operation=? AND kind='no-launch'").get(operationId));
    const record = JSON.parse(receipt.data), injected = JSON.parse(await fs.readFile(fault.faultMarker, 'utf8'));
    assert.equal(record.intent.id, operationId); assert.equal(record.intent.work, workId);
    assert.equal(record.intent.grant_id, original.grant_id);
    assert.equal(record.result.noLaunch.commandId, injected.commandId);
    assert.equal(record.result.noLaunch.launcherPid, injected.supervisorPid);
    assert.equal(record.result.command.gitStarted, false); assert.equal(record.result.command.cleanup, 'confirmed');
    assert.ok(failed.blocked.includes(record.result.command.stderr.trim()), 'The retained outcome must expose the actual recovery diagnostic');
    const failedBudgets = budgets();
    for (const row of failedBudgets) {
        const prior = before.find(value => value.kind === row.kind);
        assert.equal(row.consumed, prior.consumed + Number(row.kind === 'execution'));
        assert.equal(row.reserved, 0);
    }
    // This external fixture repair is explicit and does not replace the inode.
    const inode = (await fs.stat(git)).ino;
    await fs.writeFile(git, fault.originalBinaryContents);
    assert.equal((await fs.stat(git)).ino, inode);
    const prepared = [
        ...stopped.filter(query => !query.sql.startsWith('SELECT phase')),
        {sql: 'SELECT phase FROM effect_operations WHERE id=?', params: [operationId], rows: [['RESERVED']]},
    ];
    await terminal('original-no-launch-explicit-reprepare', [
        ...open(false),
        {wait: menu, ...preserved, send: 'Review original integration preparation\r'},
        {wait: 'Continue to confirmation', ...preserved, send: '\r'},
        {wait: 'Confirm original integration preparation', ...preserved, send: 'Prepare this original integration\r'},
        {wait: 'Trusted Git executable for this preparation', ...preserved, send: git + '\r'},
        {wait: 'Original integration preparation retained', ...preserved, queries: prepared, send: '\x1b'},
        {wait: menu, ...preserved, queries: prepared, send: 'Back without action\r'},
        {wait: 'INPUT · Project P · Conversation idle', ...preserved, queries: prepared, send: '\x07'},
        {wait: 'Commands · Ctrl+G', ...preserved, send: 'q'},
    ], 30);
    assert.equal(operation().id, original.id); assert.equal(operation().grant_id, original.grant_id);
    assert.deepEqual(read(db => db.prepare('SELECT * FROM effect_receipts WHERE id=?').get(receipt.id)), receipt);
    assert.equal(await head('receiver-after-no-launch-reprepare'), basis);
    assert.equal((await cli(['effect', 'inspect', '--operation', operationId], 'inspect-original-reprepared')).lastAttempt, undefined);
    assert.deepEqual(snapshot(), procedures);
    assert.equal(requests.length, requestCount); assert.equal(reviews.length, reviewCount);
    for (const row of budgets()) {
        const prior = before.find(value => value.kind === row.kind);
        assert.equal(row.consumed, prior.consumed + (row.kind === 'execution' ? 2 : 0));
        assert.equal(row.reserved, 0);
    }
    return {operationId, workId, targetId, receiptId: receipt.id, runId: record.runId,
        commandId: injected.commandId, exactDraftRetained: true,
        scope: 'Installed payload and pinned Node with an explicit fixture preload; actual engine procedures and native no-launch, same-original owner reprepare, no automatic retry'};
}
