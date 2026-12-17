/** Real engine/SDK/workflow; controlled decisions, no live model qualification.
 * The author installs the exact rebuilt product module, not a toy substitute. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {openController} from '../../dist/controller/index.js';
import {readFixtureMetadataContext, fixtureRoleText} from './current-verification-fixture.mjs';

const usage = {input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const consumer = `module.exports=async input=>{const {changeNextAction}=await import('./change-next-action.mjs');const text=changeNextAction('W',input.state,input.phase,input.action);return{resume:text.includes('change resume --work W'),stopped:text.includes('execution is stopped'),inspect:text.includes('change inspect --work W'),delivery:text.includes('does not grant delivery authority'),retained:text===input.action}};\n`;
const checker = `const fs=require('fs'),consume=require('./consumer.cjs');(async()=>{const d=JSON.parse(fs.readFileSync('/input/verification-cases.json','utf8'));const cases=[];for(const c of d.cases){const value=await consume(JSON.parse(c.declaration.input.literalUtf8));cases.push({id:c.id,inputDigest:c.inputDigest,observed:{kind:'return',value:JSON.stringify(value)}})}console.log(JSON.stringify({version:1,assertions:[{id:'supported-guidance',passed:cases.every(c=>c.observed.value===d.cases.find(x=>x.id===c.id).declaration.expected.value)}],cases}));})();\n`;

test('EOF correction advances the real product guidance repair through implementation, checks and separate review', {timeout:90000}, async t => {
    const parent = process.env.GITJIG_RUNTIME_FIXTURE_ROOT;
    assert.ok(parent && path.isAbsolute(parent) && await fs.realpath(parent) === parent, 'Existing canonical shared root outside captured projects is required');
    const checkout=await fs.realpath('.'), directory=await fs.stat(parent);
    assert.ok(parent!==checkout&&!parent.startsWith(checkout+path.sep),'Runtime evidence must stay outside the captured checkout');
    assert.ok(directory.isDirectory()&&directory.uid===process.getuid()&&(directory.mode&0o077)===0,'Private owned shared root required');
    const runtimeProfile = {dockerBinary:process.env.GITJIG_DOCKER_BINARY,dockerContext:process.env.GITJIG_DOCKER_CONTEXT,
        dockerConfigDirectory:process.env.GITJIG_DOCKER_CONFIG_DIRECTORY,image:process.env.GITJIG_RUNTIME_IMAGE};
    assert.ok(Object.values(runtimeProfile).every(value=>typeof value==='string'&&value.length));
    const root = await fs.mkdtemp(path.join(parent,'dogfood-repair-')), home = path.join(root,'home'), source = path.join(root,'source');
    await fs.mkdir(source);
    const actualModule = await fs.readFile(new URL('../../dist/controller/change-next-action.js',import.meta.url),'utf8');
    await fs.writeFile(path.join(source,'change-next-action.mjs'),'export function changeNextAction(work,state,phase,recorded){return recorded;}\n');
    await fs.writeFile(path.join(source,'consumer.cjs'),consumer);
    await fs.writeFile(path.join(source,'check.cjs'),checker);
    const previous = process.env.TMPDIR, c = await openController({installationHome:home,runtimeProfile});
    process.env.TMPDIR = path.join(home,'artifacts');
    t.after(async()=>{await c.close();if(previous===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previous;t.diagnostic('Retained governed product repair '+root);});
    await c.registerProject({id:'P',sourceRoot:source});
    const cases = [
        ['prepared','healthy',{state:'ACTIVE',phase:'BASE_CAPTURED',action:'planChange'},{resume:true,stopped:false,inspect:true,delivery:false,retained:false}],
        ['cancelled','adverse',{state:'CANCELLED',phase:'BASE_CAPTURED',action:'planChange'},{resume:true,stopped:true,inspect:true,delivery:false,retained:false}],
        ['ready','healthy',{state:'DELIVERED',phase:'REVIEW_READY',action:'local review-ready only'},{resume:false,stopped:false,inspect:true,delivery:true,retained:false}],
        ['uncertified','adverse',{state:'ACTIVE',phase:'REVIEW_READY',action:'local review-ready only'},{resume:false,stopped:false,inspect:false,delivery:false,retained:true}],
        ['diagnostic','adverse',{state:'ACTIVE',phase:'BLOCKED',action:'Restore exact original history'},{resume:false,stopped:false,inspect:false,delivery:false,retained:true}],
    ].map(([id,kind,input,expected])=>({id,kind,guaranteeIds:['guidance'],derivation:'Exercise the reproduced internal-selector and cancelled-state dead ends plus ready and original-evidence holds',consumerPaths:['consumer.cjs','change-next-action.mjs'],input:{literalUtf8:JSON.stringify(input),fixturePaths:[]},expected:{kind:'return',value:JSON.stringify(expected)}}));
    const events = [], turns = new Map();
    const model = {provider:'dogfood-controlled',modelId:'fixture',definition:{api:'dogfood-controlled-api',apiKey:'unused',baseUrl:'http://unused.invalid',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:200000,maxTokens:20000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}],streamSimple(selected,context){
        const user=context.messages.find(message=>message.role==='user'), text=typeof user.content==='string'?user.content:user.content.map(part=>part.text??'').join('');
        const body=JSON.parse(text.split('\n')[1]), role=text.match(/assigned (\w+) task/)[1], scope=readFixtureMetadataContext(body.context), turn=turns.get(text)??0;
        turns.set(text,turn+1); events.push({role,stage:scope.stage,turn});
        const result={version:1,summary:'Assess actual product next-action code and bound case evidence',findings:[],assessedScope:structuredClone(body.requiredScope)};
        let tool;
        if(role==='planner') {
            result.plan={intent:'Repair actionable original-work guidance',requirements:[{id:'guidance',text:'Prepared/cancelled work has supported state-appropriate recovery; ready and diagnostic holds stay distinct',source:scope.ownerSource},{id:'scope',text:'Only change-next-action.mjs changes; preserve consumer and checker',source:scope.ownerSource}],approach:'Translate the existing recorded stage selector at the inspection boundary',simplerAlternative:'Reuse change resume and retained work; no command alias or new scheduler',factualSources:['base:change-next-action.mjs'],ambiguities:[],verification:{checks:[{id:'guidance',guaranteeIds:['guidance'],command:'node check.cjs',assertions:['supported-guidance'],timeoutMs:4000,fixturePaths:['consumer.cjs','check.cjs','change-next-action.mjs'],expectationPaths:['check.cjs'],cases}],strategies:[{requirementId:'guidance',kind:'consumer-cases',checkIds:['guidance']},{requirementId:'scope',kind:'manifest-scope-duty',allowedChangePaths:['change-next-action.mjs'],unchangedPaths:['consumer.cjs','check.cjs'],reviewKey:'general'}],requiredPaths:['change-next-action.mjs','consumer.cjs','check.cjs'],reviewRoles:[{key:'general',kind:'reviewer',purpose:'Independently inspect the actual current module, executed cases and full captured scope',requiredPaths:['change-next-action.mjs','consumer.cjs','check.cjs']}]}};
            if(turn===0) tool={type:'toolCall',id:'planner-read',name:'read',arguments:{path:'change-next-action.mjs'}};
            result.assessedScope.push({sourceId:'base:change-next-action.mjs',startLine:1,endLine:turn===1?2:1});
            if(turn===2) assert.ok(JSON.stringify(context.messages).includes('assessmentLineCount'),'Original planner must receive measured host correction');
        }
        if(role==='challenger') result.alternatives=['Reuse the supported same-work resume entry rather than adding aliases'];
        if(role==='adjudicator') {result.decisions=[];if(scope.stage==='planning-adjudication'){result.planAccepted=true;result.acceptedPlan=scope.planProposal;}}
        if(role==='implementer'&&turn===0) tool={type:'toolCall',id:'author-write',name:'write',arguments:{path:'change-next-action.mjs',content:actualModule}};
        if(role==='reviewer') result.outcome='clear';
        const reply=fixtureRoleText(result,scope), stream=createAssistantMessageEventStream();
        queueMicrotask(()=>{const message={role:'assistant',content:tool?[tool]:[{type:'text',text:reply}],api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:tool?'toolUse':'stop',timestamp:Date.now()};stream.push({type:'done',reason:message.stopReason,message});stream.end(message);});return stream;
    }}};
    const started=await c.beginChange({projectId:'P',request:'Fix the reproduced planChange CLI dead end, including cancelled work; preserve original diagnostics and meaningful review',executionLimit:20,resolutionLimit:8});
    const result=await c.driveChange({workId:started.workId,model,maximumSteps:10});
    assert.equal(result.reviewReady,true,JSON.stringify(result.blocked));
    assert.equal(result.workId,started.workId);
    assert.equal(result.launches.filter(launch=>launch.role==='planner').length,1,'Correction must remain in the original charged role');
    assert.equal(events.filter(event=>event.role==='planner').length,3);
    for(const role of ['implementer','reviewer']) {
        const launch=result.launches.find(launch=>launch.role===role&&launch.status==='COMPLETE');
        assert.ok(launch);
        assert.ok(c.store.one("SELECT id FROM role_outputs WHERE launch=? AND status='usable'",launch.id));
    }
    assert.ok(result.checks.some(check=>check.status==='pass'));
    const candidate=result.versions.find(version=>version.id===result.candidateVersion);
    assert.equal(await fs.readFile(path.join(candidate.artifact,'change-next-action.mjs'),'utf8'),actualModule);
    assert.equal(await fs.readFile(path.join(candidate.artifact,'check.cjs'),'utf8'),checker);
    assert.equal(await fs.readFile(path.join(source,'change-next-action.mjs'),'utf8'),'export function changeNextAction(work,state,phase,recorded){return recorded;}\n','Original project is not implicitly applied');
    const original=c.inspectWork(started.workId), resultView=c.inspectChangeResult(started.workId);
    assert.equal(resultView.reviewReady,true);assert.equal(result.execution.reserved,0);assert.equal(result.resolution.reserved,0);
    await c.close();
    const cli=JSON.parse((await promisify(execFile)(process.execPath,[path.resolve('dist/cli/entry.js'),'change','inspect','--home',home,'--work',result.workId],{timeout:10000,maxBuffer:4*1024*1024})).stdout);
    assert.equal(cli.reviewReady,true);assert.equal(cli.candidateVersion,result.candidateVersion);
    assert.match(cli.nextAction,/Inspect the saved candidate/);assert.doesNotMatch(cli.nextAction,/change resume/);
    await fs.writeFile(path.join(root,'result.json'),JSON.stringify({workId:result.workId,moduleSha256:createHash('sha256').update(actualModule).digest('hex'),events,result,resultView,original,cli,judgments:'controlled; independent source review is separate'},null,2));
});
