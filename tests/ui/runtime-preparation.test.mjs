import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {dockerContextInspection} from '../helpers/docker-context-inspection.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {buildImage, checkRuntime, prepareColima, runCommand, interactiveSetup} from '../../runtime/setup.mjs';
import {openController} from '../../dist/controller/index.js';
import {ApplicationStartup} from '../../dist/app/startup.js';
import {editRuntimeFields} from '../../dist/ui/runtime-fields.js';
import {runtimeOptions} from '../helpers/runtime-options.mjs';
import {PreparationProgress} from '../../dist/ui/preparation-progress.js';
import {stripTerminalSequences} from '@earendil-works/pi-tui';
import {createNativeEditorFactory} from '../../dist/ui/native-editor.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const image='sha256:'+'a'.repeat(64);
test('bridge startup preserves operator identity and captured runtime preparation environment', async t => {
    const f = await world(t);
    const worker = new URL('../app/runtime-operator-environment-worker.mjs', import.meta.url);
    const {stdout} = await promisify(execFile)(process.execPath, [worker.pathname, f.root], {timeout: 20000, env: {HOME: f.root, PATH: '/usr/bin:/bin', LANG: 'C', TMPDIR: f.root}});
    assert.match(stdout, /Original operator environment retained; operator HOME\/cwd unchanged/);
});
async function world(t) {
    const root=await temporaryDirectory('runtime-build'),config=path.join(root,'docker'),receipt=path.join(root,'receipt');
    await fs.mkdir(config,{mode:0o700});
    t.after(()=>fs.rm(root,{recursive:true,force:true}));
    return {root,config,receipt};
}
async function script(file,body) { await fs.writeFile(file,'#!'+process.execPath+'\n'+body,{mode:0o700});return file; }
async function docker(f,body='',context='owned') {
    const inspection = await dockerContextInspection(f.config, context);
    return script(path.join(f.root,'docker-client'),`import fs from 'node:fs';import path from 'node:path';const args=process.argv.slice(2);${inspection}
if(args[4]==='version'){console.log(JSON.stringify('owned-engine'));process.exit(0);}
const context=args.at(-1);fs.writeFileSync(${JSON.stringify(f.receipt)},JSON.stringify({args,files:fs.readdirSync(context)}));${body}fs.writeFileSync(args[args.indexOf('--iidfile')+1],${JSON.stringify(image)});`);
}
test('actual build copies only installed assets, streams output, stages a fresh immutable ID and cleans context',async t=>{
    const f=await world(t),binary=await docker(f,"console.log('Owned build output');");let output='';
    const result=await buildImage({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned'},{onOutput:s=>output+=s});
    assert.equal(result.image,image);assert.match(output,/Owned build output/);assert.match(output,/Finished.*\d\.\ds/);
    const receipt=JSON.parse(await fs.readFile(f.receipt));assert.deepEqual(receipt.files.sort(),['Dockerfile','Dockerfile.dockerignore','io-helper.mjs']);
    assert.deepEqual(receipt.args.slice(0,5),['--config',f.config,'--context','owned','build']);
    await assert.rejects(fs.access(path.dirname(receipt.args.at(-1))));
});

for (const change of ['growth', 'replacement']) test(`actual build refuses image-ID ${change} during its bounded read`, async t => {
    const f = await world(t), dockerBinary = await docker(f);
    const open = fs.open.bind(fs), requested = [];
    let imageIdFile, injected = false;
    t.mock.method(fs, 'open', async (file, ...options) => {
        if (typeof file !== 'string' || path.basename(file) !== 'image-id' || path.dirname(path.dirname(file)) !== f.root)
            return open(file, ...options);
        imageIdFile = file;
        if (change === 'replacement') {
            await fs.rename(file, file + '.original');
            await fs.writeFile(file, image);
            injected = true;
        }
        const handle = await open(file, ...options);
        const stat = handle.stat.bind(handle), read = handle.read.bind(handle);
        if (change === 'growth') t.mock.method(handle, 'stat', async (...statOptions) => {
            const snapshot = await stat(...statOptions);
            if (!injected) {
                assert.equal(snapshot.size, image.length);
                // A permissive path read followed by trim would accept the enlarged file as the same image.
                await fs.appendFile(file, ' '.repeat(256));
                injected = true;
            }
            return snapshot;
        });
        t.mock.method(handle, 'read', (buffer, offset, length, position) => {
            requested.push(length);
            return read(buffer, offset, length, position);
        });
        return handle;
    });
    await assert.rejects(buildImage({dockerBinary, dockerConfigDirectory: f.config, dockerContext: 'owned'}, {temporaryRoot: f.root}),
        /Build image-ID file changed during observation/);
    assert.equal(injected, true);
    assert.deepEqual(requested, change === 'growth' ? [image.length + 1] : []);
    const receipt = JSON.parse(await fs.readFile(f.receipt));
    assert.equal(receipt.args[receipt.args.indexOf('--iidfile') + 1], imageIdFile);
    await assert.rejects(fs.access(path.dirname(imageIdFile)), {code: 'ENOENT'});
});

for (const [action, run] of [['build',buildImage],['check',checkRuntime]]) for (const fail of [false, true]) test(`Docker configuration changed during the server check prevents ${action} from continuing, failed server check=${fail}`, async t => {
    const f = await world(t);
    const configFile = path.join(f.config, 'config.json');
    await fs.writeFile(configFile, '{}');
    const binary = await script(path.join(f.root, 'drifting-docker'), `import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(f.receipt)}, JSON.stringify(args) + '\\n');
${await dockerContextInspection(f.config)}
if (args[4] !== 'version') throw Error('Only the original server check may start');
fs.writeFileSync(${JSON.stringify(configFile)}, '{"currentContext":"another"}');
if (${fail}) { console.error('OWNED_ENGINE_UNREACHABLE'); process.exit(1); }
console.log(JSON.stringify('owned-engine'));
`);
    await assert.rejects(run({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image},
        {temporaryRoot:f.root}), {code:'RUNTIME_PREPARATION_ROUTE_CHANGED'});
    const calls = (await fs.readFile(f.receipt, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls.map(args => args[2] === 'context' ? args[3] : args[4]), ['inspect', 'version', 'inspect']);
    assert.ok(!(await fs.readdir(f.root)).some(name => name.startsWith('gitjig-image-')));
});
test('failed, malformed, cancelled and changed-context builds cannot select an image or leak temporary files',async t=>{
    const f=await world(t),input={dockerConfigDirectory:f.config,dockerContext:'owned'};
    const meta=path.join(f.config,'contexts/meta/owned');await fs.mkdir(meta,{recursive:true});await fs.writeFile(path.join(meta,'meta.json'),'original');
    for(const [body,expected] of [
        ["process.exit(2);",/failed/],
        ["fs.writeFileSync(args[args.indexOf('--iidfile')+1],'latest');process.exit(0);",/immutable/],
        [`fs.writeFileSync(${JSON.stringify(path.join(meta,'meta.json'))},'changed');`,/route changed/],
    ]) {
        const binary=await docker(f,body);await assert.rejects(buildImage({...input,dockerBinary:binary}),expected);
        const receipt=JSON.parse(await fs.readFile(f.receipt));await assert.rejects(fs.access(path.dirname(receipt.args.at(-1))));
    }
    const entered=path.join(f.root,'entered'),childPid=path.join(f.root,'child');
    const binary=await script(path.join(f.root,'held'),`import fs from 'node:fs';import {spawn} from 'node:child_process';const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});fs.writeFileSync(${JSON.stringify(childPid)},String(child.pid));fs.writeFileSync(${JSON.stringify(entered)},'yes');setInterval(()=>{},1000);`);
    const abort=new AbortController(),pending=runCommand(binary,[],{signal:abort.signal});
    while(!await fs.access(entered).then(()=>true,()=>false))await new Promise(r=>setTimeout(r,5));
    const observedChild=Number.parseInt(await fs.readFile(childPid,'utf8'),10);
    abort.abort();await assert.rejects(pending,{code:'RUNTIME_PREPARATION_CANCELLED'});
    assert.throws(()=>process.kill(observedChild,0),{code:'ESRCH'});
});

test('preparation separates long builds from metadata and respects a shorter explicit deadline', async t => {
    const f = await world(t), binary = await docker(f);
    const input = {dockerBinary:binary, dockerConfigDirectory:f.config, dockerContext:'owned', image};
    const timer = t.mock.method(globalThis, 'setTimeout');
    await buildImage(input);
    assert.ok(timer.mock.calls.some(call => call.arguments[1] === 3600000));
    timer.mock.restore();
    for (const timeout of [undefined, 7777]) {
        const seen = [];
        await checkRuntime(input, {timeoutMs:timeout, execute:async (file, args, opts) => {
            seen.push([args[2] === 'context' ? 'context' : args[4], opts.timeoutMs]);
            return args[4] === 'image' ? {stdout:JSON.stringify(image)} : runCommand(file, args, opts);
        }});
        for (const action of ['context', 'version', 'image']) assert.ok(seen.some(([name]) => name === action));
        assert.ok(seen.every(([,ms]) => ms === (timeout ?? 120000)), JSON.stringify(seen));
    }
});

test('a native process terminated by a signal is a failure without an owner cancellation',async t=>{
    const f=await world(t);
    const binary=await script(path.join(f.root,'terminated-client'),"process.kill(process.pid,'SIGTERM');");
    const owner=new AbortController();
    await assert.rejects(runCommand(binary,[],{signal:owner.signal}),error=>{
        assert.equal(owner.signal.aborted,false);
        assert.equal(error.code,'RUNTIME_PREPARATION_COMMAND_FAILED');
        assert.match(error.message,/SIGTERM/);
        return true;
    });
});

test('failed exit retains late stderr and takes precedence over a later owner abort',async()=>{
    const code=`
        import assert from 'node:assert/strict';
        import cp from 'node:child_process';
        import {EventEmitter} from 'node:events';
        import {syncBuiltinESMExports} from 'node:module';
        import {PassThrough} from 'node:stream';
        const owner=new AbortController();
        cp.spawn=()=>{
            const child=new EventEmitter();
            child.stdout=new PassThrough();
            child.stderr=new PassThrough();
            child.stderr.once('end',()=>queueMicrotask(()=>child.emit('close',7,null)));
            queueMicrotask(()=>{
                child.emit('exit',7,null);
                owner.abort();
                child.stdout.end();
                child.stderr.end('x'.repeat(1400)+' FINAL_DIAGNOSTIC');
            });
            return child;
        };
        syncBuiltinESMExports();
        const {runCommand}=await import(${JSON.stringify(new URL('../../runtime/setup.mjs',import.meta.url).href)});
        await assert.rejects(runCommand('/usr/bin/false',[],{signal:owner.signal}),error=>{
            assert.equal(error.code,'RUNTIME_PREPARATION_COMMAND_FAILED');
            assert.ok(error.message.startsWith('Preparation command failed (7).'));
            assert.ok(error.message.endsWith(' FINAL_DIAGNOSTIC'));
            assert.ok(error.message.length<1300);
            return true;
        });
    `;
    await promisify(execFile)(process.execPath,['--input-type=module','-e',code],{timeout:5000});
});

test('successful native roots wait for bounded descendant and pipe settlement',async t=>{
    for(const stdio of ['inherit','ignore']) {
        const f=await world(t),pidFile=path.join(f.root,'child-pid');
        const binary=await script(path.join(f.root,'settling'),`import {spawn} from 'node:child_process';import fs from 'node:fs';const child=spawn(process.execPath,['-e','setTimeout(()=>{},300)'],{stdio:${JSON.stringify(stdio)}});fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid));child.unref();process.exit(0);`);
        const result=await runCommand(binary,[],{timeoutMs:6000});
        assert.ok(result.durationMs>=250);
        const pid=Number(await fs.readFile(pidFile,'utf8'));
        assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
    }
});
test('persistent descendants fail after grace and cancellation during grace joins before rejecting',async t=>{
    for(const cancel of [false,true]) {
        const f=await world(t),pidFile=path.join(f.root,'child-pid');
        const binary=await script(path.join(f.root,'lingering'),`import {spawn} from 'node:child_process';import fs from 'node:fs';const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'});fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid));child.unref();process.exit(0);`);
        const abort=new AbortController(),began=performance.now();
        const pending=runCommand(binary,[],{signal:abort.signal,timeoutMs:6000});
        if(cancel) {
            const deadline=Date.now()+2000;
            while(!await fs.access(pidFile).then(()=>true,()=>false)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,5));
            assert.ok(await fs.access(pidFile).then(()=>true,()=>false));
            await new Promise(r=>setTimeout(r,100));abort.abort();
        }
        await assert.rejects(pending,cancel?/cancelled/:/unsettled/);
        if(!cancel)assert.ok(performance.now()-began>=2000);
        const pid=Number(await fs.readFile(pidFile,'utf8'));
        assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
    }
});

test('Colima preparation supports Linux/macOS, installs Buildx, preserves client config and never activates ambient context',async t=>{
    const f=await world(t),prefix=path.join(f.root,'prefix'),owner=path.join(f.root,'owner'),calls=path.join(f.root,'calls');
    await fs.mkdir(path.join(prefix,'bin'),{recursive:true});await fs.mkdir(path.join(prefix,'opt/docker-buildx/bin'),{recursive:true});await fs.mkdir(owner);
    const log=`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({args:process.argv.slice(2),config:process.env.DOCKER_CONFIG})+'\\n');`;
    const colima=await script(path.join(prefix,'bin/colima'),log),client=await script(path.join(prefix,'bin/docker'),log);
    await script(path.join(prefix,'opt/docker-buildx/bin/docker-buildx'),'');
    const brew=await script(path.join(f.root,'brew'),log+`if(process.argv[2]==='--prefix')console.log(${JSON.stringify(prefix)});`);
    const raw='{"currentContext":"keep","auths":{"private":"unchanged"}}';await fs.writeFile(path.join(f.config,'config.json'),raw);
    const input={brewBinary:brew,installPackages:true,profile:'gitjig-test',dockerConfigDirectory:f.config};
    for(const platform of ['linux','darwin']) {
        const result=await prepareColima(input,{platform,ownerHome:owner});assert.equal(result.dockerContext,'colima-gitjig-test');assert.equal(result.dockerBinary,client);
    }
    assert.equal(await fs.readFile(path.join(f.config,'config.json'),'utf8'),raw);
    assert.equal(await fs.realpath(path.join(f.config,'cli-plugins/docker-buildx')),path.join(prefix,'opt/docker-buildx/bin/docker-buildx'));
    const rows=(await fs.readFile(calls,'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(rows.some(r=>JSON.stringify(r.args)===JSON.stringify(['install','colima','docker','docker-buildx'])));
    assert.ok(rows.filter(r=>r.args[0]==='start').every(r=>r.args.includes('--activate=false')&&r.config===f.config));
    await fs.mkdir(path.join(owner,'.colima/gitjig-test'),{recursive:true});
    await assert.rejects(prepareColima({...input,installPackages:false,dockerBinary:client,colimaBinary:colima},{platform:'linux',ownerHome:owner}),/already exists/);
    await fs.writeFile(path.join(owner,'.colima/gitjig-test/colima.yaml'),'runtime: docker\n',{mode:0o600});
    await prepareColima({...input,installPackages:false,reuse:true,dockerBinary:client,colimaBinary:colima},{platform:'linux',ownerHome:owner});
    const last=JSON.parse((await fs.readFile(calls,'utf8')).trim().split('\n').at(-1));assert.ok(!last.args.includes('--runtime'));assert.ok(last.args.includes('--save-config=false'));
    const defaultRoute=await prepareColima({...input,profile:'default',installPackages:false,dockerBinary:client,colimaBinary:colima},{platform:'linux',ownerHome:owner});
    assert.equal(defaultRoute.dockerContext,'colima');
});

test('original runtime form confirms Build, streams it, then requires explicit Save; stale edits refuse late results',async t=>{
    const f=await world(t),binary=await docker(f),c=await openController({installationHome:path.join(f.root,'home')});
    t.after(()=>c.close());const startup=ApplicationStartup.open(c),edit=await startup.prepareRuntimeEdit();let prepared=0;
    const choices=['Edit runtime fields','Prepare an execution image','Build execution image','Review and save runtime','Save and apply runtime'];
    const inputs=[binary,'owned','',f.config];
    const result=await editRuntimeFields({guard(){},notice(){},show:async(_title,_text,primary)=>{await primary?.run();},input:async()=>inputs.shift(),choose:runtimeOptions(async(_title,rows)=>{const next=choices.shift();assert.ok(rows.includes(next),String(next));return next;}),
        runPreparation:async(_title,task)=>{prepared++;return task(new AbortController().signal,()=>{});}},edit);
    assert.equal(result,'completed');assert.equal(prepared,1);assert.equal((await startup.inspect()).saved.runtime.image,image);
    const before=await fs.readFile(path.join(f.root,'home/config/startup.json'));
    const stale=await startup.prepareRuntimeEdit();await fs.appendFile(path.join(f.root,'home/config/startup.json'),'\n');
    await assert.rejects(stale.buildImage({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned'},()=>{},new AbortController().signal,()=>{}),/changed while editing/);
    assert.equal((await fs.readFile(path.join(f.root,'home/config/startup.json'))).toString(),before.toString()+'\n');
});

test('only attempted checks replace the current runtime check result', async t => {
    const f = await world(t), inspection = await dockerContextInspection(f.config);
    const binary = await script(path.join(f.root,'metadata-client'), `const args=process.argv.slice(2);
${inspection}
if(args[4]==='version')console.log(JSON.stringify('owned-engine'));
else if(args[4]==='image'&&args[5]==='inspect')console.log(JSON.stringify(args.at(-1)));
else throw Error('Only metadata check allowed');`);
    const c = await openController({installationHome:path.join(f.root,'home')});
    t.after(()=>c.close());
    const startup = ApplicationStartup.open(c), runtime = {dockerBinary:binary,dockerContext:'owned',dockerConfigDirectory:f.config,image};
    await startup.save({version:1,runtime});
    const captured = await startup.prepareRuntimeEdit();
    const check = 'Check runtime connection and image', confirm = 'Check connection and image';
    const matching = (pattern, next) => (title,rows) => {
        assert.match(title,pattern);
        return next;
    };
    const choices = [
        check,confirm,
        matching(/connection and image found/,check),'Back',
        matching(/connection and image found/,check),confirm,
        matching(/Last check · cancelled/,check),confirm,
        'Back to runtime setup',
        matching(/Last check · failed for this draft/,'Inspect last runtime check'),
        matching(/Last check · failed for this draft/,check),confirm,
        (title,rows) => {
            assert.match(title,/connection and image found/);
            assert.ok(!rows.includes('Inspect last runtime check'));
            return 'Cancel';
        },
    ];
    let checks = 0;
    const shown = [];
    assert.equal(await editRuntimeFields({guard(){},notice(){},input:async()=>assert.fail('Unexpected edits'),
        choose:runtimeOptions(async(title,rows)=>{
            const next = choices.shift(), action = typeof next === 'function' ? next(title,rows) : next;
            assert.ok(rows.includes(action),action);
            return action;
        }),
        show:async(title,text,primary)=>{shown.push({title,text});await primary?.run();},
        runPreparation:async(_title,task)=>{
            checks++;
            if (checks === 2) throw Object.assign(Error('Stopped by owner'),{code:'RUNTIME_PREPARATION_CANCELLED'});
            if (checks === 3) throw Error('\x1b[31mOwned failure\x1b[0m');
            return task(new AbortController().signal,()=>{});
        },
    },captured),'cancelled');
    assert.equal(checks,4);
    assert.equal(choices.length,0);
    const diagnostic = shown.find(item=>item.title==='Inspect last runtime check');
    assert.match(diagnostic.text,/Owned failure/);
    assert.doesNotMatch(diagnostic.text,/\x1b/);
    assert.deepEqual((await startup.inspect()).saved.runtime,runtime);
    await assert.rejects(fs.access(f.receipt),{code:'ENOENT'});
});

test('interactive wizard can cancel or stage a built image without another startup writer',async t=>{
    const f=await world(t),binary=await docker(f);let writes=0;
    assert.equal(await interactiveSetup({ask:async()=> '3',output(){},saveRuntime:async()=>writes++}),undefined);
    const answers=['1',binary,f.config,'owned','NO','maybe','YES'];let explanation='';
    const result=await interactiveSetup({ask:async(question,defaultValue)=>{
        if(question.startsWith('Build')){
            assert.equal(defaultValue,'n');
            assert.ok(explanation.includes(`Context: "owned"\nConfiguration directory: ${JSON.stringify(f.config)}\nExecutable: ${JSON.stringify(binary)}`));
        }
        return answers.shift();
    },output(text){explanation+=text;},stageOnly:true,saveRuntime:async()=>writes++});
    assert.equal(result.image,image);assert.equal(writes,0);assert.match(explanation,/Please answer yes or no/);
});

test('captured path guards refuse project aliases, application state and Colima/plugin aliases before native launch or protected writes',async t=>{
    const f=await world(t),project=path.join(f.root,'project'),owner=path.join(f.root,'owner');await fs.mkdir(project);await fs.mkdir(owner);
    const c=await openController({installationHome:path.join(f.root,'home')});t.after(()=>c.close());
    await c.registerProject({id:'project',sourceRoot:project});
    const edit=await ApplicationStartup.open(c).prepareRuntimeEdit(),options={checkPath:edit.checkPath,guard:edit.assertCurrent};
    const binary=await docker(f);await fs.mkdir(path.join(project,'config'));await fs.symlink(path.join(project,'config'),path.join(f.root,'config-alias'));
    await assert.rejects(buildImage({dockerBinary:binary,dockerConfigDirectory:path.join(f.root,'config-alias'),dockerContext:'owned'},options),/project|overlap|disjoint/);
    await assert.rejects(fs.access(f.receipt));
    const projectBinary=await script(path.join(project,'client'),"throw Error('must not execute');");
    await assert.rejects(buildImage({dockerBinary:projectBinary,dockerConfigDirectory:f.config,dockerContext:'owned'},options),/project|overlap|disjoint/);
    const answers=['1',binary,path.join(f.root,'config-alias','new-config'),'owned','y'];
    await assert.rejects(interactiveSetup({ask:async()=>answers.shift(),output(){},stageOnly:true,...options}),/project|overlap|disjoint/);
    await assert.rejects(fs.access(path.join(project,'config/new-config')));
    const colimaInput={dockerBinary:binary,colimaBinary:binary,dockerConfigDirectory:f.config};
    await fs.symlink(project,path.join(owner,'.colima'));
    await assert.rejects(prepareColima(colimaInput,{...options,ownerHome:owner}),/project|overlap|disjoint/);
    await fs.unlink(path.join(owner,'.colima'));await fs.mkdir(path.join(owner,'.colima'));await fs.symlink(project,path.join(owner,'.colima/_lima'));
    await assert.rejects(prepareColima(colimaInput,{...options,ownerHome:owner}),/project|overlap|disjoint/);
    await fs.unlink(path.join(owner,'.colima/_lima'));await fs.symlink(project,path.join(owner,'.colima/gitjig'));
    await assert.rejects(prepareColima({...colimaInput,reuse:true},{...options,ownerHome:owner}),/project|overlap|disjoint/);
    await fs.unlink(path.join(owner,'.colima/gitjig'));
    const prefix=path.join(f.root,'prefix');await fs.mkdir(path.join(prefix,'opt/docker-buildx/bin'),{recursive:true});
    await fs.symlink(projectBinary,path.join(prefix,'opt/docker-buildx/bin/docker-buildx'));
    const brew=await script(path.join(f.root,'brew-client'),`if(process.argv[2]==='--prefix')console.log(${JSON.stringify(prefix)});`);
    await assert.rejects(prepareColima({...colimaInput,installPackages:true,brewBinary:brew},{...options,ownerHome:owner}),/project|overlap|disjoint/);
    await assert.rejects(fs.access(path.join(f.config,'cli-plugins/docker-buildx')));await assert.rejects(fs.access(f.receipt));
    const stateAlias=path.join(f.root,'state-alias');await fs.symlink(path.join(f.root,'home/state'),stateAlias);
    const stateAnswers=['1',binary,path.join(stateAlias,'new-config'),'owned','y'];
    await assert.rejects(interactiveSetup({ask:async()=>stateAnswers.shift(),output(){},stageOnly:true,...options}),/state|overlap|disjoint/);
    await assert.rejects(fs.access(path.join(f.root,'home/state/new-config')));
});

test('source drift during prospective path validation refuses configuration creation and startup close joins a held build',async t=>{
    const f=await world(t),c=await openController({installationHome:path.join(f.root,'home')});
    await fs.mkdir(path.join(f.root,'home/config'),{recursive:true,mode:0o700});
    t.after(()=>c.close());const startup=ApplicationStartup.open(c),edit=await startup.prepareRuntimeEdit(),binary=await docker(f),newConfig=path.join(f.root,'new-config');
    const answers=['1',binary,newConfig,'owned','y'];
    await assert.rejects(interactiveSetup({ask:async()=>answers.shift(),output(){},stageOnly:true,guard:edit.assertCurrent,
        checkPath(file){edit.checkPath(file);if(file===newConfig)writeFileSync(path.join(f.root,'home/config/startup.json'),'{"version":1}',{mode:0o600});}}),/changed while editing/);
    await assert.rejects(fs.access(newConfig));
    const fresh=await startup.prepareRuntimeEdit(),entered=path.join(f.root,'held');
    const held=await script(path.join(f.root,'held-build'),`import fs from 'node:fs';const args=process.argv.slice(2);${await dockerContextInspection(f.config)}fs.writeFileSync(${JSON.stringify(entered)},String(process.pid));setInterval(()=>{},1000);`);
    const pending=fresh.buildImage({dockerBinary:held,dockerConfigDirectory:f.config,dockerContext:'owned'},()=>{},new AbortController().signal,()=>{});
    const settled=pending.then(()=>assert.fail('Closed setup selected an image'),error=>error);
    const deadline=Date.now()+2000;while(!await fs.access(entered).then(()=>true,()=>false)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,5));
    assert.ok(await fs.access(entered).then(()=>true,()=>false));const pid=Number(await fs.readFile(entered,'utf8'));
    await startup.close();assert.match(String(await settled),/cancelled/);assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
    assert.deepEqual((await fs.readdir(path.join(f.root,'home/config'))).filter(p=>p==='startup.json'),['startup.json']);
    assert.equal(await fs.readFile(path.join(f.root,'home/config/startup.json'),'utf8'),'{"version":1}');
});

test('native preparation progress bounds untrusted output, shows elapsed time and signals cancellation once before disposal',t=>{
    let now=1000,redraws=0,cancelled=0;
    t.mock.method(performance,'now',()=>now);t.mock.timers.enable({apis:['setInterval']});
    createNativeEditorFactory();
    const progress=new PreparationProgress('Build',()=>cancelled++,()=>redraws++);
    try {
        progress.append('\x1b[2Junsafe\n'+('long output '.repeat(5000)));
        now+=2000;t.mock.timers.tick(1000);
        const frame=progress.render(60).map(stripTerminalSequences).join('\n');
        assert.match(frame,/Running.*2s/);assert.ok(frame.length<20000);assert.doesNotMatch(frame,/\x1b/);
        progress.handleInput('\x1b');
        assert.equal(cancelled,1);progress.requestCancel();assert.equal(cancelled,1);
        assert.match(progress.render(60).map(stripTerminalSequences).join('\n'),/Cancelling/);
    } finally {progress.dispose();}
    const stopped=redraws;t.mock.timers.tick(2000);assert.equal(redraws,stopped);
});

test('preparation output discloses only actual sanitized prefix loss in both interface languages',()=>{
    createNativeEditorFactory();
    for(const locale of ['en','ko']) {
        const notice=locale==='ko'?'이전 출력 생략 · 최신 출력 표시 중':'Earlier output omitted · showing latest output';
        const progress=new PreparationProgress('Build',()=>{},()=>{},undefined,locale);
        const frame=()=>progress.render(80).map(stripTerminalSequences).join('\n');
        try {
            progress.append('x'.repeat(8192));progress.append('x'.repeat(8192));
            assert.ok(!frame().includes(notice),'Exact retained limit is not shortened');
            progress.append('\x1b[2J');assert.ok(!frame().includes(notice),'Removed terminal controls do not discard visible output');
            progress.append('\nLATEST_OUTPUT');assert.ok(frame().includes(notice));
            progress.append('\nNEXT_OUTPUT');progress.requestCancel();
            assert.ok(frame().includes(notice),'Omission remains visible through output and cancellation');
            assert.ok(frame().length<17000);
        }finally {progress.dispose();}
    }
});

test('original prepared runtime metadata check uses its exact route/image without allocating or saving',async t=>{
    const f=await world(t),binary=await script(path.join(f.root,'metadata-client'),`import fs from 'node:fs';const args=process.argv.slice(2);${await dockerContextInspection(f.config)}fs.appendFileSync(${JSON.stringify(f.receipt)},JSON.stringify(args)+'\\n');if(args[4]==='version')console.log(JSON.stringify('owned-engine'));else if(args[4]==='image'&&args[5]==='inspect')console.log(JSON.stringify(args.at(-1)));else throw Error('Only metadata check allowed');`);
    const c=await openController({installationHome:path.join(f.root,'home')});t.after(()=>c.close());const startup=ApplicationStartup.open(c),edit=await startup.prepareRuntimeEdit();let output='';
    const checked=await edit.checkRuntime({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image},()=>{},new AbortController().signal,text=>output+=text);
    assert.equal(checked.image,image);assert.match(output,/isolation, shared paths and project tools are not verified/);assert.equal((await startup.inspect()).saved,null);
    const calls=(await fs.readFile(f.receipt,'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls,[['--config',f.config,'--context','owned','version','--format','{{json .Server.Version}}'],['--config',f.config,'--context','owned','image','inspect','--format','{{json .Id}}',image]]);
    for(const table of ['works','runs','conversation_inputs'])assert.equal(c.store.one('SELECT COUNT(*) AS n FROM '+table).n,0);
    await assert.rejects(edit.checkRuntime({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image:'latest'},()=>{},new AbortController().signal,()=>{}),/immutable/);
    assert.equal((await fs.readFile(f.receipt,'utf8')).trim().split('\n').length,2);
});

test('a completed runtime check can recheck only its selected local metadata without a Docker command',async t=>{
    const f=await world(t);
    const tls=path.join(f.config,'contexts/tls/owned'), metadata=path.join(f.config,'contexts/meta/owned/meta.json');
    await fs.mkdir(tls,{recursive:true,mode:0o700});
    const certificate=path.join(tls,'ca.pem');
    await fs.writeFile(certificate,'fixture-CA',{mode:0o600});
    const inspection=await dockerContextInspection(f.config);
    const binary=await script(path.join(f.root,'metadata-client'),`import fs from 'node:fs';const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(f.receipt)},JSON.stringify(args)+'\\n');
${inspection}
if(args[4]==='version')console.log(JSON.stringify('owned-engine'));else if(args[4]==='image'&&args[5]==='inspect')console.log(JSON.stringify(args.at(-1)));else throw Error('Only the original metadata check may execute');`);
    const c=await openController({installationHome:path.join(f.root,'home')});t.after(()=>c.close());
    const edit=await ApplicationStartup.open(c).prepareRuntimeEdit();
    let verify;
    const originalSignal=new AbortController();
    await edit.checkRuntime({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image},
        ()=>{},originalSignal.signal,()=>{},check=>{verify=check;});
    let calls=await fs.readFile(f.receipt,'utf8');
    originalSignal.abort();
    await dockerContextInspection(f.config,'another-context');
    await verify();
    assert.equal(await fs.readFile(f.receipt,'utf8'),calls);
    for(const file of [certificate,metadata,binary]){
        await fs.appendFile(file,' ');
        await assert.rejects(verify,/route changed/);
        assert.equal(await fs.readFile(f.receipt,'utf8'),calls);
        await edit.checkRuntime({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image},
            ()=>{},new AbortController().signal,()=>{},check=>{verify=check;});
        calls=await fs.readFile(f.receipt,'utf8');
        await verify();
        assert.equal(await fs.readFile(f.receipt,'utf8'),calls);
    }
});

test('default runtime preparation refuses ambient endpoint drift before review, handoff and success', async t=>{
    const keys = ['DOCKER_HOST','DOCKER_CERT_PATH','DOCKER_TLS','DOCKER_TLS_VERIFY'];
    const savedEnvironment = keys.map(key=>[key,process.env[key]]);
    for (const key of keys) delete process.env[key];
    t.after(()=>{
        for (const [key,value] of savedEnvironment) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    const f = await world(t);
    const observation = {Name:'default',Docker:{Host:'unix:///owned-fixture.sock'},Storage:{MetadataPath:'<IN MEMORY>',TLSPath:'<IN MEMORY>'}};
    const binary = await script(path.join(f.root,'metadata-client'),`
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(f.receipt)}, JSON.stringify(args)+'\\n');
if (args[2]==='context' && args[3]==='inspect') console.log(${JSON.stringify(JSON.stringify(observation))});
else if (args[4]==='version') console.log(JSON.stringify('owned-engine'));
else if (args[4]==='image') console.log(JSON.stringify(args.at(-1)));
else throw Error('Only metadata check allowed');
`);
    const c = await openController({installationHome:path.join(f.root,'home')});
    t.after(()=>c.close());
    const edit = await ApplicationStartup.open(c).prepareRuntimeEdit();
    const input = {dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'default',image};
    const guard = ()=>{}, signal = new AbortController().signal;
    const reviewed = await edit.checkRuntimeInputs(input,guard);
    const refused = /The default Docker context inherits endpoint or TLS settings/;
    assert.deepEqual(reviewed,input);

    process.env.DOCKER_HOST = 'unix:///unselected-fixture.sock';
    await assert.rejects(edit.checkRuntimeInputs(input,guard),refused);
    await assert.rejects(edit.checkRuntime(reviewed,guard,signal,()=>{}),refused);
    await assert.rejects(edit.runtimeRouteInputs(input,guard),refused);
    await assert.rejects(edit.buildImage(reviewed,guard,signal,()=>{}),refused);
    await assert.rejects(edit.discoveryRouteInputs('images',input,guard),refused);
    await assert.rejects(edit.discover('images',reviewed,guard,{reviewed:true}),refused);
    await assert.rejects(buildImage(input),refused);
    await edit.discoveryRouteInputs('contexts',input,guard);
    await assert.rejects(fs.access(f.receipt));
    delete process.env.DOCKER_HOST;

    const clean = await edit.checkRuntime(reviewed,guard,signal,()=>{});
    assert.equal(clean.image,image);
    await fs.unlink(f.receipt);
    let output = '';
    await assert.rejects(edit.checkRuntime(reviewed,guard,signal,text=>{
        output += text;
        if (text.includes('Finished')) process.env.DOCKER_TLS = '1';
    }),refused);
    assert.doesNotMatch(output,/image .* found/);
    const calls = (await fs.readFile(f.receipt,'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls.map(args=>args[2]==='context'?args[3]:args[4]),['inspect','version']);

    delete process.env.DOCKER_TLS;
    await fs.unlink(f.receipt);
    await assert.rejects(buildImage(input,{onOutput:text=>{
        if (text.startsWith('\n> ') && text.includes(' build ')) process.env.DOCKER_TLS_VERIFY = '1';
    }}),refused);
    const beforeBuild = (await fs.readFile(f.receipt,'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(beforeBuild.map(args=>args[2]==='context'?args[3]:args[4]),['inspect','version','inspect']);
});

for (const field of ['dockerBinary','dockerConfigDirectory']) test('runtime check refuses '+field+' redirected at native handoff', async t=>{
    const f = await world(t);
    const binary = await script(path.join(f.root,'metadata-client'),`
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(f.receipt)}, JSON.stringify(args)+'\\n');
${await dockerContextInspection(f.config)}
throw Error('Engine commands must not start after the route changes');
`);
    const c = await openController({installationHome:path.join(f.root,'home')});
    t.after(()=>c.close());
    const edit = await ApplicationStartup.open(c).prepareRuntimeEdit();
    const reviewed = await edit.checkRuntimeInputs({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image},()=>{});
    const replacement = path.join(f.root,'replacement'), link = path.join(f.root,'new-path');
    if (field === 'dockerBinary') await fs.copyFile(binary,replacement);
    else await fs.mkdir(replacement,{mode:0o700});
    await fs.symlink(replacement,link);
    await assert.rejects(edit.checkRuntime(reviewed,()=>{},new AbortController().signal,text=>{
        if (!text.includes('version --format')) return;
        renameSync(reviewed[field],reviewed[field]+'.previous');
        renameSync(link,reviewed[field]);
    }),{code:'RUNTIME_PREPARATION_ROUTE_CHANGED'});
    const calls = (await fs.readFile(f.receipt,'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls.map(args=>args.slice(2,4)),[['context','inspect']]);
});

test('runtime metadata check refuses wrong image identity and route drift',async t=>{
    const {checkRuntime}=await import('../../runtime/setup.mjs');const f=await world(t);let calls=0;
    const binary=await docker(f);const input={dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image};
    await assert.rejects(checkRuntime(input,{execute:async(file,args,options)=>args[2]==='context'?runCommand(file,args,options):({stdout:JSON.stringify(++calls===1?'engine':'sha256:'+'b'.repeat(64))})}),{code:'RUNTIME_DOCKER_IMAGE_UNAVAILABLE',message:/immutable identity/});
    calls=0;await assert.rejects(checkRuntime(input,{execute:async(file,args,options)=>{if(args[2]==='context')return runCommand(file,args,options);calls++;if(calls===2)await fs.writeFile(path.join(f.config,'config.json'),'{}');return {stdout:JSON.stringify(calls===1?'engine':image)};}}),/route changed/);
});

for (const scenario of ['failed', 'timeout', 'malformed', 'route drift', 'cancelled', 'cleanup unknown']) test('runtime image observation preserves attribution · '+scenario,async t=>{
    const {checkRuntime}=await import('../../runtime/setup.mjs'), f=await world(t), binary=await docker(f), entered=[];
    const input={dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned',image};
    const code=scenario==='cancelled'?'RUNTIME_PREPARATION_CANCELLED':scenario==='cleanup unknown'?'RUNTIME_PREPARATION_CLEANUP_UNKNOWN':
        scenario==='timeout'?'RUNTIME_PREPARATION_TIMEOUT':'RUNTIME_PREPARATION_COMMAND_FAILED';
    const failure=Object.assign(Error('OWNED_IMAGE_OBSERVATION'),{code});
    const task=checkRuntime(input,{execute:async(file,args,options)=>{
        if(args[2]==='context') return runCommand(file,args,options);
        entered.push(args[4]);
        if(args[4]==='version') return {stdout:JSON.stringify('engine')};
        if(scenario==='malformed') return {stdout:'{'};
        if(scenario==='route drift') await fs.writeFile(path.join(f.config,'config.json'),'{}');
        throw failure;
    }});
    await assert.rejects(task,error=>{
        if(scenario==='cancelled'||scenario==='cleanup unknown') return error===failure;
        if(scenario==='route drift') return error.code==='RUNTIME_PREPARATION_ROUTE_CHANGED';
        return error.code==='RUNTIME_DOCKER_IMAGE_UNAVAILABLE' && (scenario==='malformed'||error.cause===failure);
    });
    assert.deepEqual(entered,['version','image']);
});

test('runtime preparation recommends the staged trusted Docker executable outside PATH',async t=>{
 const f=await world(t),binary=await script(path.join(f.root,'trusted-docker'),'');let prompts=0;
 assert.equal(await interactiveSetup({initialRuntime:{dockerBinary:binary},ownerHome:f.root,env:{PATH:''},stageOnly:true,
  ask:async(_question,value)=>{prompts++;assert.equal(value,'1');return '3';},output(){},
  execute:()=>assert.fail('Inspecting the recommendation ran a command')}),undefined);
 assert.equal(prompts,1);
});

for(const locale of ['en','ko']) test('missing Homebrew names recovery without offering the same unavailable Colima route · '+locale,async t=>{
 const f=await world(t);let output='',menus=0;
 assert.equal(await interactiveSetup({locale,ownerHome:f.root,env:{PATH:''},stageOnly:true,
  ask:async(_question,value)=>{assert.equal(value,'2');return '2';},
  choose:async(_title,rows)=>{menus++;assert.equal(rows.length,2);return undefined;},output:text=>{output+=text;},
  execute:()=>assert.fail('Missing prerequisites started native preparation')}),undefined);
 assert.equal(menus,1);assert.match(output,/Homebrew/);assert.match(output,/--setup-runtime/);
});

test('interactive image retry retains prepared route and retries only the failed build',async t=>{
    const f=await world(t),attempts=path.join(f.root,'attempts');const binary=await script(path.join(f.root,'retry-client'),`import fs from 'node:fs';const args=process.argv.slice(2);${await dockerContextInspection(f.config)}
if(args[4]==='version'){console.log(JSON.stringify('owned-engine'));process.exit(0);}
if(args[4]!=='build')throw Error('Only version and build allowed');const count=fs.existsSync(${JSON.stringify(attempts)})?2:1;fs.writeFileSync(${JSON.stringify(attempts)},String(count));if(count===1){console.error('OWNED_TRANSIENT_FAILURE');process.exit(1);}fs.writeFileSync(args[args.indexOf('--iidfile')+1],${JSON.stringify(image)});`);
    const answers=['1',binary,f.config,'owned','y','y','3'];let output='';
    const result=await interactiveSetup({stageOnly:true,ask:async()=>answers.shift(),output:s=>output+=s});
    assert.equal(result.image,image);assert.equal(await fs.readFile(attempts,'utf8'),'2');assert.equal(answers.length,0);assert.match(output,/package\/VM steps will not repeat/);
});

test('runtime preparation can verify the exact existing image without another build or settings write', async t => {
    const f = await world(t);
    const binary = await script(path.join(f.root, 'metadata-client'), `import fs from 'node:fs'; const args = process.argv.slice(2);
${await dockerContextInspection(f.config)}
fs.appendFileSync(${JSON.stringify(f.receipt)},JSON.stringify(args.slice(4))+'\\n');
if (args[4] === 'version') console.log(JSON.stringify('owned-engine'));
else if (args[4] === 'image' && args[5] === 'inspect') console.log(JSON.stringify(args.at(-1)));
else throw Error('Only the original metadata check may run');`);
    const initialRuntime = { dockerBinary: binary, dockerConfigDirectory: f.config, dockerContext: 'owned', image };
    const answers = ['4', 'y'];
    let output = '';
    const result = await interactiveSetup({
        initialRuntime, ownerHome: f.root,
        ask: async () => { assert.ok(answers.length, 'Unexpected prompt'); return answers.shift(); },
        output: value => { output += value; },
        saveRuntime: () => assert.fail('Existing settings need no write'),
    });
    assert.deepEqual(result, initialRuntime);
    assert.match(output, /Keeping.*execution image/);
    assert.equal(answers.length, 0);
    const calls = (await fs.readFile(f.receipt, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(calls.map(args => args[0]), ['version', 'image']);
    assert.equal(calls[1].at(-1), image);
});

test('runtime preparation accepts only the actions shown on each saved-image menu', async t => {
    const f = await world(t);
    const answers = ['2', '1', '4', '3', '3'];
    const prompts = [];
    let output = '';
    const result = await interactiveSetup({
        initialRuntime: {image}, ownerHome: f.root,
        ask: async question => { prompts.push(question); return answers.shift(); },
        output: text => { output += text; },
        execute: () => assert.fail('No native command is authorized'),
        saveRuntime: () => assert.fail('No settings write is authorized'),
    });
    assert.equal(result, undefined);
    assert.equal(answers.length, 0);
    assert.deepEqual(prompts.map(prompt => prompt.includes('Review and check the selected image')), [true, true, false, false, true]);
    assert.match(output, /Choose 4, 1 or 3/);
    assert.match(output, /Choose 1, 2 or 3/);
});

test('declining a same-name Colima profile keeps it intact and permits another route', async t => {
    const f = await world(t);
    const profile = path.join(f.root, '.colima/gitjig');
    await fs.mkdir(profile, { recursive: true });
    const saved = path.join(profile, 'colima.yaml');
    await fs.writeFile(saved, 'runtime: docker\n', { mode: 0o600 });
    const bin = path.join(f.root, 'bin');
    await fs.mkdir(bin);
    await script(path.join(bin, 'docker'), '');
    await script(path.join(bin, 'colima'), '');
    const answers = ['2', 'n', 'gitjig', 'n', '3'];
    let output = '';
    assert.equal(await interactiveSetup({
        ownerHome: f.root, env: { PATH: bin },
        ask: async () => { assert.ok(answers.length, 'Unexpected prompt'); return answers.shift(); },
        output: value => { output += value; },
        execute: () => assert.fail('Declining reuse must not start Docker or Colima'),
    }), undefined);
    assert.equal(answers.length, 0);
    assert.match(output, /gitjig.*left intact/);
    assert.equal(await fs.readFile(saved, 'utf8'), 'runtime: docker\n');
});

test('interactive context suggestions belong to the selected trusted configuration directory',async t=>{
    const f=await world(t),selected=path.join(f.root,'selected'),alias=path.join(f.root,'alias');
    await fs.mkdir(selected,{mode:0o700});
    await fs.symlink(selected,alias);
    const file=path.join(selected,'config.json'), original=path.join(f.config,'config.json');
    await fs.writeFile(original,'{"currentContext":"wrong-directory"}',{mode:0o600});
    const hint=async draft=>{
        let shown;
        const result=await interactiveSetup({initialRuntime:draft,ownerHome:f.root,stageOnly:true,
            env:{PATH:'/usr/bin',DOCKER_CONTEXT:'ambient-context',DOCKER_HOST:'ambient-host'},
            ask:async(question,value)=>{
                if(question.includes('Choose'))return '1';
                if(question==='Docker configuration directory')return selected;
                if(question==='Docker context'){shown=value;return 'explicit-context';}
                if(question.startsWith('Create')||question.startsWith('Build'))return 'n';
                return value;
            }, output(){},execute:()=>assert.fail('A declined build and a suggestion must not execute a command')});
        assert.equal(result,undefined);
        return shown;
    };
    await fs.writeFile(file,'{"currentContext":"selected-context","auths":{"private":"UNRELATED"}}',{mode:0o600});
    assert.equal(await hint({dockerConfigDirectory:f.config,dockerContext:'old-context'}),'selected-context');
    assert.equal(await hint({dockerConfigDirectory:alias,dockerContext:'saved-context'}),'saved-context');
    for(const content of ['', '{"currentContext":"bad name"}', '{"currentContext":["not-a-string"]}', '{"currentContext":"too-large","padding":"'+' '.repeat(1024*1024)+'"}']){
        await fs.writeFile(file,content);
        assert.equal(await hint({}),'default');
    }
    await fs.writeFile(file,'{"currentContext":"unsafe-mode"}');
    await fs.chmod(file,0o666);
    assert.equal(await hint({}),'default');
    await fs.unlink(file);
    assert.equal(await hint({}),'default');
    await fs.symlink(original,file);
    assert.equal(await hint({}),'default');
});

for(const finish of [false,true])test('interactive invalid build route offers correction before consent; cancel='+finish,async t=>{
    const f=await world(t),binary=await docker(f,'','corrected'),invalid=path.join(f.root,'mistyped-docker');let saves=0;
    const answers=['1',invalid,f.config,'owned','n',binary,f.config,'corrected','n',finish?'n':'y'];let correcting=false,visible='';
    const review=(executable,context)=>`Context: "${context}"\nConfiguration directory: ${JSON.stringify(f.config)}\nExecutable: ${JSON.stringify(executable)}`;
    const result=await interactiveSetup({stageOnly:true,ask:async(question,value)=>{
        if(correcting&&question==='Docker executable')assert.equal(value,invalid);
        if(correcting&&question==='Docker configuration directory')assert.equal(value,f.config);
        if(correcting&&question==='Docker context')assert.equal(value,'owned');
        if(question.startsWith('Build')){
            assert.equal(value,'n');
            assert.equal(correcting,true,'An invalid route must not reach Build approval');
            assert.ok(visible.includes(review(binary,'corrected')));
        }
        assert.ok(answers.length,'Unexpected prompt '+question);return answers.shift();
    },choose:async(title,rows)=>{assert.equal(title,'Choose image build recovery');assert.deepEqual(rows[0],{value:'finish',label:'Finish without saving'});assert.ok(!rows.some(item=>item.value==='retryBuild'));assert.ok(visible.slice(visible.lastIndexOf('Requested Docker route')).includes(review(invalid,'owned')));assert.match(visible,/Image build did not start/);correcting=true;return 'correctRoute';},output(text){visible+=text;},saveRuntime:async()=>saves++});
    assert.equal(answers.length,0);assert.equal(saves,0);
    if(finish){assert.equal(result,undefined);await assert.rejects(fs.access(f.receipt));}
    else{assert.equal(result.image,image);assert.equal(result.dockerContext,'corrected');const receipt=JSON.parse(await fs.readFile(f.receipt));assert.deepEqual(receipt.args.slice(0,5),['--config',f.config,'--context','corrected','build']);}
});

test('optional literal image packages reach the actual build and recipe shell without additional context files',async t=>{
    const f=await world(t),binary=await docker(f);await buildImage({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned'},{extraPackages:'python3 build-essential python3',temporaryRoot:f.root});
    const call=JSON.parse(await fs.readFile(f.receipt));assert.equal(call.args[call.args.indexOf('--build-arg')+1],'GITJIG_EXTRA_PACKAGES=python3 build-essential');assert.deepEqual(call.files.sort(),['Dockerfile','Dockerfile.dockerignore','io-helper.mjs']);
    await fs.rm(f.receipt);
    for(const extraPackages of ['-y','python3;echo','$(echo bad)','python3\n--allow-unauthenticated'])await assert.rejects(buildImage({dockerBinary:binary,dockerConfigDirectory:f.config,dockerContext:'owned'},{extraPackages,temporaryRoot:f.root}),/literal Debian/);
    await assert.rejects(fs.access(f.receipt));assert.equal((await fs.readdir(f.root)).some(n=>n.startsWith('gitjig-image-')),false);
    const tools=path.join(f.root,'tools'),receipt=path.join(f.root,'recipe-calls');await fs.mkdir(tools);
    for(const name of ['apt-get','rm'])await script(path.join(tools,name),`import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(receipt)},JSON.stringify({name:${JSON.stringify(name)},args:process.argv.slice(2)})+'\\n');`);
    const recipe=await fs.readFile('runtime/Dockerfile','utf8'),run=recipe.split('\n').find(line=>line.startsWith('RUN ')).slice(4);
    const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');
    await promisify(execFile)('/bin/sh',['-c',run],{env:{PATH:tools,GITJIG_EXTRA_PACKAGES:'python3 build-essential'},timeout:5000});
    const invoked=(await fs.readFile(receipt,'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(invoked.map(c=>c.name),['apt-get','apt-get','rm']);assert.deepEqual(invoked[1].args,['install','-y','--no-install-recommends','git','curl','util-linux','ca-certificates','python3','build-essential']);
});
