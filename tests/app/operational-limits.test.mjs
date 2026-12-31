import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {resolveOperationalLimits} from '../../dist/app/operational-limits.js';
import {validateCaptureProfile,capture,validateManifest} from '../../dist/controller/capture.js';
import {resolveRuntimeProfile} from '../../dist/execution/runtime-profile.js';
import {initialDevelopmentState,reserveDevelopmentEpisode} from '../../dist/controller/development-allowance.js';

const execute=promisify(execFile);
test('technical defaults support sustained multi-check work without multiplying explicit limits', () => {
    const defaults = resolveOperationalLimits({});
    assert.equal(defaults.workExecution.value, 8192);
    assert.equal(defaults.driveSteps.value, 4096);
    assert.equal(defaults.providerRequests.value, 1000);
    const selected = resolveOperationalLimits({
        GITJIG_GOAL_TURNS:'2000', GITJIG_BASE_REPAIRS:'2000',
        GITJIG_WORK_EXECUTION_LIMIT:'8', GITJIG_MAX_DRIVE_STEPS:'1',
    });
    assert.equal(selected.workExecution.value, 8);
    assert.equal(selected.driveSteps.value, 1);
    assert.equal(selected.providerRequests.value, 1000);
    assert.equal(resolveOperationalLimits({GITJIG_GOAL_TURNS:'2000'}).workExecution.value, 8192);
});
test('Goal evidence choices reach cold settings and invalid selections spend no original turn',async t=>{
 const root=await temporaryDirectory('goal-evidence-resource');t.after(()=>fs.rm(root,{recursive:true,force:true}));const controller=new URL('../../dist/controller/index.js',import.meta.url).href,entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js');
 for(const raw of ['1048576','8388608','0','8388609','invalid']){
  const environment={...process.env,GITJIG_GOAL_EVIDENCE_MAX_BYTES:raw};delete environment.NODE_TEST_CONTEXT;const home=path.join(root,raw),settings=JSON.parse((await execute(process.execPath,[entry,'settings','inspect','--home',home],{env:environment,timeout:10000,maxBuffer:1024*1024})).stdout),selected=settings.operationalDefaults.goalEvidenceBytes;
  assert.equal(selected.source,'GITJIG_GOAL_EVIDENCE_MAX_BYTES');assert.equal(selected.default,1048576);assert.equal(selected.maximum,8388608);
  if(raw==='1048576'||raw==='8388608'){assert.equal(selected.value,Number(raw));assert.equal(selected.diagnostic,null);continue;}
  assert.equal(selected.value,null);assert.match(selected.diagnostic,/GITJIG_GOAL_EVIDENCE_MAX_BYTES/);
  const script=`import assert from 'node:assert/strict';import {openController} from ${JSON.stringify(controller)};const c=await openController({installationHome:${JSON.stringify(home)}});try{const cid=c.createConversation().conversationId,g=c.createGoal({conversationId:cid,endpoint:'response',objective:'Keep the original request',criteria:['Actual review'],turnLimit:4});const snapshot=()=>JSON.stringify(c.store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map(({name})=>[name,c.store.all('SELECT * FROM "'+name+'" ORDER BY rowid')]));const before=snapshot();assert.throws(()=>c.startGoal({goalId:g.goalId,expectedRevision:g.revision}),/GITJIG_GOAL_EVIDENCE_MAX_BYTES/);assert.equal(snapshot(),before);assert.equal(c.inspectGoal(g.goalId).startedAttempts,0);console.log('invalid Goal resource preserved original tables and turns');}finally{await c.close();}`;
  const result=await execute(process.execPath,['--input-type=module','-e',script],{env:environment,timeout:10000,maxBuffer:1024*1024});assert.match(result.stdout,/preserved original tables and turns/);
 }
});
test('input queue ceiling counts real waiting requests, honors owner choices, and refuses atomically',async t=>{
 const root=await temporaryDirectory('input-queue-capacity');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const controller=new URL('../../dist/controller/index.js',import.meta.url).href,entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js');
 for(const limit of ['2','25','invalid']){
  const home=path.join(root,limit),script=`import assert from 'node:assert/strict';import {openController} from ${JSON.stringify(controller)};const c=await openController({installationHome:${JSON.stringify(home)}});try{const cid=c.createConversation().conversationId;const count=${limit==='invalid'?0:Number(limit)};for(let i=0;i<count;i++)await c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:'Unresolved original '+i,mode:'idle'});const draft=c.setDraft({conversationId:cid,expectedRevision:0,text:'Keep this draft'});const snapshot=()=>JSON.stringify(['conversation_inputs','conversation_directions','sources','conversation_views','runs','budgets'].map(table=>c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));const before=snapshot();await assert.rejects(c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:'Refused extra',mode:'idle',draftRevision:draft.revision}),/${limit==='invalid'?'GITJIG_INPUT_QUEUE_LIMIT':'unresolved queued requests'}/);assert.equal(snapshot(),before);console.log(JSON.stringify({cid,observation:c.inspectConversationInputCapacity(cid)}));}finally{await c.close();}`;
  const env={...process.env,GITJIG_INPUT_QUEUE_LIMIT:limit},observed=JSON.parse((await execute(process.execPath,['--input-type=module','-e',script],{env,timeout:10000,maxBuffer:1024**2})).stdout);
  assert.equal(observed.observation.queued,limit==='invalid'?0:Number(limit));assert.equal(observed.observation.historicalApplied,0);
  const cli=JSON.parse((await execute(process.execPath,[entry,'conversation','inspect','--conversation',observed.cid,'--home',home],{env,timeout:10000,maxBuffer:1024**2})).stdout);assert.deepEqual(cli.inputCapacity,observed.observation);
  const settings=JSON.parse((await execute(process.execPath,[entry,'settings','inspect','--home',home],{env,timeout:10000,maxBuffer:1024**2})).stdout);assert.equal(settings.operationalDefaults.inputQueue.source,'GITJIG_INPUT_QUEUE_LIMIT');
 }
});
test('owner defaults are generous, inspectable, captured once, and accept higher or smaller finite selections',async()=>{
 const settings=resolveOperationalLimits({GITJIG_GOAL_TURNS:'5000',GITJIG_BASE_REPAIRS:'1001',GITJIG_MAX_PROVIDER_REQUESTS:'5000'});
 assert.equal(settings.goalTurns.value,5000);assert.equal(settings.goalTurns.source,'GITJIG_GOAL_TURNS');
 assert.equal(settings.baseRepairs.value,1001);assert.equal(settings.providerRequests.value,5000);
 assert.equal(settings.technicalReentries.default,128);assert.equal(settings.captureBytes.default,8*1024**3);
 assert.equal(resolveOperationalLimits({GITJIG_GOAL_TURNS:'1'}).goalTurns.value,1);
 for(const value of ['','0','1.5','-1','Infinity','9007199254740992'])assert.throws(()=>resolveOperationalLimits({GITJIG_GOAL_TURNS:value}),/GITJIG_GOAL_TURNS/);
 assert.throws(()=>resolveOperationalLimits({GITJIG_CAPTURE_TIMEOUT_MS:'2147483648'}),/GITJIG_CAPTURE_TIMEOUT_MS/);
 const script=`import {defaultGoalTurns} from './dist/controller/goal-allowance.js';import {configuredProviderRequestLimit} from './dist/workflow/execution-bounds.js';process.env.GITJIG_GOAL_TURNS='1';process.env.GITJIG_MAX_PROVIDER_REQUESTS='1';console.log(JSON.stringify([defaultGoalTurns,configuredProviderRequestLimit(),configuredProviderRequestLimit(6000)]));`;
 assert.deepEqual(JSON.parse((await execute(process.execPath,['--input-type=module','-e',script],{env:{...process.env,GITJIG_GOAL_TURNS:'5000',GITJIG_MAX_PROVIDER_REQUESTS:'5000'}})).stdout),[5000,5000,6000]);
});
test('actual CLI shows optional Native cache choices and invalid caching does not refuse ordinary admission',async t=>{
 const root=await temporaryDirectory('native-cache-owner-settings');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),controller=new URL('../../dist/controller/index.js',import.meta.url).href,fixture=new URL('../controller/effect-fixture.mjs',import.meta.url).href;
 for(const value of ['0','50000000','invalid']){
  const env={...process.env,GITJIG_NATIVE_CACHE_BYTES:value},home=path.join(root,value),settings=JSON.parse((await execute(process.execPath,[entry,'settings','inspect','--home',home],{env,timeout:10000,maxBuffer:1024*1024})).stdout),cache=settings.operationalDefaults.nativeCacheBytes;
  assert.equal(cache.source,'GITJIG_NATIVE_CACHE_BYTES');assert.equal(cache.minimum,0);assert.equal(cache.default,256*1024*1024);assert.equal(settings.operationalDefaults.nativeCacheEntries.default,32);
  if(value==='invalid'){assert.equal(cache.value,null);assert.match(cache.diagnostic,/caching is disabled and historical reads remain available/);}else{assert.equal(cache.value,Number(value));assert.equal(cache.diagnostic,null);}
 }
 for(const field of ['GITJIG_NATIVE_CACHE_BYTES','GITJIG_NATIVE_CACHE_ENTRIES']){
  const home=path.join(root,field),script=`import assert from 'node:assert/strict';import {openController} from ${JSON.stringify(controller)};import {scripted} from ${JSON.stringify(fixture)};const c=await openController({installationHome:${JSON.stringify(home)}});try{const cid=c.createConversation().conversationId;await c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:'Optional decode acceleration must not block this original request',mode:'idle'});let calls=0;const outcome=await c.runConversation({conversationId:cid,model:scripted(()=>{calls++;return {text:'Original request delivered with invalid optional cache setting'};})});assert.equal(outcome.status,'delivered');await c.ordinaryCore.drain();assert.ok(calls>0);assert.equal(c.inspectConversationInputs(cid).length,0);assert.equal(c.inspectWork(outcome.workId).allowance.consumed,1);console.log('ordinary original admission preserved');}finally{await c.close();}`;
  assert.match((await execute(process.execPath,['--input-type=module','-e',script],{env:{...process.env,[field]:'invalid',TMPDIR:path.join(home,'artifacts')},timeout:10000,maxBuffer:1024*1024})).stdout,/ordinary original admission preserved/);
 }
});

