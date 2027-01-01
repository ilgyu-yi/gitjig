import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';

const execute = promisify(execFile);

// A fixture launched from a Git hook must never inherit its repository, index,
// hooks or URL rewrites. Fixture Git only needs the local file protocol.
export function localGitEnvironment(root) {
    return {
        HOME: root, PATH: '/opt/homebrew/bin:/usr/bin:/bin', LANG: 'C',
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
    };
}
export async function localFixtureGit(root) {
    const gitBinary = await fs.realpath(process.env.GITJIG_TEST_GIT_BINARY ?? '/opt/homebrew/bin/git');
    const env = localGitEnvironment(root);
    const git = async (...args) => (await execute(gitBinary, args, { cwd: root, env, timeout: 60_000 })).stdout;
    return { git, gitBinary };
}
