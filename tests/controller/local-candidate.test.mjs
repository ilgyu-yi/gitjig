import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile,execFileSync} from 'node:child_process';
import {localGitEnvironment} from '../helpers/local-git.mjs';
import {promisify} from 'node:util';
import {fixture,git} from './local-evidence-fixture.mjs';
import {ApplicationLocalConventions,recommendedLocalConventions} from '../../dist/app/local-conventions.js';
import {listLocalCandidates} from '../../dist/controller/local-candidate.js';
import {LocalMessageInputUnavailable} from '../../dist/controller/local-preparation.js';
import {localRoster} from '../../dist/controller/local-git.js';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function setup(t,format='sha1',unborn=false,prepare){
 const f=await fixture(t,prepare,format,unborn),messageFile=path.join(f.root,'message');await fs.writeFile(messageFile,'Implement local check\n\nLiteral # body\n',{mode:0o600});
 const conventions=new ApplicationLocalConventions(f.controller);conventions.set('p',0,recommendedLocalConventions());
 const candidate=()=>f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:git,messageFile});
 const audit=(candidateId,commitRef='HEAD')=>f.controller.auditLocalCommit({projectId:'p',candidateId,commitRef,gitBinary:git});
 return {...f,messageFile,conventions,candidate,audit};
}
test('candidate recording allows both file passes while audit only needs Git and metadata', async t => {
    const f = await setup(t);
    const timer = t.mock.method(AbortSignal, 'timeout');
    const {candidate} = await f.candidate();
    const profile = f.controller.listProjects().find(p => p.id === 'p').captureProfile;
    assert.equal(timer.mock.calls[0].arguments[0], Math.min(2147483647, 2 * profile.timeoutMs + 600000));
    await f.native('commit', '--cleanup=verbatim', '-F', f.messageFile);
    timer.mock.resetCalls();
    assert.equal((await f.audit(candidate.id)).status, 'MATCH');
    assert.equal(timer.mock.calls[0].arguments[0], 600000);
    f.accept();
});
test('a tracked deletion staged with intent to add an empty replacement cannot certify a candidate', async t => {
    for (const format of ['sha1', 'sha256']) {
        // The fixture already staged a normal edit and deleted a tracked file.
        // Both native views list the same paths, but disagree about the deletion.
        const f = await setup(t, format, false, async ({source, native}) => {
            await fs.writeFile(path.join(source, 'deleted'), '');
            await native('add', '-N', '--', 'deleted');
        });
        const before = await fs.readFile(path.join(f.source, '.git/index'));
        const unavailable = {code: 'LOCAL_EVIDENCE_UNAVAILABLE', workId: 'w', message: /intent-to-add/, recovery: /staged diff/};
        await assert.rejects(f.candidate(), unavailable);
        await assert.rejects(f.inspect(), unavailable);
        assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
        assert.deepEqual(await fs.readFile(path.join(f.source, '.git/index')), before);
        f.accept();
    }
});

