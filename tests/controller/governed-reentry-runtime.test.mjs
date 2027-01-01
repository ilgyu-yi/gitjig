/** Fresh processes preserve the Pi helper's process-fixed artifact-root boundary. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile, spawnSync} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {nodePreloads} from '../helpers/node-preloads.mjs';
import {configuredRuntimeProfile, runtimeFixtureHome} from '../runtime/profile.mjs';
import {openController} from '../../dist/controller/index.js';
import {scripted} from './effect-fixture.mjs';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const execute=promisify(execFile),worker=fileURLToPath(new URL('./governed-reentry-runtime-worker.mjs',import.meta.url));
for(const scenario of ['owner','automatic'])test('public governed reentry: '+scenario,{timeout:120000},async()=>{
 const env={...process.env,GITJIG_REENTRY_CASE:scenario};delete env.NODE_TEST_CONTEXT;
 if(scenario==='owner')delete env.GITJIG_WORK_EXECUTION_LIMIT;
 else env.GITJIG_WORK_EXECUTION_LIMIT='32';
 try{
  const result=await execute(process.execPath,['--test',worker],{env,maxBuffer:8*1024*1024});
  process.stdout.write(result.stdout);process.stderr.write(result.stderr);
  assert.match(result.stdout,/pass 1\b/);assert.match(result.stdout,/fail 0\b/);
 }catch(error){if(error.stdout)process.stdout.write(error.stdout);if(error.stderr)process.stderr.write(error.stderr);throw error;}
});

test('the coordinator completes the original task after loss before its first role input', async t => {
    const {root, home} = await runtimeFixtureHome(t, 'reentry-before-role-');
    let c;
    t.after(async () => {
        await c?.close();
        if (t.passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained reentry fixture ' + root);
    });
    const child = fileURLToPath(new URL('./initial-capture-child.mjs', import.meta.url));
    for (const cut of ['before-role-input', 'queued-reentry']) {
        const lost = spawnSync(process.execPath, [...nodePreloads(), child, root, cut, 'interrupted', '', 'engine'],
            {encoding: 'utf8', timeout: 30000});
        assert.ifError(lost.error);
        assert.equal(lost.signal, 'SIGKILL', lost.stderr);
    }
    const open = () => openController({installationHome: home, runtimeProfile: configuredRuntimeProfile(),
        interactionDelegation: {projectIds: ['P'], maxAssignments: 1}});
    c = await open();
    const stopped = c.store.one('SELECT * FROM conversation_assignments');
    assert.equal(stopped.state, 'UNAVAILABLE');
    const parent = stopped.source_conversation;
    assert.equal(c.inspectRecordedDelegatedResults(parent).directAssignmentStops[0].workId, stopped.work);
    assert.equal(c.inspectDelegatedWaitWork(parent, stopped.id).workId, stopped.work);
    assert.deepEqual(c.inspectConversationInputs(parent), []);
    const queued = await c.queueConversationInputWithContext({conversationId: parent,
        expectedGeneration: c.inspectConversation(parent).generation, mode: 'idle', text: 'Continue the original change with the corrections.'});
    await c.close();
    c = await open();
    const s = c.store, task = s.one('SELECT * FROM conversation_assignments'), conversationId = task.source_conversation;
    assert.deepEqual(task, stopped);
    const pending = s.one(`SELECT json_extract(data,'$.inputId') AS inputId,revision AS directionRevision
        FROM conversation_directions WHERE conversation=?`, task.target);
    assert.equal(pending.inputId, JSON.parse(task.data).reentries[0].inputId);
    const unlaunched = () => s.one('SELECT * FROM conversation_inputs WHERE id=?', pending.inputId);
    const original = unlaunched();
    assert.equal(original.state, 'DISPATCHED_WORKFLOW');
    assert.equal(s.one('SELECT state FROM conversation_dependencies').state, 'PENDING');
    const first = c.inspectChange(task.work), interrupted = s.one('SELECT * FROM role_launches');
    assert.equal(first.state, 'INTERRUPTED');
    assert.equal(first.execution.consumed, 2);
    const feedback = await c.queueConversationInputWithContext({conversationId: task.target,
        expectedGeneration: c.inspectConversation(task.target).generation, mode: 'idle', text: 'Verify the export through the existing consumer.'});
    const [owner] = c.inspectConversationInputs(conversationId);
    assert.equal(owner.inputId, queued.inputId);
    assert.equal(owner.retryEligible, true);
    assert.equal(owner.withdrawEligible, true);
    c.recoverConversationInput({conversationId, inputId: owner.inputId, expectedContext: owner.fingerprint, action: 'retry'});
    let reentry, accepted, lateFeedback, assessed = false;
    const launch = c.ordinary.h.launchChange;
    // Exercise the interval between accepting the instruction and admitting
    // the child. Neither a parallel drive nor another owner message owns it.
    t.mock.method(c.ordinary.h, 'launchChange', async (...args) => {
        await assert.rejects(async () => c.driveChange({workId: task.work, model, maximumSteps: 1}), /coordinator already queued recovery/);
        lateFeedback = await c.queueConversationInputWithContext({conversationId: task.target,
            expectedGeneration: c.inspectConversation(task.target).generation, mode: 'idle', text: 'Also keep the existing checker intact.'});
        return launch(...args);
    });
    const model = scripted((context, turn) => {
        if (!turn) return {tool: {name: 'conversation_status', arguments: {conversationId: task.target}}};
        const result = context.messages.filter(message => message.role === 'toolResult').at(-1);
        const body = JSON.parse(result.content.find(part => part.type === 'text').text);
        if (turn === 1) {
            reentry = body.assignments.find(entry => entry.assignmentId === task.id).reentry;
            const {assignmentId, conversationId, observedDirectionRevision, projectId, operation} = reentry;
            return {tool: {name: 'conversation_assign', arguments: {assignmentId, conversationId, observedDirectionRevision,
                projectId, operation, instructions: 'Continue the same task and check the owner correction.'}}};
        }
        accepted = body;
        return {text: 'The original task was continued.'};
    }, ({role, body, result}) => {
        if (role === 'adjudicator' && body.context.stage === 'planning-adjudication')
            assessed ||= [pending, feedback, lateFeedback].every(input => result.inputDecisions.some(item =>
                item.inputId === input.inputId && item.directionRevision === input.directionRevision));
    });
    const reply = await c.runConversation({conversationId, model, initialInputId: owner.inputId});
    await c.ordinary.drain();
    assert.equal(reply.status, 'delivered', reply.failure);
    assert.equal(reentry.observedDirectionRevision, feedback.directionRevision);
    assert.equal(accepted.assignmentId, task.id);
    assert.equal(accepted.reentry, true);
    const final = c.inspectChange(task.work);
    assert.equal(final.phase, 'REVIEW_READY', JSON.stringify(final.blocked));
    assert.equal(assessed, true);
    assert.equal(final.epoch, first.epoch + 1);
    assert.equal(final.execution.limit, first.execution.limit);
    assert.ok(final.execution.consumed > first.execution.consumed);
    assert.equal(final.execution.reserved, 0);
    assert.deepEqual(unlaunched(), original);
    assert.deepEqual(s.one('SELECT * FROM role_launches WHERE id=?', interrupted.id), interrupted);
    assert.equal(s.one("SELECT json_extract(data,'$.state') AS state FROM obligations WHERE id=?", 'interrupted-' + interrupted.id).state, 'resolved');
    assert.deepEqual(s.all('SELECT id,work,state FROM conversation_assignments').map(x => [x.id,x.work,x.state]), [[task.id,task.work,'COMPLETE']]);
    assert.deepEqual(s.all('SELECT state FROM conversation_dependencies').map(x => x.state), ['RESOLVED']);
    assert.ok(c.inspectRecordedDelegatedResults(conversationId).entries.some(entry => entry.workId === task.work));
    const candidate = c.changeCore.version(final.candidateVersion);
    assert.equal(await fs.readFile(path.join(candidate.artifact, 'consumer.cjs'), 'utf8'), 'module.exports=3;\n');
    assert.equal(await fs.readFile(path.join(root, 'project', 'consumer.cjs'), 'utf8'), 'module.exports=2;\n');

    // Late feedback was assessed after the last dispatch. A later protection
    // change must still allow a new owner request on this same assignment.
    t.mock.restoreAll();
    const assignmentData = () => JSON.parse(s.one('SELECT data FROM conversation_assignments WHERE id=?', task.id).data);
    const before = assignmentData(), result = () => s.one('SELECT * FROM conversation_results WHERE id=?', before.resultId);
    const earlierPublication = result();
    const request = await c.queueConversationInputWithContext({conversationId: task.target,
        expectedGeneration: c.inspectConversation(task.target).generation, mode: 'idle', text: 'Keep the export and check it. @consumer.cjs'});
    await c.setProjectProtection({projectId: 'P', expectedRevision: c.inspectProjectProtection('P').revision, protectedPaths: ['check.cjs']});
    const [receipt] = c.inspectConversationInputs(task.target);
    assert.equal(receipt.assignmentFeedback?.coordinatorId, conversationId);
    const ask = await c.queueConversationInput({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        mode: 'idle', text: 'Review the same change under the new project protection.'});
    let continued;
    const correction = scripted((context, turn) => {
        if (!turn) return {tool: {name: 'conversation_assign', arguments: {assignmentId: task.id, conversationId: task.target,
            observedDirectionRevision: c.inspectConversation(task.target).directionRevision, projectId: 'P', operation: 'change',
            instructions: 'Retain the requirement and assess the owner feedback under the new policy.'}}};
        const response = context.messages.filter(message => message.role === 'toolResult').at(-1);
        continued = JSON.parse(response.content.find(part => part.type === 'text').text);
        return {text: 'Continued the original assignment.'};
    });
    const revisited = await c.runConversation({conversationId, model: correction, initialInputId: ask.inputId});
    await c.ordinary.drain();
    assert.equal(revisited.status, 'delivered', revisited.failure);
    assert.equal(continued?.accepted, true, JSON.stringify(continued));
    const refreshed = c.inspectChange(task.work);
    assert.equal(refreshed.reviewReady, true, JSON.stringify(refreshed.blocked));
    assert.equal(c.inspectWorkRecovery(task.work).heldDirectionCount, 0);
    assert.ok(c.interactionCore.impacts(task.work, true).some(row =>
        row.input_id === request.inputId && row.data.decision?.impact === 'explanation'));
    assert.ok(refreshed.checks.some(check => check.status === 'pass' && !final.checks.some(old => old.id === check.id)));
    assert.ok(refreshed.launches.some(row => row.status === 'COMPLETE' && row.role === 'reviewer' &&
        !final.launches.some(old => old.id === row.id)));
    assert.notEqual(assignmentData().resultId, before.resultId);
    assert.deepEqual(assignmentData().recoveredInterruption, before.recoveredInterruption);
    assert.deepEqual(result(), earlierPublication);
    assert.equal(await fs.readFile(path.join(root, 'project', 'consumer.cjs'), 'utf8'), 'module.exports=2;\n');
});
