import test from 'node:test';
import assert from 'node:assert/strict';
import {nestedOrdinaryWorld} from './nested-ordinary-failure-fixture.mjs';
import {inspectCoordinatorDescendantRecovery} from '../../dist/controller/conversation-results.js';
import {currentOrdinaryWaitFailures,ordinaryDelegatedFailureText} from '../../dist/ui/recorded-delegated-result.js';
import {activeOrdinaryWaitBranches,taskPresentation} from '../../dist/ui/task-presentation.js';
import {uiText} from '../../dist/ui/i18n.js';

test('nested ordinary native failure reaches original root as display-only evidence without running work',{timeout:12000},async t=>{
 const f=await nestedOrdinaryWorld(t),s=f.c.store;
 assert.equal(f.c.inspectConversation(f.parent).state,'WAITING');assert.equal(f.c.inspectConversation(f.middle.target).state,'WAITING');assert.equal(f.c.inspectConversation(f.leaf.target).state,'IDLE');
 assert.ok(f.c.listConversations().every(view=>!['QUEUED','RUNNING','SETTLING'].includes(view.state)));
 const direct=f.c.inspectRecordedDelegatedResults(f.middle.target).ordinaryFailures[0],top=f.c.inspectRecordedDelegatedResults(f.parent);
 assert.equal(top.ordinaryFailures.length,1);const failure=top.ordinaryFailures[0];assert.equal(failure.resultId,direct.resultId);assert.equal(failure.reason,'execution-unavailable');assert.equal(failure.coordinatorConversationId,f.middle.target);
 assert.equal(failure.waitAssignmentId,f.middle.id);assert.equal(failure.currentWait,true);assert.notEqual(failure.proof,direct.proof);assert.equal(top.descendantCoordinatorRoutes[failure.resultId].conversationId,f.middle.target);
 const state=JSON.parse(s.one('SELECT data FROM conversation_state WHERE conversation=?',f.parent).data),delegation=JSON.parse(s.one('SELECT data FROM works WHERE id=?',state.sourceIdentity.workId).data).delegation;
 const scoped=inspectCoordinatorDescendantRecovery(s,f.middle.id,{identity:state.sourceIdentity,delegation});assert.equal(scoped.entries.length,1);assert.equal(scoped.entries[0].kind,'ordinary-failure');assert.equal(scoped.entries[0].temporalScope,'publication-only');assert.equal(scoped.entries[0].coordinatorConversationId,f.middle.target);assert.equal(scoped.entries[0].resume,undefined);assert.equal(scoped.entries[0].nextAction,undefined);
 const calls=f.calls;f.c.ordinary.resumeAuthorized();await f.c.ordinary.drain();assert.equal(f.calls,calls,'Display evidence grants no automatic continuation or child retry');
 const wait=f.c.inspectConversationWait(f.parent),view=f.c.inspectConversation(f.parent);
 assert.equal(currentOrdinaryWaitFailures(top,wait)[0].resultId,failure.resultId);
 for(const locale of ['en','ko']){
  const label=ordinaryDelegatedFailureText(failure,locale),input={view,roster:f.c.listConversations(),wait,locale,ordinaryWaitFailureLabel:label};
  const shown=taskPresentation(input);assert.equal(shown.attention,true);assert.equal(shown.waitAttention,true);assert.equal(shown.waitingStatus,label);assert.ok(shown.navigatorSummary.includes(label));
  const running={...view,conversationId:'running-child',workId:'running-work',parentId:view.conversationId,state:'RUNNING'};
  const mixed=taskPresentation({...input,roster:[...input.roster,running],wait:{...wait,targets:[...wait.targets,{assignmentId:'running-assignment',conversationId:running.conversationId,workId:running.workId,state:'RUNNING'}]}});
  assert.ok(mixed.waitingStatus.includes(uiText(locale,'task.awaitedCounts',{running:1,returned:0,stopped:0})));assert.ok(mixed.waitingStatus.includes(uiText(locale,'task.awaitedPending',{count:1})));
  const unconfirmed={...wait,settlementUnconfirmed:true};assert.deepEqual(currentOrdinaryWaitFailures(top,unconfirmed),[]);assert.equal(taskPresentation({...input,wait:unconfirmed}).waitingStatus,uiText(locale,'task.waitSettlementUnconfirmed'));
 }
 const marker=Error('Rollback proof drift');for(const mutate of [()=>s.run("UPDATE conversation_assignments SET data=json_set(data,'$.delegation.projectIds',json('[]')) WHERE id=?",f.middle.id),()=>s.run("UPDATE sources SET origin=json_set(origin,'$.actor.runId','foreign') WHERE id=?",JSON.parse(f.leaf.data).instructionsSource)]){
  assert.throws(()=>s.tx(()=>{mutate();assert.equal(f.c.inspectRecordedDelegatedResults(f.parent).ordinaryFailures,undefined);throw marker;}),error=>error===marker);
 }
 f.pass();
});

