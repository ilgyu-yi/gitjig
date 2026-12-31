import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {inventoryTree} from '../../dist/installation/tree.js';
import {assertProductAssets} from '../../dist/installation/product-assets.js';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
import {compileSource} from '../installation/compile-source.mjs';
const execute=promisify(execFile);
test('actual product output and Controller startup contain no qualification implementation',async()=>{
 const root=await fs.realpath('.'), assets=await inventoryTree(path.join(root,'dist'));
 assertProductAssets(assets);
 for(const name of ['controller/testing.js','controller/acceptance.js','platform/github-acceptance.js','effects/acceptance-synthetic.js','.qualification/setup.js']) assert.throws(()=>assertProductAssets([{path:name,kind:'directory',mode:0o700}]),/Qualification artifact/);
 const script=`import {registerHooks} from 'node:module';const loaded=[];registerHooks({resolve(s,c,n){const r=n(s,c);if(r.url?.includes('/.qualification/'))throw Error('Qualification loaded by product');loaded.push(r.url);return r;}});const {openController}=await import(${JSON.stringify(pathToFileURL(path.join(root,'dist/controller/index.js')).href)});const fs=await import('node:fs/promises');const os=await import('node:os');const path=await import('node:path');const home=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'product-boundary-')));try{const c=await openController({installationHome:home});await c.close();console.log(JSON.stringify({closed:true,modules:loaded.length}));}finally{await fs.rm(home,{recursive:true,force:true});}`;
 const {stdout}=await execute(process.execPath,['--input-type=module','-e',script],{timeout:10000});
 const result=JSON.parse(stdout);assert.equal(result.closed,true);assert.ok(result.modules>10);
});

test('the offline compiler emits normal relative source maps independently of the output location', async t => {
    const root = await temporaryDirectory('offline-compile');
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const source = path.join(root, 'private checkout'), output = path.join(root, 'other', 'depth', 'compiled');
    await fs.mkdir(path.join(source, 'src', 'installation'), {recursive: true});
    await fs.mkdir(path.join(source, 'runtime'));
    await fs.mkdir(path.dirname(output), {recursive: true});
    for (const name of ['tsconfig.json', 'package.json', 'package-lock.json'])
        await fs.copyFile(name, path.join(source, name));
    // Only the disposable compiler fixture uses the current test runtime as its pin.
    await fs.writeFile(path.join(source, '.node-version'), process.versions.node);
    await fs.symlink(await fs.realpath('node_modules'), path.join(source, 'node_modules'));
    const bundle = path.join(source, 'src', 'installation', 'bundle.ts');
    await fs.writeFile(bundle, 'export function buildBundle() { return 42; }\n');
    await fs.writeFile(path.join(source, 'src', 'installation', 'tree.ts'),
        'export const inventoryTree = 1, assetIdentity = 2;\n');
    await execute(process.execPath, [path.resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json'],
        {cwd: source, timeout: 60_000});
    const expected = await inventoryTree(path.join(source, 'dist'));
    assert.ok(expected.some(file => file.path === 'installation/bundle.js.map'));
    await fs.writeFile(path.join(source, 'dist', 'installation', 'bundle.js'), 'stale development output');
    const built = await compileSource(source, output);
    assert.equal(built.buildBundle(), 42);
    assert.deepEqual(await inventoryTree(output), expected);
    assert.deepEqual(await fs.readdir(path.dirname(output)), ['compiled']);
    const existing = path.join(root, 'existing');
    await fs.mkdir(existing);
    await assert.rejects(compileSource(source, existing), {code: 'EEXIST'});
    await fs.appendFile(bundle, '// drift\n');
    await assert.rejects(built.assertSourceCurrent(), /Build inputs changed/);
});

test('work allowance display stays independent of conversation results and publication diagnostics', async () => {
    const display = new URL('../../dist/ui/work-allowance-presentation.js', import.meta.url);
    const script = `
        import { registerHooks } from 'node:module';
        registerHooks({
            load(url, context, next) {
                if (url.endsWith('/controller/conversation-results.js') || url.endsWith('/controller/publication-wait.js'))
                    throw Error('Unexpected dependency while displaying an allowance ' + url);
                return next(url, context);
            }
        });
        const { workAllowanceText } = await import(${JSON.stringify(display.href)});
        console.log(workAllowanceText('en', 'execution', { limit: 12, consumed: 7, reserved: 2 }));
    `;
    const { stdout } = await execute(process.execPath, ['--input-type=module', '-e', script], { timeout: 30_000 });
    assert.match(stdout, /7 consumed \+ 2 reserved \/ 12 · 3 available/u);
});
