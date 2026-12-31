import test from 'node:test';
import assert from 'node:assert/strict';
import {contributionDestination,repositoryApplicationReviewAvailable,repositoryAuditText,repositoryDestination,repositoryGuidanceText,repositoryInspectionText,repositoryPhaseText,repositoryPlanNextAction,repositoryPlanText,repositoryProfileText,repositoryTargetText} from '../../dist/ui/repository-presentation.js';

test('narrow contribution credentials keep the selected PR and repository ID when the full name does not fit', () => {
 const repository={owner:'team'.repeat(40),repository:'project'.repeat(20),repositoryId:12345,repositoryNodeId:'R12345'};
 const destination=contributionDestination({repository,kind:'pull-request',number:42},'ko');
 const title='저장소 자격 증명 JSON 파일 · 실제 절대 경로';
 const compact=destination.field(title,undefined,{columns:40,rows:18});
 for(const text of ['pull-request #42','저장소 ID 12345','https://api.github.com'])assert.ok(compact.includes(text),compact);
 assert.doesNotMatch(compact,/team|project|actor/);
 assert.ok(destination.field(title,undefined,{columns:120,rows:32}).includes(repository.owner+'/'+repository.repository));
});

const target={provider:'gitea',apiBase:'https://forge.example/api/v1',owner:'owner',repository:'repo',repositoryId:9,actorUserId:7};
const profile={provider:'gitea',version:'fixture/v1',repository:{allow_merge_commits:false},protection:{name:'main',fields:{required_approvals:0,status_check_contexts:[]}}};
const view=()=>({planId:'original-plan',operationId:'original-plan',workId:'original-work',targetId:'original-target',revision:2,phase:'PREVIEWED',activation:'disabled',blocked:[],nextAction:'applyRepositoryConfiguration',receiptIds:[],
    plan:{operationId:'original-plan',target,profile,profileHash:'retained',activation:'disabled',steps:[{id:'protection',kind:'patch-native-protection',fields:[{path:'required_approvals',before:2,intended:0},{path:'status_check_contexts',before:['check'],intended:[]}]}],preserved:['Unselected native settings stay unmanaged'],manual:[],limitations:['No server CAS'],receipts:[]},
    steps:[{journalId:'journal',revision:2,stepId:'protection',kind:'patch-native-protection',state:'PENDING',transportOutcome:null,observations:[],creationHint:null,receiptIds:[]}]});
const summary=text=>text.split('Original observation · details')[0];

test('a revised preview cannot enable private GitHub writes', () => {
    const original = view();
    original.phase = 'REFUSED';
    original.nextAction = 'Explicit same-operation revised preview after resolving prerequisite';
    original.plan.target = { owner: 'owner', repository: 'repo', repositoryId: 9, actorUserId: 7, repositoryNodeId: 'R9', visibility: 'private' };
    assert.equal(repositoryApplicationReviewAvailable(original), false);
    assert.match(repositoryPlanNextAction(original, 'en', true), /Private GitHub settings are read-only.*Inspect current branch policy/);
});

test('GitHub review keeps matched settings visible without the raw record and never counts manual rules as matched', () => {
    const original = view(), { plan } = original;
    plan.target = { owner: 'owner', repository: 'repo', repositoryId: 9, actorUserId: 7, repositoryNodeId: 'R9', visibility: 'public' };
    plan.profile = { version: 'owner-profile/v1', mergeMethods: { squash: false }, ruleset: {
        name: 'owned', enforcement: 'disabled', include: ['refs/heads/main'], exclude: [],
        nonFastForward: true, deletion: false, bypassUsers: [], statusChecks: null
    } };
    plan.steps = [];
    original.steps = [];
    original.receiptIds = Array.from({ length: 500 }, (_, i) => i + '-'.repeat(64));
    const review = repositoryPlanText(original, true);
    assert.match(review, /Original details omitted as a whole/);
    assert.match(summary(review), /allow_squash_merge: false/);
    assert.match(summary(review), /profile\.ruleset\.deletion: false/);
    assert.match(summary(review), /profile\.ruleset\.bypassUsers: \[\]/);
    assert.match(summary(review), /profile\.ruleset\.statusChecks: null/);
    assert.doesNotMatch(summary(review), /Unchanged values included in this step/);
    plan.manual.push('Owned ruleset has unsupported writable semantics');
    const manual = summary(repositoryPlanText(original));
    assert.match(manual, /allow_squash_merge: false/);
    assert.doesNotMatch(manual, /profile\.ruleset\./);
    assert.match(manual, /unsupported writable semantics/);
    assert.doesNotMatch(manual, /No selected setting changes were required/);
    plan.manual = [];
    plan.steps = [{ id: 'owned', kind: 'update-owned-ruleset', fields: [{ path: 'ruleset.enforcement', before: 'active', intended: 'disabled' }],
        payload: { enforcement: 'disabled', rules: [{ type: 'required_status_checks', parameters: { contexts: ['x'.repeat(36000)] } }] } }];
    assert.throws(() => repositoryPlanText(original, true), /Complete repository application review.*36000/);
});