test('invalid execution defaults refuse before charging a run and preserve the queued original input',async t=>{
 const root=await temporaryDirectory('invalid-operational-admission');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const controller=new URL('../../dist/controller/index.js',import.meta.url).href,fixture=new URL('../controller/effect-fixture.mjs',import.meta.url).href;
 for(const field of ['GITJIG_MAX_PROVIDER_REQUESTS','GITJIG_MAX_READ_BYTES']){
  const home=path.join(root,field),script=`import assert from 'node:assert/strict';import {openController} from ${JSON.stringify(controller)};import {scripted} from ${JSON.stringify(fixture)};const c=await openController({installationHome:${JSON.stringify(home)}});try{const cid=c.createConversation().conversationId;await c.queueConversationInput({conversationId:cid,expectedGeneration:c.inspectConversation(cid).generation,text:'Keep the original input',mode:'idle'});const snapshot=()=>JSON.stringify(['works','runs','budgets','conversation_inputs'].map(name=>c.store.all('SELECT * FROM '+name+' ORDER BY rowid')));const before=snapshot();let calls=0;const model=scripted(()=>{calls++;return {text:'unexpected'};});await assert.rejects(c.runConversation({conversationId:cid,model}),/${field}/);assert.equal(calls,0);assert.equal(snapshot(),before);console.log('no charged run; original queued input preserved');}finally{await c.close();}`;
  assert.match((await execute(process.execPath,['--input-type=module','-e',script],{env:{...process.env,[field]:'invalid'},timeout:10000})).stdout,/no charged run/);
 }
});

