// Real capture manifests, role refusal, parent WAIT and original public recovery.
// The local Pi producer and read-only runtime scope are controlled; no engine or
// remote provider is used, and no implementation-success claim is made here.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
const root=await temporaryDirectory('large-manifest-wait'),shim=path.join(root,'scope.mjs');let passed=false;
await fs.writeFile(shim,'export const createScope=o=>globalThis.__largeManifestWaitScope(o);export class RuntimeHelperUnavailableError extends Error {}');
const hook=registerHooks({resolve(specifier,context,next){
    if(['/controller/ordinary.js','/controller/change-core.js'].some(owner=>context.parentURL?.endsWith(owner))&&specifier.endsWith('/execution/container-scope.js'))
        return{url:pathToFileURL(shim).href,shortCircuit:true};
    return next(specifier,context);
}});
globalThis.__largeManifestWaitScope=async options=>{
    const deny=()=>assert.fail('This source-refusal fixture must not execute or write project files');
    return{containerId:'controlled-large-manifest',workspaceRoot:options.workRoot,validatePath:p=>path.resolve(options.workRoot,p),
        readFile:p=>fs.readFile(path.resolve(options.workRoot,p),'utf8'),access:async()=>{},exec:deny,writeFile:deny,mkdir:deny,close:async()=>({state:'removed'})};
};
after(async()=>{hook.deregister();delete globalThis.__largeManifestWaitScope;if(passed)await fs.rm(root,{recursive:true,force:true});});
const {failedWaitWorld}=await import('./original-failed-wait-fixture.mjs');
const {originalFailedWaitOutcome}=await import('../../dist/controller/original-wait-outcome.js');
const {acceptedWaitDirection,captureWaitDirection}=await import('../../dist/controller/wait-direction.js');
const {runCensus,runSettlementRows,originalWaitRun,originalSteeringRun,originalCallerRun}=await import('../../dist/controller/run-census.js');
const digest=raw=>createHash('sha256').update(raw).digest('hex');
const text=message=>message.content.filter(part=>part.type==='text').map(part=>part.text).join('');
const reply=(context,name)=>context.messages.slice(context.messages.findLastIndex(message=>message.role==='user')+1)
    .findLast(message=>message.role==='toolResult'&&message.toolName===name);

