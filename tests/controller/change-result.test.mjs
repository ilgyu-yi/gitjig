// Original controller reads with explicit synthetic check/review records. No model/engine qualification.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import {registryWorld, workLedger} from './change-registry-fixture.mjs';
import {seedPlanningFailure,seedPlanningQuota,seedNormalQuota,normalQuotaStages} from './planning-failure-fixture.mjs';
import {freeze, delta, hash} from '../../dist/controller/change-files.js';
import {caseDescriptor, compareCases} from '../../dist/controller/check-cases.js';
import {openController} from '../../dist/controller/index.js';
import {parseCheckOutput} from '../../dist/workflow/protocol.js';
import {operationalDefaults} from '../../dist/app/operational-limits.js';

const parse = value => JSON.parse(value);
const ledger = c => ({...workLedger(c), checks:c.store.all('SELECT * FROM check_runs'),
    launches:c.store.all('SELECT * FROM role_launches'), outputs:c.store.all('SELECT * FROM role_outputs')});
async function cancelAndResume(f) {
    const original = ledger(f.c), work = f.c.store.one('SELECT * FROM works WHERE id=?', f.workId);
    await f.c.cancelWork({workId:f.workId, expectedEpoch:work.epoch});
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, false);
    const resumed = await f.c.driveChange({workId:f.workId, maximumSteps:1,
        model:{provider:'unused-fixture',modelId:'must-not-dispatch'}});
    assert.equal(resumed.reviewReady, true, JSON.stringify(resumed));
    const current = f.c.store.one('SELECT * FROM works WHERE id=?', f.workId), after = ledger(f.c);
    assert.equal(current.epoch, work.epoch+2);
    assert.equal(current.generation, work.generation+1);
    for (const key of ['runs','budgets','checks','launches','outputs','change_versions'])
        assert.deepEqual(after[key], original[key], 'Original recovery preserves '+key);
    return {original, current};
}
async function fixture(t, caseCount = 2) {
    const f = await registryWorld(t, 'change-result-'), workId = f.works[0].workId;
    const selected = f.c.store.one('SELECT * FROM change_state WHERE work=?', workId);
    const base = f.c.store.one('SELECT * FROM change_versions WHERE id=?', selected.base);
    const working = path.join(f.root, 'candidate-source'), artifact = path.join(f.home, 'inputs', 'result-candidate');
    await fs.cp(base.artifact, working, {recursive:true});
    await fs.writeFile(path.join(working, 'file.txt'), 'Changed candidate\n');
    await fs.writeFile(path.join(working, 'added.txt'), 'New output\n');
    const frozen = await freeze(working, artifact, {}), candidate = 'result-candidate';
    const candidateData = {manifest:frozen.manifest, delta:delta(parse(base.data).manifest, frozen.manifest), producer:'synthetic-fixture-author'};
    f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', candidate, workId, 'candidate', base.id, artifact, frozen.digest, JSON.stringify(candidateData));
    const check = {id:'behavior', command:'synthetic-not-executed', assertions:['value'], timeoutMs:1000,
        guaranteeIds:['R'], fixturePaths:['file.txt'], cases:['healthy','adverse'].slice(0,caseCount).map(kind=>({id:kind, kind,
            guaranteeIds:['R'], derivation:'Controlled required case', consumerPaths:['file.txt'],
            input:{literalUtf8:kind, fixturePaths:['file.txt']}, expected:{kind:'return', value:'Expected observation'}}))};
    const verification = {checks:[check], requiredPaths:['file.txt'], reviewRoles:[{key:'behavior-review', kind:'reviewer', purpose:'Behavior review', requiredPaths:['file.txt']}]};
    const plan = {requirements:[{id:'R', text:'Retain correct changed output'}], verification};
    f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', 'result-plan', workId, 'plan', null, null, hash(plan), JSON.stringify({plan}));
    f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', 'result-verification', workId, 'verification', null, null, hash(verification), JSON.stringify({verification}));
    const data = {...parse(selected.data), selection:{}, blocked:[], nextAction:'Run the required checks'};
    f.c.store.run('UPDATE change_state SET candidate=?,plan=?,verification=?,phase=?,data=? WHERE work=?', candidate, 'result-plan', 'result-verification', 'CANDIDATE_CAPTURED', JSON.stringify(data), workId);
    const work = f.c.store.one('SELECT * FROM works WHERE id=?', workId);
    const tuple = {base:base.id, candidate, plan:'result-plan', verification:'result-verification', contracts:data.contractsVersion, requirements:data.requirementVersion??null};
    function receipt(id, status, declaration=check, overrides={}) {
        const run = f.c.store.one('SELECT id FROM runs WHERE work=?', workId).id;
        const descriptor = caseDescriptor(declaration, {hash:frozen.digest, data:{manifest:frozen.manifest}}, tuple, run);
        const output = {version:1, assertions:[{id:'value', passed:status==='pass'}], cases:descriptor.cases.map(c=>({id:c.id, inputDigest:c.inputDigest, observed:c.declaration.expected}))};
        const record = {check:declaration, caseDescriptor:descriptor, caseResults:compareCases(declaration, descriptor, output), parsed:{value:output}, cleanup:'removed', durationMs:12, boundVersions:tuple, ...overrides};
        f.c.store.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)', id, workId, run, candidate, tuple.verification, declaration.id, status, JSON.stringify(record));
    }
    function review(id='selected-review', overrides={}) {
        const runId = id+'-run', historyRef = path.join(f.home, 'state', id+'.jsonl');
        f.c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', runId, workId, work.epoch, work.generation, 'SETTLED', 'retained-not-read', 'consumed', JSON.stringify({cleanup:'removed', historyRef, nativeSessionId:id, nativeCheckpoint:{sessionId:id, leafId:id+'-entry', bytes:1, sha256:'a'.repeat(64)}}));
        const launchData = {inputVersions:tuple, stage:'fresh-review', reviewKey:'behavior-review', purpose:verification.reviewRoles[0].purpose, requiredPaths:verification.reviewRoles[0].requiredPaths, cleanup:'removed', historyRef, nativeSessionId:id, ...overrides};
        f.c.store.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', id, workId, runId, 'reviewer', work.epoch, 'COMPLETE', 'none', JSON.stringify(launchData));
        const protocol = {version:1, summary:'Retained synthetic reviewer judgment', findings:[], assessedScope:[{sourceId:'candidate:file.txt', startLine:1, endLine:2}], outcome:'clear'};
        const metadata = {protocol, terminal:'complete', rawFinalTruncated:false, omittedFindingCount:0, issues:[], historyRef, nativeEntryId:id+'-entry'};
        f.c.store.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)', id+'-output', id, JSON.stringify(protocol), 'usable', JSON.stringify(metadata));
        f.c.store.run("UPDATE change_state SET data=json_set(data,'$.selection',json(?)) WHERE work=?", JSON.stringify({'behavior-review':id}), workId);
        return {runId, metadata, protocol};
    }
    function markReady() {
        f.c.store.run('UPDATE works SET state=? WHERE id=?', 'DELIVERED', workId);
        f.c.store.run("UPDATE change_state SET phase=?,data=json_set(data,'$.nextAction',?) WHERE work=?", 'REVIEW_READY', 'local review-ready only', workId);
        assert.equal(f.c.inspectChange(workId).reviewReady, true, 'Controlled retained premise must satisfy the existing assessment');
    }
    return {...f, workId, base, candidate, artifact, candidateData, check, verification, plan, tuple, receipt, review, markReady};
}

test('owner file inspection compares selected retained bytes and fails closed on artifact or version drift', async t => {
    const f = await registryWorld(t, 'retained-file-comparison-');
    const source = path.join(f.root, 'A');
    await fs.writeFile(path.join(source, 'file.txt'), '\ufeffbase\r\nlast');
    await fs.writeFile(path.join(source, 'mode.txt'), 'unchanged\n');
    await fs.writeFile(path.join(source, 'removed.txt'), 'removed\n');
    await fs.writeFile(path.join(source, 'same.txt'), 'unchanged\n');
    const { workId } = await f.c.beginChange({projectId:'A',request:'Compare original retained bytes'});
    const selected = f.c.store.one('SELECT base FROM change_state WHERE work=?', workId);
    const base = f.c.store.one('SELECT * FROM change_versions WHERE id=?', selected.base);
    const work = path.join(f.root, 'candidate-work'), artifact = path.join(f.home, 'inputs', 'changed-files');
    await fs.cp(base.artifact, work, {recursive:true});
    const proposed = {
        'file.txt':'candidate\nlast\n', 'binary.txt':Buffer.from([0,1]),
        'invalid.txt':Buffer.from([0xC0]), 'bytes.txt':'x'.repeat(65537), 'lines.txt':'x\n'.repeat(1025),
    };
    for (const [name, text] of Object.entries(proposed)) await fs.writeFile(path.join(work,name), text);
    await fs.rm(path.join(work,'removed.txt'));
    await fs.chmod(path.join(work,'mode.txt'), 0o711);
    await fs.mkdir(path.join(work,'new-directory'));
    const frozen = await freeze(work, artifact, {}), candidateVersion = 'retained-file-candidate';
    const candidateData = {manifest:frozen.manifest, delta:delta(parse(base.data).manifest, frozen.manifest)};
    f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', candidateVersion, workId, 'candidate', base.id, artifact, frozen.digest, JSON.stringify(candidateData));
    f.c.store.run('UPDATE change_state SET candidate=? WHERE work=?', candidateVersion, workId);
    const request = {workId, baseVersion:base.id, candidateVersion};
    const read = relative => f.c.inspectRetainedChangeFile({...request, path:relative});
    await fs.writeFile(path.join(source,'file.txt'), 'Live project changed and must not be read');
    const before = ledger(f.c);
    const timer = t.mock.method(AbortSignal, 'timeout');
    assert.deepEqual((await read('file.txt')).content, {kind:'text',before:'\ufeffbase\r\nlast',after:proposed['file.txt']});
    assert.equal(timer.mock.calls[0].arguments[0], operationalDefaults.artifactTimeoutMs);
    timer.mock.restore();
    assert.deepEqual(await read('removed.txt'), {
        before:{kind:'file',mode:0o600,bytes:8}, after:{kind:'absent'},
        content:{kind:'text',before:'removed\n',after:''},
    });
    assert.deepEqual(await read('mode.txt'), {
        before:{kind:'file',mode:0o600,bytes:10}, after:{kind:'file',mode:0o711,bytes:10}, content:{kind:'metadata'},
    });
    assert.deepEqual(await read('new-directory'), {before:{kind:'absent'},after:{kind:'directory'},content:{kind:'metadata'}});
    for (const [name, kind] of [['binary.txt','binary'],['invalid.txt','binary'],['bytes.txt','limit'],['lines.txt','limit']])
        assert.deepEqual((await read(name)).content, {kind}, name);
    for (const relative of ['same.txt','../A/file.txt',source])
        await assert.rejects(read(relative), /outside the retained result changes/);
    await assert.rejects(f.c.inspectRetainedChangeFile({...request,workId:f.works[1].workId,path:'file.txt'}), /versions changed/);
    const selectedFile = path.join(artifact,'file.txt');
    await fs.writeFile(selectedFile, 'x'.repeat(Buffer.byteLength(proposed['file.txt'])));
    await assert.rejects(read('file.txt'), /file bytes or identity changed/);
    await fs.rm(selectedFile);
    await fs.symlink(path.join(source,'file.txt'), selectedFile);
    await assert.rejects(read('file.txt'), /does not match its manifest/);
    assert.deepEqual(ledger(f.c), before, 'Inspection and unavailable leaves preserve all retained rows');
    f.c.store.run('UPDATE change_state SET candidate=NULL WHERE work=?', workId);
    await assert.rejects(read('file.txt'), /versions changed/);
});

