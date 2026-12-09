import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {readNativeHistorySnapshot,nativeCheckpoint,readNativeCheckpointEntries,readExpandedNativeCheckpointEntries,readSelectedRoleInitialInput} from '../../dist/controller/history.js';
import {roleInputPrefix} from '../../dist/workflow/role-input.js';
import {presentSourceInventory} from '../../dist/workflow/source-inventory.js';
import {NativeTransportWriter,expandNativeTransport} from '../../dist/workflow/native-transport.js';
import {nativeRoleEntries} from '../../dist/workflow/native-role-records.js';
import {nativeRoleFraming} from '../../dist/workflow/role-framing.js';
import {nativeRoleIntentReceipt} from '../../dist/workflow/native-role-output.js';
import {embeddedEvidencePolicy} from '../../dist/workflow/native-evidence-budget.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
async function fixture(t){
 const root=await temporaryDirectory('native-history-snapshot');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const manager=SessionManager.inMemory('/controlled-original-history');manager.appendMessage({role:'user',content:'One original owner input',timestamp:1});
 const file=path.join(root,'original.jsonl'),save=()=>fs.writeFile(file,[manager.getHeader(),...manager.getBranch()].map(e=>JSON.stringify(e)+'\n').join(''),{mode:0o600});await save();return{root,manager,file,save};
}
test('one bounded history snapshot binds parsed entries and checkpoint to the same original bytes',async t=>{
 const f=await fixture(t),bytes=await fs.readFile(f.file),snapshot=await readNativeHistorySnapshot(f.file);
 assert.equal(snapshot.checkpoint.sha256,sha(bytes));assert.equal(snapshot.checkpoint.bytes,bytes.length);
 assert.equal(snapshot.checkpoint.leafId,f.manager.getLeafId());assert.equal(snapshot.checkpoint.sessionId,f.manager.getSessionId());
 assert.deepEqual(snapshot.entries,JSON.parse('['+bytes.toString('utf8').trim().split('\n').join(',')+']'));
 assert.deepEqual(await nativeCheckpoint(f.file),snapshot.checkpoint);
 const captured=structuredClone(snapshot.entries);await fs.writeFile(f.file,'Replaced after original snapshot');assert.deepEqual(snapshot.entries,captured);
 await assert.rejects(readNativeHistorySnapshot(f.file,snapshot.checkpoint));
});
test('selected role INITIAL decodes a larger original prompt and refuses resource drift across launch, input and Native request',async t=>{
 const f=await fixture(t),role='planner',admission={version:1,maximumBytes:4*1024**2};
 const bundle={contracts:'p'.repeat(2*1024**2+64),requirements:[],sources:[],requiredScope:[],
  context:{stage:'planning',rolePromptAdmission:admission}};
 const {prompt,intent}=nativeRoleFraming(role,bundle,'controlled-current-role',1);
 assert.ok(Buffer.byteLength(prompt)>2*1024**2);
 const {file}=f;
 const owned=SessionManager.inMemory('/controlled-captured-role-input');
 owned.appendMessage({role:'user',content:prompt,timestamp:1});
 owned.appendCustomEntry(nativeRoleEntries.intent,{request:intent});
 await fs.writeFile(file,[owned.getHeader(),...owned.getBranch()].map(row=>JSON.stringify(row)+'\n').join(''));
 const entries=readExpandedNativeCheckpointEntries(file,await nativeCheckpoint(file));
 const launch={rolePromptAdmission:admission,nativeRoleIntent:nativeRoleIntentReceipt(intent)};
 const result=readSelectedRoleInitialInput(entries,role,launch);
 assert.equal(result.text,prompt);
 assert.equal(result.input.contracts,bundle.contracts);
 assert.deepEqual(result.input.context,bundle.context);
 assert.throws(()=>readSelectedRoleInitialInput(entries,role,{}),/input unavailable/);
 assert.throws(()=>readSelectedRoleInitialInput(entries,role,{...launch,rolePromptAdmission:{...admission,maximumBytes:3*1024**2}}),/resource capture changed/);
 assert.throws(()=>readSelectedRoleInitialInput(entries,role,{rolePromptAdmission:admission}),/binding is unavailable/);
 const mismatched=structuredClone(entries),request=mismatched.find(row=>row.customType===nativeRoleEntries.intent).data.request;
 request.binding.rolePromptMaximumBytes=String(3*1024**2);
 assert.throws(()=>readSelectedRoleInitialInput(mismatched,role,{...launch,nativeRoleIntent:nativeRoleIntentReceipt(request)}),/binding changed/);
});
test('selected review INITIAL restores exact side-specific inventory rows and refuses profile or row drift', () => {
 const role = 'adjudicator';
 const base = {path:'source.ts',sha256:'1'.repeat(64),size:40,mode:0o644,effectiveMode:0o600};
 const candidate = {...base,sha256:'2'.repeat(64),size:41,mode:0o600};
 const launch = {stage:'review-adjudication',subjectActionsInput:{version:2},sourceInventoryInput:{version:1}};
 const original = {...launch,sourceInventory:{baseSample:[base],candidateSample:[candidate],baseCount:1,candidateCount:1}};
 const wire = presentSourceInventory(role, original);
 const entries = context => [{type:'message',id:'selected-input',message:{role:'user',content:roleInputPrefix(role)+JSON.stringify({context})+'\n'}}];
 assert.deepEqual(wire.sourceInventory.baseSample, [Object.values(base)]);
 assert.deepEqual(wire.sourceInventory.candidateSample, [Object.values(candidate)]);
 const selected = readSelectedRoleInitialInput(entries(wire), role, launch);
 assert.equal(selected.text, entries(wire)[0].message.content);
 assert.deepEqual(selected.input.context, original);
 const {sourceInventoryInput: _, ...legacy} = original;
 assert.equal(presentSourceInventory(role, legacy), legacy);
 assert.deepEqual(readSelectedRoleInitialInput(entries(legacy), role, {}).input.context, legacy);
 assert.throws(() => readSelectedRoleInitialInput(entries(wire), role, {}), /declaration changed/);
 assert.throws(() => readSelectedRoleInitialInput(entries(legacy), role, launch), /declaration changed/);
 const broken = structuredClone(wire);
 broken.sourceInventory.candidateSample[0].pop();
 assert.throws(() => readSelectedRoleInitialInput(entries(broken), role, launch), /Invalid source inventory row/);
 broken.sourceInventory.fileSampleFields.reverse();
 assert.throws(() => readSelectedRoleInitialInput(entries(broken), role, launch), /sample fields changed/);
});
test('prefix extension preserves the exact old checkpoint while returning the captured newer leaf',async t=>{
 const f=await fixture(t),original=await nativeCheckpoint(f.file);f.manager.appendCustomEntry('controlled.tail',{original:true});await f.save();
 const current=await readNativeHistorySnapshot(f.file,original,{sessionId:f.manager.getSessionId(),ownerInput:'One original owner input'});
 assert.equal(current.checkpoint.leafId,f.manager.getLeafId());assert.ok(current.checkpoint.bytes>original.bytes);assert.notEqual(current.checkpoint.sha256,original.sha256);
 for(const changed of [{...original,sessionId:'foreign'},{...original,leafId:'foreign'},{...original,sha256:'0'.repeat(64)}])await assert.rejects(readNativeHistorySnapshot(f.file,changed),/checkpoint identity\/content lost/);
 await assert.rejects(readNativeHistorySnapshot(f.file,original,{sessionId:f.manager.getSessionId(),ownerInput:'Different owner input'}),/source\/session mismatch/);
 const text=await fs.readFile(f.file,'utf8');await fs.writeFile(f.file,text.replace('One original owner input','Changed original input'));await assert.rejects(readNativeHistorySnapshot(f.file,original),/checkpoint identity\/content lost/);
});
test('incomplete and oversized histories refuse without a selected-source fallback',async t=>{
 const f=await fixture(t);await fs.appendFile(f.file,'{"type":"message","id":');await assert.rejects(readNativeHistorySnapshot(f.file),/incomplete\/corrupt/);
 const handle=await fs.open(f.file,'w');await handle.truncate(32*1024*1024+1);await handle.close();await assert.rejects(readNativeHistorySnapshot(f.file),/unsupported\/empty/);
});
test('sealed checkpoint decoding skips blank lines and refuses any malformed line within the sealed prefix',async t=>{
 const f=await fixture(t),[header,message]= (await fs.readFile(f.file,'utf8')).trimEnd().split('\n');
 const prefix=Buffer.from('\ufeff'+header+'\r\n  \r\n'+message+'\r\n');
 await fs.writeFile(f.file,prefix);
 const {checkpoint,entries}=await readNativeHistorySnapshot(f.file);
 await fs.appendFile(f.file,'unfinished tail');
 assert.deepEqual(readNativeCheckpointEntries(f.file,checkpoint),entries);
 assert.equal(checkpoint.sha256,sha(prefix));
 const invalid=Buffer.from(header+'\n{secret malformed line\n'+message+'\n');
 await fs.writeFile(f.file,invalid);
 const invalidCheckpoint={...checkpoint,bytes:invalid.length,sha256:sha(invalid)};
 assert.throws(()=>readNativeCheckpointEntries(f.file,invalidCheckpoint),{message:'incomplete/corrupt native history'});
});
test('growth after the initial stat remains bounded and joins the original file handle',async t=>{
 const f=await fixture(t),originalOpen=fs.open;let captured,grown=false;
 fs.open=async(...args)=>{const handle=await originalOpen(...args);if(args[0]===f.file){captured=handle;const read=handle.read.bind(handle);handle.read=async(...values)=>{if(!grown){grown=true;const writer=await originalOpen(f.file,'r+');try{await writer.truncate(32*1024*1024+1);}finally{await writer.close();}}return read(...values);};}return handle;};
 try{await assert.rejects(readNativeHistorySnapshot(f.file),/exceeds bound/);assert.equal(grown,true);assert.equal(captured.fd,-1);}finally{fs.open=originalOpen;}
});
test('read failure closes the same owned handle before returning failure',async t=>{
 const f=await fixture(t),originalOpen=fs.open;let captured;
 fs.open=async(...args)=>{const handle=await originalOpen(...args);if(args[0]===f.file){captured=handle;handle.read=async()=>{throw Error('Controlled original history read failure');};}return handle;};
 try{await assert.rejects(readNativeHistorySnapshot(f.file),/Controlled original history read failure/);assert.equal(captured.fd,-1);}finally{fs.open=originalOpen;}
});
test('symlink and multiply linked histories cannot become original snapshots',async t=>{
 const f=await fixture(t),alias=path.join(f.root,'alias.jsonl');await fs.symlink(f.file,alias);await assert.rejects(readNativeHistorySnapshot(alias));
 await fs.unlink(alias);await fs.link(f.file,alias);await assert.rejects(readNativeHistorySnapshot(f.file),/unsupported\/empty/);
});

