import { openGitHubReadClient } from './github.js';
import { inspectGitHubRepository } from './github-inspect.js';
import { validateGitHubInspectionTarget } from './github-read-client.js';
import { openRepositoryInspector, validateRepositoryInspectionTarget } from './repository-inspect.js';
import { repositoryApiBase, type RepositoryProvider } from './repository-inspect-transport.js';

/** Validate the destination before asking for credentials. No target or client is retained. */
export function selectRepositoryInspection(provider: 'github' | RepositoryProvider, owner: string, repository: string,
    apiBase?: string, branch?: string) {
    if (provider === 'github') {
        if (apiBase !== undefined)
            throw Error('GitHub inspection uses fixed GitHub.com; --api-base belongs to Gitea/GitLab only');
        validateGitHubInspectionTarget(owner, repository, branch);
        apiBase = 'https://api.github.com';
    }
    else {
        apiBase = repositoryApiBase(provider, apiBase ?? '').href;
        validateRepositoryInspectionTarget(provider, owner, repository, branch);
    }
    return Object.freeze({ provider, apiBase, owner, repository, ...(branch === undefined ? {} : { branch }) });
}

export async function inspectRepository(target: ReturnType<typeof selectRepositoryInspection>, token: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const { provider, apiBase, owner, repository, branch } = target;
    if (provider === 'github')
        return inspectGitHubRepository(openGitHubReadClient({ token }), owner, repository, branch, signal);
    return openRepositoryInspector({ provider, apiBase, token }).inspect({
        owner, repository, ...(branch === undefined ? {} : { branch }), signal
    });
}

export type RepositoryObservation = Awaited<ReturnType<typeof inspectRepository>>;
