import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { subject } from '../controller/merge-controller-fixture.mjs';
import { execute, receiverSnapshot } from './integration-read-fixture.mjs';

test('the terminal keeps the staged PR and draft through Back, a stale review and explicit registration without a model or engine',
    { timeout: 20000 }, async t => {
        const f = await subject(t, { registerMerge: false, baseRef: 'release/next' });
        const conversation = f.c.createConversation().conversationId;
        const credential = path.join(f.native.root, 'merge-credential.json');
        const file = path.join(f.native.root, 'merge-target-terminal.json');
        const database = path.join(f.home, 'state/controller.sqlite');
        const receiver = await receiverSnapshot(f.native.bare);
        const tables = ['works', 'runs', 'sources', 'budgets', 'effect_operations', 'effect_delegations', 'effect_receipts'];
        const ledger = db => JSON.stringify(tables.map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()));
        const before = ledger(f.c.store.db);
        const original = f.c.store.one('SELECT COUNT(*) n FROM authority_observations').n;
        await fs.writeFile(credential, JSON.stringify({ token: 'owned-native-merge-only' }), { mode: 0o600 });
        await f.c.close();

        const draft = 'KEEP 한국어';
        const count = "SELECT COUNT(*) AS n FROM effect_targets WHERE json_extract(data,'$.kind')='github-merge'";
        const unchanged = [
            { sql: count, rows: [[0]] },
            { sql: 'SELECT COUNT(*) FROM authority_observations', rows: [[original]] }
        ];
        const staged = 'Existing PR merge target · staged fields';
        const review = { wait: staged, send: 'Review registration\r' };
        const details = { wait: 'Review existing PR merge target', send: '\r' };
        const confirm = 'Confirm PR merge target registration';
        const submit = 'Register this existing PR identity\r';
        const steps = [
            { wait: 'Model: not selected', send: draft + '\x07t' },
            { wait: 'Setup and next actions', send: 'More settings\r' },
            { wait: 'More settings and details · current and saved configuration', send: 'Repository management\r' },
            { wait: 'Repository management · owner actions', send: 'PR merge targets\r' },
            { wait: 'PR merge targets · retained identities', send: 'Register existing PR merge target\r' },
            { wait: staged, send: 'Destination branch\r' },
            { wait: 'Leave blank to use "main"', send: 'release/next\r' },
            { wait: 'Destination branch · "release/next"', queries: unchanged, send: 'Source branch target\r' },
            { wait: 'Registered public GitHub source branches', send: 'P · owner/repo\r' },
            { wait: staged, send: 'Tracked pull request\r' },
            { wait: 'Existing tracked unmerged PR', send: 'owner/repo #12\r' },
            review, details,
            { wait: confirm, queries: unchanged, send: 'Back without registering\r' },
            review, details,
            // Simulate a background poll settling after the review was displayed.
            { wait: confirm, queries: unchanged, send: submit, mutations: [{
                sql: "UPDATE tracked_resources SET data=json_set(data,'$.lastAttempt',json_extract(data,'$.lastAttempt')+1) WHERE id=?",
                params: [f.registration.resourceId]
            }] },
            { wait: 'PR registration changed', queries: unchanged, assertDraft: draft, send: '\x1b' },
            review, details,
            { wait: confirm, queries: unchanged, send: submit },
            { wait: 'Private repository credential JSON file', send: credential + '\r' },
            { wait: 'PR merge target retained', queries: [{ sql: count, rows: [[1]] }], send: '\x1b' },
            { wait: 'PR merge targets · retained identities', send: 'Back\r' },
            { wait: 'Repository management · owner actions', send: 'Close\r' },
            { wait: 'More settings and details · current and saved configuration', send: 'Return to request\r' },
            { wait: draft, assertDraft: draft, send: '\x15/quit\x1b[27u\r' }
        ];
        const cli = path.resolve(process.env.GITJIG_TEST_CLI_ENTRY ?? 'dist/cli/entry.js');
        const guard = process.env.GITJIG_UI_MODULE_GUARD ? ['--import', process.env.GITJIG_UI_MODULE_GUARD] : [];
        await fs.writeFile(file, JSON.stringify({
            command: [process.execPath, ...guard, '--import', './tests/ui/merge-target-preload.mjs', cli, 'conversation', 'ui', '--conversation', conversation],
            env: {
                PATH: path.dirname(process.execPath), HOME: f.native.root, GITJIG_HOME: f.home, TMPDIR: f.native.root,
                TERM: 'xterm-256color', LANG: 'C.UTF-8', NODE_OPTIONS: '', NODE_PATH: '',
                TEST_OWNED_MERGE_ORIGIN: f.native.origin, GITJIG_TEST_CLI_ENTRY: cli
            },
            steps, timeoutSeconds: 14, expectedInputs: 0, database, output: file + '.terminal', gracefulShutdownSeconds: 3
        }));
        try {
            const result = JSON.parse((await execute('/usr/bin/python3', ['tests/cli/fork-ui-pty.py', file], {
                timeout: 18000, maxBuffer: 1024 * 1024
            })).stdout);
            assert.equal(result.exitCode, 0);
            assert.equal(result.stages, steps.length);
            assert.equal(result.terminalRestored, true);
            const db = new DatabaseSync(database, { readOnly: true });
            try {
                assert.equal(ledger(db), before);
                assert.equal(db.prepare(count).get().n, 1);
                const target = db.prepare("SELECT data FROM effect_targets WHERE json_extract(data,'$.kind')='github-merge'").get();
                assert.equal(JSON.parse(target.data).identity.baseRef, 'release/next');
                assert.equal(db.prepare('SELECT COUNT(*) n FROM authority_observations').get().n, original + 1);
            } finally { db.close(); }
            assert.deepEqual(await receiverSnapshot(f.native.bare), receiver);
            assert.equal(f.native.puts(), 0);
            f.native.pass();
        } catch (error) {
            t.diagnostic((await fs.readFile(file + '.terminal', 'utf8').catch(() => '')).slice(-4500));
            throw error;
        }
    });
