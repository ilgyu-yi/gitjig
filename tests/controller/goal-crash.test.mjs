import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { openController } from '../../dist/controller/index.js';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
const coldCli = root => async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
  [process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js'), ...args, '--home', path.join(root, 'home')],
  { timeout: 5000, env: { PATH: process.env.PATH, HOME: root, TMPDIR: root } })).stdout);
test('real process death retains admitted goal attempt and never dispatches on reopen', { timeout: 10000 }, async () => {
  const root = await temporaryDirectory('goal-crash'), home = path.join(root, 'home'), profile = path.join(root, 'model.json'), authPath = path.join(root, 'auth.json'), entered = path.join(root, 'entered.json'), config = path.join(root, 'config.json');
  await fs.writeFile(authPath, JSON.stringify({ openrouter: { type: 'api_key', key: 'DUMMY-CRASH' } }), { mode: 0o600 });
  await fs.writeFile(profile, JSON.stringify({ provider: 'openrouter', modelId: 'openai/gpt-4.1-mini', native: { kind: 'pi-stored', credentialType: 'api_key', authPath } }), { mode: 0o600 });
  await fs.writeFile(config, JSON.stringify({ home, profile, entered }));
  const child = spawn(process.execPath, [path.resolve('tests/controller/goal-crash-child.mjs'), config], { stdio: ['ignore', 'pipe', 'pipe'] }); let stderr = '', c, passed = false;
  child.stderr.on('data', bytes => { stderr += bytes; }); const ended = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })); });
  const oldFetch = globalThis.fetch; let calls = 0; globalThis.fetch = async () => { calls++; throw Error('Reopen must not dispatch'); };
  try {
    let before; for (let i = 0; i < 500; i++) { try { before = JSON.parse(await fs.readFile(entered, 'utf8')); break; } catch {} await new Promise(resolve => setTimeout(resolve, 5)); }
    assert.ok(before, stderr); assert.equal(before.startedAttempts, 1); assert.equal(before.attempts[0].state, 'RUNNING');
    child.kill('SIGKILL'); assert.equal((await ended).signal, 'SIGKILL');
    c = await openController({ installationHome: home }); const after = c.inspectGoal(before.goalId);
    assert.equal(after.state, 'INTERRUPTED'); assert.equal(after.startedAttempts, 1); assert.equal(after.attempts[0].runId, before.attempts[0].runId); assert.equal(after.objective, before.objective);
    assert.equal(after.turnLimit, before.turnLimit); assert.deepEqual(after.criteria, before.criteria); assert.equal(calls, 0); await c.close(); c = undefined;
    c = await openController({ installationHome: home, managementOnly: true }); assert.equal(c.inspectGoal(before.goalId).startedAttempts, 1); assert.equal(calls, 0);
    const healthy = c.createGoal({endpoint:'response', conversationId:c.createConversation().conversationId,
      objective:'Continue inspecting healthy Goals', criteria:['Healthy record remains visible']});
    const attemptId = after.attempts[0].attemptId;
    c.store.run("UPDATE goal_attempts SET data='{' WHERE id=?", attemptId);
    const retainedRows = () => ['goals','goal_attempts','goal_events','conversation_inputs','runs','budgets']
      .map(table => c.store.all('SELECT * FROM '+table+' ORDER BY rowid'));
    const original = retainedRows();
    await c.close(); c = undefined;
    const listed = await coldCli(root)('goal','list');
    assert.equal(listed.find(goal => goal.goalId === healthy.goalId).state, 'READY');
    const unavailable = listed.find(goal => goal.goalId === before.goalId);
    assert.equal(unavailable.state, 'UNAVAILABLE');
    assert.ok(unavailable.reason.includes(attemptId));
    c = await openController({ installationHome: home, managementOnly: true });
    assert.throws(() => c.startGoal({goalId:before.goalId, expectedRevision:after.revision, model:{provider:'unused',modelId:'unused'}}),
      {code:'GOAL_RECORD_UNAVAILABLE', message:`Retained Goal ${before.goalId} attempt ${attemptId} is unreadable`});
    assert.deepEqual(retainedRows(), original);
    assert.equal(calls, 0);
    passed = true;
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await ended; await c?.close(); globalThis.fetch = oldFetch; if (passed) await fs.rm(root, { recursive: true, force: true }); else console.error('Preserved goal crash fixture: ' + root); }
});

