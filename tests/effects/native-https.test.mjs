import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import https from 'node:https';
import {spawn,execFile,fork} from 'node:child_process';
import {promisify} from 'node:util';
import {createOwnedHttpsGitFixture,openGitHubHttpsGit} from '../../dist/effects/index.js';
const exec=promisify(execFile),git='/opt/homebrew/bin/git',token='fixture-native-secret-abc123';
const env=root=>({PATH:'/opt/homebrew/bin:/usr/bin:/bin',HOME:root,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'f@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'f@example.invalid'});
async function command(root,repo,args,input){return new Promise((resolve,reject)=>{const p=spawn(git,[`--git-dir=${repo}`,...args],{env:env(root),stdio:['pipe','pipe','pipe']});const out=[],err=[];p.stdout.on('data',b=>out.push(b));p.stderr.on('data',b=>err.push(b));p.on('error',reject);p.on('close',c=>c===0?resolve(Buffer.concat(out)):reject(Error(Buffer.concat(err).toString())));p.stdin.end(input);});}
async function commit(root,repo,parent,label){const blob=(await command(root,repo,['hash-object','-w','--stdin'],Buffer.from(label))).toString().trim();const tree=(await command(root,repo,['mktree'],Buffer.from(`100644 blob ${blob}\tfile.txt\n`))).toString().trim();return(await command(root,repo,['commit-tree',tree,...(parent?['-p',parent]:[])],Buffer.from(label))).toString().trim();}
async function fixture(options={}){
 const root=await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'gitjig-native-https-')));await fs.chmod(root,0o700);await fs.mkdir(path.join(root,'owner'),{mode:0o700});
 const receiver=path.join(root,'owner/repo.git');await exec(git,['init','--bare','--template=',receiver],{env:env(root)});await command(root,receiver,['config','http.receivepack','true']);const B=await commit(root,receiver,null,'base');await command(root,receiver,['update-ref','refs/heads/main',B]);
 const key=path.join(root,'key.pem'),ca=path.join(root,'ca.pem');await exec('/usr/bin/openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-keyout',key,'-out',ca,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1']);await fs.chmod(key,0o600);await fs.chmod(ca,0o600);
 const execPath=(await exec(git,['--exec-path'])).stdout.trim(),requests=[],sockets=new Set();let origin;
 const server=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(ca),maxVersion:'TLSv1.2'},async(req,res)=>{
  requests.push({path:req.url,authorized:req.headers.authorization==='Basic '+Buffer.from('x-access-token:'+token).toString('base64')});
  if(options.redirect){res.writeHead(302,{location:options.redirect});res.end();return;}
  if(options.stall){return;}
  const good=req.headers.authorization==='Basic '+Buffer.from('x-access-token:'+token).toString('base64');if(!good){res.writeHead(401,{'www-authenticate':'Basic realm="fixture"'});res.end();return;}
  if(options.readOnly&&req.url.includes('git-receive-pack')){res.writeHead(403);res.end('read only');return;}
  const url=new URL(req.url,origin);const p=spawn(path.join(execPath,'git-http-backend'),[],{env:{...env(root),GIT_PROJECT_ROOT:root,GIT_HTTP_EXPORT_ALL:'1',PATH_INFO:url.pathname,QUERY_STRING:url.search.slice(1),REQUEST_METHOD:req.method,CONTENT_TYPE:req.headers['content-type']??'',CONTENT_LENGTH:req.headers['content-length']??'',REMOTE_USER:'fixture-user'},stdio:['pipe','pipe','pipe']});const out=[];p.stdout.on('data',b=>out.push(b));p.stderr.resume();p.on('close',()=>{const data=Buffer.concat(out),end=data.indexOf('\r\n\r\n');if(end<0){res.writeHead(500);res.end();return;}const headers={};let status=200;for(const line of data.subarray(0,end).toString().split('\r\n')){const i=line.indexOf(':');if(i<0)continue;const name=line.slice(0,i),value=line.slice(i+1).trim();if(name.toLowerCase()==='status')status=Number(value.split(' ')[0]);else headers[name]=value;}if(options.dropAfterReceive&&url.pathname.endsWith('/git-receive-pack'))return;res.writeHead(status,headers);res.end(data.subarray(end+4));});req.pipe(p.stdin);p.stdin.on('error',()=>{});
 });server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='https://127.0.0.1:'+server.address().port;
 const target={host:'github.com',repositoryId:9,repositoryNodeId:'R9',owner:'owner',repository:'repo',ref:'refs/heads/main'};
 const open=(patch={},name='client')=>createOwnedHttpsGitFixture({gitBinary:git,ownedClientRoot:path.join(root,name),commandTimeoutMs:2000},{origin,caFile:ca,token,credentialSessionId:'fixture-native-session',execPath,...patch});
 return {root,receiver,B,target,requests,origin,ca,execPath,open,async close(){for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));}};
}
async function treeFiles(root){const result=[];for(const entry of await fs.readdir(root,{withFileTypes:true})){const p=path.join(root,entry.name);if(entry.isDirectory())result.push(...await treeFiles(p));else if(entry.isFile())result.push(p);}return result;}

