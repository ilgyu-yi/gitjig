import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { openController } from '../../dist/controller/index.js';
import { goalCommands } from '../../dist/ui/goal-commands.js';
import { inputCommands } from '../../dist/ui/input-commands.js';
import { uiText } from '../../dist/ui/i18n.js';
import { queuedWaitContinuation } from '../../dist/controller/consumed-wait.js';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { failedWaitWorld } from './original-failed-wait-fixture.mjs';
import { run as runContinuationCrashes } from './goal-continuation-crash-worker.mjs';
import { bundleTimeoutMs, goalHistoryCaseMs } from '../installation/bundle-timeouts.mjs';
import { prepareFixtureRelease } from '../installation/fixture-directory.mjs';
import { runCaseCommand } from '../../tools/feedback-process.mjs';

const coldCli = root => async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
  [process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js'), ...args, '--home', path.join(root, 'home')],
  { timeout: 5000, env: { PATH: process.env.PATH, HOME: root, TMPDIR: root } })).stdout);
runContinuationCrashes();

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
    c = await openController({ installationHome: home }, { managementOnly: true });
    const observed = c.inspectGoal(before.goalId);
    assert.equal(observed.state, 'INTERRUPTED'); assert.equal(observed.startedAttempts, 1);
    assert.deepEqual(await Promise.race([c.waitGoal(before.goalId), new Promise(resolve => setImmediate(resolve))]), observed,
      'A read-only controller cannot dispatch or join the dead process');
    assert.deepEqual(observed.attempts, before.attempts); assert.deepEqual(observed.events, before.events);
    assert.equal(c.store.one('SELECT state FROM goals WHERE id=?', before.goalId).state, before.state);
    assert.equal(calls, 0); await c.close(); c = undefined;
    c = await openController({ installationHome: home }); const after = c.inspectGoal(before.goalId);
    assert.equal(after.state, 'INTERRUPTED'); assert.equal(after.startedAttempts, 1); assert.equal(after.attempts[0].runId, before.attempts[0].runId); assert.equal(after.objective, before.objective);
    assert.equal(after.turnLimit, before.turnLimit); assert.deepEqual(after.criteria, before.criteria); assert.equal(calls, 0);
    const {goalId,conversationId,revision}=after, {runId,inputId}=before.attempts[0];
    const [held]=c.inspectConversationInputs(conversationId);
    assert.equal(held.state,'RECONCILIATION_REQUIRED');
    assert.equal(held.interruptedBoundary,'modelAttempt');
    assert.deepEqual(after.authorInputHold,{inputId,conversationId,runId,workId:held.workId});
    const retainedRows = () => ['goals','goal_attempts','goal_events','conversation_inputs','runs','budgets']
      .map(table => c.store.all('SELECT * FROM '+table+' ORDER BY rowid'));
    const stopped=retainedRows();
    for(const locale of ['en','ko']){
      const base={controller:c, locale:()=>locale, isCurrent:()=>true, notice(){}};
      let overview,details,request;
      const [inputs]=inputCommands({...base,choose:async(_,rows)=>request?undefined:rows[0],
        show:async(_,text)=>{request=text;},retry:()=>assert.fail('Unknown delivery is not replayable')});
      const [goal]=goalCommands({...base,resolve:async()=>assert.fail('The original request takes precedence over model selection'),
        inputs:target=>inputs.run('',target),
        choose:async(title,rows)=>{
          if(overview)return uiText(locale,'goal.close');
          overview={title,rows};return uiText(locale,'goal.details');
        },show:async(_,text)=>{details=text;}});
      await goal.run('inspect',conversationId);
      assert.ok(overview.title.includes(uiText(locale,'goal.authorInputHeld')));
      assert.ok(overview.rows.includes(uiText(locale,'goal.inspectInputs')));
      assert.ok(!overview.rows.includes(uiText(locale,'goal.resume')));
      assert.ok(details.includes(uiText(locale,'goal.authorInputDetails',after.authorInputHold)));
      await goal.run(locale==='en'?'resume':'start',conversationId);
      assert.ok(request.includes(uiText(locale,'input.recoveryAbrupt.modelAttempt')));
      for(const id of [inputId,runId,held.workId])assert.ok(request.includes(id));
    }
    assert.throws(()=>c.startGoal({goalId,expectedRevision:revision,model:{provider:'unused',modelId:'unused'}}),
      error=>error.code==='NATIVE_INPUT_RECOVERY_REQUIRED' && error.workId===held.workId && error.runId===runId);
    assert.deepEqual(retainedRows(),stopped);
    await c.close(); c=undefined;
    const cli=coldCli(root);
    await assert.rejects(cli('goal','resume','--goal',goalId,'--revision',String(revision),
      '--input',inputId,'--model-profile',path.join(root,'missing.json')),error=>{
      const fault=JSON.parse(error.stderr.trim().split('\n').at(-1));
      return error.code===2 && fault.error==='NATIVE_INPUT_RECOVERY_REQUIRED' && fault.message.includes(inputId) &&
        fault.workId===held.workId && fault.runId===runId && fault.recovery.includes('conversation inputs --conversation '+conversationId);
    });
    const reopened=await cli('goal','inspect','--goal',goalId);
    assert.deepEqual(reopened.authorInputHold,after.authorInputHold);
    assert.deepEqual(reopened.pendingConversationInputIds,[inputId]);
    c=await openController({installationHome:home});
    assert.deepEqual(retainedRows(),stopped);
    const healthy = c.createGoal({endpoint:'response', conversationId:c.createConversation().conversationId,
      objective:'Continue inspecting healthy Goals', criteria:['Healthy record remains visible']});
    await c.close(); c = await openController({ installationHome: home }, { managementOnly: true });
    assert.equal(c.inspectGoal(before.goalId).startedAttempts, 1); assert.equal(calls, 0);
    const attemptId = after.attempts[0].attemptId;
    c.store.run("UPDATE goal_attempts SET data='{' WHERE id=?", attemptId);
    const original = retainedRows();
    await c.close(); c = undefined;
    const listed = await coldCli(root)('goal','list');
    assert.equal(listed.find(goal => goal.goalId === healthy.goalId).state, 'READY');
    const unavailable = listed.find(goal => goal.goalId === before.goalId);
    assert.equal(unavailable.state, 'UNAVAILABLE');
    assert.ok(unavailable.reason.includes(attemptId));
    c = await openController({ installationHome: home });
    assert.throws(() => c.startGoal({goalId:before.goalId, expectedRevision:after.revision, model:{provider:'unused',modelId:'unused'}}),
      {code:'GOAL_RECORD_UNAVAILABLE', message:`Retained Goal ${before.goalId} attempt ${attemptId} is unreadable`});
    assert.deepEqual(retainedRows(), original);
    assert.equal(calls, 0);
    passed = true;
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await ended; await c?.close(); globalThis.fetch = oldFetch; if (passed) await fs.rm(root, { recursive: true, force: true }); else console.error('Preserved goal crash fixture: ' + root); }
});

