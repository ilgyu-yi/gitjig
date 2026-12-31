import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {ApplicationStartup} from '../../dist/app/startup.js';
import {folderCopyWorld} from './reviewed-folder-copy-fixture.mjs';
const signal=()=>new AbortController().signal;
const absent=async name=>assert.rejects(fs.lstat(name),{code:'ENOENT'});
const prepare=f=>f.c.prepareReviewedFolderCopy({workId:f.workId,destination:f.destination});
test('a reviewed delivery cannot populate a missing saved runtime route or reuse a stale destination review', async t => {
    const f = await folderCopyWorld(t), setup = ApplicationStartup.open(f.c);
    const reserve = async directory => {
        await fs.mkdir(directory,{mode:0o700});
        await setup.save({version:1,runtime:{
            dockerBinary:await fs.realpath(process.execPath), dockerContext:'local',
            dockerConfigDirectory:directory, image:'sha256:'+'1'.repeat(64)
        }});
        await fs.rmdir(directory);
    };
    const planned = await prepare(f);
    await reserve(f.destination);
    assert.throws(planned.assertCurrent,/startup|setup/i);
    await assert.rejects(planned.copy(signal(),()=>{}),/startup|setup/i);
    await absent(f.destination);
    await assert.rejects(prepare(f), {name:'FolderCopyRefused',reason:'destination'});
    const variant = path.join(path.dirname(f.destination),path.basename(f.destination).toUpperCase());
    const sourceVariant = path.join(path.dirname(f.source),'SOURCE');
    if (await fs.stat(sourceVariant).then(async stat=>stat.ino===(await fs.stat(f.source)).ino,()=>false)) {
        assert.notEqual(variant,f.destination);
        await assert.rejects(f.c.prepareReviewedFolderCopy({workId:f.workId,destination:variant}), /startup/i);
    }
    await absent(f.destination);
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
    const sibling = f.destination + '-other';
    const fresh = await f.c.prepareReviewedFolderCopy({workId:f.workId,destination:sibling});
    assert.equal((await fresh.copy(signal(),()=>{})).state,'COPIED');
    await absent(f.destination);
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId).map(copy=>copy.destination),[sibling]);
    f.pass();
});
test('a retained receiver below the reviewed destination prevents folder creation', async t => {
    const f = await folderCopyWorld(t), prepared = await prepare(f);
    const data = { target: { canonicalPath: path.join(f.destination, 'receiver.git') } };
    f.c.store.run('INSERT INTO effect_targets VALUES(?,?,?)', 'legacy', 'P', JSON.stringify(data));
    await assert.rejects(prepared.copy(signal(),()=>{}), /local Git receiver/);
    await assert.rejects(prepare(f), { name: 'FolderCopyRefused', reason: 'destination' });
    await absent(f.destination);
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId), []);
    f.pass();
});
test('copy reuses only the recorded route list and checks the live paths on every pass',async t=>{
    const f=await folderCopyWorld(t),store=f.c.store,all=store.all.bind(store);
    const outside=path.join(f.root,'elsewhere'),route=path.join(f.root,'runtime');
    await fs.mkdir(outside);
    await fs.symlink(outside,route);
    let scans=0;
    t.mock.method(store,'all',(sql,...args)=>{
        if(/FROM runs\s+WHERE phase NOT IN/u.test(sql))scans++;
        return all(sql,...args);
    });
    const prepared=await prepare(f);
    prepared.assertCurrent();
    const first=scans;
    assert.ok(first>0);
    for(let i=0;i<10;i++)prepared.assertCurrent();
    assert.equal(scans,first,'unchanged review must not rescan all previous runs');
    const record=directory=>JSON.stringify({cleanup:'quarantined',runtimeProfile:{dockerConfigDirectory:directory}});
    store.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','retained',f.workId,1,1,'SETTLED','unused','consumed',record(f.destination));
    try{
        assert.throws(prepared.assertCurrent,/startup paths/);
        store.run("UPDATE runs SET data=? WHERE id='retained'",record(route));
        prepared.assertCurrent();
        const current=scans;
        assert.ok(current>first);
        await fs.unlink(route);
        await fs.symlink(f.root,route);
        await assert.rejects(prepared.copy(signal(),()=>{}),/startup paths/);
        assert.equal(scans,current);
        await absent(f.destination);
        assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
    }finally{store.run("DELETE FROM runs WHERE id='retained'");}
    f.pass();
});