for (const workState of ['UNKNOWN','QUARANTINED']) for (const recordedPhase of ['PLANNING', 'BLOCKED', 'REVIEW_READY']) test(`${workState} change inspection holds recorded ${recordedPhase} without rewriting original work`, async t => {
    const f = await registryWorld(t, 'change-unknown-inspection-'), workId = f.works[0].workId;
    const state = f.c.store.one('SELECT * FROM change_state WHERE work=?', workId);
    const oldBlockers = Array.from({length: 18}, (_, i) => `Retained original blocker ${i}`);
    const data = {...parse(state.data), blocked: oldBlockers, nextAction: 'planChange'};
    f.c.store.run('UPDATE works SET state=? WHERE id=?', workState, workId);
    f.c.store.run('UPDATE change_state SET phase=?,data=? WHERE work=?', recordedPhase, JSON.stringify(data), workId);
    const before = ledger(f.c), view = f.c.inspectChange(workId), result = f.c.inspectChangeResult(workId);
    assert.equal(view.state, workState); assert.equal(view.recordedPhase, recordedPhase); assert.equal(view.phase, 'BLOCKED');
    assert.equal(view.reviewReady, false); assert.match(view.blocked[0], /cleanup is unconfirmed/);
    assert.deepEqual(view.blocked.slice(1), oldBlockers);
    assert.match(view.nextAction, new RegExp('/work ' + workId));
    assert.doesNotMatch(view.nextAction, /planChange|change resume|Extend shared/);
    assert.equal(result.recordedPhase, recordedPhase); assert.equal(result.state, workState); assert.equal(result.reviewReady, false);
    assert.equal(result.blocked[0], view.blocked[0]); assert.equal(result.blockedOmitted, 3); assert.equal(result.nextAction, view.nextAction);
    assert.deepEqual(ledger(f.c), before);
    const held = await f.c.driveChange({workId, maximumSteps: 1, model: {provider: 'unused-fixture', modelId: 'must-not-dispatch'}});
    assert.equal(held.state, workState); assert.equal(held.phase, 'BLOCKED'); assert.equal(held.reviewReady, false);
    assert.deepEqual(ledger(f.c), before, 'Inspection and refused drive preserve original finite state');
});

for (const workState of ['UNKNOWN','QUARANTINED']) test(`${workState} cancellation retains uncertainty and explicit provenance`, async t => {
    const f = await registryWorld(t, 'change-held-cancellation-'), workId=f.works[0].workId;
    f.c.store.run('UPDATE works SET state=? WHERE id=?',workState,workId);
    const original=f.c.inspectWork(workId), budget=f.c.inspectWorkAllowance(workId);
    await f.c.cancelWork({workId,expectedEpoch:original.epoch});
    const current=f.c.inspectWork(workId), recovery=f.c.inspectWorkRecovery(workId);
    assert.equal(current.state,workState);
    assert.equal(current.epoch,original.epoch+1);
    assert.deepEqual(current.runs,original.runs);
    assert.deepEqual(f.c.inspectWorkAllowance(workId),{...budget,epoch:current.epoch});
    assert.equal(recovery.recoveryHold?.kind,'settlement');
    assert.equal(recovery.replanKind,undefined);
    const origins=f.c.store.all("SELECT origin FROM sources WHERE json_extract(origin,'$.kind')='owner-task-cancel'").map(row=>parse(row.origin));
    assert.equal(origins.length,1);
    assert.equal(origins[0].requestedWork.fromState,workState);
    assert.equal(origins[0].requestedWork.toState,workState);
});

test('UNKNOWN settlement guidance precedes activation and exhausted allowance advice', async t => {
    const f = await registryWorld(t, 'change-unknown-priority-'), workId = f.works[0].workId;
    const work = f.c.store.one('SELECT * FROM works WHERE id=?', workId);
    const metadata = parse(work.data);
    // Controlled incomplete activation premise; inspection must not recommend it
    // as a substitute for the independently retained UNKNOWN resource state.
    metadata.ownerRootActivation = {version: 1, state: 'PENDING', profile: {version: 1, integrations: [], publications: []}, fingerprint: hash({version: 1, integrations: [], publications: []})};
    f.c.store.run('UPDATE works SET state=?,data=? WHERE id=?', 'UNKNOWN', JSON.stringify(metadata), workId);
    f.c.store.run("UPDATE change_state SET phase='BLOCKED',data=json_set(data,'$.nextAction','planChange') WHERE work=?", workId);
    f.c.store.run('UPDATE budgets SET consumed=lim WHERE lineage=?', work.lineage);
    const before = ledger(f.c), view = f.c.inspectChange(workId);
    assert.match(view.blocked[0], /cleanup is unconfirmed/);
    assert.match(view.nextAction, /Inspect original execution ownership/);
    assert.doesNotMatch(view.nextAction, /change activate|change resume|Extend shared/);
    assert.deepEqual(ledger(f.c), before);
});

test('UNKNOWN result retains settlement guidance when rich assessment is unavailable', async t => {
    const f = await registryWorld(t, 'change-unknown-unavailable-'), workId = f.works[0].workId;
    f.c.store.run('UPDATE works SET state=? WHERE id=?', 'UNKNOWN', workId);
    f.c.store.run("UPDATE change_state SET phase='PLANNING',data=json_set(data,'$.nextAction','planChange') WHERE work=?", workId);
    // A missing selected historical plan makes the actual rich assessment
    // unavailable; the known work state must still guide retained result reads.
    f.c.store.run('UPDATE change_state SET plan=? WHERE work=?', 'unavailable-original-plan', workId);
    assert.throws(() => f.c.inspectChange(workId), /Required immutable version absent/);
    const before = ledger(f.c), result = f.c.inspectChangeResult(workId);
    assert.equal(result.state, 'UNKNOWN'); assert.equal(result.recordedPhase, 'PLANNING'); assert.equal(result.reviewReady, false);
    assert.match(result.blocked[0], /cleanup is unconfirmed/); assert.match(result.blocked.join(' '), /assessment unavailable/);
    assert.match(result.nextAction, /Inspect original execution ownership/); assert.doesNotMatch(result.nextAction, /planChange/);
    assert.deepEqual(ledger(f.c), before);
});

test('UNKNOWN settlement stays primary when retained criteria no longer match', async t => {
    const f = await registryWorld(t, 'change-unknown-criteria-'), workId = f.works[0].workId;
    const data = parse(f.c.store.one('SELECT data FROM change_state WHERE work=?', workId).data);
    f.c.store.run('UPDATE change_versions SET hash=? WHERE id=?', 'different-original-criteria', data.contractsVersion);
    f.c.store.run('UPDATE works SET state=? WHERE id=?', 'UNKNOWN', workId);
    const before = ledger(f.c), view = f.c.inspectChange(workId);
    assert.match(view.blocked[0], /cleanup is unconfirmed/); assert.match(view.blocked.join(' '), /workflow criteria changed/);
    assert.doesNotMatch(view.nextAction, /refresh-criteria|change resume/); assert.deepEqual(ledger(f.c), before);
});

test('healthy active inspection keeps ordinary stage and next action', async t => {
    const f = await registryWorld(t, 'change-active-inspection-'), workId = f.works[0].workId;
    const before = ledger(f.c), view = f.c.inspectChange(workId);
    assert.equal(view.state, 'ACTIVE'); assert.equal(view.phase, view.recordedPhase); assert.equal(view.phase, 'BASE_CAPTURED');
    assert.doesNotMatch(view.blocked.join(' '), /cleanup is unconfirmed/);
    assert.deepEqual(ledger(f.c), before);
});

