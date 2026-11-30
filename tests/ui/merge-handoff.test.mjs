import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {subject} from '../controller/merge-controller-fixture.mjs';
import {configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
import {readCommand} from './integration-command-fixture.mjs';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {changeCommands} from '../../dist/ui/change-commands.js';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

const snapshot=c=>JSON.stringify(['works','sources','effect_operations','effect_delegations','effect_receipts','runs','budgets','conversation_inputs'].map(table=>c.store.all('SELECT * FROM '+table+' ORDER BY rowid')));

for(const locale of ['en','ko'])test('successful first PR preparation opens its exact retained handoff without another work selection · '+locale,async t=>{
    const f=await subject(t);f.grant();
    const credential=path.join(f.native.root,'credential.json');
    await fs.writeFile(credential,JSON.stringify({token:'owned-native-merge-only'}),{mode:0o600});
    f.c.configureMergeCredential=options=>configureOwnedMergeFixture(f.c,{...options,origin:f.native.origin});
    f.conversation=f.c.createConversation().conversationId;
    const text=key=>uiText(locale,key);let h,original,before,requests,reviewed=0;
    const choices=[text('repository.menu.mergeTargets'),'P · owner/repo','Prepare first PR merge',
        (_title,rows)=>rows.find(row=>row.includes(f.workId)),(_title,rows)=>rows.find(row=>row.includes(f.branchOperationId)),
        'Prepare this original PR merge',
        (title,rows)=>{
            reviewed++;assert.ok(title.includes(original.operationId)&&title.includes(text('merge.record.awaitOwner')));
            return rows[0];
        },'Back',text('repository.menu.close')];
    h=readCommand(f,choices,[credential],{uiLocale:()=>locale,acceptReviewPages:true,
        show:async(title,body,primary)=>{
            if(title===text('merge.firstOutcomeTitle')){
                original=f.c.listMerges({workId:f.workId}).operations[0];
                assert.equal(original.state,'RETAINED');assert.ok(body.includes(original.operationId));
                assert.ok(body.includes(text('merge.record.awaitOwner'))&&body.includes('https://github.com/owner/repo/pull/12'));
                assert.equal(primary.label,text('merge.firstOutcomeOpen'));
                before=snapshot(f.c);requests=f.native.requests.length;
            }
            await primary?.run();
        },execute:(command,target,context)=>new HostCommands(h.ui.commands).execute(command,target,context),
    });
    try{
        assert.equal(await h.run(),'completed');assert.equal(choices.length,0);assert.equal(reviewed,1);
        assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);
        f.native.pass();
    }finally{await h.ui.close();}
});

test('PR discovery filters before pagination and binds cursors to the original work while retaining unavailable records',async t=>{
    const f=await subject(t);f.grant();const original=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
    const other=await f.c.beginChange({projectId:'P',request:'Unrelated maintainer work'});
    const row=f.c.store.one('SELECT * FROM effect_operations WHERE id=?',original.operationId);
    for(let n=0;n<30;n++)f.c.store.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)','foreign-'+n,other.workId,row.target,row.grant_id,row.phase,row.data);
    f.c.store.run('INSERT INTO effect_operations VALUES(?,?,?,?,?,?)','unavailable-same-work',f.workId,row.target,row.grant_id,'RESERVED','{broken');
    const before=snapshot(f.c),requests=f.native.requests.length;
    const branch=f.c.inspectRetainedMerge(f.branchOperationId);
    assert.equal(branch.state,'UNAVAILABLE');assert.equal(branch.workId,undefined);assert.equal(branch.targetId,undefined);
    const page=f.c.listMerges({workId:f.workId,limit:1});
    assert.deepEqual(page.operations.map(row=>[row.operationId,row.state]),[['unavailable-same-work','UNAVAILABLE']]);
    assert.equal(page.nextCursor,'unavailable-same-work');
    const older=f.c.listMerges({workId:f.workId,limit:1,before:page.nextCursor});
    assert.deepEqual(older.operations.map(row=>row.operationId),[original.operationId]);assert.equal(older.nextCursor,null);
    assert.throws(()=>f.c.listMerges({workId:other.workId,before:page.nextCursor}),/cursor/);
    assert.throws(()=>f.c.listMerges({workId:f.workId,before:'foreign-29'}),/cursor/);
    assert.equal(snapshot(f.c),before);assert.equal(f.native.requests.length,requests);f.native.pass();
});

for(const locale of ['en','ko'])for(const unavailable of [false,true])test('held result reopens only its own PR history and returns to the same result without credentials · '+locale+' · unavailable='+unavailable,async t=>{
    const f=await subject(t);f.grant();const original=await f.c.prepareOwnerMerge(f.workId,f.targetId,f.branchOperationId);
    const cid=f.c.createConversation().conversationId,draft='Keep follow-up 한국어';
    if(unavailable)f.c.store.run('UPDATE effect_operations SET data=? WHERE id=?','{broken',original.operationId);
    f.c.setDraft({conversationId:cid,expectedRevision:0,text:draft});
    const inspect=f.c.inspectChangeResult.bind(f.c);f.c.inspectChangeResult=(...args)=>({...inspect(...args),reviewReady:false});
    const before=snapshot(f.c),requests=f.native.requests.length,text=(key,args)=>uiText(locale,key,args);
    let viewed=0,lists=0,records=0,details=0,commands;
    const repo=repositoryCommands({controller:f.c,isCurrent:()=>true,uiLocale:()=>locale,notice:()=>assert.fail('History changed work'),
        input:async()=>assert.fail('History requested credentials'),show:async(title,body,primary)=>{
            assert.equal(unavailable,true);details++;assert.equal(title,text('merge.record.unavailable'));
            assert.ok(body.includes(original.operationId)&&body.includes(f.workId));assert.equal(primary,undefined);
        },
        choose:async(title,rows)=>{
            if(title.includes(text('merge.record.workScope',{id:f.workId}))){
                lists++;assert.ok(rows.some(row=>row.includes(original.operationId)));
                return lists===1?rows.find(row=>row.includes(original.operationId)):text('merge.record.back');
            }
            records++;assert.ok(title.includes(original.operationId));return rows[0];
        },execute:(command,target,context)=>commands.execute(command,target,context),
    });
    commands=new HostCommands([...repo.commands,...changeCommands({controller:f.c,isCurrent:()=>true,locale:()=>locale,
        show:async(_title,body,primary)=>{
            assert.ok(body.includes(text('result.mergeHistory')));
            if(++viewed===1)await primary.run();
        },choose:async(_title,rows)=>{assert.ok(rows.includes(text('result.mergeHistory')));return text('result.mergeHistory');},
        execute:(command,target,context)=>commands.execute(command,target,context),
    })]);
    try{
        assert.equal(await commands.execute('/result '+f.workId,cid),'completed');
        assert.equal(viewed,2);assert.equal(lists,2);assert.equal(records,unavailable?0:1);assert.equal(details,unavailable?1:0);
        assert.equal(f.c.inspectConversation(cid).draft.text,draft);assert.equal(snapshot(f.c),before);
        assert.equal(f.native.requests.length,requests);assert.equal(f.native.puts(),0);f.native.pass();
    }finally{await repo.close();}
});
