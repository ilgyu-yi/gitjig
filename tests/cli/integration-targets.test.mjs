import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { integrationWorld } from '../controller/integration-registry-fixture.mjs';
import { integrationInspection } from './integration-inspection.mjs';

test('target inspection reads the retained target with a missing receiver and interrupted run', { timeout: 12000 }, async t => {
    const world = await integrationWorld(t);
    const { operationId, workId } = await world.prepare();
    await world.c.close();
    await fs.rm(world.receiver, { recursive: true });

    const { cli, refusePage } = await integrationInspection(world, db => {
        db.prepare("UPDATE effect_operations SET phase='INVOKING' WHERE id=?").run(operationId);
        db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)').run(
            'retained-pending-native', workId, 1, 1, 'RUNNING', world.root, 'reserved',
            JSON.stringify({ kind: 'native-effect', operationId }),
        );
        db.prepare("UPDATE budgets SET reserved=1 WHERE lineage=? AND kind='execution'").run(workId);
    });

    const page = await cli('targets');
    const target = await cli('target-inspect', '--target', world.target);
    assert.equal(page.targets[0].targetId, world.target);
    assert.equal(target.state, 'RETAINED');
    assert.equal(target.configuration.target.canonicalPath, world.receiver);
    await refusePage('targets', 'missing');
    world.pass();
});
