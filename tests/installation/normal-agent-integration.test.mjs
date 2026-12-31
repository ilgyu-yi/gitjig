// The coordinator uses the home retained by owner publication and CLI integration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installedQualificationModule } from './qualification-sidecar.mjs';
import { copyHostedFixtures } from './normal-installed-fixtures.mjs';
import { agentTables } from './normal-installed-ledger.mjs';
import {
    assertCurrentBinding, assertRetainedRows, installedSession, readInstalledTarget, readPriorOperation, sha,
} from './normal-installed-session.mjs';

async function assertIntegration(receipt) {
    if (receipt.status !== 'PASSED READONLY CONTINUATION OF COMPLETED INSTALLED NORMAL B AFTER A') {
        assert.equal(receipt.status, 'PASSED OWNED INSTALLED NORMAL B AFTER A');
        return;
    }

    // Historical continuations require the exact original failure and a confirmed operation.
    assert.ok(path.isAbsolute(receipt.originalReceipt));
    const bytes = await fs.readFile(receipt.originalReceipt);
    const original = JSON.parse(bytes);
    assert.equal(sha(bytes), receipt.originalReceiptSha256);
    assert.equal(original.status, 'FAILED; exact partial world retained, no DB reset');
    for (const key of ['home', 'payloadId', 'root', 'node']) assert.equal(receipt[key], original[key]);
    assert.deepEqual(receipt.before, original.before);
    assert.deepEqual(receipt.outcome, original.outcome);
    assert.equal(receipt.after.activeRuns, 0);
    assert.equal(receipt.outcome.phase, 'CONFIRMED');
    assert.equal(receipt.outcome.nativePushes, 1);
    assert.equal(receipt.outcome.separateCliProcesses, true);
    assert.ok(receipt.after.operations.some(row => row.id === receipt.outcome.operationId &&
        row.work === receipt.outcome.workId && row.phase === 'CONFIRMED'));
    assertRetainedRows(receipt);
}

function priorReference({ file, receipt, sha256 }) {
    return {
        file, status: receipt.status, sha256, root: receipt.root,
        originalReceipt: receipt.originalReceipt ?? null,
        originalReceiptSha256: receipt.originalReceiptSha256 ?? null,
    };
}

function assertRetainedHistory(before, after) {
    for (const table of agentTables) {
        const available = new Map();
        for (const row of after.rows[table]) {
            const key = JSON.stringify(row);
            available.set(key, (available.get(key) ?? 0) + 1);
        }
        for (const old of before.rows[table]) {
            const key = JSON.stringify(old);
            assert.ok(available.get(key) > 0, 'Every earlier row and field must survive in ' + table);
            available.set(key, available.get(key) - 1);
        }
    }
}

