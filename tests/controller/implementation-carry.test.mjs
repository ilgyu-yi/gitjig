import {planningDecisionCarry} from '../../dist/workflow/role-input.js';
import test from 'node:test';import assert from 'node:assert/strict';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {effective,hash} from '../../dist/controller/change-files.js';
import {captureNormalization} from '../../dist/controller/capture-links.js';
import {parseRoleOutput,assertFindingCore,implementationCarryProposals} from '../../dist/workflow/protocol.js';
import {roleOutputSchema} from '../../dist/workflow/role-output-shape.js';
const claim={requirementId:'owner-request',severity:'blocking',repair:'substantive',description:'Actual baseline behavior violates owner intent',evidence:['Bound baseline source'],mechanicalPatch:null};
const cases=['healthy','adverse'].map((kind,i)=>({id:kind,kind,guaranteeIds:['R1'],derivation:'Required actual boundary',consumerPaths:['consumer.cjs'],input:{literalUtf8:String(i),fixturePaths:[]},expected:{kind:'return',value:String(i)}}));
const plan={intent:'Fix owner behavior',requirements:[{id:'R1',text:'Same raw owner intent',source:'owner'}],approach:'Fix consumer',simplerAlternative:'Existing behavior',factualSources:['base:consumer.cjs'],ambiguities:[],verification:{checks:[{id:'Ck',guaranteeIds:['R1'],command:'node check.cjs',assertions:['A'],timeoutMs:1000,fixturePaths:[],cases}],requiredPaths:['consumer.cjs'],reviewRoles:[{key:'review',kind:'reviewer',purpose:'Actual consumer',requiredPaths:['consumer.cjs']}]}};
const proposal=id=>({occurrenceId:id,baselineVersion:'B',requirementIds:['R1'],reason:'Historical owner-request maps to current R1 with the same owner source; implementation repairs the actual BASE defect'});
const common={version:1,summary:'Independent source assessment',findings:[],assessedScope:[]};
function snapshot(id,kind,value,legacy=false){
 const files=[['README','same'],['consumer.cjs',value]].map(([path,text])=>({
  path,size:Buffer.byteLength(text),sha256:hash(text),mode:0o644,effectiveMode:0o600
 }));
 if(legacy)files.reverse();
 const payload={entries:files.length,bytes:files.reduce((n,f)=>n+f.size,0),files,directories:[],normalization:captureNormalization};
 const manifest={...payload,digest:hash(payload),passes:2};
 return {id,kind,work:'W',hash:hash(effective(manifest)),data:{manifest}};
}
function fixture(){
 const state={base:'B',candidate:'C',plan:'P',verification:'V',data:{contractsVersion:'K',requirementVersion:'R',selection:{review:'review'}}};
 const origin={id:'origin',work:'W',role:'planner',status:'UNUSABLE',data:JSON.stringify({stage:'planning',inputVersions:{candidate:null,base:'B',contracts:'oldK'}})};
 const judge={id:'judge',work:'W',role:'adjudicator',status:'COMPLETE',data:JSON.stringify({stage:'planning-adjudication',inputVersions:{base:'B',contracts:'K'},planProposal:plan})};
 const review={id:'review',work:'W',role:'reviewer',status:'COMPLETE',data:JSON.stringify({inputVersions:{candidate:'C'}})};
 const occurrence={id:'F',work:'W',output:'O',ordinal:0,data:JSON.stringify({finding:claim,launchId:'origin',role:'planner'})};
 const output={id:'O',launch:'origin',status:'unusable',raw:JSON.stringify({...common,findings:[claim]}),data:'{}'};
 const protocol={...common,planAccepted:true,acceptedPlan:plan,decisions:[{occurrenceId:'F',disposition:'upheld',reason:'Actual BASE defect',witnesses:['base:consumer.cjs']}],implementationCarries:[proposal('F')]};
 const judgeOutput={id:'JO',launch:'judge',status:'usable',raw:JSON.stringify(protocol),data:JSON.stringify({protocol})};
 const rows=new Map([['origin',origin],['judge',judge],['review',review]]),occurrences=new Map([['F',occurrence]]),outputs=new Map([['O',output]]);
 const versions=new Map([['B',snapshot('B','base','before')],['C',snapshot('C','candidate','after')],['P',{id:'P',kind:'plan',work:'W',hash:hash(plan),data:{plan,decisionLaunch:'judge',implementationCarries:[]}}],['R',{id:'R',kind:'requirements',work:'W',data:{requirements:plan.requirements,decisionLaunch:'judge'}}]]);
 let inputs=[],checks=true;const pending=[{id:'F',kind:'finding',state:'pending'}];
 const store={one(sql,...args){if(sql.includes('finding_occurrences')){const row=occurrences.get(args[0]);return row&&(!sql.includes('AND work=')||row.work===args[1])?row:undefined;}if(sql.includes('role_outputs'))return outputs.get(args[0]);if(sql.includes('role_launches')){const row=rows.get(args[0]);return row&&(!sql.includes('AND work=')||row.work===args[1])?row:undefined;}throw Error('Unexpected pure read: '+sql);},all(sql){if(sql.includes('role_outputs'))return[judgeOutput];if(sql.includes('check_runs'))return[{id:'pass'}];throw Error('Unexpected pure read: '+sql);}};
 const core=new ChangeCore({store,sourceImpacts:()=>inputs});core.row=()=>state;core.version=id=>{if(!versions.has(id))throw Error('Required immutable version absent');return versions.get(id);};core.pending=()=>pending;core.checksCurrent=()=>checks;
 return{core,state,origin,judge,review,occurrence,output,protocol,judgeOutput,rows,occurrences,outputs,versions,pending,setInputs:v=>inputs=v,setChecks:v=>checks=v,bind(){judgeOutput.raw=JSON.stringify(protocol);judgeOutput.data=JSON.stringify({protocol});const carries=core.acceptedImplementationCarries('W',plan,'judge',protocol);versions.get('P').data.implementationCarries=carries;return carries;}};
}
test('core-only assessment preserves unusable optional-null raw output and strict original parser',()=>{
 assert.doesNotThrow(()=>assertFindingCore(claim));assert.equal(parseRoleOutput(JSON.stringify({...common,findings:[claim]}),'reviewer').value,null);
 for(const patch of [{requirementId:null},{severity:'maybe'},{repair:null},{description:' '},{evidence:null},{evidence:['']}])assert.throws(()=>assertFindingCore({...claim,...patch}));
 assert.doesNotThrow(()=>assertFindingCore({...claim,reproduction:{unsupported:true},unrecognizedRawExtra:true}));
});
test('missing stored interpretation cannot supply retained carry authority',()=>{
 const f=fixture();f.bind();
 for(const data of ['{}','{"protocol":null}']){
  f.judgeOutput.data=data;
  assert.throws(()=>f.core.carriedBaseline('W',f.occurrence),/Original retained planning output/);
 }
});
test('one J-only strict carry field supports current requirement mapping and preserves role ownership',()=>{
 const f=fixture(),raw=JSON.stringify(f.protocol);assert.ok(parseRoleOutput(raw,'adjudicator').value);assert.ok(roleOutputSchema('adjudicator').properties.implementationCarries);assert.equal(roleOutputSchema('planner').properties.implementationCarries,undefined);
 for(const value of [null,[{...proposal('F'),requirementIds:[]}],[{...proposal('F'),baselineVersion:null}],[proposal('F'),proposal('F')],[{...proposal('F'),repaired:true}]])assert.equal(parseRoleOutput(JSON.stringify({...f.protocol,implementationCarries:value}),'adjudicator').value,null);
 assert.equal(parseRoleOutput(JSON.stringify({...common,implementationCarries:[proposal('F')]}),'reviewer').value,null);
});
test('same-W initial P/C/old-J origin and exact current plan/base/requirements are required',()=>{
 for(const [role,stage]of[['planner','planning'],['challenger','planning-challenge'],['adjudicator','planning-adjudication']]){const f=fixture();f.origin.role=role;f.origin.data=JSON.stringify({stage,inputVersions:{candidate:null,base:'B'}});const rows=f.bind();assert.equal(rows[0].historicalRequirementId,'owner-request');assert.deepEqual(rows[0].requirementIds,['R1']);assert.equal(f.output.status,'unusable');assert.equal(f.core.carriedBaseline('W',f.occurrence),'B');}
 const mutations=[f=>f.origin.work='OTHER',f=>f.occurrence.work='OTHER',f=>f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:'oldC',base:'B'}}),f=>f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:null}}),f=>f.origin.role='implementer',f=>f.protocol.implementationCarries[0].baselineVersion='C',f=>f.versions.get('B').work='OTHER',f=>f.versions.get('B').kind='candidate',f=>f.judge.status='UNUSABLE',f=>f.judge.data=JSON.stringify({stage:'review-adjudication',inputVersions:{base:'B',contracts:'K'}}),f=>f.protocol.implementationCarries[0].requirementIds=['unknown'],f=>f.protocol.planAccepted=false,f=>f.protocol.ownerDecisionRequired=['Missing owner scope'],f=>f.pending.length=0,f=>f.protocol.decisions[0].disposition='deferred'];
 for(const mutate of mutations){const f=fixture();mutate(f);assert.throws(()=>f.bind());}
 const self=fixture();self.occurrence.data=JSON.stringify({finding:claim,launchId:'judge',role:'adjudicator'});self.output.launch='judge';assert.throws(()=>self.bind());
});
test('carry refusal identifies the actual occurrence and failed binding without granting closure',()=>{
 const scenarios=[
  [f=>f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:'retained-C',base:'B'}}),/origin origin is not an initial BASE execution \(candidate="retained-C", base="B"\)/],
  [f=>f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:null}}),/candidate=null, base="unavailable"/],
  [f=>f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:null,base:null}}),/candidate=null, base=null/],
  [f=>f.origin.data=JSON.stringify({stage:'planning'}),/candidate="unavailable"/],
  [f=>f.origin.data=JSON.stringify({stage:'review',inputVersions:{candidate:null,base:'B'}}),/unsupported role\/stage \["planner","review"\]/],
  [f=>f.origin.role='implementer',/unsupported role\/stage \["implementer","planning"\]/],
  [f=>f.judge.data=JSON.stringify({stage:'review-adjudication',inputVersions:{base:'B',contracts:'K'}}),/judge judge does not bind the current planning stage, BASE and contracts/],
  [f=>f.judge.data=JSON.stringify({stage:'planning-adjudication',inputVersions:{base:'stale-B',contracts:'K'}}),/judge judge does not bind/],
  [f=>f.judge.data=JSON.stringify({stage:'planning-adjudication',inputVersions:{base:'B',contracts:'stale-K'}}),/judge judge does not bind/],
 ];
 for(const[mutate,reason]of scenarios){
  const f=fixture();mutate(f);const before=JSON.stringify({state:f.state,occurrence:f.occurrence,output:f.output,pending:f.pending});
  assert.throws(()=>f.bind(),error=>{
   assert.match(error.message,/occurrence F;/);assert.match(error.message,reason);
   assert.match(error.message,/No carry was accepted; obtain a supported independent disposition or retain the hold/);
   return true;
  });
  assert.equal(JSON.stringify({state:f.state,occurrence:f.occurrence,output:f.output,pending:f.pending}),before);
  assert.deepEqual(f.versions.get('P').data.implementationCarries,[]);
 }
 assert.equal(fixture().bind().length,1,'A genuine initial BASE observation retains its accepted mapping');
});
test('carry coverage refusal explains the actual mapping without requiring every plan requirement',()=>{
 const mixed=structuredClone(plan);
 mixed.requirements.push({id:'scope',text:'Only change the consumer',source:'owner'},{id:'baseline',text:'Observe original export before editing',source:'owner'});
 mixed.verification.checks.push({...structuredClone(plan.verification.checks[0]),id:'base-check',guaranteeIds:['baseline'],cases:[{...structuredClone(cases[0]),id:'base-case',guaranteeIds:['baseline']}]});
 mixed.verification.strategies=[
  {requirementId:'R1',kind:'consumer-cases',checkIds:['Ck']},
  {requirementId:'scope',kind:'manifest-scope-duty',allowedChangePaths:['consumer.cjs'],unchangedPaths:['check.cjs'],reviewKey:'review'},
  {requirementId:'baseline',kind:'base-execution-duty',checkId:'base-check',caseIds:['base-case'],reviewKey:'review'},
 ];
 const f=fixture(),before=JSON.stringify({state:f.state,occurrence:f.occurrence,output:f.output,pending:f.pending});
 assert.deepEqual(f.core.resolveImplementationCarry('W',proposal('F'),mixed,'judge').requirementIds,['R1'],'A genuine consumer mapping need not list unrelated scope or BASE requirements');
 for(const requirementIds of [['baseline'],['scope'],['baseline','scope']]){
  assert.throws(()=>f.core.resolveImplementationCarry('W',{...proposal('F'),requirementIds},mixed,'judge'),error=>{
   assert.match(error.message,/occurrence "F"/);assert.match(error.message,/no mapped requirement has a candidate consumer check/i);
   assert.match(error.message,/not every plan requirement/i);assert.match(error.message,/unrelated/i);assert.match(error.message,/proposed plan.*BASE/i);
   for(const id of requirementIds)assert.ok(error.message.includes(JSON.stringify(id)));return true;
  });
 }
 assert.equal(JSON.stringify({state:f.state,occurrence:f.occurrence,output:f.output,pending:f.pending}),before);
 assert.deepEqual(f.versions.get('P').data.implementationCarries,[]);
});
test('carry mapping diagnostics distinguish unknown IDs, absent strategies and incomplete coverage',()=>{
 const scenarios=[
  [[],structuredClone(plan),/requirementIds must be nonempty/],
  [['R1','R1'],structuredClone(plan),/duplicate mapped requirement "R1"/],
  [['foreign'],structuredClone(plan),/unknown current requirement "foreign"/],
  [['R1'],{...structuredClone(plan),verification:{...structuredClone(plan.verification),strategies:[]}},/mapped requirement "R1" has no verification strategy/],
  [['R1'],{...structuredClone(plan),verification:{...structuredClone(plan.verification),checks:[]}},/mapped requirement "R1" has no consumer check/],
  [['R1'],{...structuredClone(plan),verification:{...structuredClone(plan.verification),checks:[{...structuredClone(plan.verification.checks[0]),cases:[structuredClone(cases[0])]}]}},/plan coverage is incomplete: verification-cases-required: R1 lacks adverse/],
 ];
 for(const[requirementIds,selected,reason]of scenarios){
  const f=fixture(),before=JSON.stringify({state:f.state,occurrence:f.occurrence,output:f.output,pending:f.pending});
  assert.throws(()=>f.core.resolveImplementationCarry('W',{...proposal('F'),requirementIds},selected,'judge'),error=>{assert.match(error.message,/explicit current requirement mapping/);assert.match(error.message,/occurrence "F"/);assert.match(error.message,reason);return true;});
  assert.equal(JSON.stringify({state:f.state,occurrence:f.occurrence,output:f.output,pending:f.pending}),before);
 }
});
test('missing or downgraded captured3 receipts never fall back to a later-candidate ordinary repair',()=>{
 const later=()=>{const f=fixture();f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:'PRIOR-C',base:'B'}});f.versions.set('PRIOR-C',snapshot('PRIOR-C','candidate','earlier'));return f;};
 const control=later();assert.equal(control.core.repairedProof('W',control.occurrence,['pass']),true,'The adverse premise admits ordinary changed-candidate repair; same-candidate rejection cannot mask this test');
 for(const mutate of [record=>delete record.baselineBasis,record=>record.baselineBasis.version=2,(_record,f)=>f.versions.get('P').data.implementationCarries=[],(_record,f)=>{delete f.versions.get('P').data.implementationCarryProfile;f.versions.get('P').data.implementationCarries=[];const jd=JSON.parse(f.judge.data);delete jd.decisionCarry;delete jd.decisionCarryInput;f.judge.data=JSON.stringify(jd);}]){
  const f=later(),format={version:3,baselineVersion:'B',baseSourceIds:['base:consumer.cjs']},refs={version:3,occurrenceIds:['F'],diagnosisOccurrenceIds:[],pendingOrdinaryIndexes:[0],blockingOrdinaryIndexes:[0],retentionChoices:[]};
  const jd=JSON.parse(f.judge.data);f.judge.data=JSON.stringify({...jd,decisionCarryInput:{version:3},decisionCarry:format,decisionReferences:refs});
  delete f.protocol.implementationCarries;f.protocol.decisions[0]={...f.protocol.decisions[0],reason:proposal('F').reason,implementation:{kind:'assign-to-plan',baselineVersion:'B',requirementIds:['R1'],baseSourceIds:['base:consumer.cjs']}};
  f.judgeOutput.raw=JSON.stringify(f.protocol);f.judgeOutput.data=JSON.stringify({protocol:f.protocol});
  const record={...proposal('F'),baseSourceIds:['base:consumer.cjs'],baselineBasis:{version:1,sources:[],fingerprint:'untrusted-fixture-proof'}};
  Object.assign(f.versions.get('P').data,{implementationCarryProfile:format,implementationCarries:[record]});mutate(record,f);
  assert.throws(()=>f.core.repairedProof('W',f.occurrence,['pass']),/original BASE receipt missing|members differ|Original retained planning output/);
 }
});
test('every pending duplicate needs its own valid explicit current-J chain and mapping',()=>{
 const setup=()=>{const f=fixture(),duplicate={...f.occurrence,id:'D',ordinal:1};f.occurrences.set('D',duplicate);f.pending.push({id:'D',kind:'finding',state:'pending'});f.protocol.implementationCarries.push(proposal('D'));f.protocol.decisions.push({occurrenceId:'D',disposition:'equivalent',equivalentTo:'F',reason:'Same observed consumer defect',witnesses:['base:consumer.cjs']});return f;};
 const f=setup();assert.equal(f.bind().length,2);assert.doesNotThrow(()=>f.core.acceptedAmendments('W',plan,'judge',new Set(['F','D'])));
 for(const mutation of[g=>g.protocol.implementationCarries.pop(),g=>g.protocol.decisions[1].equivalentTo='foreign',g=>{g.protocol.decisions[0]={...g.protocol.decisions[0],disposition:'equivalent',equivalentTo:'D'};},g=>g.protocol.decisions[0].resolution='repaired',g=>g.protocol.decisions[1].disposition='unresolved',g=>g.protocol.implementationCarries[1].requirementIds=[]]){const g=setup();mutation(g);assert.throws(()=>{g.bind();g.core.acceptedAmendments('W',plan,'judge',new Set(g.protocol.implementationCarries.map(c=>c.occurrenceId)));});}
});
test('carry never exempts unknown planning holds or failed checks and is not implicit for ordinary upheld findings',()=>{
 const f=fixture();assert.throws(()=>f.core.acceptedAmendments('W',plan,'judge'),/unaccounted/);
 for(const kind of ['diagnostic','raw-findings-incomplete','interrupted-producer','check']){const g=fixture();g.pending.push({id:'other',kind,state:'pending'});g.bind();assert.throws(()=>g.core.acceptedAmendments('W',plan,'judge',new Set(['F'])),/unaccounted/);}
});
test('BASE closure needs retained current carry, changed candidate, checks and fresh review; explanation provenance is retained',()=>{
 const f=fixture();const record=f.bind()[0],before=JSON.stringify(f.output);assert.equal(f.core.repairedProof('W',f.occurrence,['pass']),true);f.setInputs([{input_id:'later',revision:1,source:'explained-source',data:{effectHold:false}}]);assert.equal(f.core.repairedProof('W',f.occurrence,['pass']),true);assert.equal(record.sourceInputFingerprint,hash([]));assert.equal(JSON.stringify(f.output),before);
 for(const mutate of[g=>g.versions.get('P').data.implementationCarries=[],g=>g.versions.get('P').data.implementationCarries[0].baselineHash='wrong',g=>g.state.data.contractsVersion='newK',g=>g.versions.get('R').data.requirements=[{id:'changed'}],g=>g.versions.get('R').data.decisionLaunch='another-planning-J',g=>g.versions.set('C',snapshot('C','candidate','before')),g=>g.state.candidate=null,g=>g.setChecks(false),g=>g.state.data.selection={},g=>g.review.status='UNUSABLE',g=>g.review.data=JSON.stringify({inputVersions:{candidate:'oldC'}})]){const g=fixture();g.bind();mutate(g);assert.throws(()=>g.core.repairedProof('W',g.occurrence,['pass']));}
 const g=fixture();g.bind();assert.throws(()=>g.core.repairedProof('W',g.occurrence,['invented-check']));
});

