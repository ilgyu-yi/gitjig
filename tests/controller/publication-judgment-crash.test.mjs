import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { configureOwnedPublicationFixture } from '../../.qualification/controller-testing.js';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { publicationServer } from './publication-fixture.mjs';
import { recoveryAgent } from './publication-recovery-fixture.mjs';
import { settledRoot } from './effect-fixture.mjs';

async function interruptJudgment(signal, origin, root) {
    const marker = path.join(root, 'marker.json');
    const child = spawn(process.execPath, ['tests/controller/publication-judgment-crash-child.mjs', origin, marker], {
        env: { ...process.env, GITJIG_RUNTIME_FIXTURE_ROOT: root }, stdio: ['ignore', 'ignore', 'pipe'],
        signal, killSignal: 'SIGKILL',
    });
    let errors = '', failure;
    child.stderr.on('data', chunk => { errors += chunk; });
    child.on('error', error => { failure = error; });
    const exit = await new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
    if (failure) throw failure;
    assert.deepEqual(exit, { code: null, signal: 'SIGKILL' }, errors);
    const receipt = JSON.parse(await fs.readFile(marker, 'utf8'));
    assert.equal(path.dirname(receipt.root), root);
    assert.equal(receipt.home, path.join(receipt.root, 'home'));
    assert.ok(receipt.nativeEntries.length);
    return receipt;
}

test('a payload finding survives process death before collection and is repaired once on the original operation', { timeout: 180_000 }, async t => {
    const runtimeProfile = configuredRuntimeProfile();
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'publication-crash-'));
    const previousTemp = process.env.TMPDIR;
    let server, c, passed = false;
    try {
        server = await publicationServer();
        const receipt = await interruptJudgment(t.signal, server.origin, root);
        assert.equal(server.rows.length, 1);
        const { operationId, workId, parentId: conversationId, home } = receipt;
        const reopen = async (interactionDelegation) => {
            await c?.close();
            c = await openController({ installationHome: home, runtimeProfile, interactionDelegation });
            process.env.TMPDIR = path.join(home, 'artifacts');
            configureOwnedPublicationFixture(c, { origin: server.origin, token: 'fixture-original' });
        };
        const operations = () => c.store.one('SELECT COUNT(*) AS n FROM effect_operations WHERE work=?', workId).n;
        const findings = () => c.store.all('SELECT * FROM finding_occurrences WHERE work=? ORDER BY rowid', workId);
        await reopen();
        const recovered = c.inspectPublication(operationId);
        assert.equal(recovered.phase, 'REFUSED');
        assert.equal(recovered.findingProjection.rows.length, 1);
        const [finding] = recovered.findingProjection.rows;
        assert.ok(finding.description.includes('export4'));
        assert.equal(finding.launchId, receipt.launchId);
        assert.ok(receipt.nativeEntries.includes(finding.nativeEntryId));
        const snapshot = findings(), budget = c.inspectWork(workId).allowance;
        assert.equal(budget.reserved, 0);
        const run = c.store.one('SELECT * FROM runs WHERE id=?', receipt.runId);
        assert.equal(run.phase, 'INTERRUPTED');
        assert.equal(JSON.parse(run.data).publicationHistoryRecovery, 'actual-native-entries-collected');
        assert.equal(operations(), 1);

        const agent = recoveryAgent(recovered.targetId);
        const parentWork = c.inspectConversation(conversationId).workId;
        const before = c.inspectWork(parentWork).allowance;
        await assert.rejects(c.runConversation({ conversationId, model: agent.model }), /current project authority/);
        assert.equal(c.inspectConversation(conversationId).state, 'WAITING');
        assert.deepEqual(c.inspectWork(parentWork).allowance, before);
        assert.equal(agent.judgments, 0);

        await reopen({ projectIds: ['P'], maxAssignments: 1 });
        assert.deepEqual(findings(), snapshot);
        assert.deepEqual(c.inspectWork(workId).allowance, budget);
        assert.equal(server.rows.length, 1);
        const resumed = await c.runConversation({ conversationId, model: agent.model });
        assert.equal(resumed.workId, parentWork);
        await c.ordinaryCore.drain();
        assert.ok(settledRoot(c, conversationId, parentWork, 4), JSON.stringify(c.inspectPublication(operationId)));
        assert.equal(agent.judgments, 1);
        assert.equal(server.rows.length, 2);
        assert.ok(server.rows[1].body.includes('Consumer exports3 (corrected from actual independent finding ' + finding.occurrenceId));
        assert.equal(c.inspectPublication(operationId).phase, 'CONFIRMED');
        assert.ok(c.inspectChange(workId).reviewReady);
        assert.equal(operations(), 1);
        assert.equal(c.inspectWork(workId).allowance.consumed, budget.consumed + 3);
        passed = true;
    } finally {
        try {
            try { await c?.close(); } finally { await server?.close(); }
            if (passed) await fs.rm(root, { recursive: true, force: true });
        } finally {
            if (previousTemp === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = previousTemp;
            if (!passed) t.diagnostic('Retained interrupted judgment ' + root);
        }
    }
});
