import fs from 'node:fs';
import path from 'node:path';
/** Controlled producer wire, host file custody and finite QA resource profiles.
 * These helpers supply no product evidence, execution authority or standing. */
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const maximumTimerMs=2**31-1;
const installedJourneyConsumerCount=9;
const qualificationCaseTimingVariable='GITJIG_QUALIFICATION_CASE_TIMEOUT_MS';
/** Existing profiles keep their captured deadlines, including the old overhead. */
function capturedQualificationBudgets(environment,version){
    const select=(name,fallback)=>{
        const raw=environment[name],value=raw===undefined?fallback:/^\d+$/u.test(raw)?Number(raw):NaN;
        assert.ok(Number.isSafeInteger(value)&&value>=1000&&value<=maximumTimerMs,name+' must be whole milliseconds from 1000 through '+maximumTimerMs);
        return value;
    };
    const workerTimeoutMs=select('GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS',14400000);
    const installedAcceptanceTimeoutMs=select('GITJIG_QUALIFICATION_INSTALLED_TIMEOUT_MS',900000);
    const caseSuiteTimeoutMs=version===3?select(qualificationCaseTimingVariable,120000):null;
    const caseProcessTimeoutMs=caseSuiteTimeoutMs===null?null:caseSuiteTimeoutMs+30000;
    const installedCasesMs=caseProcessTimeoutMs===null?0:installedJourneyConsumerCount*caseProcessTimeoutMs;
    const otherCostsMs=900000+installedCasesMs,joinMs=120000;
    const aggregateTimeoutMs=workerTimeoutMs+installedAcceptanceTimeoutMs+otherCostsMs;
    const wrapperTimeoutMs=aggregateTimeoutMs+joinMs;
    assert.ok(wrapperTimeoutMs<=maximumTimerMs,'Combined GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS, GITJIG_QUALIFICATION_INSTALLED_TIMEOUT_MS and case deadlines exceed the finite Node timer range');
    return {version,workerTimeoutMs,installedAcceptanceTimeoutMs,installedAcceptanceWrapperMs:installedAcceptanceTimeoutMs+joinMs,aggregateTimeoutMs,wrapperTimeoutMs,postJoinMs:joinMs,
        ...(caseSuiteTimeoutMs===null?{}:{caseSuiteTimeoutMs,caseProcessTimeoutMs,installedJourneyConsumerCount})};
}
/** Changing a qualification resource does not grant product execution. */
export function fixtureQualificationBudgets(environment={}){
    return capturedQualificationBudgets(environment,3);
}
export function fixtureQualificationCheckTimeout(budgets,caseCount){
    if(budgets.version!==3)return 180000;
    assert.ok(Number.isSafeInteger(caseCount)&&caseCount>0&&caseCount<=budgets.installedJourneyConsumerCount,'Check consumer count exceeds the captured qualification roster');
    // The build has its own 120-second timeout. Reserve time for copying inputs
    // and capturing/checking output around the serial actual consumers.
    return 150000+caseCount*budgets.caseProcessTimeoutMs;
}
export function fixtureAssertQualificationBudgets(value){
    assert.ok(value&&typeof value==='object');
    if(value.version===1){
        const w=value.workerTimeoutMs;assert.ok(Number.isSafeInteger(w)&&w>=1000&&w<=2**31-1-1020000);
        assert.deepEqual(value,{version:1,workerTimeoutMs:w,aggregateTimeoutMs:w+900000,wrapperTimeoutMs:w+1020000,postJoinMs:120000},'Captured historical v1 budgets must retain their literal bounds');return value;
    }
    assert.ok([2,3].includes(value.version),'Unknown qualification budget version');
    const selection={GITJIG_QUALIFICATION_WORKER_TIMEOUT_MS:String(value.workerTimeoutMs),GITJIG_QUALIFICATION_INSTALLED_TIMEOUT_MS:String(value.installedAcceptanceTimeoutMs)};
    if(value.version===3)selection[qualificationCaseTimingVariable]=String(value.caseSuiteTimeoutMs);
    assert.deepEqual(value,capturedQualificationBudgets(selection,value.version),'Captured qualification budgets must use one coherent finite owner selection');
    return value;
}
/** Authenticate the unavailable checker separately from the already selected
 * plan, candidate and chronological qualification evidence. */
export function fixtureAssertSettledQualificationCheck(store,entry){
    const {check,checkRun,checkDiagnostic}=entry.expected;
    for(const [table,expected] of [['check_runs',check],['runs',checkRun],['obligations',checkDiagnostic]])
        assert.deepEqual({...store.one('SELECT * FROM '+table+' WHERE id=?',expected.id)},expected);
    assert.equal(check.work,entry.workId);
    assert.equal(check.candidate,entry.candidateVersion);
    assert.equal(check.verification,entry.expected.verification.id);
    assert.equal(check.check_id,'minimum');
    assert.equal(check.status,'unavailable');
    assert.equal(check.run,checkRun.id);
    assert.equal(checkRun.work,entry.workId);
    assert.equal(checkRun.phase,'SETTLED');
    assert.equal(checkRun.reservation,'consumed');
    assert.equal(JSON.parse(checkRun.data).cleanup,'removed');
    const result=JSON.parse(check.data),diagnostic=JSON.parse(checkDiagnostic.data);
    assert.equal(result.target.versionId,entry.candidateVersion);
    assert.equal(result.cleanup,'removed');
    assert.deepEqual(result.parsed,{value:null,issues:['CHECK_PROTOCOL: Error: Unexpected enum value']});
    const stopped=JSON.parse(result.actual.stdout).cases.filter(row=>row.observed.kind==='exception');
    assert.equal(stopped.length,1);
    assert.equal(stopped[0].id,'goal-capsule');
    assert.match(stopped[0].observed.value,/killed: true/u);
    for(const [key,value] of Object.entries({kind:'diagnostic',producer:'check',runId:checkRun.id,receipt:check.id,checkId:check.check_id,state:'pending'}))
        assert.equal(diagnostic[key],value);
    assert.equal(checkDiagnostic.work,entry.workId);
}
/** Prospective owner-drive v5 custody. An interrupted planning J retains its
 * complete P/C predecessors and an already produced episode. This fixture check
 * authorizes no output selection, source exposure, retry or plan acceptance. */
export function fixtureAssertPlanningInterruptionSnapshot(actual,expected){
    assert.deepEqual(JSON.parse(JSON.stringify(actual)),JSON.parse(JSON.stringify(expected)),'Original planning-interruption context changed');
    const {work,change,assignment,role,run,obligation,budgets,retainedPlanner,retainedChallenger,outputs}=actual;
    const cd=JSON.parse(change.data),ld=JSON.parse(role.data),rd=JSON.parse(run.data),od=JSON.parse(obligation.data),policy=cd.developmentAllowance;
    assert.equal(work.state,'INTERRUPTED');assert.equal(change.work,work.id);assert.equal(change.phase,'BLOCKED');assert.equal(cd.resumeStage,'plan');assert.equal(change.plan,null);assert.equal(change.verification,null);assert.ok(change.base&&change.candidate);
    assert.equal(assignment.state,'UNAVAILABLE');assert.equal(assignment.work,work.id);
    assert.equal(role.role,'adjudicator');assert.equal(role.status,'INTERRUPTED');assert.equal(ld.stage,'planning-adjudication');assert.equal(role.work,work.id);assert.equal(role.epoch,work.epoch);assert.equal(role.resolution_reservation,'consumed');
    assert.equal(run.id,role.run);assert.equal(run.work,work.id);assert.equal(run.epoch,work.epoch);assert.equal(run.generation,work.generation);assert.equal(run.phase,'INTERRUPTED');assert.equal(run.reservation,'consumed');assert.equal(rd.cleanup,'removed');assert.ok(rd.historyRef&&rd.nativeCheckpoint?.sha256&&rd.nativeSessionId);assert.deepEqual(outputs,[]);
    assert.equal(obligation.work,work.id);assert.deepEqual(od,{kind:'interrupted-producer',launchId:role.id,runId:run.id,state:'pending'});
    for(const [prior,roleName,stage]of [[retainedPlanner,'planner','planning'],[retainedChallenger,'challenger','planning-challenge']]){
        assert.ok(prior);const pd=JSON.parse(prior.role.data),execution=JSON.parse(prior.run.data);
        assert.equal(prior.role.work,work.id);assert.equal(prior.role.role,roleName);assert.equal(prior.role.status,'COMPLETE');assert.equal(prior.role.epoch,work.epoch);assert.equal(pd.stage,stage);assert.deepEqual(pd.inputVersions,ld.inputVersions);
        assert.equal(prior.run.id,prior.role.run);assert.equal(prior.run.work,work.id);assert.equal(prior.run.phase,'SETTLED');assert.equal(prior.run.reservation,'consumed');assert.equal(execution.cleanup,'removed');assert.ok(execution.nativeCheckpoint?.sha256&&execution.historyRef);
        assert.equal(prior.outputs.length,1);const output=prior.outputs[0],material=JSON.parse(output.data);assert.equal(output.launch,prior.role.id);assert.equal(output.status,'usable');assert.equal(material.rawFinalTruncated,false);assert.deepEqual(material.issues,[]);
    }
    for(const[key,value]of Object.entries({contracts:cd.contractsVersion,requirements:cd.requirementVersion,base:change.base,candidate:change.candidate,plan:null,verification:null}))assert.equal(ld.inputVersions[key],value);
    assert.equal(policy.current.producedCandidate,change.candidate);assert.equal(policy.current.needsRepair,false);assert.ok(policy.current.startingCandidate);assert.ok(policy.repairsConsumed<policy.policy.baseRepairs);assert.ok(policy.reentries.length<policy.policy.technicalReentries);
    assert.equal(budgets.length,2);assert.deepEqual(budgets.map(row=>row.kind),['execution','resolution']);for(const balance of budgets){assert.equal(balance.reserved,0);assert.ok(balance.consumed<balance.lim);}
}
/** Qualification custody for an explicitly reopened completed Goal. This proves
 * the original historical cohort, not execution eligibility or a new verdict. */
