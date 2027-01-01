import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fixture,git} from '../controller/local-evidence-fixture.mjs';
import {ApplicationLocalConventions,recommendedLocalConventions} from '../../dist/app/local-conventions.js';
const execute=promisify(execFile);
const cliEntry=process.env.GITJIG_TEST_CLI_ENTRY??'dist/cli/entry.js';

test('Korean terminal records once, preserves a draft on Back and audits the native commit after reopening',{timeout:35000},async t=>{
 const f=await fixture(t,undefined,'sha1',false,false);
 const messageFile=path.join(f.root,'message'),secret='Private candidate message';
 await fs.writeFile(messageFile,secret+'\n',{mode:0o600});
 new ApplicationLocalConventions(f.controller).set('p',0,recommendedLocalConventions());
 const {conversationId}=f.controller.createConversation({projectId:'p'}),draft='KEEP_KO_DRAFT';
 f.controller.setConversationLanguage({conversationId,expectedGeneration:0,expectedRevision:0,replyLanguage:'ko'});
 f.controller.setDraft({conversationId,expectedRevision:0,text:draft});
 await f.controller.close();
 const queries=[{sql:'SELECT COUNT(*) FROM runs',rows:[[1]]},
  {sql:"SELECT consumed,reserved FROM budgets WHERE kind='execution'",rows:[[1,0]]}];
 const terminal=async(name,actions)=>{
  const file=path.join(f.root,name+'.json'),output=file+'.terminal';
  const steps=[[draft,'\x07/'],['gitjig 명령 검색','/local\r'],...actions,['로컬 개발','닫기\r'],[draft,'\x07q']]
   .map(([wait,send])=>({wait,send,assertDraft:draft,expectedSelected:conversationId,queries}));
  await fs.writeFile(file,JSON.stringify({
   command:[process.execPath,...(process.env.GITJIG_UI_MODULE_GUARD?['--import',process.env.GITJIG_UI_MODULE_GUARD]:[]),
    '--import','./tests/ui/local-no-execution.mjs',cliEntry,'conversation','ui','--home',f.home,'--conversation',conversationId],
   env:{HOME:f.root,GITJIG_HOME:f.home,TMPDIR:f.root,PATH:path.dirname(process.execPath),GITJIG_LOCAL_GIT_BINARY:git,TERM:'xterm-256color',LANG:'C.UTF-8'},
   steps,timeoutSeconds:12,noForceKill:true,expectedInputs:0,database:path.join(f.home,'state/controller.sqlite'),output
  }));
  const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:15500})).stdout);
  assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
  const log=await fs.readFile(output,'utf8');
  assert.ok(!log.includes(secret));
  assert.doesNotMatch(log,/Review exact candidate|Explicit candidate recording|Review historical commit audit|Audit selected commit/);
  return log;
 };
 const trusted=['신뢰할 Git 실행 파일','\x15'+git+'\r'],check='원래 로컬 검사 · DELIVERED';
 const record=[[check,'정확한 커밋 후보 기록\r'],trusted,['내 소유의 커밋 메시지 파일','\x15'+messageFile+'\r']];
 const head=await f.native('rev-parse','HEAD');
 await terminal('record',[
  ['로컬 개발','보존된 로컬 검사\r'],['보존된 로컬 검사 · p','fixture-command\r'],
  ...record,['기록할 커밋 후보 검토','\x1b'],
  ...record,['후보 기록 확인 열기','\r'],['기록하지 않고 뒤로','\r'],
  ...record,['후보 기록 확인 열기','\r'],['커밋 후보 기록 확인','검토한 후보 기록\r'],
  ['후보 기록 완료','\x1b'],[check,'뒤로\r'],['보존된 로컬 검사 · p','뒤로\r'],
 ]);
 assert.equal(await f.native('rev-parse','HEAD'),head);
 const folder=path.join(f.home,'local-candidates'),files=await fs.readdir(folder);
 assert.equal(files.length,1);
 const receipt=path.join(folder,files[0]),before=await fs.readFile(receipt),{id}=JSON.parse(before);
 await f.native('commit','-m','Different native message');
 const oid=(await f.native('rev-parse','HEAD')).trim(),candidate=['원래 후보',id];
 const audit=[[candidate,'Git 커밋 대조\r'],trusted,['대조할 Git 커밋 참조','\x15'+oid+'\r']];
 const output=await terminal('audit',[
  ['로컬 개발','보관된 후보와 커밋 대조\r'],['보존된 후보 · p',id+'\r'],
  ...audit,['커밋 대조 확인 열기','\r'],['대조하지 않고 뒤로','\r'],
  ...audit,['커밋 대조 확인 열기','\r'],['Git 커밋 대조 확인','선택한 커밋 대조\r'],
  [['기록된 후보와 Git 커밋 대조 · MISMATCH',oid],'\x1b'],[candidate,'뒤로\r'],['보존된 후보 · p','뒤로\r'],
 ]);
 assert.match(output,/커밋은 그대로 유지됩니다/);
 assert.equal((await f.native('rev-parse','HEAD')).trim(),oid);
 assert.deepEqual(await fs.readFile(receipt),before);
 f.accept();
});

