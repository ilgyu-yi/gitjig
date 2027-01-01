// Synthetic observations isolate rendering only; actual controller/native chains
// remain covered by local-evidence-commands and the runtime result consumer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {localEvidenceText,localCandidateText,localCandidateReviewText,localAuditText,localAuditReviewText,localUnavailableCandidateText} from '../../dist/ui/local-evidence-presentation.js';
const details=text=>JSON.parse(text.split('\n\nOriginal observation · details\n\n')[1]);
const sha=character=>character.repeat(64);
const check={workId:'original-work',runId:'original-run',resultId:'original-result',observationId:'original-observation',capture:sha('a'),binding:sha('b')};
const candidate={version:1,id:'candidate-id',projectId:'project',createdAt:'2026-10-30T00:00:00Z',home:{path:'/private/home',identity:{device:'1',inode:'2'}},source:{path:"/project/owner's tree",identity:{device:'1',inode:'3'}},index:{objectFormat:'sha1',roster:{sha256:sha('c'),entries:2,directories:1},parent:'d'.repeat(40),intendedBranch:'feature/test'},messageSha256:sha('e'),policy:{revision:2,hash:sha('f'),rules:{}},check};
const evidence=()=>({status:'CURRENT',...check,command:'node meaningful-check.cjs',cwd:'/work',scratchInput:'mutable-or-unknown',runtime:{image:'exact-retained-image'},originalCapture:sha('a'),currentCapture:sha('a'),sourceMatches:true,index:{entries:2,head:'d'.repeat(40),branch:'feature/test',mismatchedPaths:[],remainingMismatches:0},scope:'Original API scope',limitations:['Original limitation'],nextAction:'Review the actual staged diff; assess adequacy separately.'});
const audit=()=>({status:'MATCH',candidateId:candidate.id,createdAt:candidate.createdAt,checks:{objectFormat:true,wholeTree:true,message:true,parents:true},expected:{index:candidate.index,messageSha256:candidate.messageSha256,policy:candidate.policy,check},actual:{oid:'1'.repeat(40),tree:'2'.repeat(40),parents:[candidate.index.parent],messageSha256:candidate.messageSha256,objectFormat:'sha1',roster:candidate.index.roster,author:'Unverified',committer:'Unverified'},originalCheck:{command:'node meaningful-check.cjs',cwd:'/work'},current:{branch:'later-branch',head:'3'.repeat(40),policy:{state:'CONFIGURED',revision:3,matchesOriginal:false},work:{state:'BLOCKED',epoch:2,currentResultRunId:'later-run',pending:true}},scope:'Historical only',limitations:['Original limitation'],nextAction:'Assess actual repository rules separately.'});

