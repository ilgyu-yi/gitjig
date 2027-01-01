import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
const root=await fs.realpath(await fs.mkdtemp(path.join(tmpdir(),'native-ui-')));
const stateRoot=path.join(root,'state'),artifactRoot=path.join(root,'artifacts'),workRoot=path.join(root,'work');
for(const p of [stateRoot,artifactRoot,workRoot])await fs.mkdir(p,{mode:0o700});process.env.TMPDIR=artifactRoot;
const sdk=await import('@earendil-works/pi-coding-agent');sdk.initTheme('dark',false);
const tui=await import('@earendil-works/pi-tui');
const {createAssistantMessageEventStream}=await import('@earendil-works/pi-ai/compat');
const {initializePiHost,createPiSession}=await import('../../dist/pi/index.js');
const {createNativeEditorFactory}=await import('../../dist/ui/native-editor.js');
const {NativePane}=await import('../../dist/ui/native-pane.js');
const {nativeMessageGroups}=await import('../../dist/ui/native-messages.js');
const {uiText}=await import('../../dist/ui/i18n.js');
const {NativeDialogs}=await import('../../dist/ui/native-dialogs.js');
const {openController}=await import('../../dist/controller/index.js');
const {coordinationNoticeContent,coordinationNoticeType,writeNotice}=await import('../../dist/controller/conversation-results.js');
const terminal={columns:100,rows:24,kittyProtocolActive:false,start(){},stop(){},async drainInput(){},write(){},moveBy(){},hideCursor(){},showCursor(){},clearLine(){},clearFromCursor(){},clearScreen(){},setTitle(){},setProgress(){},setProgramStatus(){}};
const screen=new tui.TuiAltScreen(terminal,true),editors=createNativeEditorFactory();
const host=await initializePiHost({stateRoot,artifactRoot});
const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
let serial=0;
const ops={workspaceRoot:workRoot,validatePath:p=>path.resolve(workRoot,p),async exec(){throw Error('unused');},async readFile(){throw Error('unused');},async access(){throw Error('unused');},async writeFile(){throw Error('unused');},async mkdir(){throw Error('unused');}};
function model(steps,onProvider=()=>{}){let i=0;return {provider:'native-ui-fixture-'+(++serial),modelId:'fixture',definition:{api:'fixture-api',baseUrl:'http://unused.invalid',apiKey:'fixture-only',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:32000,maxTokens:1000}],streamSimple(selected,context){onProvider(context);const stream=createAssistantMessageEventStream();const step=steps[i++];queueMicrotask(()=>{const msg={role:'assistant',content:step?[{type:'toolCall',id:'call-'+i,name:step.name,arguments:step.args}]:[{type:'text',text:'Actual native response'}],api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:step?'toolUse':'stop',timestamp:Date.now()};stream.push({type:'done',reason:msg.stopReason,message:msg});stream.end(msg);});return stream;}}};}
async function native(extra={}){return createPiSession({host,operations:ops,model:model([]),systemPrompt:'Native UI fixture, no live calls.',maxReadBytes:1024,...extra});}

