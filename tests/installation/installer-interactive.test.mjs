import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
// Exercise the real installer in private checkouts and prefixes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);
async function copyRuntimeRequirement(source) {
    const destination = path.join(source, 'src/app/runtime-requirements.js');
    await fs.mkdir(path.dirname(destination), {recursive: true});
    await fs.copyFile('src/app/runtime-requirements.js', destination);
}
async function fixture(t,{denyStop=false,blockedDefault=false,blockedVersions=false,appStatus=0,helperFailure='none',failPhase,mutateSource=false,tamperArchive=false,prefixName='prefix',supersedeAfterActivation=false}={}) {
    const root=await fs.realpath(await temporaryDirectory('installer-interactive')),source=path.join(root,'source'),prefix=path.join(root,prefixName),calls=path.join(root,'calls'),held=path.join(root,'held');
    await fs.mkdir(source);for(const folder of ['src','runtime','qualification','tools'])await fs.mkdir(path.join(source,folder));
    const defaultPrefix=path.join(root,'default-prefix');
    if(blockedVersions){await fs.mkdir(path.join(defaultPrefix,'lib/node_modules'),{recursive:true});await fs.chmod(path.join(defaultPrefix,'lib'),0o555);}
    if(blockedDefault){await fs.mkdir(path.join(defaultPrefix,'lib/node_modules'),{recursive:true});await fs.chmod(path.join(defaultPrefix,'lib/node_modules'),0o555);}
    const installer=path.join(source,'install.mjs');await fs.copyFile('install.mjs',installer);await fs.copyFile('install.sh',path.join(source,'install.sh'));
    await copyRuntimeRequirement(source);
    const pkg={name:'gitjig',version:'0.0.0',type:'module',engines:{node:'>=22.19.0'},dependencies:{'@earendil-works/pi-coding-agent':'1.3.0'},files:['dist/','runtime/']};
    await fs.writeFile(path.join(source,'package.json'),JSON.stringify(pkg));
    for(const name of ['package-lock.json','tsconfig.json','tsconfig.qualification.json','tools/build.mjs'])await fs.writeFile(path.join(source,name),'{}');
    // The npm/build protocol is controlled; activation uses the actual compiled product closure.
    const activationModules = Object.fromEntries(await Promise.all(['installation/npm-activation.js', 'installation/private-files.js', 'installation/tree.js', 'controller/ownership.js', 'controller/types.js', 'shared/values.js'].map(async name => [name, await fs.readFile(path.join('dist', name), 'utf8')])));
    const version='#!/usr/bin/env node\n'+`if(process.argv.includes('--version'))console.log(JSON.stringify({application:'gitjig',version:'0.0.0',piSdkVersion:'1.3.0'}));else {console.log('OWNED_APPLICATION_LAUNCHED '+process.env.GITJIG_HOME);if(${appStatus}){console.error('OWNED_STARTUP_UNAVAILABLE: correct the selected application setup');process.exitCode=${appStatus};}}`;
    const helper=helperFailure !== 'none' ? `import fs from 'node:fs';const mark=${JSON.stringify(path.join(root,'helper-attempts'))};const count=fs.existsSync(mark)?2:1;fs.writeFileSync(mark,String(count));if(count===1||${helperFailure==='always'}){console.error('OWNED_HELPER_FAILURE');process.exit(1);}console.log('OWNED_HELPER_RECOVERED');` : `import fs from 'node:fs';import {spawn} from 'node:child_process';${denyStop?'process.stdin.setRawMode(true);':''}const native=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'inherit'});fs.writeFileSync(${JSON.stringify(held)},JSON.stringify({helper:process.pid,native:native.pid}));const stop=()=>{native.once('close',()=>process.exit(1));process.kill(-native.pid,'SIGKILL');};process.on('SIGINT',stop);process.on('SIGTERM',stop);console.log('OWNED_RUNTIME_HELPER_STARTED');setInterval(()=>{},1000);`;
    const npm=path.join(root,'owned-npm.js');await fs.writeFile(npm,`import fs from 'node:fs';import path from 'node:path';const args=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(args)+'\\n');
const failed=${JSON.stringify(path.join(root,'phase-failed'))};
if(args[0]===${JSON.stringify(failPhase)}&&!fs.existsSync(failed)){
 fs.writeFileSync(failed,'once');
 if(args[0]==='pack')fs.writeFileSync(path.join(args[args.indexOf('--pack-destination')+1],'partial.tgz'),'partial');
 if(args[0]==='install'){fs.mkdirSync(${JSON.stringify(prefix)},{recursive:true});fs.writeFileSync(path.join(${JSON.stringify(prefix)},'partial-state'),'kept');if(${tamperArchive})fs.appendFileSync(args.at(-1),'tampered');}
 if(${mutateSource})fs.writeFileSync('src/changed-input','changed');
 console.error('OWNED_NPM_PHASE_FAILURE');process.exit(1);
}
if(args[0]==='prefix')console.log(${JSON.stringify(defaultPrefix)});
if(args[0]==='run'){for(const [name,bytes] of Object.entries(${JSON.stringify(activationModules)})){fs.mkdirSync(path.dirname(path.join('dist',name)),{recursive:true});fs.writeFileSync(path.join('dist',name),bytes);}fs.mkdirSync('dist/cli',{recursive:true});fs.writeFileSync('dist/cli/entry.js',${JSON.stringify(version)},{mode:0o700});}
if(args[0]==='pack'){const name='gitjig-0.0.0.tgz';fs.writeFileSync(path.join(args[args.indexOf('--pack-destination')+1],name),'owned inert archive');console.log(name);}
if(args[0]==='install'){const prefix=args[args.indexOf('--prefix')+1],payload=path.join(prefix,'lib/node_modules/gitjig');fs.mkdirSync(path.join(payload,'dist/cli'),{recursive:true});fs.mkdirSync(path.join(payload,'runtime'),{recursive:true});fs.mkdirSync(path.join(prefix,'bin'),{recursive:true});fs.writeFileSync(path.join(payload,'package.json'),JSON.stringify({name:'gitjig',version:'0.0.0'}));fs.writeFileSync(path.join(payload,'dist/cli/entry.js'),${JSON.stringify(version)},{mode:0o700});fs.writeFileSync(path.join(payload,'runtime/setup.mjs'),${JSON.stringify(helper)});fs.symlinkSync('../lib/node_modules/gitjig/dist/cli/entry.js',path.join(prefix,'bin/gitjig'));}
`,{mode:0o700});
    const guard=path.join(root,'guard.mjs');await fs.writeFile(guard,`import fs from 'node:fs/promises';import fss from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';const realpath=fs.realpath,spawnSync=cp.spawnSync,spawn=cp.spawn;fs.realpath=async file=>String(file).endsWith('/npm')?${JSON.stringify(npm)}:realpath(file);cp.spawnSync=(file,args,...rest)=>{if(${supersedeAfterActivation}&&fss.existsSync(${JSON.stringify(path.join(prefix,'lib/node_modules/gitjig'))})&&!fss.existsSync(${JSON.stringify(path.join(root,'superseded'))})){
const active=${JSON.stringify(path.join(prefix,'lib/node_modules/gitjig'))},replacement=${JSON.stringify(path.join(root,'replacement-package'))};fss.cpSync(path.resolve(path.dirname(fss.realpathSync(path.join(active,'dist/cli/entry.js'))),'../..'),replacement,{recursive:true,verbatimSymlinks:true});fss.writeFileSync(path.join(replacement,'runtime/setup.mjs'),'console.log("WRONG_REPLACEMENT_HELPER");');fss.writeFileSync(path.join(replacement,'dist/cli/entry.js'),'console.log("WRONG_REPLACEMENT_APPLICATION");');fss.unlinkSync(active);fss.symlinkSync(replacement,active);fss.writeFileSync(${JSON.stringify(path.join(root,'superseded'))},'yes');
}if(!(file===process.execPath&&(args[0]===${JSON.stringify(npm)}||[${JSON.stringify(prefix)},${JSON.stringify(path.join(root,'.local'))}].some(prefix=>args[0]?.startsWith(prefix+'/lib/gitjig-versions/')&&args[0].endsWith('/lib/node_modules/gitjig/dist/cli/entry.js'))))&&![${JSON.stringify(path.join(prefix,'bin/gitjig'))},${JSON.stringify(path.join(root,'.local/bin/gitjig'))},${JSON.stringify(path.join(defaultPrefix,'bin/gitjig'))}].includes(file))throw Error('Actual package installation forbidden in this fixture');return spawnSync(file,args,...rest);};
${denyStop?"cp.spawn=(...args)=>{const child=spawn(...args);child.kill=()=>{child.emit('error',Object.assign(Error('Controlled unavailable helper termination'),{code:'EPERM'}));return false;};return child;};":''}
syncBuiltinESMExports();`);
    let passed=false;t.after(async()=>{
        const ids=await fs.readFile(held,'utf8').then(JSON.parse,()=>undefined);
        if(ids){
            const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
            const signal=(pid,name)=>{try{process.kill(pid,name);}catch(error){if(error.code!=='ESRCH')throw error;}};
            const settled=()=>!alive(ids.helper)&&!alive(ids.native)&&!alive(-ids.native);
            signal(-ids.native,'SIGKILL');signal(ids.helper,'SIGTERM');
            let deadline=performance.now()+400;
            while(!settled()&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
            if(alive(ids.helper))signal(ids.helper,'SIGKILL');
            deadline=performance.now()+2000;
            while(!settled()&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
            assert.ok(settled(),'Owned helper/native cleanup did not settle; fixture root retained');
        }
        if(blockedVersions)await fs.chmod(path.join(defaultPrefix,'lib'),0o755);
        if(blockedDefault)await fs.chmod(path.join(defaultPrefix,'lib/node_modules'),0o755);
        if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained inert installer '+root);
    });
    const env={...process.env,HOME:root,GITJIG_HOME:path.join(root,'application-home'),TMPDIR:root,LC_ALL:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',npm_config_cache:path.join(root,'cache')};
    return {root,source,prefix,defaultPrefix,calls,held,installer,guard,env,pass({retain = false} = {}){
        passed = !retain || process.env.GITJIG_RETAIN_UI_FIXTURE !== '1';
    }};
}
async function launchTerminal(f, label, env, steps) {
    const file = path.join(f.root, label + '.json');
    await fs.writeFile(file, JSON.stringify({
        command: [process.execPath, '--import', f.guard, f.installer, '--prefix', f.prefix],
        env, steps, timeoutSeconds: 8, output: file + '.output', gracefulShutdownSeconds: 3,
    }));
    const {stdout} = await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 12000, maxBuffer: 2**20});
    const result = JSON.parse(stdout);
    assert.deepEqual([result.stages, result.terminalRestored], [steps.length, true]);
    return {...result, output: await fs.readFile(file + '.output', 'utf8')};
}
async function assertHandoff(f, output, {healthy, locale='en'}) {
    const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
    const entry = await fs.realpath(path.join(f.prefix, 'bin/gitjig'));
    const exact = quote(process.execPath) + ' ' + quote(entry);
    const lines = output.split(/\r?\n/u);
    const labels = locale === 'ko'
        ? {run: '실행: ', exact: '검증된 버전 직접 실행: ', first: '첫 대화: 하고 싶은 일을 입력하세요.', maintenance: '제거: ', retained: '보관된 프로그램 버전: '}
        : {run: 'Run: ', exact: 'Exact Node launch: ', first: 'First conversation: describe what you want to do.', maintenance: 'Uninstall: ', retained: 'Retained program versions: '};
    const commands = lines.filter(line => line.startsWith(labels.run) || line.startsWith(labels.exact));
    assert.deepEqual(commands, healthy ? [labels.run + 'gitjig', labels.exact + exact] : [labels.run + exact]);
    assert.equal(lines.filter(line => line.endsWith(exact)).length, 1);
    const first = lines.findIndex(line => line.startsWith(labels.first));
    const maintenance = lines.findIndex(line => line.startsWith(labels.maintenance));
    const retained = lines.findIndex(line => line.startsWith(labels.retained));
    assert.ok(first > lines.indexOf(commands.at(-1)) && maintenance > first && retained > maintenance);
    assert.match(lines[first], /\/ready/u);
    assert.ok(lines[first].includes(locale === 'ko' ? '요청을 보존' : 'your request stays in place'));
    assert.ok(lines[first].includes(locale === 'ko' ? '일반 질문에는 필요하지 않습니다' : 'Ordinary questions need no project runtime'));
}
test('installer --setup-runtime refuses noninteractive input before any package action',{timeout:10000},async t=>{
    const f=await fixture(t);await assert.rejects(execute(process.execPath,['--import',f.guard,f.installer,'--prefix',f.prefix,'--setup-runtime'],{env:f.env}),error=>/requires an interactive terminal; no installation started/.test(error.stderr));
    await assert.rejects(fs.access(f.calls));await assert.rejects(fs.access(f.prefix));f.pass();
});

test('source installer refuses package and runtime policy disagreement before any npm phase', {timeout: 10000}, async t => {
    const f = await fixture(t);
    const file = path.join(f.source, 'package.json'), pkg = JSON.parse(await fs.readFile(file));
    await fs.writeFile(file, JSON.stringify({...pkg, engines: {node: '>=22.18.0'}}));
    await assert.rejects(execute(process.execPath, ['--import', f.guard, f.installer, '--prefix', f.prefix], {env: f.env, timeout: 5000}),
        error => error.code === 1 && /Node requirement differs between package.json and the application runtime policy/.test(error.stderr));
    await assert.rejects(fs.access(f.calls), {code: 'ENOENT'});
    await assert.rejects(fs.access(f.prefix), {code: 'ENOENT'});
    f.pass();
});
test('noninteractive installer retains application-only behavior with no runtime helper launch',{timeout:10000},async t=>{
    const f=await fixture(t),result=await execute(process.execPath,['--import',f.guard,f.installer,'--prefix',f.prefix],{env:f.env,timeout:7000});
    assert.match(result.stdout,/Installed:/);assert.doesNotMatch(result.stdout,/Prepare a Docker/);await assert.rejects(fs.access(f.held));
    assert.deepEqual((await fs.readFile(f.calls,'utf8')).trim().split('\n').map(JSON.parse).map(a=>a[0]),['ci','run','pack','install']);f.pass();
});
test('printed uninstall command preserves literal shell metacharacters in the installed prefix',{timeout:10000},async t=>{
    const f=await fixture(t,{prefixName:"prefix $GITJIG_TEST_EXPANSION `printf expanded` 'quote"});
    const result=await execute(process.execPath,['--import',f.guard,f.installer,'--prefix',f.prefix],{env:f.env,timeout:7000});
    const command=result.stdout.split('\n').find(line=>line.startsWith('Uninstall: ')).slice('Uninstall: '.length);
    const parsed=await execute('/bin/bash',['-c','npm() { printf "%s\\n" "$@"; }; '+command],{env:{...f.env,GITJIG_TEST_EXPANSION:'EXPANDED'}});
    assert.deepEqual(parsed.stdout.trim().split('\n'),['uninstall','--global','--prefix',f.prefix,'gitjig']);f.pass();
});
for(const [route, locale] of [['shadowed', 'en'], ['exact', 'en'], ['alias', 'en'], ['exact', 'ko']])test('installer launch guidance resolves the first PATH command: '+route+' '+locale,{timeout:15000},async t=>{
    const f=await fixture(t),tools=path.join(f.root,'first-bin');await fs.mkdir(tools);
    if(route==='shadowed')await fs.writeFile(path.join(tools,'gitjig'),'#!/bin/sh\necho WRONG_OLDER_APPLICATION\n',{mode:0o700});
    if(route==='alias')await fs.symlink(path.join(f.prefix,'bin/gitjig'),path.join(tools,'gitjig'));
    const env={...f.env,LC_ALL:locale==='ko'?'ko_KR.UTF-8':f.env.LC_ALL,PATH:[tools,path.join(f.prefix,'bin'),path.dirname(process.execPath),f.env.PATH].join(path.delimiter)};
    const steps=route==='shadowed'?[{wait:'Launch gitjig now using the installed command?',send:'y\r'}]:[];
    const {exitCode, output}=await launchTerminal(f,'path-'+route,env,steps);
    assert.equal(exitCode,0);
    assert.doesNotMatch(output,/WRONG_OLDER_APPLICATION/);
    await assertHandoff(f,output,{healthy:route!=='shadowed',locale});
    if(route==='shadowed'){assert.match(output,/gitjig currently resolves to/);assert.match(output,/OWNED_APPLICATION_LAUNCHED/);}
    else assert.doesNotMatch(output,/PATH setup remains|Launch gitjig now|PATH 설정이 필요합니다|지금 gitjig를 실행|OWNED_APPLICATION_LAUNCHED/);
    f.pass({retain:locale==='ko'||route==='shadowed'});
});

for (const [answer, accepted] of [['예', true], ['네', true], ['아니오', false], ['아니요', false], ['', true]]) {
    test('Korean installer launch uses only the verified entry after ' + (answer || 'Enter'), {timeout: 15000}, async t => {
        const f = await fixture(t), tools = path.join(f.root, 'first-bin');
        await fs.mkdir(tools);
        await fs.writeFile(path.join(tools, 'gitjig'), '#!/bin/sh\necho WRONG_OLDER_APPLICATION\n', {mode: 0o700});
        const env = {...f.env, LC_ALL: 'ko_KR.UTF-8', PATH: [tools, path.join(f.prefix, 'bin'), path.dirname(process.execPath), f.env.PATH].join(path.delimiter)};
        const prompt = '검증된 설치본으로 지금 gitjig를 실행할까요? [예/아니요, 기본: 예]:';
        const {exitCode, output} = await launchTerminal(f, 'ko-launch', env, [{wait: prompt, send: answer + '\r'}]);
        assert.equal(exitCode, 0);
        await assertHandoff(f, output, {healthy: false, locale: 'ko'});
        assert.ok(output.includes('gitjig는 현재 ' + path.join(tools, 'gitjig')));
        assert.ok(output.indexOf('첫 대화:') < output.indexOf(prompt));
        assert.ok(output.indexOf(prompt) < output.indexOf('제거:'));
        assert.doesNotMatch(output, /WRONG_OLDER_APPLICATION|예 또는 아니요로 답하세요/u);
        assert.equal(output.includes('OWNED_APPLICATION_LAUNCHED ' + f.env.GITJIG_HOME), accepted);
        await assert.rejects(fs.access(f.held));
        f.pass({retain:true});
    });
}

test('Korean installer defaults to stopping after a failed npm phase', {timeout: 15000}, async t => {
    const f = await fixture(t, {failPhase: 'ci'});
    const prompt = '소스와 설치 경로를 다시 확인한 뒤 npm ci 단계만 재시도할까요? [예/아니요, 기본: 아니요]:';
    const {exitCode, output} = await launchTerminal(f, 'ko-retry', {...f.env, LC_ALL: 'ko_KR.UTF-8'}, [{wait: prompt, send: '\r'}]);
    assert.equal(exitCode, 1);
    assert.match(output, /OWNED_NPM_PHASE_FAILURE/u);
    assert.doesNotMatch(output, /설치됨:|OWNED_APPLICATION_LAUNCHED/u);
    assert.deepEqual((await fs.readFile(f.calls, 'utf8')).trim().split('\n').map(JSON.parse).map(args => args[0]), ['ci']);
    assert.deepEqual(await fs.readdir(f.prefix), []);
    f.pass();
});

for(const route of ['missing','shadowed','alias','prepared','empty-origin'])test('installer launch guidance checks the npm command Node route: '+route,{timeout:15000},async t=>{
    const f=await fixture(t),tools=path.join(f.root,'node-bin');await fs.mkdir(tools);
    if(route==='shadowed'||route==='prepared')await fs.writeFile(path.join(tools,'node'),'#!/bin/sh\necho WRONG_PATH_NODE >&2\nexit 41\n',{mode:0o700});
    if(route==='alias')await fs.symlink(process.execPath,path.join(tools,'node'));
    const invokingPath=route==='empty-origin'?'':[tools,path.join(f.prefix,'bin')].join(path.delimiter);
    const prepared=route==='prepared'||route==='empty-origin';
    const env={...f.env,PATH:prepared?path.dirname(process.execPath)+path.delimiter+invokingPath:invokingPath,
        ...prepared?{GITJIG_INSTALL_INVOKING_PATH:invokingPath}:{}};
    const invocation={...env,PATH:invokingPath},file=path.join(f.root,'node-'+route+'.json');
    const steps=route==='alias'?[]:[{wait:'Launch gitjig now using the installed command?',send:'\r'}];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix],env,
        steps,timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
    const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);
    const output=await fs.readFile(file+'.output','utf8');
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    await assertHandoff(f,output,{healthy:route==='alias'});
    const command=path.join(f.prefix,'bin/gitjig');
    if(route==='alias'){
        assert.match(output,/Run: gitjig\r?\n/);assert.doesNotMatch(output,/PATH setup remains|Launch gitjig now/);
        assert.equal(JSON.parse((await execute(command,['--version'],{env})).stdout).application,'gitjig');
    }else{
        assert.doesNotMatch(output,/Run: gitjig\r?\n/);
        assert.ok(output.includes('OWNED_APPLICATION_LAUNCHED '+f.env.GITJIG_HOME));
        assert.match(output,route==='shadowed'||route==='prepared'?/node currently resolves to/:/for the verified Node/);
        await assert.rejects(execute(command,['--version'],{env:invocation}),error=>error.code===(route==='shadowed'||route==='prepared'?41:127));
        const exact=await fs.realpath(command);
        assert.equal(JSON.parse((await execute(process.execPath,[exact,'--version'],{env})).stdout).application,'gitjig');
    }
    assert.doesNotMatch(output,/WRONG_PATH_NODE/,'The installer must not execute an unverified PATH Node');
    f.pass();
});
for(const explicit of [false,true])test('actual installer terminal '+(explicit?'joins its helper on SIGTERM and retains app installation':'finishes without asking to prepare a runtime'),{timeout:15000},async t=>{
    const f=await fixture(t),file=path.join(f.root,'terminal.json');
    const steps=explicit?[{wait:'OWNED_RUNTIME_HELPER_STARTED',terminate:true,send:''}]:[{wait:'Launch gitjig now using the installed command?',send:'n\r'}];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix,...explicit?['--setup-runtime']:[]],env:f.env,steps,timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
    const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);
    assert.equal(result.exitCode,explicit?1:0);assert.equal(result.stages,steps.length);assert.equal(result.terminalRestored,true);
    await fs.access(path.join(f.prefix,'bin/gitjig'));
    if(explicit){const ids=JSON.parse(await fs.readFile(f.held));for(const pid of [ids.helper,ids.native])assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});assert.match(await fs.readFile(file+'.output','utf8'),/Gitjig remains installed/);}
    else {
        await assert.rejects(fs.access(f.held));
        assert.doesNotMatch(await fs.readFile(file+'.output','utf8'),/Prepare a Docker\/Colima runtime/);
    }
    assert.equal((await fs.readdir(f.root)).some(n=>n.startsWith('gitjig-install-')),false);f.pass();
});

