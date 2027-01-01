import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/controller.js';
import {fixture,repository,resource} from './fixture.mjs';
import {configureOwnedPublicationFixture} from '../../.qualification/controller-testing.js';
import {shared,enrolled,target} from './publication-fixture.mjs';
for (const phase of ['RESERVED', 'REFUSED']) test('workspace policy leaves the standalone ' + phase + ' owner summary available on the same work', async () => {
    const f = await shared(), installationHome = f.c.options.installationHome;
    let c = f.c;
    try {
        const { revision } = await enrolled(f), { resourceId, revisionId } = revision;
        const sourceRoot = path.join(f.root, 'project'), projectId = 'P';
        await fs.mkdir(sourceRoot);
        await c.registerProject({ id: projectId, sourceRoot });
        const { targetId } = c.registerPublicationTarget({ target, visibility: 'public', projectId });
        const { workId } = await c.beginChange({ projectId, request: 'Keep the change under workspace protection' });
        c.delegatePublication({ workId, targetId, actions: ['create-comment:bootstrap'], operationLimit: 1 });
        const attached = await c.prepareOwnerPublication({ workId, targetId, action: {
            kind: 'create-comment', purpose: 'bootstrap', parent: { kind: 'issue', number: 9, nodeId: 'I9' }, body: 'Attached to the change'
        } });
        assert.equal(attached.phase, 'RESERVED');
        c.inspectPublicationDispatch(attached.operationId);
        if (phase === 'REFUSED') {
            await c.close();
            c = await openController({ installationHome }); // No publication credential in the new session.
        }
        const summary = await c.prepareContributionSummaryPublication({ targetId, resourceId, revisionId });
        assert.equal(summary.phase, phase);
        const review = () => phase === 'RESERVED'
            ? c.inspectPublicationDispatch(summary.operationId) : c.inspectPublicationPreparation(summary.operationId);
        const before = review(), owner = c.inspectWork(summary.workId);
        await c.setProjectProtection({ projectId, expectedRevision: 0, protectedPaths: [] });
        await c.close();
        c = await openController({ installationHome });
        assert.equal(c.inspectWork(workId).state, 'INTERRUPTED');
        assert.throws(() => c.inspectPublicationDispatch(attached.operationId), /grant|changed|unavailable/);
        assert.equal(c.prepareContributionSummary({ resourceId }).revisionId, revisionId);
        assert.deepEqual(review(), before);
        assert.deepEqual(c.inspectWork(summary.workId), owner);
        assert.equal(f.posts.length, 0);
    } finally {
        if (c !== f.c) await c.close();
        await f.close();
    }
});
test('host-only immutable r1 publication, dropped response, cross-W/alias r2 hold, readonly settlement and explicit append-only union',{timeout:10000},async()=>{const f=await shared();let held;try{const e=await enrolled(f);const r1=await f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:e.revision.revisionId,targetId:e.targetId});assert.equal(r1.phase,'RESERVED',JSON.stringify(r1));assert.equal(r1.purpose,'contribution-summary');held=f.holdDrop();const sending=f.c.dispatchPublication({operationId:r1.operationId});await held.entered;const frozen=f.posts[0].body;
 f.merged.add(2);await f.c.refreshContributions({resourceIds:[e.b.resourceId]});const r2=f.c.prepareContributionSummary({resourceId:e.d.resourceId});assert.equal(r2.contributionCount,2);assert.notEqual(r2.revisionId,e.revision.revisionId);const alias=f.c.registerPublicationTarget({target,visibility:'public'});
 const before=f.c.store.one('SELECT COUNT(*) n FROM works').n;await assert.rejects(async()=>f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:r2.revisionId,targetId:alias.targetId}),/uncertain/);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM works').n,before);assert.equal(f.posts.filter(r=>r.parent===8).length,1);
 const unrelated=await f.c.prepareOwnerPublication({targetId:e.targetId,action:{kind:'create-comment',purpose:'bootstrap',parent:{kind:'issue',number:9,nodeId:'I9'},body:'Unrelated parent remains usable'}});assert.equal((await f.c.dispatchPublication({operationId:unrelated.operationId})).phase,'CONFIRMED');held.release();const unknown=await sending;assert.equal(unknown.phase,'UNKNOWN');assert.equal(f.posts.filter(r=>r.parent===8).length,1);assert.equal(f.comments[0].body,frozen);
 await assert.rejects(async()=>f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:r2.revisionId,targetId:e.targetId}),/uncertain/);const reconciled=await f.c.reconcilePublication({operationId:r1.operationId});assert.equal(reconciled.phase,'CONFIRMED',JSON.stringify(reconciled));assert.equal(reconciled.transportOutcome,'uncertain');assert.equal(f.posts.filter(r=>r.parent===8).length,1);
 const next=await f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:r2.revisionId,targetId:e.targetId});assert.equal((await f.c.dispatchPublication({operationId:next.operationId})).phase,'CONFIRMED');assert.equal(f.posts.filter(r=>r.parent===8).length,2);assert.match(f.posts.at(-1).body,/Human change1/);assert.match(f.posts.at(-1).body,/Human change2/);assert.equal(f.comments[0].body,frozen);const duplicate=await f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:r2.revisionId,targetId:alias.targetId});assert.equal(duplicate.operationId,next.operationId);assert.equal(f.posts.filter(r=>r.parent===8).length,2);
 }finally{held?.release();await f.close();}});
