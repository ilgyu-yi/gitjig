import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {folderCopyWorld} from './reviewed-folder-copy-fixture.mjs';
const signal=()=>new AbortController().signal;
const absent=async name=>assert.rejects(fs.lstat(name),{code:'ENOENT'});
const prepare=f=>f.c.prepareReviewedFolderCopy({workId:f.workId,destination:f.destination});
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

test('evidence drift during an awaited chunk read prevents its subsequent output write',async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),open=fs.open;let changed=false,writes=0;
 t.mock.method(fs,'open',async(name,...args)=>{
  const handle=await open(name,...args),source=String(name).startsWith(f.input.candidate.root+path.sep),output=String(name).startsWith(f.destination+path.sep);
  return new Proxy(handle,{get(target,key){
   if(source&&key==='read')return async(...input)=>{const result=await target.read(...input);if(result.bytesRead&&!changed){changed=true;f.c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?',f.workId);}return result;};
   if(output&&key==='writeFile')return async(...input)=>{writes++;return target.writeFile(...input);};
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
 });
 await assert.rejects(p.copy(signal(),()=>{}),/did not complete/);assert.equal(changed,true);assert.equal(writes,0);assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state,'INCOMPLETE');f.pass();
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

for(const kind of ['evidence','directory'])test('drift during an awaited file read prevents the next external chunk · '+kind,async t=>{
 const f=await folderCopyWorld(t),p=await prepare(f),open=fs.open;let changed=false,writes=0;
 t.mock.method(fs,'open',async(name,...args)=>{
  const handle=await open(name,...args),isSource=String(name).startsWith(f.input.candidate.root+path.sep),isOutput=String(name).startsWith(f.destination+path.sep);
  return new Proxy(handle,{get(object,key){
   if(key==='read'&&isSource)return async(...values)=>{const result=await object.read(...values);if(result.bytesRead&&!changed){changed=true;if(kind==='evidence')f.c.store.run('UPDATE works SET epoch=epoch+1 WHERE id=?',f.workId);else await fs.rename(f.destination,f.destination+'-moved');}return result;};
   if(key==='writeFile'&&isOutput)return async(...values)=>{writes++;return object.writeFile(...values);};
   const value=Reflect.get(object,key,object);return typeof value==='function'?value.bind(object):value;
  }});
 });
 await assert.rejects(p.copy(signal(),()=>{}),/did not complete/);assert.equal(changed,true);assert.equal(writes,0);assert.equal(f.c.listReviewedFolderCopies(f.workId)[0].state,'INCOMPLETE');f.pass();
});
