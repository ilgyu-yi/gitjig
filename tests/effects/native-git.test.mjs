import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {aliasAtHandoff, changeAtHandoff} from './local-branch-handoff.mjs';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { openNativeGit } from '../../dist/effects/index.js';
import { freeze } from '../../dist/controller/change-files.js';
const exec=promisify(execFile),git='/opt/homebrew/bin/git';
const fixtures=[];
function env(root){return {PATH:'/opt/homebrew/bin:/usr/bin:/bin',HOME:root,LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_AUTHOR_NAME:'Owned native fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Owned native fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid',GIT_AUTHOR_DATE:'2026-10-17T00:00:00+0000',GIT_COMMITTER_DATE:'2026-10-17T00:00:00+0000'};}
async function command(root,repo,args,input){return new Promise((resolve,reject)=>{const p=spawn(git,[`--git-dir=${repo}`,'-c','commit.gpgsign=false',...args],{env:env(root),stdio:['pipe','pipe','pipe']});const out=[],err=[];p.stdout.on('data',b=>out.push(b));p.stderr.on('data',b=>err.push(b));p.on('error',reject);p.on('close',code=>code===0?resolve(Buffer.concat(out)):reject(Error(Buffer.concat(err).toString())));p.stdin.end(input);});}
async function commit(root,repo,files,parent,message='Actual owned fixture commit\n'){const rows=[];for(const [name,value]of Object.entries(files)){const item=typeof value==='string'?{text:value,exec:false}:value;const blob=(await command(root,repo,['hash-object','-w','--stdin'],Buffer.from(item.text))).toString().trim();rows.push(Buffer.from(`${item.exec?'100755':'100644'} blob ${blob}\t${name}\0`));}const tree=(await command(root,repo,['mktree','-z'],Buffer.concat(rows))).toString().trim();return (await command(root,repo,['commit-tree',tree,...(parent?['-p',parent]:[])],Buffer.from(message))).toString().trim();}
const spacer=Array.from({length:20},(_,i)=>'unchanged-'+i+'\n').join('');
const K='user=A0\n'+spacer+'agent=B0\n',S='user=A1\n'+spacer+'agent=B0\n',C='user=A1\n'+spacer+'agent=B1\n',H='user=A0\n'+spacer+'agent=B1\n';
async function fixture(options={}){
 const root=await temporaryDirectory('native-git');fixtures.push(root);const receiver=path.join(root,'receiver.git');await exec(git,['init','--bare','--template=',receiver],{env:env(root)});
 const baseFiles=options.baseFiles??{'file.txt':K,'.gitattributes':'* merge=union\n'};const basis=await commit(root,receiver,baseFiles);await command(root,receiver,['update-ref','refs/heads/main',basis]);
 const client=await openNativeGit({gitBinary:options.gitBinary??git,ownedClientRoot:path.join(root,'client'),...(options.timeout?{commandTimeoutMs:options.timeout}:{}),
   ...(options.phaseTimeout ? {operationTimeoutMs: options.phaseTimeout} : {})});
 const target=await client.registerLocalTarget({targetId:'owned-local',path:receiver,ref:'refs/heads/main'});await client.fetchLocalBasis(target,basis);
 const source=async(name,files)=>{const live=path.join(root,name),captured=path.join(root,name+'-captured');await fs.mkdir(live,{mode:0o700});for(const [name,value]of Object.entries(files)){const item=typeof value==='string'?{text:value,exec:false}:value;await fs.mkdir(path.dirname(path.join(live,name)),{recursive:true,mode:0o700});await fs.writeFile(path.join(live,name),item.text,{mode:item.exec?0o755:0o644});}const actual=await freeze(live,captured,{});return {live,tree:{versionId:name,...actual,root:captured}};};
 const operationId='O-native';return {root,receiver,basis,client,target,source,operationId,async project(s=S,c=C,extra={}){const a=await source('S',{'file.txt':s,'.gitattributes':'* merge=union\n',...(extra.base??{})}),b=await source('C',{'file.txt':c,'.gitattributes':'* merge=union\n',...(extra.after??{})});const inventory=extra.inventory??['file.txt','.gitattributes'];return {a,b,result:await client.project({operationId,base:a.tree,candidate:b.tree,basisCommit:basis,authorizedDeltaPaths:extra.allowed??['file.txt'],publicationInventory:inventory})};}};
}
async function head(f){return (await command(f.root,f.receiver,['rev-parse','refs/heads/main'])).toString().trim();}
async function healthy(f){const p=await f.project();assert.equal(p.result.kind,'projected',JSON.stringify(p.result));return p;}

