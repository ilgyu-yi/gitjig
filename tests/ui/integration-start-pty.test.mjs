import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { preparationTerminal } from './integration-preparation-timeouts.mjs';
import { runPreparationTerminal } from './integration-preparation-terminal.mjs';
import { firstWorld } from './integration-start-fixture.mjs';
import { receiverSnapshot } from './integration-read-fixture.mjs';

test('actual terminal first preparation reviews captured model, preserves original budgets and opens its only original', { timeout: preparationTerminal.caseMs }, async t => {
    const f = await firstWorld(t),
        baseline = {
            version: 1,
            revision: 7,
            choice: { kind: 'managed', provider: 'openai', modelId: 'captured-first-terminal', thinkingLevel: 'off' },
            source: { kind: 'explicit-app-entry' }
        };
    f.c.store.run("UPDATE works SET data=json_set(data,'$.applicationModelBaseline',json(?)) WHERE id=?", JSON.stringify(baseline), f.workId);
    const file = path.join(f.root, 'first-terminal.json'),
        bytes = await receiverSnapshot(f.receiver),
        before = f.c.store.one("SELECT consumed FROM budgets WHERE lineage=? AND kind='execution'", f.workId).consumed;

    const enter = [
        { wait: 'First integration · select original owner work', send: f.workId + '\r' },
        { wait: 'Open preparation confirmation', send: '\r' }
    ];
    const steps = [
        { wait: 'Model: not selected', send: 'KEEP 한국어\x07t' },
        { wait: 'Setup and next actions · configuration facts', send: 'More settings\r' },
        { wait: 'More settings and details · current and saved configuration', send: 'Repository management\r' },
        { wait: 'Repository management · owner actions', send: 'Integration targets\r' },
        { wait: 'Integration targets · retained observations', send: f.target + '\r' },
        { wait: 'Original integration target · actions', send: 'Prepare first integration for owner work\r' },
        ...enter,
        { wait: 'Confirm first integration preparation', send: 'Back without preparation\r' },
        ...enter,
        { wait: 'Confirm first integration preparation', send: 'Prepare first integration for this work\r' },
        {
            wait: 'Trusted Git executable for this first preparation',
            queries: [{ sql: 'SELECT COUNT(*) FROM effect_operations', rows: [[0]] }],
            send: '\x1b'
        },
        ...enter,
        { wait: 'Confirm first integration preparation', send: 'Prepare first integration for this work\r' },
        { wait: 'Trusted Git executable for this first preparation', send: f.git + '\r' },
        {
            wait: 'Review this original delivery',
            queries: [
                { sql: 'SELECT phase FROM effect_operations', rows: [['RESERVED']] },
                {
                    sql: "SELECT consumed,reserved FROM budgets WHERE lineage=? AND kind='execution'",
                    params: [f.workId],
                    rows: [[before + 1, 0]]
                },
                { sql: "SELECT COUNT(*) FROM effect_receipts WHERE kind='send'", rows: [[0]] }
            ],
            send: '\x1b'
        },
        { wait: 'First integration · select original owner work', send: f.workId + '\r' },
        { wait: 'Existing original integration · no new allocation', send: 'RESERVED\r' },
        { wait: 'Original integration · ', send: 'Inspect original integration facts\r' },
        { wait: 'Original integration · phase, transport and containment', send: '\x1b' },
        { wait: 'Original integration · ', send: 'Back without action\r' },
        { wait: 'Retained integrations · recorded facts', send: 'Back\r' },
        { wait: 'First integration · select original owner work', send: 'Back\r' },
        { wait: 'Integration targets · retained observations', send: 'Back\r' },
        { wait: 'Repository management · owner actions', send: 'Close\r' },
        { wait: 'More settings and details · current and saved configuration', send: 'Return to request\r' },
        { wait: 'KEEP 한국어', assertDraft: 'KEEP 한국어', send: '\x15/quit\x1b[27u\r' }
    ];
    try {
        const { bytes: transcript } = await runPreparationTerminal(t, f, { file, workId: f.workId, baseline, steps });
        assert.ok(transcript.includes(baseline.choice.modelId));
        assert.deepEqual(await receiverSnapshot(f.receiver), bytes);
        f.pass();
    } catch (error) {
        t.diagnostic((await fs.readFile(file + '.terminal', 'utf8').catch(() => '')).slice(-7000));
        throw error;
    }
});
