// The parser refuses a decision list only where the controller's commit-time
// disposition check refuses it too. Retained outputs are parsed
// again, so a parse rule stricter than the controller would invalidate them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRoleOutput} from '../../dist/workflow/protocol.js';
import {Store} from '../../dist/controller/store.js';
import {ChangeCore} from '../../dist/controller/change-core.js';

const references = {version: 1, occurrenceIds: ['A', 'B'], diagnosisOccurrenceIds: []};
const rejected = (id, extra = {}) => ({occurrenceId: id, disposition: 'rejected', reason: 'Independent judgment', witnesses: ['Retained evidence'], ...extra});
const equivalent = (id, target) => ({occurrenceId: id, disposition: 'equivalent', equivalentTo: target, reason: 'Same retained condition', witnesses: ['Retained evidence']});
const outputs = {
    'not accepted': {planAccepted: false},
    accepted: {planAccepted: true},
    'owner decision': {planAccepted: false, ownerDecisionRequired: ['Keep the old export?']},
};
const parse = (decisions, extra = {}, stage = 'review') =>
    parseRoleOutput(JSON.stringify({version: 1, summary: 'Independent judgment', findings: [], assessedScope: [], decisions, ...(stage === 'planning' ? extra : {})}),
        'adjudicator', [], {decisionReferences: references});
const refused = {
    duplicate: [rejected('A'), rejected('A')],
    'self-equivalence': [equivalent('A', 'A')],
};

test('duplicate and self-equivalent decisions are refused at parse time for every outcome', () => {
    for (const [name, decisions] of Object.entries(refused))
        for (const [outcome, extra] of Object.entries(outputs)) {
            const result = parse(decisions, extra, 'planning');
            assert.equal(result.value, null, `${name} · ${outcome}`);
            assert.match(result.issues.join('\n'), name === 'duplicate' ? /duplicates decisions\[0\]/ : /names its own occurrence/, `${name} · ${outcome}`);
        }
    assert.equal(parse(refused.duplicate).value, null);
});

test('the parser stays no stricter than the controller', () => {
    // A non-equivalent disposition carrying its own id as equivalentTo is not refused by the host either.
    assert.ok(parse([rejected('A', {equivalentTo: 'A'})]).value);
    assert.ok(parse([rejected('A'), equivalent('B', 'A')]).value);
});

function controller() {
    const s = new Store(':memory:');
    s.run('INSERT INTO projects(id,root,profile) VALUES(?,?,?)', 'P', '/unused', '{}');
    s.run('INSERT INTO sources VALUES(?,?,?,?)', 'S', null, '{}', 'Owner request');
    s.run('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)', 'W', 'P', 'S', null, 'W', 'ACTIVE', 1, 1, null, '{}');
    s.run('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)', 'R', 'W', 1, 1, 'SETTLED', 'fixture', 'consumed', '{}');
    s.run('INSERT INTO role_launches VALUES(?,?,?,?,?,?,?,?)', 'J', 'W', 'R', 'adjudicator', 1, 'COMPLETE', 'none', JSON.stringify({stage: 'review-adjudication'}));
    s.run('INSERT INTO role_outputs VALUES(?,?,?,?,?)', 'O', 'J', '{}', 'usable', '{}');
    for (const [ordinal, id] of ['A', 'B'].entries())
        s.run('INSERT INTO finding_occurrences VALUES(?,?,?,?,?)', id, 'O', ordinal, 'W', JSON.stringify({finding: {severity: 'blocking', title: id, detail: id, evidence: [id]}}));
    const core = new ChangeCore({store: s, sourceImpacts: () => [], assertOpen() {}, options: {}});
    core.assertRetainedDispositions = () => {};
    core.diagnosisDecisionSubjects = () => new Set();
    core.diagnosisDecisionGuard = () => {};
    return {core, s, close: () => s.close()};
}

test('every parse refusal is also a controller refusal', () => {
    const messages = {duplicate: /Disposition duplicate\/unknown occurrence/, 'self-equivalence': /Equivalence target invalid/};
    for (const [name, decisions] of Object.entries(refused)) {
        const f = controller();
        try {
            assert.throws(() => f.core.dispositions('W', 'J', {version: 1, summary: 'x', findings: [], assessedScope: [], decisions}), messages[name], name);
        } finally { f.close(); }
    }
    const f = controller();
    try { assert.doesNotThrow(() => f.core.dispositions('W', 'J', {version: 1, summary: 'x', findings: [], assessedScope: [], decisions: [rejected('A', {equivalentTo: 'A'}), rejected('B')]})); }
    finally { f.close(); }
});

test('a decoded owner request cannot authorize adoption of the captured or a later refresh', t => {
 const refresh = {sourceId:'S',fromContractsVersion:'K1',toContractsVersion:'K2'};
 const result = (verdict, questions) => parseRoleOutput(JSON.stringify({
    version:1,summary:'Reviewed current criteria',findings:[],assessedScope:[],decisions:[],planAccepted:true,
    criteriaDecision:{...refresh,verdict,reason:'Reviewed the selected criteria'},
    ...(questions ? {ownerDecisionRequired:['Which criteria apply?']} : {}),
 }), 'adjudicator', [], {criteriaRefresh:refresh});
 const f = controller();
 t.after(f.close);
 f.s.run('INSERT INTO change_state(work,phase,epoch,data) VALUES(?,?,?,?)', 'W','PLANNING',1,JSON.stringify({criteriaRefresh:refresh}));
 for (const questions of [false,true]) {
  const pending = result('needs-owner',questions);
  assert.equal(pending.value?.criteriaDecision.verdict,'needs-owner',pending.issues.join());
  assert.throws(() => f.core.adoptCriteria('W',pending.value),/independent planning adoption/);
 }
 const adopted = result('adopt',false);
 assert.equal(adopted.value?.criteriaDecision.verdict,'adopt');
 assert.doesNotThrow(() => f.core.adoptCriteria('W',adopted.value));
 f.s.run('UPDATE change_state SET data=? WHERE work=?',JSON.stringify({criteriaRefresh:{...refresh,toContractsVersion:'K3'}}),'W');
 assert.throws(() => f.core.adoptCriteria('W',adopted.value),/independent planning adoption/);
});