test('installer live-helper error waits for bounded unknown cleanup and restores terminal before reporting exit2', { timeout: 40_000 }, async t => {
    const f = await fixture(t, { denyStop: true });
    const file = path.join(f.root, 'unknown.json');
    const output = file + '.output';
    // Allow startup before the ten-second cleanup and leave time for the PTY to close.
    await fs.writeFile(file, JSON.stringify({
        command: [process.execPath, '--import', f.guard, f.installer, '--prefix', f.prefix, '--setup-runtime'],
        env: f.env, output, expectedExit: 2, timeoutSeconds: 25, gracefulShutdownSeconds: 3,
        steps: [{ wait: 'OWNED_RUNTIME_HELPER_STARTED', terminate: true, send: '' }],
    }));
    const { stdout } = await execute('python3', ['tests/cli/fork-ui-pty.py', file], {
        timeout: 35_000, maxBuffer: 2 ** 20, killSignal: 'SIGINT',
    });
    const result = JSON.parse(stdout);
    assert.equal(result.exitCode, 2);
    assert.equal(result.terminalRestored, true);
    assert.equal(result.stages, 1);

    const ids = JSON.parse(await fs.readFile(f.held));
    const text = await fs.readFile(output, 'utf8');
    assert.doesNotThrow(() => process.kill(ids.helper, 0),
        'Unknown-cleanup control must leave the helper live before fixture-owned cleanup');
    assert.ok(text.includes('original helper PID ' + ids.helper));
    assert.match(text, /Inspect the original helper\/subprocesses and saved runtime before retrying/);
    const progress = JSON.parse(await fs.readFile(output + '.progress.json'));
    assert.equal(progress.forceKilled, false);
    const cleanupSeconds = progress.elapsedSeconds - progress.actionElapsedSeconds[0];
    assert.ok(cleanupSeconds >= 9.5 && cleanupSeconds < 13,
        'A live helper error cannot settle early or wait forever. Cleanup took ' + cleanupSeconds + ' seconds');
    await fs.access(path.join(f.prefix, 'bin/gitjig'));
    f.pass();
});

