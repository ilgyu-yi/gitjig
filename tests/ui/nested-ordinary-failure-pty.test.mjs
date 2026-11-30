// Actual public source CLI after cold reopening; native failure and custody are created through the SDK fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {nestedOrdinaryWorld} from '../controller/nested-ordinary-failure-fixture.mjs';
import {uiText} from '../../dist/ui/i18n.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {nodePreloads} from '../helpers/node-preloads.mjs';

for(const locale of ['en','ko'])test('cold source terminal exposes a nested investigation failure in its original main conversation · '+locale,{timeout:16000},async t=>{
 const f=await nestedOrdinaryWorld(t,{locale}),file=path.join(f.root,'terminal.json'),observation=path.join(f.root,'current.json');
 const draft='Retain original product prompt · 한글',prefix=uiText(locale,'delegated.executionUnavailable').slice(0,14);
 f.c.setDraft({conversationId:f.parent,expectedRevision:0,text:draft});
 const queries=['runs','budgets','sources','conversation_inputs','conversation_assignments'].map(table=>({sql:'SELECT * FROM '+table+' ORDER BY rowid',rows:f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid').map(Object.values)}));
 const expectedInputs=f.c.store.one('SELECT count(*) AS n FROM conversation_inputs').n;
 await f.c.close();
 const language=locale==='ko'?'ko_KR.UTF-8':'en_US.UTF-8';
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/cli/account-ui-no-network.mjs'),'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),path.resolve('dist/cli/entry.js'),'conversation','ui','--home',f.home,'--conversation',f.parent],
  env:{HOME:f.root,GITJIG_HOME:f.home,TMPDIR:f.root,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',USER:'gitjig-fixture',LOGNAME:'gitjig-fixture',SHELL:'/bin/sh',TERM:'xterm-256color',LANG:language,LC_ALL:language,LC_MESSAGES:'',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation},
  database:path.join(f.home,'state/controller.sqlite'),observation,output:path.join(f.root,'terminal'),columns:40,rows:18,timeoutSeconds:10,noForceKill:true,expectedInputs,
  steps:[
   {wait:prefix,assertDraft:draft,expectedSelected:f.parent,queries,frame:{selected:f.parent,draft,editorFocused:true,contains:[prefix]},send:'\x07q'},
  ]}));
 const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:13500,maxBuffer:2**20})).stdout);
 assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,1,true]);f.pass();
});

for(const locale of ['en','ko'])test('live source terminal exposes a failed leaf and its running sibling from the original main conversation · '+locale,{timeout:16000},async t=>{
 const root=await temporaryDirectory('nested-live-screen');let passed=false;
 t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained live nested screen '+root);});
 const file=path.join(root,'terminal.json'),observation=path.join(root,'current.json'),output=path.join(root,'terminal'),ready=path.join(root,'ready.json'),receipt=path.join(root,'receipt.json'),guard=path.join(root,'guard.json');
 const draft='Retained 한글 draft',failure=uiText(locale,'delegated.executionUnavailable').slice(0,14),active=uiText(locale,'task.otherDelegatedActive');
 await fs.writeFile(file,JSON.stringify({locale,ready,receipt,observation,output,columns:40,rows:18,timeoutSeconds:10,noForceKill:true,
  command:[process.execPath,...nodePreloads(),path.resolve('tests/ui/nested-ordinary-failure-live-child.mjs'),file],
  env:{HOME:root,TMPDIR:root,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',USER:'gitjig-fixture',LOGNAME:'gitjig-fixture',SHELL:'/bin/sh',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation,GITJIG_NAVIGATION_RECEIPT:guard},
  steps:[{wait:active,send:'\x07q',frame:{draft,editorFocused:true,contains:[failure,active,draft]}}],
 }));
 const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:13500,maxBuffer:2**20})).stdout);
 assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,1,true]);
 assert.equal(result.alternateEntered,true);assert.equal(result.alternateExited,true);
 const identity=JSON.parse(await fs.readFile(ready,'utf8')),frame=JSON.parse(await fs.readFile(output+'.frame-0.json','utf8'));
 assert.equal(frame.selected,identity.parent);assert.equal(frame.draft,draft);
 const progress=JSON.parse(await fs.readFile(output+'.progress.json','utf8'));assert.equal(progress.forceKilled,false);assert.equal(progress.error,null);
 assert.deepEqual(JSON.parse(await fs.readFile(guard,'utf8')),{process:0,network:0,model:0,run:0});
 const retained=JSON.parse(await fs.readFile(receipt,'utf8'));assert.equal(retained.noAdditionalWork,true);assert.equal(retained.originalParent,identity.parent);assert.equal(retained.draft,draft);
 passed=true;
});
