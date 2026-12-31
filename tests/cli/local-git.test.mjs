import {localGitEnvironment} from '../helpers/local-git.mjs';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile,execFileSync} from 'node:child_process';
import {inspectLocalGit} from '../../dist/controller/local-git.js';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
const execute=promisify(execFile),git=(await execute('/usr/bin/which',['git'])).stdout.trim();
async function fixture(t){
 const root=await temporaryDirectory('local-git'),source=path.join(root,'source'),home=path.join(root,'home');
 t.after(async()=>{
  if(t.passed && !t.signal.aborted) await fs.rm(root,{recursive:true,force:true});
  else t.diagnostic('Retained local Git fixture: '+root);
 });
 await fs.mkdir(source);
 const native=async(...args)=>(await execute(git,args,{cwd:source,env:localGitEnvironment(root)})).stdout;
 await native('init','-b','main');await native('config','user.name','Local Developer');await native('config','user.email','local@example.invalid');
 const cli=async(args,env={})=>{try{return {code:0,...await execute(process.execPath,['--import',path.resolve('tests/cli/no-sdk-loader.mjs'),path.resolve('dist/cli/main.js'),...args],{timeout:15000,env:{...process.env,...env}})};}catch(e){if(typeof e.code==='number')return {code:e.code,stdout:e.stdout,stderr:e.stderr};throw e;}};
 assert.equal((await cli(['project','register','--home',home,'--id','p','--root',source])).code,0);
 const inspect=(extra=[],env={})=>cli(['local','git','--home',home,'--project','p','--git-binary',git,...extra],env);
 return {root,source,home,native,cli,inspect};
}
test('actual local CLI reads exact staged/unstaged/rename paths and pinned history without startup, SDK, works or repository mutation',async t=>{
 const f=await fixture(t);const odd='한국어 name\nline.txt';await fs.writeFile(path.join(f.source,odd),'original\n');await fs.writeFile(path.join(f.source,'old'),'rename\n');await f.native('add','.');await f.native('commit','-m','Initial local history');
 await f.native('mv','old','new');await fs.writeFile(path.join(f.source,odd),'edited\n');await fs.writeFile(path.join(f.source,'untracked'),'new');
 await fs.mkdir(path.join(f.home,'config'),{mode:0o700});await fs.writeFile(path.join(f.home,'config/startup.json'),'{broken',{mode:0o600});
 const files=['index','HEAD','config'],before=await Promise.all(files.map(n=>fs.readFile(path.join(f.source,'.git',n))));
 const actual=await f.inspect([],{GIT_DIR:'/does/not/exist',GIT_WORK_TREE:'/wrong',GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.worktree',GIT_CONFIG_VALUE_0:'/wrong'});assert.equal(actual.code,0,actual.stderr);const view=JSON.parse(actual.stdout);
 assert.equal(view.branch,'main');assert.equal(view.commits[0].subject,'Initial local history');assert.equal(view.commits[0].commit,view.head);
 assert.ok(view.changes.some(c=>c.path===odd&&c.index==='.'&&c.worktree==='M'));assert.ok(view.changes.some(c=>c.path==='new'&&c.originalPath==='old'&&c.index==='R'));assert.ok(view.changes.some(c=>c.path==='untracked'&&c.kind==='untracked'));
 assert.match(view.observation,/non-atomic/);for(let i=0;i<files.length;i++)assert.deepEqual(await fs.readFile(path.join(f.source,'.git',files[i])),before[i]);
 const db=new DatabaseSync(path.join(f.home,'state/controller.sqlite'),{readOnly:true});try{for(const table of ['works','sources','runs','role_launches','effect_operations'])assert.equal(db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0,table);}finally{db.close();}
 await f.native('checkout','--detach');const detached=await f.inspect();assert.equal(detached.code,0,detached.stderr);assert.equal(JSON.parse(detached.stdout).branch,'(detached)');
});
test('a literal (detached) branch differs from detached HEAD at the same commit',async t=>{
 const f=await fixture(t);
 await f.native('symbolic-ref','HEAD','refs/heads/(detached)');
 const inspect=async()=>{const result=await f.inspect();assert.equal(result.code,0,result.stderr);return JSON.parse(result.stdout);};
 const unborn=await inspect();
 assert.equal(unborn.head,'(initial)');assert.equal(unborn.branch,'(detached)');assert.equal(unborn.detached,false);
 await f.native('commit','--allow-empty','-m','initial');
 const named=await inspect();
 assert.equal(named.branch,'(detached)');assert.equal(named.detached,false);
 await f.native('checkout','--detach');
 const detached=await inspect();
 assert.equal(detached.head,named.head);assert.equal(detached.branch,named.branch);assert.equal(detached.detached,true);
});
test('staged gitlinks remain visible without inspecting dirty child files',async t=>{
 const f=await fixture(t),name='child repo';
 await f.native('init','-b','main',name);
 const child=(...args)=>f.native('-C',name,'-c','user.name=Child','-c','user.email=child@example.invalid',...args);
 const changes=async()=>{const result=await f.inspect();assert.equal(result.code,0,result.stderr);return JSON.parse(result.stdout).changes;};
 await child('commit','--allow-empty','-m','initial');
 await f.native('config','diff.ignoreSubmodules','all');
 await f.native('add',name);
 assert.ok((await changes()).some(c=>c.path===name&&c.index==='A'));
 await f.native('commit','-m','Record child');
 await fs.writeFile(path.join(f.source,name,'dirty'),'private child file');
 assert.deepEqual(await changes(),[]);
 await child('commit','--allow-empty','-m','next');
 await f.native('add',name);
 assert.ok((await changes()).some(c=>c.path===name&&c.index==='M'));
 await f.native('rm','--cached','-f',name);
 assert.ok((await changes()).some(c=>c.path===name&&c.index==='D'));
});
test('unborn worktree, actual conflict and linked worktree retain their distinct Git states; nested roots refuse',async t=>{
 const f=await fixture(t);const unborn=await f.inspect();assert.equal(unborn.code,0,unborn.stderr);assert.equal(JSON.parse(unborn.stdout).head,'(initial)');assert.deepEqual(JSON.parse(unborn.stdout).commits,[]);
 await fs.writeFile(path.join(f.source,'conflict'),'initial');await f.native('add','.');await f.native('commit','-m','base');await f.native('checkout','-b','other');await fs.writeFile(path.join(f.source,'conflict'),'other');await f.native('commit','-am','other');await f.native('checkout','main');await fs.writeFile(path.join(f.source,'conflict'),'main');await f.native('commit','-am','main');await assert.rejects(f.native('merge','other'));
 const merged=await f.inspect();assert.equal(merged.code,0,merged.stderr);assert.ok(JSON.parse(merged.stdout).changes.some(c=>c.kind==='unmerged'&&c.path==='conflict'&&c.index==='U'&&c.worktree==='U'));
 await f.native('merge','--abort');const linked=path.join(f.root,'linked');await f.native('worktree','add','-b','linked',linked);
 assert.equal((await f.cli(['project','register','--home',f.home,'--id','linked','--root',linked])).code,0);
 const view=await f.cli(['local','git','--home',f.home,'--project','linked','--git-binary',git]);assert.equal(view.code,0,view.stderr);assert.equal(JSON.parse(view.stdout).branch,'linked');
 const nested=path.join(f.source,'nested');await fs.mkdir(nested);assert.equal((await f.cli(['project','register','--home',f.home,'--id','nested','--root',nested])).code,0);const refused=await f.cli(['local','git','--home',f.home,'--project','nested','--git-binary',git]);assert.equal(refused.code,2);assert.match(refused.stderr,/exact Git worktree root/);
});
async function editFilteredFile(f,filter){
 const file=path.join(f.source,'file');
 await fs.writeFile(file,'initial');
 await fs.writeFile(path.join(f.source,'.gitattributes'),'file filter='+filter+'\n');
 await f.native('add','.');
 await f.native('commit','-m','base');
 // Git may skip the filter for either a cached stat match or an obvious size change.
 // Keep the byte length and give the edit a distinct whole-second modification time.
 await fs.writeFile(file,'changed');
 const stamp=new Date('2000-01-01T00:00:00Z');
 await fs.utimes(file,stamp,stamp);
}
test('actual helper control executes, but local entry refuses included filters and missing promisor objects before helper/fetch',async t=>{
 const f=await fixture(t),marker=path.join(f.root,'helper-ran');
 const included=path.join(f.root,'filters');await fs.writeFile(included,`[filter "canary"]\n clean = "printf ran > '${marker}'; cat"\n`);await f.native('config','include.path',included);
 await editFilteredFile(f,'canary');
 await fs.rm(marker,{force:true});
 assert.equal(await f.native('status','--porcelain'),' M file\n');
 assert.equal(await fs.readFile(marker,'utf8'),'ran');
 await fs.rm(marker);
 const refused=await f.inspect();assert.equal(refused.code,2);assert.match(refused.stderr,/clean\/process filters/);await assert.rejects(fs.access(marker),{code:'ENOENT'});
 await f.native('config','--unset','include.path');
 // Reference an unwritten blob in both the index and HEAD, regardless of how Git packed the earlier commit.
 const promised=path.join(f.root,'promised');
 await fs.writeFile(promised,'missing from the object database');
 const blob=(await f.native('hash-object','--no-filters',promised)).trim();
 await f.native('update-index','--cacheinfo','100644,'+blob+',file');
 const tree=(await f.native('write-tree','--missing-ok')).trim();
 const commit=(await f.native('commit-tree',tree,'-p','HEAD','-m','promised file')).trim();
 await f.native('update-ref','HEAD',commit);
 assert.equal(await f.native('rev-parse',':file','HEAD:file'),blob+'\n'+blob+'\n');
 await assert.rejects(f.native('cat-file','-e',blob),{code:1});
 await f.native('config','remote.origin.promisor','true');await f.native('config','remote.origin.url',`ext::sh -c touch% ${marker}`);
 const partial=await f.inspect();assert.equal(partial.code,2);assert.match(partial.stderr,/Partial-clone\/promisor/);await assert.rejects(fs.access(marker),{code:'ENOENT'});
});
test('a complete index and commit tree can each exceed one MiB of Git metadata', async t=>{
 const f=await fixture(t), file=path.join(f.root,'blob');
 await fs.writeFile(file,'tracked\n');
 const blob=(await f.native('hash-object','-w',file)).trim();
 const names=Array.from({length:5000},(_,i)=>'tracked-'+String(i).padStart(5,'0')+'-'+'x'.repeat(160));
 const input=names.map(n=>'100644 '+blob+' 0\t'+n+'\0').join('');
 assert.ok(Buffer.byteLength(input)>1024*1024);
 execFileSync(git,['update-index','-z','--index-info'],{cwd:f.source,input,
   env:localGitEnvironment(f.root)});
 await f.native('checkout-index','--all');
 await f.native('commit','-q','-m','Large tree');
 const view=await inspectLocalGit({project:{id:'p',sourceRoot:f.source},gitBinary:git,projectRoots:[f.source],
   installationHome:f.home,signal:new AbortController().signal,includeIndex:true,commitRef:'HEAD'});
 assert.deepEqual(view.index.entries.map(e=>e.path),names);
 assert.equal(view.commit.roster.entries,names.length);
 assert.equal(view.commit.oid,view.head);
 assert.deepEqual(view.changes,[]);
});
test('unsafe executable, undecodable Git output and excessive subprocess output refuse instead of reporting a clean tree',async t=>{
 const f=await fixture(t),marker=path.join(f.root,'unsafe-ran'),unsafe=path.join(f.source,'unsafe-git');await fs.writeFile(unsafe,`#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)},'ran');\n`,{mode:0o700});
 const rejected=await f.cli(['local','git','--home',f.home,'--project','p','--git-binary',unsafe]);assert.equal(rejected.code,2);assert.match(rejected.stderr,/outside application storage and registered projects/);await assert.rejects(fs.access(marker),{code:'ENOENT'});await fs.unlink(unsafe);
 // APFS refuses non-UTF-8 filenames. Exercise undecodable native bytes through an explicit trusted driver instead.
 const invalid=path.join(f.root,'invalid-git');await fs.writeFile(invalid,`#!${process.execPath}\nprocess.stdout.write(Buffer.from([255]));\n`,{mode:0o700});
 const encoding=await f.cli(['local','git','--home',f.home,'--project','p','--git-binary',invalid]);assert.equal(encoding.code,2);assert.match(encoding.stderr,/Non-UTF-8/);assert.match(encoding.stderr,/recovery/);
 const loud=path.join(f.root,'loud-git');await fs.writeFile(loud,`#!${process.execPath}\nprocess.stdout.write('x'.repeat(16*1024*1024+1));\n`,{mode:0o700});
 const overflow=await f.cli(['local','git','--home',f.home,'--project','p','--git-binary',loud]);assert.equal(overflow.code,2);assert.match(overflow.stderr,/No complete observation/);assert.equal(overflow.stdout,'');
 const failure = JSON.parse(overflow.stderr);
 assert.match(failure.message, /16 MiB of combined output during git config/);
 assert.doesNotMatch(failure.message, /cancelled|deadline/);
 assert.match(failure.recovery, /smaller parts/);
});
test('changing only branch attachment between observations refuses an otherwise identical status',async t=>{
 const f=await fixture(t);
 await f.native('commit','--allow-empty','-m','initial');await f.native('checkout','-b','(detached)');
 const driver=path.join(f.root,'detach-between-reads.cjs');
 await fs.writeFile(driver,`#!${process.execPath}
const {execFileSync}=require('node:child_process'),args=process.argv.slice(2),git=${JSON.stringify(git)};
const bytes=execFileSync(git,args);
if(args.at(-1)==='--show-current'&&bytes.length)execFileSync(git,['checkout','--quiet','--detach']);
process.stdout.write(bytes);
`,{mode:0o700});
 const result=await f.cli(['local','git','--home',f.home,'--project','p','--git-binary',driver]);
 assert.equal(result.code,2);assert.equal(result.stdout,'');assert.match(result.stderr,/observed status changed/);
 assert.equal(await f.native('branch','--show-current'),'');
});
test('late configuration replacement can execute a helper; original CLI refuses the observation and explains possible effects',async t=>{
 const f=await fixture(t),marker=path.join(f.root,'late-helper'),once=path.join(f.root,'changed-config');
 await editFilteredFile(f,'late');
 const driver=path.join(f.root,'racing-git.cjs');
 await fs.writeFile(driver,`#!${process.execPath}\nconst {spawnSync}=require('node:child_process'),fs=require('node:fs');const args=process.argv.slice(2),r=spawnSync(${JSON.stringify(git)},args,{env:process.env});if(args.includes('config')&&!fs.existsSync(${JSON.stringify(once)})){fs.writeFileSync(${JSON.stringify(once)},'changed');const c=spawnSync(${JSON.stringify(git)},['config','filter.late.clean',${JSON.stringify("printf ran > '"+marker+"'; cat")}],{env:process.env});if(c.status!==0)process.exit(89);}process.stdout.write(r.stdout);process.stderr.write(r.stderr);process.exitCode=r.status;\n`,{mode:0o700});
 const result=await f.cli(['local','git','--home',f.home,'--project','p','--git-binary',driver]);assert.equal(result.code,2);assert.equal(result.stdout,'');assert.match(result.stderr,/configuration or observed status changed/);assert.match(result.stderr,/does not prove that no helper ran/);assert.equal(await fs.readFile(marker,'utf8'),'ran');
 const db=new DatabaseSync(path.join(f.home,'state/controller.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT COUNT(*) AS n FROM works').get().n,0);}finally{db.close();}
});
test('a registered folder without a .git entry names the missing repository and its recovery',async t=>{
 const f=await fixture(t),plain=path.join(f.root,'plain');await fs.mkdir(plain);
 assert.equal((await f.cli(['project','register','--home',f.home,'--id','plain','--root',plain])).code,0);
 const refused=await f.cli(['local','git','--home',f.home,'--project','plain','--git-binary',git]);assert.equal(refused.code,2);
 const error=JSON.parse(refused.stderr);assert.equal(error.error,'LOCAL_GIT_UNAVAILABLE');
 assert.match(error.message,/exact Git worktree root; this folder has no \.git entry/);assert.match(error.recovery,/git init/);
 assert.deepEqual(await fs.readdir(plain),[],'The refusal creates no repository');
});
test('a nested folder names its containing repository root instead of suggesting git init',async t=>{
 const f=await fixture(t),nested=path.join(f.source,'nested');await fs.mkdir(nested);await fs.writeFile(path.join(nested,'keep.txt'),'kept');
 assert.equal((await f.cli(['project','register','--home',f.home,'--id','nested','--root',nested])).code,0);
 const refused=await f.cli(['local','git','--home',f.home,'--project','nested','--git-binary',git]);assert.equal(refused.code,2);
 const error=JSON.parse(refused.stderr);assert.equal(error.error,'LOCAL_GIT_UNAVAILABLE');
 assert.ok(error.message.includes('inside the Git working tree at '+JSON.stringify(await fs.realpath(f.source))),error.message);
 assert.match(error.recovery,/Register that repository root/);assert.doesNotMatch(error.recovery,/git init/);
});
test('a folder below a repository Git cannot open keeps the generic refusal instead of suggesting git init',async t=>{
 const f=await fixture(t),outer=path.join(f.root,'outer'),inner=path.join(outer,'inner');await fs.mkdir(inner,{recursive:true});
 await fs.writeFile(path.join(outer,'.git'),'gitdir: '+path.join(f.root,'missing-git-dir')+'\n');
 assert.equal((await f.cli(['project','register','--home',f.home,'--id','inner','--root',inner])).code,0);
 const refused=await f.cli(['local','git','--home',f.home,'--project','inner','--git-binary',git]);assert.equal(refused.code,2);
 const error=JSON.parse(refused.stderr);assert.equal(error.error,'LOCAL_GIT_UNAVAILABLE');
 assert.match(error.message,/Git inspection failed/);assert.doesNotMatch(error.recovery,/git init/);
 assert.deepEqual(await fs.readdir(inner),[],'The refusal creates no repository');
});
test('a folder inside a repository that contains the home folder suggests git init, not registering that repository',async t=>{
 const f=await fixture(t),dotHome=path.join(f.root,'dot-home'),project=path.join(dotHome,'projects','app');await fs.mkdir(project,{recursive:true});
 await execute(git,['init','-q',dotHome],{env:localGitEnvironment(f.root)});
 assert.equal((await f.cli(['project','register','--home',f.home,'--id','app','--root',project])).code,0);
 const refused=await f.cli(['local','git','--home',f.home,'--project','app','--git-binary',git],{HOME:dotHome});assert.equal(refused.code,2);
 const error=JSON.parse(refused.stderr);assert.equal(error.error,'LOCAL_GIT_UNAVAILABLE');
 assert.match(error.message,/inside the Git working tree/);assert.match(error.recovery,/contains your home folder/);assert.match(error.recovery,/git init/);
 assert.doesNotMatch(error.recovery,/Register that repository root/);assert.deepEqual(await fs.readdir(project),[]);
});
