import test from 'node:test';
import assert from 'node:assert/strict';
import {activeOrdinaryWaitBranches,managedChangeCompletionNotice,taskPresentation} from '../../dist/ui/task-presentation.js';
import {delegatedWaitStatus} from '../../dist/ui/recorded-delegated-result.js';
import { ControllerError } from '../../dist/controller/types.js';
import { captureManagedResume, observeConversationTasks } from '../../dist/ui/task-observation.js';
import { presentInputs } from '../../dist/ui/input-presentation.js';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';

function conversation(extra = {}) {
    return {conversationId: 'owner', label: 'Owner request', projectId: 'project', generation: 1, state: 'IDLE',
        historyRef: null, nativeSessionId: null, workId: null, parentId: null, relationRevision: 0, directionRevision: 0,
        draft: {revision: 0, text: ''}, scroll: {entryId: null, offset: 0, followEnd: true}, humanLastUsed: 0,
        inputNeeded: false, archived: false, deleted: false, ...extra};
}
function display(overrides = {}) {
    return {
        localeFor: () => 'en', isSelected: () => false, managed: () => false,
        resume: () => undefined, inputState: () => undefined, navigatorRequestLabel: () => undefined,
        ...overrides,
    };
}

test('the navigator indexes its roster once and shares absent observations across panes and languages', () => {
    const rows = Array.from({ length: 32 }, (_, i) => conversation({ conversationId: 'c' + i }));
    let visits = 0;
    const roster = new Proxy(rows, {
        get(target, property, receiver) {
            if (typeof property === 'string' && /^\d+$/u.test(property)) visits++;
            return Reflect.get(target, property, receiver);
        },
    });
    let goals = 0, preparations = 0, results = 0, unavailable = true;
    const controller = {
        listConversations: () => roster,
        conversationGoal(id) {
            goals++;
            if (unavailable && id === 'c0') throw new ControllerError('GOAL_RECORD_UNAVAILABLE', 'damaged', 'inspect');
            return null;
        },
        inspectConversationChangePreparation() { preparations++; },
        inspectRecordedDelegatedResults() {
            results++;
            if (unavailable) throw Error('unavailable');
            return { entries: [], omitted: false, unavailable: false };
        },
    };
    const pass = observeConversationTasks(controller, display());
    for (const view of rows) {
        for (const locale of ['en', 'ko']) {
            const result = pass.summary(view, locale);
            assert.equal(pass.summary(view, locale), result);
            assert.equal(pass.recorded(view), undefined);
        }
    }
    assert.equal(visits, rows.length);
    assert.equal(goals, rows.length);
    assert.equal(preparations, rows.length);
    assert.equal(results, rows.length);
    unavailable = false;
    assert.equal(pass.goalStatus(rows[0]).unavailable, true);
    assert.equal(pass.recorded(rows[0]), undefined);
    const next = observeConversationTasks(controller, display());
    assert.equal(next.goalStatus(rows[0]).unavailable, false);
    assert.equal(next.recorded(rows[0]).unavailable, false);
    assert.equal(goals, rows.length + 1);
    assert.equal(results, rows.length + 1);
});

test('input previews use the running request and retain the last accepted input separately', () => {
    const owner = conversation({ state: 'RUNNING' });
    const calls = [];
    const controller = {
        listConversations: () => [owner],
        inspectConversationProgress(id) {
            calls.push(['progress', id]);
            return { initialInputId: 'running' };
        },
        inspectConversationInputStatus(...args) { calls.push(['input', ...args]); },
    };
    const state = { startingInputId: 'starting', recentAcceptedInputId: 'accepted', manualPending: false };
    const current = () => observeConversationTasks(controller, display({ inputState: () => state }));
    const pass = current();
    const sample = pass.inputs(owner);
    assert.deepEqual(sample, { activeInputId: 'running', previewInputId: 'accepted', pending: undefined });
    state.recentAcceptedInputId = 'new';
    assert.equal(pass.inputs(owner), sample);
    assert.equal(sample.previewInputId, 'accepted');
    assert.equal(pass.progress(owner).initialInputId, 'running');
    assert.deepEqual(calls, [['progress', 'owner'], ['input', 'owner', 'running', 'accepted']]);

    state.manualPending = true;
    const manual = current();
    assert.equal(manual.progress(owner), undefined);
    assert.deepEqual(manual.inputs(owner), { activeInputId: 'starting', previewInputId: 'new', pending: undefined });
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2], ['input', 'owner', 'starting', 'new']);
});

function inputLines(observation, options = {}) {
    const shown = presentInputs(observation, {
        view: conversation({ state: 'RUNNING' }), processing: true, savedGoalRequest: false, locale: 'en', width: 280,
        ...options,
    });
    return { ...shown, outgoing: stripTerminalSequences(shown.outgoing), notice: stripTerminalSequences(shown.notice) };
}

