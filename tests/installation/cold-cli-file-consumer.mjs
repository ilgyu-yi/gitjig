import {constants as textCapacity} from 'node:buffer';
/** QA-only complete installed CLI consumer. The existing installation runner owns
 * this process group; the CLI remains in it and must close before we exit. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

const sha=value=>createHash('sha256').update(value).digest('hex');
const closed=(value,names)=>assert.deepEqual(Object.keys(value).sort(),[...names].sort(),'Unknown cold CLI consumer configuration');
let child,handle,cancelled=null,joined=false;
function interrupt(signal){cancelled??=signal;if(child&&!joined)child.kill(signal);}
const onInterrupt=()=>interrupt('SIGINT'),onTerminate=()=>interrupt('SIGTERM');
process.on('SIGINT',onInterrupt);process.on('SIGTERM',onTerminate);
try{
 const configurationPath=process.argv[2],expectedSha=process.argv[3];assert.equal(process.argv.length,4);assert.ok(path.isAbsolute(configurationPath));assert.match(expectedSha??'',/^[a-f0-9]{64}$/);
 const configurationStat=await fs.stat(configurationPath);assert.ok(configurationStat.isFile()&&configurationStat.size<=65536,'Bounded cold CLI configuration required');
 const configurationBytes=await fs.readFile(configurationPath);assert.equal(sha(configurationBytes),expectedSha,'Cold CLI configuration changed');const config=JSON.parse(configurationBytes);
 closed(config,['version','entry','argv','rawFile','maxBytes','expected']);closed(config.expected,['workId','candidateVersion']);assert.equal(config.version,1);assert.ok(path.isAbsolute(config.entry)&&path.isAbsolute(config.rawFile));
 assert.ok(Number.isSafeInteger(config.maxBytes)&&config.maxBytes>0&&config.maxBytes<=textCapacity.MAX_STRING_LENGTH,'Finite complete CLI byte bound required');
 assert.ok(Array.isArray(config.argv)&&config.argv.length===6&&config.argv.every(value=>typeof value==='string'&&value.length<=8192));assert.deepEqual(config.argv.slice(0,3),['change','inspect','--home']);assert.ok(path.isAbsolute(config.argv[3]));assert.equal(config.argv[4],'--work');assert.equal(config.argv[5],config.expected.workId);
 assert.ok(typeof config.expected.workId==='string'&&config.expected.workId.length>0&&config.expected.workId.length<=256);assert.ok(config.expected.candidateVersion===null||typeof config.expected.candidateVersion==='string'&&config.expected.candidateVersion.length>0&&config.expected.candidateVersion.length<=256);
 const rawDirectory=await fs.realpath(path.dirname(config.rawFile)),rawStat=await fs.stat(rawDirectory);assert.equal(path.dirname(config.rawFile),rawDirectory,'Canonical private raw directory required');assert.equal(rawStat.uid,process.getuid?.()??rawStat.uid);assert.equal(rawStat.mode&0o077,0,'Private raw directory required');
 const entry=await fs.realpath(config.entry);assert.equal(config.entry,entry,'Canonical installed CLI entry required');const entrySha=sha(await fs.readFile(entry)),environmentSha=sha(JSON.stringify(Object.entries(process.env).sort(([a],[b])=>a<b?-1:a>b?1:0)));
 assert.equal(cancelled,null,'Cold CLI consumer cancelled before process admission');
 handle=await fs.open(config.rawFile,'wx',0o600);let failure=null,bytes=0,stderrBytes=0,stderr='',spawnError=null;const digest=createHash('sha256');
 child=spawn(process.execPath,[config.entry,...config.argv],{env:process.env,cwd:process.cwd(),detached:false,stdio:['ignore','pipe','pipe']});
 const completion=new Promise(resolve=>{child.once('error',error=>{spawnError=error;});child.once('close',(code,signal)=>{joined=true;resolve({code,signal});});});
 const readOutput=(async()=>{try{for await(const chunk of child.stdout){if(failure)continue;if(bytes+chunk.length>config.maxBytes){failure='Complete CLI output byte limit exceeded';child.kill('SIGTERM');continue;}let offset=0;while(offset<chunk.length){const result=await handle.write(chunk,offset,chunk.length-offset);assert.ok(result.bytesWritten>0);offset+=result.bytesWritten;}bytes+=chunk.length;digest.update(chunk);}}catch(error){failure??='Complete CLI stdout read/write failed';child.kill('SIGTERM');}})();
 const readErrors=(async()=>{try{for await(const chunk of child.stderr){stderrBytes+=chunk.length;if(stderrBytes<=65536)stderr+=chunk.toString('utf8');else{failure??='Complete CLI stderr byte limit exceeded';child.kill('SIGTERM');}}}catch{failure??='Complete CLI stderr read failed';child.kill('SIGTERM');}})();
 if(cancelled)child.kill(cancelled);const [exit]=await Promise.all([completion,readOutput,readErrors]);await handle.sync();await handle.close();handle=null;
 assert.equal(cancelled,null,'Cold CLI consumer cancelled');assert.equal(spawnError,null,'Cold CLI process could not start');assert.equal(failure,null,failure??'Complete CLI stream failed');assert.equal(exit.signal,null,'Cold CLI terminated by signal');assert.equal(exit.code,0,'Cold CLI failed: '+stderr.slice(0,2048));
 const stat=await fs.stat(config.rawFile);assert.equal(stat.size,bytes,'Complete CLI file did not flush exactly');assert.ok(bytes<=config.maxBytes);const rawSha=digest.digest('hex'),raw=await fs.readFile(config.rawFile);assert.equal(raw.length,bytes);assert.equal(sha(raw),rawSha,'Complete CLI raw bytes changed');
 const text=raw.toString('utf8');assert.equal(Buffer.from(text).equals(raw),true,'Complete CLI output is not valid UTF8');const value=JSON.parse(text);assert.ok(value&&typeof value==='object'&&!Array.isArray(value));assert.equal(value.workId,config.expected.workId);assert.equal(value.candidateVersion,config.expected.candidateVersion);assert.equal(typeof value.reviewReady,'boolean');assert.ok(typeof value.nextAction==='string'&&value.nextAction.length<=65536,'Complete actual next action required');
 assert.equal(await fs.realpath(config.entry),entry,'Installed CLI entry resolution changed during consumption');assert.equal(sha(await fs.readFile(entry)),entrySha,'Installed CLI entry changed during consumption');assert.equal(cancelled,null,'Cold CLI consumer cancelled before projection');
 const projection={workId:value.workId,candidateVersion:value.candidateVersion,reviewReady:value.reviewReady,nextAction:value.nextAction,completeRaw:{path:config.rawFile,bytes,sha256:rawSha},lifecycle:{version:1,helperPid:process.pid,childPid:child.pid,processGroup:'inherited-owned-runner',joined:true,stdoutComplete:true,fileFlushed:true,code:exit.code,signal:exit.signal,cancelled:false,node:process.execPath,cwd:process.cwd(),entry:config.entry,resolvedEntry:entry,entrySha256:entrySha,argv:config.argv,environmentSha256:environmentSha,configurationSha256:expectedSha}};
 assert.ok(Buffer.byteLength(JSON.stringify(projection))<131072,'Bounded complete CLI projection required');process.stdout.write(JSON.stringify(projection)+'\n');
}catch(error){if(child&&!joined){child.kill('SIGTERM');await new Promise(resolve=>child.once('close',resolve));}if(handle)await handle.close().catch(()=>{});process.stderr.write('COLD_CLI_FILE_CONSUMER: '+String(error?.message??error).slice(0,4096)+'\n');process.exitCode=1;}
finally{process.removeListener('SIGINT',onInterrupt);process.removeListener('SIGTERM',onTerminate);}
