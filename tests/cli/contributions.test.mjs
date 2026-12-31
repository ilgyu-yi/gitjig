import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { fixture, repository, resource } from '../contributions/fixture.mjs';
import { readContributionRepository } from '../../dist/cli/contribution-profile.js';
import { contributionServer } from '../contributions/native-server.mjs';
import { repositoryTlsFixture } from '../platform/repository-tls-fixture.mjs';

const execute = promisify(execFile);
const cli = path.resolve('dist/cli/main.js');
const tripwire = path.resolve('tests/cli/no-sdk-loader.mjs');

async function run(args, { guard = tripwire, ...options } = {}) {
    try {
        const result = await execute(process.execPath, ['--import', guard, cli, ...args], {
            timeout: 5000, maxBuffer: 2 ** 20, ...options,
        });
        return { code: 0, ...result };
    } catch (error) {
        if (typeof error.code !== 'number') throw error;
        return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
}

test('repo track and refresh require a current observation with no missing facets', { timeout: 20000 }, async t => {
    const { root, cert, tls } = await repositoryTlsFixture(t);
    const server = await contributionServer({ tls });
    t.after(() => server.close());
    const home = path.join(root, 'home');
    const profile = path.join(root, 'repository.json');
    const credential = path.join(root, 'credential.json');
    await fs.writeFile(profile, JSON.stringify(Object.fromEntries(Object.entries(repository).reverse())), { mode: 0o600 });
    await fs.writeFile(credential, JSON.stringify({ token: 'fixture-only' }), { mode: 0o600 });
    const options = {
        cwd: root,
        guard: path.resolve('tests/ui/contribution-network-only.mjs'),
        env: {
            HOME: root, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
            NODE_EXTRA_CA_CERTS: cert, GITJIG_CONTRIBUTION_PORT: new URL(server.origin).port,
        },
    };
    async function inspect(expected, action, ...args) {
        const result = await run(['repo', action, '--home', home, '--credential-profile', credential, ...args], options);
        assert.doesNotMatch(result.stdout + result.stderr, /fixture-only/);
        assert.equal(result.code, expected, result.stderr);
        return JSON.parse(result.stdout);
    }
    const track = expected => inspect(expected, 'track', '--repository-profile', profile, '--kind', 'pull-request', '--number', '1');
    const first = await track(0);
    // The same four fields in the terminal's order must refresh the original registration.
    await fs.writeFile(profile, JSON.stringify(repository));
    const refresh = async expected => {
        const rows = await inspect(expected, 'refresh', '--resources', first.resourceId);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].resourceId, first.resourceId);
        return rows[0];
    };
    assert.equal(first.observation, 'observed');
    assert.deepEqual(first.missing, []);
    const current = await refresh(0);
    assert.equal(current.state, 'observed');
    assert.equal(current.view.resourceId, first.resourceId);
    assert.deepEqual(current.view.missing, []);

    server.setBad(true);
    const partial = await track(2);
    assert.equal(partial.observation, 'observed');
    assert.match(partial.missing.join(' '), /verification: .*503/);
    const missing = await refresh(2);
    assert.equal(missing.state, 'observed');
    assert.match(missing.view.missing.join(' '), /verification: .*503/);
    server.setBad(false);
    const restored = await track(0);
    assert.deepEqual(restored.missing, []);
    assert.deepEqual((await refresh(0)).view.missing, []);

    const ids = [first.resourceId];
    for (const number of ['3', '4', '5']) {
        const issue = await inspect(0, 'track', '--repository-profile', profile, '--kind', 'issue', '--number', number);
        ids.push(issue.resourceId);
    }
    const latest = await inspect(0, 'track', '--repository-profile', profile, '--kind', 'pull-request', '--number', '2');
    assert.equal(latest.merged, false);
    server.merged.add(2);
    const start = server.requests.length;
    const round = await inspect(2, 'refresh');
    assert.deepEqual(new Set(round.filter(row => row.state === 'observed').map(row => row.resourceId)), new Set(ids));
    const deferred = round.filter(row => row.state === 'deferred');
    assert.equal(deferred.length, 1);
    assert.equal(deferred[0].resourceId, latest.resourceId);
    assert.match(deferred[0].reason, /--resources/);
    assert.ok(server.requests.slice(start).every(request => !request.path.includes('/pulls/2')));
    const unknown = '00000000-0000-4000-8000-000000000000';
    const beforeMixed = server.requests.length;
    const mixed = await inspect(2, 'refresh', '--resources', unknown + ',' + latest.resourceId);
    assert.deepEqual(mixed.map(row => [row.resourceId, row.state]), [[unknown, 'unavailable'], [latest.resourceId, 'observed']]);
    assert.match(mixed[0].reason, /Unknown tracked resource/);
    assert.equal(mixed[1].view.merged, true);
    const beforeSingle = server.requests.length;
    const selected = await inspect(0, 'refresh', '--resources', latest.resourceId);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].view.merged, true);
    assert.deepEqual(server.requests.slice(beforeMixed, beforeSingle).map(request => request.path),
        server.requests.slice(beforeSingle).map(request => request.path));

    server.replace();
    const failed = await track(2);
    assert.equal(failed.observation, 'unavailable');
    assert.match(failed.reason, /native resource replaced/);
    const replaced = await refresh(2);
    assert.equal(replaced.state, 'unavailable');
    assert.match(replaced.reason, /native resource replaced/);
    for (const view of [partial, restored, failed]) {
        assert.equal(view.resourceId, first.resourceId);
        assert.equal(view.nativeId, first.nativeId);
    }
    assert.ok(server.requests.length > 0 && server.requests.every(request => request.method === 'GET'));
});

