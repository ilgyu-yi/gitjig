import '../normal-hosted/no-external.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {decodeObject, readConfigurationBytes, readObjectSnapshot} from '../../dist/app/storage.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

async function world(t) {
    const root=await temporaryDirectory('account-snapshots'),home=path.join(root,'home');
    const controller=await openController({installationHome:home});
    const accounts=ApplicationAccounts.open(controller),folder=path.join(home,'config');
    await fs.mkdir(folder,{recursive:true,mode:0o700});
    let passed=false;
    t.after(async()=>{
        await controller.close();
        if(passed)await fs.rm(root,{recursive:true,force:true});
        else t.diagnostic('Retained account snapshot '+root);
    });
    return {controller,accounts,folder,pass(){passed=true;}};
}

for(const timing of ['before queued validation','during catalogue validation'])
test('model configuration owns its complete request '+timing,{timeout:8000},async t=>{
    const f=await world(t);
    const candidate={providers:{'snapshot-fixture':{api:'openai-completions',apiKey:'DUMMY_LITERAL_SNAPSHOT',
        baseUrl:'http://127.0.0.1:9/v1',models:[{id:'audit-fixture',contextWindow:8192,maxTokens:256}]}}};
    const expected=structuredClone(candidate),entered=Promise.withResolvers(),release=Promise.withResolvers();
    if(timing==='during catalogue validation')t.signal.addEventListener('abort',()=>{
        entered.reject(t.signal.reason);release.resolve();
    },{once:true});
    const original=ModelRuntime.create,fetch=globalThis.fetch;
    globalThis.fetch=async()=>assert.fail('Configuration must not dispatch a model');
    ModelRuntime.create=async function(options){
        if(timing==='during catalogue validation'&&/models\..*\.tmp$/u.test(options.modelsPath??'')) {
            entered.resolve();await release.promise;
        }
        return original.call(this,options);
    };
    let pending;
    try {
        pending=f.accounts.configure(candidate);
        if(timing==='during catalogue validation')await Promise.race([entered.promise,pending.then(()=>{
            throw Error('Expected staged catalogue validation');
        })]);
        candidate.providers['snapshot-fixture'].apiKey='!not-a-literal-key';
        candidate.providers['snapshot-fixture'].baseUrl='file:///changed-after-request';
        release.resolve();await pending;
        assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.folder,'models.json'),'utf8')),expected);
        assert.ok(!(await fs.readdir(f.folder)).some(name=>name.endsWith('.tmp')));
        assert.equal(f.controller.store.one('SELECT COUNT(*) AS n FROM runs').n,0);
        f.pass();
    } finally {
        release.resolve();await pending?.catch(()=>{});
        ModelRuntime.create=original;globalThis.fetch=fetch;
    }
});

for(const kind of ['models','auth'])test('repair distinguishes an empty '+kind+' file from an absent file',{timeout:8000},async t=>{
    const f=await world(t),file=path.join(f.folder,kind+'.json');
    assert.deepEqual(readObjectSnapshot(file,true),{bytes:undefined,value:{}});
    await fs.writeFile(file,'',{mode:0o600});
    assert.equal(readConfigurationBytes(file,true).length,0);
    assert.throws(()=>decodeObject(Buffer.alloc(0)),/valid JSON/);
    const edit=await f.accounts.prepareConfigurationRepair();
    assert.ok(edit.files.find(entry=>entry.kind===kind).reason);
    await fs.unlink(file);
    await assert.rejects(edit.reset(kind,()=>{}),/changed while reviewing/);
    await assert.rejects(fs.access(file),{code:'ENOENT'});
    assert.ok(!(await fs.readdir(f.folder)).some(name=>name.includes('.recovery-')||name.endsWith('.tmp')));
    await fs.writeFile(file,'',{mode:0o600});
    const current=await f.accounts.prepareConfigurationRepair(),saved=await current.reset(kind,()=>{});
    assert.equal((await fs.readFile(saved.backup)).length,0);
    assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),kind==='models'?{providers:{}}:{});
    f.pass();
});
