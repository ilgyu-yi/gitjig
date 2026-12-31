import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

async function interruptRead(root) {
  const hook = path.join(root, 'interrupt.mjs');
  await fs.writeFile(hook, `
    import fs from 'node:fs/promises';
    import { once } from 'node:events';
    import { syncBuiltinESMExports } from 'node:module';
    globalThis.fetch = () => { throw Error('No model call during input validation'); };
    const method = process.env.INPUT_METHOD, read = fs[method];
    fs[method] = async (...args) => {
      const result = await read(...args);
      if (args[0] === process.env.SELECTED_PATH) {
        fs[method] = read;
        syncBuiltinESMExports();
        const received = once(process, 'SIGINT');
        process.stdin.resume();
        process.kill(process.pid, 'SIGINT');
        await received;
        process.stdin.pause();
      }
      return result;
    };
    syncBuiltinESMExports();`, { mode: 0o600 });
  return hook;
}

test('an interrupted or refused terminal entry preserves both panes and starts no contribution reads', async t => {
  const { fixture, resource } = await import('../contributions/fixture.mjs');
  const { runManagedTerminal } = await import('./managed-ui-pty.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const f = await fixture(), { root, c } = f;
  let passed = false;
  t.after(() => f.close({ preserve: !passed }));
  const home = path.join(root, 'home'), database = path.join(home, 'state/controller.sqlite');
  const left = c.createConversation({ initialDraft: 'Retained request' }).conversationId;
  const right = c.createConversation({ initialDraft: 'Outstanding review' }).conversationId;
  c.setConversationView({ selectedId: left, secondId: right });
  await c.trackRepositoryResource(resource(1));
  await c.close();
  const snapshot = () => {
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      return {
        pair: db.prepare('SELECT selected, second FROM interaction_view').get(),
        drafts: db.prepare('SELECT c.id, v.draft FROM conversations c LEFT JOIN conversation_views v ON c.id=v.conversation ORDER BY c.id').all(),
        requests: f.calls,
      };
    } finally { db.close(); }
  };
  const before = snapshot(), hook = await interruptRead(root);
  const model = path.join(root, 'model.json'), credential = path.join(root, 'credential.json');
  await fs.writeFile(model, JSON.stringify({ provider: 'fixture', modelId: 'model', definition: {
    apiKey: 'unused-fixture', baseUrl: 'http://127.0.0.1:1', models: [{ id: 'model' }] } }), { mode: 0o600 });
  await fs.writeFile(credential, '{"token":"fixture-only"}', { mode: 0o600 });
  const local = path.join(root, 'collector.mjs');
  await fs.writeFile(local, `
    import { Controller } from ${JSON.stringify(new URL('../../dist/controller/controller.js', import.meta.url).href)};
    import { configureOwnedContributionFixture } from ${JSON.stringify(new URL('../../.qualification/controller-testing.js', import.meta.url).href)};
    Controller.prototype.configureContributionReader = function(options) {
      configureOwnedContributionFixture(this, { ...options, origin: ${JSON.stringify(f.origin)} });
    };
  `);
  const launch = async (name, selected, args, steps = []) => {
    const file = path.join(root, 'entry-' + name + '.json'), output = file + '.terminal';
    const command = [process.execPath, '--import', './tests/normal-hosted/no-external.mjs',
      '--import', hook, '--import', local, 'dist/cli/main.js', 'conversation', 'ui', '--home', home,
      '--credential-profile', credential, ...args];
    const env = { HOME: root, PATH: path.dirname(process.execPath), TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
      INPUT_METHOD: 'realpath', SELECTED_PATH: selected };
    await fs.writeFile(file, JSON.stringify({ command, env, steps, database, output }));
    const result = await runManagedTerminal(file, 15000);
    assert.equal(result.terminalRestored, true);
    return { ...result, text: await fs.readFile(output, 'utf8') };
  };
  for (const [name, selected, args] of [
    ['model', model, ['--model-profile', model]],
    ['credential', credential, ['--conversation', right]],
    ['missing', '', ['--conversation', 'missing']],
  ]) {
    const result = await launch(name, selected, args);
    assert.deepEqual(snapshot(), before, name);
    assert.equal(result.exitCode, 2, result.text);
    assert.equal(result.alternateEntered, false);
    if (selected) assert.match(result.text, /abort/i);
  }
  const retry = await launch('retry', '', [], [
    { wait: 'Retained request', waitSelected: left, waitSecond: right, send: '\x07t' },
    { wait: 'Setup and next actions', terminate: true, send: '' },
  ]);
  assert.equal(retry.exitCode, 0);
  assert.equal(retry.stages, 2);
  assert.equal(retry.alternateEntered, true);
  assert.equal(retry.alternateExited, true);
  assert.ok(f.calls > before.requests);
  assert.deepEqual(snapshot(), { ...before, requests: f.calls });
  passed = true;
});