test('offline catalogue keeps human merge evidence and refuses incomplete or caller-authored proof', { timeout: 10000 }, async t => {
    const f = await fixture();
    t.after(() => f.close());
    const home = path.join(f.root, 'home'), absent = path.join(f.root, 'unallocated');
    for (const args of [
        ['track', '--kind', 'issue', '--number', '1'],
        ['track', '--repository-profile', '/unused', '--kind', 'forged', '--number', '1', '--credential-profile', '/unused'],
        ['track', '--repository-profile', '/unused', '--kind', 'issue', '--number', '0', '--credential-profile', '/unused'],
        ['parent', '--resource', 'a', '--revision', '0'],
        ['parent', '--resource', 'a', '--revision', '-1', '--credential-profile', '/unused'],
        ['refresh', '--resources', 'a,a', '--credential-profile', '/unused'],
        ['refresh', '--resources', 'a,b,c,d,e', '--credential-profile', '/unused'],
        ['contributions'],
        ['summary', '--resource', 'a', '--revision', '-1'],
        ['summary', '--resource', 'a', '--body', 'claimed proof'],
        ['contributions', '--resource', 'a', '--actor', 'human']
    ]) assert.equal((await run(['repo', args[0], '--home', absent, ...args.slice(1)])).code, 2, JSON.stringify(args));
    await assert.rejects(fs.access(absent), { code: 'ENOENT' });
    f.merged.add(1);
    const merged = await f.c.trackRepositoryResource(resource(1)), empty = await f.c.trackRepositoryResource({ repository, kind: 'issue', number: 8 });
    const expected = f.c.prepareContributionSummary({ resourceId: merged.resourceId });
    assert.equal(expected.complete, true);
    await f.c.close();
    const calls = f.calls;
    const inspected = await run(['repo', 'contributions', '--home', home, '--resource', merged.resourceId]);
    assert.equal(inspected.code, 0, inspected.stderr);
    assert.equal(JSON.parse(inspected.stdout).nativeId, merged.nativeId);
    assert.equal(JSON.parse(inspected.stdout).merged, true);
    const summary = await run(['repo', 'summary', '--home', home, '--resource', merged.resourceId]);
    assert.equal(summary.code, 0, summary.stderr);
    const rendered = JSON.parse(summary.stdout);
    assert.equal(rendered.revisionId, expected.revisionId);
    assert.equal(rendered.body, expected.body);
    assert.equal(rendered.publication, 'not-prepared');
    assert.match(rendered.body, /human/);
    assert.match(rendered.body, /actual fixture CI/);
    assert.match(rendered.body, /historical permission/);
    const incomplete = await run(['repo', 'summary', '--home', home, '--resource', empty.resourceId]);
    assert.equal(incomplete.code, 2, incomplete.stderr);
    assert.equal(JSON.parse(incomplete.stdout).complete, false);
    assert.match(JSON.parse(incomplete.stdout).body, /not a completion record/);
    assert.equal((await run(['repo', 'summary', '--home', home, '--resource', merged.resourceId, '--revision', '0'])).code, 2);
    assert.equal(f.calls, calls, 'Offline entries must not refresh the provider');
    const profile = path.join(f.root, 'repository.json'), credential = path.join(f.root, 'credential.json');
    await fs.writeFile(profile, JSON.stringify(repository), { mode: 0o600 });
    await fs.writeFile(credential, JSON.stringify({ token: 'fixture-only' }), { mode: 0o600 });
    assert.deepEqual(await readContributionRepository(profile, []), repository);
    await fs.writeFile(profile, JSON.stringify({ ...repository, verified: true }));
    const forged = await run([
        'repo', 'track', '--home', home, '--repository-profile', profile,
        '--kind', 'issue', '--number', '8', '--credential-profile', credential,
    ]);
    assert.equal(forged.code, 2);
    assert.match(forged.stderr, /only exact repository/);
    assert.doesNotMatch(forged.stderr, /SDK_LOADED/);
    assert.equal(f.calls, calls);
    await fs.writeFile(profile, JSON.stringify(repository).replace('"repositoryId":9', '"repositoryId":9,"repositoryId":10'));
    await assert.rejects(readContributionRepository(profile, []), /ambiguous JSON/);
    await fs.writeFile(profile, JSON.stringify(repository));
    await fs.chmod(profile, 0o644);
    await assert.rejects(readContributionRepository(profile, []), /owner-only/);
    await fs.chmod(profile, 0o600);
    await assert.rejects(readContributionRepository(profile, [f.root]), /outside registered/);

    const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
    try {
        for (const table of ['works', 'runs', 'role_launches', 'effect_operations'])
            assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n, 0, table);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tracked_resources').get().n, 2);
    } finally {
        db.close();
    }
});