test('healthy native Git commit matches complete index roster for both object formats and historical evidence survives later work/policy',async t=>{
 for(const format of ['sha1','sha256']){
  const f=await setup(t,format),recorded=await f.candidate(),id=recorded.candidate.id;assert.equal(recorded.status,'RECORDED');assert.equal(listLocalCandidates(f.controller,'p').candidates[0].candidateId,id);
  assert.equal(recorded.candidate.index.roster.entries,1);assert.equal(recorded.candidate.messageSha256,hash(await fs.readFile(f.messageFile)));
  await f.native('commit','--cleanup=verbatim','-F',f.messageFile);const commit=(await f.native('rev-parse','HEAD')).trim();
  const actual=await f.audit(id);assert.equal(actual.status,'MATCH',JSON.stringify(actual));assert.equal(actual.actual.oid,commit);assert.deepEqual(Object.values(actual.checks),[true,true,true,true]);assert.match(actual.scope,/unverified Git metadata/);
  f.mutate(db=>{db.prepare("UPDATE works SET state='FAILED',epoch=2,generation=2,current_result=NULL WHERE id='w'").run();});
  f.conventions.set('p',1,{...recommendedLocalConventions(),subjectMaxLength:90});await f.native('checkout','-b','another');
  const historical=await f.audit(id,commit);assert.equal(historical.status,'MATCH');assert.equal(historical.current.work.state,'FAILED');assert.equal(historical.current.policy.matchesOriginal,false);assert.equal(historical.current.branch,'another');assert.equal(historical.expected.index.intendedBranch,'feat/evidence');
  f.mutate(db=>{const data=JSON.parse(db.prepare("SELECT data FROM observations WHERE id='observation'").get().data);db.prepare("UPDATE observations SET data=? WHERE id='observation'").run(JSON.stringify({...data,command:'wrong'}));});
  await assert.rejects(f.audit(id,commit),/bindings disagree|no longer matches/);f.accept();
 }
});
test('historical audit requires the original blobs even after the working tree has moved on',async t=>{
 for(const format of ['sha1','sha256']){
  const f=await setup(t,format),{candidate}=await f.candidate();
  await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
  const commit=(await f.native('rev-parse','HEAD')).trim(),blob=(await f.native('rev-parse','HEAD:answer')).trim();
  await f.native('switch','--orphan','independent');
  await f.native('commit','--allow-empty','-m','Independent history');
  const audit=()=>f.audit(candidate.id,commit);
  assert.equal((await audit()).status,'MATCH');
  const object=oid=>path.join(f.source,'.git','objects',oid.slice(0,2),oid.slice(2));
  const loose=object(blob),held=path.join(f.root,'held-blob');
  const other=(await f.native('rev-parse',commit+'^:answer')).trim();
  await fs.rename(loose,held);
  try{
   await assert.rejects(audit(),/Git inspection failed|blob|object/);
   // A different, valid same-size blob under the original name passes a size-only check.
   await fs.copyFile(object(other),loose);
   await assert.rejects(audit(),/Git inspection failed|blob|object/);
  }finally{await fs.rename(held,loose);}
  await f.native('repack','-a','-d');
  await f.native('prune-packed');
  await assert.rejects(fs.lstat(loose),{code:'ENOENT'});
  assert.equal((await audit()).status,'MATCH');
  f.accept();
 }
});
test('historical audit verifies the last batch of a nested tree including repeated file content',async t=>{
 const f=await setup(t,'sha256',true,async({source,native})=>{
  const folder=path.join(source,'nested');
  await fs.mkdir(folder);
  for(let n=0;n<1024;n++)await fs.writeFile(path.join(folder,String(n).padStart(4,'0')),String(n));
  await fs.writeFile(path.join(source,'nested.txt'),'good');
  await native('add','.');
 });
 const {candidate}=await f.candidate();
 await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
 const audit=()=>f.audit(candidate.id);
 assert.equal((await audit()).status,'MATCH');
 const blob=(await f.native('rev-parse','HEAD:nested/1023')).trim();
 const loose=path.join(f.source,'.git','objects',blob.slice(0,2),blob.slice(2)),held=path.join(f.root,'last-blob');
 await fs.rename(loose,held);
 try{
  await assert.rejects(audit(),/could not verify the file objects/);
 }finally{await fs.rename(held,loose);}
 f.accept();
});
test('historical audit refuses a tree with a noncanonical mode that Git displays as 100644',async t=>{
 const f=await setup(t),{candidate}=await f.candidate(),blob=(await f.native('rev-parse',':answer')).trim();
 const file=path.join(f.root,'malformed-tree');
 await fs.writeFile(file,Buffer.concat([Buffer.from('100600 answer\0'),Buffer.from(blob,'hex')]));
 const tree=(await f.native('hash-object','-w','--literally','-t','tree',file)).trim();
 const commit=(await f.native('commit-tree',tree,'-p','HEAD','-F',f.messageFile)).trim();
 await assert.rejects(f.audit(candidate.id,commit),/tree|Git inspection failed/);
 f.accept();
});
test('a literal (detached) branch has an unambiguous receipt and remains auditable after actual detachment',async t=>{
 const f=await setup(t,'sha1',false,({native})=>native('checkout','-b','(detached)'));
 const evidence=await f.inspect();
 assert.equal(evidence.index.branch,'(detached)');assert.equal(evidence.index.detached,false);
 const {candidate}=await f.candidate();
 assert.equal(candidate.index.intendedBranch,'(detached)');assert.equal(candidate.version,2);
 await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
 const attached=await f.audit(candidate.id);
 assert.equal(attached.status,'MATCH');assert.equal(attached.current.detached,false);
 await f.native('checkout','--detach');
 const detached=await f.audit(candidate.id);
 assert.equal(detached.status,'MATCH');assert.equal(detached.current.detached,true);
 assert.equal(detached.current.head,attached.current.head);
 const file=path.join(f.home,'local-candidates',candidate.id+'.json');
 await fs.writeFile(file,JSON.stringify({...candidate,version:1}));
 await assert.rejects(f.audit(candidate.id),/malformed|Malformed/);
 f.accept();
});
test('whole roster detects native hook deleting a checked file, added files, mode changes and empty tree entries',async t=>{
 for(const kind of ['delete','add','mode','empty-tree','gitlink']){
  const f=await setup(t),recorded=await f.candidate();
  if(kind==='delete')await fs.writeFile(path.join(f.source,'.git/hooks/pre-commit'),'#!/bin/sh\ngit rm -f -- answer\n',{mode:0o700});
  if(kind==='add'){await fs.writeFile(path.join(f.source,'unexpected'),'new');await f.native('add','unexpected');}
  if(kind==='mode')await f.native('update-index','--chmod=+x','answer');
  if(kind==='gitlink')await f.native('update-index','--add','--cacheinfo','160000','a'.repeat(40),'external');
  if(kind==='empty-tree'){
   const empty=(await f.native('hash-object','-w','-t','tree','/dev/null')).trim();
   const answer=(await f.native('rev-parse',':answer')).trim();
   // Native plumbing constructs an unusual but valid semantic tree with an empty directory.
   const tree=execFileSync(git,['mktree'],{
    cwd:f.source,env:localGitEnvironment(f.root),encoding:'utf8',timeout:60_000,
    input:`100644 blob ${answer}\tanswer\n040000 tree ${empty}\tempty\n`,
   }).trim();
   const parent=(await f.native('rev-parse','HEAD')).trim();const oid=(await f.native('commit-tree',tree,'-p',parent,'-F',f.messageFile)).trim();const result=await f.audit(recorded.candidate.id,oid);assert.equal(result.status,'MISMATCH');assert.equal(result.checks.wholeTree,false);f.accept();continue;
  }
  await f.native('commit','--cleanup=verbatim','-F',f.messageFile);const oid=(await f.native('rev-parse','HEAD')).trim(),result=await f.audit(recorded.candidate.id);assert.equal(result.status,'MISMATCH',kind);assert.equal(result.checks.wholeTree,false);assert.equal(result.checks.message,true);assert.equal((await f.native('rev-parse','HEAD')).trim(),oid,'Audit retains the native commit');f.accept();
 }
});
test('native message hook and root/merge parent changes mismatch; original message file is not rewritten',async t=>{
 const f=await setup(t),recorded=await f.candidate(),bytes=await fs.readFile(f.messageFile);
 await fs.writeFile(path.join(f.source,'.git/hooks/commit-msg'),'#!/bin/sh\nprintf "Changed by hook\\n" > "$1"\n',{mode:0o700});await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
 const changed=await f.audit(recorded.candidate.id);assert.equal(changed.status,'MISMATCH');assert.equal(changed.checks.message,false);assert.equal(changed.checks.wholeTree,true);assert.deepEqual(await fs.readFile(f.messageFile),bytes);
 const tree=(await f.native('rev-parse','HEAD^{tree}')).trim(),base=recorded.candidate.index.parent,current=(await f.native('rev-parse','HEAD')).trim();
 for(const parents of [[],['-p',base,'-p',current]]){const oid=(await f.native('commit-tree',tree,...parents,'-F',f.messageFile)).trim();const result=await f.audit(recorded.candidate.id,oid);assert.equal(result.status,'MISMATCH');assert.equal(result.checks.parents,false);assert.equal(result.checks.message,true);}
 f.accept();
});
test('message byte requirements, stale source, unsafe/mixed/changed receipt and source replacement refuse without another command',async t=>{
 const f=await setup(t);
 for(const text of ['No final LF','CRLF\r\n']){await fs.writeFile(f.messageFile,text);await assert.rejects(f.candidate(),error=>error instanceof LocalMessageInputUnavailable&&error.code==='LOCAL_CANDIDATE_UNAVAILABLE'&&/LF line endings and a final LF/.test(error.message));}
 await assert.rejects(fs.lstat(path.join(f.home,'local-candidates')),{code:'ENOENT'});
 await fs.writeFile(f.messageFile,'Healthy message\n');await fs.writeFile(path.join(f.source,'answer'),'stale');await assert.rejects(f.candidate(),/stale/);await fs.writeFile(path.join(f.source,'answer'),'good');
 const recorded=await f.candidate(),file=path.join(f.home,'local-candidates',recorded.candidate.id+'.json'),bytes=await fs.readFile(file);
 await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
 await fs.writeFile(file,'{"version":1,"version":1}');assert.equal(listLocalCandidates(f.controller,'p').unavailableRecords[0].candidateId,recorded.candidate.id);await assert.rejects(f.audit(recorded.candidate.id),/malformed|Malformed/);await fs.writeFile(file,bytes);
 for(const malformed of [{},[],{...recorded.candidate,projectId:0}]){await fs.writeFile(file,JSON.stringify(malformed));assert.equal(listLocalCandidates(f.controller,'p').unavailableRecords[0].candidateId,recorded.candidate.id);}
 await fs.writeFile(file,bytes);
 await fs.chmod(file,0o644);await assert.rejects(f.audit(recorded.candidate.id),/unsafe/);await fs.chmod(file,0o600);
 await fs.writeFile(file,JSON.stringify({...recorded.candidate,home:{...recorded.candidate.home,identity:{device:'0',inode:'0'}}}));await assert.rejects(f.audit(recorded.candidate.id),/another home/);await fs.writeFile(file,bytes);
 await assert.rejects(f.audit('../anything'),/UUID/);await assert.rejects(f.audit(recorded.candidate.id,'missing-ref'),/Git inspection failed/);
 await fs.rename(f.source,f.source+'-old');await fs.mkdir(f.source);await assert.rejects(f.audit(recorded.candidate.id),/directory identity/);
 assert.equal(listLocalCandidates(f.controller,'p').candidates[0].candidateId,recorded.candidate.id);
 assert.equal((await f.controller.inspectLocalCandidateCheck({projectId:'p',candidateId:recorded.candidate.id})).resultId,'result');
 assert.equal(f.controller.inspectWork('w').allowance.consumed,1);assert.equal(f.controller.inspectWork('w').runs.length,1);f.accept();
});
test('message disappearance during Git inspection refuses the reviewed operation without opening input recovery',async t=>{
 const f=await setup(t),driver=path.join(f.root,'remove-message-during-git.cjs');
 await fs.writeFile(driver,`#!${process.execPath}
const fs=require('node:fs'),{spawnSync}=require('node:child_process');
fs.rmSync(${JSON.stringify(f.messageFile)},{force:true});
const result=spawnSync(${JSON.stringify(git)},process.argv.slice(2),{env:process.env});
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode=result.status;
`,{mode:0o700});
 await assert.rejects(f.controller.localCommitCandidate({projectId:'p',workId:'w',gitBinary:driver,messageFile:f.messageFile}), error=>
  error.code==='LOCAL_PREPARATION_UNAVAILABLE'&&!(error instanceof LocalMessageInputUnavailable)&&/changed during Git inspection/.test(error.message));
 assert.deepEqual(listLocalCandidates(f.controller,'p').candidates,[]);
 f.accept();
});
test('roster normalization discards index-only fields and canonicalizes ordering including directory entries',()=>{
 const oid='0'.repeat(40),index=[{mode:'100644',oid,stage:0,path:'z/a'},{oid,path:'z.b',mode:'100755',stage:0}];
 const tree=[{path:'z.b',mode:'100755',oid},{oid,path:'z',mode:'040000'},{path:'z/a',oid,mode:'100644'}];
 assert.deepEqual(localRoster(index,true),localRoster(tree));assert.notDeepEqual(localRoster(index,true),localRoster([...tree,{path:'empty',mode:'040000',oid}]));
});

