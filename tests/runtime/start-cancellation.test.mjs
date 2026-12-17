import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createScope} from '../../dist/execution/container-scope.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const gone=pid=>{try{process.kill(pid,0);return false;}catch(e){if(e.code==='ESRCH')return true;throw e;}};
async function until(predicate,ms=5000){const end=performance.now()+ms;while(!await predicate()){if(performance.now()>=end)throw Error('Original observation deadline');await wait(10);}}
async function fixture(t,mode){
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

test('settled output overflow preserves its termination when a process-group signal is refused', async t => {
    const f = await fixture(t, 'shell');
    const scope = await createScope({...f.options, maxOutputBytes: 4096});
    const originalKill = process.kill;
    const signal = t.mock.method(process, 'kill', (pid, name) => {
        if (pid < 0 && name === 'SIGKILL')
            throw Object.assign(Error('kill EPERM'), {code: 'EPERM'});
        return originalKill(pid, name);
    });
    try {
        const result = await scope.execute('flood output');
        assert.equal(result.termination, 'output-limit');
        assert.notEqual(result.exitCode, 0);
        assert.equal(Buffer.byteLength(result.stdout), 4096);
        const [producer] = (await f.log()).filter(row => row.command === 'exec' && row.args.at(-1) === 'flood output');
        assert.ok(signal.mock.calls.some(call => call.arguments[0] === -producer.pid && call.arguments[1] === 'SIGKILL'));
        assert.equal(gone(-producer.pid), true);
    } finally {
        signal.mock.restore();
        await scope.close();
    }
    f.pass();
});

test('Bash and direct execution accept the same timer range before dispatch', async t => {
    const f = await fixture(t, 'shell');
    const scope = await createScope(f.options);
    try {
        const bash = timeout => scope.exec('bash', scope.workspaceRoot, { timeout, onData() {} });
        const direct = timeoutMs => scope.execute('direct', { timeoutMs });
        const timer = t.mock.method(globalThis, 'setTimeout');
        assert.equal((await direct()).exitCode, 0);
        assert.equal((await bash()).exitCode, 0);
        assert.equal(timer.mock.calls.filter(call => call.arguments[1] === 2_147_483_647).length, 2);
        for (const duration of [3_600_001, 2_147_483_647]) {
            assert.equal((await direct(duration)).exitCode, 0);
            assert.equal((await bash(duration / 1000)).exitCode, 0);
        }
        const calls = await f.log();
        await assert.rejects(direct(2_147_483_648), /timeout/);
        await assert.rejects(bash(2_147_483.648), /timeout/);
        assert.deepEqual(await f.log(), calls);
        assert.equal((await direct(1000)).stdout.trim(), 'direct');
    } finally {
        await scope.close();
    }
    f.pass();
});

test('investigation Bash inherits the saved command deadline and can override it in seconds', async t => {
    const {openController} = await import('../../dist/controller/index.js');
    const {scripted} = await import('../controller/effect-fixture.mjs');
    const {getCurrentTools} = await import('@earendil-works/pi-ai/compat');
    const f = await fixture(t, 'shell');
    const {dockerBinary, dockerContext, image, workRoot} = f.options;
    const home = path.join(f.root, 'home');
    const controller = await openController({installationHome: home, runtimeProfile: {
        dockerBinary, dockerContext, image, defaultTimeoutMs: 123_456,
    }});
    const previousTemp = process.env.TMPDIR;
    try {
        await controller.registerProject({id: 'project', sourceRoot: workRoot});
        process.env.TMPDIR = path.join(home, 'artifacts');
        const model = scripted((context, turn) => {
            if (turn === 0) {
                const bash = getCurrentTools(context.messages).find(tool => tool.name === 'bash');
                assert.match(bash.parameters.properties.timeout.description, /project runtime's default/);
                return {tool: {name: 'bash', arguments: {command: 'implicit'}}};
            }
            if (turn === 1) return {tool: {name: 'bash', arguments: {command: 'explicit', timeout: 2.75}}};
            return {text: 'Finished both commands.'};
        });
        const timer = t.mock.method(globalThis, 'setTimeout');
        const result = await controller.startConversation({projectId: 'project', message: 'Check both timeouts.', model});
        assert.equal(result.status, 'delivered', result.stderr);
        const durations = timer.mock.calls.map(call => call.arguments[1]);
        assert.ok(durations.includes(123_456), 'omitting timeout uses the saved runtime profile');
        assert.ok(durations.includes(2_750), 'an explicit Bash timeout takes precedence');
    } finally {
        if (previousTemp === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previousTemp;
        await controller.close();
    }
    f.pass();
});

test('writable scope stops on its captured byte budget and retains the reason after removal', async t => {
 const f=await fixture(t,'shell');
 await fs.writeFile(path.join(f.options.workRoot,'bytes'),'1234567');
 const storageLimits={maxBytes:8,maxEntries:20};
 const pending=createScope({...f.options,storageLimits});
 storageLimits.maxBytes=1000;
 const scope=await pending;
 try {
  await fs.appendFile(path.join(f.options.workRoot,'bytes'),'89');
  await until(()=>scope.storageSignal?.aborted,5500);
  assert.match(scope.storageSignal.reason.message,/SCOPE_DISK_LIMIT/);
  assert.equal((await scope.close()).state,'removed');
  const receipt=await f.journal();
  assert.match(receipt.reason,/SCOPE_DISK_LIMIT/);
  assert.equal(receipt.storageFailure,receipt.reason);
 } finally {await scope.close();}
 f.pass();
});

test('canceled held create keeps its original full-ID outcome then cleans without starting',async t=>{
 const f=await fixture(t,'create'),abort=new AbortController();let settled=false;
 const pending=createScope({...f.options,signal:abort.signal}).then(value=>({value}),error=>({error})).finally(()=>{settled=true;});
 await until(async()=> (await f.log()).some(row=>row.command==='create'));
 abort.abort();await wait(100);assert.equal(settled,false,'Do not discard an in-flight create identity');
 await fs.writeFile(path.join(f.root,'release-create'),'release');const result=await pending;
 assert.match(result.error?.message??'',/aborted before start/);assert.equal(result.value,undefined);
 const log=await f.log(),journal=await f.journal();assert.ok(!log.some(row=>row.command==='start'));assert.equal(journal.id,'a'.repeat(64));assert.equal(journal.state,'removed');f.pass();
});

test('only a dispatched shell cancellation closes the owned scope', async t => {
    const f = await fixture(t, 'shell'), scope = await createScope(f.options);
    t.after(() => scope.close());
    const commands = async () => (await f.log()).map(row => row.command);
    const initial = await commands(), expired = AbortSignal.abort();
    const cancelled = {stdout: '', stderr: 'aborted', exitCode: 130, termination: 'aborted'};
    assert.deepEqual(await scope.execute('not dispatched', {signal: expired}), cancelled);
    assert.deepEqual(await commands(), initial);

    const hold = path.join(f.root, 'hold-inspect'), abort = new AbortController();
    const ready = async name => {
        const pidFile = path.join(f.root, name + '-ready');
        let pid = 0;
        await until(async () => {
            const written = await fs.readFile(pidFile, 'utf8').catch(error => {
                if (error.code === 'ENOENT')
                    return '';
                throw error;
            });
            pid = Number(written);
            return Number.isSafeInteger(pid) && pid > 1;
        });
        return pid;
    };
    await fs.writeFile(hold, '');
    let inspectionSettled = false;
    const inspecting = scope.execute('also not dispatched', {signal: abort.signal})
        .finally(() => { inspectionSettled = true; });
    void inspecting.catch(() => {});
    const inspected = await ready('inspect');
    abort.abort();
    try {
        await until(() => inspectionSettled, 2000);
        assert.deepEqual(await inspecting, cancelled);
        assert.equal(gone(-inspected), true);
        assert.deepEqual(await commands(), [...initial, 'inspect']);
    } finally {
        await fs.rm(hold, {force: true});
        await inspecting.catch(() => {});
    }
    assert.equal((await scope.execute('still usable')).stdout.trim(), 'still usable');

    const activeAbort = new AbortController(), running = scope.execute('held shell', {signal: activeAbort.signal});
    void running.catch(() => {});
    const dispatched = await ready('exec');
    activeAbort.abort();
    const result = await running;
    assert.equal(result.exitCode, 130);
    assert.equal(result.termination, 'aborted');
    assert.match(result.stderr, /scope removed/);
    assert.equal(gone(-dispatched), true);
    assert.equal((await f.journal()).state, 'removed');
    await assert.rejects(scope.execute('closed'), /scope is not reusable/);
    f.pass();
});

test('unconfirmed inspection cleanup fences reuse even when the shell was never dispatched', async t => {
    const f = await fixture(t, 'escape-inspect'), scope = await createScope(f.options);
    const hold = path.join(f.root, 'hold-inspect'), abort = new AbortController();
    const before = await f.log();
    await fs.writeFile(hold, '');
    const pending = scope.execute('never dispatched', {signal: abort.signal});
    void pending.catch(() => {});
    try {
        const ready = path.join(f.root, 'inspect-ready');
        await until(() => fs.access(ready).then(() => true, () => false));
        abort.abort();
        await assert.rejects(pending, /Native process cleanup unconfirmed/);
        assert.equal((await f.journal()).state, 'quarantined');
        await fs.rm(hold);
        await assert.rejects(scope.execute('cannot reuse'), /scope is not reusable/);
        assert.deepEqual((await f.log()).slice(before.length).map(row => row.command), ['inspect']);
    } finally {
        await fs.rm(hold, {force: true});
        await pending.catch(() => {});
        assert.equal((await scope.close()).state, 'quarantined');
    }
    f.pass();
});

test('failed full-ID receipt still settles the exact created container before refusing admission', async t => {
    const f = await fixture(t, 'shell'), rename = fs.rename;
    const storageFailure = Object.assign(Error('Owned creation receipt cannot be stored'), {code: 'ENOSPC'});
    let injected = false;
    t.mock.method(fs, 'rename', async (from, to) => {
        if (!injected && from === to + '.next' && path.dirname(to) === f.options.stateRoot &&
            JSON.parse(await fs.readFile(from, 'utf8')).state === 'created') {
            injected = true;
            throw storageFailure;
        }
        await rename(from, to);
    });
    await assert.rejects(createScope(f.options), error => error === storageFailure);
    assert.equal(injected, true);
    const log = await f.log(), id = 'a'.repeat(64);
    assert.ok(!log.some(row => row.command === 'start'));
    assert.deepEqual(log.filter(row => ['inspect', 'rm'].includes(row.command)).map(row => row.args),
        [['inspect', id], ['rm', id]]);
    const journal = await f.journal();
    assert.equal(journal.id, id);
    assert.equal(journal.state, 'removed');
    f.pass();
});

for(const mode of ['start','cleanup-failure','escaped'])test('cancel original held start: '+mode,async t=>{
 const f=await fixture(t,mode),abort=new AbortController();let settled=false;
 const pending=createScope({...f.options,signal:abort.signal}).then(value=>({value}),error=>({error})).finally(()=>{settled=true;});
 await until(async()=>{try{await fs.access(path.join(f.root,'start-ready'));return true;}catch{return false;}});
 abort.abort();
 // The owner intentionally withholds the original start reply. If observation
 // expires, release and join THIS original, then retain the failed observation.
 const budget=mode==='escaped'?4000:1500,end=performance.now()+budget;
 while(!settled&&performance.now()<end)await wait(10);
 const neededRelease=!settled;
 if(neededRelease)await fs.writeFile(path.join(f.root,'release-start'),'release');
 if(mode==='escaped')await fs.writeFile(path.join(f.root,'release-helper'),'release');
 const result=await pending;assert.equal(neededRelease,false,'Cancellation must not await the withheld start reply');assert.equal(result.value,undefined);
 const journal=await f.journal();assert.equal(journal.id,'a'.repeat(64));
 if(mode==='escaped') {assert.match(result.error?.message??'',/Native process cleanup unconfirmed/);assert.equal(journal.state,'quarantined');assert.ok(journal.nativeCleanupUnknown);}
 else {assert.match(result.error?.message??'',/aborted after start/);assert.equal(journal.state,mode==='cleanup-failure'?'quarantined':'removed');}
 assert.ok((await f.log()).some(row=>row.command==='rm'),'Known owned cleanup is not canceled by user signal');f.pass();
});

test('read-only scopes check free space without charging their immutable tree to the write budget', async t => {
 const f = await fixture(t, 'shell');
 const statfs = fs.statfs;
 let available = true;
 t.mock.method(fs, 'statfs', (file, options) => available ? statfs(file,options) : Promise.resolve({bsize:4096n,bavail:0n}));
 await fs.writeFile(path.join(f.options.workRoot,'source'),'read only');
 const options = {...f.options,readOnlyWork:true,storageLimits:{maxBytes:1}};
 const scope = await createScope(options);
 try {
    const args = (await f.log()).find(call => call.command === 'create').args;
    assert.equal(args[args.indexOf('--memory-swap')+1], args[args.indexOf('--memory')+1]);
    assert.ok(args.includes('--memory-swap'));
    assert.equal(args[args.indexOf('--memory')+1],'2048m');
    assert.equal(args[args.indexOf('--cpus')+1],'2');
    assert.equal(args[args.indexOf('--pids-limit')+1],'1024');
    available = false;
    await until(() => scope.storageSignal.aborted, 5500);
    assert.match(scope.storageSignal.reason.message,/free-space floor/);
    assert.equal((await scope.close()).state, 'removed');
 } finally { await scope.close(); }
 f.pass();
});
