import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {freeze} from '../../dist/controller/change-files.js';
import {prepareReviewedFolderCopy} from '../../dist/controller/reviewed-folder-copy.js';
// Controlled EXISTING evidence boundary; the actual new accessor uses original SQLite rows/capture manifests.
// These tests do not claim to execute or replace governed planning/check/review standing.
async function fixture(t,{files=0,disk=false}={}){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig-source-save-input-'))),home=path.join(root,'home'),source=path.join(root,'source');await fs.mkdir(home,{mode:0o700});await fs.mkdir(source,{mode:0o700});await fs.writeFile(path.join(source,'code.txt'),'base');for(let i=0;i<files;i++)await fs.writeFile(path.join(source,'file-'+i+'.txt'),'small');const base=await freeze(source,path.join(home,'base'),{});await fs.writeFile(path.join(source,'code.txt'),'candidate');const candidate=await freeze(source,path.join(home,'candidate'),{}),s=new Store(disk?path.join(home,'guard.sqlite'):':memory:');
 t.after(async()=>{s.close();await fs.rm(root,{recursive:true,force:true});});s.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)','P',source,'{}');s.run('INSERT INTO sources VALUES(?,?,?,?)','source',null,'{}','Original request');s.run('INSERT INTO sources VALUES(?,?,?,?)','other-source',null,'{}','Other request');for(const work of ['W','foreign'])s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)',work,'P','source',null,work,'DELIVERED',3,4,null,'{}');
 s.run('INSERT INTO change_state VALUES(?,?,?,?,?,?,?,?)','W','REVIEW_READY','base','candidate','plan','verification',3,'{}');
 for(const [id,kind,capture]of[['base','base',base],['candidate','candidate',candidate],['foreign-candidate','candidate',candidate]])s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)',id,id==='foreign-candidate'?'foreign':'W',kind,null,path.join(home,kind),capture.digest,JSON.stringify({manifest:capture.manifest}));
 for(const kind of ['execution','resolution'])s.run('INSERT INTO budgets VALUES(?,?,?,?,?)','W',kind,0,0,0);
 const evidence={workId:'W',epoch:3,generation:4,versions:{base:'base',candidate:'candidate',plan:'plan',verification:'verification',requirements:null,contracts:'contracts'},candidateDigest:candidate.digest,sourceChainDigest:'source-premise',selectionDigest:'selection',checkIds:[],reviewLaunchIds:[],dispositionDigest:'none',carryDigest:null,fingerprint:'controlled-original-standing'};let open=true,assertions=0;
 const core=new ChangeCore({store:s,options:{installationHome:home},assertOpen(){if(!open)throw Error('host closing');}});core.currentEvidence=async()=>structuredClone(evidence);core.assertCurrentEvidenceAt=value=>{assert.deepEqual(value,evidence);assertions++;};
 const ledger=()=>JSON.stringify(['works','runs','budgets','change_versions','change_state','effect_targets','effect_delegations','effect_operations','sources'].map(table=>[table,s.all(`SELECT * FROM ${table} ORDER BY rowid`)]));
 return{s,core,home,source,evidence,ledger,closeHost(){open=false;},get assertions(){return assertions;}};
}

test('scoped source snapshot is detached, zero-allowance and metadata-only',async t=>{
 const f=await fixture(t),before=f.ledger(),value=await f.core.captureSourceSaveInput('W');assert.equal(value.workId,'W');assert.equal(value.projectId,'P');assert.equal(value.projectRoot,f.source);assert.equal(value.sourceId,'source');assert.equal(value.base.kind,'base');assert.equal(value.candidate.kind,'candidate');assert.equal(value.base.root,path.join(f.home,'base'));assert.equal(value.candidate.digest,f.evidence.candidateDigest);assert.equal(f.assertions,1);value.base.manifest.files[0].sha256='altered';value.evidence.versions.base='altered';assert.equal(f.ledger(),before);assert.equal((await f.core.captureSourceSaveInput('W')).base.versionId,'base');
});

test('foreign selected versions and wrong kinds refuse before evidence can supply an apparent pass',async t=>{
 const f=await fixture(t);f.s.run('UPDATE change_state SET candidate=? WHERE work=?','foreign-candidate','W');await assert.rejects(f.core.captureSourceSaveInput('W'),/another work/);f.s.run('UPDATE change_state SET candidate=? WHERE work=?','candidate','W');f.s.run('UPDATE change_versions SET kind=? WHERE id=?','candidate','base');await assert.rejects(f.core.captureSourceSaveInput('W'),/kind/);
});

