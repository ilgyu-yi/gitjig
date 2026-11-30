import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {uiText} from '../../dist/ui/i18n.js';

for(const locale of ['en','ko'])for(const columns of [40,80])test(`model view opens with configured routes and returns from global search · ${locale} · ${columns}`,{timeout:14000},async t=>{
    const root=await temporaryDirectory('model-choice-ui'),home=path.join(root,'home'),config=path.join(root,'journey.json');
    let passed=false;t.after(async()=>{if(passed)await fs.rm(home,{recursive:true,force:true});else t.diagnostic('Retained model choice home '+home);t.diagnostic('Model choice rendered evidence '+root);});
    const c=await openController({installationHome:home});let cid;
    const draft='Keep this request · 한글';
    try{
        const accounts=ApplicationAccounts.open(c);
        await accounts.configure({providers:{
            'connected-ui':{api:'openai-completions',apiKey:'UNUSED',baseUrl:'http://127.0.0.1:9/v1',models:[{id:'alpha'}]},
            'other-ui':{api:'openai-completions',baseUrl:'http://127.0.0.1:9/v1',models:[{id:'global'}]},
        }});
        cid=c.createConversation().conversationId;
        c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
        c.setDraft({conversationId:cid,expectedRevision:0,text:draft});
    }finally{await c.close();}
    const text=(key,args)=>uiText(locale,key,args),none=['works','runs','conversation_inputs'].map(table=>({sql:'SELECT COUNT(*) FROM '+table,rows:[[0]]}));
    const choice=id=>({sql:"SELECT json_extract(data,'$.modelChoice.modelId') FROM conversation_state WHERE conversation=?",params:[cid],rows:[[id]]});
    const catalogue=text('model.title');
    const steps=[
        {wait:'Ctrl+G',frame:{editorFocused:true,draft},send:'\x07/'},
        {wait:text('command.discovery.title').split(' · ')[0],send:'/model\r'},
        {wait:catalogue,frame:{editorFocused:false,draft,contains:[text('model.route.current',{model:''}).trim(),text('model.allProviders'),'connected-ui/alpha'],excludes:['other-ui/global','(1/1699)']},queries:none,send:text('model.allProviders')+'\r'},
        {wait:text('model.backToConfigured'),frame:{editorFocused:false,draft,contains:[text('model.backToConfigured')]},queries:none,send:'\x1b'},
        {wait:text('model.allProviders'),frame:{editorFocused:false,draft,contains:['connected-ui/alpha']},queries:none,send:text('model.allProviders')+'\r'},
        {wait:text('model.backToConfigured'),frame:{editorFocused:false,draft,contains:[text('model.backToConfigured')]},queries:none,send:'other-ui/global'},
        {wait:'other-ui/global',frame:{editorFocused:false,draft,contains:['other-ui/global']},queries:none,send:'\r'},
        {wait:text('model.selected'),frame:{editorFocused:true,draft},queries:[...none,choice('global')],send:'\x07/'},
        {wait:text('command.discovery.title').split(' · ')[0],send:'/model\r'},
        {wait:catalogue,frame:{editorFocused:false,draft,contains:[text('model.route.current',{model:''}).trim(),'connected-ui/alpha','other-ui/global',text('model.allProviders')]},queries:[...none,choice('global')],send:'\x1b'},
        {wait:'',frame:{editorFocused:true,draft},queries:[...none,choice('global')],send:'\x07q'},
    ];
    await fs.writeFile(config,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/ui/readiness-no-execution.mjs'),'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),path.resolve('dist/cli/entry.js'),'conversation','ui','--home',home,'--conversation',cid],
        env:{HOME:root,GITJIG_HOME:home,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:config+'.frame'},
        columns,rows:30,steps,timeoutSeconds:9,noForceKill:true,gracefulShutdownSeconds:3,database:path.join(home,'state/controller.sqlite'),observation:config+'.frame',output:config+'.terminal'}));
    const actual=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',config],{timeout:12500,maxBuffer:2**20})).stdout);
    assert.deepEqual([actual.exitCode,actual.stages,actual.terminalRestored],[0,steps.length,true]);
    for(const [stage,model] of [[2,text('value.unselected')],[9,'other-ui/global']]){
        const snapshot=JSON.parse(await fs.readFile(config+'.terminal.frame-'+stage+'.json','utf8'));
        const compact=value=>value.replace(/\s/gu,'');
        assert.ok(compact(snapshot.frame.join('')).includes(compact(text('model.route.current',{model}))),
            'The exact current-model heading remains visible across terminal wrapping');
    }
    const first=JSON.parse(await fs.readFile(config+'.terminal.frame-2.json','utf8'));
    assert.ok(first.frame.some(line=>line.includes(locale==='ko'?'4/4개 항목':'4/4 items')),'The first view contains the sole configured model and three controls');
    passed=true;
});