test('Git output limits count command bytes before journal JSON escaping', async t => {
    const root = await temporaryDirectory('native-git-escaped'), binary = path.join(root, 'git-driver');
    const ownedClientRoot = path.join(root, 'client');
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive:true, force:true});
        else t.diagnostic('Retained Git byte-boundary evidence ' + root);
    });
    await fs.writeFile(binary, '#!/bin/sh\n/usr/bin/head -c 30000 /dev/zero >&2\nexec "' + git + '" "$@"\n', {mode:0o700});
    const profile = {gitBinary:binary, ownedClientRoot, commandTimeoutMs:30000, maxOutputBytes:32768};
    const client = await openNativeGit(profile);
    await client.close();
    const runs = path.join(ownedClientRoot, 'runs');
    const ids = await fs.readdir(runs);
    assert.ok(ids.length >= 2);
    for (const id of ids) {
        const body = await fs.readFile(path.join(runs, id, 'result.json'));
        assert.ok(body.length > 2 * profile.maxOutputBytes + 65536);
        const result = JSON.parse(body);
        assert.ok(result.stderr.startsWith('\0'.repeat(30000)));
        assert.equal(result.truncated, false);
    }
    const {reconcileOwnedGitProcesses} = await import('../../dist/effects/native-git.js');
    assert.equal((await reconcileOwnedGitProcesses(ownedClientRoot)).cleanup, 'confirmed');
    await assert.rejects(openNativeGit({...profile, maxOutputBytes:16384, ownedClientRoot:path.join(root, 'small')}),
        /Native Git command unavailable/);
    passed = true;
});

for (const phaseTimeout of [undefined, 42_789]) {
  test(`Native Git preserves the ${phaseTimeout ?? 'default'} phase limit through verified tree capture`, async t => {
    const f = await fixture({phaseTimeout});
    try {
      const tree = (await command(f.root, f.receiver, ['rev-parse', f.basis + '^{tree}'])).toString().trim();
      const phase = t.mock.method(AbortSignal, 'timeout');
      const timers = t.mock.method(globalThis, 'setTimeout');
      const capture = await f.client.materializeVerifiedTree(tree, path.join(f.root, 'materialized'));
      assert.equal(await fs.readFile(path.join(capture.root, 'file.txt'), 'utf8'), K);
      const expected = phaseTimeout ?? 3_600_000;
      assert.equal(phase.mock.calls[0].arguments[0], expected);
      assert.ok(timers.mock.calls.some(call => call.arguments[1] === expected), 'capture worker deadline');
      for (const {commandId} of capture.commands) {
        const descriptor = path.join(f.root, 'client', 'runs', commandId, 'descriptor.json');
        const recorded = JSON.parse(await fs.readFile(descriptor, 'utf8'));
        assert.equal(recorded.timeoutMs, 600_000);
        assert.equal(recorded.excerptBytes, 16 * 1024 ** 2);
      }
    } finally { await f.client.close(); }
  });
}

test('actual S/C/K text projection isolates user line, literal modes/NUL names roundtrip, H parent is real K',async t=>{const f=await fixture({baseFiles:{'file.txt':K,'.gitattributes':'* merge=union\n','remove.txt':'old\n'}});try{
 const a=await f.source('S',{'file.txt':S,'.gitattributes':'* merge=union\n','remove.txt':'old\n','.git/config':'captured check context\n'}),b=await f.source('C',{'file.txt':C,'.gitattributes':'* merge=union\n','-new\tline\nfile.txt':{text:'#!/bin/sh\nprintf hello\n',exec:true},'.git/config':'captured check context\n'});
 const result=await f.client.project({operationId:f.operationId,base:a.tree,candidate:b.tree,basisCommit:f.basis,authorizedDeltaPaths:['file.txt','remove.txt','-new\tline\nfile.txt'],publicationInventory:['file.txt','.gitattributes','remove.txt','-new\tline\nfile.txt']});assert.equal(result.kind,'projected',JSON.stringify(result));const receipt=result.receipt;
 const actual=(await command(f.root,path.join(f.root,'client/client.git'),['show',receipt.projectedCommit+':file.txt'])).toString();assert.equal(actual,H);assert.equal((await fs.readFile(path.join(a.live,'file.txt'),'utf8')),S);assert.ok(receipt.files.some(file=>file.path==='-new\tline\nfile.txt'&&file.mode==='100755'));assert.ok(!receipt.files.some(file=>file.path==='remove.txt'||file.path.startsWith('.git/')));assert.ok(receipt.effectiveDifferences.some(d=>d.path==='.git/config'));assert.equal((await command(f.root,path.join(f.root,'client/client.git'),['rev-list','--parents','-n','1',receipt.projectedCommit])).toString().trim(),receipt.projectedCommit+' '+f.basis);
 const materialized=await f.client.materializeVerifiedTree(receipt.projectedTree,path.join(f.root,'materialized'));assert.equal(await fs.readFile(path.join(materialized.root,'file.txt'),'utf8'),H);assert.ok((await fs.stat(path.join(materialized.root,'-new\tline\nfile.txt'))).mode&0o111);assert.equal(await head(f),f.basis);t.diagnostic(JSON.stringify({fixture:f.root,projection:receipt.projectedCommit,materializedDigest:materialized.digest,sendCount:0}));
 }finally{await f.client.close();}});

