// Actual captured BASE/CANDIDATE rosters and original preallocation; no engine,
// provider request, source truncation or change to an operator's model profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import { DEFAULT_MAX_BYTES } from '@earendil-works/pi-coding-agent';
import {openController} from '../../dist/controller/index.js';
import {freeze} from '../../dist/controller/change-files.js';
import {prepareSourceDelivery,mandatoryDeferredSourceContent,sourceDeliveryManifests,deferSourcePrompt} from '../../dist/workflow/source-delivery.js';
import {assertModelContextBudget,MODEL_CONTEXT_MARGIN} from '../../dist/pi/context-budget.js';
import {roleFraming,RolePromptSizeError} from '../../dist/workflow/role-framing.js';
import {freshCriteriaDeliveryVersion} from '../../dist/workflow/criteria-delivery.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
const sha=text=>createHash('sha256').update(text).digest('hex');
const source=(id,content)=>({id,version:id.startsWith('base:')?'B':'C',side:id.split(':')[0],path:id.slice(id.indexOf(':')+1),content,sha256:sha(content),exposeInPrompt:true});

test('whole-prompt deferral applies both limits of the owned artifact reader', () => {
    const context = { stage: 'fresh-review', baseVersion: 'B', sourcePromptInput: { version: 1 } };
    const identity = { workId: 'W', epoch: 1, role: 'reviewer', stage: context.stage, artifactRoot: '/original-artifacts' };
    const sources = [source('base:overlong.ts', 'é'.repeat(DEFAULT_MAX_BYTES / 2 + 1)),
        source('base:at-limit.ts', 'é'.repeat(DEFAULT_MAX_BYTES / 2))];
    const bundle = { requirements: [], contracts: '', sources, requiredScope: [], context };
    const readLimits = { maxLineBytes: DEFAULT_MAX_BYTES, maxBytes: DEFAULT_MAX_BYTES };
    const selected = deferSourcePrompt(bundle, { ...identity, readLimits });
    assert.equal(selected.evidence.manifest.sourceId, 'base:at-limit.ts');
    assert.equal(selected.sources[0].exposeInPrompt, true);
    assert.throws(() => deferSourcePrompt({ ...bundle, sources: [sources[0]] }, {
        ...identity, readLimits: { ...readLimits, maxBytes: 2 * DEFAULT_MAX_BYTES },
    }), /SOURCE_DELIVERY_UNREADABLE:.+physical line 1/);
    assert.throws(() => deferSourcePrompt({ ...bundle, sources: [sources[1]] }, {
        ...identity, readLimits: { ...readLimits, maxBytes: DEFAULT_MAX_BYTES - 1 },
    }), /SOURCE_DELIVERY_UNREADABLE:.+artifact read limit/);
});
function rangeFixture(){
    const sources=[source('base:file.txt','ab\n\n한국어\ncd\n'+'\n'.repeat(600000)),
        source('base:optional.txt','optional\n'+'x'.repeat(600001)),source('candidate:file.txt','inline\n'+'y'.repeat(600000))];
    const context={stage:'fresh-review',baseVersion:'B',candidateVersion:'C',sourceScopeInput:{version:2}};
    const prepared=prepareSourceDelivery(sources,{workId:'W',epoch:1,role:'reviewer',stage:context.stage,artifactRoot:'/controlled-private-artifacts',context});
    const bundle={requirements:[],contracts:'',sources:prepared.sources,requiredScope:[],context:{...context,sourceDelivery:prepared.delivery}};
    assert.deepEqual(sourceDeliveryManifests(bundle.context).map(m=>m.sourceId),['base:file.txt','base:optional.txt']);
    return bundle;
}
test('deferred capacity counts only mandatory union physical-line content, preserving partial and blank ranges',()=>{
    const bundle=rangeFixture();
    bundle.requiredScope=[{sourceId:'base:file.txt',startLine:1,endLine:2},{sourceId:'base:file.txt',startLine:2,endLine:3},
        {sourceId:'base:file.txt',startLine:4,endLine:4},{sourceId:'candidate:file.txt',startLine:1,endLine:1}];
    const before=structuredClone(bundle),blocks=mandatoryDeferredSourceContent(bundle);
    assert.deepEqual(blocks,[{type:'text',text:'ab한국어cd'}]);assert.deepEqual(bundle,before);
    bundle.requiredScope=[{sourceId:'base:file.txt',startLine:3,endLine:3}];
    assert.deepEqual(mandatoryDeferredSourceContent(bundle),[{type:'text',text:'한국어'}]);
    bundle.requiredScope=[{sourceId:'base:file.txt',startLine:2,endLine:2}];
    assert.deepEqual(mandatoryDeferredSourceContent(bundle),[],'A mandatory blank physical line adds no guessed separator/footer cost');
    bundle.requiredScope=[];assert.deepEqual(mandatoryDeferredSourceContent(bundle),[],'Optional deferred material is not an unavoidable future input');
});
test('deferred estimation respects exact SDK capacity boundaries without an extra message or newline overhead',()=>{
    const bundle=rangeFixture();bundle.requiredScope=[{sourceId:'base:file.txt',startLine:1,endLine:4}];
    const blocks=mandatoryDeferredSourceContent(bundle),framing={systemPrompt:'Host system',messages:[{role:'user',content:'Original prompt',timestamp:0}]};
    const detached={...framing,messages:[{...framing.messages[0],content:[{type:'text',text:framing.messages[0].content},...blocks]}]};
    const budget=assertModelContextBudget({contextWindow:10000,maxTokens:100},detached),exact=budget.estimatedInput+100+MODEL_CONTEXT_MARGIN;
    assert.doesNotThrow(()=>assertModelContextBudget({contextWindow:exact,maxTokens:100},detached));
    assert.throws(()=>assertModelContextBudget({contextWindow:exact-1,maxTokens:100},detached),{code:'MODEL_CONTEXT_LIMIT'});
    const actualMinimum={...framing,messages:[...framing.messages,{role:'toolResult',toolCallId:'actual-read',toolName:'read',content:blocks,isError:false,timestamp:1}]};
    assert.ok(assertModelContextBudget({contextWindow:10000,maxTokens:100},actualMinimum).estimatedInput>=budget.estimatedInput);
    assert.equal(typeof framing.messages[0].content,'string','The estimation blocks never mutate the actual initial input');
});
test('invalid partial ranges and changed source identities cannot establish deferred capacity',()=>{
    const bundle=rangeFixture();bundle.requiredScope=[{sourceId:'base:file.txt',startLine:0,endLine:1}];
    assert.throws(()=>mandatoryDeferredSourceContent(bundle),/source delivery/);
    bundle.requiredScope=[{sourceId:'base:file.txt',startLine:1,endLine:99999999}];assert.throws(()=>mandatoryDeferredSourceContent(bundle),/source delivery/);
    bundle.requiredScope=[{sourceId:'base:file.txt',startLine:1,endLine:1}];bundle.context.sourceDelivery.sources[0].sha256='0'.repeat(64);
    assert.throws(()=>mandatoryDeferredSourceContent(bundle),/source delivery/);
});
test('finite whole-frame assembly permits temporary manifest overhead before the next mandatory source fits',{timeout:30000},async t=>{
 const root=await temporaryDirectory('source-frame-paths'),home=path.join(root,'home'),directory=path.join(root,'source'),long=Array(4).fill('a'.repeat(190)).join('/')+'/a.ts';
 await fs.mkdir(path.dirname(path.join(directory,long)),{recursive:true});await fs.writeFile(path.join(directory,long),'a'.repeat(1000));await fs.writeFile(path.join(directory,'b.ts'),'b'.repeat(999));
 const c=await openController({installationHome:home});let passed=false;t.after(async()=>{await c.close();if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained whole-frame path fixture '+root);});
 await c.registerProject({id:'P',sourceRoot:directory});const work=await c.beginChange({projectId:'P',request:'Keep both exact mandatory sources and metadata'});
 const context={stage:'fresh-review',requiredPaths:[long,'b.ts'],sourceScopeInput:{version:2},sourcePromptInput:{version:1},
  workflowCriteriaInput:{version:freshCriteriaDeliveryVersion('reviewer','fresh-review'),id:randomUUID()},exactMetadata:''};
 const seed=await c.changeCore.bundle(work.workId,context,'reviewer'),size=Buffer.byteLength(roleFraming('reviewer',seed.bundle).prompt),bound=2*1024*1024;
 const pressure='x'.repeat(bound+40-size),before=structuredClone(seed.bundle);before.context.exactMetadata=pressure;
 let initial;assert.throws(()=>roleFraming('reviewer',before),error=>{assert.ok(error instanceof RolePromptSizeError);initial=error.bytes;return true;});assert.equal(initial,bound+40);
 const input={workId:work.workId,epoch:work.epoch,role:'reviewer',stage:'fresh-review',artifactRoot:path.join(home,'artifacts')},one=deferSourcePrompt(before,input),first={...before,sources:one.sources,context:{...before.context,sourceDelivery:one.delivery}};
 assert.throws(()=>roleFraming('reviewer',first),error=>error instanceof RolePromptSizeError&&error.bytes>initial,'The first legitimate source adds more manifest overhead than it removes');
 const two=deferSourcePrompt(first,input),second={...first,sources:two.sources,context:{...first.context,sourceDelivery:two.delivery}};
 assert.ok(Buffer.byteLength(roleFraming('reviewer',second).prompt)<=bound,'Two finite moves fit without removing a byte or duty');
 const actual=await c.changeCore.bundle(work.workId,{...context,exactMetadata:pressure},'reviewer');actual.assertCurrent();
 assert.equal(sourceDeliveryManifests(actual.bundle.context).length,2);assert.deepEqual(actual.bundle.requiredScope,seed.bundle.requiredScope);
 assert.deepEqual(actual.bundle.sources.map(({exposeInPrompt,...s})=>s),seed.bundle.sources.map(({exposeInPrompt,...s})=>s));assert.equal(actual.bundle.context.exactMetadata,pressure);
 assert.ok(Buffer.byteLength(roleFraming('reviewer',actual.bundle).prompt)<=bound);assert.equal(c.store.one('SELECT COUNT(*) n FROM role_launches WHERE work=?',work.workId).n,0);
 for(const item of actual.evidence)await assert.rejects(fs.access(item.manifest.path),{code:'ENOENT'});passed=true;
});
test('known mandatory future source overflow holds the original actual role before reservation, capacity or provider spend',{timeout:60000},async t=>{
    const root=await temporaryDirectory('deferred-source-context'),home=path.join(root,'home'),directory=path.join(root,'source');await fs.mkdir(directory);
    const names=Array.from({length:6},(_,n)=>'mandatory-'+n+'.ts'),texts=new Map();
    for(const [n,name]of names.entries()){
        const content=('// Exact native source '+n+' '+ 'x'.repeat(100)+'\n').repeat(7000)+'export const value = '+n+';\n';
        assert.ok(Buffer.byteLength(content)<1048576);texts.set(name,content);await fs.writeFile(path.join(directory,name),content);
    }
    const c=await openController({installationHome:home,runtimeProfile:{dockerBinary:'/usr/bin/false',dockerContext:'CONTROLLED_NO_ENGINE',image:'sha256:'+'0'.repeat(64)}});let passed=false;
    t.after(async()=>{await c.close();if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained deferred-context world '+root);});
    await c.registerProject({id:'P',sourceRoot:directory});const work=await c.beginChange({projectId:'P',request:'Review all mandatory immutable source bytes on both sides',executionLimit:20});
    for(const [name,text]of texts)await fs.writeFile(path.join(directory,name),text.replace('export const value = ','export const value = 10'));
    const artifact=path.join(home,'inputs',randomUUID()),captured=await freeze(directory,artifact,{});
    const candidate=c.changeCore.newVersion(work.workId,'candidate',artifact,{manifest:captured.manifest},captured.digest,work.baseVersion);
    c.store.run('UPDATE change_state SET candidate=? WHERE work=?',candidate,work.workId);
    const snapshot=()=>Object.fromEntries(['sources','runs','role_launches','role_outputs','budgets','capacity_leases'].map(table=>[table,c.store.all('SELECT * FROM '+table+' ORDER BY rowid')]));
    const context={stage:'fresh-review',requiredPaths:names,sourceScopeInput:{version:2},workflowCriteriaInput:{version:freshCriteriaDeliveryVersion('reviewer','fresh-review'),id:randomUUID()}};
    let providerCalls=0,capacityCalls=0;
    const selection=capacity=>({provider:'deferred-capacity-control',modelId:'original',definition:{api:'deferred-capacity-api',apiKey:'UNUSED',baseUrl:'http://unused.invalid',
        models:[{id:'original',name:'Controlled capacity metadata',reasoning:false,input:['text'],contextWindow:capacity,maxTokens:1000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}],
        streamSimple(){providerCalls++;assert.fail('A capacity hold must not dispatch a provider');}}});
    const model=selection(2_000_000),before=snapshot(),prepared=await c.changeCore.bundle(work.workId,context,'reviewer');
    assert.equal(prepared.bundle.sources.length,12);assert.equal(prepared.bundle.requiredScope.length,12);
    const deferred=sourceDeliveryManifests(prepared.bundle.context);assert.ok(deferred.reduce((n,m)=>n+m.bytes,0)>8*1024*1024);
    const initial=roleFraming('reviewer',prepared.bundle);assert.doesNotThrow(()=>assertModelContextBudget(model.definition.models[0],{systemPrompt:initial.systemPrompt,messages:[{role:'user',content:initial.prompt,timestamp:0}]}),
        'The actual INITIAL fits; this regression must discriminate known future Read accumulation');
    await assert.rejects(c.changeCore.bundle(work.workId,context,'reviewer',model),error=>error.code==='MODEL_CONTEXT_LIMIT'&&error.budget.estimatedInput>2_000_000);
    assert.deepEqual(snapshot(),before);
    c.changeCore.h.acquireCapacity=async()=>{capacityCalls++;assert.fail('No runtime allocation after known source capacity refusal');};
    const options={workId:work.workId,model};
    const held=await c.changeCore.operation(options,'review',async()=>{await c.changeCore.role(options,'reviewer',context);return c.inspectChange(work.workId);});
    assert.match(held.blocked.join(' '),/MODEL_CONTEXT_LIMIT/);assert.equal(held.modelContextFailure,'MODEL_CONTEXT_LIMIT');
    assert.equal(providerCalls,0);assert.equal(capacityCalls,0);assert.deepEqual(snapshot(),before,'No role, run, reservation or consumed allowance is created');
    const sufficient=await c.changeCore.bundle(work.workId,context,'reviewer',selection(8_000_000));sufficient.assertCurrent();
    assert.deepEqual(sufficient.bundle.sources,prepared.bundle.sources);assert.deepEqual(sufficient.bundle.requiredScope,prepared.bundle.requiredScope);
    for(const evidence of sufficient.evidence)await assert.rejects(fs.access(evidence.manifest.path),{code:'ENOENT'},'Capacity estimation does not publish source evidence');
    assert.deepEqual(snapshot(),before);assert.equal(providerCalls,0);
    t.diagnostic(JSON.stringify({baseVersion:work.baseVersion,candidateVersion:candidate,mandatorySources:12,deferredSources:deferred.length,deferredBytes:deferred.reduce((n,m)=>n+m.bytes,0),providerCalls,capacityCalls,heldState:held.phase}));passed=true;
});