for(const basis of ['base','candidate'])test('repair needs an effective change from the original '+basis+' even across capture order changes',()=>{
 const f=fixture(),old=basis==='base'?'B':'PRIOR-C';
 f.versions.set(old,snapshot(old,basis,'before',true));
 if(basis==='base')f.bind();
 else f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:old,base:'B'}});
 const prove=()=>f.core.repairedProof('W',f.occurrence,['pass']);
 assert.equal(prove(),true);
 f.versions.set('C',snapshot('C','candidate','before'));
 assert.notEqual(f.versions.get(old).hash,f.versions.get('C').hash);
 assert.throws(prove,/changed candidate content/);
 f.versions.set('C',snapshot('C','candidate','after'));
 f.versions.get('C').data.manifest.files[0].sha256=hash('damaged');
 assert.throws(prove,/manifest/);
 f.versions.set('C',snapshot('C','candidate','after'));
 assert.equal(prove(),true);
});

test('repair closure needs bare current-check identity while allowing supplementary case observations',()=>{
 for(const refs of [['pass'],['pass','pass:case']]){const f=fixture();f.bind();assert.equal(f.core.repairedProof('W',f.occurrence,refs),true);}
 for(const refs of [['pass:case'],['logical-check'],['case'],['check:pass'],['invented-check']]){const f=fixture();f.bind();assert.throws(()=>f.core.repairedProof('W',f.occurrence,refs),/actual current-check witness/);}
});