test('actual native TLS existing-ref conditional push and private FD4 auth do not persist token; malformed normal opener refuses',async t=>{
 const f=await fixture();let client;try{client=await f.open();await assert.rejects(openGitHubHttpsGit(),/Explicit normal Git profile and captured credential required/);await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'client/client.git'),f.B,'gitjig-operation: healthy');const input={operationId:'healthy',target:f.target,expectedBase:f.B,integrationCommit:I};const prepared=await client.prepareHttpsForwardSend(input,new AbortController().signal);const result=await client.spawnPreparedHttpsForwardSend(prepared);assert.equal(result.transport,'native-success',JSON.stringify(result));assert.equal((await command(f.root,f.receiver,['rev-parse',f.target.ref])).toString().trim(),I);assert.equal((await client.reconcileHttpsForward(input)).kind,'contains-integration');assert.throws(()=>client.spawnPreparedHttpsForwardSend(prepared),/consumed/);await client.close();client=null;
 const encoded=Buffer.from('x-access-token:'+token).toString('base64');for(const file of await treeFiles(path.join(f.root,'client'))){const b=await fs.readFile(file);assert.equal(b.includes(token),false,file);assert.equal(b.includes(encoded),false,file);}assert.ok(f.requests.every(r=>r.authorized));t.diagnostic(JSON.stringify({fixture:f.root,requests:f.requests.length,receiver:I,credentialSession:'fixture-native-session',normalCanonicalProviderAcceptance:'pending'}));
 }finally{if(client)await client.close();await f.close();}
});

test('actual stale native B lease refuses overwrite and weak same-target auth cannot push',async()=>{
 const f=await fixture();let client;try{client=await f.open();await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'client/client.git'),f.B,'intended'),input={operationId:'race',target:f.target,expectedBase:f.B,integrationCommit:I};const p=await client.prepareHttpsForwardSend(input,new AbortController().signal);const other=await commit(f.root,f.receiver,f.B,'other');await command(f.root,f.receiver,['update-ref',f.target.ref,other,f.B]);const sent=await client.spawnPreparedHttpsForwardSend(p);assert.equal(sent.transport,'native-rejection');assert.equal(sent.command.stdout.trim().split('\n').at(-1),'Done');assert.equal((await command(f.root,f.receiver,['rev-parse',f.target.ref])).toString().trim(),other);}finally{await client?.close();await f.close();}
 const weak=await fixture({readOnly:true});try{client=await weak.open();await client.fetchHttpsBasis(weak.target,weak.B);const I=await commit(weak.root,path.join(weak.root,'client/client.git'),weak.B,'weak');const p=await client.prepareHttpsForwardSend({operationId:'weak',target:weak.target,expectedBase:weak.B,integrationCommit:I},new AbortController().signal);assert.notEqual((await client.spawnPreparedHttpsForwardSend(p)).transport,'native-success');assert.equal((await command(weak.root,weak.receiver,['rev-parse',weak.target.ref])).toString().trim(),weak.B);}finally{await client?.close();await weak.close();}
});