test('four newer healthy investigations cannot hide one authentic failed investigation',{timeout:12000},async t=>{
 const f=await nestedOrdinaryWorld(t,{mode:'mixed'}),assignments=f.c.store.all("SELECT state FROM conversation_assignments WHERE json_extract(data,'$.delegationRoot')=?",f.rootWorkId);assert.equal(assignments.filter(row=>row.state==='COMPLETE').length,4);
 const view=f.c.inspectRecordedDelegatedResults(f.parent);assert.equal(view.ordinaryFailures.length,1);assert.equal(view.ordinaryFailures[0].assignmentId,f.leaf.id);assert.equal(view.unavailable,false);f.pass();
});

test('one failed leaf does not classify a coordinator with another native running leaf as wholly stopped',{timeout:12000},async t=>{
 const f=await nestedOrdinaryWorld(t,{mode:'nested-mixed'}),roster=f.c.listConversations();
 const rootView=f.c.inspectConversation(f.parent),middleView=f.c.inspectConversation(f.middle.target),rootWait=f.c.inspectConversationWait(f.parent),middleWait=f.c.inspectConversationWait(f.middle.target);
 assert.equal(rootView.state,'WAITING');assert.equal(middleView.state,'WAITING');
 assert.equal(middleWait.targets.length,2);assert.equal(middleWait.targets.filter(target=>target.state==='UNAVAILABLE').length,1);
 const running=middleWait.targets.find(target=>target.state==='RUNNING');assert.ok(running);assert.equal(f.c.inspectConversation(running.conversationId).state,'RUNNING');assert.ok(f.c.getNativeHandle(running.conversationId));
 const failure=currentOrdinaryWaitFailures(f.c.inspectRecordedDelegatedResults(f.parent),rootWait)[0];assert.ok(failure);
 const views = new Map(roster.map(view => [view.conversationId, view]));
 const activeBranches = activeOrdinaryWaitBranches(rootWait, views, id => f.c.inspectConversationWait(id), id => f.c.hasLiveChangeOperation(id));
 assert.ok(activeBranches.has(f.middle.work));
 for(const locale of ['en','ko']){
  const outer=taskPresentation({view:rootView,roster,wait:rootWait,locale,activeChildWorks:activeBranches,ordinaryWaitFailureLabel:ordinaryDelegatedFailureText(failure,locale)});
  assert.ok(outer.waitingStatus.includes(uiText(locale,'task.otherDelegatedActive')));
  assert.ok(outer.lines.includes(uiText(locale,'task.otherDelegatedActive')),'Concurrent activity is a separate short line for narrow panes');
  assert.equal(outer.attention,true);assert.ok(!outer.waitingStatus.includes(uiText(locale,'task.awaitedCounts',{running:0,returned:0,stopped:1})));
  const inner=taskPresentation({view:middleView,roster,wait:middleWait,locale});
  assert.ok(inner.waitingStatus.includes(uiText(locale,'task.awaitedCounts',{running:1,returned:0,stopped:1})));
 }
 f.pass();
});