for(const explicit of [false,true])test('unwritable '+(explicit?'explicit':'noninteractive default')+' prefix refuses before build and never redirects',{timeout:10000},async t=>{
    const f=await fixture(t,{blockedDefault:true});
    await assert.rejects(execute(process.execPath,['--import',f.guard,f.installer,...explicit?['--prefix',f.defaultPrefix]:[]],{env:f.env}),error=>/no build or installation started/.test(error.stderr));
    const calls=await fs.readFile(f.calls,'utf8').catch(()=> '');
    assert.deepEqual(calls.trim().split('\n').filter(Boolean).map(JSON.parse).map(a=>a[0]),explicit?[]:['prefix']);
    await assert.rejects(fs.access(path.join(f.root,'.local')));f.pass();
});

test('terminal selects its writable user-prefix fallback and launches the verified command without PATH or profile edits',{timeout:15000},async t=>{
    const f=await fixture(t,{blockedDefault:true}),file=path.join(f.root,'fallback.json');
    const steps=[{wait:'Launch gitjig now using the installed command?',send:'\r'}];
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer],env:f.env,steps,timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
    const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);
    assert.equal(result.exitCode,0);assert.equal(result.stages,1);assert.equal(result.terminalRestored,true);
    const calls=(await fs.readFile(f.calls,'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls.map(a=>a[0]),['prefix','ci','run','pack','install']);
    assert.ok(calls.at(-1)[calls.at(-1).indexOf('--prefix')+1].startsWith(path.join(f.root,'.local/lib/gitjig-versions')+path.sep));
    const output=await fs.readFile(file+'.output','utf8');
    assert.ok(output.includes('OWNED_APPLICATION_LAUNCHED '+f.env.GITJIG_HOME));
    assert.ok(output.includes('Using '+path.join(f.root,'.local')+' because the npm global prefix is not writable.'));
    for(const name of ['.zprofile','.zshrc','.bash_profile','.profile','.npmrc'])await assert.rejects(fs.access(path.join(f.root,name)));
    f.pass();
});