for(const kind of ['project','receiver'])test('a registered '+kind+' replaced by a link into a future copy cannot receive files',async t=>{
    const f=await folderCopyWorld(t),reserved=path.join(f.root,'reserved');
    await fs.mkdir(reserved);
    if(kind==='project')await f.c.registerProject({id:'extra',sourceRoot:reserved});
    else f.c.store.run('INSERT INTO effect_targets VALUES(?,?,?)','legacy','P',JSON.stringify({target:{canonicalPath:reserved}}));
    const prepared=await prepare(f);
    await fs.rmdir(reserved);
    await fs.symlink(path.join(f.destination,'nested'),reserved);
    await assert.rejects(prepared.copy(signal(),()=>{}),{name:'FolderCopyRefused',reason:'destination'});
    await absent(f.destination);
    await absent(path.join(reserved,'app.cjs'));
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
    await fs.unlink(reserved);
    await fs.symlink(reserved,reserved);
    await assert.rejects(prepare(f),{name:'FolderCopyRefused',reason:'destination'});
    await fs.unlink(reserved);
    assert.equal((await (await prepare(f)).copy(signal(),()=>{})).state,'COPIED');
    f.pass();
});

test('a live project alias into a directory created during copy stops the first payload write',async t=>{
    const f=await folderCopyWorld(t),project=path.join(f.root,'other'),mkdir=fs.mkdir;
    await mkdir(project);
    await f.c.registerProject({id:'Q',sourceRoot:project});
    const prepared=await prepare(f),nested=path.join(f.destination,'nested');
    let moved=false;
    t.mock.method(fs,'mkdir',async(name,...args)=>{
        const result=await mkdir(name,...args);
        if(name===nested){
            await fs.rmdir(project);
            await fs.symlink(nested,project);
            moved=true;
        }
        return result;
    });
    await assert.rejects(prepared.copy(signal(),()=>{}),/did not complete/);
    assert.ok(moved);
    assert.deepEqual(await fs.readdir(project),[]);
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId).map(copy=>copy.state),['INCOMPLETE']);
    f.pass();
});

