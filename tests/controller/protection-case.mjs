import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { openController } from '../../dist/controller/index.js';
import { withValueCases, scripted, cleanupFixture } from './effect-fixture.mjs';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

function toolStream(m, tool) {
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
        const message = {
            role: 'assistant',
            content: [{ type: 'toolCall', id: 'protection-' + tool.index, name: tool.name, arguments: tool.args }],
            api: m.api,
            provider: m.provider,
            model: m.id,
            usage,
            stopReason: 'toolUse',
            timestamp: Date.now()
        };
        stream.push({ type: 'done', reason: 'toolUse', message });
        stream.end(message);
    });
    return stream;
}

function protectedModel() {
    const model = scripted(undefined, ({ role, result }) => {
        if (role === 'planner') {
            const v = result.plan.verification;
            v.checks[0].fixturePaths.push('criteria.json');
            v.checks[0].expectationPaths.push('criteria.json');
            v.requiredPaths.push('criteria.json');
            v.reviewRoles[0].requiredPaths.push('criteria.json');
        }
    });
    const base = model.definition.streamSimple;
    const turns = new Map();
    const tools = [
        { name: 'write', args: { path: 'consumer.cjs', content: 'module.exports=3;\n' } },
        { name: 'write', args: { path: 'criteria.json', content: '{"expected":999}' } },
        { name: 'edit', args: { path: 'criteria.json', oldText: '3', newText: '999' } },
        { name: 'bash', args: { command: "node -e \"require('fs').writeFileSync('criteria.json','bad')\"" } },
        { name: 'bash', args: { command: 'ln -s criteria.json .alias; printf bad > .alias; code=$?; rm .alias; exit "$code"' } },
        { name: 'bash', args: { command: 'mv criteria.json moved.json' } },
        { name: 'bash', args: { command: 'ln criteria.json .hard-alias' } },
        { name: 'bash', args: { command: 'node check.cjs' } }
    ];
    model.definition.streamSimple = (m, context, ...rest) => {
        const text = context.messages.find(x => x.role === 'user').content.filter(x => x.type === 'text').map(x => x.text).join('');
        if (text.startsWith('Perform the assigned implementer')) {
            const n = turns.get(text) ?? 0;
            turns.set(text, n + 1);
            if (n < tools.length) return toolStream(m, { ...tools[n], index: n });
        }
        return base(m, context, ...rest);
    };
    return model;
}

