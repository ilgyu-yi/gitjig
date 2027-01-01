import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import { openController } from '../../dist/controller/index.js';
import { assignmentDispatchToken } from '../../dist/controller/assignment-authority.js';
import { structuredAssignmentWorld } from './structured-assignment-fixture.mjs';
import { prepareGovernedResult, readGovernedDetail } from '../../dist/controller/governed-result.js';
import { inspectConversationResultDetail } from '../../dist/controller/conversation-results.js';
import {caseDescriptor,compareCases} from '../../dist/controller/check-cases.js';
import { operationalDefaults } from '../../dist/app/operational-limits.js';

const hash = value => createHash('sha256').update(value).digest('hex');
test('compact observation keeps the longest UTF-8 prefix within its byte limit', async t => {
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-summary-prefix-')));
    t.after(() => fs.rm(home,{recursive:true,force:true}));
    await fs.mkdir(path.join(home,'artifacts'),{mode:0o700});
    const ids = Array.from({length:2400}, (_, i) => `보류 "${i}"\n`);
    const result = await prepareGovernedResult(home, {
        workId:'work',phase:'BLOCKED',epoch:1,reviewReady:false,blocked:ids,
        selectedEvidence:{checkIds:ids,reviewLaunchIds:['review']},
    }, () => {});
    assert.deepEqual(result.blocked, []);
    const retained = result.selectedEvidence.checkIds.length;
    assert.ok(retained > 0 && retained < ids.length);
    assert.deepEqual(result.selectedEvidence.checkIds, ids.slice(0,retained));
    assert.deepEqual(result.selectedEvidence.reviewLaunchIds, ['review']);
    assert.deepEqual(result.omitted,{blocked:ids.length,checkIds:ids.length-retained,reviewLaunchIds:0,nextAction:0});
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 8192);
    result.selectedEvidence.checkIds.push(ids[retained]);
    result.omitted.checkIds--;
    assert.ok(Buffer.byteLength(JSON.stringify(result)) > 8192);
});
async function archiveEntered(ready,pending){let timer;try{await Promise.race([ready,pending.then(()=>{throw Error('Dispatch settled before archive gate');}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Archive gate was not reached within10seconds')),10000);})]);}finally{clearTimeout(timer);}}
function rich(result) {return {...result, launches:Array.from({length:12},(_,i)=>({id:'retained-'+i,data:{planProposal:'History '+i+' '+'x'.repeat(20000)}})),versions:[],checks:[],occurrences:[],dispositions:[],blocked:['Inspect the original retained procedure'],nextAction:'Explicit original-task continuation'};}

// Retained selected records below are explicit controls. They exercise the
// actual result reader/publication guards, never native check/review standing.
function selectedReading(c,child){
 const s=c.store,work=child.workId,prefix='recorded-'+work,read=s.one('SELECT * FROM change_state WHERE work=?',work),data=JSON.parse(read.data),owner=s.one('SELECT * FROM works WHERE id=?',work),base=s.one('SELECT * FROM change_versions WHERE id=?',read.base);
 const candidate=prefix+'-candidate',planId=prefix+'-plan',verificationId=prefix+'-verification',run=prefix+'-run',launch=prefix+'-review',output=prefix+'-output',receipt=prefix+'-receipt';
 const check={id:'source-check',command:'CONTROLLED_NOT_EXECUTED',guaranteeIds:['R'],assertions:['original'],timeoutMs:1000,fixturePaths:['file.txt'],expectationPaths:[],cases:[{id:'original-case',kind:'healthy',guaranteeIds:['R'],derivation:'Controlled retained source consumer',consumerPaths:['file.txt'],input:{literalUtf8:'original',fixturePaths:[]},expected:{kind:'return',value:'original'}}]};
 const position={key:'source-review',kind:'reviewer',purpose:'Controlled original reviewer metadata',requiredPaths:['file.txt']},verification={checks:[check],requiredPaths:['file.txt'],reviewRoles:[position]},plan={intent:'Retain the original result',requirements:[{id:'R',text:'Retain exact selected result facts',source:owner.source}],verification};
 const manifest=JSON.parse(base.data).manifest;s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',candidate,work,'candidate',base.id,base.artifact,base.hash,JSON.stringify({manifest,delta:{files:[],directories:{before:manifest.directories.map(row=>row.path),after:manifest.directories.map(row=>row.path)}}}));
 for(const [id,kind,value]of [[planId,'plan',plan],[verificationId,'verification',verification]])s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',id,work,kind,null,null,hash(JSON.stringify(value)),JSON.stringify({[kind]:value}));
 const versions={contracts:data.contractsVersion,requirements:data.requirementVersion??null,base:base.id,candidate,plan:planId,verification:verificationId},historyRef='/controlled/original-history-not-read',session=prefix+'-native';
 s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)',run,work,owner.epoch,owner.generation,'SETTLED','controlled-not-read','consumed',JSON.stringify({kind:'governed-role',role:'reviewer',launchId:launch,cleanup:'removed',historyRef,nativeSessionId:session,nativeCheckpoint:{sessionId:session,leafId:'original-entry',bytes:1,sha256:'a'.repeat(64)}}));
 s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)',launch,work,run,'reviewer',owner.epoch,'COMPLETE','none',JSON.stringify({stage:'fresh-review',reviewKey:position.key,purpose:position.purpose,requiredPaths:position.requiredPaths,inputVersions:versions,cleanup:'removed',historyRef,nativeSessionId:session}));
 const protocol={version:1,summary:'Controlled original review',findings:[],assessedScope:[],outcome:'clear'};s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)',output,launch,JSON.stringify(protocol),'usable',JSON.stringify({protocol,issues:[],terminal:'complete',rawFinalTruncated:false,omittedFindingCount:0,nativeEntryId:'original-entry',historyRef}));
 const descriptor=caseDescriptor(check,{hash:base.hash,data:{manifest}},versions,run),report={version:1,assertions:[{id:'original',passed:true}],cases:descriptor.cases.map(row=>({id:row.id,inputDigest:row.inputDigest,observed:row.declaration.expected}))};
 s.run('INSERT INTO check_runs VALUES(?,?,?,?,?,?,?,?)',receipt,work,run,candidate,verificationId,check.id,'pass',JSON.stringify({check,boundVersions:versions,caseDescriptor:descriptor,caseResults:compareCases(check,descriptor,report),parsed:{value:report},cleanup:'removed'}));
 s.run('UPDATE change_state SET candidate=?,plan=?,verification=?,data=? WHERE work=?',candidate,planId,verificationId,JSON.stringify({...data,selection:{[position.key]:launch}}),work);
 const reading=c.inspectChangeResult(work);assert.equal(reading.checks.entries[0].passed,true);assert.equal(reading.reviews.entries[0].state,'selected');
 return{receipt,output,run,launch,candidate};
}

test('original governed dispatch publishes compact inline outcome and exact immutable rich detail', async t => {
    const f=await structuredAssignmentWorld(t);let original;
    f.onGoverned((child, result) => {
        Object.assign(result, rich(result));
        const selectedEvidence = {
            assignmentDispatchDigest: assignmentDispatchToken(f.c.store, child.assignmentId),
            selectionIdsDigest: hash(JSON.stringify({})),
            sourceImpactsDigest: hash(JSON.stringify(f.c.interactions.impacts(child.workId))),
            checkIds: [], reviewLaunchIds: [],
        };
        original = structuredClone({...result, state: 'ACTIVE', recordedResult: f.c.inspectChangeResult(child.workId), selectedEvidence});
    });
    await f.assign();
    const assignment=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId),data=JSON.parse(assignment.data),pub=f.c.inspectConversationResult(data.resultId);
    assert.notEqual(f.c.inspectConversation(f.child.conversationId).generation,f.c.store.one('SELECT generation FROM works WHERE id=?',f.child.workId).generation,'Conversation/work counters are distinct authority domains');
    assert.equal(assignment.state,'COMPLETE');assert.ok(Buffer.byteLength(JSON.stringify(original))>128*1024);
    assert.equal(data.result.kind,'governed-work-observation/v1');assert.ok(Buffer.byteLength(assignment.data)<64*1024);
    assert.equal(data.result.recordedResult.workId,f.child.workId);
    assert.equal(data.result.recordedResult.inspection.command,'/work '+f.child.workId);
    assert.equal(data.result.recordedResult.checks.availability,'not-planned','Controlled outcome cannot fabricate check evidence');
    assert.equal(data.result.recordedResult.reviewReady,false,'Reading availability does not promote the controlled procedure claim');
    assert.equal(data.result.detailRef.sha256,hash(JSON.stringify(original)));assert.deepEqual(pub.result,data.result);
    assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',assignment.id).state,'RESOLVED');
    const bytes=await readGovernedDetail(f.home,data.result.detailRef);assert.deepEqual(JSON.parse(bytes),original);
    // A later ledger/body change cannot replace the historical snapshot.
    original.launches[0].data.planProposal='Newer unrelated observation';
    assert.notDeepEqual(JSON.parse(await readGovernedDetail(f.home,data.result.detailRef)),original);
    let cursor=0,text='';do{const page=await inspectConversationResultDetail(f.c.store,f.home,{resultId:data.resultId,cursor,fingerprint:data.result.detailRef.sha256});assert.ok(Buffer.byteLength(JSON.stringify(page))<=8192);text+=page.text;cursor=page.nextCursor;}while(cursor!==null);
    assert.equal(hash(text),data.result.detailRef.sha256);f.pass();
});

for (const scenario of ['preserves the settled observation', 'retains an unavailable assessment', 'refuses a changed epoch']) {
    const drift = scenario === 'refuses a changed epoch';
    const unavailable = scenario === 'retains an unavailable assessment';
    test('close during governed detail storage ' + scenario, async t => {
        const f = await structuredAssignmentWorld(t);
        const open = fs.open;
        const entered = Promise.withResolvers(), gate = Promise.withResolvers();
        f.onGoverned((child, result) => {
            if (unavailable) {
                // A damaged unselected launch makes the assessment unavailable. The work identity is intact.
                f.c.store.run(`INSERT INTO role_launches SELECT ?,work,id,'planner',epoch,
                    'UNUSABLE','none','{' FROM runs WHERE work=? LIMIT 1`, 'damaged-' + child.workId, child.workId);
            }
            Object.assign(result, rich(result), { reviewReady: false });
        });
        fs.open = async (...args) => {
            const handle = await open(...args);
            if (String(args[0]).startsWith(path.join(f.home, 'artifacts', '.governed-detail-'))) {
                entered.resolve();
                await gate.promise;
            }
            return handle;
        };
        let closing, pending;
        try {
            pending = f.assign();
            await archiveEntered(entered.promise, pending);
            const { workId, assignmentId } = f.child;
            const before = f.c.inspectChangeResult(workId);
            if (unavailable) assert.match(before.blocked.join(), /Current procedure assessment unavailable/);
            const runs = f.c.store.all('SELECT id FROM runs ORDER BY rowid');
            let closed = false;
            closing = f.c.close().then(() => { closed = true; });
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(closed, false);
            assert.throws(() => f.c.inspectChangeResult(workId), /closing/i);
            if (drift) f.c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?', workId);
            gate.resolve();
            await Promise.all([pending, closing]);
            const reopened = await openController({ installationHome: f.home });
            try {
                const db = reopened.store;
                assert.deepEqual(db.all('SELECT id FROM runs ORDER BY rowid'), runs);
                const assignment = db.one('SELECT * FROM conversation_assignments WHERE id=?', assignmentId);
                const data = JSON.parse(assignment.data);
                assert.equal(assignment.state, 'UNAVAILABLE');
                assert.equal(db.one('SELECT state FROM conversation_dependencies WHERE assignment=?', assignmentId).state, 'PENDING');
                const rows = db.all('SELECT id FROM conversation_results WHERE work=?', workId);
                if (drift) {
                    assert.equal(rows.length, 0);
                    assert.equal(data.resultId, undefined);
                    assert.equal(data.launchResultUnavailable, true);
                    assert.match(data.error, /Original governed result context changed/);
                } else {
                    assert.equal(rows.length, 1);
                    assert.equal(data.resultId, rows[0].id);
                    const stored = reopened.inspectConversationResult(data.resultId);
                    assert.equal(stored.workId, workId);
                    assert.equal(stored.assignmentId, assignmentId);
                    assert.equal(stored.result.reviewReady, false);
                    assert.equal(data.launchResultUnavailable, undefined);
                    const detail = await readGovernedDetail(f.home, stored.result.detailRef);
                    assert.deepEqual(JSON.parse(detail).recordedResult, JSON.parse(JSON.stringify(before)));
                }
            } finally {
                await reopened.close();
            }
            f.pass();
        } finally {
            gate.resolve();
            fs.open = open;
            await Promise.allSettled([pending, closing]);
        }
    });
}

test('original publication refuses a reading from another work without releasing its wait',async t=>{
    const f=await structuredAssignmentWorld(t),inspect=f.c.ordinary.h.inspectResult;
    f.c.ordinary.h.inspectResult=work=>({...inspect(work),workId:'another-work'});
    await f.assign();
    const a=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId);
    assert.equal(a.state,'UNAVAILABLE');assert.equal(f.c.store.one('SELECT id FROM conversation_results WHERE work=?',f.child.workId),undefined);
    assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',a.id).state,'PENDING');f.pass();
});

