import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { integrationWorld } from '../controller/integration-registry-fixture.mjs';
import { integrationInspection } from './integration-inspection.mjs';

function foreignOperation(db, operation, index, kind, targetKind) {
    const target = 'foreign-target' + index, grant = 'foreign-grant' + index;
    db.prepare('INSERT INTO effect_targets VALUES(?,?,?)').run(target, 'P', JSON.stringify({ kind: targetKind }));
    db.prepare('INSERT INTO effect_delegations VALUES(?,?,?,?,?)').run(grant, operation.workId, target, 1, JSON.stringify({ kind }));
    db.prepare('UPDATE effect_operations SET phase=?,target=?,grant_id=?,data=? WHERE id=?')
        .run('INVOKING', target, grant, JSON.stringify({ kind }), operation.operationId);
}

test('effect inspection preserves interrupted integration, publication, configuration and execution', { timeout: 12000 }, async t => {
    const world = await integrationWorld(t);
    const integration = await world.prepare(), publication = await world.prepare();
    const configuration = await world.prepare(), execution = await world.prepare();
    await world.c.close();

    const { cli, refusePage } = await integrationInspection(world, db => {
        db.prepare("UPDATE effect_operations SET phase='INVOKING' WHERE id=?").run(integration.operationId);
        foreignOperation(db, publication, 0, 'publication', 'github-publication');
        foreignOperation(db, configuration, 1, 'configuration', 'native-repository-configuration');
        db.prepare('DELETE FROM effect_operations WHERE id=?').run(execution.operationId);
        const runs = [
            [integration, 'native-effect'], [publication, 'publication-http'],
            [configuration, 'configuration-http'], [execution, 'exec'],
        ];
        for (const [index, [operation, kind]] of runs.entries()) {
            const data = kind === 'exec' ? { kind } : { kind, operationId: operation.operationId };
            db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run(
                'crash-run' + index, operation.workId, 1, 1, 'RUNNING', path.join(world.home, 'state'), 'reserved',
                JSON.stringify(data),
            );
            db.prepare("UPDATE budgets SET reserved=1,consumed=consumed+1 WHERE lineage=? AND kind='execution'")
                .run(operation.workId);
        }
    });

    const page = await cli('list', '--limit', '1');
    assert.equal(page.operations.length, 1);
    assert.equal(page.operations[0].operationId, integration.operationId);
    assert.equal(page.operations[0].recordedPhase, 'INVOKING');
    assert.equal(page.operations[0].transportOutcome, 'uncertain');
    const detail = await cli('inspect', '--operation', integration.operationId);
    assert.equal(detail.operationId, integration.operationId);
    assert.equal(detail.phase, 'INVOKING');
    await refusePage('list', publication.operationId);
    world.pass();
});
