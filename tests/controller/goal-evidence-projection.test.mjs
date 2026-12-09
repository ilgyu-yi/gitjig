import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../dist/controller/store.js';
import {goalEvidenceProjection,captureGoalEvidence,goalEvidenceAdmission,goalCompletionReviewInput,assertGoalCompletionReviewInput} from '../../dist/controller/goal-evidence.js';
import {Goals} from '../../dist/controller/goals.js';
import {hash} from '../../dist/controller/change-files.js';

// Controlled retained ledgers exercise the presentation boundary, not procedure standing.
function fixture(t){
 const s=new Store(':memory:');t.after(()=>s.close());
 s.run('INSERT INTO sources VALUES(?,?,?,?)','source',null,'{}','Keep the original task requirement');
 s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)','W',null,'source',null,'W','DELIVERED',1,1,null,'{}');
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','run','W',1,1,'SETTLED','owned','consumed','{}');
 const version=(id,kind,data)=>s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',id,'W',kind,null,null,'digest-'+id,JSON.stringify(data));
 version('base','base',{});version('candidate','candidate',{delta:{files:[{path:'consumer.cjs',before:'old',after:'new'}]}});version('plan','plan',{plan:{requirements:[{id:'R',description:'Actual requirement'}]}});version('verification','verification',{verification:{checks:[{id:'check'}]}});
 s.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)','receipt','W','run','candidate','verification','check','pass',JSON.stringify({purpose:'candidate',boundVersions:{base:'base',candidate:'candidate'},cleanup:'removed',caseDescriptor:{cases:[{id:'healthy',declaration:{expected:{kind:'value',value:3}}}]},parsed:{value:{cases:[{id:'healthy',observed:{kind:'value',value:3}}],assertions:[{id:'A',passed:true}]}},actual:{exitCode:0,stdout:'raw native diagnostic',stderr:''}}));
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','review','W','run','reviewer',1,'COMPLETE','consumed',JSON.stringify({stage:'fresh-review',reviewKey:'independent',cleanup:'removed',inputVersions:{candidate:'candidate'},planProposal:'Historical duplicated prompt'.repeat(10000)}));
 s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)','output','review','original raw','usable',JSON.stringify({protocol:{verdict:'clear',findings:[],verificationDecisions:[{requirementId:'R',verdict:'satisfied',witnessIds:['receipt']}]},terminal:'completed'}));
 const body={workId:'W',epoch:1,phase:'REVIEW_READY',reviewReady:true,launches:[{data:{planProposal:'repeat'.repeat(30000)}}],checks:[],occurrences:[],dispositions:[],versions:[]};
 const source={goal:'G',criteria:['Actual result'],author:{},links:[{id:'assignment',work:'W',state:'COMPLETE',data:JSON.stringify({source:{runId:'author'},result:body,resultId:'result'})}],results:[{id:'result',conversation:'child',work:'W',data:JSON.stringify({assignmentId:'assignment',publicationHash:'originalhash',result:body})}],operations:[],findings:[]};
 const evidence={workId:'W',epoch:1,generation:1,versions:{base:'base',candidate:'candidate',plan:'plan',verification:'verification',requirements:null,contracts:'base'},checkIds:['receipt'],reviewLaunchIds:['review'],fingerprint:'actual-selection-premise'};
 return{s,source,evidence};
}
test('goal presentation avoids historical body duplication while retaining selected expected/observed/review evidence',t=>{
 const {s,source,evidence}=fixture(t),before=JSON.stringify(source),value=goalEvidenceProjection(s,source,[evidence]);assert.equal(JSON.stringify(source),before);
 assert.ok(Buffer.byteLength(before)>256*1024);assert.ok(Buffer.byteLength(JSON.stringify(value))<32*1024);
 assert.equal(value.links[0].data.result,undefined);assert.equal(value.results[0].result.launches,undefined);assert.equal(value.results[0].publicationHash,'originalhash');
 const selected=value.governed[0];assert.equal(selected.ownerRequest,'Keep the original task requirement');assert.equal(selected.checks[0].data.caseDescriptor.cases[0].declaration.expected.value,3);assert.equal(selected.checks[0].data.parsed.value.cases[0].observed.value,3);assert.equal(selected.checks[0].data.cleanup,'removed');
 assert.equal(selected.reviews[0].outputs[0].protocol.verdict,'clear');assert.equal(selected.reviews[0].outputs[0].protocol.verificationDecisions[0].witnessIds[0],'receipt');assert.equal(selected.reviews[0].planProposal,undefined);
});
test('linked ordinary observation reaches the capsule once without explicit IDs and deduplicates only exact original publications',t=>{
 const {s,source}=fixture(t),body={conversationId:'child',workId:'W',runId:'run',status:'delivered',cleanup:'removed',coordinatorReport:{kind:'ordinary-coordinator-report/v1',state:'delivered',text:[{type:'text',text:'ACTUAL_ORIGINAL_CHILD_OBSERVATION'}]}};
 const link={id:'ordinary',target:'child',work:'W',state:'COMPLETE',data:JSON.stringify({operation:'investigate',resultId:'ordinary-result',result:body})};
 source.links=[link];source.results=[];
 const once=goalEvidenceProjection(s,source,[]);assert.deepEqual(once.links[0].data.result,body);assert.equal(JSON.stringify(once).split('ACTUAL_ORIGINAL_CHILD_OBSERVATION').length-1,1);
 const publication={id:'ordinary-result',conversation:'child',work:'W',data:JSON.stringify({assignmentId:'ordinary',result:body})};source.results=[publication];
 const duplicate=goalEvidenceProjection(s,source,[]);assert.equal(duplicate.links[0].data.result,undefined);assert.equal(JSON.stringify(duplicate).split('ACTUAL_ORIGINAL_CHILD_OBSERVATION').length-1,1);
 for(const changed of [{...publication,id:'other'},{...publication,conversation:'foreign'},{...publication,work:'foreign'},
  {...publication,data:JSON.stringify({assignmentId:'foreign',result:body})},{...publication,data:JSON.stringify({assignmentId:'ordinary',result:{...body,cleanup:'quarantined'}})}]){
  source.results=[changed];assert.deepEqual(goalEvidenceProjection(s,source,[]).links[0].data.result,body,'A mismatched canonical row cannot erase the original linked observation');
 }
});
test('missing selected records refuse and changed necessary facts change the frozen presentation',t=>{
 const {s,source,evidence}=fixture(t);assert.throws(()=>goalEvidenceProjection(s,source,[{...evidence,checkIds:['foreign']}]),/unavailable/);
 const first=JSON.stringify(goalEvidenceProjection(s,source,[evidence]));const row=s.one('SELECT data FROM check_runs WHERE id=?','receipt'),data=JSON.parse(row.data);data.cleanup='quarantined-owned';data.parsed={issues:['Unavailable native assertion']};s.run('UPDATE check_runs SET status=?,data=? WHERE id=?','unavailable',JSON.stringify(data),'receipt');
 const second=goalEvidenceProjection(s,source,[evidence]);assert.notEqual(JSON.stringify(second),first);assert.equal(second.governed[0].checks[0].status,'unavailable');assert.equal(second.governed[0].checks[0].data.cleanup,'quarantined-owned');assert.deepEqual(second.governed[0].checks[0].data.parsed.issues,['Unavailable native assertion']);
});
test('mixed capsule preserves base observation, scope predicate and independent adjudication without relabeling them candidate success',t=>{
 const {s,source,evidence}=fixture(t);
 s.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)','baseline','W','run','base','verification','base-check','baseline-observed',JSON.stringify({purpose:'baseline',target:{kind:'base',versionId:'base',digest:'original-base'},cleanup:'removed',caseDescriptor:{cases:[{id:'baseline-failure',declaration:{expected:{kind:'exception',value:'original defect'}}}]},parsed:{value:{cases:[{id:'baseline-failure',observed:{kind:'exception',value:'original defect'}}]}},actual:{exitCode:0}}));
 const scope={actual:{satisfied:true},adverse:{satisfied:false},baseDigest:'base',candidateDigest:'candidate',predicateVersion:1};s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','scope','W','scope-evidence',null,null,'scope-digest',JSON.stringify({evidence:scope}));
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','judge','W','run','adjudicator',1,'COMPLETE','consumed',JSON.stringify({stage:'review-adjudication',cleanup:'removed',inputVersions:{candidate:'candidate'}}));
 s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)','judge-output','judge','retained raw','usable',JSON.stringify({protocol:{verdict:'accept',verificationDecisions:[{requirementId:'scope-R',verdict:'satisfied',witnessIds:['scope','review']}]}}));
 const selected={digest:'mixed-digest',requirements:[{requirementId:'base-R',strategyDigest:'base-strategy',kind:'base-execution-duty',reviewKey:'independent',witnessIds:['baseline'],reviews:[{launchId:'review',decision:{verdict:'satisfied'}}]},{requirementId:'scope-R',strategyDigest:'scope-strategy',kind:'manifest-scope-duty',reviewKey:'independent',witnessIds:['scope'],reviews:[{launchId:'review',decision:{verdict:'satisfied'}}]}],adjudication:{launchId:'judge',decisions:[{requirementId:'scope-R',witnessIds:['scope','review'],verdict:'satisfied'}]}};
 const mixed={...evidence,verificationStrategyDigest:selected.digest},value=goalEvidenceProjection(s,source,[mixed],new Map([['W',selected]])).governed[0];
 assert.equal(value.checks.find(check=>check.id==='baseline').status,'baseline-observed');assert.equal(value.checks.find(check=>check.id==='baseline').data.target.kind,'base');assert.deepEqual(value.verificationEvidence.scopeWitnesses[0].evidence,scope);assert.equal(value.verificationEvidence.digest,'mixed-digest');assert.equal(value.reviews.find(review=>review.id==='judge').role,'adjudicator');assert.equal(value.reviews.filter(review=>review.id==='review').length,1);
});
test('mixed digest without exact authoritative witness selection cannot fall back to a legacy capsule',t=>{
 const {s,source,evidence}=fixture(t);assert.throws(()=>goalEvidenceProjection(s,source,[{...evidence,verificationStrategyDigest:'mixed'}]),/selection unavailable/);
});
function declaredSnapshotGoal(s) {
 s.run('INSERT INTO conversations VALUES(?,?,?,?,?)','C',null,null,1,'IDLE');
 s.run('INSERT INTO goals VALUES(?,?,?,?,?)','G','C',1,'REVIEWING',JSON.stringify({endpoint:'response',objective:'Retain selected original evidence',criteria:['Original evidence remains exact']}));
}
test('original final snapshot guard refuses selected role-output and effect-receipt drift, including appended receipts',t=>{
 const {s,source,evidence}=fixture(t);declaredSnapshotGoal(s);
 s.run('INSERT INTO effect_targets VALUES(?,?,?)','target',null,'{}');s.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)','grant','W','target',1,'{}');s.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)','operation','W','target','grant','CONFIRMED','{}');s.run('INSERT INTO effect_receipts VALUES(?,?,?,?)','native','operation','readback',JSON.stringify({observed:'actual endpoint A'}));source.operations=[s.one('SELECT * FROM effect_operations WHERE id=?','operation')];
 const g=new Goals({store:s,assertEvidence:()=>{}});g.evidenceSource=()=>source;const snapshot=captureGoalEvidence(s,source,[evidence]);
 const assertCurrent=()=>g.assertSnapshot({goal:'G'},hash(source),[evidence],snapshot.selectedSourceHash);assert.doesNotThrow(assertCurrent);
 const receipt=s.one('SELECT data FROM effect_receipts WHERE id=?','native');s.run('UPDATE effect_receipts SET data=? WHERE id=?',JSON.stringify({observed:'different endpoint B'}),'native');assert.throws(assertCurrent,/selected evidence sources changed/);s.run('UPDATE effect_receipts SET data=? WHERE id=?',receipt.data,'native');
 const output=s.one('SELECT data FROM role_outputs WHERE id=?','output');s.run('UPDATE role_outputs SET data=? WHERE id=?',JSON.stringify({protocol:{verdict:'findings',findings:[{description:'new actual finding'}]}}),'output');assert.throws(assertCurrent,/selected evidence sources changed/);s.run('UPDATE role_outputs SET data=? WHERE id=?',output.data,'output');
 s.run('INSERT INTO effect_receipts VALUES(?,?,?,?)','later','operation','reconciliation','{}');assert.throws(assertCurrent,/selected evidence sources changed/);s.run('DELETE FROM effect_receipts WHERE id=?','later');assert.doesNotThrow(assertCurrent);
});
test('unrelated retained rows do not invalidate the selected private proof and new review proof cannot downgrade to legacy',t=>{
 const {s,source,evidence}=fixture(t);declaredSnapshotGoal(s);const g=new Goals({store:s,assertEvidence:()=>{}});g.evidenceSource=()=>source;const proof=captureGoalEvidence(s,source,[evidence]);
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','unselected','W','run','reviewer',1,'COMPLETE','consumed','{}');s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)','unselected-output','unselected','unrelated','usable','{}');
 assert.doesNotThrow(()=>g.assertSnapshot({goal:'G'},hash(source),[evidence],proof.selectedSourceHash));
 assert.throws(()=>g.assertReviewSnapshot({goal:'G'},{evidenceVersion:2,sourceHash:hash(source),governed:[evidence]}),/proof unavailable/);
 const current={sourceHash:hash(source),selectedSourceHash:proof.selectedSourceHash,value:proof.value};
 assert.throws(()=>g.assertReviewSnapshot({goal:'G'},{sourceHash:hash(source),governed:[evidence],evidence:hash(current)}),/Legacy goal evidence proof unavailable/);
 assert.doesNotThrow(()=>g.assertReviewSnapshot({goal:'G'},{sourceHash:hash(source),governed:[evidence],evidence:hash({...source,governed:[evidence]})}));
});

