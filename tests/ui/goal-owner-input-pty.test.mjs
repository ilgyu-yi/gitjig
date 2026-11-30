import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {uiText} from '../../dist/ui/i18n.js';

for(const locale of ['en','ko'])for(const [columns,exhausted] of [[40,false],[80,false],[40,true]])test(`owner answer continues the same goal or remains saved for explicit allowance recovery · ${locale} · ${columns} · exhausted=${exhausted}`,{timeout:16000},async t=>{
    const root=await temporaryDirectory('goal-owner-answer'),file=path.join(root,'ui.json'),state=path.join(root,'state'),ready=path.join(root,'ready');
    let passed=false;t.after(async()=>{if(passed&&process.env.GITJIG_RETAIN_UI_FIXTURE!=='1')await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained goal owner answer '+root);});
    const text=(key,args)=>uiText(locale,key,args),output=file+'.terminal';
    const counts=(n,answerState)=>[
        {sql:'SELECT COUNT(*) FROM runs',rows:[[n]]},{sql:'SELECT COUNT(*) FROM goal_attempts',rows:[[n]]},
        {sql:"SELECT json_extract(data,'$.startedAttempts') FROM goals",rows:[[n]]},
        {sql:"SELECT state FROM conversation_inputs WHERE text='PICK-DARK'",rows:[[answerState]]},
    ];
    const rapid=columns===80&&!exhausted;
    const cue=text(exhausted?'footer.goalAnswerSave':'footer.goalAnswer',{submit:'Enter'});
    const savedOverview={contains:[text('goal.overviewTitle',{state:text('goal.requestSaved')})],excludes:[text('goal.reason',{value:'Owner design decision'}),text('goal.next',{value:'Wait for the selected design'})]};
    const review=(send)=>({wait:text('goal.inputReview'),queries:counts(1,'QUEUED'),send});
    const steps=[
        {wait:'Ctrl+G',send:'/goal start\r'},
        {wait:'CHOOSE-DARK-OR-LIGHT?',waitFiles:[{path:ready,value:'ready'}],frame:{editorFocused:true,draft:'',contains:[cue]},
            send:rapid?'\x1b[200~PICK-DARK\x1b[201~\r':'PICK-DARK'},
        ...rapid?[]:[{wait:'',frame:{editorFocused:true,draft:'PICK-DARK',contains:[cue]},send:'\r'}],
        ...(exhausted ? [
            {wait:text('goal.exhaustedExtend').slice(0,18),frame:savedOverview,queries:counts(1,'QUEUED'),send:'\x1b[B\r'},
            {wait:text('goal.additionalTurnsInput').split(' · ')[0],queries:counts(1,'QUEUED'),send:'4\r'},
            {wait:text('goal.extensionReason').slice(0,18),queries:counts(1,'QUEUED'),send:'Keep the owner answer and add bounded turns\r'},
            {wait:text('goal.extendedNotice').slice(0,18),frame:{editorFocused:true,draft:''},queries:counts(1,'QUEUED'),send:'\x07/'},
            {wait:text('command.discovery.title').split(' · ')[0],send:'/goal\r'},
            {wait:text('goal.resume'),frame:savedOverview,queries:counts(1,'QUEUED'),send:'\x1b[B\r'},
            review('\r'),{wait:text('goal.inputConfirmTitle'),queries:counts(1,'QUEUED'),send:'\r'},
            {wait:text('goal.resume'),frame:savedOverview,queries:counts(1,'QUEUED'),send:'\x1b[B\r'},
            review('\r'),{wait:text('goal.inputConfirmTitle'),queries:counts(1,'QUEUED'),send:text('goal.inputConfirm')+'\r'},
        ] : []),
        {wait:'ANSWER-RETAINED-IN-GOAL',queries:counts(2,'CONSUMED'),send:'\x07q'},
    ];
    await fs.writeFile(file,JSON.stringify({root,locale,exhausted,state,ready,output,steps,columns,rows:30,timeoutSeconds:11,noForceKill:true,
        database:path.join(root,'home/state/controller.sqlite'),
        observation:file+'.frame',command:[process.execPath,'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),path.resolve('tests/ui/goal-owner-input-child.mjs'),file],
        env:{HOME:root,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:file+'.frame'}}));
    const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:14000,maxBuffer:2**20})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    const receipt=JSON.parse(await fs.readFile(state,'utf8'));
    assert.equal(receipt.calls.length,4);assert.ok(receipt.calls.every(call=>call.goal));
    assert.equal(receipt.calls[2].answer,true);assert.equal(receipt.attempts,2);
    assert.equal(receipt.resume.inputId,receipt.answer.id);assert.equal(receipt.answer.state,'CONSUMED');assert.equal(receipt.draft,'');
    passed=true;
});

for (const locale of ['en','ko']) test(`a goal answer offers saving and original work allowance before activation · ${locale}`, {timeout:16000}, async t => {
    const root=await temporaryDirectory('goal-answer-work-allowance'),file=path.join(root,'ui.json'),state=path.join(root,'state'),ready=path.join(root,'ready');
    let passed=false;
    t.after(async()=>{if(passed&&process.env.GITJIG_RETAIN_UI_FIXTURE!=='1')await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained goal work allowance '+root);});
    const text=(key,args)=>uiText(locale,key,args),output=file+'.terminal';
    const held=[{sql:'SELECT COUNT(*) FROM runs',rows:[[1]]},
        {sql:'SELECT COUNT(*) FROM goal_attempts',rows:[[1]]},
        {sql:"SELECT json_extract(data,'$.startedAttempts') FROM goals",rows:[[1]]},
        {sql:"SELECT lim,consumed,reserved FROM budgets WHERE kind='execution'",rows:[[1,1,0]]}];
    const queued=[...held,{sql:"SELECT state FROM conversation_inputs WHERE text='PICK-DARK'",rows:[['QUEUED']]}];
    const save=text('footer.goalAnswerSave',{submit:'Enter'}),continuation=text('footer.goalAnswer',{submit:'Enter'});
    const steps=[
        {wait:'Ctrl+G',send:'/goal start\r'},
        {wait:'CHOOSE-DARK-OR-LIGHT?',waitFiles:[{path:ready,value:'ready'}],queries:held,
            frame:{editorFocused:true,draft:'',contains:[save],excludes:[continuation]},send:'\x1b[200~PICK-DARK\x1b[201~\r'},
        {wait:text('input.recoveryReviewAllowance'),queries:queued,send:text('input.recoveryReviewAllowance')+'\r'},
        {wait:text('workRecovery.execution'),queries:queued,send:'\x1b'},
        {wait:text('input.recoveryReviewAllowance'),queries:queued,send:'\x1b'},
        {wait:'',frame:{editorFocused:true,draft:'',contains:[text('pane.goalRequestSaved')],excludes:[text('task.goal.WAITING_INPUT'),text('activity.retained'),text('input.goalAnswerReceived'),text('pane.queuedNextStatus',{count:1,mode:text('input.mode.idle')}),text('pane.pendingStatus',{count:1})]},queries:queued,send:'\x07q'},
    ];
    await fs.writeFile(file,JSON.stringify({root,locale,state,ready,workExhausted:true,output,steps,columns:40,rows:30,timeoutSeconds:11,noForceKill:true,
        database:path.join(root,'home/state/controller.sqlite'),observation:file+'.frame',
        command:[process.execPath,'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),path.resolve('tests/ui/goal-owner-input-child.mjs'),file],
        env:{HOME:root,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:file+'.frame'}}));
    const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:14000,maxBuffer:2**20})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    const observed=JSON.parse(await fs.readFile(state,'utf8'));
    assert.equal(observed.calls.length,2);assert.equal(observed.attempts,1);assert.equal(observed.answer.state,'QUEUED');
    assert.notEqual(observed.resume.inputId,observed.answer.id,'Saving does not create a new owner-resume event');
    passed=true;
});