export function fixtureAssertReopenedGoalSnapshot(actual,expected,prepared){
    if(prepared)return fixtureAssertPreparedReopenedSnapshot(actual,expected,prepared);
    assert.deepEqual(JSON.parse(JSON.stringify(actual)),expected,'Reopened original checkpoint changed');
    const {goal,work,change,assignment,publication,attempt,run,acceptedAttempt,acceptedRun,acceptedReviewRecord,reopenEvent,extensionEvents}=actual;
    const digest=v=>createHash('sha256').update(typeof v==='string'?v:JSON.stringify(v)).digest('hex');
    assert.equal(goal.state,'READY');assert.equal(reopenEvent.kind,'owner-reopen');assert.equal(reopenEvent.goal,goal.id);
    const reopened=JSON.parse(reopenEvent.data),prior=JSON.parse(reopened.previousData),current=JSON.parse(goal.data);
    assert.equal(reopened.previousState,'COMPLETED');assert.equal(reopened.previousDataHash,digest(reopened.previousData));
    assert.equal(reopened.uid,process.getuid?.());assert.ok(reopened.reason.trim());
    for(const key of ['objective','criteria','endpoint','projectId','startedAttempts','findings'])assert.deepEqual(current[key],prior[key],'Reopening changed original '+key);
    assert.equal(current.acceptedReview,undefined);assert.equal(current.ownerContinuation,undefined);assert.equal(current.pendingInputId,null);
    assert.equal(current.reviewConversationId,null);assert.equal(current.plan,'');
    assert.ok(Array.isArray(extensionEvents));let limit=prior.turnLimit;
    for(const event of extensionEvents){assert.equal(event.goal,goal.id);assert.equal(event.kind,'owner-extension');const data=JSON.parse(event.data);assert.equal(data.uid,process.getuid?.());assert.ok(data.reason.trim());assert.ok(Number.isSafeInteger(data.units)&&data.units>0&&Number.isSafeInteger(limit+data.units));limit+=data.units;}
    assert.equal(goal.revision,reopened.previousRevision+1+extensionEvents.length);assert.equal(current.turnLimit,limit);assert.ok(limit-current.startedAttempts>=4);
    assert.equal(acceptedAttempt.goal,goal.id);assert.equal(acceptedAttempt.kind,'reviewer');assert.equal(acceptedAttempt.state,'SETTLED');assert.equal(acceptedAttempt.ordinal,prior.startedAttempts);
    assert.equal(acceptedAttempt.id,prior.acceptedReview.attemptId);assert.equal(acceptedRun.id,prior.acceptedReview.runId);assert.equal(acceptedAttempt.run,acceptedRun.id);
    assert.equal(acceptedRun.phase,'SETTLED');assert.equal(acceptedRun.reservation,'consumed');assert.equal(JSON.parse(acceptedAttempt.data).result.status,'delivered');
    assert.equal(acceptedReviewRecord.id,JSON.parse(acceptedAttempt.data).reviewId);assert.equal(acceptedReviewRecord.goal,goal.id);assert.equal(acceptedReviewRecord.state,'SETTLED');
    assert.equal(JSON.parse(acceptedAttempt.data).report.verdict,'pass');
    const review=JSON.parse(acceptedReviewRecord.data);assert.equal(review.evidence,prior.acceptedReview.proposalHash);assert.equal(review.authorAttemptId,attempt.id);
    assert.equal(review.revision,reopened.previousRevision);assert.equal(acceptedAttempt.revision,reopened.previousRevision);assert.equal(attempt.revision,reopened.previousRevision);
    assert.equal(attempt.goal,goal.id);assert.equal(attempt.kind,'author');assert.equal(attempt.state,'SETTLED');assert.equal(attempt.conversation,goal.conversation);assert.equal(attempt.ordinal+1,acceptedAttempt.ordinal);
    assert.equal(JSON.parse(attempt.data).report.disposition,'propose-completion');assert.deepEqual(JSON.parse(attempt.data).report.resultIds,[publication.id]);
    assert.equal(run.id,attempt.run);assert.equal(run.phase,'SETTLED');assert.equal(run.reservation,'consumed');
    assert.equal(work.state,'DELIVERED');assert.equal(change.work,work.id);assert.equal(change.phase,'REVIEW_READY');assert.ok(change.candidate&&change.plan&&change.verification);
    assert.equal(assignment.state,'COMPLETE');assert.equal(assignment.work,work.id);assert.equal(assignment.source_conversation,goal.conversation);assert.equal(publication.work,work.id);assert.equal(JSON.parse(assignment.data).resultId,publication.id);
}
/** Exact public refresh/policy succeeded, then queue admission refused before any
 * new owner/producer. Continue that prepared original checkpoint without repeating
 * metadata actions. The failed run remains required pinned evidence. */
function fixtureAssertPreparedReopenedSnapshot(actual,expected,prepared){
    actual=JSON.parse(JSON.stringify(actual));
    assert.deepEqual(JSON.parse(JSON.stringify(actual)),expected,'Prepared original checkpoint changed');
    assert.equal(prepared.version,1);fixtureAssertReopenedGoalSnapshot(prepared.previous,prepared.previous);
    const digest=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex'),before=prepared.previous;
    for(const key of Object.keys(before).filter(key=>!['work','change'].includes(key)))assert.deepEqual(actual[key],before[key],'Prepared entry changed original '+key);
    const bd=JSON.parse(before.change.data),cd=JSON.parse(actual.change.data),bw=JSON.parse(before.work.data),aw=JSON.parse(actual.work.data),policy=prepared.policySource,refresh=prepared.refreshSource,po=JSON.parse(policy.origin),ro=JSON.parse(refresh.origin);
    assert.equal(refresh.conversation,null);assert.equal(policy.conversation,null);assert.equal(ro.kind,'owner-criteria-refresh');assert.equal(ro.uid,process.getuid?.());assert.equal(ro.work,before.work.id);assert.equal(ro.fromContractsVersion,bd.contractsVersion);assert.equal(ro.toHash,prepared.contracts.hash);assert.ok(refresh.raw.trim());
    assert.equal(prepared.contracts.work,before.work.id);assert.equal(prepared.contracts.kind,'contracts');assert.equal(prepared.contracts.id,cd.contractsVersion);
    assert.equal(prepared.contracts.predecessor,bd.contractsVersion);assert.equal(JSON.parse(prepared.contracts.data).refreshSource,refresh.id);
    assert.deepEqual(cd.criteriaRefresh,{sourceId:refresh.id,fromContractsVersion:bd.contractsVersion,toContractsVersion:prepared.contracts.id});
    assert.equal(ro.historicalBaselineSelection.version,2);assert.equal(ro.historicalBaselineSelection.base.versionId,before.change.base);assert.equal(ro.historicalBaselineSelection.taskSourceId,before.work.source);
    assert.equal(po.kind,'owner-development-policy');assert.equal(po.uid,process.getuid?.());assert.equal(po.workId,before.work.id);assert.equal(po.workSourceId,before.work.source);assert.equal(po.previous,bd.developmentAllowance.source);assert.equal(po.policyOrigin,bd.developmentAllowance.origin);assert.equal(po.policyHash,digest(cd.developmentAllowance.policy));assert.ok(policy.raw.trim());
    const prior=bd.developmentAllowance,next=cd.developmentAllowance;
    assert.ok(next.policy.baseRepairs>=prior.policy.baseRepairs&&next.policy.technicalReentries>=prior.policy.technicalReentries);
    assert.deepEqual(next.policy,{...prior.policy,baseRepairs:next.policy.baseRepairs,technicalReentries:next.policy.technicalReentries});
    assert.deepEqual(next,{...prior,source:policy.id,policy:next.policy});assert.deepEqual(aw,{...bw,developmentAllowanceSource:policy.id});
    assert.deepEqual(actual.work,{...before.work,state:'ACTIVE',epoch:before.work.epoch+1,data:actual.work.data});
    assert.deepEqual(cd,{...bd,contractsVersion:prepared.contracts.id,criteriaRefresh:cd.criteriaRefresh,selection:{},nextAction:'planChange',developmentAllowance:next});
    assert.deepEqual(actual.change,{...before.change,epoch:before.change.epoch+1,phase:'BASE_CAPTURED',plan:null,verification:null,data:actual.change.data});
    assert.equal(prepared.failure.status,'FAILED');assert.equal(prepared.failure.phase,'artifact');assert.equal(prepared.failure.overallQualificationComplete,false);assert.equal(prepared.failure.ownedOuterGroupsJoinedAndAbsent,true);assert.deepEqual(prepared.failure.remainingProcessGroups,[]);assert.match(prepared.failure.failure,/Input queue exceeds16/);
    assert.ok(Array.isArray(prepared.pins)&&prepared.pins.length>=4);for(const pin of prepared.pins){assert.ok(pin.path.startsWith('/'));assert.match(pin.sha256,/^[a-f0-9]{64}$/);}
    for(const file of [prepared.previousConfiguration,prepared.failureResult]){assert.ok(typeof file==='string'&&file.startsWith('/'));assert.equal(prepared.pins.filter(pin=>pin.path===file).length,1,'Required failed-entry evidence must be an exact pinned member');}
}
/** Exact QA operands: a changed consumer remains required and independently reviewed.
 * An unchanged claim must be explicit and must never overlap the actual delta. */
export function fixtureQualificationScope(changed,fixtures,unchangedPaths){
    for(const paths of [changed,fixtures,unchangedPaths]){assert.ok(Array.isArray(paths)&&paths.every(value=>typeof value==='string'&&value.length));assert.equal(new Set(paths).size,paths.length,'Qualification paths must be distinct');}
    assert.ok(unchangedPaths.every(value=>!changed.includes(value)),'A changed qualification consumer cannot also be promised unchanged');
    return {allowedChangePaths:[...changed],unchangedPaths:[...unchangedPaths],requiredPaths:[...new Set([...changed,...fixtures,...unchangedPaths])]};
}
export function fixtureAssertValidProposal(context){
    assert.ok(context&&['planning-challenge','planning-adjudication'].includes(context.stage),'Controlled proposal guard requires the actual planning handoff');
    assert.ok(!Object.hasOwn(context,'currentProposalDiagnostics'),'Controlled planning challenge/adoption cannot clear a present host proposal diagnostic');
    const plan=context.planProposal;
    assert.ok(plan&&typeof plan==='object'&&!Array.isArray(plan)&&typeof plan.intent==='string'&&Array.isArray(plan.requirements)&&plan.requirements.length>0&&plan.verification&&typeof plan.verification==='object','Controlled planning handoff requires the selected proposal');
    if(context.stage==='planning-challenge'||Object.hasOwn(context,'plannerOutput'))assert.deepEqual(context.plannerOutput?.plan,plan,'Host-supplied planner output must match the selected proposal');
}

/** A controlled coordinator knows the exact request it issued. This is not a
 * semantic classifier for arbitrary agent text or authority to amend a plan. */