test('native panes retain editor/cursor and render actual SDK history without another transcript',async()=>{
 const pi=await native(),a=new NativePane('C-a',screen,editors),b=new NativePane('C-b',screen,editors);
 try{a.attach(pi.session,pi.sessionManager);a.editor.handleInput('draft-A');a.editor.handleInput('\x1b[D');const cursor=a.editor.getCursor();b.editor.handleInput('draft-B');screen.setLayoutRoot(b.layout);screen.setFocus(b.editor);screen.render(100);screen.setLayoutRoot(a.layout);screen.setFocus(a.editor);assert.equal(a.editor.getText(),'draft-A');assert.deepEqual(a.editor.getCursor(),cursor);
 await pi.session.prompt('Actual owner history source');a.refresh();const lines=a.body.render(100).join('\n');assert.match(lines,/Actual owner history source/);assert.match(lines,/Actual native response/);assert.ok(pi.sessionManager.getBranch().some(entry=>entry.type==='message'));assert.equal(a.editor.getText(),'draft-A');
 }finally{a.dispose();b.dispose();await pi.session.abort();pi.session.dispose();}
});
test('actual native tool events reach only their pane activity without replacing editable drafts',async()=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const pi=await native({operations:{...ops,async access(){},async readFile(){entered.resolve();await release.promise;return Buffer.from('Owned tool output');}},model:model([{name:'read',args:{path:'owned.txt'}}])});
 const pane=new NativePane('C-tool',screen,editors),other=new NativePane('C-other',screen,editors);
 let prompt;
 try{
  pane.attach(pi.session,pi.sessionManager);pane.activity.update('RUNNING');other.activity.update('QUEUED');pane.editor.setText('Editable during actual tool');
  prompt=pi.session.prompt('Read the owned file');await entered.promise;
  assert.match(tui.stripTerminalSequences(pane.activity.render(100).join('\n')),/Running tool: read/);
  assert.match(tui.stripTerminalSequences(other.activity.render(100).join('\n')),/Request received · waiting to start/);
  pane.status.setText('TOOL_STATUS_VISIBLE');screen.setLayoutRoot(pane.layout);
  for(const width of [40,100]){const frame=screen.render(width).join('\n');assert.match(frame,/Running tool: read/);assert.match(frame,/Editable during actual tool/);}
  release.resolve();await prompt;
  assert.doesNotMatch(pane.body.render(100).join('\n'),/Owned tool output/);
  pane.editor.handleInput('\x0f');
  assert.match(pane.body.render(100).join('\n'),/Owned tool output/);assert.equal(pane.editor.getText(),'Editable during actual tool');
 }finally{release.resolve();await prompt?.catch(()=>{});pane.dispose();other.dispose();await pi.closeOwned();}
});
test('native runtime language sections remain in model context without unsupported-message noise in the pane', async () => {
 const policy='Working records use English; human replies use Korean.';
 let received=false;
 const pi=await native({requestLanguagePolicy:()=>policy,model:model([],context=>{
  assert.ok(context.messages.some(message=>message.role==='system'&&message.sections?.['gitjig-language']===policy));received=true;
 })});
 const pane=new NativePane('C-system-context',screen,editors);
 try{
  pane.attach(pi.session,pi.sessionManager);
  await pi.session.prompt('처음 입력한 요청');
  assert.equal(received,true);
  assert.ok(pi.session.messages.some(message=>message.role==='system'));
  const retained=JSON.stringify(pi.session.messages);
  const groups=nativeMessageGroups(pi.session.messages,screen,workRoot).groups;
  assert.equal(groups.length,pi.session.messages.length);
  for(let i=0;i<groups.length;i++)if(pi.session.messages[i].role==='system')assert.deepEqual(groups[i].render(100),[]);
  pane.refresh();
  const rendered=pane.body.render(100).join('\n');
  assert.match(rendered,/처음 입력한 요청/);assert.match(rendered,/Actual native response/);
  assert.doesNotMatch(rendered,/Native message type unavailable|Working records use English|Model response/);
  assert.equal(JSON.stringify(pi.session.messages),retained);
 }finally{pane.dispose();await pi.closeOwned();}
});
test('native history identifies verified task links separately from ordinary relationship changes', async () => {
    const c = await openController({installationHome:path.join(root,'linked-home')}), pi = await native();
    const parent = c.createConversation().conversationId, peer = c.createConversation().conversationId;
    const pane = new NativePane(parent,screen,editors,undefined,
        (details,content)=>c.inspectCoordinationNoticePresentation(parent,details,content));
    try {
        // Controlled launch record only. Link the role through the actual allocation path.
        const s = c.store;
        s.run('INSERT INTO sources VALUES(?,?,?,?)','source',parent,'{}','Original intent');
        s.run('INSERT INTO works(id,source,lineage,state,epoch,generation,data) VALUES(?,?,?,?,?,?,?)',
            'work','source','work','ACTIVE',1,1,JSON.stringify({kind:'governed-change',conversation:parent}));
        s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)','run','work',1,1,'SETTLED','not-read','consumed','{}');
        s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)','launch','work','run','implementer',1,'UNUSABLE','none','{}');
        const role = c.interactionCore.allocateRole({workId:'work',runId:'run',launchId:'launch',role:'implementer'});
        c.setConversationParent({childId:peer,parentId:parent,expectedRevision:0});
        c.setConversationParent({childId:role.conversationId,parentId:peer,expectedRevision:1});
        const original = c.inspectNotifications(parent), notices = c.inspectNotifications(parent,{presentRoles:true});
        assert.deepEqual(notices.map(n=>n.linkedRole),['implementer',undefined,undefined]);
        assert.equal(c.unreadNotificationCount(parent),3);
        pane.attach(pi.session,pi.sessionManager);
        for (const {id,state,unavailable,...notice} of original) {
            await pi.session.sendCustomMessage({customType:coordinationNoticeType,
                content:coordinationNoticeContent(id,notice),details:{noticeId:id,eventKey:notice.eventKey},display:true},{triggerTurn:false});
        }
        const history = JSON.stringify(pi.sessionManager.getBranch());
        for (const locale of ['en','ko']) {
            pane.setLocale(locale);
            pane.refresh();
            const lines = pane.body.render(120).map(line=>line.trimEnd());
            const expected = notices.map((notice,index)=>uiText(locale,index ? 'notice.timelineParent' : 'notice.roleLinked',
                {id:notice.id.slice(-6),role:uiText(locale,'model.roleName.implementer')}));
            assert.deepEqual(lines,expected);
        }
        assert.deepEqual(c.inspectNotifications(parent),original);
        assert.equal(JSON.stringify(pi.sessionManager.getBranch()),history);
        const {noticePriority} = await import('../../dist/ui/notice-result.js');
        const direction = writeNotice(s,parent,{kind:'owner-direction-changed',eventKey:'direction',conversationId:peer});
        const result = writeNotice(s,parent,{kind:'result-ready',eventKey:'result',conversationId:peer,resultId:'result',assignmentId:null});
        const choices = c.inspectNotifications(parent,{unreadOnly:true,presentRoles:true});
        assert.deepEqual(choices.sort((a,b)=>noticePriority(a)-noticePriority(b)).map(row=>row.id),
            [direction,result,original[1].id,original[2].id,original[0].id]);
        s.run("UPDATE conversation_inputs SET data='{}' WHERE id=?",role.initialInputId);
        assert.equal(c.inspectNotifications(parent,{presentRoles:true})[0].linkedRole,undefined);
        pane.setHistory(pi.sessionManager);
        assert.deepEqual(pane.body.render(120).map(line=>line.trimEnd()),
            notices.map(notice=>uiText('ko','notice.timelineParent',{id:notice.id.slice(-6)})));
        c.acknowledgeNotification({conversationId:parent,notificationId:original[1].id});
        assert.equal(c.unreadNotificationCount(parent),4);
        assert.equal(c.unreadNotificationCount(peer),1);
    } finally { pane.dispose(); await pi.closeOwned(); await c.close(); }
});
test('native pane renders exact recipient notices compactly without changing history or acknowledgement', async () => {
 const c=await openController({installationHome:path.join(root,'notice-home')}),pi=await native();
 const cid=c.createConversation().conversationId,peer=c.createConversation().conversationId;
 const original={kind:'result-ready',eventKey:'result-original',conversationId:peer,resultId:'TEST_RECEIVER_RESULT'};
 const peerRecord={kind:'parent-changed',eventKey:'peer-original',conversationId:cid,marker:'PEER_RAW_NOTICE'};
 const noticeId=c.store.tx(()=>writeNotice(c.store,cid,original)),peerId=c.store.tx(()=>writeNotice(c.store,peer,peerRecord));
 const originalContent=coordinationNoticeContent(noticeId,original);
 let lookups=0;
 const pane=new NativePane(cid,screen,editors,undefined,(details,content)=>{
  lookups++;
  return c.inspectCoordinationNoticePresentation(cid,details,content);
 });
 try{
  pane.attach(pi.session,pi.sessionManager);
  await pi.session.prompt('Actual owner message next to notices');
  const send=(customType,content,details,display=true)=>pi.session.sendCustomMessage({customType,content,details,display},{triggerTurn:false});
  await send(coordinationNoticeType,originalContent,{noticeId,eventKey:original.eventKey});
  await send(coordinationNoticeType,coordinationNoticeContent(peerId,peerRecord),{noticeId:peerId,eventKey:peerRecord.eventKey});
  await send(coordinationNoticeType,'CHANGED_NOTICE_CONTENT',{noticeId,eventKey:original.eventKey});
  await send('extension.activity','UNRELATED_CUSTOM_MESSAGE',undefined);
  await send(coordinationNoticeType,'HIDDEN_CUSTOM_MESSAGE',{noticeId,eventKey:original.eventKey},false);
  const messages=JSON.stringify(pi.session.messages),history=JSON.stringify(pi.sessionManager.getBranch()),outbox=c.inspectNotifications(cid);
  pane.refresh();
  const english=pane.body.render(120).join('\n');
  assert.match(english,/Related conversation result recorded/);
  assert.doesNotMatch(english,/TEST_RECEIVER_RESULT|HIDDEN_CUSTOM_MESSAGE/);
  assert.match(english,/PEER_RAW_NOTICE/);assert.match(english,/CHANGED_NOTICE_CONTENT/);assert.match(english,/UNRELATED_CUSTOM_MESSAGE/);
  const before=lookups;
  pane.setLocale('ko');
  assert.match(pane.body.render(120).join('\n'),/관련 대화 결과 기록됨/);
  assert.equal(lookups,before);
  assert.equal(JSON.stringify(pi.session.messages),messages);
  assert.equal(JSON.stringify(pi.sessionManager.getBranch()),history);
  assert.deepEqual(c.inspectNotifications(cid),outbox);
  const live=pi.session.messages.find(message=>message.role==='custom'&&message.content===originalContent);
  live.details.eventKey='wrong';
  pane.refresh();
  assert.match(pane.body.render(120).join('\n'),/TEST_RECEIVER_RESULT/);
  assert.doesNotMatch(pane.body.render(120).join('\n'),/관련 대화 결과 기록됨/);
 }finally{pane.dispose();await pi.closeOwned();await c.close();}
});
test('long native history keeps status, editable draft and footer visible after attach-sized resizes', {timeout:5000}, async()=>{
 const pi=await native(), viewport={...terminal,columns:120,rows:32};
 const localScreen=new tui.TuiAltScreen(viewport,true),pane=new NativePane('C-viewport',localScreen,createNativeEditorFactory());
 try{
  await pi.session.prompt('Owned retained history '+('scroll and compaction context '.repeat(1000)));
  pane.attach(pi.session,pi.sessionManager);pane.status.setText('STATUS_VISIBLE');pane.editor.setText('DRAFT_VISIBLE');
  const footer=new tui.Text('FOOTER_VISIBLE F2 switch F4 split',0,0);
  localScreen.setLayoutRoot(new tui.VStack([{component:pane.layout,grow:1,minSize:1},{component:footer,basis:'auto'}]));
  localScreen.setFocus(pane.editor);localScreen.start();
  for(const [columns,rows] of [[120,32],[207,46],[40,24],[100,32]]){
   viewport.columns=columns;viewport.rows=rows;localScreen.requestRender(true);
   const deadline=Date.now()+1000;
   while(localScreen.getScreenLines().length!==rows && Date.now()<deadline)await new Promise(resolve=>setImmediate(resolve));
   const frame=localScreen.getScreenLines(),text=frame.join('\n');
   assert.equal(frame.length,rows,'Actual fullscreen frame remains bounded');
   for(const marker of ['STATUS_VISIBLE','DRAFT_VISIBLE','FOOTER_VISIBLE'])assert.ok(text.includes(marker),marker+' missing at '+columns+'x'+rows);
   assert.equal(pane.editor.getText(),'DRAFT_VISIBLE');assert.ok(pane.scroll.viewportHeight>0);
  }
 }finally{localScreen.stop();pane.dispose();await pi.session.abort();pi.session.dispose();}
});
test('native long-history entry anchors survive width change and per-conversation restoration',async()=>{
 const pi=await native(),a=new NativePane('C-long',screen,editors),b=new NativePane('C-other',screen,editors);
 try{
  for(let i=0;i<6;i++)await pi.session.prompt('Actual history turn '+i+' '+('long native text '.repeat(100)));
  a.attach(pi.session,pi.sessionManager);screen.setLayoutRoot(a.layout);screen.render(100);
  const entry=pi.sessionManager.getBranch().filter(row=>row.type==='message'&&row.message.role==='user')[2].id;
  a.restoreScroll({entryId:entry,offset:2,followEnd:false});screen.render(100);const anchor=a.scrollAnchor();assert.equal(anchor.entryId,entry);assert.equal(anchor.followEnd,false);
  screen.setLayoutRoot(b.layout);screen.render(40);screen.setLayoutRoot(a.layout);screen.render(40);
  const restored=a.scrollAnchor();assert.equal(restored.entryId,anchor.entryId);assert.equal(restored.offset,anchor.offset);assert.equal(restored.followEnd,false);
  a.editor.handleInput('Protected draft');const cursor=a.editor.getCursor();screen.render(100);assert.equal(a.editor.getText(),'Protected draft');assert.deepEqual(a.editor.getCursor(),cursor);
 }finally{a.dispose();b.dispose();await pi.session.abort();pi.session.dispose();}
});
test('native dialog honors a long requested timeout without answering or losing cancellation', async t => {
    const pi = await native(), editor = editors(screen);
    const dialogs = new NativeDialogs(screen, editors.bindings, () => {});
    try {
        const context = dialogs.context(pi.session.extensionRunner.getUIContext(), editor, () => {}, () => () => {});
        const timer = t.mock.method(globalThis, 'setTimeout');
        for (const timeout of [800, 3600000, 2147483647]) {
            const owner = new AbortController();
            const pending = context.input('Owner answer', '', {signal:owner.signal, timeout});
            assert.equal(timer.mock.calls.at(-1).arguments[1], timeout);
            owner.abort();
            assert.equal(await pending, undefined);
            assert.deepEqual(dialogs.requestIds, []);
        }
    } finally {
        dialogs.dispose();
        await pi.session.abort();
        pi.session.dispose();
    }
});
test('native dialogs queue without answering, resolve from actual native component and cancel boundedly',async()=>{
 const pi=await native(),editor=editors(screen);let changes=0;const dialogs=new NativeDialogs(screen,editors.bindings,()=>changes++);
 try{const context=dialogs.context(pi.session.extensionRunner.getUIContext(),editor,()=>{},()=>()=>{});const prepare=pi.session.agent.prepareRequest,finish=pi.session.agent.finishTurn;pi.session.extensionRunner.setUIContext(context,'tui');assert.equal(pi.session.extensionRunner.createContext().mode,'tui');assert.equal(pi.session.agent.prepareRequest,prepare);assert.equal(pi.session.agent.finishTurn,finish);let answered=false;const selected=context.select('Hidden child question',['One','Two']).then(value=>{answered=true;return value;});await Promise.resolve();await Promise.resolve();assert.equal(answered,false);assert.equal(dialogs.requestIds.length,1);assert.equal(dialogs.component.constructor.name,'ExtensionSelectorComponent');dialogs.component.handleInput('\r');assert.equal(await selected,'One');assert.equal(dialogs.requestIds.length,0);
 const cancelled=context.confirm('Do operation','Actual question');await Promise.resolve();await Promise.resolve();dialogs.component.handleInput('\x1b');assert.equal(await cancelled,false);
 const abort=new AbortController();const pending=context.input('Exact child','value',{signal:abort.signal});abort.abort();assert.equal(await pending,undefined);assert.equal(dialogs.requestIds.length,0);assert.ok(changes>=6);
 }finally{dialogs.dispose();await pi.session.abort();pi.session.dispose();}
});
test('finite installed coordination tools use actual native dispatch and compose WAIT after queue reconciliation',async()=>{
 let pi,calls=0;const retained=[];const callbacks={status:()=>({registered:true}),address:()=>({queued:true}),assign:()=>({assigned:true}),acknowledgeInput:()=>({hold:true}),async wait({resultHandles}){assert.deepEqual(resultHandles,['R-child']);await pi.session.followUp('exact queued continuation');const cleared=pi.session.clearQueue();retained.push(...cleared.followUp,...cleared.steering);return {waiting:true};}};
 pi=await native({coordination:callbacks,model:model([{name:'conversation_wait',args:{resultHandles:['R-child']}}],()=>calls++)});
 try{const nativeFinish=pi.session.agent.finishTurn;assert.equal(typeof nativeFinish,'function');await pi.session.prompt('Wait for the actual child handle');assert.equal(calls,1);assert.equal(pi.session.pendingMessageCount,0);assert.ok(pi.session.messages.some(m=>m.role==='toolResult'&&m.toolName==='conversation_wait'));assert.deepEqual(retained,['exact queued continuation']);
 }finally{await pi.session.abort();pi.session.dispose();}
 let statusCalls=0;const strict=await native({coordination:{...callbacks,wait:undefined,status:()=>{statusCalls++;return {registered:true};}},model:model([{name:'conversation_status',args:{}}])});
 try{assert.equal(strict.session.getAllTools().some(t=>t.name==='conversation_wait'),false);await strict.session.prompt('Inspect actual registered status');assert.equal(statusCalls,1);}finally{await strict.session.abort();strict.session.dispose();}
});
test('native assignment schema reaches finite governed operation and refuses unsupported operation',async()=>{
 let assigned=[],addressed=[];const coordination={status:()=>({registered:true}),address:args=>{addressed.push(args);return {queued:true};},assign:args=>{assigned.push(args);return {assignmentId:'A-native',workId:null,state:'QUEUED'};},acknowledgeInput:()=>({hold:true})};
 const pi=await native({coordination,model:model([{name:'conversation_assign',args:{projectId:'P-owned',instructions:'Implement the authorized one-effect criterion.',operation:'change'}}])});
 try{await pi.session.prompt('Assign the authorized change');assert.equal(assigned.length,1);assert.equal(assigned[0].operation,'change');assert.equal(assigned[0].conversationId,undefined);assert.ok(pi.session.messages.some(m=>m.role==='toolResult'&&m.toolName==='conversation_assign'&&!m.isError));}finally{await pi.session.abort();pi.session.dispose();}
 const fresh=await native({coordination,model:model([{name:'conversation_address',args:{conversationId:'registered-unstarted-C',expectedGeneration:0,text:'First authorized message',mode:'follow-up',observedDirectionRevision:0}}])});
 try{await fresh.session.prompt('Address an unstarted registered conversation');assert.equal(addressed.length,1);assert.equal(addressed[0].expectedGeneration,0);}finally{await fresh.session.abort();fresh.session.dispose();}
 assigned=[];const bad=await native({coordination,model:model([{name:'conversation_assign',args:{projectId:'P-owned',instructions:'Unauthorized enum',operation:'bypass-review'}}])});
 try{await bad.session.prompt('Try unsupported operation');assert.equal(assigned.length,0);assert.ok(bad.session.messages.some(m=>m.role==='toolResult'&&m.isError));}finally{await bad.session.abort();bad.session.dispose();}
});