test('changed setup at the final destination check cannot start a copy', async t => {
    const f = await folderCopyWorld(t), prepared = await prepare(f), lstat = fs.lstat;
    let checked = false;
    t.mock.method(fs, 'lstat', async (file,...args) => {
        if (file === f.destination && !checked) {
            checked = true;
            await ApplicationStartup.open(f.c).save({version:1});
        }
        return lstat(file,...args);
    });
    await assert.rejects(prepared.copy(signal(),()=>{}),/startup changed/i);
    assert.ok(checked);
    await absent(f.destination);
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
    f.pass();
});
test('a newly reserved destination stops copying before the first file write', async t => {
    const f = await folderCopyWorld(t), prepared = await prepare(f), open = fs.open;
    let changed = false, outputs = 0;
    t.mock.method(fs, 'open', async (file,...args) => {
        if (!changed && file.startsWith(f.input.candidate.root + path.sep) && await fs.stat(f.destination).catch(()=>undefined)) {
            changed = true;
            await ApplicationStartup.open(f.c).save({version:1,runtime:{
                dockerBinary:await fs.realpath(process.execPath),dockerContext:'local',
                dockerConfigDirectory:f.destination,image:'sha256:'+'1'.repeat(64)
            }});
        }
        if (file.startsWith(f.destination + path.sep)) outputs++;
        return open(file,...args);
    });
    await assert.rejects(prepared.copy(signal(),()=>{}),/startup changed/i);
    assert.ok(changed);
    assert.equal(outputs,0);
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId).map(copy=>copy.state),['INCOMPLETE']);
    assert.ok((await fs.stat(f.destination)).isDirectory());
    f.pass();
});
test('a missing registered root and its missing ancestors remain reserved under equivalent spellings', async t => {
    const f = await folderCopyWorld(t), parent = path.join(f.root,'additional'), project = path.join(parent,'extra');
    await fs.mkdir(project,{recursive:true});
    await f.c.registerProject({id:'extra',sourceRoot:project});
    const alias = path.join(parent,'EXTRA');
    const equivalent = await fs.stat(alias).then(async stat=>stat.ino===(await fs.stat(project)).ino,()=>false);
    await fs.rmdir(project);
    const refuse = async destination => {
        await assert.rejects(f.c.prepareReviewedFolderCopy({workId:f.workId,destination}), /separate from/);
        await absent(destination);
    };
    await refuse(project);
    if (equivalent) await refuse(alias);
    await fs.rmdir(parent);
    await refuse(parent);
    if (equivalent) await refuse(path.join(f.root,'ADDITIONAL'));
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
    f.pass();
});
test('real unready work refuses before copy effects or receipts',async t=>{
 const f=await folderCopyWorld(t,{controlled:false});await assert.rejects(prepare(f));await absent(f.destination);assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);f.pass();
});
test('full captured bytes, hidden/binary files, empty directories and executable modes reach an absent folder',async t=>{
 const f=await folderCopyWorld(t),draft=f.c.inspectConversation(f.conversation).draft,budgets=f.c.store.all('SELECT * FROM budgets'),runs=f.c.store.all('SELECT * FROM runs'),prepared=await prepare(f);
 await absent(f.destination);assert.equal(prepared.review.state,'NOT_STARTED');assert.equal(prepared.review.roster.files.length,4);assert.ok(prepared.review.roster.files.some(row=>row.binary));assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
 prepared.review.destination='/not-authorized';prepared.review.roster.files.splice(0); // detached display cannot retarget the action.
 const result=await prepared.copy(signal(),()=>{});assert.equal(result.state,'COPIED');assert.equal(result.destination,f.destination);
 for(const name of ['nested/app.cjs','start.sh','binary.dat','.env.example'])assert.deepEqual(await fs.readFile(path.join(f.destination,name)),await fs.readFile(path.join(f.source,name)));
 assert.deepEqual(await fs.readdir(path.join(f.destination,'empty')),[]);assert.equal((await fs.stat(path.join(f.destination,'start.sh'))).mode&0o777,0o700);
 assert.deepEqual(f.c.inspectConversation(f.conversation).draft,draft);assert.deepEqual(f.c.store.all('SELECT * FROM budgets'),budgets);assert.deepEqual(f.c.store.all('SELECT * FROM runs'),runs);
 assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state,'COPIED');await assert.rejects(prepared.copy(signal(),()=>{}),/already attempted/);f.pass();
});
for(const kind of ['existing','source','home','symlink-parent','dot-segment'])test('unsafe destination refuses without changes · '+kind,async t=>{
 const f=await folderCopyWorld(t);let destination=f.destination;
 if(kind==='existing')await fs.mkdir(destination);
 if(kind==='source')destination=path.join(f.source,'new');if(kind==='home')destination=path.join(f.home,'new');
 if(kind==='symlink-parent'){const link=path.join(f.root,'alias');await fs.symlink(f.root,link);destination=path.join(link,'new');}
 if(kind==='dot-segment')destination=f.root+'/nested/../new';
 await assert.rejects(f.c.prepareReviewedFolderCopy({workId:f.workId,destination}));assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
 if(kind==='existing')assert.deepEqual(await fs.readdir(destination),[]);else await absent(destination);f.pass();
});
test('the parent must match the final capture before reviewing or spending a copy attempt', async t => {
    const f = await folderCopyWorld(t);
    const parent = path.join(f.root, 'Deliveries');
    await fs.mkdir(parent);
    const destination = path.join(parent, 'Next');
    const review = destination => f.c.prepareReviewedFolderCopy({ workId: f.workId, destination });
    // On a case-folding volume the alternate path resolves to the same directory.
    await assert.rejects(review(path.join(f.root, 'deliveries', 'Next')), { name: 'FolderCopyRefused', reason: 'parent' });
    await absent(destination);
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId), []);
    const prepared = await review(destination);
    const receipt = await prepared.copy(t.signal, () => {});
    assert.equal(receipt.state, 'COPIED');
    assert.equal(receipt.destination, await fs.realpath(destination));
    assert.deepEqual(f.c.listReviewedFolderCopies(f.workId), [receipt]);
    f.pass();
});
test('a differently cased spelling of a registered project folder is still inside that project',async t=>{
 const f=await folderCopyWorld(t),variant=path.join(path.dirname(f.source),path.basename(f.source).toUpperCase());
 const sameFolder=variant!==f.source&&await fs.stat(variant).then(async stat=>stat.ino===(await fs.stat(f.source)).ino,()=>false);
 if(!sameFolder){f.pass();t.skip('This volume distinguishes case, so the variant names another folder');return;}
 await assert.rejects(f.c.prepareReviewedFolderCopy({workId:f.workId,destination:path.join(variant,'copy')}),/separate from/);
 await absent(path.join(f.source,'copy'));assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);f.pass();
});
test('Git administration is explicitly refused without a partial payload',async t=>{
 const f=await folderCopyWorld(t,{git:true});await assert.rejects(prepare(f),/Nothing was omitted/);await absent(f.destination);f.pass();
});
for(const kind of ['work','capture','new-destination','cancel'])test('reviewed state drift refuses before mkdir · '+kind,async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),abort=new AbortController();
 if(kind==='work')f.c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?',f.workId);
 if(kind==='capture')await fs.writeFile(path.join(f.input.candidate.root,'nested','app.cjs'),'changed');
 if(kind==='new-destination')await fs.mkdir(f.destination);if(kind==='cancel')abort.abort();
 await assert.rejects(p.copy(abort.signal,()=>{}));assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
 if(kind==='new-destination')assert.deepEqual(await fs.readdir(f.destination),[]);else await absent(f.destination);f.pass();
});
test('concurrent invocation of the same confirmation cannot dispatch twice',async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),results=await Promise.allSettled([p.copy(signal(),()=>{}),p.copy(signal(),()=>{})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.c.listReviewedFolderCopies(f.workId).length,1);assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state,'COPIED');f.pass();
});
for(const kind of ['cancel-after-mkdir','unexpected-file','file-open-failure'])test('partial output retained with attributable failure · '+kind,async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),abort=new AbortController(),mkdir=fs.mkdir,open=fs.open;
 if(kind==='file-open-failure')t.mock.method(fs,'open',async(name,...args)=>{if(String(name).startsWith(f.destination+path.sep))throw Error('Controlled output failure');return open(name,...args);});
 else t.mock.method(fs,'mkdir',async(name,...args)=>{const result=await mkdir(name,...args);if(name===f.destination){if(kind==='cancel-after-mkdir')abort.abort();else await fs.writeFile(path.join(name,'unexpected'),'retained');}return result;});
 await assert.rejects(p.copy(abort.signal,()=>{}),/did not complete/);assert.ok((await fs.stat(f.destination)).isDirectory());const receipt=f.c.listReviewedFolderCopies(f.workId)[0];assert.equal(receipt.state,'INCOMPLETE');assert.equal(receipt.destination,f.destination);await assert.rejects(p.copy(signal(),()=>{}),/already attempted/);f.pass();
});
test('close joins actual mkdir and retains incomplete destination for reopening',async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),mkdir=fs.mkdir;let release,entered;
 const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 t.mock.method(fs,'mkdir',async(name,...args)=>{if(name===f.destination){entered();await gate;}return mkdir(name,...args);});
 const copying=p.copy(signal(),()=>{});await started;let closed=false;const closing=f.c.close().then(()=>closed=true);await new Promise(r=>setTimeout(r,10));assert.equal(closed,false);
 release();await assert.rejects(copying,/did not complete/);await closing;assert.ok((await fs.stat(f.destination)).isDirectory());
 const reopened=await openController({installationHome:f.home});try{const record=reopened.listReviewedFolderCopies(f.workId)[0];assert.equal(record.state,'INCOMPLETE');assert.equal(record.destination,f.destination);}finally{await reopened.close();}f.pass();
});

