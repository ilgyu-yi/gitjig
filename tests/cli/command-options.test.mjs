import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fixture, run } from './entry-fixture.mjs';
import { criteriaWorld } from '../controller/criteria-refresh-fixture.mjs';

test('owner publication profile reports the exact invalid field and range before activation', async t => {
  const { root, home, accept } = await fixture(t);
  const file = path.join(root, 'publication.json');
  const grant = { targetId: 'owner', actions: ['create-issue'], operationLimit: 1 };
  const inputs = [
    [[{ ...grant, operationLimit: '1' }], 'Publication operation limit must be an integer between 1 and 100'],
    [[{ ...grant, operationLimit: 0 }], 'Publication operation limit must be an integer between 1 and 100'],
    [[{ ...grant, operationLimit: 101 }], 'Publication operation limit must be an integer between 1 and 100'],
    [[{ ...grant, targetId: '' }], 'Publication configuration requires a valid target ID'],
    [Array(101).fill(grant), 'Publication configuration accepts at most 100 target grants'],
  ];
  for (const [input, message] of inputs) {
    await fs.writeFile(file, JSON.stringify(input), { mode: 0o600 });
    const result = await run(['change', 'activate', '--home', home, '--work', 'W', '--epoch', '1', '--delegate-publications', file]);
    assert.equal(result.code, 2);
    assert.deepEqual(JSON.parse(result.stderr), { error: 'UNAVAILABLE', message });
    assert.equal(result.stdout, '');
  }
  accept();
});