// Each native observation resolves the root once. The second read closes
// correspondence after cleanup and the third guards candidate creation.
async function changeDuringObservation(f, boundary, change) {
    const driver = path.join(f.root, 'during-observation.cjs'), counter = path.join(f.root, 'observations');
    await fs.writeFile(driver, `#!${process.execPath}
const { spawnSync } = require('node:child_process'), fs = require('node:fs');
const args = process.argv.slice(2), counter = ${JSON.stringify(counter)}, change = ${JSON.stringify(change)};
if (args.includes('--show-toplevel')) {
    fs.appendFileSync(counter, '+');
    if (fs.statSync(counter).size === ${boundary === 'evidence' ? 2 : 3}) {
        if (fs.readdirSync(${JSON.stringify(path.join(f.home, 'inputs'))}).some(name => name.startsWith('local-evidence-')))
            throw Error('Expected completed evidence cleanup');
        if (change.file) fs.writeFileSync(change.file, change.content);
        else {
            const db = new (require('node:sqlite').DatabaseSync)(${JSON.stringify(path.join(f.home, 'state/controller.sqlite'))});
            db.exec(change.sql);
            db.close();
        }
        fs.writeFileSync(counter, 'after evidence cleanup');
    }
}
process.exitCode = spawnSync(${JSON.stringify(git)}, args, { stdio: 'inherit' }).status;
`, { mode: 0o700 });
    return { driver, counter };
}