test('generic catalogue forgery/incomplete/wrong parent zero allocations; same retained not-sent op advances revision without reset',{timeout:10000},async()=>{const f=await shared();try{const e=await enrolled(f);const rows=f.c.store.one('SELECT COUNT(*) n FROM works').n;assert.throws(()=>f.c.prepareOwnerPublication({targetId:e.targetId,action:{kind:'create-comment',purpose:'contribution-summary',parent:{kind:'issue',number:8,nodeId:'I8'},body:e.revision.body,catalogueProof:{verified:true}}}),/dedicated/);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM works').n,rows);const guarded=f.c.registerPublicationTarget({target,visibility:'public',carrierPolicy:{version:'publication-carrier/v1',allowedMentions:[],knownPrivateLiterals:['Human change1'],maxTitleBytes:1024,maxBodyBytes:128*1024}});await assert.rejects(async()=>f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:e.revision.revisionId,targetId:guarded.targetId}),/private|payload|carrier|prohibited/i);assert.equal(f.posts.length,0);const wrong=f.c.registerPublicationTarget({target:{...target,repositoryId:99},visibility:'public'});assert.throws(()=>f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:e.revision.revisionId,targetId:wrong.targetId}),/mismatch/);
 const p=await f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:e.revision.revisionId,targetId:e.targetId});const budget=f.c.inspectWork(p.workId).allowance;f.merged.add(2);f.setBad(true);await f.c.refreshContributions({resourceIds:[e.b.resourceId]});const incomplete=f.c.prepareContributionSummary({resourceId:e.d.resourceId});assert.equal(incomplete.complete,false);assert.throws(()=>f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:incomplete.revisionId,targetId:e.targetId}),/incomplete/);assert.equal((await f.c.dispatchPublication({operationId:p.operationId})).phase,'REFUSED');assert.equal(f.posts.length,0);
 f.setBad(false);await f.c.refreshContributions({resourceIds:[e.b.resourceId]});const complete=f.c.prepareContributionSummary({resourceId:e.d.resourceId});const next=await f.c.prepareContributionSummaryPublication({resourceId:e.d.resourceId,revisionId:complete.revisionId,targetId:e.targetId,operationId:p.operationId});assert.equal(next.workId,p.workId);assert.equal(next.operationId,p.operationId);assert.equal(f.c.inspectWork(p.workId).allowance.limit,budget.limit);assert.ok(f.c.inspectWork(p.workId).allowance.consumed>=budget.consumed);assert.equal((await f.c.dispatchPublication({operationId:p.operationId})).phase,'CONFIRMED');assert.equal(f.posts.length,1);assert.match(f.posts[0].body,/Human change2/);const sources=f.c.store.all("SELECT origin,raw FROM sources WHERE json_extract(origin,'$.kind')='owner-contribution-summary-request'");assert.equal(sources.length,1);assert.match(sources[0].raw,/host-generated-not-owner-authored/);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM role_launches').n,0);assert.equal(f.c.store.one('SELECT COUNT(*) n FROM change_state').n,0);
 }finally{await f.close();}});
