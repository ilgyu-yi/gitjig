import test from 'node:test';import assert from 'node:assert/strict';
import {createOwnedPublicOwnerPublicationSession,openPublicationSession} from '../../dist/platform/github-publication-session.js';
import {createOwnedPublicOwnerConfigurationClient} from '../../dist/platform/github-configuration.js';
import {publicServer,target,carrierPolicy,H} from './fixture.mjs';
import {configurationServer,configurationTarget,configurationProfile} from '../controller/configuration-fixture.mjs';
const signal=()=>new AbortController().signal;
test('normal PUBLIC native issue/draft/comment finite exact bytes, single use and opaque surface',async()=>{const f=await publicServer();try{const c=createOwnedPublicOwnerPublicationSession({origin:f.origin,token:'fixture-original'});assert.equal(c.activation,'public-personal-owner/v1');assert.ok(Object.isFrozen(c));assert.ok(!('start'in c));for(const action of [{kind:'create-issue',title:'한글 literal $&',body:'exact\n{"x":"a b"}'},{kind:'create-draft-pr',title:'Draft',body:'Reviewed separately',headRef:'feature',headCommit:H,baseRef:'main'},{kind:'create-comment',parent:{kind:'issue',number:4,nodeId:'I4'},purpose:'bootstrap',body:'comment'}]){const input={operationId:'normal-'+f.rows.length,target,action,carrierPolicy},p=await c.preparePublication(input,signal());const copy=c.inspectPreparedPayload(p);const r=await c.invokePreparedPublication(p);assert.equal(r.outcome,'confirmed',JSON.stringify(r));assert.equal(Buffer.from(copy.jsonUtf8).toString(),f.requests.filter(x=>x.method==='POST').at(-1).bytes.toString());assert.throws(()=>c.invokePreparedPublication(p),/consumed/);}assert.equal(f.rows.length,3);assert.equal(f.rows[0].title,'한글 literal $&');}finally{await f.close();}});
test('normal native private/fork/org/admin/missing fork and weak scope refuse before POST',async()=>{for(const patch of [{private:true,visibility:'private'},{fork:true},{owner:{id:7,type:'Organization',login:'owner'}},{permissions:{admin:false}},{fork:undefined}]){const f=await publicServer();try{Object.assign(f.repo,patch);const c=createOwnedPublicOwnerPublicationSession({origin:f.origin,token:'fixture-original'});await assert.rejects(c.preparePublication({operationId:'negative',target,action:{kind:'create-issue',title:'A',body:'B'},carrierPolicy},signal()));assert.equal(f.rows.length,0);}finally{await f.close();}}const f=await publicServer();try{const c=createOwnedPublicOwnerPublicationSession({origin:f.origin,token:'fixture-weak'});await assert.rejects(c.preparePublication({operationId:'weak',target,action:{kind:'create-issue',title:'A',body:'B'},carrierPolicy},signal()));assert.equal(f.requests.filter(x=>x.method==='POST').length,0);}finally{await f.close();}const normal=openPublicationSession({token:'dummy-unused'});assert.equal(normal.activation,'public-personal-owner/v1');assert.deepEqual(Object.keys(normal).sort(),['activation','credentialSessionId','inspectPreparedPayload','invokePreparedPublication','observePublicationCapability','preparePublication','reconcilePublication'].sort());});
test('normal configuration public native create and selected PATCH preserve foreign fields; private/fork/weak operands deny', async () => {
    const f = await configurationServer();
    try {
        const client = createOwnedPublicOwnerConfigurationClient({ origin: f.origin, token: 'fixture-original' });
        const foreign = structuredClone(f.foreign);
        const plan = await client.previewConfiguration({
            operationId: 'normal-config', target: configurationTarget, desired: configurationProfile(),
        });
        assert.equal(client.activation, 'public-personal-owner/v1');
        assert.ok(Object.isFrozen(client));
        assert.ok(!('native' in client));
        assert.deepEqual(plan.steps.map(step => step.kind), ['create-ruleset', 'patch-merge-methods']);

        const create = await client.prepareConfigurationStep({ plan, stepId: plan.steps[0].id }, signal());
        const created = await client.invokePreparedConfigurationStep(create);
        assert.equal(created.outcome, 'confirmed');
        const rule = [...f.rules.values()].find(row => row.name === plan.steps[0].payload.name);
        assert.ok(rule);
        assert.deepEqual(created.creationHint, { id: rule.id, nodeId: rule.node_id });

        const patch = { plan, stepId: plan.steps[1].id };
        await assert.rejects(client.prepareConfigurationStep(patch, signal()), /ruleset changed or unavailable/);
        assert.equal(f.requests.filter(request => request.method === 'PATCH').length, 0);
        const handle = await client.prepareConfigurationStep({ ...patch, ownedRuleset: created.creationHint }, signal());
        assert.equal((await client.invokePreparedConfigurationStep(handle)).outcome, 'confirmed');
        assert.deepEqual(f.foreign, foreign);
        assert.equal(f.repo.allow_rebase_merge, true);
        assert.equal(f.repo.description, 'unrelated-preserved');

        const next = await client.previewConfiguration({
            operationId: 'normal-negative', target: configurationTarget, desired: { version: 'next', mergeMethods: { rebase: false } },
        });
        const update = { plan: next, stepId: next.steps[0].id };
        f.repo.fork = true;
        await assert.rejects(client.prepareConfigurationStep(update, signal()));
        f.repo.fork = false;
        f.repo.permissions.admin = false;
        await assert.rejects(client.prepareConfigurationStep(update, signal()));
        f.repo.permissions.admin = true;
        const weak = createOwnedPublicOwnerConfigurationClient({ origin: f.origin, token: 'weak' });
        await assert.rejects(weak.prepareConfigurationStep(update, signal()));
        const privatePlan = { ...next, target: { ...next.target, visibility: 'private' } };
        await assert.rejects(client.prepareConfigurationStep({ ...update, plan: privatePlan }, signal()), /DISABLED/);

        const writes = f.requests.filter(request => request.method !== 'GET');
        assert.deepEqual(writes.map(request => request.method), ['POST', 'PATCH']);
        assert.deepEqual(JSON.parse(writes[1].bytes), { allow_rebase_merge: true });
    } finally {
        await f.close();
    }
});
