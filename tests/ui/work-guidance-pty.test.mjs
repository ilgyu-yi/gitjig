import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {registryWorld} from '../controller/change-registry-fixture.mjs';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {uiText} from '../../dist/ui/i18n.js';

const execute=promisify(execFile);
for(const locale of ['en','ko'])for(const columns of [40,80])test(`work recovery opens the exact older blocker and returns through optional controls · ${locale} · ${columns}`,{timeout:14000},async t=>{
    const f=await registryWorld(t),id=f.works[0].workId,held=f.works[1].workId;
    f.c.store.run("UPDATE works SET lineage=?,state='UNKNOWN' WHERE id=?",id,held);
    // Dormant rows test a holder outside the bounded family preview, not execution.
    const row=f.c.store.one('SELECT * FROM works WHERE id=?',id),keys=Object.keys(row);
    for(let n=0;n<22;n++){
        const copy={...row,id:'newer-family-'+n,lineage:id};
        f.c.store.run('INSERT INTO works('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')',...keys.map(key=>copy[key]));
    }
    f.c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'",id);
    assert.equal(f.c.inspectWorkAllowanceExtension(id).holdingWorkId,held);
    assert.ok(!f.c.inspectWorkAllowance(id).family.workIds.includes(held));
    const cid=f.c.createConversation({projectId:'A'}).conversationId,draft='Keep my request · 한글';
    f.c.setDraft({conversationId:cid,expectedRevision:0,text:draft});
    f.c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
    const queries=['works','runs','budgets','sources','change_state','conversation_inputs'].map(table=>({
        sql:'SELECT * FROM '+table+' ORDER BY rowid',rows:f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid').map(Object.values),
    }));
    await f.c.close();
    const root=await temporaryDirectory('work-guidance-terminal'),file=path.join(root,'journey.json'),observation=file+'.frame';
    const text=(key,args)=>uiText(locale,key,args),heading=text('workRecovery.title',{id,state:'ACTIVE'}).split('#')[0].trim();
    const heldHeading=text('workRecovery.title',{id:held,state:'UNKNOWN'}).split('#')[0].trim();
    const step=(wait,send,frame)=>({wait,send,queries,assertDraft:draft,...frame?{frame}:{}});
    const main={contains:['Owner request 0',text('workRecovery.inspectSharedWork'),...(columns>=80?[text('workRecovery.more')]:[])],excludes:[text('workRecovery.execution'),text('workRecovery.resumeRoute')]};
    const steps=[
        step(draft,'\x07/'),step(text('command.discovery.title').split(' · ')[0],'/work\r'),
        step(text('workRecovery.projectRegistryTitle',{project:'A'}),id+'\r'),
        step(heading,'\x1b[B\r',main),
        step(heldHeading,text('workRecovery.more')+'\r',{contains:['Owner request 1',text('workRecovery.backToOriginalWork')]}),
        step(text('workRecovery.more'),'\x1b',{contains:[text('workRecovery.backToSummary')]}),
        step('Owner request 1','\r',{contains:[text('workRecovery.backToOriginalWork')]}),
        step(heading,text('workRecovery.more')+'\r',main),
        step(text('workRecovery.more'),'\x1b',{contains:[text('workRecovery.backToSummary')]}),
        step('Owner request 0','\x1b',main),
        step(text('workRecovery.projectRegistryTitle',{project:'A'}),'\x1b'),step(draft,'\x07q'),
    ];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/ui/readiness-no-execution.mjs'),
        '--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),
        'conversation','ui','--home',f.home,'--conversation',cid],
        env:{HOME:f.root,GITJIG_HOME:f.home,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation},
        observation,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',steps,columns,rows:columns===40?22:28,
        timeoutSeconds:10,expectedInputs:0,noForceKill:true}));
    t.diagnostic('Retained rendered work journey '+root);
    const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:12500,maxBuffer:2**20})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
});
