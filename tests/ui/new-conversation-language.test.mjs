import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {managedWorld} from './managed-change-fixture.mjs';
import {openController} from '../../dist/controller/index.js';
import {ApplicationSettings} from '../../dist/app/settings.js';
import {buildCapturedInput} from '../../dist/controller/input-context.js';
import {newConversationAction} from '../../dist/ui/new-conversation.js';
import {errorCommands} from '../../dist/ui/error-commands.js';
import {failurePresentation} from '../../dist/ui/failure-details.js';
import {uiText} from '../../dist/ui/i18n.js';

function language(f,replyLanguage){
    const view=f.c.inspectConversation(f.cid),old=f.c.getConversationLanguage(f.cid);
    f.c.setConversationLanguage({conversationId:f.cid,expectedGeneration:view.generation,expectedRevision:old.revision,replyLanguage});
}

test('another project keeps the original editor and refuses a replacement folder during saved defaults', async t => {
    const f = await managedWorld(t), { c, cid } = f;
    language(f, 'ko');
    c.setDraft({ conversationId: cid, expectedRevision: 0, text: '/change start Keep in P' });
    const root = await fs.mkdtemp(path.join(f.root, 'destination-'));
    await c.registerProject({ id: 'Q', sourceRoot: root });
    const before = c.listConversations(), h = host(f, 'ko', {
        chooseItems: async (title, items) => {
            if (title === uiText('ko', 'newConversation.title')) return 'another';
            assert.equal(title, uiText('ko', 'newConversation.chooseProject'));
            assert.deepEqual(items.map(item => item.value), ['cancel', 'project:Q']);
            assert.ok(items[1].label.includes(root));
            return 'cancel';
        },
    });
    assert.equal(await newConversationAction(h.value, '', cid), 'cancelled');
    await assert.rejects(newConversationAction(h.value, 'project missing', cid),
        error => error.message === uiText('ko', 'newConversation.unknownProject', { project: 'missing' }));
    const catalogue = f.models.catalogue.bind(f.models);
    f.models.catalogue = async () => {
        const result = await catalogue();
        await fs.rename(root, root + '-original');
        await fs.mkdir(root);
        return result;
    };
    await assert.rejects(newConversationAction(h.value, 'project Q', cid),
        error => error.message === uiText('ko', 'project.targetChanged'));
    assert.deepEqual(c.listConversations(), before);
    assert.equal(c.inspectConversation(cid).draft.text, '/change start Keep in P');
    assert.deepEqual(h.activated, []);
    f.pass();
});

