import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {temporaryDirectory} from '../helpers/temporary-directory.mjs';
const execute=promisify(execFile);
const entry=path.resolve('dist/cli/entry.js');

test('guide refuses linked, invalid and oversized chapters before displaying any text', async t => {
 const root = await temporaryDirectory('guide-assets');
 t.after(() => fs.rm(root, { recursive: true, force: true }));
 const module = path.join(root, 'dist/app/guide.js'), chapter = path.join(root, 'docs/usage.md');
 await fs.mkdir(path.dirname(module), {recursive: true});
 await fs.mkdir(path.dirname(chapter));
 await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
 await fs.copyFile('dist/app/guide.js', module);
 const { readGuide } = await import(pathToFileURL(module).href);
 const other = path.join(root, 'other.md');
 await fs.writeFile(other, '# Private\n');
 for (const link of [fs.symlink, fs.link]) {
  await link(other, chapter);
  await assert.rejects(readGuide('usage'), /guide unavailable/);
  await fs.unlink(chapter);
 }
 for (const text of [Buffer.from([35, 32, 255]), '# Title\n\x1b[2J', '# ' + 'x'.repeat(1024 * 1024)]) {
  await fs.writeFile(chapter, text);
  await assert.rejects(readGuide('usage'), /guide unavailable/);
 }
 await fs.writeFile(chapter, '# Ordinary guide\n');
 assert.equal(await readGuide('usage'), '# Ordinary guide\n');
});

test('CLI help shows both resolved versions and the offline guide follows its pinned payload without a valid home', async t => {
 const root = await temporaryDirectory('cli-guide');
 t.after(() => fs.rm(root, { recursive: true, force: true }));
 const alias = path.join(root, 'gitjig');
 await fs.symlink(entry, alias);
 await fs.mkdir(path.join(root, 'docs'));
 await fs.writeFile(path.join(root, 'docs/work-recovery.md'), 'PRIVATE_CWD_FILE');
 const options = { cwd: root, env: { HOME: root, GITJIG_HOME: 'invalid-relative-home', PATH: path.dirname(process.execPath) }, timeout: 5000 };
 const run = (...args) => execute(process.execPath, ['--preserve-symlinks-main', alias, ...args], options);
 const { version, piSdkVersion } = JSON.parse((await run('--version')).stdout);
 const help = (await run('--help')).stdout;
 assert.ok(help.includes('gitjig ' + version));
 assert.ok(help.includes('Pi SDK ' + piSdkVersion));
 assert.match(help, /gitjig guide/);
 const plain = (...args) => execute(process.execPath, ['--import', path.resolve('tests/cli/no-sdk-loader.mjs'), alias, 'guide', ...args], options);
 assert.equal((await plain()).stdout, await fs.readFile('docs/README.md', 'utf8'));
 assert.equal((await plain('--topic', 'work-recovery')).stdout, await fs.readFile('docs/work-recovery.md', 'utf8'));
 for (const args of [['--topic', '../docs/work-recovery'], ['--topic', 'constructor'], ['--topic', 'https://invalid.example'], ['--home', root]]) {
  await assert.rejects(plain(...args), e => e.code === 2 && !e.stdout && JSON.parse(e.stderr).error === 'USAGE');
 }
 assert.deepEqual((await fs.readdir(root)).sort(), ['docs', 'gitjig']);
});

for(const aliasName of ['gitjig','실행 alias.js']) for(const flags of [[],['--preserve-symlinks-main'],['--preserve-symlinks-main','--preserve-symlinks']])test('public source entry resolves '+aliasName+' with Node flags '+flags.join(' '),async t=>{
 const root=await temporaryDirectory('source-entry-pin');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const alias=path.join(root,aliasName);await fs.symlink(entry,alias);
 const {stdout}=await execute(process.execPath,[...flags,alias,'--version'],{env:{PATH:path.dirname(process.execPath),HOME:root,TMPDIR:root},timeout:5000});
 assert.equal(JSON.parse(stdout).application,'gitjig');
 assert.deepEqual((await fs.readdir(root)).sort(),[aliasName]);
});

test('a switched active alias cannot redirect a pinned entry or its later imports',async t=>{
 const root=await temporaryDirectory('source-entry-switch');t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.writeFile(path.join(root,'package.json'),JSON.stringify({type:'module'}));
 const versions=['original','replacement'].map(name=>path.join(root,name));
 for(const [index,version] of versions.entries()) {
  await fs.mkdir(version);await fs.copyFile(entry,path.join(version,'entry.js'));
  await fs.writeFile(path.join(version,'source-entry.js'),"await import('./late.js');");
  await fs.writeFile(path.join(version,'late.js'),`console.log(${JSON.stringify(index===0?'ORIGINAL_PAYLOAD':'REPLACEMENT_PAYLOAD')});`);
 }
 const active=path.join(root,'active');await fs.symlink(versions[0],active);
 const hook=path.join(root,'switch.mjs');await fs.writeFile(hook,`import {registerHooks} from 'node:module';import fs from 'node:fs';
 registerHooks({resolve(specifier,context,next){const result=next(specifier,context);if(specifier.endsWith('/source-entry.js')){fs.unlinkSync(${JSON.stringify(active)});fs.symlinkSync(${JSON.stringify(versions[1])},${JSON.stringify(active)});}return result;}});`);
 const {stdout}=await execute(process.execPath,['--preserve-symlinks-main','--preserve-symlinks','--import',hook,path.join(active,'entry.js')],{env:{HOME:root,PATH:path.dirname(process.execPath)},timeout:5000});
 assert.equal(stdout.trim(),'ORIGINAL_PAYLOAD');assert.equal(await fs.realpath(active),versions[1]);
});
