import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { integrationReadWorld } from './integration-read-fixture.mjs';
import { fixture, policyFixture } from '../controller/hosted-integration-fixture.mjs';
import '../normal-hosted/no-external.mjs';
import { HostedIntegrationSession } from '../../dist/controller/hostedintegration.js';

// All hosted UI fixtures use the same local Git receiver and policy service.
// The integration fixture joins both starts and closes both services before cleanup.
export async function hostedServices(t, f, policyOptions, nativeOptions = { fixtureRoot: tmpdir() }) {
    const native = await f.openService(() => fixture(nativeOptions));
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(native.root, { recursive: true, force: true });
        else t.diagnostic('Retained hosted integration fixture: ' + native.root);
    });
    const { ref } = policyOptions;
    if (ref && ref !== native.target.ref) await native.command(['update-ref', ref, native.B], undefined, t.signal);
    const rest = await f.openService(() => policyFixture(native, policyOptions));
    const https = { origin: native.origin, caFile: native.ca, execPath: native.execPath };
    f.c.effects.openNormalHosted = credential => new HostedIntegrationSession({
        normal: structuredClone(credential), owned: { origin: rest.origin, https }
    });
    const configure = options => f.c.configureHostedIntegrationCredential(options);
    configure({ token: native.token });
    const finish = f.pass;
    return {
        native, rest, configure,
        pass() {
            passed = true;
            finish();
        },
    };
}

export async function hostedReadWorld(t, policyOptions = {}) {
    const f = await integrationReadWorld(t);
    const services = await hostedServices(t, f, policyOptions);
    const { native, configure } = services;
    const repository = { owner: 'owner', repository: 'repo', repositoryId: 9, repositoryNodeId: 'R9', visibility: 'public' },
        targetId = (await f.c.registerHostedIntegrationTarget({
            projectId: 'P',
            repository,
            expectedUserId: policyOptions.actor?.id ?? 7,
            ref: 'refs/heads/main',
            basisCommit: native.B,
            publicationInventory: ['file.txt'],
            authorizedDeltaPaths: ['file.txt']
        }, { signal: t.signal })).targetId;
    f.c.delegateHostedIntegration({ workId: f.op.workId, targetId, mode: 'ordinary', operationLimit: 4 });
    const evidence = JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', f.op.operationId).data).evidence,
        operationId = f.c.effects.allocate(f.op.workId, targetId, evidence),
        op = { operationId, workId: f.op.workId, targetId };
    f.c.store.run(
        "UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.expectedBase',?,'$.integrationCommit',?,'$.headCommit',?,'$.dispatchRun',1) WHERE id=?",
        native.B,
        native.B,
        native.B,
        operationId
    );
    const credential = path.join(f.root, 'hosted-credential.json');
    await fs.writeFile(credential, JSON.stringify({ token: native.token }), { mode: 0o600 });
    return {
        ...f,
        ...services,
        op,
        credential,
        quarantine() {
            const root = path.join(f.home, 'effects', operationId, 'client'),
                run = 'original-write-quarantine',
                lease = 'original-write-capacity';
            f.c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?", op.workId);
            f.c.store.run("UPDATE effect_operations SET data=json_set(data,'$.clientRoot',?) WHERE id=?", root, operationId);
            f.c.store.run(
                'INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',
                run,
                op.workId,
                1,
                1,
                'UNKNOWN',
                root,
                'consumed',
                JSON.stringify({ kind: 'native-effect', operationId, clientRoot: root, cleanup: 'quarantined', capacityId: lease })
            );
            const sequence = f.c.store.one('SELECT COALESCE(MAX(sequence),0)+1 n FROM capacity_leases').n;
            f.c.store.run('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)', lease, op.workId, run, 1, sequence, 'QUARANTINED', '{"admitted":true}');
            f.c.store.run("UPDATE budgets SET consumed=consumed+1 WHERE lineage=? AND kind='execution'", op.workId);
            return { root, run, lease };
        },
    };
}