test('work/source/project/selection and original version drift across evidence await refuses retargeting',async t=>{
 for(const mutate of [f=>f.s.run('UPDATE works SET epoch=epoch+1 WHERE id=?','W'),f=>f.s.run('UPDATE works SET source=? WHERE id=?','other-source','W'),f=>f.s.run('UPDATE projects SET root=? WHERE id=?',f.source+'-changed','P'),f=>f.s.run('UPDATE change_state SET candidate=? WHERE work=?','foreign-candidate','W'),f=>f.s.run('UPDATE sources SET raw=? WHERE id=?','Changed owner request','source'),f=>f.s.run('UPDATE change_versions SET artifact=? WHERE id=?',path.join(f.home,'other-artifact'),'base')]){
  const f=await fixture(t);let release;const gate=new Promise(r=>release=r);f.core.currentEvidence=async()=>{await gate;return structuredClone(f.evidence);};const pending=f.core.captureSourceSaveInput('W');mutate(f);release();await assert.rejects(pending,/changed|another work/);
 }
});

test('manifest integrity and effective digest are separate original-capture conditions',async t=>{
 const f=await fixture(t),raw=f.s.one('SELECT data FROM change_versions WHERE id=?','base').data,data=JSON.parse(raw);data.manifest.digest='0'.repeat(64);f.s.run('UPDATE change_versions SET data=? WHERE id=?',JSON.stringify(data),'base');await assert.rejects(f.core.captureSourceSaveInput('W'),/manifest/);f.s.run('UPDATE change_versions SET data=? WHERE id=?',raw,'base');f.s.run('UPDATE change_versions SET hash=? WHERE id=?','0'.repeat(64),'base');await assert.rejects(f.core.captureSourceSaveInput('W'),/capture identity/);
});

test('existing evidence refusal/criteria drift and host close remain authoritative after await',async t=>{
 const f=await fixture(t),before=f.ledger(),failure=Error('Current criteria changed');f.core.assertCurrentEvidenceAt=()=>{throw failure;};await assert.rejects(f.core.captureSourceSaveInput('W'),e=>e===failure);assert.equal(f.ledger(),before);
 f.core.currentEvidence=async()=>{f.closeHost();return structuredClone(f.evidence);};await assert.rejects(f.core.captureSourceSaveInput('W'),/host closing/);assert.equal(f.ledger(),before);
});

test('candidate digest and artifact containment cannot be supplied by a different snapshot',async t=>{
 const f=await fixture(t);f.evidence.candidateDigest='0'.repeat(64);await assert.rejects(f.core.captureSourceSaveInput('W'),/candidate digest/);f.evidence.candidateDigest=f.s.one('SELECT hash FROM change_versions WHERE id=?','candidate').hash;f.s.run('UPDATE change_versions SET artifact=? WHERE id=?',f.source,'candidate');await assert.rejects(f.core.captureSourceSaveInput('W'),/capture identity/);
});

test('one copy guard reuses full proof only while database and criteria stay unchanged',async t=>{
 const f=await fixture(t),snapshot=await f.core.captureSourceSaveInput('W');let proofs=0;
 const original=f.core.assertSourceSaveInput.bind(f.core);f.core.assertSourceSaveInput=value=>{proofs++;return original(value);};
 const guard=f.core.sourceSaveInputGuard(snapshot);assert.equal(proofs,1);
 for(let i=0;i<100;i++)guard.assertCurrent();assert.equal(proofs,1);
 guard.revalidate();assert.equal(proofs,2);
 f.s.run("UPDATE budgets SET lim=lim+1 WHERE lineage='W'");guard.assertCurrent();assert.equal(proofs,3);
 const rollback=Error('rollback');
 assert.throws(()=>f.s.tx(()=>{f.s.run("UPDATE sources SET raw='Changed intent' WHERE id='source'");assert.throws(()=>guard.assertCurrent(),/scope changed/);throw rollback;}),error=>error===rollback);
 guard.assertCurrent();assert.equal(proofs,5,'Rolled-back writes cannot restore a stale cached token');
 let held=false;f.core.assertCurrentEvidenceAt=()=>{if(held)throw Error('New pending source hold');};
 held=true;f.s.run("INSERT INTO observations VALUES('changed','run','{}')");assert.throws(()=>guard.assertCurrent(),/New pending source hold/);
 held=false;guard.assertCurrent();assert.equal(proofs,7);
 const other=f.core.sourceSaveInputGuard(snapshot);assert.equal(proofs,8,'A different copy has no inherited cached clearance');other.assertCurrent();assert.equal(proofs,8);
});