for (const boundary of ['evidence', 'receipt']) test('an edit witnessed after source capture invalidates the ' + boundary, async t => {
    const f = await setup(t), file = path.join(f.source, 'answer');
    const { driver } = await changeDuringObservation(f, boundary, { file, content: 'developer saved a newer edit' });
    const index = await f.native('ls-files', '--stage', '-z');
    const attempt = boundary === 'evidence' ? f.inspect({ gitBinary: driver }) : f.controller.localCommitCandidate({
        projectId: 'p', workId: 'w', gitBinary: driver, messageFile: f.messageFile
    });
    await assert.rejects(attempt, /worktree.*changed/i);
    assert.equal(await fs.readFile(file, 'utf8'), 'developer saved a newer edit');
    assert.equal(await f.native('ls-files', '--stage', '-z'), index);
    assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
    assert.equal((await f.inspect()).status, 'STALE');
    await fs.writeFile(file, 'good');
    assert.equal((await f.inspect()).status, 'CURRENT');
    assert.ok((await f.candidate()).candidate.id);
    f.accept();
});

async function linkedWorktree({source, native}) {
    await native('commit', '-m', 'Checked starting tree');
    const main = source + '.main';
    await fs.rename(source, main);
    await fs.mkdir(source);
    await native('-C', main, 'worktree', 'add', '-b', 'feat/linked', source, 'HEAD');
    await fs.writeFile(path.join(source, 'extra.txt'), 'checked new file');
    await native('add', 'extra.txt');
}

