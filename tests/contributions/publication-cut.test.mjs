import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import {openController} from '../../dist/controller/controller.js';
import {configureOwnedPublicationFixture,configureOwnedContributionFixture} from '../../.qualification/controller-testing.js';
import {shared,enrolled} from './publication-fixture.mjs';
const killOwner = async ({ onStart, ...input }) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./publication-send-cut-child.mjs', import.meta.url)), JSON.stringify(input)],
        { stdio: ['ignore', 'ignore', 'pipe'], timeout: 20000 });
    let stderr = '';
    child.stderr.on('data', chunk => stderr += chunk);
    onStart?.(child);
    const [, signal] = await once(child, 'close');
    assert.equal(signal, 'SIGKILL', stderr);
};

test('interruption of an original reconciliation read preserves the work and uncertain send', { timeout: 30000 }, async () => {
    const f = await shared(), home = f.c.options.installationHome;
    let c = f.c, held, passed = false;
    try {
        const { targetId, revision: { resourceId, revisionId } } = await enrolled(f);
        const { operationId } = await c.prepareContributionSummaryPublication({ targetId, resourceId, revisionId });
        held = f.holdDrop();
        const sending = c.dispatchPublication({ operationId });
        await held.entered;
        held.release();
        const original = await sending, expected = c.inspectPublicationReconciliation(operationId);
        assert.equal(original.phase, 'UNKNOWN');
        assert.equal(expected.workState, 'ACTIVE');
        await c.close();
        let reads = 0;
        await killOwner({ home, origin: f.origin, point: 'reconcile', operationId, onStart(child) {
            f.server.prependOnceListener('request', req => {
                assert.equal(req.method, 'GET');
                reads++;
                child.kill('SIGKILL');
            });
        } });
        c = await openController({ installationHome: home });
        assert.equal(reads, 1);
        assert.equal(f.posts.length, 1);
        assert.deepEqual(c.inspectPublication(operationId), original);
        expected.execution.consumed++;
        assert.deepEqual(c.inspectPublicationReconciliation(operationId), expected);
        passed = true;
    } finally {
        held?.release();
        await c.close();
        await f.close({ preserve: !passed });
    }
});

for (const point of ['before-read', 'preflight', 'after-read', 'dispatch', 'refused-dispatch', 'intent'])
    test('restart retains the exact owner contribution at ' + point, { timeout: 30000 }, async () => {
        const f = await shared(), home = f.c.options.installationHome;
        let c = f.c, passed = false;
        try {
            const { targetId, revision: { resourceId, revisionId } } = await enrolled(f);
            const request = { targetId, resourceId, revisionId };
            const refused = point === 'refused-dispatch', dispatch = refused || point === 'dispatch' || point === 'intent';
            if (refused) {
                await c.close();
                c = await openController({ installationHome: home });
            }
            const prepared = dispatch ? await c.prepareContributionSummaryPublication(request) : undefined;
            if (prepared) assert.equal(prepared.phase, refused ? 'REFUSED' : 'RESERVED');
            await c.close();
            const listener = f.server.listeners('request')[0];
            f.server.removeListener('request', listener);
            let reads = 0;
            await killOwner({ home, origin: f.origin, point, request, operationId: prepared?.operationId, onStart(child) {
                f.server.on('request', (req, res) => {
                    if (req.method === 'GET') {
                        reads++;
                        if (point === 'preflight' || point === 'dispatch' || refused) return child.kill('SIGKILL');
                    }
                    return listener(req, res);
                });
            } });
            const count = reads;
            assert.equal(count > 0, point !== 'before-read');
            c = await openController({ installationHome: home }, { managementOnly: true });
            const op = c.store.one('SELECT * FROM effect_operations'), original = JSON.parse(op.data);
            assert.equal(op.phase, point === 'intent' ? 'INVOKING' : prepared?.phase ?? 'PREPARED');
            assert.equal(Object.hasOwn(original, 'dispatchIntent'), point === 'intent');
            assert.equal(c.inspectRetainedPublication(op.id).view.phase, op.phase);
            const before = c.inspectPublicationReconciliation(op.id);
            assert.equal(before.workState, 'ACTIVE');
            await c.close();
            c = await openController({ installationHome: home });
            const current = c.inspectPublicationReconciliation(op.id), view = c.inspectPublication(op.id);
            assert.equal(current.execution.reserved, 0);
            assert.equal(current.execution.consumed, before.execution.consumed + before.execution.reserved);
            assert.equal(current.execution.consumed, point === 'before-read' ? 0 : dispatch && !refused ? 2 : 1);
            assert.equal(view.payloadHash, original.payloadHash);
            assert.equal(reads, count);
            assert.equal(f.posts.length, 0);
            if (point === 'intent') {
                assert.equal(view.phase, 'UNKNOWN');
                assert.equal(view.transportOutcome, 'uncertain');
                assert.throws(() => c.inspectPublicationDispatch(op.id));
                assert.throws(() => c.inspectPublicationPreparation(op.id));
            } else {
                assert.equal(current.workState, 'ACTIVE');
                assert.equal(current.unsettled, false);
                assert.equal(view.phase, prepared?.phase ?? 'REFUSED');
                assert.equal(view.transportOutcome, null);
                const inspect = () => view.phase === 'RESERVED' ? c.inspectPublicationDispatch(op.id) : c.inspectPublicationPreparation(op.id);
                const review = inspect();
                assert.equal((await c.prepareContributionSummaryPublication(request)).operationId, op.id);
                await c.close();
                c = await openController({ installationHome: home });
                assert.deepEqual(inspect(), review);
                assert.deepEqual(c.inspectPublicationReconciliation(op.id), current);
                assert.equal(reads, count);
                if (view.phase === 'REFUSED') {
                    assert.throws(() => c.inspectPublicationDispatch(op.id));
                    f.server.removeAllListeners('request');
                    f.server.on('request', listener);
                    configureOwnedPublicationFixture(c, { origin: f.origin, token: 'fixture-original' });
                    const next = await c.prepareContributionSummaryPublication({ ...request, operationId: op.id });
                    assert.equal(next.operationId, op.id);
                    assert.equal(next.workId, op.work);
                    assert.equal(next.phase, 'RESERVED');
                    assert.equal(c.inspectPublicationReconciliation(op.id).execution.consumed, current.execution.consumed + 1);
                }
            }
            assert.equal(f.posts.length, 0);
            passed = true;
        } finally {
            await c.close();
            await f.close({ preserve: !passed });
        }
    });