test('planning refusal lists actual omitted obligations without inferring duplicate carries',()=>{
 const f=fixture();f.pending.push(...Array.from({length:31},(_,i)=>({id:'uncarried-'+i,kind:i===30?'diagnostic':'finding',state:'pending',disposition:i<26?'equivalent':'upheld'})));
 const before=structuredClone(f.pending);
 assert.throws(()=>f.core.acceptedAmendments('W',plan,'judge',new Set(['F'])),error=>{
  assert.match(error.message,/Producer completion is not plan adoption/);
  const details=JSON.parse(error.message.slice(error.message.indexOf('{'),error.message.indexOf('}. Producer')+1));
  assert.equal(details.total,31);assert.equal(details.omitted,15);assert.equal(details.obligations.length,16);
  assert.deepEqual(details.obligations.map(o=>o.id),before.slice(1,17).map(o=>o.id));
  assert.ok(details.obligations.every(o=>o.kind==='finding'&&o.disposition==='equivalent'&&o.missing.includes('explicit BASE')));
  assert.ok(!error.message.includes('uncarried-16'));return true;
 });
 assert.deepEqual(f.pending,before);
 const g=fixture();g.pending.push({id:'failed-check',kind:'check',state:'pending'},{id:'unknown-producer',kind:'interrupted-producer',state:'pending'});
 assert.throws(()=>g.core.acceptedAmendments('W',plan,'judge',new Set(['F'])),/failed-check.*eligible check amendment.*unknown-producer.*required diagnosis or recovery/);
});