test('summary preparation keeps the original bytes and recovers the same disabled operation', { timeout: 10000 }, async t => {
    const f = await fixture();
    t.after(() => f.close());
    const home = path.join(f.root, 'home'), absent = path.join(f.root, 'absent');
    const command = ['publication', 'prepare-contribution-summary'];
    for (const extra of [
        [],
        ['--resource', 'r', '--revision-id', 's', '--target', 't', '--body', 'forged'],
        ['--resource', 'r', '--revision-id', 's', '--target', 't', '--proof', 'verified'],
        ['--resource', 'r', '--target', 't'],
    ]) assert.equal((await run([...command, '--home', absent, ...extra])).code, 2);
    await assert.rejects(fs.access(absent), { code: 'ENOENT' });
    f.merged.add(1);
    const tracked = await f.c.trackRepositoryResource(resource(1)), summary = f.c.prepareContributionSummary({ resourceId: tracked.resourceId });
    const target = f.c.registerPublicationTarget({
        target: { host: 'github.com', repositoryId: 9, repositoryNodeId: 'R9', owner: 'owner', repository: 'repo', actorUserId: 7 },
        visibility: 'public',
    });
    await f.c.close();
    const calls = f.calls;
    const args = [...command, '--home', home, '--resource', tracked.resourceId, '--revision-id', summary.revisionId, '--target', target.targetId];
    const first = await run(args);
    assert.equal(first.code, 2, first.stderr);
    const retained = JSON.parse(first.stdout);
    assert.equal(retained.phase, 'REFUSED');
    assert.equal(retained.purpose, 'contribution-summary');
    assert.match(retained.blocked.join(' '), /HOSTED_PUBLICATION_DISABLED/);
    assert.doesNotMatch(first.stderr, /SDK_LOADED/);
    const second = await run([...args, '--operation', retained.operationId]);
    assert.equal(second.code, 2, second.stderr);
    assert.equal(JSON.parse(second.stdout).operationId, retained.operationId);
    assert.equal(JSON.parse(second.stdout).workId, retained.workId);
    assert.equal(f.calls, calls, 'No configured production endpoint means no provider request');

    const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
    try {
        assert.equal(db.prepare('SELECT COUNT(*) n FROM works').get().n, 1);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_operations').get().n, 1);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM role_launches').get().n, 0);
        const op = JSON.parse(db.prepare('SELECT data FROM effect_operations').get().data);
        assert.equal(op.action.body, summary.body);
        assert.equal(op.contributionSnapshot.revisionId, summary.revisionId);
        assert.equal(op.dispatchIntent, undefined);
    } finally {
        db.close();
    }
});