test('actual shell bootstrap exec preserves installer SIGTERM ownership through the runtime helper',{timeout:15000},async t=>{
    const f=await fixture(t),tools=path.join(f.root,'bootstrap-tools');await fs.mkdir(tools);
    await fs.writeFile(path.join(tools,'node'),'#!/bin/bash\nexec '+JSON.stringify(process.execPath)+' --import '+JSON.stringify(f.guard)+' "$@"\n',{mode:0o700});
    for(const name of ['npm','docker','brew'])await fs.writeFile(path.join(tools,name),'#!/bin/bash\nexit 3\n',{mode:0o700});
    const file=path.join(f.root,'bootstrap-signal.json');await fs.writeFile(file,JSON.stringify({command:['/bin/bash',path.join(f.source,'install.sh'),'--prefix',f.prefix,'--setup-runtime'],env:{...f.env,PATH:tools+':/usr/bin:/bin'},steps:[{wait:'OWNED_RUNTIME_HELPER_STARTED',terminate:true,send:''}],timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
    const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);
    assert.equal(result.exitCode,1);assert.equal(result.stages,1);assert.equal(result.terminalRestored,true);
    const ids=JSON.parse(await fs.readFile(f.held));for(const pid of [ids.helper,ids.native])assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});f.pass();
});

