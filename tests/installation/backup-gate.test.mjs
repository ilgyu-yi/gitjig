import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {DatabaseSync} from 'node:sqlite';
import {backupOwnedDatabase} from '../../dist/installation/transaction.js';import {openController} from '../../dist/controller/index.js';
import {randomUUID} from 'node:crypto';
import {recoverActivation} from '../../dist/installation/activation.js';
test('native consistent backup includes actual committed WAL while preserving live bytes; persistent undecided activation blocks actual Controller ingress',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig backup '))),home=path.join(root,'home');let c=await openController({installationHome:home});await c.close();let passed=false;
 t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained backup gate fixture '+root);});
 const live=path.join(home,'state/controller.sqlite'),clone=path.join(root,'clone.sqlite');const db=new DatabaseSync(live);db.exec('PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;CREATE TABLE installation_probe(id TEXT PRIMARY KEY,value TEXT NOT NULL);');const text='WAL committed bytes 한글 / uncertain operation';db.prepare('INSERT INTO installation_probe VALUES(?,?)').run('preserve',text);assert.ok((await fs.stat(live+'-wal')).size>0);
 try{const result=await backupOwnedDatabase(live,clone);assert.equal(result.exists,true);assert.match(result.sha256,/^[a-f0-9]{64}$/);const copy=new DatabaseSync(clone,{readOnly:true});try{assert.equal(copy.prepare('SELECT value FROM installation_probe WHERE id=?').get('preserve').value,text);assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok');}finally{copy.close();}assert.equal(db.prepare('SELECT value FROM installation_probe WHERE id=?').get('preserve').value,text);}finally{db.close();}
 await fs.writeFile(path.join(home,'activation.json'),JSON.stringify({phase:'DB_PROMOTED',purpose:'actual admission gate witness'}),{mode:0o600});const before=await fs.readFile(live);await assert.rejects(openController({installationHome:home}),e=>e.code==='ACTIVATION_PENDING');assert.deepEqual(await fs.readFile(live),before);await assert.rejects(fs.access(path.join(home,'state/owner.json')),{code:'ENOENT'});await fs.unlink(path.join(home,'activation.json'));c=await openController({installationHome:home});assert.equal(c.store.one('SELECT value FROM installation_probe WHERE id=?','preserve').value,text);await c.close();passed=true;
});

test('an interrupted activation before database promotion preserves the live WAL', async t => {
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig live WAL ')));
    const c = await openController({installationHome: home});
    await c.close();
    const live = path.join(home, 'state/controller.sqlite'), db = new DatabaseSync(live);
    try {
        db.exec('PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;CREATE TABLE pending_owner_work(value TEXT)');
        db.prepare('INSERT INTO pending_owner_work VALUES(?)').run('Retain the committed instruction');
        const wal = await fs.readFile(live + '-wal');
        assert.ok(wal.length > 0);
        await fs.writeFile(path.join(home, 'activation.json'), JSON.stringify({
            id:randomUUID(), format:1, payloadId:'a'.repeat(64), oldBinding:null,
            oldControllerMarker:JSON.parse(await fs.readFile(path.join(home, 'controller.json'))),
            phase:'VERIFIED', childProfile:'installation-child/v1', hadDatabase:true, databasePromoted:false,
            snapshotSha256:'b'.repeat(64), cloneSha256:'c'.repeat(64),
        }), {mode:0o600});
        assert.equal((await recoverActivation(home)).recovered, 'pre-admission-rollback');
        assert.deepEqual(await fs.readFile(live + '-wal'), wal);
    } finally { db.close(); }
    const reopened = await openController({installationHome:home});
    try {
        assert.equal(reopened.store.one('SELECT value FROM pending_owner_work').value, 'Retain the committed instruction');
    } finally { await reopened.close(); }
    await fs.rm(home, {recursive:true, force:true});
});