test('recorded reading drift during actual archive IO refuses publication',async t=>{
    const f=await structuredAssignmentWorld(t),open=fs.open;let release,entered;
    const held=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{entered=resolve;});
    fs.open=async(...args)=>{const handle=await open(...args);if(String(args[0]).startsWith(path.join(f.home,'artifacts','.governed-detail-'))){entered();await held;}return handle;};
    try{
        const pending=f.assign();await archiveEntered(ready,pending);
        const source=f.c.store.one('SELECT source FROM works WHERE id=?',f.child.workId).source;
        f.c.store.run('UPDATE sources SET raw=? WHERE id=?','Changed original recorded request',source);
        release();await pending;
        const a=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId);
        assert.equal(a.state,'UNAVAILABLE');assert.equal(f.c.store.one('SELECT id FROM conversation_results WHERE work=?',f.child.workId),undefined);
        assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',a.id).state,'PENDING');f.pass();
    }finally{release();fs.open=open;}
});

test('original dispatch refuses stale epoch before archive/publication and preserves pending edge',async t=>{
    const f=await structuredAssignmentWorld(t);f.onGoverned((_child,result)=>{result.epoch++;});await f.assign();
    const a=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId);assert.equal(a.state,'UNAVAILABLE');
    assert.equal(f.c.store.one('SELECT id FROM conversation_results WHERE work=?',f.child.workId),undefined);
    assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',a.id).state,'PENDING');f.pass();
});

