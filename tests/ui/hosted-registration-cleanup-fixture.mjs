import fsSync from 'node:fs';
import { integrationReadWorld } from './integration-read-fixture.mjs';
import { hostedServices } from './integration-hosted-read-fixture.mjs';

export async function registrationWorld(t, ref = 'refs/heads/main') {
    const f = await integrationReadWorld(t);
    const services = await hostedServices(t, f, { ref });
    const request = {
        projectId: 'P',
        repository: { owner: 'owner', repository: 'repo', repositoryId: 9, repositoryNodeId: 'R9', visibility: 'public' },
        expectedUserId: 7,
        ref,
        basisCommit: services.native.B,
        publicationInventory: ['file.txt'],
        authorizedDeltaPaths: ['file.txt']
    };
    return { ...f, ...services, request, configure: token => services.configure({ token }) };
}

export function denyTerminal(root) {
    const open = fsSync.openSync;
    fsSync.openSync = (file, ...args) => {
        if (String(file).startsWith(root + '/effects/registration-') && String(file).endsWith('/terminal.json')) {
            const error = Error('Owned fixture denies terminal cleanup observation');
            error.code = 'EPERM';
            throw error;
        }
        return open(file, ...args);
    };
    return () => { fsSync.openSync = open; };
}

export const domain = c => Object.fromEntries([
    'effect_targets', 'authority_observations', 'effect_delegations', 'effect_operations',
    'works', 'budgets', 'runs', 'sources'
].map(table => [table, c.store.all('SELECT * FROM ' + table + ' ORDER BY rowid')]));

export async function stickyGuards(f, error) {
    const before = domain(f.c), native = f.native.requests.length, rest = f.rest.requests.length;
    const assert = (await import('node:assert/strict')).default;
    await assert.rejects(f.c.registerHostedIntegrationTarget(f.request), actual => actual === error);
    await assert.rejects(f.c.registerLocalTarget({
        projectId: 'P',
        path: f.receiver,
        ref: 'refs/heads/main',
        basisCommit: f.basis,
        publicationInventory: ['file.txt'],
        authorizedDeltaPaths: ['file.txt']
    }), actual => actual === error);
    assert.deepEqual(domain(f.c), before);
    assert.equal(f.native.requests.length, native);
    assert.equal(f.rest.requests.length, rest);
    assert.ok(f.c.listIntegrationTargets().targets.length >= 1);
}
