import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runCaseCommand } from '../../tools/feedback-process.mjs';
import { preparationTerminal } from './integration-preparation-timeouts.mjs';

export async function runIntegrationTerminal(t, file, session) {
    await fs.writeFile(file, JSON.stringify({
        ...session, timeoutSeconds: preparationTerminal.sessionSeconds, gracefulShutdownSeconds: 3,
    }), { mode: 0o600 });
    const { stdout } = await runCaseCommand(t, '/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {
        timeoutMs: preparationTerminal.driverMs, streamLimit: 2 ** 20,
    });
    const result = JSON.parse(stdout);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stages, session.steps.length);
    assert.equal(result.terminalRestored, true);
}

// Close the fixture before handing the same work to the real terminal.
export async function runPreparationTerminal(t, f, { file, workId, baseline, steps, entry, guard }) {
    const checkpoint = file + '.checkpoint';
    const database = path.join(f.home, 'state/controller.sqlite');
    const output = file + '.terminal';
    await fs.writeFile(checkpoint, JSON.stringify({ workId, evidence: f.evidence }));
    await f.c.close();

    const command = [
        process.execPath, ...guard ? ['--import', guard] : [],
        '--import', './tests/ui/integration-prepare-checkpoint.mjs',
        entry ?? 'dist/cli/entry.js', 'conversation', 'ui', '--conversation', f.conversation
    ];
    const env = {
        PATH: path.dirname(process.execPath), HOME: f.root, GITJIG_HOME: f.home, TMPDIR: f.root,
        TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '',
        GITJIG_TEST_PREPARATION_CHECKPOINT: checkpoint,
        ...entry ? { GITJIG_TEST_CLI_ENTRY: path.resolve(entry) } : {}
    };
    await runIntegrationTerminal(t, file, { command, env, steps, database, output, expectedInputs: 0 });

    const bytes = await fs.readFile(output);
    const db = new DatabaseSync(database, { readOnly: true });
    try {
        const work = db.prepare('SELECT data FROM works WHERE id=?').get(workId);
        assert.deepEqual(JSON.parse(work.data).applicationModelBaseline, baseline);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM effect_operations').get().n, 1);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM runs WHERE reservation='reserved'").get().n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM effect_receipts WHERE kind='send'").get().n, 0);
    } finally {
        db.close();
    }
    return { bytes, output };
}
