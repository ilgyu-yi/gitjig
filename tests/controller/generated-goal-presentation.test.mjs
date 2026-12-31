import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {Store} from '../../dist/controller/store.js';
import {Interactions} from '../../dist/controller/interaction.js';
import {observeHostInputPresentation, readGeneratedGoalObjective, readNativeInputPresentation} from '../../dist/controller/captured-input-presentation.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const generated = 'Continue the retained goal. Plan, execute, verify and replan as needed. Use goal_status and goal_progress; do not stop at a progress-only reply. All original task/authority gates remain applicable.';

async function world(t, priorPrompt, endpoint) {
    const root = await temporaryDirectory('generated-goal-presentation');
    const store = new Store(path.join(root, 'state.sqlite'));
    t.after(async () => { store.close(); await fs.rm(root, {recursive: true, force: true}); });
    const interactions = new Interactions(store, () => {});
    const {conversationId} = interactions.create();
    const manager = SessionManager.create(root, root), sessionId = manager.getSessionId();
    if (priorPrompt) {
        const prior = interactions.enqueue({conversationId, expectedGeneration: 0, mode: 'idle', text: priorPrompt});
        store.run("UPDATE conversation_inputs SET state='CONSUMED' WHERE id=?", prior.inputId);
    }
    const created = {objective: 'Explain the owner’s original value', criteria: ['Keep the exact reason'], ...(endpoint === undefined ? {} : {endpoint})};
    const uid = process.getuid?.();
    store.run("INSERT INTO goals VALUES('G',?,2,'ACTIVE',?)", conversationId, JSON.stringify(created));
    store.run("INSERT INTO goal_events VALUES('created','G','created',?)", JSON.stringify({uid,...created,turnLimit:8}));
    const accept = (id, revision, definition) => {
        const definitionHash = sha(definition);
        const decision = {version:1,acceptedGoalRevision:revision,definitionHash,conversationId,turnLimit:8,inputId:null,uid};
        const event = {id,goal:'G',kind:'owner-resume',data:JSON.stringify(decision)};
        store.run('INSERT INTO goal_events VALUES(?,?,?,?)', ...Object.values(event));
        return {version:1,eventId:event.id,eventFingerprint:sha(event),goalId:'G',goalRevision:revision,conversationId,definitionHash,turnLimit:8};
    };
    const initialProof = accept('accepted', 2, created);
    const revise = (revision, definition) => store.tx(() => {
        const previous = JSON.parse(store.one("SELECT data FROM goals WHERE id='G'").data);
        store.run("UPDATE goals SET revision=?,data=? WHERE id='G'",revision,JSON.stringify(definition));
        store.run("INSERT INTO goal_events VALUES(?,'G','owner-definition',?)",'revision-'+revision,JSON.stringify({uid,previous}));
    });
    const prompt = (text = generated) => ({role:'user',content:[{type:'text',text}],timestamp:Date.now()});
    const input = (owner = false) => {
        const request = {conversationId,expectedGeneration:interactions.inspect(conversationId).generation,mode:'idle',text:generated};
        return owner ? interactions.enqueue(request) : interactions.enqueueGenerated(request, {goalId:'G',revision:2});
    };
    const admit = (item, ordinal, kind = 'author', ownerContinuation = initialProof) => {
        const runId = 'run-' + ordinal, workId = 'work', generation = interactions.inspect(conversationId).generation + 1;
        if (!store.one('SELECT id FROM works WHERE id=?', workId))
            store.run("INSERT INTO works VALUES(?,NULL,?,NULL,?,'ACTIVE',1,1,NULL,'{}')", workId,item.sourceId,workId);
        store.run("UPDATE conversations SET generation=? WHERE id=?",generation,conversationId);
        store.run("UPDATE conversation_inputs SET state='CONSUMED',work=?,generation=? WHERE id=?",workId,generation,item.inputId);
        store.run("INSERT INTO runs VALUES(?,?,1,1,'SETTLED',?,'consumed',?)",runId,workId,root,
            JSON.stringify({kind:'ordinary-conversation',conversation:conversationId,nativeSessionId:sessionId,initialInputId:item.inputId}));
        const identity = {conversationId,workId,runId,launchId:null,generation,directionRevision:item.directionRevision,initialInputId:item.inputId};
        store.run("INSERT INTO goal_attempts VALUES(?,'G',?,?,?,?,?,'SETTLED',?,?)",'attempt-'+ordinal,ordinal,kind,conversationId,item.inputId,runId,ownerContinuation.goalRevision,
            JSON.stringify({identity,ownerContinuation}));
        return identity;
    };
    const observe = async (identity, message = prompt()) => {
        observeHostInputPresentation(store,identity,manager,message,generated);
        const entry = manager.appendMessage(message);
        await Promise.resolve();
        return entry;
    };
    const read = (entry, text = generated, session = sessionId) => readNativeInputPresentation(store,conversationId,session,entry,text);
    return {store,interactions,conversationId,manager,created,accept,revise,input,admit,observe,read,prompt};
}

