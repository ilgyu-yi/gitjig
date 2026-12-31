/** Actual Controller/Pi assignment/result admission; physical execution and model decisions are controlled. */
import {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {scripted,withValueCases} from './effect-fixture.mjs';

const checker=value=>withValueCases(`console.log(JSON.stringify({version:1,assertions:[{id:'${value===4?'four':'three'}',passed:require('./consumer.cjs')===${value}}]}));\n`);

const root=await temporaryDirectory('completed-assignment-feedback'),shim=path.join(root,'scope.mjs'),scopes=[];
await fs.writeFile(shim,'export async function createScope(options){return globalThis.__completedFeedbackScope(options)}');
registerHooks({resolve(specifier,context,next){
 if(context.parentURL?.endsWith('/controller/change-core.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(shim).href,shortCircuit:true};
 return next(specifier,context);
}});
globalThis.__completedFeedbackScope=async options=>{
 const safe=p=>{const full=path.resolve(options.workRoot,p);assert.ok(full===options.workRoot||full.startsWith(options.workRoot+path.sep));return full;};
 const scope={workspaceRoot:options.workRoot,containerId:'controlled-'+randomUUID(),validatePath:safe,
  readFile:p=>fs.readFile(safe(p),'utf8'),access:(p,m)=>fs.access(safe(p),m),writeFile:(p,c)=>fs.writeFile(safe(p),c),mkdir:p=>fs.mkdir(safe(p),{recursive:true}),exec:()=>assert.fail('No host execution of authored code'),closed:false,
  async execute(command){
   assert.equal(command,'node check.cjs');
   const descriptor=JSON.parse(await fs.readFile(path.join(options.inputRoot,'verification-cases.json'),'utf8'));
   const value=Number((await fs.readFile(safe('consumer.cjs'),'utf8')).match(/exports=(\d+)/)[1]);
   const expected=Number(descriptor.cases[0].declaration.expected.value);
   assert.equal(await fs.readFile(safe('check.cjs'),'utf8'),checker(expected));
   const cases=descriptor.cases.map(c=>({id:c.id,inputDigest:c.inputDigest,
    observed:{kind:Number(c.declaration.input.literalUtf8)===value?'return':'rejection',value:String(value)}}));
   return{exitCode:0,stdout:JSON.stringify({version:1,assertions:[{id:expected===4?'four':'three',passed:value===expected}],cases}),stderr:''};
  },
  async close(){scope.closed=true;return{state:'removed'}}};scopes.push(scope);return scope;
};
const {structuredAssignmentWorld}=await import('./structured-assignment-fixture.mjs');
after(async()=>{assert.ok(scopes.every(scope=>scope.closed));delete globalThis.__completedFeedbackScope;await fs.rm(root,{recursive:true,force:true});});
const toolResult=(context,name)=>{const row=context.messages.filter(m=>m.role==='toolResult'&&m.toolName===name).at(-1);assert.ok(row);const text=row.content.filter(p=>p.type==='text').map(p=>p.text).join('');return{isError:!!row.isError,value:row.isError?text:JSON.parse(text)};};

async function readyFixture(t,onRole,requestAfterQuestion){
 const f=await structuredAssignmentWorld(t,{originalGovernedDispatch:true,maxAssignments:1,runtimeProfile:{dockerBinary:process.execPath,dockerContext:'controlled',image:'sha256:'+'a'.repeat(64)}}),c=f.c,s=c.store;
 await fs.writeFile(path.join(f.root,'source/consumer.cjs'),'module.exports=2;\n');await fs.writeFile(path.join(f.root,'source/check.cjs'),checker(3));
 let step=0,assignment,action;
 const model=scripted(context=>action(context),onRole);
 action=()=>step++===0?{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',instructions:'Consumer exports3 using its existing checker; obtain checks and independent review.'}}}:{text:'Original task allocated.'};
 // Isolate reentry from the synthetic model's context ceiling; no live capacity claim.
 model.definition.models[0].contextWindow=200000;
 model.provider='completed-feedback-'+randomUUID();model.definition.api='completed-feedback-api-'+randomUUID();
 const turn=async(text,conversationId=f.parent)=>{
  const input=await c.queueConversationInput({conversationId,expectedGeneration:c.inspectConversation(conversationId).generation,text,mode:'idle'});
  const result=await c.runConversation({conversationId,model});
  await c.ordinaryCore.drain();
  assert.equal(result.status,'delivered');
  return input;
 };
 if(requestAfterQuestion){
  const assign=action;
  action=()=>({text:'It currently exports 2.'});
  await turn('What does this consumer export?');
  action=assign;
 }
 const request=await turn(requestAfterQuestion??'Delegate one code change through real governed checks and independent review.');
 assignment=s.one('SELECT * FROM conversation_assignments WHERE source_conversation=?',f.parent);assert.equal(assignment.state,'COMPLETE');
 const ready=c.inspectChange(assignment.work);assert.equal(ready.phase,'REVIEW_READY',JSON.stringify(ready.blocked));assert.equal(ready.reviewReady,true);assert.ok(s.one("SELECT id FROM check_runs WHERE work=? AND status='pass'",assignment.work));assert.ok(s.one("SELECT id FROM role_launches WHERE work=? AND role='reviewer' AND status='COMPLETE'",assignment.work));
 return{f,c,s,assignment,ready,model,request,turn,setAction(fn){action=fn;}};
}

function targetSnapshot(f){
 const {s,assignment:a}=f;
 return JSON.stringify({work:s.one('SELECT * FROM works WHERE id=?',a.work),assignment:s.one('SELECT * FROM conversation_assignments WHERE id=?',a.id),
  inputs:s.all('SELECT * FROM conversation_inputs WHERE conversation=? ORDER BY rowid',a.target),sources:s.all('SELECT * FROM sources WHERE conversation=? ORDER BY rowid',a.target),directions:s.all('SELECT * FROM conversation_directions WHERE conversation=? ORDER BY rowid',a.target),
  budgets:s.all('SELECT * FROM budgets WHERE lineage=? ORDER BY kind',a.work),target:s.one('SELECT * FROM conversation_state WHERE conversation=?',a.target),versions:s.all('SELECT * FROM change_versions WHERE work=? ORDER BY rowid',a.work),
  assignmentIds:s.all('SELECT id FROM conversation_assignments ORDER BY rowid')});
}

function inspectHeldFeedback(f){
 const {c,assignment:a}=f,before=targetSnapshot(f);
 const change=c.inspectChange(a.work),work=c.inspectWorkRecovery(a.work),result=c.inspectChangeResult(a.work);
 assert.equal(change.phase,'BLOCKED');
 assert.equal(change.reviewReady,false);
 assert.equal(work.recoveryHold?.kind,'blocked');
 assert.ok(change.blocked[0]);
 assert.equal(work.recoveryHold.blocker,change.blocked[0]);
 assert.equal(result.blocked[0],change.blocked[0]);
 assert.equal(result.reviewReady,false);
 assert.equal(work.heldDirectionCount,1);
 for(const view of [work,result,change]){
  assert.equal(view.nextAction,change.nextAction);
  assert.ok(view.nextAction.includes('/work '+a.work));
  assert.ok(view.nextAction.includes('/result '+a.work));
  assert.doesNotMatch(view.nextAction,/reviewed delivery actions/);
 }
 assert.equal(targetSnapshot(f),before);
 return change;
}

async function requestCorrection(f,instructions){
 const {assignment:a}=f;
 let step=0,accepted;
 f.setAction(context=>{
  if(step++===0)return{tool:{name:'conversation_status',arguments:{conversationId:a.target}}};
  if(step===2){
   const status=toolResult(context,'conversation_status');
   assert.equal(status.isError,false);
   return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',conversationId:a.target,
    assignmentId:a.id,observedDirectionRevision:status.value.directionRevision,instructions}}};
  }
  accepted=toolResult(context,'conversation_assign');
  return{text:'Corrective admission observed.'};
 });
 await f.turn('Continue the original assignment under its recorded owner requirements.');
 assert.equal(accepted.isError,false,JSON.stringify(accepted));
 assert.equal(accepted.value.reentry,true);
 assert.equal(accepted.value.assignmentId,a.id);
 assert.equal(accepted.value.workId,a.work);
}

export {readyFixture,toolResult,targetSnapshot,inspectHeldFeedback,requestCorrection};