test('retained implementation allowance hold separates recorded stage and current next action', async t => {
    const f = await registryWorld(t, 'change-implementation-allowance-'), workId = f.works[0].workId;
    const work = f.c.store.one('SELECT * FROM works WHERE id=?', workId);
    const recorded = 'Extend retained execution allowance; explicit resume implementChange';
    f.c.store.run("UPDATE change_state SET phase='PLAN_READY',data=json_set(data,'$.nextAction',?,'$.blocked',json(?)) WHERE work=?",
        recorded, JSON.stringify(['Execution allowance exhausted']), workId);
    f.c.store.run("UPDATE budgets SET consumed=lim WHERE lineage=? AND kind='execution'", work.lineage);
    const before = ledger(f.c);
    const exhausted = f.c.inspectChange(workId);
    assert.equal(exhausted.recordedNextAction, recorded);
    assert.ok(exhausted.nextAction.includes('/work '+workId));
    assert.match(exhausted.nextAction, /Extend shared execution allowance/);
    assert.ok(exhausted.nextAction.includes('change resume --work '+workId));
    assert.doesNotMatch(exhausted.nextAction, /implementChange/);
    assert.equal(f.c.inspectChangeResult(workId).nextAction, exhausted.nextAction);
    assert.equal(f.c.inspectWorkRecovery(workId).nextAction, exhausted.nextAction);
    assert.deepEqual(ledger(f.c), before);
    await f.c.extendExecutionAllowance({workId,additional:4,reason:'Continue original controlled work'});
    const available = f.c.inspectChange(workId);
    assert.equal(available.recordedNextAction, recorded);
    assert.equal(available.execution.consumed, exhausted.execution.consumed);
    assert.equal(available.execution.limit, exhausted.execution.limit + 4);
    assert.ok(available.nextAction.includes('change resume --work '+workId));
    assert.doesNotMatch(available.nextAction, /Extend shared execution allowance|implementChange/);
});

async function failedPlanning(t,role='planner') {
    const f=await registryWorld(t,'planning-producer-guidance-'),workId=f.works[0].workId;
    return {...f,...seedPlanningFailure(f.c,workId,role)};
}

for (const [label, actual, parsed, expected] of [
    ['crashed producer', {exitCode:1, stdout:'', stderr:'private diagnostic'}, {value:null, issues:['CHECK_PROTOCOL: invalid JSON']}, {exitCode:1, termination:null, report:'rejected'}],
    ['timeout', {exitCode:124, termination:'timeout'}, {value:null, issues:['CHECK_PROTOCOL: empty']}, {exitCode:124, termination:'timeout', report:'rejected'}],
    ['cancelled', {exitCode:130, termination:'aborted'}, undefined, {exitCode:130, termination:'aborted', report:'unknown'}],
    ['output limit', {exitCode:125, termination:'output-limit'}, undefined, {exitCode:125, termination:'output-limit', report:'unknown'}],
    ['accepted format without coverage', {exitCode:0}, {value:{version:1, assertions:[]}, issues:[]}, {exitCode:0, termination:null, report:'accepted'}],
    ['legacy absence', undefined, undefined, {exitCode:null, termination:null, report:'unknown'}],
    ['malformed result', {exitCode:'0', termination:'unexpected'}, {value:null, issues:'invalid'}, {exitCode:null, termination:null, report:'unknown'}],
    ['partial process facts', {exitCode:'bad', termination:'timeout'}, {value:[], issues:[]}, {exitCode:null, termination:'timeout', report:'unknown'}],
    ['contradictory parser metadata', {exitCode:1}, {value:{version:1, assertions:[]}, issues:['parse failed']}, {exitCode:1, termination:null, report:'unknown'}],
]) test(`selected check production preserves ${label} independently of unavailable verdict`, async t => {
    const f = await fixture(t);
    f.receipt('unavailable-original', 'unavailable', f.check, {actual, parsed});
    const before = ledger(f.c), result = f.c.inspectChangeResult(f.workId), check = result.checks.entries[0];
    assert.equal(check.receiptId, 'unavailable-original');
    assert.deepEqual(check.production, expected);
    assert.equal(check.status, 'unavailable'); assert.equal(check.passed, false);
    assert.equal(check.unavailableReason, undefined, 'Production observation creates no repair eligibility');
    assert.equal(result.reviewReady, false);
    assert.doesNotMatch(JSON.stringify(result), /private diagnostic/);
    assert.deepEqual(ledger(f.c), before, 'Read-only inspection retains the original records');
});

test('same original planning producer failure guides diagnostics without blaming cases or owner intent',async t=>{
    const f=await failedPlanning(t),before=ledger(f.c),view=f.c.inspectChange(f.workId),result=f.c.inspectChangeResult(f.workId);
    assert.match(view.nextAction,/original planning role failed-planner/);assert.match(view.nextAction,/remaining original allowance/);
    assert.doesNotMatch(view.nextAction,/corrected verification cases|owner clarification/);
    assert.match(view.blocked[0],/Role deadline exceeded/);assert.equal(result.nextAction,view.nextAction);
    assert.deepEqual(view.planningFailure,{role:'planner',launchId:f.launch});assert.deepEqual(result.planningFailure,view.planningFailure);
    assert.equal(view.reviewReady,false);assert.deepEqual(ledger(f.c),before);
});