test('installed coordinator assigns, waits and integrates while preserving earlier work', { timeout: 120000 }, async t => {
    const target = await readInstalledTarget();
    assert.ok(process.env.GITJIG_DOCKER_CONTEXT && process.env.GITJIG_RUNTIME_IMAGE, 'Explicit owned runtime required');
    const { home, payloadId, receiptPath: selectedPath, payload, node } = target;
    const publication = await readPriorOperation(target, process.env.GITJIG_INSTALLED_NORMAL_PUBLICATION_RECEIPT);
    assert.equal(publication.receipt.status, 'PASSED OWNED INSTALLED NORMAL A');
    const integration = await readPriorOperation(target, process.env.GITJIG_INSTALLED_NORMAL_INTEGRATION_RECEIPT);
    await assertIntegration(integration.receipt);
    const priors = [publication, integration].map(priorReference);

    const session = await installedSession('agent-integration', target);
    const { root, io, url, adaptations, run, recordRuntime, readLedger, tracePrelude, retain } = session;
    const { read, write, replace } = io;
    t.diagnostic('Retained installed coordinator harness: ' + root);
    const suffix = sha(root).slice(0, 10);
    const projectId = 'P-installed-normal-B-agent-' + suffix;
    const repository = 'installed-b-agent-' + suffix;
    const repositoryId = 200000000 + parseInt(suffix.slice(0, 6), 16);
    const repositoryNodeId = 'Installed-B-agent-' + suffix;
    const evidence = {
        status: 'PREPARED', selectedPath, home, payloadId, payload, node, root, projectId, repository, repositoryId,
        repositoryNodeId, priors, ...adaptations,
        scope: 'Owned installed normal PUBLIC B coordinator+WAIT; no account, paid model, provider/P7 claim',
    };

    try {
        await recordRuntime(evidence, [
            'dist/controller/index.js', 'dist/controller/controller.js', 'dist/controller/ordinary.js',
            'dist/controller/interaction.js', 'dist/controller/change-core.js', 'dist/controller/effects.js',
            'dist/controller/hostedintegration.js', 'dist/controller/capacity.js', 'dist/effects/index.js',
            'dist/effects/native-git.js', 'dist/effects/git-process-child.js',
            'node_modules/@earendil-works/pi-ai/dist/compat.js',
            'node_modules/@earendil-works/pi-coding-agent/dist/index.js',
        ]);
        evidence.before = await readLedger('before', 'prior-A-B-snapshot');
        assert.equal(await fs.realpath(evidence.before.runtimeNode), await fs.realpath(node));
        assert.equal(evidence.before.rows.projects.some(row => row.id === projectId), false, 'Expected a fresh project');
        const previous = integration.receipt.outcome;
        assert.ok(evidence.before.rows.effect_operations.some(row => row.id === previous.operationId &&
            row.work === previous.workId && row.phase === 'CONFIRMED'), 'Earlier CLI integration must exist');

        await copyHostedFixtures(io, { payload, home, projectId, repository, repositoryId, repositoryNodeId });
        const guard = await write('no-external.mjs', await read('tests/normal-hosted/no-external.mjs')), outcomeFile = path.join(root, 'agent-outcome.json');
        let consumer = await read('tests/controller/normal-landing-agent.test.mjs');
        consumer = replace('consumer installed Controller', consumer, "'../../dist/controller/index.js'", JSON.stringify(url('dist/controller/index.js')));
        consumer = replace('consumer installed testing', consumer, "'../../.qualification/controller-testing.js'", JSON.stringify(installedQualificationModule(payload, 'controller-testing.js')));
        consumer = replace('consumer same installed home', consumer, "installationHome:path.join(f.native.root,'home')", 'installationHome:' + JSON.stringify(home));
        consumer = replace('consumer unique project', consumer, "'P'", JSON.stringify(projectId), 3);
        const assignment = 'const parent=c.createConversation(),model=';
        consumer = replace('capture preceding operation IDs before any new assignment', consumer, assignment,
            "const priorOperationIds=new Set(c.store.all('SELECT id FROM effect_operations').map(row=>row.id));" + assignment);
        consumer = replace('scope original exactly-one operation assertion to actual new lineage', consumer,
            "const operations=c.store.all('SELECT * FROM effect_operations');", `
const operations = c.store.all('SELECT * FROM effect_operations').filter(row => !priorOperationIds.has(row.id));
assert.ok(operations.every(row => c.store.one('SELECT project FROM works WHERE id=?', row.work).project === ${JSON.stringify(projectId)}),
    'Only operations for the new project are selected');`);
        const record = "t.diagnostic(JSON.stringify({fixture:f.native.root,parent:parent.conversationId,workId:started.workId," +
            "operationId:operations[0].id,grantId:grant.id,phase:'CONFIRMED',actualPushes:1," +
            "parentState:c.inspectConversation(parent.conversationId).state}));";
        consumer = replace('retain original diagnostic plus exact native history and lineage receipt', consumer, record, record + `
await (await import('node:fs/promises')).writeFile(${JSON.stringify(outcomeFile)}, JSON.stringify({
    fixture: f.native.root, parent: parent.conversationId, workId: started.workId, operation: operations[0],
    grant, nativeHistory, parentState: c.inspectConversation(parent.conversationId).state,
    actualPushes: f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length,
    activeCapacity: c.store.all("SELECT * FROM capacity_leases WHERE state IN ('QUEUED','ACTIVE')").length,
    assignments: c.store.all('SELECT * FROM conversation_assignments WHERE source_conversation=?', parent.conversationId),
}));`);
        const consumerFile = await write('normal-agent-consumer.test.mjs', consumer);
        const traceFile = path.join(root, 'runtime-trace.jsonl');
        const trace = await write('installed-trace.mjs', await tracePrelude(traceFile));
        for (const name of ['effect-fixture.mjs', 'hosted-integration-fixture.mjs', 'hosted-core-fixture.mjs', 'normal-agent-consumer.test.mjs']) {
            const body = await fs.readFile(path.join(root, name), 'utf8');
            for (const token of ['../../dist/', '@earendil-works/pi-ai/compat'])
                assert.equal(body.includes(token), false, 'Checkout fallback retained: ' + name + ' ' + token);
        }
        await fs.writeFile(path.join(root, 'adaptations.json'), JSON.stringify(adaptations, null, 2));
        await run('actual-installed-normal-agent', ['--import', trace, '--import', guard, '--test', '--test-concurrency=1', consumerFile], 105000);
        evidence.outcome = JSON.parse(await fs.readFile(outcomeFile, 'utf8'));
        assert.equal(evidence.outcome.operation.phase, 'CONFIRMED');
        assert.equal(evidence.outcome.actualPushes, 1);
        assert.equal(evidence.outcome.activeCapacity, 0);
        assert.ok(evidence.outcome.nativeHistory.some(entry => entry.type === 'message' &&
            entry.message.role === 'toolResult' && entry.message.toolName === 'conversation_integrate'));

        evidence.trace = (await fs.readFile(traceFile, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
        assert.ok(evidence.trace.some(row => row.sdk.some(value => value.includes('/pi-coding-agent/'))), 'Installed coding SDK must load');
        const installedRoot = pathToFileURL(payload + path.sep).href;
        for (const row of evidence.trace) {
            assert.equal(await fs.realpath(row.node), await fs.realpath(node));
            assert.ok(row.sdk.every(value => value.startsWith(installedRoot)));
            assert.ok(row.product.every(value => value.startsWith(installedRoot)));
        }

        evidence.after = await readLedger('after', 'preserved-prior-A-B-ledger');
        assertRetainedHistory(evidence.before, evidence.after);
        assert.equal(evidence.after.rows.effect_operations.length, evidence.before.rows.effect_operations.length + 1);
        assert.ok(evidence.after.rows.effect_operations.some(row => row.id === evidence.outcome.operation.id));
        await assertCurrentBinding(target);
        evidence.status = 'PASSED OWNED INSTALLED NORMAL B AGENT AFTER A+B';
    } catch (error) {
        evidence.status = 'FAILED; exact partial installed world retained';
        evidence.error = String(error.message);
        throw error;
    } finally {
        await retain(evidence, process.env.GITJIG_INSTALLED_NORMAL_AGENT_INTEGRATION_RECEIPT);
    }
});
