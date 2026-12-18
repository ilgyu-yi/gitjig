#!/usr/bin/env node
// Build a source checkout and install its packaged snapshot through npm's normal global prefix.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { assertCompatibleNode, requiredNodeRange } from './src/app/runtime-requirements.js';

// Source installation must work before any compiled application is available.
const language = (process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale)
    .split(/[_.@-]/u)[0].toLowerCase();
const copy = (english, korean) => language === 'ko' ? korean : english;

/** Keep prompt resource ownership local; each caller retains its own closed result. */
async function withTerminal(task, closedValue) {
    const terminal = createInterface({input: process.stdin, output: process.stdout});
    const abort = new AbortController(), cancel = () => abort.abort();
    terminal.on('SIGINT', cancel); terminal.on('close', cancel);
    try { return await task(terminal, abort.signal); }
    catch (error) { if (!abort.signal.aborted) throw error; return closedValue; }
    finally { terminal.close(); }
}

async function confirm(question, defaultYes = true) {
    return withTerminal(async (terminal, signal) => {
        while (true) {
            const prompt = copy(defaultYes ? ' [Y/n]: ' : ' [y/N]: ', defaultYes ? ' [예/아니요, 기본: 예]: ' : ' [예/아니요, 기본: 아니요]: ');
            const answer = (await terminal.question(question + prompt, {signal})).trim();
            if (!answer) return defaultYes;
            if (/^y(?:es)?$/iu.test(answer) || language === 'ko' && ['예', '네'].includes(answer)) return true;
            if (/^n(?:o)?$/iu.test(answer) || language === 'ko' && ['아니오', '아니요'].includes(answer)) return false;
            console.log(copy('Please answer yes or no.', '예 또는 아니요로 답하세요.'));
        }
    }, false);
}

async function choose(question, actions) {
    return withTerminal(async (terminal, signal) => {
        while (true) {
            console.log(question + '\n' + actions.map((action, index) => `${index + 1}. ${action.label}`).join('\n'));
            const answer = (await terminal.question(copy('Choose [1]: ', '선택 [1]: '), {signal})).trim() || '1';
            const index = Number(answer) - 1;
            if (Number.isInteger(index) && index >= 0 && index < actions.length) return actions[index].id;
            console.log(copy('Choose one of the numbered actions.', '번호로 동작을 선택하세요.'));
        }
    }, actions[0].id);
}

async function writablePrefix(prefix) {
    for (const target of [prefix, path.join(prefix, 'bin'), path.join(prefix, 'lib/node_modules'), path.join(prefix, 'lib/gitjig-versions'), path.join(prefix, 'lib/gitjig-versions/state')]) {
        let current = target;
        while (true) {
            try {
                if (!(await fs.stat(current)).isDirectory()) throw Error('Not a directory: ' + current);
                await fs.access(current, fs.constants.W_OK | fs.constants.X_OK); break;
            } catch (error) {
                if (error.code !== 'ENOENT') throw Error(`Installation path is not writable: ${target} (${error.message})`);
                const parent = path.dirname(current);
                if (parent === current) throw error;
                current = parent;
            }
        }
    }
}

