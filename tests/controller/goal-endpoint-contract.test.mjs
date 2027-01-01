/** Controlled semantic mistakes must not bypass host-owned endpoint facts. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {Store} from '../../dist/controller/store.js';
import {Goals} from '../../dist/controller/goals.js';
import {validateManifest} from '../../dist/controller/capture.js';
import {delta,effective,freeze,hash} from '../../dist/controller/change-files.js';
import {scripted} from './effect-fixture.mjs';
import {getCurrentTools} from '@earendil-works/pi-ai/compat';
import {goalCommands} from '../../dist/ui/goal-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

const definition={objective:'Implement a meaningful software improvement through governed planning, implementation, verification and independent review',criteria:['A changed implementation candidate exists','Actual candidate checks pass','The owner can inspect the reviewed change']};

test('owner endpoint selection blocks the actual prose-only development completion counterexample',async t=>{
 const root=await temporaryDirectory('goal-endpoint-contract'),home=path.join(root,'home'),c=await openController({installationHome:home}),previous=process.env.TMPDIR;
 process.env.TMPDIR=path.join(home,'artifacts');let passed=false;
 t.after(async()=>{await c.close();if(previous===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previous;if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained goal endpoint counterexample '+root);});
 const cid=c.createConversation().conversationId;
 assert.throws(()=>c.createGoal({conversationId:cid,...definition}),/explicit goal endpoint/);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM goals').n,0);
 for(const endpoint of ['response','review-ready-change','landed-change']){
  const conversationId=c.createConversation().conversationId,g=c.createGoal({conversationId,...definition,endpoint,turnLimit:4});
  let proposed=false,settledReport=false,reviewed=false,refusal=false;
  const model=scripted(context=>{
   if(getCurrentTools(context.messages).some(tool=>tool.name==='goal_review')){
    if(reviewed)return{text:'Controlled reviewer confirms the selected response endpoint'};reviewed=true;
    return{tool:{name:'goal_review',arguments:{verdict:'pass',reason:'Controlled semantic pass cannot supply missing endpoint artifacts',findings:[],resolvedFindingIds:[]}}};
   }
   const errors=context.messages.filter(message=>message.role==='toolResult'&&message.toolName==='goal_progress'&&message.isError);
   if(errors.length){
    refusal=true;assert.ok(JSON.stringify(errors).includes('requires an attributed current governed change'));
    if(settledReport)return{text:'Original development goal remains incomplete; the missing artifact is retained'};settledReport=true;
    return{tool:{name:'goal_progress',arguments:{disposition:'need-owner',plan:'Retain original goal and missing implementation obligation',nextAction:'Start the original governed development journey when its prerequisites are available',reason:'Controlled audit cannot fabricate an implementation candidate',resultIds:[]}}};
   }
   if(proposed)return{text:'Controlled author claims the requested endpoint is complete'};proposed=true;
   return{tool:{name:'goal_progress',arguments:{disposition:'propose-completion',plan:'Implement and verify the requested improvement',nextAction:'Complete this goal',reason:'Controlled incorrect completion proposal with no artifacts',resultIds:[]}}};
  });model.provider='endpoint-'+endpoint;model.definition.api='endpoint-api-'+endpoint;
  c.startGoal({goalId:g.goalId,expectedRevision:g.revision,model});const done=await c.waitGoal(g.goalId);await c.goalCore.drain(g.goalId);
  assert.equal(done.endpoint,endpoint);
  if(endpoint==='response'){assert.equal(done.state,'COMPLETED',done.reason);assert.equal(reviewed,true);}
  else{
   assert.equal(done.state,'WAITING_INPUT',done.reason);assert.equal(refusal,true);assert.equal(reviewed,false);
   assert.equal(done.startedAttempts,1,'Missing artifacts are corrected/refused inside the original author query, before a paid reviewer');
   const attempt=done.attempts[0],run=c.store.one('SELECT data FROM runs WHERE id=?',attempt.runId);
   const history=await fs.readFile(JSON.parse(run.data).historyRef,'utf8');assert.ok(history.includes('Controlled incorrect completion proposal with no artifacts'),'Original refused proposal remains received material');
  }
 }
 assert.equal(c.store.one('SELECT COUNT(*) n FROM change_state').n,0);assert.equal(c.store.one('SELECT COUNT(*) n FROM check_runs').n,0);
 passed=true;
});

test('legacy undeclared endpoint holds before admission and owner selection preserves usage, findings and original input',async t=>{
 const root=await temporaryDirectory('goal-endpoint-legacy'),c=await openController({installationHome:path.join(root,'home')});
 t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});
 const cid=c.createConversation().conversationId,g=c.createGoal({conversationId:cid,endpoint:'response',...definition}),pending={id:'old-finding',attemptId:'original-attempt',criterion:0,description:'Original unresolved software defect',state:'pending'};
 c.store.run("UPDATE goals SET data=json_remove(json_set(data,'$.startedAttempts',1,'$.findings',json(?)),'$.endpoint') WHERE id=?",JSON.stringify([pending]),g.goalId);
 const before=c.inspectGoal(g.goalId),inputs=c.store.all('SELECT * FROM conversation_inputs'),sources=c.store.all('SELECT * FROM sources');
 assert.equal(before.endpoint,null);
 assert.throws(()=>c.startGoal({goalId:g.goalId,expectedRevision:before.revision,model:scripted(()=>assert.fail('Owner endpoint hold cannot dispatch'))}),/endpoint is undeclared/);
 assert.equal(c.store.one('SELECT COUNT(*) n FROM goal_attempts').n,0);
 let modelResolutions=0,selections=0;
 const command=goalCommands({controller:c,isCurrent:()=>true,locale:()=> 'ko',notice(){},input:async()=>assert.fail('Endpoint-only owner selection does not replace the original request'),resolve:async()=>{modelResolutions++;assert.fail('Selection is not continuation')},choose:async(title,rows)=>{selections++;assert.equal(title,uiText('ko','goal.endpoint.choose'));return uiText('ko','goal.endpoint.reviewed');}})[0];
 assert.equal(await command.run('start',cid),'completed');assert.equal(selections,1);assert.equal(modelResolutions,0);
 const after=c.inspectGoal(g.goalId);assert.equal(after.endpoint,'review-ready-change');assert.equal(after.startedAttempts,before.startedAttempts);assert.deepEqual(after.findings,[pending]);assert.equal(after.objective,before.objective);assert.deepEqual(after.criteria,before.criteria);assert.deepEqual(c.store.all('SELECT * FROM conversation_inputs'),inputs);assert.deepEqual(c.store.all('SELECT * FROM sources'),sources);assert.equal(c.store.one('SELECT COUNT(*) n FROM goal_attempts').n,0);
});

/** Exact predicate fixtures; currentEvidence authenticity is separately exercised by real workflow lanes. */
async function endpointFacts(t){
 const root=await temporaryDirectory('goal-endpoint-capture'),source=path.join(root,'source');
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(source);
 await fs.writeFile(path.join(source,'B'),'stable');
 await fs.writeFile(path.join(source,'a'),'before');
 const base=await freeze(source,path.join(root,'base'),{});
 await fs.writeFile(path.join(source,'a'),'after');
 const candidate=await freeze(source,path.join(root,'candidate'),{});
 const s=new Store(':memory:'),goals=new Goals({store:s});t.after(()=>s.close());
 s.run('INSERT INTO sources VALUES(?,?,?,?)','source',null,'{}','Owner request');s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)','W',null,'source',null,'W','DELIVERED',1,1,null,'{}');
 for(const [id,kind,digest,data] of [
  ['B','base',base.digest,{manifest:base.manifest}],
  ['C','candidate',candidate.digest,{manifest:candidate.manifest,delta:delta(base.manifest,candidate.manifest)}],
  ['P','plan','plan-hash',{}],['V','verification','verification-hash',{}]
 ])s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',id,'W',kind,null,null,digest,JSON.stringify(data));
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','review-run','W',1,1,'SETTLED','none','consumed','{}');
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','review','W','review-run','reviewer',1,'COMPLETE','consumed','{}');s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)','review-output','review','{}','usable','{}');
 s.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)','check','W','review-run','C','V','required','pass','{}');
 const evidence={workId:'W',epoch:1,generation:1,versions:{base:'B',candidate:'C',plan:'P',verification:'V',requirements:null,contracts:'rules'},candidateDigest:candidate.digest,sourceChainDigest:'source',selectionDigest:'selection',checkIds:['check'],reviewLaunchIds:['review'],dispositionDigest:'dispositions',carryDigest:null,fingerprint:'standing'};
 return{s,goals,evidence,base,candidate};
}
test('reviewed-change endpoint requires a changed current candidate, actual candidate pass and separate usable review',async t=>{
 const {s,goals,evidence,base,candidate}=await endpointFacts(t),requireEndpoint=()=>goals.assertEndpointEvidence('review-ready-change',[],[evidence]);
 assert.doesNotThrow(requireEndpoint);
 s.run("UPDATE change_versions SET hash=? WHERE id='B'",candidate.digest);assert.throws(requireEndpoint,/manifest identity differs/);
 s.run("UPDATE change_versions SET hash=? WHERE id='B'",base.digest);
 s.run("UPDATE check_runs SET candidate='B' WHERE id='check'");assert.throws(requireEndpoint,/requires an attributed current governed change/);
 s.run("UPDATE check_runs SET candidate='C',status='fail' WHERE id='check'");assert.throws(requireEndpoint,/requires an attributed current governed change/);
 s.run("UPDATE check_runs SET status='pass' WHERE id='check'");s.run("UPDATE role_outputs SET status='unusable' WHERE id='review-output'");assert.throws(requireEndpoint,/requires an attributed current governed change/);
 s.run("UPDATE role_outputs SET status='usable' WHERE id='review-output'");assert.doesNotThrow(requireEndpoint);
 assert.doesNotThrow(()=>goals.assertEndpointEvidence('response',[],[]));assert.throws(()=>goals.assertEndpointEvidence(null,[],[]),/undeclared/);
});