test('ordinary application startup exit2 preserves its diagnostic without claiming cleanup uncertainty',{timeout:15000},async t=>{
    const f=await fixture(t,{appStatus:2}),file=path.join(f.root,'startup-refusal.json');
    await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix],env:f.env,
        steps:[{wait:'Launch gitjig now using the installed command?',send:'\r'}],timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
    const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);
    assert.equal(result.exitCode,2);assert.equal(result.stages,1);assert.equal(result.terminalRestored,true);
    const output=await fs.readFile(file+'.output','utf8');assert.match(output,/OWNED_STARTUP_UNAVAILABLE/);assert.match(output,/follow its startup diagnostic/);assert.doesNotMatch(output,/cleanup unconfirmed|inspect the reported process/i);f.pass();
});

for(const mode of ['retry','open'])test('confirmed runtime helper failure offers '+mode+' without reinstalling the application',{timeout:15000},async t=>{
 const f=await fixture(t,{helperFailure:mode==='retry'?'once':'always'}),file=path.join(f.root,'helper-recovery-'+mode+'.json');const steps=[{wait:'Choose how to continue after runtime preparation',send:mode==='retry'?'2\r':'3\r'},...mode==='retry'?[{wait:'Launch gitjig now using the installed command?',send:'n\r'}]:[]];
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix,'--setup-runtime'],env:f.env,steps,timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
 const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,0);assert.equal(result.stages,steps.length);assert.equal(result.terminalRestored,true);
 const output=await fs.readFile(file+'.output','utf8');assert.match(output,mode==='retry'?/OWNED_HELPER_RECOVERED/:/OWNED_APPLICATION_LAUNCHED/);assert.equal(await fs.readFile(path.join(f.root,'helper-attempts'),'utf8'),mode==='retry'?'2':'1');assert.deepEqual((await fs.readFile(f.calls,'utf8')).trim().split('\n').map(JSON.parse).map(a=>a[0]),['ci','run','pack','install']);f.pass();
});
test('offline dependency failure explains cache recovery in the original installer terminal', {timeout: 15000}, async t => {
    const root = await temporaryDirectory('installer-offline-cache');
    let passed = false;
    t.after(async () => {
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic(`Retained offline installer fixture ${root}`);
    });
    const source = path.join(root, 'source'), prefix = path.join(root, 'prefix');
    for (const folder of ['src', 'runtime', 'qualification', 'tools']) await fs.mkdir(path.join(source, folder), {recursive: true});
    const installer = path.join(source, 'install.mjs');
    await fs.copyFile('install.mjs', installer);
    await fs.copyFile('install.sh', path.join(source, 'install.sh'));
    await copyRuntimeRequirement(source);
    for (const file of ['tsconfig.json', 'tsconfig.qualification.json', 'tools/build.mjs']) await fs.writeFile(path.join(source, file), '{}');
    const dependency = 'gitjig-offline-cache-fixture';
    const identity = {name: 'gitjig-offline-fixture', version: '1.0.0', dependencies: {[dependency]: '1.0.0'}};
    await fs.writeFile(path.join(source, 'package.json'), JSON.stringify({...identity, engines: {node: '>=22.19.0'}, files: []}));
    await fs.writeFile(path.join(source, 'package-lock.json'), JSON.stringify({lockfileVersion: 3, packages: {
        '': identity,
        [`node_modules/${dependency}`]: {version: '1.0.0', resolved: `https://packages.invalid/${dependency}-1.0.0.tgz`},
    }}));
    const command = [process.execPath, installer, '--prefix', prefix];
    const binding = path.join(prefix, 'bin', 'gitjig');
    const original = path.join(root, 'original-command');
    await fs.mkdir(path.dirname(binding), {recursive: true});
    await fs.writeFile(original, 'original');
    await fs.symlink(original, binding);
    const userConfig = path.join(root, 'npmrc'), globalConfig = path.join(root, 'global-npmrc');
    await fs.writeFile(userConfig, '');
    await fs.writeFile(globalConfig, '');
    const env = {HOME: root, TMPDIR: root, PATH: path.dirname(process.execPath), LANG: 'C.UTF-8', TERM: 'xterm-256color',
        npm_config_cache: path.join(root, 'cache'), npm_config_offline: 'true', npm_config_registry: 'https://packages.invalid/', npm_config_update_notifier: 'false',
        npm_config_color: 'false', npm_config_userconfig: userConfig, npm_config_globalconfig: globalConfig};
    const terminal = path.join(root, 'terminal.json'), output = path.join(root, 'terminal.log');
    await fs.writeFile(terminal, JSON.stringify({command, env, steps: [{wait: 'Retry only npm ci', send: '\r'}], timeoutSeconds: 8, output}));
    const result = JSON.parse((await execute('python3', ['tests/cli/fork-ui-pty.py', terminal], {timeout: 12000})).stdout);
    assert.equal(result.exitCode, 1);
    assert.equal(result.stages, 1);
    assert.equal(result.terminalRestored, true);
    const transcript = await fs.readFile(output, 'utf8');
    assert.match(transcript, /code ENOTCACHED[\s\S]*If npm reported ENOTCACHED[\s\S]*npm_config_cache[\s\S]*Retry only npm ci[^\n]*\[y\/N\]/);
    assert.equal([...transcript.matchAll(/Starting npm ci/g)].length, 1);
    assert.doesNotMatch(transcript, /Starting npm (run|pack|install)/);
    await assert.rejects(execute(command[0], command.slice(1), {env, timeout: 8000}), error => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /code ENOTCACHED[\s\S]*If npm reported ENOTCACHED[\s\S]*npm_config_cache/);
        assert.doesNotMatch(error.stderr, /Retry only npm/);
        return true;
    });
    assert.equal(await fs.readlink(binding), original);
    assert.equal(await fs.readFile(binding, 'utf8'), 'original');
    passed = true;
});