test('only the exact waiting request is subtracted or hidden in the input preview', () => {
    const pending = {
        count: 4, reserved: 1, waiting: 3, reconciliationCount: 0, activeInputWaiting: true,
        waitingInputIds: ['a', 'b'], waitingPreviews: ['same', 'same'], waitingModes: ['steer', 'follow-up'],
        activeOwnerPreview: 'same',
    };
    const show = (activeInputId, previewInputId, values) =>
        inputLines({ activeInputId, previewInputId, pending: { ...pending, ...values } });

    // An explicit retry can be outside the two preview rows. Equal text does not imply equal IDs.
    assert.deepEqual(show('c', 'c'), {
        retained: false, outgoing: 'same', notice: 'Sent inputs waiting · 2 · Add to current response: same',
    });
    assert.equal(show('c', 'a').notice, 'Sent inputs waiting · 2 · Add to current response');
    assert.equal(show('a', 'a').notice, 'Sent inputs waiting · 2 · After current response: same');
    assert.equal(show('a', 'b').notice, 'Sent inputs waiting · 2 · After current response');
    assert.equal(show('reserved', 'reserved', { activeInputWaiting: false }).notice,
        'Sent inputs waiting · 3 · Add to current response: same');
    assert.deepEqual(inputLines({}), { retained: false, outgoing: '', notice: '' });
});

test('uncertain delivery takes precedence over a diagnostic, a retained preview and a saved goal', () => {
    const pending = {
        count: 2, waiting: 1, preview: 'text\twith\ncontrols', activeOwnerPreview: 'outgoing',
        deliveryIssue: { count: 1, reason: '\x1b[31mINPUT_DELIVERY_CHECK_STOPPED\x1b[0m' }, reconciliationCount: 1,
    };
    const saved = { savedGoalRequest: true };
    assert.deepEqual(inputLines({ pending }, saved), {
        retained: true, outgoing: '', notice: 'Request delivery is uncertain · 1 · /inputs to review',
    });
    pending.reconciliationCount = 0;
    const issue = inputLines({ pending }, { ...saved, locale: 'ko' });
    assert.match(issue.notice, /요청 접수 후 전달 확인이 중단되었습니다\./u);
    assert.doesNotMatch(issue.notice, /INPUT_DELIVERY_CHECK_STOPPED|outgoing/u);
    delete pending.deliveryIssue;
    const settling = { view: conversation({ state: 'SETTLING' }) };
    assert.deepEqual(inputLines({ pending }, settling), {
        retained: true, outgoing: '', notice: 'Retained request · 2 pending · /inputs to inspect · text with controls',
    });
    assert.deepEqual(inputLines({ pending }, { ...settling, ...saved }), { retained: true, outgoing: '', notice: '' });
    assert.equal(inputLines({ pending: { ...pending, preview: '' } }, { processing: false }).notice,
        'Retained request · 2 pending · /inputs to inspect');
});

