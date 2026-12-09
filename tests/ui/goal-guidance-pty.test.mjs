import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {uiText} from '../../dist/ui/i18n.js';

for(const locale of ['en','ko'])for(const columns of [40,80])test(`goal overview keeps intent, safe return and optional controls together · ${locale} · ${columns}`,{timeout:14000},async t=>{
    const root=await temporaryDirectory('goal-guidance'),home=path.join(root,'home'),c=await openController({installationHome:home});
    let passed=false;t.after(async()=>{if(passed)await fs.rm(home,{recursive:true,force:true});else t.diagnostic('Retained goal guidance '+root);});
    const cid=c.createConversation().conversationId,draft='My follow-up · 한글';
    const objective='Improve the shared project through broad actual-use iterations · 함께 사용하는 도구';
    const goal=c.createGoal({endpoint:'response',conversationId:cid,objective,criteria:['Users can start and complete work','Keep independent evidence']});
    c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
    c.setDraft({conversationId:cid,expectedRevision:0,text:draft});await c.close();
    const text=key=>uiText(locale,key),file=path.join(root,'journey.json'),output=file+'.terminal',observation=file+'.frame';
    const step=(editorFocused,contains,send)=>({editorFocused,draft,contains,send});
    const open=[step(true,[],'\x07/'),step(false,[text('command.discovery.title').split(' · ')[0]],'/goal\r')];
    const setup=columns===40?text('goal.setup').slice(0,12):text('goal.setup');
    const main=[text('goal.state.READY'),'Improve the shared project',setup,text('goal.more')];
    const steps=[...open,
        step(false,main,'\r'), // Back is the default, never Start or setup.
        ...open,
        step(false,main,text('goal.more')+'\r'),
        step(false,[text('goal.backToOverview'),text('goal.revise')],'\x1b'),
        step(false,main,text('goal.details')+'\r'),
        step(false,[text('goal.details'),'1. Users can start and complete work'],'\x1b'),
        step(false,main,'\r'),step(true,[],'\x07q'),
    ];
    await fs.writeFile(file,JSON.stringify({cid,observation,output,steps,columns,rows:columns===40?22:28,timeoutSeconds:9,
        command:[process.execPath,'--import',path.resolve('tests/ui/readiness-no-execution.mjs'),'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),
            process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),'conversation','ui','--home',home,'--conversation',cid],
        env:{HOME:root,GITJIG_HOME:home,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation}}));
    const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/ui/inspection-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    const reopened=await openController({installationHome:home});
    try{
        assert.deepEqual(reopened.inspectGoal(goal.goalId),goal);assert.equal(reopened.inspectConversation(cid).draft.text,draft);
        for(const table of ['runs','goal_attempts','conversation_inputs'])assert.equal(reopened.store.one('SELECT COUNT(*) n FROM '+table).n,0);
    }finally{await reopened.close();}
    const frames=JSON.parse(await fs.readFile(output+'.frames.json','utf8')).snapshots;
    assert.ok(frames[2].frame.some(row=>row.includes('→ '+text('goal.close'))));
    assert.ok(frames[2].frame.some(row=>row.includes('  '+setup)));
    t.diagnostic('Retained rendered goal frames '+root);passed=true;
});
