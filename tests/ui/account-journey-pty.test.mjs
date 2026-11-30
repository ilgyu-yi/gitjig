import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {uiText} from '../../dist/ui/i18n.js';

for(const locale of ['en','ko'])for(const columns of [40,80])test(`account methods and read-only status preserve the conversation · ${locale} · ${columns}`,{timeout:15000},async t=>{
    const root=await temporaryDirectory('account-journey'),home=path.join(root,'home'),file=path.join(root,'journey.json'),secret='DUMMY_ACCOUNT_JOURNEY_SECRET';
    let passed=false;t.after(async()=>{if(passed)await fs.rm(home,{recursive:true,force:true});else t.diagnostic('Retained account home '+home);t.diagnostic('Account rendered evidence '+root);});
    const c=await openController({installationHome:home}),draft='Keep my question · 한글',cid=c.createConversation().conversationId;
    try{c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});c.setDraft({conversationId:cid,expectedRevision:0,text:draft});}finally{await c.close();}
    const text=(key,args)=>uiText(locale,key,args),empty=['works','runs','conversation_inputs'].map(table=>({sql:'SELECT COUNT(*) FROM '+table,rows:[[0]]}));
    const methods=text('account.method',{provider:'openai'}),palette=text('command.discovery.title').split(' · ')[0];
    const saved=text('account.signInSaved',{provider:'openai'}).split(' · ')[0],removed=text('account.signInRemoved',{provider:'openai'}).split(' · ')[0];
    const cancellation=text('account.cancelled',{operation:text('account.login'),state:text('account.credential.none')}).split(' · ')[0];
    const pick=command=>({wait:palette,frame:{editorFocused:false,draft},queries:empty,send:command+'\r'});
    const provider={wait:text('account.title',{operation:text('account.login')}).split(' · ')[0],frame:{editorFocused:false,draft},queries:empty,send:'openai\r'};
    const steps=[
        {wait:'Ctrl+G',frame:{editorFocused:true,draft},send:'\x07/'},pick('/login'),provider,
        {wait:methods,frame:{editorFocused:false,draft,contains:['OpenAI API key','Sign in with ChatGPT'],excludes:['api_key ·','oauth ·','Pi account']},queries:empty,send:'OpenAI API key\r'},
        {wait:text('account.secret'),frame:{editorFocused:false,draft},queries:empty,send:secret+'\r'},
        {wait:saved,frame:{editorFocused:true,draft,...locale==='ko'?{excludes:['Sign-in saved']}:{}},queries:empty,assertStored:true,send:'\x07/'},pick('/accounts'),
        {wait:text('account.storedCredential',{state:text('account.credential.api_key')}),frame:{editorFocused:false,draft,contains:[text('account.statusTitle'),'openai'],excludes:['stored api_key','Pi accounts']},queries:empty,assertStored:true,send:'\r'},
        {wait:'',frame:{editorFocused:true,draft},queries:empty,send:'\x07/'},pick('/logout'),
        {wait:text('account.title',{operation:text('account.logout')}).split(' · ')[0],frame:{editorFocused:false,draft},queries:empty,send:'openai\r'},
        {wait:removed,frame:{editorFocused:true,draft},queries:empty,assertStored:false,send:'\x07/'},pick('/accounts'),
        {wait:text('account.empty').slice(0,16),frame:{editorFocused:false,draft,contains:[text('account.statusTitle')]},queries:empty,assertStored:false,send:'\x1b'},
        {wait:'',frame:{editorFocused:true,draft},queries:empty,send:'\x07/'},pick('/login'),provider,
        {wait:methods,frame:{editorFocused:false,draft},queries:empty,send:'OpenAI API key\r'},
        {wait:text('account.secret'),frame:{editorFocused:false,draft},queries:empty,send:'\x1b'},
        {wait:cancellation,frame:{editorFocused:true,draft,...locale==='ko'?{excludes:['Sign in cancelled']}:{}},queries:empty,assertStored:false,send:'\x07q'},
    ];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/cli/account-ui-no-network.mjs'),'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),path.resolve('dist/cli/entry.js'),'conversation','ui','--home',home,'--conversation',cid],
        env:{HOME:root,GITJIG_HOME:home,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:file+'.frame'},
        columns,rows:30,steps,timeoutSeconds:10,noForceKill:true,gracefulShutdownSeconds:3,database:path.join(home,'state/controller.sqlite'),observation:file+'.frame',output:file+'.terminal',secret,authFile:path.join(home,'config/auth.json')}));
    const actual=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:13500,maxBuffer:2**20})).stdout);
    assert.deepEqual([actual.exitCode,actual.stages,actual.terminalRestored],[0,steps.length,true]);
    assert.ok(!(await fs.readFile(file+'.terminal','utf8')).includes(secret));
    passed=true;
});