test('a lost reviewer host keeps its unresolved input visible and never offers to replay it', { timeout: 20000 }, async t => {
  const root = await temporaryDirectory('reviewer-crash'), home = path.join(root, 'home'), profile = path.join(root, 'model.json');
  const authPath = path.join(root, 'auth.json'), config = path.join(root, 'config.json'), entered = path.join(root, 'entered.json');
  let c, passed = false;
  t.after(async () => {
    await c?.close();
    if (passed) await fs.rm(root, {recursive:true,force:true});
    else t.diagnostic('Retained interrupted reviewer fixture: ' + root);
  });
  const review = 'Verify both original charges';
  await fs.writeFile(authPath, JSON.stringify({openrouter:{type:'api_key',key:'DUMMY-CRASH'}}), {mode:0o600});
  await fs.writeFile(profile, JSON.stringify({provider:'openrouter',modelId:'openai/gpt-4.1-mini',native:{kind:'pi-stored',credentialType:'api_key',authPath}}), {mode:0o600});
  await fs.writeFile(config, JSON.stringify({home,profile,entered,review}));
  await assert.rejects(promisify(execFile)(process.execPath, [path.resolve('tests/controller/goal-crash-child.mjs'),config],
    {timeout:10000}), {code:73});
  const before = JSON.parse(await fs.readFile(entered, 'utf8')), original = before.attempts.at(-1);
  assert.equal(original.kind, 'reviewer');
  assert.equal(original.data.report.findings[0].description, review);
  const cli = coldCli(root);
  const cold = await cli('goal', 'inspect', '--goal', before.goalId);
  assert.equal(cold.state, 'INTERRUPTED');
  assert.deepEqual(cold.attempts, before.attempts);
  c = await openController({installationHome:home});
  const view = c.inspectGoal(before.goalId), id = view.conversationId;
  assert.equal(view.startedAttempts, 2);
  assert.equal(view.turnLimit, 2);
  const retained = () => ['goals','goal_attempts','goal_events','goal_reviews','conversation_inputs','runs','budgets']
    .map(table => c.store.all('SELECT * FROM '+table+' ORDER BY rowid'));
  const snapshot = retained();
  const input = c.inspectConversationInputs(original.conversationId).find(i => i.inputId === original.inputId);
  assert.equal(input.state, 'RECONCILIATION_REQUIRED');
  assert.equal(input.retryEligible, false);
  assert.equal(input.withdrawEligible, false);
  for (const locale of ['en','ko']) {
    const label = key => uiText(locale,'goal.'+key);
    let overview, details;
    const [command] = goalCommands({controller:c,locale:()=>locale,isCurrent:()=>true,notice(){},
      input:async()=>assert.fail('No input requested'),resolve:async()=>assert.fail('No model lookup'),
      choose:async(title, rows)=>{
        if (overview) return label('close');
        overview = {title,rows};
        return label('details');
      }, show:async(_title, text)=>{details=text;}});
    await command.run('inspect',id);
    assert.ok(!overview.rows.includes(label('pause')));
    assert.ok(!overview.rows.includes(label('resume')));
    assert.ok(overview.title.includes(label('reviewInputHeld')));
    assert.ok(overview.title.includes(uiText(locale,'goal.turns',{used:2,limit:2})));
    assert.ok(!overview.title.includes(label('exhaustedExtend')));
    for (const value of [review,original.conversationId,original.runId,original.inputId,input.workId]) assert.ok(details.includes(value),value);
    assert.ok(details.includes(uiText(locale,'goal.recordedNext',{value:view.nextAction})));
    assert.ok(!details.includes(label('pauseFirst')));
    await command.run('resume',id);
  }
  assert.deepEqual(view.reviewInputHold, {inputId:original.inputId,conversationId:original.conversationId,runId:original.runId,workId:input.workId});
  assert.throws(()=>c.startGoal({goalId:view.goalId,expectedRevision:view.revision,model:{provider:'unused',modelId:'unused'}}),
    error => error.code==='NATIVE_INPUT_RECOVERY_REQUIRED' && error.runId===original.runId && error.workId===input.workId &&
      error.message.includes(original.conversationId) && error.recovery.includes('goal inspect'));
  assert.deepEqual(retained(),snapshot);
  await c.close(); c = undefined;
  await assert.rejects(cli('goal','resume','--goal',view.goalId,'--revision',String(view.revision)), error => {
    const fault = JSON.parse(error.stderr.trim().split('\n').at(-1));
    return error.code === 2 && fault.error === 'NATIVE_INPUT_RECOVERY_REQUIRED' && fault.runId === original.runId &&
      fault.workId === input.workId && fault.message.includes(original.conversationId) && fault.recovery.includes(view.goalId);
  });
  const reopened = await cli('goal','inspect','--goal',view.goalId);
  assert.deepEqual(reopened.reviewInputHold,view.reviewInputHold);
  assert.equal(reopened.startedAttempts,2);
  assert.deepEqual(reopened.attempts,before.attempts);
  passed = true;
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

const receiptFile = process.env.GITJIG_CLI_FINAL_BUILD_RECEIPT;
const historyTimeout = receiptFile ? goalHistoryCaseMs.installed : goalHistoryCaseMs.source;
test('cold CLI and terminal retain a queued Goal WAIT across cancellation and history restoration', { timeout: historyTimeout }, async t => {
  const root = await temporaryDirectory('goal-queued-author'), home = path.join(root, 'home');
  const releaseOnPass = await prepareFixtureRelease(t, root);
  t.diagnostic('Queued Goal WAIT fixture: ' + root);
  const env = { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root, LANG: 'C.UTF-8', TERM: 'xterm-256color',
    ...(!receiptFile ? { GITJIG_HOME: home } : {}) };
  const run = (file, args, timeoutMs = bundleTimeoutMs.action) => runCaseCommand(t, file, args, {
    cwd: root, env, timeoutMs, streamLimit: 2 ** 20,
  });
  const fixture = await failedWaitWorld(t, { goal: true, fixtureRoot: root });
  const completed = fixture.c.ordinary.h.completed, beforeFresh = completed.beforeFresh;
  completed.beforeFresh = async () => { throw Error('Stop before the queued dependency result can dispatch'); };
  try { await fixture.settle(); }
  finally { completed.beforeFresh = beforeFresh; }
  const goal = fixture.c.inspectGoal(fixture.goal.goalId);
  const state = fixture.c.store.one('SELECT data FROM conversation_state WHERE conversation=?', fixture.parent);
  const inputId = JSON.parse(state.data).explicitContinuation.inputId;
  assert.ok(queuedWaitContinuation(fixture.c.store, fixture.parent, inputId));
  const database = path.join(home, 'state/controller.sqlite');
  const attempt = fixture.c.store.one('SELECT * FROM goal_attempts WHERE id=?', goal.attempts[0].attemptId);
  await fixture.c.close();
  const sql = (query, args = [], write = false) => {
    const db = new DatabaseSync(database, { readOnly: !write });
    try { return write ? db.prepare(query).run(...args) : db.prepare(query).all(...args); }
    finally { db.close(); }
  };
  const retained = () => [
    sql('SELECT * FROM conversation_inputs WHERE id=?', [inputId]),
    ...['runs', 'budgets', 'capacity_leases', 'conversation_dependencies'].map(table =>
      sql(`SELECT * FROM ${table} ORDER BY rowid`))
  ];
  const before = retained();
  let entry = [process.execPath, path.resolve('dist/cli/entry.js')];
  if (receiptFile) {
    const { destination, payloadId } = JSON.parse(await fs.readFile(receiptFile, 'utf8'));
    const activated = JSON.parse((await run(path.join(destination, 'install'),
      ['activate', '--home', home, '--bundle', destination], bundleTimeoutMs.activation)).stdout);
    assert.equal(activated.payloadId, payloadId);
    entry = [path.join(home, 'gitjig')];
    assert.equal(JSON.parse((await run(entry[0], ['health'])).stdout).payloadId, payloadId);
    assert.deepEqual(retained(), before);
  }
  sql('UPDATE goal_attempts SET data=? WHERE id=?', ['{', attempt.id], true);
  const cli = async (...args) => JSON.parse((await run(entry[0], [...entry.slice(1), ...args])).stdout);
  const submit = text => text + '\x1b[27u\r';
  const terminal = async (label, steps) => {
    const file = path.join(root, label + '.json'), output = file + '.terminal';
    await fs.writeFile(file, JSON.stringify({
      command: [...entry, 'conversation', 'ui', '--conversation', fixture.parent],
      env, steps, database, output, timeoutSeconds: bundleTimeoutMs.session / 1000
    }));
    const { stdout } = await run('/usr/bin/python3', [path.resolve('tests/cli/managed-ui-pty.py'), file], bundleTimeoutMs.driver);
    const result = JSON.parse(stdout);
    assert.deepEqual([result.exitCode, result.stages, result.terminalRestored], [0, steps.length, true]);
    return fs.readFile(output, 'utf8');
  };
  const unreadable = "Part of this goal's history is unreadable.";
  const held = await terminal('history-held', [
    { wait: 'INPUT', send: submit('/goal') },
    { wait: 'End goal coordination permanently', send: '\r' },
    { wait: 'Command cancelled · draft kept', send: submit('\x15/quit') }
  ]);
  assert.ok(held.includes(unreadable));
  const [{ revision }] = sql('SELECT revision FROM goals WHERE id=?', [goal.goalId]);
  const stopped = await cli('goal', 'cancel', '--goal', goal.goalId, '--revision', String(revision),
    '--reason', 'Stop while retaining the original queued input');
  assert.equal(stopped.state, 'CANCELLED');
  assert.equal(stopped.startedAttempts, goal.startedAttempts);
  assert.match(stopped.historyUnavailable.reason, new RegExp(attempt.id));
  assert.deepEqual(retained(), before);
  assert.equal((await cli('goal', 'list')).find(item => item.goalId === goal.goalId).state, 'UNAVAILABLE');
  sql('UPDATE goal_attempts SET data=? WHERE id=?', [attempt.data, attempt.id], true);
  const restored = await cli('goal', 'inspect', '--goal', goal.goalId);
  assert.equal(restored.state, 'CANCELLED');
  assert.equal(restored.attempts[0].attemptId, attempt.id);
  const requests = await cli('conversation', 'inputs', '--conversation', fixture.parent);
  assert.ok(requests.find(input => input.inputId === inputId).explanation.includes('gitjig goal inspect --goal ' + goal.goalId));
  const visible = await terminal('history-restored', [
    { wait: 'INPUT', send: submit('/goal') },
    { wait: 'Goal · Cancelled', send: '\x1b' },
    { wait: 'Command cancelled · draft kept', send: submit('\x15/inputs') },
    { wait: 'Retained requests · separate', send: '\r' },
    { wait: 'The original goal has ended.', send: '\x1b' },
    { wait: 'Retained requests · separate', send: '\x1b' },
    { wait: 'Command cancelled · draft kept', send: submit('\x15/quit') }
  ]);
  assert.doesNotMatch(visible, /history is unreadable/);
  assert.doesNotMatch(visible, /Retry original request|Withdraw original request/);
  assert.deepEqual(retained(), before);
  // Activated homes admit only their own launcher. Exercise both localized
  // controller views directly on the source home.
  if (!receiptFile) {
    const reopened = await openController({installationHome: home});
    try {
      const held = reopened.inspectConversationInputs(fixture.parent).find(input => input.inputId === inputId);
      assert.equal(held.retryEligible, false);
      assert.equal(held.withdrawEligible, false);
      assert.equal(held.closedWaitGoalId, goal.goalId);
      for (const locale of ['en', 'ko']) {
        let viewed;
        const [inputs] = inputCommands({controller: reopened, locale: () => locale, isCurrent: () => true,
          choose: async (_, rows) => viewed ? undefined : rows[0],
          show: async (_, text) => { viewed = text; },
          retry: () => assert.fail('Closed goal delivery offered as an ordinary request')});
        await inputs.run('', fixture.parent);
        assert.ok(viewed.includes(uiText(locale, 'input.closedGoalResult', {goal: JSON.stringify(goal.goalId)})), viewed);
      }
    } finally { await reopened.close(); }
  }
  assert.deepEqual(retained(), before);
  assert.deepEqual(fixture.continuations, []);
  fixture.pass();
  releaseOnPass();
});
