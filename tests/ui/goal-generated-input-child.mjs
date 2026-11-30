import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {selectControllerModel} from '../../dist/cli/selected-model.js';
import {startConversationUI} from '../../dist/ui/index.js';
import {wireResponse} from '../pi/provider-wire-fixture.mjs';

const config = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
const home = path.join(config.root, 'home');
const authPath = path.join(config.root, 'auth.json');
const profile = path.join(config.root, 'model.json');
const key = 'DUMMY-GENERATED-GOAL-INPUT';
if (!config.reopen) {
    await fs.writeFile(authPath, JSON.stringify({openrouter:{type:'api_key',key}}), {mode:0o600});
    await fs.writeFile(profile, JSON.stringify({provider:'openrouter',modelId:'openai/gpt-4.1-mini',
        native:{kind:'pi-stored',credentialType:'api_key',authPath}}), {mode:0o600});
}

const controller = await openController({installationHome:home});
process.env.TMPDIR = path.join(home, 'artifacts');
try {
    const id = config.reopen ?? controller.createConversation().conversationId;
    if (!config.reopen)
        controller.setConversationLanguage({conversationId:id,expectedGeneration:0,expectedRevision:0,replyLanguage:config.locale});
    const model = await selectControllerModel(profile, controller);
    const calls = [];
    const progress = (disposition, nextAction) => ({tool:{name:'goal_progress',arguments:{disposition,
        plan:'Honor the retained owner objective',nextAction,reason:'Based on the current goal evidence',resultIds:[]}}});
    const responses = [
        {text:config.ordinaryReply},
        progress('continue', 'Continue checking the choices'),
        {text:config.continueReply},
        progress('need-owner', config.question),
        {text:config.question},
    ];
    function userText(content) {
        return typeof content === 'string' ? content : content.filter(part => part.type === 'text').map(part => part.text).join('');
    }
    globalThis.fetch = async (url, init) => {
        assert.equal(String(url), 'https://openrouter.ai/api/v1/chat/completions');
        assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + key);
        const body = JSON.parse(init.body);
        const goal = (body.tools ?? []).some(tool => tool.function.name === 'goal_progress');
        const user = body.messages.filter(message => message.role === 'user').map(message => userText(message.content));
        calls.push({goal,user});
        assert.equal(config.reopen, undefined, 'Cold inspection must never request a model');
        assert.equal(goal, calls.length > 1, 'Only the initial owner message runs as an ordinary turn');
        const response = responses[calls.length - 1];
        assert.ok(response, 'Unexpected model request');
        const wire = wireResponse('openai-completions',body.model,response);
        return new Response((await wire.text()).replaceAll('call_owned','goal_call_' + calls.length), {headers:wire.headers});
    };

    await startConversationUI({controller,model,conversationId:id,restoreView:!!config.reopen});
    const goal = controller.conversationGoal(id);
    const {sessionManager} = await controller.getConversationHistory(id);
    const messages = sessionManager.getBranch().filter(entry => entry.type === 'message' && entry.message.role === 'user')
        .map(entry => ({id:entry.id,text:userText(entry.message.content)}));
    const sources = controller.store.all(`SELECT a.ordinal,i.id,i.state,i.text,s.raw,s.origin
        FROM goal_attempts a JOIN conversation_inputs i ON i.id=a.input JOIN sources s ON s.id=i.source
        WHERE a.goal=? ORDER BY a.ordinal`,goal.goalId);
    const view = controller.inspectConversation(id);
    await fs.writeFile(config.receipt, JSON.stringify({id,goalId:goal.goalId,state:goal.state,attempts:goal.startedAttempts,
        draft:view.draft,session:sessionManager.getSessionId(),messages,sources,calls,
        runs:controller.store.all('SELECT id,phase,reservation FROM runs ORDER BY rowid')}), {mode:0o600});
} finally {
    await controller.close();
}