for(const phase of ['ci','run','pack','install'])test('ordinary npm '+phase+' failure retries only that phase after source/payload rechecks',{timeout:15000},async t=>{
 const f=await fixture(t,{failPhase:phase}),file=path.join(f.root,'phase-'+phase+'.json');const steps=[{wait:'Retry only npm '+phase,send:'y\r'},{wait:'Launch gitjig now',send:'n\r'}];
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix],env:f.env,steps,timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
 const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,0);assert.equal(result.stages,2);assert.equal(result.terminalRestored,true);
 const output=await fs.readFile(file+'.output','utf8');
 if(phase==='ci'||phase==='install')assert.match(output,/If npm reported ENOTCACHED/);else assert.doesNotMatch(output,/ENOTCACHED/);
 const calls=(await fs.readFile(f.calls,'utf8')).trim().split('\n').map(JSON.parse);for(const name of ['ci','run','pack','install'])assert.equal(calls.filter(a=>a[0]===name).length,name===phase?2:1);
 if(phase==='pack'){const attempts=calls.filter(a=>a[0]==='pack').map(a=>a[a.indexOf('--pack-destination')+1]);assert.notEqual(attempts[0],attempts[1]);await assert.rejects(fs.access(attempts[0]));}
 if(phase==='install')assert.equal(await fs.readFile(path.join(f.prefix,'partial-state'),'utf8'),'kept');f.pass();
});
for(const changed of ['source','archive'])test('manual npm retry refuses changed '+changed+' before a second native phase',{timeout:15000},async t=>{
 const phase=changed==='source'?'ci':'install',f=await fixture(t,{failPhase:phase,mutateSource:changed==='source',tamperArchive:changed==='archive'}),file=path.join(f.root,'stale-'+changed+'.json');
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix],env:f.env,steps:[{wait:'Retry only npm '+phase,send:'y\r'}],timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
 const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,1);assert.equal(result.stages,1);assert.match(await fs.readFile(file+'.output','utf8'),/changed; retry refused/);assert.equal((await fs.readFile(f.calls,'utf8')).trim().split('\n').map(JSON.parse).filter(a=>a[0]===phase).length,1);f.pass();
});

