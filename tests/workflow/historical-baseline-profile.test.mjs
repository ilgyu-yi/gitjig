import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import fs from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {sealHistoricalBaselineInput,captureHistoricalBaselineInput,captureHistoricalBaselineDecision} from '../../dist/workflow/historical-baseline.js';
import {historicalBaselineInput} from '../../dist/workflow/role-input.js';
import {roleFraming} from '../../dist/workflow/role-framing.js';
import {parseRoleOutput} from '../../dist/workflow/protocol.js';
import {common,mixedPlan} from './mixed-verification-fixture.mjs';
import {fixtureRoleText,fixtureHistoricalBaselineDecision,readFixtureHistoricalBaselineInput,readFixtureMetadataContext,fixtureQualificationScope,fixtureQualificationBudgets,fixtureQualificationCheckTimeout} from './current-verification-fixture.mjs';

const hash='a'.repeat(64),other='b'.repeat(64);
const tuple=id=>({planVersion:id,verificationVersion:'verification-'+id,requirementsVersion:'requirements-'+id,contractsVersion:'old-contracts',planHash:hash,planningLaunchId:'launch-'+id,planningOutputId:'output-'+id,planningOutputHash:other});
function declaration(){return {version:1,workId:'original-work',taskSourceId:'original-owner-source',base:{versionId:'original-base',digest:hash},refresh:{sourceId:'explicit-owner-refresh',fromContractsVersion:'old-contracts',fromContractsHash:hash,toContractsVersion:'current-contracts',toContractsHash:other},original:tuple('original'),previous:tuple('latest-before-refresh'),duties:[{requirementId:'baseline',checkId:'base-check',caseIds:['base-defect'],reviewKey:'review',receiptId:'original-before-edit-receipt'}],witnesses:[{checkId:'base-check',receiptId:'original-before-edit-receipt',receiptHash:hash,runId:'original-before-edit-run',runHash:other,observation:{version:1,assertions:[{id:'concrete-subject-defect',passed:true}],cases:[{id:'base-defect',inputDigest:hash,observed:{kind:'return',value:'1'}}]},stdoutSha256:hash,stdoutBytes:400}],dutyProjectionHash:hash};}
const profile={version:14,supported:true,allowedKinds:['consumer-cases','base-execution-duty','manifest-scope-duty','all-of'],baseline:{newObservation:false,crossPlanReuse:true,priorDuty:true}};
function context(stage='planning-adjudication'){const input=sealHistoricalBaselineInput(declaration());return {stage,planVersion:null,planningVerificationProfile:structuredClone(profile),historicalBaselineInput:input,criteriaRefresh:{sourceId:input.refresh.sourceId,fromContractsVersion:input.refresh.fromContractsVersion,toContractsVersion:input.refresh.toContractsVersion,previous:{hash},current:{hash:other}}};}
const criteria=ctx=>({sourceId:ctx.criteriaRefresh.sourceId,fromContractsVersion:ctx.criteriaRefresh.fromContractsVersion,toContractsVersion:ctx.criteriaRefresh.toContractsVersion,verdict:'adopt',reason:'Assess the actual current owner-selected rules independently.'});
const constraints=ctx=>({planningProfile:ctx.planningVerificationProfile,historicalBaselineInput:ctx.historicalBaselineInput,criteriaRefresh:{sourceId:ctx.criteriaRefresh.sourceId,fromContractsVersion:ctx.criteriaRefresh.fromContractsVersion,toContractsVersion:ctx.criteriaRefresh.toContractsVersion}});
function accepted(ctx){return {...common,decisions:[],acceptedPlan:mixedPlan(),planAccepted:true,criteriaDecision:criteria(ctx),historicalBaselineDecision:fixtureHistoricalBaselineDecision(ctx,'compatible','Controlled judgment: retain the unchanged old observation under its own rules; new policy needs fresh current checks.')};}
const parse=(result,ctx,role='adjudicator')=>parseRoleOutput(fixtureRoleText(result,ctx),role,[],constraints(ctx));