test('registered mirrors remain distinguishable as the input area and correction message change',()=>{
 const owner='platform/'+'services/'.repeat(15)+'team',id='4eddade0-21f8-4cfd-913a-0198e73e8fc7';
 const title='Private repository credential JSON file · canonical absolute path',issue='Enter one line without control characters or line separators.';
 for(const origin of ['https://forge.example','https://mirror.example']){
  const apiBase=origin+'/api/v4';
  const destination=repositoryDestination({...target,provider:'gitlab',owner,apiBase},'en');
  const short=destination.field(id,title,issue,{columns:40,rows:18});
  for(const field of [issue,apiBase,id])assert.ok(short.includes(field),short);
  assert.ok(!short.includes('platform/'));
  const wide=destination.field(id,title,issue,{columns:120,rows:32});
  assert.ok(wide.includes(owner+'/repo')&&wide.includes(apiBase));
  const long=repositoryDestination({...target,provider:'gitlab',owner,apiBase:origin+'/'+'site/'.repeat(120)+'api/v4'},'en');
  const compact=long.field(id,title,issue,{columns:40,rows:18});
  assert.ok(compact.includes('Server · '+origin)&&compact.includes(id)&&!compact.includes('site/'),compact);
 }
});

test('one-time GitHub reads preserve independent classic requirements when effective rules are inaccessible', () => {
    const result = {
        provider:'github.com', apiBase:'https://api.github.com', status:'PARTIAL', observedAt:'2026-04-03T23:45:01Z',
        actor:{login:'developer',id:7}, repository:{fullName:'team/repo',id:9,branch:'topic/branch'},
        observations:{
            branch:{state:'OBSERVED',value:{head:'d'.repeat(40),protected:true}},
            effectiveBranchRules:{state:'UNAVAILABLE',reason:'Access denied'},
            classicInventory:{status:'unavailable'},
            classicTargetProtection:{state:'OBSERVED',status:200,data:{
                required_pull_request_reviews:{required_approving_review_count:0,require_code_owner_reviews:true,
                    dismiss_stale_reviews:false,require_last_push_approval:true},
                required_conversation_resolution:true,required_signatures:true,required_linear_history:false,lock_branch:false,
                required_status_checks:{strict:false,contexts:['build\u202eprod','desktop-compat'],checks:[{context:'build\u202eprod',app_id:9}]}
            }},
        },
        receipts:[{path:'x'.repeat(68000),status:403}],
    };
    const text = repositoryInspectionText(result,'en');
    const [summary,details] = text.split('Native observations and request receipts\n');
    assert.match(summary,/PARTIAL/);
    assert.match(summary,/GitHub branch rules · UNAVAILABLE/);
    assert.match(summary,/Access denied/);
    assert.match(summary,/Classic protection.*OBSERVED/);
    assert.match(summary,/Required pull request approvals: 0/);
    assert.match(summary,/Require code owner review: true/);
    assert.match(summary,/Dismiss stale reviews on push: false/);
    assert.match(summary,/Require approval of the last push: true/);
    assert.match(summary,/Require review threads to be resolved: true/);
    assert.match(summary,/Require signed commits: true/);
    assert.match(summary,/Require linear history: false/);
    assert.match(summary,/Branch locked: false/);
    assert.match(summary,/Required status check names: .*desktop-compat/);
    assert.match(summary,/Check sources and app IDs: .*build\\u202eprod.*"app_id":9/);
    assert.doesNotMatch(text,/No branch rules were observed|Registered target|repo plan|\u202e/);
    assert.deepEqual(JSON.parse(details),result);
    assert.match(repositoryInspectionText(result,'ko'),/검사 출처와 앱 ID: .*9/);
    for (const checks of [[], {state:'UNAVAILABLE',reason:'App information unavailable'}]) {
        result.observations.classicTargetProtection.data.required_status_checks.checks = checks;
        const [ko] = repositoryInspectionText(result,'ko').split('제공자별 조회 내용과 요청 기록\n');
        assert.match(ko,/필수 상태 검사 이름: .*desktop-compat/);
        assert.match(ko,/코드 소유자 리뷰 필요: true/);
        assert.match(ko,Array.isArray(checks) ? /검사 출처와 앱 ID: \[\]/ : /검사 출처와 앱 ID: .*UNAVAILABLE/);
    }
});

