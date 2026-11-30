import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fixtureDirectoryOutsideCheckout} from './temporary-directory.mjs';

/** Introduce one fixture-owned executable change in the actual prepared push worker. */
export async function createForwardNoLaunchFault(root, {gitBinary, clientRoot, mode = 'no-launch', supervisor} = {}) {
    root = fixtureDirectoryOutsideCheckout(root);
    assert.ok(['no-launch', 'missing-terminal', 'conflicting-terminal'].includes(mode));
    for (const fixturePath of [gitBinary, clientRoot]) {
        const canonical = await fs.realpath(fixturePath);
        assert.equal(fixturePath, canonical);
        const relative = path.relative(root, canonical);
        assert.ok(relative && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative),
            'Fixture Git and client must be inside their private owner root');
    }
    if (supervisor !== undefined) assert.ok(path.isAbsolute(supervisor));
    const scope = await fs.mkdtemp(path.join(root, 'forward-no-launch-'));
    const parentPreload = path.join(scope, 'parent.mjs'), workerPreload = path.join(scope, 'worker.mjs');
    const faultMarker = path.join(scope, 'fault.json');
    const originalBinaryContents = await fs.readFile(gitBinary);
    const config = JSON.stringify({gitBinary, runs: path.join(clientRoot, 'runs'), mode, workerPreload, faultMarker, supervisor});

    await fs.writeFile(parentPreload, `import cp from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {syncBuiltinESMExports} from 'node:module';
const f = ${config};
const launcher = f.supervisor ?? path.resolve(path.dirname(fs.realpathSync(process.argv[1])), '../effects/git-process-child.js');
const spawn = cp.spawn;
cp.spawn = function(file, args, ...rest) {
    if (file === process.execPath && args?.length === 2 && args[0] === launcher &&
        path.dirname(path.dirname(args[1])) === f.runs && path.basename(args[1]) === 'descriptor.json' &&
        !fs.existsSync(f.faultMarker)) {
        const d = JSON.parse(fs.readFileSync(args[1], 'utf8'));
        if (d.directory === path.dirname(args[1]) && d.binary === f.gitBinary && d.expectedBinary && d.argv.includes('push'))
            return spawn(file, ['--import', f.workerPreload, ...args], ...rest);
    }
    return spawn(file, args, ...rest);
};
syncBuiltinESMExports();
`, {mode: 0o600});

    await fs.writeFile(workerPreload, `import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const f = ${config};
const d = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
assert.equal(d.binary, f.gitBinary);
assert.ok(d.argv.includes('push'));
assert.ok(d.expectedBinary);
assert.equal(path.dirname(d.directory), f.runs);
assert.equal(process.argv[2], path.join(d.directory, 'descriptor.json'));
const rename = fs.renameSync;
let applied = false;
fs.renameSync = function(from, to) {
    rename(from, to);
    if (to === path.join(d.directory, 'lifecycle.json')) {
        assert.equal(JSON.parse(fs.readFileSync(to, 'utf8')).phase, 'HELPER_READY');
        const before = fs.lstatSync(f.gitBinary);
        assert.equal(String(before.ino), d.expectedBinary.inode);
        fs.appendFileSync(f.gitBinary, '\\n# Controlled test change after supervisor readiness\\n');
        const after = fs.lstatSync(f.gitBinary);
        assert.equal(after.ino, before.ino);
        assert.notEqual(after.size, before.size);
        fs.writeFileSync(f.faultMarker, JSON.stringify({
            mode: f.mode, commandId: d.commandId, directory: d.directory, supervisorPid: process.pid, inode: String(after.ino),
            originalBytes: before.size, changedBytes: after.size,
        }), {mode: 0o600, flag: 'wx'});
        applied = true;
    }
    if (applied && to === path.join(d.directory, 'terminal.json') && f.mode !== 'no-launch') {
        const terminal = JSON.parse(fs.readFileSync(to, 'utf8'));
        assert.equal(terminal.gitStarted, false);
        assert.equal(terminal.cleanup, 'confirmed');
        if (f.mode === 'missing-terminal') fs.unlinkSync(to);
        if (f.mode === 'conflicting-terminal') fs.writeFileSync(to, JSON.stringify({...terminal, cleanup: 'unknown'}));
    }
};
`, {mode: 0o600});
    return {parentPreload, workerPreload, faultMarker, originalBinaryContents};
}