test('owned HTTPS reads prove a synchronized source commit and its objects without another receiver update', async () => {
 const f=await fixture();let client;
 try {
  const authored=await commit(f.root,f.receiver,f.B,'reviewed source');
  const target={...f.target,ref:'refs/heads/source'};
  await command(f.root,f.receiver,['update-ref',target.ref,authored]);
  const newEntry=(await command(f.root,f.receiver,['hash-object','-w','--stdin'],Buffer.from('peer change'))).toString().trim();
  const forTree=async state=>Buffer.concat([await command(f.root,f.receiver,['ls-tree',state]),Buffer.from(`100644 blob ${newEntry}\tpeer.txt\n`)]);
  const otherTree=(await command(f.root,f.receiver,['mktree'],await forTree(f.B))).toString().trim();
  const other=(await command(f.root,f.receiver,['commit-tree',otherTree,'-p',f.B],Buffer.from('concurrent target advance'))).toString().trim();
  await command(f.root,f.receiver,['update-ref',f.target.ref,other,f.B]);
  const tree=(await command(f.root,f.receiver,['mktree'],await forTree(authored))).toString().trim();
  const shared=(await command(f.root,f.receiver,['commit-tree',tree,'-p',authored,'-p',other],Buffer.from('synchronized source'))).toString().trim();
  await command(f.root,f.receiver,['update-ref',target.ref,shared,authored]);
  client=await f.open();
  const observed=await client.fetchHttpsPinnedBasis(target,authored);
  assert.equal(observed.observedBase,shared);
  await client.fetchHttpsBasis(f.target,other);
  const proof=await client.verifyHttpsSourceSynchronization(target,authored,other,shared);
  assert.equal(proof.tree,tree);
  const current=await client.inspectFetchedHttpsCommit(target,shared);
  assert.equal(current.tree,tree);
  assert.equal(current.commit,shared);
  assert.deepEqual(current.parents,[authored,other]);
  assert.deepEqual(current.files.map(file=>file.path),['file.txt','peer.txt']);
  const forged=(await command(f.root,f.receiver,['commit-tree',otherTree,'-p',shared],Buffer.from('unexpected change outside synchronization'))).toString().trim();
  await command(f.root,f.receiver,['update-ref',target.ref,forged,shared]);
  await client.fetchHttpsBasis(target,forged);
  await assert.rejects(client.verifyHttpsSourceSynchronization(target,authored,other,forged),/does not match the clean native merge/);
  await command(f.root,f.receiver,['update-ref',target.ref,other,forged]);
  await assert.rejects(client.fetchHttpsPinnedBasis(target,authored));
  assert.equal(f.requests.filter(row=>row.path.endsWith('/git-receive-pack')).length,0);
 } finally {await client?.close();await f.close();}
});

for (const concurrent of [false, true]) test(
    concurrent ? 'an exact published head already landed by another writer does not establish send causality'
        : 'conditional HTTPS push lands the exact published head at the authorized base',
    async () => {
    const f = await fixture();
    let client;
    try {
        client = await f.open();
        const head = await commit(f.root, f.receiver, f.B, 'Reviewed PR head');
        const headRef = { ...f.target, ref: 'refs/heads/reviewed' };
        await command(f.root, f.receiver, ['update-ref', headRef.ref, head]);
        await client.fetchHttpsBasis(headRef, head);
        const input = { operationId: 'indirect-noop', target: f.target, expectedBase: f.B, integrationCommit: head };
        const prepared = await client.prepareHttpsForwardSend(input, new AbortController().signal);
        if (concurrent)
            await command(f.root, f.receiver, ['update-ref', f.target.ref, head, f.B]);
        const result = await client.spawnPreparedHttpsForwardSend(prepared);
        assert.equal(result.command.exitCode, 0);
        if (concurrent)
            assert.match(result.command.stdout, /\[up to date\]/);
        assert.equal(result.transport, concurrent ? 'uncertain' : 'native-success');
        assert.equal((await command(f.root, f.receiver, ['rev-parse', f.target.ref])).toString().trim(), head);
        assert.equal((await client.reconcileHttpsForward(input)).kind, 'contains-integration');
    } finally {
        await client?.close();
        await f.close();
    }
});