test('a held project destination that changes during saved defaults allocates nothing', async t => {
    const f = await managedWorld(t);
    const root = await fs.mkdtemp(path.join(f.root, 'destination-'));
    const replacement = await fs.mkdtemp(path.join(f.root, 'replacement-'));
    const project = await f.c.registerProject({ id: 'Q', sourceRoot: root });
    const catalogue = f.models.catalogue.bind(f.models);
    let prepared = false;
    f.models.catalogue = async () => {
        const result = await catalogue();
        f.c.store.run('UPDATE projects SET root=? WHERE id=?', replacement, project.id);
        prepared = true;
        return result;
    };
    const h = host(f, 'en', { hostLanguage: 'en' });
    const before = f.c.listConversations();
    await assert.rejects(newConversationAction(h.value, { project, validateSource() {} }, f.cid), /selected project registration changed/);
    assert.equal(prepared, true);
    assert.deepEqual(f.c.listConversations(), before);
    assert.deepEqual(h.activated, []);
    f.pass();
});
function host(f,locale,overrides={}){
    const notices=[],activated=[],dialogs=[];
    return {notices,activated,dialogs,value:{controller:f.c,hostLanguage:locale==='ko'?'en':'ko',isCurrent:()=>true,ready:()=>true,
        choose:async()=>{throw Error('Stable choice adapter expected');},
        chooseItems:async(title,items)=>{dialogs.push({title,items});return 'root';},
        create:(projectId,validate,initialDraft)=>f.models.newConversation({projectId,initialDraft},validate),
        activate:async id=>{activated.push(id);},notice:text=>notices.push(text),...overrides}};
}
test('draft transfer retains both editors and captures files only on later submission in the selected project', async t => {
    const f = await managedWorld(t), { c, cid } = f;
    language(f, 'ko');
    const folder = path.join(f.root, 'delivery');
    await fs.mkdir(folder);
    await c.registerProject({id:'Q', sourceRoot:folder});
    await f.accounts.setDefault('managed-fixture','original');
    ApplicationSettings.open(c).approveProject('Q');
    await fs.mkdir(path.join(folder,'.gitjig'));
    await fs.writeFile(path.join(folder,'.gitjig/settings.json'),JSON.stringify({defaultProvider:'managed-fixture',defaultModel:'future'}));
    const draft = '//작업 {project} $&\nConsult @decision.txt';
    c.setDraft({conversationId:cid, expectedRevision:0, text:draft});
    for (const {id, sourceRoot} of c.listProjects())
        for (const name of ['decision.txt', 'AGENTS.md']) await fs.writeFile(path.join(sourceRoot, name), id+'-'+name);
    const original = c.inspectConversation(cid), count = c.listConversations().length;
    const choices = ['copy-elsewhere', 'project:Q'];
    let approve = false;
    const h = host(f, 'ko', {
        copyableDraft: () => ({kind:'request', key:'Ctrl+G'}),
        chooseItems: async (_title, items) => {
            const next = choices.shift();
            assert.ok(items.some(i => i.value === next));
            if (next === 'project:Q') assert.equal(items[0].value, 'cancel');
            return next;
        },
        show: async (_title, text, primary) => {
            for (const value of ['"P"', '"Q"', folder, 'AGENTS.md', JSON.stringify(draft)]) assert.ok(text.includes(value), text);
            assert.equal(primary.label, uiText('ko','newConversation.copyAndOpen'));
            if (approve) await primary.run();
        },
    });
    assert.equal(await newConversationAction(h.value, '', cid), 'cancelled');
    assert.equal(c.listConversations().length, count);
    choices.push('copy-elsewhere', 'project:Q');
    approve = true;
    assert.equal(await newConversationAction(h.value, '', cid), 'completed');
    assert.deepEqual(c.inspectConversation(cid), original);
    const [destination] = h.activated;
    assert.equal(c.getConversationModelChoice(cid).modelId, 'original');
    assert.equal(c.getConversationModelChoice(destination).modelId, 'future');
    assert.equal(c.store.one('SELECT count(*) AS n FROM conversation_inputs').n, 0);
    await c.close();
    const reopened = await openController({installationHome:f.home});
    try {
        const view = reopened.inspectConversation(destination);
        assert.equal(view.projectId, 'Q');
        assert.equal(view.workId, null);
        assert.equal(view.draft.text, draft);
        await fs.writeFile(path.join(folder,'decision.txt'),'Q-after-restart');
        const {inputId} = await reopened.queueConversationInputWithContext({conversationId:destination,
            expectedGeneration:view.generation, draftRevision:view.draft.revision, text:draft, mode:'idle'});
        const message = await buildCapturedInput(reopened.store, path.join(f.home,'state'), inputId);
        assert.match(message, /Q-after-restart/);
        assert.match(message, /Q-AGENTS\.md/);
        assert.doesNotMatch(message, /P-decision|P-AGENTS/);
        assert.equal(reopened.inspectConversation(cid).draft.text, draft);
        assert.equal(reopened.store.one('SELECT COUNT(*) AS n FROM runs').n, 0);
    } finally { await reopened.close(); }
    f.pass();
});

for (const boundary of ['source', 'destination', 'editor']) test('draft transfer refuses a changed '+boundary+' before allocation', async t => {
    const f = await managedWorld(t), { c, cid } = f;
    language(f,'en');
    const folder = path.join(f.root,'next');
    await fs.mkdir(folder);
    await c.registerProject({id:'Q', sourceRoot:folder});
    const draft = '/change start Check @notes.txt';
    c.setDraft({conversationId:cid,expectedRevision:0,text:draft});
    const before = c.listConversations().length, choices = ['copy-elsewhere', 'project:Q'];
    const h = host(f, 'en', {
        copyableDraft: () => ({kind:'change',key:'Ctrl+G'}),
        chooseItems: async () => choices.shift(),
        show: async (_title, text, primary) => {
            assert.ok(text.includes(draft));
            if (boundary === 'editor') c.setDraft({conversationId:cid,expectedRevision:1,text:'Another request'});
            if (boundary === 'source') c.store.run("UPDATE projects SET root=? WHERE id='P'", f.root);
            if (boundary === 'destination') {
                await fs.rename(folder,folder+'-old');
                await fs.mkdir(folder);
            }
            await primary.run();
        }
    });
    await assert.rejects(newConversationAction(h.value,'',cid), error =>
        error.message === uiText('en',boundary === 'editor' ? 'newConversation.sourceChanged' : 'project.targetChanged'));
    assert.equal(c.listConversations().length, before);
    assert.deepEqual(h.activated,[]);
    f.pass();
});

