import assert from 'node:assert/strict';
import test from 'node:test';
import {accountSetupHoldGuidance, inspectAccountSetupHold, reviewAccountSetupHold} from '../../dist/ui/account-setup-hold.js';
import {translator} from '../../dist/ui/i18n.js';

const target = 'owner-conversation';
const blockerId = 'other-conversation';
function blocker(conversationId, next = 'inputs') {
    return {kind:'conversation', conversationId, generation:2, directionRevision:3, projectId:'P', workId:null, next};
}
function fixture({held = blocker(blockerId), readError = false, goal = null, locale = 'en', choices = []} = {}) {
    const f = {held, readError, goal, focused:target, choices, menus:[], actions:[], notices:[]};
    f.host = {
        controller: {
            inspectApplicationMutationBlocker() {
                if (f.readError) throw Error('Cannot read account mutation state');
                return f.held;
            },
            inspectConversation(id) {
                assert.equal(id,f.held.conversationId);
                return {...f.held, userLabel:'Retained source · 한글', deleted:false, archived:false, ...f.viewChanges};
            },
            conversationGoal: () => f.goal,
        },
        assertSource: () => assert.equal(f.focused,target),
        choose: async () => assert.fail('Expected stable choice values'),
        chooseItems: async (title,items) => {
            f.menus.push({title,items});
            const select = f.choices.shift();
            return typeof select === 'function' ? select() : select;
        },
        activate: async id => {f.actions.push(['activate',id]); f.focused = id;},
        execute: async (command,id) => {f.actions.push([command,id]); return 'completed';},
        notice: message => f.notices.push(message),
    };
    f.run = () => reviewAccountSetupHold(f.host,target,locale);
    return f;
}

test('only an initially eligible account setup proceeds to authentication', async () => {
    const f = fixture();
    f.held = undefined;
    const observed = inspectAccountSetupHold(f.host.controller);
    assert.deepEqual(observed,{kind:'eligible'});
    assert.deepEqual(accountSetupHoldGuidance(observed,'en'),[]);
    assert.equal(await f.run(),false);
    assert.deepEqual(f.menus,[]);
    assert.deepEqual(f.actions,[]);
    assert.equal(await reviewAccountSetupHold(f.host,target,'en',true),true);
    assert.deepEqual(f.notices,[translator('en')('account.holdChanged')]);
    assert.deepEqual(f.menus,[]);
    assert.deepEqual(f.actions,[]);
});

for (const locale of ['en','ko']) test(`the exact foreign account hold opens only its owner pane · ${locale}`, async () => {
    const t = translator(locale);
    const f = fixture({locale, choices:['open']});
    assert.equal(await f.run(),true);
    assert.deepEqual(f.actions,[['activate',blockerId]]);
    assert.equal(f.focused,blockerId);
    const [{title,items}] = f.menus;
    assert.equal(title, t('delegated.accountSetupHeld') + '\n' +
        t('delegated.accountBlocker.inputs',{conversation:'Retained source · 한글 · ' + blockerId}));
    assert.deepEqual(items.map(item => item.value),['back','open']);
    assert.equal(items[0].label,t('input.recoveryBack'));
});

test('a stale foreign hold repaints before offering a changed same-conversation recovery', async () => {
    const f = fixture({choices:[
        () => {f.held = blocker(target); return 'open';},
        'open',
    ]});
    assert.equal(await f.run(),true);
    assert.equal(f.menus.length,2);
    assert.deepEqual(f.actions,[['/inputs',target]]);
});

test('required account setup recovery follows the current same-conversation goal', async () => {
    const goal = {goalId:'goal',revision:4,state:'WAITING_INPUT'};
    const f = fixture({held:blocker(target),goal,choices:['open']});
    assert.equal(await f.run(),true);
    assert.deepEqual(f.actions,[['/goal',target]]);
    assert.ok(f.menus[0].title.includes(translator('en')('account.holdGoal',{conversation:'Retained source · 한글 · ' + target})));
    const changed = fixture({held:blocker(target),goal,choices:[
        () => {changed.goal = {...goal,state:'CANCELLED'};return 'open';},
        'open',
    ]});
    assert.equal(await changed.run(),true);
    assert.equal(changed.menus.length,2);
    assert.deepEqual(changed.actions,[['/inputs',target]]);
});

test('an exact idle resource reclaim still uses the existing explicit route', async () => {
    const f = fixture({held:blocker(target,'role-reclaim'),goal:{goalId:'goal',revision:4,state:'PAUSED'},choices:['open']});
    assert.equal(await f.run(),true);
    assert.deepEqual(f.actions,[['/reclaim',target]]);
});

test('account hold review inside goal setup opens the original inputs without nesting /goal', async () => {
    const f = fixture({held:blocker(target),goal:{goalId:'goal',revision:4,state:'PAUSED'},choices:['open']});
    f.host.goalSetup = true;
    assert.equal(await f.run(),true);
    assert.deepEqual(f.actions,[['/inputs',target]]);
    assert.ok(f.menus[0].title.includes(translator('en')('delegated.accountBlocker.inputs',{
        conversation:'Retained source · 한글 · ' + target,
    })));
});

test('a readiness hold inside goal setup offers only Back to the existing setup', async () => {
    const f = fixture({held:blocker(target,'readiness'),goal:{goalId:'goal',revision:4,state:'PAUSED'},choices:['back']});
    f.host.goalSetup = true;
    assert.equal(await f.run(),true);
    assert.deepEqual(f.menus[0].items.map(item => item.value),['back']);
    assert.ok(f.menus[0].title.includes(translator('en')('account.holdGoalSetup',{
        conversation:'Retained source · 한글 · ' + target,
    })));
    assert.deepEqual(f.actions,[]);
});

test('an unavailable or mismatched blocker is not treated as a free account route', async () => {
    const f = fixture({choices:['back']});
    f.viewChanges = {generation:3};
    assert.deepEqual(inspectAccountSetupHold(f.host.controller),{kind:'unavailable'});
    assert.equal(await f.run(),true);
    assert.deepEqual(f.menus[0].items.map(item => item.value),['back','refresh']);
    assert.ok(f.menus[0].title.includes(translator('en')('account.holdUnavailable')));
    assert.deepEqual(f.actions,[]);
    const recovered = fixture({readError:true,choices:[
        () => {recovered.readError = false; recovered.held = undefined; return 'refresh';},
    ]});
    assert.equal(await recovered.run(),true);
    assert.deepEqual(recovered.notices,[translator('en')('account.holdChanged')]);
    assert.deepEqual(recovered.actions,[]);
});