test('repeated sealed-prefix decoding reuses immutable wire facts but authenticates every actual prefix',async t=>{
 const f=await fixture(t),checkpoint=await nativeCheckpoint(f.file),bytes=await fs.readFile(f.file),expected=readNativeCheckpointEntries(f.file,checkpoint);
 const decoded=readExpandedNativeCheckpointEntries(f.file,checkpoint);assert.deepEqual(decoded,expected);
 for(let i=0;i<12;i++)assert.strictEqual(readExpandedNativeCheckpointEntries(f.file,checkpoint),decoded,'Same authenticated bytes reuse the decoded wire facts');
 assert.ok(Object.isFrozen(decoded));assert.ok(Object.isFrozen(decoded[1].message));assert.throws(()=>{decoded[1].message.content='Poison cached data';},TypeError);
 for(const altered of [{...checkpoint,sha256:'0'.repeat(64)},{...checkpoint,sessionId:'foreign'},{...checkpoint,leafId:'foreign'},{...checkpoint,bytes:checkpoint.bytes-1}])assert.throws(()=>readExpandedNativeCheckpointEntries(f.file,altered));
 const stat=await fs.stat(f.file),tampered=Buffer.from(bytes);tampered[tampered.indexOf('One original')]=88;await fs.writeFile(f.file,tampered);await fs.utimes(f.file,stat.atime,stat.mtime);
 assert.throws(()=>readExpandedNativeCheckpointEntries(f.file,checkpoint),/checkpoint identity\/content lost/,'Same-size, restored-mtime mutation must not use cached bytes');
 const changed={...checkpoint,sha256:sha(tampered)},changedEntries=readExpandedNativeCheckpointEntries(f.file,changed);assert.notStrictEqual(changedEntries,decoded);assert.notDeepEqual(changedEntries,decoded);
 await fs.writeFile(f.file,bytes);await fs.appendFile(f.file,'unsealed incomplete tail');assert.strictEqual(readExpandedNativeCheckpointEntries(f.file,checkpoint),decoded,'The original sealed prefix retains its exact meaning');
 await fs.writeFile(f.file,bytes.subarray(0,bytes.length-1));assert.throws(()=>readExpandedNativeCheckpointEntries(f.file,checkpoint),/checkpoint bytes/);
 await fs.writeFile(f.file,bytes);const original=f.file+'.retained';await fs.rename(f.file,original);await fs.symlink(original,f.file);assert.throws(()=>readExpandedNativeCheckpointEntries(f.file,checkpoint));await fs.unlink(f.file);
 await fs.link(original,f.file);assert.throws(()=>readExpandedNativeCheckpointEntries(f.file,checkpoint));await fs.unlink(f.file);await fs.copyFile(original,f.file);
 const cold=await import('../../dist/controller/history.js?independent-decoder='+encodeURIComponent(f.root));const coldEntries=cold.readExpandedNativeCheckpointEntries(f.file,checkpoint);assert.notStrictEqual(coldEntries,decoded);assert.deepEqual(coldEntries,decoded);
});

