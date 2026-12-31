import test from 'node:test';
import assert from 'node:assert/strict';
import { driveThroughCheck } from './bounded-checkpoint-fixture.mjs';

test('failed check keeps actual REPAIR_REQUIRED checkpoint and reason at bounded exit', { timeout: 90_000 }, async t => {
    const checked = await driveThroughCheck(t, 4);
    assert.equal(checked.phase, 'REPAIR_REQUIRED', JSON.stringify(checked.blocked));
    assert.deepEqual(checked.blocked, ['Required check value: fail']);
    assert.ok(checked.checks.some(check => check.status === 'fail'));
    assert.ok(checked.nextAction.includes(`change resume --work ${checked.workId}`));
});