for(const [label,change]of[
    ['other blocked cause',f=>f.c.store.run("UPDATE change_state SET data=json_set(data,'$.blocked',json(?)) WHERE work=?",JSON.stringify(['Independent planning requires an owner decision']),f.workId)],
    ['resolved historical diagnostic',f=>f.c.store.run("UPDATE obligations SET data=json_set(data,'$.state','resolved') WHERE id=?",'diagnostic-'+f.launch)],
    ['changed epoch',f=>f.c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?',f.workId)],
    ['different retained input',f=>f.c.store.run("UPDATE role_launches SET data=json_set(data,'$.inputVersions.base','foreign') WHERE id=?",f.launch)],
    ['foreign diagnostic output',f=>f.c.store.run("UPDATE obligations SET data=json_set(data,'$.output','foreign-output') WHERE id=?",'diagnostic-'+f.launch)],
    ['foreign diagnostic launch',f=>f.c.store.run("UPDATE obligations SET data=json_set(data,'$.launchId','foreign-launch') WHERE id=?",'diagnostic-'+f.launch)],
    ['contradictory diagnostic issues',f=>f.c.store.run("UPDATE obligations SET data=json_set(data,'$.issues',json(?)) WHERE id=?",JSON.stringify(['Different retained cause']),'diagnostic-'+f.launch)],
    ['unavailable producer metadata',f=>f.c.store.run('UPDATE role_outputs SET data=? WHERE id=?','malformed',f.output)],
    ['later complete producer',f=>{f.c.store.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','later-role',f.workId,f.run,'adjudicator',1,'COMPLETE','none',JSON.stringify({stage:'planning-adjudication'}));}],
])test('planning inspection does not borrow '+label,async t=>{
    const f=await failedPlanning(t);change(f);const before=ledger(f.c),view=f.c.inspectChange(f.workId);
    assert.match(view.nextAction,/inspect (?:the )?original planning blockers/i);
    assert.ok(view.nextAction.includes('change inspect --work ' + f.workId));
    assert.doesNotMatch(view.nextAction,/original planning role failed-planner|corrected verification cases|owner clarification/);
    assert.equal(view.planningFailure,undefined);assert.equal(f.c.inspectChangeActivity(f.workId).recordedPlanningFailure,undefined);
    assert.deepEqual(ledger(f.c),before);
});

test('unreadable selected Native output metadata holds inspection and resume without replacing evidence', async t => {
    const f = await failedPlanning(t), s = f.c.store;
    const intent = {version: 1, launchId: f.launch, role: 'planner', stage: 'planning', inputDigest: 'a'.repeat(64), schemaDigest: 'b'.repeat(64), requestDigest: 'c'.repeat(64), maxNativeTurns: 16};
    s.run("UPDATE role_launches SET data=json_set(data,'$.nativeRoleIntent',json(?)) WHERE id=?", JSON.stringify(intent), f.launch);
    s.run('INSERT INTO obligations VALUES(?,?,?)', `raw-incomplete-${f.launch}-native-material`, f.workId,
        JSON.stringify({kind: 'raw-findings-incomplete', state: 'pending', launchId: f.launch}));
    let allocations = 0;
    f.c.changeCore.h.acquireCapacity = async () => { allocations++; throw Error('Unexpected execution'); };
    const resume = () => f.c.driveChange({workId: f.workId, maximumSteps: 1, model: {provider: 'unused-fixture', modelId: 'must-not-dispatch'}});
    for (const invalid of ['malformed', 'null', '[]']) {
        s.run('UPDATE role_outputs SET data=? WHERE id=?', invalid, f.output);
        const before = ledger(f.c), view = f.c.inspectChange(f.workId);
        assert.equal(view.phase, 'BLOCKED');
        assert.match(view.blocked.join(' '), /selected role output metadata is unavailable/);
        assert.match(view.nextAction, /Restore the original selected role output metadata/);
        assert.equal(f.c.inspectWorkRecovery(f.workId).nextAction, view.nextAction);
        assert.equal(f.c.inspectChangeResult(f.workId).nextAction, view.nextAction);
        assert.equal(view.planningFailure, undefined);
        assert.deepEqual(f.c.changeCore.inspectModelPrerequisites(f.workId), {stage: 'held', roles: []});
        const resumed = await resume();
        assert.equal(resumed.nextAction, view.nextAction);
        assert.equal(allocations, 0);
        assert.deepEqual(ledger(f.c), before);
    }
    const clean = seedPlanningFailure(f.c, f.workId, 'planner', 'separate-assessment-target');
    s.run("UPDATE role_outputs SET data=json_set(data,'$.nativeSource.kind','claude-sdk-assistant-json/v1') WHERE id=?", clean.output);
    s.run('DELETE FROM obligations WHERE id=?', `raw-incomplete-${f.launch}-native-material`);
    s.run('INSERT INTO obligations VALUES(?,?,?)', `raw-incomplete-${clean.launch}-native-material`, f.workId,
        JSON.stringify({kind: 'raw-findings-incomplete', state: 'pending', launchId: clean.launch}));
    const differentTarget = ledger(f.c);
    assert.deepEqual(f.c.changeCore.inspectModelPrerequisites(f.workId), {stage: 'held', roles: []});
    assert.deepEqual(ledger(f.c), differentTarget);
    s.run("UPDATE works SET state='CANCELLED' WHERE id=?", f.workId);
    const cancelled = ledger(f.c);
    assert.equal((await resume()).state, 'CANCELLED');
    assert.equal(allocations, 0);
    assert.deepEqual(ledger(f.c), cancelled);
});

test('managed context recovery names a single next role and retains generic guidance for planning', async t => {
    const f = await fixture(t), s = f.c.store;
    const baseline = {version: 1, revision: 1, choice: {kind: 'managed', provider: 'fixture', modelId: 'baseline', thinkingLevel: 'off'}, source: {kind: 'application-default'}};
    s.run("UPDATE works SET data=json_set(data,'$.applicationModelBaseline',json(?)) WHERE id=?", JSON.stringify(baseline), f.workId);
    for (const stage of ['resolve', 'plan']) {
        s.run("UPDATE change_state SET phase='BLOCKED',data=json_set(data,'$.resumeStage',?,'$.blocked',json(?)) WHERE work=?", stage,
            JSON.stringify(['ControllerError: PROVIDER:HOST_CONTEXT_GUARD:ModelContextBudgetError: MODEL_CONTEXT_LIMIT: Original input overflow']), f.workId);
        const before = ledger(f.c), view = f.c.inspectChange(f.workId);
        assert.equal(view.modelContextFailure, 'MODEL_CONTEXT_LIMIT');
        assert.match(view.nextAction, stage === 'resolve' ? /\/role-model adjudicator\./ : /\/role-model\./);
        assert.match(view.nextAction, /future launches of that role across the application/);
        assert.deepEqual(ledger(f.c), before);
    }
});

test('settlement and current criteria advice retain priority over historical producer guidance',async t=>{
    const f=await failedPlanning(t),s=f.c.store;
    s.run('UPDATE works SET state=? WHERE id=?','UNKNOWN',f.workId);
    assert.match(f.c.inspectChange(f.workId).nextAction,/original execution ownership/);
    assert.equal(f.c.inspectChange(f.workId).planningFailure,undefined);assert.equal(f.c.inspectChangeActivity(f.workId).recordedPlanningFailure,undefined);
    s.run('UPDATE works SET state=? WHERE id=?','ACTIVE',f.workId);
    const data=parse(s.one('SELECT data FROM change_state WHERE work=?',f.workId).data);
    s.run('UPDATE change_versions SET hash=? WHERE id=?','changed',data.contractsVersion);
    const before=ledger(f.c),view=f.c.inspectChange(f.workId);
    const result=f.c.inspectChangeResult(f.workId), recovery=f.c.changeCore.inspectRecoveryGuidance(f.workId);
    assert.match(view.nextAction,/refresh-criteria/);
    assert.equal(view.workflowCriteriaHold,'changed');
    assert.equal(view.workflowCriteriaBlocksResume,true);
    assert.equal(result.workflowCriteriaHold,'changed');
    assert.equal(recovery.recoveryHold.workflowCriteriaHold,'changed');
    assert.equal(recovery.recoveryHold.workflowCriteriaBlocksResume,true);
    assert.match(view.blocked[0],/workflow criteria changed/i);
    assert.equal(result.blocked[0],view.blocked[0]);
    assert.equal(recovery.recoveryHold.blocker,view.blocked[0]);
    assert.ok(view.blocked.slice(1).some(value=>value.includes('original planning role failed-planner')));
    assert.equal(view.planningFailure,undefined);assert.equal(result.planningFailure,undefined);
    const launch = s.one('SELECT data FROM role_launches WHERE id=?',f.launch);
    s.run("UPDATE role_launches SET data=json_set(data,'$.nativeRoleIntent',json('{}')) WHERE id=?",f.launch);
    try {
        const needsMaterial = f.c.inspectChange(f.workId);
        assert.equal(needsMaterial.workflowCriteriaHold,'changed');
        assert.ok(needsMaterial.blocked.some(value=>value.includes('Original role material coverage')));
        assert.equal(needsMaterial.workflowCriteriaBlocksResume,undefined);
    } finally {s.run('UPDATE role_launches SET data=? WHERE id=?',launch.data,f.launch);}
    s.run('UPDATE works SET state=? WHERE id=?','UNKNOWN',f.workId);
    const uncertain=f.c.inspectChange(f.workId);
    assert.match(uncertain.blocked[0],/cleanup is unconfirmed/);
    assert.equal(uncertain.blocked[1],view.blocked[0]);
    assert.equal(uncertain.workflowCriteriaHold,undefined);
    assert.equal(uncertain.workflowCriteriaBlocksResume,undefined);
    assert.equal(f.c.inspectChangeResult(f.workId).workflowCriteriaHold,undefined);
    s.run('UPDATE works SET state=? WHERE id=?','ACTIVE',f.workId);
    assert.deepEqual(ledger(f.c),before);
});

for(const role of ['planner','challenger','adjudicator'])test('recorded '+role+' failure needs no protocol/native-history or current-criteria read',async t=>{
    const f=await failedPlanning(t,role),s=f.c.store,marker='UNUSED_LARGE_NATIVE_METADATA_'.repeat(4000);
    s.run("UPDATE role_launches SET data=json_set(data,'$.nativeRoleIntent',?) WHERE id=?",marker,f.launch);
    s.run("UPDATE role_outputs SET data=json_set(data,'$.protocol',?) WHERE id=?",marker,f.output);
    const before=ledger(f.c),read=s.one.bind(s),criteria=f.c.changes.workflowCriteriaHold;
    s.one=(...args)=>{const row=read(...args);assert.ok(!JSON.stringify(row)?.includes('UNUSED_LARGE_NATIVE_METADATA_'),'Activity transferred an unrelated large metadata body');return row;};
    f.c.changes.workflowCriteriaHold=()=>{throw Error('Activity cannot assess current criteria');};
    try{assert.deepEqual(f.c.inspectChangeActivity(f.workId).recordedPlanningFailure,{role,launchId:f.launch});}
    finally{s.one=read;f.c.changes.workflowCriteriaHold=criteria;}
    assert.deepEqual(ledger(f.c),before);
});

test('original selected result exposes retained candidate changes without reading or applying its files', async t => {
    const f = await fixture(t), before = ledger(f.c), result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.request, 'Owner request 0 한국어');
    assert.equal(result.registeredSourceRoot, path.join(f.root, 'A'));
    assert.equal(result.candidate.path, f.artifact);
    assert.equal(result.candidate.versionId, f.candidate);
    assert.deepEqual(result.changes.entries, [{path:'added.txt',kind:'added'}, {path:'file.txt',kind:'modified'}]);
    assert.equal(result.changes.total, 2);
    assert.equal(result.reviewReady, false, 'Synthetic records cannot turn the still-captured task into completed delivery');
    assert.match(result.limitations.join(' '), /existence and current content are not verified/);
    assert.match(result.limitations.join(' '), /original project folder has not been compared/);
    assert.deepEqual(ledger(f.c), before);
    await fs.rm(f.artifact, {recursive:true});
    await fs.writeFile(path.join(f.root, 'A', 'file.txt'), 'Later owner edit');
    const later = f.c.inspectChangeResult(f.workId);
    assert.deepEqual(later.candidate, result.candidate);
    assert.deepEqual(later.changes, result.changes);
    assert.equal(await fs.readFile(path.join(f.root, 'A', 'file.txt'), 'utf8'), 'Later owner edit');
    await f.c.close();
    const reopened = await openController({installationHome:f.home});
    try { assert.deepEqual(reopened.inspectChangeResult(f.workId).changes, result.changes); }
    finally { await reopened.close(); }
});

test('selected check summaries reuse latest exact declarations instead of all historical passes', async t => {
    const f = await fixture(t);
    f.receipt('old-failure', 'fail');
    f.receipt('current-pass', 'pass');
    f.receipt('later-unrelated-pass', 'pass', {...f.check, command:'Different declaration'});
    const before = ledger(f.c), view = f.c.inspectChangeResult(f.workId);
    assert.equal(view.checks.entries.length, 1);
    assert.deepEqual(view.checks.entries[0], {checkId:'behavior', receiptId:'current-pass', runId:f.c.store.one('SELECT id FROM runs WHERE work=?',f.workId).id, status:'pass', passed:true,
        production:{exitCode:null,termination:null,report:'unknown'}, cleanup:'removed', durationMs:12});
    assert.deepEqual(ledger(f.c), before);
    f.receipt('newer-failure', 'fail');
    assert.equal(f.c.inspectChangeResult(f.workId).checks.entries[0].receiptId, 'newer-failure');
    assert.equal(f.c.inspectChangeResult(f.workId).checks.entries[0].passed, false);
    f.receipt('missing-case-proof', 'pass', f.check, {caseResults:null});
    assert.equal(f.c.inspectChangeResult(f.workId).checks.entries[0].passed, false);
    f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', 'new-verification', f.workId, 'verification', null, null, hash(f.verification), JSON.stringify({verification:f.verification}));
    f.c.store.run('UPDATE change_state SET verification=? WHERE work=?', 'new-verification', f.workId);
    const stale = f.c.inspectChangeResult(f.workId).checks.entries[0];
    assert.equal(stale.status, 'missing');
    assert.equal(stale.receiptId, null, 'Old-version passes cannot satisfy a newly selected verification');
    f.c.store.run('UPDATE change_state SET verification=? WHERE work=?', null, f.workId);
    assert.equal(f.c.inspectChangeResult(f.workId).checks.availability, 'not-planned');
});

for (const [status, caseCount, reportsCases] of [['pass',2,true], ['pass',0,true], ['pass',0,false], ['fail',2,true]])
test(`selected report observations require original settled source for ${status}, ${caseCount} planned cases, reports cases ${reportsCases}`, async t => {
    const f = await fixture(t, caseCount);
    const {data: stateData} = f.c.store.one('SELECT data FROM change_state WHERE work=?', f.workId);
    const state = parse(stateData);
    const {base, candidate: version, plan, verification} = f.tuple;
    const bound = {base, candidate:version, plan, verification, requirements:state.requirementVersion, contracts:state.contractsVersion};
    const runId = 'material-failure-run';
    const selected = f.c.store.one('SELECT * FROM works WHERE id=?', f.workId);
    const {hash: digest} = f.c.store.one('SELECT hash FROM change_versions WHERE id=?', f.candidate);
    const candidate = {hash:digest, data:f.candidateData};
    const descriptor = caseDescriptor(f.check, candidate, bound, runId);
    const runtimeProfile = {fixture:'synthetic-owned-check'};
    f.c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', runId, f.workId, selected.epoch, selected.generation,
        'SETTLED', 'fixture', 'consumed', JSON.stringify({cleanup:'removed', kind:'governed-check', role:null, runtimeProfile}));
    const cases = descriptor.cases.map(c=>({
        id:c.id, inputDigest:c.inputDigest, observed:status==='pass' ? c.declaration.expected :
            {kind:'return', value:c.id==='healthy' ? 'Unexpected private fixture value' : 'large-value-'.repeat(70)},
    }));
    const output = {version:1, assertions:[{id:'value', passed:status==='pass'}], ...(reportsCases ? {cases} : {})};
    const stdout = JSON.stringify(output);
    const record = {check:f.check, boundVersions:bound, target:{kind:'candidate', versionId:f.candidate, digest},
        purpose:'required', cleanup:'removed', argv:['/bin/bash','-lc',f.check.command], cwd:'/work',
        inputHash:hash({candidate:digest, verification:bound.verification, check:f.check, runtime:runtimeProfile}),
        actual:{stdout, exitCode:0}, parsed:parseCheckOutput(stdout), caseDescriptor:descriptor,
        caseResults:compareCases(f.check, descriptor, output)};
    const id = 'material-failure';
    f.c.store.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)', id, f.workId, runId, f.candidate, bound.verification,
        f.check.id, status, JSON.stringify(record));
    const read = () => f.c.inspectChangeResult(f.workId).checks.entries[0];
    const detailed = () => f.c.inspectChangeResult(f.workId,{caseValues:true}).checks.entries[0];
    const before = ledger(f.c);
    if (status === 'pass') {
        assert.equal(read().passed, true);
        assert.deepEqual(read().observedCounts, reportsCases ? {assertions:1, cases:caseCount} : undefined);
        assert.equal(read().failures, undefined);
    } else {
        assert.equal(read().observedCounts, undefined);
        assert.deepEqual(read().failures, {assertionIds:['value'], caseIds:['healthy','adverse'], omitted:0});
        assert.deepEqual(detailed().failures.caseValues, [
            {id:'healthy',expected:{kind:'return',value:'Expected observation'},observed:{kind:'return',value:'Unexpected private fixture value'}},
            {id:'adverse',expected:{kind:'return',value:'Expected observation'},observed:{kind:'return',value:null}},
        ]);
        assert.deepEqual(f.c.changeCore.inspectResult(f.workId).checks.entries[0], read());
    }
    assert.doesNotMatch(JSON.stringify(read()), /Unexpected private fixture value/);
    assert.deepEqual(ledger(f.c), before);
    for (const patch of [
        {parsed:parseCheckOutput('{}')},
        {caseResults:{...record.caseResults, complete:false}},
        {actual:{...record.actual, stdout:JSON.stringify({...output, cases:undefined})}},
        {argv:['/bin/bash','-lc','new command']},
        {actual:{...record.actual, exitCode:1}},
        {actual:{...record.actual, termination:'timeout'}},
    ]) {
        f.c.store.run('UPDATE check_runs SET data=? WHERE id=?', JSON.stringify({...record,...patch}), id);
        assert.equal(read().status, status);
        assert.equal(read().observedCounts, undefined);
        assert.equal(read().failures, undefined);
        assert.equal(detailed().failures, undefined);
    }
    f.c.store.run('UPDATE check_runs SET data=? WHERE id=?', JSON.stringify(record), id);
    f.c.store.run("UPDATE runs SET reservation='released' WHERE id=?", runId);
    assert.equal(read().observedCounts, undefined);
    assert.equal(read().failures, undefined);
});

