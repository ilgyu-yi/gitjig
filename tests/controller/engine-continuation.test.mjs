// Engine continuation: a failed stage always leaves a runnable continuation
// (CONTRACTS.md "The blocked state names a runnable recovery"). Local fixtures
// only: real store rows and real capture, stubbed producers and checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {defaultDevelopmentPolicy} from '../../dist/controller/development-allowance.js';
import {nextChangeStage} from '../../dist/controller/change-stage.js';
import {freeze, delta, hash} from '../../dist/controller/change-files.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const tuple = {base: 'B', contracts: 'K', requirements: null, plan: 'PL', verification: 'V'};
const plan = {verification: {checks: [{id: 'doc', fixturePaths: ['doc.md']}], reviewRoles: [{key: 'review', kind: 'reviewer', purpose: 'Read the change', requiredPaths: []}]}};

function seed({phase = 'CHECKED', candidate = 'C0', data = {}} = {}) {
    const s = new Store(':memory:');
    s.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)', 'P', '/unused', '{}');
    s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S', null, '{}', 'Owner request');
    s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'W', 'P', 'S', null, 'W', 'ACTIVE', 1, 1, null, '{}');
    for (const [id, kind, extra] of [['K', 'contracts', {}], ['B', 'base', {manifest: {files: [], directories: []}}], ['PL', 'plan', {plan}], ['V', 'verification', {verification: plan.verification}], ['C0', 'candidate', {manifest: {files: [], directories: []}}]])
        s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', id, 'W', kind, null, null, hash(id), JSON.stringify(extra));
    s.run('INSERT INTO change_state VALUES(?,?,?,?,?,?,?,?)', 'W', phase, 'B', candidate, 'PL', 'V', 1, JSON.stringify({contractsVersion: 'K', selection: {}, blocked: [], nextAction: 'x', ...data}));
    const core = new ChangeCore({store: s, sourceImpacts: () => [], assertOpen() {}, options: {}});
    core.inspect = work => { const r = core.row(work); return {phase: r.phase, blocked: r.data.blocked, resumeStage: r.data.resumeStage ?? null}; };
    core.coverageHoldReason = () => null;
    core.retainedCandidateStage = () => undefined;
    core.currentScopeFailure = () => null;
    core.strategyHoldReason = () => null;
    core.checkOutputRecovery = () => ({assertAvailable() {}, view: null});
    return {s, core, close: () => s.close()};
}
function launch(s, id, role, status, data) {
    s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', id + 'Run', 'W', 1, 1, 'SETTLED', 'fixture', 'consumed', '{}');
    s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', id, 'W', id + 'Run', role, 1, status, 'none', JSON.stringify(data));
}
function obligation(s, id, data) { s.run('INSERT INTO obligations VALUES(?,?,?)', id, 'W', JSON.stringify({state: 'pending', ...data})); }

test('stage table continues retained nit phases', () => {
    assert.equal(nextChangeStage({phase: 'NIT_CONFIRMED', base: 'B', plan: 'PL'}, null), 'complete');
    assert.equal(nextChangeStage({phase: 'NIT_CHECKED', base: 'B', plan: 'PL'}, null), 'confirm');
});

test('a failing auxiliary operation keeps the continuation of a blocked row', () => {
    const f = seed({phase: 'BLOCKED', data: {resumeStage: 'review'}});
    try {
        f.core.blocked('W', 'Source fit failed', 'source-fit');
        assert.equal(f.core.row('W').data.resumeStage, 'review');
    } finally { f.close(); }
});

test('a leftover continuation on a non-blocked row is not revived', () => {
    const f = seed({phase: 'CHECKED', data: {resumeStage: 'implement'}});
    try {
        f.core.blocked('W', 'Source fit failed', 'source-fit');
        const r = f.core.row('W');
        assert.equal(r.phase, 'BLOCKED');
        assert.equal(r.data.resumeStage, 'review');
    } finally { f.close(); }
});