test('a different historical capture order alone cannot complete a development goal',async t=>{
 const {s,goals,evidence,candidate}=await endpointFacts(t);
 const {digest,passes,...payload}=candidate.manifest;
 payload.files=[...payload.files].reverse();
 const older=validateManifest({...payload,digest:hash(payload),passes});
 const baseHash=hash(effective(older)),changes=delta(older,candidate.manifest);
 assert.notEqual(baseHash,candidate.digest);
 assert.deepEqual(changes.files,[]);
 s.run("UPDATE change_versions SET hash=?,data=? WHERE id='B'",baseHash,JSON.stringify({manifest:older}));
 s.run("UPDATE change_versions SET data=? WHERE id='C'",JSON.stringify({manifest:candidate.manifest,delta:changes}));
 assert.throws(()=>goals.assertEndpointEvidence('review-ready-change',[],[evidence]),/requires an attributed current governed change/);
});

test('a damaged selected delta cannot become the review evidence for a real change',async t=>{
 const {s,goals,evidence}=await endpointFacts(t);
 s.run("UPDATE change_versions SET data=json_set(data,'$.delta.files',json('[]')) WHERE id='C'");
 assert.throws(()=>goals.assertEndpointEvidence('review-ready-change',[],[evidence]),/delta|candidate/i);
});