test('overlap refuses despite project union attribute; unsupported inventory/dirty artifact refuses without send',async()=>{const f=await fixture();try{const conflict=await f.project(S,'user=A2\n'+spacer+'agent=B1\n');assert.equal(conflict.result.kind,'conflict',JSON.stringify(conflict.result));assert.equal(await head(f),f.basis);
 const result=await f.client.project({operationId:f.operationId,base:conflict.a.tree,candidate:conflict.b.tree,basisCommit:f.basis,authorizedDeltaPaths:['file.txt'],publicationInventory:['file.txt','.gitattributes','.git/config']});assert.equal(result.kind,'unavailable');assert.match(result.reason,/administration/);
 await fs.appendFile(path.join(conflict.b.tree.root,'file.txt'),'drift');const drift=await f.client.project({operationId:f.operationId,base:conflict.a.tree,candidate:conflict.b.tree,basisCommit:f.basis,authorizedDeltaPaths:['file.txt'],publicationInventory:['file.txt','.gitattributes']});assert.equal(drift.kind,'unavailable');assert.match(drift.reason,/changed/);assert.equal(await head(f),f.basis);
 }finally{await f.client.close();}});

test('a linked checkout holds only its own receiver branch up to the Git launch boundary', async t => {
    const f = await fixture();
    try {
        const p = await healthy(f);
        const candidate = await f.client.buildIntegration({
            operationId: f.operationId, head: p.result.receipt.projectedCommit, expectedBase: f.basis
        });
        assert.equal(candidate.kind, 'candidate');
        const input = { operationId: f.operationId, target: f.target, expectedBase: f.basis, integrationCommit: candidate.commit };
        const prepare = () => f.client.prepareForwardSend(input, t.signal);
        const linked = path.join(f.root, 'linked');
        const run = (...args) => command(f.root, f.receiver, args);
        const contribute = (...args) => execFileSync(git, ['-C', linked, ...args], { env: env(f.root), stdio: 'pipe' });
        const select = branch => contribute('switch', branch);
        await run('symbolic-ref', 'HEAD', f.target.ref);
        await run('worktree', 'add', '-b', 'other', linked, f.basis);
        const first = await prepare();
        select('main');
        await assert.rejects(prepare(), /checked out in a linked worktree/);
        assert.equal((await f.client.observeLocalRef(f.target)).commit, f.basis);
        const read = await f.client.reconcileForward(input);
        assert.equal(read.kind, 'unknown');
        assert.equal(read.targetCommit, f.basis);
        assert.match(read.reason, /does not prove the operation integration is contained/);
        const refused = await f.client.spawnPreparedForwardSend(first);
        assert.equal(refused.handoff, 'not-started');
        assert.match(refused.reason, /linked worktree/);
        select('other');
        const second = await prepare();
        await changeAtHandoff(t, () => select('main'), () => f.client.spawnPreparedForwardSend(second));
        assert.equal(await head(f), f.basis);
        assert.equal(await fs.readFile(path.join(linked, 'file.txt'), 'utf8'), K);
        // A bisect and a stopped rebase temporarily detach HEAD but still reserve main.
        const middle = await commit(f.root, f.receiver, { 'file.txt': S }, f.basis);
        const tip = await commit(f.root, f.receiver, { 'file.txt': C }, middle);
        contribute('bisect', 'start', tip, f.basis);
        assert.equal(contribute('rev-parse', 'HEAD').toString().trim(), middle);
        await assert.rejects(prepare(), /bisect/);
        contribute('bisect', 'reset');
        const unrelated = await commit(f.root, f.receiver, { '.gitattributes': '* -text\n' });
        assert.throws(() => contribute('rebase', '--root', '--onto', unrelated), /could not apply/i);
        assert.equal(contribute('rev-parse', 'HEAD').toString().trim(), unrelated);
        await assert.rejects(prepare(), /rebase/);
        contribute('rebase', '--abort');
        select('--detach');
        const sent = await f.client.spawnPreparedForwardSend(await prepare());
        assert.equal(sent.handoff, 'started');
        assert.equal(await head(f), candidate.commit);
        assert.equal((await run('rev-parse', 'refs/heads/other')).toString().trim(), f.basis);
    } finally { await f.client.close(); }
});