test('actual goal UI treats blank custom input as the configured default while allowing an explicit override',async t=>{
 const root=await temporaryDirectory('invalid-goal-default-ui');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const controller=new URL('../../dist/controller/index.js',import.meta.url).href,ui=new URL('../../dist/ui/goal-commands.js',import.meta.url).href,i18n=new URL('../../dist/ui/i18n.js',import.meta.url).href;
 const script=`import assert from 'node:assert/strict';import {openController} from ${JSON.stringify(controller)};import {goalCommands} from ${JSON.stringify(ui)};import {uiText} from ${JSON.stringify(i18n)};const c=await openController({installationHome:${JSON.stringify(path.join(root,'home'))}});try{const cid=c.createConversation().conversationId;async function create(number){const values=['Owner objective','Explicit completion',number];return goalCommands({controller:c,isCurrent:()=>true,notice(){},input:async()=>values.shift(),choose:async title=>title===uiText('en','goal.endpoint.choose')?uiText('en','goal.endpoint.response'):'Set a custom turn allowance',resolve:async()=>assert.fail('No model')})[0].run('create',cid);}await assert.rejects(create(''),/GITJIG_GOAL_TURNS/);assert.equal(c.conversationGoal(cid),null);await create('12');assert.equal(c.conversationGoal(cid).turnLimit,12);assert.equal(c.store.one('SELECT COUNT(*) n FROM runs').n,0);console.log('blank refused; explicit override retained; no execution');}finally{await c.close();}`;
 assert.match((await execute(process.execPath,['--input-type=module','-e',script],{env:{...process.env,GITJIG_GOAL_TURNS:'invalid'},timeout:10000})).stdout,/blank refused/);
});