test('CURRENT leads with correspondence, original check and next step while preserving exact details',()=>{
 const view=evidence(),before=structuredClone(view),text=localEvidenceText(view);
 assert.match(text,/^CURRENT · Current full source and index files match/);
 assert.match(text,/Regular index files compared: 2/);assert.ok(text.includes(JSON.stringify(view.command)));
 assert.match(text,/not check adequacy, review, commit approval or a reservation/);
 assert.match(text,/Next:/);assert.deepEqual(details(text),view);assert.deepEqual(view,before);
});
test('Korean correspondence distinguishes a pending merge from source drift and keeps the original facts',()=>{
 const current=evidence();
 const view={...current,command:'npm run check -- {branch}',index:{...current.index,mergePending:true},nextAction:'opaque CLI guidance'};
 const [summary,raw]=localEvidenceText(view,'ko').split('\n\n원본 관찰 기록 · 세부 정보\n\n');
 assert.match(summary,/^CURRENT · 현재 전체 소스/);
 assert.match(summary,/진행 중인 병합/);
 assert.doesNotMatch(summary,/커밋은 신뢰하는 Git에서 별도로|opaque CLI guidance/);
 assert.ok(summary.includes(view.command));
 assert.deepEqual(JSON.parse(raw),view);
 const stale={...view,status:'STALE',sourceMatches:false};
 assert.match(localEvidenceText(stale,'ko'),/변경된 경로를 확인/);
 const mismatch={...stale,index:{...stale.index,mismatchedPaths:['한글.txt'],mismatchReasons:['mode']}};
 const changed=localEvidenceText(mismatch,'ko');
 assert.match(changed,/스테이징한 파일과 작업 트리를 비교/);
 assert.match(changed,/"한글.txt" \(실행 권한이 다름\)/);
});
test('a different single parent is a Korean audit mismatch and cannot replace recorded identities',()=>{
 const actual=audit(),id='e'.repeat(40);
 const view={...actual,status:'MISMATCH',actual:{...actual.actual,parents:[id]},checks:{...actual.checks,parents:false}};
 assert.notEqual(id,view.expected.index.parent);
 const [summary,raw]=localAuditText(view,'ko').split('\n\n원본 관찰 기록 · 세부 정보\n\n');
 assert.match(summary,/부모 커밋 ID\(최초 커밋은 없음\): 불일치/);
 assert.ok(summary.includes(view.expected.index.parent) && summary.includes(id));
 assert.match(summary,/실제 후보를 다시 검사/);
 assert.deepEqual(JSON.parse(raw),view);
});
test('current evidence and audit distinguish a named branch from the detached state',()=>{
 for(const [view,key,render] of [[evidence(),'index',localEvidenceText],[audit(),'current',localAuditText]]){
  const summary=detached=>render({...view,[key]:{...view[key],branch:'(detached)',detached}}).split('\n\nOriginal observation · details\n\n')[0];
  assert.match(summary(false), /Current branch: "\(detached\)"/);
  assert.match(summary(true), /Detached HEAD/);
  assert.doesNotMatch(summary(true), /Current branch:/);
 }
});
test('source-only STALE remains stale even without an index mismatch path',()=>{
 const text=localEvidenceText({...evidence(),status:'STALE',sourceMatches:false,currentCapture:sha('9')});
 assert.match(text,/^STALE/);assert.match(text,/No index mismatch is named, but the full source capture changed/);
 assert.match(text,/Git metadata, ignored and untracked files/);assert.match(text,/Full captured source: differs/);
});
test('source-only changes identify Git context, quote paths and retain the omitted count',()=>{
 const path='control\nand\ttabs',view={...evidence(),status:'STALE',sourceMatches:false,currentCapture:sha('9'),
  sourceChanges:{total:104,gitMetadata:103,remaining:4,paths:[{path,change:'modified'},
   ...Array.from({length:99},(_,i)=>({path:'.git/info/context-'+i,change:'added'}))]}};
 const text=localEvidenceText(view);
 assert.match(text,/Changed capture paths: 104/);assert.match(text,/Of these, Git metadata paths: 103/);
 assert.match(text,/Additional source changes not listed: 4/);assert.ok(text.includes('Modified: '+JSON.stringify(path)));
 assert.ok(text.includes('Added: ".git/info/context-0"'));assert.doesNotMatch(text,/No index mismatch is named/);
 assert.deepEqual(details(text),view);
});
test('index mismatch paths are quoted exactly and omitted-count remains visible',()=>{
 const path='line\nwith\ttabs',view={...evidence(),status:'STALE',index:{...evidence().index,
  mismatchedPaths:[path,'file','dir','script','both'],mismatchReasons:['content','missing','type','mode','content-and-mode'],remainingMismatches:7}};
 const text=localEvidenceText(view);
 assert.ok(text.includes('Index mismatch: '+JSON.stringify(path)+' (raw bytes differ)'));
 assert.ok(text.includes('"file" (missing from the working tree)'));
 assert.ok(text.includes('"dir" (working path is not a regular file)'));
 assert.ok(text.includes('"script" (executable bit differs)'));
 assert.ok(text.includes('"both" (raw bytes and executable bit differ)'));
 assert.match(text,/Additional index mismatches not listed: 7/);
 assert.deepEqual(details(text),view);
});
test('immediate candidate output supplies safely quoted native Git context without claiming a commit or saving the message body',()=>{
 const context={gitBinary:"/trusted path/g'it",messageFile:"/private/owner's message",receipt:{status:'RECORDED',candidate}};
 const text=localCandidateText(candidate,context);
 assert.match(text,/^RECORDED · Historical candidate receipt. No commit was made/);
 assert.ok(text.includes("'/trusted path/g'\\''it' -C '/project/owner'\\''s tree' commit --cleanup=verbatim -F '/private/owner'\\''s message'"));
 assert.match(text,/existing hooks\/signing/);assert.deepEqual(details(text),context.receipt);
 assert.match(text,/Open this candidate’s actions to audit the exact resulting commit ID/);
 const review=localCandidateReviewText({projectId:'project',workId:check.workId,runId:check.runId,resultId:check.resultId,gitBinary:context.gitBinary,messageFile:context.messageFile,messageSha256:candidate.messageSha256,
  conventionRevision:candidate.policy.revision,conventionHash:candidate.policy.hash,scope:'No stage or commit'});
 assert.match(review, /Local conventions revision: 2/);
 assert.ok(review.split('Original observation')[0].includes(candidate.messageSha256));
 assert.match(review,/message must use LF with a final LF/);assert.match(review,/private body and original file path are not stored/);
});
test('reopened candidate identifies historical message digest without inventing a previous message path',()=>{
 const text=localCandidateText(candidate);
 assert.match(text,/original message path and private body are not retained/);
 assert.ok(text.includes(candidate.messageSha256));assert.ok(!text.includes('Selected exact message file:'));
 assert.match(text,/not a lock, current eligibility/);assert.deepEqual(details(text),candidate);
});
test('historical MATCH remains separate from later blocked work, changed conventions and unsettled input',()=>{
 const view=audit(),text=localAuditText(view);
 assert.match(text,/^MATCH · Native commit matches this historical candidate receipt/);
 assert.match(text,/Later context · shown separately/);assert.match(text,/Current original work state: "BLOCKED"/);
 assert.match(text,/Current work has unsettled input or producers: true/);assert.match(text,/Current conventions versus receipt: differs/);
 assert.match(text,/does not replace the historical receipt or make its check current/);
 assert.match(text,/no current eligibility, test adequacy, independent review/);
 assert.deepEqual(details(text),view);
});
test('MISMATCH names comparison failures and immutable commit identity without implying rollback',()=>{
 const view={...audit(),status:'MISMATCH',checks:{objectFormat:true,wholeTree:false,message:false,parents:false}},text=localAuditText(view);
 assert.match(text,/^MISMATCH/);assert.match(text,/The commit remains intact/);
 for(const name of ['Whole tree','Exact message','Parent commit IDs (none for an initial commit)'])assert.ok(text.includes(name+': differs'));
 assert.match(text,/Run the applicable checks on the actual candidate/);
 assert.ok(text.includes(view.actual.oid));assert.deepEqual(details(text),view);
});
test('initial root commits show no expected/actual parents rather than unavailable ancestry',()=>{
 const view=audit();view.expected={...view.expected,index:{...view.expected.index,parent:null}};view.actual={...view.actual,parents:[]};
 const text=localAuditText(view);assert.match(text,/Expected parent: none · initial commit/);assert.match(text,/Actual parents: none · initial commit/);
 const review=localAuditReviewText({projectId:'project',candidateId:candidate.id,commitRef:'HEAD~1',gitBinary:'/trusted/git',scope:'No native commit is amended or reset.'});
 assert.match(review,/resolved once by audit/);assert.match(review,/Open confirmation to choose whether to audit this commit/);
 assert.match(review,/The audit reads the commit and candidate receipt/);
});
test('oversized fields and original details are omitted whole without plausible shortened identities',()=>{
 const command='DO_NOT_SHOW_THIS_OPAQUE_PREFIX'+'한'.repeat(16000),text=localEvidenceText({...evidence(),command});
 assert.match(text,/whole value omitted/);assert.match(text,/Original details omitted as a whole/);
 assert.ok(!text.includes('DO_NOT_SHOW_THIS_OPAQUE_PREFIX'));assert.ok(Buffer.byteLength(text)<50000);
 assert.match(text,/fresh comparison/i);
 assert.match(text,/gitjig local evidence --project PROJECT --work WORK_ID --git-binary GIT_BINARY --home HOME/);
 assert.doesNotMatch(text,/complete retained observation/);
});
test('large consent reviews keep every operand and never suggest creating a second receipt',()=>{
 const path='/long/'+'가'.repeat(16000)+'/exact', common={projectId:'project',gitBinary:path,scope:'review only'};
 const recording={...common,workId:check.workId,runId:check.runId,resultId:check.resultId,messageFile:'/private/message',
  messageSha256:candidate.messageSha256,conventionRevision:2,conventionHash:candidate.policy.hash};
 const inspection={...common,candidateId:candidate.id,commitRef:'HEAD'};
 for(const [review,view] of [[localCandidateReviewText,recording],[localAuditReviewText,inspection]]){
  const rendered=review(view);
  assert.doesNotMatch(rendered,/local candidate --|details omitted/i);
  assert.deepEqual(details(rendered),view);
 }
 const recorded=localCandidateText({...candidate,source:{...candidate.source,path}});
 assert.match(recorded,/gitjig local candidates --project PROJECT --home HOME/);
 assert.doesNotMatch(recorded,/local candidate --|local audit --/);
 const observed=audit(),result=localAuditText({...observed,originalCheck:{...observed.originalCheck,command:path}});
 assert.match(result,/fresh comparison/i);
 assert.match(result,/gitjig local audit --project PROJECT --candidate CANDIDATE_ID --commit COMMIT_ID --git-binary GIT_BINARY --home HOME/);
 assert.doesNotMatch(result,/complete retained observation/);
});
test('unsupported display status stays unavailable and unavailable candidates claim no acceptance',()=>{
 assert.match(localEvidenceText({...evidence(),status:'UNAVAILABLE'}),/^UNAVAILABLE/);
 assert.match(localAuditText({...audit(),status:'UNAVAILABLE'}),/^UNAVAILABLE/);
 const unavailable=localUnavailableCandidateText('exact-unavailable-id');
 assert.match(unavailable,/restore the original owned receipt/);
 assert.deepEqual(details(unavailable),{candidateId:'exact-unavailable-id',status:'UNAVAILABLE'});
});
test('viewer control filtering cannot change an exact path or produce a misleading native command',()=>{
 const path='/private/message\u009b31m\tfile',view={...evidence(),status:'STALE',index:{...evidence().index,mismatchedPaths:[path]}};
 const text=localEvidenceText(view);assert.ok(text.includes('message\\u009b31m\\tfile'));assert.doesNotMatch(text,/[\x1b\x9b]/);assert.deepEqual(details(text),view);
 for(const messageFile of [path,'/private/message\tfile','/private/message\nfile','/private/message\x1bfile','/private/\u202emessage','/private/message\u2028file']){
  const output=localCandidateText(candidate,{gitBinary:'/trusted/git',messageFile,receipt:{status:'RECORDED',candidate}});
  assert.match(output,/Native command omitted as a whole/);assert.doesNotMatch(output,/Separate native command · review before running/);assert.doesNotMatch(output,/[\x1b\x9b]/);
 }
});
