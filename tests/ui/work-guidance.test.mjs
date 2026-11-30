import test from 'node:test';
import assert from 'node:assert/strict';
import {registryWorld,workLedger} from '../controller/change-registry-fixture.mjs';
import {workCommands} from '../../dist/ui/work-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

function inspect(f,target,locale,choose,show=async()=>assert.fail('Navigation opened another result')) {
    return workCommands({controller:f.c,isCurrent:()=>true,locale:()=>locale,choose,
        input:async()=>assert.fail('Navigation opened a write form'),show,
        notice:()=>assert.fail('Navigation changed work'),activate:async()=>assert.fail('Navigation changed conversation'),
        execute:async()=>assert.fail('Navigation dispatched work')})[0].run(target,f.c.createConversation().conversationId);
}
for(const locale of ['en','ko']) test('an older exact family hold stays reachable through nested work controls · '+locale,async t=>{
    const f=await registryWorld(t),id=f.works[0].workId,held=f.works[1].workId;
    // Controlled shared-family membership over actual captured local work records.
    f.c.store.run("UPDATE works SET lineage=?,state='UNKNOWN' WHERE id=?",id,held);
    for(let n=0;n<22;n++) {
        const added=await f.c.beginChange({projectId:'A',request:'Newer retained work '+n});
        f.c.store.run('UPDATE works SET lineage=? WHERE id=?',id,added.workId);
    }
    f.c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'",id);
    const extension=f.c.inspectWorkAllowanceExtension(id);
    assert.equal(extension.unsettled,true);assert.equal(extension.holdingWorkId,held);
    assert.ok(!extension.snapshot.family.workIds.includes(held));
    const before=workLedger(f.c),text=(key,args)=>uiText(locale,key,args);let stage=0;
    await inspect(f,id,locale,async(title,rows)=>{
        stage++;
        if(stage===1) {assert.equal(rows[1],text('workRecovery.inspectSharedWork'));return rows[1];}
        if(stage===2) {assert.ok(title.includes(held));assert.equal(rows[0],text('workRecovery.backToOriginalWork'));return text('workRecovery.more');}
        if(stage===3) {assert.ok(title.includes(held));assert.equal(rows[0],text('workRecovery.backToSummary'));return undefined;}
        if(stage===4) {assert.ok(title.includes(held));return rows[0];}
        assert.equal(stage,5);assert.ok(title.includes(id));return undefined;
    });
    assert.equal(stage,5);assert.deepEqual(workLedger(f.c),before);
});

for(const locale of ['en','ko']) test('a changed family hold witness invalidates the advertised recovery before navigation · '+locale,async t=>{
    const f=await registryWorld(t),id=f.works[0].workId,first=f.works[1].workId,next=f.works[2].workId;
    f.c.store.run('UPDATE works SET lineage=? WHERE id IN (?,?)',id,first,next);
    f.c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?",first);
    f.c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'",id);
    const text=key=>uiText(locale,key);let stage=0,after;
    await inspect(f,id,locale,async(title,rows)=>{
        stage++;
        if(stage===1){
            assert.equal(rows[1],text('workRecovery.inspectSharedWork'));
            f.c.store.tx(()=>{
                f.c.store.run("UPDATE works SET state='ACTIVE' WHERE id=?",first);
                f.c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?",next);
            });
            after=workLedger(f.c);return rows[1];
        }
        if(stage===2){assert.ok(title.includes(id)&&title.includes(text('workRecovery.workChanged')));return text('workRecovery.inspectSharedWork');}
        if(stage===3){assert.ok(title.includes(next));assert.equal(rows[0],text('workRecovery.backToOriginalWork'));return rows[0];}
        assert.equal(stage,4);assert.ok(title.includes(id));return undefined;
    });
    assert.equal(stage,4);assert.deepEqual(workLedger(f.c),after);
});

test('an unattributed shared reservation has no invented blocking work witness',async t=>{
    const f=await registryWorld(t),id=f.works[0].workId;
    f.c.store.run("UPDATE budgets SET reserved=1 WHERE lineage=? AND kind='execution'",id);
    const hold=f.c.inspectWorkAllowanceExtension(id);
    assert.equal(hold.unsettled,true);assert.equal(hold.holdingWorkId,undefined);
});