test('an operation fenced by changed inputs writes no blocked checkpoint', () => {
    // Changed generation or bindings throw the fence (callers rely on it);
    // a changed epoch returns the view. Neither records a late failure.
    for (const change of ['generation', 'epoch']) {
        const f = seed({phase: 'CHECKED'});
        try {
            const handle = {abort: new AbortController()};
            f.core.operations.set('W', {epoch: 1, generation: 1, admittedState: 'ACTIVE', versions: f.core.bindings('W'), sourceVersion: hash([]), developmentSource: undefined, handle});
            f.s.run(`UPDATE works SET ${change}=2 WHERE id=?`, 'W');
            if (change === 'generation') assert.throws(() => f.core.blocked('W', 'Late failure', 'checkChange'), /selected input versions changed/);
            else assert.equal(f.core.blocked('W', 'Late failure', 'checkChange').phase, 'CHECKED');
            assert.equal(f.core.row('W').phase, 'CHECKED');
        } finally { f.close(); }
    }
});

test('review-ready continuations name the missing evidence instead of repeating completion', () => {
    for (const [gap, expected] of [['finding', 'resolve'], ['check-obligation', 'repair'], ['checks', 'checks'], ['review', 'review'], ['none', 'complete']]) {
        for (const shape of [{phase: 'REVIEW_READY'}, {phase: 'BLOCKED', data: {resumeStage: 'complete'}}, {phase: 'NIT_CONFIRMED'}]) {
            const f = seed(shape);
            try {
                if (gap === 'finding') obligation(f.s, 'F1', {kind: 'finding', occurrence: 'F1'});
                if (gap === 'check-obligation') obligation(f.s, 'X1', {kind: 'check', checkId: 'doc', candidate: 'C0'});
                f.core.candidateChecksCurrent = () => gap !== 'checks';
                f.core.reviewSelectionCurrent = () => gap !== 'review';
                assert.equal(f.core.continuationStage('W'), expected, `${gap} on ${shape.phase}`);
            } finally { f.close(); }
        }
    }
});

test('retained blocked confirm rows without an authorization resume an ordinary stage', () => {
    for (const [setup, expected] of [['check-obligation', 'repair'], ['stale-checks', 'checks'], ['none', 'review'], ['confirmed', 'complete']]) {
        for (const shape of [{phase: 'BLOCKED', data: {resumeStage: 'confirm', pendingNit: null}}, {phase: 'NIT_CHECKED', data: {pendingNit: null}}]) {
            const f = seed(shape);
            try {
                if (setup === 'check-obligation') obligation(f.s, 'X1', {kind: 'check', checkId: 'doc', candidate: 'C0'});
                if (setup === 'confirmed') {
                    launch(f.s, 'CF', 'confirmer', 'COMPLETE', {});
                    f.s.run('INSERT INTO remedy_confirmations VALUES(?,?,?,?,?,?,?)', 'RC', 'W', '{}', 'B', 'C0', 'CF', '{}');
                }
                f.core.candidateChecksCurrent = () => setup !== 'stale-checks';
                f.core.reviewSelectionCurrent = () => true;
                assert.equal(f.core.continuationStage('W'), expected, `${setup} on ${shape.phase}`);
            } finally { f.close(); }
        }
    }
});

test('an interrupted auxiliary adjudication keeps the stage continuation; a reviewer resumes review', () => {
    for (const [role, stage, phase, resume] of [['adjudicator', 'source-fit', 'CHECKED', undefined], ['adjudicator', 'raw-assessment', 'CHECKED', undefined], ['reviewer', 'fresh-review', 'BLOCKED', 'review'], ['confirmer', 'exact-nit-confirmation', 'BLOCKED', 'confirm']]) {
        const f = seed({phase: 'CHECKED'});
        try {
            launch(f.s, 'L', role, 'RUNNING', {stage});
            f.core.settleRole = () => {};
            f.core.recover();
            const r = f.core.row('W');
            assert.equal(r.phase, phase, stage);
            assert.equal(r.data.resumeStage, resume, stage);
            assert.equal(JSON.parse(f.s.one('SELECT data FROM obligations WHERE id=?', 'interrupted-L').data).kind, 'interrupted-producer');
        } finally { f.close(); }
    }
});

