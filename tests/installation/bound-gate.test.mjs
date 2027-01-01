import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {openController} from '../../dist/controller/index.js';
import {createHash, randomUUID} from 'node:crypto';
import {recoverActivation} from '../../dist/installation/activation.js';
test('actual Controller inside-lock gate preserves legacy homes but rejects managed missing/removed/current-runtime mismatch before Store changes',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gitjig bound gate '))),home=path.join(root,'home');let c=await openController({installationHome:home});const conversation=c.createConversation({projectId:null});await c.close();const database=path.join(home,'state/controller.sqlite'),before=await fs.readFile(database);let passed=false;t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained managed gate '+root);});
 const marker=path.join(home,'controller.json'),original=JSON.parse(await fs.readFile(marker,'utf8'));
 for(const [state,error] of [['active','INSTALLATION_BINDING_INVALID'],['removed','INSTALLATION_REMOVED']]){await fs.writeFile(marker,JSON.stringify({...original,installation:{format:1,state}}));await assert.rejects(openController({installationHome:home}),e=>e.code===error);assert.deepEqual(await fs.readFile(database),before);await assert.rejects(fs.access(path.join(home,'state/owner.json')),{code:'ENOENT'});}
 await fs.writeFile(marker,JSON.stringify({...original,installation:{format:1,state:'active'}}));const binding=path.join(home,'binding.json');await fs.writeFile(binding,JSON.stringify({format:1,payloadId:'1'.repeat(64),manifestSha256:'2'.repeat(64),generation:1,previous:null}),{mode:0o600});await assert.rejects(openController({installationHome:home}),e=>e.code==='INSTALLATION_RUNTIME_MISMATCH');assert.deepEqual(await fs.readFile(database),before);
 await fs.writeFile(binding,'null');await assert.rejects(openController({installationHome:home}),e=>e.code==='INSTALLATION_BINDING_INVALID');await fs.unlink(binding);await fs.writeFile(marker,JSON.stringify(original));c=await openController({installationHome:home});assert.equal(c.inspectConversation(conversation.conversationId).conversationId,conversation.conversationId);await c.close();passed=true;
});

test('interrupted database promotion keeps both conversations and the original pending draft', async t => {
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig promotion ')));
    const id = randomUUID(), dir = path.join(home, 'state', 'activation-' + id);
    const live = path.join(home, 'state/controller.sqlite'), saved = path.join(dir, 'original.sqlite');
    const failed = path.join(dir, 'failed-promoted.sqlite'), pending = path.join(home, 'activation.json');
    const hash = bytes => createHash('sha256').update(bytes).digest('hex');
    let c = await openController({installationHome:home});
    const first = c.createConversation({projectId:null});
    await c.close();
    const older = await fs.readFile(live);
    c = await openController({installationHome:home});
    const second = c.createConversation({projectId:null});
    c.setDraft({conversationId:second.conversationId, expectedRevision:0, text:'Continue tomorrow'});
    await c.close();
    const original = await fs.readFile(live);
    await fs.mkdir(dir, {mode:0o700});
    await fs.writeFile(live, older);
    const journal = {
        format:1, id, phase:'PROMOTING_DB', payloadId:'a'.repeat(64), oldBinding:null,
        oldControllerMarker:JSON.parse(await fs.readFile(path.join(home, 'controller.json'))),
        childProfile:'installation-child/v1', hadDatabase:true, databasePromoted:false,
        snapshotSha256:hash(original), originalSha256:hash(original), cloneSha256:hash(older),
    };
    await fs.writeFile(pending, JSON.stringify(journal), {mode:0o600});
    const held = async reason => {
        await assert.rejects(recoverActivation(home), reason);
        assert.deepEqual(JSON.parse(await fs.readFile(pending)), journal);
        assert.deepEqual(await fs.readFile(live), older);
        await assert.rejects(openController({installationHome:home}), {code:'ACTIVATION_PENDING'});
    };
    await held(/Original database missing or changed/);
    await fs.writeFile(saved, older, {mode:0o600});
    await held(/Original database missing or changed/);
    assert.deepEqual(await fs.readFile(saved), older);
    await fs.writeFile(saved, original);
    await fs.writeFile(live + '-wal', 'unattributed WAL');
    await held(/Unexpected SQLite sidecar/);
    assert.equal(await fs.readFile(live + '-wal', 'utf8'), 'unattributed WAL');
    await fs.unlink(live + '-wal');
    await fs.writeFile(failed, 'earlier evidence');
    await held(/Previous database retained/);
    assert.equal(await fs.readFile(failed, 'utf8'), 'earlier evidence');
    await fs.unlink(failed);

    // Interrupt again between setting aside the candidate and restoring the original.
    const rename = fs.rename;
    const stop = t.mock.method(fs, 'rename', async (from, to) => {
        if (from === saved) throw Error('Interrupted before restoring the original');
        return rename(from, to);
    });
    await assert.rejects(recoverActivation(home), /Interrupted before restoring/);
    stop.mock.restore();
    assert.equal(JSON.parse(await fs.readFile(pending)).phase, 'ROLLBACK');
    assert.deepEqual(await fs.readFile(failed), older);
    assert.deepEqual(await fs.readFile(saved), original);
    const changed = t.mock.method(fs, 'rename', async (from, to) => {
        await rename(from, to);
        if (to === pending) await fs.writeFile(live, 'another database', {flag:'wx', mode:0o600});
    });
    await assert.rejects(recoverActivation(home), /Database changed during activation/);
    changed.mock.restore();
    assert.equal(await fs.readFile(live, 'utf8'), 'another database');
    assert.deepEqual(await fs.readFile(saved), original);
    await fs.unlink(live);
    assert.equal((await recoverActivation(home)).recovered, 'pre-admission-rollback');
    assert.equal((await recoverActivation(home)).recovered, 'nothing-pending');
    assert.deepEqual(await fs.readFile(live), original);
    c = await openController({installationHome:home});
    try {
        assert.equal(c.inspectConversation(first.conversationId).conversationId, first.conversationId);
        assert.equal(c.inspectConversation(second.conversationId).draft.text, 'Continue tomorrow');
    } finally { await c.close(); }
    await fs.rm(home, {recursive:true, force:true});
});

