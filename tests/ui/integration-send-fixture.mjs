import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { integrationWorld } from '../controller/integration-registry-fixture.mjs';
import { readCommand } from './integration-command-fixture.mjs';
import { execute } from './integration-read-fixture.mjs';

export async function integrationSendWorld(t, { gate = true, binary } = {}) {
    const f = await integrationWorld(t);
    const op = await f.prepare();
    const clientRoot = path.join(f.home, 'effects', op.operationId, 'client');
    if (typeof binary === 'function') binary = await binary(f, op);
    t.signal.throwIfAborted();
    if (binary) f.c.effects.h.options.effectsProfile = { gitBinary: binary };

    const target = JSON.parse(f.c.store.one('SELECT data FROM effect_targets WHERE id=?', op.targetId).data).target;
    const client = await f.c.effects.client(clientRoot, false, false, undefined, undefined, t.signal);
    try {
        await client.fetchLocalBasis(target, f.basis, t.signal);
    } finally {
        await client.close();
    }
    t.signal.throwIfAborted();
    const command = args => execute(f.git, ['--git-dir=' + path.join(clientRoot, 'client.git'), ...args], {
        env: f.env, timeout: 4000, signal: t.signal
    });
    const tree = (await command(['rev-parse', f.basis + '^{tree}'])).stdout.trim();
    const message = 'Owned Gitjig integration\nOperation: ' + op.operationId;
    const integration = (await command(['commit-tree', tree, '-p', f.basis, '-m', message])).stdout.trim();

    // Only the procedure checkpoint is synthetic. The unchanged gate must refuse it.
    t.signal.throwIfAborted();
    f.c.store.run(
        `UPDATE effect_operations SET phase='RESERVED',
            data=json_set(data,'$.expectedBase',?,'$.headCommit',?,'$.integrationCommit',?,
                '$.clientRoot',?,'$.clientInitialized',json('true')) WHERE id=?`,
        f.basis, integration, integration, clientRoot, op.operationId
    );
    const evidence = JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', op.operationId).data).evidence;
    const originalGate = f.c.changeCore.assertCurrentEvidence.bind(f.c.changeCore);
    if (gate) f.c.changeCore.assertCurrentEvidence = value => assert.deepEqual(value, evidence, 'Synthetic exact checkpoint differs');
    const conversation = f.c.createConversation().conversationId;
    async function head() {
        const args = ['--git-dir=' + f.receiver, 'rev-parse', 'refs/heads/main'];
        return (await execute(f.git, args, { env: f.env, signal: t.signal })).stdout.trim();
    }
    return { ...f, op, clientRoot, integration, evidence, conversation, originalGate, head };
}

export const sendChoices = [
    'Retained integrations', 'local-git', 'Review and send original prepared integration',
    'Send this original prepared integration', 'Back without action', 'Back', 'Close'
];

export async function holdPreflight(f, act) {
    const client = f.c.effects.client.bind(f.c.effects);
    f.c.effects.client = async (...args) => {
        const native = await client(...args);
        const prepare = native.prepareForwardSend.bind(native);
        native.prepareForwardSend = async (...input) => {
            const result = await prepare(...input);
            await act();
            return result;
        };
        return native;
    };
}

export async function waitFile(file) {
    for (let i = 0; i < 500; i++) {
        try {
            return await fs.readFile(file, 'utf8');
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw Error('Owned native marker unavailable: ' + file);
}

export function readSendCommand(f, choices, inputs = [], extra = {}) {
    return readCommand(f, choices, inputs, { acceptReviewPages: true, ...extra });
}