async function nitFixture(t) {
    const root = await temporaryDirectory('engine-nit');
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const home = path.join(root, 'home'), original = path.join(root, 'original'), patched = path.join(root, 'patched');
    await fs.mkdir(path.join(home, 'inputs'), {recursive: true});
    await fs.mkdir(original); await fs.mkdir(patched);
    await fs.writeFile(path.join(original, 'doc.md'), 'teh cat\n');
    await fs.writeFile(path.join(patched, 'doc.md'), 'the cat\n');
    const before = await freeze(original, path.join(root, 'before'), {}), after = await freeze(patched, path.join(root, 'after'), {});
    const f = seed({phase: 'NIT_AUTHORIZED'});
    f.core.h.options.installationHome = home;
    f.s.run('UPDATE change_versions SET artifact=?,hash=?,data=? WHERE id=?', path.join(root, 'before'), before.digest, JSON.stringify({manifest: before.manifest}), 'C0');
    f.s.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify({manifest: before.manifest}), 'B');
    launch(f.s, 'J', 'adjudicator', 'COMPLETE', {stage: 'review-adjudication', inputVersions: {...tuple, candidate: 'C0'}});
    launch(f.s, 'RV', 'reviewer', 'COMPLETE', {stage: 'fresh-review', inputVersions: {...tuple, candidate: 'C0'}});
    obligation(f.s, 'F1', {kind: 'finding', occurrence: 'F1'});
    const difference = delta(before.manifest, after.manifest);
    const nit = {beforeCandidate: 'C0', beforeDigest: before.digest, afterDigest: after.digest, deltaHash: hash(difference), consumerCheckIds: ['doc'], artifact: path.join(root, 'after'), manifest: after.manifest, delta: difference, occurrences: ['F1'], patches: [{path: 'doc.md', oldText: 'teh', newText: 'the'}], authorization: 'J', originalReview: {review: 'RV'}};
    f.s.run('UPDATE change_state SET data=? WHERE work=?', JSON.stringify({...f.core.row('W').data, selection: {review: 'RV'}, pendingNit: nit}), 'W');
    const candidates = () => f.s.all("SELECT id FROM change_versions WHERE kind='candidate'").length;
    t.after(f.close);
    return {...f, root, home, original, nit, candidates};
}

test('a failing nit check keeps the checks checkpoint and ends the authorization', async t => {
    const f = await nitFixture(t);
    f.core.installDevelopment('W', {...defaultDevelopmentPolicy, baseRepairs: 0, conditionalRepairs: 0}, 'No repairs', false);
    f.core.reserveDevelopment('W', 'JRun');
    const original = f.core.development('W');
    original.current.producedCandidate = 'C0';
    f.core.saveDevelopment('W', original);
    f.core.checksInner = async () => {
        const c = f.core.row('W').candidate;
        assert.equal(f.core.developmentForAdmission('W').current.needsRepair, false);
        obligation(f.s, `check-${c}-doc`, {kind: 'check', checkId: 'doc', candidate: c});
        f.core.phase('W', 'REPAIR_REQUIRED', {blocked: ['Required check doc: fail'], nextAction: 'repairChange'});
        return f.core.inspect('W');
    };
    f.core.checksCurrent = () => false;
    await f.core.confirmInner({workId: 'W'});
    const r = f.core.row('W');
    assert.equal(r.phase, 'REPAIR_REQUIRED');
    assert.equal(r.data.pendingNit, null);
    assert.notEqual(r.candidate, 'C0');
    assert.equal(f.candidates(), 2);
    assert.equal(f.core.continuationStage('W'), 'repair');
    assert.equal(f.core.development('W').current.needsRepair, true);
    assert.equal(f.core.development('W').current.producedCandidate, 'C0');

    // Older stopped candidates can lack the marker. Inspecting a retained
    // checkpoint must preserve usage and admission must enforce the same ceiling.
    f.core.saveDevelopment('W', original);
    for (const phase of ['REPAIR_REQUIRED', 'BLOCKED']) {
        f.s.run("UPDATE change_state SET phase=?,data=json_set(data,'$.resumeStage','repair') WHERE work='W'", phase);
        assert.equal(f.core.developmentForAdmission('W').current.needsRepair, true);
        assert.throws(() => f.core.reserveDevelopment('W', 'not-admitted'), /repair episode ceiling exhausted/);
        assert.deepEqual(f.core.development('W'), original);
    }
    f.s.run("UPDATE change_state SET data=json_set(data,'$.resumeStage','plan') WHERE work='W'");
    assert.equal(f.core.developmentForAdmission('W').current.needsRepair, false);
    f.s.run("UPDATE change_versions SET data=json_set(data,'$.producer','other') WHERE id=?", r.candidate);
    assert.throws(() => f.core.reserveDevelopment('W', 'unknown'), /candidate lineage/);
    assert.deepEqual(f.core.development('W'), original);
});