test('local tools inspect original check and candidate history after the worktree moves', {timeout:14000}, async t => {
    const f = await fixture(t,undefined,'sha1',false,false), messageFile = path.join(f.root,'message'), file = path.join(f.root,'offline-terminal.json');
    await fs.writeFile(messageFile,'Keep the original receipt\n',{mode:0o600});
    new ApplicationLocalConventions(f.controller).set('p',0,recommendedLocalConventions());
    const {candidate:{id}} = await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile});
    const cid = f.controller.createConversation({projectId:'p'}).conversationId, draft = '/local';
    f.controller.setDraft({conversationId:cid,expectedRevision:0,text:draft});
    await f.controller.close();
    const moved = f.source+'-moved';
    await fs.rename(f.source,moved);
    const checks = [
        {sql:'SELECT state FROM works WHERE id=?',params:['w'],rows:[['DELIVERED']]},
        {sql:'SELECT consumed,reserved FROM budgets WHERE kind=?',params:['execution'],rows:[[1,0]]},
        {sql:'SELECT COUNT(*) FROM runs',rows:[[1]]},
    ];
    const step = (wait,send) => ({wait,send,assertDraft:draft,expectedSelected:cid,queries:checks});
    const stages = [
        step(draft,'\x1b\r'),
        step('Project folder unavailable','Retained local checks\r'),
        step('Retained local checks ·','fixture-command\r'),
        step('Original local check · DELIVERED','Inspect original result and output\r'),
        step('Original local check result and output','\x1b'),
        step('Original local check · DELIVERED','Back\r'),
        step('Retained local checks ·','Back\r'),
        step('Project folder unavailable','Retained candidates\r'),
        step('Retained candidates · p','Candidate\r'),
        step(['Original candidate',id],'Inspect check used for this candidate\r'),
        step('Original candidate check and output','\x1b'),
        step(['Original candidate',id],'Back\r'),
        step('Retained candidates · p','Back\r'),
        step('Project folder unavailable','Close\r'),
        step('Command cancelled · draft kept','\x07q'),
    ];
    const output = file+'.terminal';
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import','./tests/ui/local-no-execution.mjs','dist/cli/entry.js',
        'conversation','ui','--home',f.home,'--conversation',cid],env:{HOME:f.root,GITJIG_HOME:f.home,TMPDIR:f.root,PATH:path.dirname(process.execPath),TERM:'xterm-256color',LANG:'C.UTF-8'},
        steps:stages,timeoutSeconds:8,noForceKill:true,expectedInputs:0,database:path.join(f.home,'state/controller.sqlite'),output}));
    const result = JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,stages.length,true]);
    assert.doesNotMatch(await fs.readFile(output,'utf8'),/Resume original check|Audit native commit|Run new isolated check/);
    assert.equal(await fs.readFile(path.join(moved,'answer'),'utf8'),'good');
    f.accept();
});

