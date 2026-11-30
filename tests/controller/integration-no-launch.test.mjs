import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {integrationSendWorld} from '../ui/integration-send-fixture.mjs';
import {createForwardNoLaunchFault} from '../helpers/forward-no-launch-fault.mjs';

const execute = promisify(execFile);
const here = fileURLToPath(import.meta.url);
const supervisor = fileURLToPath(new URL('../../dist/effects/git-process-child.js', import.meta.url));
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

async function worker(mode) {
    const after = [];
    let executable, callLog;
    const f = await integrationSendWorld({after: cleanup => after.push(cleanup), diagnostic: line => process.stderr.write(line + '\n')}, {
        // Only the retained procedure checkpoint is synthetic. The prepared
        // client, final command, no-Git evidence, and settlement are real.
        gate: true,
        binary: async original => {
            executable = path.join(original.root, 'owned-git');
            callLog = path.join(original.root, 'git-calls');
            await fs.writeFile(executable, `#!/bin/sh\nprintf 'called\\n' >> ${quote(callLog)}\nexec ${quote(original.git)} "$@"\n`, {mode: 0o700});
            return executable;
        },
    });
    try {
        delete f.c.options.effectsProfile;
        const operationId = f.op.operationId;
        const op = () => f.c.store.one('SELECT * FROM effect_operations WHERE id=?', operationId);
        const operation = op(), sourceId = f.c.store.one('SELECT source FROM works WHERE id=?', operation.work).source;
        const ownSource = f.c.store.one('SELECT raw FROM sources WHERE id=?', sourceId).raw;
        const grant = () => f.c.store.one('SELECT * FROM effect_delegations WHERE id=?', operation.grant_id);
        const priorGrant = grant(), priorReceipts = f.c.store.all('SELECT * FROM effect_receipts WHERE operation=? ORDER BY rowid', operationId);
        const fault = mode === 'legacy-scalar' ? undefined : await createForwardNoLaunchFault(f.root, {gitBinary: executable, clientRoot: f.clientRoot, supervisor});
        if (fault) await import(pathToFileURL(fault.parentPreload).href);
        const open = f.c.effects.client.bind(f.c.effects);
        let actual, dispatchRun, replacementRun, beforeLaunchCalls;
        f.c.effects.client = async (...args) => {
            const client = await open(...args), spawn = client.spawnPreparedForwardSend.bind(client);
            client.spawnPreparedForwardSend = async handle => {
                beforeLaunchCalls = await fs.readFile(callLog, 'utf8');
                if (mode === 'legacy-scalar') await fs.appendFile(executable, '# Changed before supervisor spawn\n');
                actual = await spawn(handle);
                dispatchRun = JSON.parse(op().data).dispatchRun;
                if (mode === 'replaced-intent') {
                    replacementRun = dispatchRun + 1;
                    f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.dispatchRun',?) WHERE id=?", replacementRun, operationId);
                } else if (mode === 'changed-source') {
                    f.c.store.run('UPDATE sources SET raw=? WHERE id=?', ownSource + ' · changed before settlement', sourceId);
                }
                return actual;
            };
            return client;
        };
        const review = f.c.inspectIntegrationDispatch(operationId), suggestion = await f.c.suggestIntegrationGitProfile(operationId);
        assert.ok(suggestion);
        const result = await f.c.dispatchRetainedIntegration({operationId, expectedContext: review.contextFingerprint,
            gitProfile: suggestion.profile, gitBinaryIdentity: suggestion.binaryIdentity});
        const retained = op(), data = JSON.parse(retained.data);
        assert.equal(result.operationId, operationId);
        assert.equal(retained.work, operation.work); assert.equal(retained.target, operation.target); assert.equal(retained.grant_id, operation.grant_id);
        assert.deepEqual(grant(), priorGrant);
        assert.equal(await f.head(), f.basis);
        assert.equal(await fs.readFile(callLog, 'utf8'), beforeLaunchCalls);
        assert.equal(actual.handoff, 'not-started');
        assert.equal(typeof dispatchRun, 'number');
        if (fault) {
            const observed = JSON.parse(await fs.readFile(fault.faultMarker, 'utf8'));
            assert.equal(actual.noLaunch.commandId, observed.commandId);
            assert.equal(actual.noLaunch.launcherPid, observed.supervisorPid);
        } else assert.equal(actual.noLaunch, undefined);
        const receipts = f.c.store.all('SELECT * FROM effect_receipts WHERE operation=? ORDER BY rowid', operationId);
        assert.deepEqual(receipts.slice(0, priorReceipts.length), priorReceipts);
        const newReceipts = receipts.slice(priorReceipts.length);
        const dispatch = f.c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', retained.work).at(-1);
        assert.equal(dispatch.phase, 'SETTLED'); assert.equal(dispatch.reservation, 'consumed');
        assert.equal(JSON.parse(dispatch.data).operationId, operationId);
        const budget = f.c.store.one("SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'", review.context.lineage);
        assert.deepEqual({...budget}, {consumed: review.context.execution.consumed + 1, reserved: 0});
        assert.equal(f.c.store.one("SELECT COUNT(*) n FROM capacity_leases WHERE state!='RELEASED'").n, 0);
        if (mode === 'same-original') {
            assert.equal(result.phase, 'REFUSED');
            assert.equal(result.lastAttempt, 'no-launch');
            assert.equal(result.transportOutcome, null);
            assert.equal(Object.hasOwn(data, 'dispatchRun'), false);
            assert.deepEqual(newReceipts.map(row => row.kind), ['native-preflight', 'no-launch']);
            const receipt = JSON.parse(newReceipts[1].data);
            assert.equal(data.noLaunchReceipt, newReceipts[1].id);
            assert.equal(receipt.runId, dispatch.id);
            assert.equal(receipt.intent.id, operationId);
            assert.equal(receipt.intent.data.dispatchRun, dispatchRun);
            assert.deepEqual(receipt.result.noLaunch, actual.noLaunch);
            assert.equal(f.c.inspectIntegrationPreparation(operationId).reviewed.operationId, operationId,
                'Existing preparation route can review the exact original again');
        } else if (mode === 'legacy-scalar') {
            assert.equal(data.dispatchRun, dispatchRun);
            assert.equal(result.lastAttempt, undefined);
            assert.deepEqual(newReceipts.map(row => row.kind), ['native-preflight', 'send']);
            assert.throws(() => f.c.inspectIntegrationPreparation(operationId), /unsent original/u);
        } else {
            assert.equal(data.dispatchRun, replacementRun ?? dispatchRun);
            assert.equal(result.transportOutcome, 'uncertain');
            assert.equal(result.lastAttempt, undefined);
            assert.deepEqual(newReceipts.map(row => row.kind), ['native-preflight', 'no-launch-unattributed']);
            assert.throws(() => f.c.inspectIntegrationPreparation(operationId), /unsent original/u);
        }
        f.pass();
        process.stdout.write(JSON.stringify({mode, operationId, phase: result.phase}));
    } finally {
        for (const finish of after) await finish();
    }
}

if (process.argv[2] === '--owned-worker') {
    await worker(process.argv[3]);
} else for (const mode of ['same-original', 'replaced-intent', 'changed-source', 'legacy-scalar']) {
    test(`actual supervisor no-launch settlement stays with its original · ${mode}`, {timeout: 35000}, async () => {
        const result = JSON.parse((await execute(process.execPath, [here, '--owned-worker', mode], {timeout: 29000, maxBuffer: 2 ** 20})).stdout);
        assert.equal(result.mode, mode);
        assert.ok(result.operationId);
    });
}
