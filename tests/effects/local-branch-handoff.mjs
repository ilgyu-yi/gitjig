import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

/** Insert an alias in a disposable loose-ref slot after parent admission. The real supervisor still runs. */
export function aliasAtHandoff(t, file, send) {
    return changeAtHandoff(t, () => writeFileSync(file, 'ref: refs/heads/other\n', { flag: 'wx', mode: 0o600 }), send);
}

export async function changeAtHandoff(t, change, send) {
    const spawn = childProcess.spawn;
    let changed = false;
    const hook = t.mock.method(childProcess, 'spawn', (binary, args, options) => {
        if (binary === process.execPath && args[0].endsWith('/git-process-child.js')) {
            change();
            changed = true;
        }
        return spawn(binary, args, options);
    });
    syncBuiltinESMExports();
    try {
        const receipt = await send();
        assert.equal(changed, true);
        assert.equal(receipt.command.gitStarted, false);
        assert.equal(receipt.command.cleanup, 'confirmed');
        assert.match(receipt.command.stderr, /Literal local branch/);
        return receipt;
    } finally {
        hook.mock.restore();
        syncBuiltinESMExports();
    }
}
