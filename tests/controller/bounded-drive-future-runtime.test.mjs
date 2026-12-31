import test from 'node:test';
import assert from 'node:assert/strict';
import { driveThroughCheck } from './bounded-checkpoint-fixture.mjs';

test('future bounded public checkpoints retain planning, candidate and checked phases across reopen', { timeout: 90_000 }, async t => {
    const checked = await driveThroughCheck(t, 3);
    assert.equal(checked.phase, 'CHECKED', JSON.stringify(checked.blocked));
    assert.ok(checked.checks.every(check => check.status === 'pass'));
});
