import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {managedWorld} from './managed-change-fixture.mjs';import {openController} from '../../dist/controller/index.js';
import {uiText} from '../../dist/ui/i18n.js';
import {ApplicationSettings} from '../../dist/app/settings.js';
const execute=promisify(execFile);
async function runTerminal(f, locale, source, steps) {
 const file=path.join(f.root,'repeat.json');
 await fs.writeFile(file,JSON.stringify({
  command:[process.execPath,'--import','./tests/ui/reopen-no-dispatch.mjs','dist/cli/entry.js','conversation','ui','--home',f.home,'--conversation',source],
  env:{...process.env,HOME:f.root,GITJIG_HOME:f.home,PATH:path.dirname(process.execPath),TERM:'xterm-256color',LC_ALL:locale==='en'?'en_US.UTF-8':'ko_KR.UTF-8',NODE_OPTIONS:'',NODE_PATH:''},
  steps,timeoutSeconds:9,expectedInputs:0,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',
 }));
 const r=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:11000,maxBuffer:2**20})).stdout);
 assert.equal(r.exitCode,0);
 assert.equal(r.stages,steps.length);
 assert.equal(r.terminalRestored,true);
}
for(const locale of ['en','ko'])test(locale+' actual source CLI cancels scoped new, opens saved-default project context and searches commands without consuming menu draft',{timeout:14000},async t=>{
 const f=await managedWorld(t),draft='/model managed-fixture/future';f.c.setDraft({conversationId:f.cid,expectedRevision:0,text:draft});await f.c.close();const steps=[
  {wait:uiText(locale,'model.footer',{model:'original',provider:'managed-fixture'}),send:'\x07n'},
  {wait: locale==='en'?'New independent conversation':'새 독립 대화',send: (locale==='en'?'Cancel':'취소')+'\r'},
  {wait:draft,assertDraft:draft,queries:[{sql:'SELECT COUNT(*) FROM conversations',rows:[[2]]}],send:'\x07n'},
  {wait: locale==='en'?'New independent conversation':'새 독립 대화',send:(locale==='en'?'Current project':'현재 프로젝트')+'\r'},
  {wait:uiText(locale,'model.footer',{model:'future',provider:'managed-fixture'}),assertDraft:'',queries:[{sql:'SELECT COUNT(*) FROM conversations',rows:[[3]]},{sql:'SELECT c.project FROM conversations c JOIN interaction_view v ON c.id=v.selected',rows:[['P']]}],send:'/session\x07/'},
  {wait:locale==='en'?'Gitjig commands · search':'gitjig 명령 검색',assertDraft:'/session',send:(locale==='en'?'/ready':'실행 환경을 확인')+'\r'},
  {wait:locale==='en'?'Setup and next actions':'설정과 다음 동작 · 설정 현황이며',assertDraft:'/session',send:'\x1b'},
  {wait:'/session',assertDraft:'/session',terminate:true,send:''},
 ];
 await runTerminal(f,locale,f.cid,steps);
 const c=await openController({installationHome:f.home});try{const rows=c.listConversations();assert.equal(rows.length,3);const created=rows.find(v=>![f.cid,f.other].includes(v.conversationId));assert.equal(created.parentId,null);assert.equal(created.workId,null);assert.equal(created.historyRef,null);assert.equal(c.inspectConversation(f.cid).draft.text,draft);assert.equal(c.getConversationModelChoice(f.cid).modelId,'original');assert.equal(c.getConversationModelChoice(created.conversationId).modelId,'future');assert.equal(c.store.one('SELECT COUNT(*) AS n FROM runs').n,0);}finally{await c.close();}f.pass();
});
for (const locale of ['en','ko']) test(locale+' opens an independent destination with its saved model and leaves the original draft in place',{timeout:14000},async t=>{
 const f=await managedWorld(t),sourceRoot=path.join(f.root,'another project');
 await fs.mkdir(path.join(sourceRoot,'.gitjig'),{recursive:true});
 await fs.writeFile(path.join(sourceRoot,'.gitjig/settings.json'),JSON.stringify({defaultProvider:'managed-fixture',defaultModel:'original'}));
 await f.c.registerProject({id:'Q',sourceRoot});
 ApplicationSettings.open(f.c).approveProject('Q');
 const draft='/change start Keep this in P';
 f.c.setDraft({conversationId:f.cid,expectedRevision:0,text:draft});
 await f.c.close();
 const typed=locale==='en',source=typed?f.other:f.cid;
 const footer=model=>uiText(locale,'model.footer',{model,provider:'managed-fixture'});
 await runTerminal(f,locale,source,[
  ...typed?[{wait:footer('future'),send:'/new project Q\x1b\r'}]:[
   {wait:footer('original'),assertDraft:draft,send:'\x07n'},
   {wait:uiText(locale,'newConversation.title'),send:'등록된 다른 프로젝트\r'},
   {wait:uiText(locale,'newConversation.chooseProject'),send:'Q\r'},
  ],
  {wait:'/resume '+source,assertDraft:'',queries:[
   {sql:'SELECT COUNT(*) FROM conversations',rows:[[3]]},
   {sql:'SELECT c.project FROM conversations c JOIN interaction_view v ON c.id=v.selected',rows:[['Q']]},
  ],terminate:true,send:''},
 ]);
 const c=await openController({installationHome:f.home});
 try {
  const created=c.listConversations().find(v=>![f.cid,f.other].includes(v.conversationId));
  assert.equal(created.parentId,null);
  assert.equal(created.workId,null);
  assert.equal(created.historyRef,null);
  assert.equal(c.getConversationModelChoice(created.conversationId).modelId,'original');
  assert.equal(c.inspectConversation(f.cid).draft.text,draft);
  assert.equal(c.inspectConversation(f.cid).projectId,'P');
  assert.equal(c.inspectConversation(f.other).projectId,null);
  for (const table of ['works','runs','conversation_inputs']) assert.equal(c.store.one('SELECT COUNT(*) AS n FROM '+table).n,0);
 } finally { await c.close(); }
 f.pass();
});