test('actual owner profile reads preserve literal paths, reject ambiguous/mutable input and load no SDK', async t => {
  const root = await temporaryDirectory('owner-profile');
  let accepted = false;
  t.after(async () => { if (accepted) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic(`Owner profile failure retained: ${root}`); });
  const project = path.join(root, 'project'); await fs.mkdir(project);
  const file = path.join(root, 'target.json');
  const profile = { projectId: 'P', path: path.join(root, 'receiver'), ref: 'refs/heads/main', basisCommit: 'a'.repeat(40),
    publicationInventory: ['한국어 공백.txt', 'line\nbreak.txt', 'comma,name', '$() literal'], authorizedDeltaPaths: ['한국어 공백.txt'] };
  const modulePath = path.resolve('dist/cli/target-profile.js');
  const script = `import {readTargetProfile} from ${JSON.stringify(modulePath)}; console.log(JSON.stringify(await readTargetProfile(process.argv[1],[process.argv[2]])));`;
  const read = (selected = file) => exec(process.execPath, ['--import', path.resolve('tests/cli/no-sdk-loader.mjs'), '--input-type=module', '-e', script, selected, project], { timeout: 5000 });
  await fs.writeFile(file, JSON.stringify(profile), { mode: 0o600 });
  assert.deepEqual(JSON.parse((await read()).stdout), profile);
  await fs.chmod(file, 0o644); await assert.rejects(read(), /owner-only/); await fs.chmod(file, 0o600);
  const alias = path.join(root, 'alias'); await fs.symlink(file, alias); await assert.rejects(read(alias), /canonical/);
  const hardlink = path.join(root, 'hardlink'); await fs.link(file, hardlink); await assert.rejects(read(), /owner-only/); await fs.unlink(hardlink);
  const inProject = path.join(project, 'target.json'); await fs.writeFile(inProject, JSON.stringify(profile), { mode: 0o600 });
  await assert.rejects(read(inProject), /outside registered project/);
  await fs.writeFile(file, '{"projectId":"P","project\\u0049d":"Q"}'); await assert.rejects(read(), /ambiguous JSON/);
  await fs.writeFile(file, Buffer.from([0x7b,0x22,0x78,0x22,0x3a,0x22,0xff,0x22,0x7d])); await assert.rejects(read(), /valid UTF-8/);
  await fs.writeFile(file, JSON.stringify({ ...profile, actor: 'owner' })); await assert.rejects(read(), /requires only/);
  await fs.writeFile(file, JSON.stringify({ ...profile, authorizedDeltaPaths: ['same', 'same'] })); await assert.rejects(read(), /distinct literal paths/);
  const publicationModule = path.resolve('dist/cli/publication-profile.js');
  const publicationScript = `import {readPublicationAction} from ${JSON.stringify(publicationModule)}; console.log(JSON.stringify(await readPublicationAction(process.argv[1])));`;
  const readPayload = () => exec(process.execPath, ['--import', path.resolve('tests/cli/no-sdk-loader.mjs'), '--input-type=module', '-e', publicationScript, inProject], { timeout: 5000 });
  const payload = { kind: 'create-issue', title: '한국어 literal $()', body: 'Exact owner data\n@literal stays data until carrier policy evaluates it.' };
  await fs.writeFile(inProject, JSON.stringify(payload));
  assert.deepEqual(JSON.parse((await readPayload()).stdout), payload);
  await fs.writeFile(inProject, JSON.stringify({ ...payload, actor: 'owner' })); await assert.rejects(readPayload(), /unsupported fields/);
  await fs.writeFile(inProject, '{"kind":"create-issue","title":"x","body":"one","bo\\u0064y":"two"}'); await assert.rejects(readPayload(), /ambiguous JSON/);
  accepted = true;
});