for(const kind of ['confirmation','choice'])test('installer prompt EOF preserves the '+kind+' closed outcome',{timeout:15000},async t=>{
 const f=await fixture(t,{blockedDefault:kind==='confirmation',helperFailure:kind==='choice'?'always':'none'}),file=path.join(f.root,'prompt-eof-'+kind+'.json');
 const args=kind==='confirmation'?[]:['--prefix',f.prefix,'--setup-runtime'];
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,...args],env:f.env,steps:[{wait:kind==='confirmation'?'Launch gitjig now':'Choose how to continue after runtime preparation',send:'\x04'}],timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
 const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,kind==='confirmation'?0:1);assert.equal(result.stages,1);assert.equal(result.terminalRestored,true);
 const calls=(await fs.readFile(f.calls,'utf8')).trim().split('\n').map(JSON.parse);
 if(kind==='confirmation'){assert.deepEqual(calls.map(a=>a[0]),['prefix','ci','run','pack','install']);await fs.access(path.join(f.root,'.local/bin/gitjig'));}
 else{assert.deepEqual(calls.map(a=>a[0]),['ci','run','pack','install']);assert.equal(await fs.readFile(path.join(f.root,'helper-attempts'),'utf8'),'1');assert.doesNotMatch(await fs.readFile(file+'.output','utf8'),/OWNED_APPLICATION_LAUNCHED/);}
 f.pass();
});
test('installer confirmation correction remains in the same prompt without starting setup',{timeout:15000},async t=>{
 const f=await fixture(t),file=path.join(f.root,'prompt-correction.json');
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix],env:f.env,steps:[{wait:'Launch gitjig now',send:'maybe\r'},{wait:'Please answer yes or no',send:'n\r'}],timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
 const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,0);assert.equal(result.stages,2);assert.equal(result.terminalRestored,true);await assert.rejects(fs.access(f.held));f.pass();
});
test('installer numeric correction preserves the default Finish alternative',{timeout:15000},async t=>{
 const f=await fixture(t,{helperFailure:'always'}),file=path.join(f.root,'choice-correction.json');
 await fs.writeFile(file,JSON.stringify({command:[process.execPath,'--import',f.guard,f.installer,'--prefix',f.prefix,'--setup-runtime'],env:f.env,steps:[{wait:'Choose how to continue after runtime preparation',send:'9\r'},{wait:'Choose one of the numbered actions',send:'\r'}],timeoutSeconds:8,output:file+'.output',gracefulShutdownSeconds:3}));
 const result=JSON.parse((await execute('python3',['tests/cli/fork-ui-pty.py',file],{timeout:12000,maxBuffer:2**20})).stdout);assert.equal(result.exitCode,1);assert.equal(result.stages,2);assert.equal(result.terminalRestored,true);assert.equal(await fs.readFile(path.join(f.root,'helper-attempts'),'utf8'),'1');f.pass();
});

