import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const git = (await execute('/usr/bin/which', ['git'])).stdout.trim();

function localCommands(entry, environment, cwd, home) {
    const runtime = [
        '--docker-binary', environment.GITJIG_DOCKER_BINARY,
        '--docker-context', environment.GITJIG_DOCKER_CONTEXT,
        '--image', environment.GITJIG_RUNTIME_IMAGE,
        '--docker-config-directory', environment.GITJIG_DOCKER_CONFIG_DIRECTORY,
    ];
    const run = async args => {
        try {
            const output = await execute(entry[0], [...entry.slice(1), ...args], {
                cwd, env: environment, timeout: 30_000, maxBuffer: 2 * 1024 * 1024,
            });
            return { code: 0, ...output };
        } catch (error) {
            if (typeof error.code !== 'number') throw error;
            return { code: error.code, stdout: error.stdout, stderr: error.stderr };
        }
    };
    const local = (command, ...args) => run(['local', command, '--home', home, '--project', 'p', ...args]);
    return {
        register: source => run(['project', 'register', '--home', home, '--id', 'p', '--root', source]),
        check: (command, work, where) => local('check', '--command', command, ...(where ? ['--cwd', where] : []),
            ...runtime, ...(work ? ['--checkpoint', work] : [])),
        resume: work => run(['work', 'resume', '--work', work, '--home', home, ...runtime]),
        evidence: work => local('evidence', '--work', work, '--git-binary', git),
        configure: rules => local('configure', '--revision', '0', '--profile', rules),
        candidate: (work, message) => local('candidate', '--work', work, '--git-binary', git, '--message-file', message),
        candidates: (...args) => local('candidates', ...args),
        audit: (id, commit) => local('audit', '--candidate', id, '--commit', commit, '--git-binary', git),
    };
}

function result({ code, stdout, stderr }, expected = 0) {
    assert.equal(code, expected, stderr || stdout);
    return JSON.parse(stdout);
}

function assertSettled(home, work) {
    const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
    try {
        assert.deepEqual(db.prepare('SELECT id FROM works').all().map(row => row.id), [work]);
        const budget = db.prepare("SELECT consumed, reserved FROM budgets WHERE kind = 'execution'").get();
        assert.equal(budget.consumed, 6);
        assert.equal(budget.reserved, 0);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM role_launches').get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM capacity_leases WHERE state != 'RELEASED'").get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs WHERE phase != 'SETTLED'").get().n, 0);
    } finally {
        db.close();
    }
}

