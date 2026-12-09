/** Controlled metadata custody guard, never historical execution or authority. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixtureAssertReopenedGoalSnapshot} from './current-verification-fixture.mjs';
import {DatabaseSync} from 'node:sqlite';
const hash=v=>createHash('sha256').update(v).digest('hex');
function snapshot(){
 const data={objective:'Original',criteria:['Retain evidence'],endpoint:'review-ready-change',projectId:null,turnLimit:28,startedAttempts:25,findings:[],acceptedReview:{attemptId:'review25',runId:'review-run',proposalHash:'capsule-hash'}};
 const previousData=JSON.stringify(data),current={...data,turnLimit:64,pendingInputId:null,reviewConversationId:null,plan:''};delete current.acceptedReview;
 return{goal:{id:'goal',conversation:'parent',revision:28,state:'READY',data:JSON.stringify(current)},
  work:{id:'work',state:'DELIVERED'},change:{work:'work',phase:'REVIEW_READY',candidate:'C9',plan:'P',verification:'V'},
  assignment:{state:'COMPLETE',work:'work',source_conversation:'parent',data:JSON.stringify({resultId:'result'})},publication:{id:'result',work:'work'},
  attempt:{id:'author24',goal:'goal',kind:'author',state:'SETTLED',conversation:'parent',ordinal:24,revision:26,run:'author-run',data:JSON.stringify({report:{disposition:'propose-completion',resultIds:['result']}})},
  run:{id:'author-run',phase:'SETTLED',reservation:'consumed'},
  acceptedAttempt:{id:'review25',goal:'goal',kind:'reviewer',state:'SETTLED',ordinal:25,revision:26,run:'review-run',data:JSON.stringify({reviewId:'review',report:{verdict:'pass'},result:{status:'delivered'}})},
  acceptedRun:{id:'review-run',phase:'SETTLED',reservation:'consumed'},
  acceptedReviewRecord:{id:'review',goal:'goal',state:'SETTLED',data:JSON.stringify({evidence:'capsule-hash',authorAttemptId:'author24',revision:26})},
  reopenEvent:{id:'reopen',goal:'goal',kind:'owner-reopen',data:JSON.stringify({uid:process.getuid?.(),previousState:'COMPLETED',previousRevision:26,previousData,previousDataHash:hash(previousData),reason:'Owner continues'})},
  extensionEvents:[{id:'extend',goal:'goal',kind:'owner-extension',data:JSON.stringify({uid:process.getuid?.(),units:36,reason:'Generous owner-selected headroom'})}]};
}
test('explicit reopened Goal entry binds actual prior author/reviewer roles and preserves its counters',()=>{
 const original=snapshot();fixtureAssertReopenedGoalSnapshot(original,structuredClone(original));
 const mutations=[x=>{x.goal.state='BLOCKED';},x=>{x.acceptedAttempt.kind='author';},x=>{x.attempt.ordinal=25;},x=>{x.acceptedAttempt.state='RUNNING';},x=>{x.assignment.work='other';},x=>{x.goal.revision++;},
  x=>{const d=JSON.parse(x.goal.data);d.startedAttempts=0;x.goal.data=JSON.stringify(d);},x=>{const d=JSON.parse(x.goal.data);d.acceptedReview={runId:'old'};x.goal.data=JSON.stringify(d);},
  x=>{const d=JSON.parse(x.reopenEvent.data);d.previousDataHash='forged';x.reopenEvent.data=JSON.stringify(d);},
  x=>{const d=JSON.parse(x.acceptedReviewRecord.data);d.authorAttemptId='other';x.acceptedReviewRecord.data=JSON.stringify(d);},x=>{x.extensionEvents[0].kind='owner-definition';},x=>{x.publication.id='other';}];
 for(const mutate of mutations){const changed=snapshot();mutate(changed);assert.throws(()=>fixtureAssertReopenedGoalSnapshot(changed,structuredClone(changed)),'Even identically supplied malformed metadata must refuse');}
 const changed=snapshot();changed.run.id='foreign';assert.throws(()=>fixtureAssertReopenedGoalSnapshot(changed,original),'Actual row drift must refuse before input');
});
test('prepared public refresh entry compares actual SQLite rows by exact fields and refuses forged provenance',()=>{
 const previous=snapshot(),policy={version:1,baseRepairs:6,conditionalRepairs:1,technicalReentries:4,activeTimeMs:null,providerRequests:null,cost:'unavailable'},allowance={version:1,source:'old-policy',origin:'original-policy',policy,repairsConsumed:6,developmentConsumed:1,current:{producedCandidate:'C9'},reentries:['retained']};
 Object.assign(previous.work,{epoch:8,generation:7,source:'owner',data:'{}'});Object.assign(previous.change,{epoch:8,base:'B',data:JSON.stringify({contractsVersion:'old-contracts',criteriaRefresh:null,selection:{review:'old'},nextAction:'local review-ready only',developmentAllowance:allowance})});
 const selectedPolicy={...policy,baseRepairs:32,technicalReentries:32},nextAllowance={...allowance,source:'new-policy',policy:selectedPolicy},actual=structuredClone(previous),digest=value=>hash(typeof value==='string'?value:JSON.stringify(value));
 const refreshSource={id:'refresh',conversation:null,raw:'Owner explicitly adopts current rules',origin:JSON.stringify({kind:'owner-criteria-refresh',uid:process.getuid?.(),work:'work',fromContractsVersion:'old-contracts',toHash:'new-hash',historicalBaselineSelection:{version:2,base:{versionId:'B'},taskSourceId:'owner'}})},policySource={id:'new-policy',conversation:null,raw:'Owner explicitly widens limits preserving usage',origin:JSON.stringify({kind:'owner-development-policy',uid:process.getuid?.(),workId:'work',workSourceId:'owner',previous:'old-policy',policyOrigin:'original-policy',policyHash:digest(selectedPolicy)})};
 Object.assign(actual.work,{state:'ACTIVE',epoch:9,data:JSON.stringify({developmentAllowanceSource:'new-policy'})});Object.assign(actual.change,{epoch:9,phase:'BASE_CAPTURED',plan:null,verification:null,data:JSON.stringify({...JSON.parse(previous.change.data),contractsVersion:'new-contracts',criteriaRefresh:{sourceId:'refresh',fromContractsVersion:'old-contracts',toContractsVersion:'new-contracts'},selection:{},nextAction:'planChange',developmentAllowance:nextAllowance})});
 const proof={version:1,previous,refreshSource,policySource,contracts:{id:'new-contracts',work:'work',kind:'contracts',predecessor:'old-contracts',hash:'new-hash',data:JSON.stringify({refreshSource:'refresh'})},failure:{status:'FAILED',phase:'artifact',overallQualificationComplete:false,ownedOuterGroupsJoinedAndAbsent:true,remainingProcessGroups:[],failure:'Input queue exceeds16'},previousConfiguration:'/controlled/original-config',failureResult:'/controlled/failed-result',pins:['/controlled/original-config','/controlled/failed-result','/controlled/worker','/controlled/custody'].map(path=>({path,sha256:'a'.repeat(64)}))};
 const db=new DatabaseSync(':memory:');try{
  const row=value=>db.prepare('SELECT '+Object.keys(value).map(key=>'? AS "'+key+'"').join(',')).get(...Object.values(value));
  const sqlite=Object.fromEntries(Object.entries(actual).map(([key,value])=>[key,Array.isArray(value)?value.map(row):row(value)]));assert.equal(Object.getPrototypeOf(sqlite.work),null);fixtureAssertReopenedGoalSnapshot(sqlite,actual,proof);
  for(const mutate of [v=>{v.contracts.predecessor='foreign';},v=>{v.contracts.data='{}';},v=>{v.pins=v.pins.slice(1);},v=>{v.previousConfiguration='/unbound';},v=>{v.failure.status='COMPLETE';}]){const changed=structuredClone(proof);mutate(changed);assert.throws(()=>fixtureAssertReopenedGoalSnapshot(sqlite,actual,changed));}
  const changed={...sqlite,work:{...sqlite.work,epoch:10}};assert.throws(()=>fixtureAssertReopenedGoalSnapshot(changed,actual,proof));
 }finally{db.close();}
});