test('coordination actions use readable localized titles and expand to original arguments after replay',async()=>{
 const instructions='Exact original assignment instructions · 한글';
 const callbacks={status:()=>({}),address:()=>({}),assign:()=>({assignmentId:'native-assignment',conversationId:'native-target',directionRevision:0,accepted:true,wait:{resultHandles:['native-assignment']}}),acknowledgeInput:()=>({})};
 const pi=await native({coordination:callbacks,model:model([{name:'conversation_assign',args:{projectId:'P',instructions,operation:'change'}}])});
 const pane=new NativePane('readable-tools',screen,editors);
 const text=()=>tui.stripTerminalSequences(pane.body.render(80).join('\n'));
 try{
  pane.attach(pi.session,pi.sessionManager);await pi.session.prompt('Delegate this bounded task');
  const retained=JSON.stringify(pi.session.messages);
  assert.match(text(),/Delegate work/);assert.doesNotMatch(text(),/native-assignment/);
  assert.ok(!text().includes(instructions));
  pane.editor.handleInput('\x0f');
  assert.match(text(),/conversation_assign/);assert.ok(text().includes(instructions));assert.match(text(),/native-assignment/);
  pane.editor.handleInput('\x0f');pane.setLocale('ko');
  assert.match(text(),/작업 맡기기/);assert.ok(!text().includes(instructions));
  pane.setHistory(pi.sessionManager);
  assert.match(text(),/작업 맡기기/);assert.doesNotMatch(text(),/native-assignment/);
  assert.equal(JSON.stringify(pi.session.messages),retained);
  const failed=[{role:'assistant',content:[{type:'toolCall',id:'failed-call',name:'conversation_wait',arguments:{resultHandles:['original']}}]},
   {role:'toolResult',toolCallId:'failed-call',toolName:'conversation_wait',isError:true,content:[{type:'text',text:'Original failure\n'+Array.from({length:14},(_,i)=>'Error evidence '+i).join('\n')}]}];
  const expansion=new Map();
  const rendered=nativeMessageGroups(failed,screen,workRoot,false,false,undefined,undefined,'ko',expansion);
  const error=tui.stripTerminalSequences(rendered.content.render(80).join('\n'));
  assert.equal(rendered.hasToolDetails,true);
  assert.match(error,/작업 결과 기다리기/);assert.match(error,/Original failure/);assert.doesNotMatch(error,/Error evidence 13/);
  const tool=rendered.groups[0].children.find(child=>child instanceof sdk.ToolExecutionComponent);
  assert.equal(tool.handleMouse({type:'click',button:'left',x:1,y:1,width:80,height:20})?.handled,true);
  const expandedError=tui.stripTerminalSequences(rendered.content.render(80).join('\n'));
  assert.match(expandedError,/conversation_wait/);assert.match(expandedError,/resultHandles/);assert.match(expandedError,/Error evidence 13/);
  const refreshed=tui.stripTerminalSequences(nativeMessageGroups(failed,screen,workRoot,false,false,undefined,undefined,'ko',expansion).content.render(80).join('\n'));
  assert.match(refreshed,/resultHandles/);assert.match(refreshed,/Error evidence 13/);
  const unknown=[{role:'assistant',content:[{type:'toolCall',id:'unknown-call',name:'external_fixture_tool',arguments:{path:'original-path'}}]}];
  const other=nativeMessageGroups(unknown,screen,workRoot);
  assert.equal(other.hasToolDetails,true);
  const fallback=tui.stripTerminalSequences(other.content.render(80).join('\n'));
  assert.match(fallback,/external_fixture_tool/);assert.doesNotMatch(fallback,/original-path/);
  const unknownTool=other.groups[0].children.find(child=>child instanceof sdk.ToolExecutionComponent);
  unknownTool.setExpanded(true);
  assert.match(tui.stripTerminalSequences(other.content.render(80).join('\n')),/original-path/);
 }finally{pane.dispose();await pi.closeOwned();}
});
test('only exact native goal receipts are compact and expansion keeps original tool evidence',()=>{
 const raw=JSON.stringify({recorded:true,provisional:true,completed:false});
 const toolCall=(id,name,marker)=>({type:'toolCall',id,name,arguments:{marker}});
 const result=(id,name,text,error=false)=>({role:'toolResult',toolCallId:id,toolName:name,isError:error,content:[{type:'text',text}]});
 const messages=[
  {role:'assistant',content:[toolCall('repeated','goal_progress','Original author question'),toolCall('repeated','goal_review','Original verifier decision')]},
  result('repeated','goal_progress',raw),result('repeated','goal_review',raw),
 ];
 const retained=structuredClone(messages);
 const stripped=component=>tui.stripTerminalSequences(component.render(80).join('\n'));
 for(const locale of ['en','ko']){
  const rendered=nativeMessageGroups(messages,screen,workRoot,false,false,undefined,undefined,locale);
  const [author,review]=rendered.groups[0].children.filter(child=>child instanceof sdk.ToolExecutionComponent);
  const compact=uiText(locale,'tool.goalReportRecorded');
  assert.equal(rendered.hasToolDetails,true);
  assert.ok(stripped(author).includes(uiText(locale,'tool.goalProgress')+' · '+compact));
  assert.ok(stripped(review).includes(uiText(locale,'tool.goalReview')+' · '+compact));
  assert.doesNotMatch(stripped(rendered.content),/"completed":false|Original author question|Original verifier decision/);
  author.setExpanded(true);
  assert.ok(stripped(author).includes(raw));
  assert.match(stripped(author),/goal_progress/);
  assert.match(stripped(author),/Original author question/);
  assert.doesNotMatch(stripped(review),/Original verifier decision/);
  author.setExpanded(false);
  author.updateResult({content:[{type:'text',text:raw}],isError:false},true);
  assert.ok(stripped(author).includes(raw));
  assert.ok(!stripped(author).includes(compact));
  review.updateResult({content:[{type:'text',text:raw}],isError:true});
  assert.ok(stripped(review).includes(raw));
  assert.ok(!stripped(review).includes(compact));
 }
 assert.deepEqual(messages,retained);
});