test('staged repository summary preserves omitted, false, zero and empty values without declaring active policy',()=>{
    const before=JSON.stringify(profile),text=summary(repositoryProfileText(profile));
    assert.match(text,/no preview or repository write has started/);
    assert.match(text,/profile.repository.allow_merge_commits: false/);
    assert.match(text,/profile.protection.fields.required_approvals: 0/);
    assert.match(text,/profile.protection.fields.status_check_contexts: \[\]/);
    assert.doesNotMatch(text,/allow_rebase:/);assert.match(text,/An unmanaged field differs from an explicit false/);
    assert.equal(JSON.stringify(profile),before);
});

test('GitLab review shows the expected existing rule and selected settings even without a write', () => {
    const original = view(), plan = original.plan;
    plan.target = {...target, provider:'gitlab', apiBase:'https://forge.example/api/v4'};
    plan.profile = {provider:'gitlab', version:'v1', repository:{only_allow_merge_if_pipeline_succeeds:true},
        protection:{name:'main', fields:{allow_force_push:false}}};
    plan.steps = [];
    original.steps = [];
    plan.matchedGitLabProtectionId = 21;
    assert.equal(repositoryApplicationReviewAvailable(original), true);
    const review = summary(repositoryPlanText(original, true));
    assert.match(review, /GitLab protection rule ID at preview: 21/);
    assert.match(review, /repository.only_allow_merge_if_pipeline_succeeds: true/);
    assert.match(review, /protection.allow_force_push: false/);
    assert.match(summary(repositoryPlanText(original, false, 'ko')), /GitLab 보호 규칙 ID: 21/);
    delete plan.matchedGitLabProtectionId;
    assert.equal(repositoryApplicationReviewAvailable(original), false);
    for (const locale of ['en','ko'])
        assert.match(summary(repositoryPlanText(original, false, locale)), /repo preview --continuation-plan original-plan/);
    plan.steps = [{kind:'patch-native-protection', resourceId:22, fields:[{path:'protection.allow_force_push', before:true, intended:false}]}];
    const changed = summary(repositoryPlanText(original));
    assert.match(changed, /GitLab protection rule ID at preview: 22/);
    assert.match(changed, /protection.allow_force_push: true → false/);
    assert.equal(changed.match(/protection.allow_force_push/g).length, 1);
});