test('selected review outcome requires its exact retained protocol and settled producer, not COMPLETE alone', async t => {
    const f = await fixture(t), reviewed = f.review();
    f.review('unselected-review');
    f.c.store.run("UPDATE change_state SET data=json_set(data,'$.selection',json(?)) WHERE work=?", JSON.stringify({'behavior-review':'selected-review'}), f.workId);
    const before = ledger(f.c), view = f.c.inspectChangeResult(f.workId);
    assert.equal(view.reviews.entries.length, 1);
    assert.equal(view.reviews.entries[0].launchId, 'selected-review');
    assert.equal(view.reviews.entries[0].state, 'selected');
    assert.equal(view.reviews.entries[0].outcome, 'clear');
    assert.equal(view.reviewReady, false);
    assert.deepEqual(ledger(f.c), before);
    f.c.store.run('UPDATE role_outputs SET data=? WHERE id=?', JSON.stringify({...reviewed.metadata, rawFinalTruncated:true}), 'selected-review-output');
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].state, 'unavailable');
    f.c.store.run('UPDATE role_outputs SET data=? WHERE id=?', JSON.stringify(reviewed.metadata), 'selected-review-output');
    f.c.store.run('UPDATE runs SET phase=? WHERE id=?', 'UNKNOWN', reviewed.runId);
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].outcome, 'unavailable');
});

test('cancel and resume retain an unchanged selected review from its original epoch and generation', async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    f.review();
    f.markReady();
    const originalResult = f.c.inspectChangeResult(f.workId);
    await cancelAndResume(f);
    const before = ledger(f.c), result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.reviewReady, true);
    assert.deepEqual(result.reviews, originalResult.reviews);
    assert.deepEqual(result.checks, originalResult.checks);
    assert.deepEqual(result.candidate, originalResult.candidate);
    assert.deepEqual(ledger(f.c), before, 'Result inspection neither rewrites historical producers nor reruns them');
    await f.c.close();
    const reopened = await openController({installationHome:f.home});
    try { assert.deepEqual(reopened.inspectChangeResult(f.workId), result); }
    finally { await reopened.close(); }
});

for (const mutation of [
    {name:'launch epoch disagrees with original run', launchEpoch:2},
    {name:'run epoch disagrees with original launch', runEpoch:2},
    {name:'producer epoch is later than current work', launchEpoch:4,runEpoch:4},
    {name:'producer epoch is invalid', launchEpoch:0,runEpoch:0},
    {name:'producer generation is later than current work', generation:3},
    {name:'producer generation is invalid', generation:0},
    {name:'producer generation is fractional', generation:1.5},
]) test('resumed result refuses historical metadata when '+mutation.name, async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    const review = f.review();
    f.markReady();
    await cancelAndResume(f);
    if (mutation.launchEpoch !== undefined) f.c.store.run('UPDATE role_launches SET epoch=? WHERE id=?', mutation.launchEpoch, 'selected-review');
    if (mutation.runEpoch !== undefined) f.c.store.run('UPDATE runs SET epoch=? WHERE id=?', mutation.runEpoch, review.runId);
    if (mutation.generation !== undefined) f.c.store.run('UPDATE runs SET generation=? WHERE id=?', mutation.generation, review.runId);
    const before = ledger(f.c), result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.reviews.entries[0].state, 'unavailable');
    assert.equal(result.reviews.entries[0].outcome, 'unavailable');
    assert.equal(result.reviewReady, false);
    assert.deepEqual(ledger(f.c), before);
});

test('stale review and nonempty findings never inherit another selected clear review', async t => {
    const f = await fixture(t), review = f.review();
    const findings = [{requirementId:'R', severity:'blocking', repair:'substantive', description:'Observed missing requirement', evidence:['candidate:file.txt:1']}];
    const protocol = {...review.protocol, findings, outcome:'findings'};
    f.c.store.run('UPDATE role_outputs SET raw=?,data=? WHERE id=?', JSON.stringify(protocol), JSON.stringify({...review.metadata,protocol}), 'selected-review-output');
    const view = f.c.inspectChangeResult(f.workId);
    assert.equal(view.reviews.entries[0].outcome, 'findings');
    assert.equal(view.reviews.entries[0].findingCount, 1);
    const launch = parse(f.c.store.one('SELECT data FROM role_launches WHERE id=?','selected-review').data);
    f.c.store.run('UPDATE role_launches SET data=? WHERE id=?', JSON.stringify({...launch,inputVersions:{...f.tuple,verification:'old-verification'}}),'selected-review');
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].state, 'stale');
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].outcome, 'unavailable');
});

