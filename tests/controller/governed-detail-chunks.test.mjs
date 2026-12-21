import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {validateToolArguments} from '@earendil-works/pi-ai';
import {structuredAssignmentWorld} from './structured-assignment-fixture.mjs';
import {prepareGovernedResult,readGovernedDetail,readGovernedDetailWindow} from '../../dist/controller/governed-result.js';
import {inspectConversationResultDetail} from '../../dist/controller/conversation-results.js';
import {createCoordinationTools} from '../../dist/pi/coordination.js';
import {nativeConversationResult} from '../../dist/pi/conversation-result.js';
import {nativeToolResultSummary} from '../../dist/ui/native-tool-result.js';
import {uiText} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {governedChunkBytes,governedIndexBytes,governedChunkedDetailBytes} from '../../dist/controller/governed-detail-format.js';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const large=()=>Array.from({length:18},(_,i)=>({id:'original-'+i,data:{literal:'한😀\\\"\u0000'.repeat(70000)}}));

test('retained history beyond64MiB publishes on the original assignment and reaches scoped native pages without reading the whole archive',async t=>{
 const f=await structuredAssignmentWorld(t);let frozen;
 f.onGoverned((_child,result)=>{result.launches=large();result.launches.push({id:'history-beyond-the-former-64MiB-limit',data:{literal:'x'.repeat(50*1024*1024)}});frozen=JSON.stringify(result.launches);});
 await f.assign();
 const assignment=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId),data=JSON.parse(assignment.data);
 assert.equal(assignment.state,'COMPLETE',data.error);
 assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',assignment.id).state,'RESOLVED');
 const ref=data.result.detailRef;
 assert.equal(ref.kind,'governed-work-detail/v2');assert.ok(ref.bytes>64*1024*1024);
 const all=await readGovernedDetail(f.home,ref),full=JSON.parse(all);
 assert.equal(hash(all),ref.sha256);assert.equal(JSON.stringify(full.launches),frozen);
 const reader=new URL('../../dist/controller/governed-result.js',import.meta.url).href;
 const script=`import assert from 'node:assert/strict';import {readGovernedDetailWindow,prepareGovernedResult} from ${JSON.stringify(reader)};const window=await readGovernedDetailWindow(${JSON.stringify(f.home)},${JSON.stringify(ref)},0);assert.equal(window.identity.workId,${JSON.stringify(f.child.workId)});await assert.rejects(prepareGovernedResult(${JSON.stringify(f.home)},{workId:'new',epoch:1,phase:'BLOCKED',reviewReady:false,text:'x'.repeat(2000)},()=>{}),/owner-selected 1024-byte publication limit/);console.log('retained detail readable; selected lower publication limit enforced');`;
 assert.match((await promisify(execFile)(process.execPath,['--input-type=module','-e',script],{env:{...process.env,GITJIG_RESULT_MAX_BYTES:'1024'},timeout:10000})).stdout,/retained detail readable/);
 const tool=createCoordinationTools({status:()=>({}),address:()=>({}),assign:()=>({}),acknowledgeInput:()=>({}),result:request=>inspectConversationResultDetail(f.c.store,f.home,request)},()=>{}).find(tool=>tool.name==='conversation_result');
 const open=fs.open;let opened=[];
 fs.open=async(...args)=>{opened.push(String(args[0]));return open(...args);};
 try {
  const cursors=[0,governedChunkBytes-20,65*governedChunkBytes+50,all.length-100];
  for(let cursor of cursors){
   while((all[cursor]&0xc0)===0x80)cursor++;
   const args={resultId:data.resultId,detail:ref.kind,fingerprint:ref.sha256,cursor};
   const call={type:'toolCall',id:'read-'+cursor,name:tool.name,arguments:args};
   opened=[];
   const reply=await tool.execute(call.id,validateToolArguments(tool,call));
   const page=JSON.parse(reply.content[0].text);
   assert.equal(page.kind,'governed-work-detail-page/v2');assert.equal(page.cursor,cursor);
   assert.equal(page.text,all.subarray(cursor,page.nextCursor??all.length).toString('utf8'));
   assert.ok(Buffer.byteLength(reply.content[0].text)<=8192);assert.ok(Buffer.byteLength(page.text)<=4096);
   assert.ok(opened.length>=2&&opened.length<=3,'One bounded index and at most two1MiB chunks per page');
   for(const locale of ['en','ko'])assert.equal(nativeToolResultSummary({id:call.id,name:tool.name,arguments:args},{toolName:tool.name,toolCallId:call.id,isError:false,content:reply.content},locale),uiText(locale,'tool.detailPage'));
  }
 } finally {fs.open=open;}
 const summary=JSON.parse(nativeConversationResult({...f.c.inspectConversationResult(data.resultId),padding:'x'.repeat(9000)},{resultId:data.resultId}));
 assert.equal(summary.result.detailRead.detail,ref.kind);assert.deepEqual(summary.result.detailRef,ref);
 await assert.rejects(inspectConversationResultDetail(f.c.store,f.home,{resultId:data.resultId,detail:'governed-work-detail/v1',fingerprint:ref.sha256,cursor:0}),/cursor mismatch/);
 await assert.rejects(inspectConversationResultDetail(f.c.store,f.home,{resultId:data.resultId,detail:ref.kind,fingerprint:'0'.repeat(64),cursor:0}),/cursor mismatch/);
 const continuation=all.findIndex(byte=>(byte&0xc0)===0x80);
 await assert.rejects(inspectConversationResultDetail(f.c.store,f.home,{resultId:data.resultId,detail:ref.kind,fingerprint:ref.sha256,cursor:continuation}),/cursor mismatch/);
 f.pass();
});

