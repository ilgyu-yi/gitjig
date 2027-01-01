import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import{pathToFileURL}from'node:url';import{amendmentModel,correct}from'./check-amendment-fixture.mjs';
import {readFileSync} from 'node:fs';
import {copyCriteriaPayload} from './criteria-refresh-fixture.mjs';
import {readFixtureMetadataContext} from '../workflow/current-verification-fixture.mjs';
const runtimeProfile={dockerBinary:process.env.GITJIG_DOCKER_BINARY??'/opt/homebrew/bin/docker',dockerContext:process.env.GITJIG_DOCKER_CONTEXT,dockerConfigDirectory:process.env.GITJIG_DOCKER_CONFIG_DIRECTORY,image:process.env.GITJIG_RUNTIME_IMAGE};
test('explicit owner criteria refresh retains old/new actual owned definitions and same-W budget; planning J must adopt before normal readiness', {timeout:30000},async()=>{
 assert.ok(runtimeProfile.dockerContext&&runtimeProfile.image);const parent=process.env.GITJIG_RUNTIME_FIXTURE_ROOT;assert.ok(parent&&path.isAbsolute(parent),'Explicit shared runtime fixture root required');assert.equal(await fs.realpath(parent),parent);assert.ok(!parent.startsWith(await fs.realpath('.')+path.sep)&&parent!==await fs.realpath('.'),'Runtime fixtures must be outside checkout');const root=await fs.realpath(await fs.mkdtemp(path.join(parent,'criteria-refresh-')));await fs.chmod(root,0o700);const payload=path.join(root,'payload'),home=path.join(root,'home'),source=path.join(root,'source');await copyCriteriaPayload(payload);await fs.mkdir(source);await fs.writeFile(path.join(source,'consumer.cjs'),'module.exports=2;\n');await fs.writeFile(path.join(source,'check.cjs'),correct);const{openController}=await import(pathToFileURL(path.join(payload,'dist/controller/index.js')).href);const{restorePreviousCriteriaText}=await import(pathToFileURL(path.join(payload,'dist/workflow/criteria-text.js')).href);const c=await openController({installationHome:home,runtimeProfile});process.env.TMPDIR=path.join(home,'artifacts');let passed=false;
 try{await c.registerProject({id:'P',sourceRoot:source});const begin=await c.beginChange({projectId:'P',request:'Consumer exports3',executionLimit:48,resolutionLimit:24}),workId=begin.workId,model=amendmentModel();const old=JSON.parse(c.store.one('SELECT data FROM change_state WHERE work=?',workId).data).contractsVersion,oldVersion=c.changeCore.version(old);const initialReady=await c.driveChange({workId,model});assert.equal(initialReady.reviewReady,true);assert.equal((await c.driveChange({workId,model})).reviewReady,true);const before=c.inspectWork(workId),plan=c.inspectChange(workId).planVersion;
 const originalPrinciples=await fs.readFile(path.join(payload,'PRINCIPLES.md'),'utf8');await fs.appendFile(path.join(payload,'PRINCIPLES.md'),'\nOwned isolated test upgrade clarification: keep all prior observations and actual checks.\n');const actualRuns=c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?',workId).n;const refused=await c.driveChange({workId,model});assert.equal(c.inspectChange(workId).reviewReady,false);assert.equal(refused.phase,'BLOCKED');assert.equal(refused.reviewReady,false);assert.match(refused.blocked.join(),/criteria changed/);await c.checkChange({workId});await c.planChange({workId,model});assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?',workId).n,actualRuns);assert.equal(c.store.one('SELECT phase FROM change_state WHERE work=?',workId).phase,'REVIEW_READY');assert.deepEqual(c.inspectWork(workId).allowance,before.allowance);assert.equal(c.inspectChange(workId).planVersion,plan);const design=await fs.readFile(path.join(payload,'DESIGN.md'));await fs.unlink(path.join(payload,'DESIGN.md'));const missingOwned=c.inspectChange(workId);assert.equal(missingOwned.reviewReady,false);assert.match(missingOwned.blocked.join(),/unavailable or malformed/);await c.checkChange({workId});assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?',workId).n,actualRuns);await fs.writeFile(path.join(payload,'DESIGN.md'),design);const contracts=await fs.readFile(path.join(payload,'CONTRACTS.md'),'utf8'),sections=contracts.split(/(?=^## )/m),malformedCriteria=['C0','C3'].flatMap(id=>{const section=sections.find(section=>section.startsWith('## '+id+'.'));assert.ok(section);return[{id,text:sections.filter(s=>!s.startsWith('## '+id+'.')).join('')},{id,text:contracts+'\n'+section}];});for(const {id,text:malformed} of malformedCriteria){await fs.writeFile(path.join(payload,'CONTRACTS.md'),malformed);assert.equal(c.inspectChange(workId).reviewReady,false);assert.ok(c.inspectChange(workId).blocked.join().includes(id));await c.driveChange({workId,model});await assert.rejects(c.refreshChangeCriteria({workId,reason:'Cannot adopt malformed owned definitions'}),error=>error.message.includes(id));assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?',workId).n,actualRuns);}await fs.writeFile(path.join(payload,'CONTRACTS.md'),contracts);for(const name of['MISSION.md','PRINCIPLES.md']){const original=await fs.readFile(path.join(payload,name));await fs.writeFile(path.join(payload,name),' \n ');assert.equal(c.inspectChange(workId).reviewReady,false);assert.match(c.inspectChange(workId).blocked.join(),/empty/);await c.driveChange({workId,model});assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?',workId).n,actualRuns);await fs.writeFile(path.join(payload,name),original);}await fs.writeFile(path.join(payload,'PRINCIPLES.md'),originalPrinciples);assert.equal((await c.driveChange({workId,model})).reviewReady,true);assert.deepEqual(c.inspectWork(workId).allowance,before.allowance);await fs.appendFile(path.join(payload,'PRINCIPLES.md'),'\nOwned isolated test upgrade clarification: keep all prior observations and actual checks.\n');
 await assert.rejects(c.refreshChangeCriteria({workId,reason:'explicit upgrade',expectedEpoch:before.epoch+1}),/epoch/);const refreshed=await c.refreshChangeCriteria({workId,reason:'Owner explicitly adopts the installed owned clarification',expectedEpoch:before.epoch});assert.equal(refreshed.workId,workId);assert.equal(refreshed.epoch,before.epoch+1);assert.equal(refreshed.reviewReady,false);assert.equal(refreshed.planVersion,null);assert.deepEqual(c.inspectWork(workId).allowance,before.allowance);const refresh=JSON.parse(c.store.one('SELECT data FROM change_state WHERE work=?',workId).data).criteriaRefresh;assert.equal(refresh.fromContractsVersion,old);assert.notEqual(refresh.toContractsVersion,old);const current=c.changeCore.version(refresh.toContractsVersion);assert.notEqual(current.hash,oldVersion.hash);assert.equal(oldVersion.hash,c.changeCore.version(old).hash);assert.equal(JSON.parse(c.store.one('SELECT origin FROM sources WHERE id=?',refresh.sourceId).origin).kind,'owner-criteria-refresh');
 const {resolveCriteriaDelivery}=await import(pathToFileURL(path.join(payload,'dist/workflow/criteria-delivery.js')).href);
 const originalStream=model.definition.streamSimple;let observedRefreshCalls=0;const observedRefreshStages=new Set();
 model.definition.streamSimple=function(m,context){
  const prompt=context.messages.find(message=>message.role==='user').content.filter(c=>c.type==='text').map(c=>c.text).join(''),wire=JSON.parse(prompt.split('\n')[1]),body={...wire,context:readFixtureMetadataContext(wire.context)},adoption=body.context.criteriaRefresh;
  if(adoption){
   const prior=c.changeCore.version(adoption.fromContractsVersion),next=c.changeCore.version(adoption.toContractsVersion);
   if(body.context.workflowCriteria){
    const view=body.context.workflowCriteria,definitions=resolveCriteriaDelivery(readFileSync(view.manifest.path,'utf8'),view);
    assert.equal(definitions.prior.text,prior.data.text,'Registered original definitions reconstruct the exact previous criteria');
    assert.equal(definitions.current.text,next.data.text,'Registered current definitions reconstruct the exact selected criteria');
    assert.equal(definitions.prior.id,adoption.fromContractsVersion);assert.equal(definitions.current.id,adoption.toContractsVersion);
    assert.notEqual(body.contracts,next.data.text,'Operating guidance is not falsely treated as the full normative text');
   }else{
   assert.equal(restorePreviousCriteriaText(adoption.previous.text,body.contracts),prior.data.text,'Historical normative definitions remain exactly reconstructible');assert.equal(body.contracts,next.data.text,'Current normative definitions remain fully available');
   assert.equal(adoption.current.textSource,'inputBundle.contracts');assert.equal(adoption.previous.hash,prior.hash);assert.equal(adoption.current.hash,next.hash);
   for(const [side,version]of[['previous',prior],['current',next]])for(const [name,asset]of Object.entries(version.data.assets))assert.deepEqual(adoption[side].assets[name],{sha256:asset.sha256});
   assert.equal(adoption.current.text,undefined);
   const currentText=JSON.stringify(body.contracts),previousText=JSON.stringify(adoption.previous.text);
   assert.equal(prompt.split(currentText).length-1,1,'Include current selected criteria exactly once');
   assert.equal(prompt.split(previousText).length-1,1,'Include previous criteria representation exactly once');
   const residual=structuredClone(body);delete residual.contracts;delete residual.context.criteriaRefresh.previous.text;
   const envelopeBytes=Buffer.byteLength(prompt)-Buffer.byteLength(prompt.split('\n')[1]);
   const oneExtraSnapshot=Math.min(Buffer.byteLength(currentText),Buffer.byteLength(JSON.stringify(prior.data.text)));
   const residualBytes=value=>Buffer.byteLength(JSON.stringify(value))+envelopeBytes;
   assert.ok(residualBytes(residual)<oneExtraSnapshot,'Small task metadata must not hide another complete criteria snapshot');
   assert.ok(residualBytes({...residual,injectedDuplicate:body.contracts})>=oneExtraSnapshot,'The overhead check detects an extra full snapshot');
   }
   assert.ok(Buffer.byteLength(prompt)<=2*1024*1024,'Keep the existing finite input profile');observedRefreshCalls++;observedRefreshStages.add(body.context.stage);
  }
  return originalStream.call(this,m,context);
 };
 const defer=amendmentModel({presentRole({role,result}){
  if(role==='adjudicator'&&result.criteriaDecision){
   result.criteriaDecision.verdict='needs-owner';
   result.criteriaDecision.reason='The owner must decide whether the original request still applies.';
  }
 }});
 const pending=await c.planChange({workId,model:defer});
 assert.equal(pending.phase,'BLOCKED');assert.equal(pending.planVersion,null);assert.equal(pending.reviewReady,false);
 const judgment=c.store.one("SELECT o.* FROM role_outputs o JOIN role_launches l ON o.launch=l.id WHERE l.work=? AND l.role='adjudicator' ORDER BY o.rowid DESC LIMIT 1",workId);
 const retained=JSON.parse(judgment.data),raw=JSON.parse(judgment.raw);
 assert.equal(raw.planAccepted,true);assert.equal(raw.criteriaDecision.verdict,'needs-owner');
 assert.equal(judgment.status,'usable',retained.issues?.join());
 assert.deepEqual(retained.protocol.criteriaDecision,raw.criteriaDecision);
 assert.match(JSON.stringify(pending.blocked),/independent planning adoption/);
 assert.deepEqual(JSON.parse(c.store.one('SELECT data FROM change_state WHERE work=?',workId).data).criteriaRefresh,refresh);
 const omit=amendmentModel({omitCriteriaDecision:true});
 const missing=await c.planChange({workId,model:omit});assert.equal(missing.phase,'BLOCKED');assert.ok(missing.blocked.length);assert.equal(missing.planVersion,null);
 const unusable=c.store.one("SELECT o.id,o.launch,o.status,o.raw,o.data,l.status AS launchStatus FROM role_outputs o JOIN role_launches l ON o.launch=l.id WHERE l.work=? AND l.role='adjudicator' ORDER BY o.rowid DESC LIMIT 1",workId);
 assert.equal(unusable.status,'unusable');assert.equal(unusable.launchStatus,'UNUSABLE');assert.equal(JSON.parse(unusable.data).protocol,null);
 assert.match(JSON.parse(unusable.data).issues.join(),/criteria refresh decision/);assert.equal(Object.hasOwn(JSON.parse(unusable.raw),'criteriaDecision'),false,'Keep the exact incomplete producer answer; never synthesize adoption');
 const diagnostic=c.store.one("SELECT * FROM obligations WHERE work=? AND json_extract(data,'$.kind')='diagnostic' AND json_extract(data,'$.output')=?",workId,unusable.id);
 assert.equal(JSON.parse(diagnostic.data).state,'pending');const findingsBeforeRecovery=c.store.all('SELECT * FROM finding_occurrences WHERE work=? ORDER BY id',workId);
 assert.equal(findingsBeforeRecovery.length,0,'This complete raw output has no finding or synthetic diagnosis duty');
 const attemptsBeforeRecovery=c.store.one('SELECT count(*) AS n FROM runs WHERE work=?',workId).n;
 await assert.rejects(c.planChange({workId,model}),/explicit drive\/resume recovery/);assert.equal(c.store.one('SELECT count(*) AS n FROM runs WHERE work=?',workId).n,attemptsBeforeRecovery);
 const adopted=await c.driveChange({workId,model,maximumSteps:1});assert.equal(adopted.phase,'PLAN_READY',JSON.stringify(adopted.blocked));assert.equal(c.changeCore.version(adopted.planVersion).data.criteriaDecision.sourceId,refresh.sourceId);
 const adoptedPlan=c.changeCore.version(adopted.planVersion).data;for(const launch of [adoptedPlan.authorLaunch,adoptedPlan.challengeLaunch,adoptedPlan.decisionLaunch]){const output=c.store.one("SELECT id FROM role_outputs WHERE launch=? AND status='usable'",launch);assert.ok(output);const original=await c.changeCore.historicalPlanningProducer(workId,output.id);assert.equal(original.criteriaDefinitions.current.text,current.data.text);assert.equal(original.criteriaDefinitions.prior.text,oldVersion.data.text);assert.equal(original.context.criteriaRefresh.sourceId,refresh.sourceId);original.assertCurrent();}
 const recovered=JSON.parse(c.store.one('SELECT data FROM obligations WHERE id=?',diagnostic.id).data),recovery=JSON.parse(c.store.one('SELECT origin FROM sources WHERE id=?',recovered.recoverySource).origin);
 assert.equal(recovered.state,'resolved');assert.equal(recovery.kind,'explicit-producer-recovery');assert.equal(recovery.work,workId);assert.equal(recovery.launchId,unusable.launch);assert.equal(recovery.output,unusable.id);assert.equal(recovery.uid,process.getuid());
 assert.deepEqual(c.store.one("SELECT o.id,o.launch,o.status,o.raw,o.data,l.status AS launchStatus FROM role_outputs o JOIN role_launches l ON o.launch=l.id WHERE o.id=?",unusable.id),unusable,'Public recovery retains the exact incomplete producer and its raw answer');
 assert.deepEqual(c.store.one('SELECT * FROM role_outputs WHERE id=?',judgment.id),judgment,'Later adoption retains the independent owner request');
 assert.deepEqual(c.store.all('SELECT * FROM finding_occurrences WHERE work=? ORDER BY id',workId),findingsBeforeRecovery);
 const adoptedPrinciples=await fs.readFile(path.join(payload,'PRINCIPLES.md'),'utf8'),nextPrinciples=adoptedPrinciples+'\nThird isolated owned revision for deterministic selected-input race.\n';await fs.writeFile(path.join(payload,'PRINCIPLES.md'),nextPrinciples);
 const originalRead=fs.readFile;let observed,release,paused=false;const entered=new Promise(resolve=>observed=resolve),barrier=new Promise(resolve=>release=resolve);fs.readFile=async function(file,...args){const value=await originalRead.call(this,file,...args);if(!paused&&String(file).endsWith('/payload/CONTRACTS.md')){paused=true;observed();await barrier;}return value;};
 try{const pendingRefresh=c.refreshChangeCriteria({workId,reason:'Concurrent exact actual owned read must not overwrite selected plan'}),rejection=assert.rejects(pendingRefresh,/input changed/);await entered;await fs.writeFile(path.join(payload,'PRINCIPLES.md'),adoptedPrinciples);const planned=await c.planChange({workId,model});assert.equal(planned.phase,'PLAN_READY',JSON.stringify(planned.blocked));assert.notEqual(planned.planVersion,adopted.planVersion);const selected=c.store.one('SELECT plan,data FROM change_state WHERE work=?',workId),runsAfterPlanning=c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?',workId).n,sourcesAfterPlanning=c.store.one('SELECT COUNT(*) AS n FROM sources').n,allowanceAfterPlanning=c.inspectWork(workId).allowance;await fs.writeFile(path.join(payload,'PRINCIPLES.md'),nextPrinciples);release();await rejection;assert.deepEqual(c.store.one('SELECT plan,data FROM change_state WHERE work=?',workId),selected);assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs WHERE work=?',workId).n,runsAfterPlanning);assert.equal(c.store.one('SELECT COUNT(*) AS n FROM sources').n,sourcesAfterPlanning);assert.deepEqual(c.inspectWork(workId).allowance,allowanceAfterPlanning);}finally{fs.readFile=originalRead;release();await fs.writeFile(path.join(payload,'PRINCIPLES.md'),adoptedPrinciples);}
 const ready=await c.driveChange({workId,model});assert.equal(ready.reviewReady,true,JSON.stringify(ready.blocked));assert.equal(c.changeCore.version(ready.planVersion).data.plan.requirements[0].text,'Consumer exports3');assert.ok(ready.execution.consumed>before.allowance.consumed);assert.equal(ready.execution.reserved,0);assert.ok(observedRefreshCalls>=1);assert.ok(observedRefreshStages.has('planning-adjudication'),'The fresh adopting judge observes actual supplied definitions; retained P/C are verified from their original custody above');passed=true;
 }finally{await c.close();if(passed)await fs.rm(root,{recursive:true,force:true});else console.error('Preserved '+root);}
});

