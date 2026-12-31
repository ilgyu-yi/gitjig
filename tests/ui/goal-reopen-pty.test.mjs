/** Real terminal management over a deliberately synthetic legacy completion.
 * Actual completion, public CLI reopening and fresh review live in goal-native. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openController} from '../../dist/controller/index.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {uiText} from '../../dist/ui/i18n.js';
for(const locale of ['en','ko'])for(const apply of [false,true])test(`terminal reopens the same Goal only after review and explicit confirmation · ${locale} · ${apply}`,{timeout:15000},async t=>{
 const root=await temporaryDirectory('goal-reopen-terminal'),home=path.join(root,'home');let passed=false;
 t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained goal reopen terminal: '+root);});
 const c=await openController({installationHome:home}),cid=c.createConversation().conversationId,draft='Unsent owner draft remains · 한글';
 c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
 c.setDraft({conversationId:cid,expectedRevision:0,text:draft});
 const g=c.createGoal({endpoint:'response',conversationId:cid,objective:'Keep this original completed goal',criteria:['Retain old history and usage'],turnLimit:8});
 c.store.run("UPDATE goals SET state='COMPLETED',data=json_set(data,'$.startedAttempts',2) WHERE id=?",g.goalId);
 if(apply){
  const sourceRoot=path.join(root,'later');await fs.mkdir(sourceRoot);
  await c.registerProject({id:'Later',sourceRoot});
  await c.changeConversationProject({conversationId:cid,expectedGeneration:0,projectId:'Later'});
 }
 await c.close();
 const text=key=>uiText(locale,key),before=[{sql:'SELECT state,revision,json_extract(data,\'$.startedAttempts\'),json_extract(data,\'$.turnLimit\') FROM goals WHERE id=?',params:[g.goalId],rows:[['COMPLETED',1,2,8]]}];
 const noRun=['runs','goal_attempts','conversation_inputs'].map(table=>({sql:'SELECT COUNT(*) FROM '+table,rows:[[0]]}));
 const step=(wait,send)=>({wait,send,queries:[...before,...noRun],assertDraft:draft});
 const project=(id,generation)=>({sql:'SELECT project,generation FROM conversations WHERE id=?',params:[cid],rows:[[id,generation]]});
 const restore=step(text('goal.restoreScope'),text('goal.restoreScope')+'\r');
 const steps=[step(draft,'\x07/'),step(text('command.discovery.title').split(' · ')[0],'/goal\r'),
  ...apply?[{...restore,resize:{rows:32,columns:40}},step(text('goal.restoreScopeConfirm'),'\r'),
   {...restore,queries:[...restore.queries,project('Later',1)]},
   {...step(text('goal.restoreScopeConfirm'),text('goal.restoreScopeConfirm')+'\r'),resize:{rows:60,columns:160}},
   {wait:text('goal.scopeRestored'),send:'\x07/',queries:[...before,...noRun,project(null,2)],assertDraft:draft},
   step(text('command.discovery.title').split(' · ')[0],'/goal\r')]:[],
  step(text('goal.more'),text('goal.more')+'\r'),step(text('goal.reopen'),text('goal.reopen')+'\r'),
  step(text('goal.reopenReason'),'Owner explicitly continues the same objective\r'),
  {...step(text('review.openConfirmation'),'\r'),resize:{rows:32,columns:40}},
  {...step([text('goal.back'),text('goal.reopenConfirm'),text('goal.reopenMeaning').split(' ').at(-1)],
    apply?text('goal.reopenConfirm')+'\r':'\r'),resize:{rows:60,columns:160}},
  ...(apply?[]:[step(text('goal.backToOverview'),text('goal.close')+'\r')]),
  {wait:draft,send:'\x07q',queries:[...noRun,{sql:'SELECT state,revision,json_extract(data,\'$.startedAttempts\'),json_extract(data,\'$.turnLimit\') FROM goals WHERE id=?',params:[g.goalId],rows:[[apply?'READY':'COMPLETED',apply?2:1,2,8]]}],assertDraft:draft}];
 const file=path.join(root,'terminal.json');await fs.writeFile(file,JSON.stringify({
  command:[process.execPath,'--import',path.resolve('tests/ui/readiness-no-execution.mjs'),process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),'conversation','ui','--home',home,'--conversation',cid],
  env:{PATH:path.dirname(process.execPath),HOME:root,GITJIG_HOME:home,TMPDIR:root,TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:''},
  columns:160,rows:60,steps,timeoutSeconds:10,expectedInputs:0,database:path.join(home,'state/controller.sqlite'),output:file+'.terminal'}));
 const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:13000,maxBuffer:2**20})).stdout);
 assert.equal(result.exitCode,0);assert.equal(result.stages,steps.length);assert.equal(result.terminalRestored,true);
 if(apply){
  const {actionOutputOffsets:offsets}=JSON.parse(await fs.readFile(file+'.terminal.progress.json','utf8'));
  const confirmation=(await fs.readFile(file+'.terminal')).subarray(offsets[4],offsets[5]).toString();
  assert.ok(confirmation.includes(text('newConversation.unbound')),'Review the destination at 40 columns');
  assert.ok(confirmation.includes('"Later"'),'Review the previous project at 40 columns');
 }
 passed=true;
});
