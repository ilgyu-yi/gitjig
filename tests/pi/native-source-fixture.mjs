import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

const source = fileURLToPath(new URL('../../', import.meta.url));
const nativePackage = '@anthropic-ai/claude-agent-sdk-darwin-arm64';
const copied = ['@anthropic-ai/claude-agent-sdk', '@gitjig/pi-claude-bridge-host'];
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const nativeSourceSkip = process.platform === 'darwin' && process.arch === 'arm64'
    ? false : 'Current source auxiliary fixture profile is Darwin arm64';

export function processAbsent(pid, group = false) {
    try {
        process.kill(group ? -pid : pid, 0);
        return false;
    } catch (error) {
        return error.code === 'ESRCH';
    }
}

export async function readJoinedOwner({ nonce, dir }, executableSha256) {
    const read = async name => JSON.parse(await fs.readFile(path.join(dir, name + '.json'), 'utf8'));
    const admission = await read('admission'), birth = await read('birth');
    const settlement = await read('settlement'), physical = await read('recovery');
    assert.equal(admission.nonce, nonce);
    assert.equal(admission.executableSha256, executableSha256);
    for (const row of [birth, settlement, physical]) {
        for (const key of ['nonce', 'sessionId', 'guardianPid', 'executableSha256']) assert.equal(row[key], admission[key], key);
    }
    assert.equal(settlement.nativePid, birth.nativePid);
    assert.equal(physical.nativePid, birth.nativePid);
    assert.equal(physical.outcome, 'active-owner-scope-joined');
    assert.equal(settlement.cleanup, 'confirmed');
    assert.equal(settlement.groupAbsent, true);
    assert.equal(settlement.stdioReleased, true);
    assert.equal(processAbsent(birth.nativePid, true), true);
    assert.equal(processAbsent(admission.guardianPid), true);
    return { nonce, admission, birth, settlement, physical };
}

async function fileDigest(file) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}

async function copyDependencies(candidate) {
    const from = path.join(source, 'node_modules');
    const to = path.join(candidate, 'node_modules');
    const links = [];
    async function link(name) {
        const target = path.join(from, name), file = path.join(to, name);
        await fs.symlink(target, file);
        links.push({ path: file, target });
    }
    await fs.mkdir(to, { mode: 0o700 });
    for (const scope of await fs.readdir(from)) {
        if (scope !== '@anthropic-ai' && scope !== '@gitjig') {
            await link(scope);
            continue;
        }
        await fs.mkdir(path.join(to, scope), { mode: 0o700 });
        for (const name of await fs.readdir(path.join(from, scope))) {
            const pkg = path.join(scope, name);
            if (copied.includes(pkg)) {
                await fs.cp(path.join(from, pkg), path.join(to, pkg), { recursive: true });
            } else if (pkg === nativePackage) {
                await fs.mkdir(path.join(to, pkg), { mode: 0o700 });
                for (const file of await fs.readdir(path.join(from, pkg))) {
                    if (file !== 'claude') await fs.cp(path.join(from, pkg, file), path.join(to, pkg, file), { recursive: true });
                }
            } else {
                await link(pkg);
            }
        }
    }
    return links;
}

async function verifyCopies(candidate) {
    const bindings = [];
    async function verifyTree(relative) {
        for (const entry of await fs.readdir(path.join(candidate, relative), { withFileTypes: true })) {
            const child = path.join(relative, entry.name);
            if (entry.isDirectory()) await verifyTree(child);
            else {
                assert.ok(entry.isFile(), 'Unexpected link in copied source package');
                const sha256 = sha(await fs.readFile(path.join(candidate, child)));
                assert.equal(sha256, sha(await fs.readFile(path.join(source, child))), child);
                bindings.push({ path: child, sha256 });
            }
        }
    }
    await verifyTree('dist');
    for (const pkg of copied) await verifyTree(path.join('node_modules', pkg));
    for (const file of ['package.json', 'package-lock.json']) {
        bindings.push({ path: file, sha256: sha(await fs.readFile(path.join(source, file))) });
    }
    return bindings;
}

async function verifyGuard(root, world) {
    const guard = path.join(root, 'guard.mjs'), trace = path.join(root, 'trace.json');
    await fs.writeFile(guard, await fs.readFile(new URL('./native-source-guard.mjs', import.meta.url)), { mode: 0o600 });
    const probe = spawnSync(process.execPath, ['--import', guard, '--input-type=module', '-e', `
        import net from 'node:net';
        import http from 'node:http';
        try { await fetch('http://127.0.0.1:1'); } catch {}
        try { new net.Socket().connect(1, '127.0.0.1'); } catch {}
        try { http.get('http://127.0.0.1:1'); } catch {}
    `], { env: { PATH: '/usr/bin:/bin', HOME: world }, timeout: 2000, maxBuffer: 4096 });
    assert.equal(probe.status, 1);
    assert.equal(probe.signal, null);
    assert.equal(probe.error, undefined);
    const guardControl = JSON.parse(await fs.readFile(trace, 'utf8'));
    assert.equal(guardControl.attempts, 3);
    await fs.rename(trace, path.join(root, 'tripwire-control.json'));
    return { guard, trace, guardControl };
}

/** Use the original SDK and bridge with a local protocol fixture in place of the native executable. */
export async function prepareNativeSource(t, { prefix, protocolFile, mode, explicitExecutable = false }) {
    const root = await temporaryDirectory(prefix);
    t.diagnostic('Retained source fixture at ' + root);
    const candidate = path.join(root, 'candidate'), world = path.join(root, 'world');
    await fs.mkdir(candidate, { mode: 0o700 });
    await fs.mkdir(world, { mode: 0o700 });
    await fs.cp(path.join(source, 'dist'), path.join(candidate, 'dist'), { recursive: true });
    await fs.copyFile(path.join(source, 'package.json'), path.join(candidate, 'package.json'));
    const links = await copyDependencies(candidate);
    const protocol = path.join(root, 'protocol.mjs'), protocolBytes = await fs.readFile(protocolFile);
    await fs.writeFile(protocol, protocolBytes, { mode: 0o600 });

    const binary = path.join('node_modules', nativePackage, 'claude');
    const original = path.join(source, binary), bundled = path.join(candidate, binary);
    const nativeOriginal = await fileDigest(original);
    const wrapper = '#!/bin/sh\nexec ' + quote(await fs.realpath(process.execPath)) + ' ' + quote(protocol) + ' ' + quote(mode) + ' "$@"\n';
    const executable = explicitExecutable ? path.join(root, 'selected Claude executable') : bundled;
    await fs.writeFile(executable, wrapper, { mode: 0o700, flag: 'wx' });
    if (explicitExecutable) {
        assert.notEqual(executable, bundled);
        await fs.writeFile(bundled, wrapper, { mode: 0o700, flag: 'wx' });
    }
    const bindings = await verifyCopies(candidate);
    const { guard, trace, guardControl } = await verifyGuard(root, world);
    const provenance = {
        source, candidate, bindings, links, nativeOriginal, substitute: sha(wrapper), protocolSha: sha(protocolBytes),
        fixtureSha: sha(await fs.readFile(new URL(import.meta.url))), guardSha: sha(await fs.readFile(guard)),
    };
    return {
        root, world, source, candidate, executable, guard, trace, guardControl, provenance,
        async checkOriginal() {
            assert.equal(await fileDigest(original), nativeOriginal, 'Working native binary unchanged');
            assert.equal(await fileDigest(guard), provenance.guardSha, 'The tested preload must stay unchanged');
        },
    };
}
