import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {openController} from '../../dist/controller/index.js';
import {pickApplicationModel} from '../../dist/ui/model-picker.js';
import {uiText} from '../../dist/ui/i18n.js';

async function world(t){
    const root=await temporaryDirectory('model-picker'),controller=await openController({installationHome:path.join(root,'home')});
    t.after(async()=>{await controller.close();await fs.rm(root,{recursive:true,force:true});});
    const conversation=controller.createConversation();controller.setDraft({conversationId:conversation.conversationId,expectedRevision:0,text:'Unsent 한국어 request'});
    const models=[{provider:'local',id:'ready'},{provider:'current',id:'held'},{provider:'saved',id:'old'},
        ...Array.from({length:1000},(_,n)=>({provider:'other',id:'model-'+n}))];
    const catalogue={models,default:{provider:'saved',model:'old'},bridgeCatalogue:'inactive',scope:{patterns:[],models:[],diagnostics:[]}};
    const accounts=[{provider:'local',stored:null,configured:true,methods:[],verification:'not-checked'}];
    const choice={kind:'managed',provider:'current',modelId:'held',thinkingLevel:'off',revision:1};
    return {controller,conversation,catalogue,accounts,choice};
}

for(const locale of ['en','ko'])for(const back of ['escape','explicit'])test(`model selection keeps saved choices and optional global search · ${locale} · ${back}`,async t=>{
    const f=await world(t),before=f.controller.inspectConversation(f.conversation.conversationId);let round=0;
    const result=await pickApplicationModel({controller:f.controller,locale,choose:async()=>assert.fail('Typed selection fell back'),show:async()=>{},
        chooseItems:async(title,items,initial)=>{
            assert.ok(title.includes(uiText(locale,'model.route.current',{model:'current/held'})));
            const models=items.filter(item=>item.value.startsWith('model:'));
            if(++round===2){
                assert.equal(models.length,1003);assert.equal(initial,'back');
                assert.equal(items[0].value,'back');assert.ok(title.includes(uiText(locale,'model.allProvidersHint')));
                return back==='escape'?undefined:'back';
            }
            assert.equal(models.length,3);assert.equal(models[0].value,'model:local/ready');
            assert.ok(models.some(item=>item.value==='model:current/held'));
            assert.ok(models.some(item=>item.value==='model:saved/old'));
            assert.equal(items[1].value,'all');assert.ok(title.includes(uiText(locale,'model.configuredHint')));
            return round===1?'all':undefined;
        },
    },f.catalogue,{guard(){},title:'Select model',choice:f.choice,accounts:f.accounts});
    assert.equal(result,undefined);assert.equal(round,3);
    assert.deepEqual(f.controller.inspectConversation(f.conversation.conversationId),before);
    assert.equal(f.controller.store.one('SELECT COUNT(*) n FROM runs').n,0);
});

test('global search can select an unconfigured route but cannot bypass the displayed shortlist',async t=>{
    const f=await world(t);let calls=0;
    const host={controller:f.controller,choose:async()=>assert.fail(),chooseItems:async()=>++calls===1?'all':'model:other/model-924'};
    assert.equal(await pickApplicationModel(host,f.catalogue,{guard(){},title:'Model',choice:f.choice,accounts:f.accounts}),'other/model-924');
    assert.equal(f.controller.getConversationModelChoice(f.conversation.conversationId).kind,'unbound');
    await assert.rejects(pickApplicationModel({...host,chooseItems:async()=> 'model:other/model-924'},f.catalogue,
        {guard(){},title:'Model',choice:f.choice,accounts:f.accounts}),/Unknown UI choice/);
    assert.equal(f.controller.store.one('SELECT COUNT(*) n FROM works').n,0);
});

for(const noListedRoute of [false,true])test(`model catalogue remains usable before a configured listed route · ${noListedRoute}`,async t=>{
    const f=await world(t);let opened=0;
    const accounts=noListedRoute?[{...f.accounts[0],provider:'absent-provider'}]:[];
    assert.equal(await pickApplicationModel({controller:f.controller,choose:async()=>assert.fail(),show:async()=>{},chooseItems:async(title,items,initial)=>{
        opened++;assert.equal(initial,'diagnostic');assert.equal(items.filter(item=>item.value.startsWith('model:')).length,1003);
        assert.ok(!items.some(item=>item.value==='all'));
        assert.ok(title.includes(uiText('en',noListedRoute?'model.route.noListedModels':'model.route.noConnectedAccounts')));
        if(noListedRoute)assert.ok(!title.includes('/login'));
        return 'model:other/model-2';
    }},f.catalogue,{guard(){},title:'Model',choice:f.choice,accounts}),'other/model-2');
    assert.equal(opened,1);
});