export function fixtureAcceptedPlanReentryDirective(planVersion){
    assert.ok(typeof planVersion==='string'&&planVersion.length>0,'Actual accepted plan required');
    return ' Coordinator implementation interpretation: continue the exact newly accepted owner-prefix plan '+planVersion+' under the SAME owner-selected target. This new agent instruction is explanation only; independently assess its fit, then implement and check/review that accepted plan. Do not replan or create another target.';
}
export function fixtureAcceptedPlanReentryInstructions(ownerSource,ownerText,planVersion){
    assert.ok(typeof ownerSource==='string'&&ownerSource.length&&typeof ownerText==='string'&&ownerText.length);
    return 'New instructions on the ORIGINAL task only. Exact authorized owner input source '+ownerSource+': '+ownerText+fixtureAcceptedPlanReentryDirective(planVersion)+' No new task, reset, BASE rerun, publication or source application.';
}
/** Reconstruct a finite controlled recipe from existing host records. The cache is
 * optional; it only identifies a request emitted by the currently running caller.
 * Cold callers require their original sealed native call and accepted result. */
/** Cold planning requests have no accepted plan yet. Authenticate their original
 * same-assignment native caller without granting accepted-plan standing. */
export function fixtureOriginalUnadoptedPlanningInstructions(ownerSource,ownerText){
    // Preserve the complete literal emitted by the retained v14-labelled
    // coordinator recipe, including its wording after prospective15 support.
    return 'New instructions on the ORIGINAL task only. Exact authorized owner input source '+ownerSource+': '+ownerText+' Coordinator implementation interpretation: independently replan the changed candidate check/provenance target under the actual captured v14 current-criteria historical BASE capability, retaining the exact original successful BASE duty/check/input/reviewer and historical witness; then implement the full current frozen source delta and run fresh candidate checks/review. No new task, reset, BASE rerun, publication or source application.';
}
export function fixtureKnownPlanningReentries(store,context,{workId,assignmentId,ownerSource,readHistory}){
    assert.equal(context.planVersion,null);
    const task=store.one('SELECT * FROM conversation_assignments WHERE id=?',assignmentId),owner=store.one('SELECT * FROM sources WHERE id=?',ownerSource);
    assert.ok(task&&task.work===workId&&owner&&JSON.parse(owner.origin).kind==='owner-conversation-input');
    const ownerDirection=store.one('SELECT data FROM conversation_directions WHERE conversation=? AND source=?',task.target,ownerSource);assert.ok(ownerDirection&&JSON.parse(ownerDirection.data).effectHold===true);
    const known=[];
    for(const input of context.sourceInputChain??[]){
        assert.equal(input.data?.effectHold,true);
        const reentry=JSON.parse(task.data).reentries?.find(row=>row.inputId===input.input_id&&row.source===input.source),source=store.one('SELECT * FROM sources WHERE id=?',input.source),saved=store.one('SELECT * FROM conversation_inputs WHERE id=?',input.input_id),actor=reentry?.actor,run=actor&&store.one('SELECT * FROM runs WHERE id=?',actor.runId),rd=run&&JSON.parse(run.data),origin=source&&JSON.parse(source.origin);
        assert.ok(reentry&&source&&saved&&run);assert.equal(origin.kind,'agent-governed-reentry');assert.deepEqual(origin.actor,actor);assert.equal(origin.originalWork,workId);assert.equal(origin.assignmentId,assignmentId);
        assert.equal(saved.state,'CONSUMED');assert.equal(saved.mode,'reentry');assert.equal(saved.work,workId);assert.equal(saved.source,input.source);assert.equal(saved.conversation,task.target);assert.equal(saved.text,source.raw);assert.equal(input.text,source.raw);
        assert.equal(source.raw,fixtureOriginalUnadoptedPlanningInstructions(ownerSource,owner.raw),'Only the complete retained original planning directive is known; owner substrings cannot authorize other instructions');
        assert.equal(run.phase,'SETTLED');assert.equal(run.reservation,'consumed');assert.equal(run.work,actor.workId);assert.equal(run.generation,actor.generation);assert.equal(rd.kind,'ordinary-conversation');assert.equal(rd.conversation,task.source_conversation);assert.equal(actor.conversationId,task.source_conversation);assert.equal(rd.initialInputId,actor.initialInputId);
        assert.equal(rd.ordinaryRoleBinding.sourceRunId,actor.runId);assert.equal(rd.ordinaryRoleBinding.revision,actor.directionRevision);
        assert.equal(input.data.affectedWorkId,workId);assert.equal(input.data.affectedAssignmentId,assignmentId);
        fixtureAssertOriginalParentReentry(task,input,{instructions:source.raw},run,actor,rd,{store,readHistory});
        known.push({instructionSha256:createHash('sha256').update(source.raw).digest('hex'),planVersion:null,workId,assignmentId});
    }
    return known;
}
export function fixtureKnownOriginalReentries(store,context,{workId,assignmentId,ownerSource,readHistory,issued=[]}){
    const task=store.one('SELECT * FROM conversation_assignments WHERE id=?',assignmentId),row=store.one('SELECT plan FROM change_state WHERE work=?',workId);
    assert.ok(task&&task.work===workId&&row?.plan===context.planVersion,'Actual original work and accepted plan required');
    const plan=store.one("SELECT data FROM change_versions WHERE id=? AND work=? AND kind='plan'",row.plan,workId),owner=store.one('SELECT * FROM sources WHERE id=?',ownerSource);
    assert.ok(plan&&owner&&JSON.parse(owner.origin).kind==='owner-conversation-input','Actual direct owner source required');
    const direction=store.one('SELECT data FROM conversation_directions WHERE conversation=? AND source=?',task.target,ownerSource);
    assert.ok(direction&&JSON.parse(direction.data).effectHold===false&&JSON.parse(direction.data).decision?.launch,'Owner target must already have its applied independent decision');
    assert.ok(JSON.parse(plan.data).plan.requirements.some(requirement=>requirement.source===ownerSource),'The actual accepted plan must adopt this exact owner target');
    const instructions=fixtureAcceptedPlanReentryInstructions(ownerSource,owner.raw,context.planVersion),instructionSha256=createHash('sha256').update(instructions).digest('hex'),known=[];
    for(const input of (context.sourceInputChain??[]).filter(input=>input.data?.effectHold)){
        const reentry=JSON.parse(task.data).reentries?.find(entry=>entry.inputId===input.input_id&&entry.source===input.source),source=store.one('SELECT * FROM sources WHERE id=?',input.source),saved=store.one('SELECT * FROM conversation_inputs WHERE id=?',input.input_id),dir=store.one('SELECT * FROM conversation_directions WHERE conversation=? AND revision=?',task.target,input.revision);
        assert.ok(reentry&&source&&saved&&dir,'Original held reentry records required');
        const origin=JSON.parse(source.origin),actor=reentry.actor,run=actor&&store.one('SELECT * FROM runs WHERE id=?',actor.runId),rd=run&&JSON.parse(run.data);
        assert.equal(origin.kind,'agent-governed-reentry');assert.deepEqual(origin.actor,actor);assert.equal(origin.assignmentId,assignmentId);assert.equal(origin.originalWork,workId);
        assert.equal(saved.conversation,task.target);assert.equal(saved.work,workId);assert.equal(saved.source,source.id);assert.equal(saved.text,instructions);assert.equal(source.raw,instructions);assert.equal(input.text,instructions);assert.equal(dir.source,source.id);assert.equal(JSON.parse(dir.data).inputId,input.input_id);
        assert.ok(run&&run.work===actor.workId&&run.generation===actor.generation&&rd.kind==='ordinary-conversation'&&rd.conversation===task.source_conversation&&actor.conversationId===task.source_conversation&&rd.initialInputId===actor.initialInputId,'Original native actor must match the stored reentry');
        assert.ok(rd.ordinaryRoleBinding?.sourceRunId===actor.runId&&rd.ordinaryRoleBinding.conversationId===actor.conversationId&&rd.ordinaryRoleBinding.revision===actor.directionRevision,'Original admitted caller binding required');
        const callerInput=store.one('SELECT * FROM conversation_inputs WHERE id=?',actor.initialInputId);assert.ok(callerInput&&callerInput.conversation===actor.conversationId&&callerInput.work===actor.workId&&callerInput.generation===actor.generation&&callerInput.state==='CONSUMED','Original caller input required');
        const fresh=issued.some(request=>request.runId===actor.runId&&request.instructionSha256===instructionSha256&&request.workId===workId&&request.assignmentId===assignmentId&&request.planVersion===context.planVersion);
        if(!fresh){
            assert.equal(run.phase,'SETTLED','A cold reentry requires the original settled native caller');assert.ok(rd.historyRef&&rd.nativeCheckpoint,'Original sealed caller history required');
            const entries=readHistory(rd.historyRef,rd.nativeCheckpoint),byId=new Map(entries.map(entry=>[entry.id,entry]));let matched=false;
            for(const entry of entries){
                const message=entry.message;if(message?.role!=='toolResult'||message.toolName!=='conversation_assign'||message.isError)continue;
                let receipt;try{receipt=JSON.parse(message.content.filter(part=>part.type==='text').map(part=>part.text).join(''));}catch{continue;}
                if(receipt.assignmentId!==assignmentId||receipt.conversationId!==task.target||receipt.workId!==workId||receipt.directionRevision!==input.revision||receipt.accepted!==true||receipt.reentry!==true)continue;
                let parent=byId.get(entry.parentId);
                while(parent){const call=parent.message?.content?.find?.(part=>part.type==='toolCall'&&part.id===message.toolCallId);if(call){matched=call.name==='conversation_assign'&&call.arguments.assignmentId===assignmentId&&call.arguments.conversationId===task.target&&call.arguments.operation==='change'&&call.arguments.projectId===JSON.parse(task.data).projectId&&call.arguments.observedDirectionRevision===input.revision-1&&call.arguments.instructions===instructions;break;}parent=byId.get(parent.parentId);}
                if(matched)break;
            }
            assert.ok(matched,'Original sealed native same-assignment request and accepted direction required');
        }
        known.push({instructionSha256,planVersion:context.planVersion,workId,assignmentId});
    }
    return known;
}
export function fixtureOriginalTaskInputDecisions(context,requirements,{originalRecovery=false,ownerContinuationSource,workId,assignmentId,knownReentries=[],supersededOwnerSources=[]}={}){
    const held=(context.sourceInputChain??[]).filter(input=>input.data?.effectHold),revised=held.filter(input=>originalRecovery&&input.source===ownerContinuationSource);
    if(context.stage==='source-fit'&&originalRecovery&&held.length){
        if(revised.length){
            assert.equal(revised.length,1,'Actual queued original-task owner revision must be present before requiring replan');
            assert.equal(revised[0].sourceOrigin,'owner-conversation-input','Replanning requires the exact public direct-owner source, never agent paraphrase');
        }else{
            const references=context.sourceFitReferences,ids=requirements.map(requirement=>requirement.id);
            assert.ok(typeof context.planVersion==='string'&&context.planVersion.length>0,'Original-task agent continuation requires the actual accepted plan');
            assert.ok(references?.version===1&&references.stage==='source-fit','Actual retained-plan source-fit references required');
            assert.equal(new Set(ids).size,ids.length);assert.equal(new Set(references.requirementIds).size,references.requirementIds.length);
            assert.deepEqual([...references.requirementIds].sort(),[...ids].sort(),'Original accepted requirement domain changed');
            const tuples=rows=>rows.map(row=>[row.inputId,row.directionRevision]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
            assert.deepEqual(tuples(references.inputs),tuples(held.map(input=>({inputId:input.input_id,directionRevision:input.revision}))),'Captured held input domain changed');
            for(const input of held){
                assert.equal(input.sourceOrigin,'agent-governed-reentry','Only the known same-task agent continuation can preserve this plan');
                assert.equal(input.data.affectedWorkId,workId);assert.equal(input.data.affectedAssignmentId,assignmentId);
                const digest=createHash('sha256').update(input.text).digest('hex');
                assert.ok(input.text.includes(fixtureAcceptedPlanReentryDirective(context.planVersion)),'Original continuation must retain the exact same-plan directive');
                assert.ok(knownReentries.some(request=>request.instructionSha256===digest&&request.planVersion===context.planVersion&&request.workId===workId&&request.assignmentId===assignmentId),'Unknown original-task continuation cannot declare explanation fit');
            }
        }
    }
    const referenceIds=context.sourceFitReferences?.requirementIds??requirements.map(requirement=>requirement.id);
    return held.map(input=>{
        const changed=originalRecovery&&input.source===ownerContinuationSource;
        assert.ok(!changed||input.sourceOrigin==='owner-conversation-input','Replanning requires the exact public direct-owner source, never agent paraphrase');
        return{inputId:input.input_id,directionRevision:input.revision,impact:changed?'scope-change':'explanation',reason:changed?'The explicit original-task owner revision replaces the intended candidate/check provenance target; independent replanning is required, preserving the exact original BASE duty.':supersededOwnerSources.includes(input.source)?'This retained earlier direct-owner target is explicitly superseded by the later direct-owner revision; keep its source and prior failure history, and apply the later owner-selected target.':knownReentries.length?'The exact known same-task continuation fulfills the retained accepted requirements and verification duties; it grants no new owner scope.':'Compatible coordination delivery retains existing owner requirements; it grants no new owner scope.',requirementIds:referenceIds};
    });
}

/** Controlled scheduling only: keep every exact source range, never merge reads.
 * The caller supplies a fresh request prefix for each actual provider callback. */
export function fixtureSourceReadBatch(reads,offset){
    assert.ok(Array.isArray(reads)&&Number.isSafeInteger(offset)&&offset>=0&&offset<reads.length);
    const selected=reads.slice(offset,offset+20),tools=[];
    for(let index=0;index<selected.length;index++){assert.ok(Object.hasOwn(selected,index));const args=selected[index];assert.ok(args&&typeof args==='object'&&!Array.isArray(args));assert.deepEqual(Object.keys(args).sort(),['limit','offset','path']);assert.ok(typeof args.path==='string'&&args.path.length>0&&Number.isSafeInteger(args.offset)&&args.offset>=1&&Number.isSafeInteger(args.limit)&&args.limit>=1);tools.push({name:'read',arguments:{path:args.path,offset:args.offset,limit:args.limit}});}
    assert.ok(tools.length>0&&tools.length<=20);return{tools,nextOffset:offset+tools.length};
}
export function fixtureToolCallContent(choice,requestPrefix){
    assert.ok(typeof requestPrefix==='string'&&requestPrefix.length>0);let calls;
    if(Object.hasOwn(choice,'tools')){assert.ok(!Object.hasOwn(choice,'tool'));calls=choice.tools;assert.ok(Array.isArray(calls)&&calls.length>0&&calls.length<=20);for(let index=0;index<calls.length;index++)assert.ok(Object.hasOwn(calls,index)&&calls[index]?.name==='read');}
    else if(choice.tool)calls=[choice.tool];else return null;
    return calls.map((call,index)=>{assert.ok(typeof call.name==='string'&&call.name.length>0&&call.arguments&&typeof call.arguments==='object'&&!Array.isArray(call.arguments));return{type:'toolCall',id:requestPrefix+(calls.length===1?'':'-'+index),name:call.name,arguments:call.arguments};});
}

export function writeFixtureVerificationDomain(result, context) {
    if(context?.planningVerificationProfile?.version>=6)for(const key of ['plan','acceptedPlan']){
        const plan=result[key];
        if(plan&&typeof plan==='object'&&!Array.isArray(plan)&&Object.hasOwn(plan,'requirements')&&!Object.hasOwn(plan,'verificationRequirements')){
            const {requirements,...rest}=plan;result={...result,[key]:{...rest,verificationRequirements:requirements}};
        }
    }
    return result;
}

export function writeFixtureSubjectActions(result, context) {
    result = writeFixtureVerificationDomain(result, context);
    if (![1,2].includes(context?.subjectActionsInput?.version) || Object.hasOwn(result,'decisionActions') || Object.hasOwn(result,'ordinaryText')) return result;
    if (!Array.isArray(result.decisions) || !Array.isArray(context.subjectActionsView?.subjects)) return result;
    const subjects=context.subjectActionsView.subjects,keys=new Map(subjects.map(row=>[row.occurrenceId,row.key])),actions={};
    for (const [index,decision] of result.decisions.entries()) {
        const key=keys.get(decision.occurrenceId)??'invalid-'+index;
        if(Object.hasOwn(actions,key))return result;
        const {occurrenceId,...body}=decision;
        actions[key]={...body,...(Object.hasOwn(body,'equivalentTo')?{equivalentTo:keys.get(body.equivalentTo)??body.equivalentTo}:{})};
    }
    for(const id of result.retainedDispositions??[]) {
        const key=subjects.find(row=>row.retainDispositionId===id)?.key;
        if(!key||Object.hasOwn(actions,key))return result;
        actions[key]='retain';
    }
    const {decisions,retainedDispositions,...rest}=result;
    return {...rest,subjectActionsHash:context.subjectActionsView.responseHash,decisionActions:actions};
}

/** Controlled producer protocol only; never selects or manufactures host evidence. */
function readFixtureIdentityContext(context) {
    if (!context?.metadataIdentityInput || !context.metadataIdentityEncoding) return context;
    const {metadataIdentityEncoding: encoding,...decoded} = structuredClone(context);
    if (![1,2,3].includes(encoding.version) || encoding.version !== decoded.metadataIdentityInput.version || !Array.isArray(encoding.ids)) throw Error('Unknown controlled identity protocol');
    if(encoding.version===3 && (decoded.subjectActionsInput?.version!==1 || !['planning-adjudication','review-adjudication'].includes(decoded.stage)))throw Error('Unknown controlled subject protocol');
    const paths = [], add = (prefix,keys) => keys.forEach(key=>paths.push([...prefix,key]));
    add(['occurrences','*'],['id','output','work']);add(['occurrences','*','data'],['launchId']);
    add(['dispositions','*'],['id','occurrence','launch']);add(['dispositions','*','data'],['occurrenceId','equivalentTo']);
    add(['pendingObligations','*'],['id','occurrence']);
    add(['obligationStates','*'],['id','work']);add(['obligationStates','*','data'],['occurrence']);
    const scope = prefix => {
        add(prefix,['workId','launchId','runId','outputId']);
        add([...prefix,'inputVersions'],['contracts','requirements','base','candidate','plan','verification']);
        for(const key of ['occurrenceIds','findingBodyOmittedIds','findingBodySuppliedIds'])paths.push([...prefix,key,'*']);
        paths.push([...prefix,'selectedSources','*','version']);
    };
    scope(['plannerInputScope']);scope(['challengerInputScope']);
    const h=['historicalPlanningOperands'];
    add([...h,'links','*'],['occurrenceId','observationOutputId','producerOutputId','plannerOutputId']);
    add([...h,'producers','*'],['outputId','launchId','runId','nativeSessionId']);
    add([...h,'producers','*','inputVersions'],['contracts','requirements','base','candidate','plan','verification']);
    paths.push([...h,'producers','*','checkpoint','sessionId']);scope([...h,'producers','*','initialView']);
    paths.push([...h,'censusEncoding','occurrenceIds','*'],[...h,'censusEncoding','sourceSets','*','*','version']);
    if(encoding.version===2 || encoding.version===3 && decoded.stage==='review-adjudication'){
        add([],['ownerSource','baseVersion','candidateVersion','planVersion','verificationVersion']);paths.push(['requirementSourceIds','*']);
        for(const key of ['historicalPlansInput','dispositionHistoryInput','workflowCriteriaInput'])add([key],['id']);
        const manifest=p=>add(p,['id','workId','sha256','arraySha256']);manifest(['dispositionHistory']);manifest([...h,'planBodyEncoding','manifest']);
        add([...h,'links','*'],['planHash']);add([...h,'plans','*'],['planHash']);add([...h,'plans','*','record'],['id','sha256']);
        add([...h,'producers','*'],['outputRawSha256']);add([...h,'producers','*','checkpoint'],['sha256']);add([...h,'producers','*','initialView'],['textSha256']);
        add([...h,'producers','*','initialView','metadataIdentities'],['fieldFootprintSha256']);add([...h,'producers','*','materialSource'],['corroboratingOutputId']);
        add([...h,'producers','*','materialSource','source'],['nativeSessionId','rawSha256']);
        paths.push([...h,'censusEncoding','occurrenceIdDictionary','*'],[...h,'censusEncoding','sourceSets','*','*','sha256']);
        paths.push(['sourceInventory','completeManifestRefs','*']);for(const key of ['baseSample','candidateSample'])add(['sourceInventory',key,'*'],['sha256']);
        for(const key of ['checks','verificationEvidence']){const p=[key,'*'];add(p,['id','work','run','candidate','verification']);add([...p,'data'],['inputHash']);
            add([...p,'data','boundVersions'],['contracts','requirements','base','candidate','plan','verification']);add([...p,'data','target'],['versionId','digest','candidateAtDispatch']);
            add([...p,'data','caseResults'],['checkBinding','descriptorHash']);add([...p,'data','caseDescriptor'],['checkBinding']);
            for(const files of ['consumerFiles','fixtureFiles'])add([...p,'data','caseDescriptor',files,'*'],['sha256']);}
        add(['selectedReviewEvidence'],['binding']);const p=['selectedReviewEvidence','reviews','*'];add(p,['launchId','runId','outputId','rawSha256']);
        add([...p,'inputVersions'],['contracts','requirements','base','candidate','plan','verification']);add([...p,'native'],['sessionId']);add([...p,'native','checkpoint'],['sessionId','sha256']);
    }
    const apply = (parent,parts) => {
        if (!parent || !parts.length) return;
        const [key,...rest]=parts;
        if(key==='*'){if(Array.isArray(parent))parent.forEach((_,i)=>apply(parent,[i,...rest]));return;}
        if(!Object.hasOwn(parent,key))return;
        if(rest.length){apply(parent[key],rest);return;}
        const ref=parent[key];if(ref&&typeof ref==='object'&&Object.keys(ref).join(',')==='ref'){
            if(!Number.isSafeInteger(ref.ref)||typeof encoding.ids[ref.ref]!=='string')throw Error('Unknown controlled identity reference');
            parent[key]=encoding.ids[ref.ref];
        }
    };
    paths.forEach(parts=>apply(decoded,parts));return decoded;
}

/** Independent controlled-producer decoder. Raw wire stays separate in callers. */
function readFixtureFindingContext(context) {
    const identities = readFixtureIdentityContext(context);
    if (!identities?.findingBodyEncoding) return identities;
    const {findingBodyEncoding: encoding, ...decoded} = structuredClone(identities);
    if (![1,2,3,4].includes(encoding.version) || !Array.isArray(encoding.bodies)) throw Error('Unknown controlled body protocol');
    if (encoding.version===4 && (decoded.findingBodyInput?.version!==4 || !['planning','planning-challenge'].includes(decoded.stage))) throw Error('Unknown controlled planning body protocol');
    const expand = value => {
        if (![3,4].includes(encoding.version) || !value || typeof value !== 'object' || Object.keys(value).join(',') !== 'valueRef') return value;
        if (!Number.isSafeInteger(value.valueRef) || value.valueRef < 0 || value.valueRef >= encoding.values.length) throw Error('Unknown controlled value reference');
        return structuredClone(encoding.values[value.valueRef]);
    };
    decoded.occurrences = decoded.occurrences.map(row => {
        if (!Object.hasOwn(row.data, 'findingBodyIndex')) return row;
        const {findingBodyIndex} = row.data;
        if (!Number.isSafeInteger(findingBodyIndex) || !Object.hasOwn(encoding.bodies, findingBodyIndex)) throw Error('Unknown controlled body reference');
        const finding = structuredClone(encoding.bodies[findingBodyIndex]);
        if (finding && typeof finding === 'object' && !Array.isArray(finding)) {
            if (Object.hasOwn(finding,'mechanicalPatch')) finding.mechanicalPatch=expand(finding.mechanicalPatch);
            if (Array.isArray(finding.evidence)) finding.evidence=finding.evidence.map(expand);
            if (finding.reproduction && typeof finding.reproduction==='object' && !Array.isArray(finding.reproduction)) {
                if (Object.hasOwn(finding.reproduction,'command')) finding.reproduction.command=expand(finding.reproduction.command);
                if (Array.isArray(finding.reproduction.assertions)) finding.reproduction.assertions=finding.reproduction.assertions.map(expand);
            }
        }
        // Preserve the original data field order, including unknown metadata.
        return {...row,data:Object.fromEntries(Object.entries(row.data).map(([key,value])=>key==='findingBodyIndex'?['finding',finding]:[key,value]))};
    });
    return decoded;
}

/** Independent controlled decoding of the declared current planning views. */
function readFixturePlanningDomains(context) {
    if(![7,8,9,10,11,12,13,14,15].includes(context?.planningVerificationProfile?.version))return {context};
    const decoded=structuredClone(context),view=decoded.requirementsView;
    if(!view||!Object.hasOwn(view,'planVersion')||view.planVersion!==null&&typeof view.planVersion!=='string'||view.kind!==(view.planVersion===null?'task-request-and-constraints':'selected-plan-verification-requirements'))throw Error('Unknown controlled requirement view');
    const rename=(object,names)=>{
        if(!object||typeof object!=='object'||Array.isArray(object)||Object.keys(names).some(key=>!Object.hasOwn(object,key))||Object.values(names).some(key=>Object.hasOwn(object,key)))throw Error('Unknown controlled planning domain');
        return Object.fromEntries(Object.entries(object).map(([key,value])=>[names[key]??key,value]));
    };
    decoded.planningVerificationProfile.baseline=rename(decoded.planningVerificationProfile.baseline,{newObservationAllowed:'newObservation',crossPlanReuseAllowed:'crossPlanReuse',retainedDutyPresent:'priorDuty'});
    if(Object.hasOwn(decoded,'plannerPlanReference')){
        if(![8,9,10,11,12,13,14,15].includes(decoded.planningVerificationProfile.version)||decoded.stage!=='planning-challenge'||decoded.plannerPlanReference!==1||
            JSON.stringify(decoded.plannerOutput?.plan)!==JSON.stringify({$ref:'context.planProposal'}))throw Error('Unknown controlled planner plan reference');
        decoded.plannerOutput.plan=decoded.planProposal;
    }
    const paths=decoded.stage==='planning-challenge'?[['planProposal'],['plannerOutput','plan']]:decoded.stage==='planning-adjudication'?[['planProposal']]:[];
    for(const path of paths){const parent=path.length===1?decoded:decoded[path[0]],key=path.at(-1);if(parent&&Object.hasOwn(parent,key)&&parent[key]!==null)parent[key]=rename(parent[key],{verificationRequirements:'requirements'});}
    const diagnostics=decoded.currentProposalDiagnostics;
    if(diagnostics?.referenceDiagnostics){
        const ref=diagnostics.referenceDiagnostics;if(diagnostics.version!==2||diagnostics.kind!=='current-proposal-validation'||ref.version!==1||ref.pointerDomain!=='current-planning-view'||!Array.isArray(ref.problems))throw Error('Unknown controlled current diagnostic pointers');
        const pointer=value=>{if(typeof value!=='string'||value==='/requirements'||value.startsWith('/requirements/'))throw Error('Mixed controlled diagnostic pointer domain');return value==='/verificationRequirements'||value.startsWith('/verificationRequirements/')?'/requirements'+value.slice('/verificationRequirements'.length):value;};
        diagnostics.referenceDiagnostics={...ref,pointerDomain:'canonical-plan',problems:ref.problems.map(problem=>({...problem,pointer:pointer(problem.pointer),expectedPointer:pointer(problem.expectedPointer)}))};
    }
    delete decoded.requirementsView;return {context:decoded,view};
}

/** Independent finite decoder; current requests and unknown positions stay literal. */
export function readFixtureMetadataContext(context) {
    const domain = readFixturePlanningDomains(context), decoded = readFixtureFindingContext(domain.context);
    if(domain.view&&decoded.planVersion!==domain.view.planVersion)throw Error('Controlled selected requirement view changed');
    if (!decoded?.historicalPlanningOperands?.requirementsEncoding) return decoded;
    const restored = structuredClone(decoded), history = restored.historicalPlanningOperands, encoding = history.requirementsEncoding;
    if (restored.historicalRequirementsInput?.version !== 1 || encoding.version !== 1 || !Array.isArray(encoding.values)) throw Error('Unknown controlled historical requirements');
    delete history.requirementsEncoding;
    for (const plan of history.plans) {
        const value=plan?.inlinePlan?.requirements;
        if (!value || typeof value!=='object' || Array.isArray(value) || !Object.hasOwn(value,'requirementsRef')) continue;
        if (Object.keys(value).join(',')!=='requirementsRef' || !Number.isSafeInteger(value.requirementsRef) || value.requirementsRef<0 || !Array.isArray(encoding.values[value.requirementsRef])) throw Error('Unknown controlled requirement reference');
        plan.inlinePlan.requirements=structuredClone(encoding.values[value.requirementsRef]);
    }
    return restored;
}

export function applyCurrentVerificationFixture(result, context) {
    if (context?.planningVerificationProfile?.supported === true && result.plan?.verification &&
        Array.isArray(result.plan.requirements) && Array.isArray(result.plan.verification.checks) &&
        !Object.hasOwn(result.plan.verification, 'strategies')) {
        result.plan.verification.strategies = result.plan.requirements.map(requirement => ({
            requirementId: requirement.id,
            kind: 'consumer-cases',
            checkIds: result.plan.verification.checks.filter(check => check.guaranteeIds.includes(requirement.id)).map(check => check.id),
        }));
    }
    if (Array.isArray(context?.verificationReviewRequirements) &&
        !Object.hasOwn(result, 'verificationDecisions')) {
        result.verificationDecisions = context.verificationReviewRequirements.map(requirement => ({
            requirementId: requirement.requirementId,
            strategyDigest: requirement.strategyDigest,
            witnessIds: [...requirement.witnessIds],
            verdict: 'satisfied',
            reason: 'Controlled fixture assessment of the exact supplied host-selected verification witnesses; not semantic qualification.',
        }));
    }
    return result;
}

/** Serialize controlled claims for the role's declared response carrier. */
export function fixtureRoleText(result, context) {
    const json = JSON.stringify(writeFixtureSubjectActions(applyCurrentVerificationFixture(result, context), context));
    return (context?.reviewResolutionInput?.version ?? 0) >= 2 ? '```json\n' + json + '\n```' : json;
}

/** Controlled interpretation only. A supplied hash does not choose compatibility. */
export function readFixtureHistoricalBaselineInput(context) {
    const input=context.historicalBaselineInput;
    if(![14,15].includes(context.planningVerificationProfile?.version)){if(input!==undefined)throw Error('Undeclared controlled historical BASE input');return undefined;}
    if(!input||input.version!==(context.planningVerificationProfile.version===14?1:2)||typeof input.inputHash!=='string'||Buffer.byteLength(JSON.stringify(input))>2*1024*1024)throw Error('Missing controlled historical BASE input');
    const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
    const {inputHash,...body}=input;
    if(createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex')!==inputHash)throw Error('Changed controlled historical BASE input');
    return structuredClone(input);
}

/** The controlled caller must explicitly make and explain its own decision. */
export function fixtureHistoricalBaselineDecision(context,verdict,reason) {
    const input=readFixtureHistoricalBaselineInput(context);
    if(!input||!['compatible','incompatible','needs-owner'].includes(verdict)||typeof reason!=='string'||!reason.trim())throw Error('Explicit controlled compatibility judgment required');
    return {version:input.version,inputHash:input.inputHash,verdict,reason};
}

/** Independent controlled interpretation of the explicitly advertised selected
 * review tuple wire. This reads only supplied input, never the controller DB. */
export function readFixtureSelectedReviewEvidence(context) {
    const wire=context.selectedReviewEvidence;
    const version=context.selectedReviewEvidenceInput?.version;
    if(version===undefined){
        if(wire!==undefined&&wire.version!==1)throw Error('Undeclared controlled selected review transport');
        return wire;
    }
    if(![2,3].includes(version)||wire?.version!==version)throw Error('Controlled selected review transport does not match its declaration');
    if(version===3){
        const admission=context.rolePromptAdmission;
        assert.ok(admission?.version===1&&Number.isSafeInteger(admission.maximumBytes));
        assert.ok(Buffer.byteLength(JSON.stringify(wire))<=admission.maximumBytes,'Controlled review wire exceeds captured role allowance');
    }
    const {logicalSha256,...literal}=wire;
    return {...structuredClone(literal),version:1,reviews:wire.reviews.map(review=>({...structuredClone(review),exposures:review.exposures.rows.map(row=>{
        const [sourceId,version,side,path,sourceSha256]=review.exposures.sources[row[0]];
        return {launchId:review.launchId,sourceId,version,side,path,startLine:row[1],endLine:row[2],sourceSha256,rangeSha256:row[3],producer:row[4],...(row[5]===1?{toolCallId:row[6]}:{})};
    })}))};
}

/** The failed owner-side verification cohort is not a successful review context.
 * The caller separately authenticates every source file, native checkpoint and
 * original row; these shared checks also run in the no-controller guard tests. */
export function fixtureAssertFailedVerificationWitness(w, expected) {
    const {review, recipe, stage, installation, production, artifactFailure, verificationFailure, failedReport, firstLanes, consumers, current} = w;
    for(const key of ['recipe','installation','production','artifactFailure','verificationFailure','failedReport','current','candidateInventory'])assert.ok(review.evidence.some(ref=>ref.path===w.refs[key].path&&ref.sha256===w.refs[key].sha256),'Actual operand must be independently reviewed: '+key);
    assert.ok(artifactFailure.failure.includes(w.firstArtifactOutput.out),'First wrapper output must match the independently reviewed failure');
    const rawLanes=w.firstArtifactOutput.out.split('\n').map(line=>line.trim()).filter(line=>line.startsWith('{')).map(line=>JSON.parse(line)).filter(row=>row.event==='settled').map(({event,...rest})=>rest);assert.deepEqual(firstLanes.map(({testSummary,...rest})=>rest),rawLanes,'First failed lane facts must come from the actual wrapper output');
    assert.equal(review.version,1); assert.equal(review.independent,true); assert.equal(review.reviewer,expected.reviewer); assert.equal(review.verdict,'requires-repair');
    for(const key of ['goalId','workId','assignmentId','candidateVersion','candidateDigest']) assert.equal(review[key],expected[key],key);
    assert.equal(review.completionContext,null); assert.equal(review.successfulInstalledAcceptanceReport,null);
    assert.equal(review.findings.length,1); assert.equal(review.findings[0].id,'QA-FOLDER-HANDSHAKE-CURRENT-CANDIDATE'); assert.equal(review.findings[0].status,'requires-repair'); assert.equal(review.findings[0].severity,'blocking-current-whole-source-completion');
    for(const key of ['goalId','workId','assignmentId']) assert.equal(recipe.resumeOriginal[key],expected[key]);
    assert.equal(stage.workId,expected.workId); assert.equal(stage.goal.goalId,expected.goalId); assert.equal(stage.goal.state,'WAITING_INPUT'); assert.equal(stage.goal.revision,22); assert.equal(stage.goal.startedAttempts,19); assert.equal(stage.goal.turnLimit,28);
    assert.equal(stage.view.candidateVersion,expected.candidateVersion); assert.equal(stage.view.reviewReady,true); assert.equal(stage.view.phase,'REVIEW_READY');
    const checks=stage.view.checks.filter(c=>c.candidate===expected.candidateVersion); assert.equal(checks.length,2); assert.ok(checks.every(c=>c.status==='pass'));
    assert.equal(installation.candidateVersion,expected.candidateVersion); assert.equal(installation.candidateDigest,expected.candidateDigest); assert.equal(installation.workId,expected.workId); assert.equal(installation.goalId,expected.goalId); assert.equal(installation.fullInstalledCorrespondence,true); assert.equal(installation.allInstalledConsumers,true);
    assert.deepEqual(installation.installedCases.map(c=>c.id),recipe.cases.map(c=>c.id)); assert.equal(recipe.cases.length,8); assert.equal(consumers.length,8);
    for(const[i,c]of recipe.cases.entries()) { assert.equal(JSON.stringify(installation.installedCases[i].observed),c.expected.value); const result=consumers[i]; assert.equal(result.label,'actual-candidate-consumer-'+c.id); assert.equal(result.code,0); assert.equal(result.signal,null); for(const key of ['expired','overflow','aborted'])assert.equal(result[key],false); assert.equal(JSON.stringify(JSON.parse(result.out.trim())),c.expected.value); }
    assert.equal(production.code,0); assert.equal(production.signal,null); for(const key of ['expired','overflow','aborted'])assert.equal(production[key],false);
    for(const failed of [artifactFailure,verificationFailure]) { assert.equal(failed.status,'FAILED'); assert.equal(typeof failed.failure,'string'); assert.ok(failed.failure.length); assert.equal(failed.ownedOuterGroupsJoinedAndAbsent,true); assert.deepEqual(failed.remainingProcessGroups,[]); assert.equal(failed.invocations.length,1); const invocation=failed.invocations[0]; assert.equal(invocation.code,1); assert.equal(invocation.signal,null); for(const key of ['expired','overflow','aborted'])assert.equal(invocation[key],false); }
    const lanes=['recorded-stop-pty','notifications-pty','activity-freshness-pty','public-original-guidance'];
    assert.deepEqual(firstLanes.map(c=>c.lane),lanes); assert.equal(firstLanes[3].code,1); assert.equal(firstLanes[3].expired,true);
    assert.equal(failedReport.status,'FAILED'); assert.equal(failedReport.installedImmutable,true); assert.deepEqual(failedReport.remainingGroups,[]); assert.equal(failedReport.cleanupFailure,null); assert.equal(failedReport.installationReceiptSha256,review.installationReceiptSha256);
    for(const key of ['goalId','workId','candidateVersion','candidateDigest']) assert.equal(failedReport.selected[key],expected[key]);
    assert.deepEqual(failedReport.results.map(c=>c.lane),lanes);
    for(const c of failedReport.results.slice(0,3)) { assert.equal(c.code,0); assert.equal(c.signal,null); assert.equal(c.expired,false); assert.equal(c.testSummary.fail,0); assert.equal(c.testSummary.cancelled,0); assert.ok(c.testSummary.pass>0); }
    assert.equal(failedReport.results[3].code,1); assert.equal(failedReport.results[3].expired,false); assert.equal(failedReport.termination.at(-1).expired,false);
    assert.equal(current.goal.columns.id,expected.goalId); assert.equal(current.goal.columns.state,'WAITING_INPUT'); assert.equal(current.goal.columns.revision,22); assert.equal(current.goal.data.startedAttempts,19); assert.equal(current.goal.data.turnLimit,28);
    assert.equal(current.candidate.columns.id,expected.candidateVersion); assert.equal(current.candidate.columns.hash,expected.candidateDigest); assert.equal(current.work.columns.id,expected.workId); assert.equal(current.work.columns.state,'DELIVERED'); assert.equal(current.change.columns.phase,'REVIEW_READY'); assert.equal(current.change.columns.candidate,expected.candidateVersion); assert.equal(current.assignment.columns.id,expected.assignmentId); assert.equal(current.assignment.columns.state,'COMPLETE');
    assert.equal(current.roles.length,2);
    for(const [i,r]of current.roles.entries()) { assert.equal(r.launch.role,i?'adjudicator':'reviewer'); assert.equal(r.launch.status,'COMPLETE'); assert.equal(r.run.phase,'SETTLED'); assert.equal(r.cleanup,'removed'); assert.equal(r.inputVersions.candidate,expected.candidateVersion); assert.equal(r.outputs.length,1); assert.equal(r.outputs[0].status,'usable'); assert.match(r.outputs[0].rawSha256,/^[a-f0-9]{64}$/); assert.match(r.native.sha256,/^[a-f0-9]{64}$/); }
}

/** Controlled qualification checkpoint; it creates no producer or execution authority. */
export function fixtureAssertPreallocationReviewSnapshot(actual,expected,kind='preallocation-review') {
    assert.deepEqual(JSON.parse(JSON.stringify(actual)),expected,'Original review preparation checkpoint changed');
    const {work,change,assignment,goal,publication,attempt,run,plan,checks}=actual,cd=JSON.parse(change.data),gd=JSON.parse(goal.data),ad=JSON.parse(attempt.data),rd=JSON.parse(run.data);
    assert.ok(['preallocation-review','settled-publication'].includes(kind),'Known original checkpoint kind required');
    const publicationFailure=kind==='settled-publication';
    if(publicationFailure){
        assert.equal(work.state,'DELIVERED');assert.equal(change.phase,'REVIEW_READY');assert.deepEqual(cd.blocked,[]);assert.equal(actual.pendingCount,0);
        const data=JSON.parse(assignment.data);assert.equal(data.error,'Error: Governed detail exceeds16MiB');assert.equal(data.launchResultUnavailable,true);
        assert.equal(JSON.parse(publication.data).result.reviewReady,true);assert.notEqual(JSON.parse(publication.data).result.candidateVersion,change.candidate,'The prior publication cannot stand in for the newly reviewed candidate');
        assert.equal(Object.values(cd.selection).length,1);assert.equal(actual.reviewerCount,1);assert.equal(actual.roles.at(-1).role,'adjudicator');
        assert.equal(actual.roles.filter(role=>role.id===Object.values(cd.selection)[0]&&role.role==='reviewer').length,1);
    }else{
        assert.equal(work.state,'ACTIVE');assert.equal(change.phase,'BLOCKED');assert.equal(cd.resumeStage,'review');
        assert.ok(cd.blocked.some(reason=>/^Error: Role prompt exceeds2MiB profile(?:\s|$)/.test(reason)));
        assert.deepEqual(cd.selection,{});assert.equal(actual.reviewerCount,0);
    }
    assert.equal(assignment.state,'UNAVAILABLE');assert.equal(assignment.work,work.id);assert.equal(JSON.parse(assignment.data).resultId,publication.id);assert.equal(publication.work,work.id);
    assert.equal(goal.state,'BLOCKED');assert.equal(gd.pendingInputId,null);assert.equal(gd.startedAttempts,attempt.ordinal);assert.ok(gd.turnLimit-gd.startedAttempts>=4);
    assert.equal(attempt.kind,'author');assert.equal(attempt.state,'WAITING');assert.equal(ad.report,null);assert.equal(ad.reviewId,null);
    assert.equal(run.id,attempt.run);assert.equal(run.phase,'SETTLED');assert.equal(run.reservation,'consumed');assert.equal(rd.cleanup,'unbound');assert.equal(rd.outcome,'waiting');assert.ok(rd.nativeCheckpoint&&rd.historyRef);
    assert.equal(plan.id,change.plan);assert.equal(plan.kind,'plan');assert.equal(plan.work,work.id);assert.ok(change.candidate&&change.verification);
    assert.equal(actual.candidate.id,change.candidate);assert.equal(actual.candidate.work,work.id);assert.equal(actual.candidate.kind,'candidate');assert.equal(actual.verification.id,change.verification);assert.equal(actual.verification.work,work.id);assert.equal(actual.verification.kind,'verification');
    assert.equal(checks.length,2);for(const c of checks){const d=JSON.parse(c.data);assert.equal(c.status,'pass');assert.equal(c.work,work.id);assert.equal(c.candidate,change.candidate);assert.equal(c.verification,change.verification);assert.equal(d.cleanup,'removed');assert.equal(d.caseResults.complete,true);assert.deepEqual(d.caseResults.mismatches,[]);assert.equal(d.target.digest,actual.candidate.hash);assert.equal(d.boundVersions.verification,actual.verification.id);}
    const policy=cd.developmentAllowance;assert.equal(policy.developmentConsumed,1);assert.equal(policy.repairsConsumed,publicationFailure?5:4);assert.equal(policy.policy.baseRepairs,publicationFailure?6:5);assert.equal(policy.policy.technicalReentries,4);assert.equal(policy.reentries.length,4);assert.equal(policy.conditional,null);assert.equal(policy.current.producedCandidate,change.candidate);assert.equal(policy.current.needsRepair,false);
    assert.equal(actual.liveCount,0);assert.equal(actual.leaseCount,0);assert.ok(actual.budgets.every(b=>b.reserved===0));
    assert.ok(actual.roles.length>0);for(const r of actual.roles){assert.equal(r.status,'COMPLETE');assert.equal(r.runPhase,'SETTLED');assert.equal(r.cleanup,'removed');assert.equal(r.outputStatus,'usable');}
}

/** Shared original native caller proof; extraction preserves the prior recipe. */
export function fixtureAssertOriginalParentReentry(task,input,request,run,actor,rd,{store,readHistory}){
 const callerInput=store.one('SELECT * FROM conversation_inputs WHERE id=?',actor.initialInputId),direction=store.one('SELECT * FROM conversation_directions WHERE conversation=? AND revision=?',task.target,input.revision);assert.ok(callerInput&&direction);assert.equal(callerInput.state,'CONSUMED');assert.equal(callerInput.conversation,task.source_conversation);assert.equal(callerInput.work,actor.workId);assert.equal(callerInput.generation,actor.generation);assert.equal(direction.source,input.source);assert.equal(JSON.parse(direction.data).inputId,input.input_id);assert.equal(rd.ordinaryRoleBinding.conversationId,actor.conversationId);
 if(run.phase==='RUNNING')return;assert.equal(run.phase,'SETTLED','An emitted instruction needs an active caller or its exact sealed accepted native request');assert.ok(rd.historyRef&&rd.nativeCheckpoint);const entries=readHistory(rd.historyRef,rd.nativeCheckpoint),byId=new Map(entries.map(e=>[e.id,e]));let matched=false;
 for(const entry of entries){const message=entry.message;if(message?.role!=='toolResult'||message.toolName!=='conversation_assign'||message.isError)continue;let receipt;try{receipt=JSON.parse(message.content.filter(p=>p.type==='text').map(p=>p.text).join(''));}catch{continue;}if(receipt.assignmentId!==task.id||receipt.conversationId!==task.target||receipt.workId!==task.work||receipt.directionRevision!==input.revision||receipt.accepted!==true||receipt.reentry!==true)continue;let parent=byId.get(entry.parentId);while(parent){const call=parent.message?.content?.find?.(p=>p.type==='toolCall'&&p.id===message.toolCallId);if(call){matched=call.name==='conversation_assign'&&call.arguments.assignmentId===task.id&&call.arguments.conversationId===task.target&&call.arguments.projectId===JSON.parse(task.data).projectId&&call.arguments.operation==='change'&&call.arguments.observedDirectionRevision===input.revision-1&&call.arguments.instructions===request.instructions;break;}parent=byId.get(parent.parentId);}if(matched)break;}assert.ok(matched,'Settled parent must retain the actual exact accepted replan call');
}

/** Same-plan QA correction is a distinct recipe, never an accepted-plan owner
 * amendment. These observations grant no product execution or finding standing. */
export function fixtureQaCorrectionSnapshot(store,entry){
    const rows={};
    for(const [name,table,key,id] of [['goal','goals','id',entry.goalId],['work','works','id',entry.workId],['change','change_state','work',entry.workId],['assignment','conversation_assignments','id',entry.assignmentId],['plan','change_versions','id',entry.planVersion],['candidate','change_versions','id',entry.candidateVersion],['verification','change_versions','id',entry.verificationVersion]])rows[name]=store.one('SELECT * FROM '+table+' WHERE '+key+'=?',id);
    rows.budgets=store.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',rows.work?.lineage);
    rows.checks=store.all('SELECT * FROM check_runs WHERE work=? ORDER BY rowid',entry.workId);
    rows.held=store.all("SELECT * FROM conversation_directions WHERE json_extract(data,'$.affectedWorkId')=? AND json_extract(data,'$.effectHold')=1 ORDER BY conversation,revision",entry.workId);
    return JSON.parse(JSON.stringify(rows));
}
export function fixtureQaCorrectionTableHashes(store){
    return Object.fromEntries(store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map(({name})=>{assert.match(name,/^[A-Za-z_][A-Za-z_0-9]*$/);return [name,createHash('sha256').update(JSON.stringify(store.all('SELECT * FROM "'+name+'" ORDER BY rowid'))).digest('hex')];}));
}
export function fixtureQaCorrectionMode(configuration){
    if(!configuration.qaCorrectionEntry)return null;
    for(const key of ['ownerDrivePrefix','completedOriginalEntry','criteriaRefreshEntry','settledDiagnostic','selectedReviewRebuildEntry','preallocationReviewEntry'])assert.ok(!configuration[key],'QA correction cannot borrow another admission recipe');
    if(configuration.verifiedInstallation){
        for(const key of ['goalId','workId','assignmentId'])assert.equal(configuration.verifiedInstallation[key],configuration.qaCorrectionEntry[key]);
        assert.equal(configuration.resumeOriginal,undefined,'Completion uses its actual verified candidate, not old admission');return 'completion';
    }
    assert.ok(configuration.resumeOriginal,'QA correction admission requires the original task');return 'admission';
}
export function fixtureAssertQaCorrectionSnapshot(actual,entry){
    assert.equal(entry.version,1);assert.equal(entry.kind,'same-plan-qa-correction');
    assert.deepEqual(actual,entry.expected,'Current QA correction checkpoint changed before public owner admission');
    const {goal,work,change,assignment,plan,candidate,verification}=actual;
    assert.equal(goal.id,entry.goalId);assert.equal(goal.state,'WAITING_INPUT');assert.equal(work.id,entry.workId);assert.equal(work.state,'DELIVERED');assert.equal(change.phase,'REVIEW_READY');assert.equal(assignment.state,'COMPLETE');assert.equal(assignment.work,work.id);assert.equal(assignment.source_conversation,goal.conversation);
    assert.equal(change.plan,plan.id);assert.equal(change.candidate,candidate.id);assert.equal(change.verification,verification.id);assert.equal(candidate.hash,entry.candidateDigest);assert.equal(actual.held.length,0);
    const pd=JSON.parse(plan.data),cd=JSON.parse(change.data);assert.equal(plan.hash,createHash('sha256').update(JSON.stringify(pd.plan)).digest('hex'));assert.equal(cd.developmentAllowance.current.producedCandidate,candidate.id);assert.equal(cd.developmentAllowance.current.needsRepair,false);
    const scopes=pd.plan.verification.strategies.filter(row=>row.kind==='manifest-scope-duty');assert.equal(scopes.length,1);const allowed=scopes[0].allowedChangePaths;
    assert.ok(entry.changedPaths.length>0);for(const file of entry.changedPaths){assert.ok(/^(?:tests\/|development\/)/.test(file),'QA correction must not silently change product premises');assert.ok(allowed.includes(file),'Same-plan correction is outside the accepted path domain: '+file);}
    assert.equal(entry.compatibility.verdict,'compatible');assert.equal(entry.compatibility.independent,true);assert.equal(entry.compatibility.planVersion,plan.id);assert.equal(entry.compatibility.candidateVersion,candidate.id);assert.ok(entry.compatibility.reason?.trim());
    assert.ok(entry.findings.length>0);for(const finding of entry.findings){assert.ok(pd.plan.requirements.some(row=>row.id===finding.requirementId));assert.equal(finding.severity,'blocking');assert.equal(finding.repair,'substantive');assert.ok(finding.evidence.length>0);}
    for(const budget of actual.budgets)assert.equal(budget.reserved,0);
}
export function fixtureQaCorrectionInstructions(entry){
    assert.ok(typeof entry.feedback==='string'&&entry.feedback.length>0,'Actual parent feedback must reach the assigned child');
    return 'Correct the independently reproduced QA failures on ORIGINAL assignment '+entry.assignmentId+' / work '+entry.workId+'. Accepted plan '+entry.planVersion+' and verification '+entry.verificationVersion+' remain the requested intent. Current candidate '+entry.candidateVersion+' digest '+entry.candidateDigest+'. Frozen corrective target '+entry.targetSha256+'. Exact public parent feedback: '+entry.feedback+'\nRetained QA findings and source evidence: '+JSON.stringify(entry.findings)+'\nFrozen corrective paths: '+JSON.stringify(entry.changedPaths)+'. Independently assess the supplied current candidate, accepted requirements and actual failed verification before deciding source fit. If premises changed, require normal planning. Otherwise record the genuine QA findings, independently adjudicate them, repair through the existing original-work route, check and review the actual repaired candidate. Preserve original requests, findings, historical failures, BASE witness, usage, policy and model. No replacement task, allowance reset, waived finding, publication or source application.';
}

/** A failed installed acceptance stays failed while the original work adopts corrected criteria. */
export function fixtureReadQualificationCriteriaRefresh(binding, subject){
    assert.equal(binding.version,1);
    assert.equal(binding.kind,'completed-qualification-criteria-refresh/v1');
    const read=reference=>{
        assert.ok(path.isAbsolute(reference.path));
        const raw=fs.readFileSync(reference.path);
        assert.equal(createHash('sha256').update(raw).digest('hex'),reference.sha256);
        return JSON.parse(raw);
    };
    const review=read(binding.review),installation=read(binding.installation),acceptance=read(binding.acceptance);
    const artifact=read(binding.artifact),capsule=read(binding.capsule),overlay=read(binding.testOverlay);
    const overlayApproval=read(binding.overlayApproval);
    const included=(references,selected)=>references.some(item=>item.path===selected.path&&item.sha256===selected.sha256);
    assert.equal(review.verdict,'requires-repair');
    assert.equal(review.independent,true);
    assert.equal(review.reviewer,binding.reviewer);
    assert.ok(review.reviewer.trim());
    assert.equal(review.compatibility.verdict,'requires-planning');
    assert.equal(review.compatibility.independent,true);
    assert.equal(review.compatibility.planVersion,subject.planVersion);
    assert.equal(review.compatibility.candidateVersion,subject.candidateVersion);
    assert.equal(review.completionContextSha256,null);
    for(const [key,value] of Object.entries(subject))assert.equal(review[key],value);
    assert.equal(review.installationReceiptSha256,binding.installation.sha256);
    assert.equal(review.installedAcceptanceReportSha256,binding.acceptance.sha256);
    assert.ok(included(review.evidence,binding.artifact));
    assert.ok(included(review.evidence,binding.capsule));
    for(const key of ['previousHash','newHash']){
        assert.match(binding[key],/^[a-f0-9]{64}$/u);
        assert.equal(review.planningDisposition.criteria[key],binding[key]);
    }
    assert.notEqual(binding.previousHash,binding.newHash);
    assert.ok(review.findings.length>0&&review.findings.length===review.findingIds.length);
    assert.ok(review.findings.every(finding=>finding.severity==='blocking'&&finding.repair==='substantive'&&finding.evidence.length>0));
    assert.equal(artifact.status,'FAILED');
    assert.equal(artifact.overallQualificationComplete,false);
    assert.equal(artifact.ownedOuterGroupsJoinedAndAbsent,true);
    assert.deepEqual(artifact.remainingProcessGroups,[]);
    assert.equal(acceptance.status,'FAILED');
    assert.equal(acceptance.installedImmutable,true);
    assert.deepEqual(acceptance.remainingGroups,[]);
    assert.equal(acceptance.installationReceiptSha256,binding.installation.sha256);
    assert.equal(acceptance.results.length,4);
    assert.ok(acceptance.results.some(result=>result.code!==0));
    assert.equal(installation.fullInstalledCorrespondence,true);
    assert.equal(installation.allInstalledConsumers,true);
    assert.equal(capsule.status,'ACTUAL_SELECTED_COMPLETION_CAPSULE_FITS_BEFORE_VERIFIED_AUTHOR');
    assert.equal(capsule.allLogicalFactsPreserved,true);
    assert.equal(capsule.allTablesAndNativeUnchanged,true);
    for(const current of [acceptance.selected,installation,capsule,overlay]){
        assert.equal(current.candidateVersion,subject.candidateVersion);
        assert.equal(current.candidateDigest,subject.candidateDigest);
    }
    assert.equal(overlay.status,'PASS_REPAIRED_PTY_ASSERTION_ON_UNCHANGED_ACTUAL_INSTALLATION');
    assert.equal(overlay.beforeAfterInstalledEqual,true);
    assert.equal(overlay.groupsAbsent,true);
    assert.equal(overlay.receiptSha256,binding.installation.sha256);
    assert.equal(overlayApproval.status,'APPROVED_CAUSAL_TEST_CORRECTION_ONLY_NEW_WHOLE_SOURCE_QUALIFICATION_REQUIRED');
    assert.equal(overlayApproval.independent,true);
    assert.equal(overlayApproval.reviewer,review.reviewer);
    assert.equal(overlayApproval.candidateVersion,subject.candidateVersion);
    assert.equal(overlayApproval.candidateDigest,subject.candidateDigest);
    assert.equal(overlayApproval.testSha256,overlay.testSha256);
    assert.ok(included(overlayApproval.evidence,binding.testOverlay));
    assert.equal(binding.implementationDelta.find(row=>row.path==='tests/ui/development-allowance-pty.test.mjs')?.after,overlay.testSha256);
    return review;
}

/** Selected-installation and controlled criteria-copy file custody. */
export function fixtureInstalledModuleProvenance({installedPayload,fixtureRoot,inventory,checkoutRoot}){
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const within=(root,file)=>file===root||file.startsWith(root+path.sep);
const identity=file=>{const s=fs.statSync(file,{bigint:true});assert.ok(s.isDirectory());assert.equal(s.uid,BigInt(process.getuid?.()??Number(s.uid)));return{dev:s.dev,ino:s.ino};};

 const installed=fs.realpathSync(installedPayload),temporary=fs.realpathSync(fixtureRoot);assert.equal(temporary,fixtureRoot);assert.equal(installed,installedPayload);
 assert.equal(fs.statSync(temporary).mode&0o077,0,'Canonical private QA temporary root required');
 const expected=new Map(inventory.map(row=>[row.path,row]));assert.equal(expected.size,inventory.length);assert.equal(expected.get('dist')?.kind,'directory');assert.equal(expected.get('package.json')?.kind,'file');
 const copies=new Map(),derivedModules=[];
 function fileMatches(file,relative){
  const row=expected.get(relative);assert.equal(row?.kind,'file','No selected installed peer: '+relative);
  const before=fs.lstatSync(file,{bigint:true});assert.ok(before.isFile()&&!before.isSymbolicLink());assert.equal(before.nlink,1n,'Hard-linked product copies are not admitted');
  assert.equal(Number(before.mode)&0o111,row.mode&0o111);assert.equal(sha(fs.readFileSync(file)),row.sha256,'Copied or selected product bytes changed: '+relative);
  const after=fs.lstatSync(file,{bigint:true});for(const key of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[key],before[key],'Product changed while authenticating '+relative);
 }
 function copyFor(file){
  const parts=path.relative(temporary,file).split(path.sep);let prefix;
  if(/^gitjig-historical-baseline-refresh-[A-Za-z0-9]+$/u.test(parts[0])&&parts[1]==='payload'&&parts[2]==='dist')prefix=parts.slice(0,2);
  if(/^gitjig-selected-review-criteria-[A-Za-z0-9]+$/u.test(parts[0])&&parts[1]==='payload'&&parts[2]==='dist')prefix=parts.slice(0,2);
  if(/^gitjig-development-episodes-[A-Za-z0-9]+$/u.test(parts[0])&&/^(?:managed|[a-f0-9-]{36})$/u.test(parts[1])&&parts[2]==='payload'&&parts[3]==='dist')prefix=parts.slice(0,3);
  assert.ok(prefix,'Product/dependency module escaped the selected installation and declared copy fixtures: '+file);
  const root=path.join(temporary,...prefix);assert.equal(fs.realpathSync(root),root);const key=identity(root),distKey=identity(path.join(root,'dist'));
  let known=copies.get(root);
  if(known){assert.deepEqual(key,known.rootIdentity,'Copied package root was replaced');assert.deepEqual(distKey,known.distIdentity,'Copied dist root was replaced');}
  else{
   assert.equal(fs.realpathSync(path.join(root,'node_modules')),path.join(installed,'node_modules'),'Copied dependencies must resolve to the exact selected installation');
   assert.equal(fs.realpathSync(path.join(root,'runtime')),path.join(installed,'runtime'),'Copied runtime must resolve to the exact selected installation');
   fileMatches(path.join(root,'package.json'),'package.json');
   const rows=[...expected.values()].filter(row=>row.path==='dist'||row.path.startsWith('dist/'));
   const children=new Map();for(const row of rows){if(row.path==='dist')continue;const parent=path.dirname(row.path);if(!children.has(parent))children.set(parent,[]);children.get(parent).push(path.basename(row.path));}
   for(const row of rows){const target=path.join(root,row.path),s=fs.lstatSync(target);if(row.kind==='directory'){assert.ok(s.isDirectory()&&!s.isSymbolicLink());assert.deepEqual(fs.readdirSync(target).sort(),(children.get(row.path)??[]).sort(),'Copied dist closure differs: '+row.path);}else{assert.equal(row.kind,'file','Unsupported selected dist entry');fileMatches(target,row.path);}}
   assert.deepEqual(identity(root),key);assert.deepEqual(identity(path.join(root,'dist')),distKey);
   known={root,rootIdentity:key,distIdentity:distKey,distClosureSha256:sha(JSON.stringify(rows)),entries:rows.length};copies.set(root,known);
  }
  // Root/package/dependency correspondence is current on every resolve too.
  fileMatches(path.join(root,'package.json'),'package.json');assert.equal(fs.realpathSync(path.join(root,'node_modules')),path.join(installed,'node_modules'));assert.equal(fs.realpathSync(path.join(root,'runtime')),path.join(installed,'runtime'));
  return known;
 }
 return{
  resolve(file){
   const actual=fs.realpathSync(file);if(checkoutRoot)assert.ok(!within(checkoutRoot,actual),'Installed acceptance reached source checkout: '+actual);
   if(within(installed,actual)){const relative=path.relative(installed,actual);fileMatches(actual,relative);return{kind:'installed',path:actual,relative};}
   if(!actual.includes(path.sep+'dist'+path.sep)&&!actual.includes(path.sep+'node_modules'+path.sep))return null;
   const copy=copyFor(actual),relative=path.relative(copy.root,actual);assert.ok(relative.startsWith('dist/'));fileMatches(actual,relative);
   const result={kind:'verified-criteria-copy',path:actual,installedPeer:path.join(installed,relative),sha256:expected.get(relative).sha256,copyRoot:copy.root,distClosureSha256:copy.distClosureSha256};derivedModules.push(result);return result;
  },
  evidence(){return{derivedCopies:[...copies.values()].map(({root,distClosureSha256,entries})=>({root,distClosureSha256,entries})),derivedModules:[...derivedModules]};},
 };
}