test('an unavailable checker keeps its own blocked continuation', async t => {
    const f = await nitFixture(t);
    f.core.checksInner = async () => { f.core.phase('W', 'BLOCKED', {blocked: ['Required check doc producer unavailable'], nextAction: 'Diagnose', resumeStage: 'checks'}); return f.core.inspect('W'); };
    f.core.checksCurrent = () => false;
    await f.core.confirmInner({workId: 'W'});
    const r = f.core.row('W');
    assert.equal(r.phase, 'BLOCKED');
    assert.equal(r.data.resumeStage, 'checks');
    assert.equal(r.data.pendingNit, null);
});

test('an independent refusal sends the mechanical candidate to fresh review', async t => {
    const f = await nitFixture(t);
    f.core.checksInner = async () => { f.core.phase('W', 'CHECKED', {blocked: [], nextAction: 'reviewChange'}); return f.core.inspect('W'); };
    f.core.checksCurrent = () => true;
    f.core.role = async () => ({launchId: 'CF', protocol: {confirmed: false, findings: []}});
    await f.core.confirmInner({workId: 'W'});
    const r = f.core.row('W');
    assert.equal(r.phase, 'CHECKED');
    assert.deepEqual(r.data.selection, {});
    assert.equal(r.data.pendingNit, null);
    assert.equal(f.core.continuationStage('W'), 'review');
});

test('a transient failure retries the same nit and reuses its mechanical candidate', async t => {
    const f = await nitFixture(t);
    let runs = 0;
    f.core.checksInner = async () => { runs++; f.core.phase('W', 'CHECKED', {blocked: [], nextAction: 'reviewChange'}); return f.core.inspect('W'); };
    f.core.checksCurrent = () => true;
    f.core.role = async () => { throw new Error('Provider unavailable'); };
    await f.core.confirmInner({workId: 'W'});
    let r = f.core.row('W');
    assert.equal(r.phase, 'BLOCKED');
    assert.equal(r.data.resumeStage, 'confirm');
    assert.ok(r.data.pendingNit);
    const mechanical = r.candidate;
    launch(f.s, 'CF', 'confirmer', 'COMPLETE', {});
    f.core.role = async () => ({launchId: 'CF', protocol: {confirmed: true, findings: []}});
    f.core.ready = async work => { f.core.phase(work, 'REVIEW_READY', {blocked: []}); return f.core.inspect(work); };
    await f.core.confirmInner({workId: 'W'});
    r = f.core.row('W');
    assert.equal(r.phase, 'REVIEW_READY');
    assert.equal(r.candidate, mechanical);
    assert.equal(f.candidates(), 2);
    assert.equal(runs, 2);
    assert.equal(JSON.parse(f.s.one('SELECT data FROM obligations WHERE id=?', 'F1').data).state, 'resolved');
});

