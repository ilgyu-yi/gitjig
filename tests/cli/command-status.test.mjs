import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandExitCode } from '../../dist/cli/command-status.js';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

const cli = fileURLToPath(new URL('../../dist/cli/main.js', import.meta.url));
const offline = fileURLToPath(new URL('../normal-hosted/no-external.mjs', import.meta.url));

// Exercise the public CLI with an isolated producer, including an incomplete reply
// that the current controller does not produce during a successful refresh.
test('refresh requires a complete observation for each resource and preserves the original JSON', async t => {
    const root = await temporaryDirectory('refresh-status');
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const home = path.join(root, 'home');
    const profile = path.join(root, 'local.json');
    await fs.writeFile(profile, JSON.stringify({ token: 'controlled-offline' }), { mode: 0o600 });
    const producer = path.join(root, 'refresh.mjs');
    const controller = new URL('../../dist/controller/controller.js', import.meta.url).href;
    await fs.writeFile(producer, `
import { Controller } from ${JSON.stringify(controller)};
import assert from 'node:assert/strict';
Controller.prototype.refreshContributions = async ({ resourceIds }) => {
    assert.deepEqual(resourceIds, ['A', 'B']);
    return JSON.parse(process.env.CONTROLLED_OBSERVATIONS);
};
`);
    const observed = resourceId => ({ resourceId, state: 'observed', view: { resourceId, missing: [] } });
    const a = observed('A'), b = observed('B');
    for (const [rows, expected] of [
        [[a, b], 0],
        [[b, a], 0],
        [[a, { resourceId: 'B', state: 'unavailable', reason: 'Read refused' }], 2],
        [[a, { ...b, view: { ...b.view, missing: ['comments'] } }], 2],
        [[a, { resourceId: 'B', state: 'observed' }], 2],
        [[a, { ...b, view: a.view }], 2],
        [[a, { ...b, view: { resourceId: 'B', missing: '' } }], 2],
        [[a], 2],
        [[a, a], 2],
        [[a, observed('C')], 2],
        [[], 2],
    ]) {
        const result = spawnSync(process.execPath, [
            '--import', offline, '--import', producer, cli, 'repo', 'refresh', '--home', home,
            '--resources', 'A,B', '--credential-profile', profile,
        ], { env: { ...process.env, CONTROLLED_OBSERVATIONS: JSON.stringify(rows) }, encoding: 'utf8', timeout: 25000 });
        assert.ifError(result.error);
        assert.equal(result.status, expected, result.stderr || JSON.stringify(rows));
        assert.deepEqual(JSON.parse(result.stdout), rows);
    }
});

const context = { repositoryProvider: 'github', aborted: false, resourceIds: undefined };
const exit = (command, result, options) => commandExitCode(command, result, { ...context, ...options });

test('reading an empty catalogue succeeds unless the owner requested a particular resource', () => {
    assert.equal(exit('repo refresh', []), 0);
    assert.equal(exit('repo refresh', [], { resourceIds: ['A'] }), 2);
    assert.equal(exit('repo refresh', [{ state: 'observed' }]), 2);
    assert.equal(exit('repo track', { observation: 'observed' }), 2);
    assert.equal(exit('repo contributions', { kind: 'issue' }), 0);
    assert.equal(exit('publication inspect', { kind: 'create-issue', phase: 'UNKNOWN' }), 0);
    assert.equal(exit('repo inspect', { repository: 'owned' }), 0);
    for (const repositoryProvider of ['github', 'gitea', 'gitlab']) {
        assert.equal(exit('repo inspect', { status: 'PARTIAL' }, { repositoryProvider }), 1);
        assert.equal(exit('repo inspect', { status: 'OBSERVED' }, { repositoryProvider }), 0);
    }
});

test('each operation requires its own phase and no blockers to report success', () => {
    const stages = {
        PREVIEWED: ['repo preview'],
        RESERVED: ['effect prepare-integration', 'publication prepare', 'publication prepare-contribution-summary'],
        CONFIRMED: ['effect dispatch', 'effect reconcile', 'publication dispatch', 'publication reconcile', 'repo apply', 'repo reconcile'],
        BASE_CAPTURED: ['change refresh-criteria'],
    };
    for (const [expected, commands] of Object.entries(stages)) {
        for (const command of commands) {
            for (const phase of [...Object.keys(stages), 'UNKNOWN', 'REFUSED', 'PREPARED']) {
                assert.equal(exit(command, { phase, blocked: [] }), phase === expected ? 0 : 2, command);
                assert.equal(exit(command, { phase, blocked: ['Original approval missing'] }), 2);
                assert.equal(exit(command, { phase }), 2);
            }
        }
    }
});

test('work completion, preparation, observation and interruption retain separate statuses', () => {
    for (const command of ['change run', 'change resume', 'change start']) {
        assert.equal(exit(command, { reviewReady: true }), 0);
        assert.equal(exit(command, { phase: 'REVIEW_READY', reviewReady: false }), 2);
    }
    const candidate = { phase: 'CANDIDATE_CAPTURED', blocked: [] };
    assert.equal(exit('change replan', candidate), 2);
    assert.equal(exit('change replan', { ...candidate, verificationReplanAccepted: true }), 0);
    assert.equal(exit('change prepare', { phase: 'BASE_CAPTURED', blocked: ['Planning stopped'] }), 0);
    for (const command of ['goal run', 'goal resume']) {
        assert.equal(exit(command, { state: 'COMPLETED' }, { aborted: true }), 0);
        assert.equal(exit(command, { state: 'PAUSED' }, { aborted: true }), 130);
        assert.equal(exit(command, { state: 'PAUSED' }), 2);
    }
    for (const [status, code] of [['succeeded', 0], ['delivered', 0], ['failed', 1], ['unavailable', 2], ['cancelled', 2]]) {
        assert.equal(exit('local check', { kind: 'command-observation', status }), code);
    }
    for (const [status, code] of [['PASS', 0], ['FAIL', 1], ['UNAVAILABLE', 2]])
        assert.equal(exit('local prepare', { status }), code);
    assert.equal(exit('local audit', { status: 'MATCH' }), 0);
    assert.equal(exit('local audit', { status: 'MISMATCH' }), 1);
    assert.equal(exit('local evidence', { status: 'CURRENT' }), 0);
    assert.equal(exit('local evidence', { status: 'STALE' }), 1);
});