test('CLI syntax refusals do not allocate state; help loads no Pi', async t => {
  const { home, accept } = await fixture(t);
  assert.equal((await run(['--help'])).code, 0);
  const goal = ['goal', 'run', '--home', home, '--goal', 'g', '--revision', '1'];
  for (const args of [
    [...goal, '--delegate-pr-handoffs', 'P:T:1'],
    [...goal, '--credential-profile', '/unused'],
    ...['P:T', 'P:T:0', 'P:T:101', 'P:T:1,P:T:2', 'P:T:1.5'].map(value =>
      [...goal, '--pr-handoff-credential-profile', '/unused', '--delegate-pr-handoffs', value]),
    ['conversation', 'ui', '--home', home, '--delegate-pr-handoffs', 'P:T:1', '--pr-handoff-credential-profile', '/unused'],
    ['setup', 'check-runtime', '--home', home, '--docker-context', 'other'],
    ['setup', 'check-runtime', '--home', home, '--image', 'sha256:' + '0'.repeat(64)],
    ['local', 'check', '--home', home, '--project', 'p'],
    ['local', 'git', '--home', home, '--project', 'p'],
    ['local', 'git', '--home', home, '--project', 'p', '--git-binary', 'git'],
    ['local', 'git', '--home', home, '--git-binary', '/unused'],
    ['local', 'conventions', '--home', home],
    ['local', 'configure', '--home', home, '--project', 'p', '--revision', '-1', '--profile', '/unused'],
    ['local', 'configure', '--home', home, '--project', 'p', '--revision', '0'],
    ['local', 'prepare', '--home', home, '--project', 'p', '--git-binary', '/unused'],
    ['local', 'evidence', '--home', home, '--project', 'p', '--git-binary', '/unused'],
    ['local', 'candidate', '--home', home, '--project', 'p', '--git-binary', '/unused', '--message-file', '/unused'],
    ['local', 'candidate', '--home', home, '--project', 'p', '--work', 'w', '--git-binary', '/unused'],
    ['local', 'candidate', '--home', home, '--project', 'p', '--work', 'w', '--git-binary', '/unused', '--message-file', 'relative'],
    ['local', 'audit', '--home', home, '--project', 'p', '--candidate', 'id', '--git-binary', '/unused'],
    ['local', 'audit', '--home', home, '--project', 'p', '--commit', 'HEAD', '--git-binary', '/unused'],
    ['local', 'candidates', '--home', home],
    ['local', 'evidence', '--home', home, '--project', 'p', '--work', 'w', '--git-binary', 'git'],
    ['project', 'list', '--home', home, '--home', home],
    ['project', 'register', '--home', home, '--id', 'p', '--root'],
    ['project', 'list', '--home', home, '--actor', 'human'],
    ['repo', 'inspect', '--home', home, '--owner', 'owner', '--repo', 'repo'],
    ['repo', 'inspect', '--home', home, '--owner', 'owner', '--repo', 'repo', '--credential-profile', '/unused', '--provider', 'other'],
    ['repo', 'inspect', '--home', home, '--owner', 'owner', '--repo', 'repo', '--credential-profile', '/unused', '--provider', 'gitea'],
    ['repo', 'inspect', '--home', home, '--owner', 'owner', '--repo', 'repo', '--credential-profile', '/unused', '--api-base', 'https://forge.example/api/v1'],
    ['repo', 'inspect', '--home', home, '--owner', 'owner', '--repo', 'repo', '--credential-profile', '/unused', '--provider', 'gitea', '--api-base', 'http://forge.example/api/v1'],
    ['repo', 'inspect', '--home', home, '--owner', 'group/..', '--repo', 'repo', '--credential-profile', '/unused', '--provider', 'gitlab', '--api-base', 'https://forge.example/api/v4'],
    ['repo', 'inspect', '--home', home, '--owner', 'owner', '--credential-profile', '/unused'],
    ['repo', 'inspect', '--home', home, '--owner', 'owner', '--repo', 'repo', '--credential-profile', '/unused', '--actor', 'human'],
    ['work', 'cancel', '--home', home, '--work', 'w', '--epoch', '-1'],
    ['work', 'resume', '--home', home, '--work', 'w', '--command', 'true', '--model-profile', '/unused'],
    ['work', 'extend', '--home', home, '--work', 'w', '--units', '0', '--reason', 'invalid'],
    ['change', 'prepare', '--home', home, '--project', 'p', '--message', 'intent', '--resolution-limit', '0'],
    ['change', 'replan', '--home', home, '--work', 'w', '--model-profile', '/unused', '--maximum-steps', '1'],
    ['change', 'extend-resolution', '--home', home, '--work', 'w', '--units', '9007199254740992', '--reason', 'invalid'],
    ['conversation', 'inspect', '--home', home],
    ['conversation', 'parent', '--home', home, '--conversation', 'c', '--revision', '-1'],
    ['conversation', 'project', '--home', home, '--conversation', 'c', '--project', 'p'],
    ['conversation', 'project', '--home', home, '--conversation', 'c', '--project', 'p', '--generation', '-1'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--project', 'p', '--conversation', 'c'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--delegate-projects', 'P,P'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--delegate-projects', 'P,'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--max-assignments', '101'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--completed-view-limit', '101'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--view-idle-grace-ms', '-1'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--view-idle-grace-ms', '86400001'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--delegate-integrations', 'P:T:0'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--delegate-integrations', 'P:T:1,P:T:2'],
    ['conversation', 'ui', '--home', home, '--model-profile', '/unused', '--delegate-integrations', 'P:T:1'],
    ['effect', 'register-target', '--home', home, '--target-profile', '/unused'],
    ['effect', 'register-target', '--home', home, '--target-profile', '/unused', '--git-binary', 'git'],
    ['effect', 'inspect', '--home', home],
    ['effect', 'dispatch', '--home', home, '--operation', 'O'],
    ['effect', 'dispatch', '--home', home, '--operation', 'O', '--git-binary', '/unused', '--git-timeout-ms', '0'],
    ['effect', 'reconcile', '--home', home, '--operation', 'O', '--git-binary', '/unused', '--git-output-bytes', '16777217'],
    ['effect', 'delegate-integration', '--home', home, '--work', 'W', '--target', 'T', '--operation-limit', '101'],
    ['effect', 'delegate-integration', '--home', home, '--work', 'W', '--target', 'T', '--operation-limit', '1', '--scope', 'all'],
    ['effect', 'delegate-integration', '--home', home, '--work', 'W', '--target', 'T', '--operation-limit', '1', '--actor', 'owner'],
    ['publication', 'register-target', '--home', home],
    ['publication', 'delegate', '--home', home, '--work', 'W', '--target', 'T', '--grant-profile', '/unused', '--operation-limit', '0'],
    ['publication', 'delegate', '--home', home, '--work', 'W', '--target', 'T', '--grant-profile', '/unused', '--operation-limit', '1', '--scope', 'all'],
    ['publication', 'prepare', '--home', home, '--target', 'T'],
    ['publication', 'prepare', '--home', home, '--target', 'T', '--payload-file', '/unused', '--actor', 'owner'],
    ['publication', 'dispatch', '--home', home, '--operation', 'O'],
    ['publication', 'reconcile', '--home', home, '--credential-profile', '/unused'],
    ['publication', 'inspect', '--home', home],
  ]) {
    const result = await run(args); assert.equal(result.code, 2, result.stdout + result.stderr);
    assert.equal(JSON.parse(result.stderr).error, 'USAGE');
    await assert.rejects(fs.stat(home), { code: 'ENOENT' },JSON.stringify(args));
  }
  accept();
});
test('list commands validate the same page bounds before opening state', async t => {
  const { home, accept } = await fixture(t);
  const invalid = await run(['local', 'candidates', '--home', home, '--project', 'p', '--before', '../missing']);
  assert.equal(invalid.code, 2);
  assert.match(JSON.parse(invalid.stderr).message, /--before.*nextCursor/);
  await assert.rejects(fs.stat(home), { code: 'ENOENT' });
  const commands = [
    'repo plans', 'repo targets', 'change list', 'publication list',
    'effect list', 'effect targets', 'merge list', 'merge targets',
  ];
  for (const command of commands) {
    for (const value of ['0', '101']) {
      const result = await run([...command.split(' '), '--home', home, '--limit', value]);
      assert.equal(result.code, 2, command);
      assert.deepEqual(JSON.parse(result.stderr), { error: 'USAGE', message: '--limit must be between 1 and 100' });
      await assert.rejects(fs.stat(home), { code: 'ENOENT' });
    }
  }
  for (const command of commands) {
    for (const value of ['1', '100']) {
      const result = await run([...command.split(' '), '--home', home, '--limit', value]);
      assert.equal(result.code, 0, command + ' ' + result.stderr);
      assert.ok(JSON.parse(result.stdout));
    }
  }
  accept();
});

test('valid execution syntax without saved runtime opens owned setup but allocates no work or execution', async t => {
  const { home, accept } = await fixture(t);
  const check = await run(['setup', 'check-runtime', '--home', home]);
  assert.equal(check.code, 2);
  assert.equal(JSON.parse(check.stderr).error, 'SAVED_RUNTIME_REQUIRED');
  for (const args of [
    ['work', 'resume', '--home', home, '--work', 'w', '--message', 'new instruction'],
    ['change', 'start', '--home', home, '--project', 'p', '--message', 'intent'],
    ['change', 'run', '--home', home, '--work', 'w', '--model-profile', '/unused'],
    ['change', 'replan', '--home', home, '--work', 'w'],
    ['change', 'replan', '--home', home, '--work', 'w', '--model-profile', '/unused'],
    ['effect', 'prepare-integration', '--home', home, '--work', 'W', '--target', 'T', '--git-binary', '/unused'],
  ]) {
    const result = await run(args);
    assert.equal(result.code, 2, result.stderr);
    const error = JSON.parse(result.stderr);
    assert.equal(error.error, 'USAGE');
    assert.match(error.message, /saved setup or complete RUNTIME options/);
  }
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
  try {
    for (const table of ['works', 'sources', 'runs', 'role_launches', 'effect_operations'])
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n, 0, table);
  } finally {
    db.close();
  }
  accept();
});