test('unmatched and other goal tool results keep the existing native SDK presentation',()=>{
 const raw=JSON.stringify({recorded:true,provisional:true,completed:false});
 const toolCall=(id,name)=>({type:'toolCall',id,name,arguments:{}});
 const result=(id,name,content,isError=false)=>({role:'toolResult',toolCallId:id,toolName:name,isError,content});
 const text=value=>({type:'text',text:value});
 const messages=[
  result('earlier','goal_progress',[text(raw)]),
  {role:'assistant',content:[
   toolCall('earlier','goal_progress'),toolCall('error','goal_progress'),toolCall('mismatch','goal_progress'),
   toolCall('legacy','goal_review'),toolCall('multiple','goal_progress'),toolCall('status','goal_status'),
  ]},
  result('error','goal_progress',[text(raw)],true),
  result('mismatch','goal_review',[text(raw)]),
  result('legacy','goal_review',[text('{"recorded":true,"provisional":true,"completed":false,"legacy":true}')]),
  result('multiple','goal_progress',[text(raw),text('Original question remains visible')]),
  result('status','goal_status',[text(raw)]),
 ];
 const rendered=nativeMessageGroups(messages,screen,workRoot);
 const display=tui.stripTerminalSequences(rendered.content.render(80).join('\n'));
 assert.match(display,/Unmatched native tool result earlier/);
 assert.equal(display.split(raw).length-1,4);
 assert.match(display,/"legacy":true/);
 assert.match(display,/Original question remains visible/);
 assert.ok(!display.includes(uiText('en','tool.goalReportRecorded')));
});