test('retained preview explains exact change and next menu action before original details',()=>{
    const original=view(),before=JSON.stringify(original),text=repositoryPlanText(original),first=summary(text);
    assert.match(first,/^PREVIEWED · Preview retained/);assert.match(first,/choose Review changes for application/);
    assert.match(first,/Original plan: "original-plan"/);assert.match(first,/required_approvals: 2 → 0/);
    assert.match(first,/Native protection rule: "main"/);assert.doesNotMatch(first,/Possible handoff remains UNKNOWN/);
    assert.match(first,/status_check_contexts: \["check"\] → \[\]/);assert.match(first,/No server CAS/);
    assert.match(first,/retained facts, not a fresh read/);assert.match(text,/Original observation · details\n\{/);
    assert.equal(JSON.stringify(original),before);
    const review=summary(repositoryPlanText(original,true));
    assert.match(review,/^Review selected changes · no write/);assert.match(review,/choose Open Apply confirmation/);
    assert.doesNotMatch(review,/Next: open this retained plan|Possible handoff remains UNKNOWN/);
});

for(const phase of ['PREVIEWING','APPLYING','PARTIAL','REFUSED','UNKNOWN','CANCELLED'])test('repository '+phase+' remains distinct from confirmed selected observations',()=>{
    const original={...view(),phase,nextAction:'Inspect exact original intent',blocked:['Retained native reason']},text=summary(repositoryPlanText(original));
    assert.ok(text.startsWith(phase+' ·'));assert.match(text,/Recorded next action: "Inspect exact original intent"/);
    assert.match(text,/Retained native reason/);assert.doesNotMatch(text,/^CONFIRMED/);
});

test('application review follows the active journal and preserves eligible no-op and partial revisions',()=>{
    const available=repositoryApplicationReviewAvailable;
    const original=view(), journal=original.steps[0];
    assert.equal(available(original),true);
    assert.equal(available({...original,plan:{...original.plan,steps:[]},steps:[]}),true);
    for(const phase of ['PREVIEWING','APPLYING','CONFIRMED','CANCELLED'])
        assert.equal(available({...original,phase}),false,phase);
    for(const state of ['UNKNOWN','INVOKING','REFUSED'])
        assert.equal(available({...original,steps:[{...journal,state}]}),false,state);
    assert.equal(available({...original,steps:[]}),false);
    const refused={...journal,journalId:'unexpected-duplicate',state:'REFUSED'};
    assert.equal(available({...original,steps:[refused,journal]}),false);
    assert.equal(available({...original,steps:[journal,refused]}),false);
    assert.equal(available({...original,plan:{...original.plan,manual:['Unsupported']}}),false);
    const repository={id:'repository',kind:'patch-native-repository',fields:[{path:'allow_merge_commits',before:true,intended:false}]};
    const partial={...original,phase:'PARTIAL',plan:{...original.plan,steps:[...original.plan.steps,repository]},
        steps:[{...journal,state:'CONFIRMED'},{...journal,journalId:'remainder',stepId:repository.id,kind:repository.kind}]};
    assert.equal(available(partial),true);
    assert.equal(available({...partial,steps:[partial.steps[0],{...partial.steps[1],journalId:journal.journalId}]}),false);
    const interrupted={...partial, workInterrupted:true};
    assert.equal(available(interrupted),false);
    for(const locale of ['en','ko'])
        assert.ok(repositoryPlanText(interrupted,false,locale).includes('--continuation-plan '+original.planId));
    const reread={...interrupted,reconcileRemaining:true};
    assert.equal(available(reread),false);
    assert.match(summary(repositoryPlanText(reread)),/Next: choose Reconcile original request \(read only\)/);
    const older={...journal,journalId:'previous',revision:1,state:'UNKNOWN',forwardRevision:2};
    assert.equal(available({...original,steps:[older,journal]}),true);
    assert.equal(available({...original,steps:[{...older,journalId:journal.journalId},journal]}),false);
    assert.equal(available({...original,steps:[{...older,state:'INVOKING'},journal]}),false);
    const priorUnsettled={...original,steps:[{...older,forwardRevision:undefined},journal]};
    assert.match(summary(repositoryPlanText(priorUnsettled)),/Possible handoff remains UNKNOWN/);
    const unknown={...original,phase:'UNKNOWN',steps:[{...journal,state:'UNKNOWN'}]};
    assert.match(repositoryPlanText(unknown),/Next: choose Reconcile original request/);
    assert.doesNotMatch(summary(repositoryPlanText(unknown)),/choose Review changes for application/);
});

test('fresh audit conflict is shown independently of historical CONFIRMED journal observations',()=>{
    const original=view();original.phase='CONFIRMED';original.steps[0].observations=[{path:'required_approvals',state:'matching',actual:0}];
    const audit={planId:original.planId,targetId:original.targetId,view:original,complete:false,unknowns:['Current selected value differs'],steps:[{journalId:'journal',result:{outcome:'unknown',reason:'Current selected value differs',fieldObservations:[{path:'required_approvals',state:'conflicting',actual:3}]}}]};
    const before=JSON.stringify(audit),text=summary(repositoryAuditText(audit));
    assert.match(text,/^AUDIT INCOMPLETE/);assert.match(text,/Historical operation phase \(separate from this audit\): "CONFIRMED"/);
    assert.match(text,/required_approvals: "conflicting" · current actual 3/);assert.doesNotMatch(text,/recorded actual 0|AUDIT MATCH/);
    assert.equal(JSON.stringify(audit),before);
    audit.complete=true;audit.unknowns=[];audit.steps[0].result={outcome:'confirmed',reason:'Observed selected values',fieldObservations:[]};
    assert.match(repositoryAuditText(audit),/^AUDIT MATCH/);
});

test('Korean repository results distinguish an uncertain apply from a current audit conflict',()=>{
    const recorded=view();
    const result={...recorded,phase:'UNKNOWN',steps:[{...recorded.steps[0],state:'UNKNOWN',transportOutcome:'uncertain'}]};
    const retained=summary(repositoryPlanText(result,false,'ko'));
    assert.match(retained,/^결과 미확인 · UNKNOWN/);
    assert.match(retained,/원래 요청 결과 확인 · 읽기 전용/);
    assert.match(retained,/required_approvals: 2 → 0/);
    const audit={planId:recorded.planId,targetId:recorded.targetId,view:{...recorded,phase:'CONFIRMED'},complete:false,unknowns:['Fixture drift'],steps:[{
        journalId:'journal',result:{outcome:'unknown',fieldObservations:[{path:'required_approvals',state:'conflicting',actual:3}]},
    }]};
    const fresh=summary(repositoryAuditText(audit,'ko'));
    assert.match(fresh,/^현재 설정 조회 · 일치 확인 미완료/);
    assert.match(fresh,/원래 요청의 기록 상태: "CONFIRMED"/);
    assert.match(fresh,/required_approvals: "conflicting" · 현재 값 3/);
});

test('an unrecognized retained phase remains inspectable and cannot offer application review',()=>{
    const original={...view(),phase:'CORRUPTED'};
    assert.equal(repositoryApplicationReviewAvailable(original),false);
    assert.match(repositoryPhaseText(original.phase,'ko'),/^기록 상태 확인 불가/);
    assert.match(repositoryPlanText(original),/^UNAVAILABLE.*phase is not recognized/);
});

test('native guidance keeps available endpoints separate from missing fields and preserves native values',()=>{
    const observed=value=>({state:'OBSERVED',value}),guidance={targetId:'target',branch:'main',limitations:['No complete coverage'],observation:{kind:'repository-observation',status:'OBSERVED',observedAt:'fixture',repository:{settings:{allow_merge_commits:observed(false)}},observations:{branch:observed({name:'main',fields:{required_approvals:observed(0),status_check_contexts:observed([]),user_can_merge:{state:'UNAVAILABLE',reason:'Field withheld'}}}),effectiveRule:{state:'UNAVAILABLE',reason:'Native effective-rule name missing'}},limitations:['Do not infer wildcard priority'],nextAction:'Resolve unavailable fields'}};
    const before=JSON.stringify(guidance),text=summary(repositoryGuidanceText(guidance,target));
    assert.match(text,/Selected branch: main/);assert.match(text,/Native observation status: "OBSERVED"/);
    assert.match(text,/OBSERVED endpoints may still contain UNAVAILABLE/);
    assert.match(text,/branch.fields.required_approvals: OBSERVED 0/);assert.match(text,/branch.fields.status_check_contexts: OBSERVED \[\]/);
    assert.match(text,/branch.fields.user_can_merge: UNAVAILABLE · "Field withheld"/);assert.match(text,/effectiveRule: UNAVAILABLE/);
    assert.match(text,/repository.settings.allow_merge_commits: OBSERVED false/);assert.match(text,/Do not infer wildcard priority/);
    assert.equal(JSON.stringify(guidance),before);
});

test('Gitea branch guidance promotes only its observed native effective rule and never substitutes inventory',()=>{
    const observed=value=>({state:'OBSERVED',value}),rule={required_approvals:observed(0),dismiss_stale_approvals:observed(true),enable_force_push:observed(false),enable_status_check:observed(true),status_check_contexts:observed(['unit','integration'])};
    const guidance={targetId:'opaque-target-id',branch:'main',limitations:[],observation:{kind:'repository-observation',provider:'gitea',status:'OBSERVED',observations:{effectiveRule:observed(rule),branch:observed({fields:{required_approvals:observed(2)}}),protectionInventory:observed([rule])}}};
    const text=summary(repositoryGuidanceText(guidance,target));
    assert.match(text,/Required approvals · native effective rule: 0/);assert.match(text,/Dismiss stale approvals · native effective rule: true/);
    assert.match(text,/Allow force push · native effective rule: false/);assert.match(text,/Status check contexts · native effective rule: \["unit","integration"\]/);
    assert.ok(text.indexOf('Required approvals · native effective rule')<text.indexOf('opaque-target-id'));
    guidance.observation.observations.effectiveRule={state:'UNAVAILABLE',reason:'Native selection missing'};
    const unavailable=summary(repositoryGuidanceText(guidance,target));
    assert.match(unavailable,/Effective rule requirements: UNAVAILABLE · "Native selection missing"/);
    assert.match(unavailable,/Required approvals · branch summary only: 2/);
    assert.doesNotMatch(unavailable,/Required approvals · native effective rule:|Allow force push · native effective rule:/);
    const branch = guidance.observation.observations.branch.value.fields;
    branch.protected = observed(false);
    branch.effective_branch_protection_name = observed('feature/*');
    guidance.observation.status = 'PARTIAL';
    guidance.observation.observations.effectiveRule.reason = 'Protection and native selection disagree';
    const conflict = summary(repositoryGuidanceText(guidance, target, 'ko'));
    assert.match(conflict, /선택한 브랜치 보호 여부: OBSERVED false/);
    assert.match(conflict, /Gitea가 지정한 규칙: "feature\/\*"/);
    assert.match(conflict, /적용 규칙 확인 불가 · UNAVAILABLE/);
    assert.match(conflict, /필요한 승인 수 · 브랜치 요약만 확인: 2/);
    assert.doesNotMatch(conflict, /필요한 승인 수 · Gitea 적용 규칙/);
    branch.effective_branch_protection_name = observed('');
    guidance.observation.status = 'OBSERVED';
    guidance.observation.observations.effectiveRule.reason = 'No rule named';
    const clear = summary(repositoryGuidanceText(guidance, target));
    assert.match(clear, /Gitea reports this branch as unprotected/);
    assert.doesNotMatch(clear, /Effective rule requirements: UNAVAILABLE/);
    delete branch.protected;
    assert.doesNotMatch(summary(repositoryGuidanceText(guidance, target)), /reports this branch as unprotected/);
});

test('GitHub unavailable policy is not reported as no rules or native write permission',()=>{
    const github={owner:'owner',repository:'repo',repositoryId:9,actorUserId:7,repositoryNodeId:'R9',ownerId:7,visibility:'public'};
    const text=summary(repositoryGuidanceText({targetId:'target',branch:'main',limitations:[],observation:{policy:null,mergeMethods:{allow_merge_commit:false},conditions:['Policy visibility unavailable'],activation:'disabled'}},github));
    assert.match(text,/Provider: "github"/);assert.match(text,/GitHub policy: UNAVAILABLE/);
    assert.match(text,/GitHub merge methods.allow_merge_commit: false/);assert.match(text,/Policy visibility unavailable/);
    assert.doesNotMatch(text,/no rules|write permission granted/i);
});

test('GitHub guidance attributes visible shared rules without suggesting permission or an empty inventory',()=>{
    const github={owner:'owner',repository:'repo',repositoryId:9,actorUserId:7,repositoryNodeId:'R9',visibility:'public'};
    const source={sourceType:'Organization',source:'owner',rulesetId:22,supported:true},head='b'.repeat(40);
    const observation={policy:{completeVisibleInputs:false,sets:[],applicableSetKeys:[]},mergeMethods:{allow_rebase_merge:true},
        branchRules:{state:'OBSERVED',head,rules:[
            {...source,type:'pull_request',parameters:{required_approving_review_count:0,dismiss_stale_reviews_on_push:false,
                require_code_owner_review:true,require_last_push_approval:false,required_review_thread_resolution:true,
                allowed_merge_methods:['squash'],require_extra_approval_for_unattributed_changes:true}},
            {...source,type:'required_status_checks',parameters:{required_status_checks:[{context:'test',integration_id:81}],
                strict_required_status_checks_policy:false,do_not_enforce_on_create:true}},
            {...source,type:'custom_rule',supported:false},
        ]}};
    const guidance={targetId:'target',branch:'feature/one',limitations:[],observation};
    const read=locale=>summary(repositoryGuidanceText(guidance,github,locale));
    const before=JSON.stringify(guidance),en=read('en'),ko=read('ko');
    assert.ok(en.includes(head));assert.match(en,/"Organization" · "owner" · 22 · "pull_request"/);
    assert.match(en,/Required pull request approvals: 0/);assert.match(en,/Require approval of the last push: false/);
    assert.match(en,/Allowed merge methods for this rule: \["squash"\]/);
    assert.match(en,/Extra approval for unattributed changes: true/);
    assert.match(en,/Required checks and app IDs: \[\{"context":"test","integration_id":81\}\]/);
    assert.match(en,/Require the branch to be up to date: false/);assert.match(en,/Skip checks on creation: true/);
    assert.match(en,/custom_rule.*\nInspect this rule in GitHub/);
    assert.match(en,/Full GitHub rule-set inventory · UNAVAILABLE/);
    assert.doesNotMatch(en,/GitHub visible rule sets: \[\]|GitHub applicable rule-set keys: \[\]/);
    assert.match(ko,/필요한 풀 리퀘스트 승인 수: 0/);assert.match(ko,/필수 검사와 앱 ID: .*81/);
    assert.match(ko,/최신 브랜치 상태 필요: false/);assert.match(ko,/GitHub에서 직접 확인하세요/);
    assert.equal(JSON.stringify(guidance),before);
    observation.branchRules.rules=[];
    assert.match(read('en'),/No branch rules were observed.*classic protection may still apply/);
    observation.branchRules={state:'UNAVAILABLE',reason:'Read denied'};
    assert.match(read('ko'),/확인 불가.*\n"Read denied"/);
    assert.doesNotMatch(read('en'),/No branch rules were observed/);
});

test('a rule omitted by the display limit never leaves a requirement under a different source',()=>{
    const github={owner:'owner',repository:'repo',repositoryId:9,actorUserId:7,repositoryNodeId:'R9',visibility:'public'};
    const rule={type:'required_status_checks',supported:true,sourceType:'Repository',source:'owner/repo',rulesetId:1,
        parameters:{required_status_checks:[{context:'test'}],strict_required_status_checks_policy:true}};
    const text=summary(repositoryGuidanceText({targetId:'target',branch:'main',limitations:[],observation:{
        policy:null,mergeMethods:null,branchRules:{state:'OBSERVED',head:'a'.repeat(40),rules:[rule,
            {...rule,rulesetId:2,sourceType:'Enterprise',source:'가'.repeat(3000),parameters:{
                required_status_checks:[{context:'other'}],strict_required_status_checks_policy:false}},
        ]}}},github));
    assert.match(text,/Require the branch to be up to date: true/);
    assert.doesNotMatch(text,/other|Require the branch to be up to date: false/);
    assert.match(text,/omitted whole/);
    assert.match(text,/fresh read, use repo guide --home HOME --target TARGET_ID --branch BRANCH --credential-profile FILE/);
    assert.doesNotMatch(text,/for the original record/);
});

test('GitLab branch guidance summarizes project flags and keeps denied approvals distinct from observed empty rules', () => {
    const observed = value => ({state:'OBSERVED',value});
    const denied = {state:'UNAVAILABLE',reason:'Native collection denied (HTTP 403)'};
    const gitlab = {...target, provider:'gitlab'};
    const guidance = {
        targetId:'gitlab-target',branch:'release',limitations:[],
        observation:{kind:'repository-observation',provider:'gitlab',status:'PARTIAL',
            repository:{settings:{
                only_allow_merge_if_pipeline_succeeds:observed(true),
                allow_merge_on_skipped_pipeline:observed(false),
                only_allow_merge_if_all_discussions_are_resolved:observed('invalid'),
            }},
            observations:{branch:observed({fields:{protected:observed(true)}}),approvalRules:denied}},
    };
    const before = JSON.stringify(guidance);
    const text = summary(repositoryGuidanceText(guidance,gitlab));
    assert.ok(text.indexOf('GitLab project merge settings') < text.indexOf('Native field observations'));
    assert.match(text,/Require a successful pipeline: OBSERVED true/);
    assert.match(text,/Allow merge on a skipped pipeline: OBSERVED false/);
    assert.match(text,/Require all discussions resolved: UNAVAILABLE/);
    assert.match(text,/Selected branch is protected: OBSERVED true/);
    assert.match(text,/Project approval rules: UNAVAILABLE · "Native collection denied \(HTTP 403\)"/);
    assert.match(text,/Check the merge request for applicable approvals and inherited requirements/);
    assert.equal(JSON.stringify(guidance),before);

    guidance.observation.observations.approvalRules = observed([]);
    const korean = summary(repositoryGuidanceText(guidance,gitlab,'ko'));
    assert.match(korean,/GitLab 프로젝트 병합 설정/);
    assert.match(korean,/파이프라인 성공 필요: OBSERVED true/);
    assert.match(korean,/프로젝트 승인 규칙: OBSERVED · 원본 상세에서 확인/);
    assert.doesNotMatch(korean,/승인 규칙: OBSERVED \[\]/);
});

test('whole-field bounds keep controls inert and never substitute shortened plausible identities',()=>{
    const original=view(),oversized='UNIQUE-BEGIN-'+'한'.repeat(20000)+'-UNIQUE-END';
    original.plan.steps[0].fields.push({path:'controlled\x1b[31m\u009b',before:false,intended:'\n\u0085'});
    original.plan.steps[0].fields.push({path:'large',before:null,intended:oversized});
    const text=repositoryPlanText(original),first=summary(text);
    assert.match(first,/Original plan: "original-plan"/);assert.match(first,/summary fields omitted whole/);
    assert.match(text,/Original details omitted as a whole/);assert.doesNotMatch(text,/UNIQUE-BEGIN|UNIQUE-END/);
    assert.doesNotMatch(text,/[\x00-\x09\x0b-\x1f\x7f-\x9f]/u);assert.ok(Buffer.byteLength(text)<50000);
    assert.match(repositoryTargetText('target',target),/^Registered repository identity · current permissions have not been observed/);
});

test('application review shows every complete selected field or refuses before it can be confirmed',()=>{
    const original=view(),long='exact-context-'+('x'.repeat(9000));
    original.plan.steps[0].fields=[{path:'status_check_contexts',before:[],intended:[long]}];
    const reviewed=repositoryPlanText(original,true);
    assert.ok(summary(reviewed).includes(long),'A field above the read-only 8192-byte cap must stay complete in an allowed review');
    assert.doesNotMatch(summary(reviewed),/omitted/);
    original.plan.steps[0].fields[0].before=['y'.repeat(28000)];
    assert.throws(()=>repositoryPlanText(original,true),/Complete repository application review.*36000.*Original plan original-plan.*repo plan --plan/);
    const staleHint={...view(),phase:'UNKNOWN',nextAction:'reconcileRepositoryConfiguration (read-only; no replay)'};
    assert.doesNotMatch(repositoryPlanText(staleHint),/Next: choose Reconcile original request/);
    const forwarded={...view().steps[0],state:'UNKNOWN',forwardRevision:2,revision:1,transportOutcome:'uncertain'};
    assert.match(repositoryPlanText({...view(),phase:'CONFIRMED',steps:[forwarded]}),/Next: choose Reconcile original request \(read only\)/);
});
