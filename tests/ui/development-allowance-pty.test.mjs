import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {managedWorld} from './managed-change-fixture.mjs';
import {openController} from '../../dist/controller/index.js';

for(const review of [false,true])test('real terminal exposes cycle units and Back preserves original authority · review='+review,{timeout:16000},async t=>{
    const f=await managedWorld(t),c=f.c,work=await c.beginChange({projectId:'P',request:'Keep the original development policy and usage'}),id=work.workId;
    const policy=c.inspectChangeDevelopmentAllowance(id),command='/change allowance '+id;
    const ledger=c.store.all('SELECT * FROM budgets ORDER BY rowid'),runs=c.store.all('SELECT * FROM runs ORDER BY rowid');
    await c.close();
    const file=path.join(f.root,'development-allowance-pty-'+review+'.json');
    // Like /change inspect, the submitted inspection command is acknowledged;
    // it is not an unrelated unsent owner draft to restore after the dialog.
    const steps=[{wait:'Model: original',send:command+'\x1b\r'},
        {wait:'Development episode: Not admitted',send:review?'\r':'\x1b',assertDraft:''}];
    if(review)steps.push(
        {wait:'Base repair episodes',send:'\r',assertDraft:''},
        {wait:'Additional repairs on verified progress',send:'\r',assertDraft:''},
        {wait:'Qualified technical reentries',send:'\r',assertDraft:''},
        {wait:'Reason for policy change',send:'Review existing finite owner allowance\r',assertDraft:''},
        {wait:'Proposed policy',send:'\r',assertDraft:''},
        {wait:'Apply policy',send:'\r',assertDraft:''});
    steps.push({wait:'Model: original',send:'\x07q',assertDraft:''});
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,
        ...(process.env.GITJIG_UI_MODULE_GUARD?['--import',process.env.GITJIG_UI_MODULE_GUARD]:[]),
        '--import',path.resolve('tests/ui/readiness-no-execution.mjs'),
        process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),'conversation','ui','--home',f.home,'--conversation',f.cid],
        env:{...process.env,HOME:f.root,GITJIG_HOME:f.home,TMPDIR:f.root,LANG:'en_US.UTF-8',LC_ALL:'en_US.UTF-8',TERM:'xterm-256color',NODE_OPTIONS:'',NODE_PATH:''},
        columns:160,rows:50,steps,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',timeoutSeconds:11,expectedInputs:0}));
    const result=JSON.parse((await promisify(execFile)('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:14000,maxBuffer:2**20})).stdout);
    assert.equal(result.exitCode,0);assert.equal(result.stages,steps.length);assert.equal(result.terminalRestored,true);
    const output=await fs.readFile(file+'.terminal','utf8');
    assert.ok(output.includes(`Development 0/1 · repairs 0/${policy.policy.baseRepairs} ·`));
    assert.ok(output.includes('additional repair only on verified progress'));
    assert.ok(output.includes(`Qualified technical reentries 0/${policy.policy.technicalReentries} · at most one per original failure`));
    const reopened=await openController({installationHome:f.home});
    try{
        assert.deepEqual(reopened.inspectChangeDevelopmentAllowance(id),policy);
        assert.deepEqual(reopened.store.all('SELECT * FROM budgets ORDER BY rowid'),ledger);
        assert.deepEqual(reopened.store.all('SELECT * FROM runs ORDER BY rowid'),runs);
        assert.equal(reopened.inspectConversation(f.cid).draft.text,'');
        assert.equal(reopened.store.one('SELECT count(*) n FROM conversation_inputs').n,0);
    }finally{await reopened.close();}
    f.pass();
});
