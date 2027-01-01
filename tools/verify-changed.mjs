#!/usr/bin/env node
/** Plan and run the declared developer checks for a set of Git paths or one fixed alias. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isCompatibleNode, requiredNodeRange } from '../src/app/runtime-requirements.js';
import { bundleTimeoutMs, installedCaseMs } from '../tests/installation/bundle-timeouts.mjs';
import { installedSourceDigests, readReviewedFixture } from '../tests/installation/normal-installed-sources.mjs';
import { compareCheckoutFixtures, snapshotCheckoutFixtures } from './checkout-fixtures.mjs';
import { assertCurrentBundle } from './feedback-bundle.mjs';
import { runFeedbackCommand } from './feedback-process.mjs';
import { ALIASES, GROUPS, focusedBudgetMs } from './feedback-groups.mjs';
import { feedbackOwner, isSharedInput } from './feedback-owners.mjs';

export { ALIASES, GROUPS, assertCurrentBundle };

const execute = promisify(execFile);
const allGroups = Object.keys(GROUPS);
const generated = ['.runtime-fixtures/', 'node_modules/', 'dist/', '.qualification/'];

function relativeFile(file) {
    if (typeof file !== 'string' || !file || file.includes('\0') || file.includes('\\') || path.posix.isAbsolute(file)
        || file.split('/').some(part => part === '..' || part === '.' || !part))
        throw Error('Changed paths must be explicit repository-relative Git paths');
    return file;
}

export function parseGitPaths(bytes) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const text = buffer.toString('utf8');
    if (!buffer.equals(Buffer.from(text)))
        throw Error('Unsupported Git path encoding');
    return text.split('\0').filter(Boolean).map(relativeFile);
}

async function actualChanges(root) {
    const options = { cwd: root, encoding: 'buffer', timeout: 10_000, maxBuffer: 4 * 1024 * 1024 };
    const tracked = await execute('git', ['diff', '--no-renames', '--name-only', '-z', 'HEAD', '--'], options);
    const untracked = await execute('git', ['ls-files', '--others', '--exclude-standard', '-z'], options);
    return [...parseGitPaths(tracked.stdout), ...parseGitPaths(untracked.stdout)];
}

export function selectChanged(files) {
    const changed = [...new Set(files.map(relativeFile))].sort();
    const owners = new Set(), selected = new Set();
    const decisions = [], excluded = [];
    let unknown = false, crosscut = false;
    for (const file of changed) {
        if (generated.some(root => file.startsWith(root))) {
            excluded.push({
                file, reason: 'Generated/owned runtime or build output; source/dependency owners are selected independently.',
            });
            continue;
        }
        if (isSharedInput(file)) {
            crosscut = true;
            decisions.push({
                file, owner: 'shared-profile', reason: 'Declared shared contract/build/dependency surface', groups: allGroups,
            });
            continue;
        }
        const owner = feedbackOwner(file);
        if (!owner) {
            unknown = true;
            decisions.push({
                file, owner: 'UNKNOWN',
                reason: 'No declared owner: conservative complete declared boundary roster plus installed integration',
                groups: allGroups,
            });
            continue;
        }
        owners.add(owner.id);
        decisions.push({ file, owner: owner.id, groups: owner.groups });
        for (const group of owner.groups)
            selected.add(group);
    }

    const mixed = crosscut || owners.size > 1;
    if (mixed || owners.has('pi') || owners.has('native-owner'))
        selected.add('integrated');
    return {
        scope: 'Declared source-owner feedback only; no complete transitive-impact, release or P7 claim',
        changed, decisions, excluded, unknown, crosscut: mixed,
        groups: allGroups.filter(group => crosscut || unknown || selected.has(group)),
    };
}

export function aliasPlan(name) {
    if (!Object.hasOwn(ALIASES, name))
        throw Error('Unknown fixed feedback alias');
    return {
        scope: 'Explicit finite alias; no release/P7 claim',
        changed: [], decisions: [], excluded: [], unknown: false, crosscut: false, groups: ALIASES[name],
    };
}

const dedicatedFeedback = [
    { kind: 'planning-prefix', file: 'tests/controller/planning-prefix.test.mjs', timeoutMs: 600_000 },
    { kind: 'historical-baseline', file: 'tests/controller/historical-baseline-refresh.test.mjs', timeoutMs: 600_000 },
    { kind: 'native-format', file: 'tests/workflow/adapter-native-format.test.mjs', timeoutMs: 600_000 },
];

function installedCommand(kind) {
    const args = ['--test', '--test-concurrency=1', `tests/installation/${kind}.test.mjs`];
    return { kind, args, timeoutMs: installedCaseMs[kind] + bundleTimeoutMs.action };
}

export function feedbackCommands(plan) {
    const { groups } = plan;
    if (!groups.length)
        return [];
    const commands = [{ kind: 'build', args: ['tools/build.mjs'], timeoutMs: 60_000 }];
    const roster = new Set(groups.flatMap(group => GROUPS[group].tests));
    const dedicated = dedicatedFeedback.filter(({ file }) => roster.delete(file));
    const localTest = ['--import', './tests/normal-hosted/no-external.mjs', '--test'];
    const concurrency = groups.length === 1 && ['ui', 'usabilityJourneys'].includes(groups[0]) ? 2 : 1;
    if (roster.size) {
        commands.push({
            kind: 'focused', args: [...localTest, '--test-reporter=tap', `--test-concurrency=${concurrency}`, ...[...roster].sort()],
            timeoutMs: focusedBudgetMs(plan),
        });
    }
    for (const { kind, file, timeoutMs } of dedicated)
        commands.push({ kind, args: [...localTest, '--test-concurrency=1', file], timeoutMs });
    if (groups.includes('install') || groups.includes('integrated'))
        commands.push(installedCommand('activation'));
    if (groups.includes('integrated')) {
        for (const name of ['claude-foundation', 'workflow', 'integration', 'terminal'])
            commands.push(installedCommand(name));
    }
    return commands;
}

function testCommandBudgetMs(commands) {
    return commands.reduce((total, command) => total + (command.kind === 'build' ? 0 : command.timeoutMs), 0);
}

export function feedbackBudgetMs(plan) {
    return testCommandBudgetMs(feedbackCommands(plan));
}

export function requirements(plan) {
    return [...new Set(plan.groups.flatMap(group => GROUPS[group].requires))];
}

function canonical(file, directory) {
    if (!file || fs.realpathSync(file) !== file)
        return false;
    const stat = fs.statSync(file);
    return directory ? stat.isDirectory() : stat.isFile();
}

function available(file, directory) {
    try {
        return file && path.isAbsolute(file) && canonical(file, directory);
    } catch {
        return false;
    }
}

export function missingPrerequisites(plan, env) {
    const missing = [];
    if (plan.groups.includes('continuationRuntime') && env.GITJIG_SOURCE_CONTINUATION_CASES)
        missing.push('GITJIG_SOURCE_CONTINUATION_CASES selects a subset. Run the source continuation test directly or clear it for group verification.');
    for (const need of requirements(plan)) {
        if (need === 'npmCache' && !available(env.npm_config_cache, true))
            missing.push('npm_config_cache: explicit canonical prepared offline npm cache directory required; no personal-cache fallback');
        if (need === 'bundle') {
            if (!env.GITJIG_BUNDLE_RECEIPT || !path.isAbsolute(env.GITJIG_BUNDLE_RECEIPT))
                missing.push('GITJIG_BUNDLE_RECEIPT: explicit built bundle receipt, never a live installation');
            if (!env.GITJIG_BUNDLE_SOURCE_ROOT || !path.isAbsolute(env.GITJIG_BUNDLE_SOURCE_ROOT))
                missing.push('GITJIG_BUNDLE_SOURCE_ROOT: exact frozen shipping-input root used for this bundle');
        }
        if (need === 'managedBundle' && !available(env.GITJIG_CLI_FINAL_BUILD_RECEIPT, false))
            missing.push('GITJIG_CLI_FINAL_BUILD_RECEIPT: explicit canonical frozen current-source build receipt required');
        if (need === 'mixedRuntimeStorage'
            && (!env.GITJIG_MIXED_RUNTIME_ROOT || !path.isAbsolute(env.GITJIG_MIXED_RUNTIME_ROOT)))
            missing.push('GITJIG_MIXED_RUNTIME_ROOT: explicit private canonical owned shared fixture root required');
        if (need === 'runtimeStorage') {
            for (const name of ['GITJIG_DOCKER_CONFIG_DIRECTORY', 'GITJIG_RUNTIME_FIXTURE_ROOT']) {
                if (!env[name] || !path.isAbsolute(env[name]))
                    missing.push(name + ': explicit absolute private canonical directory required');
            }
        }
        if (need === 'engine') {
            if (env.GITJIG_DOCKER_BINARY !== '/opt/homebrew/bin/docker')
                missing.push('GITJIG_DOCKER_BINARY=/opt/homebrew/bin/docker: current declared fixture profile');
            if (env.GITJIG_DOCKER_CONTEXT !== 'colima-gitjig-dev')
                missing.push('GITJIG_DOCKER_CONTEXT=colima-gitjig-dev: current declared owned fixture profile');
            if (!/^sha256:[a-f0-9]{64}$/.test(env.GITJIG_RUNTIME_IMAGE ?? ''))
                missing.push('GITJIG_RUNTIME_IMAGE: immutable sha256 image');
        }
    }
    return missing;
}

export function executable(file) {
    try {
        fs.accessSync(file, fs.constants.X_OK);
        return fs.statSync(file).isFile();
    } catch {
        return false;
    }
}

function pythonOnPath(env) {
    return (env.PATH ?? '').split(path.delimiter).some(dir => dir && executable(path.join(dir, 'python3')));
}

// Only the integration checks mount input snapshots from the installed home in the engine.
export async function sharedInstallationParent(plan, env) {
    if (!plan.groups.includes('integrated')) return;
    const { runtimeFixtureRoot } = await import('../tests/runtime/profile.mjs');
    return runtimeFixtureRoot(env);
}

async function preflight(root, plan, commands, env) {
    const missing = missingPrerequisites(plan, env);
    const fixtureIssues = [];
    if (plan.groups.includes('fixtureRelocation')) {
        for (const file of Object.keys(installedSourceDigests)) {
            try {
                await readReviewedFixture(root, file);
            } catch (error) {
                const reason = error.code === 'ERR_ASSERTION' ? 'changed' : error.code ?? 'unreadable';
                fixtureIssues.push(`Reviewed fixture ${file} (${reason}). Check its installed consumers before updating the pin.`);
            }
        }
    }
    for (const need of requirements(plan)) {
        if (need === 'bundle') {
            for (const [name, directory] of [['GITJIG_BUNDLE_RECEIPT', false], ['GITJIG_BUNDLE_SOURCE_ROOT', true]]) {
                try {
                    if (!canonical(env[name], directory))
                        missing.push(name + ': canonical prerequisite unavailable');
                } catch {
                    missing.push(name + ': prerequisite unavailable');
                }
            }
        }
        if (need === 'engine' && !executable('/opt/homebrew/bin/docker'))
            missing.push('Declared /opt/homebrew/bin/docker executable unavailable before build');
        if (need === 'git' && !executable('/opt/homebrew/bin/git'))
            missing.push('Declared /opt/homebrew/bin/git fixture prerequisite unavailable');
        if (need === 'openssl' && !executable('/usr/bin/openssl'))
            missing.push('OpenSSL required for the private HTTPS fixture');
        if (need === 'python' && !pythonOnPath(env))
            missing.push('python3 PTY prerequisite unavailable on PATH');
        if (need === 'systemPython' && !executable('/usr/bin/python3'))
            missing.push('/usr/bin/python3 PTY prerequisite unavailable');
        if (need === 'sandbox' && !executable('/usr/bin/sandbox-exec'))
            missing.push('Darwin /usr/bin/sandbox-exec installed terminal fixture unavailable');
    }
    let sharedParent;
    // The engine profile and its directory helper are themselves reviewed fixtures.
    if (!fixtureIssues.length && path.isAbsolute(env.GITJIG_RUNTIME_FIXTURE_ROOT ?? '')) {
        try {
            sharedParent = await sharedInstallationParent(plan, env);
        } catch {
            missing.push('GITJIG_RUNTIME_FIXTURE_ROOT: expected a canonical owner-private directory (0700) outside the checkout');
        }
    }
    if (commands.length && !isCompatibleNode())
        missing.push(`Node ${requiredNodeRange} required; observed ${process.version}`);
    return { missing: [...missing, ...fixtureIssues], sharedParent };
}

function createEvidence(root) {
    const temporary = fs.realpathSync(tmpdir());
    if (temporary === root || temporary.startsWith(root + path.sep))
        throw Error('Developer feedback evidence requires TMPDIR outside the checkout; no build started');
    const evidence = fs.realpathSync(fs.mkdtempSync(path.join(temporary, 'gitjig-verify-changed-')));
    fs.chmodSync(evidence, 0o700);
    return evidence;
}

function observeCheckout(root, evidence) {
    const observations = [];
    function record(observation) {
        observations.push(observation);
        fs.writeFileSync(path.join(evidence, 'checkout-fixtures.json'), JSON.stringify({
            scope: 'Retained direct checkout fixture additions/replacements only; nested mutations and native cleanup are not established',
            observations,
        }, null, 2), { mode: 0o600 });
        return observation;
    }

    let baseline;
    try {
        baseline = snapshotCheckoutFixtures(root);
    } catch (error) {
        record({ kind: 'before-build', outcome: 'UNAVAILABLE', message: error.message });
        throw Error(`Checkout fixture observation unavailable; retained ${evidence}; no build started`, { cause: error });
    }

    return kind => {
        let observation;
        try {
            observation = { kind, ...compareCheckoutFixtures(baseline, snapshotCheckoutFixtures(root)) };
        } catch (error) {
            observation = { kind, outcome: 'UNAVAILABLE', message: error.message };
        }
        return record(observation);
    };
}

function isDedicated(command) {
    return dedicatedFeedback.some(({ kind }) => kind === command.kind);
}

const exclusive = { flag: 'wx', mode: 0o600 };

async function runWithLiveLog(args, options, stage, live) {
    const fd = fs.openSync(live, exclusive.flag, exclusive.mode);
    try {
        console.error(stage + ' · live log ' + JSON.stringify(live));
        return await runFeedbackCommand(args, { ...options, onOutput: chunk => fs.writeFileSync(fd, chunk) });
    } finally {
        fs.closeSync(fd);
    }
}

async function runCommands(root, commands, sharedParent) {
    const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', PI_PACKAGE_DIR: '' };
    delete env.NODE_TEST_CONTEXT;
    const evidence = createEvidence(root);
    const activation = commands.some(command => command.kind === 'activation');
    if (activation) {
        // Installed checks always get a fresh target and their own receipt.
        env.GITJIG_INSTALL_PARENT = sharedParent ?? evidence;
        env.GITJIG_INSTALL_RECEIPT = path.join(evidence, 'installation.json');
    }

    const observe = observeCheckout(root, evidence);
    const results = [];
    const saveResults = (options = exclusive) =>
        fs.writeFileSync(path.join(evidence, 'results.json'), JSON.stringify(results, null, 2), options);

    // Dedicated checks pause the shared deadline. The total reported budget includes them once.
    const testBudgetMs = testCommandBudgetMs(commands.filter(command => !isDedicated(command)));
    let testDeadline;
    for (const [index, command] of commands.entries()) {
        const { kind, args, timeoutMs } = command;
        const started = Date.now(), isBuild = kind === 'build', dedicated = isDedicated(command);
        const log = path.join(evidence, kind + '.log');
        let executed = false;
        try {
            const remaining = testDeadline === undefined ? 0 : testDeadline - started;
            if (!isBuild && !dedicated && remaining <= 0)
                throw Error('Declared feedback budget exhausted; no retry');
            const timeout = isBuild || dedicated ? timeoutMs : Math.min(timeoutMs, remaining);
            const stage = `[${index + 1}/${commands.length}] ${kind}`;
            const { stdout, stderr } = await runWithLiveLog(args, { cwd: root, env, timeoutMs: timeout },
                stage, path.join(evidence, kind + '.live.log'));
            executed = true;
            fs.writeFileSync(log, stdout + stderr, exclusive);
            const ended = Date.now();
            results.push({ kind, exitCode: 0, elapsedMs: ended - started });
            if (isBuild) {
                testDeadline = ended + testBudgetMs;
                if (activation) {
                    const binding = assertCurrentBundle(root, env.GITJIG_BUNDLE_SOURCE_ROOT, env.GITJIG_BUNDLE_RECEIPT);
                    fs.writeFileSync(path.join(evidence, 'current-bundle-binding.json'), JSON.stringify(binding, null, 2), exclusive);
                }
            } else if (dedicated) {
                testDeadline += ended - started;
            }
            if (stdout)
                process.stdout.write(stdout);
            if (stderr)
                process.stderr.write(stderr);
        } catch (error) {
            if (!executed)
                fs.writeFileSync(log, String(error.stdout ?? '') + String(error.stderr ?? ''), exclusive);
            results.push({
                kind: executed ? 'postcondition:' + kind : kind,
                exitCode: error.code ?? null, signal: error.signal ?? null, killed: Boolean(error.killed),
                elapsedMs: Date.now() - started, reason: error.reason,
                cleanup: 'UNKNOWN on failure; inspect exact retained test scopes before further execution',
            });
            saveResults();
            const observation = observe(kind);
            throw Error(`Feedback stopped at ${kind}; retained ${evidence}; no automatic retry; `
                + `child/native cleanup UNKNOWN on failure; checkout hygiene ${observation.outcome}`, { cause: error });
        }
        const observation = observe(kind);
        if (observation.outcome !== 'CLEAN') {
            saveResults({ mode: 0o600 });
            throw Error(`Feedback checkout hygiene ${observation.outcome} after ${kind}; retained ${evidence}; `
                + 'inspect checkout-fixtures.json; no fixture was removed');
        }
    }
    saveResults();
    console.log(JSON.stringify({
        feedback: 'SELECTED_COMMANDS_COMPLETED', results, retained: evidence, releaseOrProductMaturity: false,
    }));
}

function parseOptions(args) {
    let group = null, planOnly = false;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--plan')
            planOnly = true;
        else if (args[i] === '--group' && args[i + 1] && !group)
            group = args[++i];
        else
            throw Error('Usage: verify-changed [--plan] [--group NAME] (see development/verification.md)');
    }
    return { group, planOnly };
}

async function main() {
    const { group, planOnly } = parseOptions(process.argv.slice(2));
    const root = fs.realpathSync(process.cwd());
    const plan = group ? aliasPlan(group) : selectChanged(await actualChanges(root));
    const commands = feedbackCommands(plan);
    const { missing, sharedParent } = await preflight(root, plan, commands, process.env);
    console.log(JSON.stringify({
        ...plan, commands, missingPrerequisites: missing, execution: planOnly ? 'PLAN_ONLY' : 'REQUESTED',
        noPaidOrActualProviderTests: true,
    }, null, 2));
    if (missing.length) {
        process.exitCode = 2;
        return;
    }
    if (!planOnly && commands.length)
        await runCommands(root, commands, sharedParent);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await main().catch(error => {
        console.error(error.message);
        process.exitCode = 2;
    });
}
