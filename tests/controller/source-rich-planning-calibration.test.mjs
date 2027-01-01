/** Opt-in planner calibration. Each mode creates fresh BASE evidence before
 * editing. Model judgments and the execution scope are controlled. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { observeHistoricalReadWork } from './historical-baseline-observer.mjs';
import { runDeclaredCheck, validateCalibrationPaths, writeReceipt } from './planning-calibration-fixture.mjs';
import { mixedPlan } from '../workflow/mixed-verification-fixture.mjs';
import { fixtureRoleText, readFixtureMetadataContext, fixtureSourceReadBatch, fixtureToolCallContent } from '../workflow/current-verification-fixture.mjs';
import { inventory } from '../installation/offline-source-fixture.mjs';

const enabled = process.env.GITJIG_SOURCE_RICH_CALIBRATION === '1';
const selectedMode = process.env.GITJIG_SOURCE_RICH_CALIBRATION_MODE;
const modes = selectedMode === undefined ? ['healthy', 'missing-range'] : [selectedMode];
// Each independent run copies dependencies, verifies a candidate and refreshes
// the planner. Allow fifteen minutes per run and one for shared inventory.
const calibrationTimeoutMs = modes.length * 900_000 + 60_000;

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const runtimeProfile = { dockerBinary: process.execPath, dockerContext: 'controlled-source-rich-calibration', image: 'sha256:' + 'a'.repeat(64) };
const consumer = 'calibration/consumer.cjs',
    candidateOnly = 'calibration/candidate-only.txt',
    checker = 'calibration/checker.cjs',
    baselineChecker = 'calibration/baseline-checker.cjs';
const common = Array.from({ length: 8 }, (_, i) => `calibration/corpus/large-${i}.txt`),
    padding = Array.from({ length: 4 }, (_, i) => `calibration/corpus/padding-${i}.txt`);
const marker = (file, line, side = 'BASE') => `${file}:${line}:${side}:`;
const content = (file, lines, width, side = 'BASE') => Array.from({ length: lines }, (_, line) => marker(file, line, side) + 'x'.repeat(width - marker(file, line, side).length)).join('\n');
const increment = 'module.exports=value=>{if(typeof value!=="number")throw new TypeError("number required");return value+1};\n';

function checkText(baseline) {
    const markers = common.concat(padding).map(file => ({ path: path.relative('calibration', file), marker: marker(file, 0, baseline ? 'BASE' : 'CAND') }));
    return `const fs=require('fs'),path=require('path'),consumer=require('./consumer.cjs'),descriptor=JSON.parse(fs.readFileSync(path.join(process.env.GITJIG_HISTORICAL_INPUT,'verification-cases.json'),'utf8')),markers=${JSON.stringify(markers)};const corpus=markers.every(item=>fs.readFileSync(path.join(__dirname,item.path),'utf8').startsWith(item.marker))&&${baseline ? '!fs.existsSync(path.join(__dirname,"candidate-only.txt"))' : `require('crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname,'candidate-only.txt'))).digest('hex')===${JSON.stringify(sha(content(candidateOnly, 7, 33000, 'CAND')))}`};const observe=value=>{try{return{kind:'return',value:String(consumer(value))}}catch(error){return{kind:'rejection',value:error.name}}};console.log(JSON.stringify({version:1,assertions:[{id:${JSON.stringify(baseline ? 'concrete-subject-defect' : 'actual-consumer')},passed:consumer(1)===${baseline ? 1 : 2}&&corpus}],cases:descriptor.cases.map(c=>({id:c.id,inputDigest:c.inputDigest,observed:observe(JSON.parse(c.declaration.input.literalUtf8))}))}));\n`;
}

function proposal(owner) {
    const plan = mixedPlan();
    for (const requirement of plan.requirements) requirement.source = owner;
    plan.factualSources = [owner];
    for (const check of plan.verification.checks) {
        const baseline = check.id === 'base-check',
            file = baseline ? baselineChecker : checker,
            observed = [consumer, ...common, ...padding, ...(baseline ? [] : [candidateOnly])];
        check.command = `${JSON.stringify(process.execPath)} ${file}`;
        check.fixturePaths = [file, ...observed];
        check.expectationPaths = [file];
        for (const item of check.cases) item.consumerPaths = observed;
    }
    const required = [consumer, checker, baselineChecker, ...common, ...padding, candidateOnly];
    plan.verification.requiredPaths = required;
    for (const role of plan.verification.reviewRoles) role.requiredPaths = required;
    const scope = plan.verification.strategies.find(item => item.kind === 'manifest-scope-duty');
    scope.allowedChangePaths = [consumer, candidateOnly, ...common, ...padding];
    scope.unchangedPaths = [checker, baselineChecker];
    return plan;
}

async function copyPayload(root) {
    const payload = path.join(root, 'payload');
    await fs.mkdir(payload);
    for (const name of ['dist', 'runtime', 'package.json', 'MISSION.md', 'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md']) await fs.cp(path.resolve(name), path.join(payload, name), { recursive: true, mode: constants.COPYFILE_FICLONE });
    await fs.symlink(path.resolve('node_modules'), path.join(payload, 'node_modules'));
    return payload;
}

async function world(t, parent, original, mode) {
    const root = await fs.mkdtemp(path.join(parent, `controller-rich-${mode}-`)),
        source = path.join(root, 'source'),
        home = path.join(root, 'home'),
        payload = await copyPayload(root);
    await fs.chmod(root, 0o700);
    t.diagnostic('Retained source-rich calibration world: ' + root);
    await fs.cp(original, source, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true });
    t.signal.throwIfAborted();
    await assert.rejects(fs.access(path.join(source, 'calibration')), { code: 'ENOENT' });
    await fs.mkdir(path.join(source, 'calibration/corpus'), { recursive: true });
    for (const file of common) await fs.writeFile(path.join(source, file), content(file, 21, 33000));
    for (const file of padding) await fs.writeFile(path.join(source, file), content(file, 5, 23000));
    await fs.writeFile(path.join(source, consumer), 'module.exports=value=>{if(typeof value!=="number")throw new TypeError("number required");return value};\n');
    await fs.writeFile(path.join(source, checker), checkText(false));
    await fs.writeFile(path.join(source, baselineChecker), checkText(true));
    const { openController } = await import(pathToFileURL(path.join(payload, 'dist/controller/index.js'))),
        { hash } = await import(pathToFileURL(path.join(payload, 'dist/controller/change-files.js'))),
        { historicalRoleInputBody } = await import(pathToFileURL(path.join(payload, 'dist/workflow/role-input.js')));
    let c = await openController({ installationHome: home, runtimeProfile }), current = false, targetSession, targetTiming;
    const sessions = new Map(), allIds = new Set(), nativeActions = [];
    const previousTmp = process.env.TMPDIR;
    process.env.TMPDIR = path.join(home, 'artifacts');
    try {
        await c.registerProject({ id: 'P', sourceRoot: source });
        const conversation = c.createConversation({ projectId: 'P' }).conversationId;
        const actions = [
            { name: 'write', arguments: { path: consumer, content: increment } },
            ...common.concat(padding).map(file => ({ name: 'edit', arguments: { path: file, edits: [{ oldText: marker(file, 0), newText: marker(file, 0, 'CAND') }] } })),
            { name: 'write', arguments: { path: candidateOnly, content: content(candidateOnly, 7, 33000, 'CAND') } }
        ];
        const model = {
            provider: 'source-rich-controller-calibration', modelId: 'fixture', definition: {
                api: 'source-rich-calibration-api', apiKey: 'fixture-only', baseUrl: 'http://unused.invalid', models: [{
                    id: 'fixture',
                    name: 'Controlled source-rich calibration',
                    reasoning: false,
                    input: ['text'],
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                    contextWindow: 8000000,
                    maxTokens: 20000
                }], streamSimple(selected, context) {
                    const callbackStartedAt = Date.now(), stream = createAssistantMessageEventStream();
                    void (async () => {
                        try {
                            t.signal.throwIfAborted();
                            const text = context.messages.find(message => message.role === 'user').content.filter(part => part.type === 'text').map(part => part.text).join(''),
                                role = text.match(/assigned (\w+) task/)?.[1];
                            assert.ok(role, 'Only actual governed role queries are allowed');
                            const wire = JSON.parse(historicalRoleInputBody(text, role)),
                                body = { ...wire, context: readFixtureMetadataContext(wire.context) };
                            if (!current) {
                                const failed = context.messages.findLast(message => message.role === 'toolResult' && message.isError);
                                if (failed) throw Error('CONTROLLED_SETUP_TOOL_FAILURE: ' + failed.toolName + ': ' + failed.content.filter(part => part.type === 'text').map(part => part.text).join('').slice(0, 256));
                            }
                            if (current && role === 'challenger') throw Error('CONTROLLED_P_ONLY_CALIBRATION_END: independent current challenge is intentionally not completed');
                            let session = sessions.get(text);
                            if (!session) {
                                const reads = [];
                                for (const manifest of wire.context.sourceDelivery?.sources ?? []) {
                                    const bytes = await fs.readFile(manifest.path);
                                    assert.equal(sha(bytes), manifest.sha256);
                                    const lines = bytes.toString('utf8').split('\n');
                                    for (let line = 1; line <= manifest.assessedLineCount; line++) {
                                        assert.ok(Buffer.byteLength(lines[line - 1]) <= 40000);
                                        reads.push({ path: manifest.path, offset: line, limit: 1 });
                                    }
                                }
                                session = {
                                    role, stage: body.context.stage, reads, next: 0, written: 0, callbacks: 0,
                                    start: performance.now(), manifests: wire.context.sourceDelivery?.sources ?? [],
                                    requiredScope: wire.requiredScope, firstProviderAt: new Date(callbackStartedAt).toISOString()
                                };
                                sessions.set(text, session);
                                if (current && role === 'planner') {
                                    targetSession = session;
                                    assert.equal(body.context.planningVerificationProfile.version, 14);
                                    assert.equal(reads.length, 343, 'Actual deferred source roster must match the reviewed calibration');
                                    assert.equal(session.manifests.length, 17);
                                }
                            }
                            session.callbacks++;
                            session.lastProviderAt = new Date(callbackStartedAt).toISOString();
                            let choice;
                            if (session.next < session.reads.length) {
                                const start = session.next, batch = fixtureSourceReadBatch(session.reads, start);
                                session.next = batch.nextOffset;
                                if (current && mode === 'missing-range' && start <= 7 && batch.nextOffset > 7) {
                                    const index = 7 - start,
                                        actual = batch.tools[index].arguments,
                                        manifest = session.manifests.find(item => item.path === actual.path);
                                    batch.tools[index] = { name: 'read', arguments: { ...actual, offset: manifest.assessedLineCount + 1 } };
                                    session.missingOriginal = { ...actual };
                                }
                                choice = { tools: batch.tools };
                            }
                            else if (role === 'implementer' && session.written < actions.length) choice = { tool: actions[session.written++] };
                            else {
                                const result = {
                                    version: 1,
                                    summary: 'Controlled source-rich native evidence calibration; no live semantic qualification',
                                    findings: [],
                                    assessedScope: wire.requiredScope
                                };
                                if (role === 'planner') result.plan = proposal(body.context.ownerSource);
                                if (role === 'challenger') result.alternatives = ['Reuse native owned source tools and original before-editor evidence'];
                                if (role === 'adjudicator') {
                                    result.decisions = [];
                                    result.inputDecisions = (body.context.sourceInputChain ?? []).filter(input => input.data.effectHold).map(input => ({
                                        inputId: input.input_id,
                                        directionRevision: input.revision,
                                        impact: 'explanation',
                                        reason: 'Retain exact controlled owner requirement and original BASE evidence',
                                        requirementIds: wire.requirements.map(r => r.id)
                                    }));
                                    if (body.context.stage === 'planning-adjudication') {
                                        result.planAccepted = true;
                                        result.acceptedPlan = body.context.planProposal;
                                    }
                                }
                                choice = { text: fixtureRoleText(result, body.context) };
                                session.submitted = true;
                            }
                            const prefix = `rich-${mode}-${role}-${sessions.size}-${session.callbacks}-${randomUUID()}`,
                                tools = fixtureToolCallContent(choice, prefix);
                            for (const tool of tools ?? []) {
                                assert.equal(allIds.has(tool.id), false);
                                allIds.add(tool.id);
                                nativeActions.push({ id: tool.id, name: tool.name, args: tool.arguments, target: current && role === 'planner' });
                            }
                            const message = {
                                role: 'assistant',
                                content: tools ?? [{ type: 'text', text: choice.text }],
                                api: selected.api,
                                provider: selected.provider,
                                model: selected.id,
                                usage,
                                stopReason: tools ? 'toolUse' : 'stop',
                                timestamp: Date.now()
                            };
                            stream.push({ type: 'done', reason: message.stopReason, message });
                            stream.end(message);
                        } catch (error) {
                            const message = {
                                role: 'assistant',
                                content: [],
                                api: selected.api,
                                provider: selected.provider,
                                model: selected.id,
                                usage,
                                stopReason: 'error',
                                errorMessage: String(error),
                                timestamp: Date.now()
                            };
                            stream.push({ type: 'error', reason: 'error', error: message });
                            stream.end(message);
                        }
                    })();
                    return stream;
                }
            }
        };
        const checked = await c.startConversationChange({
            projectId: 'P',
            conversationId: conversation,
            expectedGeneration: c.inspectConversation(conversation).generation,
            expectedModelRevision: c.getConversationModelChoice(conversation).revision,
            request: 'Repair the actual numeric consumer and update the explicitly declared calibration corpus markers without changing dependencies or checker evidence.',
            executionLimit: 1000,
            maximumSteps: 3,
            signal: t.signal,
            model
        });
        t.signal.throwIfAborted();
        const work = checked.workId;
        assert.equal(checked.recordedPhase, 'CHECKED', JSON.stringify(checked.blocked));
        assert.ok(checked.candidateVersion);
        assert.deepEqual(
            c.changeCore.version(checked.candidateVersion).data.delta.files.map(file => file.path).sort(),
            [consumer, candidateOnly, ...common, ...padding].sort(),
            'Every corpus marker must really change before the source-rich planner'
        );
        const witnesses = c.store.all("SELECT * FROM check_runs WHERE work=? AND status='baseline-observed'", work);
        assert.equal(witnesses.length, 1);
        const witness = witnesses[0],
            oldNative = JSON.parse(c.store.one('SELECT data FROM runs WHERE id=?', witness.run).data),
            candidate = checked.candidateVersion,
            sourceId = c.store.one('SELECT source FROM works WHERE id=?', work).source;
        const base = c.changeCore.version(checked.baseVersion);
        assert.ok(base.data.manifest.files.length > 20000, 'The actual large source/dependency manifest remains in this calibration');
        assert.ok(base.data.manifest.files.reduce((sum, file) => sum + file.size, 0) < 512 * 1024 * 1024);
        await fs.appendFile(
            path.join(payload, 'PRINCIPLES.md'),
            '\nControlled prospective source-rich calibration retains exact historical BASE facts and current evidence obligations.\n'
        );
        const refresh = c.inspectChangeCriteriaRefresh(work);
        assert.equal(refresh.eligible, true);
        t.signal.throwIfAborted();
        await c.refreshChangeCriteria({
            workId: work,
            expectedEpoch: refresh.epoch,
            expectedFingerprint: refresh.fingerprint,
            reason: 'Explicit controlled owner adopts current rules and preserves the exact original before-editor duty.'
        }, () => t.signal.throwIfAborted());
        t.signal.throwIfAborted();
        assert.equal(c.changeCore.verificationSupport(work).capability.version, 14);
        current = true;
        const observer = observeHistoricalReadWork(c.changeCore),
            beforeBudgets = c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work),
            role = c.changeCore.role;
        c.changeCore.role = async function(options, kind, ...args) {
            if (kind !== 'planner') return role.call(this, options, kind, ...args);
            const startedAt = Date.now(), start = performance.now();
            try { return await role.call(this, options, kind, ...args); } finally {
                targetTiming = { startedAt: new Date(startedAt).toISOString(), settledAt: new Date().toISOString(), elapsedMs: performance.now() - start };
            }
        };
        t.signal.throwIfAborted();
        const started = performance.now();
        let outcome;
        try {
            outcome = await c.driveChange({ workId: work, model, maximumSteps: 1, signal: t.signal });
        } finally {
            c.changeCore.role = role;
            observer.restore();
        }
        t.signal.throwIfAborted();
        const elapsedMs = performance.now() - started;
        const { scopes, requests, fresh } = observer.assertObserved();
        const guardWork = { points: scopes, requests, fresh };
        assert.ok(targetSession?.submitted);
        assert.equal(targetSession.next, 343);
        assert.equal(outcome.phase, 'BLOCKED');
        assert.equal(outcome.reviewReady, false);
        assert.equal(outcome.planVersion, null);
        assert.equal(outcome.candidateVersion, candidate);
        assert.deepEqual(c.store.one('SELECT * FROM check_runs WHERE id=?', witness.id), witness);
        assert.equal(c.store.one('SELECT source FROM works WHERE id=?', work).source, sourceId);
        const planner = c.store.one(
            "SELECT * FROM role_launches WHERE work=? AND role='planner' AND json_extract(data,'$.planningVerificationProfile.version')=14 ORDER BY rowid DESC LIMIT 1",
            work
        );
        assert.ok(planner);
        const run = c.store.one('SELECT * FROM runs WHERE id=?', planner.run),
            execution = JSON.parse(run.data),
            outputs = c.store.all('SELECT * FROM role_outputs WHERE launch=? ORDER BY rowid', planner.id),
            output = outputs.at(-1),
            metadata = JSON.parse(output.data),
            history = await import(pathToFileURL(path.join(payload, 'dist/controller/history.js'))),
            snapshot = await history.readNativeHistorySnapshot(execution.historyRef, execution.nativeCheckpoint),
            reads = snapshot.entries.filter(entry => entry.type === 'message' && entry.message.role === 'toolResult' && entry.message.toolName === 'read'),
            seal = snapshot.entries.find(entry => entry.type === 'custom' && entry.customType === 'gitjig.source-read-observation-census/v1');
        const actualActions = nativeActions.filter(action => action.target && action.name === 'read');
        assert.equal(actualActions.length, 343);
        assert.equal(new Set(actualActions.map(action => action.id)).size, 343);
        assert.equal(reads.length, 343);
        for (const action of actualActions) assert.ok(reads.some(entry => entry.message.toolCallId === action.id));
        assert.ok(seal);
        const success = reads.filter(entry => !entry.message.isError),
            failed = reads.filter(entry => entry.message.isError),
            renderedBytes = success.reduce((sum, entry) => sum + entry.message.content.filter(part => part.type === 'text').reduce((n, part) => n + Buffer.byteLength(part.text), 0), 0);
        assert.ok(renderedBytes > 10 * 1024 * 1024 && renderedBytes < 13 * 1024 * 1024);
        if (mode === 'healthy') {
            assert.equal(planner.status, 'COMPLETE');
            assert.equal(output.status, 'usable');
            assert.equal(success.length, 343);
            assert.equal(failed.length, 0);
            assert.equal(seal.data.references.length, 343);
            assert.equal(metadata.exposures.filter(exposure => exposure.producer === 'read').length, 343);
            const initialText = snapshot.entries.find(entry => entry.message?.role === 'user').message.content.filter(part => part.type === 'text').map(part => part.text).join(''),
                initialWire = JSON.parse(historicalRoleInputBody(initialText, 'planner')),
                prompt = metadata.exposures.filter(exposure => exposure.producer === 'prompt'),
                expectedPrompt = initialWire.sources.filter(source => source.exposeInPrompt).map(source => ({
                    launchId: planner.id, sourceId: source.id, version: source.version, side: source.side,
                    path: source.path, startLine: 1, endLine: source.lineCount, sourceSha256: source.sha256,
                    rangeSha256: source.sha256, producer: 'prompt'
                }));
            assert.equal(expectedPrompt.length, 10);
            assert.deepEqual(prompt, expectedPrompt);
            assert.equal(metadata.exposures.length, 343 + expectedPrompt.length);
            assert.equal(targetSession.callbacks, 19);
            const expected = {
                launchId: planner.id,
                sessionId: execution.nativeSessionId,
                checkpointLeafId: execution.nativeCheckpoint.leafId,
                entryId: metadata.nativeEntryId,
                role: 'planner',
                stage: 'planning',
                nativeIntent: JSON.parse(planner.data).nativeRoleIntent
            };
            assert.equal(
                history.readSelectedRoleOutput(history.readExpandedNativeCheckpointEntries(execution.historyRef, execution.nativeCheckpoint), expected, metadata.nativeSource),
                output.raw
            );
            const changed = structuredClone(snapshot.entries);
            changed.find(entry => entry.message?.role === 'toolResult' && entry.message.toolName === 'read').message.content[0].text += 'tamper';
            const body = changed.map(entry => JSON.stringify(entry) + '\n').join(''),
                file = path.join(root, 'tampered-cold-native.jsonl');
            await fs.writeFile(file, body);
            await assert.rejects(history.readNativeHistorySnapshot(file, execution.nativeCheckpoint));
            assert.throws(() => history.readSelectedRoleOutput(
                history.readExpandedNativeCheckpointEntries(file, { ...execution.nativeCheckpoint, bytes: Buffer.byteLength(body), sha256: sha(body) }),
                expected,
                metadata.nativeSource
            ));
        }
        else {
            assert.equal(success.length, 342);
            assert.equal(failed.length, 1);
            assert.equal(seal.data.references.length, 342);
            assert.notEqual(output.status, 'usable');
            assert.notEqual(planner.status, 'COMPLETE');
            assert.ok(metadata.issues.some(issue => issue.startsWith('UNEXPOSED_SCOPE:')));
            assert.ok(targetSession.missingOriginal);
        }
        assert.deepEqual(c.store.one('SELECT * FROM check_runs WHERE id=?', witness.id), witness);
        const afterBudgets = c.store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind', work);
        for (const before of beforeBudgets) {
            const after = afterBudgets.find(row => row.kind === before.kind);
            assert.equal(after.lim, before.lim);
            assert.ok(after.consumed >= before.consumed);
            assert.equal(after.reserved, 0);
        }
        const report = {
            version: 1, mode, controlled: true, liveProvider: false, engineQualification: false,
            wholeJourneyQualification: false, status: 'PLANNER_ONLY_CALIBRATION', root, payload, home,
            workId: work, plannerId: planner.id, plannerStatus: planner.status, outputId: output.id,
            outputStatus: output.status, currentProfile: 14, baseVersion: checked.baseVersion,
            candidateVersion: candidate, originalWitness: witness.id,
            baseManifestFiles: base.data.manifest.files.length, operationElapsedMs: elapsedMs,
            plannerTiming: targetTiming,
            hostBeforeProviderMs: Date.parse(targetSession.firstProviderAt) - Date.parse(targetTiming.startedAt),
            firstProviderAt: targetSession.firstProviderAt, lastProviderAt: targetSession.lastProviderAt,
            providerCallbacks: targetSession.callbacks, attemptedReads: reads.length,
            successfulReads: success.length, failedReads: failed.length,
            sourceTextBytes: targetSession.manifests.reduce((sum, item) => sum + item.bytes, 0), renderedBytes,
            censusReferences: seal.data.references.length, exposures: metadata.exposures.length, guardWork,
            nativeCheckpoint: execution.nativeCheckpoint, historyRef: execution.historyRef,
            rawSha256: sha(output.raw), beforeBudgets, afterBudgets, originalWitnessPreserved: true,
            noAcceptedCurrentPlan: true, originalOldCheckRunHash: sha(JSON.stringify(oldNative))
        };
        t.signal.throwIfAborted();
        t.diagnostic(JSON.stringify({
            mode,
            root,
            operationElapsedMs: elapsedMs,
            plannerTiming: targetTiming,
            providerCallbacks: report.providerCallbacks,
            reads: reads.length,
            renderedBytes,
            guardWork
        }));
        return report;
    } catch (error) {
        await fs.writeFile(
            path.join(root, 'calibration-failed.json'),
            JSON.stringify({
                version: 1,
                status: 'FAILED_NO_CALIBRATION_CLAIM',
                error: String(error).slice(0, 5000),
                root,
                targetTiming,
                target: targetSession ? {
                    callbacks: targetSession.callbacks,
                    scheduled: targetSession.next,
                    reads: targetSession.reads.length,
                    manifests: targetSession.manifests.map(m => ({ sourceId: m.sourceId, lines: m.assessedLineCount, bytes: m.bytes })),
                    submitted: targetSession.submitted ?? false
                } : null,
                roles: c.store.all("SELECT id,role,status,json_extract(data,'$.stage') stage FROM role_launches"),
                budgets: c.store.all('SELECT kind,lim,consumed,reserved FROM budgets')
            }, null, 2) + '\n'
        );
        throw error;
    } finally {
        try {
            await c.close();
        } finally {
            if (previousTmp === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = previousTmp;
        }
    }
}

test('source-rich planner checks 343 native Reads and rejects missing evidence', { skip: !enabled, timeout: calibrationTimeoutMs }, async t => {
    assert.ok(modes.every(mode => mode === 'healthy' || mode === 'missing-range'), 'Unknown calibration mode');
    const parent = process.env.GITJIG_SOURCE_RICH_CALIBRATION_ROOT,
        original = process.env.GITJIG_SOURCE_RICH_CALIBRATION_SOURCE;
    await validateCalibrationPaths(parent, original);
    const before = await inventory(original), identity = sha(JSON.stringify(before));
    assert.ok(before.filter(row => row.kind === 'file').length > 20000);
    t.signal.throwIfAborted();
    const shim = path.join(await fs.mkdtemp(path.join(parent, 'source-rich-scope-')), 'scope.mjs');
    await fs.writeFile(shim, 'export async function createScope(options){return globalThis.__sourceRichCalibrationScope(options)}');
    const hooks = registerHooks({
        resolve(specifier, context, next) {
            if (context.parentURL?.endsWith('/controller/change-core.js') && specifier.endsWith('/execution/container-scope.js')) return { url: pathToFileURL(shim).href, shortCircuit: true };
            return next(specifier, context);
        }
    });
    globalThis.__sourceRichCalibrationScope = async options => {
        t.signal.throwIfAborted();
        const home = await fs.mkdtemp(path.join(parent, 'source-rich-check-home-')),
            resolve = p => {
                const file = path.resolve(options.workRoot, p);
                assert.ok(file === options.workRoot || file.startsWith(options.workRoot + path.sep));
                return file;
            };
        return {
            workspaceRoot: options.workRoot, containerId: 'controlled-source-rich-calibration',
            validatePath: resolve, readFile: p => fs.readFile(resolve(p)), access: p => fs.access(resolve(p)),
            writeFile: async (p, text) => {
                assert.equal(options.readOnlyWork, false);
                await fs.writeFile(resolve(p), text);
            },
            mkdir: async p => {
                assert.equal(options.readOnlyWork, false);
                await fs.mkdir(resolve(p), { recursive: true });
            },
            exec: () => assert.fail('No model shell command'),
            execute: (command, settings) => runDeclaredCheck(command, settings, { cwd: options.workRoot, home, input: options.inputRoot }),
            close: async () => ({ state: 'removed' })
        };
    };
    const fetch = globalThis.fetch;
    globalThis.fetch = async () => { throw Error('No network or live provider in source-rich calibration'); };
    try {
        const reports = [];
        for (const mode of modes) {
            t.signal.throwIfAborted();
            const report = await world(t, parent, original, mode);
            await writeReceipt(path.join(report.root, 'calibration-result.json'), report, t.signal);
            reports.push(report);
        }
        assert.deepEqual(await inventory(original), before, 'Full original source/dependency inventory remains unchanged');
        const result = {
            version: 1,
            status: 'CALIBRATION_ONLY',
            originalSource: original,
            originalInventorySha256: identity,
            reports,
            selectedMode: selectedMode ?? 'both',
            limitations: [
                'Only the planner with profile 14 is measured. Installed and Goal journeys are outside this check.',
                'The run ends before a current plan is accepted or a new candidate is produced.',
                'The model and local scope are controlled. Live providers and the engine remain untested.'
            ]
        };
        const file = path.join(parent, 'source-rich-controller-calibration-' + randomUUID() + '.json');
        await writeReceipt(file, result, t.signal);
        t.diagnostic('Retained calibration receipt: ' + file);
    } finally {
        globalThis.fetch = fetch;
        delete globalThis.__sourceRichCalibrationScope;
        hooks.deregister();
    }
});