test('retained source proposals preserve the original goal source and selected final guard',t=>{
 // Controlled retained records; exercise the real goal source/guard, not procedure standing.
 const {s,evidence}=fixture(t),view={directionRevision:0,projectId:null,generation:1,workId:'W'};
 s.run('INSERT INTO conversations VALUES(?,?,?,?,?)','C',null,null,1,'IDLE');
 s.run('INSERT INTO goals VALUES(?,?,?,?,?)','G','C',1,'PENDING_REVIEW',JSON.stringify({endpoint:'response',objective:'Original intent',criteria:['Original selected result'],projectId:null,expectedDirection:0,findings:[]}));
 s.run('INSERT INTO conversation_inputs VALUES(?,?,?,?,?,?,?,?,?)','input','C',1,'W','source','CONSUMED','idle','Original intent','{}');
 const author={id:'author',goal:'G',run:'run',revision:1,data:JSON.stringify({identity:{generation:1,workId:'W'},result:{answer:{state:'delivered'}}})};
 s.run('INSERT INTO goal_attempts VALUES(?,?,?,?,?,?,?,?,?,?)',author.id,'G',1,'author','C','input','run','COMPLETE',1,author.data);
 const g=new Goals({store:s,interactions:{inspect:()=>view},assertEvidence:()=>{}});
 const source=g.evidenceSource(author),proof=captureGoalEvidence(s,source,[evidence]);
 const count=s.one('SELECT count(*) AS n FROM change_versions').n;
 s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','proposal','W','source-snapshot-proposal','candidate',null,'private-artifact-digest',JSON.stringify({publicationConsent:'unconfirmed'}));
 assert.equal(s.one('SELECT count(*) AS n FROM change_versions').n,count+1,'retained history honestly grows');
 assert.deepEqual(g.evidenceSource(author),source);
 assert.deepEqual(captureGoalEvidence(s,g.evidenceSource(author),[evidence]),proof);
 assert.doesNotThrow(()=>g.assertSnapshot(author,hash(source),[evidence],proof.selectedSourceHash));
 s.run('UPDATE change_versions SET hash=? WHERE id=?','changed-selected-candidate','candidate');
 assert.throws(()=>g.assertSnapshot(author,hash(source),[evidence],proof.selectedSourceHash),/selected evidence sources changed/);
});