export async function localEvidenceRuntimeJourney(t, { entry, environment = process.env, workingDirectory = process.cwd() }) {
    for (const key of ['GITJIG_RUNTIME_FIXTURE_ROOT', 'GITJIG_DOCKER_BINARY', 'GITJIG_DOCKER_CONTEXT',
        'GITJIG_RUNTIME_IMAGE', 'GITJIG_DOCKER_CONFIG_DIRECTORY'])
        assert.ok(environment[key], 'Explicit prerequisite ' + key);
    const root = await fs.realpath(await fs.mkdtemp(path.join(environment.GITJIG_RUNTIME_FIXTURE_ROOT, 'local-evidence-')));
    let accepted = false;
    t.after(async () => {
        if (accepted) await fs.rm(root, { recursive: true, force: true });
        else t.diagnostic('Retained original evidence/runtime fixture at ' + root);
    });
    const source = path.join(root, 'source'), home = path.join(root, 'home');
    const answer = path.join(source, 'answer'), index = path.join(source, '.git/index');
    const startup = path.join(home, 'config/startup.json');
    const native = async (...args) => (await execute(git, args, {
        cwd: source, env: { ...environment, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    })).stdout;
    const cli = localCommands(entry, environment, workingDirectory, home);
    await fs.mkdir(source, { mode: 0o700 });
    await native('init', '-b', 'feat/evidence');
    await native('config', 'user.name', 'Local Developer');
    await native('config', 'user.email', 'local@example.invalid');
    await fs.writeFile(answer, 'base');
    await native('add', '.');
    await native('commit', '-m', 'base');
    await fs.writeFile(answer, 'good');
    await native('add', 'answer');
    const registration = await cli.register(source);
    assert.equal(registration.code, 0, registration.stderr);

    // Read the exact successful check without a working startup profile or a Git index write.
    const command = 'test "$(cat /work/answer)" = good && printf source-checked';
    const first = result(await cli.check(command));
    assert.equal(first.actualCwd, '/work');
    const work = first.workId;
    assert.ok(work);
    assert.equal(first.cleanup, 'removed');
    await fs.mkdir(path.dirname(startup), { mode: 0o700 });
    await fs.writeFile(startup, '{broken', { mode: 0o600 });
    const original = await fs.readFile(index);
    const view = result(await cli.evidence(work));
    assert.equal(view.status, 'CURRENT');
    assert.equal(view.runId, first.runId);
    assert.equal(view.originalCapture, first.captureRef);
    assert.equal(view.command, command);
    assert.equal(view.sourceMatches, true);
    assert.deepEqual(view.index.mismatchedPaths, []);
    assert.deepEqual(view.index.mismatchReasons, []);
    assert.match(view.scope, /Not test adequacy/);
    assert.deepEqual(await fs.readFile(index), original);

    // Git status still shows only the staged edit when the working copy silently diverges.
    await native('update-index', '--assume-unchanged', 'answer');
    await fs.writeFile(answer, 'evil');
    assert.equal(await native('status', '--porcelain'), 'M  answer\n');
    const hidden = result(await cli.evidence(work), 1);
    assert.equal(hidden.status, 'STALE');
    assert.deepEqual(hidden.index.mismatchedPaths, ['answer']);
    assert.deepEqual(hidden.index.mismatchReasons, ['content']);
    assert.match(hidden.nextAction, /unstaged edits/);
    const originalMode = (await fs.stat(answer)).mode & 0o777;
    await fs.chmod(answer, originalMode | 0o100);
    assert.deepEqual(result(await cli.evidence(work), 1).index.mismatchReasons, ['content-and-mode']);
    await fs.chmod(answer, originalMode);
    await fs.unlink(startup);
    await native('update-index', '--no-assume-unchanged', 'answer');
    await fs.writeFile(answer, 'good');

    // A fresh run on the same work covers the ignored context used by the command.
    const ignored = path.join(source, 'ignored-context');
    await fs.writeFile(path.join(source, '.gitignore'), 'ignored-context\n');
    await fs.writeFile(ignored, 'context-1');
    await native('add', '.gitignore');
    const contextual = 'test "$(cat /work/answer)" = good && test "$(cat /work/ignored-context)" = context-1';
    const second = result(await cli.check(contextual, work));
    assert.equal(second.workId, work);
    assert.notEqual(second.runId, first.runId);
    assert.equal(result(await cli.evidence(work)).runId, second.runId);

    const rules = path.join(root, 'rules.json'), message = path.join(root, 'message');
    await fs.writeFile(rules, JSON.stringify({
        protectedBranches: ['main', 'master'], branchPrefixes: [], commitTypes: [], subjectMaxLength: 72, requireBody: false,
    }), { mode: 0o600 });
    await fs.writeFile(message, 'Checked local source\n', { mode: 0o600 });
    await fs.writeFile(startup, '{broken', { mode: 0o600 });
    const configured = await cli.configure(rules);
    assert.equal(configured.code, 0, configured.stderr);
    await fs.writeFile(answer, 'changed-after-check');
    const stale = await cli.candidate(work, message);
    assert.equal(stale.code, 2, stale.stderr || stale.stdout);
    assert.equal(stale.stdout, '');
    const refusal = JSON.parse(stale.stderr);
    assert.equal(refusal.error, 'LOCAL_CANDIDATE_UNAVAILABLE');
    assert.equal(refusal.workId, work);
    assert.equal(refusal.runId, second.runId);
    assert.match(refusal.recovery, /No candidate was recorded/);
    assert.match(refusal.recovery, /Resolve the mismatches before repeating the check/);
    assert.deepEqual(refusal.correspondence, {
        status: 'STALE', sourceMatches: false,
        sourceChanges: { total: 1, gitMetadata: 0, paths: [{ path: 'answer', change: 'modified' }], remaining: 0 },
        index: { mismatchedPaths: ['answer'], mismatchReasons: ['content'], remainingMismatches: 0 },
    });
    assert.ok(!stale.stderr.includes('ignored-context') && !stale.stderr.includes(environment.GITJIG_RUNTIME_IMAGE));
    assert.deepEqual(result(await cli.candidates()).candidates, []);
    await fs.writeFile(answer, 'good');
    const receipt = result(await cli.candidate(work, message)).candidate;
    assert.equal(receipt.check.runId, second.runId);
    assert.equal(result(await cli.candidates()).candidates[0].candidateId, receipt.id);
    const alternate = path.join(root, 'another-message');
    await fs.writeFile(alternate, 'Proposed alternate subject\n', { mode: 0o600 });
    const later = result(await cli.candidate(work, alternate)).candidate;
    const newest = result(await cli.candidates('--limit', '1'));
    assert.deepEqual(newest.candidates.map(row => row.candidateId), [later.id]);
    assert.ok(newest.nextCursor);
    const older = result(await cli.candidates('--before', newest.nextCursor));
    assert.deepEqual(older.candidates.map(row => row.candidateId), [receipt.id]);
    assert.equal(older.nextCursor, null);

    // A missing commit has no verdict. A successful audit identifies the resolved commit.
    await native('commit', '--cleanup=verbatim', '-F', message);
    const committed = (await native('rev-parse', 'HEAD')).trim();
    const unavailable = await cli.audit(receipt.id, 'refs/heads/unseen');
    assert.equal(unavailable.code, 2, unavailable.stderr);
    assert.equal(unavailable.stdout, '');
    assert.equal(JSON.parse(unavailable.stderr).error, 'LOCAL_GIT_UNAVAILABLE');
    await native('branch', 'release', 'HEAD^');
    await native('tag', 'release', committed);
    const ambiguous = await cli.audit(receipt.id, 'release');
    assert.equal(ambiguous.code, 2, ambiguous.stdout || ambiguous.stderr);
    assert.equal(ambiguous.stdout, '');
    assert.match(JSON.parse(ambiguous.stderr).recovery, /refs\/heads\//);
    const match = result(await cli.audit(receipt.id, committed));
    assert.equal(match.status, 'MATCH');
    assert.equal(match.actual.oid, committed);
    await fs.unlink(startup);

    // The original evidence stays auditable when a later check fails or runs in scratch.
    await fs.writeFile(ignored, 'context-2');
    const drift = result(await cli.evidence(work), 1);
    assert.equal(drift.status, 'STALE');
    assert.equal(drift.sourceMatches, false);
    assert.deepEqual(drift.index.mismatchedPaths, []);
    assert.deepEqual(drift.index.mismatchReasons, []);
    assert.ok(drift.sourceChanges.gitMetadata > 0);
    assert.ok(drift.sourceChanges.paths.some(row => row.path === 'ignored-context' && row.change === 'modified'));
    const failed = result(await cli.check(contextual, work), 1);
    assert.equal(failed.workId, work);
    assert.equal(failed.status, 'failed');
    const refused = await cli.evidence(work);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /fully settled successful/);
    const scratch = result(await cli.check('pwd', work, 'scratch'));
    const continued = result(await cli.check('pwd && test "$PWD" = /scratch', work));
    const resumed = result(await cli.resume(work));
    for (const attempt of [scratch, continued, resumed]) {
        assert.equal(attempt.workId, work);
        assert.equal(attempt.actualCwd, '/scratch');
        assert.equal(attempt.stdout, '/scratch\n');
        assert.equal(attempt.cleanup, 'removed');
    }
    assert.equal(new Set([scratch.runId, continued.runId, resumed.runId]).size, 3);
    const unrelated = await cli.evidence(work);
    assert.equal(unrelated.code, 2);
    assert.match(unrelated.stderr, /Scratch-dependent/);
    const historical = result(await cli.audit(receipt.id, committed));
    assert.equal(historical.expected.check.runId, second.runId);
    assert.equal(historical.current.work.currentResultRunId, resumed.runId);

    // A native hook changes the actual tree. Audit describes the mismatch and leaves it in place.
    await fs.writeFile(path.join(source, '.git/hooks/pre-commit'), '#!/bin/sh\ngit rm -f -- answer\n', { mode: 0o700 });
    await native('commit', '--amend', '--cleanup=verbatim', '-F', message);
    const changed = (await native('rev-parse', 'HEAD')).trim();
    const altered = result(await cli.audit(receipt.id, changed), 1);
    assert.equal(altered.status, 'MISMATCH');
    assert.deepEqual(altered.checks, { objectFormat: true, wholeTree: false, message: true, parents: true });
    assert.equal((await native('rev-parse', 'HEAD')).trim(), changed);

    assertSettled(home, work);
    assert.deepEqual((await fs.readdir(path.join(home, 'inputs'))).filter(name => name.startsWith('local-evidence-')), []);
    t.diagnostic(JSON.stringify({
        scope: 'Public CLI local check, current evidence, candidate, native commit and historical audit without a model or seeded success',
        entry, home, workId: work, checkRunId: second.runId, candidateId: receipt.id, committed, changed,
    }));
    accepted = true;
}
