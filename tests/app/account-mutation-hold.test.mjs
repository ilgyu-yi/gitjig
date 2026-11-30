import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {ControllerError} from '../../dist/controller/types.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

async function world(t) {
    const root=await temporaryDirectory('account-admission'),home=path.join(root,'home');
    const controller=await openController({installationHome:home}),accounts=ApplicationAccounts.open(controller);
    t.after(async()=>{await controller.close();await fs.rm(root,{recursive:true,force:true});});
    return {controller,accounts};
}

test('an account admission hold identifies its cause before any credential prompt or write',async t=>{
    const {controller:c,accounts}=await world(t),cid=c.createConversation().conversationId;
    const input=await c.queueConversationInput({conversationId:cid,expectedGeneration:0,text:'Preserve the original request',mode:'idle'});
    const before=c.inspectConversationInputs(cid);
    await assert.rejects(accounts.login('openai','api_key',{signal:new AbortController().signal,
        prompt:async()=>assert.fail('Held account setup requested a secret'),notify:()=>assert.fail('Held setup started authentication')}),
        error=>error instanceof ControllerError&&error.code==='APPLICATION_MUTATION_HELD'&&error.message.includes(cid));
    assert.deepEqual(c.inspectConversationInputs(cid),before);
    assert.ok((await accounts.status()).every(account=>account.stored===null));
    assert.equal(c.store.one('SELECT COUNT(*) n FROM runs').n,0);
    assert.equal(c.inspectConversationInputs(cid)[0].inputId,input.inputId);
});

test('the original post-registration admission preserves only its typed hold',async t=>{
    const {controller:c,accounts}=await world(t),original=c.assertApplicationMutationAllowed.bind(c);
    const hold=new ControllerError('APPLICATION_MUTATION_HELD','Controlled final account admission hold','Review original activity');
    let calls=0;
    c.assertApplicationMutationAllowed=()=>{original();if(++calls===3)throw hold;};
    await assert.rejects(accounts.login('openai','api_key',{signal:new AbortController().signal,
        prompt:async()=>assert.fail('Final admission hold requested a secret'),notify(){}}),error=>error===hold);
    assert.equal(calls,3);
    assert.ok((await accounts.status()).every(account=>account.stored===null));
    assert.equal(c.store.one('SELECT COUNT(*) n FROM runs').n,0);
});

test('an incidental hold does not relabel an actual authentication failure',async t=>{
    const {controller:c,accounts}=await world(t),original=c.inspectApplicationMutationBlocker.bind(c);
    let failed=false,prompts=0;
    c.inspectApplicationMutationBlocker=()=>failed?{kind:'governed-operation'}:original();
    await assert.rejects(accounts.login('openai','api_key',{signal:new AbortController().signal,
        prompt:async()=>{prompts++;failed=true;throw Error('Controlled authentication failure');},notify(){}}),
        error=>!(error instanceof ControllerError)&&error.message==='Account operation failed; inspect application account state before retrying');
    assert.equal(prompts,1);assert.ok((await accounts.status()).every(account=>account.stored===null));
});
