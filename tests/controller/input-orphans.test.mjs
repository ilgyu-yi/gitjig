import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {freeze} from '../../dist/controller/change-files.js';

test('reopen retains interrupted consumer staging bytes and preserves recorded input directories', async t => {
    const root = await temporaryDirectory('input-orphan');
    const home = path.join(root,'home'), source = path.join(root,'source'), artifact = path.join(root,'candidate');
    const inputs = path.join(home,'inputs');
    let c = await openController({installationHome:home});
    t.after(async()=>{await c.close();await fs.rm(root,{recursive:true,force:true});});
    await fs.mkdir(source);
    await fs.writeFile(path.join(source,'consumer.cjs'),'initial');
    const {digest,manifest} = await freeze(source,artifact,{});
    const version = {artifact,hash:digest,data:{manifest}};
    const flow = {h:{options:{installationHome:home}},s:{one:()=>({profile:'{}'})},work:()=>({project:'P'}),
        row:()=>({candidate:'V',base:'B'}),version:()=>version,operations:new Map([['W',{handle:{abort:new AbortController()}}]])};
    // Run the real control materializer and stop after its captured copy has
    // completed but before the replacement is applied and the version exists.
    const write = fs.writeFile;
    try {
        fs.writeFile = async(file,...args) => {
            if (file.startsWith(inputs+path.sep)) throw Error('stopped before control overlay');
            return write(file,...args);
        };
        await assert.rejects(ChangeCore.prototype.runConsumerControl.call(flow,'W',{consumerControl:{path:'consumer.cjs'}},{},{replacement:'changed'}),
            /stopped before control overlay/);
    } finally { fs.writeFile = write; }
    const [orphan] = await fs.readdir(inputs);
    assert.match(orphan,/^[a-f0-9-]{36}$/);
    const s=c.store, bindingNames=Array.from({length:4},()=>randomUUID());
    for (const name of bindingNames) await fs.mkdir(path.join(inputs,name),{mode:0o700});
    s.run("INSERT INTO sources VALUES('source',NULL,'{}','request')");
    s.run("INSERT INTO works VALUES('W',NULL,'source',NULL,'W','ACTIVE',1,1,NULL,'{}')");
    s.run("INSERT INTO runs VALUES('R','W',1,1,'SETTLED',?,'consumed','{}')",path.join(inputs,bindingNames[0]));
    s.run("INSERT INTO change_versions VALUES('V','W','candidate',NULL,?,'digest','{}')",path.join(inputs,bindingNames[1]));
    s.run("INSERT INTO check_runs VALUES('C','W','R','V','V','check','pass',?)",JSON.stringify({caseInputRoot:path.join(inputs,bindingNames[2])}));
    s.run("INSERT INTO change_state VALUES('W','NIT_AUTHORIZED',NULL,NULL,NULL,NULL,1,?)",JSON.stringify({pendingNit:{artifact:path.join(inputs,bindingNames[3])}}));
    const unreadable=path.join(inputs,randomUUID()),disappeared=path.join(inputs,randomUUID());
    for (const item of [unreadable,disappeared]) await fs.mkdir(item,{mode:0o700});
    await c.close();
    const lstat=fs.lstat;
    try {
        fs.lstat=async(target,...options)=>{
            if(target===unreadable) throw Object.assign(Error('Unavailable legacy directory'),{code:'EACCES'});
            if(target===disappeared) throw Object.assign(Error('Directory gone'),{code:'ENOENT'});
            return lstat(target,...options);
        };
        c=await openController({installationHome:home});
    } finally { fs.lstat=lstat; }
    assert.equal((await fs.lstat(unreadable)).isDirectory(),true);
    assert.equal(await fs.readFile(path.join(inputs,'.quarantine',orphan,'consumer.cjs'),'utf8'),'initial');
    for (const name of bindingNames) assert.equal((await fs.stat(path.join(inputs,name))).isDirectory(),true);
});
