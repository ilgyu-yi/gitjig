/** Management guards use explicitly synthetic terminal states. Actual completion
 * and fresh-review behavior are exercised in goal-native.test.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {goalCommands} from '../../dist/ui/goal-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
const ledger=c=>JSON.stringify(['goals','goal_events','goal_attempts','goal_reviews','runs','sources','conversation_inputs'].map(n=>c.store.all('SELECT * FROM '+n+' ORDER BY rowid')));
async function world(t,state='COMPLETED'){
 const root=await temporaryDirectory('completed-goal-reopen'),c=await openController({installationHome:path.join(root,'home')});let passed=false;
 t.after(async()=>{await c.close();if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained reopen guard: '+root);});
 const cid=c.createConversation().conversationId,g=c.createGoal({endpoint:'response',conversationId:cid,objective:'Retain the original objective',criteria:['Retain its completion history'],turnLimit:2});
 c.store.run('UPDATE goals SET state=?,data=json_set(data,\'$.startedAttempts\',2) WHERE id=?',state,g.goalId);
 return{c,cid,g,root,pass(){passed=true;}};
}
for(const kind of ['cancelled','not-completed','stale','pending','newer','project','active-runner'])test('reopen refuses '+kind+' without changing original state or spend',async t=>{
 const f=await world(t,kind==='cancelled'?'CANCELLED':kind==='not-completed'?'READY':'COMPLETED'),{c,cid,g}=f;
 if(kind==='pending')await c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:'Retain this original request',mode:'idle'});
 if(kind==='newer')c.createGoal({endpoint:'response',conversationId:cid,objective:'New owner goal',criteria:['Do not replace this goal']});
 if(kind==='project'){const folder=path.join(f.root,'project');await fs.mkdir(folder);await c.registerProject({id:'P',sourceRoot:folder});c.store.run('UPDATE conversations SET project=? WHERE id=?','P',cid);}
 if(kind==='active-runner')c.goalCore.signals.set(g.goalId,new AbortController());
 const before=ledger(c);assert.throws(()=>c.reopenGoal({goalId:g.goalId,expectedRevision:kind==='stale'?99:g.revision,reason:'Explicit owner request'}));assert.equal(ledger(c),before);
 if(kind==='active-runner')c.goalCore.signals.delete(g.goalId);f.pass();
});
test('restoring scope requires the latest completed goal and a stable conversation through reclaim', async t => {
 const f=await world(t),{c,cid,g}=f;
 const folder=path.join(f.root,'project');await fs.mkdir(folder);await c.registerProject({id:'P',sourceRoot:folder});
 const picked=await c.changeConversationProject({conversationId:cid,projectId:'P',expectedGeneration:0});
 const control={goalId:g.goalId,expectedRevision:g.revision,expectedGeneration:picked.generation};
 const before=ledger(c);
 await assert.rejects(c.restoreGoalScope({...control,expectedGeneration:0}),/generation/);
 await assert.rejects(c.restoreGoalScope({...control,expectedRevision:0}),/Goal changed/);
 assert.equal(ledger(c),before);
 const reclaim=c.completed.reclaim.bind(c.completed);
 c.completed.reclaim=async(...args)=>{
  const result=await reclaim(...args);
  c.store.run('UPDATE goals SET revision=revision+1 WHERE id=?',g.goalId);
  return result;
 };
 try { await assert.rejects(c.restoreGoalScope(control),/Goal changed/); }
 finally { c.completed.reclaim=reclaim; }
 assert.equal(c.inspectConversation(cid).projectId,'P');
 assert.equal(c.inspectConversation(cid).generation,picked.generation);
 const current={...control,expectedRevision:c.inspectGoal(g.goalId).revision};
 await c.queueConversationInput({conversationId:cid,expectedGeneration:picked.generation,text:'Keep queued in P',mode:'idle'});
 const withInput=ledger(c);
 await assert.rejects(c.restoreGoalScope(current),/input/);
 assert.equal(ledger(c),withInput);
 f.pass();
});
test('ordinary project selection cannot substitute an unbound destination after validation', async t => {
 const f=await world(t),{c}=f;
 const sourceRoot=path.join(f.root,'project');await fs.mkdir(sourceRoot);await c.registerProject({id:'P',sourceRoot});
 for(const method of ['setConversationProject','changeConversationProject']){
  const {conversationId}=c.createConversation({projectId:'P'});
  let reads=0;
  const selected=await c[method]({conversationId,expectedGeneration:0,get projectId(){return ++reads===1?'P':null;}});
  assert.equal(selected.projectId,'P');assert.equal(selected.generation,0);
  await assert.rejects(async()=>c[method]({conversationId,expectedGeneration:0,projectId:null}),/registered project/);
 }
 f.pass();
});
for(const mode of ['apply','back','stale-input'])test('actual goal UI reviews the original record before reopening · '+mode,async t=>{
 const f=await world(t),{c,cid,g}=f,shown=[],choices=[],messages=[],before=ledger(c);let reads=0;
 c.setDraft({conversationId:cid,expectedRevision:0,text:'Preserve this unsent draft'});
 const command=goalCommands({controller:c,isCurrent:()=>true,resolve:async()=>assert.fail('Reopening must not resolve a model'),
  input:async(_title,_value,description)=>{reads++;assert.match(description,/history.*\/goal revise/);return 'Owner continues the same completed goal';},notice:text=>messages.push(text),
  show:async(title,text,primary)=>{shown.push({title,text});if(mode==='stale-input')await c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:'A newer owner request',mode:'idle'});await primary?.run();},
  choose:async(_title,rows)=>{choices.push(rows);assert.equal(rows[0],uiText('en','goal.back'));return rows[mode==='apply'?1:0];},
 })[0];
 if(mode==='stale-input')await assert.rejects(command.run('reopen',cid),/input|retained/i);
 else assert.equal(await command.run('reopen',cid),mode==='apply'?'completed':'cancelled');
 assert.equal(reads,1);assert.ok(shown.some(row=>row.text.includes(g.objective)));
 assert.equal(c.inspectConversation(cid).draft.text,'Preserve this unsent draft');
 assert.equal(c.store.one('SELECT COUNT(*) n FROM runs').n,0);
 if(mode==='apply'){const result=c.inspectGoal(g.goalId);assert.equal(result.state,'READY');assert.equal(result.startedAttempts,2);assert.equal(result.turnLimit,2);assert.equal(result.acceptedReview,undefined);assert.equal(messages.length,1);}
 else if(mode==='back')assert.equal(ledger(c),before);
 f.pass();
});
