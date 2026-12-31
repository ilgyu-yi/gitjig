// Loaded by a disposable installed Node process before the provider fixtures.
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(import.meta.url);
const { payload, fixtures, trace } = JSON.parse(fs.readFileSync(guard + '.json'));
const allowed = new Set([...fixtures, guard]);
const manifest = path.join(path.dirname(payload), '..', 'manifests', path.basename(payload) + '.json');
const { assets } = JSON.parse(fs.readFileSync(manifest));
const hashes = new Map(assets.filter(asset => asset.kind === 'file').map(asset => [asset.path, asset.sha256]));
const urls = new Set();
const seen = new Set();
let attempts = 0;

function deny() {
    attempts++;
    throw Error('INSTALLED_TEST_NETWORK_REFUSED');
}

globalThis.fetch = deny;
net.Socket.prototype.connect = deny;
for (const api of [http, https])
    for (const key of ['get', 'request']) api[key] = deny;
for (const key of ['lookup', 'resolve', 'resolve4', 'resolve6']) dns[key] = deny;
syncBuiltinESMExports();

function verify(file) {
    const relative = path.relative(payload, file);
    if (relative.startsWith('..') || path.isAbsolute(relative) || !hashes.has(relative))
        throw Error('INSTALLED_SOURCE_FALLBACK_REFUSED');
    if (seen.has(file)) return;
    const actual = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (actual !== hashes.get(relative)) throw Error('INSTALLED_LOADED_HASH_MISMATCH');
    seen.add(file);
}

registerHooks({
    resolve(specifier, context, next) {
        const result = next(specifier, context);
        if (result.url.startsWith('node:')) return result;
        if (!result.url.startsWith('file:')) throw Error('INSTALLED_MODULE_KIND_REFUSED');
        const file = fs.realpathSync(fileURLToPath(result.url));
        if (!allowed.has(file)) verify(file);
        urls.add(result.url);
        if (urls.size > 4096) throw Error('INSTALLED_TRACE_LIMIT');
        return result;
    },
});

process.once('exit', () => {
    const bytes = JSON.stringify({
        node: process.execPath, payload, urls: [...urls].sort(), attempts, verifiedInstalledFiles: seen.size,
    });
    if (Buffer.byteLength(bytes) > 1024 ** 2) process.exitCode = 1;
    else fs.writeFileSync(trace + '.' + process.pid + '.json', bytes, { mode: 0o600, flag: 'wx' });
    if (attempts) process.exitCode = 1;
});