for(const locale of ['en','ko'])for(const cause of ['reservation','preparation','self'])test('allowance '+cause+' leads to exact hold details without suggesting healthy siblings · '+locale,async t=>{
    const f=await registryWorld(t),id=f.works[0].workId,sibling=f.works[1].workId;
    f.c.store.run('UPDATE works SET lineage=? WHERE id=?',id,sibling);
    f.c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=? AND kind='execution'",id);
    const cid=f.c.createConversation().conversationId;
    if(cause==='reservation')f.c.store.run("UPDATE budgets SET reserved=1 WHERE lineage=? AND kind='execution'",id);
    if(cause==='self')f.c.store.run("UPDATE runs SET phase='SETTLING' WHERE work=?",id);
    if(cause==='preparation'){
        f.c.store.run('UPDATE conversation_state SET work=? WHERE conversation=?',id,cid);
        f.c.managedOperations.set(cid,{});t.after(()=>f.c.managedOperations.delete(cid));
    }
    const original=f.c.inspectWorkAllowanceExtension(id),before=workLedger(f.c);let menus=0,pages=0;
    assert.equal(original.unsettled,true);assert.equal(original.holdingWorkId,cause==='self'?id:undefined);
    await inspect(f,id,locale,async(_title,rows)=>{
        assert.ok(!rows.includes(uiText(locale,'workRecovery.inspectSharedWork')));
        assert.equal(rows[1],uiText(locale,'workRecovery.allowanceDetails'));
        return ++menus===1?rows[1]:undefined;
    },async(title,text)=>{
        pages++;assert.ok(title.includes(uiText(locale,'workRecovery.allowanceHeld')));
        const facts=JSON.parse(text);assert.deepEqual(facts.snapshot,original.snapshot);
        assert.equal(facts.holdingWorkId,original.holdingWorkId);
        assert.equal(facts.explanation,uiText(locale,cause==='self'?'workRecovery.allowanceSelfHold':'workRecovery.allowanceUnattributed',{id,lineage:id}));
    });
    assert.equal(menus,2);assert.equal(pages,1);assert.deepEqual(workLedger(f.c),before);
    f.c.managedOperations.delete(cid);
});

test('a named family hold remains attributable during an unallocated original preparation',async t=>{
    const f=await registryWorld(t),id=f.works[0].workId,held=f.works[1].workId,cid=f.c.createConversation().conversationId;
    f.c.store.run("UPDATE works SET lineage=?,state='UNKNOWN' WHERE id=?",id,held);
    f.c.store.run('UPDATE conversation_state SET work=? WHERE conversation=?',id,cid);
    f.c.managedOperations.set(cid,{});
    try{assert.equal(f.c.inspectWorkAllowanceExtension(id).holdingWorkId,held);}
    finally{f.c.managedOperations.delete(cid);}
});

for(const locale of ['en','ko'])for(const drift of ['settlement','source'])test('closing stale allowance details preserves '+drift+' ownership · '+locale,async t=>{
    const f=await registryWorld(t),id=f.works[0].workId,cid=f.c.createConversation().conversationId;
    f.c.store.run("UPDATE budgets SET lim=consumed,reserved=1 WHERE lineage=? AND kind='execution'",id);
    let menus=0,after;
    const command=workCommands({controller:f.c,isCurrent:()=>true,locale:()=>locale,
        choose:async(title,rows)=>{
            if(++menus===1)return uiText(locale,'workRecovery.allowanceDetails');
            assert.equal(menus,2);assert.ok(title.includes(uiText(locale,'workRecovery.workChanged')));
            assert.equal(rows[1],uiText(locale,'workRecovery.execution'));return undefined;
        },show:async()=>{
            if(drift==='settlement')f.c.store.run("UPDATE budgets SET reserved=0 WHERE lineage=? AND kind='execution'",id);
            else f.c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:'ko'});
            after=workLedger(f.c);
        },input:async()=>assert.fail('Read opened a write'),notice:()=>assert.fail('Read wrote'),activate:async()=>assert.fail('Read navigated'),
        execute:async()=>assert.fail('Read dispatched')})[0];
    if(drift==='source')await assert.rejects(command.run(id,cid),{message:uiText(locale,'workRecovery.sourceChanged')});
    else assert.equal(await command.run(id,cid),'cancelled');
    assert.equal(menus,drift==='source'?1:2);assert.deepEqual(workLedger(f.c),after);
});
