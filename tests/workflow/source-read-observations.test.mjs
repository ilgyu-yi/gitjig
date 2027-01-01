import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {initializePiHost} from '../../dist/pi/index.js';
import {prepareSourceDelivery} from '../../dist/workflow/source-delivery.js';
import {runRole} from '../../dist/workflow/index.js';
import {readNativeHistorySnapshot,readSelectedRoleOutput,readExpandedNativeCheckpointEntries} from '../../dist/controller/history.js';
import {SourceReadObservations,assertSourceReadObservations,assertSourceReadSelectedFinal,readSourceReadObservationResult} from '../../dist/workflow/source-read-observations.js';
import {sha256} from '../../dist/shared/digest.js';
const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const profile='gitjig.source-read-observation-profile/v1',census='gitjig.source-read-observation-census/v1';

test('read authentication follows the current branch and separates repeated tool call IDs', t => {
    const manager = SessionManager.inMemory('/controlled-source-reads'), launchId = 'read-launch', toolCallId = 'reused';
    const reader = new SourceReadObservations(manager, launchId);
    const read = text => {
        const args = { path: 'source.txt' }, content = [{ type: 'text', text }];
        const call = manager.appendMessage({ role: 'assistant', stopReason: 'toolUse',
            content: [{ type: 'toolCall', name: 'read', id: toolCallId, arguments: args }] });
        const receipt = { launchId, toolCallId, startLine: 1, endLine: 1, rangeSha256: sha256(text),
            boundary: 'host-rendered', manifestId: 'input', sha256: sha256(text) };
        const receiptEntryId = manager.appendCustomEntry('gitjig.role-input-evidence-read', receipt);
        const result = { content, structuredContent: text };
        reader.capture({ toolCallId, args, result }, { kind: 'registered-input', receiptEntryId, receipt });
        const projected = reader.project({ type: 'tool_execution_end', toolName: 'read', isError: false, toolCallId, result });
        const entry = manager.appendMessage({ role: 'toolResult', toolName: 'read', isError: false, toolCallId, content });
        return { call, entry, receiptEntryId, reference: projected.result.referenceId };
    };
    const first = read('one'), second = read('two');
    let links = 0;
    const entries = structuredClone(manager.getEntries());
    const measured = entries.map(entry => ({ ...entry, get parentId() { ++links; return entry.parentId; } }));
    const snapshot = t.mock.method(manager, 'getEntries', () => measured);
    reader.validatePersisted();
    assert.equal(links, entries.length, 'authenticate the current ancestry once for the whole request');
    measured.find(e => e.id === first.entry).message.content[0].text = 'changed';
    assert.throws(() => reader.validatePersisted(), /SOURCE_READ_OBSERVATION/);
    snapshot.mock.restore();
    manager.branch(first.entry);
    assert.throws(() => reader.validatePersisted(), /SOURCE_READ_OBSERVATION/);
    manager.branch(second.entry);
    reader.validatePersisted();
    reader.seal();
    const sealed = [manager.getHeader(), ...manager.getEntries()];
    const expected = { launchId, sessionId: manager.getSessionId(), checkpointLeafId: manager.getLeafId() };
    assert.equal(readSourceReadObservationResult(sealed, first.reference, expected).structuredContent, 'one');
    assert.equal(readSourceReadObservationResult(sealed, second.reference, expected).structuredContent, 'two');
    const position = id => sealed.findIndex(e => e.id === id);
    const call = sealed[position(first.call)], result = sealed[position(first.entry)];
    // Off-branch entries still participate in the physical result window.
    const duplicate = { ...result, id: 'other-result' };
    const boundary = { ...call, id: 'other-call', message: { ...call.message,
        content: [{ ...call.message.content[0], name: 'another-tool' }] } };
    const insert = (at, ...extra) => assertSourceReadObservations(sealed.toSpliced(position(at), 0, ...extra), expected);
    const repeatedCall = { ...call, message: { ...call.message, content: [...call.message.content, ...call.message.content] } };
    assert.throws(() => assertSourceReadObservations(sealed.with(position(first.call), repeatedCall), expected), /SOURCE_READ_OBSERVATION/);
    assert.throws(() => insert(second.call, call), /SOURCE_READ_OBSERVATION/);
    assert.throws(() => insert(second.call, duplicate), /SOURCE_READ_OBSERVATION/);
    assert.throws(() => insert(first.entry, boundary), /SOURCE_READ_OBSERVATION/);
    insert(second.call, boundary, duplicate);
    const reordered = sealed.slice();
    const [receipt] = reordered.splice(position(first.receiptEntryId), 1);
    reordered.splice(position(first.entry), 0, receipt);
    assert.throws(() => assertSourceReadObservations(reordered, expected), /SOURCE_READ_OBSERVATION/);
});