test('actual owner steering during the owned archive await invalidates old readiness without publishing or resolving',async t=>{
    const f=await structuredAssignmentWorld(t),open=fs.open;let release,entered;
    const held=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{entered=resolve;});
    fs.open=async(...args)=>{const handle=await open(...args);if(String(args[0]).startsWith(path.join(f.home,'artifacts','.governed-detail-'))){entered();await held;}return handle;};
    try{
        const pending=f.assign();await archiveEntered(ready,pending);
        const before=f.c.inspectConversation(f.child.conversationId);
        await f.c.queueConversationInput({conversationId:f.child.conversationId,expectedGeneration:before.generation,text:'New original owner condition requiring independent source fit',mode:'steer'});
        assert.ok(f.c.inspectConversation(f.child.conversationId).directionRevision>before.directionRevision);
        release();await pending;
        const a=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId);assert.equal(a.state,'UNAVAILABLE');
        assert.equal(f.c.store.one('SELECT id FROM conversation_results WHERE work=?',f.child.workId),undefined);
        assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',a.id).state,'PENDING');
        assert.ok(!(await fs.readdir(path.join(f.home,'artifacts'))).some(name=>name.startsWith('.governed-detail-')),'Owner steering joins and removes the original private temporary file');f.pass();
    }finally{release();fs.open=open;}
});

