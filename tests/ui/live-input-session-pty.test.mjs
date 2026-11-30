import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {ApplicationModels} from '../../dist/app/models.js';
import {uiText} from '../../dist/ui/i18n.js';

const execute=promisify(execFile);
const cli=process.env.GITJIG_TEST_CLI_ENTRY??path.resolve('dist/cli/entry.js');
const profiles=[];
for(const locale of ['en','ko'])for(const columns of [40,80])for(const mode of ['steer','follow-up'])for(const late of columns===40?[false,true]:[false])
    profiles.push({locale,columns,mode,late});
for(const locale of ['en','ko'])for(const refuse of [false,true])profiles.push({locale,columns:40,mode:'steer',late:false,setup:true,refuse});
for(const locale of ['en','ko'])for(const duringAck of ['navigator','boundary'])profiles.push({locale,columns:40,mode:'steer',late:false,setup:true,duringAck});
for(const {locale,columns,mode,late,setup=false,refuse=false,duringAck} of profiles)
test(`live ${mode} keeps its session or retained intent · ${locale} · ${columns} · late=${late} · setup=${setup} · refuse=${refuse} · duringAck=${duringAck}`,{timeout:15000},async t=>{
    const root=await temporaryDirectory('live-session-input'),home=path.join(root,'home');
    const file=name=>path.join(root,name),entered=file('provider-entered'),release=file('provider-release'),resolutions=file('resolutions');
    const held=file('input-held'),admit=file('input-release'),joined=file('original-joined');
    const requests=[],sockets=new Set();let passed=false;
    t.after(async()=>{if(passed)await fs.rm(root,{recursive:true,force:true});else t.diagnostic('Retained live-session journey '+root);});
    const server=http.createServer(async(req,res)=>{
        try{
            const parts=[];for await(const part of req)parts.push(part);
            requests.push(JSON.parse(Buffer.concat(parts).toString()));
            assert.ok(requests.length<=2,'Additional input must stay in the original native run');
            res.writeHead(200,{'content-type':'text/event-stream'});
            const chunk=(delta,finish_reason=null)=>({id:'live-session',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason}]});
            res.write('data: '+JSON.stringify(chunk({role:'assistant',content:requests.length===1?'FIRST-PART':'FOLLOWUP-RECEIVED'}))+'\n\n');
            if(requests.length===1){
                await fs.writeFile(entered,'entered');
                while(!res.destroyed&&!await fs.access(release).then(()=>true,()=>false))await new Promise(resolve=>setTimeout(resolve,10));
                if(res.destroyed)return;
            }
            res.write('data: '+JSON.stringify(chunk({},'stop'))+'\n\n');res.end('data: [DONE]\n\n');
        }catch(error){res.destroy(error);}
    });
    server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(async()=>{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));});
    const c=await openController({installationHome:home});let cid;
    try{
        const accounts=ApplicationAccounts.open(c);
        await accounts.configure({providers:{'live-session':{api:'openai-completions',apiKey:'UNUSED',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,models:[{id:'fixture'}]}}});
        if(!setup)await accounts.setDefault('live-session','fixture');
        cid=setup?c.createConversation().conversationId:(await new ApplicationModels(c).newConversation()).conversationId;
        c.setConversationLanguage({conversationId:cid,expectedGeneration:0,expectedRevision:0,replyLanguage:locale});
    }finally{await c.close();}
    const entryModule=relative=>pathToFileURL(path.resolve(path.dirname(cli),'..',relative)).href;
    const extra='KEEP-THIS-DIRECTION',draft='A fresh request still needs its model';
    await fs.writeFile(file('guard.mjs'),`import fs from 'node:fs/promises';
import {ApplicationModels} from ${JSON.stringify(entryModule('app/models.js'))};
import {Controller} from ${JSON.stringify(entryModule('controller/controller.js'))};
const resolve=ApplicationModels.prototype.resolve;
ApplicationModels.prototype.resolve=async function(...args){
 const late=await fs.access(${JSON.stringify(entered)}).then(()=>true,()=>false);
 await fs.appendFile(${JSON.stringify(resolutions)},JSON.stringify({late})+'\\n');
 if(late)throw Error('FRESH-MODEL-UNAVAILABLE');
 return resolve.apply(this,args);
};
${refuse?`const send=Controller.prototype.queueConversationInputWithContext;let refused=false;
Controller.prototype.queueConversationInputWithContext=async function(...args){
 if(!refused&&args[0].text==='Original question'){refused=true;throw Error('SEND-REFUSED');}
 return send.apply(this,args);
};`:''}
${duringAck?`const capture=Controller.prototype.queueConversationInputWithContext;
Controller.prototype.queueConversationInputWithContext=async function(...args){
 if(args[0].text==='Original question'){
  await fs.writeFile(${JSON.stringify(held)},'held');
  while(!await fs.access(${JSON.stringify(admit)}).then(()=>true,()=>false))await new Promise(r=>setTimeout(r,10));
 }
 return capture.apply(this,args);
};`:''}
${late?`const queue=Controller.prototype.queueConversationInputWithContext;
Controller.prototype.queueConversationInputWithContext=async function(...args){
 if(args[0].text===${JSON.stringify(extra)}){
  await fs.writeFile(${JSON.stringify(held)},'held');
  while(!await fs.access(${JSON.stringify(admit)}).then(()=>true,()=>false))await new Promise(r=>setTimeout(r,10));
 }
 return queue.apply(this,args);
};
const run=Controller.prototype.runConversation;
Controller.prototype.runConversation=async function(...args){
 const result=await run.apply(this,args);setImmediate(()=>{void fs.writeFile(${JSON.stringify(joined)},'joined');});return result;
};`:''}\n`);
    const text=key=>uiText(locale,key);
    const kept=uiText(locale,'requestSetup.kept',{submit:'Enter'}).split(' · ')[0];
    const boundary=uiText(locale,'navigation.parentUnavailable',{key:'Ctrl+G'}).split('. ')[0];
    const unreceived=['works','runs','conversation_inputs'].map(table=>({sql:'SELECT COUNT(*) FROM '+table,rows:[[0]]}));
    const oneRun=[{sql:'SELECT COUNT(*) FROM runs',rows:[[1]]}];
    const steps=[
        {wait:'Ctrl+G',send:'Original question\r'},
        ...setup?[
        {wait:text('ready.modelNext').slice(0,18),queries:unreceived,send:'\r'},
        {wait:text('model.title'),queries:unreceived,send:'live-session/fixture\r'},
        {wait:kept,frame:{editorFocused:true,draft:'Original question'},queries:unreceived,send:'\r'},
        ...refuse?[{wait:'SEND-REFUSED',frame:{editorFocused:true,draft:'Original question',contains:[kept]},queries:unreceived,send:'\r'}]:[],
        ]:[],
        ...duringAck?[
        {wait:'',frame:{editorFocused:true,draft:'Original question'},waitFiles:[{path:held,value:'held'}],send:duringAck==='navigator'?'\x1bOQ':'\x1b[1;2A'},
        ...duringAck==='navigator'?[
        {wait:text('navigation.title'),frame:{editorFocused:false,draft:'Original question'},queries:unreceived,releaseFile:admit,send:''},
        {wait:'',frame:{editorFocused:false,draft:''},waitFiles:[{path:entered,value:'entered'}],queries:oneRun,send:'\x1b'},
        ]:[{wait:boundary,frame:{editorFocused:true,draft:'Original question'},queries:unreceived,releaseFile:admit,send:''}],
        ]:[],
        {wait:'FIRST-PART',frame:{editorFocused:true,draft:'',excludes:[kept],...duringAck==='boundary'?{contains:[boundary]}:{}},waitFiles:[{path:entered,value:'entered'}],send:extra+(mode==='follow-up'?'\x1b\r':'\r')},
        ...late?[
        {wait:'',frame:{editorFocused:true,draft:extra},waitFiles:[{path:held,value:'held'}],releaseFile:release,send:''},
        {wait:'',frame:{editorFocused:true,draft:extra},waitFiles:[{path:joined,value:'joined'}],queries:oneRun,releaseFile:admit,send:''},
        {wait:text('input.receivedReview').split(' · ')[0],frame:{editorFocused:true,draft:''},queries:[...oneRun,
            {sql:'SELECT state,mode FROM conversation_inputs WHERE text=?',params:[extra],rows:[['QUEUED',mode]]}],send:draft},
        {wait:draft.slice(0,15),frame:{editorFocused:true,draft},queries:oneRun,send:'\x07q'},
        ]:[{wait:'',frame:{editorFocused:true,draft:''},queries:[...oneRun,
            {sql:'SELECT state,mode FROM conversation_inputs WHERE text=?',params:[extra],rows:[['NATIVE_PENDING',mode]]}],releaseFile:release,send:''},
        {wait:'FOLLOWUP-RECEIVED',queries:[...oneRun,{sql:'SELECT state FROM conversation_inputs WHERE text=?',params:[extra],rows:[['CONSUMED']]}],send:''},
        {wait:'',frame:{editorFocused:true,draft:'',contains:[text('response.delivered')]},queries:[...oneRun,{sql:'SELECT phase FROM runs',rows:[['SETTLED']]}],send:draft+'\r'},
        {wait:'FRESH-MODEL-UNAVAILABLE',frame:{editorFocused:true,draft},queries:[...oneRun,
            {sql:'SELECT COUNT(*) FROM conversation_inputs',rows:[[2]]}],send:'\x07q'},
        ],
    ];
    const config=file('journey.json');
    await fs.writeFile(config,JSON.stringify({command:[process.execPath,'--import',file('guard.mjs'),'--import',path.resolve('tests/ui/inspection-pty-observer.mjs'),cli,'conversation','ui','--home',home,'--conversation',cid],
        env:{HOME:root,GITJIG_HOME:home,TMPDIR:path.join(home,'artifacts'),PATH:path.dirname(process.execPath)+':/usr/bin:/bin',TERM:'xterm-256color',
            LANG:'C.UTF-8',NODE_OPTIONS:'',NODE_PATH:'',GITJIG_RESULT_OBSERVATION:file('frame')},
        steps,columns,rows:24,timeoutSeconds:9,noForceKill:true,releaseFilesOnFailure:[release,admit],database:path.join(home,'state/controller.sqlite'),
        observation:file('frame'),output:file('terminal')}));
    const result=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',config],{timeout:12500,maxBuffer:2**20})).stdout);
    assert.deepEqual([result.exitCode,result.stages,result.terminalRestored],[0,steps.length,true]);
    assert.equal(requests.length,late?1:2);
    if(!late)assert.ok(requests[1].messages.some(message=>message.role==='user'&&JSON.stringify(message.content).includes(extra)));
    const resolved=(await fs.readFile(resolutions,'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(resolved.filter(item=>item.late).length,late?0:1,'Only the separately submitted fresh request resolves again');
    const reopened=await openController({installationHome:home});
    try{
        assert.equal(reopened.inspectConversation(cid).draft.text,draft);
        assert.deepEqual(reopened.store.all('SELECT phase FROM runs').map(row=>row.phase),['SETTLED']);
        assert.equal(reopened.store.one('SELECT state FROM conversation_inputs WHERE text=?',extra).state,late?'QUEUED':'CONSUMED');
        const budget=reopened.store.one("SELECT consumed,reserved FROM budgets WHERE kind='execution' AND lineage=(SELECT lineage FROM works WHERE id=(SELECT work FROM runs))");
        assert.deepEqual([budget.consumed,budget.reserved],[1,0]);
        if(!late&&mode==='steer')reopened.createConversation();
    }finally{await reopened.close();}
    if(!late&&mode==='steer'){
        const cold=JSON.parse(await fs.readFile(config,'utf8'));
        cold.output=file('reopened-terminal');
        cold.steps=[{wait:'',frame:{editorFocused:true,draft,contains:[text('pane.input')+' · Original question','FOLLOWUP-RECEIVED'],
            excludes:['Original question #'+cid.slice(0,8)]},queries:[...oneRun,{sql:'SELECT COUNT(*) FROM conversation_inputs',rows:[[2]]}],send:'\x07q'}];
        const coldConfig=file('reopened.json');await fs.writeFile(coldConfig,JSON.stringify(cold));
        const receipt=JSON.parse((await execute('/usr/bin/python3',['tests/cli/fork-ui-pty.py',coldConfig],{timeout:12500,maxBuffer:2**20})).stdout);
        assert.deepEqual([receipt.exitCode,receipt.stages,receipt.terminalRestored],[0,1,true]);
        assert.equal(requests.length,2,'Reopening the retained conversation starts no request');
    }
    if(process.env.GITJIG_UI_EVIDENCE_ROOT){
        const destination=path.join(process.env.GITJIG_UI_EVIDENCE_ROOT,`${locale}-${columns}-${mode}-${late}`);
        await fs.mkdir(destination,{recursive:true});
        for(const name of await fs.readdir(root))if(name.startsWith('terminal.')||name.startsWith('reopened-terminal.')||name==='frame')await fs.copyFile(file(name),path.join(destination,name));
    }
    passed=true;
});
