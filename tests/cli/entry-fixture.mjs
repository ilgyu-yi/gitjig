import { runtimeFixtureConfig, runtimeFixtureRoot } from '../runtime/profile.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { temporaryDirectory } from '../helpers/temporary-directory.mjs';

const cli = fileURLToPath(new URL('../../dist/cli/main.js', import.meta.url));
const tripwire = fileURLToPath(new URL('./no-sdk-loader.mjs', import.meta.url));

export function launch(args) {
  // These CLI journeys need the published default across independent processes.
  const env = { ...process.env };
  delete env.GITJIG_WORK_EXECUTION_LIMIT;
  const child = spawn(process.execPath, ['--import', tripwire, cli, ...args], { shell: false, env });
  const result = new Promise((resolve, reject) => {
    const stdout = [], stderr = []; let bytes = 0;
    const timer = setTimeout(() => child.kill('SIGKILL'), 25_000);
    for (const [stream, chunks] of [[child.stdout, stdout], [child.stderr, stderr]]) stream.on('data', chunk => {
      bytes += chunk.length; if (bytes > 4 * 1024 * 1024) child.kill('SIGKILL'); else chunks.push(chunk);
    });
    child.once('error', reject);
    child.once('close', code => { clearTimeout(timer); resolve({ code, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() }); });
  });
  return { child, result };
}

export async function run(args) { return launch(args).result; }

export async function fixture(t, { runtime = false } = {}) {
  let root;
  if (runtime) {
    runtimeFixtureConfig();
    root = await fs.mkdtemp(path.join(await runtimeFixtureRoot(), 'cli-controller-'));
  } else root = await temporaryDirectory('cli-controller');
  let accepted = false;
  t.after(async () => {
    if (accepted && !(runtime && process.env.GITJIG_RETAIN_RUNTIME_FIXTURE === '1')) await fs.rm(root, { recursive: true, force: true });
    else t.diagnostic(`Retained CLI fixture: ${root}`);
  });
  const home = path.join(root, 'home'), project = path.join(root, 'project');
  await fs.mkdir(project, { mode: 0o700 });
  return { root, home, project, accept: () => { accepted = true; } };
}