test('candidate receipt changes keep the terminal in local history without auditing stale evidence', {timeout:14000}, async t => {
    const f = await fixture(t,undefined,'sha1',false,false), messageFile = path.join(f.root,'message');
    await fs.writeFile(messageFile,'Preserve original evidence\n',{mode:0o600});
    new ApplicationLocalConventions(f.controller).set('p',0,recommendedLocalConventions());
    const {candidate:{id}} = await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile});
    const cid = f.controller.createConversation({projectId:'p'}).conversationId;
    f.controller.setDraft({conversationId:cid,expectedRevision:0,text:'/local'});
    await f.controller.close();
    const file = path.join(f.root,'drift-terminal.json'), output = file+'.terminal';
    const receipt = path.join(f.home,'local-candidates',id+'.json');
    const listed = path.join(f.root,'listed'), opened = path.join(f.root,'opened');
    const title = 'Retained candidates · p', candidate = ['Original candidate',id];
    const changed = 'Unavailable original candidate';
    const step = (wait,send) => ({wait,send,assertDraft:'/local',expectedSelected:cid,queries:[
        {sql:'SELECT COUNT(*) FROM runs',rows:[[1]]},
        {sql:"SELECT consumed,reserved FROM budgets WHERE kind='execution'",rows:[[1,0]]},
    ]});
    const steps = [
        step('/local','\x1b\r'),
        step('Local development','Retained candidates and commit audit\r'),
        {...step(title,'Candidate\r'),waitFiles:[{path:listed,value:'changed'}]},
        step(changed,'\x1b'),
        step(title,'Candidate\r'),
        {...step(candidate,'Audit native commit\r'),waitFiles:[{path:opened,value:'changed'}]},
        step(changed,'\x1b'),
        step('Unavailable candidate · '+id,'\x1b'),
        step('Local development','Close\r'),
        step('Command cancelled · draft kept','\x07q'),
    ];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import','./tests/ui/local-no-execution.mjs','dist/cli/entry.js',
        'conversation','ui','--home',f.home,'--conversation',cid],env:{HOME:f.root,GITJIG_HOME:f.home,TMPDIR:f.root,PATH:path.dirname(process.execPath),TERM:'xterm-256color',LANG:'C.UTF-8'},
        steps,timeoutSeconds:8,noForceKill:true,expectedInputs:0,database:path.join(f.home,'state/controller.sqlite'),output}));
    const changeAfter = async (marker, fence, change) => {
        const limit = Date.now()+6500;
        while (Date.now()<limit) {
            if ((await fs.readFile(output,'utf8').catch(()=> '')).includes(marker)) {
                await change();
                await fs.writeFile(fence,'changed');
                return;
            }
            await new Promise(resolve=>setTimeout(resolve,15));
        }
        assert.fail('Controlled receipt change did not reach '+marker);
    };
    const [terminal] = await Promise.all([
        execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000}),
        (async()=>{
            await changeAfter(title,listed,()=>fs.appendFile(receipt,'\n'));
            await changeAfter(candidate[0],opened,()=>fs.writeFile(receipt,'{malformed receipt',{mode:0o600}));
        })(),
    ]);
    const result = JSON.parse(terminal.stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    const log = await fs.readFile(output,'utf8');
    assert.doesNotMatch(log,/Trusted Git executable|Explicit commit audit/);
    assert.ok(log.includes('Retained candidate changed since it was shown'));
    f.accept();
});

