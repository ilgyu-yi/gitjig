// Preloaded outside the checkout. Only the seed may start the installed Git supervisor.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import workers from 'node:worker_threads';

const payload = fs.realpathSync(process.env.GITJIG_INSTALLED_PAYLOAD);
const mode = process.env.GITJIG_INSTALLED_MODE;
const gitChild = path.join(payload, 'dist/effects/git-process-child.js');
let forbidden = false;

function deny() {
    forbidden = true;
    throw Error('Installed ordinary recovery forbids source fallback, network, worker or unowned execution');
}

// A caller may catch the error. The process must still report a failed check.
process.on('exit', () => {
    if (forbidden) process.exitCode = 1;
});
globalThis.fetch = deny;
net.Socket.prototype.connect = deny;
workers.Worker = class {
    constructor() { deny(); }
};
const spawn = childProcess.spawn;
for (const name of ['spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) childProcess[name] = deny;
childProcess.spawn = (binary, args, ...rest) => {
    if (mode !== 'seed' || binary !== process.execPath || args[0] !== gitChild) return deny();
    fs.appendFileSync(process.env.GITJIG_INSTALLED_LAUNCHES, JSON.stringify(args[0]) + '\n');
    return spawn(binary, args, ...rest);
};
syncBuiltinESMExports();

registerHooks({
    resolve(specifier, context, next) {
        const result = next(specifier, context);
        if (!result.url.startsWith('file:')) return result;
        const file = fs.realpathSync(fileURLToPath(result.url));
        if (!context.parentURL && file === process.env.GITJIG_INSTALLED_DRIVER) return result;
        if (!file.startsWith(payload + path.sep)) return deny();
        fs.appendFileSync(process.env.GITJIG_INSTALLED_TRACE, JSON.stringify(file) + '\n');
        return result;
    },
});

if (mode === 'ui') {
    const { Ordinary } = await import(pathToFileURL(path.join(payload, 'dist/controller/ordinary.js')).href);
    for (const name of ['run', 'resumeAuthorized']) Ordinary.prototype[name] = deny;
}