test('actual SIGKILL after durable native-confirmed receipt retains unknown projection but does not block a distinct current revision after deletion',{timeout:10000},async()=>{const f=await shared();let c=f.c,passed=false;try{const e=await enrolled(f),p=await c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:e.revision.revisionId,targetId:e.targetId});await c.close();await killOwner({ home:f.c.options.installationHome,origin:f.origin,operationId:p.operationId });assert.equal(f.posts.length,1);
 c=await openController({installationHome:f.c.options.installationHome});configureOwnedPublicationFixture(c,{origin:f.origin,token:'fixture-original'});configureOwnedContributionFixture(c,{origin:f.origin,token:'fixture-original'});let old=c.inspectPublication(p.operationId);assert.equal(old.phase,'UNKNOWN');assert.equal(old.transportOutcome,'native-success');f.comments.splice(0);old=await c.reconcilePublication({operationId:p.operationId});assert.equal(old.phase,'UNKNOWN');assert.equal(old.transportOutcome,'native-success');f.merged.add(2);await c.refreshContributions({resourceIds:[e.b.resourceId]});const r2=c.prepareContributionSummary({resourceId:e.d.resourceId});assert.equal(r2.complete,true);const next=await c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:r2.revisionId,targetId:e.targetId});assert.equal((await c.dispatchPublication({operationId:next.operationId})).phase,'CONFIRMED');assert.equal(f.posts.length,2);assert.equal(c.inspectPublication(p.operationId).phase,'UNKNOWN');assert.equal((await c.dispatchPublication({operationId:p.operationId})).phase,'UNKNOWN');assert.equal(f.posts.length,2);passed=true;
 }finally{await c.close();await f.close({preserve:!passed});}});
test('actual original uncertain transport plus deleted resource stays unknown and holds distinct revision; readonly lookup is not native-send success',{timeout:5000},async()=>{const f=await shared();let held,passed=false;try{const e=await enrolled(f),p=await f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:e.revision.revisionId,targetId:e.targetId});held=f.holdDrop();const sent=f.c.dispatchPublication({operationId:p.operationId});await held.entered;held.release();const old=await sent;assert.equal(old.phase,'UNKNOWN');assert.equal(old.transportOutcome,'uncertain');f.comments.splice(0);assert.equal((await f.c.reconcilePublication({operationId:p.operationId})).phase,'UNKNOWN');f.merged.add(2);await f.c.refreshContributions({resourceIds:[e.b.resourceId]});const r2=f.c.prepareContributionSummary({resourceId:e.d.resourceId});assert.throws(()=>f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:r2.revisionId,targetId:e.targetId}),/uncertain/);assert.equal(f.posts.length,1);assert.equal(f.c.inspectPublication(p.operationId).transportOutcome,'uncertain');passed=true;
 }finally{held?.release();await f.close({preserve:!passed});}});
