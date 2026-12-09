import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {openController} from '../../dist/controller/index.js';
import {goalCommands} from '../../dist/ui/goal-commands.js';
import {uiText} from '../../dist/ui/i18n.js';
import {scripted} from '../controller/effect-fixture.mjs';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

let root;
after(async () => { if (root) await fs.rm(root, {recursive:true,force:true}); });

async function settledAnswer(t) {
    root ??= await temporaryDirectory('goal-answer-continuation');
    const home = path.join(root, 'home');
    const originalTmp = process.env.TMPDIR;
    const controller = await openController({installationHome:home});
    process.env.TMPDIR = path.join(home, 'artifacts');
    t.after(async () => {
        await controller.close();
        if (originalTmp === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = originalTmp;
    });
    const id = controller.createConversation().conversationId;
    const goal = controller.createGoal({endpoint:'response',conversationId:id,objective:'Choose a design',criteria:['Keep the exact owner choice']});
    let calls = 0;
    const model = scripted(() => ++calls === 1 ? {
        tool:{name:'goal_progress',arguments:{disposition:'need-owner',plan:'Use the chosen design',
            nextAction:'Choose dark or light',reason:'Owner choice needed',resultIds:[]}},
    } : {text:'Choose dark or light?'});
    model.provider = 'goal-answer-continuation-' + randomUUID();
    model.definition.api = 'goal-answer-continuation-api-' + randomUUID();
    controller.startGoal({goalId:goal.goalId,expectedRevision:goal.revision,model});
    const waiting = await controller.waitGoal(goal.goalId);
    assert.equal(waiting.state, 'WAITING_INPUT', waiting.reason);
    await Promise.allSettled([...controller.goals.tasks]);
    const view = controller.inspectConversation(id);
    const text = 'Use dark, please';
    const draft = controller.setDraft({conversationId:id,expectedRevision:view.draft.revision,text});
    const source = controller.inspectGoalOwnerInput(id);
    assert.ok(source);
    const receipt = await controller.queueConversationInputWithContext({conversationId:id,expectedGeneration:view.generation,
        draftRevision:draft.revision,text,mode:'idle'},undefined,'retain',true,source);
    assert.equal(receipt.acknowledgedDraft.text, '');
    const original = controller.inspectConversationInputs(id).find(input => input.inputId === receipt.inputId);
    assert.equal(original.text, text);
    assert.equal(original.state, 'QUEUED');
    const context = {goalId:source.goalId,revision:source.revision,inputId:receipt.inputId,
        fingerprint:original.fingerprint,isCurrent:() => true};
    const readRetainedRows = () => ({
        input:controller.store.one('SELECT * FROM conversation_inputs WHERE id=?',receipt.inputId),
        source:controller.store.one('SELECT * FROM sources WHERE id=?',receipt.sourceId),
    });
    const retainedRows = readRetainedRows();
    assert.ok(retainedRows.input && retainedRows.source);
    const ledger = () => Object.fromEntries(['runs','goal_attempts','works','budgets'].map(table => [table,
        controller.store.all('SELECT * FROM ' + table + ' ORDER BY rowid') ]));
    function verifyStillSaved(before) {
        assert.deepEqual(ledger(), before);
        assert.equal(calls, 2);
        assert.equal(controller.inspectGoal(source.goalId).startedAttempts, 1);
        assert.deepEqual(controller.pendingGoalInput(source.goalId).map(row => row.inputId), [receipt.inputId]);
        assert.deepEqual(readRetainedRows(), retainedRows);
        const saved = controller.inspectConversationInputs(id).find(input => input.inputId === receipt.inputId);
        assert.equal(saved.state, 'QUEUED');
        assert.equal(saved.text, text);
    }
    return {controller,id,model,context,ledger,verifyStillSaved};
}

function command(f, overrides) {
    const unexpected = action => () => assert.fail(`Focused answer opened ${action}`);
    return goalCommands({controller:f.controller,isCurrent:() => true,locale:() => 'en',notice(){},
        choose:unexpected('a picker'),input:unexpected('a form'),show:unexpected('the retained request pager'),
        readiness:unexpected('readiness'),inputs:unexpected('input recovery'),resolve:unexpected('model resolution'),...overrides})[0];
}

for (const held of ['another receipt fingerprint','known setup','lost editor ownership','original work allowance','unavailable work allowance']) {
    test(`focused goal answer stays queued before model resolution with ${held}`, async t => {
        const f = await settledAnswer(t);
        if (held === 'original work allowance') {
            const work = f.controller.inspectConversation(f.id).workId;
            f.controller.store.run("UPDATE budgets SET lim=consumed WHERE lineage=(SELECT lineage FROM works WHERE id=?) AND kind='execution'",work);
        }
        if (held === 'unavailable work allowance') {
            const work = f.controller.inspectConversation(f.id).workId;
            f.controller.store.run("DELETE FROM budgets WHERE lineage=(SELECT lineage FROM works WHERE id=?) AND kind='resolution'",work);
        }
        const before = f.ledger();
        const notices = [];
        const answer = {...f.context};
        if (held === 'another receipt fingerprint') answer.fingerprint = 'different retained request';
        if (held === 'lost editor ownership') answer.isCurrent = () => false;
        const result = await command(f,{notice:message => notices.push(message),setupRequired:() => held === 'known setup'})
            .run('resume',f.id,{submittedGoalAnswer:answer});
        assert.equal(result, 'cancelled');
        assert.deepEqual(notices, [uiText('en','input.goalAnswerReceived')]);
        f.verifyStillSaved(before);
    });
}

for (const drift of ['editor','language','goal state','setup','work allowance']) {
    test(`focused goal answer stays queued when ${drift} changes during model resolution`, async t => {
        const f = await settledAnswer(t);
        let before = f.ledger();
        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();
        let currentEditor = true;
        let setupRequired = false;
        const running = command(f,{setupRequired:() => setupRequired,resolve:async () => {
            entered.resolve();
            await release.promise;
            return {model:f.model};
        }}).run('resume',f.id,{submittedGoalAnswer:{...f.context,isCurrent:() => currentEditor}});
        try {
            await Promise.race([entered.promise,running.then(() => assert.fail('The exact answer never reached model resolution'))]);
            const view = f.controller.inspectConversation(f.id);
            if (drift === 'editor') {
                f.controller.setDraft({conversationId:f.id,expectedRevision:view.draft.revision,text:'New unsent draft'});
                currentEditor = false;
            } else if (drift === 'language') {
                const language = f.controller.getConversationLanguage(f.id);
                f.controller.setConversationLanguage({conversationId:f.id,expectedGeneration:view.generation,
                    expectedRevision:language.revision,replyLanguage:'ko'});
            } else if (drift === 'goal state') {
                await f.controller.pauseGoal({goalId:f.context.goalId,expectedRevision:f.context.revision,reason:'Owner paused during resolution'});
            } else if (drift === 'work allowance') {
                f.controller.store.run("UPDATE budgets SET lim=consumed WHERE lineage=(SELECT lineage FROM works WHERE id=?) AND kind='execution'",view.workId);
                before = f.ledger();
            } else {
                setupRequired = true;
            }
        } finally {
            release.resolve();
        }
        await assert.rejects(running, error => error instanceof Error && !!error.message);
        f.verifyStillSaved(before);
        assert.equal(f.controller.inspectConversation(f.id).draft.text,drift === 'editor' ? 'New unsent draft' : '');
    });
}

test('a later typed goal resume still reviews the saved answer and defaults to Back', async t => {
    const f = await settledAnswer(t);
    const before = f.ledger();
    let pages = 0;
    let choices = 0;
    const result = await command(f,{show:async(title,body,primary) => {
        pages++;
        assert.ok(title.includes(uiText('en','goal.inputReview')));
        assert.match(body,/Use dark, please/);
        assert.equal(primary?.label,uiText('en','review.openConfirmation'));
        await primary.run();
    },choose:async (title,rows) => {
        choices++;
        assert.equal(title,uiText('en','goal.inputConfirmTitle'));
        assert.equal(rows[0],uiText('en','input.recoveryBackUnchanged'));
        return rows[0];
    }}).run('resume',f.id);
    assert.equal(result, 'cancelled');
    assert.equal(pages, 1);
    assert.equal(choices, 1);
    f.verifyStillSaved(before);
});

test('unavailable owner allowance keeps goal details and retained input inspection reachable', async t => {
    const f=await settledAnswer(t),work=f.controller.inspectConversation(f.id).workId;
    f.controller.store.run("DELETE FROM budgets WHERE lineage=(SELECT lineage FROM works WHERE id=?) AND kind='resolution'",work);
    const before=f.ledger();let menus=0,details=0;
    const result=await command(f,{
        choose:async (_title,rows)=>{
            menus++;
            assert.ok(rows.includes(uiText('en','goal.inspectInputs')));
            assert.ok(!rows.includes(uiText('en','goal.resume')));
            return uiText('en',menus===1?'goal.details':'goal.close');
        },
        show:async (title,body)=>{details++;assert.equal(title,uiText('en','goal.details'));assert.match(body,/Choose a design/);},
    }).run('',f.id);
    assert.equal(result,'cancelled');assert.equal(menus,2);assert.equal(details,1);f.verifyStillSaved(before);
});