async function runTerminalChild(file, args, childEnv, label) {
    const rawBefore = !!process.stdin.isRaw;
    return await new Promise(resolve => {
        let child, timer, requested, failure, finished = false, cleanupUnknown = false;
        const armCleanup = () => { timer ??= setTimeout(() => {
            cleanupUnknown = true;
            try { child?.kill('SIGKILL'); } catch (error) { failure ??= error; }
            console.error(`${label} cleanup unconfirmed; inspect original ${label === 'Runtime helper' ? 'helper' : 'application'} PID ${child?.pid ?? 'not-started'} and its subprocesses. Package/VM/engine effects may remain.`);
            child?.unref(); finish({error: failure, status: null});
        }, 10000); };
        const cancel = signal => { requested = signal; armCleanup(); try { child?.kill(signal); } catch (error) { failure ??= error; } };
        const interrupt = () => cancel('SIGINT'), terminate = () => cancel('SIGTERM');
        process.on('SIGINT', interrupt); process.on('SIGTERM', terminate);
        const finish = result => {
            if (finished) return;
            finished = true; clearTimeout(timer); process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', terminate);
            try { process.stdin.setRawMode(rawBefore); } catch (error) { cleanupUnknown = true; result.error ??= error; }
            resolve({...result, cleanupUnknown, interrupted: !!requested});
        };
        child = spawn(file, args, {env: childEnv, stdio: 'inherit'});
        child.on('error', error => {
            failure ??= error;
            if (!child.pid) finish({error, status: null});
            else { cleanupUnknown = true; armCleanup(); }
        });
        child.on('close', status => { if (status === 2 && label === 'Runtime helper') cleanupUnknown = true; finish({status, error: failure}); });
        if (requested) child.kill(requested);
    });
}