test('native tool previews escape visible control characters and expanded arguments preserve their values', () => {
 const arguments_ = {path: '\ufeffowned\u009b\u202e\u2028\u2029.txt\r\nSECOND_LINE', note: 'first\nsecond\tline\u001b'};
 const original = structuredClone(arguments_);
 const message = {role: 'assistant', content: [{type: 'toolCall', name: 'read', id: 'escaped-args', arguments: arguments_}]};
 const collapsed = tui.stripTerminalSequences(nativeMessageGroups([message], screen, workRoot).content.render(140).join('\n'));
 assert.doesNotMatch(collapsed, /[\u007f-\u009f\p{Bidi_Control}\u2028\u2029\ufeff]|SECOND_LINE/u);
 assert.match(collapsed, /\\ufeffowned\\u009b\\u202e\\u2028\\u2029\.txt …/u);
 const rendered = tui.stripTerminalSequences(nativeMessageGroups([message], screen, workRoot, true).content.render(140).join('\n'));
 assert.doesNotMatch(rendered, /[\u007f-\u009f\p{Bidi_Control}\u2028\u2029\ufeff]/u);
 assert.match(rendered, /\\ufeffowned\\u009b\\u202e\\u2028\\u2029\.txt\\r\\nSECOND_LINE/);
 assert.match(rendered, /first\\nsecond\\tline\\u001b/);
 assert.deepEqual(JSON.parse(rendered.slice(rendered.indexOf('{'), rendered.lastIndexOf('}') + 1)), original);
 assert.deepEqual(arguments_, original);
});

