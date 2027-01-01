/** Public criteria adoption with actual native old/new planning and a real
 * immutable BASE execution in a controlled local scope. No engine/live model. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';
import { copyCriteriaPayload } from './criteria-refresh-fixture.mjs';
import { roleFraming } from '../../dist/workflow/role-framing.js';
import { scripted } from './effect-fixture.mjs';
import { mixedPlan } from '../workflow/mixed-verification-fixture.mjs';
import { installationProcessRunner } from '../installation/offline-source-fixture.mjs';
import { fixtureHistoricalBaselineDecision, readFixtureMetadataContext, fixtureSourceReadBatch, fixtureToolCallContent } from '../workflow/current-verification-fixture.mjs';
import { observeHistoricalReadWork } from './historical-baseline-observer.mjs';

function safeAssignment(c, id) { return c.store.one('SELECT * FROM conversation_assignments WHERE id=?', id); }

const increment = 'module.exports=value=>{if(typeof value!=="number")throw new TypeError("number required");return value+1};\n';
const runtimeProfile = { dockerBinary: process.execPath, dockerContext: 'controlled-historical-baseline', image: 'sha256:' + 'a'.repeat(64) };

function ownedPlan(ownerSource) {
    const plan = mixedPlan();
    for (const requirement of plan.requirements) requirement.source = ownerSource;
    plan.factualSources = [ownerSource, 'base:consumer.cjs'];
    for (const check of plan.verification.checks) {
        const file = check.id === 'base-check' ? 'baseline-checker.cjs' : 'checker.cjs';
        check.fixturePaths = [file, 'consumer.cjs'];
        check.expectationPaths = [file];
    }
    plan.verification.requiredPaths.push('checker.cjs', 'baseline-checker.cjs');
    plan.verification.reviewRoles[0].requiredPaths.push('checker.cjs', 'baseline-checker.cjs');
    return plan;
}

function checker(baseline) {
    return `const fs=require('fs'),path=require('path'),consumer=require('./consumer.cjs'),descriptor=JSON.parse(fs.readFileSync(path.join(process.env.GITJIG_HISTORICAL_INPUT,'verification-cases.json'),'utf8'));const observe=value=>{try{return{kind:'return',value:String(consumer(value))}}catch(error){return{kind:'rejection',value:error.name}}};console.log(JSON.stringify({version:1,assertions:[{id:${JSON.stringify(baseline ? 'concrete-subject-defect' : 'actual-consumer')},passed:consumer(1)===${baseline ? 1 : 2}}],cases:descriptor.cases.map(c=>({id:c.id,inputDigest:c.inputDigest,observed:observe(JSON.parse(c.declaration.input.literalUtf8))}))}));\n`;
}

async function stopAllocatedPlanner(t, { root, payload, home, parent, child, model, owner, stopRole = 'planner', plan, directoryName = 'allocated-' + stopRole + '-worker' }) {
    const directory = path.join(root, directoryName);
    await fs.mkdir(directory);
    await fs.symlink(path.resolve('node_modules'), path.join(directory, 'node_modules'));
    const configuration = {
        payload, home, parent, child, runtimeProfile, owner, stopRole, plan,
        fixtureModule: pathToFileURL(path.resolve('tests/controller/effect-fixture.mjs')).href,
        provider: model.provider, modelId: model.modelId, api: model.definition.api,
        models: model.definition.models, ready: path.join(directory, 'ready.json')
    };
    await fs.writeFile(path.join(directory, 'config.json'), JSON.stringify(configuration));
    await fs.writeFile(path.join(directory, 'scope.mjs'), 'export async function createScope(options){return globalThis.__allocatedPlannerScope(options)}');
    await fs.writeFile(path.join(directory, 'worker.mjs'), String.raw`import fs from 'node:fs/promises';import path from 'node:path';import{registerHooks}from'node:module';import{pathToFileURL}from'node:url';import{createAssistantMessageEventStream}from'@earendil-works/pi-ai/compat';const cfg=JSON.parse(await fs.readFile(process.argv[2],'utf8'));const keepAlive=setInterval(()=>{},1000);let c,read=0,plannerRead=false;process.env.TMPDIR=path.join(cfg.home,'artifacts');
 registerHooks({resolve(specifier,context,next){if(context.parentURL?.endsWith('/controller/change-core.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(new URL('./scope.mjs',import.meta.url).pathname).href,shortCircuit:true};return next(specifier,context);}});
 const publishReady=async value=>{const temporary=cfg.ready+'.pending';await fs.writeFile(temporary,JSON.stringify(value),{flag:'wx'});await fs.rename(temporary,cfg.ready);};
 globalThis.__allocatedPlannerScope=async options=>{const resolve=p=>{const file=path.resolve(options.workRoot,p);if(file!==options.workRoot&&!file.startsWith(options.workRoot+path.sep))throw Error('Outside owned scope');return file;};let closed=false;const scope={workspaceRoot:options.workRoot,containerId:'controlled-allocated-planner',validatePath:resolve,access:p=>fs.access(resolve(p)),mkdir:()=>{throw Error('No project write')},writeFile:()=>{throw Error('No project write')},exec:()=>{throw Error('No shell')},execute:()=>{throw Error('No check before interrupted plan')},close:async()=>{closed=true;return{state:'removed'}},readFile:async p=>{if(read===2){const cleanup=await scope.close();if(!closed||cleanup.state!=='removed')throw Error('Controlled scope cleanup not observed');const row=c.store.one("SELECT r.*,l.id launchId,l.data launchData FROM runs r JOIN role_launches l ON l.run=r.id WHERE r.work=? AND l.role=? AND l.status='RUNNING' ORDER BY r.rowid DESC LIMIT 1",cfg.child.workId,cfg.stopRole);if(!row)throw Error('Actual allocated planner unavailable');await publishReady({run:row,cleanup,scopeClosed:closed,method:'Controlled local scope explicitly closes after one actual completed native Read; process is stopped before a second tool completion or final/seal/settlement'});await new Promise(()=>{});}return fs.readFile(resolve(p),'utf8');}};globalThis.__allocatedPlannerCurrentScope=scope;return scope;};
 const {openController}=await import(pathToFileURL(path.join(cfg.payload,'dist/controller/index.js')).href);c=await openController({installationHome:cfg.home,runtimeProfile:cfg.runtimeProfile,interactionDelegation:{projectIds:['P'],maxAssignments:8}});
 const text=m=>typeof m?.content==='string'?m.content:(m?.content??[]).filter(p=>p.type==='text').map(p=>p.text).join(''),result=(messages,name)=>{const r=messages.findLast(m=>m.role==='toolResult'&&m.toolName===name);return r&&!r.isError?JSON.parse(text(r)):undefined;};
 const plannerModel=cfg.stopRole==='challenger'?(await import(cfg.fixtureModule)).scripted(()=>{throw Error('No ordinary producer in explicit C-interruption owner prefix')},({role,result})=>{if(role!=='planner')throw Error('Only actual planner may complete before interrupted challenger');result.plan=structuredClone(cfg.plan);result.plan.factualSources.push(cfg.owner.sourceId);}):null;
 const stopAfterRead=async()=>{const scope=globalThis.__allocatedPlannerCurrentScope,cleanup=await scope.close();if(cleanup.state!=='removed')throw Error('Controlled scope not observed closed');const row=c.store.one("SELECT r.*,l.id launchId,l.data launchData FROM runs r JOIN role_launches l ON l.run=r.id WHERE r.work=? AND l.role='challenger' AND l.status='RUNNING' ORDER BY r.rowid DESC LIMIT 1",cfg.child.workId);if(!row)throw Error('Actual allocated challenger unavailable');const completedPlanner=c.store.one("SELECT * FROM role_launches WHERE work=? AND epoch=? AND role='planner' AND status='COMPLETE' ORDER BY rowid DESC LIMIT 1",cfg.child.workId,row.epoch);if(!completedPlanner)throw Error('Actual complete same-epoch planner required');await publishReady({run:row,completedPlanner,plannerOutputs:c.store.all('SELECT * FROM role_outputs WHERE launch=? ORDER BY rowid',completedPlanner.id),plannerRun:c.store.one('SELECT * FROM runs WHERE id=?',completedPlanner.run),cleanup,scopeClosed:true,method:'Controlled local scope closes after actual challenger native Read toolResult; no next assistant message, completion census or final result'});};
 const producer={provider:cfg.provider,modelId:cfg.modelId,definition:{api:cfg.api,apiKey:'UNUSED',baseUrl:'http://unused.invalid',models:cfg.models,streamSimple(selected,context,options){const user=context.messages.find(m=>m.role==='user'),body=text(user);let tool;if(body.startsWith('Perform the assigned ')){const role=body.match(/assigned (\w+) task/)[1];if(cfg.stopRole==='challenger'&&role==='planner'){if(plannerRead)return plannerModel.definition.streamSimple(selected,context,options);plannerRead=true;tool={name:'read',arguments:{path:'consumer.cjs'}};}else{if(role!==cfg.stopRole)throw Error('Only actual declared interrupted producer may start');read++;if(cfg.stopRole==='challenger'&&read>1){const held=createAssistantMessageEventStream();void stopAfterRead().catch(error=>{fs.writeFile(cfg.ready+'.error',String(error)).finally(()=>process.exit(1));});return held;}tool={name:'read',arguments:{path:'consumer.cjs'}};}}else{const current=context.messages.slice(context.messages.findLastIndex(m=>m.role==='user')+1),status=result(current,'conversation_status'),accepted=result(current,'conversation_assign');if(!status)tool={name:'conversation_status',arguments:{conversationId:cfg.child.conversationId}};else if(!accepted){const route=status.assignments.find(a=>a.assignmentId===cfg.child.assignmentId)?.reentry;if(!route)throw Error('Exact current original reentry unavailable');const{tool:kind,nextAction,...operands}=route;tool={name:kind,arguments:{...operands,resultDependency:true,instructions:'Continue the exact original owner target '+cfg.owner.sourceId+'; independently assess its held scope and current historical BASE duty.'}};}else tool={name:'conversation_wait',arguments:accepted.wait};}const stream=createAssistantMessageEventStream(),message={role:'assistant',content:[{type:'toolCall',id:'native-read-'+Date.now()+'-'+read,...tool}],api:selected.api,provider:selected.provider,model:selected.id,usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'toolUse',timestamp:Date.now()};queueMicrotask(()=>{stream.push({type:'done',reason:'toolUse',message});stream.end(message)});return stream;}}};
 if(cfg.stopRole==='challenger')await c.driveChange({workId:cfg.child.workId,model:producer,maximumSteps:1});else{await c.queueConversationInput({conversationId:cfg.parent,expectedGeneration:c.inspectConversation(cfg.parent).generation,mode:'idle',text:'Continue the original owner target through exact original assignment and wait; this is a controlled allocated planner interruption fixture.'});await c.runConversation({conversationId:cfg.parent,model:producer});await c.ordinary.drain();}throw Error('Interrupted declared producer unexpectedly completed');`);
    const abort = new AbortController(),
        groups = new Set(),
        invocations = [],
        run = installationProcessRunner({
            root: directory,
            env: { ...process.env, TMPDIR: path.join(home, 'artifacts') },
            groups,
            invocations,
            signal: abort.signal,
            cwd: directory
        });
    let finished = false;
    const guard = process.env.GITJIG_UI_MODULE_GUARD;
    const running = run(process.execPath, [...(guard ? ['--import', guard] : []), path.join(directory, 'worker.mjs'), path.join(directory, 'config.json')], 'allocated-planner', { timeout: 20000 }).finally(() => { finished = true; });
    running.catch(() => {});
    let ready;
    try {
        for (let i = 0; i < 400 && !finished; i++) {
            try {
                ready = JSON.parse(await fs.readFile(configuration.ready, 'utf8'));
                break;
            }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.ok(ready, 'Actual allocated Read interruption boundary unavailable: ' + JSON.stringify(invocations));
    } finally {
        abort.abort(Error('Owned controlled hard host interruption after readiness observation'));
        if (ready) await assert.rejects(running); else await running.catch(() => {});
        assert.equal(groups.size, 0);
    }
    assert.equal(invocations[0].aborted, true);
    assert.equal(ready.scopeClosed, true);
    assert.equal(ready.cleanup.state, 'removed');
    t.diagnostic('Retained allocated-' + stopRole + ' hard interruption ' + directory);
    return { ready, invocation: invocations[0], directory };
}

// Aggregate includes direct14, full repeated15, a subsequent15 predecessor and
// the original two allocated native interruption/cold-recovery obligations.
test('public criteria refresh qualifies original BASE through direct14 and repeated15 with cold current-plan reads', { timeout: 540_000 }, async t => {
    const root = await temporaryDirectory('historical-baseline-refresh'),
        payload = path.join(root, 'payload'),
        home = path.join(root, 'home'),
        source = path.join(root, 'source');
    let passed = false, allocatedProofComplete = false;
    await copyCriteriaPayload(payload);
    const shim = path.join(root, 'scope.mjs');
    await fs.writeFile(shim, 'export async function createScope(options){return globalThis.__historicalBaselineScope(options)}');
    registerHooks({
        resolve(specifier, context, next) {
            if (context.parentURL?.endsWith('/controller/change-core.js') && specifier.endsWith('/execution/container-scope.js')) return { url: pathToFileURL(shim).href, shortCircuit: true };
            return next(specifier, context);
        }
    });
    globalThis.__historicalBaselineScope = async options => {
        const resolve = p => {
            const file = path.resolve(options.workRoot, p);
            assert.ok(file === options.workRoot || file.startsWith(options.workRoot + path.sep));
            return file
        };
        return {
            workspaceRoot: options.workRoot, containerId: 'controlled-historical-baseline',
            validatePath: resolve, readFile: p => fs.readFile(resolve(p), 'utf8'),
            access: p => fs.access(resolve(p)),
            writeFile: async (p, text) => {
                assert.equal(options.readOnlyWork, false);
                await fs.writeFile(resolve(p), text);
            },
            mkdir: async p => {
                assert.equal(options.readOnlyWork, false);
                await fs.mkdir(resolve(p), { recursive: true });
            },
            exec: () => assert.fail('No model shell command'),
            execute: async (command, settings) => {
                const out = await promisify(execFile)('/bin/bash', ['-lc', command], {
                    cwd: options.workRoot,
                    env: { ...process.env, GITJIG_HISTORICAL_INPUT: options.inputRoot },
                    timeout: settings.timeoutMs,
                    maxBuffer: 1048576,
                    signal: settings.signal
                });
                return { exitCode: 0, stdout: out.stdout, stderr: out.stderr };
            },
            close: async () => ({ state: 'removed' })
        };
    };
    const { openController } = await import(pathToFileURL(path.join(payload, 'dist/controller/index.js')).href);
    const { hash } = await import(pathToFileURL(path.join(payload, 'dist/controller/change-files.js')).href);
    let c = await openController({ installationHome: home, runtimeProfile });
    const priorTmp = process.env.TMPDIR;
    process.env.TMPDIR = path.join(home, 'artifacts');
    t.after(async () => {
        await c.close();
        delete globalThis.__historicalBaselineScope;
        if (priorTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = priorTmp;
        if (passed && process.env.GITJIG_RETAIN_RECOVERY_PROOF !== '1') await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained actual historical BASE refresh ' + root);
    });
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=value=>{if(typeof value!=="number")throw new TypeError("number required");return value};\n');
    await fs.writeFile(path.join(source, 'owner.txt'), 'Preserve original before-editor duty and the exact owner requirement.\n');
    await fs.writeFile(path.join(source, 'checker.cjs'), checker(false));
    await fs.writeFile(path.join(source, 'baseline-checker.cjs'), checker(true));
    await fs.writeFile(path.join(source, 'baseline-context.txt'), 'A genuine BASE reviewer source duty first accepted under CURRENT criteria.\n');
    await c.registerProject({ id: 'P', sourceRoot: source });
    const conversation = c.createConversation({ projectId: 'P' }).conversationId;
    // Hold only the initial host drive so the public owner entry commits capture
    // before controlled native development below. It dispatches no setup model.
    const initialDrive = c.changes.drive;
    c.changes.drive = async options => c.inspectChange(options.workId);
    let begun;
    try {
        begun = await c.startConversationChange({
            projectId: 'P',
            conversationId: conversation,
            expectedGeneration: c.inspectConversation(conversation).generation,
            expectedModelRevision: c.getConversationModelChoice(conversation).revision,
            request: 'Observe original BASE before editing; increment valid numbers and reject invalid input',
            executionLimit: 40,
            model: scripted(() => assert.fail('No capture setup provider'))
        });
    } finally { c.changes.drive = initialDrive; }
    const id = begun.workId;
    let v14Calls = 0, sourceFitCalls = 0, dropCurrentDuty = false, latestCurrentDutySupplied = false, supersessionDelivered;
    const stages = new Set();
    const rawModel = scripted(() => assert.fail('No ordinary producer'), ({ role, body, result }) => {
        if (role === 'planner') {
            result.plan = ownedPlan(body.context.ownerSource);
            if ([14, 15].includes(body.context.planningVerificationProfile?.version) && !dropCurrentDuty) {
                result.plan.verification.requiredPaths.push('baseline-context.txt');
                result.plan.verification.reviewRoles[0].requiredPaths.push('baseline-context.txt');
            }
        }
        if (body.context.retainedBaselineDuties?.latestAcceptedBaseReviewDuties) {
            const supplied = body.context.retainedBaselineDuties.latestAcceptedBaseReviewDuties;
            assert.ok(supplied.duties.some(duty => duty.reviewers.some(reviewer => reviewer.requiredPaths.includes('baseline-context.txt'))));
            latestCurrentDutySupplied = true;
        }
        if (role === 'adjudicator') for (const decision of result.inputDecisions ?? []) {
            decision.requirementIds = body.context.sourceFitReferences?.requirementIds?.includes('scope') ? ['scope'] : [];
            decision.impact = 'explanation';
            decision.reason = 'Preserve the exact existing task requirements and BASE duty under current owned criteria';
        }
        if (role === 'adjudicator' && body.context.sourceFitReferences?.inputs?.length) {
            sourceFitCalls++;
            assert.equal(body.context.workflowCriteria.version, 4, 'The exact prior/current carrier must be delivered to the actual input-fit receiver');
        }
        if (role === 'adjudicator' && body.context.stage === 'planning-adjudication' && body.context.supersededUnadoptedCriteria)
            supersessionDelivered = body.context.supersededUnadoptedCriteria;
        if ([14, 15].includes(body.context.planningVerificationProfile?.version)) {
            v14Calls++;
            stages.add(body.context.stage);
            const input = body.context.historicalBaselineInput;
            assert.equal(input.version, body.context.planningVerificationProfile.version === 14 ? 1 : 2);
            assert.equal(input.workId, id);
            assert.equal(input.base.versionId, begun.baseVersion);
            assert.ok(input.witnesses.length);
            assert.equal(input.witnesses[0].observation.assertions[0].passed, true);
            if (role === 'adjudicator') {
                const refresh = body.context.criteriaRefresh;
                result.criteriaDecision = {
                    sourceId: refresh.sourceId,
                    fromContractsVersion: refresh.fromContractsVersion,
                    toContractsVersion: refresh.toContractsVersion,
                    verdict: 'adopt',
                    reason: 'Controlled independent comparison preserves every original BASE fact; current candidate checks/review remain required'
                };
                result.historicalBaselineDecision = fixtureHistoricalBaselineDecision(
                    body.context,
                    'compatible',
                    'Controlled independent complete old/current criteria comparison; no new budget fact is claimed from old BASE'
                );
                if (!dropCurrentDuty) {
                    result.acceptedPlan = structuredClone(body.context.planProposal);
                    for (const paths of [result.acceptedPlan.verification.requiredPaths, result.acceptedPlan.verification.reviewRoles[0].requiredPaths]) if (!paths.includes('baseline-context.txt')) paths.push('baseline-context.txt');
                }
            }
        }
    });
    // Declared controlled capacity for the three bounded definitions and their
    // actual Read transcript; no live-provider capacity or route is changed.
    rawModel.definition.models[0].contextWindow = 2_000_000;
    const original = rawModel.definition.streamSimple, originalReads = new Map(), originalRuleReadLaunches = new Set(), model = {
        ...rawModel, definition: {
            ...rawModel.definition, streamSimple(selected, context, options) {
                const stream = createAssistantMessageEventStream(),
                    user = context.messages.find(m => m.role === 'user'),
                    text = typeof user.content === 'string' ? user.content : user.content.filter(p => p.type === 'text').map(p => p.text).join(''),
                    wire = JSON.parse(text.split('\n')[1]),
                    body = readFixtureMetadataContext(wire.context),
                    view = body.historicalOriginalCriteria;
                if (view) {
                    const reads = view.catalogue.filter(record => record.delivery === 'read').flatMap(record => Array.from({ length: Math.ceil((record.lastLine - record.firstLine + 1) / 40) }, (_, index) => ({
                        path: view.manifest.path,
                        offset: record.firstLine + index * 40,
                        limit: Math.min(40, record.lastLine - record.firstLine + 1 - index * 40)
                    }))),
                        index = originalReads.get(text) ?? 0;
                    if (index < reads.length) {
                        const batch = fixtureSourceReadBatch(reads, index);
                        originalReads.set(text, batch.nextOffset);
                        originalRuleReadLaunches.add(view.manifest.id);
                        const message = {
                            role: 'assistant',
                            content: fixtureToolCallContent({ tools: batch.tools }, 'original-rules-' + index),
                            api: selected.api,
                            provider: selected.provider,
                            model: selected.id,
                            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                            stopReason: 'toolUse',
                            timestamp: Date.now()
                        };
                        queueMicrotask(() => {
                            stream.push({ type: 'done', reason: 'toolUse', message });
                            stream.end(message);
                        });
                        return stream;
                    }
                }
                void (async () => {
                    const message = await original.call(rawModel.definition, selected, context, options).result();
                    for (const part of message.content) if (part.type === 'toolCall' && part.name === 'write') part.arguments.content = increment;
                    stream.push({ type: 'done', reason: message.stopReason, message });
                    stream.end(message);
                })();
                return stream;
            }
        }
    };
    const initial = await c.driveChange({ workId: id, model, maximumSteps: 3 });
    assert.equal(initial.recordedPhase, 'CHECKED', JSON.stringify(initial.blocked));
    assert.ok(initial.candidateVersion);
    const candidate = initial.candidateVersion,
        oldPlan = initial.planVersion,
        oldContracts = c.changeCore.row(id).data.contractsVersion;
    const receipts = c.store.all("SELECT * FROM check_runs WHERE work=? AND status='baseline-observed'", id);
    assert.equal(receipts.length, 1);
    const receipt = receipts[0],
        oldRun = c.store.one('SELECT * FROM runs WHERE id=?', receipt.run),
        oldPlanRow = c.store.one('SELECT * FROM change_versions WHERE id=?', oldPlan),
        oldJudge = c.changeCore.version(oldPlan).data.decisionLaunch,
        oldOutput = c.store.one("SELECT * FROM role_outputs WHERE launch=? AND status='usable'", oldJudge);
    assert.ok(JSON.parse(c.store.one('SELECT data FROM runs WHERE id=(SELECT run FROM role_launches WHERE id=?)', oldJudge).data).nativeCheckpoint);
    const budgets = c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', id),
        workSource = c.store.one('SELECT source FROM works WHERE id=?', id).source;
    await fs.appendFile(
        path.join(payload, 'PRINCIPLES.md'),
        '\nOwned prospective clarification: development episodes preserve original evidence and current independent review.\n'
    );
    const protect = () => c.setProjectProtection({ projectId: 'P', expectedRevision: c.inspectProjectProtection('P').revision, protectedPaths: [] });
    assert.equal(c.inspectChangeCriteriaRefresh(id).eligible, true);
    await protect();
    await c.cancelWork({ workId: id });
    const stoppedReview = c.inspectChangeCriteriaRefresh(id);
    assert.equal(stoppedReview.eligible, true, JSON.stringify(stoppedReview.holds));
    const policy = await protect();
    const event = c.store.one('SELECT origin FROM sources WHERE id=?', policy.sourceEventId);
    const altered = JSON.parse(event.origin);
    delete altered.cancelledOwners[id].digest;
    c.store.run('UPDATE sources SET origin=? WHERE id=?', JSON.stringify(altered), policy.sourceEventId);
    assert.ok(c.inspectChangeCriteriaRefresh(id).holds.includes('work-state'));
    c.store.run('UPDATE sources SET origin=? WHERE id=?', event.origin, policy.sourceEventId);
    const inspected = c.inspectChangeCriteriaRefresh(id);
    assert.equal(inspected.eligible, true);
    assert.equal(inspected.cancellationSourceId, stoppedReview.cancellationSourceId);
    await assert.rejects(c.refreshChangeCriteria({ workId: id, expectedEpoch: inspected.epoch, expectedFingerprint: stoppedReview.fingerprint,
        reason: 'Approval from the preceding policy cannot follow the same cancellation' }), /changed/);
    const refreshed = await c.refreshChangeCriteria({
        workId: id,
        expectedEpoch: inspected.epoch,
        expectedFingerprint: inspected.fingerprint,
        reason: 'Explicit controlled owner adopts current criteria with qualified historical evidence'
    });
    assert.equal(refreshed.workId, id);
    assert.equal(refreshed.state, 'CANCELLED');
    assert.equal(refreshed.candidateVersion, candidate);
    assert.equal(refreshed.baseVersion, begun.baseVersion);
    assert.equal(refreshed.planVersion, null);
    assert.notEqual(c.changeCore.row(id).data.contractsVersion, oldContracts);
    assert.deepEqual(c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', id), budgets);
    const refresh = c.changeCore.row(id).data.criteriaRefresh,
        origin = JSON.parse(c.store.one('SELECT origin FROM sources WHERE id=?', refresh.sourceId).origin);
    assert.ok(origin.historicalBaselineSelection, 'Only actual public refresh can capture this prior-selection proof');
    assert.equal(c.changeCore.verificationSupport(id).capability.version, 14);
    await c.queueConversationInput({
        conversationId: conversation,
        expectedGeneration: c.inspectConversation(conversation).generation,
        text: 'Retain the same owner requirements and exact original BASE observation while adopting the current workflow criteria.',
        mode: 'idle'
    });
    const beforeRuns = c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?', id).n,
        readWork = observeHistoricalReadWork(c.changeCore);
    let adopted;
    try { adopted = await c.driveChange({ workId: id, model, maximumSteps: 1 }); } finally { readWork.restore(); }
    t.diagnostic(JSON.stringify({ actualNativeHistoricalReadWork: readWork.assertObserved() }));
    assert.equal(adopted.phase, 'PLAN_READY', JSON.stringify(adopted.blocked));
    assert.equal(adopted.candidateVersion, candidate);
    assert.ok(v14Calls >= 3);
    assert.ok(stages.has('planning-adjudication'));
    assert.equal(sourceFitCalls, 1);
    const plan = c.changeCore.version(adopted.planVersion), carry = plan.data.historicalBaselineCarry;
    assert.equal(carry.version, 1);
    assert.equal(carry.decision.verdict, 'compatible');
    assert.equal(carry.input.original.contractsVersion, oldContracts);
    assert.equal(carry.input.previous.planVersion, oldPlan);
    assert.ok(c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?', id).n > beforeRuns);
    assert.equal(c.changeCore.baselineReceipt(id, plan.data.plan.verification.checks.find(check => check.id === 'base-check')).id, receipt.id);
    assert.doesNotThrow(() => c.changeCore.assertEditingVerification(id));
    assert.deepEqual(c.store.one('SELECT * FROM check_runs WHERE id=?', receipt.id), receipt);
    assert.deepEqual(c.store.one('SELECT * FROM runs WHERE id=?', oldRun.id), oldRun);
    assert.deepEqual(c.store.one('SELECT * FROM change_versions WHERE id=?', oldPlan), oldPlanRow);
    assert.deepEqual(c.store.one('SELECT * FROM role_outputs WHERE id=?', oldOutput.id), oldOutput);
    assert.equal(c.store.one('SELECT source FROM works WHERE id=?', id).source, workSource);
    assert.equal(c.store.one("SELECT COUNT(*) AS n FROM check_runs WHERE work=? AND status='baseline-observed'", id).n, 1);
    assert.equal(adopted.reviewReady, false, 'Fresh current checks/review are not supplied by historical carry');
    const judge = c.store.one('SELECT * FROM role_launches WHERE id=?', plan.data.decisionLaunch),
        judgment = c.store.one("SELECT * FROM role_outputs WHERE launch=? AND status='usable'", judge.id);
    const mutations = [
        () => {
            const data = JSON.parse(receipt.data);
            data.actual.stdout = '{}';
            c.store.run('UPDATE check_runs SET data=? WHERE id=?', JSON.stringify(data), receipt.id);
        },
        () => c.store.run('UPDATE role_outputs SET raw=? WHERE id=?', '{}', oldOutput.id),
        () => {
            const data = JSON.parse(plan.data ? JSON.stringify(plan.data) : '{}');
            delete data.historicalBaselineCarry;
            c.store.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify(data), plan.id);
        },
        () => {
            const data = JSON.parse(judge.data);
            delete data.historicalBaselineInput;
            delete data.planningVerificationProfile;
            c.store.run('UPDATE role_launches SET data=? WHERE id=?', JSON.stringify(data), judge.id);
        },
        () => c.store.run('UPDATE role_outputs SET raw=? WHERE id=?', '{}', judgment.id)
    ];
    for (const mutate of mutations) {
        const rollback = Error('rollback original-evidence negative');
        try {
            c.store.tx(() => {
                mutate();
                assert.throws(() => c.changeCore.assertEditingVerification(id), 'Changed/missing old/new native/raw/carry cannot authorize authoring');
                throw rollback;
            });
        } catch (error) { if (error !== rollback) throw error; }
    }
    await c.close();
    c = await openController({ installationHome: home, runtimeProfile });
    assert.equal(c.changeCore.verificationSupport(id).capability.version, 14);
    assert.equal(c.changeCore.baselineReceipt(id, plan.data.plan.verification.checks.find(check => check.id === 'base-check')).id, receipt.id);
    assert.equal(c.inspectChange(id).candidateVersion, candidate);
    assert.equal(c.inspectChange(id).reviewReady, false);
    assert.equal(hash(c.store.one('SELECT * FROM check_runs WHERE id=?', receipt.id)), hash(receipt));
    // H1: the fixed pre-refresh basis never contained this real mandatory BASE
    // review path. Its later native CURRENT adoption must still survive replanning.
    const omitted = structuredClone(plan.data.plan);
    omitted.verification.requiredPaths = omitted.verification.requiredPaths.filter(value => value !== 'baseline-context.txt');
    omitted.verification.reviewRoles[0].requiredPaths = omitted.verification.reviewRoles[0].requiredPaths.filter(value => value !== 'baseline-context.txt');
    assert.throws(() => c.changeCore.planningValid(omitted, id, c.changeCore.verificationSupport(id).capability), /Original BASE reviewer source duties were removed/);
    const adoptedRows = c.store.all("SELECT * FROM change_versions WHERE work=? AND kind='plan' ORDER BY rowid", id),
        beforeReplanBudgets = c.inspectChange(id);
    dropCurrentDuty = true;
    const refused = await c.planChange({ workId: id, model });
    assert.equal(refused.phase, 'BLOCKED');
    assert.ok(refused.blocked.some(reason => reason.includes('Original BASE reviewer source duties were removed')));
    assert.equal(refused.planVersion, plan.id);
    assert.equal(refused.candidateVersion, candidate);
    assert.ok(latestCurrentDutySupplied, 'P/C/J must receive the actual latest mandatory BASE reviewer duty');
    assert.deepEqual(
        c.store.all("SELECT * FROM change_versions WHERE work=? AND kind='plan' ORDER BY rowid", id),
        adoptedRows,
        'An omitted current duty cannot become a newly accepted plan'
    );
    assert.ok(refused.execution.consumed > beforeReplanBudgets.execution.consumed);
    assert.equal(refused.execution.reserved, 0);
    assert.equal(refused.resolution.reserved, 0);
    assert.doesNotThrow(() => c.changeCore.assertEditingVerification(id), 'The previous sound adopted plan is retained, never rewritten as the rejected proposal');
    dropCurrentDuty = false;
    const preserved = await c.planChange({ workId: id, model });
    assert.equal(preserved.phase, 'PLAN_READY', JSON.stringify(preserved.blocked));
    assert.notEqual(preserved.planVersion, plan.id);
    assert.equal(preserved.candidateVersion, candidate);
    assert.equal(c.changeCore.row(id).data.criteriaRefresh, null, 'No second owner refresh/source is fabricated for same-current replanning');
    assert.deepEqual(
        c.changeCore.version(preserved.planVersion).data.historicalBaselineCarry.input,
        carry.input,
        'The historical original/PRE-refresh basis stays literal'
    );
    assert.doesNotThrow(() => c.changeCore.assertEditingVerification(id));
    await c.close();
    c = await openController({ installationHome: home, runtimeProfile });
    assert.equal(c.inspectChange(id).planVersion, preserved.planVersion);
    assert.doesNotThrow(() => c.changeCore.assertEditingVerification(id), 'Cold author admission must preserve the authenticated actual CURRENT predecessor duty');
    // A retained completed candidate needs a second explicit owner update when
    // gitjig's own workflow rules change again. Original BASE facts keep their own
    // rules; the latest accepted current plan is a different historical premise.
    await fs.appendFile(
        path.join(payload, 'PRINCIPLES.md'),
        '\nA second owner-selected clarification requires a fresh independent judgment of the same authentic original BASE facts.\n'
    );
    const secondCriteriaReview = c.inspectChangeCriteriaRefresh(id);
    assert.equal(
        secondCriteriaReview.eligible,
        true,
        'An authenticated original BASE and latest adopted current plan must permit a second explicit owner transition: ' + JSON.stringify(secondCriteriaReview.holds)
    );
    const beforeSecond = c.inspectChange(id),
        priorRows = Object.fromEntries(['check_runs', 'change_versions', 'role_outputs'].map(table => [
            table,
            c.store.all('SELECT * FROM ' + table + ' WHERE ' + (table === 'role_outputs' ? 'launch IN(SELECT id FROM role_launches WHERE work=?)' : 'work=?'), id)
        ]));
    await c.refreshChangeCriteria({
        workId: id,
        expectedEpoch: secondCriteriaReview.epoch,
        expectedFingerprint: secondCriteriaReview.fingerprint,
        reason: 'Explicit second owner-selected criteria transition retains original facts and latest mandatory duties; require fresh direct applicability judgment'
    });
    assert.equal(c.changeCore.verificationSupport(id).capability.version, 15);
    const secondInput = c.changeCore.historicalBaselineInput(id);
    assert.equal(secondInput.version, 2);
    assert.equal(secondInput.originalCriteria.versionId, oldContracts);
    assert.equal(secondInput.previous.planVersion, preserved.planVersion);
    assert.notEqual(secondInput.original.contractsVersion, secondInput.previous.contractsVersion);
    const repeated = await c.driveChange({ workId: id, model });
    assert.equal(repeated.reviewReady, true, JSON.stringify(repeated.blocked));
    assert.equal(c.changeCore.version(repeated.planVersion).data.historicalBaselineCarry.version, 2);
    assert.ok(originalRuleReadLaunches.size >= 3, 'Original rules must reach actual indexed native Read for P/C/J');
    assert.equal(
        c.changeCore.baselineReceipt(id, c.changeCore.version(repeated.planVersion).data.plan.verification.checks.find(check => check.id === 'base-check')).id,
        receipt.id
    );
    assert.ok(repeated.execution.consumed > beforeSecond.execution.consumed);
    for (const [table, rows] of Object.entries(priorRows)) for (const row of rows) assert.deepEqual(c.store.one('SELECT * FROM ' + table + ' WHERE id=?', row.id), row, 'Previous actual evidence changed: ' + table);
    await c.close();
    c = await openController({ installationHome: home, runtimeProfile });
    assert.equal(c.inspectChange(id).reviewReady, true);
    assert.doesNotThrow(() => c.changeCore.assertEditingVerification(id));
    const repeatedPlan = c.changeCore.version(repeated.planVersion),
        repeatedJudge = c.store.one('SELECT * FROM role_launches WHERE id=?', repeatedPlan.data.decisionLaunch),
        repeatedCarry = repeatedPlan.data.historicalBaselineCarry,
        oldRefreshSource = c.store.one('SELECT * FROM sources WHERE id=?', repeatedCarry.input.refresh.sourceId);
    const repeatedOmitted = structuredClone(repeatedPlan.data.plan);
    repeatedOmitted.verification.requiredPaths = repeatedOmitted.verification.requiredPaths.filter(p => p !== 'baseline-context.txt');
    repeatedOmitted.verification.reviewRoles[0].requiredPaths = repeatedOmitted.verification.reviewRoles[0].requiredPaths.filter(p => p !== 'baseline-context.txt');
    assert.throws(() => c.changeCore.planningValid(repeatedOmitted, id, c.changeCore.verificationSupport(id).capability), /Original BASE reviewer source duties were removed/);
    const mutations15 = [
        () => {
            const data = structuredClone(repeatedPlan.data);
            delete data.historicalBaselineCarry;
            c.store.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify(data), repeatedPlan.id);
        },
        () => {
            const data = structuredClone(repeatedPlan.data);
            data.historicalBaselineCarry.input.previousCarry.carryHash = 'f'.repeat(64);
            c.store.run('UPDATE change_versions SET data=? WHERE id=?', JSON.stringify(data), repeatedPlan.id);
        },
        () => {
            const data = JSON.parse(repeatedJudge.data);
            delete data.planningVerificationProfile;
            c.store.run('UPDATE role_launches SET data=? WHERE id=?', JSON.stringify(data), repeatedJudge.id);
        },
        () => {
            const data = JSON.parse(repeatedJudge.data);
            delete data.historicalOriginalCriteriaOperating;
            c.store.run('UPDATE role_launches SET data=? WHERE id=?', JSON.stringify(data), repeatedJudge.id);
        },
        () => {
            const origin = JSON.parse(oldRefreshSource.origin);
            origin.historicalBaselineSelection.originalCriteria.digest = 'f'.repeat(64);
            c.store.run('UPDATE sources SET origin=? WHERE id=?', JSON.stringify(origin), oldRefreshSource.id);
        },
        () => {
            const data = JSON.parse(receipt.data);
            data.actual.stdout = '{}';
            c.store.run('UPDATE check_runs SET data=? WHERE id=?', JSON.stringify(data), receipt.id);
        },
    ];
    for (const mutate of mutations15) {
        const rollback = Error('Rollback controlled prospective15 adversary');
        assert.throws(() => c.store.tx(() => {
            mutate();
            assert.throws(() => c.changeCore.assertEditingVerification(id), 'Missing, altered or downgraded facts/native/carry/rules cannot authorize current editing');
            throw rollback;
        }), error => error === rollback);
    }
    // The same rule must accept a grammar15 predecessor rather than introducing
    // a new arbitrary two-transition ceiling. This third transition is metadata
    // plus fresh P/C/J, preserving the same original witness and actual carry2.
    await fs.appendFile(
        path.join(payload, 'PRINCIPLES.md'),
        '\nThird explicit clarification preserves the same original observation and complete latest mandatory duties.\n'
    );
    const rollbackDiagnostic = Error('Rollback controlled retained-carry diagnosis');
    assert.throws(() => c.store.tx(() => {
        mutations15[0]();
        const held = c.inspectChangeCriteriaRefresh(id);
        assert.equal(held.eligible, false);
        assert.ok(held.holds.includes('historical-base-unavailable'));
        assert.match(held.historicalBaseDiagnostic, /historical BASE|BASE/);
        throw rollbackDiagnostic;
    }), error => error === rollbackDiagnostic);
    const thirdReview = c.inspectChangeCriteriaRefresh(id);
    assert.equal(thirdReview.eligible, true, JSON.stringify(thirdReview.holds));
    await c.refreshChangeCriteria({
        workId: id,
        expectedEpoch: thirdReview.epoch,
        expectedFingerprint: thirdReview.fingerprint,
        reason: 'Explicit third transition directly requalifies original facts; no transitive standing or copied history'
    });
    const third = await c.planChange({ workId: id, model });
    assert.equal(third.phase, 'PLAN_READY', JSON.stringify(third.blocked));
    assert.equal(c.changeCore.historicalBaselineInput(id).version, 2);
    assert.equal(
        c.changeCore.baselineReceipt(id, c.changeCore.version(third.planVersion).data.plan.verification.checks.find(check => check.id === 'base-check')).id,
        receipt.id
    );
    await t.test('a late role receipt refuses before runtime and the owner can still supersede its unadopted criteria after cancellation', async () => {
        const adoptedCriteria = c.changeCore.row(id).data.contractsVersion;
        await fs.appendFile(path.join(payload, 'PRINCIPLES.md'), '\nControlled rules selected for a planning attempt that will stop before Native.\n');
        const first = c.inspectChangeCriteriaRefresh(id);
        assert.equal(first.eligible, true);
        await c.refreshChangeCriteria({
            workId: id,
            expectedEpoch: first.epoch,
            expectedFingerprint: first.fingerprint,
            reason: 'Select rules for a controlled late input refusal'
        });
        const pending = c.changeCore.row(id).data.criteriaRefresh,
            displaced = c.store.one('SELECT * FROM change_versions WHERE id=?', pending.toContractsVersion),
            owner = c.store.one('SELECT * FROM sources WHERE id=?', pending.sourceId);
        const rules = path.join(payload, 'PRINCIPLES.md'), selected = await fs.readFile(rules);
        await protect();
        await fs.appendFile(rules, '\nAnother update before any planning attempt.\n');
        const assertUnattempted = () => {
            const review = c.inspectChangeCriteriaRefresh(id);
            assert.equal(review.eligible, false);
            assert.match(review.historicalBaseDiagnostic, /No stopped planning attempt/);
            assert.equal(review.supersededUnadoptedCriteria, undefined);
        };
        assertUnattempted();
        const rollback = Error('Restore the current checkpoint after checking historical policy-only and admission holds');
        assert.throws(() => c.store.tx(() => {
            c.store.run("UPDATE change_state SET phase='BLOCKED' WHERE work=?", id);
            assertUnattempted();
            c.store.run("UPDATE change_state SET data=json_remove(data,'$.protectionChange') WHERE work=?", id);
            c.store.run("UPDATE works SET state='ACTIVE' WHERE id=?", id);
            assertUnattempted();
            throw rollback;
        }), error => error === rollback);
        await fs.writeFile(rules, selected);
        const originalCapture = c.changeCore.captureDiagnosticInput;
        c.changeCore.captureDiagnosticInput = async function(...args) {
            const bundle = args[2], maximum = bundle.context.rolePromptAdmission.maximumBytes;
            // Calibrate the controlled frame to just below the byte guard without
            // inflating the separately bounded diagnostic or context codecs. Only the
            // real late receipt crosses the boundary. No padded frame may be sent.
            const pad = { controlledFramePadding: '' };
            bundle.requirements = [...bundle.requirements, pad];
            const bytes = () => Buffer.byteLength(roleFraming('adjudicator', bundle).prompt);
            pad.controlledFramePadding = 'x'.repeat(maximum - bytes() - 64);
            assert.equal(bytes(), maximum - 64);
            assert.equal(bundle.context.producerDiagnosticReceipt, undefined);
            await originalCapture.apply(this, args);
            assert.ok(bundle.context.producerDiagnosticReceipt.receiptHash);
        };
        let stopped;
        try { stopped = await c.driveChange({ workId: id, model, maximumSteps: 1 }); } finally { c.changeCore.captureDiagnosticInput = originalCapture; }
        assert.equal(stopped.recordedPhase, 'BLOCKED');
        assert.equal(stopped.planVersion, null);
        assert.equal(stopped.candidateVersion, third.candidateVersion);
        const launch = c.store.one("SELECT * FROM role_launches WHERE work=? ORDER BY rowid DESC LIMIT 1", id),
            run = c.store.one('SELECT * FROM runs WHERE id=?', launch.run),
            output = c.store.one('SELECT * FROM role_outputs WHERE launch=?', launch.id);
        assert.equal(JSON.parse(launch.data).stage, 'planning-adjudication');
        assert.equal(launch.status, 'UNUSABLE');
        assert.equal(run.phase, 'SETTLED');
        assert.equal(run.reservation, 'consumed');
        assert.equal(c.store.one('SELECT id FROM capacity_leases WHERE run=?', run.id), undefined);
        assert.equal(JSON.parse(run.data).cleanup, 'not-allocated');
        assert.equal(JSON.parse(output.data).providerRequests, 0);
        assert.equal(JSON.parse(output.data).historyRef, null);
        assert.match(JSON.parse(output.data).issues.join(), /exceeding the captured/);
        await fs.appendFile(path.join(payload, 'PRINCIPLES.md'), '\nControlled replacement rules for fresh adoption after the original planning stop.\n');
        const next = c.inspectChangeCriteriaRefresh(id);
        assert.equal(next.eligible, true, JSON.stringify(next.holds));
        assert.equal(next.fromContractsVersion, displaced.id);
        assert.equal(next.supersededUnadoptedCriteria.adoptionBasisVersionId, adoptedCriteria);
        const rollbackSettlement = Error('Rollback controlled unresolved original settlement');
        const unsettled = [
            () => c.store.run("UPDATE runs SET reservation='reserved' WHERE id=?", run.id),
            () => c.store.run("UPDATE runs SET data=json_set(data,'$.cleanup','quarantined-unconfirmed') WHERE id=?", run.id),
            () => c.store.run("UPDATE budgets SET reserved=1 WHERE lineage=(SELECT lineage FROM works WHERE id=?) AND kind='execution'", id),
        ];
        for (const changeSettlement of unsettled) assert.throws(() => c.store.tx(() => {
            changeSettlement();
            const view = c.inspectChangeCriteriaRefresh(id);
            assert.equal(view.eligible, false);
            assert.match(view.historicalBaseDiagnostic, /has not settled/);
            assert.equal(view.supersededUnadoptedCriteria, undefined);
            throw rollbackSettlement;
        }), error => error === rollbackSettlement);
        assert.equal(c.inspectChangeCriteriaRefresh(id).fingerprint, next.fingerprint);
        await assert.rejects(c.refreshChangeCriteria({ workId: id, reason: 'Cannot supersede without exact owner review' }), /review the displaced/i);
        assert.equal(c.changeCore.row(id).data.contractsVersion, displaced.id);
        const failure = c.changeCore.row(id).data.blocked;
        await protect();
        assert.deepEqual(c.changeCore.row(id).data.blocked, failure);
        const interrupted = c.inspectChangeCriteriaRefresh(id);
        assert.equal(interrupted.state, 'INTERRUPTED');
        assert.equal(interrupted.eligible, true, JSON.stringify(interrupted.holds));
        assert.deepEqual(interrupted.supersededUnadoptedCriteria, next.supersededUnadoptedCriteria);
        await c.cancelWork({ workId: id, expectedEpoch: interrupted.epoch });
        const stoppedReview = c.inspectChangeCriteriaRefresh(id);
        assert.equal(stoppedReview.eligible, true, JSON.stringify(stoppedReview.holds));
        assert.notEqual(stoppedReview.fingerprint, interrupted.fingerprint);
        assert.deepEqual(stoppedReview.supersededUnadoptedCriteria, next.supersededUnadoptedCriteria);
        await c.refreshChangeCriteria({
            workId: id,
            expectedEpoch: stoppedReview.epoch,
            expectedFingerprint: stoppedReview.fingerprint,
            reason: 'Replace the unadopted rules and retain their failed judgment, last adopted plan and unchanged BASE receipt'
        });
        assert.equal(c.inspectChange(id).state, 'CANCELLED');
        const replacement = c.changeCore.row(id).data.criteriaRefresh;
        assert.deepEqual(JSON.parse(c.store.one('SELECT origin FROM sources WHERE id=?', replacement.sourceId).origin).priorPlanningFailure.messages, failure);
        const fresh = c.changeCore.historicalBaselineInput(id);
        assert.equal(fresh.version, 2);
        assert.equal(fresh.previous.planVersion, third.planVersion);
        assert.equal(fresh.refresh.fromContractsVersion, adoptedCriteria);
        assert.deepEqual(c.store.one('SELECT * FROM change_versions WHERE id=?', displaced.id), displaced);
        assert.deepEqual(c.store.one('SELECT * FROM sources WHERE id=?', owner.id), owner);
        assert.deepEqual(c.store.one('SELECT * FROM role_outputs WHERE id=?', output.id), output);
        const advanced = await c.driveChange({ workId: id, model });
        assert.equal(advanced.reviewReady, true, JSON.stringify(advanced.blocked));
        assert.equal(supersessionDelivered.displacedVersionId, displaced.id);
        assert.equal(
            c.changeCore.baselineReceipt(id, c.changeCore.version(advanced.planVersion).data.plan.verification.checks.find(check => check.id === 'base-check')).id,
            receipt.id
        );
        await c.close();
        c = await openController({ installationHome: home, runtimeProfile });
        assert.equal(c.inspectChange(id).planVersion, advanced.planVersion);
        assert.doesNotThrow(() => c.changeCore.assertEditingVerification(id));
    });
    // Distinct pre-editor boundary: a declared duty without an observation still
    // has a genuine current-before-edit route. It must not require historical14.
    const pre = await c.beginChange({
        projectId: 'P',
        request: 'Observe genuine current BASE after owner criteria adoption before the first editor',
        executionLimit: 24
    }),
        preId = pre.workId;
    const preRaw = scripted(() => assert.fail('No ordinary producer'), ({ role, body, result }) => {
        if (role === 'planner') result.plan = ownedPlan(body.context.ownerSource);
        if (role === 'adjudicator' && body.context.stage === 'planning-adjudication' && body.context.criteriaRefresh) {
            const refresh = body.context.criteriaRefresh;
            result.criteriaDecision = {
                sourceId: refresh.sourceId,
                fromContractsVersion: refresh.fromContractsVersion,
                toContractsVersion: refresh.toContractsVersion,
                verdict: 'adopt',
                reason: 'Controlled pre-editor current criteria adoption; no historical witness exists or is claimed'
            };
        }
    }),
        preStream = preRaw.definition.streamSimple;
    const preModel = {
        ...preRaw,
        definition: {
            ...preRaw.definition,
            streamSimple(selected, context, options) {
                const stream = createAssistantMessageEventStream();
                void (async () => {
                    const message = await preStream.call(preRaw.definition, selected, context, options).result();
                    for (const part of message.content) if (part.type === 'toolCall' && part.name === 'write') part.arguments.content = increment;
                    stream.push({ type: 'done', reason: message.stopReason, message });
                    stream.end(message);
                })();
                return stream;
            }
        }
    };
    const beforeEditor = await c.planChange({ workId: preId, model: preModel });
    assert.equal(beforeEditor.phase, 'PLAN_READY', JSON.stringify(beforeEditor.blocked));
    assert.equal(c.store.one('SELECT COUNT(*) AS n FROM check_runs WHERE work=?', preId).n, 0);
    await fs.appendFile(path.join(payload, 'PRINCIPLES.md'), '\nOwned pre-editor clarification retains genuine current BASE ordering without a historical carry.\n');
    const preReview = c.inspectChangeCriteriaRefresh(preId);
    assert.equal(preReview.eligible, true);
    await c.refreshChangeCriteria({
        workId: preId,
        expectedEpoch: preReview.epoch,
        expectedFingerprint: preReview.fingerprint,
        reason: 'Explicit owner criteria adoption while original BASE has not yet run and no editor exists'
    });
    const preRefresh = c.changeCore.row(preId).data.criteriaRefresh,
        preOrigin = JSON.parse(c.store.one('SELECT origin FROM sources WHERE id=?', preRefresh.sourceId).origin);
    assert.equal(preOrigin.historicalBaselineSelection, undefined);
    assert.equal(c.changeCore.verificationSupport(preId).capability.baseline.newObservation, true);
    assert.notEqual(c.changeCore.verificationSupport(preId).capability.version, 14);
    const preAdopted = await c.planChange({ workId: preId, model: preModel });
    assert.equal(preAdopted.phase, 'PLAN_READY', JSON.stringify(preAdopted.blocked));
    const authored = await c.driveChange({ workId: preId, model: preModel, maximumSteps: 1 });
    assert.equal(authored.recordedPhase, 'CANDIDATE_CAPTURED', JSON.stringify(authored.blocked));
    const observed = c.store.all("SELECT * FROM check_runs WHERE work=? AND status='baseline-observed'", preId);
    assert.equal(observed.length, 1);
    assert.equal(JSON.parse(observed[0].data).boundVersions.contracts, preRefresh.toContractsVersion);
    assert.equal(
        c.store.one(
            "SELECT COUNT(*) AS n FROM role_launches l JOIN runs r ON r.id=l.run WHERE l.work=? AND l.role IN ('implementer','repairer') AND r.rowid<(SELECT rowid FROM runs WHERE id=?)",
            preId,
            observed[0].run
        ).n,
        0
    );
    await t.test('original delegated stale C1 publication and unallocated reviewer keep current C2 across public criteria refresh and advertise exact reentry', async sub => {
        await c.close();
        registerHooks({
            resolve(specifier, context, next) {
                if (context.parentURL?.endsWith('/tests/controller/structured-assignment-fixture.mjs') && specifier === '../../dist/controller/index.js') return { url: pathToFileURL(path.join(payload, 'dist/controller/index.js')).href, shortCircuit: true };
                return next(specifier, context);
            }
        });
        const { failedWaitWorld } = await import('./original-failed-wait-fixture.mjs');
        const f = await failedWaitWorld(t, {
            fixtureRoot: root,
            retainRoot: true,
            automatic: false,
            originalGovernedDispatch: true,
            actualGovernedDispatch: true,
            runtimeProfile,
            contextWindow: 2_000_000,
            beforeAssignment(world) {
                const actual = world.c.changeCore.drive.bind(world.c.changeCore);
                world.c.changeCore.drive = options => actual({ ...options, maximumSteps: 3 });
            },
            onRole({ role, body, result }) {
                if (role === 'planner') result.plan = ownedPlan(body.context.ownerSource);
                if (role === 'adjudicator') for (const decision of result.inputDecisions ?? []) {
                    decision.requirementIds = body.context.sourceFitReferences?.requirementIds?.includes('scope') ? ['scope'] : [];
                    decision.impact = 'explanation';
                    decision.reason = 'Preserve original delegated scope and before-editor witness';
                }
            }
        });
        c = f.c;
        const legacyWork = f.children[0].workId,
            legacySelected = JSON.parse(c.store.one('SELECT data FROM change_state WHERE work=?', legacyWork).data),
            legacyOwner = JSON.parse(c.store.one('SELECT data FROM works WHERE id=?', legacyWork).data),
            unusedPolicySource = legacyOwner.developmentAllowanceSource;
        assert.equal(c.store.one('SELECT COUNT(*) n FROM role_launches WHERE work=?', legacyWork).n, 0);
        delete legacySelected.developmentAllowance;
        delete legacyOwner.developmentAllowanceSource;
        c.store.run('UPDATE change_state SET data=? WHERE work=?', JSON.stringify(legacySelected), legacyWork);
        c.store.run('UPDATE works SET data=? WHERE id=?', JSON.stringify(legacyOwner), legacyWork);
        c.store.run('DELETE FROM sources WHERE id=?', unusedPolicySource);
        // Controlled pre-policy family is selected before its first real role; no
        // historical run or used episode is reclassified or reset.
        let delegatedContent = increment;
        const delegatedStream = f.model.definition.streamSimple;
        f.model.definition.streamSimple = function(selected, context, options) {
            const stream = createAssistantMessageEventStream();
            void (async () => {
                const message = await (await delegatedStream.call(this, selected, context, options)).result();
                for (const part of message.content) if (part.type === 'toolCall' && part.name === 'write') part.arguments.content = delegatedContent;
                stream.push({ type: 'done', reason: message.stopReason, message });
                stream.end(message);
            })();
            return stream;
        };
        await f.settle();
        const child = f.children[0],
            s = c.store,
            assignment = s.one('SELECT * FROM conversation_assignments WHERE id=?', child.assignmentId),
            assignmentData = JSON.parse(assignment.data),
            first = c.inspectChange(child.workId);
        assert.equal(assignment.state, 'UNAVAILABLE');
        assert.ok(first.candidateVersion);
        assert.ok(assignmentData.resultId);
        const publications = s.all('SELECT * FROM conversation_results WHERE work=? ORDER BY rowid', child.workId),
            baseWitness = s.one("SELECT * FROM check_runs WHERE work=? AND status='baseline-observed'", child.workId);
        assert.ok(baseWitness);
        // A second actual public native author captures C2; the older assignment
        // publication remains C1. Only the following host-orphan setup is controlled.
        const oldCandidate = s.one('SELECT * FROM change_versions WHERE id=?', first.candidateVersion);
        delegatedContent = increment + '// Actual second native candidate retained for the interrupted-review route.\n';
        const repaired = await c.repairChange({ workId: child.workId, model: f.model });
        assert.equal(repaired.recordedPhase, 'CANDIDATE_CAPTURED', JSON.stringify(repaired.blocked));
        const c2 = repaired.candidateVersion;
        assert.ok(c2);
        assert.notEqual(c2, oldCandidate.id);
        const currentCandidate = s.one('SELECT * FROM change_versions WHERE id=?', c2);
        assert.equal(currentCandidate.predecessor, oldCandidate.id);
        assert.equal(s.one('SELECT status FROM role_launches WHERE id=?', JSON.parse(currentCandidate.data).producer).status, 'COMPLETE');
        const currentCheck = await c.checkChange({ workId: child.workId, model: f.model });
        assert.equal(currentCheck.recordedPhase, 'CHECKED', JSON.stringify(currentCheck.blocked));
        assert.ok(
            currentCheck.checks.some(check => check.candidate === c2 && check.status === 'pass'),
            'Actual retained C2 must have its own successful candidate check before interruption'
        );
        const work = s.one('SELECT * FROM works WHERE id=?', child.workId),
            selected = s.one('SELECT * FROM change_state WHERE work=?', child.workId),
            selectedData = JSON.parse(selected.data),
            run = randomUUID(),
            launch = randomUUID(),
            staging = path.join(home, 'controlled-unallocated-' + run);
        await fs.mkdir(staging);
        const nativeRows = s.all('SELECT * FROM role_outputs WHERE launch IN(SELECT id FROM role_launches WHERE work=?) ORDER BY rowid', child.workId);
        const versions = {
            contracts: selectedData.contractsVersion,
            requirements: selectedData.requirementVersion ?? null,
            base: selected.base,
            candidate: c2,
            plan: selected.plan,
            verification: selected.verification
        };
        s.run("UPDATE change_state SET candidate=?,phase='REVIEWING',data=? WHERE work=?", c2, JSON.stringify({ ...selectedData, resumeStage: 'review' }), child.workId);
        s.run("UPDATE conversation_assignments SET state='RUNNING' WHERE id=?", child.assignmentId);
        s.run(
            'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
            run,
            work.id,
            work.epoch,
            work.generation,
            'CREATED',
            staging,
            'reserved',
            JSON.stringify({ kind: 'governed-role', role: 'reviewer', launchId: launch, controllerPid: 999999 })
        );
        s.run(
            'INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',
            launch,
            work.id,
            run,
            'reviewer',
            work.epoch,
            'CREATED',
            'reserved',
            JSON.stringify({ stage: 'fresh-review', inputVersions: versions })
        );
        for (const kind of ['execution', 'resolution']) s.run('UPDATE budgets SET reserved=reserved+1 WHERE lineage=? AND kind=?', work.lineage, kind);
        await c.close();
        c = await openController({ installationHome: home, runtimeProfile, interactionDelegation: { projectIds: ['P'], maxAssignments: 8 } });
        assert.equal(c.inspectWork(child.workId).state, 'INTERRUPTED');
        assert.equal(safeAssignment(c, child.assignmentId).state, 'UNAVAILABLE');
        assert.equal(c.inspectChange(child.workId).candidateVersion, c2);
        assert.equal(JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?', run).data).cleanup, 'not-allocated');
        assert.equal(JSON.parse(c.store.one('SELECT data FROM role_launches WHERE id=?', launch).data).cleanup, undefined);
        const historical = c.inspectRecordedDelegatedResults(f.parent);
        assert.ok(historical.entries.some(entry => entry.resultId === assignmentData.resultId && entry.candidateVersion === oldCandidate.id));
        assert.ok(historical.directAssignmentStops.some(stop => stop.workId === work.id && stop.candidate === 'present'));
        const oldUsage = c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage),
            oldBase = first.baseVersion,
            oldSource = work.source;
        await fs.appendFile(path.join(payload, 'PRINCIPLES.md'), '\nOwned delegated recovery clarification requires accurate retained current-candidate evidence.\n');
        const eligibility = c.inspectChangeCriteriaRefresh(work.id);
        assert.equal(eligibility.eligible, true);
        await c.refreshChangeCriteria({
            workId: work.id,
            expectedEpoch: eligibility.epoch,
            expectedFingerprint: eligibility.fingerprint,
            reason: 'Explicit controlled owner refresh preserves interrupted reviewer and original historical BASE'
        });
        assert.equal(c.inspectWork(work.id).state, 'ACTIVE');
        assert.equal(c.inspectChange(work.id).candidateVersion, c2);
        assert.equal(c.inspectChange(work.id).baseVersion, oldBase);
        assert.equal(c.inspectChange(work.id).planVersion, null);
        assert.equal(c.changeCore.verificationSupport(work.id).capability.version, 14);
        assert.equal(c.store.one('SELECT source FROM works WHERE id=?', work.id).source, oldSource);
        assert.deepEqual(c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage), oldUsage);
        assert.deepEqual(c.store.all('SELECT * FROM conversation_results WHERE work=? ORDER BY rowid', work.id), publications);
        assert.deepEqual(c.store.one('SELECT * FROM check_runs WHERE id=?', baseWitness.id), baseWitness);
        assert.deepEqual(c.store.all('SELECT * FROM role_outputs WHERE launch IN(SELECT id FROM role_launches WHERE work=?) ORDER BY rowid', work.id), nativeRows);
        const policyReview = c.inspectChangeDevelopmentAllowance(work.id);
        assert.equal(policyReview.policy, null);
        assert.equal(policyReview.canConfigure, true, policyReview.configurationHold);
        const policyApplied = c.configureChangeDevelopmentAllowance({
            workId: work.id,
            expectedFingerprint: policyReview.fingerprint,
            reason: 'Explicit controlled owner prospectively adopts meaningful episodes without interpreting earlier role charges as cycles',
            policy: {
                version: 1,
                baseRepairs: 2,
                conditionalRepairs: 1,
                technicalReentries: 2,
                activeTimeMs: null,
                providerRequests: null,
                cost: 'unavailable'
            }
        });
        assert.equal(policyApplied.developmentAllowance.development.used, 0);
        assert.equal(policyApplied.developmentAllowance.current, null);
        assert.equal(policyApplied.candidateVersion, c2);
        assert.deepEqual(c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage), oldUsage);
        let pointer;
        const statusModel = scripted((context, turn) => {
            if (!turn) return { tool: { name: 'conversation_status', arguments: { conversationId: child.conversationId } } };
            const receipt = context.messages.filter(message => message.role === 'toolResult' && message.toolName === 'conversation_status').at(-1);
            assert.equal(receipt.isError, false);
            const status = JSON.parse(receipt.content.filter(part => part.type === 'text').map(part => part.text).join('')).assignments.find(value => value.assignmentId === child.assignmentId);
            assert.ok(status);
            assert.equal(status.resume, undefined, 'Stale C1 publication cannot grant current-C2 result resume');
            pointer = status.reentry;
            assert.ok(pointer, JSON.stringify(status));
            assert.equal(pointer.conversationId, child.conversationId);
            assert.match(pointer.nextAction, /explicit bounded instructions/);
            return {
                text: 'Original task recovery requires new instructions under the explicitly refreshed criteria; no replacement or execution was requested.'
            };
        });
        statusModel.provider = f.model.provider;
        statusModel.modelId = f.model.modelId;
        statusModel.definition.api = f.model.definition.api;
        statusModel.definition.models = f.model.definition.models;
        await c.queueConversationInput({
            conversationId: f.parent,
            expectedGeneration: c.inspectConversation(f.parent).generation,
            text: 'Inspect the exact original delegated task after owner criteria refresh; do not retry or create a new task.',
            mode: 'idle'
        });
        const response = await c.runConversation({ conversationId: f.parent, model: statusModel });
        assert.equal(response.status, 'delivered', response.failure);
        assert.ok(pointer);
        assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_assignments WHERE work=?', work.id).n, 1);
        assert.equal(c.inspectChange(work.id).candidateVersion, c2);
        assert.deepEqual(c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage), oldUsage);
        await sub.test('allocated unsealed native planner and challenger retain proposals and recover the same current14 episode through its last bounded owner prefix', async () => {
            const oldOwner = await c.queueConversationInput({
                conversationId: child.conversationId,
                expectedGeneration: c.inspectConversation(child.conversationId).generation,
                mode: 'idle',
                text: 'Original controlled target A retains exact original BASE and current policy; implement increment with the original target marker.'
            });
            await c.close();
            const stopped = await stopAllocatedPlanner(t, { root, payload, home, parent: f.parent, child, model: f.model, owner: oldOwner });
            c = await openController({ installationHome: home, runtimeProfile, interactionDelegation: { projectIds: ['P'], maxAssignments: 8 } });
            let interrupted = c.store.one('SELECT * FROM role_launches WHERE id=?', stopped.ready.run.launchId);
            let interruptedRun = c.store.one('SELECT * FROM runs WHERE id=?', interrupted.run);
            assert.equal(interruptedRun.phase, 'UNKNOWN', 'Fake runtime has no trusted Docker journal; normal startup must refuse invented cleanup');
            assert.equal(c.inspectWork(work.id).state, 'UNKNOWN');
            const preSettlement = {
                run: interruptedRun,
                work: c.store.one('SELECT * FROM works WHERE id=?', work.id),
                budgets: c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage)
            };
            // CONTROLLED HOST SETTLEMENT PRECONDITION ONLY. The actual original real
            // runtime's startup recovery is separate evidence. This local test scope
            // was observed closed and its writer joined; no Docker cleanup is claimed.
            c.store.tx(() => {
                c.store.run("UPDATE runs SET phase='INTERRUPTED',data=? WHERE id=?", JSON.stringify({ ...JSON.parse(interruptedRun.data), cleanup: 'removed' }), interruptedRun.id);
                c.store.run("UPDATE works SET state='INTERRUPTED' WHERE id=?", work.id);
            });
            interruptedRun = c.store.one('SELECT * FROM runs WHERE id=?', interrupted.run);
            assert.deepEqual(c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage), preSettlement.budgets);
            await fs.writeFile(
                path.join(stopped.directory, 'controlled-host-settlement.json'),
                JSON.stringify({
                    scope: 'Controlled disposable public-prefix precondition; NOT startup or Docker cleanup qualification',
                    before: preSettlement,
                    observedScopeClosed: stopped.ready.scopeClosed,
                    ownedWriterJoined: true,
                    after: { run: interruptedRun, work: c.store.one('SELECT * FROM works WHERE id=?', work.id) }
                })
            );
            await c.close();
            c = await openController({ installationHome: home, runtimeProfile, interactionDelegation: { projectIds: ['P'], maxAssignments: 8 } });
            assert.equal(
                safeAssignment(c, child.assignmentId).state,
                'UNAVAILABLE',
                'Canonical startup projects the supplied settled interruption; no assignment state is injected'
            );
            const firstInterruptedPlanner = interrupted,
                firstInterruptedRun = interruptedRun,
                firstNative = await fs.readFile(JSON.parse(firstInterruptedRun.data).historyRef);
            const middleOwner = await c.queueConversationInput({
                conversationId: child.conversationId,
                expectedGeneration: c.inspectConversation(child.conversationId).generation,
                mode: 'idle',
                text: 'Controlled target B explicitly supersedes target A source ' + oldOwner.sourceId + ' while preserving the same required behavior, BASE and episode; prior failed target remains inspectable.'
            });
            await c.close();
            const stoppedChallenge = await stopAllocatedPlanner(t, {
                root,
                payload,
                home,
                parent: f.parent,
                child,
                model: f.model,
                owner: middleOwner,
                stopRole: 'challenger',
                plan: ownedPlan(oldSource)
            });
            c = await openController({ installationHome: home, runtimeProfile, interactionDelegation: { projectIds: ['P'], maxAssignments: 8 } });
            interrupted = c.store.one('SELECT * FROM role_launches WHERE id=?', stoppedChallenge.ready.run.launchId);
            interruptedRun = c.store.one('SELECT * FROM runs WHERE id=?', interrupted.run);
            assert.equal(interrupted.role, 'challenger');
            assert.equal(interruptedRun.phase, 'UNKNOWN', 'Controlled C scope has no trusted real-runtime journal');
            assert.equal(c.inspectWork(work.id).state, 'UNKNOWN');
            const challengeBefore = {
                run: interruptedRun,
                work: c.store.one('SELECT * FROM works WHERE id=?', work.id),
                budgets: c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage)
            };
            // Same explicitly scoped two-row downstream precondition; no cleanup journal,
            // role receipt, native census, result, history, policy or budget is invented.
            c.store.tx(() => {
                c.store.run("UPDATE runs SET phase='INTERRUPTED',data=? WHERE id=?", JSON.stringify({ ...JSON.parse(interruptedRun.data), cleanup: 'removed' }), interruptedRun.id);
                c.store.run("UPDATE works SET state='INTERRUPTED' WHERE id=?", work.id);
            });
            interruptedRun = c.store.one('SELECT * FROM runs WHERE id=?', interrupted.run);
            assert.deepEqual(c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage), challengeBefore.budgets);
            await fs.writeFile(
                path.join(stoppedChallenge.directory, 'controlled-host-settlement.json'),
                JSON.stringify({
                    scope: 'Controlled disposable C public-prefix precondition ONLY; no real-runtime cleanup qualification',
                    before: challengeBefore,
                    observedScopeClosed: true,
                    ownedWriterJoined: true,
                    after: { run: interruptedRun, work: c.store.one('SELECT * FROM works WHERE id=?', work.id) }
                })
            );
            await c.close();
            c = await openController({ installationHome: home, runtimeProfile, interactionDelegation: { projectIds: ['P'], maxAssignments: 8 } });
            assert.equal(safeAssignment(c, child.assignmentId).state, 'UNAVAILABLE');
            assert.equal(c.inspectChange(work.id).planVersion, null);
            assert.equal(c.changeCore.row(work.id).data.developmentAllowance.reentries.length, 1);
            assert.deepEqual(c.store.one('SELECT * FROM role_launches WHERE id=?', firstInterruptedPlanner.id), firstInterruptedPlanner);
            assert.deepEqual(await fs.readFile(JSON.parse(firstInterruptedRun.data).historyRef), firstNative);
            const retainedCompletePlanner = stoppedChallenge.ready.completedPlanner,
                retainedPlannerRun = stoppedChallenge.ready.plannerRun,
                retainedPlannerOutputs = stoppedChallenge.ready.plannerOutputs,
                retainedPlannerNative = await fs.readFile(JSON.parse(retainedPlannerRun.data).historyRef);
            assert.equal(retainedCompletePlanner.status, 'COMPLETE');
            assert.equal(retainedPlannerOutputs.length, 1);
            assert.equal(retainedPlannerOutputs[0].status, 'usable');
            const completeNativeEntries = retainedPlannerNative.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
            assert.ok(completeNativeEntries.some(entry => entry.customType === 'gitjig.source-read-observation-profile/v1'));
            assert.ok(completeNativeEntries.some(entry => entry.customType === 'gitjig.source-read-observation-census/v1'));
            const selectedFinal = completeNativeEntries.find(entry => entry.id === JSON.parse(retainedPlannerOutputs[0].data).nativeEntryId);
            assert.equal(selectedFinal.message.content.filter(part => part.type === 'text').map(part => part.text).join(''), retainedPlannerOutputs[0].raw);
            assert.deepEqual(JSON.parse(JSON.stringify(c.store.one('SELECT * FROM role_launches WHERE id=?', retainedCompletePlanner.id))), retainedCompletePlanner);
            assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', middleOwner.inputId).state, 'QUEUED');
            const beforeWork = c.store.one('SELECT * FROM works WHERE id=?', work.id),
                beforeRow = c.changeCore.row(work.id),
                beforeState = structuredClone(beforeRow.data.developmentAllowance),
                beforeNative = await fs.readFile(JSON.parse(interruptedRun.data).historyRef),
                nativeEntries = beforeNative.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
            assert.equal(interrupted.status, 'INTERRUPTED');
            assert.equal(interruptedRun.phase, 'INTERRUPTED');
            assert.equal(interruptedRun.reservation, 'consumed');
            assert.equal(JSON.parse(interruptedRun.data).cleanup, 'removed');
            assert.equal(JSON.parse(interrupted.data).cleanup, undefined);
            assert.equal(beforeWork.state, 'INTERRUPTED');
            assert.equal(beforeRow.plan, null);
            assert.equal(beforeState.developmentConsumed, 1);
            assert.equal(beforeState.current.startingCandidate, c2);
            assert.equal(beforeState.current.producedCandidate, null);
            assert.ok(nativeEntries.some(e => e.type === 'message' && e.message.role === 'toolResult' && e.message.toolName === 'read'));
            assert.ok(nativeEntries.some(e => e.customType === 'gitjig.source-read-observation-profile/v1'));
            assert.ok(!nativeEntries.some(e => e.customType === 'gitjig.source-read-observation-census/v1'), 'Actual interrupted native Read history has NO completion census');
            assert.equal(nativeEntries.at(-1).type, 'message');
            assert.equal(nativeEntries.at(-1).message.role, 'toolResult');
            assert.equal(nativeEntries.at(-1).message.toolName, 'read', 'C stops AFTER actual Read toolResult and before a next assistant/final');
            const firstEntries = firstNative.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
            assert.ok(firstEntries.some(entry => entry.customType === 'gitjig.source-read-observation-profile/v1'));
            assert.ok(firstEntries.some(entry => entry.type === 'message' && entry.message.role === 'toolResult' && entry.message.toolName === 'read'));
            assert.equal(firstEntries.at(-1).message.stopReason, 'toolUse');
            assert.ok(!firstEntries.some(entry => entry.customType === 'gitjig.source-read-observation-census/v1'));
            assert.equal(c.store.one("SELECT COUNT(*) n FROM role_outputs WHERE launch=? AND status='usable'", interrupted.id).n, 0);
            const nextOwner = await c.queueConversationInput({
                conversationId: child.conversationId,
                expectedGeneration: c.inspectConversation(child.conversationId).generation,
                mode: 'idle',
                text: 'Explicit controlled target C supersedes BOTH target A source ' + oldOwner.sourceId + ' and target B source ' + middleOwner.sourceId + ' only for the new implementation marker. Keep the earlier queued source, original BASE, current criteria, policy episode and consumed usage; do not create replacement work.'
            });
            const prefixRaw = scripted(() => assert.fail('No ordinary producer in bounded owner prefix'), ({ role, body, result }) => {
                if (role === 'planner') {
                    result.plan = ownedPlan(body.context.ownerSource);
                    result.plan.factualSources.push(nextOwner.sourceId);
                }
                if (role === 'adjudicator') {
                    for (const decision of result.inputDecisions ?? []) {
                        decision.requirementIds = body.context.sourceFitReferences?.requirementIds ?? [];
                        decision.impact = 'explanation';
                        decision.reason = 'The explicit current owner target preserves original required behavior and BASE duty while replacing implementation guidance; earlier source stays retained';
                    }
                    if (body.context.stage === 'planning-adjudication') {
                        assert.equal(body.context.planningVerificationProfile.version, 14);
                        const refresh = body.context.criteriaRefresh;
                        result.criteriaDecision = {
                            sourceId: refresh.sourceId,
                            fromContractsVersion: refresh.fromContractsVersion,
                            toContractsVersion: refresh.toContractsVersion,
                            verdict: 'adopt',
                            reason: 'Same direct owned criteria transition; no additional criteria hop'
                        };
                        result.historicalBaselineDecision = fixtureHistoricalBaselineDecision(
                            body.context,
                            'compatible',
                            'Complete retained original BASE witness remains qualified; current candidate review remains fresh'
                        );
                    }
                }
            });
            prefixRaw.provider = f.model.provider;
            prefixRaw.definition.api = f.model.definition.api;
            prefixRaw.definition.models = f.model.definition.models;
            const beforeChecks = c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid', work.id),
                beforeRoles = c.store.one('SELECT COUNT(*) n FROM role_launches WHERE work=?', work.id).n,
                prefix = await c.driveChange({ workId: work.id, model: prefixRaw, maximumSteps: 1 });
            assert.equal(prefix.phase, 'PLAN_READY', JSON.stringify(prefix.blocked));
            assert.equal(prefix.candidateVersion, c2);
            assert.equal(prefix.baseVersion, oldBase);
            assert.equal(c.changeCore.row(work.id).data.contractsVersion, beforeRow.data.contractsVersion);
            assert.equal(prefix.epoch, beforeWork.epoch + 1);
            assert.equal(c.store.one('SELECT COUNT(*) n FROM role_launches WHERE work=?', work.id).n - beforeRoles, 3);
            assert.deepEqual(c.store.one('SELECT * FROM role_launches WHERE id=?', interrupted.id), interrupted);
            assert.deepEqual(c.store.one('SELECT * FROM runs WHERE id=?', interruptedRun.id), interruptedRun);
            assert.equal(c.store.one("SELECT COUNT(*) n FROM role_outputs WHERE launch=? AND status='usable'", interrupted.id).n, 0);
            assert.deepEqual(await fs.readFile(JSON.parse(interruptedRun.data).historyRef), beforeNative);
            assert.deepEqual(c.store.one('SELECT * FROM check_runs WHERE id=?', baseWitness.id), baseWitness);
            const state = c.changeCore.row(work.id).data.developmentAllowance;
            for (const key of ['source', 'origin', 'developmentConsumed', 'repairsConsumed']) assert.deepEqual(state[key], beforeState[key]);
            assert.equal(state.current.id, beforeState.current.id);
            assert.equal(state.current.firstRun, beforeState.current.firstRun);
            assert.equal(state.reentries.length, beforeState.reentries.length + 1);
            assert.equal(state.reentries.length, 2);
            assert.equal(prefix.developmentAllowance.technicalReentries.used, 2);
            assert.equal(prefix.developmentAllowance.technicalReentries.limit, 2);
            assert.deepEqual(c.store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid', work.id), beforeChecks);
            assert.equal(JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?', 'interrupted-' + firstInterruptedPlanner.id).data).state, 'resolved');
            assert.equal(prefix.developmentAllowance.development.used, 1);
            assert.equal(prefix.execution.reserved, 0);
            assert.equal(prefix.resolution.reserved, 0);
            assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', oldOwner.inputId).state, 'QUEUED');
            assert.ok(c.store.one('SELECT id FROM sources WHERE id=?', oldOwner.sourceId));
            assert.equal(JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?', 'interrupted-' + interrupted.id).data).state, 'resolved');
            assert.deepEqual(JSON.parse(JSON.stringify(c.store.one('SELECT * FROM role_launches WHERE id=?', retainedCompletePlanner.id))), retainedCompletePlanner);
            assert.deepEqual(
                JSON.parse(JSON.stringify(c.store.all('SELECT * FROM role_outputs WHERE launch=? ORDER BY rowid', retainedCompletePlanner.id))),
                retainedPlannerOutputs
            );
            assert.deepEqual(await fs.readFile(JSON.parse(retainedPlannerRun.data).historyRef), retainedPlannerNative);
            assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', middleOwner.inputId).state, 'QUEUED');
            let recoveredReentry;
            const currentRoute = scripted((context, turn) => {
                if (!turn) return { tool: { name: 'conversation_status', arguments: { conversationId: child.conversationId } } };
                const receipt = context.messages.filter(message => message.role === 'toolResult' && message.toolName === 'conversation_status').at(-1);
                assert.equal(receipt.isError, false);
                const status = JSON.parse(receipt.content.filter(part => part.type === 'text').map(part => part.text).join('')).assignments.find(value => value.assignmentId === child.assignmentId);
                assert.ok(status);
                assert.equal(status.resume, undefined, 'Historical C1 cannot authorize result-resume of the current recovered C2');
                recoveredReentry = status.reentry;
                assert.ok(recoveredReentry, JSON.stringify(status));
                assert.equal(recoveredReentry.conversationId, child.conversationId);
                assert.match(recoveredReentry.nextAction, /explicit bounded instructions/);
                return {
                    text: 'The exact original assignment offers new-instructions reentry under the genuinely accepted current14 plan. No execution or Goal completion is claimed by this inspection.'
                };
            });
            currentRoute.provider = f.model.provider;
            currentRoute.modelId = f.model.modelId;
            currentRoute.definition.api = f.model.definition.api;
            currentRoute.definition.models = f.model.definition.models;
            await c.queueConversationInput({
                conversationId: f.parent,
                expectedGeneration: c.inspectConversation(f.parent).generation,
                mode: 'idle',
                text: 'Inspect the original assignment after its bounded public owner prefix; do not retry, replace work or claim completion.'
            });
            const inspected = await c.runConversation({ conversationId: f.parent, model: currentRoute });
            assert.equal(inspected.status, 'delivered', inspected.failure);
            assert.ok(recoveredReentry);
            assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_assignments WHERE work=?', work.id).n, 1);
            assert.equal(c.inspectChange(work.id).candidateVersion, c2);
            assert.equal(c.inspectChange(work.id).planVersion, prefix.planVersion);
            assert.deepEqual(c.store.one('SELECT * FROM role_launches WHERE id=?', interrupted.id), interrupted);
            assert.deepEqual(await fs.readFile(JSON.parse(interruptedRun.data).historyRef), beforeNative);
            await fs.writeFile(
                path.join(root, 'allocated-planner-recovery-proof.json'),
                JSON.stringify({
                    controlledLocalScope: true, actualNativeRead: true, unsealed: true,
                    ownedInterruption: stopped.invocation,
                    ownedChallengerInterruption: stoppedChallenge.invocation,
                    challengerFinalPhysicalMessage: 'toolResult', firstPlannerFinalPhysicalMessage: 'toolUse',
                    retainedPlannerOutputIds: retainedPlannerOutputs.map(row => row.id),
                    oldInterruptedPlanner: firstInterruptedPlanner.id, oldChallenger: interrupted.id,
                    retainedUnadoptedPlanner: retainedCompletePlanner.id, newPlan: prefix.planVersion, oldOwner,
                    middleOwner, nextOwner, technicalReentries: state.reentries.length, sameWork: work.id,
                    sameEpisode: state.current.id, baseWitness: baseWitness.id, oldNativeRetained: true,
                    currentCriteriaRetained: true, roleCleanupInvented: false,
                    parentPublicReentry: recoveredReentry,
                    normalWaitGoalPrerequisite: {
                        remainingTurns: 4,
                        scope: 'Readiness prerequisite only; complete original Goal/installed acceptance is verified by the maintained whole-source journey, not this inspection'
                    }
                })
            );
            allocatedProofComplete = true;
        });
        assert.equal(allocatedProofComplete, true, 'Allocated native interruption proof must finish; failed scratch stays retained');
        await sub.test('a produced original episode survives direct15 challenger interruption and new owner scope without resets', async () => {
            const review = c.inspectChangeDevelopmentAllowance(work.id);
            assert.equal(review.canConfigure, true, review.configurationHold);
            c.configureChangeDevelopmentAllowance({
                workId: work.id,
                expectedFingerprint: review.fingerprint,
                reason: 'Owner chooses generous resource headroom for an additional controlled same-original recovery, preserving earlier usage',
                policy: { ...review.policy, baseRepairs: 32, technicalReentries: 32 }
            });
            delegatedContent = increment + '// Actual produced episode before direct15 interruption.\n';
            const produced = await c.driveChange({ workId: work.id, model: f.model });
            assert.equal(produced.reviewReady, true, JSON.stringify(produced.blocked));
            const originalCandidate = produced.candidateVersion,
                oldPolicy = structuredClone(c.changeCore.row(work.id).data.developmentAllowance);
            assert.equal(oldPolicy.current.producedCandidate, originalCandidate);
            assert.ok(oldPolicy.reentries.length > 0);
            await fs.appendFile(
                path.join(payload, 'PRINCIPLES.md'),
                '\nCurrent produced episode remains literal through a further explicit owner criteria refresh and interrupted challenger.\n'
            );
            const rr = c.inspectChangeCriteriaRefresh(work.id);
            assert.equal(rr.eligible, true, JSON.stringify(rr.holds));
            await c.refreshChangeCriteria({
                workId: work.id,
                expectedEpoch: rr.epoch,
                expectedFingerprint: rr.fingerprint,
                reason: 'Controlled direct current15 planning preserves an already produced candidate, every previous repair/reentry and original BASE'
            });
            assert.equal(c.changeCore.verificationSupport(work.id).capability.version, 15);
            assert.deepEqual(c.changeCore.row(work.id).data.developmentAllowance, oldPolicy);
            const priorOwner = await c.queueConversationInput({
                conversationId: child.conversationId,
                expectedGeneration: c.inspectConversation(child.conversationId).generation,
                mode: 'idle',
                text: 'Current controlled target D retains the produced candidate and original BASE while revising its next implementation marker.'
            });
            await c.close();
            const stopped = await stopAllocatedPlanner(t, {
                root, payload, home, parent: f.parent, child, model: f.model, owner: priorOwner,
                stopRole: 'challenger', plan: ownedPlan(oldSource),
                directoryName: 'current-produced-challenger-worker'
            });
            c = await openController({ installationHome: home, runtimeProfile, interactionDelegation: { projectIds: ['P'], maxAssignments: 8 } });
            let stoppedRole = c.store.one('SELECT * FROM role_launches WHERE id=?', stopped.ready.run.launchId),
                stoppedRun = c.store.one('SELECT * FROM runs WHERE id=?', stoppedRole.run);
            assert.equal(stoppedRun.phase, 'UNKNOWN', 'Controlled scope has no real Docker journal; unknown cleanup remains held');
            const before = c.changeCore.row(work.id),
                beforePolicy = structuredClone(before.data.developmentAllowance),
                beforeBudgets = c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage);
            assert.equal(beforePolicy.current.producedCandidate, originalCandidate);
            assert.deepEqual(beforePolicy.reentries, oldPolicy.reentries);
            assert.equal(before.plan, null);
            assert.equal(before.verification, null);
            assert.equal(stopped.ready.completedPlanner.status, 'COMPLETE');
            assert.equal(stopped.ready.plannerOutputs.length, 1);
            assert.equal(stopped.ready.plannerOutputs[0].status, 'usable');
            // Controlled downstream precondition ONLY: actual local scope was closed and
            // writer joined. This supplies no real-runtime startup/cleanup qualification.
            c.store.tx(() => {
                c.store.run("UPDATE runs SET phase='INTERRUPTED',data=? WHERE id=?", JSON.stringify({ ...JSON.parse(stoppedRun.data), cleanup: 'removed' }), stoppedRun.id);
                c.store.run("UPDATE works SET state='INTERRUPTED' WHERE id=?", work.id);
            });
            await fs.writeFile(
                path.join(stopped.directory, 'controlled-host-settlement.json'),
                JSON.stringify({
                    scope: 'Controlled local scope closure only; NOT real-runtime cleanup qualification',
                    observedScopeClosed: stopped.ready.scopeClosed,
                    ownedWriterJoined: true,
                    budgets: beforeBudgets
                })
            );
            await c.close();
            c = await openController({ installationHome: home, runtimeProfile, interactionDelegation: { projectIds: ['P'], maxAssignments: 8 } });
            stoppedRole = c.store.one('SELECT * FROM role_launches WHERE id=?', stoppedRole.id);
            stoppedRun = c.store.one('SELECT * FROM runs WHERE id=?', stoppedRun.id);
            assert.equal(stoppedRole.status, 'INTERRUPTED');
            assert.equal(stoppedRun.phase, 'INTERRUPTED');
            assert.equal(stoppedRun.reservation, 'consumed');
            assert.deepEqual(c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work.lineage), beforeBudgets);
            const stoppedBytes = await fs.readFile(JSON.parse(stoppedRun.data).historyRef),
                retainedP = stopped.ready.completedPlanner,
                retainedPBytes = await fs.readFile(JSON.parse(stopped.ready.plannerRun.data).historyRef);
            const latestOwner = await c.queueConversationInput({
                conversationId: child.conversationId,
                expectedGeneration: c.inspectConversation(child.conversationId).generation,
                mode: 'idle',
                text: 'Current target E explicitly supersedes prior target D source ' + priorOwner.sourceId + ' for the next actual repair. Preserve its input, original produced candidate, interrupted C, usable unadopted P, BASE, policy, findings and consumed usage.'
            });
            const next = scripted(() => assert.fail('No ordinary producer for bounded original recovery'), ({ role, body, result }) => {
                if (role === 'planner') {
                    result.plan = ownedPlan(body.context.ownerSource);
                    result.plan.factualSources.push(latestOwner.sourceId);
                }
                if (role === 'adjudicator') {
                    for (const decision of result.inputDecisions ?? []) {
                        decision.requirementIds = body.context.sourceFitReferences?.requirementIds ?? [];
                        decision.impact = decision.inputId === latestOwner.inputId ? 'scope-change' : 'explanation';
                        decision.reason = 'The latest explicit owner target supersedes earlier implementation guidance while preserving all original evidence and obligations';
                    }
                    if (body.context.stage === 'planning-adjudication') {
                        assert.equal(body.context.planningVerificationProfile.version, 15);
                        const refresh = body.context.criteriaRefresh;
                        result.criteriaDecision = {
                            sourceId: refresh.sourceId,
                            fromContractsVersion: refresh.fromContractsVersion,
                            toContractsVersion: refresh.toContractsVersion,
                            verdict: 'adopt',
                            reason: 'Fresh current15 comparison retains original facts and latest mandatory duties'
                        };
                        result.historicalBaselineDecision = fixtureHistoricalBaselineDecision(
                            body.context,
                            'compatible',
                            'Original BASE fact is unchanged; this new target still requires fresh implementation/check/review'
                        );
                    }
                }
            });
            next.provider = f.model.provider;
            next.definition.api = f.model.definition.api;
            next.definition.models = f.model.definition.models;
            const plan = await c.driveChange({ workId: work.id, model: next, maximumSteps: 1 });
            assert.equal(plan.phase, 'PLAN_READY', JSON.stringify(plan.blocked));
            const after = c.changeCore.row(work.id).data.developmentAllowance;
            for (const key of ['source', 'origin', 'policy', 'developmentConsumed', 'repairsConsumed']) assert.deepEqual(after[key], beforePolicy[key]);
            assert.equal(after.reentries.length, beforePolicy.reentries.length + 1);
            assert.equal(after.current.id, beforePolicy.current.id);
            assert.equal(after.current.producedCandidate, originalCandidate);
            assert.equal(after.current.needsRepair, true);
            assert.deepEqual(c.store.one('SELECT * FROM role_launches WHERE id=?', retainedP.id), Object.assign(Object.create(null), retainedP));
            assert.deepEqual(await fs.readFile(JSON.parse(stopped.ready.plannerRun.data).historyRef), retainedPBytes);
            assert.deepEqual(await fs.readFile(JSON.parse(stoppedRun.data).historyRef), stoppedBytes);
            assert.deepEqual(c.store.one('SELECT * FROM role_launches WHERE id=?', stoppedRole.id), stoppedRole);
            delegatedContent = increment + '// Actual new target E repair after produced-episode interruption.\n';
            const repaired = await c.driveChange({ workId: work.id, model: f.model });
            assert.equal(repaired.reviewReady, true, JSON.stringify(repaired.blocked));
            assert.notEqual(repaired.candidateVersion, originalCandidate);
            assert.equal(repaired.developmentAllowance.repairs.used, beforePolicy.repairsConsumed + 1);
            assert.equal(repaired.developmentAllowance.technicalReentries.used, beforePolicy.reentries.length + 1);
            assert.deepEqual(c.store.one('SELECT * FROM check_runs WHERE id=?', baseWitness.id), baseWitness);
            assert.equal(c.store.one("SELECT COUNT(*) n FROM check_runs WHERE work=? AND status='baseline-observed'", work.id).n, 1);
            assert.equal(c.store.one('SELECT COUNT(*) n FROM conversation_assignments WHERE work=?', work.id).n, 1);
            assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?', priorOwner.inputId).state, 'QUEUED');
            await fs.writeFile(
                path.join(root, 'current-produced-interruption-recovery.json'),
                JSON.stringify({
                    controlled: true, liveProvider: false, physicalEngine: false,
                    cleanupScope: 'Controlled observed local closure only; real original Docker startup remains a separate prerequisite',
                    originalWork: work.id, originalAssignment: child.assignmentId,
                    priorCandidate: originalCandidate, newCandidate: repaired.candidateVersion,
                    oldOwner: priorOwner, latestOwner, retainedPlanner: retainedP.id,
                    interruptedChallenger: stoppedRole.id, policyBefore: beforePolicy,
                    policyAfter: c.changeCore.row(work.id).data.developmentAllowance,
                    baselineReceipt: baseWitness.id, oldNativeRetained: true
                })
            );
        });
        f.pass();
    });
    assert.equal(allocatedProofComplete, true, 'Required allocated planner proof unavailable');
    passed = true;
});
