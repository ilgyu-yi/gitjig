import { GitHubReadClient } from './github-read-client.js';
import { maximumRepositoryReadLimits, repositoryReadDefaults, nativeJsonTransport, type ReadLimits } from './github-transport.js';
import { fixedClassicTransport } from './github-classic.js';
export type { ReadResponse, ReadLimits } from './github-transport.js';
export type { CompleteCollection } from './github-read-client.js';
interface GitHubReadOptions {
    token: string;
    limits?: Partial<ReadLimits>;
}
/** Fixed GitHub.com read-only route set. These observations grant no write capability. */
export function openGitHubReadClient(options: GitHubReadOptions): GitHubReadClient {
    const limits = { ...repositoryReadDefaults, ...options.limits };
    const maxima = maximumRepositoryReadLimits;
    if (Object.keys(limits).some(key => !Object.hasOwn(maxima, key)))
        throw Error('Unsupported GitHub read limit');
    for (const key of Object.keys(maxima) as (keyof ReadLimits)[]) {
        if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > maxima[key])
            throw Error('GitHub read limits must be finite supported positive integers');
    }
    const start = nativeJsonTransport(options.token, limits);
    return new GitHubReadClient('https://api.github.com', (url, signal) => start(url, { method: 'GET' }, signal).response, limits,
        fixedClassicTransport('https://api.github.com', start));
}
