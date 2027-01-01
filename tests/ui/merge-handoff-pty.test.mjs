import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {subject} from '../controller/merge-controller-fixture.mjs';
import {uiText} from '../../dist/ui/i18n.js';

const execute=promisify(execFile);
const operation=pull=>'01966433-32bc-41c9-b633-100000000'+pull;
function addAdjacentRecords(f){
    // Adjacent synthetic retained identities exercise discovery only. The
    // original #12 below still uses its actual native preparation receipts.
    const {store}=f.c;
    const target=JSON.parse(store.one('SELECT data FROM effect_targets WHERE id=?',f.targetId).data);
    const original=store.one('SELECT * FROM effect_operations WHERE target=?',f.targetId);
    const grant=store.one('SELECT * FROM effect_delegations WHERE id=?',original.grant_id);
    const repository='shared-library-for-provisioning-dashboards';
    for(const pull of [221,222]){
        const key='target-'+pull, grantId='grant-'+pull;
        const identity={...target.identity,pullNumber:pull,target:{...target.identity.target,repository}};
        const configured={...target,identity,repository:{...target.repository,repository},target:{...target.target,repository}};
        store.run('INSERT INTO effect_targets VALUES(?,?,?)',key,'P',JSON.stringify(configured));
        store.run('INSERT INTO effect_delegations VALUES(?,?,?,?,?)',grantId,grant.root,key,grant.epoch,grant.data);
        const {kind,headCommit,evidence}=JSON.parse(original.data);
        const id=operation(pull);
        store.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)',id,f.workId,key,grantId,'PREPARED',JSON.stringify({kind,headCommit,evidence}));
        assert.equal(f.c.inspectRetainedMerge(id).pullNumber,pull);
    }
}

for(const locale of ['en','ko'])for(const columns of [40,80])test(`original PR result history returns to follow-up without another native request · ${locale} · ${columns}`,{timeout:14000},async t=>{
    const f=await subject(t);f.grant();
    const original=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
    if(columns===40)addAdjacentRecords(f);
    const cid=f.c.createConversation().conversationId;
    f.c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
    const queries=['works','sources','effect_targets','effect_operations','effect_delegations','effect_receipts','runs','budgets','conversation_inputs'].map(table=>({
        sql:'SELECT * FROM '+table+' ORDER BY rowid',rows:f.c.store.all('SELECT * FROM '+table+' ORDER BY rowid').map(Object.values),
    }));
    const requests=f.native.requests.length;
    await f.c.close();
    const text=key=>uiText(locale,key),file=path.join(f.native.root,'handoff-history.json'),observation=file+'.frame';
    const step=(wait,send,frame)=>({wait,send,queries,assertDraft:'',...frame?{frame}:{}});
    const steps=[
        step('/ready','/result '+f.workId+'\r'),
        step(text('result.openActions'),'\r'),step(text('result.nextTitle'),text('result.mergeHistory')+'\r'),
        ...columns===40?[
            step(text('merge.record.list'),'\x1b[B',{contains:['→ PR #222 · #01966433/1','PR #221 · #01966433/2',operation(222)]}),
            step('','\r',{contains:['→ PR #221',operation(221)],excludes:[operation(222)]}),
            step(text('merge.record.inspect'),'\r',{contains:['#221','owner/shared-library','"main"',operation(221),'→ '+text('merge.record.back')]}),
            step(text('merge.record.list'),'owner/repo\r',{contains:['→ PR #221',operation(221)]}),
        ]:[step(text('merge.record.list'),'\r')],
        step(text('merge.record.inspect'),'\r',{contains:[text('merge.record.awaitOwner'),'#12',original.operationId,
            text('merge.record.send.none'),text('merge.record.unobserved'),'→ '+text('merge.record.back')]}),
        step(text('merge.record.list'),'\x1b'),
        step(text('result.openActions'),'\x1b'),step('/ready','Follow-up 한국어\x07q'),
    ];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',path.resolve('tests/ui/readiness-no-execution.mjs'),
        '--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js'),
        'conversation','ui','--home',f.home,'--conversation',cid],
        env:{HOME:f.native.root,GITJIG_HOME:f.home,PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:observation},
        steps,observation,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',columns,rows:columns===40?18:28,
        expectedInputs:0,timeoutSeconds:10,noForceKill:true}));
    const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:12500,maxBuffer:2**20})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);
    const {openController}=await import('../../dist/controller/index.js'),c=await openController({installationHome:f.home});
    try{assert.equal(c.inspectConversation(cid).draft.text,'Follow-up 한국어');}finally{await c.close();}
    f.native.pass();
});