function directoryFixture(s,{count=2089,changed=false}={}){
 const before=Array.from({length:count},(_,i)=>'node_modules/maintained-dependency-'+String(i).padStart(4,'0')+'/lib/runtime/types');
 const after=changed?[...before.slice(1),'src/new-runtime']:before.slice();
 const base=s.one('SELECT data FROM change_versions WHERE id=?','base'),candidate=s.one('SELECT data FROM change_versions WHERE id=?','candidate');
 const b=JSON.parse(base.data),c=JSON.parse(candidate.data),fileChanges=c.delta.files;
 s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify({...b,manifest:{directories:before.map(path=>({path,effectiveMode:448}))}}),'base');
 s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)','C1','W','candidate','base',null,'retained-C1',JSON.stringify({manifest:{directories:[{path:'only-in-C1',effectiveMode:448}]}}));
 const delta={...c.delta,directories:{before,after},dependencyLinks:{before:[{path:'dependency',target:'old'}],after:[{path:'dependency',target:'new'}]},unknownEvidence:{literal:'Preserve this original unknown delta fact'}};
 s.run('UPDATE change_versions SET predecessor=?,data=? WHERE id=?','C1',JSON.stringify({...c,manifest:{directories:after.map(path=>({path,effectiveMode:448}))},delta}),'candidate');
 return{before,after,delta,fileChanges};
}
test('fresh Goal capsule lists complete directory changes against BASE while retaining every other selected fact and source proof',t=>{
 const {s,source,evidence}=fixture(t),dirs=directoryFixture(s,{changed:true});
 const original=captureGoalEvidence(s,source,[evidence]),fresh=captureGoalEvidence(s,source,[evidence],new Map(),3);
 assert.equal(fresh.value.evidencePresentation.version,3);assert.equal(fresh.selectedSourceHash,original.selectedSourceHash,'Presentation never replaces the full original selected-row fingerprint');
 const before=original.value.governed[0],after=fresh.value.governed[0],oldCandidate=before.selectedVersions.find(row=>row.id==='candidate'),newCandidate=after.selectedVersions.find(row=>row.id==='candidate');
 assert.equal(newCandidate.predecessor,'C1');assert.deepEqual(oldCandidate.delta.directories,{before:dirs.before,after:dirs.after},'Older capsule2 retains literal inventories');
 assert.deepEqual(newCandidate.delta.directories,{kind:'complete-directory-changes/v1',before:{count:dirs.before.length,sha256:hash(dirs.before)},after:{count:dirs.after.length,sha256:hash(dirs.after)},added:['src/new-runtime'],removed:[dirs.before[0]]});
 assert.deepEqual(newCandidate.delta.files,dirs.fileChanges);assert.deepEqual(newCandidate.delta.dependencyLinks,dirs.delta.dependencyLinks);assert.deepEqual(newCandidate.delta.unknownEvidence,dirs.delta.unknownEvidence);
 for(const key of ['checks','reviews','findings','dispositions'])assert.deepEqual(after[key],before[key]);assert.equal(after.ownerRequest,before.ownerRequest);
 assert.deepEqual(JSON.parse(s.one('SELECT data FROM change_versions WHERE id=?','candidate').data).delta,dirs.delta,'No old candidate mutation');
});
test('actual frozen Goal root bound accepts a complete large directory delta and preserves old capsule2 refusal',async t=>{
 const {s,source,evidence}=fixture(t),dirs=directoryFixture(s,{count:2089});declaredSnapshotGoal(s);
 // Match the demonstrated whole-source shape: the original plan and selected
 // verification both retain the exact132-path declaration, beyond directories.
 const declaration={checks:[{id:'check',input:{literalUtf8:JSON.stringify({selectedShippingPaths:dirs.before.slice(0,132)})}}],requiredPaths:dirs.before.slice(0,132),reviewRoles:[{key:'whole-product',requiredPaths:dirs.before.slice(0,132)}]};
 const saved=JSON.parse(s.one('SELECT data FROM change_versions WHERE id=?','plan').data);saved.plan.verification=declaration;s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify(saved),'plan');s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify({verification:declaration}),'verification');
 assert.ok(Buffer.byteLength(JSON.stringify(captureGoalEvidence(s,source,[evidence]).value))>256*1024,'The original literal projection reproduces the actual bound, before exercising Goals');
 const link=JSON.parse(source.links[0].data);source.links[0].data=JSON.stringify({...link,operation:'change'});
 const g=new Goals({store:s,evidence:async()=>evidence,assertEvidence:()=>{}});g.evidenceSource=()=>source;
 await assert.rejects(g.evidence({goal:'G'},2),/capsule exceeds256KiB/);
 const fresh=await g.evidence({goal:'G'},3),candidate=fresh.value.governed[0].selectedVersions.find(row=>row.kind==='candidate');
 assert.ok(Buffer.byteLength(JSON.stringify(fresh.value))<256*1024);assert.deepEqual(candidate.delta.directories.added,[]);assert.deepEqual(candidate.delta.directories.removed,[]);
 assert.equal(candidate.delta.directories.before.count,2089);assert.equal(candidate.delta.directories.before.sha256,candidate.delta.directories.after.sha256);
 assert.doesNotThrow(()=>g.assertReviewSnapshot({goal:'G'},{evidenceVersion:3,sourceHash:fresh.sourceHash,selectedSourceHash:fresh.selectedSourceHash,governed:[evidence]}));
 const row=s.one('SELECT data FROM change_versions WHERE id=?','candidate'),data=JSON.parse(row.data);data.delta.unknownEvidence.literal='Changed original raw source';s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify(data),'candidate');
 assert.throws(()=>g.assertReviewSnapshot({goal:'G'},{evidenceVersion:3,sourceHash:fresh.sourceHash,selectedSourceHash:fresh.selectedSourceHash,governed:[evidence]}),/selected evidence sources changed/);
});
test('fresh directory projection refuses malformed, duplicate, foreign BASE and manifest mismatch rather than summarizing uncertainty',t=>{
 const {s,source,evidence}=fixture(t);directoryFixture(s,{count:3});
 const change=(id,mutate)=>{const row=s.one('SELECT data FROM change_versions WHERE id=?',id),data=JSON.parse(row.data);mutate(data);s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify(data),id);};
 const faults=[()=>change('candidate',data=>data.delta.directories.before.push(data.delta.directories.before[0])),()=>change('candidate',data=>data.delta.directories.after[0]='not-the-selected-candidate'),()=>change('base',data=>data.manifest.directories[0].path='not-the-selected-BASE'),()=>change('candidate',data=>data.delta.directories.before[0]=null),()=>change('candidate',data=>data.delta.directories.extra='unknown-original-metadata'),()=>s.run("UPDATE change_versions SET kind='candidate' WHERE id='base'")];
 for(const mutate of faults){const rollback=new Error('rollback exact invalid directory source');try{s.tx(()=>{mutate();assert.throws(()=>captureGoalEvidence(s,source,[evidence],new Map(),3),/directory|BASE\/candidate/);throw rollback;});}catch(error){if(error!==rollback)throw error;}}
 const old=captureGoalEvidence(s,source,[evidence]);assert.equal(old.value.evidencePresentation,undefined);assert.doesNotThrow(()=>captureGoalEvidence(s,source,[evidence],new Map(),3));
});

