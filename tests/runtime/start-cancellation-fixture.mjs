import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

export const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const gone=pid=>{try{process.kill(pid,0);return false;}catch(e){if(e.code==='ESRCH')return true;throw e;}};
export async function until(predicate,ms=5000){const end=performance.now()+ms;while(!await predicate()){if(performance.now()>=end)throw Error('Original observation deadline');await wait(10);}}
export async function fixture(t,mode){
 const root=await temporaryDirectory('start-cancellation'),workRoot=path.join(root,'work'),stateRoot=path.join(root,'runtime'),state=path.join(root,'engine.json'),calls=path.join(root,'calls.jsonl'),binary=path.join(root,'docker');
 await fs.mkdir(workRoot);await fs.mkdir(stateRoot);await fs.writeFile(state,'{}');await fs.writeFile(calls,'');
 await fs.writeFile(binary,`#!${process.execPath}
import fs from 'node:fs';import {spawn} from 'node:child_process';
const root=${JSON.stringify(root)},mode=${JSON.stringify(mode)},state=${JSON.stringify(state)},calls=${JSON.stringify(calls)},a=process.argv.slice(2).slice(2),s=JSON.parse(fs.readFileSync(state));
fs.appendFileSync(calls,JSON.stringify({command:a[0],pid:process.pid,args:a})+'\\n');
const save=()=>fs.writeFileSync(state,JSON.stringify(s)),out=()=>{console.log(s.id);};
const inheritOutput=()=>{
 const helper=spawn(process.execPath,['-e',"const fs=require('node:fs');setInterval(()=>{if(fs.existsSync(process.argv[1]))process.exit(0)},10)",root+'/release-helper'],{detached:true,stdio:['ignore',1,2]});
 fs.writeFileSync(root+'/helper.json',JSON.stringify({pid:helper.pid}));
};
if(a[0]==='create'){
 s.id='a'.repeat(64);s.labels=Object.fromEntries(a.flatMap((v,i)=>v==='--label'?[a[i+1].split('=')]:[]));save();
 if(mode==='create')setInterval(()=>{if(fs.existsSync(root+'/release-create')){out();process.exit(0);}},10);else out();
}else if(a[0]==='start'){
 if(mode==='escaped')inheritOutput();
 fs.writeFileSync(root+'/start-ready',String(process.pid));
 if(mode==='shell'||mode==='escape-inspect')out();
 else setInterval(()=>{if(fs.existsSync(root+'/release-start')){out();process.exit(0);}},10);
}else if(a[0]==='inspect'){
 const report=()=>console.log(JSON.stringify([{Id:s.id,Config:{Labels:s.labels},State:{Running:false}}]));
 if(fs.existsSync(root+'/hold-inspect')){
  if(mode==='escape-inspect')inheritOutput();
  fs.writeFileSync(root+'/inspect-ready',String(process.pid));
  setInterval(()=>{if(!fs.existsSync(root+'/hold-inspect')){report();process.exit(0);}},10);
 }else report();
}else if(a[0]==='exec'&&a.includes('/opt/gitjig/io-helper.mjs'))console.log(JSON.stringify({ok:true}));
else if(a[0]==='exec'){
 if(a.at(-1)==='held shell'){
  fs.writeFileSync(root+'/exec-ready',String(process.pid));
  setInterval(()=>{if(fs.existsSync(root+'/release-exec'))process.exit(0);},10);
 }else if(a.at(-1)==='flood output')process.stdout.write('x'.repeat(65536));
 else console.log(a.at(-1));
}

else if(a[0]==='rm'){if(mode==='cleanup-failure'){console.error('OWNED_REMOVE_REFUSED');process.exitCode=1;}else out();}
else process.exitCode=2;
`,{mode:0o700});
 const log=async()=> (await fs.readFile(calls,'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
 let passed=false;
 t.after(async()=>{
  for(const name of ['release-create','release-start','release-helper','release-exec'])await fs.writeFile(path.join(root,name),'release');
  await fs.rm(path.join(root,'hold-inspect'),{force:true});
  let helper;try{helper=JSON.parse(await fs.readFile(path.join(root,'helper.json')));}catch(e){if(e.code!=='ENOENT')throw e;}
  const pids=[...(await log()).map(row=>row.pid),...(helper?[helper.pid]:[])];
  await until(()=>pids.every(pid=>gone(pid)&&gone(-pid)));
  if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained original cancellation fixture: '+root);
 });
 return {root,log,pass:()=>{passed=true;},options:{dockerBinary:binary,dockerContext:'owned',image:'sha256:'+'0'.repeat(64),workRoot,stateRoot,workId:'original-work',runId:'original-run'},journal:async()=>JSON.parse(await fs.readFile(path.join(stateRoot,(await fs.readdir(stateRoot)).find(n=>n.endsWith('.json')))))};
}
