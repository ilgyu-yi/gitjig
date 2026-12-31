import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {openController} from '../../dist/controller/index.js';
import {scripted, withValueCases} from './effect-fixture.mjs';

// Dedicated controller. The publication case exits normally. Crash cases kill
// only this fixture. No role client or container starts in either case.
const [root, cut, parent, live, runtime] = process.argv.slice(2);
const home = path.join(root, 'home'), project = path.join(root, 'project');
const c = await openController({installationHome: home, interactionDelegation: {projectIds: ['P'], maxAssignments: 1},
    runtimeProfile: runtime === 'engine' ? (await import('../runtime/profile.mjs')).configuredRuntimeProfile()
        : {dockerBinary: '/usr/bin/false', dockerContext: 'unused', image: 'sha256:' + '0'.repeat(64)}});
process.env.TMPDIR = path.join(home, 'artifacts');
async function interruptAfterAssignment(conversationId, model, assigned, initialInputId) {
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const stream = model.definition.streamSimple.bind(model.definition);
    model.definition.streamSimple = async (selected, context, options) => {
        if (assigned() && context.messages.some(message => message.role === 'toolResult' && message.toolName === 'conversation_assign')) {
            entered.resolve();
            await release.promise;
        }
        return stream(selected, context, options);
    };
    const caller = c.runConversation({conversationId, model, ...(initialInputId ? {initialInputId} : {})});
    await Promise.race([entered.promise, caller.then(result => assert.fail(result.status))]);
    if (live) {
        // The last model response determines whether a message is consumed
        // before queue clear. The other message can still be preparing.
        for (const text of ['Use the original project.', 'Continue only the original task.'])
            await c.queueConversationInputWithContext({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
                mode: live, text});
    }
    const interruption = c.interruptConversation({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation});
    release.resolve();
    await interruption;
    assert.equal((await caller).status, 'interrupted');
}
if (['policy-queued', 'policy-consumed', 'policy-active'].includes(cut)) {
    const task = c.store.one('SELECT * FROM conversation_assignments WHERE id=?', parent);
    const cid = task.source_conversation;
    const owner = await c.queueConversationInput({conversationId: cid, expectedGeneration: c.inspectConversation(cid).generation,
        mode: 'idle', text: 'Continue the original task and assess the retained owner corrections.'});
    const die = state => {
        assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', task.id).state, state);
        assert.ok(c.store.one("SELECT id FROM conversation_dependencies WHERE assignment=? AND state='PENDING'", task.id));
        process.kill(process.pid, 'SIGKILL');
    };
    const gate = Promise.withResolvers(), launch = c.ordinary.h.launchChange;
    c.ordinary.h.launchChange = async (...args) => { await gate.promise; return launch(...args); };
    let sent = false;
    const model = scripted(() => {
        if (sent) return {text: 'Waiting for the same assignment.'};
        sent = true;
        return {tool: {name: 'conversation_assign', arguments: {
            assignmentId: task.id, conversationId: task.target, projectId: 'P', operation: 'change', resultDependency: true,
            observedDirectionRevision: c.inspectConversation(task.target).directionRevision,
            instructions: 'Use current project policy and review the pending feedback on this assignment.'
        }}};
    });
    model.provider = JSON.parse(task.data).modelBinding.mode.provider;
    assert.match(model.provider, /^completed-feedback-/);
    await interruptAfterAssignment(cid, model, () => sent, owner.inputId);
    if (cut === 'policy-queued') die('QUEUED');
    if (cut === 'policy-consumed') c.changeCore.drive = () => die('RUNNING');
    else c.changeCore.restoreSettledRoleMaterial = () => die('RUNNING');
    gate.resolve();
    await c.ordinary.drain();
    assert.fail('Expected protection correction dispatch');
}
if (cut === 'queued-reentry' || cut === 'consumed-reentry') {
    const task = c.store.one('SELECT * FROM conversation_assignments'), conversationId = task.source_conversation;
    const [owner] = c.inspectConversationInputs(conversationId);
    c.recoverConversationInput({conversationId, inputId: owner.inputId, expectedContext: owner.fingerprint, action: 'retry'});
    const gate = Promise.withResolvers(), launch = c.ordinary.h.launchChange;
    c.ordinary.h.launchChange = async (...args) => { await gate.promise; return launch(...args); };
    const model = scripted((_, turn) => turn ? {text: 'Check the same assignment.'} : {
        tool: {name: 'conversation_assign', arguments: {
            assignmentId: task.id, conversationId: task.target, projectId: 'P', operation: 'change',
            observedDirectionRevision: c.inspectConversation(task.target).directionRevision,
            instructions: 'Retain the checker and verify the original request.'
        }}
    });
    const reply = await c.runConversation({conversationId, model, initialInputId: owner.inputId});
    assert.equal(reply.status, 'delivered', reply.failure);
    assert.equal(c.store.one('SELECT state FROM conversation_assignments').state, 'QUEUED');
    if (cut === 'queued-reentry') process.kill(process.pid, 'SIGKILL');
    c.changeCore.drive = () => {
        assert.equal(c.store.one('SELECT state FROM conversation_assignments').state, 'RUNNING');
        assert.equal(c.store.one("SELECT state FROM conversation_inputs WHERE mode='reentry'").state, 'CONSUMED');
        process.kill(process.pid, 'SIGKILL');
    };
    gate.resolve();
    await c.ordinary.drain();
    assert.fail('Expected the original task to reach its drive boundary');
}
await fs.mkdir(project);
await fs.writeFile(path.join(project, 'file.txt'), 'original project');
await c.registerProject({id: 'P', sourceRoot: project});
if (runtime === 'engine') {
    await fs.writeFile(path.join(project, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(path.join(project, 'check.cjs'), withValueCases(
        "console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n"));
}
const request = runtime === 'engine' ? 'Export the number 3 and run the existing checker.'
    : 'Preserve the original request through the first capture.';
const stop = () => process.kill(process.pid, 'SIGKILL');
const published = cut.startsWith('published');
if (published) {
    await fs.symlink('file.txt', path.join(project, 'unsupported-link'));
} else if (cut === 'saved') {
    const begin = c.changeCore.begin.bind(c.changeCore);
    c.changeCore.begin = async (...args) => {
        assert.ok((await begin(...args)).baseVersion);
        stop();
    };
} else if (cut === 'admitted') {
    c.changeCore.drive = stop;
} else if (cut === 'before-role-input' || cut === 'after-role-input') {
    const allocate = c.changeCore.h.allocateRole;
    c.changeCore.h.allocateRole = options => {
        if (cut === 'after-role-input') allocate(options);
        stop();
    };
} else {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
        const sent = send.apply(this, args);
        const run = args[0] === 'GO' && c.store.one("SELECT work FROM runs WHERE phase='CAPTURING' AND json_extract(data,'$.kind')='governed-change'");
        if (run) {
            if (cut === 'cancelled') {
                // Owner cancellation commits synchronously before the handle settles.
                void c.cancelWork({workId: run.work, expectedEpoch: 1});
                assert.equal(c.store.one('SELECT state FROM works WHERE id=?', run.work).state, 'CANCELLED');
            }
            stop();
        }
        return sent;
    };
}
if (cut === 'owner' || cut === 'cancelled') {
    const {conversationId} = c.createConversation({projectId: 'P'});
    await c.startConversationChange({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        expectedModelRevision: c.getConversationModelChoice(conversationId).revision, projectId: 'P', request,
        executionLimit: 2, model: scripted(), maximumSteps: 1});
} else {
    const {conversationId} = c.createConversation();
    // Hold child dispatch until the parent has settled on either side of WAIT.
    const launch = c.ordinary.h.launchChange;
    const gate = Promise.withResolvers();
    let assign = true, reentry;
    const model = scripted(context => {
        if (assign) {
            assign = false;
            return {tool: {name: 'conversation_assign', arguments: {
                ...reentry, operation: 'change', projectId: 'P', instructions: request,
                ...(!reentry || cut !== 'published-prior' ? {resultDependency: true} : {})
            }}};
        }
        if (published) return { text: 'Inspect the assigned task.' };
        const result = context.messages.filter(message => message.role === 'toolResult').at(-1);
        const receipt = JSON.parse(result.content.find(part => part.type === 'text').text);
        return {tool: {name: 'conversation_wait', arguments: receipt.wait}};
    });
    if (published && cut !== 'published-first') {
        await c.queueConversationInput({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
            mode: 'idle', text: 'Delegate the original change.'});
        assert.equal((await c.runConversation({conversationId, model})).status, 'delivered');
        await c.ordinary.drain();
        const first = c.store.one('SELECT * FROM conversation_assignments');
        assert.equal(first.state, 'UNAVAILABLE');
        assert.ok(JSON.parse(first.data).resultId);
        reentry = { assignmentId: first.id, conversationId: first.target,
            observedDirectionRevision: c.inspectConversation(first.target).directionRevision };
        assign = true;
    }
    c.ordinary.h.launchChange = async (...args) => { await gate.promise; return launch(...args); };
    await c.queueConversationInput({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        mode: 'idle', text: 'Delegate the change and wait for it.'});
    if (parent === 'interrupted') {
        await interruptAfterAssignment(conversationId, model, () => !assign);
    } else {
        assert.equal((await c.runConversation({conversationId, model})).status, 'waiting');
    }
    gate.resolve();
    await c.ordinary.drain();
}
if (!published) throw Error('Initial capture interruption did not occur');
await c.close();