for(const stage of ['source stat','output open','short read','end of file','chmod'])test('stale copy evidence stops before the next destination effect after '+stage,async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),open=fs.open;
 let changed=false;
 const effects=[];
 let reads=0;
 const drift=at=>{
  if(!changed&&stage===at){
   changed=true;
   f.c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?',f.workId);
  }
 };
 t.mock.method(fs,'open',async(name,...args)=>{
  const source=String(name).startsWith(f.input.candidate.root+path.sep),output=String(name).startsWith(f.destination+path.sep);
  if(output&&changed)effects.push('open');
  const handle=await open(name,...args);
  if(output)drift('output open');
  return new Proxy(handle,{get(target,key){
   if(source&&key==='stat')return async()=>{const stat=await target.stat();drift('source stat');return stat;};
   if(source&&key==='read')return async(buffer,offset,length,position)=>{
    const result=await target.read(buffer,offset,stage==='short read'?1:length,position);
    if(!result.bytesRead)drift('end of file');
    else if(++reads===2)drift('short read');
    return result;
   };
   if(output&&['write','writeFile','chmod','sync'].includes(key))return async(...args)=>{
    if(changed)effects.push(key);
    const result=await target[key](...args);
    if(key==='chmod')drift('chmod');
    return result;
   };
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
 });
 await assert.rejects(p.copy(signal(),()=>{}),/did not complete/);
 assert.equal(changed,true);assert.deepEqual(effects,[]);
 assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state,'INCOMPLETE');f.pass();
});

