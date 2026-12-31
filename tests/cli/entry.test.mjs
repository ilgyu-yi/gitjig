import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fixture, launch, run } from './entry-fixture.mjs';

const execFileAsync = promisify(execFile);
const binary = process.env.GITJIG_DOCKER_BINARY ?? '/opt/homebrew/bin/docker';
const config = process.env.GITJIG_DOCKER_CONFIG_DIRECTORY;
const context = process.env.GITJIG_DOCKER_CONTEXT;
const image = process.env.GITJIG_RUNTIME_IMAGE;
const prefix = ['--config', config, '--context', context];

async function runtimeFixture(t) {
  assert.ok(context && image, 'Actual selected engine/image required');
  const files = await fixture(t, { runtime: true });
  const runtime = ['--docker-binary', binary, '--docker-context', context, '--docker-config-directory', config, '--image', image];
  return { ...files, runtime };
}

async function waitForScratchBarrier(workId) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const listing = await execFileAsync(binary, [...prefix, 'ps', '--filter', `label=gitjig.work=${workId}`, '--format', '{{.ID}}'], { timeout: 3000 });
    const id = listing.stdout.trim();
    if (id) {
      try {
        await execFileAsync(binary, [...prefix, 'exec', id, '/bin/bash', '-lc', 'test -f /scratch/ready'], { timeout: 3000 });
        return id;
      } catch { /* Actual readiness predicate, not an elapsed-time race assumption. */ }
    }
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw new Error(`Resumed command never reached actual scratch barrier for ${workId}`);
}

test('CLI actual local consumer survives SDK import tripwire, preserves original source and retained failed observation', { timeout: 90_000 }, async t => {
  const { home, project, accept, runtime } = await runtimeFixture(t);
  const original = 'dirty/generated owner input\n'; await fs.writeFile(path.join(project, 'owner.txt'), original);
  const register = await run(['project', 'register', '--home', home, '--id', 'p', '--root', project]);
  assert.equal(register.code, 0, register.stderr);
  const listed = await run(['project', 'list', '--home', home]);
  assert.equal(listed.code, 0, listed.stderr); assert.equal(JSON.parse(listed.stdout)[0].sourceRoot, project);
  const command = 'if printf forbidden > /work/owner.txt 2>/dev/null; then exit 91; fi; cp /work/owner.txt /scratch/copied.txt; printf changed >> /scratch/copied.txt; test -s /scratch/copied.txt; printf ACTUAL_LOCAL_OK';
  const healthy = await run(['local', 'check', '--home', home, '--project', 'p', '--command', command, ...runtime]);
  assert.equal(healthy.code, 0, healthy.stdout + healthy.stderr);
  const observation = JSON.parse(healthy.stdout);
  assert.equal(observation.kind, 'command-observation'); assert.equal(observation.exitCode, 0);
  assert.equal(observation.scratchInput, 'mutable-or-unknown'); assert.match(observation.stdout, /ACTUAL_LOCAL_OK/);
  assert.equal(await fs.readFile(path.join(project, 'owner.txt'), 'utf8'), original);
  const failure = await run(['local', 'check', '--home', home, '--project', 'p', '--command', 'printf REAL_FAILURE >&2; exit 37', ...runtime]);
  assert.equal(failure.code, 1, failure.stdout + failure.stderr);
  const failed = JSON.parse(failure.stdout); assert.equal(failed.exitCode, 37); assert.equal(failed.status, 'failed');
  const inspected = await run(['work', 'inspect', '--home', home, '--work', failed.workId]);
  assert.equal(inspected.code, 0, inspected.stderr);
  const reopened = JSON.parse(inspected.stdout);
  const initialLimit = reopened.allowance.limit;
  assert.equal(initialLimit, 8192);
  assert.equal(reopened.currentResult.exitCode, 37);
  assert.equal(reopened.allowance.consumed, 1);
  assert.equal(reopened.allowance.reserved, 0);
  assert.equal(await fs.readFile(path.join(project, 'owner.txt'), 'utf8'), original);
  const resumed = launch(['work', 'resume', '--home', home, '--work', failed.workId, '--command', 'printf READY > /scratch/ready; while :; do sleep 1; done', ...runtime]);
  await waitForScratchBarrier(failed.workId);
  assert.equal(resumed.child.kill('SIGINT'), true);
  const cancelled = await resumed.result;
  assert.equal(cancelled.code, 2, cancelled.stdout + cancelled.stderr);
  const afterCancel = await run(['work', 'inspect', '--home', home, '--work', failed.workId]);
  assert.equal(afterCancel.code, 0, afterCancel.stderr);
  const cancelledWork = JSON.parse(afterCancel.stdout);
  assert.equal(cancelledWork.state, 'CANCELLED');
  assert.equal(cancelledWork.allowance.limit, initialLimit);
  assert.equal(cancelledWork.allowance.consumed, 2);
  assert.equal(cancelledWork.allowance.reserved, 0);
  assert.notEqual(cancelledWork.currentResult?.status, 'succeeded');
  const extended = await run(['work', 'extend', '--home', home, '--work', failed.workId, '--units', '1', '--reason', 'Bounded follow-up after cancellation']);
  assert.equal(extended.code, 0, extended.stderr);
  const extension = JSON.parse(extended.stdout);
  assert.equal(extension.allowance.limit, initialLimit + 1);
  assert.equal(extension.allowance.consumed, 2);
  assert.equal(extension.allowance.reserved, 0);
  assert.equal(extension.state, 'CANCELLED');
  const remaining = await execFileAsync(binary, [
    ...prefix, 'ps', '-aq', '--filter', `label=gitjig.work=${failed.workId}`,
  ], { timeout: 3000 });
  assert.equal(remaining.stdout.trim(), '');
  t.diagnostic(JSON.stringify({ consumer: 'real CLI → SQLite/capture → restricted runtime → retained result → reopen', sdkImportTripwire: true, liveModelCalls: 0 }));
  accept();
});

test('CLI default continuation retains the owner command scratch cwd', { timeout: 45_000 }, async t => {
  const { home, project, accept, runtime } = await runtimeFixture(t);
  await fs.writeFile(path.join(project, 'original.txt'), 'unchanged');
  assert.equal((await run(['project', 'register', '--home', home, '--id', 'p', '--root', project])).code, 0);
  const initial = await run(['local', 'check', '--home', home, '--project', 'p', '--cwd', 'scratch', '--command', 'printf SCRATCH > retained.txt; cat retained.txt', ...runtime]);
  assert.equal(initial.code, 0, initial.stdout + initial.stderr);
  const first = JSON.parse(initial.stdout); assert.equal(first.actualCwd, '/scratch');
  const resumed = await run(['work', 'resume', '--home', home, '--work', first.workId, ...runtime]);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const second = JSON.parse(resumed.stdout); assert.equal(second.actualCwd, '/scratch'); assert.match(second.stdout, /SCRATCH/);
  assert.equal(second.workId, first.workId); assert.notEqual(second.runId, first.runId);
  await assert.rejects(fs.stat(path.join(project, 'retained.txt')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(project, 'original.txt'), 'utf8'), 'unchanged');
  accept();
});
