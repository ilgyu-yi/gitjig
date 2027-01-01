import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { selectControllerModel } from '../../dist/cli/selected-model.js';
import { wireResponse } from '../pi/provider-wire-fixture.mjs';
import { goalCommands } from '../../dist/ui/goal-commands.js';
import { uiText } from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

// Real original SDK codec, tool dispatch, ordinary admission and cleanup. No service.
test('durable goals use original turns, fresh strict review and finite owner controls', { timeout: 60000 }, async t => {
  const root = await temporaryDirectory('goal-native');
  const home = path.join(root, 'home'), oldFetch = globalThis.fetch, oldTemp = process.env.TMPDIR;
  const profile = path.join(root, 'model.json'), authPath = path.join(root, 'auth.json');
  await fs.writeFile(authPath, JSON.stringify({ openrouter: { type: 'api_key', key: 'DUMMY-GOAL-ONLY' } }), { mode: 0o600 });
  await fs.writeFile(profile, JSON.stringify({ provider: 'openrouter', modelId: 'openai/gpt-4.1-mini', native: { kind: 'pi-stored', credentialType: 'api_key', authPath } }), { mode: 0o600 });
  let c, script = [], requests = [], success = false, passed = 0;
  let requestLimit = 64 + 2 * 20 + 4 * 16 + 2 * 4 + 20;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer DUMMY-GOAL-ONLY');
    const body = JSON.parse(init.body); requests.push(body);
    assert.ok(requests.length <= requestLimit, 'finite request cap for the declared turns');
    assert.ok(script.length, 'no undeclared provider request');
    const response = script.shift();
    if (typeof response === 'function') return response(body, init);
    return wireResponse('openai-completions', body.model, response);
  };
  const progress = (disposition = 'propose-completion', resultIds = []) => ({ tool: { name: 'goal_progress', arguments: { disposition, plan: 'Verify the answer', nextAction: 'Assess evidence', reason: 'Synthetic observable result', resultIds } } });
  const verdict = (value = 'pass', findings = [], resolvedFindingIds = []) => ({ tool: { name: 'goal_review', arguments: { verdict: value, reason: 'Independent criterion assessment', findings, resolvedFindingIds } } });
  const reply = { text: 'SYNTHETIC settled answer' };
  const goal = (limit = 8) => c.createGoal({endpoint:'response', conversationId: c.createConversation().conversationId, objective: 'Explain a fixture result', criteria: ['Answer explains the observed fixture result'], turnLimit: limit });
  const run = async g => { c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: await selectControllerModel(profile, c) }); return c.waitGoal(g.goalId); };
  const inspectOrManage = async (subject, action, id, ...args) => {
    const entry = process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js');
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--import', path.resolve('tests/cli/no-sdk-loader.mjs'), entry, subject, action, '--home', home, '--' + subject, id, ...args
    ], { timeout: 5000, env: { ...process.env, HOME: root, TMPDIR: root, NODE_OPTIONS: '', NODE_PATH: '' } });
    return JSON.parse(stdout);
  };
  const goalCommand = (...args) => inspectOrManage('goal', ...args);
  try {
    c = await openController({ installationHome: home }); process.env.TMPDIR = path.join(home, 'artifacts');
    await t.test('Korean goal retains human language across English automatic continuation while strict review stays internal English',async()=>{
      const objective='검증된 결과를 한국어로 설명해줘.',g=c.createGoal({endpoint:'response',conversationId:c.createConversation().conversationId,objective,criteria:['Answer describes the observed result'],turnLimit:6});
      const ownerPolicy=body=>{const system=body.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n');assert.match(system,/English is mandatory/);assert.match(system,/Conversation language:/);assert.match(system,/Generated English goal\/dependency continuations/);assert.ok(system.includes(objective));};
      script=[body=>{ownerPolicy(body);assert.deepEqual(c.inspectGoalCreation(g.conversationId),{hold:{kind:'goal',goalId:g.goalId}});return wireResponse('openai-completions',body.model,{text:'진행 상황을 확인하고 있습니다.'});},body=>{ownerPolicy(body);return wireResponse('openai-completions',body.model,progress());},{text:'검증된 결과를 설명합니다.'},body=>{
        const system=body.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n');assert.match(system,/Internal audience:/);assert.ok(!system.includes('Conversation language:'));return wireResponse('openai-completions',body.model,verdict());
      },reply];
      const result=await run(g);assert.equal(result.state,'COMPLETED',result.reason);assert.equal(result.startedAttempts,3);assert.equal(script.length,0);passed++;
    });
    await t.test('prose-only continuation cannot self-complete; review has fresh context and reduced tools', async () => {
      const g = goal(); script = [{ text: 'PRIVATE_PREVIOUS_PROGRESS_ONLY' }, progress(), reply, (body) => {
        const tools = body.tools.map(x => x.function.name).sort();
        assert.deepEqual(tools, ['goal_review', 'goal_status', 'read']);
        assert.ok(!JSON.stringify(body.messages).includes('PRIVATE_PREVIOUS_PROGRESS_ONLY'), 'author private transcript is not copied');
        return wireResponse('openai-completions', body.model, verdict());
      }, reply];
      const result = await run(g);
      assert.equal(result.state, 'COMPLETED', result.reason); assert.equal(result.startedAttempts, 3);
      assert.deepEqual(result.attempts.map(x => x.kind), ['author', 'author', 'reviewer']);
      assert.notEqual(result.reviewConversationId, g.conversationId);
      assert.equal(c.inspectConversation(result.reviewConversationId).parentId, g.conversationId);
      assert.equal(result.acceptedReview.runId, result.attempts.at(-1).runId);
      assert.equal(script.length, 0); passed++;
    });
    await t.test('rejection retains a host finding until explicit independent resolution', async () => {
      const g = goal(); script = [progress(), reply, verdict('reject', [{ criterion: 0, description: 'Explain the missing observation' }]), reply,
        (body) => { assert.match(JSON.stringify(body.messages), /Explain the missing observation/); return wireResponse('openai-completions', body.model, progress()); }, reply,
        body => { const pending = c.inspectGoal(g.goalId).findings.filter(x => x.state === 'pending'); assert.equal(pending.length, 1); return wireResponse('openai-completions', body.model, verdict('pass', [], [pending[0].id])); }, reply];
      const result = await run(g); assert.equal(result.state, 'COMPLETED', result.reason); assert.equal(result.startedAttempts, 4);
      assert.equal(result.findings.length, 1); assert.equal(result.findings[0].state, 'resolved'); assert.equal(script.length, 0); passed++;
    });
    await t.test('partial finding loss holds a reopened host until the exact original review is available', async () => {
      const g = goal(2), issues = ['First finding', 'Other issue'].map(description => ({criterion: 0, description}));
      script = [progress(), reply, verdict('reject', issues), reply];
      const first = await run(g);
      assert.equal(first.state, 'BUDGET_EXHAUSTED');
      assert.deepEqual(first.findings.map(f => f.description), issues.map(f => f.description));
      const next = c.extendGoal({goalId: g.goalId, expectedRevision: first.revision, units: 2, reason: 'Resolve both issues'});
      const original = c.store.one('SELECT data FROM goals WHERE id=?', g.goalId).data;
      c.store.run("UPDATE goals SET data=json_remove(data,'$.findings[1]') WHERE id=?", g.goalId);
      await c.close();
      const inspected = await goalCommand('inspect', g.goalId);
      assert.match(inspected.findingHistoryHold, /Restore/);
      assert.deepEqual(inspected.attempts.at(-1).data.report.findings, issues);
      await assert.rejects(goalCommand('resume', g.goalId, '--revision', String(next.revision)),
        error => /GOAL_RECORD_UNAVAILABLE/.test(error.stderr) && /review findings/.test(error.stderr));
      c = await openController({installationHome: home});
      const before = requests.length;
      await assert.rejects(run(next), {code: 'GOAL_RECORD_UNAVAILABLE'});
      assert.throws(() => c.reviseGoal({goalId: g.goalId, expectedRevision: next.revision,
        endpoint: 'response', objective: 'Replace', criteria: ['New scope'], reason: 'Try to revise'}),
        {code: 'GOAL_RECORD_UNAVAILABLE'});
      for (const locale of ['en', 'ko']) {
        if (locale === 'ko') c.store.run("UPDATE goals SET data=json_insert(data,'$.findings[#]',NULL) WHERE id=?", g.goalId);
        const label = key => uiText(locale, 'goal.' + key);
        let reviewed = false;
        const command = goalCommands({controller: c, locale: () => locale, isCurrent: id => id === g.conversationId, notice() {},
          resolve: async () => assert.fail('A held review cannot dispatch'),
          choose: async (title, rows) => {
            assert.ok(title.includes(label('findingHistoryHeld')));
            assert.ok(!rows.includes(label('resume')) && !rows.includes(label('start')));
            return label(reviewed ? 'close' : 'details');
          },
          show: async (_title, text) => {
            assert.ok(text.includes(label('findingHistoryHeld')));
            reviewed = true;
          }
        })[0];
        await command.run('', g.conversationId);
        assert.ok(reviewed);
        if (locale === 'ko') c.store.run("UPDATE goals SET data=json_remove(data,'$.findings[1]') WHERE id=?", g.goalId);
      }
      assert.equal(requests.length, before);
      assert.deepEqual(c.inspectGoal(g.goalId), inspected);
      c.store.run('UPDATE goals SET data=? WHERE id=?', original, g.goalId);
      const restored = c.inspectGoal(g.goalId);
      assert.deepEqual(restored, next);
      const ids = restored.findings.map(f => f.id);
      script = [progress(), reply, verdict('pass', [], ids), reply];
      const done = await run(restored);
      assert.equal(done.state, 'COMPLETED', done.reason);
      assert.deepEqual(done.findings.map(f => f.id), ids);
      assert.ok(done.findings.every(f => f.state === 'resolved'));
      assert.equal(script.length, 0); passed++;
    });
    for (const previous of [false, true]) await t.test('the final decision still requires the ' +
      (previous ? 'earlier' : 'latest') + ' recorded reviewer report', async () => {
      const g = goal(previous ? 4 : 2), issue = {criterion: 0, description: 'Unresolved consumer failure'};
      const core = c.goalCore, accept = core.acceptReview;
      let prior;
      core.acceptReview = async id => {
        if (previous && !prior) {
          prior = id;
          return accept.call(core, id);
        }
        c.store.run("UPDATE goal_attempts SET data=json_set(data,'$.report',json(?)) WHERE id=?",
          JSON.stringify(verdict().tool.arguments), prior ?? id);
        await accept.call(core, id);
      };
      script = [progress(), reply, verdict('reject', [issue]), reply];
      if (previous) script.push(progress(), reply, body => wireResponse('openai-completions', body.model,
        verdict('pass', [], c.inspectGoal(g.goalId).findings.map(f => f.id))), reply);
      let held;
      try { held = await run(g); }
      finally { core.acceptReview = accept; }
      assert.equal(held.state, 'BLOCKED', held.reason);
      assert.equal(held.acceptedReview, undefined);
      assert.match(held.findingHistoryHold, /Restore/);
      assert.equal(held.startedAttempts, g.turnLimit);
      const cancelled = await c.pauseGoal({goalId: g.goalId, expectedRevision: held.revision, cancel: true, reason: 'Stop this goal'});
      assert.equal(cancelled.state, 'CANCELLED');
      assert.equal(cancelled.startedAttempts, g.turnLimit);
      assert.deepEqual(cancelled.events.find(e => e.kind === 'provisional-report' && e.data.report.verdict === 'reject').data.report.findings, [issue]);
      assert.equal(script.length, 0); passed++;
    });
    await t.test('resolved history cannot displace a new rejection beyond 64 cumulative findings', async () => {
      const g=goal(10), pending=()=>c.inspectGoal(g.goalId).findings.filter(f=>f.state==='pending');
      const reject=(prefix,n)=>body=>wireResponse('openai-completions',body.model,verdict('reject',
        Array.from({length:n},(_,i)=>({criterion:0,description:prefix+i})),pending().map(f=>f.id)));
      script=[progress(),reply,reject('A',32),reply,progress(),reply,reject('B',32),reply,
        progress(),reply,reject('C',1),reply,progress(),reply,verdict(),reply];
      const blocked=await run(g);
      assert.equal(blocked.state,'BLOCKED');assert.match(blocked.reason,/unresolved goal findings/);
      assert.equal(blocked.findings.length,65);assert.deepEqual(pending().map(f=>f.description),['C0']);
      await c.close();c=await openController({installationHome:home});
      script=[progress(),reply,verdict('pass',[],[pending()[0].id]),reply];
      const done=await run(c.inspectGoal(g.goalId));
      assert.equal(done.state,'COMPLETED',done.reason);assert.equal(pending().length,0);
      assert.equal(done.findings.length,65);assert.equal(script.length,0);passed++;
    });
    await t.test('more than 64 simultaneous findings can be resolved in bounded independent reviews',async()=>{
      const g=goal(10),reject=(prefix,n)=>verdict('reject',Array.from({length:n},(_,i)=>({criterion:0,description:prefix+i})));
      script=[progress(),reply,reject('A',32),reply,progress(),reply,reject('B',32),reply,progress(),reply,reject('C',1),reply];
      const held=await run(g);assert.equal(held.state,'BLOCKED');assert.equal(held.findings.length,65);
      const original = held.findings.map(({id,attemptId,criterion,description}) => ({id,attemptId,criterion,description}));
      assert.equal(new Set(original.map(f => f.id)).size, 65);
      assert.ok(held.findings.every(f => f.state === 'pending'));
      const checkRoster = (view, resolved) => {
        assert.deepEqual(view.findings.map(({id,attemptId,criterion,description}) => ({id,attemptId,criterion,description})), original);
        assert.deepEqual(view.findings.map(f => f.state), original.map((_,i) => i < resolved ? 'resolved' : 'pending'));
      };
      const assess = expected => body => {
        const evidence = body.messages.filter(m => m.role === 'user')
          .flatMap(m => typeof m.content === 'string' ? [m.content] : m.content.map(part => part.text));
        assert.ok(evidence.some(text => text?.includes(JSON.stringify(expected))),
          'the independent reviewer receives every pending and resolved finding in the original capsule');
        const ids = expected.filter(f => f.state === 'pending').slice(0,64).map(f => f.id);
        return wireResponse('openai-completions', body.model, verdict('pass', [], ids));
      };
      script=[progress(),reply,assess(held.findings),reply];
      const partial=await run(held);assert.equal(partial.state,'BLOCKED');assert.equal(partial.acceptedReview,undefined);
      checkRoster(partial, 64);
      assert.deepEqual(partial.findings.filter(f=>f.state==='pending'),[held.findings[64]]);
      script=[progress(),reply,assess(partial.findings),reply];
      const done=await run(partial);assert.equal(done.state,'COMPLETED',done.reason);
      checkRoster(done, 65);
      assert.deepEqual(done.findings.slice(0,64), partial.findings.slice(0,64));
      assert.notEqual(done.findings[64].resolution.attemptId, done.findings[0].resolution.attemptId);
      assert.equal(script.length,0);passed++;
    });
    for(const failure of ['invalid resolution','interrupted disposition'])await t.test('settled rejection survives '+failure,async()=>{
      const g=goal(8),finding=description=>({criterion:0,description});
      const core=c.goalCore,original=core.acceptReview.bind(core);
      let first;
      core.acceptReview=async id=>{
        if(first&&failure==='interrupted disposition')throw Error('Controlled interruption before disposition');
        await original(id);
      };
      script=[progress(),reply,verdict('reject',[finding('Prior')]),reply,progress(),reply,body=>{
        first=c.inspectGoal(g.goalId).findings[0].id;
        return wireResponse('openai-completions',body.model,verdict('reject',[finding('New')],
          failure==='invalid resolution'?[first,'unknown']:[first]));
      },reply];
      const failed=await run(g);
      assert.equal(failed.state,'BLOCKED');assert.equal(failed.attempts.at(-1).state,'SETTLED');
      await c.close();c=await openController({installationHome:home});
      script=[progress(),reply,verdict('pass',[],[first]),reply];
      const blocked=await run(c.inspectGoal(g.goalId));
      assert.equal(blocked.state,'BLOCKED');assert.match(blocked.reason,/unresolved goal findings/);
      assert.deepEqual(blocked.findings.filter(f=>f.state==='pending').map(f=>f.description),['Prior','New']);
      assert.equal(blocked.findings[1].attemptId,failed.attempts.at(-1).attemptId);
      script=[progress(),reply,verdict('pass',[],blocked.findings.map(f=>f.id)),reply];
      const done=await run(blocked);assert.equal(done.state,'COMPLETED',done.reason);
      assert.equal(done.findings.length,2);assert.equal(script.length,0);passed++;
    });
    for (const stop of ['owner pause', 'missing reply']) await t.test('a recorded rejection survives ' + stop + ' before final delivery', async () => {
      const g = goal(), finding = description => ({ criterion: 0, description }), entered = Promise.withResolvers();
      const hold = (_body, init) => new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Owner pause', 'AbortError')), { once: true });
        entered.resolve();
      });
      let prior;
      script = [progress(), reply, verdict('reject', [finding('First issue')]), reply, progress(), reply, body => {
        prior = c.inspectGoal(g.goalId).findings[0].id;
        return wireResponse('openai-completions', body.model, verdict('reject', [finding('Second issue')], [prior]));
      }, stop === 'owner pause' ? hold : { text: '' }];
      const running = run(g);
      if (stop === 'owner pause') {
        await Promise.race([entered.promise, running.then(() => assert.fail('Final response was not reached'))]);
        const current = c.inspectGoal(g.goalId);
        await c.pauseGoal({ goalId: g.goalId, expectedRevision: current.revision, reason: 'Pause during final reply' });
      }
      await running;
      const stopped = c.inspectGoal(g.goalId), original = stopped.attempts.at(-1);
      assert.equal(stopped.state, stop === 'owner pause' ? 'PAUSED' : 'BLOCKED');
      assert.equal(stopped.startedAttempts, 4);
      assert.deepEqual(original.data.report.findings, [finding('Second issue')]);
      assert.deepEqual(original.data.report.resolvedFindingIds, [prior]);
      assert.equal(script.length, 0);
      await c.close(); c = await openController({ installationHome: home });
      const checkpoint = c.inspectGoal(g.goalId);
      assert.deepEqual(checkpoint.attempts, stopped.attempts);
      script = [progress(), reply, verdict('pass', [], [prior]), reply];
      const refused = await run(checkpoint);
      assert.equal(refused.state, 'BLOCKED', refused.reason);
      assert.equal(refused.acceptedReview, undefined);
      assert.equal(refused.startedAttempts, 6);
      assert.deepEqual(refused.findings.map(f => [f.description, f.state]), [['First issue', 'pending'], ['Second issue', 'pending']]);
      assert.equal(refused.findings[1].attemptId, original.attemptId);
      await c.close(); c = await openController({ installationHome: home });
      script = [progress(), reply, verdict('pass', [], refused.findings.map(f => f.id)), reply];
      const done = await run(c.inspectGoal(g.goalId));
      assert.equal(done.state, 'COMPLETED', done.reason);
      assert.equal(done.startedAttempts, 8);
      assert.deepEqual(done.findings.map(f => f.id), refused.findings.map(f => f.id));
      assert.ok(done.findings.every(f => f.state === 'resolved' && f.resolution.attemptId === done.attempts.at(-1).attemptId));
      assert.equal(script.length, 0); passed++;
    });
    for (const changed of [false, true]) await t.test('older interrupted rejection across ' + (changed ? 'criteria revision' : 'endpoint revision'), async () => {
      const g = goal(), issue = { criterion: 0, description: 'Check the original consumer' };
      script = [progress(), reply, verdict('reject', [issue]), { text: '' }];
      const stopped = await run(g), reviewer = stopped.attempts.at(-1);
      assert.equal(reviewer.state, 'UNAVAILABLE');
      const revise = (view, endpoint, criteria, reason) => c.reviseGoal({
        goalId: g.goalId, expectedRevision: view.revision, endpoint, objective: view.objective, criteria, reason
      });
      const first = revise(stopped, 'review-ready-change', stopped.criteria, 'Only change the endpoint');
      assert.equal(first.findings[0]?.state, 'pending');
      assert.equal(stopped.reviewConversationId, reviewer.conversationId);
      assert.equal(first.reviewConversationId, null);
      assert.equal(first.plan, '');
      assert.deepEqual(first.attempts, stopped.attempts);
      assert.ok(first.events.some(event => event.kind === 'state' && event.data.reviewConversationId === reviewer.conversationId));
      const prior = changed ? revise(first, 'review-ready-change', ['Check a different result'], 'Replace criterion')
        : revise(first, 'landed-change', first.criteria, 'Change only the endpoint again');
      // Older writers retained the attempt and owner decisions but omitted the interrupted report from the finding list.
      c.store.run("UPDATE goals SET data=json_set(data,'$.findings',json('[]'),'$.reviewConversationId',?) WHERE id=?", reviewer.conversationId, g.goalId);
      c.store.run("UPDATE goal_events SET data=json_remove(data,'$.plan','$.reviewConversationId','$.findings') WHERE goal=? AND kind='state' AND json_extract(data,'$.state')='READY'", g.goalId);
      await c.close(); c = await openController({ installationHome: home });
      assert.equal(c.conversationGoal(g.conversationId).reviewConversationId, null);
      assert.equal(c.inspectGoal(g.goalId).reviewConversationId, null);
      assert.equal(c.inspectGoal(g.goalId).attempts.at(-1).conversationId, reviewer.conversationId);
      if (!changed) {
        const event = c.store.one("SELECT id,data FROM goal_events WHERE goal=? AND kind='owner-definition' ORDER BY rowid DESC LIMIT 1", g.goalId);
        for (const field of ['objective', 'criteria']) {
          const damaged = JSON.parse(event.data);
          delete damaged.previous[field];
          c.store.run('UPDATE goal_events SET data=? WHERE id=?', JSON.stringify(damaged), event.id);
          const before = c.inspectGoal(g.goalId);
          assert.throws(() => revise(before, 'response', prior.criteria, 'Do not supersede a missing field'), /original Goal definition/);
          assert.deepEqual(c.inspectGoal(g.goalId), before);
        }
        c.store.run('UPDATE goal_events SET data=? WHERE id=?', event.data, event.id);
      }
      const current = revise(c.inspectGoal(g.goalId), 'response', prior.criteria, 'Return to the response endpoint');
      assert.equal(current.startedAttempts, 2);
      assert.equal(current.findings.length, 1);
      const [f] = current.findings;
      assert.equal(f.attemptId, reviewer.attemptId);
      assert.equal(f.description, issue.description);
      assert.equal(f.state, changed ? 'owner-superseded' : 'pending');
      assert.equal(f.resolution?.reason, changed ? 'Replace criterion' : undefined);
      assert.equal(script.length, 0); passed++;
    });
    await t.test('extending after a final proposal still requires a fresh author and an independent reviewer', async () => {
      const g = goal(1); script = [progress(), reply]; const result = await run(g);
      assert.equal(result.state, 'BUDGET_EXHAUSTED'); assert.equal(result.startedAttempts, 1); assert.equal(result.reviewConversationId, null); assert.equal(script.length, 0);
      assert.match(result.turnGuidance, /at least two/i);
      await c.close();
      await assert.rejects(goalCommand('resume', g.goalId, '--revision', String(result.revision),
        '--pr-handoff-credential-profile', path.join(root, 'must-not-read')), error => {
        assert.equal(error.code, 2);
        assert.deepEqual(JSON.parse(error.stdout), result);
        return true;
      });
      c = await openController({installationHome:home});
      assert.deepEqual(c.inspectGoal(g.goalId), result);
      // Two additional authors and one reviewer each report once and close their turn.
      const beforeRetries = requests.length;
      requestLimit += 3 * 2;
      const extend = (view, units) => c.extendGoal({goalId:g.goalId, expectedRevision:view.revision, units, reason:'Further verification'});
      const one = extend(result, 1);
      assert.equal(one.nextAction, result.nextAction);
      assert.match(one.turnGuidance, /one turn remains/i);
      await c.close(); c = await openController({installationHome:home});
      assert.equal(c.inspectGoal(g.goalId).turnGuidance, one.turnGuidance);
      script = [progress(), reply];
      const retry = await run(one);
      assert.equal(retry.state, 'BUDGET_EXHAUSTED');
      assert.deepEqual(retry.attempts.map(a => a.kind), ['author','author']);
      assert.equal(retry.reviewConversationId, null);
      assert.equal(script.length, 0);
      const two = extend(retry, 2);
      assert.match(two.turnGuidance, /resume/i);
      assert.deepEqual(two.attempts, retry.attempts);
      script = [progress(), reply, verdict(), reply];
      const done = await run(two);
      assert.equal(done.state, 'COMPLETED', done.reason);
      assert.deepEqual(done.attempts.map(a => a.kind), ['author','author','author','reviewer']);
      assert.equal(done.startedAttempts, 4);
      assert.equal(done.turnGuidance, undefined);
      assert.equal(requests.length - beforeRetries, 6);
      assert.equal(script.length, 0); passed++;
    });
    await t.test('foreign evidence blocks before review dispatch', async () => {
      const g = goal(); script = [progress('propose-completion', ['foreign-result']), reply]; const result = await run(g);
      assert.equal(result.state, 'BLOCKED'); assert.match(result.reason, /Foreign or stale/); assert.equal(result.startedAttempts, 1); assert.equal(script.length, 0); passed++;
    });
    await t.test('pause joins only its own actual turn and restart retains monotonic spend', async () => {
      const a = goal(), b = goal(); let entered = 0, release;
      const both = new Promise(resolve => { release = resolve; });
      const held = (_body, init) => new Promise((_resolve, reject) => {
        if (++entered === 2) release();
        assert.ok(init.signal); init.signal.addEventListener('abort', () => reject(new DOMException('Owned stop', 'AbortError')), { once: true });
      });
      script = [held, held]; const model = await selectControllerModel(profile, c);
      c.startGoal({ goalId: a.goalId, expectedRevision: a.revision, model });
      c.startGoal({ goalId: b.goalId, expectedRevision: b.revision, model }); await both;
      const current = c.inspectGoal(a.goalId);
      const paused = await Promise.race([c.pauseGoal({ goalId: a.goalId, expectedRevision: current.revision, reason: 'Owner stops A' }), new Promise((_, reject) => { const timer = setTimeout(() => reject(Error('A pause joined unrelated B')), 2000); timer.unref(); })]);
      assert.equal(paused.state, 'PAUSED'); assert.equal(paused.startedAttempts, 1);
      assert.equal(c.inspectGoal(b.goalId).state, 'ACTIVE', 'B still owns its held request');
      await c.close(); c = await openController({ installationHome: home });
      assert.equal(c.inspectGoal(a.goalId).state, 'PAUSED'); assert.equal(c.inspectGoal(b.goalId).state, 'INTERRUPTED');
      assert.equal(c.inspectGoal(b.goalId).startedAttempts, 1); assert.equal(script.length, 0);
      const count = requests.length; await new Promise(resolve => setImmediate(resolve)); assert.equal(requests.length, count, 'reopening never dispatches');
      script = [progress(), reply, verdict(), reply];
      const retained = c.inspectGoal(a.goalId), originalInput = c.pendingGoalInput(a.goalId);
      assert.equal(originalInput.length, 1);
      c.startGoal({goalId:retained.goalId, expectedRevision:retained.revision, reconcileInputId:originalInput[0].inputId, model:await selectControllerModel(profile,c)});
      const resumed = await c.waitGoal(a.goalId); assert.equal(resumed.state, 'COMPLETED', resumed.reason); assert.equal(resumed.startedAttempts, 3);
      assert.equal(script.length, 0); passed++;
    });
    await t.test('owner direction during a real held review prevents stale completion', async () => {
      const g = goal(); let release, entered;
      const ready = new Promise(resolve => { entered = resolve; });
      script = [progress(), reply, (body) => new Promise(resolve => { release = () => resolve(wireResponse('openai-completions', body.model, verdict())); entered(); })];
      c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: await selectControllerModel(profile, c) }); await ready;
      const review = c.inspectGoal(g.goalId).reviewConversationId, handle = c.getNativeHandle(review);
      assert.ok(handle); await assert.rejects(handle.executeUserBash('printf forbidden-review-exec'), /review is read-only/);
      const owner = c.inspectConversation(g.conversationId);
      await c.queueConversationInput({ conversationId: g.conversationId, expectedGeneration: owner.generation, text: 'Owner changes the question; retain this input', mode: 'idle' });
      release(); const result = await c.waitGoal(g.goalId);
      assert.notEqual(result.state, 'COMPLETED'); assert.ok(['BLOCKED', 'WAITING_INPUT'].includes(result.state), result.reason);
      assert.equal(result.acceptedReview, undefined); assert.equal(c.pendingGoalInput(g.goalId).length, 1); assert.equal(script.length, 0); passed++;
    });
    await t.test('reviewer input during the original final evidence await cannot accept an old verdict', async () => {
      const g = goal(); let entered, release;
      const ready = new Promise(resolve => { entered = resolve; }), held = new Promise(resolve => { release = resolve; });
      // Controlled scheduling seam only: retain the exact result of original evidence().
      // No source, evidence or verdict is supplied by this wrapper.
      const core = c.goalCore, evidence = core.evidence.bind(core);
      core.evidence = async (...args) => { const value = await evidence(...args); const view = c.inspectGoal(g.goalId); if (view.state === 'REVIEWING' && view.attempts.at(-1)?.state === 'SETTLED') { entered(); await held; } return value; };
      try {
        script = [progress(), reply, verdict(), reply]; c.startGoal({ goalId: g.goalId, expectedRevision: g.revision, model: await selectControllerModel(profile, c) }); await ready;
        const view = c.inspectGoal(g.goalId), reviewer = c.inspectConversation(view.reviewConversationId), ownerDirection = c.inspectConversation(g.conversationId).directionRevision;
        await c.queueConversationInput({ conversationId: reviewer.conversationId, expectedGeneration: reviewer.generation, text: 'Reviewer owner adds a new unresolved question', mode: 'idle' });
        assert.equal(c.inspectConversation(g.conversationId).directionRevision, ownerDirection, 'only reviewer CID changed');
        release(); const result = await c.waitGoal(g.goalId); assert.equal(result.state, 'BLOCKED'); assert.match(result.reason, /review producer|reviewer native\/input|reviewer changed/);
        assert.equal(result.acceptedReview, undefined); assert.equal(script.length, 0); passed++;
      } finally { release(); core.evidence = evidence; }
    });
    await t.test('unavailable reviewer must reconcile its own cleanup before explicit resumed work', async () => {
      const g = goal(); script = [progress(), reply, { text: '' }]; const failed = await run(g);
      assert.equal(failed.state, 'BLOCKED'); const reviewer = failed.attempts.at(-1); assert.equal(reviewer.kind, 'reviewer'); assert.equal(reviewer.state, 'UNAVAILABLE');
      const runRow = c.store.one('SELECT data FROM runs WHERE id=?', reviewer.runId), producer = c.store.one('SELECT resource FROM conversation_state WHERE conversation=?', reviewer.conversationId), charged = failed.startedAttempts;
      // Explicit negative storage fault, not manufactured successful cleanup/authority.
      c.store.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(runRow.data), cleanup: 'quarantined-native' }), reviewer.runId);
      c.store.run("UPDATE conversation_state SET resource='UNKNOWN' WHERE conversation=?", reviewer.conversationId);
      const model = await selectControllerModel(profile, c);
      assert.throws(() => c.startGoal({ goalId: g.goalId, expectedRevision: failed.revision, model }), /producer\/native cleanup remains unavailable/);
      assert.equal(c.inspectGoal(g.goalId).startedAttempts, charged); assert.equal(script.length, 0);
      // Restore the exact actually observed original cleanup bytes, then use original admission.
      c.store.run('UPDATE runs SET data=? WHERE id=?', runRow.data, reviewer.runId); c.store.run('UPDATE conversation_state SET resource=? WHERE conversation=?', producer.resource, reviewer.conversationId);
      const owner = c.inspectConversation(g.conversationId);
      const retained = await c.queueConversationInput({ conversationId: owner.conversationId, expectedGeneration: owner.generation, text: 'Keep this direction for explicit goal resume', mode: 'idle' });
      const ledger = () => ({ goal: c.inspectGoal(g.goalId), input: c.store.one('SELECT * FROM conversation_inputs WHERE id=?', retained.inputId) });
      const original = ledger(), resume = { goalId: g.goalId, expectedRevision: failed.revision, model };
      assert.throws(() => c.startGoal(resume), /Explicit --input ID/);
      assert.deepEqual(ledger(), original, 'A refused resume preserves the original failed attempt and retained request');
      const runStatement = c.store.run;
      c.store.run = function(sql, ...operands) {
        if (sql === 'UPDATE goals SET revision=revision+1 WHERE id=?') throw Error('Controlled goal activation write failure');
        return runStatement.call(this, sql, ...operands);
      };
      try {
        assert.throws(() => c.startGoal({ ...resume, reconcileInputId: retained.inputId }), /Controlled goal activation write failure/);
        assert.deepEqual(ledger(), original, 'A failed goal activation rolls back matching attempt recovery');
      } finally { c.store.run = runStatement; }
      script = [progress(), reply, verdict(), reply];
      const started = c.startGoal({ ...resume, reconcileInputId: retained.inputId });
      assert.equal(started.attempts.find(attempt => attempt.attemptId === reviewer.attemptId).state, 'RECOVERED');
      const result = await c.waitGoal(g.goalId);
      assert.equal(result.state, 'COMPLETED', result.reason); assert.equal(result.startedAttempts, charged + 2); assert.equal(script.length, 0); passed++;
    });
    await t.test('a settled external report exposes the exact reason and explicit same-goal resume', async()=>{
      const g=goal();script=[progress('wait-external'),reply];const waiting=await run(g);
      assert.equal(waiting.state,'WAITING_DEPENDENCY');assert.equal(waiting.startedAttempts,1);assert.equal(script.length,0);
      assert.equal(waiting.externalWait,true);
      assert.equal(c.inspectGoal(g.goalId).externalWait,true);
      const attempt=waiting.attempts.at(-1), originally=c.store.one('SELECT data FROM goal_attempts WHERE id=?',attempt.attemptId).data;
      const changed=JSON.parse(originally);changed.result.cleanup='quarantined-native';
      c.store.run('UPDATE goal_attempts SET data=? WHERE id=?',JSON.stringify(changed),attempt.attemptId);
      try{assert.equal(c.inspectGoal(g.goalId).externalWait,false);}finally{c.store.run('UPDATE goal_attempts SET data=? WHERE id=?',originally,attempt.attemptId);}
      c.store.run("UPDATE runs SET phase='UNKNOWN' WHERE id=?",attempt.runId);
      try{assert.equal(c.inspectGoal(g.goalId).externalWait,false);}finally{c.store.run("UPDATE runs SET phase='SETTLED' WHERE id=?",attempt.runId);}
      let choices=0;script=[progress(),reply,verdict(),reply];
      const resumable=goalCommands({controller:c,locale:()=> 'ko',isCurrent:id=>id===g.conversationId,
        input:async()=>assert.fail('No new input required'),notice(){},resolve:async()=>({model:await selectControllerModel(profile,c)}),
        choose:async(title,rows)=>{choices++;assert.match(title,/외부 결과 기다리는 중/);assert.match(title,/Synthetic observable result/);
          const resume=uiText('ko','goal.resume');assert.ok(rows.includes(resume));return resume;},
      })[0];
      assert.equal(await resumable.run('',g.conversationId),'completed');assert.equal(choices,1);
      const after=await c.waitGoal(g.goalId);assert.equal(after.state,'COMPLETED',after.reason);assert.equal(after.startedAttempts,3);
      assert.equal(after.attempts[0].runId,attempt.runId);assert.equal(script.length,0);passed++;
    });
    await t.test('explicit reopening retains actual completion history and requires a new author and distinct review on the same Goal',async()=>{
      const g=goal();script=[progress(),reply,verdict(),reply];
      const completed=await run(g);assert.equal(completed.state,'COMPLETED',completed.reason);
      const {conversationId}=g,original=c.inspectConversation(conversationId),sourceRoot=path.join(root,'later-project');
      await fs.mkdir(sourceRoot);await c.registerProject({id:'Later',sourceRoot});
      c.setDraft({conversationId,expectedRevision:original.draft.revision,text:'Unsent next request'});
      const selected=await c.changeConversationProject({conversationId,expectedGeneration:original.generation,projectId:'Later'});
      assert.equal(c.inspectGoalReopen(g.goalId).eligible,false);
      const requestCount=requests.length;
      await c.close();
      const restored=await goalCommand('restore-scope',g.goalId,'--revision',String(completed.revision),'--generation',String(selected.generation));
      assert.equal(restored.projectId,null);assert.equal(restored.generation,selected.generation+1);
      c=await openController({installationHome:home});
      const current=c.inspectConversation(conversationId);
      assert.equal(current.workId,original.workId);assert.equal(current.historyRef,original.historyRef);
      assert.equal(current.draft.text,'Unsent next request');assert.equal(requests.length,requestCount);
      assert.deepEqual(c.inspectGoal(g.goalId),completed);
      const beforeRow=c.store.one('SELECT * FROM goals WHERE id=?',g.goalId),previousEvents=completed.events,
        preserved=Object.fromEntries(['goal_attempts','goal_reviews','runs','sources','conversation_results'].map(table=>[table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')])),count=requests.length;
      await c.close();
      const reopened = await goalCommand('reopen', g.goalId, '--revision', String(completed.revision),
        '--reason', 'Owner continues the same original objective after additional development');
      c=await openController({installationHome:home});
      assert.equal(reopened.state,'READY');assert.equal(reopened.goalId,g.goalId);assert.equal(reopened.revision,completed.revision+1);
      assert.equal(reopened.startedAttempts,completed.startedAttempts);assert.equal(reopened.turnLimit,completed.turnLimit);
      assert.equal(reopened.objective,completed.objective);assert.deepEqual(reopened.criteria,completed.criteria);assert.deepEqual(reopened.findings,completed.findings);
      assert.deepEqual(reopened.attempts,completed.attempts);assert.deepEqual(reopened.events.slice(0,previousEvents.length),previousEvents);assert.equal(reopened.acceptedReview,undefined);
      const event=reopened.events.find(e=>e.kind==='owner-reopen');assert.equal(event.data.previousData,beforeRow.data);assert.equal(JSON.parse(event.data.previousData).acceptedReview.runId,completed.acceptedReview.runId);
      for(const [table,rows]of Object.entries(preserved))assert.deepEqual(c.store.all('SELECT * FROM '+table+' ORDER BY rowid'),rows);
      assert.equal(requests.length,count,'Reopening starts no execution');
      await c.close();c=await openController({installationHome:home});assert.equal(c.inspectGoal(g.goalId).state,'READY');
      script=[progress(),reply,verdict(),reply];const fresh=await run(c.inspectGoal(g.goalId));assert.equal(fresh.state,'COMPLETED',fresh.reason);
      assert.ok(requests.slice(count).every(body => !JSON.stringify(body.messages).includes(event.data.reason)));
      assert.equal(fresh.startedAttempts,completed.startedAttempts+2);assert.deepEqual(fresh.attempts.slice(0,completed.attempts.length),completed.attempts);
      assert.notEqual(fresh.acceptedReview.runId,completed.acceptedReview.runId);assert.notEqual(fresh.reviewConversationId,completed.reviewConversationId);
      assert.equal(script.length,0);passed++;
    });
    await t.test('a consumed live owner direction remains attributed to the earlier definition after revision', async () => {
      const g = goal();
      let owner, review;
      script = [async body => {
        const view = c.inspectConversation(g.conversationId);
        owner = await c.queueConversationInput({ conversationId: g.conversationId, expectedGeneration: view.generation,
          text: 'Use the original blue theme', mode: 'steer' });
        return wireResponse('openai-completions', body.model, { text: 'PRIVATE_INTERRUPTED_DRAFT' });
      }];
      const held = await run(g);
      assert.equal(held.state, 'WAITING_INPUT', held.reason);
      assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', owner.inputId).state, 'CONSUMED');
      const revised = c.reviseGoal({ goalId: g.goalId, expectedRevision: held.revision, endpoint: 'response',
        objective: 'Explain the selected theme concisely', criteria: ['Account for the owner selection'], reason: 'Shorten the answer' });
      script = [progress(), reply, body => {
        review = body.messages;
        return wireResponse('openai-completions', body.model, verdict());
      }, reply];
      const done = await run(revised);
      assert.equal(done.state, 'COMPLETED', done.reason);
      assert.doesNotMatch(JSON.stringify(review), /PRIVATE_INTERRUPTED_DRAFT/);
      const prompt = review.find(m => m.role === 'user').content;
      const text = typeof prompt === 'string' ? prompt : prompt.filter(p => p.type === 'text').map(p => p.text).join('');
      const { ownerInputs } = JSON.parse(text.split('Evidence capsule:\n')[1]);
      assert.deepEqual(ownerInputs.inputs.map(i => [i.inputId, i.text, i.matchesCurrentDefinition]),
        [[owner.inputId, 'Use the original blue theme', false]]);
      assert.equal(script.length, 0);
      passed++;
    });
    await t.test('cancel retires the exact unsent generated turn and keeps the next owner request', async () => {
      for (const restore of [false, true]) {
        requestLimit = requests.length + 2; // One author response, then one fresh owner response.
        const g = goal(), cid = g.conversationId;
        script = [body => {
          const work = c.inspectConversation(cid).workId;
          c.store.run("UPDATE budgets SET lim=consumed+reserved WHERE lineage=? AND kind='execution'", work);
          return wireResponse('openai-completions', body.model, reply);
        }];
        const blocked = await run(g), inputId = blocked.pendingInputId;
        assert.equal(blocked.state, 'BLOCKED');
        assert.match(blocked.reason, /allowance exhausted/);
        assert.equal(blocked.startedAttempts, 1);
        const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', inputId);
        const generated = input(), source = c.store.one('SELECT * FROM sources WHERE id=?', generated.source);
        assert.equal(generated.state, 'QUEUED');
        assert.equal(JSON.parse(source.origin).kind, 'goal-continuation');
        const work = generated.work, spent = c.inspectWorkAllowance(work), before = requests.length;
        // An unreadable direction cannot authorize withdrawal. Restoring the
        // original gives the next host the same evidence as a prior cancellation.
        const direction = c.store.one('SELECT data FROM conversation_directions WHERE source=?', generated.source);
        if (restore) c.store.run("UPDATE conversation_directions SET data='{}' WHERE source=?", generated.source);
        const owner = await c.queueConversationInput({ conversationId: cid, expectedGeneration: generated.generation,
          text: 'Discuss a new change', mode: 'idle' });
        const cancelled = await c.pauseGoal({ goalId: g.goalId, expectedRevision: blocked.revision, reason: 'Stop coordination', cancel: true });
        assert.equal(cancelled.state, 'CANCELLED');
        assert.equal(input().state, restore ? 'QUEUED' : 'CANCELLED');
        assert.deepEqual(c.inspectWorkAllowance(work), spent);
        c.extendWorkAllowance({ expected: spent, kind: 'execution', additional: 2, reason: 'Continue ordinary work' });
        if (restore) {
          const allowance = c.inspectWorkAllowance(work), model = await selectControllerModel(profile, c);
          await assert.rejects(c.runConversation({ conversationId: cid, initialInputId: inputId, model }), /original active goal/);
          assert.deepEqual(c.inspectWorkAllowance(work), allowance);
          c.store.run('UPDATE conversation_directions SET data=? WHERE source=?', direction.data, generated.source);
          await c.close();
          c = await openController({ installationHome: home }, { managementOnly: true });
          assert.equal(input().state, 'QUEUED');
        }
        await c.close();
        c = await openController({ installationHome: home });
        assert.equal(input().state, 'CANCELLED');
        assert.deepEqual(c.store.one('SELECT * FROM sources WHERE id=?', generated.source), source);
        const retained = c.inspectGoal(g.goalId);
        assert.equal(retained.pendingInputId, null);
        assert.deepEqual(retained.attempts, blocked.attempts);
        assert.equal(retained.events.filter(event => event.kind === 'continuation-withdrawn').length, 1);
        assert.deepEqual(c.inspectConversationInputs(cid).map(i => i.inputId), [owner.inputId]);
        const model = await selectControllerModel(profile, c);
        await assert.rejects(c.runConversation({ conversationId: cid, initialInputId: inputId, model }), /No queued/);
        assert.equal(requests.length, before);
        script = [reply];
        assert.equal((await c.runConversation({ conversationId: cid, initialInputId: owner.inputId, model })).status, 'delivered');
        assert.equal(requests.length, before + 1);
        assert.equal(requests.length, requestLimit);
        const prompt = JSON.stringify(requests.at(-1).messages);
        assert.match(prompt, /Discuss a new change/);
        assert.doesNotMatch(prompt, /Continue the retained goal\./);
      }
      passed++;
    });
    await t.test('ending coordination retires only the settled retry of an interrupted automatic author', async () => {
      for (const route of ['running', 'older cancellation', 'refused resume']) {
        const g = goal(), cid = g.conversationId, entered = Promise.withResolvers();
        requestLimit = requests.length + 2;
        script = [reply, (_body, init) => new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Owner stop', 'AbortError')), { once: true });
          entered.resolve();
        })];
        const running = run(g);
        await Promise.race([entered.promise, running.then(() => assert.fail('Automatic turn did not start'))]);
        const stop = cancel => c.pauseGoal({ goalId: g.goalId, expectedRevision: c.inspectGoal(g.goalId).revision,
          reason: 'End automatic work', cancel });
        let joined = await stop(route === 'running');
        await running;
        assert.equal(joined.startedAttempts, 2);
        const last = joined.attempts.at(-1), { initialInputId, workId, runId } = last.data.identity;
        const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', initialInputId);
        let spent = c.inspectWorkAllowance(workId);
        assert.equal(last.data.result.status, 'interrupted');
        assert.equal(JSON.parse(input().data).interruptedRun, runId);
        if (route === 'older cancellation') {
          assert.equal(joined.state, 'PAUSED');
          assert.equal(input().state, 'QUEUED');
          await c.close();
          c = await openController({ installationHome: home });
          // An uncertain delivery must stay held even when the owner cancels.
          c.store.run("UPDATE conversation_inputs SET state='RECONCILIATION_REQUIRED' WHERE id=?", initialInputId);
          await stop(true);
          assert.equal(input().state, 'RECONCILIATION_REQUIRED');
          // Restore the original to exercise an older host's retained cancellation.
          c.store.run("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?", initialInputId);
        } else {
          if (route === 'refused resume') {
            const model = await selectControllerModel(profile, c);
            assert.throws(() => c.startGoal({ goalId: g.goalId, expectedRevision: joined.revision,
              reconcileInputId: joined.attempts[0].inputId, model }), /no longer pending/);
            assert.deepEqual(c.inspectGoal(g.goalId), joined);
            c.store.run("UPDATE budgets SET lim=consumed+reserved WHERE lineage=? AND kind='execution'", workId);
            spent = c.inspectWorkAllowance(workId);
            joined = await run(joined);
            assert.equal(joined.state, 'BLOCKED');
            assert.match(joined.reason, /allowance exhausted/);
            assert.equal(joined.pendingInputId, initialInputId);
            await stop(true);
          }
          assert.equal(input().state, 'CANCELLED');
        }
        await c.close();
        c = await openController({ installationHome: home });
        const retained = c.inspectGoal(g.goalId);
        assert.equal(retained.state, 'CANCELLED');
        assert.equal(retained.pendingInputId, null);
        assert.deepEqual(retained.attempts, joined.attempts);
        assert.deepEqual(c.inspectWorkAllowance(workId), spent);
        assert.equal(input().state, 'CANCELLED');
        assert.equal(JSON.parse(input().data).interruptedRun, runId);
        assert.equal(retained.events.filter(event => event.kind === 'continuation-retry-retired' && event.data.runId === runId).length, 1);
        assert.deepEqual(c.inspectConversationInputs(cid), []);
        assert.deepEqual(c.inspectGoalCreation(cid), { hold: null });
        assert.equal(c.createGoal({ endpoint: 'response', conversationId: cid, objective: 'Explain the new change',
          criteria: ['Identify its effect'] }).state, 'READY');
        assert.equal(requests.length, requestLimit);
      }
      passed++;
    });

    await t.test('the original generated request can end after a later owner steer and another admission', async () => {
      const g = goal(), cid = g.conversationId;
      let owner, stopping;
      requestLimit = requests.length + 3;
      const stop = cancel => c.pauseGoal({ goalId: g.goalId, expectedRevision: c.inspectGoal(g.goalId).revision,
        reason: 'Owner stop', cancel });
      const unsubscribe = c.subscribeInteraction(event => {
        if (event.type === 'input-consumed' && event.conversationId === cid && owner && !stopping)
          stopping = stop(false);
      });
      script = [reply, async body => {
        owner = await c.queueConversationInput({ conversationId: cid, expectedGeneration: c.inspectConversation(cid).generation,
          text: 'Keep the earlier decision', mode: 'steer' });
        return wireResponse('openai-completions', body.model, reply);
      }];
      try { await run(g); } finally { unsubscribe(); }
      const paused = await stopping;
      assert.equal(paused.state, 'PAUSED');
      const original = paused.attempts.at(-1).data.identity;
      const direction = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', owner.inputId);
      const preserved = direction();
      assert.equal(preserved.state, 'CONSUMED');
      script = [body => {
        stopping = stop(true);
        return wireResponse('openai-completions', body.model, reply);
      }];
      await run(paused);
      const cancelled = await stopping, latest = cancelled.attempts.at(-1).data.identity;
      assert.equal(cancelled.startedAttempts, 3);
      assert.equal(latest.initialInputId, original.initialInputId);
      assert.equal(latest.directionRevision, original.directionRevision + 1);
      assert.deepEqual(direction(), preserved);
      assert.deepEqual(c.inspectGoalCreation(cid), { hold: null });
      assert.equal(requests.length, requestLimit);
      passed++;
    });

    await t.test('a stop from a generated input notification cannot launch another author or reviewer', async t => {
      const calls = t.mock.method(c.goals.h, 'run');
      for (const review of [false, true]) {
        requestLimit = requests.length + (review ? 2 : 1); // Only the original author can run.
        const g = goal(), before = calls.mock.callCount();
        let stopping, queued, recorded;
        const unsubscribe = c.subscribeInteraction(event => {
          if (event.type !== 'input-queued') return;
          const { inputId, sourceId } = event.data;
          const source = c.store.one('SELECT origin FROM sources WHERE id=?', sourceId);
          if (JSON.parse(source.origin).kind !== 'goal-continuation') return;
          const active = c.inspectGoal(g.goalId);
          queued = inputId;
          recorded = review ? c.store.one('SELECT input FROM goal_reviews WHERE goal=?', g.goalId)?.input : active.pendingInputId;
          stopping = c.pauseGoal({ goalId: g.goalId, expectedRevision: active.revision, reason: 'Stop before the next turn', cancel: true });
        });
        try {
          script = review ? [progress(), reply] : [reply];
          await run(g);
          assert.ok(queued);
          assert.equal(recorded, queued);
          assert.equal((await stopping).state, 'CANCELLED');
          assert.equal(calls.mock.callCount(), before + 1);
          assert.equal(requests.length, requestLimit);
          assert.deepEqual(c.inspectConversationInputs(g.conversationId), []);
          if (review) {
            const cid = c.inspectGoal(g.goalId).reviewConversationId;
            assert.deepEqual(c.inspectConversationInputs(cid), []);
            assert.equal(c.store.one('SELECT state FROM goal_reviews WHERE conversation=?', cid).state, 'WITHDRAWN');
            await c.archiveConversation({ conversationId: cid, expectedGeneration: 0 });
            assert.equal(c.inspectConversation(cid).archived, true);
          }
          assert.equal(script.length, 0);
        } finally { unsubscribe(); }
      }
      passed++;
    });
    await t.test('a paused review keeps its capsule until replacement, never withdrawing an owner input or an unverifiable request', async () => {
      const sourceRoot = path.join(root, 'review-project');
      await fs.mkdir(sourceRoot);
      await c.registerProject({ id: 'Review', sourceRoot });
      for (const action of ['resume', 'revise', 'restore']) {
        const g = goal();
        requestLimit = requests.length + 2;
        script = [progress(), reply];
        let stopping;
        const unsubscribe = c.subscribeInteraction(event => {
          if (event.type === 'input-queued' && c.store.one('SELECT id FROM goal_reviews WHERE goal=?', g.goalId))
            stopping = c.pauseGoal({ goalId: g.goalId, expectedRevision: c.inspectGoal(g.goalId).revision, reason: 'Pause before review' });
        });
        try { await run(g); } finally { unsubscribe(); }
        const paused = await stopping, cid = paused.reviewConversationId;
        const review = c.store.one('SELECT * FROM goal_reviews WHERE conversation=?', cid);
        const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', review.input);
        const queued = input(), source = c.store.one('SELECT * FROM sources WHERE id=?', queued.source);
        assert.equal(paused.state, 'PAUSED');
        assert.equal(queued.state, 'QUEUED');
        await c.close();
        c = await openController({ installationHome: home });
        assert.deepEqual(input(), queued);
        const control = { goalId: g.goalId, expectedRevision: paused.revision, reason: 'Reconsider the original request' };
        if (action === 'restore') {
          c.store.run("UPDATE conversation_inputs SET text=text || 'changed' WHERE id=?", review.input);
          const changed = input();
          assert.equal((await c.pauseGoal({ ...control, cancel: true })).state, 'CANCELLED');
          assert.deepEqual(input(), changed);
          assert.deepEqual(c.store.one('SELECT * FROM goal_reviews WHERE id=?', review.id), review);
          // Restore exactly the queued row an earlier host could leave behind.
          c.store.run('UPDATE conversation_inputs SET text=? WHERE id=?', queued.text, review.input);
          await c.close();
          c = await openController({ installationHome: home }, { managementOnly: true });
          assert.deepEqual(input(), queued);
          await c.close();
          c = await openController({ installationHome: home });
          assert.equal(input().state, 'CANCELLED');
          await c.close();
          c = await openController({ installationHome: home, runtimeProfile: {
            dockerBinary: '/usr/bin/false', dockerContext: 'NEVER_EXECUTE_REVIEW', image: 'sha256:' + '0'.repeat(64)
          } });
        } else if (action === 'resume') {
          requestLimit = requests.length + 4;
          script = [progress(), reply, verdict(), reply];
          const completed = await run(paused);
          assert.equal(completed.state, 'COMPLETED', completed.reason);
          assert.notEqual(completed.reviewConversationId, cid);
          assert.equal(completed.startedAttempts, 3);
          assert.equal(requests.length, requestLimit);
          assert.deepEqual(c.inspectConversationInputs(cid), []);
          requestLimit = requests.length + 2;
          script = [progress('need-owner'), reply];
          const next = await run(c.createGoal({ endpoint: 'response', conversationId: cid, objective: 'Discuss the proposal',
            criteria: ['Explain the evidence'] }));
          assert.equal(next.state, 'WAITING_INPUT', next.reason);
        } else {
          const owner = await c.queueConversationInput({ conversationId: cid, expectedGeneration: 0, text: 'Keep this separate question', mode: 'idle' });
          const original = c.store.one('SELECT * FROM conversation_inputs WHERE id=?', owner.inputId);
          assert.ok(original);
          c.reviseGoal({ ...control, objective: 'Explain the next result', criteria: ['Keep the earlier evidence'], endpoint: 'response' });
          assert.deepEqual(c.inspectConversationInputs(cid).map(row => row.inputId), [owner.inputId]);
          assert.deepEqual(c.store.one('SELECT * FROM conversation_inputs WHERE id=?', owner.inputId), original);
          requestLimit = requests.length + 1;
          script = [reply];
          assert.equal((await c.runConversation({ conversationId: cid, initialInputId: owner.inputId,
            model: await selectControllerModel(profile, c) })).status, 'delivered');
        }
        if (action === 'restore') {
          const selected = await c.changeConversationProject({ conversationId: cid, expectedGeneration: 0, projectId: 'Review' });
          const reviewOnly = e => e.code === 'GOAL_REVIEW_CONVERSATION';
          assert.throws(() => c.inspectConversationChangeStart(cid), reviewOnly);
          const model = await selectControllerModel(profile, c);
          await assert.rejects(async () => c.startConversationChange({ conversationId: cid, projectId: 'Review',
            expectedGeneration: selected.generation, expectedModelRevision: c.getConversationModelChoice(cid).revision,
            request: 'Start an independent change', model }), reviewOnly);
          assert.equal(c.inspectConversation(cid).workId, null);
          const clone = await c.forkConversation({ kind: 'clone', conversationId: cid, expectedGeneration: selected.generation,
            expectedModelRevision: c.getConversationModelChoice(cid).revision });
          const data = JSON.parse(c.store.one('SELECT data FROM conversation_state WHERE conversation=?', clone.conversationId).data);
          assert.deepEqual(data.contextOrigin.delegationCeiling, { projectIds: ['Review'], maxAssignments: 0, rootWorkId: null });
        } else {
          const work = JSON.parse(c.store.one('SELECT data FROM works WHERE id=?', c.inspectConversation(cid).workId).data);
          assert.equal(work.ownerRootActivation, undefined);
          assert.equal(work.delegation.maxAssignments, 0);
        }
        assert.equal(input().state, 'CANCELLED');
        assert.equal(input().text, queued.text);
        assert.deepEqual(c.store.one('SELECT * FROM sources WHERE id=?', queued.source), source);
        assert.deepEqual({ ...c.store.one('SELECT * FROM goal_reviews WHERE id=?', review.id) }, { ...review, state: 'WITHDRAWN' });
        assert.equal(c.inspectGoal(g.goalId).events.filter(e => e.kind === 'review-request-withdrawn' && e.data.inputId === queued.id).length, 1);
      }
      passed++;
    });
    await t.test('a refused retry of the admitted owner start preserves it on revision and cancellation', async () => {
      for (const edit of [false, true]) {
        const g = goal(1), goalId = g.goalId, entered = Promise.withResolvers();
        requestLimit = requests.length + 1;
        script = [(_body, init) => new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Owner stop', 'AbortError')), { once: true });
          entered.resolve();
        })];
        const running = run(g);
        await Promise.race([entered.promise, running.then(() => assert.fail('Owner turn did not start'))]);
        const stop = cancel => c.pauseGoal({ goalId, expectedRevision: c.inspectGoal(goalId).revision, reason: 'Owner stop', cancel });
        const paused = await stop(false);
        await running;
        const { initialInputId, workId } = paused.attempts[0].data.identity;
        const input = () => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', initialInputId);
        const admitted = input(), allowance = c.inspectWorkAllowance(workId);
        assert.equal(admitted.work, workId);
        assert.equal(admitted.state, 'QUEUED');
        assert.equal(JSON.parse(admitted.data).ownerGoalStart.goalId, goalId);
        if (!edit) {
          await c.close();
          await assert.rejects(goalCommand('run', goalId, '--revision', String(paused.revision),
            '--input', initialInputId, '--model-profile', path.join(root, 'must-not-read')), error => {
            assert.equal(error.code, 2);
            assert.deepEqual(JSON.parse(error.stdout), { ...paused, pendingConversationInputIds: [initialInputId] });
            assert.match(paused.turnGuidance, /at least two/i);
            return true;
          });
          c = await openController({ installationHome: home });
          assert.deepEqual(c.inspectGoal(goalId), paused);
          assert.deepEqual(input(), admitted);
          assert.deepEqual(c.inspectWorkAllowance(workId), allowance);
        }
        c.startGoal({ goalId, expectedRevision: paused.revision, reconcileInputId: initialInputId,
          model: await selectControllerModel(profile, c) });
        const refused = await c.waitGoal(goalId);
        assert.equal(refused.state, 'BUDGET_EXHAUSTED');
        assert.equal(refused.pendingInputId, initialInputId);
        await c.close();
        c = await openController({ installationHome: home });
        if (edit) {
          const revised = c.reviseGoal({ goalId, expectedRevision: c.inspectGoal(goalId).revision, endpoint: 'response',
            objective: 'Explain the next result', criteria: g.criteria, reason: 'Adjust the request' });
          assert.equal(revised.state, 'READY');
          assert.equal(revised.pendingInputId, initialInputId);
        }
        const ended = await stop(true);
        assert.equal(ended.state, 'CANCELLED');
        assert.equal(ended.startedAttempts, 1);
        assert.deepEqual(ended.attempts, refused.attempts);
        assert.equal(ended.events.some(e => e.kind === 'owner-start-withdrawn'), false);
        assert.deepEqual(input(), admitted);
        assert.deepEqual(c.inspectWorkAllowance(workId), allowance);
        assert.equal(requests.length, requestLimit);
      }
      passed++;
    });

    await t.test('a clean interruption preserves the earlier turn and yields to the live owner message after restart', async () => {
      for (const [mode, initial, escape] of [
        ['steer', 'automatic', false], ['follow-up', 'automatic', false], ['steer', 'automatic', true],
        ['steer', 'start', false], ['follow-up', 'answer', true]
      ]) {
        const recorded = initial !== 'automatic';
        const g = goal(6), goalId = g.goalId, conversationId = g.conversationId, entered = Promise.withResolvers();
        requestLimit = requests.length + (initial === 'start' ? 1 : initial === 'answer' ? 3 : 2);
        const hold = (_body, init) => new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Pause', 'AbortError')), { once: true });
          entered.resolve();
        });
        const inspect = () => c.inspectGoal(goalId);
        const answer = 'Include a keyboard guide in the result';
        const begin = async () => {
          if (initial !== 'answer') {
            script = recorded ? [hold] : [reply, hold];
            return run(g);
          }
          script = [progress('need-owner'), reply];
          assert.equal((await run(g)).state, 'WAITING_INPUT');
          const receipt = await c.queueConversationInputWithContext({
            conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text: answer, mode: 'idle'
          }, undefined, 'retain', false, c.inspectGoalOwnerInput(conversationId));
          script = [hold];
          c.startGoal({ goalId, expectedRevision: inspect().revision, reconcileInputId: receipt.inputId, model: await selectControllerModel(profile, c) });
          return c.waitGoal(goalId);
        };
        const running = begin();
        await Promise.race([entered.promise, running.then(() => assert.fail('Author did not start'))]);
        const text = 'Retain the turquoise panel and its keyboard shortcuts';
        const owner = await c.queueConversationInput({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text, mode });
        if (escape) await c.interruptConversation({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation });
        else await c.pauseGoal({ goalId, expectedRevision: inspect().revision, reason: 'Check my pending correction' });
        await running;
        await c.close();
        c = await openController({ installationHome: home });
        const stopped = inspect(), last = stopped.attempts.at(-1);
        const resume = async inputId => {
          c.startGoal({ goalId, expectedRevision: inspect().revision, reconcileInputId: inputId, model: await selectControllerModel(profile, c) });
          return c.waitGoal(goalId);
        };
        await assert.rejects(resume(owner.inputId), /explicit reconciliation/);
        assert.deepEqual(inspect(), stopped);
        const retry = stopped.skippableRetry;
        assert.equal(stopped.state, escape ? 'WAITING_INPUT' : 'PAUSED');
        assert.equal(retry?.inputId, last.inputId);
        assert.equal(!!retry.recordedOwner, recorded);
        assert.equal(retry.ownerInputId, owner.inputId);
        const control = { goalId, expectedRevision: stopped.revision, fingerprint: retry.fingerprint };
        const input = id => c.store.one('SELECT * FROM conversation_inputs WHERE id=?', id);
        const held = input(owner.inputId), earlier = input(last.inputId), allowance = c.inspectWorkAllowance(held.work);
        await assert.rejects(c.skipGoalRetry({ ...control, fingerprint: '0'.repeat(64) }), /changed/);
        c.store.run("UPDATE conversation_inputs SET state='RECONCILIATION_REQUIRED' WHERE id=?", held.id);
        assert.equal(inspect().skippableRetry, undefined);
        await assert.rejects(c.skipGoalRetry(control), /changed/);
        c.store.run("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?", held.id);
        const record = c.store.one('SELECT data FROM runs WHERE id=?', last.runId).data;
        c.store.run("UPDATE conversation_inputs SET data='{}' WHERE id=?", held.id);
        assert.equal(inspect().skippableRetry, undefined, 'a routed message needs proof of clearing');
        c.store.run("UPDATE runs SET data=json_remove(data,'$.routedInputs') WHERE id=?", last.runId);
        assert.ok(inspect().skippableRetry, 'a pause during preparation can stop before routing');
        await assert.rejects(c.skipGoalRetry(control), /changed/);
        c.store.run('UPDATE conversation_inputs SET data=? WHERE id=?', held.data, held.id);
        assert.equal(inspect().skippableRetry, undefined, 'a clear needs its original route');
        c.store.run('UPDATE runs SET data=? WHERE id=?', record, last.runId);
        assert.deepEqual(input(earlier.id), earlier);
        if (recorded) {
          const history = c.inspectConversation(conversationId).historyRef;
          await fs.rename(history, history + '.offline');
          await assert.rejects(c.skipGoalRetry(control), error => error.code === 'GOAL_RETRY_DELIVERY_UNAVAILABLE');
          await fs.rename(history + '.offline', history);
          assert.deepEqual(inspect(), stopped);
          c.store.run("UPDATE runs SET data=json_remove(data,'$.nativeInputObserved') WHERE id=?", last.runId);
          assert.equal(inspect().skippableRetry, undefined);
          c.store.run('UPDATE runs SET data=? WHERE id=?', record, last.runId);
          if (initial === 'answer') {
            const prior = stopped.attempts[0].runId;
            const original = c.store.one('SELECT data FROM runs WHERE id=?', prior).data;
            c.store.run("UPDATE runs SET data=json_remove(data,'$.nativeCheckpoint') WHERE id=?", prior);
            assert.equal(inspect().skippableRetry, undefined, 'a missing prefix must not admit an older identical request');
            c.store.run("UPDATE runs SET data=json_set(?,'$.nativeCheckpoint.sha256',?) WHERE id=?", original, '0'.repeat(64), prior);
            await assert.rejects(c.skipGoalRetry(control), /changed/);
            await assert.rejects(c.skipGoalRetry({ ...control, fingerprint: inspect().skippableRetry.fingerprint }),
              error => error.code === 'GOAL_RETRY_DELIVERY_UNAVAILABLE');
            c.store.run('UPDATE runs SET data=? WHERE id=?', original, prior);
            assert.deepEqual(inspect(), stopped);
          }
          assert.deepEqual(input(earlier.id), earlier);
          assert.deepEqual(input(held.id), held);
        }
        if (mode === 'follow-up') {
          await c.close();
          const observed = await goalCommand('inspect', goalId);
          assert.deepEqual(observed.skippableRetry, retry);
          const pending = () => inspectOrManage('conversation', 'inputs', conversationId);
          const pair = await pending();
          assert.deepEqual(pair.map(p => p.inputId), [earlier.id, held.id]);
          assert.ok(pair.every(p => p.goalId === goalId && p.explanation.includes('goal inspect --goal ' + goalId)));
          assert.equal(pair[1].text, text);
          assert.equal(pair[1].state, 'QUEUED');
          const refusedResume = (revision, code, ...selection) => assert.rejects(
            goalCommand('resume', goalId, '--revision', String(revision), '--model-profile', path.join(root, 'unavailable'), ...selection),
            error => error.code === 2 && error.stderr.includes(code) && error.stderr.includes('conversation inputs --conversation ' + conversationId));
          await refusedResume(observed.revision, 'GOAL_INPUT_UNRESOLVED', '--input', held.id);
          assert.deepEqual(await pending(), pair);
          const args = ['--revision', String(observed.revision), '--fingerprint'];
          await assert.rejects(goalCommand('skip-retry', goalId, ...args, 'short'), /skippableRetry/);
          const skipped = await goalCommand('skip-retry', goalId, ...args, observed.skippableRetry.fingerprint);
          await refusedResume(skipped.revision, 'GOAL_INPUT_CHANGED', '--input', earlier.id);
          await refusedResume(skipped.revision, 'GOAL_INPUT_REQUIRED');
          assert.deepEqual((await pending()).map(p => p.inputId), [held.id]);
          c = await openController({ installationHome: home });
          assert.deepEqual(inspect(), skipped);
        } else {
          const label = key => uiText('ko', 'goal.' + key);
          const actionKey = recorded ? 'keepRecorded' : 'skipRetry';
          const steps = [actionKey, 'backToOverview', actionKey, actionKey + 'Confirm', 'close'];
          const command = goalCommands({
            controller: c, locale: () => 'ko', isCurrent: id => id === conversationId, notice() {},
            inputs: async () => assert.fail('No input selected'), show: async () => assert.fail('No resume selected'),
            resolve: async () => assert.fail('Recovery cannot start work'),
            choose: async (title, rows) => {
              const action = steps.shift();
              if (action === actionKey) {
                assert.deepEqual(inspect(), stopped);
                assert.equal(rows[1], label('inspectInputs'));
                assert.ok(!rows.includes(label('resume')));
              } else if (action === 'close') {
                assert.ok(rows.includes(label('resume')));
                assert.ok(!rows.includes(label(actionKey)));
              } else {
                assert.equal(title, label(actionKey + 'Scope'));
                assert.equal(rows[0], label('backToOverview'));
              }
              assert.ok(rows.includes(label(action)));
              return label(action);
            }
          })[0];
          await command.run('', conversationId);
          assert.deepEqual(steps, []);
        }
        const kept = inspect();
        assert.equal(kept.state, stopped.state);
        assert.equal(kept.skippableRetry, undefined);
        assert.equal(kept.revision, stopped.revision + 1);
        assert.deepEqual(kept.attempts, stopped.attempts);
        assert.deepEqual(kept.findings, stopped.findings);
        assert.equal(kept.events.filter(e => e.kind === 'owner-skip-retry').length, 1);
        assert.equal(input(earlier.id).state, recorded ? 'CONSUMED' : 'CANCELLED');
        assert.equal(input(earlier.id).text, earlier.text);
        assert.deepEqual(input(held.id), held);
        assert.deepEqual(c.inspectWorkAllowance(held.work), allowance);
        await assert.rejects(c.skipGoalRetry(control), /revision/);
        assert.equal(requests.length, requestLimit);
        await c.close();
        c = await openController({ installationHome: home });
        assert.deepEqual(c.pendingGoalInput(goalId).map(p => p.inputId), [owner.inputId]);
        await assert.rejects(resume(undefined), /Explicit --input/);
        requestLimit += 4;
        script = [progress(), reply, verdict(), reply];
        const complete = await resume(owner.inputId);
        assert.equal(complete.state, 'COMPLETED', complete.reason);
        assert.equal(complete.startedAttempts, initial === 'start' ? 3 : 4);
        assert.equal(complete.attempts.at(-2).inputId, held.id);
        assert.equal(input(held.id).state, 'CONSUMED');
        for (const body of [requests.at(-4), requests.at(-2)]) {
          const messages = JSON.stringify(body.messages);
          assert.ok(messages.includes(text));
          assert.ok(messages.includes(initial === 'answer' ? answer : g.objective));
        }
        assert.equal(requests.length, requestLimit);
      }
      passed++;
    });

    await t.test('normal close retains unstarted goals; management reopening does not dispatch', async () => {
      const g = goal(); await c.close(); c = await openController({ installationHome: home }, { managementOnly: true });
      const result = c.inspectGoal(g.goalId); assert.equal(result.state, 'READY'); assert.equal(result.startedAttempts, 0);
      assert.throws(() => c.createGoal({endpoint:'response', conversationId: g.conversationId, objective: 'duplicate', criteria: ['duplicate'] }), /without an unfinished goal/); passed++;
    });
    assert.equal(passed, 31, 'all selected causal cases passed');
    success = true;
  } finally {
    await c?.close(); globalThis.fetch = oldFetch;
    if (oldTemp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = oldTemp;
    if (success) await fs.rm(root, { recursive: true, force: true }); else console.error('Preserved goal fixture: ' + root);
  }
});
