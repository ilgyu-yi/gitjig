import { writeFixtureSubjectActions, readFixtureMetadataContext } from './current-verification-fixture.mjs';
/** Original controller/Pi/engine composition with controlled model judgments. No model/account/hosting endpoint.
 * Requires an explicit owned shared root and an already qualified private engine/image route.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { openController } from '../../dist/controller/index.js';
import { isolatedCases } from '../helpers/isolated-cases.mjs';
import { mixedVerificationCases } from './mixed-verification-cases.mjs';

const { test, suite } = isolatedCases();

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const checker = `const fs=require('fs'),consume=require('./consumer.cjs'),d=JSON.parse(fs.readFileSync('/input/verification-cases.json','utf8'));const cases=d.cases.map(c=>{let observed;try{observed={kind:'return',value:String(consume(JSON.parse(c.declaration.input.literalUtf8)))}}catch(error){observed={kind:'rejection',value:error.constructor.name}}return{id:c.id,inputDigest:c.inputDigest,observed}});const baseline=d.cases.some(c=>c.id==='base-defect');const complete=d.cases.every(c=>{const actual=cases.find(x=>x.id===c.id).observed;return actual.kind===c.declaration.expected.kind&&actual.value===c.declaration.expected.value});console.log(JSON.stringify({version:1,assertions:[{id:baseline?'subject-defect':'behavior',passed:complete}],cases}));process.exitCode=complete?0:1;\n`;

function proposal(source, mode = 'success') {
    const decl = (id, kind, req, input, expected) => ({
        id,
        kind,
        guaranteeIds: [req],
        derivation: req === 'baseline' ? 'The owner requires2 for1; observing the original1 demonstrates the concrete original subject defect' : 'Invoke the actual captured numeric consumer on the required healthy/adverse boundary',
        consumerPaths: ['consumer.cjs'],
        input: { literalUtf8: JSON.stringify(input), fixturePaths: [] },
        expected
    });
    const plan = {
        intent: 'Increment numbers, reject invalid operands, preserve owner/checker files and retain actual original baseline evidence',
        requirements: [
            { id: 'behavior', text: 'consume(1) returns2; a string operand throws TypeError', source },
            { id: 'baseline', text: 'Observe the concrete immutable base defect before any editing producer', source },
            { id: 'scope', text: 'Only consumer.cjs changes; owner.txt and checker.cjs stay unchanged', source }
        ],
        approach: 'Repair the original consumer after observing its base, reuse its unchanged actual checker and complete host scope predicate',
        simplerAlternative: 'No new execution subsystem or general qualitative waiver',
        factualSources: [source],
        ambiguities: [],
        verification: {
            checks: [
                {
                    id: 'candidate',
                    guaranteeIds: ['behavior'],
                    command: 'node checker.cjs',
                    assertions: ['behavior'],
                    timeoutMs: 5000,
                    fixturePaths: ['checker.cjs'],
                    expectationPaths: ['checker.cjs'],
                    cases: [
                        decl('valid', 'healthy', 'behavior', 1, { kind: 'return', value: '2' }),
                        decl('invalid', 'adverse', 'behavior', 'bad', { kind: 'rejection', value: 'TypeError' })
                    ]
                },
                {
                    id: 'baseline',
                    guaranteeIds: ['baseline'],
                    command: mode === 'crash' ? 'node -e "process.exit(9)"' : 'node checker.cjs',
                    assertions: ['subject-defect'],
                    timeoutMs: 5000,
                    fixturePaths: ['checker.cjs'],
                    expectationPaths: ['checker.cjs'],
                    cases: [decl('base-defect', 'adverse', 'baseline', 1, { kind: 'return', value: mode === 'mismatch' ? '999' : '1' })]
                }
            ],
            strategies: [
                { requirementId: 'behavior', kind: 'consumer-cases', checkIds: ['candidate'] },
                {
                    requirementId: 'baseline',
                    kind: 'base-execution-duty',
                    checkId: 'baseline',
                    caseIds: ['base-defect'],
                    reviewKey: 'review'
                },
                {
                    requirementId: 'scope',
                    kind: 'manifest-scope-duty',
                    allowedChangePaths: ['consumer.cjs'],
                    unchangedPaths: ['owner.txt', 'checker.cjs'],
                    reviewKey: 'review'
                }
            ],
            requiredPaths: ['consumer.cjs', 'owner.txt', 'checker.cjs'],
            reviewRoles: [{
                key: 'review',
                kind: 'reviewer',
                purpose: 'Independently assess actual numeric cases, the original baseline event and complete scope evidence',
                requiredPaths: ['consumer.cjs', 'owner.txt', 'checker.cjs']
            }]
        }
    };
    if (mode === 'expected-base-failure') plan.verification.checks[1].baselineExpectedFailures = ['subject-defect'];
    return plan;
}

function controlledModel(events, mode, control) {
    const turns = new Map(), name = 'mixed-runtime-' + randomUUID();
    return {
        provider: name, modelId: 'fixture', definition: {
            apiKey: 'UNUSED', baseUrl: 'http://unused.invalid', api: name, models: [{
                id: 'fixture',
                name: 'fixture',
                reasoning: false,
                input: ['text'],
                contextWindow: 100000,
                maxTokens: 20000,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
            }], streamSimple(selected, context) {
                const message = context.messages.find(m => m.role === 'user');
                const text = typeof message.content === 'string' ? message.content : message.content.filter(p => p.type === 'text').map(p => p.text).join('');
                const wireBody = JSON.parse(text.split('\n')[1]);
                const body = { ...wireBody, context: readFixtureMetadataContext(wireBody.context) };
                const role = text.match(/assigned (\w+) task/)[1];
                const turn = turns.get(text) ?? 0;
                turns.set(text, turn + 1);
                let tool;
                const output = {
                    version: 1,
                    summary: 'Controlled independent fixture judgment; actual execution and binding are host-observed, not model-qualified.',
                    findings: [],
                    assessedScope: body.requiredScope
                };
                if (!turn) events.push({
                    role,
                    stage: body.context.stage,
                    checks: (body.context.checks ?? []).map(c => ({ id: c.id, status: c.status, target: c.data.target, purpose: c.data.purpose }))
                });
                if (role === 'planner') {
                    output.plan = proposal(body.context.ownerSource, mode);
                    if (mode.startsWith('composite')) {
                        const plan = output.plan;
                        plan.requirements = [{
                            id: 'compound',
                            text: 'Numbers increment by one and invalid strings throw TypeError; observe original base defect before editing and change only consumer.cjs while owner/checker stay unchanged',
                            source: body.context.ownerSource
                        }];
                        const parts = plan.verification.strategies.map(({ requirementId, ...part }) => part);
                        parts.find(part => part.kind === 'manifest-scope-duty').reviewKey = 'scope-review';
                        plan.verification.strategies = [{ requirementId: 'compound', kind: 'all-of', parts }];
                        for (const check of plan.verification.checks) {
                            check.guaranteeIds = ['compound'];
                            for (const item of check.cases) item.guaranteeIds = ['compound'];
                        }
                        plan.verification.reviewRoles.push({
                            key: 'scope-review',
                            kind: 'reviewer',
                            purpose: 'Independently judge compound behavior, original-base and scope evidence including the named scope duty',
                            requiredPaths: ['consumer.cjs', 'owner.txt', 'checker.cjs']
                        });
                    }
                    if (mode === 'base-oracle-correction') {
                        const baseline = output.plan.verification.checks.find(check => check.id === 'baseline');
                        baseline.command = 'node future-base-checker.cjs';
                        baseline.expectationPaths = ['future-base-checker.cjs'];
                    }
                    control.mutate?.(output.plan);
                }
                if (role === 'challenger') output.alternatives = ['Use the existing actual runner and exact source manifests; retain necessary unavailable evidence'];
                if (role === 'adjudicator') {
                    output.decisions = [];
                    if (body.context.stage === 'planning-adjudication') {
                        output.planAccepted = true;
                        output.acceptedPlan = body.context.planProposal;
                        if ((mode.startsWith('composite') || mode === 'expected-base-failure') && body.context.proposalApproval) delete output.acceptedPlan;
                    }
                }
                if (mode === 'base-oracle-correction' && (role === 'challenger' || role === 'adjudicator' && body.context.stage === 'planning-adjudication')) {
                    assert.match(body.context.currentProposalDiagnostics.issue, /expectation inputs.*original immutable BASE/);
                    assert.equal(body.context.proposalApproval, undefined, 'An impossible BASE proposal cannot receive unchanged-proposal approval');
                    const original = body.context.planProposal, baseline = original.verification.checks.find(check => check.id === 'baseline');
                    assert.deepEqual(baseline.expectationPaths, ['future-base-checker.cjs']);
                    events.push({
                        role,
                        stage: 'original-base-prerequisite-feedback',
                        proposalHash: body.context.currentProposalDiagnostics.proposalHash
                    });
                    if (role === 'adjudicator') {
                        output.acceptedPlan = structuredClone(original);
                        const corrected = output.acceptedPlan.verification.checks.find(check => check.id === 'baseline');
                        corrected.command = 'node checker.cjs';
                        corrected.expectationPaths = ['checker.cjs'];
                        assert.deepEqual(output.acceptedPlan.requirements, original.requirements, 'Correct the executable premise without dropping the genuine BASE duty');
                    }
                }
                if (role === 'implementer' && turn === 0) {
                    const baseline = body.context.checks.find(c => c.status === 'baseline-observed');
                    assert.ok(baseline, 'Original baseline must precede the first editing model/operation');
                    assert.equal(baseline.data.target.kind, 'base');
                    assert.equal(baseline.data.target.candidateAtDispatch, null);
                    if (mode === 'expected-base-failure') {
                        assert.deepEqual(baseline.data.check.baselineExpectedFailures, ['subject-defect']);
                        assert.equal(baseline.data.parsed.value.assertions[0].passed, false);
                    }
                    tool = {
                        name: 'write',
                        arguments: {
                            path: 'consumer.cjs',
                            content: "module.exports=value=>{if(typeof value!=='number')throw new TypeError('invalid');return value+1};\n"
                        }
                    };
                }
                if (mode === 'expected-base-failure' && (role === 'reviewer' || role === 'adjudicator' && body.context.stage === 'review-adjudication')) {
                    const receipt = body.context.verificationEvidence.find(row => row.kind === 'check-run' && row.data.purpose === 'baseline');
                    assert.ok(receipt);
                    assert.deepEqual(receipt.data.check.baselineExpectedFailures, ['subject-defect']);
                    assert.equal(receipt.data.parsed.value.assertions[0].passed, false);
                }
                if (role === 'reviewer') output.outcome = 'clear';
                if (mode.startsWith('composite') && (role === 'reviewer' || role === 'adjudicator' && body.context.stage === 'review-adjudication')) assert.ok(JSON.stringify(context).includes('WHOLE parent conjunction'), 'Actual independent input explains holistic responsibility');
                if (role === 'reviewer' && mode.startsWith('composite')) {
                    const [parent] = body.context.verificationReviewRequirements;
                    assert.equal(parent.kind, 'all-of');
                    assert.equal(parent.parts.length, 3);
                    assert.deepEqual([...parent.reviewKeys].sort(), ['review', 'scope-review']);
                    assert.equal(new Set(parent.parts.flatMap(part => part.witnessIds)).size, parent.witnessIds.length);
                    assert.ok(parent.parts.every(part => part.strategy && part.strategy.kind === part.kind));
                }
                if (Object.hasOwn(body.context, 'verificationReviewRequirements')) output.verificationDecisions = body.context.verificationReviewRequirements.map(requirement => ({
                    requirementId: requirement.requirementId,
                    strategyDigest: requirement.strategyDigest,
                    witnessIds: [...requirement.witnessIds],
                    verdict: 'satisfied',
                    reason: 'Controlled assessment of these exact actual host-selected observations and bound source; semantic model quality is outside this fixture'
                }));
                if (role === 'reviewer' && mode === 'composite-missing-witness') output.verificationDecisions[0].witnessIds.pop();
                const stream = createAssistantMessageEventStream();
                queueMicrotask(() => {
                    const result = {
                        role: 'assistant',
                        content: tool ? [{ type: 'toolCall', id: 'owned-write-' + turn, ...tool }] : [{ type: 'text', text: JSON.stringify(writeFixtureSubjectActions(output, body.context)) }],
                        api: selected.api,
                        provider: selected.provider,
                        model: selected.id,
                        usage,
                        stopReason: tool ? 'toolUse' : 'stop',
                        timestamp: Date.now()
                    };
                    stream.push({ type: 'done', reason: result.stopReason, message: result });
                    stream.end(result)
                });
                return stream;
            }
        }
    }
}

async function world(t, mode) {
    const previousTemporary = process.env.TMPDIR;
    const parent = process.env.GITJIG_MIXED_RUNTIME_ROOT;
    const context = process.env.GITJIG_DOCKER_CONTEXT;
    const image = process.env.GITJIG_RUNTIME_IMAGE;
    const config = process.env.GITJIG_DOCKER_CONFIG_DIRECTORY;
    assert.ok(
        parent && path.isAbsolute(parent) && context && image && config && path.isAbsolute(config),
        'Explicit owned shared root and private engine context/config/image prerequisites required'
    );
    const root = await fs.realpath(await fs.mkdtemp(path.join(parent, 'mixed-')));
    const source = path.join(root, 'project');
    const home = path.join(root, 'home');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=value=>value;\n');
    await fs.writeFile(
        path.join(source, 'owner.txt'),
        'Numbers increment by one; invalid string operands throw TypeError. Observe the original base defect before editing. Only consumer.cjs may change.\n'
    );
    await fs.writeFile(
        path.join(source, 'checker.cjs'),
        ['expected-base-failure', 'undeclared-base-failure'].includes(mode) ? checker.replace('passed:complete', 'passed:baseline?false:complete') : checker
    );
    const runtimeProfile = {
        dockerBinary: process.env.GITJIG_DOCKER_BINARY ?? '/opt/homebrew/bin/docker',
        dockerContext: context,
        dockerConfigDirectory: config,
        image,
        uid: process.getuid(),
        gid: process.getgid()
    };
    const c = await openController({ installationHome: home, runtimeProfile });
    process.env.TMPDIR = path.join(home, 'artifacts');
    await c.registerProject({ id: 'P', sourceRoot: source });
    let passed = false;
    t.after(async () => {
        try { await c.close(); } finally {
            if (previousTemporary === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTemporary;
        }
        if (passed && process.env.GITJIG_MIXED_RUNTIME_RETAIN !== '1') await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained actual mixed runtime ' + root)
    });
    return { root, c, source, pass() { passed = true } };
}

for (const [mode, name] of Object.entries(mixedVerificationCases)) test(name, { timeout: 120_000 }, async t => {
    const f = await world(t, mode);
    const events = [];
    const control = {};
    const model = controlledModel(events, mode, control);
    const before = Object.fromEntries(await Promise.all(['consumer.cjs', 'owner.txt', 'checker.cjs'].map(async name => [name, await fs.readFile(path.join(f.source, name), 'utf8')])));
    const started = await f.c.beginChange({
        projectId: 'P',
        request: 'Repair increment and invalid operand behavior, record the original base defect before editing, preserve owner/checker files',
        executionLimit: 16,
        resolutionLimit: 8
    });
    const core = f.c.changeCore, originalBundle = core.bundle, originalAcquire = core.h.acquireCapacity;
    let reviewInput, swapped = false, view;
    if (mode === 'composite-part-swap') {
        core.bundle = async function(...args) {
            const out = await originalBundle.apply(this, args);
            if (out.bundle.context.stage === 'fresh-review') reviewInput = out.bundle;
            return out;
        };
        core.h.acquireCapacity = async function(...args) {
            const lease = await originalAcquire.apply(this, args);
            if (reviewInput && !swapped) {
                const parent = reviewInput.context.verificationReviewRequirements[0], before = [...parent.witnessIds].sort();
                [parent.parts[0].witnessIds, parent.parts[1].witnessIds] = [parent.parts[1].witnessIds, parent.parts[0].witnessIds];
                assert.deepEqual([...new Set(parent.parts.flatMap(part => part.witnessIds))].sort(), before);
                swapped = true;
            }
            return lease;
        };
    }
    try { view = await f.c.driveChange({ workId: started.workId, model, maximumSteps: 8 }); } finally {
        core.bundle = originalBundle;
        core.h.acquireCapacity = originalAcquire;
    }

    if (mode === 'base-oracle-correction') assert.deepEqual(events.filter(event => event.stage === 'original-base-prerequisite-feedback').map(event => event.role), ['challenger', 'adjudicator']);
    const baseline = view.checks.filter(row => row.data.purpose === 'baseline');
    assert.equal(baseline.length, 1, JSON.stringify(view.blocked));
    assert.equal(view.checks.some(row => row.data.purpose === 'baseline' && row.status === 'pass'), false);
    assert.equal(view.execution.reserved, 0);
    assert.equal(view.resolution.reserved, 0);
    assert.equal(f.c.store.one("SELECT COUNT(*) n FROM capacity_leases WHERE state='ADMITTED'").n, 0);
    if (mode === 'composite-part-swap') {
        assert.equal(swapped, true);
        assert.equal(view.reviewReady, false);
        assert.match(view.blocked.join(), /composite verification parts changed/);
        assert.equal(events.filter(event => event.role === 'reviewer').length, 0);
        f.pass();
        return;
    }
    if (mode === 'composite-missing-witness') {
        assert.equal(view.reviewReady, false);
        assert.ok(view.launches.some(row => row.role === 'reviewer' && row.status === 'UNUSABLE'));
        assert.ok(view.checks.some(row => row.status === 'pass'));
        f.pass();
        return;
    }
    if (!['success', 'composite', 'expected-base-failure', 'base-oracle-correction'].includes(mode)) {
        assert.equal(view.reviewReady, false);
        assert.equal(view.launches.some(row => ['implementer', 'repairer'].includes(row.role)), false);
        assert.equal(events.some(event => event.role === 'implementer'), false);
        assert.ok(baseline.every(row => row.status !== 'baseline-observed'));
        if (mode === 'undeclared-base-failure') {
            assert.equal(baseline[0].status, 'fail');
            assert.equal(baseline[0].data.actual.exitCode, 0);
            assert.equal(baseline[0].data.parsed.value.assertions[0].passed, false);
            assert.equal(baseline[0].data.caseResults.mismatches.length, 0);
            assert.equal(f.c.changeCore.materialBaselineFailures(view.workId).length, 1);
            const oldPlan = view.planVersion;
            const oldVerification = view.verificationVersion;
            const retained = f.c.store.all('SELECT * FROM check_runs WHERE work=?', view.workId);
            control.mutate = plan => {
                plan.verification.checks.find(check => check.id === 'baseline').baselineExpectedFailures = ['subject-defect'];
            };
            const revised = await f.c.planChange({ workId: view.workId, model });
            assert.match(revised.blocked.join(), /Material failed baseline premise amendment is unsupported/);
            assert.equal(revised.planVersion, oldPlan);
            assert.equal(revised.verificationVersion, oldVerification);
            assert.deepEqual(f.c.store.all('SELECT * FROM check_runs WHERE work=?', view.workId), retained);
        }
        if (mode === 'mismatch') {
            assert.equal(baseline[0].status, 'fail');
            assert.equal(baseline[0].data.parsed.issues.length, 0);
            assert.equal(baseline[0].data.caseResults.complete, true);
            assert.ok(baseline[0].data.caseResults.mismatches.length);
            assert.equal(f.c.changeCore.materialBaselineFailures(view.workId).length, 1);
            const retainedChecks = f.c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid', view.workId);
            const originalPlan = view.planVersion;
            const originalVerification = view.verificationVersion;
            for (const mutate of [
                plan => { plan.verification.checks.find(check => check.id === 'baseline').cases[0].expected.value = '1' },
                plan => {
                    plan.verification.checks.find(check => check.id === 'baseline').id = 'renamed-baseline';
                    plan.verification.strategies.find(strategy => strategy.kind === 'base-execution-duty').checkId = 'renamed-baseline'
                }
            ]) {
                control.mutate = mutate;
                const result = await f.c.planChange({ workId: view.workId, model });
                assert.equal(result.reviewReady, false);
                assert.match(result.blocked.join(), /Material failed baseline premise amendment is unsupported/);
                assert.equal(result.planVersion, originalPlan);
                assert.equal(result.verificationVersion, originalVerification);
                assert.equal(result.launches.some(launch => ['implementer', 'repairer'].includes(launch.role)), false);
                assert.deepEqual(f.c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid', view.workId), retainedChecks);
                assert.equal(result.execution.reserved, 0);
                assert.equal(result.resolution.reserved, 0);
            }
        }
    }
    else {
        assert.equal(view.reviewReady, true, JSON.stringify(view.blocked));
        assert.equal(baseline.length, 1);
        assert.equal(baseline[0].status, 'baseline-observed');
        assert.equal(baseline[0].candidate, started.baseVersion);
        assert.equal(baseline[0].data.target.candidateAtDispatch, null);
        assert.equal(view.launches.filter(row => row.role === 'implementer').length, 1);
        const evidence = await f.c.changeCore.currentEvidence(view.workId);
        assert.match(evidence.verificationStrategyDigest, /^[a-f0-9]{64}$/);
        const proof = f.c.changeCore.inspectVerificationEvidence(view.workId);
        assert.equal(proof.digest, evidence.verificationStrategyDigest);
        assert.equal(proof.requirements.length, mode === 'composite' ? 1 : 3);
        if (mode === 'composite') {
            assert.equal(proof.requirements[0].parts.length, 3);
            assert.equal(proof.requirements[0].reviews.length, 2);
            assert.deepEqual([...proof.requirements[0].reviewKeys].sort(), ['review', 'scope-review']);
        }
        const result = f.c.inspectChangeResult(view.workId);
        assert.equal(result.reviewReady, true, JSON.stringify(result.blocked));
        const entry = result.checks.entries.find(row => row.target === 'base');
        assert.equal(entry.observed, true);
        assert.equal(entry.passed, false);
        assert.equal(result.verificationEvidence.availability, 'available');
        assert.ok((mode === 'composite' ? result.verificationEvidence.requirements[0].parts : result.verificationEvidence.requirements).find(row => row.kind === 'manifest-scope-duty').scope.actual.satisfied);
        assert.equal(
            (mode === 'composite' ? result.verificationEvidence.requirements[0].parts : result.verificationEvidence.requirements).find(row => row.kind === 'manifest-scope-duty').scope.adverse.satisfied,
            false
        );
        const beforeRecovery = {
            runs: f.c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', view.workId),
            checks: f.c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid', view.workId),
            roles: f.c.store.all('SELECT * FROM role_launches WHERE work=? ORDER BY rowid', view.workId),
            events: events.length
        };
        await f.c.cancelWork({ workId: view.workId, expectedEpoch: evidence.epoch });
        assert.equal(f.c.inspectWork(view.workId).state, 'CANCELLED');
        const resumed = await f.c.driveChange({ workId: view.workId, model, maximumSteps: 1 });
        assert.equal(resumed.reviewReady, true, JSON.stringify(resumed.blocked));
        const recovered = await f.c.changeCore.currentEvidence(view.workId);
        assert.equal(recovered.epoch, evidence.epoch + 2);
        assert.equal(recovered.generation, evidence.generation + 1);
        assert.equal(recovered.verificationStrategyDigest, evidence.verificationStrategyDigest);
        assert.notEqual(recovered.fingerprint, evidence.fingerprint);
        assert.deepEqual(f.c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', view.workId), beforeRecovery.runs);
        assert.deepEqual(f.c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid', view.workId), beforeRecovery.checks);
        assert.deepEqual(f.c.store.all('SELECT * FROM role_launches WHERE work=? ORDER BY rowid', view.workId), beforeRecovery.roles);
        assert.equal(events.length, beforeRecovery.events);
        assert.equal(f.c.inspectChangeResult(view.workId).checks.entries.find(row => row.target === 'base').receiptId, entry.receiptId);
    }
    for (const [name, contents] of Object.entries(before)) assert.equal(await fs.readFile(path.join(f.source, name), 'utf8'), contents);
    const final = f.c.inspectChange(view.workId);
    await fs.writeFile(
        path.join(f.root, 'runtime-receipt.json'),
        JSON.stringify({ events, initialView: view, finalView: final, modelEndpointCalls: 0, semanticJudgments: 'controlled' }, null, 2)
    );
    t.diagnostic(JSON.stringify({
        root: f.root,
        workId: view.workId,
        baselineReceiptIds: baseline.map(row => row.id),
        execution: final.execution,
        resolution: final.resolution,
        events,
        modelEndpointCalls: 0,
        semanticJudgments: 'controlled'
    }));
    f.pass();
});

export const run = suite(import.meta.filename, 'GITJIG_MIXED_RUNTIME_CASE');