test('a later clear review cannot erase a retained cleanup finding', async t => {
    const f = await fixture(t);f.receipt('passing-check','pass');const review=f.review();f.markReady();
    const finding={requirementId:'R',severity:'blocking',repair:'substantive',description:'Change-induced stale documentation needs reference-aware cleanup',evidence:['candidate:file.txt:1']};
    const protocol={...review.protocol,findings:[finding],outcome:'findings'};
    f.c.store.run('UPDATE role_outputs SET raw=?,data=? WHERE id=?',JSON.stringify(protocol),JSON.stringify({...review.metadata,protocol}),'selected-review-output');
    f.c.store.run('INSERT INTO finding_occurrences VALUES(?,?,?,?,?)','cleanup-observation','selected-review-output',0,f.workId,JSON.stringify({finding}));
    f.c.store.run('INSERT INTO obligations VALUES(?,?,?)','cleanup-obligation',f.workId,JSON.stringify({kind:'finding',state:'pending',occurrence:'cleanup-observation'}));
    f.review('later-clear-review');const before=ledger(f.c),result=f.c.inspectChangeResult(f.workId);
    assert.equal(result.reviews.entries[0].outcome,'clear');assert.equal(result.reviewReady,false);
    assert.ok(f.c.changeCore.pending(f.workId).some(row=>row.occurrence==='cleanup-observation'));
    assert.deepEqual(ledger(f.c),before,'Inspection and a newer clear selection do not discharge the cleanup finding');
});

test('cleanup after review changes candidate identity and cannot reuse old checks or review', async t => {
    const f=await fixture(t);f.receipt('passing-check','pass');f.review();f.markReady();
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady,true);
    const source=path.join(f.root,'cleanup-source'),artifact=path.join(f.home,'inputs','cleaned-candidate');
    await fs.cp(f.artifact,source,{recursive:true});await fs.rm(path.join(source,'added.txt'));
    const cleaned=await freeze(source,artifact,{});assert.notEqual(cleaned.digest,f.c.store.one('SELECT hash FROM change_versions WHERE id=?',f.candidate).hash);
    f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','cleaned-candidate',f.workId,'candidate',f.candidate,artifact,cleaned.digest,JSON.stringify({manifest:cleaned.manifest,delta:delta(parse(f.base.data).manifest,cleaned.manifest),producer:'synthetic-fixture-cleanup'}));
    f.c.store.run('UPDATE change_state SET candidate=? WHERE work=?','cleaned-candidate',f.workId);
    const before=ledger(f.c),result=f.c.inspectChangeResult(f.workId);
    assert.equal(result.changes.availability,'recorded');assert.equal(result.reviewReady,false);assert.equal(result.reviews.entries[0].state,'stale');
    assert.equal(result.checks.entries[0].status,'missing');assert.equal(result.checks.entries[0].receiptId,null);
    assert.equal(await fs.readFile(path.join(artifact,'file.txt'),'utf8'),await fs.readFile(path.join(f.artifact,'file.txt'),'utf8'));
    assert.deepEqual(ledger(f.c),before,'Old receipts and reviewer evidence remain historical after the cleanup edit');
});

test('missing or inconsistent selected candidate metadata is unavailable rather than an empty diff', async t => {
    const f = await fixture(t);
    const first = f.c.inspectChangeResult(f.workId).changes;
    assert.equal(first.availability, 'recorded');
    const originalChanges = structuredClone(first);
    first.entries[0].path = 'caller-modified';
    first.entries.length = 0;
    assert.deepEqual(f.c.inspectChangeResult(f.workId).changes, originalChanges);
    const base = parse(f.base.data);
    f.c.store.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify({...base,manifest:{...base.manifest,digest:'0'.repeat(64)}}), f.base.id);
    const badBase = f.c.inspectChangeResult(f.workId).changes;
    assert.equal(badBase.availability, 'unavailable');
    assert.match(badBase.reason, /manifest unavailable or invalid/);
    f.c.store.run('UPDATE change_versions SET data=? WHERE id=?', f.base.data, f.base.id);
    assert.deepEqual(f.c.inspectChangeResult(f.workId).changes, originalChanges);
    f.c.store.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify({...f.candidateData,delta:{files:[],directories:{before:[],after:[]}}}), f.candidate);
    const result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.changes.availability, 'unavailable');
    assert.equal(result.changes.total, null);
    assert.match(result.changes.reason, /delta differs/);
    f.c.store.run('UPDATE change_state SET candidate=? WHERE work=?', 'missing-candidate', f.workId);
    const missing = f.c.inspectChangeResult(f.workId);
    assert.equal(missing.candidate, null);
    assert.equal(missing.changes.availability, 'unavailable');
    assert.equal(missing.checks.availability, 'unavailable');
    f.c.store.run('UPDATE change_state SET candidate=? WHERE work=?', null, f.workId);
    assert.equal(f.c.inspectChangeResult(f.workId).changes.availability, 'no-candidate');
});

test('result entries disclose bounded omissions without shortening literal identities', async t => {
    const f = await fixture(t), working = path.join(f.root, 'many-output'), artifact = path.join(f.home, 'inputs', 'many-candidate');
    await fs.cp(f.base.artifact, working, {recursive:true});
    for (let index=0;index<105;index++) await fs.writeFile(path.join(working,'new-'+String(index).padStart(3,'0')+'.txt'),'new');
    const frozen = await freeze(working, artifact, {}), manifest = parse(f.base.data).manifest;
    f.c.store.run('UPDATE change_versions SET artifact=?,hash=?,data=? WHERE id=?', artifact, frozen.digest, JSON.stringify({manifest:frozen.manifest,delta:delta(manifest,frozen.manifest)}), f.candidate);
    const result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.changes.entries.length, 100);
    assert.equal(result.changes.total, 105);
    assert.equal(result.changes.omitted, 5);
    assert.equal(result.changes.entries[99].path, 'new-099.txt');
});

test('a recorded ready assessment cannot override deleted, malformed or stale required reviewer evidence', async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    const review = f.review();
    f.markReady();
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, true);
    const output = f.c.store.one('SELECT * FROM role_outputs WHERE id=?', 'selected-review-output');
    f.c.store.run('DELETE FROM role_outputs WHERE id=?', output.id);
    assert.equal(f.c.inspectChange(f.workId).reviewReady, true, 'The legacy assessment itself is unchanged');
    const missing = f.c.inspectChangeResult(f.workId);
    assert.equal(missing.reviewReady, false);
    assert.equal(missing.reviews.entries[0].state, 'unavailable');
    assert.match(missing.blocked.join(' '), /Required selected review evidence/);
    assert.match(missing.nextAction, /Restore exact evidence/);
    f.c.store.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)', output.id, output.launch, output.raw, output.status, output.data);
    f.c.store.run('UPDATE role_outputs SET data=? WHERE id=?', JSON.stringify({...review.metadata, rawFinalTruncated:true}), output.id);
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, false);
    const changed = { ...review.metadata, protocol: { ...review.protocol, summary: 'Not the recorded final' } };
    f.c.store.run('UPDATE role_outputs SET data=? WHERE id=?', JSON.stringify(changed), output.id);
    const mismatch = f.c.inspectChangeResult(f.workId);
    assert.equal(mismatch.reviews.entries[0].state, 'unavailable');
    assert.equal(mismatch.reviewReady, false);
    f.c.store.run('UPDATE role_outputs SET data=? WHERE id=?', output.data, output.id);
    f.c.store.run('UPDATE role_launches SET data=json_set(data,\'$.inputVersions.candidate\',?) WHERE id=?', 'old-candidate', 'selected-review');
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].state, 'stale');
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, false);
});

for (const mutation of [
    {name:'purpose', target:'launch', change:data=>({...data,purpose:'Another assigned purpose'})},
    {name:'required paths', target:'launch', change:data=>({...data,requiredPaths:['other.txt']})},
    {name:'checkpoint session', target:'run', change:data=>({...data,nativeCheckpoint:{...data.nativeCheckpoint,sessionId:'foreign'}})},
    {name:'checkpoint leaf', target:'run', change:data=>({...data,nativeCheckpoint:{...data.nativeCheckpoint,leafId:''}})},
    {name:'checkpoint byte limit', target:'run', change:data=>({...data,nativeCheckpoint:{...data.nativeCheckpoint,bytes:32*1024*1024+1}})},
    {name:'checkpoint fractional bytes', target:'run', change:data=>({...data,nativeCheckpoint:{...data.nativeCheckpoint,bytes:1.5}})},
    {name:'checkpoint hash', target:'run', change:data=>({...data,nativeCheckpoint:{...data.nativeCheckpoint,sha256:'bad'}})},
    {name:'checkpoint hash type', target:'run', change:data=>({
        ...data, nativeCheckpoint: { ...data.nativeCheckpoint, sha256: [data.nativeCheckpoint.sha256] }
    })},
]) test('retained selected review refuses a changed '+mutation.name, async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    const review = f.review();
    f.markReady();
    const table = mutation.target === 'launch' ? 'role_launches' : 'runs', id = mutation.target === 'launch' ? 'selected-review' : review.runId;
    const original = f.c.store.one('SELECT data FROM '+table+' WHERE id=?', id).data;
    f.c.store.run('UPDATE '+table+' SET data=? WHERE id=?', JSON.stringify(mutation.change(parse(original))), id);
    const before = ledger(f.c), result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.reviews.entries[0].state, 'unavailable');
    assert.equal(result.reviews.entries[0].outcome, 'unavailable');
    assert.equal(result.reviewReady, false);
    assert.deepEqual(ledger(f.c), before);
});