test('shell rule review on cancelled owner work requires the latest stop and stays cancelled', async t => {
  const f = await criteriaWorld(t);
  // Start under the isolated previous selection. All subsequent commands use the actual CLI.
  await f.change();
  const {workId} = await f.c.beginChange({projectId: 'P', request: 'Keep the original owner task'});
  const stopped = await f.c.cancelWork({workId});
  const initial = f.c.inspectChange(workId);
  await f.c.close();
  const select = ['--home', path.join(f.root, 'home'), '--work', workId];
  const inspect = async () => {
    const result = await run(['change', 'inspect', ...select, '--rules']);
    assert.equal(result.code, 0, result.stderr);
    const view = JSON.parse(result.stdout);
    assert.equal(view.state, 'CANCELLED');
    assert.ok(view.assets.find(asset => asset.name === 'DESIGN.md').selectedChanged);
    assert.equal(view.eligible, true);
    assert.equal(view.epoch, stopped.epoch);
    return view;
  };
  const first = await inspect();
  const refresh = ['change', 'refresh-criteria', ...select, '--reason', 'Accept these rules without starting work'];
  const values = ({epoch, fingerprint}) => ['--epoch', String(epoch), '--fingerprint', fingerprint];
  const refused = await run(refresh);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /epoch and fingerprint/);
  await run(['work', 'cancel', ...select, '--epoch', String(first.epoch)]);
  const latest = await inspect();
  assert.notEqual(latest.cancellationSourceId, first.cancellationSourceId);
  assert.notEqual(latest.fingerprint, first.fingerprint);
  const stale = await run([...refresh, ...values(first)]);
  assert.equal(stale.code, 2);
  assert.match(stale.stderr, /changed/);
  assert.deepEqual(await inspect(), latest);
  const saved = await run([...refresh, ...values(latest)]);
  assert.equal(saved.code, 0, saved.stderr);
  const view = JSON.parse(saved.stdout);
  assert.equal(view.state, 'CANCELLED');
  assert.equal(view.epoch, latest.epoch + 1);
  assert.equal(view.baseVersion, initial.baseVersion);
  assert.deepEqual(view.execution, {...initial.execution});
  assert.deepEqual(view.resolution, {...initial.resolution});
  assert.equal(view.recordCounts.launches, 0);
  assert.equal(view.workflowCriteriaHold, undefined);
  f.pass();
});

