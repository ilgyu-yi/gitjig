import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {parseInvocation, startupMode} from '../../dist/cli/arguments.js';

test('development policy commands use supported parser routes without model startup',()=>{
    for(const command of ['allowance','configure-allowance']) {
        assert.equal(parseInvocation(['change',command,'--home','/private/unused','--work','W']).command,'change '+command);
        assert.equal(startupMode('change '+command),'none');
    }
    assert.throws(()=>parseInvocation(['change','allowance','inspect','--work','W']),/Unexpected|option|argument/i);
});

test('owner cycle policy reaches the real CLI, preserves usage and refuses a stale review', {timeout:20000}, async t => {
    const root=await temporaryDirectory('cli-development-allowance'),home=path.join(root,'home'),project=path.join(root,'project');
    let passed=false;
    t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained allowance CLI: '+root);});
    await fs.mkdir(project);await fs.writeFile(path.join(project,'file.txt'),'Original development source\n');
    const execute=promisify(execFile),entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js');
    const run=async(...args)=>JSON.parse((await execute(process.execPath,[entry,...args,'--home',home],{
        timeout:5000,env:{...process.env,HOME:root,TMPDIR:root,NODE_OPTIONS:'',NODE_PATH:''},
    })).stdout);
    for(const name of ['allowance','configure-allowance']){
        assert.equal(parseInvocation(['change',name,'--work','original']).command,'change '+name);
        assert.equal(startupMode('change '+name),'none');
    }
    await run('project','register','--id','P','--root',project);
    const initial=await run('change','prepare','--project','P','--message','Keep this original task and its usage');
    const id=initial.workId,before=await run('change','allowance','--work',id);
    const settings=await run('settings','inspect');
    assert.equal(before.allowance.format,'development-episodes-v1');
    assert.deepEqual(before.allowance.development,{used:0,limit:1});
    assert.equal(before.policy.baseRepairs,settings.operationalDefaults.baseRepairs.value);
    assert.equal(before.policy.technicalReentries,settings.operationalDefaults.technicalReentries.value);
    assert.equal(before.policy.conditionalRepairs,1);
    assert.match(before.fingerprint,/^[a-f0-9]{64}$/u);
    assert.equal(before.allowance.cost,'unavailable');
    assert.equal(before.allowance.modelDiagnosis,'disabled');
    const configure=(fingerprint,repairs='3')=>run('change','configure-allowance','--work',id,'--fingerprint',fingerprint,
        '--reason','Owner explicitly selected finite repair allowance','--base-repairs',repairs,'--conditional-repairs','1','--technical-reentries','2');
    const applied=await configure(before.fingerprint);
    assert.deepEqual(applied.execution,initial.execution);
    assert.deepEqual(applied.resolution,initial.resolution);
    assert.equal(applied.candidateVersion,null);
    const after=await run('change','allowance','--work',id);
    assert.equal(after.policy.baseRepairs,3);
    assert.notEqual(after.fingerprint,before.fingerprint);
    assert.deepEqual(after.allowance.development,before.allowance.development);
    await assert.rejects(configure(before.fingerprint),/changed|settled|inspect again/i);
    assert.deepEqual(await run('change','allowance','--work',id),after,'Cold inspection and a stale change cannot dispatch or mutate the policy');
    await configure(after.fingerprint,'1001');
    assert.equal((await run('change','allowance','--work',id)).policy.baseRepairs,1001);
    const current=await run('change','allowance','--work',id);
    await assert.rejects(configure(current.fingerprint,'9007199254740992'),/safe|integer/i);
    assert.deepEqual(await run('change','allowance','--work',id),current);
    const detail=await run('change','inspect','--work',id);
    assert.deepEqual(detail.launches,[]);
    assert.deepEqual(detail.execution,initial.execution);
    assert.deepEqual(detail.resolution,initial.resolution);
    passed=true;
});

