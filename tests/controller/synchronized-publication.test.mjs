import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freeze} from '../../dist/controller/change-files.js';
import {lifecycleEffectHolds} from '../../dist/controller/completed-resources.js';
import {nativeAdministrativeScopeView} from '../../dist/controller/scope-projection.js';
import {manifestScopeEvidence} from '../../dist/controller/verification-strategies.js';
import {configureOwnedContributionFixture,configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {subject} from './hosted-core-fixture.mjs';
import {fixtureDirectoryOutsideCheckout} from '../helpers/temporary-directory.mjs';
import {mergeFixture} from '../platform/merge-fixture.mjs';
import {cancelAtResponseEnd} from '../platform/repository-configuration-fixture.mjs';

// The hosted subject redirects TMPDIR into its own home until teardown.
// Keep both receivers outside the checkout and independent of that home.
const fixtureRoot=fixtureDirectoryOutsideCheckout(tmpdir());
for (const renew of [false,true]) test(renew ? 'owner reauthorization preserves the exact hosted source continuation' :
    'owned Git source continuation attributes a peer file and retires its refused handoff after landing', {timeout:45000}, async t => {
    const previous=process.env.TMPDIR;
    t.after(()=>{if(previous===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previous;});
    let interruptFetch;
    const ref='refs/heads/feature/path', f=await subject({normalNative:true,ref,readAllRefs:true,native:{fixtureRoot,onUpload:()=>interruptFetch?.()}});
    try {
        assert.equal(path.dirname(f.native.root),fixtureRoot);
        const git=async (args,input)=>(await f.native.command(args,input)).toString().trimEnd();
        await git(['update-ref',ref,f.native.B]);
        f.configure();
        const {targetId}=await f.c.registerHostedIntegrationTarget({...f.registration,ref});
        const github=await mergeFixture(t,{fixtureRoot,nativeRepository:{bare:f.native.receiver},checkFile:'consumer.cjs'});
        assert.equal(path.dirname(github.root),fixtureRoot);
        configureOwnedContributionFixture(f.c,{origin:github.origin,token:'owned-native-merge-only'});
        configureOwnedMergeFixture(f.c,{origin:github.origin,token:'owned-native-merge-only'});
        const {resourceId}=await f.c.trackRepositoryResource({repository:github.subject.target,kind:'pull-request',number:12});
        const {targetId:mergeTarget}=await f.c.registerMergeTarget({resourceId,sourceBranchTargetId:targetId,baseRef:'main'});

        const work=await f.c.beginChange({projectId:'P',request:'Export three without altering other behavior'});
        const workId=work.workId, changes=f.c.changes, profile=JSON.parse(f.c.store.one("SELECT profile FROM projects WHERE id='P'").profile);
        const version=id=>changes.version(id), base=version(work.baseVersion);
        const authored=path.join(f.native.root,'authored'), candidateRoot=path.join(f.native.root,'home','inputs','controlled-candidate');
        await fs.cp(base.artifact,authored,{recursive:true});
        const file=path.join(authored,'consumer.cjs');
        await fs.writeFile(file,(await fs.readFile(file,'utf8')).replace('exports=2','exports=3'));
        const frozen=await freeze(authored,candidateRoot,profile);
        const candidateId=changes.newVersion(workId,'candidate',candidateRoot,{manifest:frozen.manifest,producer:'controlled-review'},frozen.digest,base.id);
        f.c.store.run("UPDATE change_state SET candidate=?,phase='REVIEW_READY' WHERE work=?",candidateId,workId);

        // Controlled check/review judgments. The actual effect producer, Git,
        // materialization, derived version and scope evidence run unchanged.
        const reviewed=[];
        const evidence=()=>{
            const {candidate}=f.c.store.one('SELECT candidate FROM change_state WHERE work=?',workId), selected=version(candidate);
            const {epoch,generation}=f.c.store.one('SELECT epoch,generation FROM works WHERE id=?',workId);
            return {workId,epoch,generation,versions:{base:base.id,candidate},candidateDigest:selected.hash,fingerprint:candidate};
        };
        changes.currentEvidence=async()=>evidence();
        changes.assertCurrentEvidence=value=>assert.deepEqual(value,evidence());
        changes.drive=async()=>{
            const selected=version(evidence().versions.candidate);
            const strategy={requirementId:'scope',kind:'manifest-scope-duty',allowedChangePaths:['consumer.cjs'],unchangedPaths:[],reviewKey:'general'};
            const ordinary=manifestScopeEvidence(base,selected,strategy,{},profile);
            const view=nativeAdministrativeScopeView(f.c.store,workId,base,selected,version,ordinary.actual.satisfied);
            const checked=view?manifestScopeEvidence(base,selected,strategy,{},profile,view):ordinary;
            assert.equal(checked.actual.satisfied,true,JSON.stringify(checked.actual));
            if (view?.peerReceivers) {
                assert.equal(checked.predicate,'complete-native-synchronized-source-manifest-scope/v1');
                assert.equal(manifestScopeEvidence(base,selected,{...strategy,unchangedPaths:['check.cjs']},{},profile,view).actual.satisfied,false);
            }
            reviewed.push({candidate:selected.id,predicate:checked.predicate});
            return {reviewReady:true};
        };

        f.c.delegateHostedIntegration({workId,targetId,mode:'ordinary',operationLimit:2});
        f.c.delegateMerge({workId,targetId:mergeTarget,operationLimit:2,notifications:'allow-merge-notifications'});
        const prepared=await f.c.prepareIntegration({workId,targetId,model:f.model});
        assert.equal(prepared.phase,'RESERVED',JSON.stringify(prepared));
        const prior=await f.c.dispatchIntegration({operationId:prepared.operationId});
        assert.equal(prior.phase,'CONFIRMED',JSON.stringify(prior));
        const original=await f.c.prepareOwnerMerge(workId,mergeTarget,prior.operationId);

        const peerContents=(await git(['show',f.native.B+':check.cjs']))+'\n// Peer changed an existing path.\n';
        const peerBlob=await git(['hash-object','-w','--stdin'],Buffer.from(peerContents));
        const peerTree=async commit=>{
            const entries=(await git(['ls-tree',commit])).split('\n').map(row=>row.endsWith('\tcheck.cjs')?'100644 blob '+peerBlob+'\tcheck.cjs':row);
            return git(['mktree'],Buffer.from(entries.join('\n')+'\n'));
        };
        const advancedBase=await git(['commit-tree',await peerTree(f.native.B),'-p',f.native.B,'-m','Another maintainer changes the check']);
        await git(['update-ref','refs/heads/main',advancedBase,f.native.B]);
        let retryId;
        if (renew) {
            const start=f.c.inspectFirstIntegrationPreparation(workId,targetId,prior.operationId);
            const retry=await f.c.prepareFirstIntegration({workId,targetId,model:f.model,previousOperationId:prior.operationId,expectedContext:start.contextFingerprint});
            assert.equal(retry.phase,'REFUSED',JSON.stringify(retry));
            retryId=retry.operationId;
            const previous=f.c.store.one('SELECT data FROM effect_operations WHERE id=?',prior.operationId).data;
            const originalBinding=JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?',retryId).data);
            const conversationId=f.c.createConversation({projectId:'P'}).conversationId;
            await f.c.cancelWork({workId});
            const view=f.c.inspectConversation(conversationId), choice=f.c.getConversationModelChoice(conversationId);
            await f.c.resumeConversationChange({conversationId,workId,model:f.model,expectedGeneration:view.generation,
                expectedModelRevision:choice.revision,expectedEpoch:f.c.inspectWork(workId).epoch,resumeCancelled:true,maximumSteps:1});
            const grant=f.c.inspectIntegrationGrantRenewal(workId,targetId);
            assert.equal(grant.eligible,true,JSON.stringify(grant.holds));
            f.c.renewOwnerIntegration({workId,targetId,expectedContext:grant.fingerprint,reason:'Restore the finite original receiver grant'},()=>{});
            const reauthorize=f.c.inspectIntegrationReauthorization(retryId);
            assert.equal(reauthorize.eligible,true,JSON.stringify(reauthorize.holds));
            await f.c.reauthorizeOwnerIntegration({operationId:retryId,expectedContext:reauthorize.fingerprint,reason:'Reauthorize the exact unsent source continuation'},()=>{});
            const retained=JSON.parse(f.c.store.one('SELECT data FROM effect_operations WHERE id=?',retryId).data);
            for (const field of ['previousOperationId','previousPublicationFingerprint','sourceMergeTarget']) {
                assert.ok(originalBinding[field]);
                assert.deepEqual(retained[field],originalBinding[field]);
            }
            assert.equal(f.c.store.one('SELECT data FROM effect_operations WHERE id=?',prior.operationId).data,previous);
        } else {
            github.options.mergeableState='behind';
            const review=f.c.inspectRetainedMergePreparation(original.operationId);
            await assert.rejects(f.c.prepareRetainedOwnerMerge({operationId:original.operationId,expectedContext:review.fingerprint},()=>{}),/base is not an ancestor/);
            assert.equal(f.c.inspectMerge(original.operationId).phase,'REFUSED');
        }
        const synchronized=await git(['commit-tree',await peerTree(prior.integrationCommit),'-p',prior.integrationCommit,'-p',advancedBase,'-m','Synchronize PR source']);
        await git(['update-ref',ref,synchronized,prior.integrationCommit]);
        github.options.mergeableState='clean';

        if (retryId) {
            const owner=new AbortController(),start=f.rest.requests.length;
            const before=reviewed.length,spent=f.c.inspectWork(workId).allowance.consumed;
            const context=f.c.inspectIntegrationPreparation(retryId);
            // Interrupt the actual native fetch between the two hosted identity checks.
            interruptFetch=()=>owner.abort(Error('private caller text'));
            const cancelled=await f.c.prepareRetainedIntegration({operationId:retryId,workId,targetId,model:f.model,
                expectedContext:context.contextFingerprint,signal:owner.signal});
            interruptFetch=undefined;
            assert.ok(owner.signal.aborted);
            assert.equal(f.rest.requests.slice(start).filter(r=>r.path==='/user').length,1);
            assert.equal(cancelled.phase,'REFUSED');
            assert.doesNotMatch(f.c.store.one('SELECT data FROM effect_operations WHERE id=?',retryId).data,/private caller text/);
            assert.match(cancelled.blocked.join(),/cancel|abort/i);
            assert.equal(f.c.inspectWork(workId).allowance.consumed,spent+1);
            assert.equal(f.c.inspectWork(workId).allowance.reserved,0);
            assert.equal(reviewed.length,before);
        }
        if (retryId) {
            // Expire the budget in force at the source read exactly as the base ref arrives.
            const deadline=new AbortController(),timeout=AbortSignal.timeout.bind(AbortSignal);
            const start=f.rest.requests.length,limit=Number(process.env.GITJIG_HOSTED_OPERATION_MS??3600000);
            const clock=t.mock.method(AbortSignal,'timeout',ms=>
                ms===limit&&f.rest.requests.length===start?deadline.signal:timeout(ms));
            const finish=cancelAtResponseEnd(t,deadline,req=>req.path==='/repos/owner/repo/git/ref/heads/main');
            const before=reviewed.length,spent=f.c.inspectWork(workId).allowance.consumed;
            const context=f.c.inspectIntegrationPreparation(retryId);
            const expired=await f.c.prepareRetainedIntegration({operationId:retryId,workId,targetId,model:f.model,expectedContext:context.contextFingerprint});
            clock.mock.restore();
            finish.mock.restore();
            assert.ok(deadline.signal.aborted);
            assert.equal(f.rest.requests.slice(start).filter(r=>r.path==='/user').length,2);
            assert.equal(expired.phase,'REFUSED');
            assert.match(expired.blocked.join(),/deadline exceeded/);
            assert.doesNotMatch(expired.blocked.join(),/private owner reason/);
            assert.equal(f.c.inspectWork(workId).allowance.consumed,spent+1);
            assert.equal(f.c.inspectWork(workId).allowance.reserved,0);
            assert.equal(reviewed.length,before);
            assert.equal(f.native.requests.filter(row=>row.path.endsWith('/git-receive-pack')).length,1);
        }

        const context=retryId ? f.c.inspectIntegrationPreparation(retryId) : f.c.inspectFirstIntegrationPreparation(workId,targetId,prior.operationId);
        if (retryId) assert.deepEqual(context.context.holds,[]);
        else assert.equal(context.eligible,true,JSON.stringify(context.holds??[]));
        const continued=retryId ? await f.c.prepareRetainedIntegration({operationId:retryId,workId,targetId,model:f.model,expectedContext:context.contextFingerprint}) :
            await f.c.prepareFirstIntegration({workId,targetId,model:f.model,previousOperationId:prior.operationId,expectedContext:context.contextFingerprint});
        assert.equal(continued.phase,'CONFIRMED',JSON.stringify(continued));
        assert.equal(continued.integrationCommit,synchronized);
        assert.equal(continued.transportOutcome,null);
        assert.equal(reviewed.at(-1).candidate,continued.candidateVersion);
        assert.equal(reviewed.at(-1).predicate,'complete-native-synchronized-source-manifest-scope/v1');
        if (renew) {
            assert.equal(continued.operationId,retryId);
        } else {
            // Bind the controlled work to a conversation to inspect its lifecycle boundary.
            const conversationId=f.c.createConversation({projectId:'P'}).conversationId;
            f.c.store.run("UPDATE works SET data=json_set(data,'$.conversation',?) WHERE id=?",conversationId,workId);
            const holdsOriginal=()=>[...lifecycleEffectHolds(f.c.store,conversationId)].some(hold=>hold.operationId===original.operationId);
            assert.equal(holdsOriginal(),true);
            const successor=await f.c.prepareOwnerMerge(workId,mergeTarget,continued.operationId);
            assert.equal(f.c.inspectMerge(original.operationId).successorOperationId,successor.operationId);
            assert.equal(successor.ownerHandoff.baseCommit,advancedBase);
            assert.equal(successor.ownerHandoff.headCommit,synchronized);
            const merged=await github.mergeAsMaintainer();
            assert.equal((await f.c.reconcileMerge(successor.operationId)).mergedCommit,merged);
            assert.equal(holdsOriginal(),false);
            assert.equal(github.puts(),0);
        }
        assert.equal(f.native.requests.filter(row=>row.path.endsWith('/git-receive-pack')).length,1);
        t.signal.throwIfAborted();
        github.pass();
        f.pass();
    } finally { await f.close(); }
});
