import assert from 'node:assert/strict';
import path from 'node:path';
import { openController } from '../../dist/controller/index.js';
import { configureOwnedNormalHostedIntegrationFixture } from '../../.qualification/controller-testing.js';
import { interruptHostedOwner, subject } from './hosted-runtime-fixture.mjs';

export async function crash(t, cut) {
    const options = {
        normalNative: true,
        retainSuccess: true,
        native: { dropAfterReceive: cut === 'after-accept' }
    };
    const f = await subject(options);
    let recovered;
    try {
        f.configure();
        const { targetId } = await f.c.registerHostedIntegrationTarget(f.registration);
        await f.c.close();
        const fixture = {
            origin: f.rest.origin,
            token: f.native.token,
            https: { origin: f.native.origin, caFile: f.native.ca, execPath: f.native.execPath }
        };
        const controller = {
            installationHome: path.join(f.native.root, 'home'),
            runtimeProfile: f.runtimeProfile,
            effectsProfile: { gitBinary: '/opt/homebrew/bin/git' }
        };
        const p = await interruptHostedOwner(t, f.native, { controller, fixture, targetId, cut, normal: true });
        recovered = await openController(controller);
        configureOwnedNormalHostedIntegrationFixture(recovered, fixture);
        assert.equal(recovered.inspectEffect(p.operationId).phase, 'UNKNOWN');
        const old = JSON.parse(recovered.store.one('SELECT data FROM effect_operations WHERE id=?', p.operationId).data);
        options.noGrant = true;
        const observed = await recovered.reconcileEffect({ operationId: p.operationId });
        assert.equal(observed.phase, cut === 'after-accept' ? 'CONFIRMED' : 'UNKNOWN', JSON.stringify(observed));
        assert.equal(observed.transportOutcome, 'uncertain');
        const fresh = JSON.parse(recovered.store.one('SELECT data FROM effect_operations WHERE id=?', p.operationId).data);
        assert.equal(fresh.authority.credentialSessionId, old.authority.credentialSessionId);
        const receipts = recovered.store.all('SELECT kind,data FROM effect_receipts WHERE operation=? ORDER BY rowid', p.operationId);
        const identity = receipts.filter(r => r.kind === 'read-identity' || r.kind === 'isolated-read-identity').at(-1);
        assert.ok(identity);
        assert.notEqual(JSON.parse(identity.data).credentialSessionId, old.authority.credentialSessionId);
        const count = () => f.native.requests.filter(r => r.path.endsWith('/git-receive-pack')).length;
        assert.equal(count(), cut === 'after-accept' ? 1 : 0);
        if (cut === 'before-launcher') {
            assert.equal(recovered.inspectWork(p.workId).state, 'UNKNOWN');
            const original = recovered.store.all('SELECT * FROM runs WHERE work=?', p.workId).find(r => r.phase === 'UNKNOWN' && JSON.parse(r.data).readOnlyObservation !== true);
            assert.ok(original);
            assert.equal(JSON.parse(original.data).cleanup, 'quarantined');
            assert.equal(recovered.store.one('SELECT state FROM capacity_leases WHERE run=?', original.id).state, 'QUARANTINED');
            assert.equal(fresh.clientRoot, old.clientRoot);
            const noResend = await recovered.dispatchIntegration({ operationId: p.operationId });
            assert.equal(noResend.phase, 'UNKNOWN');
            assert.equal(count(), 0);
        }
        t.diagnostic(JSON.stringify({
            fixture: f.native.root,
            cut,
            operationId: p.operationId,
            phase: observed.phase,
            transport: observed.transportOutcome,
            pushes: count(),
            senderCapture: old.authority.credentialSessionId,
            readCapture: JSON.parse(identity.data).credentialSessionId,
            weakScopeReadonly: true
        }));
        f.pass();
    } finally {
        try { await recovered?.close(); }
        finally { await f.close(); }
    }
}