test('chunked detail preserves snapshot identity and refuses incomplete, replaced or malformed evidence',async t=>{
 const home=await temporaryDirectory('gitjig-chunk-detail-');t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const root=path.join(home,'artifacts');await fs.mkdir(root,{mode:0o700});
 const value={workId:'original',epoch:1,phase:'BLOCKED',reviewReady:false,launches:large()};
 const frozen=JSON.stringify(value),pending=prepareGovernedResult(home,value,()=>{});value.launches=[];
 const compact=await pending,ref=compact.detailRef;
 assert.equal((await readGovernedDetail(home,ref)).toString(),frozen);
 const indexFile=path.join(root,'governed-detail-index-'+ref.indexSha256+'.json'),indexRaw=await fs.readFile(indexFile),index=JSON.parse(indexRaw);
 const chunkFile=path.join(root,'governed-detail-chunk-'+index.chunks[0].sha256+'.bin'),original=await fs.readFile(chunkFile);
 for(const content of [original.subarray(0,original.length-1),Buffer.alloc(original.length,120)]){
  await fs.writeFile(chunkFile,content);await assert.rejects(readGovernedDetailWindow(home,ref,0),/identity unavailable|content changed/);
 }
 await fs.writeFile(chunkFile,original);await fs.unlink(chunkFile);
 await assert.rejects(readGovernedDetailWindow(home,ref,0),/ENOENT/);
 const other=path.join(home,'other');await fs.writeFile(other,original,{mode:0o600});await fs.symlink(other,chunkFile);
 await assert.rejects(readGovernedDetailWindow(home,ref,0));await fs.unlink(chunkFile);await fs.writeFile(chunkFile,original,{mode:0o600});
 await fs.chmod(chunkFile,0o644);await assert.rejects(readGovernedDetailWindow(home,ref,0),/identity unavailable/);await fs.chmod(chunkFile,0o600);
 await fs.writeFile(indexFile,Buffer.alloc(indexRaw.length,120));await assert.rejects(readGovernedDetailWindow(home,ref,0),/content changed/);await fs.writeFile(indexFile,indexRaw);
 for(const change of [x=>{x.chunks.pop();},x=>{x.chunks[0].bytes--;},x=>{x.extra=true;},x=>{x.sha256='0'.repeat(64);},x=>{x.identity.extra=true;}]){
  const changed=structuredClone(index);change(changed);const raw=Buffer.from(JSON.stringify(changed)),sha=hash(raw),file=path.join(root,'governed-detail-index-'+sha+'.json');await fs.writeFile(file,raw,{mode:0o600});
  await assert.rejects(readGovernedDetailWindow(home,{...ref,indexSha256:sha,indexBytes:raw.length},0),/unavailable/);
 }
 await assert.rejects(readGovernedDetailWindow(home,{...ref,bytes:governedChunkedDetailBytes+1},0),/reference unavailable/);
 await assert.rejects(readGovernedDetailWindow(home,{...ref,indexBytes:governedIndexBytes+1},0),/reference unavailable/);
 let checks=0;await assert.rejects(readGovernedDetailWindow(home,ref,0,()=>{if(++checks===4)throw Error('Original scope changed');}),/Original scope changed/);
 assert.ok(!(await fs.readdir(root)).some(name=>name.startsWith('.governed-detail-')));
});

