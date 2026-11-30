import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {subject} from '../controller/merge-controller-fixture.mjs';
import {uiText} from '../../dist/ui/i18n.js';

const execute=promisify(execFile);
for(const locale of ['en','ko'])for(const columns of [40,80])test(`original PR result history returns to follow-up without another native request · ${locale} · ${columns}`,{timeout:14000},async t=>{
    const f=await subject(t);f.grant();
    await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
    const cid=f.c.createConversation().conversationId;
    f.c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
    const queries=['works','sources','effect_operations','effect_delegations','effect_receipts','runs','budgets','conversation_inputs'].map(table=>({
        sql:'SELECT * FROM '+table+' ORDER BY rowid',rows:f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid').map(Object.values),
    }));
    const requests=f.native.requests.length;
    await f.c.close();
    const text=key=>uiText(locale,key),file=path.join(f.native.root,'handoff-history.json'),observation=file+'.frame';
    const step=(wait,send,frame)=>({wait,send,queries,assertDraft:'',...frame?{frame}:{}});
    const steps=[
        step('/ready','/result '+f.workId+'\r'),
        step(text('result.openActions'),'\r'),step(text('result.nextTitle'),text('result.mergeHistory')+'\r'),
        step(text('merge.record.list').split(' · ')[0],'\r'),
        step(text('merge.record.awaitOwner'),'\r',{contains:[text('merge.record.back')]}),
        step(text('merge.record.list').split(' · ')[0],'\x1b'),
        step(text('result.openActions'),'\x1b'),step('/ready','Follow-up 한국어\x07q'),
    ];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/ui/readiness-no-execution.mjs'),
        '--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),
        'conversation','ui','--home',f.home,'--conversation',cid],
        env:{HOME:f.native.root,GITJIG_HOME:f.home,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation},
        steps,observation,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',columns,rows:columns===40?22:28,
        expectedInputs:0,timeoutSeconds:10,noForceKill:true}));
    const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:12500,maxBuffer:2**20})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);
    const {openController}=await import('../../dist/controller/index.js'),c=await openController({installationHome:f.home});
    try{assert.equal(c.inspectConversation(cid).draft.text,'Follow-up 한국어');}finally{await c.close();}
    f.native.pass();
});