test('parent replacement after review refuses before an attempt or folder creation',async t=>{
 const f=await folderCopyWorld(t),parent=path.join(f.root,'destination-parent');await fs.mkdir(parent);
 const destination=path.join(parent,'out'),p=await f.c.prepareReviewedFolderCopy({workId:f.workId,destination});
 await fs.rename(parent,parent+'-retained');await fs.mkdir(parent);
 await assert.rejects(p.copy(signal(),()=>{}),/parent changed/);await absent(destination);assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);f.pass();
});

test('dependency links refuse the whole payload rather than silently omitting files',async t=>{
 const f=await folderCopyWorld(t);f.input.candidate.manifest.dependencyLinks=[{path:'node_modules',target:'/retained/captured/dependencies'}];
 await assert.rejects(prepare(f),/Nothing was omitted/);await absent(f.destination);assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);f.pass();
});

test('historical copied claims require complete bounded attribution; malformed records stay unavailable',async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f);await p.copy(signal(),()=>{});
 const data=JSON.parse(f.c.store.one('SELECT data FROM works WHERE id=?',f.workId).data),record=data.reviewedFolderCopies[0];
 const variants=[];
 for(const key of ['sourceId','candidateVersion','candidateDigest','evidenceFingerprint','rosterDigest','files','bytes']){const changed={...record};delete changed[key];variants.push([changed]);}
 for(const patch of [{id:'not-an-id'},{candidateDigest:'missing'},{files:-1},{bytes:1.5},{destination:f.destination+'/'},{unexpected:'extra'},{state:'UNKNOWN'},{detail:'unattributed detail'}])variants.push([{...record,...patch}]);
 variants.push([record,record]);
 for(const records of variants){f.c.store.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({...data,reviewedFolderCopies:records}),f.workId);assert.throws(()=>f.c.listReviewedFolderCopies(f.workId),/records unavailable/);}
 f.c.store.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({...data,reviewedFolderCopies:[{...record,state:'STARTED'}]}),f.workId);
 assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state,'STARTED');assert.ok((await fs.stat(f.destination)).isDirectory()); // Folder presence cannot upgrade the receipt.
 f.pass();
});

test('account/model mutation admission holds preparation and a previously reviewed copy before effects',async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),release=f.c.beginApplicationMutation();
 try{
  assert.throws(()=>prepare(f),/configuration change is settling/);
  assert.throws(()=>p.copy(signal(),()=>{}),/configuration change is settling/);
  await absent(f.destination);assert.deepEqual(f.c.listReviewedFolderCopies(f.workId),[]);
 }finally{release();}f.pass();
});

test('management-only opening permits history but refuses new copy admission',async t=>{
 const f=await folderCopyWorld(t);await f.c.close();const management=await openController({installationHome:f.home},{managementOnly:true});
 try{
  assert.deepEqual(management.listReviewedFolderCopies(f.workId),[]);
  assert.throws(()=>management.prepareReviewedFolderCopy({workId:f.workId,destination:f.destination}),/MANAGEMENT_ONLY/);
  await absent(f.destination);assert.deepEqual(management.listReviewedFolderCopies(f.workId),[]);
 }finally{await management.close();}f.pass();
});