test('a conflict-free pending merge keeps check evidence but cannot record an ordinary parent', async t => {
    const f = await setup(t, 'sha1', false, async ({source, native}) => {
        // Stage a worktree-specific merge marker without merging any refs.
        const sibling = await native('commit-tree', 'HEAD^{tree}', '-m', 'Other parent');
        await fs.writeFile(path.join(source, '.git/MERGE_HEAD'), sibling);
    });
    const head = await f.native('rev-parse', 'HEAD');
    const evidence = await f.inspect();
    assert.equal(evidence.status, 'CURRENT');
    assert.equal(evidence.index.mergePending, true);
    assert.match(evidence.nextAction, /pending merge/);
    await assert.rejects(f.candidate(), {code:'LOCAL_CANDIDATE_UNAVAILABLE', message:/pending merge/, recovery:/No candidate was recorded/});
    assert.equal(await f.native('rev-parse', 'HEAD'), head);
    assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
    f.accept();
});

test('only the selected worktree merge state holds candidate recording, including during the final read', async t => {
    const f = await setup(t, 'sha1', false, linkedWorktree);
    const sibling = await f.native('rev-parse', 'HEAD^');
    const other = path.join(f.source + '.main', '.git/MERGE_HEAD');
    await fs.writeFile(other, sibling);
    const marker = path.resolve(f.source, (await f.native('rev-parse', '--git-path', 'MERGE_HEAD')).trimEnd());
    assert.notEqual(marker, other);
    assert.equal((await f.inspect()).status, 'CURRENT');
    const { driver } = await changeDuringObservation(f, 'receipt', { file: marker, content: sibling });
    await assert.rejects(f.controller.localCommitCandidate({
        projectId:'p', workId:'w', gitBinary:driver, messageFile:f.messageFile
    }), {code:'LOCAL_CANDIDATE_UNAVAILABLE', message:/pending merge/});
    assert.equal(await fs.readFile(marker, 'utf8'), sibling);
    assert.deepEqual(listLocalCandidates(f.controller, 'p').candidates, []);
    await fs.unlink(marker);
    assert.equal((await f.candidate()).status, 'RECORDED');
    assert.equal(await fs.readFile(other, 'utf8'), sibling);
    f.accept();
});

