import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

export interface WorkspaceLimits { maxBytes: number; maxEntries: number }

/** Sample the filesystem holding the writable bind and the logical size that
 * the next capture will read. Directory links do not contribute subtrees. */
export class ScopeStorageMonitor {
    private timer?: NodeJS.Timeout;
    private current?: Promise<void>;
    private stopped = false;
    private nextWalk = 0;

    constructor(private root: string, private limits: WorkspaceLimits | undefined, private freeFloor: number,
        private failed: (error: Error) => void) {}

    async start(signal?: AbortSignal) {
        await this.sample(signal);
        this.schedule();
    }
    private schedule() {
        if (this.stopped) return;
        this.timer = setTimeout(() => {
            this.current = this.sample().then(() => this.schedule(), error => {
                if (!this.stopped) this.failed(error instanceof Error ? error : Error(String(error)));
            });
        }, 2000);
        this.timer.unref();
    }
    async stop() {
        this.stopped = true;
        clearTimeout(this.timer);
        await this.current;
    }
    private async checkFreeSpace() {
        const volume = await fs.statfs(this.root, { bigint: true });
        if (volume.bavail * volume.bsize < BigInt(this.freeFloor))
            throw Error('SCOPE_DISK_LIMIT: staging volume is below its free-space floor');
    }
    private async sample(signal?: AbortSignal) {
        signal?.throwIfAborted();
        await this.checkFreeSpace();
        if (!this.limits || performance.now() < this.nextWalk) return;
        let bytes = 0, entries = 0, nextFreeCheck = performance.now() + 2000;
        const directories = [this.root];
        while (directories.length && !this.stopped) {
            const directory = directories.pop()!;
            try {
                if (await fs.realpath(directory) !== directory) continue;
                for await (const entry of await fs.opendir(directory)) {
                    if (this.stopped) return;
                    signal?.throwIfAborted();
                    if (performance.now() >= nextFreeCheck) {
                        await this.checkFreeSpace();
                        nextFreeCheck = performance.now() + 2000;
                    }
                    if (++entries > this.limits.maxEntries)
                        throw Error('SCOPE_DISK_LIMIT: workspace exceeds its capture entry limit');
                    const file = path.join(directory, entry.name);
                    if (entry.isDirectory()) directories.push(file);
                    else if (entry.isFile() || entry.isSymbolicLink()) {
                        const stat = await fs.lstat(file).catch(error => {
                            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
                        });
                        // For a symbolic link, lstat reports the byte length of
                        // its stored path. Capture charges those bytes once.
                        if (stat?.isFile() || stat?.isSymbolicLink()) bytes += stat.size;
                        if (bytes > this.limits.maxBytes)
                            throw Error('SCOPE_DISK_LIMIT: workspace exceeds its capture byte limit');
                    }
                }
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || directory === this.root) throw error;
            }
        }
        const nearLimit = entries >= this.limits.maxEntries * 0.75 || bytes >= this.limits.maxBytes * 0.75;
        this.nextWalk = performance.now() + (nearLimit ? 0 : 30000);
    }
}