test('explicit groups derive identical per-member current proofs without rewriting the wire protocol',()=>{
 const f=fixture(),duplicate={...f.occurrence,id:'D',ordinal:1};f.occurrences.set('D',duplicate);f.pending.push({id:'D',kind:'finding',state:'pending'});
 f.protocol.decisions.push({occurrenceId:'D',disposition:'equivalent',equivalentTo:'F',reason:'Same observed defect',witnesses:['base:consumer.cjs']});
 delete f.protocol.implementationCarries;const {occurrenceId,...shared}=proposal('F');f.protocol.implementationCarryGroups=[{occurrenceIds:['F','D'],...shared}];
 const raw=JSON.stringify(f.protocol);assert.ok(parseRoleOutput(raw,'adjudicator').value);assert.equal(f.bind().length,2);assert.equal(f.core.carriedBaseline('W',duplicate),'B');
 assert.equal(JSON.stringify(f.protocol),raw);assert.equal(f.protocol.implementationCarries,undefined);
 f.protocol.implementationCarryGroups[0].occurrenceIds.pop();f.judgeOutput.data=JSON.stringify({protocol:f.protocol});assert.throws(()=>f.core.carriedBaseline('W',duplicate),/retained/);
});
test('groups reject overlaps, empty/foreign members and aggregate or expanded-size amplification',async()=>{
 const {implementationCarryProposals:expand}=await import('../../dist/workflow/protocol.js'),{occurrenceId,...shared}=proposal('F');
 for(const groups of [[{occurrenceIds:[],...shared}],[{occurrenceIds:['F','F'],...shared}],[{occurrenceIds:['F'],...shared},{occurrenceIds:['F'],...shared}],[{occurrenceIds:['F'],...shared,reason:''}]])assert.throws(()=>expand({implementationCarryGroups:groups}));
 assert.throws(()=>expand({implementationCarries:[proposal('F')],implementationCarryGroups:[{occurrenceIds:['F'],...shared}]}),/unique/);
 assert.throws(()=>expand({implementationCarryGroups:[{occurrenceIds:Array.from({length:1024},(_,i)=>'f'+i),...shared,reason:'x',requirementIds:['R']},{occurrenceIds:['overflow'],...shared,reason:'x',requirementIds:['R']}]}),/1024/);
 assert.throws(()=>expand({implementationCarryGroups:[{occurrenceIds:['A','B','C','D','E'],...shared,reason:'x'.repeat(32768)}]}),/128KiB/);
 const f=fixture();delete f.protocol.implementationCarries;f.protocol.implementationCarryGroups=[{occurrenceIds:['unknown'],...shared}];f.protocol.decisions.push({occurrenceId:'unknown',disposition:'upheld',reason:'No actual origin',witnesses:['base:consumer.cjs']});assert.throws(()=>f.bind(),/actual still-pending/);
});