test('unstaging the only change after preparation cannot record a clean index in a linked worktree', async t => {
    const f = await setup(t, 'sha1', false, linkedWorktree);
    // The index lives outside the captured source. The untracked file keeps
    // the same bytes after unstaging, so a source-only comparison still passes.
    const driver = path.join(f.root, 'unstage.cjs'), seen = path.join(f.root, 'first-config');
    await fs.writeFile(driver, `#!${process.execPath}
const {spawnSync, execFileSync} = require('node:child_process'), fs = require('node:fs');
const git = ${JSON.stringify(git)}, args = process.argv.slice(2), seen = ${JSON.stringify(seen)};
const result = spawnSync(git, args, {stdio: 'inherit'});
if (args.includes('--list')) {
    if (!fs.existsSync(seen)) fs.writeFileSync(seen, 'before');
    else if (fs.readFileSync(seen, 'utf8') === 'before') {
        execFileSync(git, ['restore', '--staged', '--', 'extra.txt']);
        fs.writeFileSync(seen, 'unstaged');
    }
}
process.exitCode = result.status;
`, {mode: 0o700});
    await assert.rejects(f.controller.localCommitCandidate({
        projectId: 'p', workId: 'w', gitBinary: driver, messageFile: f.messageFile
    }), /index changed|preparation/i);
    assert.equal(await fs.readFile(seen, 'utf8'), 'unstaged');
    assert.equal(await f.native('diff', '--cached', '--name-only'), '');
    assert.deepEqual(await fs.readdir(path.join(f.home, 'local-candidates')), []);
    assert.equal((await f.inspect()).status, 'CURRENT');
    await assert.rejects(f.candidate(), { code: 'LOCAL_CANDIDATE_UNAVAILABLE', message: /Local preparation has failed/ });
    assert.deepEqual(await fs.readdir(path.join(f.home, 'local-candidates')), []);
    await f.native('add', 'extra.txt');
    const {candidate} = await f.candidate();
    await f.native('commit', '--cleanup=verbatim', '-F', f.messageFile);
    assert.equal((await f.audit(candidate.id)).status, 'MATCH');
    f.accept();
});