function sharedVerificationFixture(t,bytes=140000){
 const f=fixture(t),plan=JSON.parse(f.s.one('SELECT data FROM change_versions WHERE id=?','plan').data),verification={checks:[{id:'check',command:'node consumer.cjs',cases:[{id:'healthy',expected:{kind:'return',value:'REQUIRED_LITERAL_'+ 'x'.repeat(bytes)}}]}],requiredPaths:['consumer.cjs'],reviewRoles:[{key:'independent',requiredPaths:['consumer.cjs']}]};
 plan.plan.verification=verification;f.s.run('UPDATE change_versions SET hash=?,data=? WHERE id=?',hash(plan.plan),JSON.stringify(plan),'plan');f.s.run('UPDATE change_versions SET hash=?,data=? WHERE id=?',hash(verification),JSON.stringify({verification}),'verification');return{...f,verification};
}
function expandSharedVerification(value){
 const expanded=structuredClone(value);for(const work of expanded.governed)for(const version of work.selectedVersions){const ref=version.verificationReference;if(!ref)continue;assert.equal(ref.kind,'same-capsule-verification/v1');assert.equal(ref.field,'plan.verification');assert.equal(version.kind,'verification');assert.equal(version.verification,undefined);const plans=work.selectedVersions.filter(v=>v.id===ref.planVersionId&&v.kind==='plan');assert.equal(plans.length,1);const plan=plans[0];assert.equal(plan.hash,ref.planHash);const declaration=plan.plan.verification;assert.equal(hash(declaration),ref.sha256);assert.equal(version.hash,ref.sha256);assert.equal(Buffer.byteLength(JSON.stringify(declaration)),ref.bytes);delete version.verificationReference;version.verification=declaration;}return expanded;
}
test('fresh4 shares only a byte-identical selected verification already included in the same capsule',t=>{
 const {s,source,evidence,verification}=sharedVerificationFixture(t),old=captureGoalEvidence(s,source,[evidence],new Map(),3),fresh=captureGoalEvidence(s,source,[evidence],new Map(),4);assert.equal(fresh.value.evidencePresentation.version,4);assert.equal(fresh.selectedSourceHash,old.selectedSourceHash);assert.ok(Buffer.byteLength(JSON.stringify(old.value))>256*1024);assert.ok(Buffer.byteLength(JSON.stringify(fresh.value))<256*1024);const selected=fresh.value.governed[0].selectedVersions,plan=selected.find(v=>v.kind==='plan'),version=selected.find(v=>v.kind==='verification');assert.deepEqual(plan.plan.verification,verification);assert.deepEqual(version.verificationReference,{kind:'same-capsule-verification/v1',planVersionId:plan.id,planHash:plan.hash,field:'plan.verification',sha256:hash(verification),bytes:Buffer.byteLength(JSON.stringify(verification))});const expanded=expandSharedVerification(fresh.value);delete expanded.evidencePresentation;const literal=structuredClone(old.value);delete literal.evidencePresentation;assert.deepEqual(expanded,literal,'Every declaration/check/observation/review/scope/finding remains available verbatim');assert.deepEqual(captureGoalEvidence(s,source,[evidence],new Map(),3),old,'Historical3 remains byte-for-byte stable');
 for(const mutate of [v=>delete v.governed[0].selectedVersions.find(r=>r.kind==='plan').plan.verification,v=>v.governed[0].selectedVersions.find(r=>r.kind==='verification').verificationReference.planVersionId='foreign',v=>v.governed[0].selectedVersions.find(r=>r.kind==='verification').verificationReference.sha256='0'.repeat(64),v=>v.governed[0].selectedVersions.find(r=>r.kind==='verification').verificationReference.bytes++]){const changed=structuredClone(fresh.value);mutate(changed);assert.throws(()=>expandSharedVerification(changed));}
});
test('fresh4 preserves non-identical verification declarations and refuses missing or hash-mismatched canonical records',t=>{
 const {s,source,evidence,verification}=sharedVerificationFixture(t,1000),row=s.one('SELECT data,hash FROM change_versions WHERE id=?','plan'),plan=JSON.parse(row.data),different={...plan.plan,verification:{...verification,requiredPaths:['different-but-retained.cjs']}};s.run('UPDATE change_versions SET data=?,hash=? WHERE id=?',JSON.stringify({...plan,plan:different}),hash(different),'plan');const value=captureGoalEvidence(s,source,[evidence],new Map(),4).value.governed[0].selectedVersions;assert.deepEqual(value.find(r=>r.kind==='verification').verification,verification);assert.equal(value.find(r=>r.kind==='verification').verificationReference,undefined);assert.deepEqual(value.find(r=>r.kind==='plan').plan,different);
 s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)','foreign',null,'source',null,'foreign','DELIVERED',1,1,null,'{}');
 s.run('UPDATE change_versions SET data=?,hash=? WHERE id=?',row.data,row.hash,'plan');for(const[id,column,replacement]of [['plan','hash','changed'],['verification','hash','changed'],['plan','kind','candidate'],['plan','work','foreign']]){const original=s.one('SELECT * FROM change_versions WHERE id=?',id);s.run('UPDATE change_versions SET '+column+'=? WHERE id=?',replacement,id);assert.throws(()=>captureGoalEvidence(s,source,[evidence],new Map(),4),/canonical|unavailable/);s.run('UPDATE change_versions SET '+column+'=? WHERE id=?',original[column],id);}assert.throws(()=>captureGoalEvidence(s,source,[evidence],new Map(),5),/version unavailable/);
});
test('fresh4 reaches the actual Goal capsule bound and final raw-source guard while oversized unique evidence still refuses',async t=>{
 const {s,source,evidence}=sharedVerificationFixture(t);declaredSnapshotGoal(s);const link=JSON.parse(source.links[0].data);source.links[0].data=JSON.stringify({...link,operation:'change'});const g=new Goals({store:s,evidence:async()=>evidence,assertEvidence:()=>{}});g.evidenceSource=()=>source;await assert.rejects(g.evidence({goal:'G'},3),/capsule exceeds256KiB/);const fresh=await g.evidence({goal:'G'},4);assert.ok(Buffer.byteLength(JSON.stringify(fresh.value))<256*1024);assert.doesNotThrow(()=>g.assertReviewSnapshot({goal:'G'},{evidenceVersion:4,sourceHash:fresh.sourceHash,selectedSourceHash:fresh.selectedSourceHash,governed:[evidence]}));const row=s.one('SELECT data FROM change_versions WHERE id=?','plan'),plan=JSON.parse(row.data);plan.plan.verification.checks[0].command+='changed';s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify(plan),'plan');assert.throws(()=>g.assertReviewSnapshot({goal:'G'},{evidenceVersion:4,sourceHash:fresh.sourceHash,selectedSourceHash:fresh.selectedSourceHash,governed:[evidence]}),/selected evidence sources changed/);s.run('UPDATE change_versions SET data=? WHERE id=?',row.data,'plan');source.requiredUniqueEvidence='MUST_REMAIN_'+ 'z'.repeat(256*1024);await assert.rejects(g.evidence({goal:'G'},4),/capsule exceeds256KiB/);
});