test('cold management CLI keeps unowned producer settlement uncertain and refuses policy writes', {timeout:20000}, async t=>{
    const root=await temporaryDirectory('cli-unconfirmed-development'),home=path.join(root,'home'),project=path.join(root,'project');
    let passed=false,db;
    t.after(async()=>{db?.close();if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained cold settlement CLI: '+root);});
    await fs.mkdir(project);await fs.writeFile(path.join(project,'file.txt'),'Original retained source\n');
    const execute=promisify(execFile),entry=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js');
    const cli=async(...args)=>JSON.parse((await execute(process.execPath,[entry,...args,'--home',home],{timeout:5000,
        env:{...process.env,HOME:root,TMPDIR:root,NODE_OPTIONS:'',NODE_PATH:''}})).stdout);
    await cli('project','register','--id','P','--root',project);
    const initial=await cli('change','prepare','--project','P','--message','Inspect this exact original without recovering it');
    const id=initial.workId;db=new DatabaseSync(path.join(home,'state/controller.sqlite'));
    const tables=['works','sources','change_state','change_versions','runs','role_launches','budgets','observations','obligations'];
    const snapshot=()=>JSON.stringify(Object.fromEntries(tables.map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()])));
    const owner=db.prepare('SELECT * FROM works WHERE id=?').get(id);
    db.prepare("UPDATE change_state SET phase='PLANNING' WHERE work=?").run(id);
    // Controlled persisted metadata only: no native execution or cleanup is
    // claimed. A different/dead owner must not look quiescent to this CLI.
    for(const [phase,reservation,pendingRole] of [['CREATED','reserved',false],['RUNNING','reserved',false],
        ['CLEANING','consumed',false],['SETTLED','reserved',false],['INTERRUPTED','reserved',false],['SETTLED','consumed',true]]){
        const run=randomUUID(),launch=randomUUID();
        db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run(run,id,owner.epoch,owner.generation,phase,
            path.join(root,'controlled-staging-'+run),reservation,JSON.stringify({kind:'governed-role',role:'planner',launchId:launch,cleanup:phase==='SETTLED'?'removed':null}));
        if(pendingRole)db.prepare('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)').run(launch,id,run,'planner',owner.epoch,'RUNNING','none',JSON.stringify({stage:'planning',inputVersions:{base:initial.baseVersion,candidate:null,plan:null,verification:null}}));
        db.prepare("UPDATE budgets SET reserved=? WHERE lineage=? AND kind='execution'").run(reservation==='reserved'?1:0,owner.lineage);
        const before=snapshot(),view=await cli('change','allowance','--work',id);
        assert.equal(view.allowance.activity,'unconfirmed',phase);
        assert.equal(view.allowance.status,'held');assert.match(view.allowance.hold,/unconfirmed/i);
        assert.equal(view.busy,false);assert.equal(view.canConfigure,false);
        assert.match(view.allowance.nextAction,new RegExp('/work '+id));
        await assert.rejects(cli('change','configure-allowance','--work',id,'--fingerprint',view.fingerprint,
            '--reason','A fresh read cannot authorize unsettled policy mutation','--base-repairs','3',
            '--conditional-repairs','1','--technical-reentries','2'),/settled|inspect again|changed/i);
        const detail=await cli('change','inspect','--work',id);
        assert.equal(detail.state,'ACTIVE');assert.equal(detail.recordedPhase,'PLANNING');assert.equal(detail.phase,'BLOCKED');
        assert.equal(detail.developmentAllowance.activity,'unconfirmed');assert.match(detail.nextAction,/original execution ownership and cleanup/i);
        assert.equal(snapshot(),before,'Inspection and refused mutation preserve original runs, sources, counters and recorded phase');
        db.prepare("UPDATE runs SET phase='INTERRUPTED',reservation='consumed',data=json_set(data,'$.cleanup','removed') WHERE id=?").run(run);
        if(pendingRole)db.prepare("UPDATE role_launches SET status='INTERRUPTED' WHERE id=?").run(launch);
        db.prepare("UPDATE budgets SET reserved=0,consumed=consumed+1 WHERE lineage=? AND kind='execution'").run(owner.lineage);
        const settled=await cli('change','allowance','--work',id);
        assert.equal(settled.allowance.activity,'idle');assert.equal(settled.canConfigure,true);
        assert.notEqual(settled.fingerprint,view.fingerprint);
    }
    passed=true;
});
