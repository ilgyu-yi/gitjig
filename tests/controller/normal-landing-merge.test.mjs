import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {openController} from '../../dist/controller/index.js';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';
import {configureOwnedNormalHostedIntegrationFixture,configureOwnedContributionFixture,configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {subject} from './hosted-core-fixture.mjs';
import {scripted,settledRoot} from './effect-fixture.mjs';
import {mergeFixture} from '../platform/merge-fixture.mjs';
const execute=promisify(execFile);

// Synthetic decisions, actual SDK/procedures/runtime/checks/HTTPS Git and merge.
// A fixture maintainer merges outside the application under a stable base policy.
test('same original SDK request executes procedures, publishes reviewed head, then prepares an exact handoff with writable colleague branches',{timeout:110000},async t=>{
 for(const name of ['GITJIG_DOCKER_CONFIG_DIRECTORY','GITJIG_RUNTIME_FIXTURE_ROOT']){const directory=process.env[name];assert.ok(directory&&path.isAbsolute(directory),'Explicit private '+name+' required before allocation');assert.equal(await fs.realpath(directory),directory);const stat=await fs.stat(directory);assert.ok(stat.isDirectory()&&stat.uid===process.getuid()&&(stat.mode&0o777)===0o700);}
 const sets=[],f=await subject({normalNative:true,retainSuccess:true,ref:'refs/heads/feature/path',sets,native:{fixtureRoot:process.env.GITJIG_RUNTIME_FIXTURE_ROOT}});let c,releaseMerge;const release=new Promise(resolve=>releaseMerge=resolve),held=Promise.withResolvers();let ordinaryCalls=0;
 try{
  await f.native.command(['update-ref','refs/heads/feature/path',f.native.B]);f.configure();const {targetId:branchTarget}=await f.c.registerHostedIntegrationTarget({...f.registration,ref:'refs/heads/feature/path'});
  const native=await mergeFixture(t,{nativeRepository:{bare:f.native.receiver},checkFile:'consumer.cjs'}),mergeRules=structuredClone(native.options.sets);native.options.sets=mergeRules;
  configureOwnedContributionFixture(f.c,{origin:native.origin,token:'owned-native-merge-only'});configureOwnedMergeFixture(f.c,{origin:native.origin,token:'owned-native-merge-only'});
  const beforeWorks=f.c.store.one('SELECT COUNT(*) AS n FROM works').n,resource=await f.c.trackRepositoryResource({repository:{owner:'owner',repository:'repo',repositoryId:9,repositoryNodeId:'R9'},kind:'pull-request',number:12});
  const targetSource=f.c.createConversation().conversationId,credential=path.join(f.native.root,'merge-target-owner-credential.json');await fs.writeFile(credential,JSON.stringify({token:'owned-native-merge-only'}),{mode:0o600});
  // External owned credential-transport adaptation only; installed registration,
  // profile reading, snapshots and transaction remain the product implementation.
  f.c.configureMergeCredential=options=>configureOwnedMergeFixture(f.c,{...options,origin:native.origin});
  const targetChoices=['PR merge targets','Register existing PR merge target','Source branch target ·','P · owner/repo','Tracked pull request ·','owner/repo #12','Review registration','Back without registering','Review registration','Register this existing PR identity','Back','Close'],targetEvents=[];
  const targetUI=repositoryCommands({controller:f.c,isCurrent:id=>id===targetSource,choose:async(title,labels)=>{const next=targetChoices.shift(),chosen=labels.find(label=>label.startsWith(next));assert.ok(chosen,'Missing owner field '+next+' in '+title);targetEvents.push({title,choice:chosen});return chosen;},input:async title=>{assert.match(title,/Private repository credential JSON file/);targetEvents.push({title,privateProfile:'canonical owner-only file; token not recorded'});return credential;},show:async(title,text,primary)=>{targetEvents.push({title,text});await primary?.run();},notice:text=>targetEvents.push({notice:text})});
  try{assert.equal(await targetUI.commands[0].run('',targetSource),'completed');assert.equal(targetChoices.length,0);}finally{await targetUI.close();}
  const registeredTargets=f.c.listMergeTargets().targets;assert.equal(registeredTargets.length,1);assert.equal(registeredTargets[0].state,'RETAINED');const mergeTarget=registeredTargets[0].targetId,targetRegistration={entry:'/repo PR merge target fields',sourceConversation:targetSource,events:targetEvents,credentialTransport:'External test-only configureMergeCredential mapping to owned native fixture; no production factory/live service claim'};assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM works').n,beforeWorks);assert.equal(native.subject.expectedBase,native.subject.expectedHead);assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM effect_delegations').n,0);
  await f.c.close();c=await openController({installationHome:path.join(f.native.root,'home'),capacityLimit:2,runtimeProfile:{dockerBinary:'/opt/homebrew/bin/docker',dockerContext:process.env.GITJIG_DOCKER_CONTEXT,...(process.env.GITJIG_DOCKER_CONFIG_DIRECTORY?{dockerConfigDirectory:process.env.GITJIG_DOCKER_CONFIG_DIRECTORY}:{}),image:process.env.GITJIG_RUNTIME_IMAGE},effectsProfile:{gitBinary:'/opt/homebrew/bin/git'},interactionDelegation:{projectIds:['P'],maxAssignments:2},effectDelegations:[{projectId:'P',targetId:branchTarget,operationLimit:1}],mergeDelegations:[{projectId:'P',targetId:mergeTarget,operationLimit:1,notifications:'allow-merge-notifications'}]});
  configureOwnedNormalHostedIntegrationFixture(c,{origin:f.rest.origin,token:f.native.token,https:{origin:f.native.origin,caFile:f.native.ca,execPath:f.native.execPath}});configureOwnedMergeFixture(c,{origin:native.origin,token:'owned-native-merge-only'});
  const parent=c.createConversation(),baseModel=scripted((context,turn)=>{ordinaryCalls++;const receipt=name=>JSON.parse(context.messages.filter(m=>m.role==='toolResult'&&m.toolName===name).at(-1).content.filter(x=>x.type==='text').map(x=>x.text).join(''));
   if(turn===0)return{tool:{name:'conversation_assign',arguments:{projectId:'P',instructions:'Export3; preserve user local choice locally, publish only reviewed delta and merge the existing PR',operation:'change',resultDependency:true}}};
   if(turn===1)return{tool:{name:'conversation_wait',arguments:{resultHandles:[receipt('conversation_assign').assignmentId]}}};
   if(turn===2)return{tool:{name:'conversation_integrate',arguments:{reviewedAssignmentId:receipt('conversation_assign').assignmentId,targetId:branchTarget}}};
   if(turn===3)return{tool:{name:'conversation_wait',arguments:{resultHandles:[receipt('conversation_integrate').assignmentId]}}};
   if(turn===4){const branch=c.store.one("SELECT * FROM effect_operations WHERE target=? AND phase='CONFIRMED'",branchTarget);assert.ok(branch);return{tool:{name:'conversation_merge',arguments:{reviewedAssignmentId:receipt('conversation_assign').assignmentId,targetId:mergeTarget,branchOperationId:branch.id}}};}
   if(turn===5)return{tool:{name:'conversation_wait',arguments:{resultHandles:[receipt('conversation_merge').assignmentId]}}};
   if(turn===6)return{tool:{name:'effect_inspect',arguments:{operationId:receipt('conversation_merge').operationId}}};
   return{text:'Original reviewed head published and exact PR handoff inspected'};
  }),originalStream=baseModel.definition.streamSimple;
  const model={...baseModel,definition:{...baseModel.definition,streamSimple(m,context){const first=context.messages.find(message=>message.role==='user'),text=first.content.filter(value=>value.type==='text').map(value=>value.text).join('');if(!text.startsWith('Perform the assigned ')&&ordinaryCalls===4){const stream=createAssistantMessageEventStream();held.resolve();void(async()=>{await release;const inner=originalStream(m,context);for await(const event of inner)stream.push(event);stream.end(await inner.result());})();return stream;}return originalStream(m,context);}}};
  await c.queueConversationInput({conversationId:parent.conversationId,expectedGeneration:0,text:'ROOT perform reviewed export3, publish the exact head and merge its existing PR under the two original finite grants',mode:'idle'});const started=await c.runConversation({conversationId:parent.conversationId,model});assert.equal(started.status,'waiting');
  let barrierTimer;try{await Promise.race([held.promise,new Promise((_,reject)=>{barrierTimer=setTimeout(()=>reject(Error('Coordinator did not reach post-publication policy barrier')),70000);})]);}finally{clearTimeout(barrierTimer);}
  const branch=c.store.one("SELECT * FROM effect_operations WHERE target=? AND phase='CONFIRMED'",branchTarget);assert.ok(branch);const publication=JSON.parse(branch.data),head=(await f.native.command(['rev-parse','refs/heads/feature/path'])).toString().trim();assert.equal(publication.integrationCommit,head);assert.equal(publication.tree,(await f.native.command(['rev-parse',head+'^{tree}'])).toString().trim());assert.equal((await f.native.command(['rev-parse','refs/heads/main'])).toString().trim(),f.native.B);
  const tree=publication.tree, colleagueRef='refs/heads/colleague';
  const pushColleague=async commit=>execute('/opt/homebrew/bin/git',[
   '--git-dir='+f.native.receiver,'-c','http.sslCAInfo='+f.native.ca,
   '-c','http.extraHeader=Authorization: Basic '+Buffer.from('x-access-token:'+f.native.token).toString('base64'),
   'push',f.native.origin+'/owner/repo.git',commit+':'+colleagueRef],{timeout:10000,maxBuffer:1024*1024});
  await pushColleague(f.native.B);
  releaseMerge();const deadline=Date.now()+20000;while(!settledRoot(c,parent.conversationId,started.workId,4)){if(Date.now()>deadline)throw Error('Original merge coordinator did not settle: '+JSON.stringify(c.store.all('SELECT * FROM effect_operations')));await new Promise(resolve=>setTimeout(resolve,20));}
  const original=c.store.one('SELECT * FROM effect_operations WHERE target=?',mergeTarget);assert.equal(original.phase,'RESERVED');
  assert.equal(c.inspectMerge(original.id).ownerHandoff.headCommit,head);
  await pushColleague(head);
  assert.equal((await f.native.command(['rev-parse',colleagueRef])).toString().trim(),head);
  assert.equal((await f.native.command(['rev-parse','refs/heads/main'])).toString().trim(),f.native.B);
  const actual=await native.mergeAsMaintainer(), observed=await c.reconcileMerge(original.id);
  assert.equal(observed.phase,'CONFIRMED');assert.equal(observed.transportOutcome,null);assert.equal(observed.mergedCommit,actual);
  const merge=c.store.one('SELECT * FROM effect_operations WHERE id=?',original.id);
  assert.equal(native.puts(),0);
  assert.equal((await f.native.command(['show','-s','--format=%P',actual])).toString().trim(),f.native.B+' '+head);
  assert.equal((await f.native.command(['rev-parse',actual+'^{tree}'])).toString().trim(),tree);
  assert.equal(c.store.one('SELECT COUNT(*) AS n FROM budgets WHERE reserved!=0').n,0);
  assert.equal(c.store.one("SELECT COUNT(*) AS n FROM capacity_leases WHERE state IN ('QUEUED','ACTIVE')").n,0);
  const history=(await c.getConversationHistory(parent.conversationId)).sessionManager.getEntries();for(const tool of ['conversation_assign','conversation_integrate','conversation_merge','effect_inspect'])assert.ok(history.some(entry=>entry.type==='message'&&entry.message.role==='toolResult'&&entry.message.toolName===tool));
  await fs.writeFile(process.env.GITJIG_MERGE_OUTCOME_FILE??path.join(f.native.root,'normal-merge-outcome.json'),JSON.stringify({parent:parent.conversationId,workId:started.workId,branch,merge,head,tree,actual,ordinaryCalls,targetRegistration,colleagueRef,roles:c.store.all('SELECT * FROM role_launches'),runs:c.store.all('SELECT * FROM runs'),checks:c.store.all('SELECT * FROM check_runs'),reservations:c.store.all('SELECT * FROM budgets'),nativeHistory:history},null,2));t.diagnostic('Actual procedure/publication/merge world: '+f.native.root);native.pass();f.pass();
 }finally{releaseMerge();await c?.close();await f.close();}
});