test('a fresh captured resource preserves every selected fact and historical capsule bounds',async t=>{
 const {s,source,evidence}=sharedVerificationFixture(t);declaredSnapshotGoal(s);source.requiredUniqueEvidence='NECESSARY_UNIQUE_'+ 'q'.repeat(300000);const link=JSON.parse(source.links[0].data);source.links[0].data=JSON.stringify({...link,operation:'change'});
 const g=new Goals({store:s,evidence:async()=>evidence,assertEvidence:()=>{}});g.evidenceSource=()=>source;
 await assert.rejects(g.evidence({goal:'G'},4),/exceeds256KiB/);const profile={version:1,maximumBytes:1024*1024},before=captureGoalEvidence(s,source,[evidence],new Map(),4),fresh=await g.evidence({goal:'G'},4,profile);
 assert.deepEqual(fresh.value,before.value);assert.equal(fresh.selectedSourceHash,before.selectedSourceHash);assert.ok(Buffer.byteLength(JSON.stringify(fresh.value))>256*1024);assert.deepEqual(fresh.evidenceAdmission,profile);assert.ok(Object.isFrozen(fresh.evidenceAdmission));
 const larger=await g.evidence({goal:'G'},4,goalEvidenceAdmission(2*1024*1024));assert.equal(larger.sourceHash,fresh.sourceHash);assert.equal(larger.selectedSourceHash,fresh.selectedSourceHash);assert.deepEqual(larger.value,fresh.value);assert.notEqual(larger.fingerprint,fresh.fingerprint,'A resource choice is frozen into this review, not its selected fact identity');
 const reviewed={evidenceVersion:4,evidenceAdmission:fresh.evidenceAdmission,sourceHash:fresh.sourceHash,selectedSourceHash:fresh.selectedSourceHash,governed:[evidence]};assert.doesNotThrow(()=>g.assertReviewSnapshot({goal:'G'},reviewed));
 assert.throws(()=>g.assertReviewSnapshot({goal:'G'},{...reviewed,evidenceAdmission:{version:2,maximumBytes:1024*1024}}),/resource declaration/);assert.throws(()=>g.assertReviewSnapshot({goal:'G'},{...reviewed,evidenceAdmission:goalEvidenceAdmission(262144)}),/resource selection/);
 const version=s.one('SELECT data FROM change_versions WHERE id=?','plan'),changed=JSON.parse(version.data);changed.plan.verification.requiredPaths.push('new necessary path');s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify(changed),'plan');assert.throws(()=>g.assertReviewSnapshot({goal:'G'},reviewed),/selected evidence sources changed/);s.run('UPDATE change_versions SET data=? WHERE id=?',version.data,'plan');
 await assert.rejects(g.evidence({goal:'G'},4),/exceeds256KiB/,'Current generous defaults cannot reinterpret absence of a historical captured budget');
});