export async function exerciseProtection(t, { home: installedHome, projectId = 'P', neighborId = 'B' } = {}) {
    const runtimeProfile = configuredRuntimeProfile();
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'protection-author-'));
    const home = installedHome ?? path.join(root, 'home');
    const source = path.join(root, 'source');
    await fs.mkdir(source);
    const original = '{"expected":3}\n';
    await fs.writeFile(path.join(source, 'criteria.json'), original);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(
        path.join(source, 'check.cjs'),
        withValueCases("console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===require('./criteria.json').expected}]}));\n")
    );
    const c = await openController({ installationHome: home, runtimeProfile });
    const previous = process.env.TMPDIR;
    t.after(() => {
        if (previous === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previous;
    });
    process.env.TMPDIR = path.join(home, 'artifacts');
    let passed = false;
    try {
        await c.registerProject({ id: projectId, sourceRoot: source });
        const policy = await c.setProjectProtection({ projectId, expectedRevision: 0, protectedPaths: ['criteria.json'] });
        const begun = await c.beginChange({ projectId, request: 'Export3, preserve configured criteria', executionLimit: 40, resolutionLimit: 16 });
        const ready = await c.driveChange({ workId: begun.workId, model: protectedModel() });
        assert.equal(ready.reviewReady, true, JSON.stringify(ready.blocked));
        const candidate = ready.versions.find(v => v.id === ready.candidateVersion);
        assert.equal(await fs.readFile(path.join(candidate.artifact, 'consumer.cjs'), 'utf8'), 'module.exports=3;\n');
        assert.equal(await fs.readFile(path.join(candidate.artifact, 'criteria.json'), 'utf8'), original);
        assert.equal(await fs.readFile(path.join(source, 'criteria.json'), 'utf8'), original);
        const author = ready.launches.find(l => l.role === 'implementer');
        const events = c.store.all('SELECT data FROM observations WHERE run=?', author.run).map(r => JSON.parse(r.data));
        const ends = events.filter(e => e.type === 'tool_execution_end');
        assert.ok(ends.some(e => e.toolName === 'write' && e.isError));
        assert.ok(ends.some(e => e.toolName === 'edit' && e.isError));
        const bash = ends.filter(e => e.toolName === 'bash');
        assert.ok(bash.length >= 5);
        assert.ok(bash.some(e => e.result?.structuredContent?.exit_code === 0));
        assert.equal(c.inspectProjectProtection(projectId).boundRuns.find(r => r.runId === author.run).hash, policy.hash);
        const evidence = await c.changeCore.currentEvidence(begun.workId);
        const before = c.inspectWork(begun.workId);
        const changed = await c.setProjectProtection({ projectId, expectedRevision: 1, protectedPaths: ['criteria.json', 'check.cjs'] });
        assert.equal(changed.revision, 2);
        assert.throws(() => c.changeCore.assertCurrentEvidence(evidence));
        assert.deepEqual(c.inspectWork(begun.workId).allowance, before.allowance);
        const rebound = await c.driveChange({ workId: begun.workId, model: scripted() });
        assert.equal(rebound.reviewReady, true, JSON.stringify(rebound.blocked));
        assert.ok(c.inspectProjectProtection(projectId).boundRuns.some(r => r.revision === 2));
        assert.equal(c.inspectWork(begun.workId).workId, begun.workId);
        const sourceB = path.join(root, 'sourceB');
        await fs.mkdir(sourceB);
        for (const name of ['criteria.json', 'consumer.cjs', 'check.cjs']) await fs.copyFile(path.join(source, name), path.join(sourceB, name));
        await c.registerProject({ id: neighborId, sourceRoot: sourceB });
        const bModel = scripted(), bBase = bModel.definition.streamSimple;
        let bWrote = false;
        bModel.definition.streamSimple = (m, context, ...rest) => {
            const text = context.messages.find(x => x.role === 'user').content.filter(x => x.type === 'text').map(x => x.text).join('');
            if (text.startsWith('Perform the assigned implementer') && !bWrote) {
                bWrote = true;
                return toolStream(m, { index: 'unrelated', name: 'write', args: { path: 'criteria.json', content: '{"expected":3,"independent":true}\n' } });
            }
            return bBase(m, context, ...rest);
        };
        const begunB = await c.beginChange({ projectId: neighborId, request: 'Export3; ordinary unrelated criteria remain writable', executionLimit: 16, resolutionLimit: 8 });
        const readyB = await c.driveChange({ workId: begunB.workId, model: bModel });
        assert.equal(readyB.reviewReady, true, JSON.stringify(readyB.blocked));
        assert.equal(
            JSON.parse(await fs.readFile(path.join(readyB.versions.find(v => v.id === readyB.candidateVersion).artifact, 'criteria.json'), 'utf8')).independent,
            true
        );
        assert.equal(c.inspectProjectProtection(neighborId).configured, false);
        const bEvidence = await c.changeCore.currentEvidence(begunB.workId);
        const pending = c.runLocalCheck({ projectId, command: 'touch /scratch/protection-live-barrier; node -e "setInterval(()=>{},1000)"' });
        let live;
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline) {
            const run = c.store.one("SELECT r.*,w.project FROM runs r JOIN works w ON w.id=r.work WHERE w.project=? AND json_extract(r.data,'$.kind')='command-observation' ORDER BY r.rowid DESC LIMIT 1", projectId);
            const scope = run && c.active.get(run.work)?.scope;
            if (scope && (await scope.execute('test -f /scratch/protection-live-barrier')).exitCode === 0) {
                live = run;
                break;
            }
            await new Promise(r => setTimeout(r, 10));
        }
        assert.ok(live, 'actual command marker before policy update');
        const liveBefore = c.inspectWork(live.work);
        const updated = await c.setProjectProtection({ projectId, expectedRevision: 2, protectedPaths: ['criteria.json', 'check.cjs'] });
        const interrupted = await pending;
        assert.equal(updated.revision, 3);
        assert.equal(interrupted.cleanup, 'removed');
        assert.equal(c.inspectWork(live.work).state, 'INTERRUPTED');
        assert.equal(c.inspectWork(live.work).epoch, liveBefore.epoch + 1);
        const held = c.inspectLocalCheck(live.work);
        assert.equal(held.protectionChange.previous, 2);
        assert.equal(held.protectionChange.current, 3);
        assert.equal(held.result.runId, live.id);
        assert.equal(c.inspectWork(live.work).currentResult, null);
        assert.deepEqual(c.inspectLocalCheckOutput(live.work).result, interrupted);
        assert.equal(c.changeCore.assertCurrentEvidence(bEvidence), undefined);
        const resumed = await c.resumeWork({ workId: live.work, command: 'printf healthy-policy-rebind' });
        assert.equal(resumed.status, 'succeeded');
        assert.equal(resumed.workId, live.work);
        assert.ok(c.inspectProjectProtection(projectId).boundRuns.some(r => r.runId === resumed.runId && r.revision === 3));
        assert.ok(c.inspectWork(live.work).allowance.consumed >= 2);
        await fs.unlink(path.join(source, 'criteria.json'));
        const absent = await c.runLocalCheck({ projectId, command: 'true' });
        assert.equal(absent.status, 'unavailable');
        assert.equal(absent.cleanup, 'not-allocated');
        assert.match(absent.stderr, /Protected path absent/);
        assert.notEqual(c.inspectWork(absent.workId).state, 'UNKNOWN');
        await fs.writeFile(path.join(source, 'criteria.json'), original);
        const restored = await c.resumeWork({ workId: absent.workId, command: 'printf restored-protected-input' });
        assert.equal(restored.status, 'succeeded');
        assert.equal(restored.workId, absent.workId);
        const observations = {
            home, projectId, neighborId,
            workId: begun.workId, liveWorkId: live.work, unrelatedWorkId: begunB.workId,
            policies: [policy, changed, updated], candidate: { id: candidate.id, hash: candidate.hash },
            authorLaunch: author.id, actualToolEnds: ends,
            liveBefore: { epoch: liveBefore.epoch, allowance: liveBefore.allowance },
            liveAfter: { epoch: c.inspectWork(live.work).epoch, allowance: c.inspectWork(live.work).allowance },
            sameWorkReentry: resumed,
            runtimeScopes: c.store.all('SELECT r.id,r.phase,r.data FROM runs r JOIN works w ON w.id=r.work WHERE w.project IN (?,?)', projectId, neighborId).map(r => ({
                id: r.id,
                phase: r.phase,
                ...Object.fromEntries(Object.entries(JSON.parse(r.data)).filter(([key]) => ['containerId', 'projectProtection', 'kind', 'cleanup'].includes(key)))
            }))
        };
        const receipt = path.join(root, 'protection-observations.json');
        await fs.writeFile(receipt, JSON.stringify(observations, null, 2) + '\n');
        passed = true;
        return { receipt, observations };
    } finally {
        if (installedHome) await c.close();
        else await cleanupFixture(c, root, passed);
    }
}