test('generated goal displays only exact author entries, including the same session after a definition revision', async t => {
    const f = await world(t);
    const first = f.input();
    assert.equal(readGeneratedGoalObjective(f.store, f.conversationId, first.inputId), undefined);
    assert.equal(f.interactions.inspect(f.conversationId).label, 'Control conversation');
    assert.equal(f.interactions.list().find(view => view.conversationId === f.conversationId).label, 'Control conversation');
    const identity = f.admit(first, 1), firstEntry = await f.observe(identity);
    const expected = {kind:'goal-author',objective:f.created.objective,ordinal:1};
    assert.deepEqual(f.read(firstEntry), expected);
    assert.deepEqual(readGeneratedGoalObjective(f.store,f.conversationId,first.inputId,identity.runId), {objective:f.created.objective,ordinal:1});
    assert.equal(readGeneratedGoalObjective(f.store,f.conversationId,first.inputId,'foreign-run'),undefined);
    assert.equal(f.interactions.inspect(f.conversationId).label, f.created.objective);

    const second = await f.observe(f.admit(f.input(), 2));
    assert.deepEqual(f.read(second), {...expected,ordinal:2});
    const literal = await f.observe(f.admit(f.input(true), 3));
    assert.equal(f.read(literal), undefined, 'Identical owner input bytes remain literal');
    const reviewer = await f.observe(f.admit(f.input(),4,'reviewer'));
    assert.equal(f.read(reviewer), undefined, 'A generated reviewer input does not become an author entry');
    assert.equal(f.read(firstEntry, generated, 'foreign-session'), undefined);
    assert.equal(f.read(firstEntry, generated + ' changed'), undefined);
    assert.equal(f.read(f.manager.appendMessage(f.prompt())), undefined, 'An unobserved same-text SDK entry is not reclassified');

    f.revise(3,{objective:'Adopt a different objective',criteria:['New criterion']});
    assert.deepEqual(f.read(firstEntry), expected);
    assert.equal(f.interactions.inspect(f.conversationId).label, f.created.objective);
    assert.equal(f.interactions.list().find(view => view.conversationId === f.conversationId).label, f.created.objective);
    const renamed = f.interactions.name({conversationId:f.conversationId, expectedGeneration:4, name:'Explicit owner label'});
    assert.equal(renamed.label,'Explicit owner label');
    assert.match(await fs.readFile(f.manager.getSessionFile(),'utf8'), /Continue the retained goal/u);
    assert.equal(f.store.one('SELECT raw FROM sources WHERE id=?', first.sourceId).raw, generated);
});

test('prior human title wins and inconsistent author event or entry proof remains literal', async t => {
    const f = await world(t, 'Original human title');
    const input = f.input(), identity = f.admit(input,1), entry = await f.observe(identity);
    assert.equal(f.interactions.inspect(f.conversationId).label,'Original human title');
    assert.equal(f.read(entry).kind,'goal-author');
    const row = f.store.one('SELECT id,data FROM observations WHERE run=?',identity.runId);
    f.store.run("UPDATE observations SET data=json_set(data,'$.attemptId','foreign') WHERE id=?",row.id);
    assert.equal(f.read(entry),undefined);
    f.store.run('UPDATE observations SET data=? WHERE id=?',row.data,row.id);
    const attempt = f.store.one('SELECT id,data FROM goal_attempts WHERE run=?',identity.runId);
    f.store.run("UPDATE goal_attempts SET data=json_set(data,'$.identity.directionRevision',99) WHERE id=?",attempt.id);
    assert.equal(f.read(entry),undefined);
    f.store.run('UPDATE goal_attempts SET data=? WHERE id=?',attempt.data,attempt.id);
    f.store.run("UPDATE goal_events SET data=json_set(data,'$.turnLimit',9) WHERE id='accepted'");
    assert.equal(f.read(entry),undefined);
    assert.equal(readGeneratedGoalObjective(f.store,f.conversationId,input.inputId),undefined);
});