test('valid retained reviews may report findings already resolved by the existing accepted procedure', async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    const review = f.review();
    const finding = {requirementId:'R', severity:'blocking', repair:'substantive', description:'Recorded defect subsequently repaired', evidence:['candidate:file.txt:1']};
    const protocol = {...review.protocol,findings:[finding],outcome:'findings'};
    f.c.store.run('UPDATE role_outputs SET raw=?,data=? WHERE id=?',JSON.stringify(protocol),JSON.stringify({...review.metadata,protocol}),'selected-review-output');
    f.c.store.run('INSERT INTO finding_occurrences VALUES(?,?,?,?,?)','resolved-observation','selected-review-output',0,f.workId,JSON.stringify({finding}));
    f.c.store.run('INSERT INTO finding_dispositions VALUES(?,?,?,?,?)','resolved-disposition','resolved-observation','selected-review','upheld',JSON.stringify({resolution:'repaired',witnesses:['passing-check']}));
    f.c.store.run('INSERT INTO obligations VALUES(?,?,?)','resolved-obligation',f.workId,JSON.stringify({kind:'finding',state:'resolved',occurrence:'resolved-observation'}));
    f.markReady();
    const result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.reviewReady, true);
    assert.equal(result.reviews.entries[0].outcome, 'findings');
    assert.equal(result.reviews.entries[0].findingCount, 1);
});

test('mechanical carry retains the original reviewer only with its exact confirmation and unchanged other bindings', async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    f.c.store.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','reviewed-before-correction',f.workId,'candidate',f.base.id,f.base.artifact,f.base.hash,JSON.stringify({manifest:parse(f.base.data).manifest,delta:delta(parse(f.base.data).manifest,parse(f.base.data).manifest)}));
    const review = f.review('selected-review', {inputVersions:{...f.tuple,candidate:'reviewed-before-correction'}});
    const run = f.c.store.one('SELECT * FROM runs WHERE id=?', review.runId);
    f.c.store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','confirmer-run',f.workId,run.epoch,run.generation,'SETTLED','retained-not-read','consumed',JSON.stringify({cleanup:'removed'}));
    f.c.store.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','confirmer',f.workId,'confirmer-run','confirmer',run.epoch,'COMPLETE','none','{}');
    f.c.store.run("UPDATE change_state SET data=json_set(data,'$.carry',json(?)) WHERE work=?", JSON.stringify({before:'reviewed-before-correction',after:f.candidate,confirmation:'confirmer'}), f.workId);
    const originalSelection = JSON.stringify({'behavior-review':'selected-review'});
    f.c.store.run('INSERT INTO remedy_confirmations VALUES(?,?,?,?,?,?,?)','confirmation',f.workId,originalSelection,'reviewed-before-correction',f.candidate,'confirmer',JSON.stringify({fixture:'Exact original carry correspondence, not an executed correction'}));
    f.markReady();
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].state, 'carried');
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, true);
    await cancelAndResume(f);
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].state, 'carried');
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, true);
    f.c.store.run('DELETE FROM remedy_confirmations WHERE id=?','confirmation');
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].state, 'stale');
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, false);
    f.c.store.run('INSERT INTO remedy_confirmations VALUES(?,?,?,?,?,?,?)','confirmation',f.workId,originalSelection,'reviewed-before-correction',f.candidate,'confirmer','{}');
    f.c.store.run("UPDATE role_launches SET data=json_set(data,'$.inputVersions.verification',?) WHERE id=?",'old-verification','selected-review');
    assert.equal(f.c.inspectChangeResult(f.workId).reviews.entries[0].state, 'stale');
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, false);
});

test('the byte cap omits oversized or cumulative multibyte identities explicitly rather than truncating them', async () => {
    const {resultEntries} = await import('../../dist/controller/change-result.js');
    const oversized = {path:'한'.repeat(23000),kind:'added'};
    assert.deepEqual(resultEntries([oversized]), {entries:[],total:1,omitted:1});
    const entries = Array.from({length:30},(_,index)=>({path:index+'한'.repeat(1000),kind:'added'}));
    const result = resultEntries(entries);
    assert.ok(result.entries.length > 0 && result.entries.length < entries.length);
    assert.equal(result.total, entries.length);
    assert.equal(result.omitted, entries.length-result.entries.length);
    assert.deepEqual(result.entries, entries.slice(0,result.entries.length));
    assert.ok(result.entries.reduce((bytes,entry)=>bytes+Buffer.byteLength(JSON.stringify(entry)),0)<=64*1024);
});


test('selected verification declaration corruption withholds result readiness without changing legacy admission', async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    f.review();
    f.markReady();
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, true);
    const verification = f.c.store.one('SELECT hash FROM change_versions WHERE id=?', f.tuple.verification);
    f.c.store.run('UPDATE change_versions SET hash=? WHERE id=?', 'f'.repeat(64), f.tuple.verification);
    assert.equal(f.c.inspectChange(f.workId).reviewReady, true, 'Existing checksCurrent/admission semantics stay unchanged');
    const before = ledger(f.c), result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.checks.availability, 'unavailable');
    assert.match(result.checks.reason, /declaration identity differs/);
    assert.equal(result.reviewReady, false);
    assert.match(result.blocked.join(' '), /Required selected check evidence/);
    assert.deepEqual(ledger(f.c), before);
    f.c.store.run('UPDATE change_versions SET hash=? WHERE id=?', verification.hash, f.tuple.verification);
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, true);
});

test('inconsistent retained candidate delta withholds result readiness but does not probe a missing artifact', async t => {
    const f = await fixture(t);
    f.receipt('passing-check', 'pass');
    f.review();
    f.markReady();
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, true);
    const original = f.c.store.one('SELECT data FROM change_versions WHERE id=?', f.candidate).data;
    f.c.store.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify({...parse(original),delta:{files:[],directories:{before:[],after:[]}}}), f.candidate);
    assert.equal(f.c.inspectChange(f.workId).reviewReady, true, 'The recorded phase and original procedure assessment stay separate');
    const result = f.c.inspectChangeResult(f.workId);
    assert.equal(result.changes.availability, 'unavailable');
    assert.equal(result.reviewReady, false);
    assert.match(result.blocked.join(' '), /Selected candidate provenance/);
    f.c.store.run('UPDATE change_versions SET data=? WHERE id=?', original, f.candidate);
    await fs.rm(f.artifact, {recursive:true});
    assert.equal(f.c.inspectChangeResult(f.workId).reviewReady, true, 'Artifact existence is explicitly unobserved, not revalidated by this metadata view');
});

for(const oldReceipt of [undefined,{version:3}])test('ready inspection with '+(oldReceipt?'old':'missing')+' Native coverage is a read-only recovery hold',async t=>{
    const f=await fixture(t);f.receipt('passing-current-check','pass');f.review();f.markReady();assert.equal(f.c.inspectChangeResult(f.workId).reviewReady,true);
    // Synthetic retained readiness is the existing fixture's premise; this is
    // display/authority refusal coverage, not Native history qualification.
    const launch=f.c.store.one('SELECT * FROM role_launches WHERE id=?','selected-review'),data=parse(launch.data);
    data.nativeRoleIntent={version:1,launchId:launch.id,role:'reviewer',stage:'fresh-review',inputDigest:'a'.repeat(64),schemaDigest:'b'.repeat(64),requestDigest:'c'.repeat(64),maxNativeTurns:3};
    if(oldReceipt)data.materialAccounting=oldReceipt;
    f.c.store.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify(data),launch.id);const before=ledger(f.c);
    const view=f.c.inspectChange(f.workId),result=f.c.inspectChangeResult(f.workId);assert.equal(view.recordedPhase,'REVIEW_READY');assert.equal(view.state,'DELIVERED');assert.equal(view.phase,'BLOCKED');assert.equal(view.reviewReady,false);assert.equal(result.reviewReady,false);assert.match(view.blocked.join(),/material coverage/);assert.match(view.nextAction,/change resume --work/);
    assert.equal(f.c.changeCore.inspectModelPrerequisites(f.workId).stage,'held');await assert.rejects(f.c.changeCore.currentEvidence(f.workId),/material coverage/);assert.deepEqual(ledger(f.c),before);
});


test('owned settled quota facet guides original work without history reads or ledger writes',async t=>{
 const f=await registryWorld(t,'quota-guidance-'),seed=seedPlanningQuota(f.c,f.works[0].workId);
 const tables=f.c.store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map(r=>r.name);
 const snapshot=()=>Object.fromEntries(tables.map(name=>[name,f.c.store.all('SELECT * FROM "'+name+'"')]));
 const marker=path.join(f.root,'NO_HISTORY_READ.jsonl');
 for(const table of ['role_launches','runs'])f.c.store.run("UPDATE "+table+" SET data=json_set(data,'$.historyRef',?) WHERE id=?",marker,table==='runs'?seed.run:seed.launch);
 let historyReads=0;const read=fs.readFile,readSync=fsSync.readFileSync,nativeEntries=f.c.changes.nativeEntries;
 const guard=file=>{if(String(file)===marker){historyReads++;throw Error('History read during pure inspection');}};
 fs.readFile=(file,...args)=>{guard(file);return read(file,...args);};fsSync.readFileSync=(file,...args)=>{guard(file);return readSync(file,...args);};
 f.c.changes.nativeEntries=()=>{historyReads++;throw Error('History entries during pure inspection');};
 t.after(()=>{fs.readFile=read;fsSync.readFileSync=readSync;f.c.changes.nativeEntries=nativeEntries;});
 const before=snapshot(),view=f.c.inspectChange(seed.workId),result=f.c.inspectChangeResult(seed.workId),activity=f.c.inspectChangeActivity(seed.workId);
 assert.deepEqual(view.planningFailure.providerFailure,seed.providerFailure);
 assert.deepEqual(result.planningFailure,view.planningFailure);assert.deepEqual(activity.recordedPlanningFailure,view.planningFailure);
 assert.match(view.nextAction,/provider reported a usage-limit rejection/);assert.match(view.nextAction,/Wait and check the account limits/);
 assert.match(view.blocked.join(' '),/Original account limit rejection/);assert.equal(view.reviewReady,false);assert.equal(historyReads,0);assert.deepEqual(snapshot(),before);
});

