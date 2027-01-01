import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Worker} from 'node:worker_threads';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {openController} from '../../dist/controller/index.js';

import {fixture} from './local-evidence-fixture.mjs';
for (const change of ['cancel', 'index', 'root'])
test('local correspondence rechecks the ' + change + ' boundary after capture cleanup', async t => {
    const f = await fixture(t, undefined, 'sha1', false, false);
    const remove = fs.rm.bind(fs);
    let cleaned = false;
    t.mock.method(fs, 'rm', async (file, options) => {
        await remove(file, options);
        if (typeof file !== 'string' || path.dirname(file) !== path.join(f.home, 'inputs') ||
            !path.basename(file).startsWith('local-evidence-')) return;
        cleaned = true;
        if (change === 'cancel') {
            await f.controller.cancelWork({ workId: 'w' });
        } else if (change === 'index') {
            await fs.writeFile(path.join(f.source, 'staged'), 'another contributor');
            await f.native('add', '--', 'staged');
        } else {
            await fs.rename(f.source, path.join(f.root, 'original'));
            await fs.mkdir(f.source);
        }
    });
    await assert.rejects(f.inspect(), { code: 'LOCAL_EVIDENCE_UNAVAILABLE' });
    assert.equal(cleaned, true);
    const work = f.controller.inspectWork('w');
    assert.equal(work.state, change === 'cancel' ? 'CANCELLED' : 'DELIVERED');
    assert.equal(work.allowance.consumed, 1);
    f.accept();
});

