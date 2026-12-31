import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import { Interactions } from '../../dist/controller/interaction.js';
import { coordination } from '../../dist/controller/coordination.js';
import { validateContextAssignmentLaunch, ContextAssignmentRetained } from '../../dist/controller/context-coordination.js';
import { HostCommands } from '../../dist/ui/host-commands.js';
import { readinessCommands } from '../../dist/ui/readiness-commands.js';

test('actual assignment transactions retain known originals and revalidate queued work at real admission', async t => {
    const root = await temporaryDirectory('context-coordination');
    const controller = await openController({ installationHome: path.join(root, 'app') }), store = controller.store;
    let passed = false;
    t.after(async () => { await controller.close(); if (passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained failed coordination world: ' + root); });
    for (const project of ['P', 'Q', 'R']) { const directory = path.join(root, project); await fs.mkdir(directory); await controller.registerProject({ id: project, sourceRoot: directory }); }
    const interactions = new Interactions(store, () => {}, path.join(root, 'app/state'));
    const create = () => controller.createConversation({ projectId: 'P' }).conversationId;
    const original = create(), branch = create(), canonical = create();
    const delegation = { projectIds: ['P', 'Q', 'R'], maxAssignments: 8, rootWorkId: 'W' };
    const data = cid => JSON.parse(store.one('SELECT data FROM conversation_state WHERE conversation=?', cid).data);
    const write = (cid, value, work) => store.run('UPDATE conversation_state SET data=?,work=? WHERE conversation=?', JSON.stringify(value), work, cid);
    // ACTIVE/unstarted source/work/run controls, never passing model/review
    // evidence. Factory entry/launch callbacks are controlled; no live parent,
    // role producer, engine, capture or external operation is claimed here.
    store.run('INSERT INTO sources VALUES(?,?,?,?)', 'fixture-source', original, JSON.stringify({ kind: 'unexecuted-fixture' }), 'Controlled pending work');
    const identity = (cid, wid) => ({ conversationId: cid, workId: wid, runId: 'run-' + wid, launchId: null, generation: 0, directionRevision: 0, initialInputId: 'input-' + wid });
    const actor = identity(branch, 'B'), supervisor = identity(original, 'W');
    const work = (wid, cid, extra = {}) => {
        store.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', wid, 'P', 'fixture-source', null, extra.contextOrigin ? 'W' : wid, 'ACTIVE', 1, 1, null, JSON.stringify({ kind: 'ordinary-conversation', conversation: cid, delegation, ...(extra.contextOrigin ? { contextFamilyRoot: original } : {}), ...extra, ...(extra.contextOrigin ? { contextContinuation: { version: 1, sourceWorkId: extra.contextOrigin.sourceWorkId, sourceConversationId: extra.contextOrigin.sourceConversationId, sourceEventId: extra.contextOrigin.sourceEventId, effects: extra.contextOrigin.effects.ceiling, sourceEpoch: extra.contextOrigin.effects.sourceEpoch } } : {}) }));
        store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', 'run-' + wid, wid, 1, 1, 'FIXTURE_UNSTARTED', root, 'fixture-no-reservation', JSON.stringify({ kind: 'unexecuted-fixture', conversation: cid }));
    };
    const family = { version: 1, rootConversationId: original, budgetAnchorWorkId: 'W', budgetLineage: 'W', delegationRootWorkId: 'W' };
    const origin = { version: 1, kind: 'clone', familyRoot: original, sourceConversationId: original, sourceGeneration: 0, sourceWorkId: 'W', sourceChoiceRevision: 0,
        sourceEventId: 'fixture-context-event', effects: { ceiling: 'original-lineage', sourceEpoch: 1 }, continuation: { kind: 'ordinary-source', workId: 'W' }, delegationCeiling: delegation };
    work('W', original); work('B', branch, { contextOrigin: origin });
    write(original, { contextFamilyRoot: original, contextFamily: family }, 'W');
    write(branch, { contextFamilyRoot: original, contextOrigin: origin }, 'B');
    store.run('INSERT INTO sources VALUES(?,?,?,?)', origin.sourceEventId, branch, JSON.stringify({ kind: 'fixture-context-event', contextOrigin: origin }), 'Unexecuted origin fixture');
    for (const kind of ['execution', 'resolution']) store.run('INSERT INTO budgets VALUES(?,?,8,0,0)', 'W', kind);
    const launches = [];
    const controls = (who = actor, profile = delegation) => coordination({ store, interactions, identity: who, delegation: profile, entry() {}, onWait() {}, launch(cid, assignmentId, operation) { launches.push({ cid, assignmentId, operation }); } });
    const rootControls = controls(supervisor), branchControls = controls();
    const first = rootControls.assign({ projectId: 'P', instructions: 'Original pending governed work', operation: 'change' });
    const a = store.one('SELECT * FROM conversation_assignments WHERE id=?', first.assignmentId), aData = JSON.parse(a.data);
    assert.notEqual(a.target, canonical);
    store.run('INSERT INTO sources VALUES(?,?,?,?)', 'governed-source', a.target, JSON.stringify({ kind: 'unexecuted-governed-fixture' }), 'Pending, never reviewed');
    store.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'G', 'P', 'governed-source', null, 'G', 'ACTIVE', 1, 1, null,
        JSON.stringify({ kind: 'governed-change', conversation: a.target, invocation: { assignmentId: a.id, actor: supervisor } }));
    store.run('INSERT INTO change_state VALUES(?,?,NULL,NULL,NULL,NULL,?,?)', 'G', 'PLAN_PENDING', 1, JSON.stringify({ pendingFindingCanary: 'retained' }));
    for (const kind of ['execution', 'resolution']) store.run('INSERT INTO budgets VALUES(?,?,8,2,0)', 'G', kind);
    store.run('UPDATE conversation_assignments SET work=?,state=? WHERE id=?', 'G', 'UNAVAILABLE', a.id);
    store.run('UPDATE conversation_state SET work=? WHERE conversation=?', 'G', a.target);
    launches.length = 0;
    const noTarget = branchControls.assign({ projectId: 'P', instructions: 'Do not create a fresh W', operation: 'change' });
    assert.equal(noTarget.state, 'reentry-required'); assert.equal(noTarget.conversationId, a.target); assert.equal(launches.length, 0);
    const alias = branchControls.assign({ projectId: 'P', conversationId: branch, observedDirectionRevision: 0, instructions: 'Alias has a different revision owner', operation: 'change' });
    assert.equal(alias.state, 'reentry-required'); assert.equal(alias.conversationId, a.target);
    const reentry = controls(actor, { ...delegation, maxAssignments: 1 }).assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 0, instructions: 'Re-enter the exact original', operation: 'change' });
    assert.equal(reentry.assignmentId, a.id); assert.equal(reentry.workId, 'G'); assert.equal(reentry.reentry, true);
    assert.equal(launches.length, 1); assert.equal(store.one('SELECT COUNT(*) AS n FROM conversation_assignments').n, 1);
    assert.equal(store.one('SELECT consumed FROM budgets WHERE lineage=? AND kind=?', 'G', 'resolution').consumed, 2);
    assert.equal(JSON.parse(store.one('SELECT data FROM change_state WHERE work=?', 'G').data).pendingFindingCanary, 'retained');
    assert.equal(validateContextAssignmentLaunch(store, a.id).work, 'G');
    rootControls.assign({ projectId: 'P', instructions: 'Distinct original child G2', operation: 'change' });
    assert.throws(() => branchControls.assign({ projectId: 'P', instructions: 'Ambiguous known children', operation: 'change' }), /ambiguous original targets/);
    store.run('UPDATE change_state SET phase=? WHERE work=?', 'REVIEW_READY', 'G');
    const incomplete = branchControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 1, instructions: 'No fresh review standing', operation: 'change' });
    assert.equal(incomplete.state, 'original-recovery'); assert.equal(incomplete.recovery, undefined, 'A phase-only fixture is not a cancelled assignment recovery');
    store.run('UPDATE change_state SET phase=? WHERE work=?', 'PLAN_PENDING', 'G');
    const q = branchControls.assign({ projectId: 'Q', instructions: 'First attributable Q assignment', operation: 'change' });
    const counts = () => ({ assignments: store.one('SELECT COUNT(*) AS n FROM conversation_assignments').n, works: store.one('SELECT COUNT(*) AS n FROM works').n, inputs: store.one('SELECT COUNT(*) AS n FROM conversation_inputs').n });
    const beforePending = counts(), launchCount = launches.length;
    const qAgain = branchControls.assign({ projectId: 'Q', instructions: 'Competing first Q assignment', operation: 'change' });
    assert.equal(qAgain.state, 'queued-original'); assert.equal(qAgain.assignmentId, q.assignmentId);
    assert.deepEqual(counts(), beforePending); assert.equal(launches.length, launchCount);
    assert.equal(validateContextAssignmentLaunch(store, q.assignmentId, 'fresh-begin').work, null);
    const qRow = store.one('SELECT * FROM conversation_assignments WHERE id=?', q.assignmentId), qData = JSON.parse(qRow.data);
    const qState = data(q.conversationId), beforeAdmission = counts();
    write(q.conversationId, { ...qState, contextOrigin: null }, null);
    const invocation = { kind: 'agent-governed-assignment', actor, delegationRoot: 'W', sourceEvent: qData.instructionsSource, conversationId: q.conversationId, assignmentId: q.assignmentId };
    assert.throws(() => controller.admit('Q', 'governed-change', 'Changed during preparation', undefined, 'work', invocation), /Context origin unavailable/);
    assert.deepEqual(counts(), beforeAdmission); write(q.conversationId, qState, null);
    store.run('UPDATE conversation_assignments SET state=? WHERE id=?', 'CANCELLED', q.assignmentId);
    assert.throws(() => controller.admit('Q', 'governed-change', 'Cancelled before actual admission', undefined, 'work', invocation), /cancelled/);
    store.run('UPDATE conversation_assignments SET state=? WHERE id=?', 'QUEUED', q.assignmentId);
    store.run('UPDATE conversation_state SET direction=1 WHERE conversation=?', q.conversationId);
    assert.throws(() => controller.admit('Q', 'governed-change', 'Direction changed after await', undefined, 'work', invocation), /changed queued instructions/);
    store.run('UPDATE conversation_state SET direction=0 WHERE conversation=?', q.conversationId);
    const admissionRows = () => Object.fromEntries(['sources', 'works', 'runs', 'budgets', 'conversation_assignments', 'conversation_state', 'conversation_inputs', 'conversations', 'requirements'].map(table => [table, store.all('SELECT * FROM ' + table + ' ORDER BY rowid').map(row => ({ ...row }))]));
    for (const wid of ['W', 'B']) for (const state of ['QUARANTINED', 'UNKNOWN']) {
        store.run('UPDATE works SET state=? WHERE id=?', state, wid);
        const held = admissionRows(), launchCount = launches.length;
        const exactHold = error => error.code === 'CONTEXT_WORK_SETTLEMENT_HELD' && error.workId === wid;
        assert.throws(() => validateContextAssignmentLaunch(store, q.assignmentId, 'fresh-begin'), exactHold);
        assert.throws(() => controller.admit('Q', 'governed-change', 'Unconfirmed queued source', undefined, 'work', invocation), exactHold);
        assert.throws(() => branchControls.assign({projectId: 'Q', instructions: 'Unconfirmed live source', operation: 'change'}), exactHold);
        if (wid === 'W') {
            let opened = false;
            const ready = new HostCommands(readinessCommands({controller, hostLanguage: 'en', isCurrent: () => true,
                choose: async (_title, rows) => {
                    if (opened) return rows.at(-1);
                    assert.match(rows[0], /Inspect original work and cleanup/);
                    return rows[0];
                },
                execute: async (command, target) => {
                    assert.equal(command, '/work ' + wid);
                    assert.equal(target, branch);
                    opened = true;
                    return 'cancelled';
                }}));
            assert.equal(await ready.execute('/ready', branch), 'cancelled');
            assert.equal(opened, true);
        }
        assert.deepEqual(admissionRows(), held);
        assert.equal(launches.length, launchCount);
        store.run("UPDATE works SET state='ACTIVE' WHERE id=?", wid);
    }
    const originalOriginEvent = store.one('SELECT origin FROM sources WHERE id=?', origin.sourceEventId).origin;
    store.run("UPDATE works SET state='QUARANTINED' WHERE id='W'");
    store.run("UPDATE sources SET origin='{}' WHERE id=?", origin.sourceEventId);
    assert.throws(() => controller.conversationChange(branch), error =>
        error.workId === undefined && /source event/.test(error.message));
    store.run('UPDATE sources SET origin=? WHERE id=?', originalOriginEvent, origin.sourceEventId);
    store.run("UPDATE works SET state='ACTIVE' WHERE id='W'");
    const branchDraft = controller.setDraft({conversationId: branch, expectedRevision: 0, text: 'Draft during context capture'});
    const proposedSend = {conversationId: branch, expectedGeneration: 0, draftRevision: branchDraft.revision, text: branchDraft.text, mode: 'idle'};
    const pendingSend = controller.queueConversationInputWithContext(proposedSend, undefined, 'dispatch');
    store.run("UPDATE works SET state='QUARANTINED' WHERE id='W'");
    const duringCapture = admissionRows();
    await assert.rejects(pendingSend, error => error.code === 'CONTEXT_WORK_SETTLEMENT_HELD' && error.workId === 'W');
    assert.deepEqual(admissionRows(), duringCapture);
    assert.deepEqual(controller.inspectConversation(branch).draft, {text: branchDraft.text, revision: branchDraft.revision});
    store.run("UPDATE works SET state='ACTIVE' WHERE id='W'");
    const beforeMismatch = admissionRows();
    assert.throws(() => controller.admit('Q', 'governed-change', 'Wrong executable target', undefined, 'work', { ...invocation, conversationId: canonical }), /differs from retained target or project/);
    assert.deepEqual(admissionRows(), beforeMismatch);
    assert.throws(() => controller.admit('R', 'governed-change', 'Wrong registered project', undefined, 'work', invocation), /differs from retained target or project/);
    assert.deepEqual(admissionRows(), beforeMismatch);
    const admitted = controller.admit('Q', 'governed-change', 'Real unstarted admission only', undefined, 'work', invocation);
    assert.equal(store.one('SELECT work FROM conversation_assignments WHERE id=?', q.assignmentId).work, admitted.w.id);
    const governedData = JSON.parse(admitted.w.data);
    assert.deepEqual(governedData.contextOrigin, qState.contextOrigin);
    assert.equal(governedData.contextContinuation.sourceWorkId, 'B'); assert.equal(governedData.contextContinuation.sourceEventId, qState.contextOrigin.sourceEventId);
    assert.deepEqual(governedData.invocation, invocation); assert.equal(admitted.w.lineage, admitted.w.id); assert.notEqual(admitted.w.lineage, 'W');
    assert.deepEqual(store.all('SELECT lineage,kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind', admitted.w.id).map(row => ({ ...row })),
        [{ lineage: admitted.w.id, kind: 'execution', lim: Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192), consumed: 0, reserved: 1 }, { lineage: admitted.w.id, kind: 'resolution', lim: Number(process.env.GITJIG_WORK_EXECUTION_LIMIT ?? 8192), consumed: 0, reserved: 0 }]);
    assert.deepEqual(controller.effects.ancestry(admitted.w.id), [admitted.w.id, 'B', 'W']);
    const grantsBeforeGovernedActivation = store.all('SELECT * FROM effect_delegations ORDER BY id');
    controller.effects.activateOwnerRoot(admitted.w.id);
    assert.deepEqual(store.all('SELECT * FROM effect_delegations ORDER BY id'), grantsBeforeGovernedActivation);
    assert.equal(Object.hasOwn(JSON.parse(store.one('SELECT data FROM works WHERE id=?', admitted.w.id).data), 'publicationDelegationCaptured'), false);
    const once = counts(), budgetOnce = store.all('SELECT * FROM budgets WHERE lineage=?', admitted.w.id);
    assert.throws(() => controller.admit('Q', 'governed-change', 'Duplicate begin after async criteria', undefined, 'work', invocation), ContextAssignmentRetained);
    assert.deepEqual(counts(), once); assert.deepEqual(store.all('SELECT * FROM budgets WHERE lineage=?', admitted.w.id), budgetOnce);
    assert.equal(validateContextAssignmentLaunch(store, q.assignmentId, 'captured').work, admitted.w.id);
    const investigate = branchControls.assign({ projectId: 'R', instructions: 'Known context investigation', operation: 'investigate' });
    const childOrigin = data(investigate.conversationId).contextOrigin;
    assert.equal(childOrigin.kind, 'inherited-context'); assert.deepEqual(childOrigin.continuation, origin.continuation);
    assert.equal(validateContextAssignmentLaunch(store, investigate.assignmentId).work, null);
    work('I', investigate.conversationId, { contextOrigin: childOrigin });
    store.run('UPDATE conversation_state SET work=? WHERE conversation=?', 'I', investigate.conversationId);
    const indirect = controls(identity(investigate.conversationId, 'I')).assign({ projectId: 'R', instructions: 'Continue through investigate child', operation: 'change' });
    assert.equal(branchControls.assign({ projectId: 'R', instructions: 'Must find that same indirect child', operation: 'change' }).assignmentId, indirect.assignmentId);
    const unclaimed = create(); work('U', unclaimed); store.run('UPDATE conversation_state SET work=? WHERE conversation=?', 'U', unclaimed);
    assert.throws(() => branchControls.assign({ projectId: 'P', conversationId: unclaimed, observedDirectionRevision: 0, instructions: 'Cannot relabel existing work', operation: 'investigate' }), /nonempty target adoption/);
    assert.throws(() => controls(actor, { ...delegation, maxAssignments: 0 }).assign({ projectId: 'P', instructions: 'Strict role cannot assign' }), /strict role/);
    const savedBranch = data(branch), savedWork = store.one('SELECT data FROM works WHERE id=?', 'B').data, event = store.one('SELECT origin FROM sources WHERE id=?', origin.sourceEventId).origin;
    const exact = { ...origin, continuation: { kind: 'governed', workId: 'G' } };
    write(branch, { ...savedBranch, contextOrigin: exact }, 'B'); store.run('UPDATE works SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(savedWork), contextOrigin: exact }), 'B');
    store.run('UPDATE sources SET origin=? WHERE id=?', JSON.stringify({ kind: 'fixture-context-event', contextOrigin: exact }), origin.sourceEventId);
    assert.throws(() => branchControls.assign({ projectId: 'Q', instructions: 'Exact G cannot become Q', operation: 'change' }), /governed work\/project G/);
    write(branch, savedBranch, 'B'); store.run('UPDATE works SET data=? WHERE id=?', savedWork, 'B'); store.run('UPDATE sources SET origin=? WHERE id=?', event, origin.sourceEventId);
    // Two successive original works may genuinely share one target CID.
    // The old current cursor must not hide a queued, not-yet-admitted G2.
    store.run('UPDATE change_state SET phase=? WHERE work=?', 'REVIEW_READY', 'G');
    const second = rootControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 1, instructions: 'Independent original supervisor next task on same CID', operation: 'change' });
    assert.notEqual(second.assignmentId, a.id); assert.equal(second.conversationId, a.target);
    const stable = () => ({ ...counts(), launches: launches.length, direction: store.one('SELECT direction FROM conversation_state WHERE conversation=?', a.target).direction });
    const queuedStable = stable();
    assert.throws(() => branchControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 1, instructions: 'Do not mistake old cursor for pending next task', operation: 'change' }), /ambiguous original targets/);
    assert.deepEqual(stable(), queuedStable);
    store.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'G2', 'P', 'governed-source', null, 'G2', 'ACTIVE', 1, 1, null,
        JSON.stringify({ kind: 'governed-change', conversation: a.target, invocation: { assignmentId: second.assignmentId, actor: supervisor } }));
    store.run('INSERT INTO change_state VALUES(?,?,NULL,NULL,NULL,NULL,?,?)', 'G2', 'PLAN_PENDING', 1, JSON.stringify({ pendingFindingCanary: 'second retained' }));
    for (const kind of ['execution', 'resolution']) store.run('INSERT INTO budgets VALUES(?,?,8,2,0)', 'G2', kind);
    store.run('UPDATE conversation_assignments SET work=?,state=? WHERE id=?', 'G2', 'UNAVAILABLE', second.assignmentId);
    store.run('UPDATE conversation_state SET work=NULL WHERE conversation=?', a.target);
    const ambiguousStable = stable();
    assert.throws(() => branchControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 1, instructions: 'No arbitrary first row without actual current identity', operation: 'change' }), /ambiguous original targets/);
    assert.deepEqual(stable(), ambiguousStable);
    store.run('UPDATE conversation_state SET work=? WHERE conversation=?', 'G2', a.target);
    const newer = branchControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 1, instructions: 'Actual current original is G2', operation: 'change' });
    assert.equal(newer.assignmentId, second.assignmentId); assert.equal(newer.workId, 'G2');
    assert.equal(validateContextAssignmentLaunch(store, second.assignmentId).work, 'G2');
    const setBranchOrigin = value => {
        write(branch, { ...savedBranch, contextOrigin: value }, 'B');
        store.run('UPDATE works SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(savedWork), contextOrigin: value }), 'B');
        store.run('UPDATE sources SET origin=? WHERE id=?', JSON.stringify({ kind: 'fixture-context-event', contextOrigin: value }), origin.sourceEventId);
    };
    setBranchOrigin(exact);
    const exactOld = branchControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 2, instructions: 'Exact old G never retargets to newer G2', operation: 'change' });
    assert.equal(exactOld.assignmentId, a.id); assert.equal(exactOld.workId, 'G'); assert.equal(exactOld.state, 'original-recovery');
    setBranchOrigin(origin);
    const targetSaved = data(a.target), targetExact = { ...origin, sourceEventId: 'target-context-event', continuation: { kind: 'governed', workId: 'G2' } };
    store.run('INSERT INTO sources VALUES(?,?,?,?)', targetExact.sourceEventId, a.target, JSON.stringify({ kind: 'fixture-context-event', contextOrigin: targetExact }), 'Controlled target-only exact origin');
    write(a.target, { ...targetSaved, contextFamilyRoot: original, contextOrigin: targetExact }, 'G2');
    const mixed = branchControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 2, instructions: 'Intersect ordinary source with exact G2 target', operation: 'change' });
    assert.equal(mixed.assignmentId, second.assignmentId); assert.equal(mixed.workId, 'G2');
    const targetOnly = rootControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 3, instructions: 'Unbound actor obeys exact target origin', operation: 'change' });
    assert.equal(targetOnly.assignmentId, second.assignmentId); assert.equal(targetOnly.workId, 'G2');
    assert.equal(validateContextAssignmentLaunch(store, second.assignmentId).work, 'G2');
    setBranchOrigin(exact);
    const incompatibleStable = stable();
    assert.throws(() => branchControls.assign({ projectId: 'P', conversationId: a.target, observedDirectionRevision: 4, instructions: 'Exact G actor cannot union authority with exact G2 target', operation: 'change' }), /incompatible original continuation references/);
    assert.deepEqual(stable(), incompatibleStable);
    setBranchOrigin(origin); write(a.target, targetSaved, 'G2');
    const emptyRoot = create(), emptyFork = create();
    write(emptyRoot, { contextFamilyRoot: emptyRoot, contextFamily: { version: 1, rootConversationId: emptyRoot, budgetAnchorWorkId: null, budgetLineage: null, delegationRootWorkId: null } }, null);
    const emptyOrigin = { ...origin, familyRoot: emptyRoot, sourceConversationId: emptyRoot, sourceWorkId: null, sourceEventId: 'empty-context-event', effects: { ceiling: 'none', sourceEpoch: null }, continuation: { kind: 'first-family-work' }, delegationCeiling: { ...delegation, rootWorkId: null } };
    write(emptyFork, { contextFamilyRoot: emptyRoot, contextOrigin: emptyOrigin }, null);
    store.run('INSERT INTO sources VALUES(?,?,?,?)', emptyOrigin.sourceEventId, emptyFork, JSON.stringify({ kind: 'fixture-context-event', contextOrigin: emptyOrigin }), 'Unclaimed family fixture');
    const emptyStable = stable();
    assert.throws(() => rootControls.assign({ projectId: 'P', conversationId: emptyFork, observedDirectionRevision: 0, instructions: 'No governed work before first ordinary anchor', operation: 'change' }), /start its ordinary dialogue first/);
    assert.deepEqual(stable(), emptyStable);
    const originalWork = store.one('SELECT data FROM works WHERE id=?', 'W').data;
    const unchanged = { ...counts(), conversations: controller.listConversations().length, dependencies: store.one('SELECT COUNT(*) AS n FROM conversation_dependencies').n, launches: launches.length };
    const budgetsBeforeMalformed = store.all('SELECT * FROM budgets ORDER BY lineage,kind');
    for (const malformed of [null, false]) {
        store.run('UPDATE works SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(originalWork), contextOrigin: malformed }), 'W');
        assert.throws(() => rootControls.assign({ projectId: 'P', instructions: 'A present damaged work origin is not a fresh task', operation: 'change' }), /retained actor origin W/);
        assert.deepEqual({ ...counts(), conversations: controller.listConversations().length, dependencies: store.one('SELECT COUNT(*) AS n FROM conversation_dependencies').n, launches: launches.length }, unchanged);
        assert.deepEqual(store.all('SELECT * FROM budgets ORDER BY lineage,kind'), budgetsBeforeMalformed);
    }
    store.run('UPDATE works SET data=? WHERE id=?', originalWork, 'W');
    t.diagnostic('Actual coordination factory/Store.tx and real Controller.admit guard; controlled unstarted source records/callbacks, no live parent, criteria await/capture/role/engine or provider execution');
    passed = true;
});
