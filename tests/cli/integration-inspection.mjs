import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const execute = promisify(execFile);

function snapshot(file) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
        return tables.map(({ name }) => [name, db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid').all()]);
    } finally {
        db.close();
    }
}

/** Observe the real CLI with broken startup and interrupted work. Every invocation must be read-only. */
export async function integrationInspection({ home, root }, interrupt) {
    const file = path.join(home, 'state/controller.sqlite');
    const db = new DatabaseSync(file);
    try {
        interrupt(db);
    } finally {
        db.close();
    }
    await fs.mkdir(path.join(home, 'config'), { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(home, 'config/startup.json'), '{PRIVATE_BROKEN_SETUP', { mode: 0o600 });
    const guard = path.join(root, 'no-recovery.mjs');
    const controller = new URL('../../dist/controller/controller.js', import.meta.url).href;
    await fs.writeFile(guard, `
        import { Controller } from ${JSON.stringify(controller)};
        Controller.prototype.recover = () => { throw Error('RECOVERY_CALLED'); };
        Controller.prototype.recoverChanges = () => { throw Error('CHANGE_RECOVERY_CALLED'); };
    `);
    const before = snapshot(file);
    async function cli(...args) {
        try {
            const { stdout } = await execute(process.execPath, [
                '--import', path.resolve('tests/ui/readiness-no-execution.mjs'),
                '--import', path.resolve('tests/cli/no-sdk-loader.mjs'),
                '--import', guard, path.resolve('dist/cli/entry.js'), 'effect', ...args, '--home', home,
            ], {
                timeout: 4000,
                env: { PATH: path.dirname(process.execPath), HOME: root, TMPDIR: root, NODE_OPTIONS: '', NODE_PATH: '' },
            });
            assert.doesNotMatch(stdout, /PRIVATE_BROKEN_SETUP/);
            return JSON.parse(stdout);
        } finally {
            assert.deepEqual(snapshot(file), before);
        }
    }
    async function refusePage(command, cursor) {
        await assert.rejects(cli(command, '--limit', '101'), error => {
            assert.equal(error.code, 2);
            assert.equal(error.stdout, '');
            assert.deepEqual(JSON.parse(error.stderr), { error: 'USAGE', message: '--limit must be between 1 and 100' });
            return true;
        });
        await assert.rejects(cli(command, '--before', cursor), error => {
            assert.equal(error.code, 2);
            assert.equal(error.stdout, '');
            const detail = JSON.parse(error.stderr);
            assert.equal(detail.error, 'UNAVAILABLE');
            assert.match(detail.message, /cursor/);
            return true;
        });
    }
    return { cli, refusePage };
}