test('CLI governed preparation and resolution allowance are offline, source-preserving and do not imply review-ready', async t => {
  const { home, project, accept } = await fixture(t);
  const original = 'owner dirty input survives activation';
  await fs.writeFile(path.join(project, 'source.txt'), original);
  const registered = await run(['project', 'register', '--home', home, '--id', 'p', '--root', project]);
  assert.equal(registered.code, 0, registered.stderr);
  const prepared = await run(['change', 'prepare', '--home', home, '--project', 'p', '--message', '중복 요청이 한 번만 처리되도록 고쳐라.', '--resolution-limit', '5', '--execution-limit', '12']);
  assert.equal(prepared.code, 0, prepared.stdout + prepared.stderr);
  const work = JSON.parse(prepared.stdout);
  assert.equal(work.phase, 'BASE_CAPTURED'); assert.equal(work.reviewReady, false); assert.ok(work.baseVersion);
  assert.equal(work.format, 'change-status-v1'); assert.equal(work.detailsOmitted, true);
  assert.equal(work.versions, undefined); assert.equal(work.recordCounts.versions > 0, true);
  assert.deepEqual(work.inspect, {command: 'change inspect', home, workId: work.workId});
  assert.equal(work.resolution.limit, 5); assert.equal(work.resolution.consumed, 0);
  const inspected = await run(['change', 'inspect', '--home', home, '--work', work.workId]);
  assert.equal(inspected.code, 0, inspected.stderr);
  assert.equal(JSON.parse(inspected.stdout).baseVersion, work.baseVersion);
  const extended = await run(['change', 'extend-resolution', '--home', home, '--work', work.workId, '--units', '2', '--reason', 'Owner authorizes two bounded resolution invocations']);
  assert.equal(extended.code, 0, extended.stdout + extended.stderr);
  const extension = JSON.parse(extended.stdout);
  assert.equal(extension.resolution.limit, 7); assert.equal(extension.resolution.consumed, 0); assert.equal(extension.reviewReady, false);
  assert.equal(extension.format, 'change-status-v1');
  const full = JSON.parse((await run(['change', 'inspect', '--home', home, '--work', work.workId])).stdout);
  assert.ok(Array.isArray(full.versions)); assert.equal(full.format, undefined);
  const refresh = ['change', 'refresh-criteria', '--home', home, '--work', work.workId, '--reason', 'Already current: presentation must not change state'];
  const concise = await run(refresh), detailed = await run([...refresh, '--details']);
  assert.equal(concise.code, 0, concise.stderr); assert.equal(detailed.code, concise.code, detailed.stderr);
  assert.deepEqual(JSON.parse(detailed.stdout), full, 'Details preserves the complete returned snapshot');
  assert.equal(JSON.parse(concise.stdout).recordCounts.versions, full.versions.length);
  assert.deepEqual(JSON.parse((await run(['change', 'inspect', '--home', home, '--work', work.workId])).stdout), full, 'Presentation and no-op refresh preserve authoritative state');
  const raw = await run(['work', 'inspect', '--home', home, '--work', work.workId]);
  assert.equal(raw.code, 0, raw.stderr);
  assert.match(JSON.stringify(JSON.parse(raw.stdout).source), /중복 요청/);
  assert.equal(await fs.readFile(path.join(project, 'source.txt'), 'utf8'), original);
  accept();
});
