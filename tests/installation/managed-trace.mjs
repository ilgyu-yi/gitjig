// Copied into the private world and preloaded by its installed Node. Observe
// the resolver's actual answer. Never redirect a checkout import to the payload.
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const trace = fileURLToPath(import.meta.url);
const settings = JSON.parse(fs.readFileSync(trace + '.json', 'utf8'));
const { kind, payload, root } = settings;
if (!['context', 'goal', 'abrupt', 'merge'].includes(kind)) throw Error('Unknown installed trace');
const driver = kind === 'context' || kind === 'goal';
const allowed = new Set([trace, ...(settings.drivers ?? [])]);
const directory = fs.realpathSync(payload) + path.sep;
const prefix = pathToFileURL(directory).href;
const loaded = new Set();

registerHooks({
    resolve(specifier, context, next) {
        const result = next(specifier, context);
        const { url } = result;
        if (driver && url.startsWith('file:')) {
            // These drivers may load only the listed helpers and the installed tree.
            const file = fs.realpathSync(fileURLToPath(url));
            if (file.startsWith(directory)) loaded.add(file);
            else if (!allowed.has(file)) throw Error('Installed driver refused checkout file: ' + file);
        } else if (!driver && (url.includes('/dist/') || url.includes('/node_modules/@earendil-works/'))) {
            // Relocated harnesses have their own fixtures. All product and SDK
            // modules must resolve inside the selected installation.
            if (!url.startsWith(prefix) || !fs.realpathSync(fileURLToPath(url)).startsWith(directory))
                throw Error('Installed product or SDK fallback refused: ' + url);
            loaded.add(url);
        }
        return result;
    },
});

function write(file, record) {
    fs.writeFileSync(file, JSON.stringify(record), { mode: 0o600 });
}

const { pid, execPath } = process;
function flush() {
    const modules = [...loaded].sort();
    const file = kind === 'merge' ? 'loaded-modules.json.' + pid : kind + '-loaded-' + pid + '.json';
    if (kind === 'context') write(path.join(root, file), { pid, execPath, modules });
    else if (kind === 'goal') write(path.join(root, file), { pid, node: execPath, modules });
    else write(path.join(root, file), { pid, node: execPath, loaded: modules });
}

process.once('exit', flush);
if (settings.flushOnRequest) globalThis[Symbol.for('gitjig.qualification.flushTrace')] = flush;
if (settings.crashOnSignal) process.once('SIGUSR2', () => {
    flush();
    process.kill(pid, 'SIGKILL');
});
if (kind === 'abrupt') write(path.join(root, 'abrupt-start.json'), { pid, node: execPath });
