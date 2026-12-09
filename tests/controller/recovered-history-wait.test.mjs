/** Actual parent/Goal/Pi WAIT delivery with controlled historical recovery
 * records. These records prove no native role success or child retry. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {failedWaitWorld} from './original-failed-wait-fixture.mjs';
import {originalFailedWaitOutcome} from '../../dist/controller/original-wait-outcome.js';
import {openController} from '../../dist/controller/index.js';

test('recovered historical interrupted producers permit original Goal diagnosis without rewriting history or retrying child',{timeout:15000},async t=>{
 let ids;
 const f=await failedWaitWorld(t,{goal:true,automatic:false,prepareResult(c,child){
  const s=c.store;ids={work:child.workId,run:'old-recovered-run',launch:'old-recovered-role',obligation:'interrupted-old-recovered-role'};
  s.run('UPDATE works SET epoch=epoch+1 WHERE id=?',child.workId);s.run('UPDATE change_state SET epoch=epoch+1 WHERE work=?',child.workId);
  s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',ids.run,ids.work,1,1,'INTERRUPTED','/controlled-unallocated','consumed',JSON.stringify({kind:'governed-role',role:'planner',launchId:ids.launch,cleanup:'not-allocated',recoveredAt:1}));
  s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',ids.launch,ids.work,ids.run,'planner',1,'INTERRUPTED','none',JSON.stringify({stage:'planning'}));
  s.run('INSERT INTO obligations VALUES(?,?,?)',ids.obligation,ids.work,JSON.stringify({kind:'interrupted-producer',launchId:ids.launch,runId:ids.run,state:'resolved',method:'observed-no-persisted-native-producer-before-dispatch',checkpoint:null,entryIds:[]}));
 }});
 await f.settle();const s=f.c.store,task=f.children[0],read=()=>originalFailedWaitOutcome(s,f.parent,task.assignmentId);
 assert.equal(read().state,'deliverable','A proved recovered old resource must not permanently hide the current unavailable result');
 const original=Object.fromEntries(['runs','role_launches','obligations'].map(table=>[table,s.all('SELECT * FROM '+table+' WHERE work=? ORDER BY rowid',ids.work)]));
 const patch=(table,id,values)=>{const row=s.one('SELECT data FROM '+table+' WHERE id=?',id);s.run('UPDATE '+table+' SET data=? WHERE id=?',JSON.stringify({...JSON.parse(row.data),...values}),id);};
 const variants=[
  ['no recovery',()=>patch('runs',ids.run,{recoveredAt:null})],
  ['unresolved obligation',()=>patch('obligations',ids.obligation,{state:'pending'})],
  ['duplicate obligation state',()=>{const row=s.one('SELECT data FROM obligations WHERE id=?',ids.obligation);s.run('UPDATE obligations SET data=? WHERE id=?','{"state":"pending",'+row.data.slice(1),ids.obligation);}],
  ['unsupported method',()=>patch('obligations',ids.obligation,{method:'assumed-success'})],
  ['foreign run',()=>patch('obligations',ids.obligation,{runId:'foreign'})],
  ['foreign launch',()=>patch('obligations',ids.obligation,{launchId:'foreign'})],
  ['foreign proof id',()=>patch('obligations',ids.obligation,{id:'foreign'})],
  ['future generation',()=>s.run('UPDATE runs SET generation=99 WHERE id=?',ids.run)],
  ['invalid generation',()=>s.run('UPDATE runs SET generation=0 WHERE id=?',ids.run)],
  ['unknown run cleanup',()=>patch('runs',ids.run,{cleanup:'quarantined'})],
  ['contradictory role cleanup',()=>patch('role_launches',ids.launch,{cleanup:'quarantined'})],
  ['duplicate role cleanup',()=>s.run('UPDATE role_launches SET data=? WHERE id=?','{"cleanup":"quarantined","cleanup":"not-allocated"}',ids.launch)],
  ['current epoch',()=>{s.run('UPDATE runs SET epoch=2 WHERE id=?',ids.run);s.run('UPDATE role_launches SET epoch=2 WHERE id=?',ids.launch);}],
  ['unconsumed reservation',()=>s.run("UPDATE runs SET reservation='reserved' WHERE id=?",ids.run)],
  ['unknown role status',()=>s.run("UPDATE role_launches SET status='UNUSABLE' WHERE id=?",ids.launch)],
  ['dispatched without native collection',()=>patch('runs',ids.run,{modelDispatchAttempted:true})],
  ['native evidence under no-native method',()=>patch('runs',ids.run,{nativeSessionId:'session'})],
 ];
 for(const[name,mutate]of variants){const rollback=Error('rollback '+name);assert.throws(()=>s.tx(()=>{mutate();assert.equal(read().state,'held',name);throw rollback;}),error=>error===rollback);}
 // Recovery may collect a persisted tail after the immutable dispatch prefix.
 const dispatch={sessionId:'controlled-session',leafId:'dispatch-leaf',bytes:20,sha256:'a'.repeat(64)},collected={...dispatch,leafId:'collected-leaf',bytes:40,sha256:'b'.repeat(64)};
 const native=()=>{patch('runs',ids.run,{cleanup:'removed',historyRef:'/controlled-original-history',nativeSessionId:dispatch.sessionId,nativeCheckpoint:dispatch,modelDispatchAttempted:true});patch('obligations',ids.obligation,{method:'validated-native-entries-collected-before-replacement',checkpoint:collected,entryIds:['received-material']});};
 const rollback=Error('rollback native controls');assert.throws(()=>s.tx(()=>{
  native();assert.equal(read().state,'deliverable');
  const saved=s.one('SELECT data FROM obligations WHERE id=?',ids.obligation).data;
  for(const checkpoint of [{...collected,sessionId:'foreign'}, {...collected,bytes:10}, {...collected,sha256:'invalid'}]){patch('obligations',ids.obligation,{checkpoint});assert.equal(read().state,'held');s.run('UPDATE obligations SET data=? WHERE id=?',saved,ids.obligation);}
  patch('obligations',ids.obligation,{entryIds:['duplicate','duplicate']});assert.equal(read().state,'held');
  throw rollback;
 }),error=>error===rollback);
 await f.c.close();const cold=await openController({installationHome:f.home,interactionDelegation:{projectIds:['P'],maxAssignments:8}});t.after(()=>cold.close());
 const retained=cold.inspectGoal(f.goal.goalId);cold.startGoal({goalId:retained.goalId,expectedRevision:retained.revision,model:f.model});const goal=await cold.waitGoal(retained.goalId);
 assert.equal(goal.state,'WAITING_INPUT',goal.reason);assert.equal(f.continuations.length,1);assert.match(f.continuations[0],/UNAVAILABLE/);assert.equal(cold.store.one('SELECT state FROM conversation_assignments WHERE id=?',task.assignmentId).state,'UNAVAILABLE');
 for(const[table,rows]of Object.entries(original))assert.deepEqual(cold.store.all('SELECT * FROM '+table+' WHERE work=? ORDER BY rowid',ids.work),rows,'Diagnosis changed old '+table);
 assert.equal(cold.store.one('SELECT COUNT(*) n FROM role_launches WHERE work=?',ids.work).n,1,'Diagnosis cannot dispatch another child role');
 assert.equal(goal.startedAttempts,2);f.pass();
});