test('a symbolic branch at the expected base cannot redirect a prepared local receiver update',async t=>{
 const f=await fixture();
 try{
  const p=await healthy(f),r=await f.client.buildIntegration({operationId:f.operationId,head:p.result.receipt.projectedCommit,expectedBase:f.basis});
  assert.equal(r.kind,'candidate');
  const input={operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:r.commit};
  const prepared=await f.client.prepareForwardSend(input,new AbortController().signal);
  const run=(...args)=>command(f.root,f.receiver,args);
  await run('update-ref','refs/heads/other',f.basis);
  await run('symbolic-ref',f.target.ref,'refs/heads/other');
  assert.equal(await head(f),f.basis);
  const sent=await f.client.spawnPreparedForwardSend(prepared);
  const other=(await run('rev-parse','refs/heads/other')).toString().trim();
  assert.deepEqual({handoff:sent.handoff,other},{handoff:'not-started',other:f.basis});
  assert.equal((await run('symbolic-ref',f.target.ref)).toString().trim(),'refs/heads/other');
  await assert.rejects(f.client.observeLocalRef(f.target),/symbolic|literal/);
  await assert.rejects(f.client.registerLocalTarget({targetId:'second',path:f.receiver,ref:f.target.ref}),/symbolic|literal/);
  assert.equal((await f.client.reconcileForward(input)).kind,'unknown');
  await run('update-ref','--no-deref',f.target.ref,f.basis);
  await run('pack-refs','--all');
  assert.equal((await f.client.observeLocalRef(f.target)).commit,f.basis);
  const again=await f.client.prepareForwardSend(input,new AbortController().signal);
  const late=await aliasAtHandoff(t,path.join(f.receiver,f.target.ref),()=>f.client.spawnPreparedForwardSend(again));
  assert.equal(late.handoff,'started');
  assert.equal(late.transport,'uncertain');
  assert.equal((await run('rev-parse','refs/heads/other')).toString().trim(),f.basis);
 }finally{await f.client.close();}
});

test('typed prepared forward send lands exactly one ref and reconciles containment without retry',async t=>{const f=await fixture();try{const p=await healthy(f),r=await f.client.buildIntegration({operationId:f.operationId,head:p.result.receipt.projectedCommit,expectedBase:f.basis});assert.equal(r.kind,'candidate');const input={operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:r.commit},signal=new AbortController();const prepared=await f.client.prepareForwardSend(input,signal.signal);const sent=await f.client.spawnPreparedForwardSend(prepared);assert.equal(sent.handoff,'started');assert.equal(sent.transport,'native-success',JSON.stringify(sent));assert.equal(await head(f),r.commit);assert.equal((await f.client.spawnPreparedForwardSend(prepared)).handoff,'not-started');const observed=await f.client.reconcileForward(input);assert.equal(observed.kind,'contains-integration');assert.equal(observed.laterAdvancement,false);t.diagnostic(JSON.stringify({fixture:f.root,send:sent,observed}));}finally{await f.client.close();}});

test('explicit lease preserves concurrent Bprime; before-spawn abort and non-forward/unknown target remain zero-send',async()=>{const f=await fixture();try{const p=await healthy(f),H=p.result.receipt.projectedCommit;const input={operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:H};const prepared=await f.client.prepareForwardSend(input,new AbortController().signal);const bprime=await commit(f.root,f.receiver,{'file.txt':K+'. base advanced\n','.gitattributes':'* merge=union\n'},f.basis);await command(f.root,f.receiver,['update-ref','refs/heads/main',bprime,f.basis]);const sent=await f.client.spawnPreparedForwardSend(prepared);assert.equal(sent.transport,'native-rejection');assert.equal(await head(f),bprime);const unknown=await f.client.reconcileForward(input);assert.equal(unknown.kind,'unknown');assert.equal(await head(f),bprime);
 await command(f.root,f.receiver,['update-ref','refs/heads/main',f.basis,bprime]);const cancellation=new AbortController();const pending=await f.client.prepareForwardSend({...input,operationId:f.operationId},cancellation.signal);cancellation.abort();assert.equal((await f.client.spawnPreparedForwardSend(pending)).handoff,'not-started');assert.equal(await head(f),f.basis);const orphan=await commit(f.root,path.join(f.root,'client/client.git'),{'file.txt':'Non-forward candidate\n'},undefined,`Owned Gitjig integration\nOperation: ${f.operationId}\n`);await assert.rejects(f.client.prepareForwardSend({...input,expectedBase:H,integrationCommit:orphan},new AbortController().signal),/ancestry/);
 const notSent=await f.client.reconcileForward(input);assert.equal(notSent.kind,'unknown');assert.equal(notSent.targetCommit,f.basis);assert.equal(await head(f),f.basis);
 }finally{await f.client.close();}});

