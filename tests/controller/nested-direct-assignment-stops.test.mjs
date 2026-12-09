// Actual original Pi assignment/report hops and public UI consumers. The runtime
// scope and pre-publication governed failure are controlled; no engine/provider.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
const root=await temporaryDirectory('nested-direct-stop-scope'),shim=path.join(root,'scope.mjs');let allPassed=true;
await fs.writeFile(shim,'export const createScope=o=>globalThis.__nestedDirectStopScope(o);export class RuntimeHelperUnavailableError extends Error {}');
const hook=registerHooks({resolve(specifier,context,next){
    if(context.parentURL?.endsWith('/controller/ordinary.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(shim).href,shortCircuit:true};
    return next(specifier,context);
}});
globalThis.__nestedDirectStopScope=async options=>{
    const deny=()=>assert.fail('Read-only original coordination cannot execute or write project files');
    return{containerId:'controlled-nested-stop',workspaceRoot:options.workRoot,validatePath:p=>path.resolve(options.workRoot,p),
        readFile:p=>fs.readFile(path.resolve(options.workRoot,p),'utf8'),access:async()=>{},exec:deny,writeFile:deny,mkdir:deny,close:async()=>({state:'removed'})};
};
after(async()=>{hook.deregister();delete globalThis.__nestedDirectStopScope;if(allPassed)await fs.rm(root,{recursive:true,force:true});});
const {failedWaitWorld}=await import('./original-failed-wait-fixture.mjs');
const {recordedDelegatedResultText,hasRecordedDelegatedStop}=await import('../../dist/ui/recorded-delegated-result.js');
const {changeCommands}=await import('../../dist/ui/change-commands.js');
const {uiText}=await import('../../dist/ui/i18n.js');
const {openController}=await import('../../dist/controller/index.js');

for(const changed of [false,true])test('nested no-WAIT pre-publication failure '+(changed?'rejects a stale coordinator route':'reaches its original coordinator without root retry'),async t=>{
    let passed=false;t.after(()=>{if(!passed)allPassed=false;});
    const f=await failedWaitWorld(t,{waitForResult:false,nested:true,originalGovernedDispatch:true,
        runtimeProfile:{dockerBinary:process.execPath,dockerContext:'CONTROLLED_NO_ENGINE',image:'sha256:'+'b'.repeat(64)},
        prepareResult(){throw Error('Controlled nested failure before publication');}});
    await f.settle();const c=f.c,s=c.store,leaf=f.children[0],view=c.inspectRecordedDelegatedResults(f.parent);
    const middle=s.one('SELECT source_conversation FROM conversation_assignments WHERE id=?',leaf.assignmentId).source_conversation;
    assert.equal(c.inspectConversationWait(f.parent),undefined);assert.equal(c.inspectConversationWait(middle),undefined);
    assert.equal(view.descendantAssignmentStops.length,1);assert.equal(view.descendantAssignmentStops[0].coordinatorConversationId,middle);
    assert.equal(view.descendantAssignmentStops[0].workId,leaf.workId);assert.equal(view.descendantAssignmentStops[0].resultId,undefined);
    assert.equal(c.inspectDelegatedWaitWork(f.parent,leaf.assignmentId),undefined,'The root gains no direct original-work route');
    assert.equal(c.inspectDelegatedWaitWork(middle,leaf.assignmentId).workId,leaf.workId);
    assert.equal(hasRecordedDelegatedStop(view),true);assert.ok(recordedDelegatedResultText(view,'en',120).includes(uiText('en','delegated.executionStopped')));
    const before=s.all('SELECT * FROM runs ORDER BY rowid'),budgets=s.all('SELECT * FROM budgets ORDER BY rowid');
    let visited;
    const command=changeCommands({controller:c,locale:()=> 'en',isCurrent:()=>true,notice:()=>{},
        chooseItems:async(_title,choices)=>choices.find(choice=>choice.value==='unpublished:'+leaf.assignmentId).value,
        show:async(_title,text,action)=>{assert.ok(text.includes(middle));if(changed){
            await c.queueConversationInput({conversationId:f.parent,expectedGeneration:c.inspectConversation(f.parent).generation,
                text:'Newer owner input must not inherit an old navigation choice.',mode:'idle'});
        }await action.run();},
        controls:{activateDelegatedReview:async(destination,source)=>{visited=[destination,source];}},
    }).find(command=>command.name==='result');
    if(changed){await assert.rejects(command.run('--delegated',f.parent),/changed/i);assert.equal(visited,undefined);}
    else{assert.equal(await command.run('--delegated',f.parent),'completed');assert.deepEqual(visited,[middle,f.parent]);}
    assert.deepEqual(s.all('SELECT * FROM runs ORDER BY rowid'),before);assert.deepEqual(s.all('SELECT * FROM budgets ORDER BY rowid'),budgets);
    passed=true;f.pass();
});

test('original no-result history remains reachable after the owner changes project and reopens',async t=>{
    let passed=false;t.after(()=>{if(!passed)allPassed=false;});
    const f=await failedWaitWorld(t,{waitForResult:false,resultDependency:false,originalGovernedDispatch:true,
        runtimeProfile:{dockerBinary:process.execPath,dockerContext:'CONTROLLED_NO_ENGINE',image:'sha256:'+'b'.repeat(64)},
        async beforeAssignment({c,parent,root}){
            const other=path.join(root,'other-project');await fs.mkdir(other,{recursive:true});await fs.writeFile(path.join(other,'other.txt'),'Other project');
            if(!c.listProjects().some(project=>project.id==='Q'))await c.registerProject({id:'Q',sourceRoot:other});
            for(const projectId of ['P','Q','P'])c.setConversationProject({conversationId:parent,expectedGeneration:c.inspectConversation(parent).generation,projectId});
        },prepareResult(){throw Error('Original no-result task remains attributable across owner navigation');}});
    await f.settle();const c=f.c,child=f.children[0],original=c.inspectRecordedDelegatedResults(f.parent);
    assert.equal(original.directAssignmentStops[0].workId,child.workId);
    await c.reclaimConversationResource({conversationId:f.parent,expectedGeneration:c.inspectConversation(f.parent).generation});
    c.setConversationProject({conversationId:f.parent,expectedGeneration:c.inspectConversation(f.parent).generation,projectId:'Q'});
    assert.deepEqual(c.inspectRecordedDelegatedResults(f.parent),original);
    assert.equal(c.inspectDelegatedWaitWork(f.parent,child.assignmentId).workId,child.workId);
    const home=c.applicationHome();await c.close();const reopened=await openController({installationHome:home});
    try{assert.deepEqual(reopened.inspectRecordedDelegatedResults(f.parent),original);
        assert.equal(reopened.inspectDelegatedWaitWork(f.parent,child.assignmentId).workId,child.workId);
    }finally{await reopened.close();}
    passed=true;f.pass();
});