test('sealed transport expansion cache retains exact public capsule decoding and refuses new malformed wire',async t=>{
 const f=await fixture(t),header=f.manager.getHeader(),request={binding:{nativeEvidencePolicy:embeddedEvidencePolicy.id}},intent={type:'custom',customType:nativeRoleEntries.intent,id:'intent00',parentId:null,data:{sessionId:header.id,request}};
 const writer=await NativeTransportWriter.open(path.join(f.root,'owned-stage'),{intentEntryId:intent.id,sessionId:header.id,requestDigest:sha(JSON.stringify(request))});
 await writer.append(intent.id,{type:'assistant',message:{content:[{type:'text',text:'Exact native payload'}]}});const capture=await writer.finish(intent.id,header.id,request);
 const physical=[header,intent,{type:'custom',customType:nativeRoleEntries.capture,id:'capsule0',parentId:intent.id,data:capture}];await fs.writeFile(f.file,physical.map(e=>JSON.stringify(e)+'\n').join(''));const checkpoint=await nativeCheckpoint(f.file);
 const decoded=readExpandedNativeCheckpointEntries(f.file,checkpoint);assert.deepEqual(decoded,expandNativeTransport(JSON.parse(JSON.stringify(physical))));assert.strictEqual(readExpandedNativeCheckpointEntries(f.file,checkpoint),decoded);assert.throws(()=>{decoded.find(e=>e.customType===nativeRoleEntries.sdk).data.message.changed=true;},TypeError);
 const malformed=structuredClone(physical);malformed.at(-1).data.requestDigest='0'.repeat(64);const bytes=Buffer.from(malformed.map(e=>JSON.stringify(e)+'\n').join(''));await fs.writeFile(f.file,bytes);
 assert.throws(()=>readExpandedNativeCheckpointEntries(f.file,{...checkpoint,bytes:bytes.length,sha256:sha(bytes)}),/capsule descriptor/);await writer.removeStaging();
});

