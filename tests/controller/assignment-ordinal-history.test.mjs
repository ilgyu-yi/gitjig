import {randomUUID} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {after} from 'node:test';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
const root=await temporaryDirectory('assignment-ordinal-history'),shim=path.join(root,'scope.mjs'),scopes=[];
await fs.writeFile(shim,`export {RuntimeHelperUnavailableError} from ${JSON.stringify(new URL('../../dist/execution/container-scope.js',import.meta.url).href)};
export async function createScope(options){return globalThis.__ordinalHistoryScope(options)}`);
registerHooks({resolve(specifier,context,next){if(context.parentURL?.endsWith('/controller/ordinary.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(shim).href,shortCircuit:true};return next(specifier,context);}});
globalThis.__ordinalHistoryScope=async options=>{
 const deny=()=>assert.fail('Ordinal history controls cannot execute project code');
 const scope={workspaceRoot:options.workRoot,containerId:'controlled-ordinal',validatePath:p=>{const full=path.resolve(options.workRoot,p);assert.ok(full===options.workRoot||full.startsWith(options.workRoot+path.sep));return full;},readFile:p=>fs.readFile(p),access:async()=>{},exec:deny,writeFile:deny,mkdir:deny,closed:false,async close(){scope.closed=true;return{state:'removed'};}};scopes.push(scope);return scope;
};
const { structuredAssignmentWorld } = await import('./structured-assignment-fixture.mjs');
import { roleFraming, nativeRoleFraming } from '../../dist/workflow/role-framing.js';
const {recordedResultWorld}=await import('./recorded-delegated-results-fixture.mjs');
after(async()=>{assert.ok(scopes.length>0&&scopes.every(s=>s.closed));delete globalThis.__ordinalHistoryScope;await fs.rm(root,{recursive:true,force:true});});
import {historicalGovernedAssignment,readAssignmentAuthority} from '../../dist/controller/assignment-recovery-history.js';
import { toolReceipt } from './assignment-steps-fixture.mjs';
import {scripted} from './effect-fixture.mjs';

test('historical original actor retains its conversation ordinal independently of older work-run ordinal',async t=>{
 const f=await recordedResultWorld(t,{resultDependency:false,runtimeProfile:{dockerBinary:process.execPath,dockerContext:'controlled',image:'sha256:'+'a'.repeat(64)},async beforeAssignment(f){
  const other=path.join(f.root,'ordinal-other');await fs.mkdir(other);await fs.writeFile(path.join(other,'other.txt'),'Other');await f.c.registerProject({id:'Q',sourceRoot:other});
  for(const projectId of ['P','Q','P'])f.c.setConversationProject({conversationId:f.parent,expectedGeneration:f.c.inspectConversation(f.parent).generation,projectId});
 }});
 const child=f.children[0],row=f.c.store.one('SELECT data FROM conversation_assignments WHERE id=?',child.assignmentId),actor=JSON.parse(row.data).source;
 const run=f.c.store.one('SELECT generation FROM runs WHERE id=?',actor.runId);assert.notEqual(run.generation,actor.generation);
 assert.equal(historicalGovernedAssignment(f.c.store,child.assignmentId,true).work.id,child.workId);
 const model=scripted(()=>({text:'A later owner turn preserves the original task'}));model.provider='later-ordinal-history';model.definition.api='later-ordinal-history-api';
 await f.c.queueConversationInput({conversationId:f.parent,expectedGeneration:f.c.inspectConversation(f.parent).generation,text:'Inspect later history without replacing the original assignment',mode:'idle'});
 await f.c.runConversation({conversationId:f.parent,model});
 assert.equal(historicalGovernedAssignment(f.c.store,child.assignmentId,true).work.id,child.workId,'Historical actor remains valid after a later ordinary run');
 const db=f.c.store,original=db.one('SELECT * FROM runs WHERE id=?',actor.runId),sourceWork=db.one('SELECT generation FROM works WHERE id=?',actor.workId);
 for(const generation of [0,1.5,sourceWork.generation+1]){
  db.run('UPDATE runs SET generation=? WHERE id=?',generation,actor.runId);assert.throws(()=>historicalGovernedAssignment(db,child.assignmentId,true),/ordinal correspondence/);
  db.run('UPDATE runs SET generation=? WHERE id=?',original.generation,actor.runId);
 }
 for(const raw of ['{"kind":"ordinary-conversation"}','{"kind":"native-effect","kind":"ordinary-conversation"}','{"kind":"ordinary-conversation","kind":"native-effect"}','{"kind":"unknown"}','{}','not JSON','{"kind":"native-effect"}']){
  const id=randomUUID();db.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',id,original.work,original.epoch,original.generation,'SETTLED',original.staging,'consumed',raw);
  if(raw==='{"kind":"native-effect"}')assert.equal(historicalGovernedAssignment(db,child.assignmentId,true).work.id,child.workId,'Other operation kinds can share the work ordinal');
  else assert.throws(()=>historicalGovernedAssignment(db,child.assignmentId,true),/ambiguous/);
  db.run('DELETE FROM runs WHERE id=?',id);
 }
 assert.equal(historicalGovernedAssignment(db,child.assignmentId,true).work.id,child.workId);
 const assignment=db.one('SELECT data FROM conversation_assignments WHERE id=?',child.assignmentId),authority=readAssignmentAuthority(db,child.assignmentId,false).actor;
 for(const raw of [assignment.data.replace('{','{"source":'+JSON.stringify(authority)+','),assignment.data.replace('{','{"authorityRecovery":null,"authorityRecovery":null,'),assignment.data.replace('{','{"delegationRoot":"same","delegationRoot":"same",')]){
  db.run('UPDATE conversation_assignments SET data=? WHERE id=?',raw,child.assignmentId);assert.throws(()=>readAssignmentAuthority(db,child.assignmentId,false),/duplicate/i);
 }
 for(const bytes of [131072,1048577]){
  const progress={...JSON.parse(assignment.data),result:{text:'x'.repeat(bytes),literal:'{"source":"opaque progress"}'}};
  db.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify(progress),child.assignmentId);assert.deepEqual(readAssignmentAuthority(db,child.assignmentId,false).actor,authority);
 }
 db.run('UPDATE conversation_assignments SET data=? WHERE id=?',assignment.data,child.assignmentId);f.pass();
});

function steerDuring(c, conversationId, model, when) {
    const raw = 'Correction · preserve 12 instead of 10. Keep @@literal.';
    const stream = model.definition.streamSimple.bind(model.definition);
    let receipt;
    model.definition.streamSimple = async (selected, context, options) => {
        if (!receipt && when(context)) {
            receipt = await c.queueConversationInputWithContext({
                conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text: raw, mode: 'steer'
            });
        }
        return stream(selected, context, options);
    };
    return {
        pending: () => receipt && c.store.one('SELECT state FROM conversation_inputs WHERE id=?', receipt.inputId).state !== 'CONSUMED',
        message: () => ({
            id: receipt.sourceId, raw, inputId: receipt.inputId, directionRevision: receipt.directionRevision,
            origin: { kind: 'owner-conversation-input' }, mode: 'steer'
        })
    };
}

async function registerOtherProject({ c, root }) {
    if (c.listProjects().some(p => p.id === 'Q')) return;
    const sourceRoot = path.join(root, 'ordinal-other');
    await fs.mkdir(sourceRoot);
    await fs.writeFile(path.join(sourceRoot, 'other.txt'), 'Other');
    await c.registerProject({ id: 'Q', sourceRoot });
}

for (const projectId of [null, 'P', 'Q']) test(`a later assigning turn binds owner wording to its own project (${projectId ?? 'unbound'})`, async t => {
    const f = await structuredAssignmentWorld(t, {
        runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    }), { c } = f;
    if (projectId === 'Q') await registerOtherProject(f);
    const conversationId = projectId ? c.createConversation({ projectId }).conversationId : f.parent;
    let delegate = false, addressed = false;
    const agentNote = 'An agent interpretation cannot amend the owner request.';
    const model = scripted(() => {
        if (!delegate) return { text: 'Read the existing behavior.' };
        if (steer && !addressed) {
            addressed = true;
            const view = c.inspectConversation(conversationId);
            return { tool: { name: 'conversation_address', arguments: {
                conversationId, expectedGeneration: view.generation, observedDirectionRevision: view.directionRevision,
                text: agentNote, mode: 'steer'
            } } };
        }
        if (steer?.pending()) return { text: 'Reading the correction.' };
        delegate = false;
        return { tool: { name: 'conversation_assign', arguments: { projectId: 'P', operation: 'change', instructions: 'Export 3' } } };
    });
    const agentReceipt = () => c.store.one("SELECT source FROM conversation_inputs WHERE conversation=? AND text=? AND state='CONSUMED'",
        conversationId, agentNote);
    const steer = projectId === 'P' ? steerDuring(c, conversationId, model, agentReceipt) : undefined;
    async function send(text) {
        const input = { conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text, mode: 'idle' };
        const source = await c.queueConversationInputWithContext(input);
        const result = await c.runConversation({ conversationId, model });
        await c.ordinaryCore.drain();
        return { ...source, workId: result.workId, runId: result.runId };
    }
    const source = path.join(f.root, 'source'), instructions = path.join(source, 'AGENTS.md');
    if (projectId === 'P') {
        await fs.writeFile(instructions, 'Preserve the existing interface.', { flag: 'wx' });
        t.after(() => fs.rm(instructions));
    }
    const reference = projectId === 'P' ? '@file.txt' : projectId === 'Q' ? '@other.txt' : '@@literal';
    const question = 'What does the consumer export? See ' + reference;
    const first = await send(question);
    if (projectId === 'P') await fs.writeFile(path.join(source, 'file.txt'), 'The second choice is 3.');
    delegate = true;
    const raw = 'Export 3 and preserve choice 10 · 반드시 유지. Check ' + reference;
    const request = await send(raw);
    assert.equal(first.workId, request.workId);
    const { workId } = f.child;
    const capture = JSON.parse(c.store.one('SELECT data FROM conversation_inputs WHERE id=?', first.inputId).data).context;
    const artifact = name => path.join(c.state, 'input-context', capture.operationId, capture.files.find(file => file.path === name).artifactId);
    if (projectId === 'P') await fs.writeFile(path.join(source, 'file.txt'), 'Edited after submission.');
    if (projectId === 'Q') await fs.rm(artifact('other.txt'));
    const { bundle, assertCurrent } = await c.changeCore.bundle(workId, { stage: 'planning' }, 'planner');
    const context = bundle.context, root = context.delegatingOwnerSource;
    assert.equal(context.ownerRequest, 'Export 3');
    assert.equal(root.id, first.sourceId);
    assert.equal(root.raw, question);
    if (projectId !== 'P') assert.equal(context.ownerInputFiles, undefined);
    if (projectId === 'Q') {
        assert.equal(Object.hasOwn(root, 'assignmentInputs'), false);
        assert.equal(context.requirementSourceIds.includes(request.sourceId), false);
        assert.ok(!roleFraming('planner', bundle).prompt.includes(raw));
        f.pass();
        return;
    }
    assert.deepEqual(root.assignmentInputs, [{
        id: request.sourceId, raw, inputId: request.inputId, directionRevision: request.directionRevision,
        origin: { kind: 'owner-conversation-input' }, mode: 'idle'
    }, ...(steer ? [steer.message()] : [])]);
    assert.deepEqual(context.sourceInputChain, [], 'Preserving upstream constraints does not synthesize a child direction');
    for (const frame of [roleFraming('planner', bundle), nativeRoleFraming('planner', bundle, 'assignment-turn', 3)]) {
        assert.ok(frame.prompt.includes(raw));
        assert.match(frame.systemPrompt, /assignmentInputs/);
        if (steer) {
            assert.match(frame.systemPrompt, /ownerInputFiles/);
            for (const file of context.ownerInputFiles) assert.ok(frame.prompt.includes(file.text));
        }
    }
    const ids = context.requirementSourceIds;
    assert.ok(ids.includes(request.sourceId));
    if (steer) {
        assert.ok(ids.includes(steer.message().id));
        assert.ok(!ids.includes(agentReceipt().source));
        const files = context.ownerInputFiles;
        assert.deepEqual(files.filter(file => file.path === 'file.txt'), [
            { path: 'file.txt', text: 'owned source', inputIds: [first.inputId] },
            { path: 'file.txt', text: 'The second choice is 3.', inputIds: [request.inputId] }
        ]);
        assert.deepEqual(files.filter(file => file.path === 'AGENTS.md'), [{
            path: 'AGENTS.md', text: 'Preserve the existing interface.', inputIds: [first.inputId, request.inputId, steer.message().inputId]
        }]);
        context.ownerInputFiles = files.slice(1);
        assert.throws(assertCurrent, /owner files changed/);
        context.ownerInputFiles = files;
    }
    for (const missing of [first.sourceId, request.sourceId]) {
        context.requirementSourceIds = ids.filter(id => id !== missing);
        assert.throws(assertCurrent, /delegating owner source/);
    }
    context.requirementSourceIds = ids;
    assertCurrent();
    const run = c.store.one('SELECT data FROM runs WHERE id=?', request.runId);
    c.store.run("UPDATE runs SET data=json_set(data,'$.initialInputId',?) WHERE id=?", first.inputId, request.runId);
    assert.throws(assertCurrent, /assignment owner turn/);
    c.store.run('UPDATE runs SET data=? WHERE id=?', run.data, request.runId);
    assertCurrent();
    if (projectId === 'P') {
        await fs.rm(artifact('file.txt'));
        await assert.rejects(c.changeCore.bundle(workId, { stage: 'planning' }, 'planner'), /Cannot verify submitted files/);
    }
    f.pass();
});

for (const [when, action, later] of [
    ['before', 'retry'], ['before', 'withdraw'], ['before', 'sibling', 'retry'], ['before', 'sibling', 'withdraw'], ['before', 'sibling', 'reenter'],
    ['after', 'direct retry'], ['after', 'sibling', 'withdraw']
]) test(`interrupted owner files ${when} assignment · ${[action, later].filter(Boolean).join(' then ')}`, async t => {
    const f = await structuredAssignmentWorld(t, {
        runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    }), { c } = f;
    const { conversationId } = c.createConversation({ projectId: 'P' });
    const cursor = () => ({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation });
    const queue = text => c.queueConversationInputWithContext({ ...cursor(), mode: 'idle', text });
    const accepted = when === 'after';
    let assign = false, reentry;
    const model = scripted(() => {
        if (!assign) return { text: 'Reading the request.' };
        assign = false;
        return { tool: { name: 'conversation_assign', arguments: { projectId: 'P', operation: 'change', instructions: 'Export 3', ...reentry } } };
    });
    if (accepted) {
        await queue('What does the consumer export?');
        await c.runConversation({ conversationId, model });
        await c.ordinaryCore.drain();
    }
    const source = await queue('Use @file.txt to make the change.');
    assign = accepted;
    const entered = Promise.withResolvers(), resume = Promise.withResolvers(), stream = model.definition.streamSimple.bind(model.definition);
    model.definition.streamSimple = async (...args) => {
        if (!assign) {
            entered.resolve();
            await resume.promise;
        }
        return stream(...args);
    };
    const task = c.runConversation({ conversationId, model });
    await Promise.race([entered.promise, task.then(result => assert.fail(result.status))]);
    const stop = c.interruptConversation(cursor());
    resume.resolve();
    await stop;
    const original = await task;
    assert.equal(original.status, 'interrupted');
    await c.ordinaryCore.drain();
    assert.equal(Boolean(f.child), accepted);
    const [pending] = c.inspectConversationInputs(conversationId);
    assert.equal(pending.inputId, source.inputId);
    await fs.writeFile(path.join(f.root, 'source', 'file.txt'), 'Edited after interruption.');
    const recover = (row, action) => c.recoverConversationInput({
        conversationId, inputId: row.inputId, expectedContext: row.fingerprint, action
    });
    const withdrawn = action === 'withdraw', sibling = action === 'sibling';
    if (!accepted && !sibling) recover(pending, action);
    const chosen = withdrawn || sibling ? await queue('Separate request with no attachment.') : source;
    assign = !accepted;
    const next = await c.runConversation({ conversationId, model, initialInputId: chosen.inputId });
    await c.ordinaryCore.drain();
    assert.equal(next.workId, original.workId);
    assert.equal(next.status, 'delivered');
    const load = () => c.changeCore.bundle(f.child.workId, { stage: 'planning' }, 'planner');
    const { bundle, assertCurrent } = await load();
    assert.deepEqual(bundle.context.ownerInputFiles, accepted || action === 'retry' ? [
        { path: 'file.txt', text: 'owned source', inputIds: [source.inputId] }
    ] : undefined);
    if (sibling) {
        const [held] = c.inspectConversationInputs(conversationId);
        assert.equal(held.inputId, source.inputId);
        if (later === 'reenter') {
            const { assignmentId, conversationId } = f.child;
            reentry = { assignmentId, conversationId, observedDirectionRevision: c.inspectConversation(conversationId).directionRevision };
            assign = true;
        }
        recover(held, reentry ? 'retry' : later);
        if (later === 'retry' || reentry) {
            const retried = await c.runConversation({ conversationId, model, initialInputId: held.inputId });
            assert.equal(retried.status, 'delivered');
            await c.ordinaryCore.drain();
        }
        if (reentry) {
            assert.equal(f.child.assignmentId, reentry.assignmentId);
            assert.deepEqual((await load()).bundle.context.ownerInputFiles, [
                { path: 'file.txt', text: 'owned source', inputIds: [source.inputId] }
            ]);
            assert.throws(assertCurrent, /changed/);
            f.pass();
            return;
        }
        assert.deepEqual((await load()).bundle.context.ownerInputFiles, bundle.context.ownerInputFiles);
    }
    assertCurrent();
    if (accepted) {
        c.store.run("DELETE FROM observations WHERE run=? AND json_extract(data,'$.type')='native-user-boundary'", original.runId);
        assert.throws(assertCurrent, /assignment owner turn/);
        await assert.rejects(load(), /assignment owner turn/);
    }
    f.pass();
});

test('oversized owner input permits the investigation reply and an unrelated assignment, without partial transfer', async t => {
    const { maximumRolePromptBytes } = await import('../../dist/app/operational-limits.js');
    const { explicitWaitResultPrefix } = await import('../../dist/controller/wait-input.js');
    const f = await structuredAssignmentWorld(t, {
        projectIds: ['P', 'Q'], runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    }), { c, parent: conversationId } = f;
    await registerOtherProject(f);
    const investigate = 'Read the consumer.';
    let requested = false, delegated = false, refusal, accepted;
    const model = scripted(context => {
        const last = context.messages.findLast(m => m.role === 'user').content.find(p => p.type === 'text').text;
        if (last.includes(investigate)) return { text: 'The current value is 2.' };
        if (last.includes(explicitWaitResultPrefix)) {
            if (!delegated) {
                delegated = true;
                return { tool: { name: 'conversation_assign', arguments: { projectId: 'P', operation: 'change', instructions: 'Export 3' } } };
            }
            const result = context.messages.findLast(m => m.role === 'toolResult');
            if (!refusal) {
                refusal = result;
                return { tool: { name: 'conversation_assign', arguments: { projectId: 'Q', operation: 'change', instructions: 'Update the title' } } };
            }
            accepted = result;
            return { text: 'Read the investigation. A narrower change request is needed.' };
        }
        if (c.store.one("SELECT id FROM conversation_inputs WHERE conversation=? AND state='QUEUED' LIMIT 1", conversationId))
            return { text: 'Reading the remaining instructions.' };
        if (!requested) {
            requested = true;
            return { tool: { name: 'conversation_assign', arguments: {
                projectId: 'P', operation: 'investigate', instructions: investigate, resultDependency: true
            } } };
        }
        return { tool: { name: 'conversation_wait', arguments: {
            resultHandles: [toolReceipt(context, 'conversation_assign').assignmentId]
        } } };
    });
    const queue = (mode, text) => c.queueConversationInput({
        conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text, mode
    });
    await queue('idle', 'Inspect and update P, and independently update the title in Q.');
    const message = 'Keep P records. '.padEnd(500_000, 'x');
    for (let bytes = 0; bytes <= maximumRolePromptBytes; bytes += message.length) await queue('steer', message);
    assert.equal((await c.runConversation({ conversationId, model })).status, 'waiting');
    await c.ordinaryCore.drain();
    assert.equal(refusal?.toolName, 'conversation_assign');
    assert.equal(refusal.isError, true);
    assert.match(refusal.content[0].text, /Consumed owner instructions exceed/);
    assert.equal(accepted?.isError, false);
    const { bundle } = await c.changeCore.bundle(f.child.workId, { stage: 'planning' }, 'planner');
    assert.equal(bundle.context.ownerRequest, 'Update the title');
    assert.equal(bundle.context.delegatingOwnerSource.assignmentInputs, undefined);
    assert.equal(c.store.all('SELECT id FROM conversation_assignments WHERE source_conversation=?', conversationId).length, 2);
    f.pass();
});

for (const project of ['P', null, 'Q']) test(`direct corrections keep the applicable owner messages across restart · ${project ?? 'unbound'}`, async t => {
    const f = await structuredAssignmentWorld(t, {
        projectIds: ['P', 'Q'], runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    }), { c } = f;
    await registerOtherProject(f);
    const conversationId = project ? c.createConversation({ projectId: project }).conversationId : f.parent;
    const file = project === 'Q' ? 'other.txt' : 'file.txt';
    const cursor = () => ({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation });
    const original = 'Export 3. Keep the public API.';
    const known = [], receipts = [];
    let target, assigned = false;
    const model = scripted(context => {
        if (assigned) {
            receipts.push(toolReceipt(context, 'conversation_assign'));
            return { text: 'The original task received the instruction.' };
        }
        assigned = true;
        return { tool: { name: 'conversation_assign', arguments: {
            projectId: 'P', operation: 'change', instructions: target ? 'Check the original API.' : 'Export 3', resultDependency: false,
            ...target && { assignmentId: target.assignmentId, conversationId: target.conversationId,
                observedDirectionRevision: c.inspectConversation(target.conversationId).directionRevision }
        } } };
    });
    async function send(raw, interrupt = false) {
        assigned = false;
        const input = await c.queueConversationInputWithContext({ ...cursor(), mode: 'idle', text: raw });
        const active = async () => {
            const reply = await c.runConversation({ conversationId, model });
            assert.equal(reply.status, interrupt ? 'interrupted' : 'delivered', reply.failure);
            await c.ordinaryCore.drain();
            return input;
        };
        if (interrupt) await interruptAfterAssignment(c, conversationId, model, () => assigned, active);
        else await active();
        if (target) known.push({ ...input, raw });
    }
    await send(original);
    target = f.child;
    await send('Keep the old labels.' + (project ? ' Read @' + file : ''));
    assert.equal(receipts[1].assignmentId, target.assignmentId);
    assert.equal(receipts[1].reentry, true);
    const earlier = (await c.changeCore.bundle(target.workId, { stage: 'planning' }, 'planner')).bundle.context;
    assert.deepEqual(earlier.ownerInputFiles, project === 'P' ? [
        { path: file, text: 'owned source', inputIds: [known[0].inputId] }
    ] : undefined);
    await fs.writeFile(path.join(f.root, 'source', 'file.txt'), 'Second captured file');
    await send('Check the spelling too.' + (project ? ' Use @' + file : ''), project === 'P');
    await c.close();
    await fs.writeFile(path.join(f.root, 'source', 'file.txt'), 'Unsubmitted update');
    const { openController } = await import('../../dist/controller/index.js');
    const cold = await openController({ installationHome: f.home });
    t.after(() => cold.close());
    const load = () => cold.changeCore.bundle(target.workId, { stage: 'source-fit' }, 'adjudicator');
    const { bundle: { context }, assertCurrent } = await load();
    assert.equal(context.delegatingOwnerSource.raw, original);
    assert.equal(context.ownerRequest, 'Export 3');
    assert.equal(context.sourceInputChain.length, 2);
    assert.ok(context.sourceInputChain.every(row => row.sourceOrigin === 'agent-governed-reentry' && row.data.effectHold));
    const expected = project === 'Q' ? [] : known;
    assert.deepEqual((context.delegatingOwnerSource.assignmentInputs ?? []).map(i => [i.inputId, i.id, i.raw]),
        expected.map(i => [i.inputId, i.sourceId, i.raw]));
    for (const input of known) assert.equal(context.requirementSourceIds.includes(input.sourceId), project !== 'Q');
    assert.deepEqual(context.ownerInputFiles, project === 'P' ? [
        { path: file, text: 'owned source', inputIds: [known[0].inputId] },
        { path: file, text: 'Second captured file', inputIds: [known[1].inputId] }
    ] : undefined);
    assertCurrent();
    const { retainedAssignmentSources } = await import('../../dist/controller/assignment-owner-inputs.js');
    const originalReview = await cold.changeCore.bundle(target.workId, { stage: 'planning' }, 'planner', undefined,
        { retained: true, assignmentInputs: retainedAssignmentSources(earlier) });
    assert.deepEqual(originalReview.bundle.context.delegatingOwnerSource, earlier.delegatingOwnerSource);
    assert.equal(originalReview.bundle.context.ownerInputFiles, undefined, 'Evidence reconstruction does not reopen the submitted files');
    assert.ok(!originalReview.bundle.context.requirementSourceIds.includes(known[1].sourceId));
    if (expected.length) {
        const db = cold.store, id = target.assignmentId;
        const saved = db.one('SELECT data FROM conversation_assignments WHERE id=?', id);
        db.run("UPDATE conversation_assignments SET data=json_remove(data,'$.reentries[0].ownerInputDigest') WHERE id=?", id);
        assert.throws(assertCurrent, /correction history/);
        await assert.rejects(load(), /correction history/);
        db.run('UPDATE conversation_assignments SET data=? WHERE id=?', saved.data, id);
        assertCurrent();
        db.run("UPDATE sources SET origin=json_remove(origin,'$.ownerInputDigest') WHERE id=?", context.sourceInputChain[0].source);
        await assert.rejects(load(), /correction history/);
    }
    f.pass();
});

async function assignedLabel(t) {
    const f = await structuredAssignmentWorld(t, {
        runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    });
    await f.assign();
    const { c, parent: conversationId, child: task } = f;
    const answer = text => c.queueConversationInputWithContext({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        text, mode: 'idle' });
    const correction = () => ({ tool: { name: 'conversation_assign', arguments: {
        projectId: 'P', operation: 'change', instructions: 'Verify the existing label.', resultDependency: false,
        assignmentId: task.assignmentId, conversationId: task.conversationId,
        observedDirectionRevision: c.inspectConversation(task.conversationId).directionRevision
    } } });
    return { c, conversationId, task, answer, correction, pass: f.pass, home: f.home };
}

test('Goal corrections cite the accepted definition on each turn and preserve earlier reviews after restart', async t => {
    const { c, conversationId, task, answer, correction, pass, home } = await assignedLabel(t);
    const { goalId } = c.createGoal({ conversationId, endpoint: 'review-ready-change', objective: 'Verify the original export.',
        criteria: ['Keep the same work'], turnLimit: 8 });
    const progress = disposition => ({ tool: { name: 'goal_progress', arguments: {
        disposition, plan: 'Review names', nextAction: 'Recheck the assignment', reason: 'Keep the owner choice', resultIds: []
    } } });
    const steps = [progress('need-owner'), { text: 'Which label should be kept?' }];
    const model = scripted(() => steps.shift() ?? { text: 'Task assigned.' });
    model.provider = 'goal-correction-' + randomUUID();
    model.definition.api = 'goal-correction-api-' + randomUUID();
    async function run(input) {
        c.startGoal({ goalId, expectedRevision: c.inspectGoal(goalId).revision, model, reconcileInputId: input?.inputId });
        const goal = await c.waitGoal(goalId);
        await c.ordinaryCore.drain();
        return goal;
    }
    assert.equal((await run()).state, 'WAITING_INPUT');
    const raw = 'Keep the label “Été”.';
    const input = await answer(raw);
    steps.push(progress('continue'), { text: 'I will check this on the next turn.' }, correction(), progress('wait-external'));
    const goal = await run(input);
    assert.equal(goal.state, 'WAITING_DEPENDENCY', goal.reason);
    const [link] = c.goalCore.links(goalId);
    assert.equal(link.work, task.workId);
    const { bundle: { context } } = await c.changeCore.bundle(task.workId, { stage: 'source-fit' }, 'adjudicator');
    assert.equal(context.sourceInputChain.length, 1);
    const [instruction] = context.sourceInputChain;
    assert.equal(instruction.sourceOrigin, 'agent-governed-reentry');
    assert.equal(instruction.input_id, link.goalReentry.inputId);
    assert.ok(context.requirementSourceIds.includes(input.sourceId));
    const first = context.delegatingOwnerSource;
    assert.equal(first.acceptedGoal, undefined, 'The original assignment predates the Goal');
    assert.deepEqual(first.assignmentInputs.map(i => [i.inputId, i.raw]), [[input.inputId, raw]]);
    const definition = (g, source) => ({
        goalId, revision: g.revision, objective: g.objective, criteria: g.criteria, endpoint: g.endpoint, sources: [source]
    });
    assert.deepEqual(first.reentryGoals, [definition(goal, instruction.source)]);

    steps.push(correction(), progress('wait-external'));
    const repeated = await run();
    assert.equal(repeated.state, 'WAITING_DEPENDENCY', repeated.reason);
    const { bundle: previous } = await c.changeCore.bundle(task.workId, { stage: 'source-fit' }, 'adjudicator');
    const owner = previous.context.delegatingOwnerSource;
    assert.deepEqual(owner.assignmentInputs, first.assignmentInputs);
    assert.deepEqual(owner.reentryGoals, [...first.reentryGoals, definition(repeated, previous.context.sourceInputChain[1].source)]);

    c.reviseGoal({ goalId, expectedRevision: repeated.revision, endpoint: goal.endpoint, objective: 'Confirm labels after accessibility review.',
        criteria: ['The label is accessible'], reason: 'Review a separate correction.' });
    const pending = await c.changeCore.bundle(task.workId, { stage: 'source-fit' }, 'adjudicator');
    assert.deepEqual(pending.bundle.context.delegatingOwnerSource, owner, 'An edit alone cannot change the assigned task');
    steps.push(correction(), progress('wait-external'));
    const revised = await run();
    assert.equal(revised.state, 'WAITING_DEPENDENCY', revised.reason);
    await c.close();

    const { openController } = await import('../../dist/controller/index.js');
    const cold = await openController({ installationHome: home });
    t.after(() => cold.close());
    const read = async options => (await cold.changeCore.bundle(task.workId, { stage: 'source-fit' }, 'adjudicator', undefined, options)).bundle.context;
    const updated = await read();
    assert.equal(updated.sourceInputChain.length, 3);
    const change = updated.sourceInputChain[2];
    assert.deepEqual(updated.delegatingOwnerSource, { ...owner, reentryGoals: [...owner.reentryGoals, definition(revised, change.source)] });
    const { retainedAssignmentSources } = await import('../../dist/controller/assignment-owner-inputs.js');
    const retained = await read({ retained: true, assignmentInputs: retainedAssignmentSources(previous.context) });
    assert.deepEqual(retained.delegatingOwnerSource, owner);
    cold.store.run("UPDATE conversation_inputs SET data=json_remove(data,'$.ownerContext.ownerGoalHash') WHERE id=?", change.input_id);
    await assert.rejects(read(), /correction owner input|correction Goal/);
    pass();
});

test('corrective reentry counts the distinct sources published to roles before accepting the direction', async t => {
    const { c, conversationId, task, answer, correction, pass } = await assignedLabel(t);
    const bundle = async () => (await c.changeCore.bundle(task.workId, { stage: 'planning' }, 'planner')).bundle.context;
    const { maximumRequirementSourceIds, requirementSourceIds } = await import('../../dist/workflow/role-input.js');
    const fixed = requirementSourceIds(await bundle());
    const impacts = c.interactions.impacts.bind(c.interactions);
    // Control only the volume of earlier directions. The last two rows share existing IDs.
    const earlier = Array.from({ length: maximumRequirementSourceIds - fixed.length - 2 }, () => randomUUID());
    const rows = [...earlier, fixed[0], earlier[0]].map((source, i) => ({
        source, revision: i + 1, input_id: randomUUID(), data: { effectHold: false }, text: 'Keep the spelling.'
    }));
    c.interactions.impacts = (work, ...args) => [...(work === task.workId ? rows : []), ...impacts(work, ...args)];
    async function correct(text) {
        const input = await answer(text);
        const steps = [correction()];
        let receipt;
        const model = scripted(context => {
            if (steps.length) return steps.shift();
            receipt = context.messages.findLast(m => m.role === 'toolResult');
            return { text: 'I checked the original task.' };
        });
        model.provider = 'count-owner-' + randomUUID();
        model.definition.api = 'count-owner-api-' + randomUUID();
        const status = await c.runConversation({ conversationId, model });
        assert.equal(status.status, 'delivered', status.failure);
        await c.ordinaryCore.drain();
        return { receipt, input };
    }
    const first = await correct('Keep the label.');
    assert.equal(first.receipt.isError, false, first.receipt.content[0].text);
    const ids = requirementSourceIds(await bundle());
    assert.equal(ids.length, maximumRequirementSourceIds);
    assert.ok(ids.includes(first.input.sourceId));
    const before = c.inspectConversation(task.conversationId).directionRevision;
    const next = await correct('Keep the API.');
    assert.equal(next.receipt.isError, true, next.receipt.content[0].text);
    assert.match(next.receipt.content[0].text, /requirement source/i);
    assert.equal(c.inspectConversation(task.conversationId).directionRevision, before);
    assert.equal(impacts(task.workId).length, 1);
    assert.deepEqual(requirementSourceIds(await bundle()), ids);
    pass();
});

// Interrupt the coordinator after its change has been accepted. The original
// task must keep its evidence even though the caller's input is queued again.
async function interruptAfterAssignment(c, conversationId, model, assigned, run) {
    const stream = model.definition.streamSimple.bind(model.definition);
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    model.definition.streamSimple = async (selection, context, options) => {
        if (assigned()) {
            entered.resolve(toolReceipt(context, 'conversation_assign'));
            await release.promise;
        }
        return stream(selection, context, options);
    };
    const active = run();
    const receipt = await Promise.race([entered.promise, active.then(() => assert.fail('Missing assignment receipt'))]);
    const stop = c.interruptConversation({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation });
    release.resolve();
    await stop;
    const input = await active;
    const data = JSON.parse(c.store.one('SELECT data FROM conversation_assignments WHERE id=?', receipt.assignmentId).data);
    const actor = receipt.reentry ? data.reentries.at(-1).actor : data.source;
    assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', actor.initialInputId).state, 'QUEUED');
    return input;
}

for (const [project, stop] of [[false], [true], [true, true]])
test(`two completed investigations retain the request after reopen (${project ? 'P' : 'unbound'}${stop ? ', interrupted' : ''})`, async t => {
    const f = await structuredAssignmentWorld(t, {
        runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    }), { c } = f;
    const conversationId = project ? c.createConversation({ projectId: 'P' }).conversationId : f.parent;
    const question = 'What is the current value?';
    const raw = 'Inspect twice, then export 3. Preserve owner choice 10.' + (project ? ' See @file.txt' : '');
    const prequeued = 'Keep the public names stable.';
    let early;
    const investigations = ['Read the consumer.', 'Check its public interface.'];
    let waiting = false, assigned = false, acknowledged = false;
    const remaining = investigations.slice();
    const model = scripted(context => {
        const user = context.messages.findLast(m => m.role === 'user');
        const text = user.content.filter(p => p.type === 'text').map(p => p.text).join('');
        if (investigations.some(instruction => text.includes(instruction))) return { text: 'The investigation is complete.' };
        if (text.includes(question)) return { text: 'The existing value is 2.' };
        if (text.includes(raw) && c.store.one('SELECT state FROM conversation_inputs WHERE id=?', early.inputId).state !== 'CONSUMED')
            return { text: 'Reading the queued message.' };
        if (waiting) {
            if (steer.pending()) return { text: 'Reading the correction.' };
            waiting = false;
            return { tool: { name: 'conversation_wait', arguments: {
                resultHandles: [toolReceipt(context, 'conversation_assign').assignmentId]
            } } };
        }
        if (remaining.length === 1 && !acknowledged) {
            acknowledged = true;
            return { tool: { name: 'conversation_acknowledge_input', arguments: {
                inputId: steer.message().inputId, classification: 'ambiguous', requirementIds: [], summary: 'Assess the correction independently.'
            } } };
        }
        if (assigned) return { text: 'Assigned the requested change.' };
        const instructions = remaining.shift();
        waiting = !!instructions;
        assigned = !instructions;
        return { tool: { name: 'conversation_assign', arguments: {
            operation: instructions ? 'investigate' : 'change', projectId: 'P',
            instructions: instructions ?? 'Export 3', resultDependency: true
        } } };
    });
    const steer = steerDuring(c, conversationId, model, context =>
        context.messages.some(m => m.role === 'toolResult' && m.toolName === 'conversation_assign'));
    async function send(text, status) {
        const input = await c.queueConversationInputWithContext({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text, mode: 'idle' });
        if (text === raw) early = await c.queueConversationInput({
            conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text: prequeued, mode: 'steer'
        });
        const result = await c.runConversation({ conversationId, model });
        assert.equal(result.status, status);
        await c.ordinaryCore.drain();
        return input;
    }
    await send(question, 'delivered');
    const run = () => send(raw, 'waiting');
    const request = stop ? await interruptAfterAssignment(c, conversationId, model, () => assigned, run) : await run();
    const { workId } = f.child;
    await c.close();
    await fs.writeFile(path.join(f.root, 'source', 'file.txt'), 'Replaced after the investigations.');
    const { openController } = await import('../../dist/controller/index.js');
    const reopened = await openController({ installationHome: f.home });
    t.after(() => reopened.close());
    const s = reopened.store;
    const load = () => reopened.changeCore.bundle(workId, { stage: 'planning' }, 'planner');
    const { bundle, assertCurrent } = await load();
    const context = bundle.context, actor = context.sourceProvenance.actor;
    assert.notEqual(actor.initialInputId, request.inputId);
    assert.deepEqual(context.ownerInputFiles, project ? [{ path: 'file.txt', text: 'owned source', inputIds: [request.inputId] }] : undefined);
    assert.equal(context.ownerRequest, 'Export 3');
    assert.deepEqual(context.delegatingOwnerSource.assignmentInputs, [{
        id: request.sourceId, raw, inputId: request.inputId, directionRevision: request.directionRevision,
        origin: { kind: 'owner-conversation-input' }, mode: 'idle', via: 'investigation-wait'
    }, {
        id: early.sourceId, raw: prequeued, inputId: early.inputId, directionRevision: early.directionRevision,
        origin: { kind: 'owner-conversation-input' }, mode: 'steer', via: 'investigation-wait'
    }, { ...steer.message(), via: 'investigation-wait' }]);
    const correction = s.one('SELECT data FROM conversation_directions WHERE conversation=? AND source=?', conversationId, steer.message().id);
    assert.equal(JSON.parse(correction.data).claim.classification, 'ambiguous');
    assert.ok(context.requirementSourceIds.includes(early.sourceId));
    assert.ok(context.requirementSourceIds.includes(steer.message().id));
    const generated = s.all(`SELECT i.source,r.id,r.data FROM runs r JOIN conversation_inputs i ON i.id=json_extract(r.data,'$.initialInputId')
        JOIN sources source ON source.id=i.source WHERE r.work=? AND json_extract(source.origin,'$.kind')='agent-conversation-input'
        ORDER BY r.generation`, actor.workId);
    assert.equal(generated.length, 2);
    assert.ok(context.requirementSourceIds.includes(request.sourceId));
    assert.ok(generated.every(row => !context.requirementSourceIds.includes(row.source)));
    s.run("UPDATE runs SET data=json_set(data,'$.waitInputDigest',?) WHERE id=?", JSON.parse(generated[1].data).waitInputDigest, generated[0].id);
    assert.throws(assertCurrent, /Consumed wait correspondence/);
    await assert.rejects(load(), /Consumed wait correspondence/);
    s.run('UPDATE runs SET data=? WHERE id=?', generated[0].data, generated[0].id);
    assertCurrent();
    f.pass();
});

for (const { project, target = 'P', stop, operation = 'investigate', companion } of [
    {}, { project: 'P' }, { target: 'Q' }, { project: 'P', stop: true },
    { operation: 'change' }, { operation: 'change', project: 'P', stop: true }, { operation: 'change', target: 'Q' },
    { operation: 'change', companion: 'P' }, { operation: 'change', companion: 'Q' }
]) test(`ordinary WAIT for ${operation === 'change' ? 'an earlier change' : 'an earlier investigation'} in P${companion ? ' plus ' + companion : ''} · ${project ?? 'unbound'} to ${target}${stop ? ', interrupted' : ''}`, async t => {
    const f = await structuredAssignmentWorld(t, {
        projectIds: ['P', 'Q'], runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    }), { c } = f;
    await registerOtherProject(f);
    const conversationId = project ? c.createConversation({ projectId: project }).conversationId : f.parent;
    const change = operation === 'change';
    const question = change ? 'Prepare the first change.' : 'Investigate the existing value.';
    const raw = 'Use the result to export 3. Keep the old labels.' + (project ? ' See @file.txt' : '');
    const steering = 'Preserve the public names too.';
    const inspect = 'Read the value used by the client.';
    const assign = (projectId, operation, instructions) => ({ tool: { name: 'conversation_assign',
        arguments: { projectId, operation, instructions, resultDependency: false } } });
    let handle, update, sent = false, investigating = false, waited = false;
    const model = scripted(context => {
        const last = context.messages.findLast(m => m.role === 'user');
        const includes = text => last.content.some(p => p.text?.includes(text));
        if (includes(inspect)) return { text: 'The value is 2.' };
        if (includes(question)) {
            if (!context.messages.some(m => m.role === 'toolResult' && m.toolName === 'conversation_assign'))
                return assign('P', operation, change ? 'Prepare the first export.' : inspect);
            handle = toolReceipt(context, 'conversation_assign').assignmentId;
            return { text: 'Task assigned.' };
        }
        if (includes(raw)) return { text: 'Reading the queued message.' };
        if (includes(steering)) {
            if (companion && !investigating) {
                investigating = true;
                return assign(companion, 'investigate', inspect);
            }
            if (waited) return { text: 'The original task needs recovery.' };
            waited = true;
            const resultHandles = companion ? [handle, toolReceipt(context, 'conversation_assign').assignmentId] : [handle];
            return { tool: { name: 'conversation_wait', arguments: { resultHandles } } };
        }
        if (sent) return { text: 'Assigned.' };
        sent = true;
        return assign(target, 'change', 'Export 3');
    });
    async function send(text, status) {
        const queue = (text, mode) => c.queueConversationInputWithContext({
            conversationId, expectedGeneration: c.inspectConversation(conversationId).generation, text, mode
        });
        const input = await queue(text, 'idle');
        if (text === raw) update = await queue(steering, 'steer');
        assert.equal((await c.runConversation({ conversationId, model })).status, status);
        await c.ordinaryCore.drain();
        return input;
    }
    await send(question, 'delivered');
    assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', handle).state, 'COMPLETE');
    const run = () => send(raw, 'waiting');
    const request = stop ? await interruptAfterAssignment(c, conversationId, model, () => sent, run) : await run();
    const { workId } = f.child;
    await c.close();
    await fs.writeFile(path.join(f.root, 'source', 'file.txt'), 'Replaced after the request.');
    const { openController } = await import('../../dist/controller/index.js');
    const cold = await openController({ installationHome: f.home });
    t.after(() => cold.close());
    const load = () => cold.changeCore.bundle(workId, { stage: 'planning' }, 'planner');
    const { bundle: { context }, assertCurrent } = await load();
    const received = target === 'P' && companion !== 'Q';
    const message = ({ inputId, sourceId: id, directionRevision }, raw, mode) => ({
        id, raw, inputId, directionRevision, origin: { kind: 'owner-conversation-input' }, mode, via: change ? 'change-wait' : 'investigation-wait'
    });
    assert.equal(context.delegatingOwnerSource.raw, question);
    assert.deepEqual(context.delegatingOwnerSource.assignmentInputs, received ?
        [message(request, raw, 'idle'), message(update, steering, 'steer')] : undefined);
    for (const input of [request, update]) assert.equal(context.requirementSourceIds.includes(input.sourceId), received);
    assert.deepEqual(context.ownerInputFiles, project ? [{ path: 'file.txt', text: 'owned source', inputIds: [request.inputId] }] : undefined);
    if (received) {
        const run = context.sourceProvenance.actor.runId;
        const { data } = cold.store.one('SELECT data FROM runs WHERE id=?', run);
        cold.store.run("UPDATE runs SET data=json_remove(data,'$.waitInputDigest') WHERE id=?", run);
        assert.throws(assertCurrent, /assignment WAIT instructions changed/);
        await assert.rejects(load(), /assignment WAIT instructions changed/);
        cold.store.run('UPDATE runs SET data=? WHERE id=?', data, run);
        assertCurrent();
        cold.store.run("UPDATE conversation_inputs SET mode='follow-up' WHERE id=?", update.inputId);
        assert.throws(assertCurrent, /Consumed wait correspondence/);
        await assert.rejects(load(), /Consumed wait correspondence/);
    }
    f.pass();
});

for (const { project, operation, delayed, companion, outside, route } of [
    { operation: 'investigate', route: 'an investigation' },
    { operation: 'investigate', project: true, route: 'a project-bound investigation' },
    { operation: 'change', route: 'a completed change' },
    { operation: 'change', companion: 'Q', route: 'changes across two projects' },
    { operation: 'investigate', delayed: true, route: 'waiting on an earlier investigation' },
    { operation: 'change', delayed: true, route: 'waiting on an earlier change' },
    { operation: 'investigate', delayed: true, companion: 'P', route: 'an earlier investigation and a current change' },
    { operation: 'change', delayed: true, companion: 'Q', route: 'two projects assigned in separate turns' },
    { operation: 'investigate', outside: true, route: 'waiting on a pre-Goal investigation by the same conversation' },
    { operation: 'change', outside: true, route: 'waiting on a pre-Goal change by the same conversation' }
]) test('automatic goal scopes owner answers after ' + route, async t => {
    const f = await structuredAssignmentWorld(t, {
        projectIds: ['P', 'Q'], runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled', image: 'sha256:' + 'a'.repeat(64) }
    }), { c } = f;
    const conversationId = project ? c.createConversation({ projectId: 'P' }).conversationId : f.parent;
    await registerOtherProject(f);
    const objective = 'Confirm the locale for P and separately update the title in Q.';
    const steps = [], task = operation === 'investigate' ? 'Inspect the existing language selector.' : 'Add a language selector.';
    const progress = disposition => ({ tool: { name: 'goal_progress', arguments: {
        disposition, plan: 'Check the public interface', nextAction: 'Confirm defaults', reason: 'Preserve existing behavior', resultIds: []
    } } });
    const assign = (projectId, instructions, resultDependency) => ({ tool: {
        name: 'conversation_assign', arguments: { projectId, instructions, operation: 'change', resultDependency }
    } });
    const model = scripted(context => {
        const last = context.messages.findLast(m => m.role === 'user');
        if (last.content.some(part => part.text?.includes(task))) return { text: 'The selector already exists.' };
        const step = steps.shift();
        return typeof step === 'function' ? step(context) : step ?? { text: 'Done.' };
    });
    model.provider = 'goal-inputs-' + randomUUID();
    model.definition.api = 'goal-inputs-api-' + randomUUID();
    const handles = [];
    const remember = context => handles.push(toolReceipt(context, 'conversation_assign').assignmentId);
    if (outside) {
        steps.push({ tool: { name: 'conversation_assign', arguments: {
            projectId: 'P', operation, instructions: task, resultDependency: false
        } } }, context => {
            remember(context);
            return { text: 'I assigned the earlier task.' };
        });
        await c.queueConversationInputWithContext({ conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
            text: 'Prepare the initial defaults.', mode: 'idle' });
        await c.runConversation({ conversationId, model });
        await c.ordinaryCore.drain();
        assert.equal(c.store.one('SELECT state FROM conversation_assignments WHERE id=?', handles[0]).state, 'COMPLETE');
    }
    const { goalId } = c.createGoal({ conversationId, endpoint: 'review-ready-change', objective, criteria: ['Respect the owner choices'], turnLimit: 12 });
    async function run(input, ...actions) {
        steps.push(...actions);
        c.startGoal({ goalId, expectedRevision: c.inspectGoal(goalId).revision, model, reconcileInputId: input?.inputId });
        const view = await c.waitGoal(goalId);
        await c.ordinaryCore.drain();
        assert.equal(steps.length, 0, view.reason);
        return view;
    }
    async function answer(input, question, raw) {
        const held = await run(input, progress('need-owner'), { text: question });
        assert.equal(held.state, 'WAITING_INPUT', held.reason);
        const expectedGeneration = c.inspectConversation(conversationId).generation;
        return { raw, ...await c.queueConversationInputWithContext({ conversationId, expectedGeneration, text: raw, mode: 'idle' }) };
    }
    const first = await answer(undefined, 'Which locale for P?', '  Keep fr-CA as the default.  ' + (project ? 'See @file.txt' : ''));
    const second = await answer(first, 'Which spelling?', 'Preserve the label “Été”.');
    const assignments = outside ? [] : [{ tool: { name: 'conversation_assign', arguments: {
        projectId: 'P', operation, instructions: task, resultDependency: !delayed
    } } }];
    if (delayed) assignments.push(context => {
        remember(context);
        return progress('continue');
    }, { text: 'I will check this task on the next turn.' });
    if (companion) assignments.push(context => {
        if (!delayed) remember(context);
        return assign(companion, 'Prepare a heading.', true);
    });
    const view = await run(second, ...assignments, context => {
        if (companion || !delayed && !outside) remember(context);
        return { tool: { name: 'conversation_wait', arguments: { resultHandles: handles } } };
    }, progress('continue'), { text: 'I will check both tasks.' },
    assign('P', 'Update the default locale.'), { tool: { name: 'conversation_acknowledge_input', arguments: {
        inputId: first.inputId, classification: 'ambiguous', requirementIds: [], summary: 'Check the owner choice independently.'
    } } }, assign('Q', 'Update the heading.'), progress('wait-external'), { text: 'Tasks assigned.' });
    assert.equal(view.state, 'WAITING_DEPENDENCY', view.reason);
    await c.close();
    const { openController } = await import('../../dist/controller/index.js');
    const cold = await openController({ installationHome: f.home });
    t.after(() => cold.close());
    const s = cold.store;
    const claim = s.one("SELECT json_extract(data,'$.claim.inputId') AS input FROM conversation_directions WHERE source=?", first.sourceId);
    assert.equal(claim.input, first.inputId);
    const load = project => {
        const task = s.one(`SELECT work FROM conversation_assignments WHERE source_conversation=? AND json_extract(data,'$.projectId')=?
            AND json_extract(data,'$.operation')='change' ORDER BY rowid DESC LIMIT 1`, conversationId, project);
        return cold.changeCore.bundle(task.work, { stage: 'planning' }, 'planner');
    };
    const { bundle, assertCurrent } = await load('P'), { context } = bundle;
    assert.equal(context.ownerRequest, 'Update the default locale.');
    assert.equal(context.delegatingOwnerSource.acceptedGoal.objective, objective);
    const other = (await load('Q')).bundle.context;
    assert.equal(other.delegatingOwnerSource.assignmentInputs, undefined);
    if (companion === 'Q' || outside) {
        assert.equal(context.delegatingOwnerSource.assignmentInputs, undefined);
        for (const input of [first, second]) {
            assert.ok(!context.requirementSourceIds.includes(input.sourceId));
            assert.ok(!other.requirementSourceIds.includes(input.sourceId));
        }
        f.pass();
        return;
    }
    assert.deepEqual(context.delegatingOwnerSource.assignmentInputs.map(i => [i.inputId, i.id, i.raw]),
        [first, second].map(i => [i.inputId, i.sourceId, i.raw]));
    assert.deepEqual(context.sourceInputChain, []);
    assert.deepEqual(context.ownerInputFiles, project ? [{ path: 'file.txt', text: 'owned source', inputIds: [first.inputId] }] : undefined);
    assert.equal(other.ownerInputFiles, undefined);
    for (const input of [first, second]) {
        assert.ok(context.requirementSourceIds.includes(input.sourceId));
        assert.ok(!other.requirementSourceIds.includes(input.sourceId));
        assert.ok(nativeRoleFraming('planner', bundle, 'goal-answers', 3).prompt.includes(input.raw));
    }
    s.run("UPDATE conversation_inputs SET mode='steer' WHERE id=?", second.inputId);
    assert.throws(assertCurrent, /goal reference/);
    await assert.rejects(load('P'), /goal reference/);
    s.run("UPDATE conversation_inputs SET mode='idle' WHERE id=?", second.inputId);
    assertCurrent();
    if (operation === 'change' || delayed) {
        const waited = s.one(`SELECT id,data FROM runs WHERE json_type(data,'$.goalWaitDigest')='text'
            AND id IN (SELECT run FROM goal_attempts WHERE goal=?)`, goalId);
        assert.ok(waited);
        s.run("UPDATE runs SET data=json_set(data,'$.goalWaitDigest','changed') WHERE id=?", waited.id);
        await assert.rejects(load('P'), /Consumed wait correspondence/);
        s.run("UPDATE runs SET data=? WHERE id=?", waited.data, waited.id);
        assertCurrent();
    }
    f.pass();
});
