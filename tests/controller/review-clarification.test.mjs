// A pending owner question from review adjudication or source fit is reused
// until an answer arrives or the work changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {hash} from '../../dist/controller/change-files.js';
import {changeResultText} from '../../dist/ui/change-result.js';

const versions = {base: 'B', candidate: 'C0', contracts: 'K', requirements: null, plan: 'PL', verification: 'V'};

function fixture(stage = 'review-adjudication') {
    const s = new Store(':memory:');
    s.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)', 'P', '/unused', '{}');
    s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S', null, '{}', 'Owner request');
    s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'W', 'P', 'S', null, 'W', 'ACTIVE', 1, 1, null, '{}');
    for (const [id, kind] of [['K', 'contracts'], ['B', 'base'], ['PL', 'plan'], ['V', 'verification'], ['C0', 'candidate'], ['C1', 'candidate']])
        s.run('INSERT INTO change_versions VALUES(?,?,?,?,?,?,?)', id, 'W', kind, null, null, hash(id), JSON.stringify(kind === 'plan' ? {plan: {verification: {checks: [], reviewRoles: []}}} : {}));
    s.run('INSERT INTO change_state VALUES(?,?,?,?,?,?,?,?)', 'W', 'RESOLVING', 'B', 'C0', 'PL', 'V', 1, JSON.stringify({contractsVersion: 'K', selection: {review: 'RV'}, blocked: [], nextAction: 'resolveChange'}));
    s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', 'JR', 'W', 1, 1, 'SETTLED', 'fixture', 'consumed', JSON.stringify({kind: 'governed-role', cleanup: 'removed', launchId: 'J', sourceInputHash: hash([])}));
    s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', 'J', 'W', 'JR', 'adjudicator', 1, 'COMPLETE', 'none', JSON.stringify({stage, cleanup: 'removed', inputVersions: versions}));
    const protocol = {version: 1, summary: 'Needs the owner', findings: [], assessedScope: [], decisions: [], ownerDecisionRequired: ['Q1: keep the old export?']};
    s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)', 'JO', 'J', JSON.stringify(protocol), 'usable', JSON.stringify({protocol}));
    let inputs = [];
    const core = new ChangeCore({store: s, sourceImpacts: () => inputs, assertOpen() {}, options: {}});
    let launches = 0;
    core.role = async () => { launches++; throw new Error('A new judgment was launched'); };
    core.inspect = work => { const r = core.row(work); return {phase: r.phase, blocked: r.data.blocked, nextAction: r.data.nextAction, clarification: core.currentPlanningClarification(work, r, core.work(work))}; };
    return {s, core, launches: () => launches, setInputs: value => { inputs = value; }, close: () => s.close()};
}

test('a review adjudication question is recorded, shown and not re-asked', async () => {
    const f = fixture();
    try {
        const view = f.core.blockForOwnerDecision('W', 'J', 'review', 'resolve');
        assert.equal(view.phase, 'BLOCKED');
        assert.equal(view.clarification.stage, 'review');
        assert.deepEqual(view.clarification.questions.entries, ['Q1: keep the old export?']);
        assert.match(view.nextAction, /reply pane, or as work feedback/);
        for (let i = 0; i < 2; i++) {
            const again = await f.core.resolveInner({workId: 'W'});
            assert.equal(again.phase, 'BLOCKED');
            assert.equal(f.core.row('W').data.resumeStage, 'resolve');
        }
        assert.equal(f.launches(), 0);
    } finally { f.close(); }
});

test('an answer or a changed candidate opens the gate', async () => {
    for (const change of ['answer', 'candidate']) {
        const f = fixture();
        try {
            f.core.blockForOwnerDecision('W', 'J', 'review', 'resolve');
            if (change === 'answer') f.setInputs([{input_id: 'I1', revision: 1, source: 'S1', data: {effectHold: false}}]);
            else f.s.run('UPDATE change_state SET candidate=? WHERE work=?', 'C1', 'W');
            assert.equal(f.core.pendingOwnerQuestion('W', 'review'), undefined);
            f.core.prevalidateVerificationPlanRepair = async () => undefined;
            f.core.nitPreview = async () => null;
            await f.core.resolveInner({workId: 'W'});
            assert.equal(f.launches(), 1, change);
        } finally { f.close(); }
    }
});

test('a row blocked on an owner question before it was recorded shows the question', () => {
    const f = fixture();
    try {
        f.s.run('UPDATE change_state SET phase=?,data=? WHERE work=?', 'BLOCKED', JSON.stringify({contractsVersion: 'K', selection: {review: 'RV'}, blocked: ['Error: Owner decision required'], nextAction: 'resolveChange', resumeStage: 'resolve'}), 'W');
        const question = f.core.pendingOwnerQuestion('W', 'review');
        assert.equal(question?.outputId, 'JO');
        assert.equal(question.questions.total, 1);
    } finally { f.close(); }
});

test('a source-fit question keeps the stage continuation and is not re-asked', async () => {
    const f = fixture('source-fit');
    try {
        f.s.run('UPDATE change_state SET phase=?,data=? WHERE work=?', 'CHECKED', JSON.stringify({contractsVersion: 'K', selection: {}, blocked: [], nextAction: 'reviewChange', resumeStage: 'review'}), 'W');
        const view = f.core.blockForOwnerDecision('W', 'J', 'source-fit', 'review');
        assert.equal(view.clarification.stage, 'source-fit');
        assert.equal(f.core.row('W').data.resumeStage, 'review');
        assert.ok(f.core.pendingOwnerQuestion('W', 'source-fit'));
        assert.equal(f.core.pendingOwnerQuestion('W', 'review'), undefined);
    } finally { f.close(); }
});

test('the result view names review questions as review questions', () => {
    const empty = {availability: 'recorded', entries: [], total: 0, omitted: 0};
    for (const locale of ['en', 'ko']) {
        const text = changeResultText({workId: 'W', projectId: 'P', request: 'Keep the export', requestTruncated: false, registeredSourceRoot: '/project', state: 'ACTIVE', recordedPhase: 'BLOCKED',
            reviewReady: false, blocked: ['Owner decision required'], blockedOmitted: 0, nextAction: 'Review the independent review questions', candidate: {versionId: 'C0', path: '/saved/candidate', hash: '0'.repeat(64)}, changes: empty, checks: empty, reviews: empty,
            provenance: {baseVersion: 'B', candidateVersion: 'C0', planVersion: 'PL', verificationVersion: 'V'}, limitations: [],
            planningClarification: {stage: 'review', outputId: 'JO', questions: {entries: ['Q1'], total: 1, omitted: 0}}}, locale);
        assert.match(text, locale === 'en' ? /Independent review adjudication requested an owner decision/ : /독립 리뷰 판정에서 사용자 판단 요청/);
        assert.doesNotMatch(text, locale === 'en' ? /Independent planning/ : /독립 계획 검토/);
    }
});
