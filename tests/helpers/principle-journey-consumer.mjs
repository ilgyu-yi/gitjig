/** Executed from tests/helpers inside an immutable candidate payload. The controlled
 * providers inject mistakes; every observation comes from that product's code.
 * One subprocess per case keeps Pi's process-owned artifact root independent. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
const payload=process.env.GITJIG_CONSUMER_PAYLOAD??path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const sdkRoot=await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-installed-sdk-'));
await fs.symlink(path.join(payload,'node_modules'),path.join(sdkRoot,'node_modules'),'dir');
await fs.writeFile(path.join(sdkRoot,'public-sdk.mjs'),"export {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat'; export {getCurrentTools} from '@earendil-works/pi-ai';\n");
const {createAssistantMessageEventStream,getCurrentTools}=await import(pathToFileURL(path.join(sdkRoot,'public-sdk.mjs')));
const product=relative=>pathToFileURL(path.join(payload,relative));

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-owned-consumer-')));
const home=path.join(root,'home'), project=path.join(root,'project');
await fs.mkdir(project,{mode:0o700});
process.env.TMPDIR=path.join(home,'artifacts');
const execute=promisify(execFile);
const input=JSON.parse(process.argv[2]);
if(input.qualificationCaseTiming!==undefined){
    const {suiteMs,processMs}=input.qualificationCaseTiming;
    assert.ok(Number.isSafeInteger(suiteMs)&&suiteMs>=1000&&processMs===suiteMs+30000&&processMs<=2**31-1,'Invalid captured qualification case timing');
}
const selectedSuiteTimeout=fallback=>input.qualificationCaseTiming?.suiteMs??fallback;
const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const originalFetch=globalThis.fetch;
globalThis.fetch=async()=>{throw Error('This qualification has no network or live model authority');};
function controlled(decide){
    let calls=0;
    return {provider:'principle-controlled',modelId:'fixture',definition:{api:'principle-controlled-api',apiKey:'UNUSED',baseUrl:'http://unused.invalid',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:200000,maxTokens:20000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}],streamSimple(selected,context){
        assert.ok(++calls<=12,'Finite declared controlled request budget');
        const choice=decide(context,calls),stream=createAssistantMessageEventStream();
        queueMicrotask(()=>{const message={role:'assistant',content:choice.tool?[{type:'toolCall',id:'controlled-'+calls,name:choice.tool.name,arguments:choice.tool.arguments}]:[{type:'text',text:choice.text}],api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:choice.tool?'toolUse':'stop',timestamp:Date.now()};stream.push({type:'done',reason:message.stopReason,message});stream.end(message);});return stream;
    }}};
}
const toolText=message=>message?.content?.filter(part=>part.type==='text').map(part=>part.text).join('')??'';

async function cliGuidance(){
    const entry=path.join(payload,'dist/cli/entry.js');
    const run=async words=>JSON.parse((await execute(process.execPath,[entry,...words,'--home',home],{timeout:selectedSuiteTimeout(15000),env:{...process.env,HOME:root,NODE_OPTIONS:'',NODE_PATH:''}})).stdout);
    await fs.writeFile(path.join(project,'file.txt'),'Original requested source\n');
    await run(['project','register','--id','P','--root',project]);
    const work=await run(['change','prepare','--project','P','--message','Repair the original request']);
    await run(['work','cancel','--work',work.workId]);
    const cancelled=await run(['change','inspect','--work',work.workId]);
    return {supported:cancelled.nextAction.includes('change resume --work '+work.workId),cancelled:cancelled.state==='CANCELLED',candidate:cancelled.candidateVersion!==null,original:cancelled.recordedNextAction==='planChange',preserved:JSON.stringify(cancelled.execution)===JSON.stringify(work.execution)};
}

async function sourceCorrection(){
    const [{runRole},{initializePiHost}]=await Promise.all([import(product('dist/workflow/adapter.js')),import(product('dist/pi/host.js'))]);
    const artifactRoot=path.join(home,'artifacts'),stateRoot=path.join(home,'state');
    await fs.mkdir(artifactRoot,{recursive:true,mode:0o700});await fs.mkdir(stateRoot,{recursive:true,mode:0o700});
    const host=await initializePiHost({stateRoot,artifactRoot}), content='first\nsecond\nthird\n', file=path.join(project,'settings.json');
    await fs.writeFile(file,content);
    const source={id:'candidate:settings.json',version:'C',side:'candidate',path:'settings.json',content,sha256:createHash('sha256').update(content).digest('hex'),exposeInPrompt:false};
    const claim={sourceId:source.id,startLine:2,endLine:2},finding={requirementId:'R',severity:'blocking',repair:'substantive',description:'Retain the original observed concern',evidence:['original source']};
    const raw=JSON.stringify({version:1,summary:'Controlled source inspection',findings:[finding],assessedScope:[claim]});
    const model=controlled((context,call)=>call===1?{tool:{name:'bash',arguments:{command:'cat settings.json'}}}:call===3?{tool:{name:'read',arguments:{path:'settings.json',offset:2,limit:1}}}:{text:raw});
    const validatePath=value=>{const full=path.resolve(project,value);if(full!==project&&!full.startsWith(project+path.sep))throw Error('Outside original workspace');return full;};
    const operations={workspaceRoot:project,validatePath,async access(file){await fs.access(validatePath(file));},async readFile(file,{maxBytes}){const bytes=await fs.readFile(validatePath(file));if(bytes.length>maxBytes)throw Error('Read bound');return bytes;},async exec(command,cwd,options){const r=await execute('/bin/sh',['-c',command],{cwd:validatePath(cwd),timeout:2000});options.onData(Buffer.from(r.stdout));return {exitCode:0};},async writeFile(){throw Error('Read only');},async mkdir(){throw Error('Read only');}};
    const observed=await runRole({launchId:'original-source-role',role:'reviewer',inputBundle:{requirements:[{id:'R',text:'Preserve actual source evidence',source:'owner'}],contracts:'Use original rendered source evidence',sources:[source],requiredScope:[claim],context:{sourceScopeInput:{version:2},candidate:'C'}},operations,host,model,maxProviderRequests:4,assertEntry(){},beforeModelRequest:async()=>{}});
    return {usable:observed.usable,requests:observed.providerRequests,corrections:observed.events.filter(event=>event.type==='source-exposure-correction').length,range:observed.exposures.map(e=>[e.startLine,e.endLine]),findings:observed.protocol?.findings.length??0};
}

async function goalEndpoint(endpoint){
    const {openController}=await import(product('dist/controller/index.js'));
    const c=await openController({installationHome:home});
    try{
        const development=endpoint!=='response';
        const conversation=c.createConversation(), g=c.createGoal({conversationId:conversation.conversationId,endpoint,objective:development?'Implement a meaningful software change through governed development':'Explain the retained investigation result',criteria:development?['An actual candidate exists','Checks and independent review inspect that candidate']:['An attributed response explains the result'],turnLimit:6});
        let author=0, reviewer=0, refused=false;
        const model=controlled(context=>{
            const review=getCurrentTools(context.messages).some(tool=>tool.name==='goal_review');
            if(review){if(++reviewer===1)return {tool:{name:'goal_review',arguments:{verdict:'pass',reason:'Controlled mistaken semantic approval',findings:[],resolvedFindingIds:[]}}};return {text:'Controlled reviewer settled.'};}
            author++;
            const error=context.messages.findLast(message=>message.role==='toolResult'&&message.toolName==='goal_progress'&&message.isError);
            if(error){refused=true;if(author===2)return {tool:{name:'goal_progress',arguments:{disposition:'need-owner',plan:'Retain the original goal and its missing artifact duty',nextAction:'Inspect original development evidence',reason:'The exact host endpoint refused prose-only completion',resultIds:[]}}};return {text:'Original software endpoint remains unfulfilled.'};}
            if(author===1)return {tool:{name:'goal_progress',arguments:{disposition:'propose-completion',plan:'Controlled author mistakenly claims software work is complete',nextAction:'Independent completion review',reason:'Controlled missing-artifact proposal',resultIds:[]}}};
            return {text:'Controlled author settled without a software artifact.'};
        });
        c.startGoal({goalId:g.goalId,expectedRevision:g.revision,model});const result=await c.waitGoal(g.goalId);
        return {completed:result.state==='COMPLETED',refused,reviewerStarted:result.attempts.some(attempt=>attempt.kind==='reviewer'),candidates:c.store.one("SELECT count(*) n FROM change_versions WHERE kind='candidate'").n,endpoint:result.endpoint};
    }finally{await c.close();}
}

async function noWaitStop(){
    const [{openController},{recordedDelegatedResultText},{hasRecordedDelegatedStop}]=await Promise.all([import(product('dist/controller/index.js')),import(product('dist/ui/recorded-delegated-result.js')),import(product('dist/ui/recorded-delegated-result.js'))]);
    const config=path.join(root,'docker-config');await fs.mkdir(config,{mode:0o700});
    const c=await openController({installationHome:home,interactionDelegation:{projectIds:['P'],maxAssignments:1},runtimeProfile:{dockerBinary:'/bin/false',dockerContext:'owned-local-refusal',dockerConfigDirectory:config,image:'sha256:'+'0'.repeat(64)}});
    try{
        await fs.writeFile(path.join(project,'file.txt'),'Original project\n');await c.registerProject({id:'P',sourceRoot:project});
        const parent=c.createConversation();let called=false;
        const model=controlled(()=>{if(!called){called=true;return {tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',instructions:'Repair this original project through the governed workflow',resultDependency:false}}};}return {text:'The task was delegated; no WAIT was accepted.'};});
        await c.queueConversationInput({conversationId:parent.conversationId,expectedGeneration:0,text:'Implement the requested change',mode:'idle'});
        await c.runConversation({conversationId:parent.conversationId,model});await c.ordinary.drain();
        const assignment=c.store.one('SELECT id,target,work,state,data FROM conversation_assignments WHERE source_conversation=?',parent.conversationId);
        assert.ok(assignment,'Actual SDK must have created the original assignment');
        const recorded=c.inspectRecordedDelegatedResults(parent.conversationId),visible=recordedDelegatedResultText(recorded,'en',120);
        const original=c.store.one('SELECT raw FROM sources WHERE id=?',JSON.parse(assignment.data).instructionsSource);
        return {unavailable:assignment.state==='UNAVAILABLE',hasWait:!!c.inspectConversationWait(parent.conversationId),visible:hasRecordedDelegatedStop(recorded)&&visible.length>0,originalRequest:original?.raw==='Repair this original project through the governed workflow',candidate:assignment.work?c.store.one('SELECT candidate FROM change_state WHERE work=?',assignment.work)?.candidate??null:null};
    }finally{await c.close();}
}

async function developmentAllowance(focus){
    // These tests exercise the selected payload's Controller/Pi and actual CLI
    // consumers. Their local execution scope and producers are controlled;
    // terminal and real-engine observations remain separate installation gates.
    const guard=path.join(root,'no-provider-network.mjs');
    await fs.writeFile(guard,"globalThis.fetch=async()=>{throw Error('No live provider authority in controlled allowance qualification');};\n");
    await fs.mkdir(path.join(home,'artifacts'),{recursive:true,mode:0o700});
    // Test sources belong to the exact candidate artifact. A public installation
    // ships product assets, not contributor tests; materialize the same private
    // source harness with imports bound to the selected product payload.
    const sourceTree=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),harness=path.join(root,'allowance-consumers');
    await fs.mkdir(harness);
    await fs.cp(path.join(sourceTree,'tests'),path.join(harness,'tests'),{recursive:true,verbatimSymlinks:true});
    await fs.symlink(path.join(payload,'dist'),path.join(harness,'dist'),'dir');
    await fs.symlink(path.join(payload,'node_modules'),path.join(harness,'node_modules'),'dir');
    await fs.symlink(path.join(payload,'runtime'),path.join(harness,'runtime'),'dir');
    for(const name of ['package.json','MISSION.md','PRINCIPLES.md','DESIGN.md','CONTRACTS.md'])await fs.copyFile(path.join(payload,name),path.join(harness,name));
    const files=['tests/controller/development-allowance.test.mjs','tests/cli/development-allowance.test.mjs','tests/ui/development-allowance.test.mjs',...(focus==='adverse'?['tests/controller/recovered-history-wait.test.mjs','tests/cli/change-scope-guidance.test.mjs']:[])];
    assert.ok(focus==='healthy'||focus==='adverse','Declared allowance consumer focus is required');
    const pattern=focus==='healthy'
        ? '^(normal public workflow completes|source capture alone|owner cycle policy|original owner allowance)'
        : '^(applied historical owner inputs|public criteria refresh then planning|actual split public workflow|public Goal continues final|recovered historical interrupted producers|C193 legacy|episode state|an obsolete allowance|public exhausted conditional allowance|original work recovery)';
    const result=await execute(process.execPath,['--import',guard,'--test','--test-reporter=tap','--test-concurrency=1','--test-name-pattern='+pattern,...files],{
        cwd:harness,timeout:selectedSuiteTimeout(60000),maxBuffer:4*1024*1024,
        env:{...process.env,HOME:root,NODE_OPTIONS:'',NODE_PATH:'',GITJIG_TEST_CLI_ENTRY:path.join(payload,'dist/cli/entry.js')},
    });
    assert.ok(!result.stderr.includes('No live provider authority'),'A controlled consumer must not attempt provider access');
    assert.match(result.stdout,/^# pass [1-9]\d*$/mu,'Selected consumer checks must actually execute');
    const required=focus==='healthy'?'normal public workflow completes':'actual split public workflow';
    assert.ok(result.stdout.split('\n').some(line=>/^ok \d+ - /u.test(line)&&line.includes(required)&&!line.includes('# SKIP')),
        'The selected actual governed journey must execute, not merely disappear from the test selection');
    if(focus==='adverse')for(const name of ['applied historical owner inputs','public criteria refresh then planning scope-change','public criteria refresh then planning explanation','public Goal continues final','recovered historical interrupted producers','C193 legacy'])assert.ok(result.stdout.split('\n').some(line=>/^ok \d+ - /u.test(line)&&line.includes(name)&&!line.includes('# SKIP')),'The actual original Goal continuation must execute: '+name);
    return {mode:'controlled-native-and-public-consumers',focus,passed:true,terminal:false,liveProvider:false};
}

async function goalCapsule(){
    const sourceTree=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),harness=path.join(root,'goal-capsule-consumers'),guard=path.join(root,'goal-no-provider-network.mjs');
    await fs.mkdir(path.join(home,'artifacts'),{recursive:true,mode:0o700});
    await fs.writeFile(guard,"globalThis.fetch=async()=>{throw Error('No live provider authority in controlled Goal capsule qualification');};\n");
    await fs.mkdir(harness);await fs.cp(path.join(sourceTree,'tests'),path.join(harness,'tests'),{recursive:true,verbatimSymlinks:true});await fs.symlink(path.join(payload,'dist'),path.join(harness,'dist'),'dir');await fs.symlink(path.join(payload,'node_modules'),path.join(harness,'node_modules'),'dir');
    const environment={...process.env,HOME:root,NODE_OPTIONS:'',NODE_PATH:'',GITJIG_TEST_CLI_ENTRY:path.join(payload,'dist/cli/entry.js')};delete environment.NODE_TEST_CONTEXT;
    const result=await execute(process.execPath,['--import',guard,'--test','--test-reporter=tap','--test-concurrency=1','tests/controller/goal-evidence-projection.test.mjs','tests/controller/goal-linked-completion.test.mjs','tests/controller/selected-review-criteria-rebuild.test.mjs','tests/controller/goal-native.test.mjs','tests/controller/goal-reopen.test.mjs'],{cwd:harness,timeout:selectedSuiteTimeout(15000),maxBuffer:4*1024*1024,env:environment});
    const tap=path.join(root,'goal-capsule-consumers.tap');await fs.writeFile(tap,result.stdout,{mode:0o600});
    for(const name of ['fresh4 shares only a byte-identical','fresh4 reaches the actual Goal capsule bound','large selected verification reaches fresh independent Goal review','a fresh captured resource preserves every selected fact','only the canonical complete hashed review input','captured owner resource governs a complete Native Goal review','an explicit smaller owner evidence choice stops','a high capsule resource selection preserves independent reviewer context refusal','compact current reviewer reaches original J without reconstructing an oversized criteria prompt','explicit reopening retains actual completion history','reopen refuses pending without changing original state'])assert.ok(result.stdout.split('\n').some(line=>/^\s*ok \d+ - /u.test(line)&&line.includes(name)&&!line.includes('# SKIP')),'Required actual Goal consumer did not execute: '+name+'; inspect '+tap);
    assert.match(result.stdout,/^# fail 0$/mu);assert.match(result.stdout,/^# cancelled 0$/mu);return{mode:'controlled-native-and-public-consumers',passed:true,terminal:false,liveProvider:false};
}

async function chunkedResult(){
    const sourceTree=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),harness=path.join(root,'chunked-result-consumers');
    await fs.mkdir(path.join(home,'artifacts'),{recursive:true,mode:0o700});await fs.mkdir(harness);
    await fs.cp(path.join(sourceTree,'tests'),path.join(harness,'tests'),{recursive:true,verbatimSymlinks:true});
    await fs.symlink(path.join(payload,'dist'),path.join(harness,'dist'),'dir');await fs.symlink(path.join(payload,'node_modules'),path.join(harness,'node_modules'),'dir');
    const environment={...process.env,HOME:root,NODE_OPTIONS:'',NODE_PATH:''};delete environment.NODE_TEST_CONTEXT;
    const result=await execute(process.execPath,['--test','--test-reporter=tap','--test-concurrency=1','tests/controller/governed-detail-chunks.test.mjs'],{cwd:harness,timeout:selectedSuiteTimeout(15000),maxBuffer:4*1024*1024,env:environment});
    for(const name of ['retained history beyond64MiB publishes','chunked detail preserves snapshot identity','new owner direction during chunk preparation','whole archive operation refuses prepare-root','whole archive operation refuses read-root','whole archive operation refuses removed-prior-chunk'])assert.ok(result.stdout.split('\n').some(line=>/^ok \d+ - /u.test(line)&&line.includes(name)&&!line.includes('# SKIP')),'Required actual chunked result consumer did not execute: '+name);
    assert.match(result.stdout,/^# fail 0$/mu);assert.match(result.stdout,/^# cancelled 0$/mu);
    return {mode:'controlled-original-dispatch-and-native-pages',passed:true,liveProvider:false};
}

try{
    const name=input.case;
    const value=name==='cli'?await cliGuidance():name==='source'?await sourceCorrection():name==='goal-response'?await goalEndpoint('response'):name==='goal-development'?await goalEndpoint('review-ready-change'):name==='no-wait'?await noWaitStop():name==='goal-capsule'?await goalCapsule():name==='chunked-result'?await chunkedResult():name==='development-allowance'?await developmentAllowance(input.focus):undefined;
    assert.ok(value,'Known declared consumer case');console.log(JSON.stringify(value));
}finally{globalThis.fetch=originalFetch;}