for(const [label,change,cleanupUnconfirmed]of[
 ['foreign owner session',f=>f.c.store.run("UPDATE role_outputs SET data=json_set(data,'$.providerFailure.ownerSessionId','other') WHERE id=?",f.output)],
 ['malformed facet',f=>f.c.store.run("UPDATE role_outputs SET data=json_set(data,'$.providerFailure.resetsAt','yesterday') WHERE id=?",f.output)],
 ['unexpected facet field',f=>f.c.store.run("UPDATE role_outputs SET data=json_set(data,'$.providerFailure.authorized',1) WHERE id=?",f.output)],
 ['missing checkpoint',f=>f.c.store.run("UPDATE runs SET data=json_remove(data,'$.nativeCheckpoint') WHERE id=?",f.run)],
 ['unsettled run',f=>f.c.store.run("UPDATE runs SET phase='UNKNOWN' WHERE id=?",f.run),true],
 ['unknown native cleanup',f=>f.c.store.run("UPDATE role_launches SET data=json_set(data,'$.cleanup','quarantined') WHERE id=?",f.launch)],
 ['unknown run cleanup',f=>f.c.store.run("UPDATE runs SET data=json_set(data,'$.cleanup','quarantined') WHERE id=?",f.run)],
 ['non-error terminal',f=>f.c.store.run("UPDATE role_outputs SET data=json_set(data,'$.terminal','aborted') WHERE id=?",f.output)],
])test('quota display remains generic for '+label,async t=>{
 const world=await registryWorld(t,'quota-guidance-invalid-'),f={...world,...seedPlanningQuota(world.c,world.works[0].workId)};change(f);
 const before=ledger(f.c),view=f.c.inspectChange(f.workId);
 if (cleanupUnconfirmed) {
  assert.equal(view.planningFailure,undefined);
  assert.match(view.blocked[0], /execution cleanup is unconfirmed/);
  assert.ok(view.nextAction.includes('/work ' + f.workId));
 } else {
  assert.ok(view.planningFailure);
  assert.equal(view.planningFailure.providerFailure,undefined);
 }
 assert.doesNotMatch(view.nextAction,/provider reported a usage-limit rejection/);assert.deepEqual(ledger(f.c),before);
});


test('actual controller collection persists one output facet and keeps intermediate accounting separate',async t=>{
 const f=await registryWorld(t,'quota-collect-'),seed=seedPlanningQuota(f.c,f.works[0].workId);
 const execution={role:'planner',rawFinal:null,rawFinalTruncated:false,protocol:null,issues:['PROVIDER:Original account limit rejection'],exposures:[],terminal:'error',historyRef:null,providerRequests:1,events:[],providerFailure:seed.providerFailure};
 const id=f.c.changes.collect(seed.workId,seed.launch,execution,false);
 assert.deepEqual(JSON.parse(f.c.store.one('SELECT data FROM role_outputs WHERE id=?',id).data).providerFailure,seed.providerFailure);
 assert.equal(JSON.parse(f.c.store.one('SELECT data FROM obligations WHERE id=?','diagnostic-'+seed.launch).data).providerFailure,undefined);
 const intermediate=f.c.changes.collect(seed.workId,seed.launch,execution,false,true);
 assert.equal(JSON.parse(f.c.store.one('SELECT data FROM role_outputs WHERE id=?',intermediate).data).providerFailure,undefined);
 const complete=f.c.changes.collect(seed.workId,seed.launch,{...execution,terminal:'complete'},false);
 assert.equal(JSON.parse(f.c.store.one('SELECT data FROM role_outputs WHERE id=?',complete).data).providerFailure,undefined);
});


for(const [role,stage]of normalQuotaStages)test('normal '+stage+' quota reaches current and recorded inspection without history or mutation',async t=>{
 const f=await registryWorld(t,'normal-quota-'),seed=seedNormalQuota(f.c,f.works[0].workId,role,undefined,stage),s=f.c.store;
 const tables=s.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map(r=>r.name),snapshot=()=>Object.fromEntries(tables.map(name=>[name,s.all('SELECT * FROM "'+name+'"')]));
 let historyReads=0;f.c.changes.nativeEntries=()=>{historyReads++;throw Error('No history reads for quota inspection');};
 const before=snapshot(),view=f.c.inspectChange(seed.workId),result=f.c.inspectChangeResult(seed.workId),activity=f.c.inspectChangeActivity(seed.workId);
 assert.deepEqual(view.providerFailure,{role,launchId:seed.launch,usageLimit:seed.providerFailure});
 assert.deepEqual(result.providerFailure,view.providerFailure);assert.deepEqual(activity.recordedProviderFailure,view.providerFailure);
 assert.equal(view.planningFailure,undefined);assert.equal(result.planningFailure,undefined);assert.equal(activity.recordedPlanningFailure,undefined);
 assert.match(view.nextAction,/Wait and check/);assert.match(view.blocked.join(' '),/Original account limit rejection/);assert.equal(view.reviewReady,false);
 assert.equal(historyReads,0);assert.deepEqual(snapshot(),before);
 const original={launch:s.one('SELECT * FROM role_launches WHERE id=?',seed.launch),state:s.one('SELECT * FROM change_state WHERE work=?',seed.workId),output:s.one('SELECT * FROM role_outputs WHERE id=?',seed.output)};
 for(const [kind,mutate]of[
  ['role',()=>s.run("UPDATE role_launches SET role='planner' WHERE id=?",seed.launch)],
  ['stage',()=>s.run("UPDATE role_launches SET data=json_set(data,'$.stage','source-fit') WHERE id=?",seed.launch)],
  ['resume',()=>s.run("UPDATE change_state SET data=json_set(data,'$.resumeStage','plan') WHERE work=?",seed.workId)],
  ['no facet',()=>s.run("UPDATE role_outputs SET data=json_remove(data,'$.providerFailure') WHERE id=?",seed.output)],
 ]){
  mutate();const held=f.c.inspectChange(seed.workId);assert.equal(held.providerFailure,undefined,kind);assert.equal(held.planningFailure,undefined,kind);assert.equal(f.c.inspectChangeActivity(seed.workId).recordedProviderFailure,undefined,kind);
  s.run('UPDATE role_launches SET role=?,data=? WHERE id=?',original.launch.role,original.launch.data,seed.launch);
  s.run('UPDATE change_state SET data=? WHERE work=?',original.state.data,seed.workId);s.run('UPDATE role_outputs SET data=? WHERE id=?',original.output.data,seed.output);
 }
 assert.deepEqual(snapshot(),before);
});

test('normal quota attribution keeps latest producer and stronger current holds',async t=>{
 const f=await registryWorld(t,'normal-quota-holds-'),seed=seedNormalQuota(f.c,f.works[0].workId,'reviewer'),s=f.c.store;
 const originalWork=s.one('SELECT * FROM works WHERE id=?',seed.workId),originalState=s.one('SELECT * FROM change_state WHERE work=?',seed.workId),originalDiagnostic=s.one('SELECT * FROM obligations WHERE id=?','diagnostic-'+seed.launch);
 s.run("UPDATE works SET state='UNKNOWN' WHERE id=?",seed.workId);assert.equal(f.c.inspectChange(seed.workId).providerFailure,undefined);assert.match(f.c.inspectChange(seed.workId).nextAction,/execution ownership/);assert.equal(f.c.inspectChangeActivity(seed.workId).recordedProviderFailure,undefined);
 s.run('UPDATE works SET state=? WHERE id=?',originalWork.state,seed.workId);
 const criteria=f.c.changes.workflowCriteriaHold;f.c.changes.workflowCriteriaHold=()=> ({kind:'changed',reason:'Controlled current criteria mismatch'});
 assert.equal(f.c.inspectChange(seed.workId).providerFailure,undefined);assert.match(f.c.inspectChange(seed.workId).nextAction,/refresh-criteria/);f.c.changes.workflowCriteriaHold=criteria;
 s.run("UPDATE change_state SET data=json_set(data,'$.blocked',json(?)) WHERE work=?",JSON.stringify(['ModelContextBudgetError: MODEL_CONTEXT_LIMIT: Original required input overflow','ControllerError: PROVIDER:Original account limit rejection']),seed.workId);
 assert.equal(f.c.inspectChange(seed.workId).providerFailure,undefined);s.run('UPDATE change_state SET data=? WHERE work=?',originalState.data,seed.workId);
 s.run("UPDATE obligations SET data=json_set(data,'$.state','resolved') WHERE id=?",originalDiagnostic.id);assert.equal(f.c.inspectChange(seed.workId).providerFailure,undefined);s.run('UPDATE obligations SET data=? WHERE id=?',originalDiagnostic.data,originalDiagnostic.id);
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','later-unrelated',seed.workId,seed.run,'adjudicator',originalWork.epoch,'COMPLETE','none',JSON.stringify({stage:'source-fit'}));
 assert.equal(f.c.inspectChange(seed.workId).providerFailure,undefined);assert.equal(f.c.inspectChangeActivity(seed.workId).recordedProviderFailure,undefined);
});
