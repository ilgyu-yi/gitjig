import '../normal-hosted/no-external.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openController} from '../../dist/controller/index.js';
import {ApplicationAccounts} from '../../dist/app/accounts.js';
import {recommendedModel, recommendedModels} from '../../dist/pi/recommended-models.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';

test('the recommended model copy matches the installed Pi SDK defaults', async () => {
    // Pi does not export this map; read the installed module directly so an SDK upgrade fails here.
    const resolver = new URL('./core/model-resolver.js', import.meta.resolve('@earendil-works/pi-coding-agent'));
    const {defaultModelPerProvider} = await import(resolver.href);
    assert.deepEqual({...recommendedModels}, {...defaultModelPerProvider});
    assert.ok(Object.isFrozen(recommendedModels));
    assert.equal(recommendedModel('openai'), 'gpt-6.2-sol');
    for (const provider of ['claude-bridge', 'toString', '__proto__', ''])
        assert.equal(recommendedModel(provider), undefined);
});

async function world(t) {
    const root = await temporaryDirectory('recommended-models'), home = path.join(root, 'home');
    const controller = await openController({installationHome: home});
    const accounts = ApplicationAccounts.open(controller), folder = path.join(home, 'config');
    await fs.mkdir(folder, {recursive: true, mode: 0o700});
    const fetch = globalThis.fetch;
    globalThis.fetch = async () => assert.fail('A recommended default must not contact a provider');
    let passed = false;
    t.after(async () => {
        globalThis.fetch = fetch;
        await controller.close();
        if (passed) await fs.rm(root, {recursive: true, force: true});
        else t.diagnostic('Retained recommended model home ' + root);
    });
    const settings = async () => JSON.parse(await fs.readFile(path.join(folder, 'settings.json'), 'utf8'));
    return {accounts, folder, settings, pass() { passed = true; }};
}

test('a sign-in saves the recommended default only when no default is saved', {timeout: 15000}, async t => {
    const f = await world(t);
    await assert.rejects(f.accounts.adoptRecommendedDefault('openai', () => { throw Error('Stale account source'); }), /Stale account source/);
    await assert.rejects(fs.access(path.join(f.folder, 'settings.json')), {code: 'ENOENT'});
    assert.equal(await f.accounts.recommendedSignInModel('openai'), 'gpt-6.2-sol');
    assert.deepEqual(await f.accounts.adoptRecommendedDefault('openai'), {provider: 'openai', model: 'gpt-6.2-sol'});
    for (const provider of ['openai', 'anthropic'])
        assert.equal(await f.accounts.recommendedSignInModel(provider), undefined);
    assert.deepEqual(await f.settings(), {defaultProvider: 'openai', defaultModel: 'gpt-6.2-sol'});
    assert.equal(await f.accounts.adoptRecommendedDefault('anthropic'), undefined);
    assert.deepEqual(await f.settings(), {defaultProvider: 'openai', defaultModel: 'gpt-6.2-sol'});
    f.pass();
});

test('a custom provider route or a provider without a recommendation leaves preferences untouched', {timeout: 15000}, async t => {
    const f = await world(t);
    await f.accounts.configure({providers: {'recommendation-fixture': {api: 'openai-completions', apiKey: 'DUMMY_RECOMMENDATION',
        baseUrl: 'http://127.0.0.1:9/v1', models: [{id: 'fixture', contextWindow: 8192, maxTokens: 256}]},
        openai: {api: 'openai-completions', baseUrl: 'http://127.0.0.1:9/v1', models: [{id: 'fixture', contextWindow: 8192, maxTokens: 256}]}}});
    assert.deepEqual(await f.accounts.customizedProviders(), ['recommendation-fixture', 'openai']);
    for (const provider of ['recommendation-fixture', 'openai']) {
        assert.equal(await f.accounts.recommendedSignInModel(provider), undefined);
        assert.equal(await f.accounts.adoptRecommendedDefault(provider), undefined);
    }
    await assert.rejects(fs.access(path.join(f.folder, 'settings.json')), {code: 'ENOENT'});
    f.pass();
});

for (const [name, bytes] of [['an invalid provider value', '{"defaultProvider":""}\n'], ['only a model', '{"defaultModel":"gpt-6.2-sol"}\n'], ['invalid JSON', '{\n']])
    test(`a saved default with ${name} is kept`, {timeout: 15000}, async t => {
        const f = await world(t), file = path.join(f.folder, 'settings.json');
        await fs.writeFile(file, bytes, {mode: 0o600});
        if (name === 'invalid JSON') {
            await assert.rejects(f.accounts.recommendedSignInModel('openai'));
            await assert.rejects(f.accounts.adoptRecommendedDefault('openai'));
        } else {
            assert.equal(await f.accounts.recommendedSignInModel('openai'), undefined);
            assert.equal(await f.accounts.adoptRecommendedDefault('openai'), undefined);
        }
        assert.equal(await fs.readFile(file, 'utf8'), bytes);
        f.pass();
    });