test('original model-free terminal discovers a retained candidate and audits a real native commit with synthetic prior check evidence',{timeout:15000},async t=>{
 const f=await fixture(t),messageFile=path.join(f.root,'message'),file=path.join(f.root,'audit-terminal.json');await fs.writeFile(messageFile,'Implement correspondence\n',{mode:0o600});new ApplicationLocalConventions(f.controller).set('p',0,recommendedLocalConventions());const receipt=await f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile});await f.native('commit','--cleanup=verbatim','-F',messageFile);const oid=await f.native('rev-parse','HEAD');await f.controller.close();
 await f.native('tag','release','HEAD');
 await f.native('branch','release','HEAD^');
 // The branch's previous tip differs from the previous checkout at the same commit.
 await f.native('switch','-c','aside');
 await f.native('switch','feat/evidence');
 const previous=(await f.native('rev-parse','@{1}')).trim();
 assert.notEqual(previous,oid.trim());
 assert.equal(await f.native('rev-parse','HEAD@{1}'),oid);
 const original=['Original candidate',receipt.candidate.id];
 const originalCheck=['Original local check · DELIVERED','w'];
 const correction='Enter one line without control characters or line separators.';
 const malformed=value=>'\x1b[200~'+value+'\u0085tail\x1b[201~\r';
 const custody=[{sql:'SELECT consumed,reserved FROM budgets WHERE kind=?',params:['execution'],rows:[[1,0]]},{sql:'SELECT COUNT(*) FROM runs',rows:[[1]]}];
 const auditFields=[{wait:original,send:'Audit native commit\r'},
  {wait:'Trusted Git executable',send:'\x15'+git+'\r'},
  {wait:'Explicit native commit reference',send:'\x15HEAD\r'}];
 const steps=[
  {wait:'Model: not selected',send:'/project p\x1b\r'},
  {wait:'Project selected: p',queries:[{sql:'SELECT draft FROM conversation_views',rows:[['']]}],send:'/local\x1b\r'},
  {wait:'Local development',send:'Retained local checks\r'},
  {wait:'Retained local checks',send:'fixture-command\r'},
  {wait:originalCheck,send:'Record exact commit candidate\r'},
  {wait:'Trusted Git executable',send:'\x15'+malformed(git)},
  {wait:correction,queries:custody,assertDraft:'/local',send:'\x1b'},
  {wait:originalCheck,send:'Record exact commit candidate\r'},
  {wait:['Trusted Git executable','/usr/bin/git'],send:git+'\r'},
  {wait:'Owned exact commit message file',send:malformed(messageFile)},
  {wait:correction,queries:custody,assertDraft:'/local',send:'missing-relative-message\r'},
  {wait:'Enter an absolute path.',queries:custody,send:'\x15'+path.join(f.root,'missing-message')+'\r'},
  {wait:'Commit message file is unavailable or unreadable',queries:custody,assertDraft:'/local',send:'\x15'+messageFile+'\r'},
  {wait:'Open recording confirmation',queries:custody,send:'\r'},
  {wait:'Explicit candidate recording',queries:custody,send:'Back without recording\r'},
  {wait:originalCheck,send:'Back\r'},
  {wait:'Retained local checks',send:'Back\r'},
  {wait:'Local development',send:'Retained candidates and commit audit\r'},
  {wait:'Retained candidates',send:'Candidate\r'},
  {wait:original,send:'Inspect original candidate\r'},
  {wait:'Original candidate · historical preparation',send:'\x1b'},
  {wait:original,send:'Inspect check used for this candidate\r'},
  {wait:'Original candidate check and output',send:'\x1b'},
  {wait:original,send:'Audit native commit\r'},
  {wait:'Trusted Git executable',send:'\x1b'},
  {wait:original,send:'Audit native commit\r'},
  {wait:['Trusted Git executable',git],send:'\r'},
  {wait:['Explicit native commit reference','HEAD'],send:'@{1}\r'},
  {wait:['Open audit confirmation','"@{1}"'],queries:custody,send:'\r'},
  {wait:'Explicit commit audit',send:'Audit selected commit\r'},
  {wait:['Historical native commit correspondence · MISMATCH',previous],queries:custody,send:'\x1b'},
  {wait:original,send:'Audit native commit\r'},
  {wait:'Trusted Git executable',send:'\x15'+git+'\r'},
  {wait:['Explicit native commit reference','@{1}'],send:'\x15\r'},
  {wait:'Enter a commit reference',queries:custody,assertDraft:'/local',send:malformed('HEAD')},
  {wait:correction,queries:custody,send:'HEAD\r'},
  {wait:'Open audit confirmation',send:'\x1b'},
  ...auditFields,
  {wait:'Open audit confirmation',send:'\r'},
  {wait:'Explicit commit audit',send:'Back without audit\r'},
  {wait:original,send:'Audit native commit\r'},
  {wait:'Trusted Git executable',send:'\x15'+git+'\r'},
  {wait:'Explicit native commit reference',send:'\x15no-such-local-branch\r'},
  {wait:'Open audit confirmation',queries:custody,send:'\r'},
  {wait:'Explicit commit audit',send:'Audit selected commit\r'},
  {wait:'Git could not resolve this commit',assertDraft:'/local',queries:custody,send:'\x15release\r'},
  {wait:'Open audit confirmation',queries:custody,send:'\r'},
  {wait:'Explicit commit audit',send:'Audit selected commit\r'},
  {wait:'Git found an ambiguous name',assertDraft:'/local',queries:custody,send:'\x15refs/tags/release\r'},
  {wait:'Open audit confirmation',send:'\r'},
  {wait:'Explicit commit audit',send:'Audit selected commit\r'},
  {wait:'Historical native commit correspondence · MATCH',queries:[{sql:'SELECT consumed,reserved FROM budgets WHERE kind=?',params:['execution'],rows:[[1,0]]},{sql:'SELECT COUNT(*) FROM runs',rows:[[1]]}],send:'\r'},
  {wait:'This is the recorded check used for the candidate',send:'\x1b'},
  {wait:original,send:'Back\r'},
  {wait:'Retained candidates',send:'Back\r'},
  {wait:'Local development',send:'Close\r'},
  {wait:'INPUT',assertDraft:'/local',send:'\x07q'},
 ];
 const env={...process.env,HOME:f.root,GITJIG_HOME:f.home,GITJIG_LOCAL_GIT_BINARY:git,TMPDIR:f.root,PATH:path.dirname(process.execPath),TERM:'xterm-256color',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:''};await fs.writeFile(file,JSON.stringify({command:[process.execPath,...(process.env.GITJIG_UI_MODULE_GUARD?['--import',process.env.GITJIG_UI_MODULE_GUARD]:[]),'--import','./tests/ui/local-no-execution.mjs',cliEntry],env,steps,timeoutSeconds:9,expectedInputs:0,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',gracefulShutdownSeconds:3}));
 try{const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,0);assert.equal(result.stages,steps.length);assert.equal(result.terminalRestored,true);const output=await fs.readFile(file+'.terminal','utf8');assert.match(output,/Historical native commit correspondence · MATCH/);assert.match(output,new RegExp(receipt.candidate.id));assert.equal(await f.native('rev-parse','HEAD'),oid);assert.deepEqual(await fs.readdir(path.join(f.home,'local-candidates')),[receipt.candidate.id+'.json']);f.accept();}catch(error){t.diagnostic((await fs.readFile(file+'.terminal','utf8').catch(()=> '')).slice(-10000));throw error;}
});

