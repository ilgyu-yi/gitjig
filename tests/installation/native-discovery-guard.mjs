// Loaded by the installed terminal. Restrict discovery to reads against the
// selected private Docker configuration, even when the caller has other defaults.
import cp from 'node:child_process';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(import.meta.url);
const { payload, calls, binary, config, context, inspection, marker } = JSON.parse(fs.readFileSync(guard + '.json', 'utf8'));
const root = path.dirname(guard);
const { pid } = process;
const phase = process.env.GITJIG_DISCOVERY_PHASE;
const spawn = cp.spawn;
let denied = 0;

function deny() {
    denied++;
    throw Error('Only explicitly selected native discovery reads allowed');
}

function append(file, record) {
    fs.appendFileSync(file, JSON.stringify(record) + '\n', { mode: 0o600 });
}

globalThis.fetch = deny;
net.Socket.prototype.connect = deny;
registerHooks({
    load(url, context, next) {
        if (url.startsWith('file:')) {
            if (!fileURLToPath(url).startsWith(payload + path.sep)) throw Error('Payload-only module required: ' + url);
            append(path.join(root, 'modules.jsonl'), { phase, pid, url });
        }
        return next(url, context);
    },
});

const selected = ['--config', config, '--context', context];
const images = [...selected, 'image', 'ls', '--no-trunc', '--format', '{{json .}}'];
const allowed = [
    ['--config', config, 'context', 'ls', '--quiet'],
    ['--config', config, 'context', 'inspect', '--format', inspection, context],
    images,
    [...images, '--filter', 'dangling=true'],
    [...selected, 'image', 'ls', '--all', '--no-trunc', '--quiet', '--filter', marker],
];

cp.spawn = function (file, args, options) {
    if (file !== binary || !allowed.some(expected => JSON.stringify(args) === JSON.stringify(expected))) return deny();
    const { env } = options;
    if (env.DOCKER_HOST || env.DOCKER_CONTEXT || env.DOCKER_CONFIG) return deny();
    const started = Date.now();
    const child = spawn.call(this, file, args, options);
    let stdout = '';
    child.stdout.on('data', bytes => {
        if (stdout.length < 1_048_576) stdout += bytes;
    });
    append(calls, { kind: 'start', pid, child: child.pid, file, args, environment: env });
    child.once('close', (code, signal) => append(calls, {
        kind: 'close', pid, child: child.pid, code, signal, stdout, milliseconds: Date.now() - started,
    }));
    return child;
};
for (const key of ['spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[key] = deny;
syncBuiltinESMExports();

process.once('exit', () => {
    append(path.join(root, 'processes.jsonl'), { phase, pid, node: process.execPath, denied });
    if (denied) process.exitCode = 1;
});