test('captured group domains exclude synthetic and unknown identities without selecting judgments',()=>{
 const f=fixture(),{occurrenceId,...shared}=proposal('F'),constraints={decisionReferences:{version:1,occurrenceIds:['F','diagnosis'],diagnosisOccurrenceIds:['diagnosis']}};
 delete f.protocol.implementationCarries;f.protocol.implementationCarryGroups=[{occurrenceIds:['F'],...shared}];
 assert.ok(parseRoleOutput(JSON.stringify(f.protocol),'adjudicator',[],constraints).value);
 const schema=roleOutputSchema('adjudicator','planning-adjudication',[],constraints);
 assert.deepEqual(schema.properties.implementationCarryGroups.items.properties.occurrenceIds.items.enum,['F']);
 for(const id of ['diagnosis','unknown']){f.protocol.implementationCarryGroups[0].occurrenceIds=[id];assert.equal(parseRoleOutput(JSON.stringify(f.protocol),'adjudicator',[],constraints).value,null);}
 assert.equal(roleOutputSchema('adjudicator','review-adjudication').properties.implementationCarryGroups,undefined);
 assert.equal(roleOutputSchema('planner').properties.implementationCarryGroups,undefined);
});

const localFormat={decisionCarry:{version:1}};
function decisionLocal(f){
 const carries=f.protocol.implementationCarries;delete f.protocol.implementationCarries;
 for(const decision of f.protocol.decisions){const carry=carries.find(c=>c.occurrenceId===decision.occurrenceId);if(carry){decision.reason=carry.reason;decision.implementationCarry={baselineVersion:carry.baselineVersion,requirementIds:[...carry.requirementIds]};}}
 f.judge.data=JSON.stringify({...JSON.parse(f.judge.data),decisionCarry:{version:1}});return f;
}
test('decision-local format requires explicit original capture and keeps legacy grammar closed',()=>{
 const f=decisionLocal(fixture()),raw=JSON.stringify(f.protocol);
 assert.ok(parseRoleOutput(raw,'adjudicator',[],localFormat).value);
 assert.equal(parseRoleOutput(raw,'adjudicator').value,null,'No retroactive interpretation of old unknown keys');
 assert.equal(parseRoleOutput(JSON.stringify(fixture().protocol),'adjudicator',[],localFormat).value,null,'Fresh schema and parser both exclude old arrays');
 const fresh=roleOutputSchema('adjudicator','planning-adjudication',[],localFormat);
 assert.ok(fresh.properties.decisions.items.properties.implementationCarry);assert.equal(fresh.properties.implementationCarries,undefined);assert.equal(fresh.properties.implementationCarryGroups,undefined);
 assert.equal(roleOutputSchema('adjudicator').properties.decisions.items.properties.implementationCarry,undefined);
 for(const context of [{stage:'review-adjudication',decisionCarry:{version:1}},{stage:'planning-adjudication',decisionCarry:{version:2}},{stage:'planning-adjudication',decisionCarry:null},{stage:'planning-adjudication',decisionCarry:{version:1,extra:true}}])assert.throws(()=>planningDecisionCarry('adjudicator',context));
 assert.throws(()=>roleOutputSchema('adjudicator','review-adjudication',[],localFormat));
 assert.throws(()=>planningDecisionCarry('reviewer',{stage:'planning-adjudication',decisionCarry:{version:1}}));
 assert.equal(planningDecisionCarry('adjudicator',{stage:'planning-adjudication'}),undefined);
});
test('decision-local carry is explicit for each duplicate and re-derives unchanged original host proofs',()=>{
 const f=fixture();f.occurrences.set('D',{...f.occurrence,id:'D',ordinal:1});f.pending.push({id:'D',kind:'finding',state:'pending'});
 f.protocol.decisions.push({occurrenceId:'D',disposition:'equivalent',equivalentTo:'F',reason:'Same BASE defect with independently assessed mapping',witnesses:['base:consumer.cjs']});f.protocol.implementationCarries.push(proposal('D'));decisionLocal(f);
 const raw=JSON.stringify(f.protocol),carried=f.bind();assert.equal(carried.length,2);assert.deepEqual(carried.map(c=>c.occurrenceId),['F','D']);assert.equal(f.core.carriedBaseline('W',f.occurrences.get('D')),'B');assert.equal(JSON.stringify(f.protocol),raw);
 assert.deepEqual(f.core.acceptedAmendments('W',plan,'judge',new Set(carried.map(c=>c.occurrenceId))),[]);
 delete f.protocol.decisions[1].implementationCarry;const partial=f.bind();assert.equal(partial.length,1);assert.throws(()=>f.core.acceptedAmendments('W',plan,'judge',new Set(partial.map(c=>c.occurrenceId))),/unaccounted/);
 delete f.judge.data;f.judge.data=JSON.stringify({stage:'planning-adjudication',inputVersions:{base:'B',contracts:'K'}});assert.throws(()=>f.bind(),/captured format/);
});
test('all explicit carry forms share member/expansion bounds without coalescing overlap',()=>{
 const f=decisionLocal(fixture()),format=localFormat.decisionCarry;
 assert.throws(()=>implementationCarryProposals({...f.protocol,implementationCarries:[proposal('F')]},format),/unique members/);
 assert.throws(()=>implementationCarryProposals({...f.protocol,implementationCarryGroups:[{...proposal('F'),occurrenceIds:['F']}]},format));
 const make=(count,reason='mapping')=>({decisions:Array.from({length:count},(_,i)=>({occurrenceId:'F'+i,disposition:'upheld',reason,witnesses:[],implementationCarry:{baselineVersion:'B',requirementIds:['R1']}}))});
 assert.equal(implementationCarryProposals(make(1024),format).length,1024);assert.throws(()=>implementationCarryProposals(make(1025),format),/bounded array/);
 assert.throws(()=>implementationCarryProposals(make(5,'x'.repeat(30000)),format),/128KiB/);
 assert.throws(()=>implementationCarryProposals(f.protocol),/captured format/);
 for(const patch of [{resolution:'repaired'},{resolution:'diagnosed'},{disposition:'rejected'},{disposition:'deferred'},{implementationCarry:null},{implementationCarry:{baselineVersion:'B',requirementIds:[]}}]){
  const body=structuredClone(f.protocol);Object.assign(body.decisions[0],patch);assert.equal(parseRoleOutput(JSON.stringify(body),'adjudicator',[],localFormat).value,null);
 }
 for(const mutate of [f=>f.protocol.decisions[0].implementationCarry.baselineVersion='C',f=>f.protocol.decisions[0].implementationCarry.requirementIds=['unknown'],f=>f.origin.data=JSON.stringify({stage:'planning',inputVersions:{candidate:'oldC',base:'B'}}),f=>f.protocol.planAccepted=false]){const bad=decisionLocal(fixture());mutate(bad);assert.throws(()=>bad.bind());}
});