test('a successful copy check inside a rolled-back transaction cannot clear the committed source',async t=>{
 const f=await fixture(t),snapshot=await f.core.captureSourceSaveInput('W'),guard=f.core.sourceSaveInputGuard(snapshot);
 f.s.run("UPDATE sources SET raw='Committed change' WHERE id='source'");
 const rollback=Error('rollback');
 let checked;
 assert.throws(()=>f.s.tx(()=>{
  f.s.run("UPDATE sources SET raw='Original request' WHERE id='source'");
  guard.assertCurrent();
  checked=f.s.one('SELECT total_changes() n').n;
  throw rollback;
 }),error=>error===rollback);
 assert.equal(f.s.one('SELECT total_changes() n').n,checked);
 assert.equal(f.s.one("SELECT raw FROM sources WHERE id='source'").raw,'Committed change');
 assert.throws(()=>guard.assertCurrent(),/scope changed/);
});

test('external SQLite writes invalidate a copy proof even when own total_changes is unchanged',async t=>{
 const f=await fixture(t,{disk:true}),snapshot=await f.core.captureSourceSaveInput('W'),guard=f.core.sourceSaveInputGuard(snapshot);
 const other=new Store(path.join(f.home,'guard.sqlite'));try{
  const before=f.s.one('SELECT total_changes() n').n;
  other.run("UPDATE sources SET raw='External direction' WHERE id='source'");
  assert.equal(f.s.one('SELECT total_changes() n').n,before);assert.throws(()=>guard.assertCurrent(),/scope changed/);
  other.run("UPDATE sources SET raw='Original request' WHERE id='source'");guard.assertCurrent();
 }finally{other.close();}
});

for(const external of [false,true])test('copy guard refuses mutation during cached evidence validation · '+(external?'external':'local'),async t=>{
 const f=await fixture(t,{disk:external}),other=external?new Store(path.join(f.home,'guard.sqlite')):f.s;
 try{
  const snapshot=await f.core.captureSourceSaveInput('W'),guard=f.core.sourceSaveInputGuard(snapshot),semantic=f.core.assertCurrentEvidenceAt.bind(f.core);
  let changed=false;
  f.core.assertCurrentEvidenceAt=value=>{semantic(value);if(!changed){changed=true;other.run("UPDATE sources SET raw='Changed during evidence validation' WHERE id='source'");}};
  const before=f.s.one('SELECT total_changes() AS n').n;
  assert.throws(()=>guard.assertCurrent(),/Source-save evidence changed during validation/);
  assert.equal(changed,true);
  if(external)assert.equal(f.s.one('SELECT total_changes() AS n').n,before,'External commits do not change the local mutation counter');
  assert.throws(()=>guard.assertCurrent(),/scope changed/,'A refused validation must not refresh cached selection standing');
 }finally{if(external)other.close();}
});