test('actual native authenticated source Reads beyond observation bound retain original bytes and survive cold selection',{timeout:120000},async t=>{
 const root=await temporaryDirectory('source-read-observations');let passed=false;t.after(()=>passed?fs.rm(root,{recursive:true,force:true}):console.error('Retained failed source Read fixture: '+root));
 const artifactRoot=path.join(root,'artifacts'),stateRoot=path.join(root,'state'),workspaceRoot=path.join(root,'work');for(const directory of [artifactRoot,stateRoot,workspaceRoot])await fs.mkdir(directory,{mode:0o700});
 const previousTmp=process.env.TMPDIR;process.env.TMPDIR=artifactRoot;t.after(()=>{if(previousTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=previousTmp;});const host=await initializePiHost({artifactRoot,stateRoot});
 const sources=Array.from({length:12},(_,index)=>{const content=Array.from({length:20},(_,line)=>`${index}:${line}:`+'x'.repeat(40000)).join('\n');return{id:`candidate:source-${index}.txt`,version:'C1',side:'candidate',path:`source-${index}.txt`,content,sha256:sha256(content),exposeInPrompt:false};});
 const context={candidateVersion:'C1',stage:'fresh-review'};const delivery=prepareSourceDelivery(sources,{workId:'source-reference-work',epoch:1,role:'reviewer',stage:context.stage,artifactRoot,context});for(const item of delivery.evidence)await fs.writeFile(item.manifest.path,item.contents,{mode:0o600});
 const requiredScope=sources.map(source=>({sourceId:source.id,startLine:1,endLine:20})),raw=JSON.stringify({version:1,summary:'Assessed every actual source line.',findings:[],assessedScope:requiredScope});
 const files=new Map(sources.map(source=>[path.join(workspaceRoot,source.path),source.content]));
 const steps=sources.map(source=>Array.from({length:20},(_,line)=>({path:delivery.delivery?.sources.find(item=>item.sourceId===source.id)?.path??source.path,offset:line+1,limit:1})));let turn=0,checkpointCount=0;
 const model={provider:'source-read-reference-fixture',modelId:'fixture',definition:{baseUrl:'http://unused.invalid',apiKey:'fixture-only',api:'fixture-api',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:8000000,maxTokens:1000}],streamSimple(selected){
  const stream=createAssistantMessageEventStream(),at=turn++,step=steps[at];queueMicrotask(()=>{const message={role:'assistant',content:step?step.map((args,index)=>({type:'toolCall',id:`call-${at}-${index}`,name:'read',arguments:args})):[{type:'text',text:raw}],api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:step?'toolUse':'stop',timestamp:Date.now()};stream.push({type:'done',reason:message.stopReason,message});stream.end(message);});return stream;
 }}};
 let actualUndefinedDetails=0;const capture=SourceReadObservations.prototype.capture;SourceReadObservations.prototype.capture=function(observation,proof){if(Object.hasOwn(observation.result,'details')&&observation.result.details===undefined)actualUndefinedDetails++;return capture.call(this,observation,proof);};t.after(()=>{SourceReadObservations.prototype.capture=capture;});
 const launchId='source-reference-launch';
 const execution=await runRole({launchId,role:'reviewer',host,model,inputEvidence:{launchId,manifests:delivery.delivery.sources},inputBundle:{requirements:[{id:'R1',text:'Assess all original source lines.',source:'owner'}],contracts:'Keep authenticated source evidence.',context:{...context,sourceDelivery:delivery.delivery},sources:delivery.sources,requiredScope},operations:{workspaceRoot,validatePath(value){const full=path.resolve(workspaceRoot,value);assert.ok(full===workspaceRoot||full.startsWith(workspaceRoot+path.sep));return full;},async readFile(value){return Buffer.from(files.get(value));},async access(){},async writeFile(){throw Error('readonly');},async mkdir(){throw Error('readonly');},async exec(){throw Error('no shell');}},assertEntry(){},beforeModelRequest:async()=>{checkpointCount++;}});
 assert.equal(execution.usable,true,execution.issues.join('\n'));assert.equal(checkpointCount,13);assert.equal(execution.exposures.length,240);assert.equal(actualUndefinedDetails,240,'actual public SDK own details key is undefined, not fabricated fixture output');
 const snapshot=await readNativeHistorySnapshot(execution.historyRef,execution.nativeCheckpoint),expected={launchId,sessionId:execution.nativeSessionId,checkpointLeafId:execution.nativeCheckpoint.leafId,entryId:execution.selectedFinalEntryId,role:'reviewer'};
 assert.equal(readSelectedRoleOutput(snapshot.entries,expected),raw);assertSourceReadSelectedFinal(snapshot.entries,expected);
 const owned=readExpandedNativeCheckpointEntries(execution.historyRef,execution.nativeCheckpoint);
 for(let repeat=0;repeat<8;repeat++)assert.equal(readSelectedRoleOutput(readExpandedNativeCheckpointEntries(execution.historyRef,execution.nativeCheckpoint),expected),raw);
 // Audit work rather than elapsed time: each invocation must hash the actual
 // prefix, but immutable census bodies must not be hashed again. The only
 // additional SHA input is the two existing file-identity observations.
 const stat=await fs.lstat(execution.historyRef,{bigint:true}),identityBytes=Buffer.byteLength(JSON.stringify([stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String))),repetitions=8,createHash=crypto.createHash;let shaBytes=0;
 crypto.createHash=function(algorithm,...options){const hash=createHash.call(this,algorithm,...options);if(algorithm==='sha256'){const update=hash.update;hash.update=function(value,...arguments_){shaBytes+=typeof value==='string'?Buffer.byteLength(value,arguments_[0]):value.byteLength;return update.call(this,value,...arguments_);};}return hash;};syncBuiltinESMExports();
 try{for(let repeat=0;repeat<repetitions;repeat++)assert.equal(readSelectedRoleOutput(readExpandedNativeCheckpointEntries(execution.historyRef,execution.nativeCheckpoint),expected),raw);}finally{crypto.createHash=createHash;syncBuiltinESMExports();}
 const requiredPrefixBytes=repetitions*execution.nativeCheckpoint.bytes,identityOverheadBytes=repetitions*2*identityBytes;
 assert.ok(shaBytes>=requiredPrefixBytes,'Every repeated validation still hashes the complete actual sealed prefix');assert.ok(shaBytes<=requiredPrefixBytes+identityOverheadBytes,`Repeated wire validation rehashed source bodies: ${shaBytes} > ${requiredPrefixBytes+identityOverheadBytes}`);
 t.diagnostic(JSON.stringify({repeatedCheckpointReads:repetitions,requiredPrefixBytes,identityOverheadBytes,actualSha256InputBytes:shaBytes}));
 assert.strictEqual(readExpandedNativeCheckpointEntries(execution.historyRef,execution.nativeCheckpoint),owned);
 for(const changed of [{...expected,launchId:'foreign-launch'},{...expected,sessionId:'foreign-session'},{...expected,checkpointLeafId:'foreign-leaf'},{...expected,entryId:'foreign-final'}])assert.throws(()=>readSelectedRoleOutput(owned,changed),/SOURCE_READ_OBSERVATION/);
 assert.equal(readSelectedRoleOutput(owned,expected),raw,'A failed different binding cannot poison the authenticated original binding');
 const invented=structuredClone(owned);invented.find(entry=>entry.message?.role==='toolResult').message.content[0].text+='invented';Object.freeze(invented);
 assert.throws(()=>readSelectedRoleOutput(invented,expected),/SOURCE_READ_OBSERVATION/,'Caller freezing a mutated array cannot register it as an authenticated issued view');
 const changedWire=structuredClone(owned);changedWire.find(entry=>entry.message?.role==='toolResult').message.content[0].text+='new authenticated wire';const changedText=changedWire.map(entry=>JSON.stringify(entry)+'\n').join(''),changedFile=path.join(root,'changed-prefix.jsonl');await fs.writeFile(changedFile,changedText,{mode:0o600});
 const changedCheckpoint={...execution.nativeCheckpoint,bytes:Buffer.byteLength(changedText),sha256:sha256(changedText)},changedOwned=readExpandedNativeCheckpointEntries(changedFile,changedCheckpoint);
 assert.throws(()=>readSelectedRoleOutput(changedOwned,expected),/SOURCE_READ_OBSERVATION/,'New actual bytes cannot borrow an earlier positive source-read census fact');
 assert.equal(snapshot.entries.filter(entry=>entry.customType===profile).length,1);assert.equal(snapshot.entries.filter(entry=>entry.customType===census).length,1);
 const ends=execution.events.filter(event=>event.type==='tool_execution_end');assert.equal(ends.length,240);assert.ok(ends.every(event=>event.result.kind==='authenticated-native-source-read/v1'));
 const originalResults=snapshot.entries.filter(entry=>entry.type==='message'&&entry.message?.role==='toolResult'&&entry.message.toolName==='read');assert.equal(originalResults.length,240);const originalBytes=originalResults.reduce((bytes,entry)=>bytes+Buffer.byteLength(entry.message.content[0].text),0);for(const event of [ends[0],ends.at(-1)]){const result=readSourceReadObservationResult(snapshot.entries,event.result.referenceId,expected);assert.equal(result.content[0].text,result.structuredContent);}
 assert.ok(originalBytes>9*1024*1024,`actual original rendered bytes ${originalBytes}`);t.diagnostic(JSON.stringify({authenticatedReads:ends.length,originalRenderedBytes:originalBytes,observationBytes:Buffer.byteLength(JSON.stringify(execution.events)),nativeHistoryBytes:snapshot.checkpoint.bytes,primaryReceipts:execution.evidenceReads.length}));assert.ok(Buffer.byteLength(JSON.stringify(execution.events))<1024*1024);assert.ok(snapshot.checkpoint.bytes<32*1024*1024);

 const originalResult=readSourceReadObservationResult(snapshot.entries,ends[0].result.referenceId,expected);
 // Unsupported/error transport shapes must retain their complete event payload;
 // they cannot borrow the successful source-read projection path.
 for(const result of [{...originalResult,details:{}},{...originalResult,unknown:'field'},{...originalResult,structuredContent:'different'}, {...originalResult,content:[...originalResult.content,{type:'text',text:'extra'}]}]){const event={...ends[0],result};assert.equal(SourceReadObservations.prototype.project.call({pending:[]},event),event);}
 const errorEvent={...ends[0],isError:true,result:originalResult};assert.equal(SourceReadObservations.prototype.project.call({pending:[]},errorEvent),errorEvent);
 // Raw bodies, calls, receipt bindings and the exact final census tail remain mandatory.
 const clone=()=>structuredClone(snapshot.entries),rejected=entries=>assert.throws(()=>readSelectedRoleOutput(entries,expected),/SOURCE_READ_OBSERVATION/);
 for(const mutate of [
  entries=>{entries.find(entry=>entry.message?.role==='toolResult').message.content[0].text+='tamper';},
  entries=>{entries.find(entry=>entry.message?.role==='assistant'&&entry.message.stopReason==='toolUse').message.content[0].arguments.offset=2;},
  entries=>{const proof=entries.find(entry=>entry.customType===census).data.references[0].reference.proof;(proof.kind==='registered-input'?proof.receipt:proof.exposures[0]).rangeSha256='0'.repeat(64);},
  entries=>{entries.find(entry=>entry.customType===census).parentId=entries.find(entry=>entry.customType===profile).id;},
  entries=>{entries.find(entry=>entry.customType===profile).data.version=2;},
  entries=>{entries.splice(entries.findIndex(entry=>entry.customType===census),1);},
  entries=>{entries.push(structuredClone(entries.find(entry=>entry.customType===census)));},
 ]){const entries=clone();mutate(entries);rejected(entries);}
 // Deleting BOTH self-described markers cannot downgrade a fresh role: the independent
 // stored launch checkpoint authenticates the original byte prefix before interpretation.
 const original=await fs.readFile(execution.historyRef,'utf8');
 await fs.writeFile(execution.historyRef,original.split('\n').filter(line=>!line.includes(`"customType":"${profile}"`)&&!line.includes(`"customType":"${census}"`)).join('\n'));
 await assert.rejects(readNativeHistorySnapshot(execution.historyRef,execution.nativeCheckpoint),/checkpoint identity\/content lost/);
 await fs.writeFile(execution.historyRef,original);
 const extra={type:'message',id:'late-message',parentId:execution.nativeCheckpoint.leafId,message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:raw}]}};
 assert.throws(()=>assertSourceReadSelectedFinal([...clone(),extra],{...expected,checkpointLeafId:extra.id}),/SOURCE_READ_OBSERVATION/);
 assert.doesNotThrow(()=>assertSourceReadObservations([{type:'session',id:'legacy'}],{launchId:'old',sessionId:'legacy',checkpointLeafId:'legacy-entry'}));passed=true;
});
