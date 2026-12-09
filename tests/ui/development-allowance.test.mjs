import test from 'node:test';
import assert from 'node:assert/strict';
import {HostCommands} from '../../dist/ui/host-commands.js';
import {changeCommands} from '../../dist/ui/change-commands.js';
import {managedWorld} from './managed-change-fixture.mjs';
import {workLedger} from '../controller/change-registry-fixture.mjs';
import {workCommands} from '../../dist/ui/work-commands.js';
import {uiText} from '../../dist/ui/i18n.js';

for(const choice of ['close','field-cancel','back','apply'])test('original owner allowance review preserves the task · '+choice,async t=>{
    const f=await managedWorld(t),c=f.c,request=await c.beginChange({projectId:'P',request:'Original cycle-policy request'}),id=request.workId;
    const before=workLedger(c),policy=c.inspectChangeDevelopmentAllowance(id),shown=[],questions=[],notices=[],tasks=[];
    const h={controller:c,isCurrent:()=>true,locale:()=> 'ko',
        show:async(title,text,primary)=>{shown.push({title,text});if(choice!=='close')await primary?.run();},
        choose:async(_title,labels)=>labels[choice==='apply'?1:0],
        controls:{input:async(title,value,description)=>{questions.push({title,value,description});return choice==='field-cancel'?undefined:title.includes('이유')?'Owner retained the existing finite policy deliberately.':'';},
            draft:()=>'',notice:text=>notices.push(text),activateSource:async()=>assert.fail('Policy review cannot navigate'),
            launch:()=>tasks.push('unexpected')},
    };
    const result=await new HostCommands(changeCommands(h)).execute('/change allowance '+id,f.cid);
    assert.equal(result,choice==='apply'?'completed':'cancelled');
    assert.ok(shown[0].text.includes('개발 0/1회'));
    assert.ok(shown[0].text.includes('수정 0/'+policy.policy.baseRepairs+'회'));
    assert.ok(shown[0].text.includes('진전 확인 시 추가 1회'));
    assert.ok(shown[0].text.includes('비용: 산정 불가'));
    assert.ok(shown[0].text.includes('/work '+id));
    for(const field of questions)assert.equal(field.value,'','Owner replaces an empty field, rather than appending to a prefilled number');
    assert.deepEqual(tasks,[]);assert.deepEqual(f.calls,[]);
    const after=c.inspectChangeDevelopmentAllowance(id);
    if(choice==='apply'){
        assert.equal(after.allowance.development.used,0);
        assert.notEqual(after.fingerprint,policy.fingerprint);
        assert.deepEqual(c.inspectChange(id).execution,request.execution);
        assert.deepEqual(c.inspectChange(id).resolution,request.resolution);
    }else{
        assert.deepEqual(after,policy);
        assert.deepEqual(workLedger(c),before);
    }
    assert.deepEqual(notices,[]);f.pass();
});

for(const stale of ['draft','policy','navigation'])test('an obsolete allowance form cannot apply · '+stale,async t=>{
    const f=await managedWorld(t),c=f.c,request=await c.beginChange({projectId:'P',request:'Preserve original review authority'}),id=request.workId;
    let current=true,applied=false;
    const original=c.inspectChangeDevelopmentAllowance(id);
    const h={controller:c,isCurrent:()=>current,
        show:async(_title,_text,primary)=>{await primary?.run();},choose:async(_title,labels)=>labels[1],
        controls:{input:async()=>{
            if(stale==='draft')c.setDraft({conversationId:f.cid,expectedRevision:c.inspectConversation(f.cid).draft.revision,text:'A newer owner draft'});
            if(stale==='policy')c.configureChangeDevelopmentAllowance({workId:id,expectedFingerprint:original.fingerprint,
                reason:'A newer owner policy',policy:{...original.policy,baseRepairs:4}});
            if(stale==='navigation')current=false;
            return '';
        },draft:()=>'',notice:()=>{},activateSource:async()=>{},launch:()=>assert.fail('No policy form dispatch')},
    };
    const configure=c.configureChangeDevelopmentAllowance.bind(c);
    c.configureChangeDevelopmentAllowance=options=>{applied=true;return configure(options);};
    await assert.rejects(new HostCommands(changeCommands(h)).execute('/change allowance '+id,f.cid),/changed/i);
    assert.equal(applied,stale==='policy');
    assert.deepEqual(c.inspectChange(id).execution,request.execution);
    assert.deepEqual(c.inspectChange(id).resolution,request.resolution);
    assert.equal(c.inspectChange(id).launches.length,0);
    if(stale==='draft')assert.equal(c.inspectConversation(f.cid).draft.text,'A newer owner draft');
    f.pass();
});

for(const mode of ['stop','stale','settlement','cold-settlement'])test('original work recovery consumes the controlled host allowance view without dispatch · '+mode,async t=>{
    const f=await managedWorld(t),c=f.c,work=await c.beginChange({projectId:'P',request:'Keep the original request while reviewing its episode stop'}),id=work.workId;
    if(mode==='settlement')c.store.run("UPDATE works SET state='UNKNOWN' WHERE id=?",id);
    const inspect=c.inspectChangeDevelopmentAllowance.bind(c);let revision=0;
    // Deliberately controlled read-side status. Backend exhaustion itself is
    // exercised by the separate actual public workflow tests, not fabricated here.
    c.inspectChangeDevelopmentAllowance=subject=>{
        const original=inspect(subject);
        if(subject!==id)return original;
        return {...original,fingerprint:revision.toString().padStart(64,'0'),allowance:{...original.allowance,
            status:mode==='cold-settlement'?'held':'stopped',
            activity:mode==='cold-settlement'?'unconfirmed':original.allowance.activity,
            hold:mode==='cold-settlement'?'Original execution cleanup is unconfirmed':'Development repair episode ceiling exhausted',development:{used:1,limit:1},
            repairs:{used:0,baseLimit:0,conditionalLimit:0,hardLimit:0,conditionalUsed:false}}};
    };
    const before=workLedger(c),menus=[],calls=[];
    const registry=new HostCommands(workCommands({controller:c,isCurrent:()=>true,
        choose:async(title,rows)=>{
            menus.push({title,rows});
            assert.equal(rows.includes(uiText('en','workRecovery.resumeRoute')),false);
            assert.ok(title.includes('Development 1/1'));
            if(mode==='settlement'||mode==='cold-settlement'){
                if(mode==='cold-settlement')assert.match(title,/Execution or cleanup needs reconciliation/);
                assert.equal(rows[1],uiText('en','workRecovery.inspectRoute'));return rows[0];
            }
            assert.equal(rows[1],'Review development and repair allowance');
            if(menus.length===1){if(mode==='stale')revision++;return rows[1];}
            return rows[0];
        },input:async()=>assert.fail('Recovery inspection cannot edit policy directly'),show:async()=>{},notice:()=>{},
        activate:async()=>assert.fail('Inspection cannot replace the selected conversation'),
        execute:async(command,target)=>{calls.push({command,target});return 'cancelled';},
    }));
    assert.equal(await registry.execute('/work '+id,f.cid),'cancelled');
    assert.deepEqual(calls,mode==='stop'?[{command:'/change allowance '+id,target:f.cid}]:[]);
    assert.deepEqual(workLedger(c),before);assert.deepEqual(f.calls,[]);f.pass();
});
