// Copied to the private harness. Only the installed Node reads the installation database.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const agentTables = [
    'projects', 'sources', 'works', 'requirements', 'budgets', 'obligations', 'conversations', 'runs',
    'observations', 'results', 'change_state', 'change_versions', 'role_launches', 'role_outputs',
    'finding_occurrences', 'finding_dispositions', 'check_runs', 'remedy_confirmations',
    'conversation_state', 'conversation_relations', 'conversation_views', 'conversation_inputs',
    'conversation_directions', 'conversation_assignments', 'conversation_dependencies',
    'conversation_notifications', 'conversation_results', 'capacity_leases', 'effect_targets',
    'effect_delegations', 'authority_observations', 'effect_operations', 'effect_receipts',
];

function activeRuns(db) {
    return db.prepare("SELECT COUNT(*) n FROM runs WHERE phase NOT IN ('SETTLED','INTERRUPTED')").get().n;
}

function freshHome(db) {
    const counts = { works: 0, effect_operations: 0, change_state: 0, role_launches: 0, projects: 0 };
    for (const table of Object.keys(counts)) {
        if (db) counts[table] = db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
        assert.equal(counts[table], 0, 'Run publication first on a fresh home. Found rows in ' + table);
    }
    return { ...counts, runtimeNode: process.execPath };
}

function publication(db) {
    assert.equal(db.prepare('SELECT COUNT(*) n FROM change_state').get().n, 0);
    return {
        runtimeNode: process.execPath,
        works: db.prepare('SELECT id,state,epoch FROM works').all(),
        operations: db.prepare('SELECT id,work,phase FROM effect_operations').all(),
        budgets: db.prepare('SELECT * FROM budgets').all(),
        activeRuns: activeRuns(db),
    };
}

function integration(db, projectId) {
    if (projectId !== undefined) {
        assert.equal(db.prepare('SELECT id FROM projects WHERE id=?').get(projectId), undefined,
            'Use a fresh project namespace for integration');
    }
    const snapshot = {
        runtimeNode: process.execPath,
        works: db.prepare('SELECT id,project,source,lineage,state,epoch,generation FROM works ORDER BY id').all(),
        operations: db.prepare('SELECT id,work,target,grant_id,phase FROM effect_operations ORDER BY id').all(),
        budgets: db.prepare('SELECT * FROM budgets ORDER BY lineage,kind').all(),
        projects: db.prepare('SELECT id,root FROM projects ORDER BY id').all(),
        activeRuns: activeRuns(db),
    };
    assert.equal(snapshot.activeRuns, 0, 'All prior work must be settled');
    return snapshot;
}

function coordinator(db) {
    const rows = Object.fromEntries(agentTables.map(name => [name, db.prepare('SELECT * FROM ' + name).all()]));
    assert.equal(activeRuns(db), 0, 'All prior runs must be settled');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM capacity_leases WHERE state IN ('QUEUED','ACTIVE')").get().n, 0,
        'No prior active capacity');
    return { runtimeNode: process.execPath, rows };
}

export function snapshot({ file, output, lane, stage, workIds, projectId }) {
    assert.ok(stage === 'before' || stage === 'after');
    const fresh = lane === 'publication' && stage === 'before';
    const db = fresh && !existsSync(file) ? undefined : new DatabaseSync(file, { readOnly: true });
    try {
        let result;
        if (fresh) result = freshHome(db);
        else if (lane === 'agent-integration') result = coordinator(db);
        else {
            assert.ok(lane === 'publication' || lane === 'integration');
            for (const id of workIds) {
                assert.ok(db.prepare('SELECT id FROM works WHERE id=?').get(id), 'Earlier publication work must survive');
            }
            if (lane === 'integration' && stage === 'before') assert.ok(projectId);
            result = lane === 'publication' ? publication(db) : integration(db, stage === 'before' ? projectId : undefined);
        }
        writeFileSync(output, JSON.stringify(result));
    } finally {
        db?.close();
    }
}