test('actual invalid CA/redirect/wrong credential and stalled cancellation refuse without fallback',async()=>{
 const f=await fixture(),other=await fixture();let client;
 try{client=await f.open({caFile:other.ca});await assert.rejects(client.observeHttpsRef(f.target));assert.equal(f.requests.length,0);await client.close();client=null;
 client=await f.open({token:'fixture-expired'},'expired');await assert.rejects(client.observeHttpsRef(f.target));assert.ok(f.requests.every(r=>!r.authorized));await client.close();client=null;
 }finally{await client?.close();await f.close();await other.close();}
 const destination=await fixture(),redirect=await fixture({redirect:destination.origin+'/owner/repo.git/info/refs'});try{client=await redirect.open();await assert.rejects(client.observeHttpsRef(redirect.target));assert.equal(destination.requests.length,0);}finally{await client?.close();await redirect.close();await destination.close();}
 const stalled=await fixture({stall:true});try{client=await stalled.open();const abort=new AbortController(),pending=client.observeHttpsRef(stalled.target,abort.signal);await until(()=>stalled.requests.length>0);abort.abort();await assert.rejects(pending);await client.close();client=null;}finally{await client?.close();await stalled.close();}
});
async function until(predicate,ms=5000){const end=Date.now()+ms;for(;;){if(await predicate())return;if(Date.now()>end)throw Error('Native HTTPS barrier absent');await new Promise(r=>setTimeout(r,5));}}

test('actual supervisor partial FD4 envelope terminates before Git and records exact cleanup',async()=>{
 const f=await fixture();let client;try{client=await f.open();await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'client/client.git'),f.B,'partial');await client.prepareHttpsForwardSend({operationId:'partial',target:f.target,expectedBase:f.B,integrationCommit:I},new AbortController().signal);
 const runs=path.join(f.root,'client/runs');let directory;for(const id of await fs.readdir(runs)){const d=JSON.parse(await fs.readFile(path.join(runs,id,'descriptor.json'),'utf8'));if(d.argv.includes('push'))directory=path.join(runs,id);}assert.ok(directory);
 const before=f.requests.length,child=fork(path.resolve('dist/effects/git-process-child.js'),[path.join(directory,'descriptor.json')],{stdio:['ignore','ignore','pipe','ipc','pipe']});child.stderr.resume();const frame=Buffer.alloc(7);frame.writeUInt32BE(20);frame.write('abc',4);child.stdio[4].end(frame);await new Promise(r=>child.once('exit',r));const result=JSON.parse(await fs.readFile(path.join(directory,'result.json'),'utf8'));assert.equal(result.gitStarted,false);assert.equal(result.cleanup,'confirmed');assert.equal(f.requests.length,before);assert.equal((await command(f.root,f.receiver,['rev-parse',f.target.ref])).toString().trim(),f.B);
 }finally{await client?.close();await f.close();}
});

test('actual hostile ambient Git environment cannot select helper, proxy, trace or TLS bypass',async()=>{
 const f=await fixture();let client;const planted={GIT_CONFIG_PARAMETERS:"'credential.helper=!touch /nonexistent-gitjig-ambient-marker'",GIT_ASKPASS:'/nonexistent-askpass',GIT_SSL_NO_VERIFY:'1',GIT_EXEC_PATH:'/nonexistent-exec',GIT_TRACE_CURL:'1',HTTPS_PROXY:'http://127.0.0.1:1'};const saved=Object.fromEntries(Object.keys(planted).map(k=>[k,process.env[k]]));
 try{Object.assign(process.env,planted);client=await f.open();assert.equal((await client.observeHttpsRef(f.target)).commit,f.B);await client.close();client=null;for(const file of await treeFiles(path.join(f.root,'client/runs'))){const b=await fs.readFile(file);assert.equal(b.includes(token),false,file);assert.equal(b.includes('Authorization: Basic '),false,file);}}
 finally{for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await client?.close();await f.close();}
});