test('only the canonical complete hashed review input receives its captured generated allowance',()=>{
 const value={goal:'G',revision:1,evidencePresentation:{version:4},governed:[],necessary:'r'.repeat(600000)},profile=goalEvidenceAdmission(),generated=goalCompletionReviewInput(value,profile);assert.ok(Buffer.byteLength(generated.text)>512*1024);assert.doesNotThrow(()=>assertGoalCompletionReviewInput(generated.text,generated.completionReview,{goalId:'G',revision:1}));
 for(const expected of [{goalId:'other',revision:1},{goalId:'G',revision:2}])assert.throws(()=>assertGoalCompletionReviewInput(generated.text,generated.completionReview,expected),/generated Goal and revision/);
 assert.throws(()=>assertGoalCompletionReviewInput(generated.text.slice(0,-1),{...generated.completionReview,admission:goalEvidenceAdmission(262144)}),/captured resource selection/,'An oversized malformed capsule is refused before JSON parsing');
 for(const[name,text,tag]of [
  ['header','Foreign header'+generated.text,generated.completionReview],
  ['body',generated.text+' ',generated.completionReview],
  ['hash',generated.text,{...generated.completionReview,capsuleSha256:'0'.repeat(64)}],
  ['smaller captured profile',generated.text,{...generated.completionReview,admission:goalEvidenceAdmission(262144)}],
  ['unsupported profile',generated.text,{...generated.completionReview,admission:{version:1,maximumBytes:8388609}}],
  ['unknown delivery shape',generated.text,{...generated.completionReview,other:true}],
  ['legacy missing declaration',generated.text,undefined]
 ])assert.throws(()=>assertGoalCompletionReviewInput(text,tag),undefined,name);
 assert.throws(()=>goalEvidenceAdmission(0),/resource declaration/);assert.throws(()=>goalEvidenceAdmission(8388609),/resource declaration/);
});
