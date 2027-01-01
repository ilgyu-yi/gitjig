import '../normal-hosted/no-external.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForStep } from './integration-command-fixture.mjs';
import { hostedPreparedSendWorld as prepared } from './integration-send-hosted-fixture.mjs';
import { snapshot } from '../controller/integration-registry-fixture.mjs';
import { readSendCommand as readCommand } from './integration-send-fixture.mjs';
import { sendCaseMs } from './integration-preparation-timeouts.mjs';

const hostedSend = { timeout: sendCaseMs(0) };
const choices = [
    'Retained integrations', 'github-existing-ref',
    'Review and send original prepared integration', 'Send this original prepared integration',
    'Back without action', 'Back', 'Close'
];

test('cancelling the admitted native send keeps caller text out of the retained operation', hostedSend, async t => {
    const f = await prepared(t), owner = new AbortController(), client = f.c.effects.client.bind(f.c.effects);
    const context = f.c.inspectIntegrationDispatch(f.op.operationId), before = f.c.inspectWork(f.op.workId).allowance;
    t.mock.method(f.c.effects, 'client', async (...args) => {
        const native = await client(...args);
        owner.abort(Error('private sender reason'));
        return native;
    });
    const result = await f.c.dispatchRetainedIntegration({ operationId: f.op.operationId, expectedContext: context.contextFingerprint, signal: owner.signal });
    assert.ok(owner.signal.aborted);
    assert.equal(result.phase, 'REFUSED');
    const retained = f.c.store.one('SELECT data FROM effect_operations WHERE id=?', f.op.operationId).data;
    assert.doesNotMatch(retained, /private sender reason/);
    assert.match(result.blocked.join(), /cancel|abort/i);
    assert.equal(Object.hasOwn(JSON.parse(retained), 'dispatchRun'), false);
    assert.equal(f.native.requests.filter(row => row.path.endsWith('/git-receive-pack')).length, 0);
    assert.equal(f.c.inspectWork(f.op.workId).allowance.consumed, before.consumed + 1);
    assert.equal(f.c.inspectWork(f.op.workId).allowance.reserved, 0);
    f.pass();
});

test('registered collaborator can send the original ordinary branch update with their own credential', hostedSend, async t => {
    const f = await prepared(t, { actor: { id: 8, type: 'User', login: 'colleague' }, repoPatch: { permissions: { admin: false, push: true } } });
    assert.equal(f.c.inspectIntegrationTarget(f.op.targetId).configuration.expectedUserId, 8);
    f.c.effects.h.options.effectsProfile = undefined;
    const command = readCommand(f, [...choices], [f.credential]);
    await command.run();
    await command.ui.close();
    const result = f.c.inspectEffect(f.op.operationId);
    assert.equal(result.phase, 'CONFIRMED', JSON.stringify(result));
    assert.equal(String(await f.native.command(['rev-parse', 'refs/heads/main'])).trim(), f.integration);
    assert.equal(f.native.requests.filter(row => row.path.endsWith('/git-receive-pack')).length, 1);
    f.pass();
});

for (const configured of [true, false]) test('hosted reviewed original uses its own private credential and conditional writer, startup=' + configured, hostedSend, async t => {
    const f = await prepared(t), before = snapshot(f.c), cancel = readCommand(f, [...choices]);
    await cancel.run();
    await cancel.ui.close();
    assert.equal(snapshot(f.c), before);
    f.c.effects.h.options.effectsProfile = undefined;
    // The retained preparation has a session ID even if this sender did not configure a credential.
    if (!configured) f.c.effects.hostedSession = undefined;
    const startup = f.c.effects.hostedSession;
    const context = f.c.inspectIntegrationDispatch(f.op.operationId), accepted = readCommand(f, [...choices], [f.credential]);
    await accepted.run();
    await accepted.ui.close();
    const result = f.c.inspectEffect(f.op.operationId);
    assert.equal(result.phase, 'CONFIRMED', JSON.stringify(result));
    assert.equal(result.transportOutcome, 'native-success');
    const retained = JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', f.op.operationId).data);
    assert.ok(retained.authority.credentialSessionId);
    assert.notEqual(retained.authority.credentialSessionId, startup?.identity);
    assert.equal(f.c.effects.hostedSession, startup);
    assert.equal(f.c.effects.h.options.effectsProfile, undefined);
    assert.equal(String(await f.native.command(['rev-parse', 'refs/heads/main'])).trim(), f.integration);
    assert.equal(f.native.requests.filter(row => row.path.endsWith('/git-receive-pack')).length, 1);
    assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.op.workId).consumed, context.context.execution.consumed + 1);
    assert.doesNotMatch(JSON.stringify(accepted.shown), new RegExp(f.native.token));
    const run = f.c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', f.op.workId).at(-1);
    assert.equal(JSON.parse(run.data).retainedIntegrationRead, undefined);
    assert.equal(JSON.parse(run.data).cleanup, 'removed');
    f.pass();
});