const shellQuote = value => "'" + value.replace(/'/g, "'\\''") + "'";
async function pathCommand(name, search = process.env.PATH ?? '') {
    for (const directory of search.split(path.delimiter)) {
        const candidate = path.resolve(directory || '.', name);
        try {
            if (!(await fs.stat(candidate)).isFile()) continue;
            await fs.access(candidate, fs.constants.X_OK);
            return await fs.realpath(candidate);
        } catch { /* The shell skips unavailable or nonexecutable candidates. */ }
    }
}
const source = path.dirname(fileURLToPath(import.meta.url));
let scratch;
try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') {
        console.log('Usage: node install.mjs [--prefix ABSOLUTE_PATH] [--setup-runtime] [--migrate-legacy]\nBuild and install gitjig. Use --setup-runtime in a terminal to add Docker/Colima and execution-image preparation. --migrate-legacy confirms all sessions using an older npm installation are stopped until migration finishes. No automatic sudo, shell profile edits or account import.');
    } else {
        let selectedPrefix, setupRuntime = false, migrateLegacy = false;
        for (let i = 0; i < args.length; i++) {
            if (args[i] === '--prefix' && !selectedPrefix && path.isAbsolute(args[i + 1] ?? '')) selectedPrefix = args[++i];
            else if (args[i] === '--migrate-legacy' && !migrateLegacy) migrateLegacy = true;
            else if (args[i] === '--setup-runtime' && !setupRuntime) setupRuntime = true;
            else throw Error('Use --help, --prefix ABSOLUTE_PATH, --setup-runtime, or --migrate-legacy');
        }
        if (setupRuntime && (!process.stdin.isTTY || !process.stdout.isTTY)) throw Error('--setup-runtime requires an interactive terminal; no installation started');
        if (process.platform === 'win32') throw Error('Native Windows is not yet supported; run installation inside WSL with a Linux Node installation.');
        const pkg = JSON.parse(await fs.readFile(path.join(source, 'package.json'), 'utf8'));
        if (pkg.engines?.node !== requiredNodeRange) throw Error('Node requirement differs between package.json and the application runtime policy');
        assertCompatibleNode();
        // Run npm's JavaScript CLI with the same Node that passed admission.
        const npmCandidates = [path.join(path.dirname(process.execPath), 'npm'),
            ...(process.env.npm_execpath ? [process.env.npm_execpath] : []),
            ...(process.env.PATH ?? '').split(path.delimiter).map(p => path.join(p, 'npm'))];
        let npm;
        for (const candidate of npmCandidates) {
            try { const resolved = await fs.realpath(candidate); if (resolved.endsWith('.js')) { npm = resolved; break; } } catch { /* Try the next installed CLI. */ }
        }
        if (!npm) throw Error('Cannot find the npm JavaScript CLI. Install npm alongside Node or put its npm launcher on PATH.');
        const launchPath = process.env.GITJIG_INSTALL_INVOKING_PATH ?? process.env.PATH ?? '';
        const childEnv = { ...process.env, PATH: path.dirname(process.execPath) + path.delimiter + (process.env.PATH ?? '') };
        delete childEnv.GITJIG_INSTALL_INVOKING_PATH;
        let validateRetry = async () => {};
        let emitted, artifact, artifactHash;
        const run = async (argv, capture = false) => {
            const command = [...argv];
            const step = command[0] === 'run' ? `${command[0]} ${command[1]}` : command[0];
            while (true) {
                const began = performance.now();
                console.log(copy(`Starting npm ${step}…`, `npm ${step} 시작…`));
                const result = spawnSync(process.execPath, [npm, ...command], { cwd: source, env: childEnv, shell: false, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
                if (!result.error && result.status === 0) {
                    const seconds = ((performance.now() - began) / 1000).toFixed(1);
                    console.log(copy(`Finished npm ${step} · ${seconds}s`, `npm ${step} 완료 · ${seconds}초`));
                    return result.stdout?.trim();
                }
                const failure = Error(`npm ${step} failed; ${result.error?.message ?? result.signal ?? 'see output above'}. Package/build files may have changed; no rollback is claimed.`);
                if (!result.error && !result.signal && result.status > 0 && (command[0] === 'ci' || command[0] === 'install')) {
                    console.error(copy('If npm reported ENOTCACHED, the selected cache is missing data required by this installation. Retry after preparing the cache for this version of gitjig. To select a different cache, restart the installer with npm_config_cache set to its path.', 'npm이 ENOTCACHED를 보고했다면 선택한 캐시에 이번 설치에 필요한 자료가 없습니다. 이 gitjig 버전에 맞는 캐시를 준비한 뒤 재시도하세요. 다른 캐시를 사용하려면 npm_config_cache에 해당 경로를 지정하고 설치기를 다시 시작하세요.'));
                }
                if (result.error || result.signal || !process.stdin.isTTY || !process.stdout.isTTY) throw failure;
                console.error(failure.message);
                if (!await confirm(copy(`Retry only npm ${step} after rechecking source and installation paths?`, `소스와 설치 경로를 다시 확인한 뒤 npm ${step} 단계만 재시도할까요?`), false)) throw failure;
                await validateRetry();
                if (command[0] === 'pack') {
                    await fs.rm(scratch, {recursive: true, force: true});
                    scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-install-'));
                    command[command.indexOf('--pack-destination') + 1] = scratch;
                }
            }
        };
        let prefix = selectedPrefix ?? await run(['prefix', '--global'], true);
        if (!path.isAbsolute(prefix)) throw Error('npm global prefix must be absolute');
        try { await writablePrefix(prefix); }
        catch (error) {
            if (selectedPrefix || !process.stdin.isTTY || !process.stdout.isTTY)
                throw Error(`${error.message}. Select a writable --prefix ABSOLUTE_PATH; no build or installation started.`);
            const fallback = path.join(os.homedir(), '.local');
            await writablePrefix(fallback);
            console.log(copy(`Using ${fallback} because the npm global prefix is not writable.`, `npm 전역 경로에 쓸 수 없어 ${fallback}에 설치합니다.`));
            prefix = fallback;
        }
        await fs.mkdir(prefix, {recursive: true});
        prefix = await fs.realpath(prefix);
        // Never run as root automatically or change npm's persistent configuration.
        const inputNames = [...new Set(['src', 'runtime', 'qualification', 'tools/build.mjs', 'tsconfig.qualification.json', 'tsconfig.json', 'package.json', 'package-lock.json', 'install.mjs', 'install.sh', ...pkg.files.filter(p => p !== 'dist/').map(p => p.replace(/\/$/, ''))])];
        const census = async names => {
            const result = [];
            const visit = async relative => {
                const file = path.join(source, relative), info = await fs.lstat(file);
                if (info.isSymbolicLink()) throw Error('Source snapshot cannot contain symlinks: ' + relative);
                if (info.isDirectory()) { for (const name of (await fs.readdir(file)).sort()) await visit(path.join(relative, name)); }
                else if (info.isFile()) result.push([relative, createHash('sha256').update(await fs.readFile(file)).digest('hex')]);
                else throw Error('Source snapshot requires regular files: ' + relative);
            };
            for (const name of names) await visit(name);
            return JSON.stringify(result);
        };
        const inputs = await census(inputNames);
        validateRetry = async () => {
            if (inputs !== await census(inputNames) || emitted !== undefined && emitted !== await census(['dist'])) throw Error('Source/build inputs changed; retry refused. Reopen installation from a stable checkout.');
            await writablePrefix(prefix);
            if (artifact) {
                const info = await fs.lstat(artifact);
                if (!info.isFile() || createHash('sha256').update(await fs.readFile(artifact)).digest('hex') !== artifactHash) throw Error('Packaged archive changed; retry refused.');
            }
        };
        console.log(copy(`Installing gitjig into ${prefix}`, `${prefix}에 gitjig 설치 중`));
        await run(['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund']);
        await fs.rm(path.join(source, 'dist'), { recursive: true, force: true });
        await run(['run', 'build']);
        emitted = await census(['dist']);
        scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'gitjig-install-'));
        const filename = await run(['pack', '--ignore-scripts', '--quiet', '--pack-destination', scratch], true);
        if (filename !== `${pkg.name}-${pkg.version}.tgz` || path.basename(filename) !== filename) throw Error('Unexpected npm pack result');
        if (inputs !== await census(inputNames) || emitted !== await census(['dist'])) throw Error('Source/build inputs changed during packaging. Rerun from a stable checkout; global installation was not changed.');
        artifact = path.join(scratch, filename);
        artifactHash = createHash('sha256').update(await fs.readFile(artifact)).digest('hex');
        prefix = await fs.realpath(prefix);
        const { activateNpmPayload } = await import(new URL('./dist/installation/npm-activation.js', import.meta.url).href);
        const activePackage = path.join(prefix, 'lib/node_modules/gitjig');
        const existing = await fs.lstat(activePackage).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
        if (existing?.isDirectory() && !migrateLegacy && process.stdin.isTTY && process.stdout.isTTY)
            migrateLegacy = await confirm(copy('One-time migration: close all gitjig sessions using this prefix and keep them closed until installation finishes. Are they stopped?', '최초 이전: 이 설치 경로의 gitjig 세션을 모두 닫고 설치가 끝날 때까지 닫아 두세요. 모두 종료했나요?'), false);
        const activated = await activateNpmPayload({prefix, artifactHash, migrateLegacy,
            install: async stage => { await run(['install', '--global', '--prefix', stage, '--umask=022', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', artifact]); console.log(copy('Verifying staged files and preparing the version switch…', '설치 파일을 검증하고 버전 전환을 준비하는 중…')); },
            verify: async entry => {
                const result = spawnSync(process.execPath, [entry, '--version'], {env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
                if (result.error || result.status !== 0) throw Error(`Staged command check failed: ${result.error?.message ?? result.stderr}`);
                const actual = JSON.parse(result.stdout);
                if (actual.application !== pkg.name || actual.version !== pkg.version || actual.piSdkVersion !== pkg.dependencies['@earendil-works/pi-coding-agent']) throw Error('Staged application/SDK identity differs');
            },
        });
        if (activated.recovered) console.log(copy('Finished interrupted activation: ', '중단된 활성화 완료: ') + activated.recovered);
        const command = path.join(prefix, 'bin', 'gitjig');
        const installedEntry = activated.entry;
        const check = spawnSync(process.execPath, [installedEntry, '--version'], { env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        if (check.error || check.status !== 0) throw Error(`Installed command check failed: ${check.error?.message ?? check.stderr}`);
        const identity = JSON.parse(check.stdout);
        if (identity.application !== pkg.name || identity.version !== pkg.version || identity.piSdkVersion !== pkg.dependencies['@earendil-works/pi-coding-agent']) throw Error('Installed command identity differs from the packaged application/SDK');
        const activeEntry = await fs.realpath(command).catch(() => undefined), resolvedCommand = await pathCommand('gitjig', launchPath);
        const resolvedNode = await pathCommand('node', launchPath), installedNode = await fs.realpath(process.execPath);
        const ownVersionActive = activeEntry === installedEntry;
        if (!ownVersionActive) console.log(copy(`Active command changed after activation: ${activeEntry ?? 'unavailable'}. This operation verified and will use ${installedEntry}.`, `활성화 후 실행 명령이 바뀌었습니다: ${activeEntry ?? '사용 불가'}. 이번에 검증한 ${installedEntry}을 사용합니다.`));
        // The npm command's env shebang selects Node independently of gitjig.
        const launchSetupNeeded = resolvedCommand !== installedEntry || resolvedNode !== installedNode;
        const exactLaunch = shellQuote(process.execPath) + ' ' + shellQuote(installedEntry);
        console.log(copy(`Installed: ${command}`, `설치됨: ${command}`));
        console.log(copy(`Run: ${launchSetupNeeded ? exactLaunch : 'gitjig'}`, `실행: ${launchSetupNeeded ? exactLaunch : 'gitjig'}`));
        if (!launchSetupNeeded) console.log(copy(`Exact Node launch: ${exactLaunch}`, `검증된 버전 직접 실행: ${exactLaunch}`));
        if (launchSetupNeeded && ownVersionActive) {
            const corrections = [];
            if (resolvedCommand !== installedEntry) corrections.push(resolvedCommand
                ? copy(`gitjig currently resolves to ${resolvedCommand}. Put ${path.join(prefix, 'bin')} before that entry`, `gitjig는 현재 ${resolvedCommand}을 가리킵니다. PATH에서 ${path.join(prefix, 'bin')}을 그 앞에 두세요`)
                : copy(`add ${path.join(prefix, 'bin')} to PATH`, `PATH에 ${path.join(prefix, 'bin')}을 추가하세요`));
            if (resolvedNode !== installedNode) corrections.push(resolvedNode
                ? copy(`node currently resolves to ${resolvedNode}. Put ${path.dirname(installedNode)} before that entry`, `node는 현재 ${resolvedNode}을 가리킵니다. PATH에서 ${path.dirname(installedNode)}을 그 앞에 두세요`)
                : copy(`add ${path.dirname(installedNode)} to PATH for the verified Node`, `검증된 Node를 사용하려면 PATH에 ${path.dirname(installedNode)}을 추가하세요`));
            console.log(copy(`PATH setup remains: ${corrections.join('; ')}, or use the Run command above. Your shell profile was not edited.`, `PATH 설정이 필요합니다: ${corrections.join('; ')}. 또는 위 실행 명령을 사용하세요. 셸 프로필은 수정하지 않았습니다.`));
            // One copyable line; adding it to a shell profile remains the user's choice.
            const pathDirectories = [...(resolvedCommand !== installedEntry ? [path.join(prefix, 'bin')] : []), ...(resolvedNode !== installedNode ? [path.dirname(installedNode)] : [])];
            const exportLine = `export PATH=${pathDirectories.map(shellQuote).join(':')}:"$PATH"`;
            console.log(copy(`For this terminal: ${exportLine}  (then run gitjig; add it to your shell profile to keep it)`, `현재 터미널에 적용: ${exportLine}  (그다음 gitjig 실행, 계속 쓰려면 셸 프로필에 추가)`));
        }
        console.log(copy('First conversation: describe what you want to do. If setup is needed, your request stays in place; /ready opens account/model setup directly. Ordinary questions need no project runtime; prepare it when project work needs it.', '첫 대화: 하고 싶은 일을 입력하세요. 계정·모델 설정이 필요하면 요청을 보존한 채 안내합니다. /ready로 설정을 바로 열 수도 있습니다. 실행 환경은 프로젝트 작업에 필요할 때 준비하면 됩니다. 일반 질문에는 필요하지 않습니다.'));
        if (process.stdin.isTTY && process.stdout.isTTY) {
            let launchForRepair = false;
            if (setupRuntime) {
                const helper = path.resolve(path.dirname(installedEntry), '../../runtime/setup.mjs');
                while (true) {
                    const prepared = await runTerminalChild(process.execPath, [helper], childEnv, 'Runtime helper');
                    if (!prepared.error && prepared.status === 0 && !prepared.cleanupUnknown) break;
                    console.error(prepared.cleanupUnknown
                        ? copy('Gitjig remains installed. Runtime preparation is unconfirmed. Inspect the original helper/subprocesses and saved runtime before retrying.', 'gitjig 설치는 유지됩니다. 실행 환경 준비의 정리를 확인하지 못했습니다. 재시도 전에 원래 도우미·하위 프로세스와 저장된 실행 환경을 확인하세요.')
                        : copy('Gitjig remains installed. Runtime preparation did not complete. You can reopen setup without reinstalling the application.', 'gitjig 설치는 유지됩니다. 실행 환경 준비가 완료되지 않았습니다. 재설치 없이 설정을 다시 열 수 있습니다.'));
                    process.exitCode = prepared.cleanupUnknown ? 2 : 1;
                    if (prepared.cleanupUnknown || prepared.interrupted) break;
                    const action = await choose(copy('Choose how to continue after runtime preparation', '실행 환경 준비 후 계속할 방법을 선택하세요'), [
                        {id:'finish',label:copy('Finish installation', '설치 마치기')},
                        {id:'retry',label:copy('Retry runtime preparation', '실행 환경 준비 재시도')},
                        {id:'repair',label:copy('Open gitjig to repair setup', 'gitjig에서 설정 수정')},
                    ]);
                    if (action === 'retry') { process.exitCode = 0; continue; }
                    if (action === 'repair') { launchForRepair = true; process.exitCode = 0; }
                    break;
                }
            }
            if (launchForRepair || !process.exitCode && launchSetupNeeded && await confirm(copy('Launch gitjig now using the installed command?', '검증된 설치본으로 지금 gitjig를 실행할까요?'))) {
                const launched = await runTerminalChild(process.execPath, [installedEntry], childEnv, 'Application');
                if (launched.error || launched.status !== 0 || launched.cleanupUnknown) {
                    console.error(launched.cleanupUnknown
                        ? copy('Gitjig remains installed. Application cleanup is unconfirmed; inspect the reported process before retrying.', 'gitjig 설치는 유지됩니다. 애플리케이션 정리를 확인하지 못했습니다. 재시도 전에 보고된 프로세스를 확인하세요.')
                        : copy('Gitjig remains installed. Application launch failed; follow its startup diagnostic above and retry the Run command shown above.', 'gitjig 설치는 유지됩니다. 실행에 실패했습니다. 위 시작 진단을 확인한 뒤 표시된 실행 명령으로 다시 시도하세요.'));
                    process.exitCode = launched.cleanupUnknown ? 2 : launched.status || 1;
                }
            }
        }
        console.log(copy(`Uninstall: npm uninstall --global --prefix ${shellQuote(prefix)} gitjig`, `제거: npm uninstall --global --prefix ${shellQuote(prefix)} gitjig`));
        console.log(copy(`Retained program versions: ${activated.versions}\nUpdates preserve running versions. npm uninstall removes the command and active package link; retained versions require separate removal after all sessions using this prefix are stopped.`, `보관된 프로그램 버전: ${activated.versions}\n업데이트는 실행 중인 버전을 보존합니다. npm uninstall은 명령과 활성 패키지 링크를 제거합니다. 보관된 버전은 이 경로의 모든 세션이 종료된 뒤 별도로 제거하세요.`));
    }
} catch (error) {
    console.error(copy(`Installation failed: ${error.message}`, `설치 실패: ${error.message}`));
    process.exitCode = 1;
} finally {
    if (scratch) await fs.rm(scratch, { recursive: true, force: true });
}
