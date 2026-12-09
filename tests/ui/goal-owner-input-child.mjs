import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {openController} from '../../dist/controller/index.js';
import {startConversationUI} from '../../dist/ui/index.js';
import {selectControllerModel} from '../../dist/cli/selected-model.js';
import {wireResponse} from '../pi/provider-wire-fixture.mjs';

const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),home=path.join(cfg.root,'home');
const authPath=path.join(cfg.root,'auth.json'),profile=path.join(cfg.root,'model.json');
fs.writeFileSync(authPath,JSON.stringify({openrouter:{type:'api_key',key:'DUMMY-GOAL-ANSWER'}}),{mode:0o600});
fs.writeFileSync(profile,JSON.stringify({provider:'openrouter',modelId:'openai/gpt-4.1-mini',native:{kind:'pi-stored',credentialType:'api_key',authPath}}),{mode:0o600});
const c=await openController({installationHome:home});process.env.TMPDIR=path.join(home,'artifacts');
const cid=c.createConversation().conversationId,g=c.createGoal({endpoint:'response',conversationId:cid,objective:'Choose dark or light',criteria:['Retain the owner design choice'],turnLimit:cfg.exhausted?1:8});
c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:cfg.locale});
const model=await selectControllerModel(profile,c),calls=[];
let workLimited=false;
const save=()=>{
    const v=c.inspectConversation(cid),goal=c.inspectGoal(g.goalId);
    if(cfg.workExhausted&&!workLimited&&goal.state==='WAITING_INPUT'){
        c.store.run("UPDATE budgets SET lim=consumed WHERE lineage=(SELECT lineage FROM works WHERE id=?) AND kind='execution'",v.workId);
        workLimited=true;
    }
    const state={cid,goalId:g.goalId,state:goal.state,attempts:goal.startedAttempts,pending:c.pendingGoalInput(g.goalId),calls,
        draft:v.draft.text,runs:c.store.all('SELECT id,phase FROM runs ORDER BY rowid'),
        answer:c.store.one("SELECT id,state FROM conversation_inputs WHERE conversation=? AND text='PICK-DARK'",cid),
        resume:goal.events.filter(event=>event.kind==='owner-resume').at(-1)?.data};
    fs.writeFileSync(cfg.state+'.next',JSON.stringify(state));fs.renameSync(cfg.state+'.next',cfg.state);
    if(c.inspectGoalOwnerInput(cid))fs.writeFileSync(cfg.ready,'ready');
};
globalThis.fetch=async(url,init)=>{
    assert.equal(String(url),'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(new Headers(init.headers).get('authorization'),'Bearer DUMMY-GOAL-ANSWER');
    const body=JSON.parse(init.body),goal=body.tools.some(tool=>tool.function.name==='goal_progress');
    assert.equal(goal,true,'An owner goal answer must never start an ordinary response');
    calls.push({goal,answer:body.messages.some(message=>message.role==='user'&&JSON.stringify(message.content).includes('PICK-DARK'))});save();
    const progress=disposition=>({tool:{name:'goal_progress',arguments:{disposition,plan:'Use the owner design',nextAction:'Wait for the selected design',reason:'Owner design decision',resultIds:[]}}});
    const response=[progress('need-owner'),{text:'CHOOSE-DARK-OR-LIGHT?'},progress('wait-external'),{text:'ANSWER-RETAINED-IN-GOAL'}][calls.length-1];
    assert.ok(response,'Unexpected goal request');return wireResponse('openai-completions',body.model,response);
};
const off=c.subscribeGoals(save),timer=setInterval(save,20);
try{save();await startConversationUI({controller:c,model,conversationId:cid});save();}
finally{clearInterval(timer);off();await c.close();}