test('diverged B/H builds actual native integration commit with both parents and exact merged bytes',async()=>{const f=await fixture();try{const p=await healthy(f),H=p.result.receipt.projectedCommit;const bprime=await commit(f.root,f.receiver,{'file.txt':K,'.gitattributes':'* merge=union\n','base.txt':'Actual base advancement\n'},f.basis);await command(f.root,f.receiver,['update-ref','refs/heads/main',bprime,f.basis]);await f.client.fetchLocalBasis(f.target,bprime);const integrated=await f.client.buildIntegration({operationId:f.operationId,head:H,expectedBase:bprime});assert.equal(integrated.kind,'candidate',JSON.stringify(integrated));assert.deepEqual(integrated.parents,[bprime,H]);assert.equal((await command(f.root,path.join(f.root,'client/client.git'),['show',integrated.commit+':file.txt'])).toString(),'user=A0\n'+spacer+'agent=B1\n');assert.ok(integrated.files.some(file=>file.path==='base.txt'));assert.equal(await head(f),bprime);}finally{await f.client.close();}});

test('inherited client pre-push command actually trips naive control and never runs in clean typed sender',async()=>{const f=await fixture();const old={};try{const p=await healthy(f),H=p.result.receipt.projectedCommit,hookdir=path.join(f.root,'planted-hooks'),marker=path.join(f.root,'pre-push-ran');await fs.mkdir(hookdir);await fs.writeFile(path.join(hookdir,'pre-push'),`#!/bin/sh\nprintf marker > '${marker}'\n`,{mode:0o755});const inherited={...env(f.root),GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.hooksPath',GIT_CONFIG_VALUE_0:hookdir};await exec(git,[`--git-dir=${path.join(f.root,'client/client.git')}`,'push',f.receiver,`${H}:refs/heads/naive-control`],{env:inherited});assert.equal(await fs.readFile(marker,'utf8'),'marker');await fs.unlink(marker);for(const [key,value]of Object.entries(inherited).filter(([key])=>key.startsWith('GIT_CONFIG_'))){old[key]=process.env[key];process.env[key]=value;}
 const prepared=await f.client.prepareForwardSend({operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:H},new AbortController().signal);assert.equal((await f.client.spawnPreparedForwardSend(prepared)).transport,'native-success');await assert.rejects(fs.stat(marker),{code:'ENOENT'});assert.equal(await head(f),H);
 }finally{for(const [key,value]of Object.entries(old)){if(value===undefined)delete process.env[key];else process.env[key]=value;}await f.client.close();}});

test.after(()=>console.log(JSON.stringify({nativeGitFixtures:fixtures,actualGit:true,externalWrites:0,modelCalls:0,permissionClaim:'owned local bare fixture only'})));

test('operation identity is stable per operation and distinct across same-tree operations; no-change has zero send',async()=>{const f=await fixture();try{const first=await healthy(f);const input={operationId:f.operationId,base:first.a.tree,candidate:first.b.tree,basisCommit:f.basis,authorizedDeltaPaths:['file.txt'],publicationInventory:['file.txt','.gitattributes']};const same=await f.client.project(input),different=await f.client.project({...input,operationId:'O-distinct'});assert.equal(same.kind,'projected');assert.equal(different.kind,'projected');assert.equal(same.receipt.projectedCommit,first.result.receipt.projectedCommit);assert.notEqual(different.receipt.projectedCommit,first.result.receipt.projectedCommit);assert.equal(different.receipt.projectedTree,first.result.receipt.projectedTree);await assert.rejects(f.client.prepareForwardSend({operationId:'O-wrong',target:f.target,expectedBase:f.basis,integrationCommit:first.result.receipt.projectedCommit},new AbortController().signal),/operation identity/);
 const clean=await f.source('clean',{'file.txt':K,'.gitattributes':'* merge=union\n'});const unchanged=await f.client.project({...input,operationId:'O-no-change',base:clean.tree,candidate:clean.tree});assert.equal(unchanged.kind,'no-change');assert.equal(await head(f),f.basis);
 }finally{await f.client.close();}});

test('owned client reopens exact unsent objects; config drift refuses and pinned K survives current B advancement',async()=>{const f=await fixture();try{const p=await healthy(f),H=p.result.receipt.projectedCommit;await f.client.close();const reopened=await openNativeGit({gitBinary:git,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true});try{const bprime=await commit(f.root,f.receiver,{'file.txt':K,'.gitattributes':'* merge=union\n','base.txt':'base moved\n'},f.basis);await command(f.root,f.receiver,['update-ref','refs/heads/main',bprime,f.basis]);const basis=await reopened.fetchLocalBasis(f.target,f.basis);assert.equal(basis.commit,f.basis);const integrated=await reopened.buildIntegration({operationId:f.operationId,head:H,expectedBase:bprime});assert.equal(integrated.kind,'candidate',JSON.stringify(integrated));assert.deepEqual(integrated.parents,[bprime,H]);}finally{await reopened.close();}await fs.appendFile(path.join(f.root,'client/client.git/config'),'\n[alias]\n evil = !false\n');await assert.rejects(openNativeGit({gitBinary:git,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true}),/identity mismatch/);}finally{await f.client.close();}});

async function driver(kind){const root=await temporaryDirectory('git-driver'),binary=path.join(root,'git-driver');const quoted=s=>"'"+s.replaceAll("'","'\\''")+"'";await fs.writeFile(binary,`#!/bin/sh\ncmd=other\nfor arg do\n [ "$arg" = merge-base ] && cmd=ancestry\n [ "$arg" = push ] && cmd=push\ndone\nif [ "$cmd" = ancestry ] && [ -f ${quoted(path.join(root,'armed'))} ]; then\n printf entered > ${quoted(path.join(root,'entered'))}\n while [ ! -f ${quoted(path.join(root,'release'))} ]; do /bin/sleep .01; done\nfi\nif [ "$cmd" = push ]; then\n printf push\\n >> ${quoted(path.join(root,'pushes'))}\n ${kind==='drop'?`${quoted(git)} "$@"\n code=$?\n [ "$code" != 0 ] && exit "$code"\n printf accepted > ${quoted(path.join(root,'accepted'))}\n /bin/sleep 60\n exit 0`:`exec ${quoted(git)} "$@"`}\nfi\nexec ${quoted(git)} "$@"\n`,{mode:0o755});return {root,binary};}
async function untilFile(file){const stop=Date.now()+3000;for(;;){try{await fs.stat(file);return;}catch(error){if(error.code!=='ENOENT')throw error;}if(Date.now()>stop)throw Error('Native barrier absent '+file);await new Promise(r=>setTimeout(r,5));}}

test('actual paused native preflight cancellation cannot spawn transport after release',async()=>{const d=await driver('pause'),f=await fixture({gitBinary:d.binary});try{const p=await healthy(f);await fs.writeFile(path.join(d.root,'armed'),'armed');const abort=new AbortController(),preparing=f.client.prepareForwardSend({operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:p.result.receipt.projectedCommit},abort.signal);await untilFile(path.join(d.root,'entered'));abort.abort(Error('Owner cancelled during native preflight'));await assert.rejects(preparing,/unavailable|abort|cancel/i);await fs.writeFile(path.join(d.root,'release'),'release');await assert.rejects(fs.stat(path.join(d.root,'pushes')),{code:'ENOENT'});assert.equal(await head(f),f.basis);}finally{await f.client.close();}});

// Allow native helper startup jitter; the drop driver still holds the accepted response for60s.
// The oracle remains a real accepted send, timed-out UNKNOWN, joined cleanup and no replay.
test('real receiver acceptance then dropped local completion is UNKNOWN and reconciles after owned reopen without repeat',async t=>{const d=await driver('drop'),f=await fixture({gitBinary:d.binary,timeout:1000});try{const p=await healthy(f),input={operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:p.result.receipt.projectedCommit};const prepared=await f.client.prepareForwardSend(input,new AbortController().signal);const sent=await f.client.spawnPreparedForwardSend(prepared);assert.equal(sent.handoff,'started');assert.equal(sent.transport,'uncertain');assert.equal(sent.command.timedOut,true);assert.equal(await fs.readFile(path.join(d.root,'accepted'),'utf8'),'accepted');assert.equal(await head(f),input.integrationCommit);await f.client.close();const reopened=await openNativeGit({gitBinary:d.binary,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true,commandTimeoutMs:1000});try{const observed=await reopened.reconcileForward(input);assert.equal(observed.kind,'contains-integration');assert.equal((await fs.readFile(path.join(d.root,'pushes'),'utf8')).match(/push/g).length,1);t.diagnostic(JSON.stringify({fixture:f.root,driver:d.root,sent,observedKind:observed.kind,causalSendAcceptance:'Only explicit receiver/driver witness here; containment alone is not sender causality'}));}finally{await reopened.close();}}finally{await f.client.close();}});

async function ownerChild(f,binary,input,timeout=10000){const {fork}=await import('node:child_process');const config=path.join(f.root,'native-owner.json');await fs.writeFile(config,JSON.stringify({profile:{gitBinary:binary,ownedClientRoot:path.join(f.root,'client'),commandTimeoutMs:timeout},input}));const child=fork(path.resolve('tests/effects/native-owner-child.mjs'),[config],{execPath:process.execPath,stdio:['ignore','pipe','pipe','ipc']});let errors='';child.stderr.on('data',b=>errors+=b.toString());const messages=[];child.on('message',m=>messages.push(m));const wait=async phase=>{const end=Date.now()+10000;for(;;){const observed=messages.find(m=>m.phase===phase);if(observed)return observed;if(child.exitCode!==null||child.signalCode!==null)throw Error('Native owner exited: '+errors);if(Date.now()>end)throw Error('Native owner phase absent '+phase+' '+errors);await new Promise(r=>setTimeout(r,5));}};return {child,wait,messages};}

test('native owner SIGKILL before launcher leaves missing terminal UNKNOWN/quarantined; no PID absence inference',async t=>{const {reconcileOwnedGitProcesses}=await import('../../dist/effects/index.js');const f=await fixture();try{const p=await healthy(f);await f.client.close();const owner=await ownerChild(f,git,{operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:p.result.receipt.projectedCommit});await owner.wait('prepared');const exit=new Promise(resolve=>owner.child.once('exit',resolve));owner.child.kill('SIGKILL');await exit;const observed=await reconcileOwnedGitProcesses(path.join(f.root,'client'),100);assert.equal(observed.cleanup,'unknown');assert.ok(observed.commands.some(c=>c.cleanup==='unknown'&&/terminal.*absent|ENOENT/i.test(c.reason)));assert.equal(await head(f),f.basis);await assert.rejects(openNativeGit({gitBinary:git,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true}),/quarantin|unknown/i);t.diagnostic(JSON.stringify({fixture:f.root,nativeOwnerPid:owner.child.pid,cleanup:observed.cleanup,receiverUnchanged:true}));}finally{await f.client.close();}});

test('native owner SIGKILL after actual Git acceptance leaves lifeline supervisor cleanup and same-client no-resend reconciliation',async t=>{const {reconcileOwnedGitProcesses}=await import('../../dist/effects/index.js');const d=await driver('drop'),f=await fixture({gitBinary:d.binary});try{const p=await healthy(f),input={operationId:f.operationId,target:f.target,expectedBase:f.basis,integrationCommit:p.result.receipt.projectedCommit};await f.client.close();const owner=await ownerChild(f,d.binary,input);await owner.wait('prepared');owner.child.send('go');await owner.wait('launcher-handed-off');await untilFile(path.join(d.root,'accepted'));const exit=new Promise(resolve=>owner.child.once('exit',resolve));owner.child.kill('SIGKILL');await exit;const cleanup=await reconcileOwnedGitProcesses(path.join(f.root,'client'),2500);assert.equal(cleanup.cleanup,'confirmed',JSON.stringify(cleanup));assert.equal(await head(f),input.integrationCommit);const reopened=await openNativeGit({gitBinary:d.binary,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true});try{assert.equal((await reopened.reconcileForward(input)).kind,'contains-integration');assert.equal((await fs.readFile(path.join(d.root,'pushes'),'utf8')).match(/push/g).length,1);}finally{await reopened.close();}t.diagnostic(JSON.stringify({fixture:f.root,nativeOwnerPid:owner.child.pid,cleanup:cleanup.cleanup,actualReceiverContainsOperation:true,noResend:true}));}finally{await f.client.close();}});

test('trusted binary inside owned client root refuses before spawn; external Homebrew Git remains usable',async t=>{
 const root=await temporaryDirectory('native-git-trust'),clientRoot=path.join(root,'client'),marker=path.join(root,'executed');
 await fs.mkdir(clientRoot,{mode:0o700});
 const binary=path.join(clientRoot,'git-wrapper');
 await fs.writeFile(binary,`#!/bin/sh\nprintf executed > '${marker}'\nexit 1\n`,{mode:0o755});
 await assert.rejects(openNativeGit({gitBinary:binary,ownedClientRoot:clientRoot}),/outside owned client root/);
 await assert.rejects(fs.stat(marker),{code:'ENOENT'});
 const alias=path.join(root,'client-alias');await fs.symlink(clientRoot,alias);
 await assert.rejects(openNativeGit({gitBinary:binary,ownedClientRoot:alias}),/outside owned client root/);
 await assert.rejects(fs.stat(marker),{code:'ENOENT'});
 const healthy=await openNativeGit({gitBinary:git,ownedClientRoot:path.join(root,'healthy')});await healthy.close();
 t.diagnostic(JSON.stringify({fixture:root,rejectedOwnedBinaryBeforeSpawn:true,rejectedCanonicalAliasBeforeSpawn:true,externalGitOpenedAndClosed:true}));
});

test('native captured census validates preserved dependency links and discloses regular-file projection limits',async t=>{
 const f=await fixture();
 try {
  const tree=async(name,body,extra={})=>{
   const original=await f.source(name,{'file.txt':body,'.gitattributes':'* merge=union\n','node_modules/pkg/cli.js':'console.log("owned dependency");\n',...extra});
   await fs.mkdir(path.join(original.live,'manual/chap'),{recursive:true});
   await fs.mkdir(path.join(original.live,'node_modules/.bin'));await fs.symlink('../pkg/cli.js',path.join(original.live,'node_modules/.bin/tool'));
   const root=path.join(f.root,name+'-linked'),receipt=await freeze(original.live,root,{});return{versionId:name,root,...receipt};
  };
  const manual='manual/chapter/notes.txt';
  const base=await tree('link-base',S),candidate=await tree('link-candidate',C,{[manual]:'published\n'});
  const input={operationId:f.operationId,base,candidate,basisCommit:f.basis,authorizedDeltaPaths:['file.txt',manual],publicationInventory:['file.txt','.gitattributes',manual]};
  const projected=await f.client.project(input);assert.equal(projected.kind,'projected',JSON.stringify(projected));
  assert.ok(projected.receipt.effectiveDifferences.some(item=>item.path==='node_modules/.bin/tool'&&item.reason.includes('dependency link')));
  const omittedDirectories=projected.receipt.effectiveDifferences.filter(item=>item.reason==='Captured directory presence not represented in Git tree').map(item=>item.path);
  assert.ok(omittedDirectories.includes('manual/chap'));
  assert.ok(!omittedDirectories.includes('manual')&&!omittedDirectories.includes('manual/chapter'));
  const alias=path.join(candidate.root,'node_modules/.bin/tool');await fs.unlink(alias);await fs.symlink('../pkg/missing.js',alias);
  const tampered=await f.client.project(input);assert.equal(tampered.kind,'unavailable');assert.match(tampered.reason,/link changed/);
  await fs.unlink(alias);await fs.symlink('../pkg/cli.js',alias);
  const publication=await f.client.project({...input,publicationInventory:[...input.publicationInventory,'node_modules/.bin/tool']});assert.equal(publication.kind,'unavailable');assert.match(publication.reason,/link publication unsupported/);
 } finally {await f.client.close();}
});
test('receiver ref observation selects the exact ref despite a tail-matching branch',async()=>{const f=await fixture();try{
 assert.equal((await f.client.observeLocalRef(f.target)).commit,f.basis);
 const other=await commit(f.root,f.receiver,{'other.txt':'tail-matching branch\n'});await command(f.root,f.receiver,['update-ref','refs/heads/x/refs/heads/main',other]);
 assert.equal((await f.client.observeLocalRef(f.target)).commit,f.basis);
 await command(f.root,f.receiver,['update-ref','-d','refs/heads/main']);
 assert.equal((await f.client.observeLocalRef(f.target)).commit,null);
}finally{await f.client.close();}});
test('publication inventory refuses NTFS/HFS spellings of .git but keeps ordinary dotfiles',async()=>{
 for(const [inventory,refused] of [[['file.txt','.gitattributes','.GIT./config'],true],[['file.txt','.gitattributes','.git /hooks/x'],true],[['file.txt','.gitattributes','git~1/config'],true],[['file.txt','.gitattributes','.g\u200cit/config'],true],[['file.txt','.gitattributes','.git::$INDEX_ALLOCATION/config'],true],[['file.txt','.gitattributes','git~1./config'],true],[['file.txt','.gitattributes','.github/workflow.yml'],false],[['file.txt','.gitattributes','.gitignore'],false]]){
  const f=await fixture();try{const p=await f.project(S,C,{inventory});if(refused){assert.notEqual(p.result.kind,'projected',inventory[2]);assert.match(JSON.stringify(p.result),/Git administration is not publication product/,inventory[2]);}else assert.equal(p.result.kind,'projected');}finally{await f.client.close();}
 }
});