test('actual same immutable host session feeds REST and native HTTPS even when caller options change',async()=>{
 const {createOwnedPublicationSession}=await import('../../dist/platform/github-publication-session.js');const {default:http}=await import('node:http');const f=await fixture(),headers=[];const rest=http.createServer((req,res)=>{headers.push(req.headers.authorization);res.writeHead(200,{'content-type':'application/json','x-oauth-scopes':'repo'});res.end(JSON.stringify(req.url==='/user'?{id:7,type:'User',login:'owner'}:{id:9,node_id:'R9',full_name:'owner/repo',url:'https://api.github.com/repos/owner/repo',owner:{id:7,type:'User',login:'owner'},private:false,visibility:'public',permissions:{admin:true},archived:false,disabled:false,has_issues:true}));});await new Promise(r=>rest.listen(0,'127.0.0.1',r));let client;
 try{const options={origin:'http://127.0.0.1:'+rest.address().port,token};const session=createOwnedPublicationSession(options);options.token='fixture-expired';const observed=await session.observePublicationCapability({expectedUserId:7,target:{owner:'owner',repository:'repo',repositoryId:9,repositoryNodeId:'R9',visibility:'public'},action:'create-comment'});assert.equal(observed.state,'matched');client=await session.openOwnedNativeHttps({gitBinary:git,ownedClientRoot:path.join(f.root,'captured')},{origin:f.origin,caFile:f.ca,execPath:f.execPath,token:'ignored-injected-token'});const actual=await client.observeHttpsRef(f.target);assert.equal(actual.commit,f.B);assert.equal(actual.credentialSessionId,session.credentialSessionId);assert.ok(headers.every(v=>v==='Bearer '+token));assert.ok(f.requests.every(v=>v.authorized));}
 finally{await client?.close();await new Promise(r=>rest.close(r));await f.close();}
});

test('actual split secret echo is sanitized before native stdout/stderr journals',async()=>{
 const f=await fixture();let client;try{const wrapper=path.join(f.root,'trusted-git-echo');await fs.writeFile(wrapper,`#!/bin/sh\nif [ -n "$GITJIG_HTTP_AUTH" ]; then\n printf '%s' 'fixture-native-' >&2\n printf '%s\\n' 'secret-abc123' >&2\n printf '%s\\n' "$GITJIG_HTTP_AUTH" >&2\nfi\nexec /opt/homebrew/bin/git "$@"\n`,{mode:0o755});client=await createOwnedHttpsGitFixture({gitBinary:wrapper,ownedClientRoot:path.join(f.root,'echo')},{origin:f.origin,caFile:f.ca,execPath:f.execPath,token,credentialSessionId:'echo-session'});assert.equal((await client.observeHttpsRef(f.target)).commit,f.B);await client.close();client=null;for(const file of await treeFiles(path.join(f.root,'echo'))){const b=await fs.readFile(file);assert.equal(b.includes(token),false,file);assert.equal(b.includes(Buffer.from('x-access-token:'+token).toString('base64')),false,file);}}
 finally{await client?.close();await f.close();}
});

