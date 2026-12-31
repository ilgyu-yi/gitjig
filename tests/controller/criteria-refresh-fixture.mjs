import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

/** Isolate rule edits even when the test root links to a read-only installation. */
export async function copyCriteriaPayload(payload, source = process.cwd()) {
    await fs.mkdir(payload, { mode: 0o700 });
    const dist = path.join(payload, 'dist');
    await fs.cp(await fs.realpath(path.join(source, 'dist')), dist, { recursive: true });
    // cp preserves the installed modes. Only the private directories need write access for teardown.
    await fs.chmod(dist, 0o700);
    for (const entry of await fs.readdir(dist, { recursive: true, withFileTypes: true })) {
        if (entry.isDirectory()) await fs.chmod(path.join(entry.parentPath, entry.name), 0o700);
    }
    await fs.copyFile(path.join(source, 'package.json'), path.join(payload, 'package.json'));
    for (const name of ['MISSION.md', 'PRINCIPLES.md', 'DESIGN.md', 'CONTRACTS.md']) {
        await fs.writeFile(path.join(payload, name), await fs.readFile(path.join(source, name)), { flag: 'wx', mode: 0o600 });
    }
    for (const name of ['node_modules', 'runtime']) await fs.symlink(path.join(source, name), path.join(payload, name), 'dir');
}

/** Actual copied product/controller and owned rule assets; no model or engine. */
export async function criteriaWorld(t, runtimeProfile) {
    const root = await temporaryDirectory('criteria-ui'), payload = path.join(root, 'payload');
    await copyCriteriaPayload(payload);
    const { openController } = await import(pathToFileURL(path.join(payload, 'dist/controller/index.js')).href);
    const c = await openController({ installationHome: path.join(root, 'home'), runtimeProfile }), source = path.join(root, 'project');
    await fs.mkdir(source); await fs.writeFile(path.join(source, 'file.txt'), 'Original owner bytes');
    await c.registerProject({ id: 'P', sourceRoot: source });
    const work = await c.beginChange({ projectId: 'P', request: 'Preserve original project purpose and owner task requirements' });
    const target = c.createConversation().conversationId;
    const goal = c.createGoal({endpoint:'response', conversationId: target, objective: 'Preserve original goal purpose', criteria: ['Keep owner completion criteria unchanged'], turnLimit: 3 });
    let passed = false;
    t.after(async () => { await c.close(); if (passed) await fs.rm(root, { recursive: true, force: true }); else t.diagnostic('Retained criteria fixture ' + root); });
    return { root, payload, c, workId: work.workId, target, goalId: goal.goalId,
        async change(name = 'DESIGN.md', suffix = '\nOwned fixture clarification of selected workflow rules.\n') {
            const file = path.join(payload, name);
            if (name === 'DESIGN.md') {
                const before = await fs.readFile(file, 'utf8'), after = before.replace(/^(## D10\.[^\n]*\n)/mu, '$1' + suffix);
                if (after === before) throw new Error('Fixture requires actual D10 section');
                await fs.writeFile(file, after);
            } else await fs.appendFile(file, suffix);
        },
        snapshot() { return c.inspectChangeCriteriaRefresh(work.workId); },
        ledger() { return Object.fromEntries(['works', 'change_state', 'change_versions', 'sources', 'budgets', 'runs', 'goals', 'obligations'].map(table => [table, c.store.all('SELECT * FROM ' + table + ' ORDER BY rowid')])); },
        pass() { passed = true; } };
}