for (const previouslyObserved of [true, false])
test(`re-admission under a revised goal preserves original presentation (${previouslyObserved ? 'prompted' : 'unprompted'})`, async t => {
    const f = await world(t);
    const input = f.input(), interrupted = f.admit(input, 1);
    const originalEntry = previouslyObserved ? await f.observe(interrupted) : undefined;
    const originalView = {kind:'goal-author',objective:f.created.objective,ordinal:1};
    f.store.run("UPDATE goal_attempts SET state='INTERRUPTED' WHERE run=?", interrupted.runId);
    f.store.run("UPDATE conversation_inputs SET state='QUEUED' WHERE id=?", input.inputId);
    assert.deepEqual(readGeneratedGoalObjective(f.store,f.conversationId,input.inputId),{objective:f.created.objective,ordinal:1});
    if (originalEntry) assert.deepEqual(f.read(originalEntry),originalView);

    const revised = {objective:'Explain the revised owner value',criteria:['Preserve the accepted revised reason']};
    f.revise(4, revised);
    const identity = f.admit(input, 2, 'author', f.accept('accepted-later', 4, revised));
    const entry = await f.observe(identity);
    assert.deepEqual(readGeneratedGoalObjective(f.store,f.conversationId,input.inputId,interrupted.runId),{objective:f.created.objective,ordinal:1});
    assert.deepEqual(readGeneratedGoalObjective(f.store,f.conversationId,input.inputId,identity.runId),{objective:revised.objective,ordinal:2});
    assert.equal(f.interactions.inspect(f.conversationId).label,f.created.objective);
    if (originalEntry) assert.deepEqual(f.read(originalEntry),originalView);
    assert.deepEqual(f.read(entry),{kind:'goal-author',objective:revised.objective,ordinal:2});

    f.revise(5,{objective:'A newer objective',criteria:['New reason']});
    assert.deepEqual(f.read(entry),{kind:'goal-author',objective:revised.objective,ordinal:2});

    const oldRun = f.store.one('SELECT data FROM runs WHERE id=?',interrupted.runId);
    f.store.run("UPDATE runs SET data='{}' WHERE id=?",interrupted.runId);
    assert.equal(f.interactions.inspect(f.conversationId).label,'Control conversation');
    assert.deepEqual(f.read(entry),{kind:'goal-author',objective:revised.objective,ordinal:2});
    f.store.run('UPDATE runs SET data=? WHERE id=?',oldRun.data,interrupted.runId);
    f.store.run("UPDATE goal_attempts SET data=json_set(data,'$.unused',?) WHERE run=?",'x'.repeat(1048577),interrupted.runId);
    assert.equal(f.interactions.inspect(f.conversationId).label,'Control conversation');
    assert.deepEqual(f.read(entry),{kind:'goal-author',objective:revised.objective,ordinal:2});
});

test('historical objective uses the first definition change after the accepted owner decision', async t => {
    const f = await world(t);
    const definition = revision => ({objective:`Owner objective after revision ${revision}`,criteria:['Exact approved criterion']});
    for (let revision = 3; revision <= 68; revision++) f.revise(revision,definition(revision));
    const input = f.input();
    const identity = f.admit(input,1,'author',f.accept('actual-admission',68,definition(68)));
    const entry = await f.observe(identity), expected = {kind:'goal-author',objective:definition(68).objective,ordinal:1};
    assert.deepEqual(f.read(entry),expected);
    for (let revision = 69; revision <= 135; revision++) f.revise(revision,definition(revision));
    assert.deepEqual(f.read(entry),expected);
    assert.equal(f.interactions.inspect(f.conversationId).label,expected.objective);

    // A later event with matching bytes cannot replace the original witness.
    f.store.run("UPDATE goal_events SET data=(SELECT data FROM goal_events WHERE id='revision-69') WHERE id='revision-70'");
    f.store.run("UPDATE goal_events SET data='{}' WHERE id='revision-69'");
    assert.equal(f.read(entry),undefined);
    assert.equal(readGeneratedGoalObjective(f.store,f.conversationId,input.inputId),undefined);
});

for (const endpoint of ['response','review-ready-change','landed-change']) test('declared endpoint remains part of original author presentation proof · '+endpoint,async t=>{
    const f=await world(t,undefined,endpoint),input=f.input(),identity=f.admit(input,1),entry=await f.observe(identity);
    const expected={kind:'goal-author',objective:f.created.objective,ordinal:1};assert.deepEqual(f.read(entry),expected);
    f.revise(3,{objective:f.created.objective,criteria:f.created.criteria,endpoint:'response'});assert.deepEqual(f.read(entry),expected,'Later endpoint selection cannot reinterpret the original author definition');
});
