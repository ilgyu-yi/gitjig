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
 const workRoot=path.join(root,'work'),stateRoot=path.join(root,'state');await fs.mkdir(workRoot);await fs.mkdir(stateRoot);
 const literal='complete source line\n'.repeat(1024*1024);assert.ok(Buffer.byteLength(literal)>16*1024*1024);await fs.writeFile(path.join(workRoot,'large.txt'),literal);await fs.writeFile(path.join(workRoot,'small.txt'),'small\n');
 scope=await createScope({...profile,dockerConfigDirectory,
  workRoot,stateRoot,workId:'operational-limits',runId:'current-runtime-helper',readOnlyWork:true,maxOutputBytes:64*1024*1024,defaultTimeoutMs:7200000});
 const expected=createHash('sha256').update(await fs.readFile(new URL('../../runtime/io-helper.mjs',import.meta.url))).digest('hex');
 const identity=await scope.execute('sha256sum /opt/gitjig/io-helper.mjs',{timeoutMs:10000});assert.equal(identity.exitCode,0);assert.equal(identity.stdout.trim().split(/\s/u)[0],expected,'Select an image built with the current runtime helper');
 assert.equal((await scope.readFile('small.txt',{maxBytes:64*1024*1024})).toString('utf8'),'small\n');
 assert.equal((await scope.readFile('large.txt',{maxBytes:32*1024*1024})).toString('utf8'),literal);
 await assert.rejects(scope.readFile('large.txt',{maxBytes:16*1024*1024}),/read limit|exceeds/);
 await assert.rejects(scope.readFile('/etc/passwd',{maxBytes:32*1024*1024}));passed=true;
});