test('reply-language and notice presentation updates during archive do not invalidate governed evidence',async t=>{
    const f=await structuredAssignmentWorld(t),open=fs.open;let release,entered;
    const held=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{entered=resolve;});
    fs.open=async(...args)=>{const handle=await open(...args);if(String(args[0]).startsWith(path.join(f.home,'artifacts','.governed-detail-'))){entered();await held;}return handle;};
    try{
        const pending=f.assign();await archiveEntered(ready,pending);const view=f.c.inspectConversation(f.child.conversationId),language=f.c.getConversationLanguage(view.conversationId);
        f.c.setConversationLanguage({conversationId:view.conversationId,expectedGeneration:view.generation,expectedRevision:language.revision,replyLanguage:'ko'});
        // Controlled original presentation metadata, not producer/source identity.
        f.c.store.run("UPDATE conversation_state SET data=json_set(data,'$.noticeDeliveryCursor',7,'$.noticeDeliveryStatus',json(?)) WHERE conversation=?",JSON.stringify({state:'inspected'}),view.conversationId);
        release();await pending;const a=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId);assert.equal(a.state,'COMPLETE');assert.ok(JSON.parse(a.data).resultId);assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',a.id).state,'RESOLVED');f.pass();
    }finally{release();fs.open=open;}
});