for (const outcome of ['continue', 'moved', 'no progress'])
test('folder delivery rechecks the destination after a short write · ' + outcome, async t => {
    const f = await folderCopyWorld(t), prepared = await prepare(f), open = fs.open;
    const outside = path.join(f.source, 'moved-after-write');
    let writes = 0;
    t.mock.method(fs, 'open', async (name, ...args) => {
        const handle = await open(name, ...args);
        if (name !== path.join(f.destination, 'binary.dat')) return handle;
        const write = handle.write.bind(handle);
        handle.write = async (buffer, offset, length, position) => {
            writes++;
            if (outcome === 'no progress') return {bytesWritten:0};
            const result = await write(buffer, offset, Math.min(length, 1), position);
            if (outcome === 'moved' && writes === 1) await fs.rename(name, outside);
            return result;
        };
        return handle;
    });
    const copying = prepared.copy(signal(), () => {});
    if (outcome === 'continue') {
        assert.equal((await copying).state, 'COPIED');
        assert.equal(writes, 4);
        assert.deepEqual(await fs.readFile(path.join(f.destination, 'binary.dat')), Buffer.from([0,1,255,4]));
    } else {
        await assert.rejects(copying, /did not complete/);
        assert.equal(writes, 1);
        if (outcome === 'moved') assert.deepEqual(await fs.readFile(outside), Buffer.from([0]));
        assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state, 'INCOMPLETE');
    }
    f.pass();
});

for (const kind of ['evidence', 'directory', 'move', 'link', 'replace', 'append', 'source', 'before chmod', 'before sync'])
test('drift during folder delivery prevents the next destination effect · ' + kind, async t => {
    const f = await folderCopyWorld(t), p = await prepare(f), open = fs.open;
    const outside = path.join(f.source, 'unapproved-output');
    let changed = false, moved, targetPath;
    const effects = [];
    const detach = async () => {
        changed = true;
        if (kind === 'evidence') return f.c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?', f.workId);
        if (kind === 'directory') return fs.rename(f.destination, f.destination + '-moved');
        if (kind === 'append') return fs.appendFile(targetPath, 'owner data');
        if (kind === 'link') await fs.link(targetPath, outside);
        else await fs.rename(targetPath, outside);
        if (kind === 'replace') await fs.writeFile(targetPath, 'replacement', {mode:0o600});
        moved = await fs.stat(outside);
    };
    t.mock.method(fs, 'open', async (name, ...args) => {
        const handle = await open(name, ...args), source = name.startsWith(f.input.candidate.root + path.sep);
        const output = name.startsWith(f.destination + path.sep);
        if (output) targetPath = name;
        return new Proxy(handle, {get(object, key) {
            if (key === 'read' && source) return async (...values) => {
                if (kind === 'source' && !changed && targetPath) {
                    changed = true;
                    await fs.writeFile(name, Buffer.alloc((await object.stat()).size, 0x3f));
                }
                const result = await object.read(...values);
                const when = kind === 'before chmod' ? !result.bytesRead && path.basename(name) === 'start.sh'
                    : kind !== 'before sync' && result.bytesRead;
                if (when && !changed) await detach();
                return result;
            };
            if (output && ['write', 'writeFile', 'chmod', 'sync'].includes(key)) return async (...values) => {
                if (changed) effects.push(key);
                const result = await object[key](...values);
                if (kind === 'before sync' && key === 'chmod' && !changed) await detach();
                return result;
            };
            const value = Reflect.get(object, key, object);
            return typeof value === 'function' ? value.bind(object) : value;
        }});
    });
    await assert.rejects(p.copy(signal(), () => {}), /did not complete/);
    assert.equal(changed, true);
    assert.deepEqual(effects, []);
    if (moved) {
        const after = await fs.stat(outside);
        assert.equal(after.ino, moved.ino);
        assert.equal(after.size, moved.size);
        assert.equal(after.mode, moved.mode);
    }
    if (kind === 'replace') assert.equal(await fs.readFile(targetPath, 'utf8'), 'replacement');
    if (kind === 'source') assert.equal((await fs.stat(targetPath)).size, 0);
    if (kind === 'append') assert.equal(await fs.readFile(targetPath, 'utf8'), 'owner data');
    assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state, 'INCOMPLETE');
    f.pass();
});