test('mouse tool details survive cold native history reload without sharing repeated call IDs', async()=>{
 const history=sdk.SessionManager.create(workRoot,path.join(root,'tool-reopen'));
 const message=instructions=>({role:'assistant',content:[{type:'toolCall',id:'repeated',name:'conversation_assign',arguments:{instructions}}],
  api:'fixture-api',provider:'fixture',model:'fixture',usage,stopReason:'toolUse',timestamp:Date.now()});
 history.appendMessage(message('FIRST_EXACT_ARGUMENT'));
 history.appendMessage({role:'toolResult',toolCallId:'repeated',toolName:'conversation_assign',content:[{type:'text',text:'First result'}],isError:false,timestamp:Date.now()});
 history.appendMessage(message('SECOND_EXACT_ARGUMENT'));
 history.appendMessage({role:'toolResult',toolCallId:'repeated',toolName:'conversation_assign',content:[{type:'text',text:'Second result'}],isError:false,timestamp:Date.now()});
 const pane=new NativePane('cold-tools',screen,editors);
 const text=()=>tui.stripTerminalSequences(pane.body.render(80).join('\n'));
 const tools=component=>component instanceof sdk.ToolExecutionComponent?[component]:(component.children??[]).flatMap(tools);
 try{
  pane.setHistory(history);assert.doesNotMatch(text(),/FIRST_EXACT_ARGUMENT|SECOND_EXACT_ARGUMENT/);
  assert.equal(tools(pane.body)[0].handleMouse({type:'click',button:'left',x:1,y:1,width:80,height:20})?.handled,true);
  assert.match(text(),/FIRST_EXACT_ARGUMENT/);assert.doesNotMatch(text(),/SECOND_EXACT_ARGUMENT/);
  const cold=sdk.SessionManager.open(history.getSessionFile());
  assert.notEqual(cold.getBranch()[0],history.getBranch()[0]);
  pane.setHistory(cold);
  assert.match(text(),/FIRST_EXACT_ARGUMENT/);assert.doesNotMatch(text(),/SECOND_EXACT_ARGUMENT/);
  pane.editor.handleInput('\x0f');assert.match(text(),/SECOND_EXACT_ARGUMENT/);
  pane.editor.handleInput('\x0f');assert.doesNotMatch(text(),/FIRST_EXACT_ARGUMENT|SECOND_EXACT_ARGUMENT/);
 }finally{pane.dispose();}
});
test('ordinary file and command cards stay small and expand only retained arguments and output',async()=>{
 const payload='\tTABBED_INDENT\r\n'+Array.from({length:90},(_,i)=>'RETAINED_OUTPUT_'+i+' '+('value '.repeat(20))).join('\n');
 const calls=['read','write','edit','bash'];
 const messages=[{role:'assistant',content:calls.map((name,i)=>({type:'toolCall',id:'compact-'+i,name,
  arguments:name==='bash'?{command:'echo first\n'+payload}:{path:'owned-file.txt',content:'EXACT_FILE_CONTENT\n'+payload}}))},
  ...calls.map((name,i)=>({role:'toolResult',toolCallId:'compact-'+i,toolName:name,isError:false,content:[{type:'text',text:payload}]}))];
 const original=JSON.stringify(messages);
 for(const locale of ['en','ko'])for(const width of [40,80]){
  const folded=nativeMessageGroups(messages,screen,workRoot,false,false,undefined,undefined,locale);
  assert.equal(folded.hasToolDetails,true);
  const lines=folded.content.render(width),text=tui.stripTerminalSequences(lines.join('\n'));
  assert.ok(lines.length<=calls.length*2,'Each folded tool occupies just its title and separator');
  assert.doesNotMatch(text,/RETAINED_OUTPUT_|EXACT_FILE_CONTENT/);
  assert.ok(text.includes(uiText(locale,'tool.read'))&&text.includes(uiText(locale,'tool.shell')));
  const full=nativeMessageGroups(messages,screen,workRoot,true,false,undefined,undefined,locale);
  const expanded=tui.stripTerminalSequences(full.content.render(width).join('\n'));
  assert.match(expanded,/RETAINED_OUTPUT_89/);assert.match(expanded,/EXACT_FILE_CONTENT/);
  assert.match(expanded,/\bedit\b/);assert.ok(expanded.includes(new tui.Text('\tTABBED_INDENT',0,0).render(width)[0].trimEnd()));assert.ok(!expanded.includes('\r'));
 }
 assert.equal(JSON.stringify(messages),original);
});