test('interrupting CLI input validation preserves the selected configuration, work, authority and goal', async t => {
  const { openController } = await import('../../dist/controller/index.js');
  const { ApplicationLocalConventions } = await import('../../dist/app/local-conventions.js');
  const root = await temporaryDirectory('owner-interrupt'), home = path.join(root, 'home');
  let passed = false;
  t.after(async () => {
    if (passed) await fs.rm(root, { recursive: true, force: true });
    else t.diagnostic('Retained CLI interruption fixture ' + root);
  });
  const project = path.join(root, 'project'), other = path.join(root, 'other');
  await fs.mkdir(project);
  await fs.mkdir(other);
  const target = { host: 'github.com', repositoryId: 8, repositoryNodeId: 'R8', owner: 'owner', repository: 'repo', actorUserId: 7 };
  const account = { target, visibility: 'private' };
  const c = await openController({ installationHome: home });
  let workId, targetId, goal;
  const snapshot = host => ({
    ...Object.fromEntries(['projects', 'effect_targets', 'effect_delegations', 'effect_operations', 'sources', 'works',
      'requirements', 'budgets', 'effect_receipts', 'goals', 'goal_events', 'goal_attempts', 'conversation_inputs',
      'conversation_directions'].map(name => [name, host.store.all('SELECT * FROM ' + name + ' ORDER BY rowid')])),
    conventions: new ApplicationLocalConventions(host).inspect('P'),
  });
  let before;
  try {
    await c.registerProject({ id: 'P', sourceRoot: project });
    workId = (await c.beginChange({ projectId: 'P', request: 'Inspect the selected change' })).workId;
    targetId = c.registerPublicationTarget(account).targetId;
    goal = c.createGoal({ conversationId: c.createConversation().conversationId, endpoint: 'response',
      objective: 'Keep this goal ready', criteria: ['Do not start on interruption'] });
    before = snapshot(c);
  } finally { await c.close(); }
  const file = async (name, value) => {
    const selected = path.join(root, name + '.json');
    await fs.writeFile(selected, JSON.stringify(value), { mode: 0o600 });
    return selected;
  };
  const grant = await file('grant', { actions: ['create-issue'] });
  const publication = await file('target', account);
  const repo = await file('repo', { ...target, visibility: 'public' });
  const payload = await file('action', { kind: 'create-issue', title: 'Inspect this case', body: 'Owner request' });
  const models = await file('models', { providers: {} }), setup = await file('setup', { version: 1 });
  const branch = await file('branch', { token: 'fixture-branch-only' });
  const handoff = await file('handoff', { token: 'fixture-handoff-only' });
  const model = await file('model', { provider: 'fixture', modelId: 'model', definition: {
    apiKey: 'unused-fixture', baseUrl: 'http://127.0.0.1:1', models: [{ id: 'model' }] } });
  const conventions = await file('conventions', { protectedBranches: ['main'], branchPrefixes: ['feat/'],
    commitTypes: ['feat'], subjectMaxLength: 50, requireBody: true });
  const folder = path.join(project, 'owned');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'input'), 'Private fixture');
  const policy = await file('policy', { protectedPaths: ['owned'] });
  const protect = ['local', 'protect', '--project', 'P', '--revision', '0', '--policy-profile', policy];
  const hook = await interruptRead(root);
  for (const [selected, args, method = 'realpath'] of [
    [grant, ['publication', 'delegate', '--work', workId, '--target', targetId, '--grant-profile', grant, '--operation-limit', '1']],
    [other, ['project', 'register', '--id', 'OTHER', '--root', other]],
    [publication, ['publication', 'register-target', '--target-profile', publication]],
    [repo, ['repo', 'register-target', '--target-profile', repo]],
    [payload, ['publication', 'prepare', '--target', targetId, '--payload-file', payload]],
    [policy, protect], [folder, protect, 'opendir'],
    [conventions, ['local', 'configure', '--project', 'P', '--revision', '0', '--profile', conventions]],
    [setup, ['setup', 'save', '--file', setup]],
    [models, ['models', 'configure', '--file', models]],
    [model, ['goal', 'run', '--goal', goal.goalId, '--revision', '1', '--model-profile', model]],
    [branch, ['goal', 'run', '--goal', goal.goalId, '--revision', '1', '--git-binary', '/usr/bin/git',
      '--credential-profile', branch, '--pr-handoff-credential-profile', path.join(root, 'must-not-read')]],
    [handoff, ['goal', 'resume', '--goal', goal.goalId, '--revision', '1', '--pr-handoff-credential-profile', handoff]],
  ]) {
    const guard = ['models', 'goal'].includes(args[0]) ? [] : ['--import', './tests/cli/no-sdk-loader.mjs'];
    const result = await exec(process.execPath, ['--import', './tests/normal-hosted/no-external.mjs',
      ...guard, '--import', hook, 'dist/cli/main.js', ...args, '--home', home],
      { timeout: 15000, signal: t.signal, env: { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root, SELECTED_PATH: selected, INPUT_METHOD: method } })
      .then(value => ({ ...value, code: 0 }), error => error);
    const reopened = await openController({ installationHome: home }, { managementOnly: true });
    try { assert.deepEqual(snapshot(reopened), before, args.slice(0, 2).join(' ')); }
    finally { await reopened.close(); }
    for (const filename of ['startup.json', 'models.json'])
      await assert.rejects(fs.access(path.join(home, 'config', filename)), { code: 'ENOENT' });
    if (args[0] === 'goal') {
      assert.equal(result.code, 130);
      assert.equal(JSON.parse(result.stdout).state, 'READY');
      continue;
    }
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /abort|cancel/i);
  }
  passed = true;
});