test('copy refuses the next output chunk when external selection changes during evidence validation',async t=>{
 const f=await fixture(t,{disk:true}),other=new Store(path.join(f.home,'guard.sqlite'));
 t.after(()=>other.close());
 const destination=path.join(path.dirname(f.home),'exported'),receipts=[];
 const prepared=await prepareReviewedFolderCopy({capture:()=>f.core.captureSourceSaveInput('W'),guardInput:input=>f.core.sourceSaveInputGuard(input),guard(){},async prepareDestination(){return {assertCurrent(){},revalidate(){}};},retain:receipt=>{
  receipts.push(receipt);f.s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({copyReceipt:receipt.id,state:receipt.state}),'W');
 }},destination,new AbortController().signal);
 let armed=false,changed=false,writes=0;
 const open=fs.open,semantic=f.core.assertCurrentEvidenceAt.bind(f.core);
 f.core.assertCurrentEvidenceAt=value=>{semantic(value);if(armed&&!changed){changed=true;other.run("UPDATE sources SET raw='Changed during evidence validation' WHERE id='source'");}};
 t.mock.method(fs,'open',async(name,...args)=>{
  const handle=await open(name,...args),source=String(name).startsWith(path.join(f.home,'candidate')+path.sep),output=String(name).startsWith(destination+path.sep);
  return new Proxy(handle,{get(target,key){
   if(source&&key==='read')return async(...input)=>{const result=await target.read(...input);if(result.bytesRead)armed=true;return result;};
   if(output&&['write','writeFile'].includes(key))return async(...input)=>{writes++;return target[key](...input);};
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
 });
 await assert.rejects(prepared.copy(new AbortController().signal,()=>{}),/did not complete/);
 assert.equal(changed,true);assert.equal(writes,0,'Changed selection must refuse before writing the next chunk');
 assert.deepEqual(receipts.map(receipt=>receipt.state),['STARTED','INCOMPLETE']);
 assert.ok(receipts[1].detail.includes('Source-save evidence changed during validation'));
 assert.deepEqual(await fs.readFile(path.join(destination,'code.txt')),Buffer.alloc(0));
});

for(const mutation of ['append','replace','delete'])test('copy guard rechecks original native material without a database write · '+mutation,async t=>{
 const f=await fixture(t),history=path.join(f.home,'producer.jsonl');await fs.writeFile(history,'Original native material\n',{mode:0o600});
 f.s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','producer-run','W',3,4,'SETTLED','unused','consumed',JSON.stringify({historyRef:history}));
 f.s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','producer','W','producer-run','reviewer',3,'COMPLETE','none',JSON.stringify({nativeRoleIntent:{}}));
 const launch=f.s.one('SELECT * FROM role_launches WHERE id=?','producer');
 f.s.run('UPDATE role_launches SET data=? WHERE id=?',JSON.stringify({nativeRoleIntent:{},materialAccounting:{version:f.core.materialAccountingVersion(launch),...f.core.materialAccountingSnapshot(launch)}}),'producer');
 // Retain the actual native-history accounting boundary; only unrelated quality standing is controlled.
 const semantic=f.core.assertCurrentEvidenceAt.bind(f.core);
 f.core.assertCurrentEvidenceAt=value=>{f.core.assertMaterialAccountingCurrent('W');semantic(value);};
 const snapshot=await f.core.captureSourceSaveInput('W'),guard=f.core.sourceSaveInputGuard(snapshot),changes=f.s.one('SELECT total_changes() AS n').n;
 guard.assertCurrent();
 if(mutation==='append')await fs.appendFile(history,'Changed material\n');
 else if(mutation==='replace'){await fs.rename(history,history+'.retained');await fs.writeFile(history,'Original native material\n',{mode:0o600});}
 else await fs.unlink(history);
 assert.equal(f.s.one('SELECT total_changes() AS n').n,changes);
 assert.throws(()=>guard.assertCurrent(),/Original role material coverage/);
});

test('actual copy with hundreds of files does not reparse full source manifests per file or chunk',async t=>{
 const f=await fixture(t,{files:300});let proofs=0;
 const original=f.core.assertSourceSaveInput.bind(f.core);f.core.assertSourceSaveInput=value=>{proofs++;return original(value);};
 const destination=path.join(path.dirname(f.home),'exported'),receipts=[];
 const prepared=await prepareReviewedFolderCopy({capture:()=>f.core.captureSourceSaveInput('W'),guardInput:input=>f.core.sourceSaveInputGuard(input),guard(){},async prepareDestination(){return {assertCurrent(){},revalidate(){}};},retain:receipt=>{
  receipts.push(receipt);f.s.run('UPDATE works SET data=? WHERE id=?',JSON.stringify({copyReceipt:receipt.id,state:receipt.state}),'W');
 }},destination,new AbortController().signal);
 const complete=await prepared.copy(new AbortController().signal,()=>{});
 assert.equal(complete.state,'COPIED');assert.equal((await fs.readdir(destination)).length,301);
 assert.equal(await fs.readFile(path.join(destination,'code.txt'),'utf8'),'candidate');assert.equal(await fs.readFile(path.join(destination,'file-299.txt'),'utf8'),'small');
 assert.deepEqual(receipts.map(receipt=>receipt.state),['STARTED','COPIED']);assert.ok(proofs<=6,`Full proofs ${proofs} grew with file count`);
});