for (const timeoutMs of [123456, 2147483647]) test('local inspection reserves both file passes using registered timeout ' + timeoutMs, async t => {
    const f = await fixture(t, undefined, 'sha1', false, true, {timeoutMs});
    const timer = t.mock.method(AbortSignal, 'timeout');
    assert.equal((await f.inspect()).status, 'CURRENT');
    assert.equal(timer.mock.calls[0].arguments[0], Math.min(2147483647, 2 * timeoutMs + 600000));
    f.accept();
});
test('local evidence accepts a historical capture order and becomes stale after a real file edit', async t => {
    const f = await fixture(t, async ({source}) => {
        await fs.writeFile(path.join(source, 'README.md'), 'original');
    });
    f.mutate(db => {
        const run = JSON.parse(db.prepare("SELECT data FROM runs WHERE id='r'").get().data);
        const m = run.manifest;
        const payload = {entries:m.entries,bytes:m.bytes,
            files:[...m.files].sort((a,b) => a.path.localeCompare(b.path,'en-US')),
            directories:m.directories,normalization:m.normalization};
        const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
        assert.notEqual(digest,m.digest);
        run.manifest = {...m,...payload,digest};
        db.prepare("UPDATE runs SET data=? WHERE id='r'").run(JSON.stringify(run));
        db.prepare("UPDATE observations SET data=json_set(data,'$.input',?) WHERE id='observation'").run(digest);
        db.prepare("UPDATE results SET data=json_set(data,'$.captureRef',?) WHERE id='result'").run(digest);
    });
    const current = await f.inspect();
    assert.equal(current.status,'CURRENT');
    assert.equal(current.sourceChanges, undefined);
    await fs.writeFile(path.join(f.source,'README.md'), 'revised');
    const stale = await f.inspect();
    assert.equal(stale.status,'STALE');
    assert.deepEqual(stale.sourceChanges, {total:1, gitMetadata:0, paths:[{path:'README.md', change:'modified'}], remaining:0});
    f.accept();
});
test('source changes distinguish path changes and prioritize project entries over a large Git update', async t => {
    const f = await fixture(t, async ({source}) => {
        for (const name of ['mutable', 'gone', 'as-file'])
            await fs.writeFile(path.join(source, name), 'original', {mode:0o600});
        const directory = path.join(source, 'node_modules');
        await fs.mkdir(directory);
        for (const name of ['one', 'two']) await fs.writeFile(path.join(directory, name), name);
        await fs.symlink('one', path.join(directory, 'current'));
    });
    const entry = name => path.join(f.source, name);
    await fs.chmod(entry('mutable'), 0o700);
    await fs.unlink(entry('gone'));
    await fs.unlink(entry('as-file'));
    await fs.mkdir(entry('as-file'));
    await fs.writeFile(entry('new'), 'new contents');
    await fs.unlink(entry('node_modules/current'));
    await fs.symlink('two', entry('node_modules/current'));
    for (let i = 0; i < 105; i++) await fs.writeFile(entry('.git/info/context-' + i), '');
    const stale = await f.inspect();
    assert.equal(stale.status, 'STALE');
    assert.deepEqual(stale.index.mismatchedPaths, []);
    const {total, gitMetadata, paths, remaining} = stale.sourceChanges;
    assert.deepEqual([total, gitMetadata, paths.length, remaining], [110, 105, 100, 10]);
    assert.deepEqual(Object.fromEntries(paths.slice(0, 5).map(row => [row.path, row.change])), {
        mutable:'mode', gone:'removed', 'as-file':'type', new:'added', 'node_modules/current':'link'
    });
    assert.ok(paths.slice(5).every(row => row.path.startsWith('.git/info/context-') && row.change === 'added'));
    assert.deepEqual(paths.find(row => row.change === 'link'), {path:'node_modules/current', change:'link'});
    f.accept();
});
test('native deletion/mode mapping and raw CRLF mismatch distinguish current source from staged correspondence',async t=>{
 const f=await fixture(t,async({source,native})=>{await fs.chmod(path.join(source,'answer'),0o755);await native('add','answer');});
 const current=await f.inspect();assert.equal(current.status,'CURRENT');assert.equal(current.scratchInput,'mutable-or-unknown');assert.equal(current.index.entries,1);assert.deepEqual(current.index.mismatchedPaths,[]);
 const g=await fixture(t,async({source,native})=>{await native('config','core.autocrlf','true');await fs.writeFile(path.join(source,'answer'),'good\r\n');await native('add','answer');});
 const eol=await g.inspect();assert.equal(eol.status,'STALE');assert.equal(eol.sourceMatches,true);assert.equal(eol.sourceChanges,undefined);assert.deepEqual(eol.index.mismatchedPaths,['answer']);
 assert.deepEqual(eol.index.mismatchReasons,['content']);assert.match(eol.nextAction,/line endings/);
 f.accept();g.accept();
});
test('a matching capture still identifies each raw index difference in the bounded path sample', async t => {
    const modes = Array.from({length:100}, (_, i) => 'mode-' + String(i).padStart(3, '0'));
    const f = await fixture(t, async ({source, native}) => {
        for (const name of ['both', 'directory', 'missing', ...modes])
            await fs.writeFile(path.join(source, name), 'staged');
        await native('add', '.');
        await native('update-index', '--chmod=+x', 'both', ...modes);
        await fs.writeFile(path.join(source, 'both'), 'edited');
        await fs.unlink(path.join(source, 'missing'));
        await fs.unlink(path.join(source, 'directory'));
        await fs.mkdir(path.join(source, 'directory'));
    });
    const before = await fs.readFile(path.join(f.source, '.git/index'));
    const view = await f.inspect();
    assert.equal(view.status, 'STALE');
    assert.equal(view.sourceMatches, true);
    assert.deepEqual(view.index.mismatchedPaths, ['both', 'directory', 'missing', ...modes.slice(0, 97)]);
    assert.deepEqual(view.index.mismatchReasons, ['content-and-mode', 'type', 'missing', ...Array(97).fill('mode')]);
    assert.equal(view.index.remainingMismatches, 3);
    assert.deepEqual(await fs.readFile(path.join(f.source, '.git/index')), before);
    f.accept();
});
test('intent-to-add, gitlinks, symlinks and unmerged index stages never acquire source correspondence',async t=>{
 for(const kind of ['intent','gitlink','symlink','conflict']){
  const f=await fixture(t);
  if(kind==='intent'){await fs.writeFile(path.join(f.source,'empty'),'');await f.native('add','-N','empty');await f.native('update-index','--assume-unchanged','empty');}
  if(kind==='gitlink'){const oid=(await f.native('rev-parse','HEAD')).trim();await f.native('update-index','--add','--cacheinfo','160000,'+oid+',sub');}
  if(kind==='symlink'){await fs.symlink('answer',path.join(f.source,'alias'));await f.native('add','alias');}
  if(kind==='conflict'){await f.native('commit','-m','staged');await f.native('checkout','-b','other');await fs.writeFile(path.join(f.source,'answer'),'other');await f.native('commit','-am','other');await f.native('checkout','feat/evidence');await fs.writeFile(path.join(f.source,'answer'),'main');await f.native('commit','-am','main');await assert.rejects(f.native('merge','other'));}
  await assert.rejects(f.inspect(),error=>error.code==='LOCAL_EVIDENCE_UNAVAILABLE'&&/Index contains/.test(error.message),kind);f.accept();
 }
});
test('genuine reader refuses mixed run/result/observation/capacity provenance without executing another command',async t=>{
 const f=await fixture(t);const update=(table,id,change)=>f.mutate(db=>{const row=db.prepare('SELECT data FROM '+table+' WHERE id=?').get(id),data=JSON.parse(row.data);db.prepare('UPDATE '+table+' SET data=? WHERE id=?').run(JSON.stringify(change(data)),id);});
 const original=f.controller.inspectWork('w').currentResult.captureRef;
 update('observations','observation',d=>({...d,input:'0'.repeat(64)}));await assert.rejects(f.inspect(),/bindings disagree/);update('observations','observation',d=>({...d,input:original}));
 f.mutate(db=>db.prepare("UPDATE capacity_leases SET state='QUARANTINED' WHERE id='capacity'").run());await assert.rejects(f.inspect(),/fully settled/);f.mutate(db=>db.prepare("UPDATE capacity_leases SET state='RELEASED' WHERE id='capacity'").run());
 f.mutate(db=>db.prepare("UPDATE results SET run='wrong' WHERE id='result'").run());await assert.rejects(f.inspect(),/fully settled/);f.mutate(db=>db.prepare("UPDATE results SET run='r' WHERE id='result'").run());
 const recovered=await f.inspect();assert.equal(recovered.status,'CURRENT');f.accept();
});
test('controller close aborts a live original capture, joins the worker and removes owned temporary input before releasing home',async t=>{
 const f=await fixture(t,async({source})=>{await fs.mkdir(path.join(source,'bulky'));for(let i=0;i<300;i++)await fs.writeFile(path.join(source,'bulky',String(i)),Buffer.alloc(4096,42));});
 const inputs=path.join(f.home,'inputs'), post=Worker.prototype.postMessage;
 const started=Promise.withResolvers();
 t.mock.method(Worker.prototype,'postMessage',function(message,...rest){
    const result=post.call(this,message,...rest);
    if(message==='GO') started.resolve(this);
    return result;
 });
 const task=f.inspect(), outcome=task.then(value=>({value}),error=>({error}));
 const worker=await Promise.race([started.promise,task.then(()=>{throw Error('Inspection ended before capture dispatch');})]);
 assert.ok(worker.threadId>0);
 await f.controller.close();
 assert.equal(worker.threadId,-1);
 const result=await outcome;
 assert.equal(result.error?.code,'LOCAL_EVIDENCE_UNAVAILABLE');
 assert.deepEqual((await fs.readdir(inputs)).filter(n=>n.startsWith('local-evidence-')),[]);
 const reopened=await openController({installationHome:f.home},{managementOnly:true});await reopened.close();
 f.accept();
});
test('same-lineage ACTIVE lease, unfinished run and unknown sibling hold settled selected work without reserved counters',async t=>{
 const f=await fixture(t);
 f.mutate(db=>{
  db.prepare('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)').run('sibling','p','s',null,'w','DELIVERED',1,1,null,JSON.stringify({kind:'command-observation'}));
  db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run('sibling-run','sibling',1,1,'SETTLED',path.join(f.home,'inputs/sibling'),'consumed',JSON.stringify({cleanup:'removed'}));
  db.prepare('INSERT INTO capacity_leases VALUES(?,?,?,?,?,?,?)').run('sibling-capacity','sibling','sibling-run',1,2,'ACTIVE',JSON.stringify({kind:'local-check',admitted:true}));
 });
 await assert.rejects(f.inspect(),/fully settled/);
 f.mutate(db=>{db.prepare("UPDATE capacity_leases SET state='RELEASED' WHERE id='sibling-capacity'").run();db.prepare("UPDATE runs SET phase='UNKNOWN' WHERE id='sibling-run'").run();});await assert.rejects(f.inspect(),/fully settled/);
 f.mutate(db=>{db.prepare("UPDATE runs SET phase='SETTLED' WHERE id='sibling-run'").run();db.prepare("UPDATE works SET state='UNKNOWN' WHERE id='sibling'").run();});await assert.rejects(f.inspect(),/fully settled/);
 f.mutate(db=>db.prepare("UPDATE works SET state='DELIVERED' WHERE id='sibling'").run());assert.equal((await f.inspect()).status,'CURRENT');f.accept();
});