test('actual owner SIGKILL after backend accepts I leaves supervised cleanup and no-resend reconciliation',async t=>{
 const {reconcileOwnedGitProcesses}=await import('../../dist/effects/index.js');const f=await fixture({dropAfterReceive:true});let client,owner;
 try{client=await f.open();await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'client/client.git'),f.B,'gitjig-operation: crash'),input={operationId:'crash',target:f.target,expectedBase:f.B,integrationCommit:I};await client.close();client=null;
 owner=fork(path.resolve('tests/effects/native-https-owner-child.mjs'),[],{stdio:['ignore','ignore','pipe','ipc']});owner.stderr.resume();const messages=[];owner.on('message',m=>messages.push(m));owner.send({profile:{gitBinary:git,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true,commandTimeoutMs:5000},https:{origin:f.origin,caFile:f.ca,execPath:f.execPath,credentialSessionId:'crash-session'},input});await until(()=>messages.some(m=>m.phase==='prepared'));owner.send('go');await until(()=>messages.some(m=>m.phase==='launched'));await until(async()=>{return(await command(f.root,f.receiver,['rev-parse',f.target.ref])).toString().trim()===I;});const exit=new Promise(r=>owner.once('exit',r));owner.kill('SIGKILL');await exit;const cleanup=await reconcileOwnedGitProcesses(path.join(f.root,'client'),2500);assert.equal(cleanup.cleanup,'confirmed',JSON.stringify(cleanup));client=await createOwnedHttpsGitFixture({gitBinary:git,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true},{origin:f.origin,caFile:f.ca,execPath:f.execPath,token,credentialSessionId:'fresh-crash-session'});assert.equal((await client.reconcileHttpsForward(input)).kind,'contains-integration');assert.equal(f.requests.filter(r=>r.path.endsWith('/git-receive-pack')).length,1);t.diagnostic(JSON.stringify({fixture:f.root,actualReceiver:I,cleanup:cleanup.cleanup,pushCount:1,transport:'uncertain',readOnlyRecovery:true}));}
 finally{if(owner?.exitCode===null&&owner?.signalCode===null)owner.kill('SIGKILL');await client?.close();await f.close();}
});

test('actual owner death while credential pipe is incomplete never starts Git and reconciles owned cleanup',async()=>{
 const {reconcileOwnedGitProcesses}=await import('../../dist/effects/index.js');const f=await fixture();let client,owner;try{client=await f.open();await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'client/client.git'),f.B,'startup');await client.close();client=null;const before=f.requests.length;
 owner=fork(path.resolve('tests/effects/native-https-owner-child.mjs'),[],{stdio:['ignore','ignore','pipe','ipc']});owner.stderr.resume();const messages=[];owner.on('message',m=>messages.push(m));owner.send({pauseAuth:true,profile:{gitBinary:git,ownedClientRoot:path.join(f.root,'client'),resumeOwned:true,commandTimeoutMs:1500},https:{origin:f.origin,caFile:f.ca,execPath:f.execPath,credentialSessionId:'startup-session'},input:{operationId:'startup',target:f.target,expectedBase:f.B,integrationCommit:I}});await until(()=>messages.some(m=>m.phase==='auth-pending'));const exit=new Promise(r=>owner.once('exit',r));owner.kill('SIGKILL');await exit;const cleanup=await reconcileOwnedGitProcesses(path.join(f.root,'client'),2500);assert.equal(cleanup.cleanup,'confirmed',JSON.stringify(cleanup));assert.equal((await command(f.root,f.receiver,['rev-parse',f.target.ref])).toString().trim(),f.B);const rows=[];for(const name of await fs.readdir(path.join(f.root,'client/runs'))){const root=path.join(f.root,'client/runs',name);const d=JSON.parse(await fs.readFile(path.join(root,'descriptor.json'),'utf8'));if(d.argv.includes('push'))rows.push(JSON.parse(await fs.readFile(path.join(root,'result.json'),'utf8')));}assert.equal(rows.length,1);assert.equal(rows[0].gitStarted,false);assert.ok(f.requests.slice(before).every(r=>!r.path.includes('git-receive-pack')));
 }finally{if(owner?.exitCode===null&&owner?.signalCode===null)owner.kill('SIGKILL');await client?.close();await f.close();}
});

test('fetched object storage has explicit post-transfer admission cap, not a claimed hard wire quota',async()=>{
 const f=await fixture();let client;try{client=await createOwnedHttpsGitFixture({gitBinary:git,ownedClientRoot:path.join(f.root,'small'),maxBytes:1},{origin:f.origin,caFile:f.ca,execPath:f.execPath,token,credentialSessionId:'small'});await assert.rejects(client.fetchHttpsBasis(f.target,f.B),/post-transfer admission bound/);assert.ok(f.requests.length>0);}finally{await client?.close();await f.close();}
});

