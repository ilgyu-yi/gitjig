// Real source CLI/terminal and complete copy IO. Readiness alone is a controlled premise.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {folderCopyWorld} from '../controller/reviewed-folder-copy-fixture.mjs';
import {openController} from '../../dist/controller/index.js';
import {uiText} from '../../dist/ui/i18n.js';
const scenarios = [
    ['en', 40, 'return'], ['en', 80, 'open'],
    ['ko', 40, 'open'], ['ko', 80, 'return'],
];
for (const [locale, columns, action] of scenarios) test(`source terminal copies reviewed files · ${locale} · ${columns} · ${action}`, { timeout: 18000 }, async t => {
 const f=await folderCopyWorld(t),config=path.join(f.root,'terminal.json'),premise=path.join(f.root,'readiness-premise.json');
 const followUp=action==='open',advance='\x1b[6~'.repeat(8)+'\r';
 if(!followUp)f.destination=path.join(f.root,'delivery-'+'independent-work-'.repeat(11));
 const text=id=>uiText(locale,id,{path:f.destination,work:f.workId,project:'P'}),prefix=id=>text(id).slice(0,14),command='/save folder '+f.workId;
 f.c.setConversationLanguage({conversationId:f.conversation,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
 f.c.setDraft({conversationId:f.conversation,expectedRevision:1,text:command});
 await fs.writeFile(premise,JSON.stringify(f.input),{mode:0o600});
 await f.c.close();
 const observation=config+'.frame';
 const steps=[
  {wait:prefix('model.unselected'),send:'\r'},
  {wait:prefix('copy.title'),send:'\x1b[B\r'},
  {wait:prefix('copy.destination'),send:f.destination+'\r'},
  {wait:prefix('copy.review'),send:'\x1b[6~'.repeat(8)+'\r'},
  {wait:prefix('copy.confirm'),send:'\x1b[B\r'},
  {wait:prefix('copy.completeTitle'),queries:[{sql:"SELECT json_extract(data,'$.reviewedFolderCopies[0].state') FROM works WHERE id=?",params:[f.workId],rows:[['COPIED']]}],
   send:followUp?advance:'\x1b'},
  ...followUp?[
   {wait:prefix('project.id'),send:'\r'},
   {wait:prefix('copy.project'),send:advance},
   {wait:prefix('copy.projectKeep'),send:'\x1b[B\r',expectedSelected:f.conversation,assertDraft:command},
   {wait:uiText(locale,'newConversation.opened',{project:'delivered'}).split(' · ')[0],send:'\x07q',assertDraft:'',queries:[
    {sql:'SELECT project FROM conversations JOIN interaction_view ON selected=conversations.id',rows:[['delivered']]},
   ]},
  ]:[
   {wait:prefix('copy.receipt'),expectedSelected:f.conversation,assertDraft:'',
    frame:{selected:f.conversation,editorFocused:true,draft:'',contains:['/result '],excludes:[prefix('copy.completeTitle')]},send:'\x1bOR'},
   {wait:prefix('newConversation.title'),frame:{contains:[prefix('newConversation.title'),prefix('newConversation.project')]},send:'\x1b'},
   {wait:prefix('copy.receipt'),frame:{selected:f.conversation,editorFocused:true,draft:''},send:'\x07q'},
  ],
 ];
 const language=locale==='ko'?'ko_KR.UTF-8':'en_US.UTF-8';
 await fs.writeFile(config,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/cli/account-ui-no-network.mjs'),'--import',path.resolve('tests/ui/copy-readiness-preload.mjs'),
  '--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),
  path.resolve('dist/cli/entry.js'),'conversation','ui','--home',f.home,'--conversation',f.conversation],
  env:{HOME:f.root,GITJIG_HOME:f.home,TMPDIR:f.root,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',USER:'gitjig-fixture',LOGNAME:'gitjig-fixture',SHELL:'/bin/sh',LANG:language,LC_ALL:language,LC_MESSAGES:'',TERM:'xterm-256color',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_TEST_COPY_READINESS:premise,GITJIG_RESULT_OBSERVATION:observation},
  database:path.join(f.home,'state/controller.sqlite'),expectedInputs:0,observation,output:path.join(f.root,'terminal'),steps,columns,rows:18,timeoutSeconds:12,noForceKill:true}));
 const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',config],{timeout:15000,maxBuffer:2**20})).stdout);
 assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
 assert.deepEqual(await fs.readFile(path.join(f.destination,'binary.dat')),Buffer.from([0,1,255,4]));
 const reopened=await openController({installationHome:f.home});
 try{
  assert.equal(reopened.listReviewedFolderCopies(f.workId)[0].state,'COPIED');
  assert.equal(reopened.store.one('SELECT raw FROM sources WHERE id=?',f.input.sourceId).raw,'Owner original product request 한국어');
  assert.equal(reopened.inspectConversation(f.conversation).draft.text,'');
  assert.equal(reopened.listProjects().find(p=>p.id==='delivered')?.sourceRoot,followUp?f.destination:undefined);
  assert.equal(reopened.listConversations().length,followUp?2:1);
 }finally{await reopened.close();}
 f.pass();
});