test('landed-change endpoint rejects prepared handoff and requires matching original merged-candidate receipt',async t=>{
 const {s,goals,evidence}=await endpointFacts(t),link={state:'COMPLETE',work:'W',data:JSON.stringify({operation:'effect-merge',effectOperationId:'merge'})};
 s.run('INSERT INTO effect_targets VALUES(?,?,?)','target',null,'{}');s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)','grant','W','target',1,'{}');
 const subject={target:{owner:'owner',repository:'repo'},pullNumber:1,baseRef:'main',headRef:'topic',expectedBase:'a'.repeat(40),expectedHead:'b'.repeat(40),expectedTree:'c'.repeat(40)},handoffMode='owner-github-pr/v1',fingerprint='d'.repeat(64);
 const data={kind:'github-merge',handoffMode,headCommit:subject.expectedHead,subject,nativeFingerprint:fingerprint,evidence};
 s.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)','merge','W','target','grant','RESERVED',JSON.stringify(data));
 const record=(id,kind,phase,value)=>{s.run('INSERT INTO effect_receipts VALUES(?,?,?,?)',id,'merge',kind,JSON.stringify(value));s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',value.runId,'W',1,1,'SETTLED','none','consumed',JSON.stringify({kind:'merge-http',operationId:'merge',phase,cleanup:'in-process-http-settled',handoffEvidence:{id,hash:hash(JSON.stringify(value))}}));};
 const prepared={handoffMode,subject,fingerprint,runId:'prepare-run'};record('prepared','merge-native-preparation','prepare',prepared);
 const requireEndpoint=()=>goals.assertEndpointEvidence('landed-change',[link],[evidence]);
 assert.throws(requireEndpoint,/confirmed merged-candidate correspondence/);
 const correspondence={kind:'merged-candidate-correspondence',sendCausality:'not-established-by-resource-observation',mergedCommit:'e'.repeat(40),tree:subject.expectedTree,parents:[subject.expectedBase,subject.expectedHead],runId:'observed-run'};
 s.run("UPDATE effect_operations SET phase='CONFIRMED',data=? WHERE id='merge'",JSON.stringify({...data,mergedCommit:correspondence.mergedCommit,correspondence}));
 assert.throws(requireEndpoint,/confirmed merged-candidate correspondence/);
 record('observed','merge-correspondence','reconcile',correspondence);assert.doesNotThrow(requireEndpoint);
 s.run("UPDATE effect_operations SET data=json_set(data,'$.evidence.candidateDigest','different') WHERE id='merge'");assert.throws(requireEndpoint,/confirmed merged-candidate correspondence/);
});

