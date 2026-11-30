import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {uiText} from '../../dist/ui/i18n.js';

const execute = promisify(execFile);
for (const locale of ['en','ko']) for (const columns of [40,80]) {
    test(`runtime defaults, optional editing and return preserve the original draft · ${locale} · ${columns}`, {timeout:13000}, async t => {
        const root = await temporaryDirectory('runtime-guidance'), home = path.join(root,'app');
        let passed = false;
        t.after(async () => {
            if (passed) await fs.rm(root,{recursive:true,force:true});
            else t.diagnostic('Retained runtime guidance terminal '+root);
        });
        const bin = path.join(root,'bin'), config = path.join(root,'.docker'), binary = path.join(bin,'docker');
        await fs.mkdir(bin,{mode:0o700}); await fs.mkdir(config,{mode:0o700});
        await fs.writeFile(binary,'#!/bin/sh\nexit 91\n',{mode:0o700});
        const c = await openController({installationHome:home}), draft = 'My separate request · 한글';
        let cid;
        try {
            cid = c.createConversation().conversationId;
            c.setDraft({conversationId:cid,expectedRevision:0,text:draft});
            c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
        } finally { await c.close(); }
        const text = key => uiText(locale,key), title = text('runtime.title');
        const queries = ['works','runs','conversation_inputs','budgets'].map(table => ({sql:'SELECT COUNT(*) FROM '+table,rows:[[0]]}));
        const step = (wait,send,frame) => ({wait,send,queries,assertDraft:draft,...frame ? {frame} : {}});
        const overview = {contains:[text('runtime.context'),text('runtime.more')],excludes:[text('runtime.edit'),text('runtime.packages'),text('runtime.noCheckResult').split(' · ')[0]]};
        const steps = [
            step(draft,'\x07/'),step(text('command.discovery.title').split(' · ')[0],'/setup\r'),
            step(text('startup.menuTitle'),text('startup.menu.runtime')+'\r'),
            step(title,text('runtime.more')+'\r',{...overview,contains:[...overview.contains,text('runtime.defaultsSuggested').split(' · ')[0]]}),
            step(title,'\x1b',{contains:[text('runtime.backRecommended'),text('runtime.noCheckResult').split(' · ')[0]]}),
            step(title,text('runtime.more')+'\r',overview),
            step(title,text('runtime.edit')+'\r',{contains:[text('runtime.backRecommended')]}),
            step(text('runtime.dockerField').split(' · ')[0],'\r'),step(text('runtime.contextField').split(' · ')[0],'TYPED_CONTEXT\r'),
            step(text('runtime.imageField').split(' · ')[0],'\r'),step(text('runtime.configField').split(' · ')[0],'\r'),
            step(title,'\x1b',{contains:['TYPED_CONTEXT',text('runtime.backRecommended')]}),
            step(title,'\x1b',{contains:['TYPED_CONTEXT',text('runtime.more')],excludes:[text('runtime.edit')]}),
            step(draft,'\x07q'),
        ];
        const file = path.join(root,'terminal.json'), observation = file+'.frame';
        await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/ui/readiness-no-execution.mjs'),
            '--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),
            process.env.GITJIG_TEST_CLI_ENTRY ?? path.resolve('dist/cli/entry.js'),'conversation','ui','--home',home,'--conversation',cid],
            env:{PATH:bin+path.delimiter+path.dirname(process.execPath),HOME:root,GITJIG_HOME:home,TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation},
            database:path.join(home,'state/controller.sqlite'),observation,columns,rows:columns===40?18:24,
            output:file+'.terminal',steps,timeoutSeconds:9,expectedInputs:0,noForceKill:true}));
        const result = JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:11000,maxBuffer:2**20})).stdout);
        assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
        await assert.rejects(fs.access(path.join(home,'config/startup.json')),{code:'ENOENT'});
        passed = true;
    });
}