test('larger owner capture profiles reach the actual worker and remain independently verifiable',async t=>{
 const root=await temporaryDirectory('generous-capture');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source'),target=path.join(root,'target');await fs.mkdir(source);await fs.mkdir(target);await fs.writeFile(path.join(source,'source.txt'),'complete original source\n');
 const profile=validateCaptureProfile({maxEntries:1000001,maxBytes:9*1024**3,timeoutMs:700000});
 const manifest=await capture(source,target,profile).result;assert.equal(validateManifest(manifest).digest,manifest.digest);
 assert.equal(await fs.readFile(path.join(target,'source.txt'),'utf8'),'complete original source\n');
 const damaged=structuredClone(manifest);damaged.files[0].size++;assert.throws(()=>validateManifest(damaged));
 assert.throws(()=>validateCaptureProfile({timeoutMs:2147483648}),/capture timeout/);
});

test('existing runtime profiles accept resources above former clamps and preserve deliberate small settings',async()=>{
 const dockerBinary=await fs.realpath(process.execPath),identity={dockerBinary,dockerContext:'local-validation-only',image:'sha256:'+'a'.repeat(64)};
 const defaults=await resolveRuntimeProfile(identity);
 assert.equal(defaults.limits.defaultTimeoutMs,2_147_483_647);
 assert.equal(Object.hasOwn(defaults.profile,'defaultTimeoutMs'),false);
 const {limits}=await resolveRuntimeProfile({...identity,memoryMiB:131072,cpus:128,pidsLimit:8192,scratchMiB:8192,maxOutputBytes:64*1024**2,defaultTimeoutMs:7200000});
 assert.equal(limits.memoryMiB,131072);assert.equal(limits.cpus,128);assert.equal(limits.scratchMiB,8192);assert.equal(limits.defaultTimeoutMs,7200000);
 const lower=await resolveRuntimeProfile({...identity,memoryMiB:512,cpus:1,scratchMiB:64,defaultTimeoutMs:1000});assert.equal(lower.limits.defaultTimeoutMs,1000);assert.equal(lower.profile.memoryMiB,512);
 await assert.rejects(resolveRuntimeProfile({...identity,defaultTimeoutMs:2147483648}),/timeout/);
});

test('Linux staging defaults follow the non-root owner and always select an unprivileged group', async t => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    t.after(() => Object.defineProperty(process, 'platform', platform));
    const uid = t.mock.method(process, 'getuid', () => 2001);
    const gid = t.mock.method(process, 'getgid', () => 2002);
    const profile = { dockerBinary: await fs.realpath('/usr/bin/true'), dockerContext: 'local-profile', image: 'sha256:'+'a'.repeat(64) };
    async function ids(overrides = {}) {
        const { limits } = await resolveRuntimeProfile({ ...profile, ...overrides });
        return [limits.uid, limits.gid];
    }
    assert.deepEqual(await ids(), [2001, 2002]);
    assert.deepEqual(await ids({ gid: 3000 }), [2001, 3000]);
    gid.mock.mockImplementation(() => 0);
    assert.deepEqual(await ids(), [2001, 1000]);
    uid.mock.mockImplementation(() => 0);
    assert.deepEqual(await ids(), [1000, 1000]);
});