test('Esc during local reads returns to the exact original action without changing check or candidate history', {timeout:18000}, async t => {
    const f = await fixture(t), messageFile = path.join(f.root, 'message'), file = path.join(f.root, 'stop-terminal.json');
    await fs.writeFile(messageFile, 'Implement correspondence\n', {mode:0o600});
    new ApplicationLocalConventions(f.controller).set('p', 0, recommendedLocalConventions());
    const {candidate:{id}} = await f.controller.localCommitCandidate({projectId:'p', workId:'w', gitBinary:git, messageFile});
    await f.controller.close();
    const folder = path.join(f.home, 'local-candidates');
    const receipt = await fs.readFile(path.join(folder, id + '.json'));
    // Block each test Git process on a private FIFO. Send Esc only when
    // that process has started and the relevant interrupt hint is visible.
    const held = path.join(f.root, 'held-read'), marker = held + '.marker', fifo = held + '.fifo';
    const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
    await execute('/usr/bin/mkfifo', [fifo]);
    await fs.writeFile(held, '#!/bin/sh\necho $$ >> ' + quote(held+'.pid') + '\necho active >> ' + quote(marker) +
        '\nexec /bin/cat < ' + quote(fifo) + '\n', {mode:0o700});
    const fields = {wait:'Trusted Git executable',send:'\x15'+held+'\r'};
    const original = ['Original candidate',id], check = ['Original local check · DELIVERED','w'];
    let started = 0;
    const cancel = (wait = 'Esc requests cancellation') => ({ wait, send:'\x1b',
        waitFiles:[{path:marker,value:'active\n'.repeat(++started)}], assertDraft:'/local', queries:[
            {sql:'SELECT consumed,reserved FROM budgets WHERE kind=?',params:['execution'],rows:[[1,0]]},
            {sql:'SELECT COUNT(*) FROM runs',rows:[[1]]}
        ] });
    const steps = [
        {wait:'Model: not selected',send:'/project p\x1b\r'},
        {wait:'Project selected: p',send:'/local\x1b\r'},
        {wait:'Local development',send:'Inspect Git changes\r'},fields,cancel('Esc stops this read'),
        {wait:'Local development',send:'Prepare staged change\r'},fields,
        {wait:'Owned UTF-8 commit message file',send:messageFile+'\r'},cancel('Esc stops this read'),
        {wait:'Local development',send:'Retained local checks\r'},
        {wait:'Retained local checks',send:'fixture-command\r'},
        {wait:check,send:'Inspect current check correspondence\r'},fields,cancel(),
        {wait:check,send:'Record exact commit candidate\r'},fields,
        {wait:'Owned exact commit message file',send:messageFile+'\r'},
        {wait:'Open recording confirmation',send:'\r'},
        {wait:'Explicit candidate recording',send:'Record exact candidate\r'},cancel(),
        {wait:check,send:'Back\r'},{wait:'Retained local checks',send:'Back\r'},
        {wait:'Local development',send:'Retained candidates and commit audit\r'},
        {wait:'Retained candidates',send:'Candidate\r'},
        {wait:original,send:'Audit native commit\r'},fields,
        {wait:'Explicit native commit reference',send:'\r'},
        {wait:'Open audit confirmation',send:'\r'},
        {wait:'Explicit commit audit',send:'Audit selected commit\r'},cancel(),
        {wait:original,send:'Back\r'}, {wait:'Retained candidates',send:'Back\r'},
        {wait:'Local development',send:'Close\r'},{wait:'INPUT',assertDraft:'/local',send:'\x07q'}
    ];
    const env = { ...process.env, HOME:f.root, GITJIG_HOME:f.home, GITJIG_LOCAL_GIT_BINARY:held, TMPDIR:f.root,
        PATH:path.dirname(process.execPath), TERM:'xterm-256color', LANG:'C.UTF-8', LC_ALL:'C.UTF-8', NODE_OPTIONS:'', NODE_PATH:'' };
    await fs.writeFile(file, JSON.stringify({
        command:[process.execPath, ...(process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : []),
            '--import', './tests/ui/local-no-execution.mjs', cliEntry],
        env,steps,timeoutSeconds:12,expectedInputs:0,database:path.join(f.home,'state/controller.sqlite'),output:file+'.terminal',noForceKill:true
    }));
    const result = JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:15500})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    const pids = (await fs.readFile(held+'.pid','utf8')).trim().split('\n').map(Number);
    assert.equal(pids.length,started);
    for (const pid of pids) {
        assert.ok(Number.isSafeInteger(pid) && pid > 1);
        assert.throws(() => process.kill(-pid, 0), e => e.code === 'ESRCH');
    }
    assert.deepEqual(await fs.readdir(folder),[id+'.json']);
    assert.deepEqual(await fs.readFile(path.join(folder,id+'.json')), receipt);
    f.accept();
});
