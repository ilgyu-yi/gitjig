// Actual Controller/Pi native work and source UI in the same process; no engine or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {nestedOrdinaryWorld} from '../controller/nested-ordinary-failure-fixture.mjs';

// Install the private scope fixture before importing the UI/controller observer.
const {startConversationUI}=await import('../../dist/ui/index.js');
await import('./inspection-pty-observer.mjs');

const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
test('live nested failure and sibling activity screen',{timeout:10000},async t=>{
 const f=await nestedOrdinaryWorld(t,{mode:'nested-mixed',locale:config.locale}),draft='Retained 한글 draft';
 const running=f.c.inspectConversationWait(f.middle.target).targets.find(target=>target.state==='RUNNING');
 assert.ok(running);assert.equal(f.c.inspectConversation(running.conversationId).state,'RUNNING');
 const runningNative=f.c.getNativeHandle(running.conversationId);assert.ok(runningNative);
 f.c.setDraft({conversationId:f.parent,expectedRevision:0,text:draft});
 const snapshot=()=>({
  counts:Object.fromEntries(['runs','conversations','sources','conversation_inputs'].map(table=>[table,f.c.store.one('SELECT count(*) AS n FROM '+table).n])),
  inputs:f.c.store.all('SELECT * FROM conversation_inputs ORDER BY rowid').map(row=>({...row})),
  allowances:f.c.store.all('SELECT lineage,kind,lim,consumed+reserved AS charged FROM budgets ORDER BY lineage,kind'),
 });
 const before=snapshot(),calls=f.calls;
 const quiesce=f.c.quiesceInteractionHost.bind(f.c);
 f.c.quiesceInteractionHost=()=>{quiesce();f.releaseRunning();};
 fs.writeFileSync(config.ready,JSON.stringify({parent:f.parent,middle:f.middle.target,running:running.conversationId,draft}));
 await import('./navigation-no-execution.mjs');
 try {await startConversationUI({controller:f.c,model:f.model,conversationId:f.parent});}
 finally {f.releaseRunning();await f.c.ordinary.drain();}
 assert.equal(f.c.inspectConversation(f.parent).draft.text,draft);
 assert.equal(f.calls,calls,'Viewing sibling activity cannot dispatch another model request');
 const after=snapshot(),original=before.inputs.find(row=>row.id===runningNative.identity.initialInputId),retained=after.inputs.find(row=>row.id===original?.id);
 assert.ok(original);assert.ok(retained);
 if(retained.state!==original.state){
  // Real UI shutdown may interrupt this exact original request and retain it.
  // Verify all metadata before comparing the unchanged input identities and ledger.
  assert.equal(original.state,'CONSUMED');assert.equal(retained.state,'QUEUED');
  assert.deepEqual(JSON.parse(retained.data),{...JSON.parse(original.data),interruptedRun:runningNative.identity.runId});
  assert.deepEqual({...retained,state:original.state,data:original.data},original);
  after.inputs=after.inputs.map(row=>row.id===original.id?original:row);
 }
 assert.deepEqual(after,before,'Closing the UI settles existing native work without new input, work or allowances');
 fs.writeFileSync(config.receipt,JSON.stringify({draft,calls,noAdditionalWork:true,originalParent:f.parent,interrupted:retained.state!==original.state}));
 f.pass();
});