test('large development policies do not encounter the former ordinal or accumulated metadata ceilings',()=>{
 let state=initialDevelopmentState('owner',{version:1,baseRepairs:1001,conditionalRepairs:1,technicalReentries:1001,activeTimeMs:null,providerRequests:null,cost:'unavailable'});
 for(let i=0;i<400;i++){
  if(state.current){state.current.producedCandidate='candidate-'+i;state.current.needsRepair=true;}
  state=reserveDevelopmentEpisode(state,{runId:'run-'+i,episodeId:'episode-'+i,candidate:null,technicalCheckpoint:i.toString(16).padStart(64,'0')});
 }
 assert.ok(Buffer.byteLength(JSON.stringify(state))>32768);assert.equal(state.repairsConsumed,399);assert.equal(state.current.ordinal,400);assert.equal(state.reentries.length,400);
 assert.throws(()=>reserveDevelopmentEpisode(state,{runId:'duplicate',episodeId:'ignored',candidate:null,technicalCheckpoint:'0'.repeat(64)}),/one qualified/);
});

test('actual cold CLI reports configured defaults and preserves original selected grants',async t=>{
 const root=await temporaryDirectory('owner-limits-cli'),home=path.join(root,'home'),project=path.join(root,'project');t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.mkdir(project);await fs.writeFile(path.join(project,'file.txt'),'original\n');
 const entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js');
 const run=async(environment,...args)=>JSON.parse((await execute(process.execPath,[entry,...args,'--home',home],{timeout:10000,env:{...process.env,HOME:root,TMPDIR:root,...environment},maxBuffer:1024**2})).stdout);
 const defaults=await run({GITJIG_GOAL_TURNS:undefined,GITJIG_BASE_REPAIRS:undefined,GITJIG_TECHNICAL_REENTRIES:undefined,GITJIG_ARTIFACT_TIMEOUT_MS:undefined,GITJIG_CAPTURE_TIMEOUT_MS:undefined,GITJIG_ROLE_PROMPT_MAX_BYTES:undefined,GITJIG_HOSTED_OPERATION_MS:undefined},'settings','inspect');
 assert.equal(defaults.operationalDefaults.goalTurns.value,256);
 assert.equal(defaults.operationalDefaults.baseRepairs.value,128);
 assert.equal(defaults.operationalDefaults.technicalReentries.value,128);
 assert.equal(defaults.operationalDefaults.artifactTimeoutMs.value,600000);
 for(const key of ['captureTimeoutMs','hostedOperationMs'])
  assert.deepEqual(defaults.operationalDefaults[key],{value:3_600_000,source:'default',default:3_600_000,minimum:1,maximum:2_147_483_647,diagnostic:null});
 const shorter=await run({GITJIG_HOSTED_OPERATION_MS:'120000'},'settings','inspect');
 assert.equal(shorter.operationalDefaults.hostedOperationMs.value,120000);
 assert.equal(shorter.operationalDefaults.hostedOperationMs.source,'GITJIG_HOSTED_OPERATION_MS');
 assert.deepEqual(defaults.operationalDefaults.rolePromptBytes,{value:4194304,source:'default',default:4194304,minimum:1,maximum:8388608,diagnostic:null});
 for(const bytes of ['2097152','8388608']){
  const selected=(await run({GITJIG_ROLE_PROMPT_MAX_BYTES:bytes},'settings','inspect')).operationalDefaults.rolePromptBytes;
  assert.equal(selected.value,Number(bytes));assert.equal(selected.source,'GITJIG_ROLE_PROMPT_MAX_BYTES');assert.equal(selected.diagnostic,null);
 }
 const high={GITJIG_GOAL_TURNS:'5000',GITJIG_BASE_REPAIRS:'1001',GITJIG_WORK_EXECUTION_LIMIT:'5000'};
 const settings=await run(high,'settings','inspect');assert.equal(settings.operationalDefaults.goalTurns.value,5000);assert.equal(settings.operationalDefaults.goalTurns.source,'GITJIG_GOAL_TURNS');
 await run(high,'project','register','--id','P','--root',project);
 const work=await run(high,'change','prepare','--project','P','--message','Preserve this original and its allowances','--execution-limit','5001','--resolution-limit','6001');assert.equal(work.execution.limit,5001);assert.equal(work.resolution.limit,6001);assert.equal(work.developmentAllowance.repairs.baseLimit,1001);
 const cold=await run({GITJIG_BASE_REPAIRS:'1',GITJIG_WORK_EXECUTION_LIMIT:'1'},'change','inspect','--work',work.workId);assert.equal(cold.execution.limit,5001);assert.equal(cold.developmentAllowance.repairs.baseLimit,1001);assert.equal(cold.execution.consumed,work.execution.consumed);
 const extended=await run(high,'change','extend-resolution','--work',work.workId,'--units','1001','--reason','Owner chooses generous original-work headroom','--details');assert.equal(extended.resolution.limit,7002);assert.equal(extended.resolution.consumed,work.resolution.consumed);
 const extendedWork=await run(high,'work','extend','--work',work.workId,'--units','1001','--reason','Owner extends the same execution grant');assert.equal(extendedWork.allowance.limit,6002);assert.equal(extendedWork.allowance.consumed,work.execution.consumed);
 const conversation=await run(high,'conversation','create');const goal=await run(high,'goal','create','--endpoint','response','--conversation',conversation.conversationId,'--objective','Owner selected headroom','--criteria','["Explicit completion"]');assert.equal(goal.turnLimit,5000);
 const retained=await run({GITJIG_GOAL_TURNS:'1'},'goal','inspect','--goal',goal.goalId);assert.equal(retained.turnLimit,5000);assert.equal(retained.startedAttempts,0);
 const invalid={GITJIG_GOAL_TURNS:'invalid',GITJIG_BASE_REPAIRS:'invalid',GITJIG_MAX_PROVIDER_REQUESTS:'invalid',GITJIG_ROLE_PROMPT_MAX_BYTES:'8388609'};
 const diagnostic=await run(invalid,'settings','inspect');assert.equal(diagnostic.operationalDefaults.goalTurns.value,null);assert.match(diagnostic.operationalDefaults.goalTurns.diagnostic,/GITJIG_GOAL_TURNS/);
 assert.equal(diagnostic.operationalDefaults.rolePromptBytes.value,null);assert.match(diagnostic.operationalDefaults.rolePromptBytes.diagnostic,/GITJIG_ROLE_PROMPT_MAX_BYTES/);
 assert.equal((await run(invalid,'change','inspect','--work',work.workId)).workId,work.workId);
 assert.equal((await run(invalid,'goal','inspect','--goal',goal.goalId)).turnLimit,5000);
 const next=await run(invalid,'conversation','create');
 await assert.rejects(run(invalid,'goal','create','--endpoint','response','--conversation',next.conversationId,'--objective','Refuse invalid default','--criteria','["No silent fallback"]'),/GITJIG_GOAL_TURNS/);
 await assert.rejects(run(invalid,'change','prepare','--project','P','--message','Invalid explicit default must not be ignored'),/GITJIG_BASE_REPAIRS/);
});

test('hosted observation budgets preserve the owner-selected finite duration', () => {
 const setting = 'GITJIG_HOSTED_OPERATION_MS';
 assert.equal(resolveOperationalLimits({}).hostedOperationMs.value,3_600_000);
 assert.equal(resolveOperationalLimits({[setting]:'1'}).hostedOperationMs.value,1);
 assert.equal(resolveOperationalLimits({[setting]:'600000'}).hostedOperationMs.value,600_000);
 assert.equal(resolveOperationalLimits({[setting]:'2147483647'}).hostedOperationMs.value,2_147_483_647);
 for (const value of ['0','2147483648','1.5'])
    assert.throws(() => resolveOperationalLimits({[setting]:value}), /GITJIG_HOSTED_OPERATION_MS/);
});
