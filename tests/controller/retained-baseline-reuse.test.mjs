/** Real captured BASE plus explicitly controlled retained host-plan/check records.
 * These are original-tuple admission and cold-reader tests, not engine execution
 * or independent semantic judgment. Whole installed qualification is separate. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { scripted } from './effect-fixture.mjs';

const scopeRoot = await temporaryDirectory('retained-base-scope');
let keepScope = false;
const shim = path.join(scopeRoot, 'scope.mjs');
await fs.writeFile(shim, 'export async function createScope(options){return globalThis.__retainedBaselineScope(options)}');
registerHooks({
    resolve(specifier, context, next) {
        if (context.parentURL?.endsWith('/controller/change-core.js') && specifier.endsWith('/execution/container-scope.js')) return { url: pathToFileURL(shim).href, shortCircuit: true };
        return next(specifier, context);
    }
});
globalThis.__retainedBaselineScope = async options => ({
    workspaceRoot: options.workRoot,
    containerId: 'controlled-readonly',
    validatePath: p => path.resolve(options.workRoot, p),
    readFile: p => fs.readFile(path.resolve(options.workRoot, p), 'utf8'),
    access: async () => {},
    exec: () => assert.fail('No physical engine execution in retained BASE admission controls'),
    writeFile: async (p, content) => {
        assert.equal(options.readOnlyWork, false, 'Readonly role cannot edit');
        await fs.writeFile(path.resolve(options.workRoot, p), content);
    },
    mkdir: async p => {
        assert.equal(options.readOnlyWork, false);
        await fs.mkdir(path.resolve(options.workRoot, p), { recursive: true });
    },
    close: async () => ({ state: 'removed' })
});
const { openController } = await import('../../dist/controller/index.js');
import { hash, freeze } from '../../dist/controller/change-files.js';
import { caseDescriptor, compareCases, bindCheckExpectations } from '../../dist/controller/check-cases.js';
import { parseCheckOutput, parseRoleOutput } from '../../dist/workflow/protocol.js';
import { planningVerificationProfile } from '../../dist/workflow/role-input.js';
import { assertExactRetainedBaseline } from '../../dist/controller/verification-strategies.js';
import { mixedPlan } from '../workflow/mixed-verification-fixture.mjs';
import { fixtureRoleText } from '../workflow/current-verification-fixture.mjs';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

after(async () => {
    delete globalThis.__retainedBaselineScope;
    if (!keepScope) await fs.rm(scopeRoot, { recursive: true, force: true });
});
const freshProfile = {
    version: 12,
    supported: true,
    allowedKinds: ['consumer-cases', 'base-execution-duty', 'manifest-scope-duty', 'all-of'],
    baseline: { newObservation: true, crossPlanReuse: false, priorDuty: false }
};

async function world(t, { composite = false, managed = false, candidate = false, delegation = false } = {}) {
    const root = managed ? path.join(scopeRoot, 'world') : await temporaryDirectory('retained-base-reuse'),
        source = path.join(root, 'source');
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=value=>value;\n');
    await fs.writeFile(path.join(source, 'owner.txt'), 'Retain the exact original before-editor duty.\n');
    await fs.writeFile(path.join(source, 'checker.cjs'), '// Existing declared current candidate entry.\n');
    await fs.writeFile(path.join(source, 'baseline-checker.cjs'), '// Existing declared immutable BASE entry.\n');
    const home = path.join(root, 'home');
    let c = await openController({
        installationHome: home,
        ...(delegation ? { interactionDelegation: { projectIds: ['P'], maxAssignments: 1 } } : {}),
        ...(managed ? {
            runtimeProfile: { dockerBinary: process.execPath, dockerContext: 'controlled-readonly', image: 'sha256:' + 'a'.repeat(64) }
        } : {})
    }),
        passed = false;
    const priorTmp = process.env.TMPDIR;
    if (managed) process.env.TMPDIR = path.join(home, 'artifacts');
    t.after(async () => {
        try { await c.close(); } finally {
            if (managed) { if (priorTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = priorTmp; }
            if (!passed) {
                if (managed) keepScope = true;
                t.diagnostic('Retained BASE mapping world ' + root);
            } else if (!managed) await fs.rm(root, { recursive: true, force: true });
        }
    });
    if (!c.listProjects().some(project => project.id === 'P')) await c.registerProject({ id: 'P', sourceRoot: source });
    let work, conversation;
    const begin = {
        projectId: 'P',
        request: 'Observe BASE before any editor, then verify the current candidate separately',
        executionLimit: 20,
        resolutionLimit: 12
    };
    if (managed) {
        conversation = c.createConversation({ projectId: 'P' }).conversationId;
        const drive = c.changes.drive;
        c.changes.drive = async options => c.inspectChange(options.workId);
        try {
            work = await c.startConversationChange({
                ...begin,
                conversationId: conversation,
                expectedGeneration: c.inspectConversation(conversation).generation,
                expectedModelRevision: c.getConversationModelChoice(conversation).revision,
                model: scripted(() => assert.fail('No setup provider dispatch'))
            });
        } finally { c.changes.drive = drive; }
    } else work = await c.beginChange(begin);
    const s = c.store, id = work.workId, owner = s.one('SELECT * FROM works WHERE id=?', id);
    const plan = mixedPlan();
    for (const requirement of plan.requirements) requirement.source = owner.source;
    plan.factualSources = [owner.source];
    plan.verification.checks.find(check => check.id === 'base-check').cases[0].input.literalUtf8 = JSON.stringify({ value: 1, shipping: 'ORIGINAL immutable metadata' });
    if (composite) {
        const requirement = { id: 'compound', text: 'Retain the complete behavior, original BASE and scope conjunction', source: owner.source };
        const parts = plan.verification.strategies.map(({ requirementId, ...part }) => part);
        plan.requirements = [requirement];
        plan.verification.strategies = [{ requirementId: 'compound', kind: 'all-of', parts }];
        for (const check of plan.verification.checks) {
            check.guaranteeIds = ['compound'];
            for (const item of check.cases) item.guaranteeIds = ['compound'];
        }
    }
    const put = (kind, data, digest) => {
        const key = randomUUID();
        s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', key, id, kind, null, null, digest, JSON.stringify(data));
        return key;
    };
    function adopt(value, profile) {
        const row = c.changeCore.row(id),
            judge = randomUUID(),
            run = randomUUID(),
            metadata = {
                stage: 'planning-adjudication',
                cleanup: 'removed',
                planningVerificationProfile: structuredClone(profile),
                inputVersions: { base: row.base, contracts: row.data.contractsVersion }
            };
        const originalProtocol = {
            version: 1,
            summary: 'Controlled retained independent planning premise',
            findings: [],
            assessedScope: [],
            decisions: [],
            planAccepted: true,
            acceptedPlan: structuredClone(value)
        };
        const raw = fixtureRoleText(originalProtocol, metadata),
            decoded = parseRoleOutput(raw, 'adjudicator', [], { strategyGrammarVersion: profile.version });
        assert.deepEqual(decoded.issues, []);
        const protocol = decoded.value;
        assert.ok(protocol?.acceptedPlan);
        value = protocol.acceptedPlan;
        s.run(
            'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
            run,
            id,
            owner.epoch,
            owner.generation,
            'SETTLED',
            source,
            'consumed',
            JSON.stringify({ kind: 'governed-role', role: 'adjudicator', launchId: judge, cleanup: 'removed' })
        );
        s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', judge, id, run, 'adjudicator', owner.epoch, 'COMPLETE', 'consumed', JSON.stringify(metadata));
        const output = randomUUID();
        s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)', output, judge, raw, 'usable', JSON.stringify({ protocol }));
        const marker = { version: 1, kind: 'finite-mixed', strategyDigest: hash(value.verification.strategies), decisionLaunch: judge };
        const p = put('plan', { plan: structuredClone(value), verificationProfile: marker, decisionLaunch: judge }, hash(value));
        const v = put('verification', { verification: structuredClone(value.verification), verificationProfile: marker }, hash(value.verification));
        const q = put('requirements', { requirements: structuredClone(value.requirements), intent: value.intent, source: owner.source, decisionLaunch: judge }, hash({ requirements: value.requirements, intent: value.intent }));
        s.run(
            'UPDATE change_state SET plan=?,verification=?,phase=?,data=? WHERE work=?',
            p,
            v,
            'PLAN_READY',
            JSON.stringify({
                ...row.data,
                requirementVersion: q,
                verificationProfileMode: { version: 1, kind: 'finite-mixed', baselinePlanId: row.data.verificationProfileMode?.baselinePlanId ?? p },
                selection: {},
                authorLaunches: []
            }),
            id
        );
        return { plan: p, verification: v, requirements: q, judge, run, output, metadata };
    }
    const original = adopt(plan, freshProfile),
        change = c.changeCore.row(id),
        base = c.changeCore.version(work.baseVersion),
        check = plan.verification.checks.find(check => check.id === 'base-check'),
        run = randomUUID(),
        receipt = randomUUID();
    const boundVersions = {
        base: base.id,
        candidate: base.id,
        ...{ plan: original.plan, verification: original.verification, requirements: original.requirements },
        contracts: change.data.contractsVersion
    };
    const premises = c.changeCore.verificationPremises(id, false),
        target = { kind: 'base', versionId: base.id, digest: base.hash, candidateAtDispatch: null };
    const runtime = {
        dockerBinary: '/controlled-no-engine',
        dockerContext: 'CONTROLLED',
        image: 'sha256:' + 'a'.repeat(64),
        uid: process.getuid(),
        gid: process.getgid()
    },
        dispatchAuthority = { workId: id, sourceId: owner.source, runId: run, epoch: owner.epoch, generation: owner.generation };
    const descriptor = caseDescriptor(check, base, boundVersions, run),
        stdout = JSON.stringify({
            version: 1,
            assertions: check.assertions.map(id => ({ id, passed: true })),
            cases: descriptor.cases.map(item => ({ id: item.id, inputDigest: item.inputDigest, observed: item.declaration.expected }))
        }),
        parsed = parseCheckOutput(stdout);
    const data = {
        dispatchAuthority, purpose: 'baseline', target, verificationPremises: premises, boundVersions, cleanup: 'removed', actual: { exitCode: 0, stdout, stderr: '', termination: null }, parsed,
        caseDescriptor: descriptor, caseResults: compareCases(check, descriptor, parsed.value), expectations: bindCheckExpectations(base.data.manifest, check), argv: ['/bin/bash', '-lc', check.command], cwd: '/work', check: structuredClone(check), inputHash: hash({ candidate: base.hash, verification: original.verification, check, runtime })
    };
    s.run(
        'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
        run,
        id,
        owner.epoch,
        owner.generation,
        'SETTLED',
        base.artifact,
        'consumed',
        JSON.stringify({
            kind: 'governed-check',
            cleanup: 'removed',
            runtimeProfile: runtime,
            dispatchAuthority,
            purpose: 'baseline',
            checkBinding: hash(check),
            checkTarget: target,
            verificationPremises: premises,
            boundVersions
        })
    );
    s.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)', receipt, id, run, base.id, original.verification, check.id, 'baseline-observed', JSON.stringify(data));
    const editor = randomUUID(), editorRun = randomUUID();
    s.run(
        'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
        editorRun,
        id,
        owner.epoch,
        owner.generation,
        'SETTLED',
        source,
        'consumed',
        JSON.stringify({ kind: 'governed-role', role: 'implementer', launchId: editor, cleanup: 'removed' })
    );
    s.run(
        'INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',
        editor,
        id,
        editorRun,
        'implementer',
        owner.epoch,
        'UNUSABLE',
        'none',
        JSON.stringify({
            stage: 'implementation',
            cleanup: 'removed',
            acceptedPlan: plan,
            inputVersions: {
                base: base.id,
                plan: original.plan,
                verification: original.verification,
                requirements: original.requirements,
                contracts: change.data.contractsVersion
            }
        })
    );
    s.run(
        'INSERT INTO role_outputs VALUES(?,?,?,?,?)',
        randomUUID(),
        editor,
        null,
        'unusable',
        JSON.stringify({
            issues: ['Controlled read-only collector stop before candidate'],
            protocol: null,
            terminal: 'error',
            rawFinalTruncated: false
        })
    );
    const oldMode = c.changeCore.row(id).data;
    s.run(
        'UPDATE change_state SET phase=?,data=? WHERE work=?',
        'BLOCKED',
        JSON.stringify({ ...oldMode, blocked: ['Controlled read-only collector stop before candidate'], resumeStage: 'implement' }),
        id
    );
    let priorCandidate;
    if (candidate) {
        const staging = path.join(root, 'controlled-candidate-' + randomUUID()), target = path.join(home, 'inputs', randomUUID());
        await fs.cp(base.artifact, staging, { recursive: true });
        await fs.writeFile(path.join(staging, 'consumer.cjs'), 'module.exports=2;\n');
        const captured = await freeze(staging, target, JSON.parse(s.one('SELECT profile FROM projects WHERE id=?', 'P').profile));
        await fs.rm(staging, { recursive: true, force: true });
        priorCandidate = c.changeCore.newVersion(id, 'candidate', target, { manifest: captured.manifest, producer: editor, controlledFixture: true }, captured.digest, base.id);
        s.run('UPDATE change_state SET candidate=? WHERE work=?', priorCandidate, id);
    }
    const ledger = () => Object.fromEntries(['runs', 'role_launches', 'role_outputs', 'check_runs', 'budgets'].map(table => [
        table,
        table === 'role_outputs' ? s.all('SELECT o.* FROM role_outputs o JOIN role_launches l ON l.id=o.launch WHERE l.work=? ORDER BY o.rowid', id) : s.all('SELECT * FROM ' + table + ' WHERE ' + (table === 'budgets' ? 'lineage' : 'work') + '=? ORDER BY rowid', id)
    ]));
    return {
        get c() { return c; }, s, id, work, conversation, priorCandidate, source, plan, check, base, original, receipt, baselineRun: run, editor, editorRun, data, adopt, put, ledger,
        async reopen() {
            await c.close();
            c = await openController({ installationHome: home }, { managementOnly: true });
            return c;
        }, pass() { passed = true; }
    };
}

test('each retained BASE validation reads one complete manifest and detects later drift', async t => {
    const f = await world(t);
    const core = f.c.changeCore;
    const read = core.versionRecord;
    let reads = 0;
    core.versionRecord = function(id) {
        if (id === f.base.id) reads++;
        return read.call(this, id);
    };
    const original = f.s.one('SELECT data FROM change_versions WHERE id=?', f.base.id).data;
    const write = value => f.s.run('UPDATE change_versions SET data=? WHERE id=?', value, f.base.id);
    const before = f.ledger();
    try {
        const current = core.retainedBaselineSource(f.id);
        assert.equal(current.receipts[0].id, f.receipt);
        assert.equal(reads, 1, 'Load the immutable manifest once for the original plan and its witnesses');
        const damaged = JSON.parse(original);
        damaged.manifest.files[0].sha256 = '0'.repeat(64);
        write(JSON.stringify(damaged));
        assert.equal(core.retainedBaselineSource(f.id), undefined, 'The next validation must read the damaged record');
        write(original);
        assert.equal(core.retainedBaselineSource(f.id).receipts[0].id, f.receipt);
        assert.equal(reads, 3);
        assert.deepEqual(f.ledger(), before);
        f.pass();
    } finally {
        core.versionRecord = read;
        write(original);
    }
});

function revised(plan) {
    const next = structuredClone(plan);
    next.verification.checks.find(check => check.id === 'behavior-check').cases[0].input.literalUtf8 = JSON.stringify({ value: 1, shipping: 'NEW candidate metadata' });
    next.verification.requiredPaths.push('new-candidate.ts');
    next.verification.reviewRoles[0].requiredPaths.push('new-candidate.ts');
    const scope = next.verification.strategies.find(row => row.kind === 'manifest-scope-duty') ?? next.verification.strategies[0].parts.find(row => row.kind === 'manifest-scope-duty');
    scope.allowedChangePaths.push('new-candidate.ts');
    return next;
}

for (const composite of [false, true]) test('exact ' + (composite ? 'composite' : 'atomic') + ' BASE witness survives candidate-only replanning and cold original-tuple reads', async t => {
    const f = await world(t, { composite }),
        core = f.c.changeCore,
        before = f.ledger(),
        originalRows = f.s.all('SELECT * FROM change_versions WHERE work=? ORDER BY rowid', f.id),
        originalProfile = f.s.one('SELECT data FROM role_launches WHERE id=?', f.original.judge);
    const capability = core.verificationSupport(f.id).capability;
    assert.equal(capability.version, 13);
    assert.deepEqual(capability.baseline, { newObservation: false, crossPlanReuse: true, priorDuty: true });
    const next = revised(f.plan);
    assert.doesNotThrow(() => core.planningValid(next, f.id, capability));
    assert.deepEqual(f.ledger(), before, 'Capability/planning does not create a replacement BASE execution or reset costs');
    const current = f.adopt(next, capability),
        witness = core.baselineReceipt(f.id, next.verification.checks.find(check => check.id === 'base-check'));
    assert.equal(witness.id, f.receipt);
    assert.equal(witness.verification, f.original.verification);
    assert.notEqual(current.verification, f.original.verification);
    assert.doesNotThrow(() => core.assertEditingVerification(f.id));
    let reruns = 0;
    core.executeCheck = async () => {
        reruns++;
        assert.fail('No retrospective BASE rerun');
    };
    await core.beforeAuthorVerification({ workId: f.id });
    assert.equal(reruns, 0);
    const view = f.c.inspectChangeResult(f.id), observed = view.checks.entries.find(row => row.checkId === 'base-check');
    assert.equal(observed.observed, true);
    assert.equal(observed.receiptId, f.receipt);
    assert.equal(view.reviewReady, false, 'Current candidate/check/review remain required');
    for (const row of originalRows) assert.deepEqual(f.s.one('SELECT * FROM change_versions WHERE id=?', row.id), row);
    assert.deepEqual(f.s.one('SELECT data FROM role_launches WHERE id=?', f.original.judge), originalProfile);
    const allChecks = f.s.all('SELECT * FROM check_runs WHERE work=?', f.id);
    assert.equal(allChecks.length, 1);
    assert.equal(allChecks[0].id, f.receipt);
    assert.deepEqual(JSON.parse(allChecks[0].data), f.data);
    const cold = await f.reopen();
    cold.inspectChange(f.id);
    assert.equal(cold.changeCore.baselineReceipt(f.id, next.verification.checks.find(check => check.id === 'base-check')).id, f.receipt);
    assert.equal(cold.changeCore.verificationSupport(f.id).capability.version, 13);
    assert.equal(cold.inspectChange(f.id).candidateVersion, null);
    f.pass();
});

test('exact BASE declarations retain case/input/command/requirement/reviewer duties while candidate siblings may grow', async t => {
    const f = await world(t), capability = f.c.changeCore.verificationSupport(f.id).capability;
    for (const mutate of [p => p.requirements.find(r => r.id === 'baseline').source = 'changed-owner', p => p.requirements.find(r => r.id === 'baseline').text += ' changed',
    p => p.verification.checks.find(c => c.id === 'base-check').command += ' --changed', p => p.verification.checks.find(c => c.id === 'base-check').timeoutMs++,
    p => p.verification.checks.find(c => c.id === 'base-check').cases[0].input.literalUtf8 = 'NEW shipping metadata', p => p.verification.checks.find(c => c.id === 'base-check').cases[0].expected.value = '999',
    p => p.verification.checks.find(c => c.id === 'base-check').expectationPaths.push('owner.txt'), p => p.verification.strategies.find(s => s.kind === 'base-execution-duty').reviewKey = 'new-reviewer',
    p => p.verification.reviewRoles[0].requiredPaths.splice(p.verification.reviewRoles[0].requiredPaths.indexOf('owner.txt'), 1)]) {
        const next = revised(f.plan);
        mutate(next);
        assert.throws(() => f.c.changeCore.planningValid(next, f.id, capability), /BASE|baseline/);
    }
    const complete = structuredClone(f.plan);
    complete.verification.strategies = complete.verification.strategies.filter(s => s.kind !== 'base-execution-duty');
    assert.throws(() => assertExactRetainedBaseline(f.plan, complete, new Set(['consumer.cjs', 'owner.txt'])), /BASE/);
    f.pass();
});
for (const fault of [
    'missing', 'failed', 'raw-output', 'oracle-binding', 'after-editor', 'BASE-id',
    'BASE-digest', 'source', 'contracts', 'context-family', 'old-judgment', 'locator-cycle',
    'marker-unknown'
]) test('v13 does not authorize ' + fault + ' retained BASE evidence', async t => {
    const f = await world(t), core = f.c.changeCore, row = core.row(f.id);
    if (fault === 'missing') f.s.run('DELETE FROM check_runs WHERE id=?', f.receipt);
    if (fault === 'failed') f.s.run("UPDATE check_runs SET status='fail' WHERE id=?", f.receipt);
    if (fault === 'raw-output' || fault === 'oracle-binding') {
        const data = structuredClone(f.data);
        if (fault === 'raw-output') data.actual.stdout = 'not the received check JSON'; else data.expectations = { forged: true };
        f.s.run('UPDATE check_runs SET data=? WHERE id=?', JSON.stringify(data), f.receipt);
    }
    if (fault === 'after-editor') {
        const early = f.s.one('SELECT id FROM runs WHERE work=? ORDER BY rowid LIMIT 1', f.id).id;
        f.s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', randomUUID(), f.id, early, 'repairer', 1, 'UNUSABLE', 'none', '{}');
    }
    if (fault === 'BASE-id') {
        const original = core.version(f.work.baseVersion), other = f.put('base', original.data, original.hash);
        f.s.run('UPDATE change_state SET base=? WHERE work=?', other, f.id);
    }
    if (fault === 'BASE-digest') f.s.run('UPDATE change_versions SET hash=? WHERE id=?', '0'.repeat(64), f.work.baseVersion);
    if (fault === 'source') {
        const source = randomUUID();
        f.s.run('INSERT INTO sources VALUES(?,?,?,?)', source, null, JSON.stringify({ kind: 'controlled-owner-source' }), 'Changed original owner source');
        f.s.run('UPDATE works SET source=? WHERE id=?', source, f.id);
    }
    if (fault === 'contracts') {
        const old = core.version(row.data.contractsVersion), next = f.put('contracts', old.data, old.hash);
        f.s.run('UPDATE change_state SET data=? WHERE work=?', JSON.stringify({ ...row.data, contractsVersion: next }), f.id);
    }
    if (fault === 'context-family') {
        const owner = f.s.one('SELECT data FROM works WHERE id=?', f.id);
        f.s.run('UPDATE works SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(owner.data), contextOrigin: { controlled: true } }), f.id);
    }
    if (fault === 'marker-unknown') {
        for (const id of [f.original.plan, f.original.verification]) {
            const row = f.s.one('SELECT data FROM change_versions WHERE id=?', id), data = JSON.parse(row.data);
            data.verificationProfile.unknownAuthority = true;
            f.s.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify(data), id);
        }
        assert.throws(() => core.strategies(f.id), /Typed verification profile/);
    }
    if (fault === 'old-judgment') f.s.run('UPDATE role_outputs SET raw=? WHERE id=?', '{}', f.original.output);
    if (fault === 'locator-cycle') {
        const next = f.adopt(revised(f.plan), {
            version: 13,
            supported: true,
            allowedKinds: freshProfile.allowedKinds,
            baseline: { newObservation: false, crossPlanReuse: true, priorDuty: true }
        }),
            now = core.row(f.id);
        f.s.run(
            'UPDATE change_state SET data=? WHERE work=?',
            JSON.stringify({ ...now.data, verificationProfileMode: { version: 1, kind: 'finite-mixed', baselinePlanId: next.plan } }),
            f.id
        );
    }
    const before = f.ledger();
    assert.equal(core.verificationSupport(f.id).capability.baseline.crossPlanReuse, false);
    assert.deepEqual(f.ledger(), before);
    assert.equal(f.s.all('SELECT * FROM check_runs WHERE work=?', f.id).length, fault === 'missing' ? 0 : 1);
    f.pass();
});

test('captured planning grammars1–12 cannot acquire v13 historical reuse semantics', () => {
    for (let version = 1; version <= 12; version++)assert.throws(() => planningVerificationProfile('planner', {
        stage: 'planning',
        planningVerificationProfile: { ...freshProfile, version, baseline: { newObservation: false, crossPlanReuse: true, priorDuty: true } }
    }), /capability/);
    const allowed = planningVerificationProfile('planner', {
        stage: 'planning',
        planningVerificationProfile: { ...freshProfile, version: 13, baseline: { newObservation: false, crossPlanReuse: true, priorDuty: true } }
    });
    assert.equal(allowed.version, 13);
});

for (const candidate of [false, true]) test('public owner source-fit scope change retains exact BASE mapping after clearing the current plan' + (candidate ? ' with retained C1' : ''), async t => {
    const f = await world(t, { managed: true, candidate }), before = f.ledger(), oldPlan = f.original.plan;
    await f.c.queueConversationInput({
        conversationId: f.conversation,
        expectedGeneration: f.c.inspectConversation(f.conversation).generation,
        text: 'Keep original BASE observation exactly; include an additional candidate review path in this same work.',
        mode: 'idle'
    });
    let fitted = 0, planned = 0, adjudicated = 0;
    const model = scripted(() => assert.fail('No ordinary producer in actual source-fit/planning control'), ({ role, body, result }) => {
        if (body.context.stage === 'source-fit') {
            fitted++;
            for (const decision of result.inputDecisions) {
                decision.impact = 'scope-change';
                decision.requirementIds = ['scope'];
            }
        }
        if (role === 'planner') {
            planned++;
            assert.equal(f.c.inspectChange(f.id).planVersion, null, 'Actual source-fit clears current selection before the planner');
            assert.equal(body.context.planningVerificationProfile.version, 13);
            assert.equal(body.context.planningVerificationProfile.baseline.crossPlanReuse, true);
            assert.deepEqual(body.context.retainedBaselineDuties.exactOriginalPlan, f.c.changeCore.version(oldPlan).data.plan);
            result.plan = revised(f.plan);
        }
        if (body.context.stage === 'planning-adjudication') adjudicated++;
    });
    const core = f.c.changeCore, originalPlan = core.plan;
    let proofNegatives = 0;
    core.plan = async function(...args) {
        assert.equal(core.row(f.id).plan, null);
        assert.equal(core.verificationSupport(f.id).capability.version, 13);
        const input = f.c.interactionCore.impacts(f.id, true).at(-1),
            source = f.s.one('SELECT origin FROM sources WHERE id=?', input.source),
            direction = f.s.one('SELECT data FROM conversation_directions WHERE conversation=? AND revision=?', input.conversation, input.revision);
        const fit = f.s.one("SELECT * FROM role_launches WHERE work=? AND json_extract(data,'$.stage')='source-fit' ORDER BY rowid DESC LIMIT 1", f.id),
            run = f.s.one('SELECT * FROM runs WHERE id=?', fit.run),
            output = f.s.one("SELECT * FROM role_outputs WHERE launch=? AND status='usable'", fit.id);
        const mutations = [
            ...(candidate ? [
                () => {
                    const prior = core.version(f.priorCandidate), other = f.put('candidate', prior.data, prior.hash);
                    f.s.run('UPDATE change_versions SET artifact=? WHERE id=?', prior.artifact, other);
                    f.s.run('UPDATE change_state SET candidate=? WHERE work=?', other, f.id);
                },
                () => f.s.run('UPDATE change_state SET candidate=NULL WHERE work=?', f.id),
                () => f.s.run('UPDATE change_state SET candidate=? WHERE work=?', randomUUID(), f.id),
                () => f.s.run('UPDATE change_versions SET artifact=NULL WHERE id=?', f.priorCandidate),
                () => f.s.run('UPDATE change_versions SET work=? WHERE id=?', f.s.one('SELECT id FROM works WHERE id<>? LIMIT 1', f.id).id, f.priorCandidate),
                () => f.s.run('UPDATE change_versions SET hash=? WHERE id=?', '0'.repeat(64), f.priorCandidate),
                () => {
                    const prior = core.version(f.priorCandidate);
                    f.s.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify({ ...prior.data, manifest: { ...prior.data.manifest, entries: 0 } }), f.priorCandidate);
                },
                () => f.s.run("UPDATE change_versions SET kind='base' WHERE id=?", f.priorCandidate),
                () => {
                    const data = JSON.parse(fit.data);
                    data.inputVersions.candidate = null;
                    f.s.run('UPDATE role_launches SET data=? WHERE id=?', JSON.stringify(data), fit.id);
                },
                () => {
                    const data = JSON.parse(fit.data);
                    data.inputVersions.candidate = randomUUID();
                    f.s.run('UPDATE role_launches SET data=? WHERE id=?', JSON.stringify(data), fit.id);
                },
            ] : []),
            () => {
                const data = JSON.parse(direction.data);
                delete data.decision;
                f.s.run('UPDATE conversation_directions SET data=? WHERE conversation=? AND revision=?', JSON.stringify(data), input.conversation, input.revision);
            },
            () => f.s.run('UPDATE sources SET origin=? WHERE id=?', JSON.stringify({ ...JSON.parse(source.origin), kind: 'agent-conversation-input' }), input.source),
            () => f.s.run('UPDATE runs SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(run.data), sourceInputHash: '0'.repeat(64) }), run.id),
            () => f.s.run('UPDATE role_outputs SET raw=? WHERE id=?', '{}', output.id),
            () => f.s.run('UPDATE role_outputs SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(output.data), nativeEntryId: randomUUID() }), output.id),
            () => {
                const prior = f.s.one('SELECT * FROM change_versions WHERE id=?', oldPlan);
                f.s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', randomUUID(), f.id, prior.kind, prior.predecessor, prior.artifact, prior.hash, prior.data);
            },
        ];
        for (const mutate of mutations) {
            const rollback = new Error('rollback isolated malformed proof');
            try {
                f.s.tx(() => {
                    mutate();
                    assert.equal(core.verificationSupport(f.id).capability.baseline.crossPlanReuse, false, 'Missing/changed/raw/native/latest-plan evidence cannot authorize v13');
                    proofNegatives++;
                    throw rollback;
                });
            } catch (error) { if (error !== rollback) throw error; }
        }
        if (candidate) {
            const selected = core.version(f.priorCandidate),
                moved = selected.artifact + '-unavailable',
                file = path.join(selected.artifact, 'consumer.cjs'),
                content = await fs.readFile(file);
            await fs.rename(selected.artifact, moved);
            try {
                assert.equal(core.verificationSupport(f.id).capability.baseline.crossPlanReuse, false, 'Missing C1 artifact is held');
            } finally { await fs.rename(moved, selected.artifact); }
            const ledger = f.ledger();
            await fs.writeFile(file, 'module.exports=999;\n');
            try {
                await assert.rejects(core.bundle(f.id, { stage: 'planning' }, 'planner', model), /version artifact changed/);
                assert.deepEqual(f.ledger(), ledger, 'Selected physical source drift is rejected during bundle before any role/provider reserve');
            } finally { await fs.writeFile(file, content); }
        }
        return originalPlan.apply(this, args);
    };
    let view;
    try { view = await f.c.driveChange({ workId: f.id, maximumSteps: 1, model }); } finally { core.plan = originalPlan; }
    assert.equal(proofNegatives, candidate ? 16 : 6);
    assert.equal(fitted, 1);
    assert.equal(planned, 1, JSON.stringify(view.blocked));
    assert.equal(adjudicated, 1, JSON.stringify(view.blocked));
    assert.equal(view.phase, 'PLAN_READY', JSON.stringify(view.blocked));
    assert.notEqual(view.planVersion, oldPlan);
    assert.equal(view.candidateVersion, f.priorCandidate ?? null);
    assert.equal(f.c.changeCore.baselineReceipt(f.id, f.check).id, f.receipt);
    assert.doesNotThrow(() => f.c.changeCore.assertEditingVerification(f.id));
    assert.equal(f.s.all('SELECT id FROM check_runs WHERE work=?', f.id).length, 1, 'No retrospective BASE run');
    for (const table of ['check_runs']) assert.deepEqual(f.ledger()[table], before[table]);
    assert.equal(f.c.interactionCore.impacts(f.id).filter(input => input.data.effectHold).length, 0);
    if (candidate) {
        const c1 = core.version(f.priorCandidate), c1Bytes = await fs.readFile(path.join(c1.artifact, 'consumer.cjs'), 'utf8');
        assert.equal(c1Bytes, 'module.exports=2;\n');
        const edited = await f.c.implementChange({ workId: f.id, model });
        assert.equal(edited.phase, 'CANDIDATE_CAPTURED', JSON.stringify(edited.blocked));
        assert.notEqual(edited.candidateVersion, c1.id);
        const c2 = core.version(edited.candidateVersion);
        assert.equal(c2.predecessor, c1.id, 'Fresh native edit starts from retained C1');
        assert.equal(await fs.readFile(path.join(c2.artifact, 'consumer.cjs'), 'utf8'), 'module.exports=3;\n');
        assert.deepEqual(core.version(c1.id), c1);
        assert.equal(await fs.readFile(path.join(c1.artifact, 'consumer.cjs'), 'utf8'), c1Bytes);
        assert.equal(core.baselineReceipt(f.id, f.check).id, f.receipt);
        assert.equal(edited.reviewReady, false, 'Fresh C2 needs its own checks and review; C1 history is not authority');
    }
    f.pass();
});

test('new owner input cannot inherit a cleared plan source-fit receipt before diagnosis', async t => {
    const f = await world(t, { managed: true });
    await f.c.queueConversationInput({
        conversationId: f.conversation,
        expectedGeneration: f.c.inspectConversation(f.conversation).generation,
        text: 'Retain original BASE and replan only the candidate in this same work.',
        mode: 'idle'
    });
    const core = f.c.changeCore, originalPlan = core.plan;
    let beforeNew = false, afterNew = false;
    core.plan = async function() {
        assert.equal(core.row(f.id).plan, null);
        beforeNew = core.verificationSupport(f.id).capability.version === 13;
        await f.c.queueConversationInput({
            conversationId: f.conversation,
            expectedGeneration: f.c.inspectConversation(f.conversation).generation,
            text: 'New owner direction has not been interpreted yet.',
            mode: 'idle'
        });
        afterNew = core.verificationSupport(f.id).capability.baseline.crossPlanReuse === false;
        return f.c.inspectChange(f.id);
    };
    const model = scripted(() => assert.fail('No ordinary producer'), ({ body, result }) => {
        if (body.context.stage === 'source-fit') for (const decision of result.inputDecisions) {
            decision.impact = 'scope-change';
            decision.requirementIds = ['scope'];
        }
    });
    try { await f.c.driveChange({ workId: f.id, maximumSteps: 1, model }); } finally { core.plan = originalPlan; }
    assert.equal(beforeNew, true);
    assert.equal(afterNew, true);
    assert.equal(core.row(f.id).plan, null);
    assert.equal(f.s.all('SELECT id FROM check_runs WHERE work=?', f.id).length, 1);
    f.pass();
});

test('public interrupted-owner prefix accounts unstarted R and retains original BASE across the new epoch', async t => {
    const f = await world(t, { managed: true, candidate: true, delegation: true }),
        s = f.s,
        c = f.c,
        core = c.changeCore,
        originalWork = s.one('SELECT * FROM works WHERE id=?', f.id),
        originalState = s.one('SELECT * FROM change_state WHERE work=?', f.id),
        versions = JSON.parse(originalState.data),
        launch = randomUUID(),
        run = randomUUID(),
        staging = path.join(path.dirname(f.source), 'interrupted-prefix-' + run);
    await fs.mkdir(staging);
    // Explicitly controlled unstarted allocation, followed by actual public startup recovery.
    s.run(
        'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
        run,
        f.id,
        originalWork.epoch,
        originalWork.generation,
        'CREATED',
        staging,
        'reserved',
        JSON.stringify({ kind: 'governed-role', role: 'reviewer', launchId: launch, controllerPid: 999999 })
    );
    s.run(
        'INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',
        launch,
        f.id,
        run,
        'reviewer',
        originalWork.epoch,
        'CREATED',
        'reserved',
        JSON.stringify({
            stage: 'fresh-review',
            inputVersions: {
                base: originalState.base,
                candidate: f.priorCandidate,
                plan: originalState.plan,
                verification: originalState.verification,
                requirements: versions.requirementVersion,
                contracts: versions.contractsVersion
            }
        })
    );
    s.run("UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind IN ('execution','resolution')", originalWork.lineage);
    await c.recover();
    c.recoverChanges();
    assert.equal(c.inspectWork(f.id).state, 'INTERRUPTED');
    assert.equal(JSON.parse(s.one('SELECT data FROM runs WHERE id=?', run).data).historyRef, undefined);
    const originalRole = s.one('SELECT * FROM role_launches WHERE id=?', launch),
        baseline = s.one('SELECT * FROM check_runs WHERE id=?', f.receipt),
        before = c.inspectChange(f.id),
        queued = await c.queueConversationInput({
            conversationId: f.conversation,
            expectedGeneration: c.inspectConversation(f.conversation).generation,
            text: 'Explicit controlled owner changes only the current candidate target; preserve the original BASE witness and stopped reviewer.',
            mode: 'idle'
        });
    const worker = await fs.readFile(new URL('../installation/principle-journey-runtime-worker.mjs', import.meta.url), 'utf8'),
        start = worker.indexOf('function assertOwnerDrivePrefixSnapshot('),
        end = worker.indexOf('function assertOriginalOwnerEntry(', start),
        guard = new Function('assert', worker.slice(start, end) + 'return assertOwnerDrivePrefixSnapshot;')(assert);
    const snapshot = () => ({
        work: s.one('SELECT * FROM works WHERE id=?', f.id),
        change: s.one('SELECT * FROM change_state WHERE work=?', f.id),
        role: s.one('SELECT * FROM role_launches WHERE id=?', launch),
        run: s.one('SELECT * FROM runs WHERE id=?', run),
        budgets: s.all('SELECT kind,lim,consumed,reserved FROM budgets WHERE lineage=? ORDER BY kind', originalWork.lineage),
        child: {
            generation: c.inspectConversation(f.conversation).generation,
            direction: c.inspectConversation(f.conversation).directionRevision,
            draft: c.inspectConversation(f.conversation).draft
        },
        ownerSource: s.one('SELECT * FROM sources WHERE id=?', queued.sourceId)
    }),
        expected = JSON.parse(JSON.stringify(snapshot()));
    let calls = 0;
    for (const mutate of [
        v => v.work.epoch++, v => v.work.generation++, v => v.change.candidate = randomUUID(),
        v => v.change.plan = randomUUID(), v => v.child.direction++, v => v.child.draft.revision++,
        v => v.ownerSource.raw += ' changed', v => v.budgets[0].lim++,
        v => v.run.data = JSON.stringify({ cleanup: 'unknown' })
    ]) {
        const drift = structuredClone(expected);
        mutate(drift);
        const ledger = f.ledger();
        assert.throws(() => {
            guard(snapshot(), drift);
            calls++;
        });
        assert.equal(calls, 0);
        assert.deepEqual(f.ledger(), ledger, 'Rejected stale prefix cannot allocate a producer or alter usage');
    }
    const stages = [],
        model = scripted(() => assert.fail('No ordinary/Goal query in owner prefix'), ({ role, body, result }) => {
            stages.push(body.context.stage);
            if (body.context.stage === 'source-fit') for (const decision of result.inputDecisions) {
                decision.impact = 'scope-change';
                decision.requirementIds = ['scope'];
            }
            if (role === 'planner') {
                assert.equal(body.context.planningVerificationProfile.version, 13, 'New epoch cannot silently lose exact BASE capability');
                assert.deepEqual(body.context.retainedBaselineDuties.exactOriginalPlan, f.plan);
                result.plan = revised(f.plan);
            }
        });
    guard(snapshot(), expected);
    calls++;
    const result = await c.driveChange({ workId: f.id, model, maximumSteps: 1 });
    assert.equal(result.phase, 'PLAN_READY', JSON.stringify(result.blocked));
    assert.equal(result.state, 'ACTIVE');
    assert.equal(c.inspectWork(f.id).epoch, originalWork.epoch + 1);
    assert.equal(s.one('SELECT generation FROM works WHERE id=?', f.id).generation, originalWork.generation + 1);
    assert.notEqual(result.planVersion, originalState.plan);
    assert.equal(result.candidateVersion, f.priorCandidate);
    assert.equal(result.baseVersion, originalState.base);
    assert.equal(calls, 1);
    assert.deepEqual(stages, ['source-fit', 'planning', 'planning-challenge', 'planning-adjudication']);
    assert.equal(result.resolution.consumed - before.resolution.consumed, 3);
    assert.equal(result.resolution.reserved, 0);
    assert.equal(result.execution.reserved, 0);
    assert.deepEqual(s.one('SELECT * FROM role_launches WHERE id=?', launch), originalRole);
    assert.equal(s.one('SELECT COUNT(*) n FROM role_outputs WHERE launch=?', launch).n, 0);
    assert.equal(JSON.parse(s.one('SELECT data FROM obligations WHERE id=?', 'interrupted-' + launch).data).state, 'resolved');
    assert.deepEqual(s.one('SELECT * FROM check_runs WHERE id=?', f.receipt), baseline);
    assert.equal(s.one("SELECT COUNT(*) n FROM check_runs WHERE work=? AND json_extract(data,'$.purpose')='baseline'", f.id).n, 1);
    assert.doesNotThrow(() => core.assertEditingVerification(f.id));
    // Exercise the SAME maintained downstream boundary after real +4/+3 charges.
    const parentStart = worker.indexOf('function assertOriginalParentOwnerEntry('),
        parentEnd = worker.indexOf('function assertOriginalOwnerEntry(', parentStart),
        entry = new Function('assert', worker.slice(parentStart, parentEnd) + 'return {prepare:prepareOriginalParentOwnerEntry,start:startPreparedOriginalGoal};')(assert),
        charged = { execution: result.execution, resolution: result.resolution };
    const heldGoalModel = () => scripted((_context, turn) => turn === 0 ? {
        tool: {
            name: 'goal_progress',
            arguments: {
                disposition: 'need-owner',
                plan: 'Controlled owner-entry checkpoint',
                nextAction: 'Await owner input',
                reason: 'Entry boundary only; no completion proposed',
                resultIds: []
            }
        }
    } : { text: 'Controlled owner hold' });
    const releases = [], realDrive = core.drive.bind(core);
    let released = false;
    core.drive = async options => {
        if (options.workId === f.id) return realDrive(options);
        if (!released) await new Promise(resolve => releases.push(resolve));
        return c.inspectChange(options.workId);
    };
    async function parentCase() {
        const priorReleases = releases.length,
            cid = c.createConversation().conversationId,
            goal = c.createGoal({
                conversationId: cid,
                endpoint: 'response',
                objective: 'Controlled owner entry only',
                criteria: ['Retain the exact entry'],
                turnLimit: 4
            });
        const waitingModel = scripted(context => {
            const latest = context.messages.filter(message => message.role === 'user').at(-1),
                text = typeof latest?.content === 'string' ? latest.content : latest?.content?.filter(part => part.type === 'text').map(part => part.text).join('') ?? '';
            if (text.startsWith('Explicitly resumed authorized dependency outcomes')) return context.messages.some(message => message.role === 'toolResult' && message.toolName === 'goal_progress') ? { text: 'Controlled stopped outcome retained' } : {
                tool: {
                    name: 'goal_progress',
                    arguments: {
                        disposition: 'need-owner',
                        plan: 'Retain original controlled child',
                        nextAction: 'Await owner',
                        reason: 'No completion claim',
                        resultIds: []
                    }
                }
            };
            const last = context.messages.filter(message => message.role === 'toolResult' && message.toolName === 'conversation_assign').at(-1);
            if (!last) return {
                tool: {
                    name: 'conversation_assign',
                    arguments: {
                        projectId: 'P',
                        operation: 'change',
                        resultDependency: true,
                        instructions: 'Controlled real parent WAIT token; original source remains unchanged'
                    }
                }
            };
            const receipt = JSON.parse(last.content.filter(part => part.type === 'text').map(part => part.text).join(''));
            return { tool: { name: 'conversation_wait', arguments: receipt.wait } };
        });
        publicStart({ goalId: goal.goalId, expectedRevision: goal.revision, model: waitingModel });
        for (let count = 0; count < 500; count++) {
            if (c.inspectConversation(cid).state === 'WAITING' && c.inspectGoal(goal.goalId).state === 'WAITING_DEPENDENCY' && releases.length > priorReleases) break;
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        assert.equal(c.inspectConversation(cid).state, 'WAITING');
        assert.equal(c.inspectGoal(goal.goalId).state, 'WAITING_DEPENDENCY');
        assert.ok(releases.length > priorReleases, 'Actual child capture reaches its owned gate before parent resumes');
        return {
            before: c.inspectGoal(goal.goalId),
            parent: c.inspectConversation(cid),
            child: {
                conversationId: f.conversation,
                generation: c.inspectConversation(f.conversation).generation,
                directionRevision: queued.directionRevision,
                draft: c.inspectConversation(f.conversation).draft
            },
            workId: f.id,
            expectedBalances: structuredClone(charged),
            parentText: 'Controlled authorized parent continuation after original prefix'
        };
    }
    const publicQueue = c.queueConversationInput.bind(c), publicStart = c.startGoal.bind(c);
    let goalCalls = 0;
    c.startGoal = input => {
        goalCalls++;
        return publicStart(input);
    };
    try {
        const staleBalance = await parentCase();
        staleBalance.expectedBalances = { execution: before.execution, resolution: before.resolution };
        await assert.rejects(entry.prepare(c, staleBalance), /settled owner-prefix charges/);
        assert.equal(s.one('SELECT COUNT(*) n FROM conversation_inputs WHERE conversation=? AND state=\'QUEUED\'', staleBalance.before.conversationId).n, 0);
        assert.equal(goalCalls, 0, 'Old pre-prefix balances reject before parent write');
        const newer = await parentCase();
        c.queueConversationInput = async input => {
            const saved = await publicQueue(input);
            await publicQueue({ ...input, text: 'A newer actual owner instruction must win' });
            return saved;
        };
        await assert.rejects(entry.prepare(c, newer), /Expected values|Newer parent/);
        assert.equal(s.one('SELECT COUNT(*) n FROM conversation_inputs WHERE conversation=? AND state=\'QUEUED\'', newer.before.conversationId).n, 2);
        assert.equal(goalCalls, 0, 'A newer input after the actual parent queue cannot start Goal');
        c.queueConversationInput = publicQueue;
        const late = await parentCase(), preparedLate = await entry.prepare(c, late);
        s.run('UPDATE goals SET revision=revision+1 WHERE id=?', late.before.goalId);
        assert.throws(() => entry.start(c, preparedLate, model));
        assert.equal(goalCalls, 0);
        assert.equal(
            s.one('SELECT COUNT(*) n FROM conversation_inputs WHERE conversation=? AND state=\'QUEUED\'', late.before.conversationId).n,
            1,
            'Already queued original parent input remains retained on stale Goal refusal'
        );
        const positive = await parentCase(), prepared = await entry.prepare(c, positive);
        assert.ok(prepared.parentInput?.inputId);
        const ordinaryModel = heldGoalModel();
        entry.start(c, prepared, ordinaryModel);
        await c.waitGoal(positive.before.goalId);
        assert.equal(goalCalls, 1, 'Actual public Goal start consumes the authorized settled balances');
        assert.equal(c.inspectGoal(positive.before.goalId).startedAttempts, positive.before.startedAttempts + 1);
        assert.equal(c.inspectGoal(positive.before.goalId).state, 'WAITING_INPUT', 'No synthetic completion judgment');
    } finally {
        c.queueConversationInput = publicQueue;
        c.startGoal = publicStart;
        c.ordinary.quiesce();
        c.goalCore.quiesceAdmission();
        released = true;
        for (const release of releases) release();
        await c.ordinary.drain();
        await c.goalCore.drain();
        core.drive = realDrive;
    }
    const cold = await f.reopen();
    cold.inspectChange(f.id);
    assert.equal(cold.changeCore.baselineReceipt(f.id, f.check).id, f.receipt);
    assert.equal(cold.changeCore.verificationSupport(f.id).capability.version, 13);
    f.pass();
});

test('protection resets the selection without losing the original pre-edit duty or spending on an incompatible policy', async t => {
    const f = await world(t, { managed: true, candidate: true }), { c, s, id } = f;
    const protect = protectedPaths => c.setProjectProtection({
        projectId: 'P', expectedRevision: c.inspectProjectProtection('P').revision, protectedPaths
    });
    const prior = f.ledger();
    const model = scripted(() => assert.fail('No ordinary producer'), ({ role, body, result }) => {
        if (role === 'planner') {
            assert.equal(body.context.planningVerificationProfile.version, 13);
            assert.deepEqual(body.context.retainedBaselineDuties.exactOriginalPlan, f.plan);
            assert.deepEqual(body.context.projectProtection.protectedPaths, ['owner.txt']);
            result.plan = revised(f.plan);
        }
    });
    const resume = () => c.driveChange({ workId: id, maximumSteps: 1, model });
    await fs.writeFile(path.join(f.source, 'later.txt'), 'Created in the live project after capture');
    for (const file of ['consumer.cjs', 'later.txt']) {
        await protect([file]);
        const before = c.inspectChange(id);
        assert.ok(before.blocked.some(issue => issue.includes(file)), JSON.stringify(before.blocked));
        assert.match(before.nextAction, /protection in \/local/);
        const original = s.one('SELECT * FROM works WHERE id=?', id);
        const managed = await c.resumeConversationChange({
            workId: id, expectedEpoch: before.epoch, maximumSteps: 1, model,
            conversationId: f.conversation,
            expectedGeneration: c.inspectConversation(f.conversation).generation,
            expectedModelRevision: c.getConversationModelChoice(f.conversation).revision
        });
        assert.deepEqual(s.one('SELECT * FROM works WHERE id=?', id), original);
        assert.deepEqual(managed, before);
        const held = await resume();
        assert.equal(held.state, 'INTERRUPTED');
        assert.equal(held.epoch, before.epoch);
        assert.equal(held.reviewReady, false);
        assert.equal(held.planVersion, null);
        assert.equal(held.candidateVersion, f.priorCandidate);
        assert.ok(held.blocked.some(issue => issue.includes(file)), JSON.stringify(held.blocked));
        assert.deepEqual(f.ledger(), prior);
    }
    await protect(['owner.txt']);
    const policy = await protect(['owner.txt']);
    assert.equal(c.inspectChange(id).state, 'INTERRUPTED');
    const core = c.changeCore;
    const canReuse = () => core.verificationSupport(id).capability.baseline.crossPlanReuse;
    assert.equal(canReuse(), true);
    const event = s.one('SELECT origin FROM sources WHERE id=?', policy.sourceEventId);
    for (const key of ['plan', 'verification', 'digest']) {
        const origin = JSON.parse(event.origin);
        delete origin.displacedPlans[id][key];
        s.run('UPDATE sources SET origin=? WHERE id=?', JSON.stringify(origin), policy.sourceEventId);
        assert.equal(canReuse(), false);
        s.run('UPDATE sources SET origin=? WHERE id=?', event.origin, policy.sourceEventId);
    }
    assert.deepEqual(f.ledger(), prior);
    const next = await resume();
    assert.equal(next.phase, 'PLAN_READY', JSON.stringify(next.blocked));
    assert.notEqual(next.planVersion, f.original.plan);
    assert.equal(next.candidateVersion, f.priorCandidate);
    assert.equal(next.reviewReady, false);
    assert.equal(core.row(id).data.protectionChange, undefined);
    assert.deepEqual(f.ledger().check_runs, prior.check_runs);
    const cold = await f.reopen();
    assert.equal(cold.inspectChange(id).planVersion, next.planVersion);
    assert.equal(cold.changeCore.baselineReceipt(id, f.check).id, f.receipt);
    f.pass();
});