for(const listed of [false,true])test(`bridge catalogue metadata and external selection stay separate · listed=${listed}`,async t=>{
    const f=await world(t),catalogue={...f.catalogue,default:{provider:null,model:null},models:[...f.catalogue.models,{provider:'claude-bridge',id:'listed'}],bridgeCatalogue:listed?'listed':'unavailable'};
    const choice={kind:'legacy-external',provider:'current',modelId:'held',revision:1};
    await pickApplicationModel({controller:f.controller,choose:async()=>assert.fail(),chooseItems:async(title,items)=>{
        assert.ok(title.includes(uiText('en','model.route.current',{model:'current/held'})));
        assert.ok(!items.some(item=>item.value==='model:current/held'),'An external recipe is not an app model choice');
        assert.equal(items.some(item=>item.value==='model:claude-bridge/listed'),listed);
        if(listed)assert.ok(items.find(item=>item.value==='model:claude-bridge/listed').label.includes(uiText('en','model.route.bridgeListedUnchecked')));
    }},catalogue,{guard(){},title:'Model',choice,accounts:f.accounts});
});

test('route inspection returns to the same global view and every view transition rechecks its source',async t=>{
    const f=await world(t);let current=true,round=0,inspections=0;
    await assert.rejects(pickApplicationModel({controller:f.controller,choose:async()=>assert.fail(),show:async()=>{inspections++;},chooseItems:async(_title,items)=>{
        round++;if(round===1)return 'all';if(round===2)return 'diagnostic';
        assert.equal(items[0].value,'back');current=false;return 'back';
    }},f.catalogue,{guard(){if(!current)throw Error('Source changed');},title:'Model',choice:f.choice,accounts:f.accounts}),/Source changed/);
    assert.equal(round,3);assert.equal(inspections,1);
});

test('unlisted saved choices remain diagnostic facts and a complete local catalogue adds no redundant view',async t=>{
    const f=await world(t),catalogue={...f.catalogue,models:[f.catalogue.models[0]],default:{provider:'saved',model:'absent'}};
    const choice={...f.choice,modelId:'absent'};
    await pickApplicationModel({controller:f.controller,choose:async()=>assert.fail(),chooseItems:async(title,items)=>{
        assert.ok(title.includes(uiText('en','model.route.current',{model:'current/absent'})));
        assert.deepEqual(items.filter(item=>item.value.startsWith('model:')).map(item=>item.value),['model:local/ready']);
        assert.ok(!items.some(item=>item.value==='all'));
    }},catalogue,{guard(){},title:'Model',choice,accounts:f.accounts});
});

for(const locale of ['en','ko'])for(const saved of [false,true])test(`a configured provider's recommended model leads and is marked · ${locale} · saved default ${saved}`,async t=>{
    const f=await world(t),mark=' · '+uiText(locale,'model.recommended');let round=0,shortlist,all;
    const catalogue={...f.catalogue,default:saved?{provider:'openai',model:'gpt-older'}:{provider:null,model:null},
        models:[{provider:'openai',id:'gpt-older'},{provider:'openai',id:'gpt-6.2-sol'},...f.catalogue.models,{provider:'anthropic',id:'claude-opus-5-5'}]};
    const accounts=[{provider:'openai',stored:'api_key',configured:false,methods:[],verification:'not-checked'}];
    assert.equal(await pickApplicationModel({controller:f.controller,locale,choose:async()=>assert.fail(),chooseItems:async(_title,items)=>{
        const models=items.filter(item=>item.value.startsWith('model:'));
        if(++round===1){shortlist=models;return 'all';}
        if(round===2){all=models;return 'back';}
        assert.deepEqual(models,shortlist);return undefined;
    }},catalogue,{guard(){},title:'Model',choice:{kind:'unbound',reason:'Choose',revision:0},accounts}),undefined);
    const order=saved?['model:openai/gpt-older','model:openai/gpt-6.2-sol']:['model:openai/gpt-6.2-sol','model:openai/gpt-older'];
    assert.deepEqual(shortlist.map(item=>item.value),order);
    assert.ok(shortlist.find(item=>item.value==='model:openai/gpt-6.2-sol').label.includes(mark));
    assert.ok(!shortlist.find(item=>item.value==='model:openai/gpt-older').label.includes(mark));
    // Unconfigured providers keep catalogue order in the full view; their recommendation is only marked.
    assert.deepEqual(all.slice(0,2).map(item=>item.value),order);
    assert.equal(all.at(-1).value,'model:anthropic/claude-opus-5-5');assert.ok(all.at(-1).label.includes(mark));
});

test('a customized provider route keeps catalogue order without a recommendation mark',async t=>{
    const f=await world(t),mark=' · '+uiText('en','model.recommended');let shortlist;
    const catalogue={...f.catalogue,default:{provider:null,model:null},models:[{provider:'openai',id:'gpt-older'},{provider:'openai',id:'gpt-6.2-sol'},...f.catalogue.models]};
    const accounts=[{provider:'openai',stored:'api_key',configured:false,methods:[],verification:'not-checked'}];
    assert.equal(await pickApplicationModel({controller:f.controller,choose:async()=>assert.fail(),chooseItems:async(_title,items)=>{
        shortlist=items.filter(item=>item.value.startsWith('model:'));return undefined;
    }},catalogue,{guard(){},title:'Model',choice:{kind:'unbound',reason:'Choose',revision:0},accounts,customized:['openai']}),undefined);
    assert.deepEqual(shortlist.map(item=>item.value),['model:openai/gpt-older','model:openai/gpt-6.2-sol']);
    assert.ok(shortlist.every(item=>!item.label.includes(mark)));
});
