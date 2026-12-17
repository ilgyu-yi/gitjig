/** Local engine only, with an explicitly selected image containing the current helper. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createScope} from '../../dist/execution/container-scope.js';
import {runtimeFixtureProfile,runtimeFixtureConfig,runtimeFixtureRoot} from './profile.mjs';

test('actual owned engine accepts a configured read above sixteen MiB and preserves path and byte guards',{timeout:60000},async t=>{
 const parent=await runtimeFixtureRoot(),profile=runtimeFixtureProfile(),dockerConfigDirectory=runtimeFixtureConfig();
 const root=await fs.mkdtemp(path.join(parent,'operational-runtime-'));await fs.chmod(root,0o700);let scope,passed=false;
 t.after(async()=>{if(scope)assert.equal((await scope.close()).state,'removed');if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained runtime limits: '+root);});
 const workRoot=path.join(root,'work'),stateRoot=path.join(root,'state');await fs.mkdir(workRoot,{mode:0o700});await fs.mkdir(stateRoot,{mode:0o700});
 const literal='complete source line\n'.repeat(1024*1024);assert.ok(Buffer.byteLength(literal)>16*1024*1024);await fs.writeFile(path.join(workRoot,'large.txt'),literal,{mode:0o600});await fs.writeFile(path.join(workRoot,'small.txt'),'small\n',{mode:0o600});
 scope=await createScope({...profile,dockerConfigDirectory,
  workRoot,stateRoot,workId:'operational-limits',runId:'current-runtime-helper',readOnlyWork:true,maxOutputBytes:64*1024*1024,defaultTimeoutMs:7200000});
 const expected=createHash('sha256').update(await fs.readFile(new URL('../../runtime/io-helper.mjs',import.meta.url))).digest('hex');
 const identity=await scope.execute('sha256sum /opt/gitjig/io-helper.mjs',{timeoutMs:10000});assert.equal(identity.exitCode,0);assert.equal(identity.stdout.trim().split(/\s/u)[0],expected,'Select an image built with the current runtime helper');
 if(process.platform==='linux' && process.getuid()>0){
    const owner=await scope.execute('id -u && id -g',{timeoutMs:10000});
    assert.equal(owner.exitCode,0);
    assert.deepEqual(owner.stdout.trim().split(/\s+/u).map(Number),[process.getuid(),process.getgid()||1000]);
 }
 await fs.symlink('small.txt',path.join(workRoot,'small-link'));
 assert.equal((await scope.readFile('small-link',{maxBytes:1024})).toString(),'small\n');
 await scope.mkdir('/scratch/nested/files');
 await scope.writeFile('/scratch/nested/files/hello.txt',Buffer.from('hello'));
 await scope.writeFile('/scratch/nested/files/hello.txt',Buffer.from('hi'));
 assert.equal((await scope.readFile('/scratch/nested/files/hello.txt',{maxBytes:16})).toString(),'hi');
 assert.equal((await scope.readFile('small.txt',{maxBytes:64*1024*1024})).toString('utf8'),'small\n');
 assert.equal((await scope.readFile('large.txt',{maxBytes:32*1024*1024})).toString('utf8'),literal);
 await assert.rejects(scope.readFile('large.txt',{maxBytes:16*1024*1024}),/read limit|exceeds/);
 await assert.rejects(scope.readFile('/etc/passwd',{maxBytes:32*1024*1024}));passed=true;
});

test('a native scope settles when an ordinary write exceeds its captured staging budget',{timeout:30000},async t=>{
 const parent=await runtimeFixtureRoot(),root=await fs.mkdtemp(path.join(parent,'staging-budget-'));
 const stateRoot=path.join(root,'state'),workRoot=path.join(root,'work');
 await fs.mkdir(stateRoot,{mode:0o700});await fs.mkdir(workRoot,{mode:0o700});
 await fs.writeFile(path.join(workRoot,'draft'),'draft');
 const scope=await createScope({...runtimeFixtureProfile(),dockerConfigDirectory:runtimeFixtureConfig(),stateRoot,workRoot,
    workId:'staging-budget',runId:'native-oversize-write',storageLimits:{maxBytes:6,maxEntries:10}});
 let verified=false;
 t.after(async()=>{await scope.close();if(verified)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained staging budget fixture: '+root);});
 await scope.writeFile('draft','completed draft').catch(error=>{
    if(!scope.storageSignal.aborted) throw error;
 });
 await new Promise((resolve,reject)=>{
    if(scope.storageSignal.aborted){resolve();return;}
    const timer=setTimeout(()=>reject(Error('Scope did not record its staging limit')),8000);
    scope.storageSignal.addEventListener('abort',()=>{clearTimeout(timer);resolve();},{once:true});
 });
 assert.match(scope.storageSignal.reason.message,/SCOPE_DISK_LIMIT/);
 assert.equal((await scope.close()).state,'removed');
 verified=true;
});
