import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertInstalledDependencies, checkout, inventory, offlineSourceInstallation } from './offline-source-fixture.mjs';
import { installedTerminal } from './installed-terminal.mjs';
import { sourceTimeoutMs } from './source-timeouts.mjs';
import { DatabaseSync } from 'node:sqlite';

// Actual npm installation and installed entry. Prior command success is explicitly synthetic.
// No source product imports/loaders, paid model, personal prefix or engine provisioning.
test('installed local entry preserves original synthetic check through stale refusal, terminal receipt, native commit and historical audit', { timeout: sourceTimeoutMs.local }, async t => {
    // Build inside the owned snapshot so this serial check cannot replace the
    // checkout's dependencies or emitted files used by subsequent tests.
    const installed = await offlineSourceInstallation(t, 'local');
    const { root, source, payload, command, env, home, run } = installed;
    const project = path.join(root, 'project'),
        message = path.join(root, 'private-message'),
        profile = path.join(root, 'private-profile.json');
    await fs.mkdir(project, { mode: 0o700 });
    for (const file of [
        'dist/cli/entry.js', 'dist/controller/local-candidate.js',
        'dist/controller/local-evidence.js', 'dist/controller/capture.js',
        'dist/controller/capture-worker.js', 'dist/ui/local-commands.js',
        'dist/ui/local-check-commands.js', 'dist/ui/local-check-result.js', 'dist/ui/work-commands.js',
        'dist/ui/local-evidence-commands.js', 'MISSION.md',
        'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md', 'docs/local-development.md', 'LICENSE'
    ]) assert.deepEqual(await fs.readFile(path.join(payload, file)), await fs.readFile(path.join(source, file)), file + ' current installed bytes');
    await assertInstalledDependencies(installed);
    const git = await fs.realpath((await run('/usr/bin/which', ['git'], 'find-git', { environment: { ...env, PATH: process.env.PATH } })).trim()),
        native = (args, label) => run(git, args, label, {
            workdir: project,
            environment: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
        });
    await native(['init', '-b', 'feat/installed-local'], 'git-init');
    await native(['config', 'user.name', 'Installed Fixture'], 'git-name');
    await native(['config', 'user.email', 'fixture@example.invalid'], 'git-email');
    await fs.writeFile(path.join(project, '한글.txt'), 'base\n');
    await native(['add', '.'], 'git-add-base');
    await native(['commit', '-m', 'Base'], 'git-base');
    await fs.writeFile(path.join(project, '한글.txt'), 'checked source\n');
    await native(['add', '.'], 'git-add');
    await fs.writeFile(message, 'Implement local correspondence\n\nPRIVATE_INSTALLED_MESSAGE_BODY\n', { mode: 0o600 });
    let serial = 0;
    const cli = async (args, options = {}) => JSON.parse(await run(command, args, 'cli-' + serial++, options));
    await cli(['project', 'register', '--id', 'p', '--root', project]);
    await fs.writeFile(profile, JSON.stringify(await cli(['local', 'recommend'])), { mode: 0o600 });
    await cli(['local', 'configure', '--project', 'p', '--revision', '0', '--profile', profile]);
    const prepared = await cli(['local', 'prepare', '--project', 'p', '--git-binary', git, '--message-file', message]);
    assert.equal(prepared.status, 'PASS');
    const absentFolder = path.join(home, 'local-candidates');
    assert.deepEqual((await cli(['local', 'candidates', '--project', 'p'])).candidates, []);
    await assert.rejects(fs.lstat(absentFolder), { code: 'ENOENT' });
    const probe = path.join(root, 'seed.mjs');
    await fs.copyFile(path.join(checkout, 'tests/installation/local-seed.mjs'), probe);
    const seed = JSON.parse(await run(process.execPath, [probe, payload, home, project], 'synthetic-prior'));
    assert.ok(seed.installedWorker.startsWith(payload + path.sep));
    assert.equal(seed.fixtureAuthored.includes('result status'), true);
    const dbRead = callback => {
        const db = new DatabaseSync(path.join(home, 'state/controller.sqlite'), { readOnly: true });
        try { return callback(db); } finally { db.close(); }
    },
        tables = ['works', 'sources', 'requirements', 'runs', 'budgets', 'results', 'observations', 'capacity_leases'],
        query = table => 'SELECT * FROM ' + table + (table === 'sources' ? " WHERE id='installed-prior-source'" : '') + ' ORDER BY rowid',
        snapshot = () => dbRead(db => tables.map(table => db.prepare(query(table)).all())),
        original = snapshot();
    const stableQueries = dbRead(db => tables.map(table => ({ sql: query(table), rows: db.prepare(query(table)).all().map(row => Object.values(row)) })));
    await fs.writeFile(path.join(project, '한글.txt'), 'stale source\n');
    const stale = await cli(['local', 'evidence', '--project', 'p', '--work', seed.ids.workId, '--git-binary', git], { expected: 1 });
    assert.equal(stale.status, 'STALE');
    assert.equal(stale.sourceMatches, false);
    await run(command, [
        'local', 'candidate', '--project', 'p', '--work', seed.ids.workId, '--git-binary', git,
        '--message-file', message
    ], 'stale-candidate', { expected: 2 });
    assert.deepEqual((await cli(['local', 'candidates', '--project', 'p'])).candidates, []);
    assert.deepEqual(snapshot(), original);
    await fs.writeFile(path.join(project, '한글.txt'), 'checked source\n');
    const terminal = async (label, steps, environment = env) => {
        const output = await installedTerminal(installed, label, steps, {
            env: environment, pythonEnvironment: { ...env, PATH: process.env.PATH },
        });
        assert.doesNotMatch(output, /PRIVATE_INSTALLED_MESSAGE_BODY/);
        return output;
    };
    const recordSteps = [
        { wait: 'Model: not selected', send: '/project p\x1b\r' },
        {
            wait: 'Project selected: p',
            queries: [{ sql: 'SELECT draft FROM conversation_views', rows: [['']] }],
            send: '/local\x1b\r'
        },
        { wait: 'Local development', send: 'Run new isolated check\r' },
        { wait: 'Local check needs an execution runtime', queries: stableQueries, send: '\x1b' },
        { wait: 'Local development', send: 'Retained local checks\r' },
        { wait: 'Retained local checks', send: 'DELIVERED\r' },
        { wait: 'Original local check', send: 'Inspect current check correspondence\r' },
        { wait: 'Trusted Git executable', send: '\x15' + git + '\r' },
        { wait: 'Original source/index correspondence', queries: stableQueries, send: '\x1b' },
        { wait: 'Original local check', send: 'Record exact commit candidate\r' },
        { wait: 'Trusted Git executable', send: '\x15' + git + '\r' },
        { wait: 'Owned exact commit message file', send: message + '\r' },
        { wait: 'Review exact candidate recording', send: '\r' },
        { wait: 'Explicit candidate recording', send: 'Record exact candidate\r' },
        { wait: 'Exact candidate retained', queries: stableQueries, send: '\x1b' },
        { wait: 'Original local check', send: 'Back\r' },
        { wait: 'Retained local checks', send: 'Back\r' },
        { wait: 'Local development', send: 'Close\r' },
        { wait: 'Esc closes suggestions', assertDraft: '/local', send: '\x1b' },
        { wait: 'Ctrl+G q leave', assertDraft: '/local', send: '\x07q' },
    ];
    const recordOutput = await terminal('installed-record-ui', recordSteps);
    assert.match(recordOutput, /CURRENT/);
    const candidates = await cli(['local', 'candidates', '--project', 'p']);
    assert.equal(candidates.candidates.length, 1);
    const id = candidates.candidates[0].candidateId,
        receipt = path.join(absentFolder, id + '.json'),
        receiptBytes = await fs.readFile(receipt);
    assert.match(recordOutput, new RegExp(id));
    assert.equal(JSON.parse(receiptBytes).check.runId, seed.ids.runId);
    assert.deepEqual(snapshot(), original);
    await native(['commit', '--cleanup=verbatim', '-F', message], 'native-commit');
    const committed = (await native(['rev-parse', 'HEAD'], 'head-committed')).trim();
    const auditSteps = [
        { wait: 'Model: not selected', send: '\x15/local\x1b\r' },
        { wait: 'Local development', send: 'Retained candidates and commit audit\r' },
        { wait: 'Retained candidates', send: 'Candidate\r' },
        { wait: 'Original candidate', send: 'Inspect original candidate\r' },
        { wait: 'Original candidate · historical preparation', queries: stableQueries, send: '\x1b' },
        { wait: ['Original candidate',id], queries: stableQueries, send: 'Audit native commit\r' },
        { wait: 'Trusted Git executable', send: '\x15' + git + '\r' },
        { wait: 'Explicit native commit reference', send: '\x15HEAD\r' },
        { wait: 'Review historical commit audit', send: '\r' },
        { wait: 'Explicit commit audit', send: 'Audit selected commit\r' },
        { wait: 'Historical native commit correspondence · MATCH', queries: stableQueries, send: '\x1b' },
        { wait: ['Original candidate',id], queries: stableQueries, send: 'Back\r' },
        { wait: 'Retained candidates', send: 'Back\r' },
        { wait: 'Local development', send: 'Close\r' },
        { wait: 'Esc closes suggestions', assertDraft: '/local', send: '\x1b' },
        { wait: 'Ctrl+G q leave', assertDraft: '/local', send: '\x07q' },
    ];
    const auditOutput = await terminal('installed-audit-ui', auditSteps);
    assert.match(auditOutput, /Historical native commit correspondence · MATCH/);
    const healthy = await cli(['local', 'audit', '--project', 'p', '--candidate', id, '--commit', committed, '--git-binary', git]);
    assert.equal(healthy.status, 'MATCH');
    assert.equal(healthy.candidateId, id);
    assert.equal(healthy.actual.oid, committed);
    assert.equal(healthy.expected.check.runId, seed.ids.runId);
    assert.equal((await native(['rev-parse', 'HEAD'], 'head-after-ui')).trim(), committed);
    await fs.writeFile(path.join(project, '.git/hooks/pre-commit'), '#!/bin/sh\ngit rm -f -- "한글.txt"\n', { mode: 0o700 });
    await native(['commit', '--amend', '--cleanup=verbatim', '-F', message], 'native-hook-amend');
    const changed = (await native(['rev-parse', 'HEAD'], 'head-changed')).trim(),
        mismatch = await cli(['local', 'audit', '--project', 'p', '--candidate', id, '--commit', changed, '--git-binary', git], { expected: 1 });
    assert.equal(mismatch.status, 'MISMATCH');
    assert.equal(mismatch.checks.wholeTree, false);
    assert.equal(mismatch.checks.message, true);
    assert.equal(mismatch.checks.parents, true);
    assert.equal((await native(['rev-parse', 'HEAD'], 'head-retained')).trim(), changed);
    assert.deepEqual(await fs.readFile(receipt), receiptBytes);
    assert.deepEqual(snapshot(), original);
    dbRead(db => {
        const scopeSources = db.prepare("SELECT origin FROM sources WHERE id!='installed-prior-source'").all();
        assert.equal(scopeSources.length, 1);
        assert.equal(JSON.parse(scopeSources[0].origin).kind, 'owner-scope-transition');
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM role_launches').get().n, 0);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM conversation_inputs').get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM capacity_leases WHERE state!='RELEASED'").get().n, 0);
    });
    assert.deepEqual((await fs.readdir(path.join(home, 'inputs'))).filter(name => name.startsWith('local-evidence-')), []);
    const koreanSteps = [
        { wait: '모델: 선택되지 않음', send: '\x07/' },
        { wait: 'gitjig 명령 검색', send: '/work\r' },
        { wait: '원래 작업과 한도 · 프로젝트 p', send: seed.ids.workId + '\r' },
        { wait: '작업 복구 · DELIVERED', send: '저장된 로컬 검사 열기\r' },
        { wait: '원래 로컬 검사 · DELIVERED', send: '원래 검사와 실행 한도 보기\r' },
        { wait: '원래 검사 명령 관찰 기록', queries: stableQueries, send: '\x1b' },
        { wait: '원래 로컬 검사 · DELIVERED', send: '원래 작업으로 돌아가기\r' },
        { wait: '작업 복구 · DELIVERED', send: '\x1b' },
        { wait: '원래 작업과 한도 · 프로젝트 p', send: '\x1b' },
        { wait: 'Ctrl+G q 종료', assertDraft: '/local', send: '\x07/' },
        { wait: 'gitjig 명령 검색', send: '/local\r' },
        { wait: '로컬 개발 · p ·', send: '보존된 로컬 검사\r' },
        { wait: '보존된 로컬 검사 · p · 조회 전용', send: 'DELIVERED\r' },
        { wait: '원래 로컬 검사 · DELIVERED', send: '원래 결과와 출력 보기\r' },
        { wait: '검사 명령이 성공했습니다.', queries: stableQueries, send: '\x1b' },
        { wait: '원래 로컬 검사 · DELIVERED', send: '뒤로\r' },
        { wait: '보존된 로컬 검사 · p · 조회 전용', send: '뒤로\r' },
        { wait: '로컬 개발 · p ·', send: '닫기\r' },
        { wait: 'Ctrl+G q 종료', assertDraft: '/local', send: '\x07q' },
    ];
    const koreanOutput = await terminal('installed-korean-result-ui', koreanSteps, { ...env, LANG: 'ko_KR.UTF-8' });
    assert.ok(koreanOutput.includes('원래 작업: ' + seed.ids.workId));
    assert.ok(koreanOutput.includes('결과 실행: ' + seed.ids.runId));
    assert.deepEqual(snapshot(), original);
    assert.deepEqual(await fs.readFile(receipt), receiptBytes, 'Reading the Korean history preserves the original candidate');
    await installed.assertCurrent();
    assert.deepEqual(await inventory(payload), installed.payloadBefore, 'Local use changed the installed payload');
    await fs.writeFile(path.join(root, 'scope.json'), JSON.stringify({
        seed,
        candidateId: id,
        committed,
        changed,
        scope: 'Actual npm installed CLI/UI, capture worker, source correspondence, receipt and historical native Git audit. Prior successful command/cleanup/capacity statuses are synthetic. Not actual-engine, model, live hosting or immutable offline-bundle qualification.'
    }), { mode: 0o600 });
    installed.pass();
});