test('detail snapshot freezes before await, refuses corruption/symlink and does not create a missing artifact root',async t=>{
    const home=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-detail-storage-')));t.after(()=>fs.rm(home,{recursive:true,force:true}));
    const root=path.join(home,'artifacts');await fs.mkdir(root,{mode:0o700});
    const value=rich({workId:'original',epoch:1,phase:'BLOCKED',reviewReady:false});const frozen=JSON.stringify(value),pending=prepareGovernedResult(home,value,()=>{});value.launches=[];
    const compact=await pending;assert.equal((await readGovernedDetail(home,compact.detailRef)).toString(),frozen);
    const file=path.join(root,'governed-detail-'+compact.detailRef.sha256+'.json');await fs.writeFile(file,'x'.repeat(compact.detailRef.bytes));await assert.rejects(readGovernedDetail(home,compact.detailRef),/content changed/);
    await fs.unlink(file);const other=path.join(home,'other');await fs.writeFile(other,frozen,{mode:0o600});await fs.symlink(other,file);await assert.rejects(readGovernedDetail(home,compact.detailRef));
    await fs.unlink(file);await promisify(execFile)('/usr/bin/mkfifo',[file],{timeout:2000});
    // A regression to blocking FIFO open must fail finitely and join its exact owned process.
    const worker=`import {readGovernedDetail} from ${JSON.stringify(new URL('../../dist/controller/governed-result.js',import.meta.url).href)}; await readGovernedDetail(${JSON.stringify(home)},${JSON.stringify(compact.detailRef)});`;
    await assert.rejects(promisify(execFile)(process.execPath,['--input-type=module','-e',worker],{timeout:2000}),error=>{assert.equal(error.killed,false);assert.match(error.stderr,/identity unavailable/);return true;});
    await fs.unlink(file);await fs.rmdir(root);await assert.rejects(prepareGovernedResult(home,value,()=>{}));await assert.rejects(fs.stat(root));
});

test('detail failures and timeout guard never return a usable compact observation',async t=>{
    const home=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-detail-guard-')));t.after(()=>fs.rm(home,{recursive:true,force:true}));await fs.mkdir(path.join(home,'artifacts'),{mode:0o700});

    await assert.rejects(readGovernedDetail(home,{kind:'governed-work-detail/v1',sha256:'a'.repeat(64),bytes:16*1024*1024+1}),/reference unavailable/,'Legacy v1 retains its original aggregate ceiling');
    let checks=0;await assert.rejects(prepareGovernedResult(home,rich({workId:'W',epoch:1,phase:'BLOCKED',reviewReady:false}),()=>{if(++checks===4)throw Error('Original source changed');}),/Original source changed/);
    const open = fs.open;
    const deadline = operationalDefaults.artifactTimeoutMs;
    let elapsed = 0, closed = false;
    const clock = t.mock.method(performance, 'now', () => elapsed);
    fs.open = async (...args) => {
        const handle = await open(...args);
        const close = handle.close.bind(handle);
        handle.close = async () => { await close(); closed = true; };
        elapsed = deadline + 1;
        return handle;
    };
    try{await assert.rejects(prepareGovernedResult(home,rich({workId:'W',epoch:1,phase:'BLOCKED',reviewReady:false}),()=>{}),/IO budget exceeded/);assert.equal(closed,true,'The actual allocated file handle is joined before reporting elapsed-budget failure');}
    finally{fs.open=open;clock.mock.restore();}
    assert.ok(!(await fs.readdir(path.join(home,'artifacts'))).some(name=>name.startsWith('.governed-detail-')),'Source/budget failures leave no private temporary files');
});


