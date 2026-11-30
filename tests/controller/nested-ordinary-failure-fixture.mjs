// Actual Controller/Pi tools, native results and custody; controlled producer/scope only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createAssistantMessageEventStream,getCurrentTools} from '@earendil-works/pi-ai/compat';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {after} from 'node:test';
const moduleRoot=await temporaryDirectory('nested-ordinary-scope'),shim=path.join(moduleRoot,'scope.mjs');
const sharedRoot=path.join(moduleRoot,'world');let allPassed=true;
after(async()=>{scopeHook.deregister();delete globalThis.__nestedOrdinaryScope;if(allPassed)await fs.rm(moduleRoot,{recursive:true,force:true});});
await fs.writeFile(shim,'export async function createScope(o){return globalThis.__nestedOrdinaryScope(o)};export class RuntimeHelperUnavailableError extends Error {}');
const scopeHook=registerHooks({resolve(specifier,context,next){if(context.parentURL?.endsWith('/controller/ordinary.js')&&specifier.endsWith('/execution/container-scope.js'))return{url:pathToFileURL(shim).href,shortCircuit:true};return next(specifier,context);}});
globalThis.__nestedOrdinaryScope=async options=>{
 const unused=()=>assert.fail('No commands or project writes in this read-only fixture');
 return{containerId:'controlled-'+randomUUID(),workspaceRoot:options.workRoot,validatePath:p=>path.resolve(options.workRoot,p),
  readFile:p=>fs.readFile(path.resolve(options.workRoot,p),'utf8'),async access(){},exec:unused,writeFile:unused,mkdir:unused,async close(){return{state:'removed'};}};
};
const {openController}=await import('../../dist/controller/index.js');
const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
const waitFor=async check=>{const end=Date.now()+4000;while(!check()){if(Date.now()>end)throw Error('Controlled assignment did not reach expected boundary');await new Promise(resolve=>setTimeout(resolve,2));}};
export async function nestedOrdinaryWorld(t,{mode='nested',locale='en'}={}){
 const root=sharedRoot,home=path.join(root,'home'),project=path.join(root,'project'),oldTmp=process.env.TMPDIR;
 await fs.mkdir(project,{recursive:true});await fs.writeFile(path.join(project,'original.txt'),'Original owner project');
 const c=await openController({installationHome:home,runtimeProfile:{dockerBinary:process.execPath,dockerContext:'CONTROLLED_NO_ENGINE',image:'sha256:'+'b'.repeat(64)},interactionDelegation:{projectIds:['P'],maxAssignments:8}});
 process.env.TMPDIR=path.join(home,'artifacts');if(!c.store.one('SELECT id FROM projects WHERE id=?','P'))await c.registerProject({id:'P',sourceRoot:project});const parent=c.createConversation().conversationId;
 c.setConversationLanguage({conversationId:parent,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
 let release,releaseLeaf,releaseHealthy,releaseRunning,passed=false,calls=0,leafCalls=0,runningCalls=0;
 const gate=new Promise(resolve=>release=resolve),leafGate=new Promise(resolve=>releaseLeaf=resolve),healthyGate=new Promise(resolve=>releaseHealthy=resolve),runningGate=new Promise(resolve=>releaseRunning=resolve);
 t.after(async()=>{release();releaseLeaf();releaseHealthy();releaseRunning();try{await c.close();}catch(error){passed=false;allPassed=false;throw error;}finally{if(oldTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTmp;if(!passed){allPassed=false;t.diagnostic('Retained nested investigation '+root);}}});
 const model={provider:'nested-failure-'+randomUUID(),modelId:'fixture',definition:{apiKey:'fixture-only',baseUrl:'http://unused.invalid',api:'nested-failure-api-'+randomUUID(),models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],contextWindow:128000,maxTokens:2000,cost:usage.cost}],
  streamSimple(selected,context){const stream=createAssistantMessageEventStream(),ordinal=++calls;
   const emit=(content,stopReason='stop')=>{const message={role:'assistant',content,api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason,timestamp:Date.now(),...(stopReason==='error'?{errorMessage:'Controlled backend refused model entitlement'}:{})};stream.push(stopReason==='error'?{type:'error',reason:'error',error:message}:{type:'done',reason:stopReason,message});stream.end(message);};
   void(async()=>{try{
    const child=getCurrentTools(context.messages).some(tool=>tool.name==='conversation_report'),user=context.messages.filter(message=>message.role==='user').at(-1),text=typeof user.content==='string'?user.content:user.content.map(part=>part.text??'').join('');
    const assignments=context.messages.filter(message=>message.role==='toolResult'&&message.toolName==='conversation_assign').map(message=>JSON.parse(message.content[0].text));
    if(child)await gate;
    if(text.includes('FAILED_LEAF')){leafCalls++;await leafGate;emit([],'error');return;}
    if(text.includes('RUNNING_LEAF')){runningCalls++;await runningGate;emit([],'error');return;}
    let tool;
    if(mode==='mixed'&&child){
     if(!context.messages.some(message=>message.role==='toolResult'&&message.toolName==='conversation_report'))tool={name:'conversation_report',arguments:{text:'Authenticated English healthy finding'}};
     else{await healthyGate;emit([{type:'text',text:'원래 조사 결과를 보고했습니다.'}]);return;}
    }else if(text.startsWith('Explicitly resumed authorized dependency outcomes')){emit([{type:'text',text:'The exact original outcomes were read without retrying failed work.'}]);return;}
    else if(assignments.length<(mode==='mixed'?5:mode==='nested-mixed'&&child?2:1))tool={name:'conversation_assign',arguments:{projectId:'P',operation:'investigate',instructions:mode==='mixed'?(assignments.length?'HEALTHY_'+assignments.length:'FAILED_LEAF'):(child?(assignments.length?'RUNNING_LEAF':'FAILED_LEAF'):'MIDDLE_COORDINATOR')}};
    else tool={name:'conversation_wait',arguments:{resultHandles:assignments.map(item=>item.assignmentId)}};
    emit([{type:'toolCall',id:'native-'+ordinal,...tool}],'toolUse');
   }catch(error){emit([{type:'text',text:String(error)}],'error');}})();return stream;
  }}};
 await c.queueConversationInput({conversationId:parent,expectedGeneration:0,text:'Preserve this product request · 한국어',mode:'idle'});
 assert.equal((await c.runConversation({conversationId:parent,model})).status,'waiting');release();
 await waitFor(()=>leafCalls===1);
 const rootWorkId=c.inspectConversation(parent).workId;
 const assignments=()=>c.store.all("SELECT * FROM conversation_assignments WHERE json_extract(data,'$.delegationRoot')=? ORDER BY rowid",rootWorkId);
 const middle=mode!=='mixed'?assignments().find(row=>row.source_conversation===parent):undefined;
 if(middle)await waitFor(()=>c.inspectConversation(middle.target).state==='WAITING');
 releaseLeaf();await waitFor(()=>assignments().some(row=>row.state==='UNAVAILABLE'));releaseHealthy();
 if(mode==='nested-mixed')await waitFor(()=>runningCalls===1&&assignments().some(row=>row.source_conversation===middle.target&&c.inspectConversation(row.target).state==='RUNNING'&&c.getNativeHandle(row.target)));
 else await c.ordinary.drain();
 const leaf=assignments().find(row=>row.state==='UNAVAILABLE');assert.ok(leaf);
 return{root,home,project,c,parent,middle,leaf,model,rootWorkId,releaseRunning,get calls(){return calls;},pass:()=>passed=true};
}