test('rule review keeps the cancelled generation’s planning failure in history across explicit resume', async t => {
    const parent = process.env.GITJIG_RUNTIME_FIXTURE_ROOT;
    assert.ok(parent && path.isAbsolute(parent) && await fs.realpath(parent) === parent);
    assert.ok(!parent.startsWith(await fs.realpath('.') + path.sep) && parent !== await fs.realpath('.'));
    const root = await fs.mkdtemp(path.join(parent, 'cancelled-criteria-'));
    const payload = path.join(root, 'payload'), home = path.join(root, 'home'), source = path.join(root, 'source');
    await copyCriteriaPayload(payload);
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'consumer.cjs'), 'module.exports=2;\n');
    await fs.writeFile(path.join(source, 'check.cjs'), correct);
    const {openController} = await import(pathToFileURL(path.join(payload, 'dist/controller/index.js')).href);
    const open = () => openController({installationHome: home, runtimeProfile});
    const tmp = process.env.TMPDIR;
    let c = await open();
    t.after(async () => {
        if (tmp === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = tmp;
        await c.close();
        if (t.passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained cancelled review ' + root);
    });
    process.env.TMPDIR = path.join(home, 'artifacts');
    await c.registerProject({id: 'P', sourceRoot: source});
    const {conversationId} = c.createConversation({projectId: 'P'});
    const target = () => ({conversationId, expectedGeneration: c.inspectConversation(conversationId).generation,
        expectedModelRevision: c.getConversationModelChoice(conversationId).revision});
    const failed = await c.startConversationChange({...target(), projectId: 'P', request: 'Consumer exports3',
        model: amendmentModel({withoutCases: true}), maximumSteps: 1});
    assert.equal(failed.phase, 'BLOCKED');
    assert.match(failed.blocked.join(), /missing.*cases/);
    const {workId} = failed;
    await c.cancelWork({workId, expectedEpoch: failed.epoch});
    await fs.appendFile(path.join(payload, 'PRINCIPLES.md'), '\nIsolated review of the original planning obligations.\n');
    const review = c.inspectChangeCriteriaRefresh(workId);
    const ledger = () => ({
        work: c.store.one('SELECT * FROM works WHERE id=?', workId),
        runs: c.store.all('SELECT * FROM runs WHERE work=? ORDER BY rowid', workId),
        budgets: c.store.all('SELECT * FROM budgets ORDER BY rowid')
    });
    const stopped = ledger();
    const held = await c.resumeConversationChange({...target(), workId, expectedEpoch: review.epoch,
        resumeCancelled: true, model: amendmentModel(), maximumSteps: 1});
    assert.equal(held.state, 'CANCELLED');
    assert.equal(held.epoch, review.epoch);
    assert.deepEqual(held, c.inspectChange(workId));
    assert.deepEqual(ledger(), stopped);
    assert.equal(c.inspectChangeCriteriaRefresh(workId).fingerprint, review.fingerprint);
    const saved = await c.refreshChangeCriteria({workId, expectedEpoch: review.epoch, expectedFingerprint: review.fingerprint,
        reason: 'Apply the reviewed rules while the task remains cancelled'});
    assert.equal(saved.state, 'CANCELLED');
    assert.deepEqual(saved.execution, failed.execution);
    assert.deepEqual(saved.launches, failed.launches);
    const refresh = c.changeCore.row(workId).data.criteriaRefresh;
    const event = () => c.store.one('SELECT * FROM sources WHERE id=?', refresh.sourceId);
    const retained = event(), {priorPlanningFailure, cancelledOwner} = JSON.parse(retained.origin);
    assert.equal(priorPlanningFailure.workId, workId);
    assert.equal(priorPlanningFailure.epoch, review.epoch);
    assert.ok(priorPlanningFailure.messages.some(message => /missing.*cases/.test(message)));
    assert.equal(cancelledOwner.sourceId, review.cancellationSourceId);
    await c.close();
    c = await open();
    const observations = new Map();
    const model = amendmentModel({presentRole({context}) {
        if (context.stage.startsWith('planning')) observations.set(context.stage, context);
    }});
    const resume = {...target(), workId, expectedEpoch: saved.epoch, model, maximumSteps: 1};
    await assert.rejects(c.resumeConversationChange(resume), /resumeCancelled/);
    assert.equal(c.inspectChange(workId).state, 'CANCELLED');
    assert.equal(observations.size, 0);
    const plan = await c.resumeConversationChange({...resume, resumeCancelled: true});
    assert.equal(plan.phase, 'PLAN_READY', plan.blocked.join());
    const decision = c.changeCore.version(plan.planVersion).data.criteriaDecision;
    assert.equal(decision.verdict, 'adopt');
    assert.equal(decision.sourceId, refresh.sourceId);
    assert.deepEqual(event(), retained);
    for (const stage of ['planning', 'planning-challenge', 'planning-adjudication']) {
        const context = observations.get(stage);
        assert.equal(context.criteriaRefresh.sourceId, decision.sourceId);
        assert.equal(context.priorPlanningFailure, undefined, 'Explicit resume starts a new generation');
    }
});