test('thinking folds by default while the answer, draft and explicit preference remain usable',()=>{
 const history=sdk.SessionManager.inMemory(workRoot);
 history.appendMessage({role:'assistant',api:'fixture-api',provider:'fixture',model:'fixture',usage,stopReason:'stop',timestamp:Date.now(),
  content:[{type:'thinking',thinking:'RETAINED_THINKING '+('reasoning detail\n'.repeat(60))},{type:'text',text:'VISIBLE_FINAL_ANSWER'}]});
 const retained=JSON.stringify(history.getBranch());
 const pane=new NativePane('thinking-default',screen,editors),text=()=>tui.stripTerminalSequences(pane.body.render(40).join('\n'));
 try{
  pane.setHistory(history);pane.editor.setText('Keep my draft');
  for(const locale of ['en','ko']){
   pane.setLocale(locale);
   assert.equal(pane.hasToolDetails,true);assert.match(text(),/VISIBLE_FINAL_ANSWER/);
   assert.doesNotMatch(text(),/RETAINED_THINKING/);assert.ok(text().includes(uiText(locale,'tool.thinkingFolded')));
   pane.editor.handleInput('\x0f');assert.match(text(),/RETAINED_THINKING/);
   pane.refresh();assert.match(text(),/RETAINED_THINKING/);
   pane.editor.handleInput('\x0f');assert.doesNotMatch(text(),/RETAINED_THINKING/);
  }
  pane.setPresentation({hideThinking:false,padding:0,autocomplete:5,scrollbar:'hidden'});
  assert.match(text(),/RETAINED_THINKING/);assert.equal(pane.editor.getText(),'Keep my draft');
  assert.equal(JSON.stringify(history.getBranch()),retained);
 }finally{pane.dispose();}
});

test('bounded recorded detail pages stay folded at narrow widths and keep original text on expansion',()=>{
 const text='BULK_DETAIL_START '+('recorded detail '.repeat(230))+' BULK_DETAIL_END';
 const arguments_={resultId:'R',detail:'governed-work-detail/v1',fingerprint:'f'.repeat(64),cursor:0};
 const page={kind:'governed-work-detail-page/v1',resultId:'R',fingerprint:arguments_.fingerprint,
  bytes:Buffer.byteLength(text)+1,cursor:0,nextCursor:Buffer.byteLength(text),encoding:'utf8',text};
 const messages=[{role:'assistant',content:[{type:'toolCall',id:'detail',name:'conversation_result',arguments:arguments_}]},
  {role:'toolResult',toolCallId:'detail',toolName:'conversation_result',isError:false,content:[{type:'text',text:JSON.stringify(page)}]}];
 for(const locale of ['en','ko'])for(const width of [40,80]){
  const folded=nativeMessageGroups(messages,screen,workRoot,false,false,undefined,undefined,locale).content.render(width);
  assert.ok(folded.length<=3);assert.ok(tui.stripTerminalSequences(folded.join('\n')).includes(uiText(locale,'tool.detailPage')));
  assert.doesNotMatch(folded.join('\n'),/BULK_DETAIL_START/);
  const expanded=nativeMessageGroups(messages,screen,workRoot,true,false,undefined,undefined,locale).content.render(width);
  assert.match(tui.stripTerminalSequences(expanded.join('')),/BULK_DETAIL_END/);
 }
});

test('optional native cancellation uses only captured assignment closure and rejects source injection',async()=>{
 const cancelled=[];const callbacks={status:()=>({}),address:()=>({}),assign:()=>({}),acknowledgeInput:()=>({}),cancel:args=>{cancelled.push(args);return {state:'CANCELLED',assignmentId:args.assignmentId};}};
 const pi=await native({coordination:callbacks,model:model([{name:'conversation_cancel',args:{assignmentId:'A-owned-child',reason:'Owner stops this delegation'}}])});
 try{await pi.session.prompt('Cancel my known assignment');assert.deepEqual(cancelled,[{assignmentId:'A-owned-child',reason:'Owner stops this delegation'}]);assert.ok(pi.session.messages.some(m=>m.role==='toolResult'&&m.toolName==='conversation_cancel'&&!m.isError));}finally{await pi.session.abort();pi.session.dispose();}
 const bad=await native({coordination:callbacks,model:model([{name:'conversation_cancel',args:{assignmentId:'A-other',reason:'Invalid forged provenance',sourceActor:'owner',pid:123}}])});
 try{await bad.session.prompt('Try unsupported identity fields');assert.equal(cancelled.length,1);assert.ok(bad.session.messages.some(m=>m.role==='toolResult'&&m.isError));}finally{await bad.session.abort();bad.session.dispose();}
 const absent=await native();try{assert.equal(absent.session.getAllTools().some(t=>t.name==='conversation_cancel'),false);}finally{await absent.session.abort();absent.session.dispose();}
});
test('ordinary native effect tools use only exact reviewed assignment/target and owned operation handles',async()=>{
 const calls=[];const callbacks={status:()=>({}),address:()=>({}),assign:()=>({}),acknowledgeInput:()=>({}),integrate:args=>{calls.push(['integrate',args]);return {operationId:'O-native-effect',assignmentId:args.reviewedAssignmentId,conversationId:'C-result',state:'QUEUED'};},effectInspect:args=>{calls.push(['inspect',args]);return {state:'UNKNOWN'};},effectReconcile:async args=>{calls.push(['reconcile',args]);return {desiredOutcome:'contains-integration',transport:'UNKNOWN'};}};
 const pi=await native({coordination:callbacks,model:model([{name:'conversation_integrate',args:{reviewedAssignmentId:'A-reviewed',targetId:'T-owned'}},{name:'effect_inspect',args:{operationId:'O-native-effect'}},{name:'effect_reconcile',args:{operationId:'O-native-effect'}}])});
 try{await pi.session.prompt('Integrate my reviewed assignment');assert.deepEqual(calls,[['integrate',{reviewedAssignmentId:'A-reviewed',targetId:'T-owned'}],['inspect',{operationId:'O-native-effect'}],['reconcile',{operationId:'O-native-effect'}]]);assert.equal(pi.session.messages.filter(m=>m.role==='toolResult'&&!m.isError).length,3);}finally{await pi.session.abort();pi.session.dispose();}
 const bad=await native({coordination:callbacks,model:model([{name:'conversation_integrate',args:{reviewedAssignmentId:'A-reviewed',targetId:'T-owned',workId:'W-forged',actor:'owner'}}])});try{await bad.session.prompt('Try unrecognized authority fields');assert.equal(calls.length,3);assert.ok(bad.session.messages.some(m=>m.role==='toolResult'&&m.isError));}finally{await bad.session.abort();bad.session.dispose();}
});
test.after(()=>{console.log(JSON.stringify({nativeUiFixture:root,syntheticTerminal:true,realHumanIME:false,externalCalls:0}));});