test('cold CLI reads isolate a damaged Goal and valid recovery records one atomic interruption', { timeout: 15000 }, async t => {
  const root = await temporaryDirectory('isolated-goal-recovery'), home = path.join(root, 'home'), project = path.join(root, 'project');
  let db, passed = false;
  t.after(async () => { db?.close(); if (passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained Goal isolation fixture: ' + root); });
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, 'README.md'), 'Independent project fixture\n');
  const c = await openController({ installationHome: home });
  let healthy, damaged, damagedEvent;
  try {
    await c.registerProject({ id: 'P', sourceRoot: project });
    const create = objective => c.createGoal({ endpoint: 'response', conversationId: c.createConversation().conversationId,
      objective, criteria: ['Retain the original recorded result'], turnLimit: 3 });
    healthy = create('Healthy Goal');
    damaged = create('Damaged Goal');
    damagedEvent = create('Goal with a damaged event');
  } finally { await c.close(); }
  const cli = coldCli(root);
  const prepared = await cli('change', 'prepare', '--project', 'P', '--message', 'Retain an independent change');
  db = new DatabaseSync(path.join(home, 'state', 'controller.sqlite'));
  db.prepare("UPDATE goals SET state='ACTIVE' WHERE id IN (?,?)").run(healthy.goalId, damaged.goalId);
  db.prepare("UPDATE goals SET data='{' WHERE id=?").run(damaged.goalId);
  const row = id => db.prepare('SELECT * FROM goals WHERE id=?').get(id);
  const events = id => db.prepare('SELECT * FROM goal_events WHERE goal=? ORDER BY rowid').all(id);
  const eventId = events(damagedEvent.goalId)[0].id;
  db.prepare("UPDATE goal_events SET data='{' WHERE id=?").run(eventId);
  const originalHealthy = row(healthy.goalId), originalDamaged = row(damaged.goalId), originalEvents = events(healthy.goalId);
  const originalDamagedEvent = row(damagedEvent.goalId), originalDamagedEvents = events(damagedEvent.goalId);
  assert.equal((await cli('project', 'list'))[0].id, 'P');
  assert.equal((await cli('change', 'inspect', '--work', prepared.workId)).workId, prepared.workId);
  const listed = await cli('goal', 'list');
  assert.equal(listed.find(goal => goal.goalId === healthy.goalId).state, 'INTERRUPTED');
  assert.equal(listed.find(goal => goal.goalId === damaged.goalId).state, 'UNAVAILABLE');
  assert.equal(listed.find(goal => goal.goalId === damagedEvent.goalId).state, 'UNAVAILABLE');
  assert.equal((await cli('goal', 'inspect', '--goal', healthy.goalId)).state, 'INTERRUPTED');
  await assert.rejects(cli('goal', 'inspect', '--goal', damaged.goalId), error =>
    /GOAL_RECORD_UNAVAILABLE/.test(error.stderr) && error.stderr.includes(damaged.goalId));
  await assert.rejects(cli('goal', 'inspect', '--goal', damagedEvent.goalId), error =>
    /GOAL_RECORD_UNAVAILABLE/.test(error.stderr) && error.stderr.includes(damagedEvent.goalId) && error.stderr.includes(eventId));
  await assert.rejects(cli('goal', 'extend', '--goal', damagedEvent.goalId, '--revision', String(damagedEvent.revision), '--units', '1', '--reason', 'Record must be restored first'),
    error => /GOAL_RECORD_UNAVAILABLE/.test(error.stderr) && error.stderr.includes(eventId));
  assert.deepEqual(row(healthy.goalId), originalHealthy);
  assert.deepEqual(row(damaged.goalId), originalDamaged);
  assert.deepEqual(events(healthy.goalId), originalEvents);
  assert.deepEqual(row(damagedEvent.goalId), originalDamagedEvent);
  assert.deepEqual(events(damagedEvent.goalId), originalDamagedEvents);
  const stopped = await cli('goal', 'cancel', '--goal', damagedEvent.goalId, '--revision', String(damagedEvent.revision), '--reason', 'Stop affected coordination');
  assert.equal(stopped.state, 'CANCELLED');
  assert.equal(stopped.revision, damagedEvent.revision + 1);
  assert.ok(stopped.historyUnavailable.reason.includes(eventId));
  assert.match(stopped.historyUnavailable.nextAction, /restore the affected history record/);
  assert.deepEqual(events(damagedEvent.goalId).find(event => event.id === eventId), originalDamagedEvents[0]);

  db.exec("CREATE TRIGGER refuse_recovery_event BEFORE INSERT ON goal_events WHEN NEW.kind='state' BEGIN SELECT RAISE(ABORT,'controlled interruption event write failure'); END");
  await assert.rejects(openController({ installationHome: home }), /controlled interruption event write failure/);
  assert.deepEqual(row(healthy.goalId), originalHealthy);
  assert.deepEqual(events(healthy.goalId), originalEvents);
  db.exec('DROP TRIGGER refuse_recovery_event');
  const recovered = await openController({ installationHome: home });
  try { assert.equal(recovered.inspectGoal(healthy.goalId).state, 'INTERRUPTED'); }
  finally { await recovered.close(); }
  assert.equal(events(healthy.goalId).length, originalEvents.length + 1);
  assert.deepEqual(row(damaged.goalId), originalDamaged);
  passed = true;
});