test('new owner direction during chunk preparation cannot publish readiness or resolve the original wait',async t=>{
 const f=await structuredAssignmentWorld(t),open=fs.open;let release,entered,held=false;
 const gate=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{entered=resolve;});
 f.onGoverned((_child,result)=>{result.launches=large();});
 fs.open=async(...args)=>{const handle=await open(...args);if(!held&&String(args[0]).startsWith(path.join(f.home,'artifacts','.governed-detail-'))){held=true;entered();await gate;}return handle;};
 try {
  const pending=f.assign();let timer;
  try{await Promise.race([ready,pending.then(()=>{throw Error('Original dispatch settled before archive gate');}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Archive gate unavailable')),10000);})]);}finally{clearTimeout(timer);}
  const before=f.c.inspectConversation(f.child.conversationId);
  await f.c.queueConversationInput({conversationId:before.conversationId,expectedGeneration:before.generation,text:'New owner requirement before result publication',mode:'steer'});
  release();await pending;
  assert.equal(f.c.store.one('SELECT state FROM conversation_assignments WHERE id=?',f.child.assignmentId).state,'UNAVAILABLE');
  assert.equal(f.c.store.one('SELECT id FROM conversation_results WHERE work=?',f.child.workId),undefined);
  assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',f.child.assignmentId).state,'PENDING');
  assert.ok(!(await fs.readdir(path.join(f.home,'artifacts'))).some(name=>name.startsWith('.governed-detail-')));
  f.pass();
 } finally {release();fs.open=open;}
});

for(const mode of ['prepare-root','read-root','removed-prior-chunk'])test('whole archive operation refuses '+mode+' drift across its individually verified artifacts',async t=>{
 const home=await temporaryDirectory('gitjig-chunk-custody-');t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const root=path.join(home,'artifacts'),moved=path.join(home,'original-artifacts');await fs.mkdir(root,{mode:0o700});
 const value={workId:'original',epoch:1,phase:'BLOCKED',reviewReady:false,launches:large()};
 const ref=mode==='read-root'?(await prepareGovernedResult(home,value,()=>{})).detailRef:null;
 const open=fs.open;let changed=false;
 fs.open=async(...args)=>{
  const handle=await open(...args),file=String(args[0]);
  const selected=mode==='read-root'?file.includes('/governed-detail-index-'):file.includes('/governed-detail-chunk-');
  if(!changed&&selected&&args[1]!==undefined&&typeof args[1]==='number'){
   const close=handle.close.bind(handle);handle.close=async()=>{await close();if(changed)return;changed=true;if(mode==='removed-prior-chunk')await fs.unlink(file);else{await fs.rename(root,moved);await fs.cp(moved,root,{recursive:true});}};
  }
  return handle;
 };
 try {
  if(ref)await assert.rejects(readGovernedDetailWindow(home,ref,0),/root changed|content changed/);
  else await assert.rejects(prepareGovernedResult(home,value,()=>{}),/root changed|content changed|ENOENT/);
  assert.equal(changed,true,'Drift must occur after an actual artifact read was individually verified');
 } finally {fs.open=open;}
});