test('actual missing and oversized FD4 envelopes cannot start Git or leave inferred-clean gaps',async()=>{
 for(const mode of ['missing','oversized']){const f=await fixture();let client;try{client=await f.open();await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'client/client.git'),f.B,mode);await client.prepareHttpsForwardSend({operationId:mode,target:f.target,expectedBase:f.B,integrationCommit:I},new AbortController().signal);let directory;for(const id of await fs.readdir(path.join(f.root,'client/runs'))){const root=path.join(f.root,'client/runs',id),d=JSON.parse(await fs.readFile(path.join(root,'descriptor.json'),'utf8'));if(d.argv.includes('push'))directory=root;}const before=f.requests.length;const helper=fork(path.resolve('dist/effects/git-process-child.js'),[path.join(directory,'descriptor.json')],{stdio:['ignore','ignore','pipe','ipc','pipe']});helper.stderr.resume();helper.stdio[4].on('error',()=>{});helper.stdio[4].end(mode==='missing'?Buffer.alloc(0):Buffer.alloc(9000));await new Promise(r=>helper.once('exit',r));const result=JSON.parse(await fs.readFile(path.join(directory,'result.json'),'utf8'));assert.equal(result.gitStarted,false);assert.equal(result.cleanup,'confirmed');assert.equal(f.requests.length,before);}finally{await client?.close();await f.close();}}
});

test('actual cancellation during HTTPS native preflight cannot later launch the prepared push',async()=>{
 const f=await fixture();let client;try{const wrapper=path.join(f.root,'trusted-git-pause'),armed=path.join(f.root,'armed'),entered=path.join(f.root,'entered');await fs.writeFile(wrapper,`#!/bin/sh\nfor arg do\n if [ "$arg" = ls-remote ] && [ -f '${armed}' ]; then\n  printf entered > '${entered}'\n  /bin/sleep 60\n fi\ndone\nexec /opt/homebrew/bin/git "$@"\n`,{mode:0o755});client=await createOwnedHttpsGitFixture({gitBinary:wrapper,ownedClientRoot:path.join(f.root,'paused'),commandTimeoutMs:2000},{origin:f.origin,caFile:f.ca,execPath:f.execPath,token,credentialSessionId:'paused'});await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'paused/client.git'),f.B,'cancel');await fs.writeFile(armed,'armed');const abort=new AbortController(),preparing=client.prepareHttpsForwardSend({operationId:'cancel',target:f.target,expectedBase:f.B,integrationCommit:I},abort.signal);await until(async()=>fs.stat(entered).then(()=>true,()=>false));abort.abort();await assert.rejects(preparing);for(const name of await fs.readdir(path.join(f.root,'paused/runs'))){const d=JSON.parse(await fs.readFile(path.join(f.root,'paused/runs',name,'descriptor.json'),'utf8'));assert.equal(d.argv.includes('push'),false);}assert.equal((await command(f.root,f.receiver,['rev-parse',f.target.ref])).toString().trim(),f.B);}finally{await client?.close();await f.close();}
});

test('HTTPS helper inside owned client refuses before top-level Git starts',async()=>{
 const f=await fixture();try{const root=path.join(f.root,'untrusted'),execPath=path.join(root,'exec');await fs.mkdir(execPath,{recursive:true,mode:0o700});await fs.writeFile(path.join(execPath,'git-remote-https'),'#!/bin/sh\nexit 1\n',{mode:0o755});await assert.rejects(createOwnedHttpsGitFixture({gitBinary:git,ownedClientRoot:root},{origin:f.origin,caFile:f.ca,execPath,token,credentialSessionId:'untrusted'}),/helper/);assert.equal(f.requests.length,0);await assert.rejects(fs.stat(path.join(root,'runs')),{code:'ENOENT'});}finally{await f.close();}
});