test('prospective historical BASE input preserves exact old and latest tuples, observations and canonical hash',()=>{
 const value=sealHistoricalBaselineInput(declaration());
 assert.deepEqual(captureHistoricalBaselineInput(value),value);assert.ok(Object.isFrozen(value.witnesses[0].observation.cases));
 assert.notEqual(value.original.planVersion,value.previous.planVersion);
 const reversed=Object.fromEntries(Object.entries(declaration()).reverse());assert.equal(sealHistoricalBaselineInput(reversed).inputHash,value.inputHash);
 const changed=structuredClone(value);changed.witnesses[0].observation.cases[0].observed.value='2';assert.throws(()=>captureHistoricalBaselineInput(changed),/hash mismatch/);
 assert.deepEqual(readFixtureHistoricalBaselineInput(context()),value);
});
function furtherDeclaration(){const value=declaration();return{...value,version:2,refresh:{...value.refresh,fromContractsVersion:'latest-previous-contracts'},previous:{...value.previous,contractsVersion:'latest-previous-contracts'},originalCriteria:{versionId:value.original.contractsVersion,digest:other},previousCarry:{sourceId:'earlier-owner-refresh',sourceHash:hash,inputHash:other,carryHash:hash}};}
test('prospective15 input2 separates original fact criteria from latest selection without recursive history',()=>{
 const value=sealHistoricalBaselineInput(furtherDeclaration());assert.equal(value.version,2);assert.deepEqual(captureHistoricalBaselineInput(value),value);assert.notEqual(value.original.contractsVersion,value.previous.contractsVersion);
 assert.equal(sealHistoricalBaselineInput(Object.fromEntries(Object.entries(furtherDeclaration()).reverse())).inputHash,value.inputHash);
 const decision={version:2,inputHash:value.inputHash,verdict:'compatible',reason:'A new direct independent judgment; no prior approval supplies compatibility.'};assert.deepEqual(captureHistoricalBaselineDecision(decision,value),decision);assert.throws(()=>captureHistoricalBaselineDecision({...decision,version:1},value));
 for(const mutate of [x=>delete x.originalCriteria,x=>delete x.previousCarry,x=>x.originalCriteria.versionId=x.previous.contractsVersion,x=>x.originalCriteria.digest='forged',x=>x.previousCarry.sourceId=x.refresh.sourceId,x=>x.previousCarry.carryHash='forged',x=>x.previousCarry.history=[x.previous],x=>x.previous.contractsVersion='foreign',x=>x.witnesses=[]]){const changed=furtherDeclaration();mutate(changed);assert.throws(()=>sealHistoricalBaselineInput(changed));}
 const old=declaration();old.original.contractsVersion='different-original';assert.throws(()=>sealHistoricalBaselineInput(old),/only one direct/,'Input1 retains its exact direct-transition limitation');
});
test('new grammar15 schema and parser require decision2 bound to new input while grammar14 keeps decision1',()=>{
 const input=sealHistoricalBaselineInput(furtherDeclaration()),ctx={...context(),planningVerificationProfile:{...profile,version:15},historicalBaselineInput:input};ctx.criteriaRefresh={sourceId:input.refresh.sourceId,fromContractsVersion:input.refresh.fromContractsVersion,toContractsVersion:input.refresh.toContractsVersion,previous:{hash:input.refresh.fromContractsHash},current:{hash:input.refresh.toContractsHash}};
 const output=accepted(ctx);assert.equal(output.historicalBaselineDecision.version,2);assert.ok(parse(output,ctx).value,parse(output,ctx).issues.join());
 for(const mutate of [x=>delete x.historicalBaselineDecision,x=>x.historicalBaselineDecision.version=1,x=>x.historicalBaselineDecision.inputHash=hash,x=>x.historicalBaselineDecision.verdict='incompatible',x=>x.historicalBaselineDecision.verdict='needs-owner',x=>x.criteriaDecision.fromContractsVersion='foreign']){const changed=accepted(ctx);mutate(changed);assert.equal(parse(changed,ctx).value,null);}
 const mixed={...constraints(ctx),planningProfile:profile};assert.equal(parseRoleOutput(fixtureRoleText(output,ctx),'adjudicator',[],mixed).value,null,'Input2 cannot reinterpret captured grammar14');
 const old=context(),oldDecision=accepted(old).historicalBaselineDecision;assert.equal(oldDecision.version,1);assert.throws(()=>captureHistoricalBaselineDecision(oldDecision,input));
});
test('strict complete declaration refuses unknown fields, versions, identities and extra criteria hops',()=>{
 for(const change of [x=>x.version=2,x=>x.extra=true,x=>x.base.digest='not-a-hash',x=>x.refresh.toContractsHash=x.refresh.fromContractsHash,x=>x.previous.contractsVersion='intermediate-contracts',x=>x.original.planningOutputHash=other+'0',x=>x.workId='\ud800',x=>x.witnesses[0].stdoutBytes=-1,x=>x.witnesses[0].observation.cases[0].observed.value='x'.repeat(16385)]){const value=declaration();change(value);assert.throws(()=>sealHistoricalBaselineInput(value),/Historical BASE/);}
});
test('complete roster binds every duty to exactly one original witness without forbidding shared checks',()=>{
 const shared=declaration();shared.duties.push({...shared.duties[0],requirementId:'second-original-requirement'});assert.equal(sealHistoricalBaselineInput(shared).witnesses.length,1);
 for(const change of [x=>x.duties.push(x.duties[0]),x=>x.duties[0].caseIds.push('base-defect'),x=>x.duties[0].receiptId='missing',x=>x.witnesses=[],x=>x.witnesses.push(x.witnesses[0]),x=>x.witnesses.push({...x.witnesses[0],receiptId:'unreferenced'}),x=>x.witnesses[0].observation.assertions.push(x.witnesses[0].observation.assertions[0])]){const value=declaration();change(value);assert.throws(()=>sealHistoricalBaselineInput(value),/duplicate|incomplete|unreferenced/);}
});
test('non-JSON objects, sparse arrays, hidden fields and accessors cannot change the sealed material',()=>{
 for(const change of [x=>{x.duties.length=2;},x=>{x.duties.extra=true;},x=>Object.defineProperty(x,'toJSON',{value:()=>({})}),x=>Object.defineProperty(x.base,'digest',{get:()=>hash,enumerable:true}),x=>Object.setPrototypeOf(x.base,{toJSON:()=>({})}),x=>{x.duties[Symbol('hidden')]=true;}]){const value=declaration();change(value);assert.throws(()=>sealHistoricalBaselineInput(value),/field|array/);}
});
test('logical complete envelope is bounded before canonical allocation even for repeated aliases',()=>{
 const value=declaration(),witness=value.witnesses[0];
 witness.observation.assertions=Array.from({length:80},(_,index)=>({id:'assertion-'+index,passed:true,actual:'x'.repeat(30000)}));
 assert.throws(()=>sealHistoricalBaselineInput(value),/exceeds role input bound/);
 const bounded=declaration();bounded.witnesses[0].observation.assertions=Array.from({length:60},(_,index)=>({id:'assertion-'+index,passed:true,actual:'x'.repeat(30000)}));
 const sealed=sealHistoricalBaselineInput(bounded);assert.ok(Buffer.byteLength(JSON.stringify(sealed))<2*1024*1024);assert.deepEqual(captureHistoricalBaselineInput(sealed),sealed);
});
test('captured profile14 requires actual owner refresh source and both exact rule hashes at each planning stage',()=>{
 for(const [role,stage] of [['planner','planning'],['challenger','planning-challenge'],['adjudicator','planning-adjudication']])assert.deepEqual(historicalBaselineInput(role,context(stage)),context(stage).historicalBaselineInput);
 for(const change of [x=>delete x.historicalBaselineInput,x=>x.stage='fresh-review',x=>x.criteriaRefresh.sourceId='other-source',x=>x.criteriaRefresh.previous.hash=other,x=>x.criteriaRefresh.current.hash=hash]){const value=context();change(value);assert.throws(()=>historicalBaselineInput('adjudicator',value),/BASE|Grammar14/);}
 for(let version=1;version<=13;version++){const value=context();value.planningVerificationProfile.version=version;assert.throws(()=>historicalBaselineInput('adjudicator',value),/grammar14/);}
 assert.equal(historicalBaselineInput('adjudicator',{stage:'planning-adjudication'}),undefined);
});
test('current accepting J independently needs BOTH criteria adoption and compatibility against exact sealed input',()=>{
 const ctx=context(),output=accepted(ctx),positive=parse(output,ctx);assert.ok(positive.value,positive.issues.join());
 for(const change of [x=>delete x.criteriaDecision,x=>x.criteriaDecision.verdict='needs-owner',x=>delete x.historicalBaselineDecision,x=>x.historicalBaselineDecision.inputHash=other,x=>x.historicalBaselineDecision.verdict='incompatible',x=>x.historicalBaselineDecision.verdict='needs-owner',x=>x.historicalBaselineDecision.reason='',x=>x.historicalBaselineDecision.hostApproved=true]){const value=accepted(ctx);change(value);assert.equal(parse(value,ctx).value,null,JSON.stringify(value));}
 const noInput=constraints(ctx);delete noInput.historicalBaselineInput;assert.equal(parseRoleOutput(fixtureRoleText(output,ctx),'adjudicator',[],noInput).value,null);
 assert.equal(parseRoleOutput(fixtureRoleText(output,ctx),'adjudicator').value,null,'Legacy raw output cannot acquire prospective authority');
});
test('nonacceptance may retain an honest incompatible judgment and no automatic fixture grants compatibility',()=>{
 const ctx=context(),output={...common,decisions:[],planAccepted:false,ownerDecisionRequired:['Current rules conflict with old duty; owner judgment required.'],historicalBaselineDecision:fixtureHistoricalBaselineDecision(ctx,'needs-owner','Do not claim old rules demonstrated the new policy.')};
 const result=parse(output,ctx);assert.ok(result.value,result.issues.join());
 const missing={...accepted(ctx)};delete missing.historicalBaselineDecision;assert.equal(parse(missing,ctx).value,null,'Generic fixture serializer never manufactures compatibility');
 assert.throws(()=>fixtureHistoricalBaselineDecision(ctx,undefined,'reason'),/Explicit/);
 assert.throws(()=>captureHistoricalBaselineDecision({...output.historicalBaselineDecision,inputHash:other},ctx.historicalBaselineInput),/differs/);
});
test('planner and challenger cannot adopt the independent historical compatibility judgment',()=>{
 for(const [role,stage,result] of [['planner','planning',{...common,plan:mixedPlan()}],['challenger','planning-challenge',{...common,alternatives:[]}]]){
  const ctx=context(stage),valid=parse(result,ctx,role);assert.ok(valid.value,valid.issues.join());
  assert.equal(parse({...result,historicalBaselineDecision:fixtureHistoricalBaselineDecision(ctx,'compatible','Not this role authority.')},ctx,role).value,null);
 }
});
test('actual role framing, presented initial body, schema and strict parser agree on v14 capture',()=>{
 const ctx=context(),bundle={requirements:[],contracts:'Current owner-selected contracts.',sources:[],requiredScope:[],context:ctx};
 const frame=roleFraming('adjudicator',bundle,true),validate=new Ajv2020({strict:false}).compile(frame.schema);
 assert.equal(frame.constraints.historicalBaselineInput.inputHash,ctx.historicalBaselineInput.inputHash);
 assert.match(frame.systemPrompt,/OWN old contracts/);assert.match(frame.systemPrompt,/fresh current candidate checks/);
 const start=frame.prompt.indexOf('{'),body=JSON.parse(frame.prompt.slice(start));
 const restored=readFixtureMetadataContext(body.context);assert.deepEqual(readFixtureHistoricalBaselineInput(restored),ctx.historicalBaselineInput);
 const raw=JSON.parse(fixtureRoleText(accepted(ctx),ctx));assert.ok(validate(raw),JSON.stringify(validate.errors));
 const missing=structuredClone(raw);delete missing.historicalBaselineDecision;assert.equal(validate(missing),false);assert.equal(parseRoleOutput(JSON.stringify(missing),'adjudicator',[],frame.constraints).value,null);
 const duplicate=JSON.stringify(raw).replace('"historicalBaselineDecision":','"historicalBaselineDecision":null,"historicalBaselineDecision":');assert.equal(parseRoleOutput(duplicate,'adjudicator',[],frame.constraints).value,null);
});

