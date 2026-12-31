import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { configureOwnedPublicationFixture } from '../../.qualification/controller-testing.js';
import { configuredRuntimeProfile, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { withValueCases } from './effect-fixture.mjs';
import { toolReceipt } from './assignment-steps-fixture.mjs';
import { issue, publicationServer, target } from './publication-fixture.mjs';

export async function withPublicationProject({ origin, bootstrap = false } = {}, run) {
    const runtimeProfile = configuredRuntimeProfile();
    const root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'publication-'));
    const home = path.join(root, 'home'), source = path.join(root, 'source');
    const previousTemp = process.env.TMPDIR;
    let c, server, passed = false;
    try {
        await fs.mkdir(source);
        if (bootstrap) {
            await fs.writeFile(path.join(source, 'source.txt'), 'ordinary investigation input');
        } else {
            await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
            const check = withValueCases("console.log(JSON.stringify({version:1,assertions:[{id:'three',passed:require('./consumer.cjs')===3}]}));\n");
            await fs.writeFile(path.join(source, 'check.cjs'), check);
        }
        // The crash test's parent owns the loopback host across process restart.
        if (!origin) server = await publicationServer();
        async function reopen() {
            await c?.close();
            c = await openController({ installationHome: home, runtimeProfile,
                interactionDelegation: { projectIds: ['P'], maxAssignments: 1 } });
            process.env.TMPDIR = path.join(home, 'artifacts');
            configureOwnedPublicationFixture(c, { origin: origin ?? server.origin, token: 'fixture-original' });
            return c;
        }
        await reopen();
        await c.registerProject({ id: 'P', sourceRoot: source });
        const { targetId } = c.registerPublicationTarget({ target, visibility: 'public' });
        let initial;
        if (!bootstrap) {
            initial = await c.prepareOwnerPublication({ targetId, action: issue() });
            assert.equal((await c.dispatchPublication({ operationId: initial.operationId })).phase, 'CONFIRMED');
        }
        c.configurePublicationDelegations([{
            targetId, actions: [bootstrap ? 'create-issue' : 'create-comment:reviewed-summary'], operationLimit: 1, projectIds: ['P'],
        }]);
        await run({ c, root, home, source, server, targetId, initial, reopen });
        passed = true;
    } finally {
        try {
            try { await c?.close(); } finally { await server?.close(); }
            if (passed) await fs.rm(root, { recursive: true, force: true });
        } finally {
            if (!passed) console.error('Retained publication fixture ' + root);
            if (previousTemp === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = previousTemp;
        }
    }
}

export async function startSummary(c, model) {
    const { conversationId } = c.createConversation();
    await c.queueConversationInput({
        conversationId, expectedGeneration: 0, mode: 'idle',
        text: 'Implement exports3, review it independently, then publish only the actual verified summary',
    });
    const first = await c.runConversation({ conversationId, model });
    assert.equal(first.status, 'waiting');
    return { conversationId, first };
}

export function requestSummary(context, targetId, body = 'Scoped current verification summary without a landing claim') {
    const { assignmentId } = toolReceipt(context, 'conversation_assign');
    return { tool: { name: 'conversation_publish', arguments: {
        targetId, reviewedAssignmentId: assignmentId, action: {
            kind: 'create-comment', parent: { kind: 'issue', number: 1, nodeId: 'I100' }, purpose: 'reviewed-summary', body,
        },
    } } };
}

export function summaryStep(context, turn, targetId, body) {
    if (turn === 0) return { tool: { name: 'conversation_assign', arguments: {
        projectId: 'P', operation: 'change', instructions: 'Consumer exports3 with current tests and independent review',
        resultDependency: true,
    } } };
    if (turn === 2) return requestSummary(context, targetId, body);
    assert.ok(turn === 1 || turn === 3);
    const { assignmentId } = toolReceipt(context, turn === 1 ? 'conversation_assign' : 'conversation_publish');
    return { tool: { name: 'conversation_wait', arguments: { resultHandles: [assignmentId] } } };
}