test('slow semantic result interpretation cannot exhaust the artifact IO budget through repeated checkpoint work',async t=>{
 const f=await structuredAssignmentWorld(t),original=f.c.ordinary.h.inspectResult;let elapsed=0,interpretations=0;
 f.onGoverned((child,result)=>{selectedReading(f.c,child);Object.assign(result,rich(result));});
 const clock=t.mock.method(performance,'now',()=>elapsed);
 f.c.ordinary.h.inspectResult=work=>{interpretations++;const result=original(work);elapsed+=1200;return result;};
 try{
  await f.assign();const assignment=f.c.store.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId),data=JSON.parse(assignment.data);
  assert.equal(assignment.state,'COMPLETE',data.error);assert.equal(interpretations,2,'One frozen semantic reading before IO and one complete fresh reading inside final publication transaction');
  assert.ok(data.resultId);assert.equal(f.c.store.one('SELECT state FROM conversation_dependencies WHERE assignment=?',assignment.id).state,'RESOLVED');
  const detail=JSON.parse((await readGovernedDetail(f.home,data.result.detailRef)).toString());assert.equal(detail.recordedResult.checks.entries[0].passed,true);assert.equal(detail.recordedResult.reviews.entries[0].state,'selected');f.pass();
 }finally{f.c.ordinary.h.inspectResult=original;clock.mock.restore();}
});
for(const fault of ['selected receipt','selected output','native checkpoint metadata','owner source','selection','candidate source'])test('final semantic publication check refuses '+fault+' drift after archive admission',async t=>{
 const f=await structuredAssignmentWorld(t),open=fs.open;let release,entered,selected,closed=false;
 const held=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{entered=resolve;});
 f.onGoverned((child,result)=>{selected=selectedReading(f.c,child);Object.assign(result,rich(result));});
 fs.open=async(...args)=>{const handle=await open(...args);if(String(args[0]).startsWith(path.join(f.home,'artifacts','.governed-detail-'))){const close=handle.close.bind(handle);handle.close=async()=>{await close();closed=true;};entered();await held;}return handle;};
 try{
  const pending=f.assign();await archiveEntered(ready,pending);const s=f.c.store,work=f.child.workId;
  if(fault==='selected receipt')s.run("UPDATE check_runs SET status='fail' WHERE id=?",selected.receipt);
  if(fault==='selected output')s.run('UPDATE role_outputs SET raw=? WHERE id=?','{}',selected.output);
  if(fault==='native checkpoint metadata')s.run("UPDATE runs SET data=json_set(data,'$.nativeCheckpoint.sessionId','different-original-session') WHERE id=?",selected.run);
  if(fault==='owner source')s.run('UPDATE sources SET raw=? WHERE id=(SELECT source FROM works WHERE id=?)','A different owner source',work);
  if(fault==='selection')s.run("UPDATE change_state SET data=json_set(data,'$.selection',json('{}')) WHERE work=?",work);
  if(fault==='candidate source')s.run('UPDATE change_versions SET hash=? WHERE id=?','0'.repeat(64),selected.candidate);
  release();await pending;const assignment=s.one('SELECT * FROM conversation_assignments WHERE id=?',f.child.assignmentId);
  assert.equal(assignment.state,'UNAVAILABLE');assert.equal(s.one('SELECT id FROM conversation_results WHERE work=?',work),undefined);assert.equal(s.one('SELECT state FROM conversation_dependencies WHERE assignment=?',assignment.id).state,'PENDING');
  assert.equal(closed,true);assert.ok(!(await fs.readdir(path.join(f.home,'artifacts'))).some(name=>name.startsWith('.governed-detail-')),'Drift joins and removes the exact temporary archive before refusing');f.pass();
 }finally{release();fs.open=open;}
});