test('cancellation or new obligation during final native read refuses candidate allocation', async t => {
    for (const sql of ["UPDATE works SET state='CANCELLED' WHERE id='w'", "INSERT INTO obligations VALUES('pending','w','{}')"]) {
        const f = await setup(t);
        const { driver, counter } = await changeDuringObservation(f, 'receipt', { sql });
        await assert.rejects(f.controller.localCommitCandidate({
            projectId: 'p', workId: 'w', gitBinary: driver, messageFile: f.messageFile
        }), /fully settled/);
        assert.deepEqual(await fs.readdir(path.join(f.home, 'local-candidates')), []);
        assert.equal(await fs.readFile(counter, 'utf8'), 'after evidence cleanup');
        f.accept();
    }
});
test('audit requires a clear selector when the matching tag shadows a different branch', async t => {
    const f = await setup(t), {candidate} = await f.candidate();
    await f.native('commit', '--cleanup=verbatim', '-F', f.messageFile);
    const commit = (await f.native('rev-parse', 'HEAD')).trim();
    await f.native('tag', 'release', commit);
    await f.native('branch', 'release', 'HEAD^');
    await f.native('config', 'core.warnAmbiguousRefs', 'false');
    // Newer Git warns on this unrelated setting even for a fully qualified ref.
    await f.native('config', 'core.fsyncObjectFiles', 'true');
    const audit = ref => f.audit(candidate.id, ref);
    const branch = await audit('refs/heads/release'), tag = await audit('refs/tags/release');
    assert.equal(branch.status, 'MISMATCH');
    assert.equal(tag.status, 'MATCH');
    assert.equal(tag.actual.oid, commit);
    assert.notEqual(branch.actual.oid, tag.actual.oid);
    await assert.rejects(audit('release'), error => {
        assert.equal(error.code, 'LOCAL_GIT_UNAVAILABLE');
        assert.match(error.recovery, /refs\/heads\//);
        assert.doesNotMatch(error.message, /release/);
        return true;
    });
    f.accept();
});

test('audit resolves a supplied reference once and ignores native replacement ancestry/message',async t=>{
 const f=await setup(t),recorded=await f.candidate();await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
 const expected=(await f.native('rev-parse','HEAD')).trim(),tree=(await f.native('rev-parse','HEAD^{tree}')).trim(),replacement=(await f.native('commit-tree',tree,'-m','Different message')).trim();
 await f.native('replace',expected,replacement);assert.equal((await f.audit(recorded.candidate.id,expected)).status,'MATCH');await f.native('replace','-d',expected);
 await f.native('update-ref','refs/tags/audit-target',expected);
 const driver=path.join(f.root,'moving-ref.cjs');await fs.writeFile(driver,`#!${process.execPath}\nconst {spawnSync}=require('node:child_process'),args=process.argv.slice(2),r=spawnSync(${JSON.stringify(git)},args,{env:process.env});if(args.includes('--verify')){const write=spawnSync(${JSON.stringify(git)},['update-ref','refs/tags/audit-target',${JSON.stringify(replacement)}],{env:process.env});if(write.status!==0)process.exit(89);}process.stdout.write(r.stdout);process.stderr.write(r.stderr);process.exitCode=r.status;\n`,{mode:0o700});
 const result=await f.controller.auditLocalCommit({projectId:'p',candidateId:recorded.candidate.id,commitRef:'refs/tags/audit-target',gitBinary:driver});assert.equal(result.status,'MATCH');assert.equal(result.actual.oid,expected);assert.equal((await f.native('rev-parse','refs/tags/audit-target')).trim(),replacement);f.accept();
});

test('unborn named branch candidate matches an actual initial commit with complete nested directories',async t=>{
 const f=await setup(t,'sha1',true,async({source,native})=>{await fs.mkdir(path.join(source,'nested/deeper'),{recursive:true});await fs.writeFile(path.join(source,'nested/deeper/file'),'nested');await native('add','nested');});
 const recorded=await f.candidate();assert.equal(recorded.candidate.index.parent,null);assert.equal(recorded.candidate.index.roster.directories,2);await f.native('commit','--cleanup=verbatim','-F',f.messageFile);
 const actual=await f.audit(recorded.candidate.id);assert.equal(actual.status,'MATCH');assert.deepEqual(actual.actual.parents,[]);assert.equal(actual.actual.roster.directories,2);f.accept();
});

test('candidate discovery on an empty home does not create candidate storage or change ledger',async t=>{
 const f=await setup(t),before=f.controller.store.all('SELECT * FROM works'),folder=path.join(f.home,'local-candidates');await assert.rejects(fs.lstat(folder),{code:'ENOENT'});const view=listLocalCandidates(f.controller,'p');assert.deepEqual(view.candidates,[]);assert.deepEqual(view.unavailableRecords,[]);await assert.rejects(fs.lstat(folder),{code:'ENOENT'});assert.deepEqual(f.controller.store.all('SELECT * FROM works'),before);f.accept();
});

test('public CLI reads the exact candidate check after current work and the project folder change',async t=>{
    const f = await setup(t);
    const stdout = 'Original output · 한글\n', stderr = 'Original warning\n';
    f.mutate(db => db.prepare("UPDATE results SET data=json_set(data,'$.stdout',?,'$.stderr',?) WHERE id='result'").run(stdout,stderr));
    const {candidate:{id}} = await f.candidate();
    f.mutate(db => {
        db.exec("INSERT INTO runs SELECT 'later-run',work,2,2,phase,staging,reservation,json_set(data,'$.resultId','later') FROM runs WHERE id='r'");
        db.exec("INSERT INTO results SELECT 'later',work,'later-run',json_set(data,'$.runId','later-run','$.stdout','Later result') FROM results WHERE id='result'");
        db.exec("UPDATE works SET epoch=2,generation=2,current_result='later' WHERE id='w'");
        db.exec("UPDATE budgets SET consumed=2 WHERE lineage='w' AND kind='execution'");
    });
    await f.controller.close();
    await fs.rename(f.source,f.source+'-moved');
    await fs.writeFile(path.join(f.home,'config/startup.json'),'{invalid saved setup',{mode:0o600});
    const execute = promisify(execFile), cwd = process.cwd();
    const cli = (...args) => execute(process.execPath,['--import','./tests/ui/local-no-execution.mjs','dist/cli/entry.js',...args,'--home',f.home],{
        cwd,env:{HOME:f.root,TMPDIR:f.root,PATH:'/usr/bin:/bin'},timeout:6000,
    });
    const ledger = () => {
        let rows;
        f.mutate(db => { rows=['works','runs','budgets','results','capacity_leases'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()); });
        return rows;
    };
    const before=ledger();
    const listing=JSON.parse((await cli('local','candidates','--project','p')).stdout);
    assert.equal(listing.candidates[0].candidateId,id);
    assert.equal(JSON.parse((await cli('work','inspect','--work','w')).stdout).currentResult.stdout,'Later result');
    const history = (...extra) => cli('local','candidate-check','--project','p','--candidate',id,...extra);
    const output = JSON.parse((await history()).stdout);
    assert.deepEqual([output.projectId,output.candidateId,output.resultId,output.command,output.result.runId,output.result.stdout,output.result.stderr],
        ['p',id,'result','fixture-command','r',stdout,stderr]);
    assert.deepEqual(ledger(),before);
    await assert.rejects(history('--git-binary','/usr/bin/git'),error=>error.code===2 && JSON.parse(error.stderr).error==='USAGE');
    await assert.rejects(cli('local','candidate-check','--project','another','--candidate',id),error=>
        error.code===2 && !error.stdout && JSON.parse(error.stderr).error==='LOCAL_CANDIDATE_UNAVAILABLE');
    f.mutate(db=>db.exec("UPDATE results SET data=json_set(data,'$.stdout','Changed old output') WHERE id='result'"));
    await assert.rejects(history(),error=>error.code===2 && !error.stdout && JSON.parse(error.stderr).error==='LOCAL_CANDIDATE_UNAVAILABLE');
    f.accept();
});