test('a superseded command cannot redirect the verified version runtime helper or repair launch', {timeout: 15000}, async t => {
    const f = await fixture(t, {supersedeAfterActivation: true, helperFailure: 'always'}), file = path.join(f.root, 'superseded.json');
    await fs.writeFile(file, JSON.stringify({command: [process.execPath, '--import', f.guard, f.installer, '--prefix', f.prefix, '--setup-runtime'], env: f.env,
        steps: [{wait: 'Choose how to continue after runtime preparation', send: '3\r'}], timeoutSeconds: 8, output: file + '.output', gracefulShutdownSeconds: 3}));
    const result = JSON.parse((await execute('python3', ['tests/cli/fork-ui-pty.py', file], {timeout: 12000, maxBuffer: 2**20})).stdout);
    const output = await fs.readFile(file + '.output', 'utf8');
    assert.equal(result.exitCode, 0);assert.equal(result.stages, 1);assert.equal(result.terminalRestored, true);
    assert.match(output, /Active command changed after activation/);assert.match(output, /OWNED_HELPER_FAILURE/);assert.match(output, /OWNED_APPLICATION_LAUNCHED/);
    assert.doesNotMatch(output, /WRONG_REPLACEMENT_HELPER|WRONG_REPLACEMENT_APPLICATION/);f.pass();
});

test('unwritable source version store refuses a default prefix before any build', async t => {
    const f = await fixture(t, {blockedVersions: true});
    await assert.rejects(execute(process.execPath, ['--import', f.guard, f.installer], {env: f.env, timeout: 7000}), error => /no build or installation started/.test(error.stderr));
    const calls = (await fs.readFile(f.calls, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
    assert.deepEqual(calls.map(args => args[0]), ['prefix']);f.pass();
});