for (const boundary of ['editor', 'revision', 'directory', 'write', 'activation']) {
    test('copying a change draft retains the original across ' + boundary + ' failure', async t => {
        const f = await managedWorld(t), { c, cid } = f;
        language(f, 'ko');
        const text = '  /change start 한국어 · keep "these" exact characters  ';
        c.setDraft({ conversationId: cid, expectedRevision: 0, text });
        let editor = text, destination;
        const h = host(f, 'ko', {
            copyableDraft: (_, draft) => draft === editor ? { kind: 'change', key: 'Ctrl+G' } : undefined,
            chooseItems: async (_, items) => {
                assert.equal(items[0].value, 'project');
                assert.match(items.find(item => item.value === 'copy-change').label, /변경 요청 초안 복사.*P/);
                if (boundary === 'editor') editor += ' updated';
                return 'copy-change';
            },
            activate: async id => { destination = id; throw Error('Controlled activation failure'); }
        });
        const catalogue = f.models.catalogue.bind(f.models);
        f.models.catalogue = async () => {
            const result = await catalogue();
            if (boundary === 'revision') {
                c.setDraft({ conversationId: cid, expectedRevision: 1, text: 'a different request' });
                c.setDraft({ conversationId: cid, expectedRevision: 2, text });
            }
            if (boundary === 'directory') c.store.run("UPDATE projects SET root=? WHERE id='P'", f.root);
            return result;
        };
        if (boundary === 'write') c.store.db.exec("CREATE TEMP TRIGGER refuse_draft BEFORE UPDATE OF draft ON conversation_views BEGIN SELECT RAISE(ABORT,'Controlled draft refusal'); END");
        const count = c.listConversations().length;
        await assert.rejects(newConversationAction(h.value, '', cid), error => {
            if (boundary === 'activation') return error.code === 'CONVERSATION_CREATED' && error.created.conversationId === destination;
            if (boundary === 'write') return error.message.includes('Controlled draft refusal');
            return error.message === uiText('ko', boundary === 'directory' ? 'project.targetChanged' : 'newConversation.sourceChanged');
        });
        assert.equal(c.listConversations().length, count + Number(boundary === 'activation'));
        if (boundary === 'activation') {
            const created = c.inspectConversation(destination);
            assert.equal(created.draft.text, text);
            assert.equal(created.projectId, 'P');
            assert.equal(created.workId, null);
            assert.equal(created.parentId, null);
            assert.equal(created.historyRef, null);
            assert.equal(c.getConversationModelChoice(destination).modelId, 'future');
        }
        assert.equal(c.inspectConversation(cid).draft.text, text);
        assert.equal(c.store.one('SELECT count(*) AS n FROM conversation_inputs').n, 0);
        assert.deepEqual(f.calls, []);
        f.pass();
    });
}
for(const locale of ['en','ko']){
    const copy=locale==='ko'?{title:'새 독립 대화 · 범위 선택',project:'현재 프로젝트',root:'프로젝트 미지정 대화',cancel:'취소',opened:'독립 대화를 열었습니다',changed:'원본 대화가 변경되었습니다',retained:'대화가 생성되었습니다'}:{title:'New independent conversation · choose scope',project:'Current project',root:'Unbound control conversation',cancel:'Cancel',opened:'Independent conversation opened',changed:'New-conversation source changed',retained:'was created'};
    test(`independent scope choices and completion use captured ${locale} with stable values`,async t=>{
        const f=await managedWorld(t);language(f,locale);const before=f.c.inspectConversation(f.cid),h=host(f,locale);
        assert.equal(await newConversationAction(h.value,'',f.cid),'completed');
        assert.equal(h.dialogs[0].title,copy.title);assert.deepEqual(h.dialogs[0].items.map(v=>v.value),['project','root','cancel']);
        for(const [index,label] of [copy.project,copy.root,copy.cancel].entries())assert.ok(h.dialogs[0].items[index].label.includes(label));
        assert.ok(h.dialogs[0].items[0].label.includes('P'));assert.ok(h.notices[0].includes(copy.opened));
        assert.equal(f.c.inspectConversation(h.activated[0]).projectId,null);assert.deepEqual(f.c.inspectConversation(f.cid),before);f.pass();
    });
    test(`independent automatic UI language uses captured host ${locale}`,async t=>{
        const f=await managedWorld(t),h=host(f,locale,{hostLanguage:locale});
        assert.equal(f.c.getConversationLanguage(f.cid).replyLanguage,null);
        assert.equal(await newConversationAction(h.value,'',f.cid),'completed');
        assert.equal(h.dialogs[0].title,copy.title);assert.ok(h.notices[0].includes(copy.opened));
        assert.equal(f.c.getConversationLanguage(f.cid).replyLanguage,null);f.pass();
    });
    test(`independent ${locale} cancellation allocates no conversation`,async t=>{
        const f=await managedWorld(t);language(f,locale);const before=f.c.listConversations(),h=host(f,locale,{chooseItems:async()=> 'cancel'});
        assert.equal(await newConversationAction(h.value,'',f.cid),'cancelled');assert.deepEqual(f.c.listConversations(),before);assert.deepEqual(h.notices,[]);assert.deepEqual(h.activated,[]);f.pass();
    });
    for(const boundary of ['picker','defaults'])test(`independent ${locale} entry rejects language drift during ${boundary}`,async t=>{
        const f=await managedWorld(t);language(f,locale);const before=f.c.listConversations().length,other=locale==='ko'?'en':'ko';
        const h=host(f,locale,boundary==='picker'?{chooseItems:async()=>{language(f,other);return 'root';}}:{});
        if(boundary==='defaults'){const original=f.models.catalogue.bind(f.models);f.models.catalogue=async()=>{const result=await original();language(f,other);return result;};}
        await assert.rejects(newConversationAction(h.value,boundary==='picker'?'':'root',f.cid),e=>e.message.includes(copy.changed));
        assert.equal(f.c.listConversations().length,before);assert.deepEqual(h.activated,[]);assert.deepEqual(h.notices,[]);f.pass();
    });
    test(`independent ${locale} postcreation language drift retains identity and captured recovery language`,async t=>{
        const f=await managedWorld(t);language(f,locale);const before=f.c.listConversations().length;let retained;
        const h=host(f,locale,{create:async(projectId,validate)=>{const result=await f.models.newConversation({projectId},validate);retained=result.conversationId;language(f,locale==='ko'?'en':'ko');return result;}});
        await assert.rejects(newConversationAction(h.value,'root',f.cid),e=>e.code==='CONVERSATION_CREATED'&&e.message.includes(copy.retained)&&e.message.includes(retained)&&e.recovery.includes('/resume '+retained));
        assert.equal(f.c.listConversations().length,before+1);assert.equal(f.c.inspectConversation(retained).workId,null);assert.deepEqual(h.activated,[]);f.pass();
    });
    test(`independent ${locale} recovery opens only the retained destination`, async t => {
        const f = await managedWorld(t);
        language(f, locale);
        f.c.setDraft({conversationId: f.cid, expectedRevision: 0, text: 'Original draft 한글'});
        const before = f.c.inspectConversation(f.cid), count = f.c.listConversations().length;
        let retained, failure, selected = f.cid, canOpen = false;
        const h = host(f, locale, {
            isCurrent: id => id === selected,
            activate: async id => { retained = id; throw Error('Controlled activation failure'); },
        });
        await assert.rejects(newConversationAction(h.value, 'root', f.cid), error => {
            failure = failurePresentation(error);
            return failure.detail.includes('Controlled activation failure') && failure.detail.includes('/resume ' + retained);
        });
        const action = uiText(locale, 'error.openCreatedConversation');
        const run = (choose, diagnostic = failure) => errorCommands({
            controller: f.c, isCurrent: h.value.isCurrent, failure: () => diagnostic, assertAvailable() {},
            choose, notice: h.value.notice,
            openConversation: async id => {
                if (!canOpen) throw Error('Controlled navigation retry failure');
                selected = id;
            },
            execute: () => assert.fail('Recovery must use navigation'),
        })[0].run('', f.cid);
        assert.equal(await run(async (_title, rows) => {
            assert.ok(rows.includes(action));
            return uiText(locale, 'error.back');
        }), 'cancelled');
        assert.equal(selected, f.cid);
        const forged = failurePresentation({code: 'CONVERSATION_CREATED', message: 'Untrusted', created: failure.createdConversation});
        assert.equal(await run(async (_title, rows) => {
            assert.ok(!rows.includes(action));
        }, forged), 'cancelled');
        assert.equal(await run(async () => action), 'cancelled');
        assert.equal(selected, f.cid);
        assert.equal(h.notices.at(-1), uiText(locale, 'error.createdConversationOpenFailed'));
        canOpen = true;
        assert.equal(await run(async () => action), 'completed');
        assert.equal(selected, retained);
        selected = f.cid;
        assert.equal(await run(async (_title, rows) => {
            assert.ok(rows.includes(action));
            await f.c.archiveConversation({conversationId: retained, expectedGeneration: f.c.inspectConversation(retained).generation});
            return action;
        }), 'cancelled');
        assert.equal(selected, f.cid);
        assert.equal(h.notices.at(-1), uiText(locale, 'error.createdConversationChanged'));
        assert.deepEqual(f.c.inspectConversation(f.cid), before);
        assert.equal(f.c.store.one('SELECT COUNT(*) AS n FROM conversations').n, count + 1);
        assert.equal(f.calls.length, 0);
        f.pass();
    });
}