test('close owns actual HTTPS command admission and direct final push preparation before journal reconciliation',async()=>{
 const immediate=await fixture();let client;try{client=await immediate.open();let settled=false;const pending=client.observeHttpsRef(immediate.target).finally(()=>settled=true);const observed=pending.then(()=>null,e=>e);await client.close();assert.equal(settled,true);assert.ok(await observed);assert.equal(immediate.requests.length,0);client=null;}finally{await client?.close();await immediate.close();}
 const direct=await fixture();try{client=await direct.open();await client.fetchHttpsBasis(direct.target,direct.B);const I=await commit(direct.root,path.join(direct.root,'client/client.git'),direct.B,'close-final-admission');const original=client.prepareCommand.bind(client);let closing,settled=false;client.prepareCommand=(args,...rest)=>{const actual=original(args,...rest);if(args[0]==='push')closing=client.close();return actual;};const pending=client.prepareHttpsForwardSend({operationId:'close-final',target:direct.target,expectedBase:direct.B,integrationCommit:I},new AbortController().signal).finally(()=>settled=true);const outcome=pending.then(()=>null,e=>e);await until(()=>!!closing);await closing;assert.equal(settled,true);assert.ok(await outcome);assert.equal(direct.requests.filter(r=>r.path.endsWith('/git-receive-pack')).length,0);client=null;}finally{await client?.close();await direct.close();}
});

test('actual stale TLS rejection with deliberately incomplete or extra native porcelain stays uncertain',async()=>{
 for(const variant of ['missing-done','extra-row','oversized-prefix']){
  const f=await fixture();let client;
  try{
   const binary=path.join(f.root,'diagnostic-git.cjs');
   await fs.writeFile(binary,`#!${process.execPath}\nconst {spawnSync}=require('node:child_process'); const r=spawnSync(${JSON.stringify(git)},process.argv.slice(2),{env:process.env,input:require('node:fs').readFileSync(0)});let out=r.stdout;if(process.argv.includes('push')){let s=out.toString();${variant==='missing-done' ? "s=s.replace(/Done\\n$/, '');" : variant==='extra-row' ? "s=s.replace('Done\\n','!\\textra:refs/heads/other\\t[rejected] (stale info)\\nDone\\n');" : "s+='x'.repeat(4096);"}out=Buffer.from(s);}process.stdout.write(out);process.stderr.write(r.stderr);process.exit(r.status??1);\n`,{mode:0o700});
   client=await createOwnedHttpsGitFixture({gitBinary:binary,ownedClientRoot:path.join(f.root,'client'),commandTimeoutMs:2000,maxOutputBytes:1024},{origin:f.origin,caFile:f.ca,token,credentialSessionId:'diagnostic-'+variant,execPath:f.execPath});
   await client.fetchHttpsBasis(f.target,f.B);const I=await commit(f.root,path.join(f.root,'client/client.git'),f.B,'intended');
   const h=await client.prepareHttpsForwardSend({operationId:'partial',target:f.target,expectedBase:f.B,integrationCommit:I},new AbortController().signal);
   const peer=await commit(f.root,f.receiver,f.B,'peer');await command(f.root,f.receiver,['update-ref',f.target.ref,peer,f.B]);
   const sent=await client.spawnPreparedHttpsForwardSend(h);if(variant!=='oversized-prefix')assert.equal(sent.command.exitCode,1);else assert.equal(sent.command.truncated,true);assert.equal(sent.transport,'uncertain');
   assert.equal((await command(f.root,f.receiver,['rev-parse',f.target.ref])).toString().trim(),peer);
  }finally{await client?.close();await f.close();}
 }
});
test('HTTPS ref observation selects the exact ref despite a tail-matching branch',async()=>{
 const f=await fixture();let client;try{await command(f.root,f.receiver,['update-ref','refs/heads/x/refs/heads/main',f.B]);client=await f.open();assert.equal((await client.observeHttpsRef(f.target)).commit,f.B);}
 finally{await client?.close();await f.close();}
});