test('decoded retention is bounded by entry count and serialized bytes without shrinking accepted histories',async t=>{
 if(process.env.GITJIG_TEST_NATIVE_CACHE_CHILD!=='1'){
  const environment={...process.env,GITJIG_TEST_NATIVE_CACHE_CHILD:'1',GITJIG_NATIVE_CACHE_BYTES:String(32*1024*1024),GITJIG_NATIVE_CACHE_ENTRIES:'4'};delete environment.NODE_TEST_CONTEXT;
  const result=await promisify(execFile)(process.execPath,['--test','--test-name-pattern=^decoded retention is bounded by entry count and serialized bytes without shrinking accepted histories$',fileURLToPath(import.meta.url)],{env:environment,timeout:15000,maxBuffer:1024*1024});
  assert.match(result.stdout,/(?:fail 0|failures 0)/);assert.match(result.stdout,/(?:pass 1|passed: 1)/);return;
 }
 const f=await fixture(t),checkpoint=await nativeCheckpoint(f.file),first=readExpandedNativeCheckpointEntries(f.file,checkpoint);
 for(let index=0;index<5;index++){const file=path.join(f.root,'distinct-'+index),entries=[f.manager.getHeader(),{type:'custom',id:'entry'+index,parentId:null,customType:'controlled',data:{index}}];await fs.writeFile(file,entries.map(e=>JSON.stringify(e)+'\n').join(''));readExpandedNativeCheckpointEntries(file,await nativeCheckpoint(file));}
 assert.notStrictEqual(readExpandedNativeCheckpointEntries(f.file,checkpoint),first,'Least-recently-used entry is evicted after bounded distinct histories');
 const file=path.join(f.root,'large.jsonl'),entries=[f.manager.getHeader(),{type:'custom',id:'large-entry',parentId:null,customType:'controlled',data:{text:'x'.repeat(17*1024*1024)}}];await fs.writeFile(file,entries.map(e=>JSON.stringify(e)+'\n').join(''));const largeCheckpoint=await nativeCheckpoint(file),a=readExpandedNativeCheckpointEntries(file,largeCheckpoint),b=readExpandedNativeCheckpointEntries(file,largeCheckpoint);
 assert.deepEqual(a,b);assert.notStrictEqual(a,b,'Oversized decoded retention is uncached, not rejected');assert.ok(Object.isFrozen(a[1].data));
});
test('a legitimate17MiB checkpoint reuses decoded facts under generous cache resources and still authenticates every read',async t=>{
 const f=await fixture(t),file=path.join(f.root,'reused-large.jsonl'),entries=[f.manager.getHeader(),{type:'custom',id:'large-valid-entry',parentId:null,customType:'controlled-large-native',data:{text:'x'.repeat(17*1024*1024)}}];
 await fs.writeFile(file,entries.map(entry=>JSON.stringify(entry)+'\n').join(''),{mode:0o600});const checkpoint=await nativeCheckpoint(file),first=readExpandedNativeCheckpointEntries(file,checkpoint),second=readExpandedNativeCheckpointEntries(file,checkpoint);
 assert.ok(first===second,'The demonstrated raw+expanded35MiB valid checkpoint must fit the generous owner-configurable decode cache');assert.ok(Object.isFrozen(first)&&Object.isFrozen(first[1].data));
 const original=await fs.readFile(file),stat=await fs.stat(file),changed=Buffer.from(original);changed[changed.indexOf(Buffer.from('xxxxx'))]=121;await fs.writeFile(file,changed);await fs.utimes(file,stat.atime,stat.mtime);assert.throws(()=>readExpandedNativeCheckpointEntries(file,checkpoint),'A warm cache cannot bypass actual same-size prefix byte authentication');await fs.writeFile(file,original);
 for(const modified of [{...checkpoint,sha256:'0'.repeat(64)},{...checkpoint,bytes:checkpoint.bytes-1},{...checkpoint,sessionId:'foreign'},{...checkpoint,leafId:'unknown'}])assert.throws(()=>readExpandedNativeCheckpointEntries(file,modified));
 assert.ok(readExpandedNativeCheckpointEntries(file,checkpoint)===first,'Restoring authentic bytes can reuse only their exact content-derived immutable facts');
 t.diagnostic(JSON.stringify({sealedBytes:checkpoint.bytes,accountedBytes:checkpoint.bytes+Buffer.byteLength(JSON.stringify(first)),formatLimitUnchanged:32*1024*1024,notALatencyClaim:true}));
});
test('explicit small, disabled and invalid Native cache resources preserve valid histories and LRU meaning',async t=>{
 const f=await fixture(t),file=path.join(f.root,'valid-large.jsonl'),entries=[f.manager.getHeader(),{type:'custom',id:'resource-large',parentId:null,customType:'controlled',data:{text:'x'.repeat(17*1024*1024)}}];await fs.writeFile(file,entries.map(e=>JSON.stringify(e)+'\n').join(''),{mode:0o600});
 const history=new URL('../../dist/controller/history.js',import.meta.url).href;
 const profiles=[{GITJIG_NATIVE_CACHE_BYTES:'1'},{GITJIG_NATIVE_CACHE_BYTES:'0'},{GITJIG_NATIVE_CACHE_ENTRIES:'0'},{GITJIG_NATIVE_CACHE_BYTES:'invalid'},{GITJIG_NATIVE_CACHE_ENTRIES:'invalid'},{GITJIG_NATIVE_CACHE_BYTES:'50000000',GITJIG_NATIVE_CACHE_ENTRIES:'1'}];
 for(const profile of profiles){const reusable=profile.GITJIG_NATIVE_CACHE_BYTES==='50000000',script=`import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {nativeCheckpoint,readExpandedNativeCheckpointEntries} from ${JSON.stringify(history)};const file=${JSON.stringify(file)},checkpoint=await nativeCheckpoint(file),first=readExpandedNativeCheckpointEntries(file,checkpoint),second=readExpandedNativeCheckpointEntries(file,checkpoint);assert.deepEqual(second,first);assert.equal(first===second,${reusable});assert.ok(Object.isFrozen(second[1].data));${reusable?`const other=file+'.other';await fs.writeFile(other,[first[0],{type:'custom',id:'other',parentId:null,customType:'controlled',data:{small:true}}].map(e=>JSON.stringify(e)+'\\n').join(''));readExpandedNativeCheckpointEntries(other,await nativeCheckpoint(other));const afterEviction=readExpandedNativeCheckpointEntries(file,checkpoint);assert.ok(afterEviction!==first);assert.deepEqual(afterEviction,first);`:''}console.log('valid original history preserved');`;
  const result=await promisify(execFile)(process.execPath,['--input-type=module','-e',script],{env:{...process.env,GITJIG_NATIVE_CACHE_BYTES:String(256*1024*1024),GITJIG_NATIVE_CACHE_ENTRIES:'32',...profile},timeout:10000,maxBuffer:1024*1024});assert.match(result.stdout,/valid original history preserved/);
 }
});