test('outgoing previews keep whole code points and remove terminal commands', () => {
    const pending = {
        activeOwnerPreview: 'a'.repeat(159) + '🚀x', waiting: 1, activeInputWaiting: true,
        waitingInputIds: ['a'], waitingPreviews: ['first'], reconciliationCount: 0,
    };
    const shown = (view = conversation()) => inputLines({ activeInputId: 'a', previewInputId: 'a', pending }, { view });
    assert.equal(shown().outgoing, 'a'.repeat(159) + '🚀…');
    pending.activeOwnerPreview = '\x1b[32muser\rinput\x1b[0m';
    assert.equal(shown().outgoing, 'user input');
    const narrow = presentInputs({ activeInputId: 'a', previewInputId: 'a', pending }, {
        view: conversation({ state: 'RUNNING' }), processing: true, savedGoalRequest: false, locale: 'ko', width: 7,
    });
    assert.doesNotMatch(narrow.outgoing, /\x1b\[32m|\r/u);
    assert.ok(visibleWidth(narrow.outgoing) <= 7);
    assert.equal(stripTerminalSequences(narrow.outgoing), 'user i…');
    assert.equal(shown(conversation({ archived: true })).outgoing, '');
    assert.equal(shown(conversation({ deleted: true })).outgoing, '');
});

const present = (view, extra = {}) => taskPresentation({view, roster: [view], locale: 'en', ...extra});
const goal = (view, state) => ({conversationId: view.conversationId, state, startedAttempts: 2, turnLimit: 8,
    nextAction: 'Wait for the owner to provide the deployment result', reason: '\x1b[31mOriginal work execution allowance exhausted\x1b[0m'});

test('a current original stopped dependency shows interruption and unresolved cleanup without replacing its WAIT',()=>{
    const owner=conversation({state:'WAITING',workId:'owner-work'}),child=conversation({conversationId:'child',workId:'child-work',parentId:'owner'});
    const target={assignmentId:'original',conversationId:'child',workId:'child-work',state:'UNAVAILABLE',cleanupUnconfirmed:true};
    const wait={conversationId:'owner',workId:'owner-work',generation:1,directionRevision:0,omitted:0,targets:[target]};
    const recorded={entries:[],omitted:false,unavailable:false,directAssignmentStops:[{...target,direct:true,candidate:'present'}]};
    const input={roster:[child],wait,recordedDelegatedResults:recorded};
    const before=structuredClone({owner,input});
    for(const locale of ['en','ko']){
        const result=present(owner,{...input,locale});
        assert.match(result.waitingStatus,locale==='en'?/Execution stopped.*cleanup unconfirmed/:/실행 중단.*정리 확인 필요/);
        assert.equal(result.stoppedWaitStatus,result.waitingStatus);
        assert.ok(result.navigatorSummary.startsWith(result.stoppedWaitStatus));
        assert.ok(result.lines.some(line=>line.includes('#child')&&line.includes(result.stoppedWaitStatus)));
        assert.equal(result.attention,true);
    }
    assert.deepEqual({owner,input},before,'Presentation cannot settle cleanup, clear WAIT, consume input or grant recovery');
    assert.equal(present({...owner,inputNeeded:true},input).stoppedWaitStatus,undefined,'Owner input keeps its stronger current priority');
    const changed=[
        {recordedDelegatedResults:undefined},
        {recordedDelegatedResults:{...recorded,directAssignmentStops:[]}},
        ...['assignmentId','conversationId','workId'].map(key=>({recordedDelegatedResults:{...recorded,directAssignmentStops:[{...recorded.directAssignmentStops[0],[key]:'foreign'}]}})),
        {wait:{...wait,generation:2}}, {wait:{...wait,directionRevision:1}}, {wait:{...wait,workId:'other'}},
        {wait:{...wait,settlementUnconfirmed:true}}, {wait:{...wait,omitted:1}},
        {wait:{...wait,targets:[{...target,state:'RUNNING'}]}},
        ...['RUNNING','QUEUED','SETTLING','UNKNOWN'].map(state=>({roster:[{...child,state}]})),
        {roster:[{...child,inputNeeded:true}]},
        {activeChildWorks:new Set(['child-work'])},
        {roster:[child,conversation({conversationId:'live-role',workId:'child-work',role:'challenger',state:'RUNNING'})]},
        {waitActivities:[{workId:'child-work',state:'ACTIVE',recordedPhase:'CHECKING',activeCheck:{id:'check',phase:'running'}}]},
    ];
    for(const update of changed)assert.equal(present(owner,{...input,...update}).stoppedWaitStatus,undefined,JSON.stringify(update));
    const live=conversation({conversationId:'live',workId:'live-work',state:'RUNNING'});
    const mixed=present(owner,{...input,roster:[child,live],wait:{...wait,targets:[target,{assignmentId:'live-assignment',conversationId:'live',workId:'live-work',state:'RUNNING'}]}});
    assert.equal(mixed.stoppedWaitStatus,undefined);
    assert.match(mixed.waitingStatus,/1 active.*1 stopped/);
    assert.doesNotMatch(mixed.waitingStatus,/Execution stopped/);
    for(const workId of [null,undefined,'']){
        const unavailable=delegatedWaitStatus({...target,workId,direct:true},'en');
        assert.match(unavailable,/unconfirmed/i);
        assert.doesNotMatch(unavailable,/stopped/i,'An unavailable custody fallback proves uncertainty, not stopped execution');
    }
});

test('nested wait activity requires a current accepted branch and corroborated execution',()=>{
    const root=conversation({state:'WAITING',workId:'root-work',projectId:null});
    const middle=conversation({conversationId:'middle',state:'WAITING',workId:'middle-work'});
    const leaf=conversation({conversationId:'leaf',state:'RUNNING',workId:'leaf-work'});
    const target=view=>({assignmentId:view.conversationId+'-assignment',conversationId:view.conversationId,workId:view.workId,state:view.state});
    const wait=(view,targets)=>({conversationId:view.conversationId,workId:view.workId,generation:view.generation,directionRevision:view.directionRevision,omitted:0,targets});
    const outer=wait(root,[target(middle)]),inner=wait(middle,[target(leaf)]);
    const check=(outerWait=outer,innerWait=inner,rows=[root,middle,leaf],live=()=>false)=>
        [...activeOrdinaryWaitBranches(outerWait, new Map(rows.map(row => [row.conversationId, row])), () => innerWait, live)];
    assert.deepEqual(check(),['middle-work']);
    for(const changed of [{...inner,conversationId:'other'},{...inner,workId:'other'},
        {...inner,generation:2},{...inner,directionRevision:1},{...inner,omitted:1},{...inner,settlementUnconfirmed:true},null])
        assert.deepEqual(check(outer,changed),[]);
    for(const changed of [{...leaf,archived:true},{...leaf,deleted:true},{...leaf,workId:'replaced'},
        {...leaf,state:'IDLE'},{...leaf,state:'UNKNOWN'},{...leaf,projectId:'other-project'}])
        assert.deepEqual(check(outer,inner,[root,middle,changed]),[]);
    for(const state of ['COMPLETE','UNAVAILABLE','CANCELLED','RECOVERY_READY'])
        assert.deepEqual(check({...outer,targets:[{...target(middle),state}]},inner,[root,{...middle,state:'RUNNING'},leaf],()=>true),[]);
    assert.deepEqual(check({...outer,settlementUnconfirmed:true}),[]);
    assert.deepEqual(check({...outer,targets:[{...target(middle),cleanupUnconfirmed:true}]}),[]);
    assert.deepEqual(check(outer,{...inner,targets:[target(root)]}),[]);
    assert.deepEqual(check(outer,inner,[root,middle,{...leaf,state:'IDLE'}],work=>work==='leaf-work'),['middle-work']);
});

test('one clean queued goal request replaces the unanswered question with its existing goal controls',()=>{
    const view=conversation(),g=goal(view,'WAITING_INPUT');
    const pending={count:1,waiting:1,reserved:0,reconciliationCount:0,firstQueuedInputId:'original-answer'};
    const before=structuredClone({view,g,pending});
    const result=present(view,{goal:g,pendingGoalInput:pending});
    assert.equal(result.savedGoalRequest,true);
    assert.equal(result.idleStatus,'Goal request saved · /goal');
    assert.deepEqual(result.lines,['Goal request saved · /goal','Goal turns 2/8']);
    assert.doesNotMatch(result.navigatorSummary,/needs owner input|Wait for the owner|\/inputs/u);
    assert.deepEqual({view,g,pending},before);
    for(const changed of [undefined,{...pending,count:2,waiting:2},{...pending,reserved:1},
        {...pending,firstQueuedInputId:null},{...pending,reconciliationCount:1},
        {...pending,deliveryIssue:{count:1,reason:'Original delivery is unresolved'}}]){
        const held=present(view,{goal:g,pendingGoalInput:changed});
        assert.equal(held.savedGoalRequest,undefined);
        assert.match(held.lines.join('\n'),/Goal needs owner input/u);
        assert.ok(held.lines.some(line=>line.includes(g.nextAction)));
    }
    for(const changed of [{...view,state:'UNKNOWN'},{...view,inputNeeded:true},{...view,archived:true},{...view,deleted:true}])
        assert.equal(present(changed,{goal:g,pendingGoalInput:pending}).savedGoalRequest,undefined);
});

test('managed start reports its live phase once in the navigator and preserves higher-priority holds', () => {
    const owner = conversation({workId: 'W'});
    const activity = {workId: 'W', state: 'ACTIVE', recordedPhase: 'BASE_CAPTURING', activationPending: true};
    const rules = present(conversation(), {managedPreparation: 'rules'});
    assert.equal(rules.navigatorSummary, 'Reading workflow rules');
    const live = present(owner, {changeActivity: activity, managedPreparation: 'capture'});
    assert.equal(live.preparationStatus, 'Capturing project snapshot');
    assert.equal(live.navigatorSummary, live.preparationStatus);
    assert.equal(live.attention, false);
    assert.deepEqual(live.lines, []);
    const retained = present(owner, {changeActivity: activity, managedPending: true});
    assert.equal(retained.preparationStatus, undefined);
    assert.equal(retained.attention, true);
    const input = present({...owner, inputNeeded: true}, {changeActivity: activity, managedPreparation: 'capture'});
    assert.equal(input.preparationStatus, undefined);
    assert.equal(input.attention, true);
    const unknown = present(owner, {changeActivity: {...activity, state: 'UNKNOWN'}, managedPreparation: 'capture'});
    assert.equal(unknown.preparationStatus, undefined);
    assert.equal(unknown.attention, true);
});

test('an idle coordinator shows active related work without claiming a dependency or retargeting input', () => {
    const owner = conversation(), child = conversation({conversationId: 'child', parentId: owner.conversationId, workId: 'child-work', state: 'RUNNING'});
    const result = present(owner, {roster: [owner, child], goal: goal(owner, 'COMPLETED')});
    assert.equal(result.resourceLabel, 'Conversation idle');
    assert.equal(result.idleStatus, 'Related work in progress: 1');
    assert.equal(result.navigatorSummary, 'Related work in progress: 1');
    assert.doesNotMatch(result.lines.join('\n'), /waiting for|dependency|ready|complete/i);
    assert.equal(owner.state, 'IDLE');
});

test('multiple awaited tasks summarize live, returned, stopped and unverified work without claiming success',()=>{
    const owner=conversation({state:'WAITING',workId:'owner-work'});
    const rows=[['live','RUNNING','RUNNING'],['returned','IDLE','COMPLETE'],['failed','IDLE','UNAVAILABLE'],['nested','WAITING','WAITING']];
    const roster=rows.map(([id,state])=>conversation({conversationId:id,workId:id+'-work',parentId:'owner',state}));
    const wait={conversationId:'owner',workId:'owner-work',generation:owner.generation,directionRevision:owner.directionRevision,omitted:0,
        targets:rows.map(([id,,state])=>({assignmentId:id+'-assignment',conversationId:id,workId:id+'-work',state}))};
    const before=structuredClone({owner,roster,wait});
    for(const locale of ['en','ko']){
        const result=present(owner,{roster,wait,locale});
        assert.match(result.waitingStatus,locale==='ko'?/1개 진행.*1개 결과 도착.*1개 중단.*1개 대기/:/1 active.*1 returned.*1 stopped.*1 waiting/);
        assert.equal(result.attention,true);
        assert.ok(result.lines.some(line=>line.includes('#nested')));
        assert.doesNotMatch(result.waitingStatus,/success|completed|성공|완료/iu);
    }
    const hidden=present(owner,{roster:[],wait,locale:'en'});
    assert.match(hidden.waitingStatus,/0 active.*1 returned.*1 stopped.*2 waiting/);
    assert.deepEqual({owner,roster,wait},before);
});

test('a retained stage survives settlement without keeping the owner or parent progress timer active', () => {
    const parent = conversation({workId: 'owner-work'});
    const child = conversation({conversationId: 'child', parentId: 'owner', workId: 'child-work'});
    const record = {workId: child.workId, state: 'ACTIVE', recordedPhase: 'REVIEW_READY'};
    const live = new Set([child.workId]);
    const observe = () => observeConversationTasks({
        listConversations: () => [parent, child],
        inspectChangeActivity: id => id === child.workId ? record : undefined,
        hasLiveChangeOperation: id => live.has(id),
    }, display());
    const running = observe();
    assert.equal(running.hasLiveChange(child), true);
    assert.equal(running.hasLiveChange(parent), true);
    live.clear();
    const settled = observe();
    assert.equal(settled.hasLiveChange(child), false);
    assert.equal(settled.hasLiveChange(parent), false);
    assert.equal(settled.change(child.workId), record);
    live.add(parent.workId);
    assert.equal(observe().hasLiveChange(parent), true);
});

test('running roles keep related progress visible while their direct owner conversation is idle', () => {
    const owner = conversation({workId: 'parent-work'});
    const child = conversation({conversationId: 'child', parentId: 'owner', workId: 'child-work'});
    const alias = conversation({conversationId: 'another-child', parentId: 'owner', workId: 'child-work', state: 'RUNNING'});
    const activeChildWorks = new Set(['child-work', 'unrelated-work', 'parent-work']);
    const result = present(owner, {roster: [child, alias], activeChildWorks});
    assert.equal(result.resourceLabel, 'Conversation idle');
    assert.equal(result.idleStatus, 'Related work in progress: 1');
    assert.equal(result.waitingStatus, undefined);
    assert.equal(result.attention, false);
    assert.equal(present(owner, {roster: [child], activeChildWorks, locale: 'ko'}).idleStatus, '관련 작업 1개 진행 중');

    const inactive = present(owner, {roster: [child], activeChildWorks: new Set()});
    assert.equal(inactive.idleStatus, undefined);
    const unrelated = present(owner, {activeChildWorks, roster: [
        {...child, archived: true},
        {...child, parentId: 'another-parent'},
        {...child, workId: 'parent-work'},
        {...child, role: 'planner'},
    ]});
    assert.equal(unrelated.idleStatus, undefined);
});

test('current role activity follows exact work identity independently of the navigation tree', () => {
    const owner = conversation({workId: 'W'}), reviewer = conversation({conversationId: 'reviewer', parentId: 'another-parent', workId: 'W', role: 'reviewer', state: 'RUNNING'});
    const unrelated = conversation({conversationId: 'other-reviewer', parentId: owner.conversationId, workId: 'OTHER', role: 'implementer', state: 'RUNNING'});
    const result = present(owner, {roster: [owner, reviewer, unrelated]});
    assert.equal(result.idleStatus, 'Working on this change: Reviewing');
    assert.ok(result.lines.includes('Related work in progress: 1'));
    assert.doesNotMatch(result.lines.join('\n'), /Implementing|dependency|waiting for/i);
});

test('archived, deleted, idle and reparented conversations do not invent active child work', () => {
    const owner = conversation();
    const roster = [owner,
        conversation({conversationId: 'archived', parentId: 'owner', state: 'RUNNING', archived: true}),
        conversation({conversationId: 'deleted', parentId: 'owner', state: 'RUNNING', deleted: true}),
        conversation({conversationId: 'settled', parentId: 'owner', state: 'IDLE'}),
        conversation({conversationId: 'reparented', parentId: 'another-parent', state: 'RUNNING'}),
    ];
    const result = present(owner, {roster});
    assert.equal(result.idleStatus, undefined);
    assert.deepEqual(result.lines, []);
    assert.equal(result.navigatorSummary, 'Conversation idle');
});

test('cancelled work and unknown related cleanup take precedence over old review-ready stages', () => {
    const owner = conversation({workId: 'W'});
    const activity = {workId: 'W', state: 'CANCELLED', recordedPhase: 'REVIEW_READY', activationPending: false};
    const result = present(owner, {changeActivity: activity, managedPending: true});
    assert.equal(result.idleStatus, 'Change needs attention · /work to inspect');
    assert.equal(result.attention, true);
    assert.doesNotMatch(result.navigatorSummary, /ready|landed|merged/i);
    const child = conversation({conversationId: 'child', parentId: owner.conversationId, state: 'UNKNOWN'});
    const unknown = present(owner, {roster: [owner, child], goal: goal(owner, 'COMPLETED')});
    assert.equal(unknown.idleStatus, 'Related conversations need recovery: 1');
    assert.equal(unknown.attention, true);
});

test('idle activity distinguishes its current work from a related-conversation fallback', () => {
    const owner = conversation({workId:'W'});
    const child = conversation({conversationId:'child',parentId:'owner',state:'UNKNOWN'});
    const roster = [owner,child];
    const related = 'Related conversations need recovery: 1';
    const background = present(owner,{roster});
    assert.equal(background.idleOwnStatus,undefined);
    assert.equal(background.idleStatus,related);
    assert.ok(background.lines.includes(related));
    const checking = present(owner,{roster,changeActivity:{
        workId:'W',state:'ACTIVE',recordedPhase:'CHECKING',activationPending:false,
        activeCheck:{id:'value',phase:'running'},
    }});
    assert.equal(checking.idleOwnStatus,'Running project check · value');
    assert.ok(checking.lines.includes(related));
    const waiting = present(owner,{roster,goal:goal(owner,'WAITING_INPUT')});
    assert.equal(waiting.idleOwnStatus,'Goal needs owner input · /goal to inspect');
    assert.ok(waiting.lines.includes(related));
});

test('owned check activity replaces an old stage while preserving response, role and cleanup precedence', () => {
    const owner = conversation({workId: 'W'});
    const activity = {workId: 'W', state: 'ACTIVE', recordedPhase: 'BLOCKED', activationPending: false};
    const running = { ...activity, activeCheck: { id: 'value', phase: 'running' } };
    const result = present(owner, {changeActivity: running, navigatorRequestLabel: 'Checking selected model'});
    assert.equal(result.resourceLabel, 'Task in progress');
    assert.equal(result.idleStatus, 'Running project check · value');
    assert.equal(result.attention, false);
    assert.equal(result.navigatorSummary, 'Task in progress · Running project check · value');
    assert.equal(present(owner, {changeActivity: {...running, activeCheck: {...running.activeCheck, phase: 'settling'}}, locale: 'ko'}).idleStatus, '검사 후 정리 중 · value');
    assert.doesNotMatch(present(owner, {changeActivity: activity}).navigatorSummary, /Running project check/);
    assert.doesNotMatch(present(owner, {changeActivity: {...running, state: 'UNKNOWN'}}).navigatorSummary, /Running project check/);
    assert.doesNotMatch(present({...owner, state: 'RUNNING'}, {changeActivity: running}).navigatorSummary, /Running project check/);
    const role = conversation({conversationId: 'reviewer', workId: 'W', role: 'reviewer', state: 'RUNNING'});
    assert.equal(present(owner, {changeActivity: running, roster:[owner, role]}).idleStatus, 'Working on this change: Reviewing');
});

test('recorded readiness remains attributed history and foreign work or goal cannot supply context', () => {
    const owner = conversation({workId: 'W'}), activity = {workId: 'W', state: 'ACTIVE', recordedPhase: 'REVIEW_READY', activationPending: false};
    const result = present(owner, {changeActivity: activity});
    assert.match(result.idleStatus, /Recorded checks and review passed.*publication and merge are separate/);
    assert.match(result.navigatorSummary, /^Conversation idle/);
    const finishing = present(owner, {changeActivity: activity, managedPending: true});
    assert.equal(finishing.idleStatus, 'Finishing the current task');
    assert.doesNotMatch(finishing.navigatorSummary, /Recorded checks and review passed/i);
    assert.equal(present(owner, {changeActivity: activity, managedPending: true, locale: 'ko'}).idleStatus, '현재 작업 마무리 중');
    const foreign = present(owner, {changeActivity: {...activity, workId: 'OTHER'}, goal: {conversationId: 'OTHER', state: 'COMPLETED'}});
    assert.deepEqual(foreign.lines, []);
    assert.equal(foreign.idleStatus, undefined);
});

for (const [locale, blocked, repair] of [
    ['en','Change blocked','Change needs repair'],
    ['ko','변경 작업이 보류됨','변경 수정 필요'],
]) test('a stopped managed phase exposes a result shortcut only in its selected owner pane · '+locale, () => {
    const owner=conversation({workId:'W'}), tail=locale==='ko'?'/result에서 상세 내용과 다음 단계 확인':'/result for details and next steps';
    for (const [phase,status] of [['BLOCKED',blocked],['REPAIR_REQUIRED',repair]]) {
        const view={workId:'W',phase,epoch:1,ownerActivation:'complete',reviewReady:false,blocked:['Original workflow reason'],nextAction:'repairChange'};
        const activity={workId:'W',state:'ACTIVE',recordedPhase:phase,activationPending:false};
        const input={locale,changeActivity:activity,showResultShortcut:true}, expected=status+' · '+tail;
        assert.equal(present(owner,input).idleStatus, expected);
        assert.equal(managedChangeCompletionNotice(view,view,activity,owner,locale),expected);
        assert.equal(present(owner,{...input,showResultShortcut:false}).idleStatus,status);
        assert.equal(present(owner,{...input,managedPending:true}).idleStatus,status);
        assert.ok(present({...owner,role:'reviewer'},input).lines.every(line=>!line.includes('/result')));
        assert.equal(managedChangeCompletionNotice(view,view,activity,{...owner,inputNeeded:true},locale),undefined);
        assert.equal(managedChangeCompletionNotice(view,{...view,epoch:2},activity,owner,locale),undefined);
    }
});

test('standalone operations project only their original progress and settled result', () => {
    const owner = conversation({workId:null});
    const running = {workId:'W', state:'ACTIVE', recordedPhase:'IMPLEMENTING', activationPending:false};
    const resume = captureManagedResume({inspectConversationChangeOperation: () => ({workId:'W'})}, owner, 'W');
    const foreign = {...resume,changeId:'foreign'};
    const preferences = {changeActivity:running, managedPending:true, resume};
    const role = conversation({conversationId:'role', workId:'W', role:'implementer',state:'RUNNING'});
    assert.match(present(owner,{...preferences,roster:[owner,role]}).idleStatus,/Implementing/);
    assert.equal(present(owner,{...preferences,resume:foreign}).idleStatus,undefined);
    assert.equal(present({...owner,workId:'linked'},preferences).idleStatus,undefined);
    const done = {workId:'W',epoch:1,phase:'REVIEW_READY',reviewReady:true};
    const activity = {...running,recordedPhase:done.phase};
    assert.match(managedChangeCompletionNotice(done,done,activity,owner,'en',resume),/Recorded checks and review passed/);
    assert.equal(managedChangeCompletionNotice(done,done,activity,owner,'en',foreign),undefined);
    assert.equal(managedChangeCompletionNotice(done,done,activity,{...owner,workId:'linked'},'en',resume),undefined);
});

test('an ordinary owner cursor displays just its submitted managed resume in both panes and the navigator', () => {
    const owner = conversation({workId:'dialogue', directionRevision:2});
    const role = conversation({conversationId:'role', workId:'W', role:'implementer', state:'RUNNING'});
    const running = {workId:'W', state:'ACTIVE', recordedPhase:'IMPLEMENTING', activationPending:false};
    const done = {workId:'W',epoch:1,phase:'REVIEW_READY',reviewReady:true};
    const activity = {...running, recordedPhase:done.phase, state:'DELIVERED'};
    const controller = {
        inspectConversationChangeOperation: () => ({workId:'W'}),
        conversationChange: () => ({workId:'W'}),
        isOrdinaryOwnerWork: (cid, cursor) => cid === 'owner' && cursor === 'dialogue',
        inspectWork: () => ({projectId:'project', source:{conversation:'owner', origin:{kind:'owner-conversation-change', conversationId:'owner'}}}),
        listConversations: () => [owner,role], conversationGoal: () => null, inspectConversationChangePreparation() {},
        getNativeHandle() {}, inspectChangeActivity: work => work === 'W' ? running : undefined,
    };
    const resume = captureManagedResume(controller,owner,'W');
    assert.equal(resume.changeId,'W');
    for (const overrides of [
        {inspectConversationChangeOperation:()=>({workId:'different'})}, {conversationChange:()=>({workId:'different'})},
        {isOrdinaryOwnerWork:()=>false}, {inspectWork:()=>({projectId:'project',source:{conversation:'owner',origin:{kind:'agent-assignment'}}})},
    ]) assert.equal(captureManagedResume({...controller,...overrides},owner,'W'),undefined);
    const pass = observeConversationTasks(controller,display({resume:()=>resume,managed:()=>true}));
    for (const locale of ['en','ko']) {
        const linked = {...owner,workId:'W'};
        const regular = present(linked,{roster:[role],changeActivity:running,managedPending:true,locale});
        const observed = pass.summary(owner,locale);
        assert.ok(observed.idleStatus);
        assert.equal(observed.idleStatus,regular.idleStatus);
        assert.equal(observed.navigatorSummary,regular.navigatorSummary);
        const notice = managedChangeCompletionNotice(done,done,activity,owner,locale,resume);
        assert.ok(notice);
        assert.equal(notice,managedChangeCompletionNotice(done,done,activity,linked,locale));
        for (const drift of [{workId:'different'}, {projectId:'Q'}, {conversationId:'other'}, {generation:2},
            {directionRevision:3}, {role:'reviewer'}, {inputNeeded:true}, {state:'WAITING'}, {state:'UNKNOWN'},
            {state:'RUNNING'}, {state:'SETTLING'}, {archived:true}, {deleted:true}]) {
            const changed = {...owner,...drift};
            assert.equal(managedChangeCompletionNotice(done,done,activity,changed,locale,resume),undefined);
            assert.deepEqual(present(changed,{changeActivity:running,resume,locale}),present(changed,{locale}));
        }
    }
    assert.equal(owner.workId,'dialogue');
});

test('a strict role keeps its resource state when the shared work has a recorded result', () => {
    const workId = 'W', view = conversation({workId, role:'reviewer'});
    const changeActivity = {workId, state:'DELIVERED', recordedPhase:'REVIEW_READY', activationPending:false};
    for (const locale of ['en', 'ko']) for (const state of ['IDLE', 'RUNNING', 'SETTLING', 'UNKNOWN']) {
        const role = {...view, state};
        const physical = present(role, {locale});
        const result = present(role, {locale, changeActivity});
        assert.equal(result.navigatorSummary, physical.navigatorSummary);
        assert.deepEqual(result.lines, physical.lines);
        assert.equal(result.idleStatus, physical.idleStatus);
    }
});

test('a completed goal cannot replace current unknown, active, settling, waiting or archived resource state', () => {
    for (const state of ['UNKNOWN', 'RUNNING', 'SETTLING', 'WAITING', 'ARCHIVED']) {
        const view = conversation({state}), result = present(view, {goal: goal(view, 'COMPLETED')});
        assert.equal(result.idleStatus, undefined);
        assert.ok(result.navigatorSummary.startsWith(result.resourceLabel + ' · '));
        assert.match(result.lines[0], /Goal completion recorded/);
        if (state === 'UNKNOWN') {
            assert.equal(result.resourceLabel, 'Execution outcome needs recovery');
            assert.equal(result.attention, true);
        }
    }
});

test('goal waits and exhaustion remain distinct from conversation activity and work allowances', () => {
    const view = conversation();
    const waiting = present(view, {goal: goal(view, 'WAITING_DEPENDENCY')});
    assert.equal(waiting.idleStatus, 'Goal waiting · /goal to inspect why and what comes next');
    assert.ok(waiting.lines.includes('Goal turns 2/8 · Next: Wait for the owner to provide the deployment result'));
    const exhausted = present(view, {goal: {...goal(view, 'BUDGET_EXHAUSTED'),startedAttempts:8}});
    assert.equal(exhausted.idleStatus, 'Goal turn allowance exhausted · /goal to inspect');
    assert.equal(exhausted.attention, true);
    assert.doesNotMatch(exhausted.idleStatus, /execution allowance|resolution allowance/i);
    for (const state of ['BLOCKED', 'BUDGET_EXHAUSTED']) {
        const held = present(view, {goal: goal(view, state)});
        if (state === 'BUDGET_EXHAUSTED') {
            assert.match(held.idleStatus, /turns added.*\/goal/i);
            assert.ok(!held.lines.some(line => /exhausted/i.test(line)));
        }
        assert.ok(held.lines.includes('Goal turns 2/8 · /goal for recovery options'));
        assert.equal(held.lines.includes('Recorded blocker · Original work execution allowance exhausted'), state === 'BLOCKED');
        assert.ok(!held.lines.some(line => line.includes('Next:')));
    }
});

for(const locale of ['en','ko'])test('goal chrome uses current lifecycle while preserving recorded owner questions · '+locale,()=>{
    const view=conversation(),raw='INTERNAL_RECORDED_NEXT_ACTION';
    for(const state of ['READY','ACTIVE','REVIEWING','PAUSED','INTERRUPTED','COMPLETED','CANCELLED']){
        const original={...goal(view,state),nextAction:raw},before=structuredClone(original);
        const rendered=present(view,{goal:original,locale});
        assert.ok(!rendered.lines.some(line=>line.includes(raw)));
        assert.ok(rendered.lines.includes(locale==='en'?'Goal turns 2/8':'목표 턴 2/8'));
        assert.deepEqual(original,before);
    }
    for(const state of ['WAITING_INPUT','WAITING_DEPENDENCY']){
        const question='Choose dark or light · 어느 쪽으로 할까요?',original={...goal(view,state),nextAction:question};
        const rendered=present(view,{goal:original,locale});
        assert.ok(rendered.lines.some(line=>line.includes(question)),'A tool-only owner question remains visible');
    }
});

test('fresh navigator summaries expose current owner input and remove it after the prompt is answered', () => {
    const view = conversation({state:'RUNNING',inputNeeded:true});
    const navigatorRequestLabel = 'Checking selected model';
    assert.match(present(view, {navigatorRequestLabel}).navigatorSummary, /Response running · input needed/);
    assert.doesNotMatch(present({...view,inputNeeded:false}).navigatorSummary, /input needed/);
    assert.equal(present({...view,state:'IDLE'}, {navigatorRequestLabel}).navigatorSummary, 'Conversation idle · input needed');
    assert.equal(present({...view,state:'IDLE',inputNeeded:false}, {navigatorRequestLabel}).navigatorSummary, navigatorRequestLabel);
});

test('the navigator keeps the exact active response stage alongside related recovery', () => {
    const owner = conversation({state:'RUNNING'});
    const child = conversation({conversationId:'child',parentId:owner.conversationId,state:'UNKNOWN'});
    const navigatorRequestLabel = 'Waiting for model response';
    const related = 'Related conversations need recovery: 1';
    const context = {roster:[owner,child],navigatorRequestLabel};
    for (const state of ['QUEUED','RUNNING']) {
        const result = present({...owner,state},context);
        assert.equal(result.navigatorSummary,navigatorRequestLabel+' · '+related);
        assert.equal(result.attention,true);
    }
    for (const boundary of [{inputNeeded:true},{state:'UNKNOWN'},{state:'SETTLING'},{state:'IDLE'},{archived:true},{deleted:true}]) {
        const result = present({...owner,...boundary},context);
        assert.ok(result.navigatorSummary.startsWith(result.resourceLabel+' · '));
        assert.ok(result.navigatorSummary.endsWith(related));
    }
});

test('English and Korean labels express the same source-bound distinctions without altering observations', () => {
    const owner = conversation({workId: 'W'}), role = conversation({conversationId: 'role', parentId: 'owner', workId: 'W', role: 'implementer', state: 'RUNNING'});
    const input = {view: owner, roster: [owner, role], changeActivity: {workId: 'W', state: 'ACTIVE', recordedPhase: 'PLAN_READY', activationPending: false}, goal: goal(owner, 'ACTIVE')};
    const before = structuredClone(input);
    const en = taskPresentation({...input, locale: 'en'}), ko = taskPresentation({...input, locale: 'ko'});
    assert.equal(en.idleStatus, 'Working on this change: Implementing');
    assert.equal(ko.idleStatus, '이 변경에서 진행 중: 구현 중');
    assert.equal(ko.resourceLabel, '대화 대기');
    assert.equal(en.lines.length, ko.lines.length);
    assert.deepEqual(input, before);
});

test('queued and settling roles do not claim the role is currently executing', () => {
    const owner = conversation({workId: 'W'});
    for (const [state, expected] of [['QUEUED', 'Reviewing queued'], ['SETTLING', 'Reviewing settling']]) {
        const role = conversation({conversationId: 'role', workId: 'W', role: 'reviewer', state});
        assert.equal(present(owner, {roster: [owner, role]}).idleStatus, 'Working on this change: ' + expected);
    }
});

test('the active role pane does not frame its prior checkpoint as a current hold', () => {
    const view = conversation({workId: 'W', role: 'repairer', state: 'RUNNING'});
    const changeActivity = {workId: 'W', state: 'ACTIVE', recordedPhase: 'BLOCKED', activationPending: false};
    const active = present(view, {changeActivity});
    assert.equal(active.attention, false);
    assert.doesNotMatch(active.navigatorSummary, /needs attention/);
    assert.equal(present({...view, state: 'IDLE'}, {changeActivity}).attention, true);
    assert.equal(present(view, {changeActivity:{...changeActivity, state: 'UNKNOWN'}}).attention, true);
});
