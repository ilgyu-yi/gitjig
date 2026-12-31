import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { selectControllerModel } from '../../dist/cli/selected-model.js';
import { wireResponse } from '../pi/provider-wire-fixture.mjs';
import { scripted, withValueCases } from './effect-fixture.mjs';
import {configuredRuntimeProfile, runtimeFixtureHome} from '../runtime/profile.mjs';

test('goal completion with the original governed result', async t => {
  // Pi uses one artifact root per process. Each case owns its goal and assignment.
  const {root, home} = await runtimeFixtureHome(t, 'goal-governed-');
  t.after(async () => {
    if (t.passed) await fs.rm(root, {recursive:true, force:true});
    else t.diagnostic('Preserved goal governed fixture: ' + root);
  });
  const source = path.join(root, 'source'), authPath = path.join(root, 'auth.json'), profile = path.join(root, 'model.json');
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, 'notes.md'), 'Consumer contract\n');
  await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
  await fs.writeFile(path.join(source, 'check.cjs'), withValueCases(
    "console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n"));
  await fs.writeFile(authPath, JSON.stringify({ openrouter: { type: 'api_key', key: 'DUMMY-GOAL-GOVERNED' } }), { mode: 0o600 });
  await fs.writeFile(profile, JSON.stringify({ provider: 'openrouter', modelId: 'openai/gpt-4.1-mini',
    native: { kind: 'pi-stored', credentialType: 'api_key', authPath } }), { mode: 0o600 });

  for (const [scenario, description] of [
    ['changed', 'goal consumes actual governed evidence and refuses a changed original obligation'],
    ['resume', 'a paused goal rechecks its original assignment after a policy change without another owner message'],
    ['follow-up', 'a later goal resumes after sending a correction and reviews the original assignment']
  ]) await t.test(description, {timeout:60000}, async () => {
    const policyOnly = scenario !== 'changed', followUp = scenario === 'follow-up';
    const accepted = Promise.withResolvers();
    let next, resumeWait = false, sawReentry = false;
    const oldFetch = globalThis.fetch, roles = [], rechecked = [], producer = scripted(undefined, info => {
      roles.push(info.role);
      if (followUp && correction) {
        const { delegatingOwnerSource, sourceInputChain, requirementSourceIds } = info.body.context;
        const source = sourceInputChain.find(i => i.sourceOrigin === 'agent-governed-reentry')?.source;
        const definition = delegatingOwnerSource.reentryGoals?.find(goal => goal.sources.includes(source));
        rechecked.push({role: info.role, definition, source, cited: requirementSourceIds.includes(source)});
      }
    });
    let c, correction, calls = 0, release, entered, evidenceCalls = 0, actualEvidence;
    const held = new Promise(resolve => { release = resolve; }), ready = new Promise(resolve => { entered = resolve; });
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://openrouter.ai/api/v1/chat/completions'); assert.ok(++calls <= 40);
      const body = JSON.parse(init.body);
      const texts = body.messages.filter(x => x.role === 'user').map(x => typeof x.content === 'string' ? x.content :
        x.content.filter(v => v.type === 'text').map(v => v.text).join(''));
      const first = texts[0], last = body.messages.at(-1), latest = texts.at(-1);
      const tool = (name, args) => wireResponse('openai-completions', body.model, { tool: { name, arguments: args } });
      if (body.tools.some(x => x.function.name === 'goal_review')) {
        if (followUp && correction && last.role !== 'tool') {
          assert.ok(first.includes('"goalReentry"') && first.includes(correction.id));
          sawReentry = true;
        }
        entered();
        await held;
        if (last.role === 'tool') return wireResponse('openai-completions', body.model, { text: 'Independent assessment recorded.' });
        return tool('goal_review', { verdict: 'pass', reason: correction ? 'Rechecked the governed result' : 'Attempted stale governed completion',
          findings: [], resolvedFindingIds: [] });
      }
      if (first.startsWith('Perform the assigned ')) {
        const result = await producer.definition.streamSimple({ api: 'openai-completions', provider: 'openrouter', id: body.model },
          { messages: [{ role: 'user', content: [{ type: 'text', text: first }] }] }).result();
        const call = result.content.find(x => x.type === 'toolCall');
        return call ? tool(call.name, call.arguments) :
          wireResponse('openai-completions', body.model, { text: result.content.find(x => x.type === 'text').text });
      }
      if (latest.startsWith('Explicitly resumed authorized dependency outcomes')) {
        if (last.role === 'tool') return wireResponse('openai-completions', body.model, { text: 'Original governed assignment reached review ready with real checks' });
        return tool('goal_progress', { disposition: 'propose-completion', plan: 'Verify actual governed result',
          nextAction: 'Independent completion assessment', reason: 'Original workflow reported its current endpoint', resultIds: [] });
      }
      if (resumeWait) return tool('conversation_wait', { resultHandles: [correction.id] });
      if (correction && last.role !== 'tool') {
        if (followUp) assert.deepEqual(c.goalCore.links(next.goalId), [], 'a previous task in this conversation is not yet attributed');
        return tool('conversation_status', {conversationId: correction.target});
      }
      if (correction && last.role === 'tool') {
        const status = JSON.parse(last.content);
        if (status.assignments) {
          const task = status.assignments.find(entry => entry.assignmentId === correction.id);
          const { assignmentId, conversationId, observedDirectionRevision, projectId, operation } = task.reentry;
          return tool('conversation_assign', { assignmentId, conversationId, observedDirectionRevision, projectId, operation,
            instructions: 'Recheck export 3 with the existing checker under the current project protection.', resultDependency: true });
        }
        assert.equal(status.assignmentId, correction.id);
        assert.equal(status.accepted, true);
        if (followUp) return new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Owner pause', 'AbortError')), {once:true});
          accepted.resolve();
        });
      }
      if (last.role === 'tool') return tool('conversation_wait', { resultHandles: [JSON.parse(last.content).assignmentId] });
      return tool('conversation_assign', { projectId: 'P', operation: 'change',
        instructions: 'Consumer must export3 using its existing simple implementation.', resultDependency: true });
    };
    try {
      const open = () => openController({installationHome:home, runtimeProfile:configuredRuntimeProfile(),
        interactionDelegation:{projectIds:['P'], maxAssignments:policyOnly ? 1 : 2}});
      c = await open();
      if (!c.listProjects().some(project => project.id === 'P')) await c.registerProject({ id: 'P', sourceRoot: source });
      const original = c.changeCore.currentEvidence.bind(c.changeCore);
      c.changeCore.currentEvidence = async work => {
        const value = await original(work);
        evidenceCalls++;
        actualEvidence = value;
        return value;
      };
      const parent = c.createConversation(), goal = c.createGoal({endpoint:'review-ready-change', conversationId: parent.conversationId,
        objective: 'Make consumer export3 through the original governed workflow',
        criteria: ['Original candidate, checks and reviews are current'], turnLimit: policyOnly ? 6 : 4 });
      c.startGoal({ goalId: goal.goalId, expectedRevision: goal.revision, model: await selectControllerModel(profile, c) });
      const early = await Promise.race([ready, c.waitGoal(goal.goalId)]);
      assert.equal(early, undefined, early?.reason);
      const assignment = c.store.one('SELECT * FROM conversation_assignments WHERE source_conversation=?', parent.conversationId);
      assert.equal(assignment.state, 'COMPLETE');
      const current = c.inspectChange(assignment.work);
      assert.equal(current.reviewReady, true, JSON.stringify(current.blocked));
      assert.ok(current.checks.some(x => x.status === 'pass' && x.data.caseResults.complete));
      assert.ok(evidenceCalls >= 2);
      assert.ok(actualEvidence);
      assert.ok(roles.includes('implementer') && roles.includes('reviewer'));
      if (policyOnly) {
        const stop = !followUp && c.pauseGoal({goalId:goal.goalId, expectedRevision:c.inspectGoal(goal.goalId).revision,
          reason:'Review the policy before completion.'});
        release();
        await stop;
        const prior = await c.waitGoal(goal.goalId);
        assert.equal(prior.state, followUp ? 'COMPLETED' : 'PAUSED', prior.reason);
        const originalResult = c.store.one('SELECT * FROM conversation_results WHERE id=?', JSON.parse(assignment.data).resultId);
        await c.setProjectProtection({projectId:'P', expectedRevision:c.inspectProjectProtection('P').revision, protectedPaths:followUp ? ['check.cjs', 'notes.md'] : ['check.cjs']});
        await c.close();
        c = await open();
        assert.equal(c.inspectChange(assignment.work).state, 'INTERRUPTED');
        assert.equal(c.goalPendingSourceWork(goal.goalId), undefined);
        assert.equal(c.inspectGoal(goal.goalId).acceptedReview?.runId, prior.acceptedReview?.runId);
        next = followUp ? c.createGoal({endpoint:'review-ready-change', conversationId:parent.conversationId,
          objective:'Recheck original assignment ' + assignment.id + ' under the new project protection without replacing it.',
          criteria:['The same task passes under current protection.'], turnLimit:4}) : prior;
        correction = assignment;
        c.startGoal({goalId:next.goalId, expectedRevision:next.revision, model:await selectControllerModel(profile, c)});
        if (followUp) {
          assert.equal(await Promise.race([accepted.promise, c.waitGoal(next.goalId)]), undefined);
          const running = c.inspectGoal(next.goalId);
          await c.pauseGoal({goalId:next.goalId, expectedRevision:running.revision, reason:'Pause before waiting for the task.'});
          const paused = await c.waitGoal(next.goalId);
          assert.equal(paused.state, 'PAUSED');
          resumeWait = true;
          c.startGoal({goalId:next.goalId, expectedRevision:paused.revision, model:await selectControllerModel(profile, c)});
        }
        const settled = await c.waitGoal(next.goalId);
        assert.equal(settled.state, 'COMPLETED', settled.reason);
        assert.equal(settled.startedAttempts, followUp ? 4 : 6);
        const reviews = settled.attempts.filter(a => a.kind === 'reviewer');
        assert.deepEqual(reviews.map(a => a.state), followUp ? ['SETTLED'] : ['RECOVERED', 'SETTLED']);
        assert.equal(settled.acceptedReview.runId, reviews.at(-1).runId);
        assert.notEqual(prior.attempts.find(a => a.kind === 'reviewer').conversationId, reviews.at(-1).conversationId);
        if (followUp) {
          assert.ok(sawReentry);
          assert.ok(rechecked.some(r => r.role === 'reviewer'));
          for (const { role, definition, source, cited } of rechecked) {
            assert.ok(source && cited, role);
            assert.equal(definition?.goalId, next.goalId, role);
            assert.equal(definition.objective, next.objective, role);
            assert.deepEqual(definition.criteria, next.criteria, role);
            assert.equal(definition.endpoint, next.endpoint, role);
          }
          assert.equal(settled.attempts[0].state, 'RECOVERED');
          assert.equal(c.inspectGoal(goal.goalId).acceptedReview.runId, prior.acceptedReview.runId);
          checkReentry(c, assignment, settled);
        }
        const updated = c.inspectChange(assignment.work);
        assert.equal(updated.reviewReady, true);
        assert.ok(updated.checks.some(check => check.status === 'pass' && !current.checks.some(old => old.id === check.id)));
        assert.ok(updated.launches.some(role => role.role === 'reviewer' && role.status === 'COMPLETE' &&
          !current.launches.some(old => old.id === role.id)));
        assert.deepEqual(c.store.one('SELECT * FROM conversation_results WHERE id=?', originalResult.id), originalResult);
        assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_assignments WHERE source_conversation=?', parent.conversationId).n, 1);
      } else {
        const target = c.inspectConversation(assignment.target), ownerDirection = c.inspectConversation(parent.conversationId).directionRevision;
        assert.equal(c.goalPendingSourceWork(goal.goalId), undefined);
        await c.queueConversationInput({ conversationId: target.conversationId, expectedGeneration: target.generation,
          text: 'Owner now requires value4; this changed obligation needs original fit and verification', mode: 'idle' });
        assert.equal(c.inspectConversation(parent.conversationId).directionRevision, ownerDirection, 'goal owner tuple is unchanged');
        await assert.rejects(original(assignment.work), error =>
          error.message.includes('A request affecting this work is still pending.') && error.message.includes('/work ' + assignment.work));
        release(); const refused = await c.waitGoal(goal.goalId);
        assert.equal(refused.state, 'BLOCKED', refused.reason);
        assert.equal(refused.acceptedReview, undefined);
        assert.equal(c.goalPendingSourceWork(goal.goalId), assignment.work);
        const unrelated = c.createGoal({endpoint:'review-ready-change',conversationId:c.createConversation().conversationId,
          objective:'Inspect another request', criteria:['Retain original scope'], turnLimit:4});
        assert.equal(c.goalPendingSourceWork(unrelated.goalId), undefined);
      }
      assert.equal(await fs.readFile(path.join(source, 'consumer.cjs'), 'utf8'), 'module.exports=2;\n');
      assert.equal(c.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state IN ('ADMITTED','QUEUED','QUARANTINED')").n, 0);
    } finally {
      release();
      try { await c?.close(); } finally { globalThis.fetch = oldFetch; }
    }
  });
});

function checkReentry(c, assignment, goal) {
  const links = () => c.goalCore.links(goal.goalId);
  const [link] = links(), current = JSON.parse(link.data), original = JSON.parse(assignment.data);
  assert.deepEqual(current.source, original.source);
  assert.notEqual(current.resultId, original.resultId);
  assert.equal(link.goalReentry.actor.runId, goal.attempts[0].runId);
  assert.equal(link.goalReentry.inputId, current.publishedForInputId);
  const write = data => c.store.run('UPDATE conversation_assignments SET data=? WHERE id=?', JSON.stringify(data), assignment.id);
  try {
    write({...current, publishedForInputId: original.inputId});
    assert.throws(links, /reentry result unavailable/);
    write({...current, resultId: original.resultId});
    assert.throws(links, /reentry result unavailable/);
    write({...current, resultId: original.resultId, result: original.result});
    assert.throws(links, /reentry result unavailable/);
    write({...current, reentries:[]});
    assert.throws(links, /reentry actor unavailable/);
    write({...current, reentries:[...current.reentries, {...current.reentries.at(-1), actor: original.source}]});
    assert.throws(links, /does not belong to this Goal/);
  } finally {
    write(current);
  }
}