test('retired scoped profile metadata and markers cannot become ordinary plan or carry authority',()=>{
 for(const key of ['planningAssessment','planningIntegration','planningIntegrationInput','planningAssessmentConclusions','planningOutputContract']){
  const f=fixture(),raw=f.judgeOutput.raw;f.bind();f.judge.data=JSON.stringify({...JSON.parse(f.judge.data),[key]:{version:1}});
  assert.throws(()=>f.core.acceptedPlanningProposal('W','judge',f.protocol),/Unsupported retired planning profile/);assert.throws(()=>f.core.carriedBaseline('W',f.occurrence));assert.equal(f.judgeOutput.raw,raw);
  assert.equal(parseRoleOutput(raw,'adjudicator',[],{[key]:{version:1}}).value,null);assert.throws(()=>roleOutputSchema('adjudicator','planning-adjudication',[],{[key]:{version:1}}),/Unsupported retired planning profile/);
 }
 for(const key of ['assessment','integration']){const f=fixture();assert.equal(parseRoleOutput(JSON.stringify({...f.protocol,[key]:{version:1}}),'adjudicator').value,null);assert.throws(()=>f.core.acceptedPlanningProposal('W','judge',{...f.protocol,[key]:{version:1}}),/Unsupported retired planning output/);}
});
