// Actual pinned SDK serialization/parser/tool validation; scripted fetch replies do not qualify model adherence.
// Controlled native provider codec/HTTP boundary; no live endpoint or model adherence claim.
import assert from 'node:assert/strict';
import test from 'node:test';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {gunzipSync,zstdDecompressSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const {createPiSession,initializePiHost}=await import(new URL('../../dist/pi/index.js',import.meta.url));
const {assignedConversationLanguage}=await import(new URL('../../dist/pi/language-policy.js',import.meta.url));
const {wireResponse}=await import(new URL('./provider-wire-fixture.mjs',import.meta.url));
test('native Codex Responses wire advertises assigned report policy and rejects missing arguments before its native receipt',{timeout:10000},async t=>{
const root=await temporaryDirectory('assigned-report-wire');
await fs.chmod(root,0o700);
for(const name of ['work','state','artifacts'])await fs.mkdir(path.join(root,name),{mode:0o700});
const work=path.join(root,'work'),authPath=path.join(root,'auth.json'),oldTemp=process.env.TMPDIR,oldFetch=globalThis.fetch;
process.env.TMPDIR=path.join(root,'artifacts');
const access='DUMMY.'+Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:'DUMMY_ACCOUNT'}})).toString('base64url')+'.DUMMY';
await fs.writeFile(authPath,JSON.stringify({'openai-codex':{type:'oauth',access,refresh:'DUMMY',expires:Date.now()+86400000}}),{mode:0o600});
let requests=0,pi,passed=false;const boundaries=[],reports=[],prepared=[];
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
globalThis.fetch=async(url,init)=>{
 assert.equal(String(url),'https://chatgpt.com/backend-api/codex/responses');assert.ok(++requests<=3);
 const encoding=new Headers(init.headers).get('content-encoding');const raw=typeof init.body==='string'?Buffer.from(init.body):Buffer.from(init.body);const body=JSON.parse((encoding==='gzip'?gunzipSync(raw):encoding==='zstd'?zstdDecompressSync(raw):raw).toString());assert.equal(body.model,'gpt-6.1-sol');
 const wireTools=[...(body.tools??[]),...(body.input??[]).flatMap(item=>item.type==='additional_tools'?item.tools:[])];const report=wireTools.find(tool=>tool.name==='conversation_report');assert.ok(report);assert.equal(report.parameters.properties.text.type,'string');assert.ok(report.parameters.required.includes('text'));
 assert.ok(JSON.stringify(body).includes('Use conversation_report to submit the English coordinator report after the latest input and before your final reply.'));
 boundaries.push({encoding,request:requests,url:String(url),api:'openai-codex-responses',model:body.model,toolCarrier:body.tools?'request-tools':'additional_tools-input',toolNames:wireTools.map(tool=>tool.name),reportSchemaSha256:sha(report.parameters),policySha256:sha(assignedConversationLanguage)});
 const response=await wireResponse('openai-codex-responses',body.model,requests===1?{tool:{name:'conversation_report',arguments:{}}}:requests===2?{tool:{name:'conversation_report',arguments:{text:'Controlled authenticated English finding'}}}:{text:'조사 결과와 한계를 확인했습니다.'});
 return new Response((await response.text()).replaceAll('call_owned','call_report_'+requests).replaceAll('fc_owned','fc_report_'+requests),{headers:response.headers});
};
try{
 const host=await initializePiHost({stateRoot:path.join(root,'state'),artifactRoot:path.join(root,'artifacts')}),unused=async()=>{throw Error('Unexpected project operation');};
 pi=await createPiSession({host,operations:{workspaceRoot:work,validatePath:p=>path.resolve(work,p),exec:unused,readFile:unused,writeFile:unused,access:unused,mkdir:unused},
 model:{provider:'openai-codex',modelId:'gpt-6.1-sol',native:{kind:'pi-stored',credentialType:'oauth',authPath,projectRoots:[work]}},systemPrompt:'Controlled assigned investigation',maxReadBytes:1024,
 beforeModelRequest:async manager=>assert.ok(manager.getLeafId()),requestLanguagePolicy:()=>assignedConversationLanguage,onRequestPrepared:e=>prepared.push(e),
 coordination:{status:()=>({}),address:()=>({}),assign:()=>({}),acknowledgeInput:()=>({}),report:(input,id)=>{reports.push({id,textSha256:sha(input.text)});return{recorded:true};}}});
 await pi.session.prompt('할당된 읽기 전용 조사를 수행하고 원래 대화에 보고하세요.');
 assert.equal(requests,3);assert.equal(reports.length,1);
 const receipts=pi.session.messages.filter(message=>message.role==='toolResult');assert.equal(receipts.length,2);assert.equal(receipts[0].isError,true);assert.notEqual(receipts[1].isError,true);assert.equal(receipts[1].toolCallId,reports[0].id);
 assert.equal(prepared.length,3);assert.ok(prepared.every(value=>value.tools.some(tool=>tool.name==='conversation_report')));
 assert.equal(pi.session.messages.at(-1).content.filter(item=>item.type==='text').map(item=>item.text).join(''),'조사 결과와 한계를 확인했습니다.');
 t.diagnostic(JSON.stringify({requests,carrier:boundaries[0].toolCarrier,encoding:boundaries[0].encoding,advertisedReport:true,requirementDelivered:true,invalidCallRejected:true,nativeReports:reports.length,externalCalls:0}));passed=true;
}finally{await pi?.closeOwned();globalThis.fetch=oldFetch;if(oldTemp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=oldTemp;if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained assigned wire '+root);}
});
