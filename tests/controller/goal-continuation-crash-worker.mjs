import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openController } from '../../dist/controller/index.js';
import { goalCommands } from '../../dist/ui/goal-commands.js';
import { uiText } from '../../dist/ui/i18n.js';
import { isolatedCases } from '../helpers/isolated-cases.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { scripted } from './effect-fixture.mjs';
import { failedWaitWorld } from './original-failed-wait-fixture.mjs';

// Pi retains a single artifact home per process. Keep the recovered home
// independent of the other crash cases and their installed CLI sessions.
if (process.argv[1] === import.meta.filename && process.argv[2]) {
    const [, , root, cut] = process.argv;
    const f = await failedWaitWorld({after() {}, diagnostic() {}}, {
      goal: true, fixtureRoot: root, goalTurnLimit: cut === 'reservation' ? 2 : 6,
      beforeAssignment({c, parent}) {
        if (cut !== 'author-wait') return;
        const settled = c.goals.settled.bind(c.goals);
        c.goals.settled = (identity, result, ...args) => {
          if (identity.conversationId === parent && result?.status === 'waiting') process.kill(process.pid, 'SIGKILL');
          return settled(identity, result, ...args);
        };
      }
    });
    const capacity = f.c.ordinary.h.capacity, acquire = capacity.acquire.bind(capacity);
    capacity.acquire = async request => {
        const lease = await acquire(request);
        const state = f.c.store.one('SELECT data FROM conversation_state WHERE conversation=?', f.parent);
        const wait = JSON.parse(state.data).explicitContinuation;
        if (wait?.newRunId === request.runId) {
            await fs.writeFile(path.join(root, 'entered.json'), JSON.stringify({
                wait, goalId: f.goal.goalId, provider: f.model.provider, api: f.model.definition.api
            }));
            if (cut === 'reservation') process.kill(process.pid, 'SIGKILL');
            const {goalId} = f.goal, cancel = cut === 'cancellation';
            const host = f.c.ordinary.h.interactions, cleanup = host.cleanup.bind(host);
            host.cleanup = (identity, ...args) => {
                if (identity.runId === request.runId) process.kill(process.pid, 'SIGKILL');
                return cleanup(identity, ...args);
            };
            // The owner stop is durable before waiting for this producer.
            void f.c.pauseGoal({goalId, expectedRevision: f.c.inspectGoal(goalId).revision, cancel, reason: 'Stop before delivery'});
            assert.equal(f.c.inspectGoal(goalId).state, cancel ? 'CANCELLED' : 'PAUSED');
            if (cancel) process.kill(process.pid, 'SIGKILL');
        }
        return lease;
    };
    await f.settle();
    throw Error('Expected the process to stop at the original dependency reservation');
}

