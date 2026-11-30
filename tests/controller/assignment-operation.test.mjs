/** Original SDK/tool/controller admission; governed procedure is controlled, no engine or service. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {structuredAssignmentWorld} from './structured-assignment-fixture.mjs';
import {scripted} from './effect-fixture.mjs';
import {getCurrentSystemPrompt} from '@earendil-works/pi-ai';

test('rejected operation consumes no assignment resources and preserves the sole child grant', {timeout:20000}, async t => {
    const f = await structuredAssignmentWorld(t, {maxAssignments:1}), s = f.c.store;
    const census = () => Object.fromEntries(['conversations','sources','conversation_inputs','conversation_assignments','conversation_dependencies'].map(table => [table,s.one(`SELECT COUNT(*) n FROM ${table}`).n]));
    let before, rejected = 0;
    const model = scripted((context, turn) => {
        if (turn === 0) before = census();
        if (turn === 1 || turn === 2) {
            assert.deepEqual(census(), before, 'Refused native call allocates no child, source, input, assignment or wait');
            const result = context.messages.filter(message => message.role === 'toolResult').at(-1);
            assert.equal(result.toolName, 'conversation_assign');
            assert.equal(result.isError, true);
            rejected++;
        }
        if (turn < 3) return {tool:{name:'conversation_assign',arguments:{projectId:'P',instructions:'Owned bounded governed task',...(turn === 0 ? {} : {operation:turn === 1 ? 'bypass' : 'change'})}}};
        return {text:'The one explicitly selected governed task was admitted.'};
    });
    model.provider = 'assignment-operation-' + randomUUID();
    model.definition.api = 'assignment-operation-api-' + randomUUID();
    await f.c.queueConversationInput({conversationId:f.parent,expectedGeneration:0,text:'Delegate exactly one governed code change',mode:'idle'});
    const result = await f.c.runConversation({conversationId:f.parent,model});
    await f.c.ordinary.drain();
    assert.equal(result.status,'delivered');
    assert.equal(rejected,2);
    const assignments = s.all('SELECT * FROM conversation_assignments');
    assert.equal(assignments.length,1);
    assert.equal(JSON.parse(assignments[0].data).operation,'change');
    assert.ok(assignments[0].work);
    assert.equal(s.one('SELECT COUNT(*) n FROM conversations').n,before.conversations+1);
    f.pass();
});

test('plain product request is guided into original governed launch without weakening project admission',{timeout:20000},async t=>{
    const f=await structuredAssignmentWorld(t,{originalGovernedDispatch:true,maxAssignments:1}),s=f.c.store;
    const originalAssignments=s.one('SELECT COUNT(*) n FROM conversation_assignments').n;
    const instructions='Build the requested product. Preserve the original Korean requirements; do not publish or modify unrelated files.';
    let launches=0,sourceId;
    f.c.changeCore.drive=async input=>{
        launches++;const work=s.one('SELECT * FROM works WHERE id=?',input.workId),source=s.one('SELECT * FROM sources WHERE id=?',work.source);
        assert.equal(JSON.parse(work.data).kind,'governed-change');assert.equal(source.raw,instructions);sourceId=source.id;
        assert.equal(s.one('SELECT COUNT(*) n FROM conversation_assignments').n,originalAssignments+1);
        throw Error('Controlled stop at real governed dispatch; no verification or delivery claimed');
    };
    const model=scripted((context,turn)=>{
        const policy=getCurrentSystemPrompt(context.messages);
        assert.match(policy,/conversation_assign.*operation: change/u);assert.match(policy,/Investigation alone does not complete an implementation request/u);
        assert.match(policy,/do not bypass the hold or silently start a substitute assignment/u);
        if(turn===0)return{tool:{name:'conversation_assign',arguments:{projectId:'OUTSIDE',operation:'change',instructions}}};
        if(turn===1){assert.equal(s.one('SELECT COUNT(*) n FROM conversation_assignments').n,originalAssignments);return{tool:{name:'conversation_assign',arguments:{projectId:'P',operation:'change',instructions}}};}
        return{text:'구현 작업을 요청했으며, 검증과 전달이 완료됐다고 주장하지 않습니다.'};
    });
    await f.c.queueConversationInput({conversationId:f.parent,expectedGeneration:0,text:'메인 대화에서 제품을 만들어줘. 다른 파일을 바꾸거나 게시하지 마.',mode:'idle'});
    assert.equal((await f.c.runConversation({conversationId:f.parent,model})).status,'delivered');await f.c.ordinary.drain();
    assert.equal(launches,1);assert.ok(sourceId);const assignment=s.one('SELECT * FROM conversation_assignments WHERE source_conversation=?',f.parent);
    assert.equal(assignment.state,'UNAVAILABLE');assert.equal(JSON.parse(assignment.data).operation,'change');
    assert.equal(s.one('SELECT COUNT(*) n FROM role_launches').n,0,'Controlled dispatch does not substitute a passing role');
    f.pass();
});