test('rollback restores a removed installation without admitting or launching its retained binding', async t => {
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig removed installation ')));
    const controller = await openController({installationHome:home});
    controller.createConversation({projectId:null});
    await controller.close();
    const database = path.join(home, 'state/controller.sqlite'), original = await fs.readFile(database);
    const write = (file, value) => fs.writeFile(path.join(home, file), JSON.stringify(value), {mode:0o600});
    const read = async file => JSON.parse(await fs.readFile(path.join(home, file), 'utf8'));
    const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    await fs.mkdir(path.join(home, 'manifests'), {mode:0o700});
    const manifest = async label => {
        const assets = [{kind:'directory', path:label, mode:0o500}];
        const data = {format:1, payloadId:digest(assets), assets};
        await write('manifests/' + data.payloadId + '.json', data);
        return {payloadId:data.payloadId, manifestSha256:digest(data)};
    };
    const previous = {format:1, ...await manifest('retained'), generation:1, previous:null};
    const candidate = {format:1, ...await manifest('candidate'), generation:2, previous:previous.payloadId};
    const removed = {...await read('controller.json'), installation:{format:1, state:'removed'}};
    const originalSha256 = createHash('sha256').update(original).digest('hex');
    const journal = {format:1, id:randomUUID(), phase:'PREPARED', payloadId:candidate.payloadId, oldBinding:previous,
        oldControllerMarker:removed, childProfile:'installation-child/v1', hadDatabase:true, databasePromoted:false, snapshotSha256:null};
    await write('controller.json', removed);
    await write('binding.json', previous);
    for (const phase of ['PREPARED', 'ROLLBACK', 'BOUND']) {
        const id = randomUUID(), directory = path.join(home, 'state', 'activation-' + id);
        if (phase === 'BOUND') {
            await fs.mkdir(directory, {mode:0o700});
            await fs.rename(database, path.join(directory, 'original.sqlite'));
            await fs.writeFile(database, 'uncommitted candidate', {mode:0o600});
            await write('binding.json', candidate);
            await write('controller.json', {...removed, installation:{format:1, state:'active'}});
        }
        await write('activation.json', {...journal, id, phase, databasePromoted:phase === 'BOUND',
            ...phase === 'BOUND' ? {originalSha256, cloneSha256:createHash('sha256').update('uncommitted candidate').digest('hex')} : {}});
        const result = await recoverActivation(home);
        assert.equal(result.previousInstalledHandshake, 'previously-removed');
        assert.equal(result.previousPayload, previous.payloadId);
        assert.deepEqual(await read('controller.json'), removed);
        assert.deepEqual(await read('binding.json'), previous);
        await assert.rejects(fs.stat(path.join(home, 'state/installation-children', id)), {code:'ENOENT'});
        await assert.rejects(openController({installationHome:home}), {code:'INSTALLATION_REMOVED'});
        assert.deepEqual(await fs.readFile(database), original);
        assert.equal((await recoverActivation(home)).recovered, 'nothing-pending');
    }
    for (const invalid of [{oldControllerMarker:{...removed, installation:{state:'removed'}}},
        {oldBinding:{...previous, generation:0}}, {oldBinding:null}]) {
        const entry = {...journal, ...invalid};
        await write('activation.json', entry);
        await assert.rejects(recoverActivation(home), {code:'INSTALLATION_BINDING_INVALID'});
        assert.deepEqual(await read('activation.json'), entry);
        assert.deepEqual(await read('controller.json'), removed);
        assert.deepEqual(await read('binding.json'), previous);
    }
    const active = {...removed, installation:{format:1, state:'active'}};
    const late = {...journal, phase:'ROLLBACK', databasePromoted:true, originalSha256};
    for (const [entry, binding, marker] of [
        [{...late, oldBinding:{...previous, manifestSha256:'d'.repeat(64)}}, candidate, removed],
        [{...late, oldBinding:{...previous, generation:9}}, candidate, removed],
        [{...late, phase:'BOUND'}, previous, removed],
        [late, previous, active],
    ]) {
        await write('controller.json', marker);
        await write('binding.json', binding);
        await write('activation.json', entry);
        await assert.rejects(recoverActivation(home), /manifest changed|differs from activation history/);
        assert.deepEqual(await read('activation.json'), entry);
        assert.deepEqual(await read('controller.json'), marker);
        assert.deepEqual(await read('binding.json'), binding);
        assert.deepEqual(await fs.readFile(database), original);
    }
    for (const oldControllerMarker of [undefined, active]) {
        await write('activation.json', {...journal, id:randomUUID(), oldControllerMarker});
        await assert.rejects(recoverActivation(home), {code:'ENOENT'});
        assert.equal((await read('activation.json')).phase, 'ROLLBACK');
    }
    await fs.rm(home, {recursive:true, force:true});
});
