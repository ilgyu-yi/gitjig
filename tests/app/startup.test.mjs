import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {writeFileSync} from 'node:fs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';
const repo=fileURLToPath(new URL('../../',import.meta.url));
test('project registration preserves missing runtime paths without starting or recovering work', {timeout:30000}, async t => {
    const w = await world(), home = path.join(w.root, 'app');
    const command = async (args, expected = 0) => {
        const result = await invoke(w, ['--import', path.join(repo, 'tests/cli/no-sdk-loader.mjs'),
            path.join(repo, 'dist/cli/main.js'), ...args, '--home', home]);
        assert.equal(result.code, expected, result.err + result.out);
        return expected ? result.err : result.json();
    };
    const config = path.join(home, 'config/startup.json'), folder = path.join(w.root, 'runtime');
    const client = path.join(folder, 'bin/docker'), directory = path.join(folder, 'config');
    await fs.mkdir(path.dirname(client), {recursive:true, mode:0o700});
    await fs.mkdir(directory, {mode:0o700});
    await fs.writeFile(client, '#!/bin/sh\nexit 99\n', {mode:0o700});
    const runtime = {dockerBinary:client, dockerConfigDirectory:directory, dockerContext:'local', image:'sha256:'+'0'.repeat(64)};
    const source = path.join(w.root, 'stock-project');
    const register = (id, root, code) => command(['project','register','--id',id,'--root',root],code);
    const {openController} = await import('../../dist/controller/index.js');
    const c = await openController({installationHome:home,runtimeProfile:runtime});
    const {ApplicationStartup} = await import('../../dist/app/startup.js');
    await ApplicationStartup.open(c).save({version:1,runtime});
    await c.registerProject({id:'original',sourceRoot:source});
    const pending = c.admit('original','command-observation','Interrupted before execution');
    const before = c.store.one('SELECT * FROM runs WHERE id=?',pending.runId);
    await c.close();
    const saved = await fs.readFile(config), next = path.join(w.root,'next');
    assert.equal((await register('ready',path.join(w.root,'stock-agent'))).id,'ready');
    await fs.mkdir(next);
    await fs.rmdir(directory);
    assert.equal((await register('next',next)).sourceRoot,next);
    assert.match(await register('unsafe',folder,2),/disjoint|overlap/i);
    await fs.mkdir(directory,{mode:0o700});
    await fs.unlink(client);
    assert.equal((await register('other',path.join(w.root,'host'))).id,'other');
    assert.match(await register('unsafe',path.dirname(client),2),/disjoint|overlap/i);
    assert.deepEqual(await fs.readFile(config),saved);
    for (const invalid of [{image:'latest'}, {dockerContext:''}, {cpus:-1}, {unknown:true}]) {
        await fs.writeFile(config,JSON.stringify({version:1,runtime:{...runtime,...invalid}}));
        await register('invalid',path.join(w.root,'tmp'),2);
    }
    await fs.writeFile(config,'{"version":1,"version":1}');
    await register('invalid',path.join(w.root,'tmp'),2);
    const damaged = Buffer.from(saved);
    const offset = damaged.indexOf(directory);
    assert.ok(offset >= 0);
    damaged[offset + directory.length - 1] = 0xff;
    await fs.writeFile(config,damaged);
    assert.match(await register('invalid',path.join(w.root,'tmp'),2),/repair/i);
    assert.deepEqual(await fs.readFile(config),damaged);
    const alias = path.join(w.root,'alias');
    await fs.symlink(folder,alias);
    await fs.writeFile(config,JSON.stringify({version:1,runtime:{...runtime,dockerBinary:path.join(alias,'bin/docker')}}));
    assert.match(await register('invalid',path.join(w.root,'tmp'),2),/cannot establish/i);
    await fs.writeFile(config,saved);
    const reopened = await openController({installationHome:home},{managementOnly:true});
    try {
        assert.deepEqual(reopened.listProjects().map(row=>row.id),['next','original','other','ready']);
        assert.deepEqual(reopened.store.one('SELECT * FROM runs WHERE id=?',pending.runId),before);
        assert.throws(()=>reopened.admit('next','command-observation','No execution'),/MANAGEMENT_ONLY/);
    } finally {await reopened.close();}
    t.after(()=>fs.rm(w.root,{recursive:true,force:true}));
});
test('an uninstalled bridge keeps private paths reserved and local protection still recovers the original run', async t=>{
    const w=await world(),home=path.join(w.root,'app'),config=path.join(home,'config/startup.json');
    const source=path.join(w.root,'stock-project'),next=path.join(w.root,'stock-agent'),exe=path.join(w.root,'bin/client');
    const policy=path.join(w.root,'policy.json'),app=path.join(repo,'dist/cli/main.js');
    const command=async(args,code=0)=>{
        const result=await invoke(w,['--import',path.join(repo,'tests/cli/no-sdk-loader.mjs'),app,...args,'--home',home]);
        assert.equal(result.code,code,result.err+result.out);
        return code?result.err:result.json();
    };
    const tool='#!/bin/sh\nexit 88\n',account=path.join(w.root,'.claude');
    await fs.mkdir(path.dirname(exe),{mode:0o700});await fs.writeFile(exe,tool,{mode:0o700});
    await fs.mkdir(account,{mode:0o700});
    await fs.writeFile(path.join(w.root,'agent/claude-bridge.json'),'{"askClaude":{"enabled":false},"provider":{"strictMcpConfig":true,"autoMemoryEnabled":false}}',{mode:0o600});
    await fs.writeFile(path.join(source,'guide.txt'),'Keep me');
    await fs.writeFile(policy,JSON.stringify({protectedPaths:['guide.txt']}),{mode:0o600});
    const bridge={profile:{kind:'installed-claude-bridge',cwd:path.join(w.root,'host'),agentDir:path.join(w.root,'agent'),
        executable:{file:exe,sha256:createHash('sha256').update(tool).digest('hex')}},nativeAccountDirectory:account,nativeAccountHome:w.root};
    const {openController}=await import('../../dist/controller/index.js');
    const {ApplicationStartup,prepareApplicationStartup}=await import('../../dist/app/startup.js');
    const c=await openController({installationHome:home,runtimeProfile:{
        dockerBinary:await fs.realpath(process.execPath),dockerContext:'unused',image:'sha256:'+'1'.repeat(64)}});
    let pending,investigation;
    try{
        await ApplicationStartup.open(c).save({version:1,bridge});
        await c.registerProject({id:'p',sourceRoot:source});
        pending=c.admit('p','command-observation','Admitted only');
        investigation=c.admit('p','investigation','Retain the original model route');
    }finally{await c.close();}
    const saved=await fs.readFile(config),read=()=>{
        const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});
        try{return db.prepare('SELECT * FROM runs WHERE id=?').get(pending.runId);}finally{db.close();}
    };
    const before=read(),register=['project','register','--id','next','--root'],protect=[
        'local','protect','--project','p','--revision','0','--policy-profile',policy];
    await fs.rename(exe,exe+'-old');
    for(const extra of [[],['--command','true']]){
        const refusal=await command(['work','resume','--work',investigation.w.id,...extra],2);
        assert.match(refusal,/ENOENT/);assert.ok(refusal.includes(exe));
    }
    assert.deepEqual(read(),before);
    const metadata=path.join(w.root,'.claude.json'),alias=path.join(source,'linked-account');
    await fs.writeFile(metadata,'{}',{mode:0o600});await fs.link(metadata,alias);
    assert.match(await command([...register,next],2),/owner-private regular file/);
    assert.match(await command(protect,2),/owner-private regular file/);
    assert.deepEqual(read(),before);await fs.unlink(alias);
    for(const root of [account,path.dirname(exe),bridge.profile.agentDir,bridge.profile.cwd])
        assert.match(await command([...register,root],2),/disjoint|overlap/i);
    for(const target of [path.join(source,'guide.txt'),path.join(source,'missing')]){
        await fs.symlink(target,exe);
        assert.match(await command([...register,next],2),/saved bridge path|cannot establish/i);
        assert.match(await command(protect,2),/saved bridge path|cannot establish/i);
        await fs.unlink(exe);
    }
    for(const invalid of [
        {...bridge,profile:{...bridge.profile,executable:{file:exe,sha256:'bad'}}},
        {...bridge,nativeAccountDirectory:path.join(w.root,'elsewhere')},
        {...bridge,profile:{...bridge.profile,cwd:source}},
    ]){
        await fs.writeFile(config,JSON.stringify({version:1,bridge:invalid}));
        await command(protect,2);await command([...register,next],2);
    }
    const runtime={dockerBinary:await fs.realpath(process.execPath),dockerContext:'unused',image:'sha256:'+'1'.repeat(64)};
    await fs.writeFile(config,JSON.stringify({version:1,bridge,runtime}));
    assert.match(await command([...register,next],2),/explicit dockerConfigDirectory/);
    assert.match(await command(protect,2),/explicit dockerConfigDirectory/);
    await fs.writeFile(config,saved);
    await assert.rejects(prepareApplicationStartup(home,[source],{runtime,bridge:'inactive'}),/explicit dockerConfigDirectory/);
    assert.equal((await command([...register,next])).sourceRoot,next);
    assert.deepEqual(read(),before);
    const changed=await command(protect);
    assert.equal(changed.revision,1);assert.deepEqual(changed.protectedPaths,['guide.txt']);
    assert.equal(read().phase,'INTERRUPTED');assert.equal(read().work,before.work);
    await exerciseOwnerCommands(command,home,exe);
    assert.deepEqual(await fs.readFile(config),saved);
    await assert.rejects(prepareApplicationStartup(home,[source,next]),{code:'ENOENT'});
    await fs.rm(w.root,{recursive:true,force:true});
});
async function exerciseOwnerCommands(command,home,exe){
    const prepare=['change','prepare','--project','p','--message','Keep this intent despite a missing client'];
    const refusal=await command([...prepare,'--model-source','application'],2);
    assert.match(refusal,/ENOENT/);assert.ok(refusal.includes(exe));
    const prepared=await command([...prepare,'--execution-limit','12','--resolution-limit','5']);
    const work=['--work',prepared.workId];
    assert.equal(prepared.phase,'BASE_CAPTURED');
    const inspected=await command(['change','refresh-criteria',...work,'--reason','Check the captured criteria']);
    assert.equal(inspected.baseVersion,prepared.baseVersion);
    const extended=await command(['change','extend-resolution',...work,'--units','2','--reason','Retain two resolution attempts']);
    assert.equal(extended.resolution.limit,7);assert.equal(extended.resolution.consumed,0);
    const allowance=await command(['work','extend',...work,'--units','4','--reason','Authorize four more units']);
    assert.equal(allowance.allowance.limit,16);
    assert.equal(allowance.allowance.consumed,prepared.execution.consumed);
    const cancelled=await command(['work','cancel',...work,'--epoch',String(allowance.epoch)]);
    assert.equal(cancelled.state,'CANCELLED');assert.deepEqual(cancelled.requirements,allowance.requirements);
    assert.equal(cancelled.allowance.limit,16);assert.equal(cancelled.allowance.consumed,allowance.allowance.consumed);
    const conversation=await command(['conversation','create']);
    const route=['--conversation',conversation.conversationId];
    const scoped=await command(['conversation','project',...route,'--generation',String(conversation.generation),'--project','p']);
    const archived=await command(['conversation','archive',...route,'--generation',String(scoped.generation)]);
    const restored=await command(['conversation','restore',...route,'--generation',String(archived.generation)]);
    assert.equal(restored.conversationId,conversation.conversationId);
    const reopened=await command(['conversation','inspect',...route]);
    assert.equal(reopened.generation,restored.generation);assert.equal(reopened.projectId,'p');
    assert.equal(reopened.workId,null);
    const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});
    try{
        assert.equal(db.prepare('SELECT COUNT(*) n FROM change_state').get().n,1);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM role_launches').get().n,0);
    }finally{db.close();}
}
test('registration and creation protect inactive saved paths and recheck the setup at commit', async t => {
    const w = await world(), home = path.join(w.root, 'app');
    const {openController} = await import('../../dist/controller/index.js');
    const {ApplicationStartup} = await import('../../dist/app/startup.js');
    const c = await openController({installationHome:home});
    t.after(async () => {await c.close(); await fs.rm(w.root,{recursive:true,force:true});});
    const folder = path.join(w.root,'reserved'), directory = path.join(folder,'docker');
    await fs.mkdir(directory,{recursive:true,mode:0o700});
    const clientDir = path.join(w.root,'bin'), client = path.join(clientDir,'docker');
    await fs.mkdir(clientDir);
    await fs.writeFile(client,'#!/bin/sh\nexit 99\n',{mode:0o700});
    const runtime = {dockerBinary:client,dockerConfigDirectory:directory,
        dockerContext:'local',image:'sha256:'+'0'.repeat(64)};
    await ApplicationStartup.open(c).save({version:1,runtime});
    const moved = path.join(w.root,'host/docker');
    await fs.rename(client,moved);
    await fs.symlink(moved,client);
    for (const sourceRoot of [clientDir,path.dirname(moved)])
        await assert.rejects(c.registerProject({id:'aliased',sourceRoot}),/disjoint/);
    await fs.rmdir(directory);
    await assert.rejects(c.createProject({id:'unsafe',sourceRoot:directory}),/disjoint/);
    await assert.rejects(fs.stat(directory),{code:'ENOENT'});
    await assert.rejects(c.registerProject({id:'unsafe',sourceRoot:folder}),/disjoint/);
    const sourceRoot = path.join(w.root,'stock-project');
    await assert.rejects(c.registerProject({id:'stale',sourceRoot}, () => {
        writeFileSync(path.join(home,'config/startup.json'),JSON.stringify({version:1}));
    }),/saved startup changed/i);
    assert.deepEqual(c.listProjects(),[]);
    assert.equal((await c.createProject({id:'ok',sourceRoot:directory})).sourceRoot,directory);
});
async function world(){const root=await temporaryDirectory('startup');for(const name of['home','tmp','stock-agent','stock-project','host','agent','agent/home','native-account'])await fs.mkdir(path.join(root,name),{recursive:true,mode:0o700});const guard=path.join(root,'guard.mjs');await fs.writeFile(guard,`import fs from'node:fs';import cp from'node:child_process';import net from'node:net';import http from'node:http';import https from'node:https';import{syncBuiltinESMExports}from'node:module';let denied=0;const no=()=>{denied++;throw Error('STARTUP_TEST_NO_PRODUCER');};globalThis.fetch=no;net.Socket.prototype.connect=no;for(const api of[http,https])for(const key of['request','get'])api[key]=no;for(const key of['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=no;syncBuiltinESMExports();process.on('exit',()=>{if(denied)process.exitCode=1;});`,{mode:0o600});return{root,guard};}
async function invoke(w,args,{cwd=path.join(w.root,'stock-project'),tmp=path.join(w.root,'tmp'),packageTrap=false}={}){const ordinal=(w.ordinal??0)+1;w.ordinal=ordinal;const argv=['--import',w.guard,...args],env={PATH:'/usr/bin:/bin',HOME:path.join(w.root,'home'),USER:'owned',LOGNAME:'owned',LANG:'C',SHELL:'/bin/sh',TMPDIR:tmp,PI_CODING_AGENT_DIR:path.join(w.root,'stock-agent'),...(packageTrap?{PI_PACKAGE_DIR:path.join(w.root,'MUST_NOT_LOAD_PACKAGE')}: {})};await fs.writeFile(path.join(w.root,'invocation-'+ordinal+'.json'),JSON.stringify({argv,env,cwd}));const child=spawn(process.execPath,argv,{cwd,env,detached:true,stdio:['ignore','pipe','pipe']});let out='',err='',expired=false;const timer=setTimeout(()=>{expired=true;try{process.kill(-child.pid,'SIGKILL');}catch{}},10000);child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});clearTimeout(timer);await fs.writeFile(path.join(w.root,'result-'+ordinal+'.json'),JSON.stringify({...result,expired,out,err}));assert.equal(expired,false);assert.equal(result.signal,null);assert.throws(()=>process.kill(-child.pid,0),e=>e.code==='ESRCH');return{...result,out,err,json:()=>JSON.parse(out)};}
for(const mode of['opening','storage'])test('original startup '+mode,{timeout:15000},async()=>{const w=await world();console.log('retained '+w.root);const result=await invoke(w,[fileURLToPath(new URL('./startup-worker.mjs',import.meta.url)),w.root,mode]);assert.equal(result.code,0,result.err);assert.equal(result.json().complete,true);});
test('actual source CLI saved bridge catalogue, setup repair and stock package isolation',{timeout:20000},async()=>{
 const w=await world(),home=path.join(w.root,'app'),main=path.join(repo,'dist/cli/main.js');console.log('retained '+w.root);
 const cli=async(command,flags=[],expected=0)=>{const result=await invoke(w,[main,...command.split(' '),'--home',home,...flags],{tmp:path.join(home,'artifacts'),packageTrap:true});assert.equal(result.code,expected,result.err);return result;};
 await fs.writeFile(path.join(w.root,'stock-agent/settings.json'),'{"defaultProvider":"STOCK_MUST_NOT_APPLY"}',{mode:0o600});const stock=await fs.readFile(path.join(w.root,'stock-agent/settings.json'));
 assert.equal((await cli('setup inspect')).json().saved,null);
 const executable=await fs.realpath(process.execPath),profile={kind:'installed-claude-bridge',cwd:path.join(w.root,'host'),agentDir:path.join(w.root,'agent'),executable:{file:executable,sha256:createHash('sha256').update(await fs.readFile(executable)).digest('hex')}};
 await fs.writeFile(path.join(w.root,'agent/claude-bridge.json'),'{"askClaude":{"enabled":false},"provider":{"strictMcpConfig":true,"autoMemoryEnabled":false}}',{mode:0o600});
 const setup={version:1,bridge:{profile,nativeAccountDirectory:path.join(w.root,'native-account')}},file=path.join(w.root,'setup.json');await fs.writeFile(file,JSON.stringify(setup),{mode:0o600});await cli('setup save',['--file',file]);
 const listed=(await cli('models list',['--search','claude-bridge/'])).json();assert.equal(listed.verification,'catalogue-only');assert.ok(listed.models.length>1);assert.ok(listed.models.every(m=>m.provider==='claude-bridge'));assert.equal(listed.startupDiagnostic,undefined);
 await cli('project register',['--id','P','--root',path.join(w.root,'stock-project')]);
 await cli('project register',['--id','BAD','--root',path.join(w.root,'native-account')],2);const projects=(await cli('project list')).json();assert.equal(projects.length,1);assert.equal(projects[0].id,'P');
 const db=new DatabaseSync(path.join(home,'state/controller.sqlite'),{readOnly:true});assert.equal(db.prepare('SELECT COUNT(*) AS n FROM runs').get().n,0);db.close();
 await fs.writeFile(path.join(home,'config/startup.json'),'{"bad":"DO_NOT_RENDER_STARTUP_SECRET',{mode:0o600});const inspected=(await cli('setup inspect')).json();assert.ok(inspected.diagnostic);assert.equal(JSON.stringify(inspected).includes('DO_NOT_RENDER_STARTUP_SECRET'),false);
 await cli('auth status');const unavailable=(await cli('models list')).json();assert.ok(unavailable.startupDiagnostic);await cli('setup clear');assert.deepEqual((await cli('setup inspect')).json().saved,{version:1});assert.ok((await fs.readFile(path.join(w.root,'stock-agent/settings.json'))).equals(stock));
});