test('large real capture metadata preserves consumed WAIT, strict cleanup and one explicit original-task recovery',{timeout:240000},async t=>{
    let plannerCalls=0,feedbackCalls=0,diagnoses=0,resumed,negativeChecks=0;const feedbackReceipts=[];
    const f=await failedWaitWorld(t,{fixtureRoot:root,retainRoot:true,originalGovernedDispatch:true,actualGovernedDispatch:true,
        contextWindow:2_000_000,steerBeforeWait:'Keep the exact original task and its failed evidence.',
        runtimeProfile:{dockerBinary:process.execPath,dockerContext:'CONTROLLED_NO_ENGINE',image:'sha256:'+'b'.repeat(64)},
        async beforeAssignment({c,parent,root}){
            const source=path.join(root,'source');
            await fs.writeFile(path.join(source,'AGENTS.md'),Array.from({length:16},(_,n)=>'Source line '+(n+1)).join('\n')+'\n');
            await fs.writeFile(path.join(source,'consumer.cjs'),'module.exports=2;\n');
            await fs.writeFile(path.join(source,'check.cjs'),'console.log(3);\n');
            // Genuine captured empty files with long, valid names. This grows the
            // original capture inventory, not a synthetic diagnostic/error string.
            const directory=path.join(source,'inventory');await fs.mkdir(directory);
            for(let start=0;start<6000;start+=64)await Promise.all(Array.from({length:Math.min(64,6000-start)},(_,n)=>
                fs.writeFile(path.join(directory,String(start+n).padStart(5,'0')+'-'+ 'x'.repeat(170)+'.txt'),'')));
            c.setConversationProject({conversationId:parent,expectedGeneration:c.inspectConversation(parent).generation,projectId:'P'});
        },
        onRole({role,result,context}){
            if(role==='planner'){
                plannerCalls++;
                if(JSON.stringify(context.messages).includes('The original role result failed source-exposure admission.')){
                    feedbackCalls++;const rendered=JSON.stringify(context.messages),start=rendered.indexOf('The original role result failed source-exposure admission.');feedbackReceipts.push(rendered.slice(start,start+4096));
                }
                result.assessedScope=[...result.assessedScope,{sourceId:'base:AGENTS.md',startLine:1,endLine:17}];
            }
        },
        onContinuation(context,_turn,body){
            const outcome=JSON.parse(body.slice(body.indexOf(': ')+2))[0],read=reply(context,'conversation_result');
            if(!read)return{tool:{name:'conversation_result',arguments:{resultId:outcome.resultId}}};
            assert.equal(read.isError,false);const result=JSON.parse(text(read));
            assert.equal(result.result.reviewReady,false);assert.equal(result.result.candidateVersion,null);
            assert.equal(result.result.phase,'BLOCKED');diagnoses++;
            return{text:'The original planner stopped on invalid source coverage before implementation. Its original result was inspected without retry.'};
        },
        onOwnerPrompt(context,prompt,children){
            if(prompt!=='Resume the exact retained original governed task once.')return;
            if(resumed)return{tool:{name:'conversation_wait',arguments:resumed.wait}};
            const status=reply(context,'conversation_status');
            if(!status)return{tool:{name:'conversation_status',arguments:{conversationId:children[0].conversationId}}};
            assert.equal(status.isError,false);const original=JSON.parse(text(status)).assignments.find(row=>row.assignmentId===children[0].assignmentId);
            assert.ok(original.resume,'The original blocked assignment exposes supported, checkpointed recovery');
            const receipt=reply(context,'conversation_resume_assignment');
            if(!receipt)return{tool:{name:'conversation_resume_assignment',arguments:original.resume}};
            assert.equal(receipt.isError,false);resumed=JSON.parse(text(receipt));
            assert.equal(resumed.accepted,true);assert.equal(resumed.assignmentId,children[0].assignmentId);assert.equal(resumed.workId,children[0].workId);
            return{tool:{name:'conversation_wait',arguments:resumed.wait}};
        }});
    const c=f.c,s=c.store,child=f.children[0],state=JSON.parse(s.one('SELECT data FROM conversation_state WHERE conversation=?',f.parent).data),actor=state.sourceIdentity;
    const parentRow=s.one('SELECT * FROM runs WHERE id=?',actor.runId),parentMetadata=JSON.parse(parentRow.data);
    assert.ok(Buffer.byteLength(parentRow.data)>1048576,'The original parent run actually retains a >1MiB capture manifest');
    assert.ok(parentMetadata.manifest.entries>6000);
    let censusMetadata;
    const census=runCensus(s,parentRow.work,(row,data)=>{
        if(row.id===parentRow.id)censusMetadata=data;
        return true;
    });
    assert.equal(census.valid,true);
    assert.equal(censusMetadata.attainedNative,parentMetadata.attainedNative);
    assert.equal(censusMetadata.nativeSessionId,parentMetadata.nativeSessionId);
    assert.deepEqual(censusMetadata.nativeCheckpoint,parentMetadata.nativeCheckpoint??null);
    assert.equal(acceptedWaitDirection(s,actor,state),f.steeringReceipt.directionRevision);
    assert.equal(c.inspectConversationWait(f.parent)?.runId,actor.runId,'The actual large waiting run remains inspectable before publication');
    const receipt=captureWaitDirection(s,actor,f.steeringReceipt.directionRevision);
    assert.deepEqual(receipt,state.acceptedWaitDirection,'The preexisting receipt/hash recipe is unchanged');
    // Selected metadata, including COMPLETE routes and unknown properties, must
    // stay bounded and unique while the unrelated original manifest stays intact.
    const selected=JSON.parse(originalSteeringRun(s,actor.runId).data);
    assert.deepEqual(selected.routedInputs,parentMetadata.routedInputs);
    const caller=JSON.parse(originalCallerRun(s,actor.runId).data);
    assert.equal(caller.attainedNative,true);assert.deepEqual(caller.ordinaryRoleBinding,parentMetadata.ordinaryRoleBinding);
    for(const field of ['kind','conversation','initialInputId','attainedNative','ordinaryRoleBinding']){
        s.run('UPDATE runs SET data=? WHERE id=?',parentRow.data.slice(0,-1)+','+JSON.stringify(field)+':'+JSON.stringify(parentMetadata[field])+'}',actor.runId);
        assert.equal(originalCallerRun(s,actor.runId).data,null);negativeChecks++;
    }
    s.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...parentMetadata,attainedNative:1}),actor.runId);
    assert.equal(originalCallerRun(s,actor.runId).data,null);negativeChecks++;
    s.run('UPDATE runs SET data=? WHERE id=?',parentRow.data,actor.runId);
    for(const field of ['kind','conversation','initialInputId','nativeSessionId','routedInputs']){
        s.run('UPDATE runs SET data=? WHERE id=?',parentRow.data.slice(0,-1)+','+JSON.stringify(field)+':'+JSON.stringify(parentMetadata[field])+'}',actor.runId);
        assert.equal(originalSteeringRun(s,actor.runId).data,null);assert.equal(acceptedWaitDirection(s,actor,state),undefined);negativeChecks++;
    }
    const oversized={...parentMetadata,routedInputs:[...parentMetadata.routedInputs,{unused:'x'.repeat(1048576)}]};
    s.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify(oversized),actor.runId);
    assert.equal(originalSteeringRun(s,actor.runId).data,null);negativeChecks++;
    s.run('UPDATE runs SET data=? WHERE id=?',parentRow.data,actor.runId);
    let inspected=false,inspectionError;
    const observe=c.goals.observeDependencies.bind(c.goals);
    c.goals.observeDependencies=()=>{
        try {
        const assignment=s.one('SELECT state,data FROM conversation_assignments WHERE id=?',child.assignmentId);
        if(!inspected&&assignment.state==='UNAVAILABLE'&&JSON.parse(assignment.data).resultId){
            const originalOutcome=originalFailedWaitOutcome(s,f.parent,child.assignmentId);
            assert.equal(originalOutcome.state,'deliverable');inspected=true;
            const rows=s.all('SELECT * FROM runs WHERE work=? ORDER BY rowid',child.workId);
            const large=rows.filter(row=>Buffer.byteLength(row.data)>1048576);
            assert.ok(large.length>=2,'Actual capture and actual refused planner both retain large capture inventories');
            assert.equal(s.one("SELECT status FROM role_launches WHERE work=? AND role='planner'",child.workId).status,'UNUSABLE');
            const diagnostic=JSON.parse(s.one('SELECT data FROM change_state WHERE work=?',child.workId).data);
            assert.match(JSON.stringify(diagnostic),/UNEXPOSED_SCOPE/);
            for(const row of [parentRow,...large]){
                const raw=s.one('SELECT data FROM runs WHERE id=?',row.id).data;
                const decoded=JSON.parse(raw);assert.ok(decoded.cleanup);
                const invalid=[JSON.stringify({...decoded,cleanup:null}),JSON.stringify({...decoded,cleanup:'unknown'}),
                    JSON.stringify(Object.fromEntries(Object.entries(decoded).filter(([key])=>key!=='cleanup'))),
                    raw.slice(0,-1)+',"cleanup":"removed"}', '{'];
                for(const bad of invalid){s.run('UPDATE runs SET data=? WHERE id=?',bad,row.id);
                    assert.equal(originalFailedWaitOutcome(s,f.parent,child.assignmentId).state,'held');negativeChecks++;}
                s.run('UPDATE runs SET data=? WHERE id=?',raw,row.id);
                assert.equal(originalFailedWaitOutcome(s,f.parent,child.assignmentId).state,'deliverable');
            }
            for(const field of ['kind','conversation','initialInputId','outcome']){
                const raw=s.one('SELECT data FROM runs WHERE id=?',actor.runId).data,parsed=JSON.parse(raw);
                s.run('UPDATE runs SET data=? WHERE id=?',raw.slice(0,-1)+','+JSON.stringify(field)+':'+JSON.stringify(parsed[field])+'}',actor.runId);
                assert.equal(originalWaitRun(s,actor.runId).data,null);assert.equal(originalFailedWaitOutcome(s,f.parent,child.assignmentId).state,'held');negativeChecks++;
                s.run('UPDATE runs SET data=? WHERE id=?',raw,actor.runId);
            }
            assert.ok(runSettlementRows(s,child.workId).every(row=>row.data&&Buffer.byteLength(row.data)<256));
        }
        } catch(error) { inspectionError ??= error; }
        return observe();
    };
    await f.settle();
    if(inspectionError)throw inspectionError;
    assert.equal(inspected,true);assert.equal(plannerCalls,2,'One initial request plus one bounded source-exposure correction');
    assert.equal(feedbackCalls,1);assert.match(feedbackReceipts[0],/base:AGENTS\.md/);assert.match(feedbackReceipts[0],/assessmentLineCount.{0,24}16/);assert.equal(diagnoses,1);assert.equal(f.continuations.length,1);
    assert.equal(s.one("SELECT COUNT(*) AS n FROM role_launches WHERE work=? AND role='planner'",child.workId).n,1);
    const firstAssignment=s.one('SELECT * FROM conversation_assignments WHERE id=?',child.assignmentId),firstData=JSON.parse(firstAssignment.data),
        firstResult=s.one('SELECT * FROM conversation_results WHERE id=?',firstData.resultId),
        firstRuns=s.all('SELECT id,data FROM runs WHERE work=? ORDER BY rowid',child.workId),firstUsage=c.inspectWork(child.workId).allowance.consumed;
    assert.equal(digest(s.one('SELECT data FROM runs WHERE id=?',actor.runId).data),digest(parentRow.data));
    assert.ok(negativeChecks>=31);
    const recorded=c.inspectRecordedDelegatedResults(f.parent);
    assert.ok(recorded.entries.some(entry=>entry.assignmentId===child.assignmentId&&entry.assignmentState==='UNAVAILABLE'),
        'The actual published stop remains visible despite its large original assigning run');
    // Display-only unpublished-state census uses the same actual large captures.
    // This record shape is controlled, then restored before public recovery.
    s.run('UPDATE conversation_assignments SET data=? WHERE id=?',JSON.stringify({...firstData,launchResultUnavailable:true}),child.assignmentId);
    const unpublished=c.inspectRecordedDelegatedResults(f.parent).directAssignmentStops.find(stop=>stop.assignmentId===child.assignmentId);
    assert.equal(unpublished.workId,child.workId);assert.equal(!!unpublished.cleanupUnconfirmed,false);assert.equal(unpublished.candidate,'absent');
    const largeChild=firstRuns.find(row=>Buffer.byteLength(row.data)>1048576),largeMetadata=JSON.parse(largeChild.data);
    s.run('UPDATE runs SET data=? WHERE id=?',JSON.stringify({...largeMetadata,cleanup:'unknown'}),largeChild.id);
    assert.equal(c.inspectRecordedDelegatedResults(f.parent).directAssignmentStops.find(stop=>stop.assignmentId===child.assignmentId).cleanupUnconfirmed,true);
    s.run('UPDATE runs SET data=? WHERE id=?',largeChild.data,largeChild.id);
    s.run('UPDATE conversation_assignments SET data=? WHERE id=?',firstAssignment.data,child.assignmentId);
    await c.queueConversationInput({conversationId:f.parent,expectedGeneration:c.inspectConversation(f.parent).generation,text:'Resume the exact retained original governed task once.',mode:'idle'});
    const owner=await c.runConversation({conversationId:f.parent,model:f.model});assert.equal(owner.status,'waiting',owner.failure);
    await c.ordinary.drain();
    assert.equal(plannerCalls,4,'Two bounded requests in each of two original-role launches');assert.equal(feedbackCalls,2);assert.equal(diagnoses,2);
    assert.equal(s.one("SELECT COUNT(*) AS n FROM role_launches WHERE work=? AND role='planner'",child.workId).n,2);
    assert.equal(f.children.length,2);assert.ok(f.children.every(row=>row.assignmentId===child.assignmentId&&row.workId===child.workId));
    assert.equal(s.one('SELECT COUNT(*) AS n FROM conversation_assignments WHERE source_conversation=?',f.parent).n,1);
    assert.deepEqual(s.one('SELECT * FROM conversation_results WHERE id=?',firstResult.id),firstResult);
    for(const row of firstRuns)assert.equal(s.one('SELECT data FROM runs WHERE id=?',row.id).data,row.data,'Recovery preserves original captured evidence byte-for-byte');
    assert.ok(c.inspectWork(child.workId).allowance.consumed>firstUsage,'Original work consumes its retained allowance');
    const after=JSON.parse(s.one('SELECT data FROM conversation_assignments WHERE id=?',child.assignmentId).data);
    assert.equal(after.reentries.length,1);assert.equal(after.reentries[0].resumeResultId,firstResult.id);
    assert.equal(after.instructionsSource,firstData.instructionsSource);assert.notEqual(after.resultId,firstResult.id);
    t.diagnostic(JSON.stringify({originalWorkId:child.workId,parentManifestBytes:Buffer.byteLength(parentRow.data),firstChildManifestBytes:firstRuns.map(row=>Buffer.byteLength(row.data)),negativeChecks,plannerCalls,feedbackCalls,diagnoses}));
    passed=true;f.pass();
});