test('a readiness failure after confirmation never resumes at confirm', async t => {
    const f = await nitFixture(t);
    f.core.checksInner = async () => { f.core.phase('W', 'CHECKED', {blocked: [], nextAction: 'reviewChange'}); return f.core.inspect('W'); };
    f.core.checksCurrent = () => true;
    launch(f.s, 'CF', 'confirmer', 'COMPLETE', {});
    f.core.role = async () => ({launchId: 'CF', protocol: {confirmed: true, findings: []}});
    f.core.ready = async () => { obligation(f.s, 'X1', {kind: 'check', checkId: 'doc', candidate: f.core.row('W').candidate}); throw new Error('Required current planning/checks/findings incomplete'); };
    await f.core.confirmInner({workId: 'W'});
    const r = f.core.row('W');
    assert.equal(r.phase, 'BLOCKED');
    assert.equal(r.data.resumeStage, 'repair');
    assert.equal(f.core.continuationStage('W'), 'repair');
});

test('a stale authorization voids the nit and returns its findings to repair', async t => {
    const f = await nitFixture(t);
    f.s.run('UPDATE role_launches SET data=? WHERE id=?', JSON.stringify({stage: 'review-adjudication', inputVersions: {...tuple, plan: 'other', candidate: 'C0'}}), 'J');
    await f.core.confirmInner({workId: 'W'});
    const r = f.core.row('W');
    assert.equal(r.phase, 'REPAIR_REQUIRED');
    assert.equal(r.data.pendingNit, null);
    assert.deepEqual(r.data.blocked, ['F1']);
    assert.equal(f.candidates(), 1);
});

test('a nit patch that no longer applies is no nit, and leaves no materialized copy', async t => {
    const f = await nitFixture(t);
    f.core.strategies = () => undefined;
    for (const patch of [{path: 'doc.md', oldText: 'absent', newText: 'x'}, {path: 'gone.md', oldText: 'teh', newText: 'the'}]) {
        f.s.run('DELETE FROM finding_occurrences');
        f.s.run('INSERT OR IGNORE INTO role_outputs VALUES(?,?,?,?,?)', 'O', 'RV', '{}', 'usable', '{}');
        f.s.run('INSERT INTO finding_occurrences VALUES(?,?,?,?,?)', 'F1', 'O', 0, 'W', JSON.stringify({finding: {mechanicalPatch: patch}}));
        assert.equal(await f.core.nitPreview('W'), null, patch.path);
        assert.deepEqual(await fs.readdir(path.join(f.home, 'inputs')), [], patch.path);
    }
});

test('a drive step budget preserves the next action selected by the completed stage', async t => {
    const f = seed({phase:'CANDIDATE_CAPTURED'});
    t.after(f.close);
    f.core.h.busy = () => false;
    f.core.workflowCriteriaHold = () => null;
    f.core.restoreSettledRoleMaterial = async () => true;
    f.core.checks = async () => f.core.phase('W','CHECKED',{nextAction:'Review the captured candidate'});
    await f.core.drive({workId:'W',maximumSteps:1});
    const checkpoint = f.core.row('W');
    assert.equal(checkpoint.phase,'CHECKED');
    assert.equal(checkpoint.data.nextAction,'Review the captured candidate');
    assert.equal(checkpoint.data.driveLimit.steps,1);
    assert.ok(Number.isFinite(Date.parse(checkpoint.data.driveLimit.at)));
});

test('direct commands preserve the checkpoint and allowances when the requested stage has no duty', async t => {
    for (const [phase,data,method] of [
        ['CHECKED', {}, 'repair'],
        ['NIT_AUTHORIZED', {pendingNit:{authorization:'J'}}, 'checks'],
    ]) {
        const f = seed({phase,data});
        t.after(f.close);
        let admissions = 0;
        f.core.operation = () => { admissions++; };
        const options = {workId:'W',model:{provider:'fixture',modelId:'fixture'}};
        const action = method === 'repair' ? () => f.core.implement(options,true) : () => f.core.checks(options);
        await assert.rejects(action, method === 'repair' ? /repair.*duty/i : /confirm/i);
        assert.equal(admissions,0);
        assert.equal(f.core.row('W').phase,phase);
    }
});