test('maintained controlled qualification proposal keeps original BASE literal while adding distinct current policy cases',async()=>{
 const outer=await fs.readFile(new URL('../installation/principle-journey.test.mjs',import.meta.url),'utf8'),worker=await fs.readFile(new URL('../installation/principle-journey-runtime-worker.mjs',import.meta.url),'utf8');
 const caseCode=outer.slice(outer.indexOf('const oracleFiles='),outer.indexOf('const comparable='));
 const cases=runInNewContext(caseCode+';cases');
 const budgetCases=cases.filter(row=>row.guaranteeIds.includes('development-allowance'));
 assert.deepEqual(JSON.parse(JSON.stringify(budgetCases.map(row=>[row.id,row.kind,JSON.parse(row.input.literalUtf8).focus]))),[['development-allowance-healthy','healthy','healthy'],['development-allowance-adverse','adverse','adverse']]);
 const code=worker.slice(worker.indexOf('function proposal('),worker.indexOf('async function sourceReads('));
 const config={inlineOracle:'node current-check.cjs',unchangedPaths:['unchanged.txt'],resumeOriginal:{workId:'original-work'}},fixtures=['consumer.mjs','current-check.cjs'];
 const currentBudgets=fixtureQualificationBudgets({});
 const make=(rows,ownerContinuationSource,qualificationBudgets=currentBudgets)=>runInNewContext(code+';proposal',{
  assert,structuredClone,cases:rows,config,fixtures,changed:['changed.ts'],ownerContinuationSource,
  readFixtureHistoricalBaselineInput,fixtureQualificationScope,fixtureQualificationCheckTimeout,qualificationBudgets});
 const original=make(cases.filter(row=>!row.guaranteeIds.includes('development-allowance')),undefined,{version:2})('original-owner',{});
 const oldBaseline=structuredClone(original.verification.checks.find(row=>row.id==='original-defect'));
 assert.equal(oldBaseline.timeoutMs,180000);
 const ctx=context('planning');ctx.retainedBaselineDuties={exactOriginalPlan:original};
 const current=make(cases,'explicit-current-owner')('original-owner',ctx);
 assert.deepEqual(JSON.parse(JSON.stringify(current.verification.checks.find(row=>row.id==='original-defect'))),oldBaseline,'No old oracle, case input, expected result or timeout is rewritten');
 assert.deepEqual(JSON.parse(JSON.stringify(current.requirements.slice(0,original.requirements.length))),JSON.parse(JSON.stringify(original.requirements)));
 assert.equal(current.requirements.at(-1).id,'development-allowance');assert.equal(current.requirements.at(-1).source,'explicit-current-owner');
 assert.deepEqual(JSON.parse(JSON.stringify(current.verification.checks.find(row=>row.id==='minimum').cases.map(row=>row.id))),['cli','source','goal-response','goal-development','no-wait','goal-capsule','chunked-result']);
 const check=current.verification.checks.find(row=>row.id==='development-allowance');assert.equal(check.cases.length,2);assert.equal(check.timeoutMs,450000);
 const missing=structuredClone(ctx);delete missing.historicalBaselineInput;assert.throws(()=>make(cases,'owner')('original-owner',missing),/BASE/);
});