for (const owner of [false, true]) test('hosted send rejects startup credential replacement during Git validation, owner credential=' + owner, hostedSend, async t => {
    const f = await prepared(t), trusted = f.c.effects.trustedProfile.bind(f.c.effects);
    let enter, release;
    const entered = new Promise(resolve => enter = resolve), held = new Promise(resolve => release = resolve);
    f.c.effects.trustedProfile = async profile => {
        const result = await trusted(profile);
        enter();
        await held;
        return result;
    };
    const context = f.c.inspectIntegrationDispatch(f.op.operationId),
        before = snapshot(f.c),
        native = f.native.requests.length,
        task = f.c.dispatchRetainedIntegration({ operationId: f.op.operationId, expectedContext: context.contextFingerprint },
            undefined, owner ? { token: f.native.token } : undefined);
    await waitForStep(task, entered);
    f.configure({ token: f.native.token });
    release();
    await assert.rejects(task, /session changed/);
    assert.equal(snapshot(f.c), before);
    assert.equal(f.native.requests.length, native);
    f.pass();
});

test('hosted final source guard rejects after native preflight and authority reads without write', hostedSend, async t => {
    const f = await prepared(t), client = f.c.effects.client.bind(f.c.effects);
    let current = true;
    f.c.effects.client = async (...args) => {
        const native = await client(...args), prepare = native.prepareHttpsForwardSend.bind(native);
        native.prepareHttpsForwardSend = async (...input) => {
            const result = await prepare(...input);
            current = false;
            return result;
        };
        return native;
    };
    const context = f.c.inspectIntegrationDispatch(f.op.operationId);
    const result = await f.c.dispatchRetainedIntegration({
        operationId: f.op.operationId, expectedContext: context.contextFingerprint,
    }, () => {
        if (!current) throw Error('Original UI source changed');
    });
    assert.equal(result.phase, 'REFUSED');
    assert.match(result.blocked.join(' '), /source changed/);
    assert.equal(f.native.requests.filter(row => row.path.endsWith('/git-receive-pack')).length, 0);
    assert.equal(Object.hasOwn(JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', f.op.operationId).data), 'dispatchRun'), false);
    assert.equal(f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.op.workId).consumed, context.context.execution.consumed + 1);
    f.pass();
});

for (const stage of ['before admission', 'during preflight']) test('hosted foreign uncertain original holds send ' + stage, hostedSend, async t => {
    const f = await prepared(t),
        work = await f.c.beginChange({ projectId: 'P', request: 'Other owner hosted integration; controlled uncertain checkpoint' });
    f.c.delegateHostedIntegration({ workId: work.workId, targetId: f.op.targetId, mode: 'ordinary', operationLimit: 1 });
    const evidence = JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', f.op.operationId).data).evidence,
        other = f.c.effects.allocate(work.workId, f.op.targetId, { ...evidence, workId: work.workId }),
        hold = () => f.c.store.run("UPDATE effect_operations SET phase='UNKNOWN',data=json_set(data,'$.dispatchRun',1) WHERE id=?", other),
        grants = f.c.store.all('SELECT * FROM effect_delegations'),
        context = f.c.inspectIntegrationDispatch(f.op.operationId),
        runs = f.c.store.one('SELECT COUNT(*) n FROM runs').n;
    if (stage === 'before admission') {
        hold();
        const latest = f.c.inspectIntegrationDispatch(f.op.operationId),
            before = snapshot(f.c),
            requests = f.native.requests.length;
        await assert.rejects(f.c.dispatchRetainedIntegration({ operationId: f.op.operationId, expectedContext: latest.contextFingerprint }), new RegExp(other));
        assert.equal(snapshot(f.c), before);
        assert.equal(f.native.requests.length, requests);
    } else {
        const client = f.c.effects.client.bind(f.c.effects);
        f.c.effects.client = async (...args) => {
            const native = await client(...args), prepare = native.prepareHttpsForwardSend.bind(native);
            native.prepareHttpsForwardSend = async (...input) => {
                const result = await prepare(...input);
                hold();
                return result;
            };
            return native;
        };
        const result = await f.c.dispatchRetainedIntegration({ operationId: f.op.operationId, expectedContext: context.contextFingerprint });
        assert.equal(result.phase, 'REFUSED');
        assert.match(result.blocked.join(' '), new RegExp(other));
    }
    assert.equal(f.c.store.one('SELECT COUNT(*) n FROM runs').n, runs + (stage === 'during preflight' ? 1 : 0));
    assert.equal(
        f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.op.workId).consumed,
        context.context.execution.consumed + (stage === 'during preflight' ? 1 : 0)
    );
    assert.equal(f.native.requests.filter(row => row.path.endsWith('/git-receive-pack')).length, 0);
    assert.equal(String(await f.native.command(['rev-parse', 'refs/heads/main'])).trim(), f.native.B);
    assert.equal(Object.hasOwn(JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?', f.op.operationId).data), 'dispatchRun'), false);
    assert.deepEqual(f.c.store.all('SELECT * FROM effect_delegations'), grants);
    assert.equal(f.c.store.one('SELECT phase FROM effect_operations WHERE id=?', other).phase, 'UNKNOWN');
    f.pass();
});