test('ordinary native finite publication queues exact action; authority/operation injection is rejected before callback',async()=>{
 const calls=[];const callbacks={status:()=>({}),address:()=>({}),assign:()=>({}),acknowledgeInput:()=>({}),publish:args=>{calls.push(args);return {assignmentId:'A-publication',operationId:'O-host',state:'QUEUED'};}};
 const action={kind:'create-issue',title:' 원래 제목 ',body:' literal {"path":"a b"} '};
 const pi=await native({coordination:callbacks,model:model([{name:'conversation_publish',args:{targetId:'T-owned',action}}])});try{await pi.session.prompt('Queue the authorized initial issue');assert.deepEqual(calls,[{targetId:'T-owned',action}]);assert.ok(pi.session.messages.some(m=>m.role==='toolResult'&&m.toolName==='conversation_publish'&&!m.isError));}finally{await pi.session.abort();pi.session.dispose();}
 const bad=await native({coordination:callbacks,model:model([{name:'conversation_publish',args:{targetId:'T-owned',action,sourceActor:'owner',workId:'W-forged',operationId:'O-forged'}}])});try{await bad.session.prompt('Try unsupported authority fields');assert.equal(calls.length,1);assert.ok(bad.session.messages.some(m=>m.role==='toolResult'&&m.isError));}finally{await bad.session.abort();bad.session.dispose();}
});
import { summaryOutcome } from '../../dist/ui/index.js';
test('summary cause does not conceal abnormal cleanup or turn unavailable into success', () => {
    assert.equal(summaryOutcome({status:'delivered',cleanup:'unbound'}),'Summary complete.');
    assert.equal(summaryOutcome({status:'delivered',cleanup:'unbound'},'ko'),'대화 요약 완료.');
    const korean = summaryOutcome({status:'unavailable',cleanup:'quarantined-owned-client',failure:'ORIGINAL failure 원문'},'ko');
    assert.equal(korean,'대화 요약 사용 불가: ORIGINAL failure 원문; 정리: quarantined-owned-client.');
    assert.doesNotMatch(korean,/요약 완료/);
    const failure = 'Nothing to compact (session too small)';
    const ordinary = summaryOutcome({status:'unavailable',cleanup:'unbound',failure});
    assert.match(ordinary,/unavailable.*Nothing to compact/);
    assert.doesNotMatch(ordinary,/complete|cleanup: unbound/);
    for (const cleanup of ['quarantined','quarantined-owned-client']) {
        const text = summaryOutcome({status:'unavailable',cleanup,failure});
        assert.ok(text.includes(failure) && text.includes('cleanup: '+cleanup));
        assert.doesNotMatch(text,/Summary complete/);
    }
    assert.match(summaryOutcome({status:'delivered',cleanup:'quarantined'}),/cleanup: quarantined/);
    assert.match(summaryOutcome({status:'interrupted',cleanup:'quarantined',failure:'Aborted'}),/interrupted.*Aborted.*cleanup: quarantined/);
});


test('pane binds the new run before its original SDK events and a later state refresh preserves them',async()=>{
 const selected=model([]);selected.definition.streamSimple=(m)=>{const stream=createAssistantMessageEventStream();queueMicrotask(()=>{const message={role:'assistant',content:[{type:'text',text:'Observed delta'}],api:m.api,provider:m.provider,model:m.id,usage,stopReason:'stop',timestamp:Date.now()};stream.push({type:'start',partial:{...message,content:[]}});stream.push({type:'text_start',contentIndex:0,partial:{...message,content:[{type:'text',text:''}]}});stream.push({type:'text_delta',contentIndex:0,delta:'Observed delta',partial:message});stream.push({type:'done',reason:'stop',message});stream.end(message);});return stream;};
 const p=await native({model:selected}),pane=new NativePane('owned-clock-pane',screen,editors);
 try{
  pane.activity.update('QUEUED',{runId:'old'});pane.activity.observe({type:'message_update',assistantMessageEvent:{type:'thinking_delta'}});
  pane.attach(p.session,p.sessionManager,'new');
  await p.session.prompt('Observe the original controlled native reply');
  pane.activity.update('RUNNING',{runId:'new',stage:'model'});
  assert.match(pane.activity.render(120).map(tui.stripTerminalSequences).join(' '),/Writing response/);
 }finally{pane.dispose();await p.closeOwned();}
});
test('conversation text cannot issue terminal commands; the stored messages stay untouched',()=>{
 const hostile='before\x1b]52;c;ZXZpbA==\x07\x1b[2Jafter\x1b]8;;https://example.invalid\x07link\x1b]8;;\x07\x9b31m\x1b[201~';
 const messages=[{role:'user',content:hostile,timestamp:1},
  {role:'assistant',content:[{type:'thinking',thinking:hostile},{type:'text',text:hostile}],api:'fixture-api',provider:'fixture',model:'fixture',usage,stopReason:'error',errorMessage:hostile,timestamp:2}];
 const original=structuredClone(messages);
 const rendered=nativeMessageGroups(messages,screen,workRoot,true).content.render(100).join('\n');
 assert.match(rendered,/before/);assert.match(rendered,/after/);assert.match(rendered,/link/);
 // The components add their own styling and prompt-zone marks, so look for the hostile commands and their payloads.
 for(const command of ['\x1b]52','ZXZpbA==','\x1b[2J','\x1b]8;;https','example.invalid','\x9b','\x1b[201~'])assert.ok(!rendered.includes(command),JSON.stringify(command));
 assert.deepEqual(messages,original);
});