const {test, suite} = isolatedCases();
for (const [cut, expected] of Object.entries({'author-wait': 'INTERRUPTED', reservation: 'INTERRUPTED', settlement: 'PAUSED', cancellation: 'CANCELLED'}))
test('process death during dependency ' + cut + ' preserves the owner decision and input', {timeout: 20000}, async t => {
  const root = await temporaryDirectory('goal-dependency-crash'), home = path.join(root, 'home');
  const entered = path.join(root, 'entered.json');
  let passed = false;
  t.after(async () => {
    if (passed) await fs.rm(root, {recursive: true, force: true});
    else t.diagnostic('Retained interrupted goal delivery ' + root);
  });
  await assert.rejects(promisify(execFile)(process.execPath, [import.meta.filename, root, cut],
    {timeout: 15000}), error => error.signal === 'SIGKILL');
  if (cut === 'author-wait') {
    const c = await openController({installationHome: home});
    try {
      const s = c.store;
      const {id: goalId, conversation} = s.one('SELECT id,conversation FROM goals');
      const goal = c.inspectGoal(goalId), [attempt] = goal.attempts;
      assert.deepEqual([goal.state, goal.attemptRecovery, goal.startedAttempts, attempt.state], [expected, 'ready', 1, 'RUNNING']);
      const run = () => s.one('SELECT * FROM runs WHERE id=?', attempt.runId);
      const input = () => s.one('SELECT * FROM conversation_inputs WHERE id=?', attempt.inputId);
      const original = run(), request = input();
      assert.deepEqual([original.phase, request.state, c.inspectConversation(conversation).state], ['SETTLED', 'CONSUMED', 'WAITING']);
      assert.equal(c.goals.dependencyAdmission(conversation), undefined);
      const stopped = await c.pauseGoal({goalId, expectedRevision: goal.revision, cancel:true, reason:'End the interrupted wait'});
      assert.deepEqual([stopped.state, c.inspectConversation(conversation).state], ['CANCELLED', 'IDLE']);
      assert.deepEqual(stopped.attempts, goal.attempts);
      assert.equal(stopped.events.filter(event => event.kind === 'withdrawn-author-wait').length, 1);
      assert.deepEqual(run(), original);
      assert.deepEqual(input(), request);
      passed = true;
    } finally {
      await c.close();
    }
    return;
  }
  const {wait, goalId, provider, api} = JSON.parse(await fs.readFile(entered));
  let calls = 0;
  const model = scripted(() => ++calls === 1 ? {tool: {name: 'goal_progress', arguments: {
    disposition: 'need-owner', plan: 'Inspect the original child', nextAction: 'Owner review', reason: 'Child unavailable', resultIds: []
  }}} : {text: 'Waiting for review.'});
  model.provider = provider;
  model.definition.api = api;
  const oldTmp = process.env.TMPDIR;
  const c = await openController({installationHome: home, interactionDelegation: {projectIds: ['P'], maxAssignments: 8}});
  try {
    process.env.TMPDIR = path.join(home, 'artifacts');
    const original = c.inspectGoal(goalId), s = c.store;
    const input = () => s.one('SELECT * FROM conversation_inputs WHERE id=?', wait.inputId);
    const interrupted = () => s.one('SELECT * FROM runs WHERE id=?', wait.newRunId);
    const run = interrupted();
    assert.deepEqual([original.state, original.startedAttempts, calls], [expected, 2, 0]);
    assert.equal(c.inspectConversation(wait.sourceIdentity.conversationId).state, 'IDLE');
    if (cut === 'cancellation') {
      assert.equal(input().state, 'CANCELLED');
      assert.equal(JSON.parse(input().data).cancelledGoal, goalId);
      assert.equal(input().source, wait.sourceId);
      passed = true;
      return;
    }
    assert.equal(input().state, 'QUEUED');
    assert.deepEqual([run.phase, run.reservation, JSON.parse(run.data).nativePromptAttempted], ['INTERRUPTED', 'consumed', undefined]);
    assert.equal(original.attempts.at(-1).state, 'RUNNING');
    assert.equal(original.attemptRecovery, 'ready');
    const request = input();
    const conversationId = wait.sourceIdentity.conversationId;
    if (cut === 'reservation') {
      const control = {goalId, expectedRevision: original.revision};
      const attempt = original.attempts.at(-1);
      const previous = original.attempts[0];
      for (const identity of [
        {}, {...attempt.data.identity, workId: 'other-work'},
        {...attempt.data.identity, generation: previous.data.identity.generation}, previous.data.identity
      ]) {
        s.run("UPDATE goal_attempts SET data=json_set(data,'$.identity',json(?)) WHERE id=?", JSON.stringify(identity), attempt.attemptId);
        assert.equal(c.inspectGoal(goalId).attemptRecovery, 'held');
        assert.throws(() => c.extendGoal({...control, units: 2, reason: 'Review the recorded run'}), /reconcile/);
        assert.throws(() => c.startGoal({...control, model}), /cleanup remains unavailable/);
        assert.deepEqual(input(), request);
      }
      s.run('UPDATE goal_attempts SET data=? WHERE id=?', JSON.stringify(attempt.data), attempt.attemptId);
      s.run("UPDATE runs SET data=json_set(data,'$.initialInputId','unrelated') WHERE id=?", run.id);
      assert.equal(c.inspectGoal(goalId).attemptRecovery, 'held');
      s.run('UPDATE runs SET data=? WHERE id=?', run.data, run.id);
      // Missing cleanup evidence must not turn this last charged attempt into permission to continue.
      s.run("UPDATE runs SET data=json_remove(data,'$.cleanup') WHERE id=?", run.id);
      const blocked = c.inspectGoal(goalId);
      assert.equal(blocked.attemptRecovery, 'held');
      const [inspect] = goalCommands({controller: c, locale: () => 'en', isCurrent: () => true, notice() {},
        resolve: async () => assert.fail('Unconfirmed cleanup cannot request a model'),
        choose: async (title, rows) => {
          assert.ok(title.includes(uiText('en', 'goal.attemptHeld')));
          for (const name of ['pause', 'resume', 'extend']) assert.ok(!rows.includes(uiText('en', 'goal.' + name)));
          return uiText('en', 'goal.close');
        }});
      await inspect.run('resume', conversationId);
      assert.throws(() => c.extendGoal({...control, units: 2, reason: 'Inspect incomplete cleanup'}), /reconcile/);
      assert.throws(() => c.startGoal({...control, model}), /cleanup remains unavailable/);
      assert.deepEqual(c.inspectGoal(goalId), blocked);
      assert.deepEqual(input(), request);
      s.run('UPDATE runs SET data=? WHERE id=?', run.data, run.id);
    }
    let current = original;
    for (const locale of ['en', 'ko']) {
      const label = key => uiText(locale, 'goal.' + key);
      const extend = current.startedAttempts === current.turnLimit;
      let reviewed = false, confirmed = false;
      const [command] = goalCommands({
        controller: c, locale: () => locale, isCurrent: () => true, notice() {},
        input: async title => {
          assert.ok(extend);
          return title === label('extensionReason') ? 'Continue the original delivery' : '2';
        },
        choose: async (title, rows) => {
          if (title === label('inputConfirmTitle')) {
            assert.ok(reviewed);
            assert.equal(rows[0], uiText(locale, 'input.recoveryBackUnchanged'));
            confirmed = true;
            return label('inputConfirm');
          }
          assert.ok(!rows.includes(label('pause')), title);
          if (extend) {
            assert.ok(!rows.includes(label('resume')));
            assert.ok(rows.includes(label('extend')), title);
            return label('extend');
          }
          assert.ok(rows.includes(label('resume')), title);
          return locale === 'en' ? label('close') : label('resume');
        },
        show: async (title, body, action) => {
          assert.ok(title.includes(label('inputReview')));
          assert.ok(body.includes(request.id));
          reviewed = true;
          await action.run();
        },
        resolve: async () => {
          assert.ok(confirmed);
          assert.deepEqual(c.inspectGoal(goalId), current);
          assert.deepEqual(input(), request);
          return {model};
        }
      });
      await command.run('inspect', conversationId);
      if (locale === 'en') {
        current = c.inspectGoal(goalId);
        if (extend) {
          assert.deepEqual([current.state, current.turnLimit, current.startedAttempts, calls], [expected, 4, 2, 0]);
          assert.deepEqual(current.attempts, original.attempts);
          assert.deepEqual(interrupted(), run);
        } else assert.deepEqual(current, original);
        assert.deepEqual(input(), request);
      } else assert.ok(confirmed);
    }
    const result = await c.waitGoal(goalId);
    assert.equal(result.state, 'WAITING_INPUT', result.reason);
    assert.deepEqual([result.startedAttempts, input().state, input().source, calls], [3, 'CONSUMED', wait.sourceId, 2]);
    assert.deepEqual(interrupted(), run);
    assert.deepEqual(result.attempts.map(attempt => attempt.state), ['CONTINUED', 'RECOVERED', 'SETTLED']);
    passed = true;
  } finally {
    if (oldTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = oldTmp;
    await c.close();
  }
});

for (const route of ['new goal', 'cancel in flight', 'pending owner', 'observed', 'retry', 'missing reservation'])
test('cancellation after host loss checks the unprompted automatic author · ' + route, {timeout: 15000}, async t => {
  const root = await temporaryDirectory('goal-automatic-crash'), home = path.join(root, 'home');
  const config = path.join(root, 'config.json'), entered = path.join(root, 'entered.json');
  await fs.writeFile(config, JSON.stringify({home, entered, automatic: route}));
  await assert.rejects(promisify(execFile)(process.execPath, [path.resolve('tests/controller/goal-crash-child.mjs'), config],
    {timeout: 10000}), error => error.signal === 'SIGKILL');
  const {goalId, conversationId} = JSON.parse(await fs.readFile(entered));
  let c = await openController({installationHome: home});
  t.after(async () => {
    await c.close();
    if (t.passed) await fs.rm(root, {recursive:true,force:true});
    else t.diagnostic('Retained automatic author ' + root);
  });
  const original = c.inspectGoal(goalId), last = original.attempts.at(-1), ended = route === 'cancel in flight';
  const charged = route === 'missing reservation' ? 5 : route === 'retry' ? 3 : 2;
  assert.deepEqual([original.state, original.startedAttempts, last.state], [ended ? 'CANCELLED' : 'INTERRUPTED', charged, 'RUNNING']);
  const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', last.inputId);
  const run = () => c.store.one('SELECT * FROM runs WHERE id=?', last.runId);
  const request = input(), stopped = run(), spent = c.inspectWorkAllowance(stopped.work);
  assert.equal(request.state, ended ? 'CANCELLED' : 'QUEUED');
  if (charged > 2) {
    assert.equal(request.id, original.attempts[1].inputId);
    assert.equal(JSON.parse(request.data).interruptedRun, original.attempts.at(-2).runId);
  }
  assert.deepEqual([stopped.phase, stopped.reservation, JSON.parse(stopped.data).nativePromptAttempted],
    ['INTERRUPTED', 'consumed', undefined]);
  const owner = route === 'pending owner' && await c.queueConversationInput({conversationId,
    expectedGeneration: request.generation, text: 'Keep my follow-up request', mode: 'idle'});
  const saved = owner && c.store.one('SELECT * FROM conversation_inputs WHERE id=?', owner.inputId);
  const uncertain = route === 'observed' || route === 'missing reservation';
  if (uncertain) {
    const runId = route === 'observed' ? last.runId : original.attempts[2].runId;
    c.store.run('INSERT INTO observations VALUES(?,?,?)', 'boundary', runId,
      JSON.stringify({type:'native-user-boundary', initialInputId:last.inputId}));
    if (route === 'missing reservation') c.store.run("UPDATE runs SET data=json_remove(data,'$.initialInputId') WHERE id=?", runId);
  }
  const cancelled = ended ? original : await c.pauseGoal({goalId, expectedRevision: original.revision, cancel:true, reason:'Stop automatic work'});
  assert.deepEqual([cancelled.state,cancelled.startedAttempts], ['CANCELLED',charged]);
  await c.close();
  c = await openController({installationHome: home});
  const retained = c.inspectGoal(goalId);
  assert.deepEqual(retained.attempts, original.attempts);
  assert.equal(retained.events.filter(e => e.kind === 'continuation-retry-retired' && e.data.runId === last.runId).length,
    uncertain ? 0 : 1);
  assert.deepEqual(run(), stopped);
  assert.deepEqual(c.inspectWorkAllowance(stopped.work), spent);
  if (uncertain) {
    assert.deepEqual(input(), request);
    assert.equal(c.inspectGoalCreation(conversationId).hold.kind, 'inputs');
    return;
  }
  assert.equal(input().state, 'CANCELLED');
  assert.equal(JSON.parse(input().data).cancelledGoal, goalId);
  assert.equal(input().source, request.source);
  if (owner) {
    assert.deepEqual(c.store.one('SELECT * FROM conversation_inputs WHERE id=?', owner.inputId), saved);
    assert.equal(c.inspectGoalCreation(conversationId).hold.kind, 'inputs');
    return;
  }
  assert.equal(c.inspectGoalCreation(conversationId).hold, null);
  const next = c.createGoal({conversationId, endpoint:'response', objective:'Follow-up development', criteria:['Retain the original work']});
  assert.notEqual(next.goalId, goalId);
  assert.equal(next.startedAttempts, 0);
  if (route === 'new goal') {
    const tmp = process.env.TMPDIR;
    let requests = 0;
    try {
      process.env.TMPDIR = path.join(home, 'artifacts');
      const model = scripted(() => ++requests === 1 ? {tool:{name:'goal_progress', arguments:{
        disposition:'need-owner', plan:'Review the retained work', nextAction:'Confirm follow-up scope',
        reason:'Clarify the next change', resultIds:[]
      }}} : {text:'Which part should change?'});
      c.startGoal({goalId:next.goalId, expectedRevision:next.revision, model});
      const answer = await c.waitGoal(next.goalId);
      assert.equal(answer.state, 'WAITING_INPUT', answer.reason);
      assert.equal(answer.startedAttempts, 1);
      assert.notEqual(answer.attempts[0].inputId, request.id);
      assert.deepEqual(c.inspectGoal(goalId), retained);
    } finally {
      if (tmp === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = tmp;
    }
  }
});

export const run = suite(import.meta.filename, 'GITJIG_GOAL_CONTINUATION_CRASH');
