// Actual owned SDK summary and Controller deadline; no engine, paid provider or remote calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai/compat';
import {openController} from '../../dist/controller/index.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
test('manual compaction preserves the explicit Controller response deadline and its attributable failed input',{timeout:10000},async t=>{
 const root=await temporaryDirectory('manual-response-policy'),home=path.join(root,'home'),oldTmp=process.env.TMPDIR;
 const c=await openController({installationHome:home,responseTimeoutMs:420000});let passed=false,summaries=0,aborted=false;
 t.after(async()=>{await c.close();if(oldTmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTmp;if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained manual deadline '+root);});
 process.env.TMPDIR=path.join(home,'artifacts');
 const usage={input:50000,output:30000,cacheRead:0,cacheWrite:0,totalTokens:80000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
 const model={provider:'manual-policy-fixture',modelId:'fixture',definition:{apiKey:'fixture-only',baseUrl:'http://unused.invalid',api:'manual-policy-api',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],cost:usage.cost,contextWindow:300000,maxTokens:50000}],
  streamSimple(m,context,options){
   const stream=createAssistantMessageEventStream(),summary=JSON.stringify(context).includes('context summarization assistant');
   const end=cancel=>{const message={role:'assistant',content:cancel?[]:[{type:'text',text:'Native history '+('word '.repeat(16000))}],api:m.api,provider:m.provider,model:m.id,usage,stopReason:cancel?'aborted':'stop',...(cancel?{errorMessage:'Controlled native summary abort'}:{}),timestamp:Date.now()};stream.push(cancel?{type:'error',reason:'aborted',error:message}:{type:'done',reason:'stop',message});stream.end(message);};
   if(summary){summaries++;options.signal.addEventListener('abort',()=>{aborted=true;end(true);},{once:true});}else queueMicrotask(()=>end(false));return stream;
  }}};
 const {conversationId}=c.createConversation();
 for(let i=0;i<3;i++){await c.queueConversationInput({conversationId,expectedGeneration:c.inspectConversation(conversationId).generation,text:'Original owner history '+i,mode:'idle'});assert.equal((await c.runConversation({conversationId,model})).status,'delivered');}
 t.mock.timers.enable({apis:['setTimeout']});
 const pending=c.compactConversation({conversationId,expectedGeneration:c.inspectConversation(conversationId).generation,model});
 for(let i=0;i<1000&&!summaries;i++)await new Promise(resolve=>setImmediate(resolve));assert.equal(summaries,1);
 t.mock.timers.tick(180001);await new Promise(resolve=>setImmediate(resolve));assert.equal(aborted,false);
 t.mock.timers.tick(239999);const result=await pending;assert.equal(result.status,'unavailable');assert.equal(aborted,true);
 const run=c.store.one('SELECT data FROM runs WHERE id=?',result.runId),data=JSON.parse(run.data);
 assert.equal(data.ordinaryResponsePolicy.timeoutMs,420000);assert.equal(data.ordinaryResponseTimeout.limitMs,420000);
 assert.equal(c.store.all('SELECT data FROM observations WHERE run=?',result.runId).map(row=>JSON.parse(row.data)).filter(row=>row.kind==='ordinary-response-timeout').length,1);
 assert.equal(c.store.one('SELECT state FROM conversation_inputs WHERE id=?',data.initialInputId).state,'CONSUMED');
 assert.equal(summaries,1);assert.equal(data.outcome,'unavailable');passed=true;
});
