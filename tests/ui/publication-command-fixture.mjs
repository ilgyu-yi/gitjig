import assert from 'node:assert/strict';
import {repositoryCommands} from '../../dist/ui/repository-commands.js';
import {resource} from '../contributions/fixture.mjs';

export function snapshot(c) {
    const tables = c.store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    return JSON.stringify(tables.map(({name}) => [name, c.store.all('SELECT * FROM "' + name + '" ORDER BY rowid')]));
}

export function command(f, choices, inputs = [f.credential], extra = {}) {
    const shown = [];
    const ui = repositoryCommands({
        controller: f.c, isCurrent: () => true,
        async choose(title, rows) {
            const next = choices.shift();
            if (typeof next === 'function') return next(title, rows);
            if (next === undefined) return;
            const pick = rows.find(row => row.startsWith(next));
            assert.ok(pick, 'Missing ' + next + ' in ' + JSON.stringify(rows));
            return pick;
        },
        async input() {
            const next = inputs.shift();
            return typeof next === 'function' ? next() : next;
        },
        async show(title, text, primary) {
            shown.push({title, text});
            await primary?.run();
        },
        notice() {},
        ...extra,
    });
    return {ui, shown, run: () => ui.commands[0].run('', f.source)};
}

export async function prepareCompetingRefresh(f) {
    const {resourceId} = await f.c.trackRepositoryResource(resource(1));
    const select = (_title, rows) => {
        const matches = rows.filter(row => row.endsWith(' · ' + resourceId));
        assert.equal(matches.length, 1, 'Select the exact retained resource for the competing read');
        return matches[0];
    };
    return async () => {
        // Count at the server boundary, including preflights answered by an
        // outer fixture before the ordinary request recorder sees them.
        let requests = 0;
        const count = () => { requests++; };
        const other = command(f, ['Tracked issues', select, 'Refresh selected']);
        f.server.prependListener('request', count);
        try {
            await assert.rejects(other.run(), /owns the credential session/);
        } finally {
            try { await other.ui.close(); }
            finally { f.server.off('request', count); }
        }
        assert.equal(requests, 0, 'The competing refresh must not reach the native server');
    };
}