test('endpoint preflight preserves original-work diagnosis and rechecks identity after awaited evidence refusal',async t=>{
 const {s,evidence}=await endpointFacts(t),link={id:'original-assignment',target:'original-conversation',work:'W',state:'COMPLETE',data:JSON.stringify({operation:'change'})};
 let row={id:'goal',data:JSON.stringify({endpoint:'review-ready-change'}),revision:1},stale=false,changed=false,fail=true;
 const goals=new Goals({store:s,evidence:async()=>{if(changed)row={...row,revision:2};if(fail)throw Error('Required current findings remain pending');return evidence;},assertEvidence(){}});
 goals.row=()=>row;goals.links=()=>[link];goals.assertCurrent=()=>{if(stale)throw Error('Original identity changed');};
 await assert.rejects(goals.endpointPreflight({},'goal'),/Original development work W \(assignment original-assignment\).*conversation_status for original-conversation/);
 changed=true;await assert.rejects(goals.endpointPreflight({},'goal'),/evidence changed during proposal validation/);
 changed=false;row={...row,revision:1};stale=false;
 goals.h.evidence=async()=>{stale=true;throw Error('Provider detail must not replace stale identity refusal');};
 await assert.rejects(goals.endpointPreflight({},'goal'),/Original identity changed/);
});

test('reopening a reconstructed historical completion preserves its undeclared endpoint and stored result without reinterpretation',async t=>{
 const root=await temporaryDirectory('goal-endpoint-completed-history'),home=path.join(root,'home');let c=await openController({installationHome:home});
 t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});
 const cid=c.createConversation().conversationId,g=c.createGoal({conversationId:cid,endpoint:'response',objective:'Original recorded result',criteria:['Original frozen criterion']}),acceptedReview={attemptId:'historical-review',runId:'historical-run',proposalHash:'a'.repeat(64)};
 // Storage reconstruction only: this fixture claims no authenticated old producer or software delivery.
 c.store.run("UPDATE goals SET state='COMPLETED',data=json_remove(json_set(data,'$.startedAttempts',2,'$.acceptedReview',json(?)),'$.endpoint') WHERE id=?",JSON.stringify(acceptedReview),g.goalId);
 c.store.run("UPDATE goal_events SET data=json_remove(data,'$.endpoint') WHERE goal=?",g.goalId);
 const original=c.store.one('SELECT * FROM goals WHERE id=?',g.goalId),events=c.store.all('SELECT * FROM goal_events WHERE goal=?',g.goalId);
 await c.close();c=await openController({installationHome:home});
 const retained=c.inspectGoal(g.goalId);assert.equal(retained.state,'COMPLETED');assert.equal(retained.endpoint,null);assert.deepEqual(retained.acceptedReview,acceptedReview);assert.equal(retained.startedAttempts,2);
 assert.deepEqual(c.store.one('SELECT * FROM goals WHERE id=?',g.goalId),original);assert.deepEqual(c.store.all('SELECT * FROM goal_events WHERE goal=?',g.goalId),events);
});
