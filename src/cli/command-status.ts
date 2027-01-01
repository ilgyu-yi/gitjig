import type { ChangeView } from '../controller/change-types.js';
import { asRecord, isRecord } from '../shared/values.js';
import { changeReplanExitCode } from './change-result.js';

type ExitCode = 0 | 1 | 2 | 130;
interface CommandContext {
    aborted: boolean;
    repositoryProvider: string;
    resourceIds: readonly string[] | undefined;
}

function emptyList(value: unknown) {
    return Array.isArray(value) && value.length === 0;
}

/** An empty catalogue is valid only when the caller did not name any resources. */
function refreshComplete(rows: unknown, requested: readonly string[] | undefined) {
    if (!Array.isArray(rows)) return false;
    const seen = new Set<string>();
    for (const row of rows) {
        if (!isRecord(row) || row.state !== 'observed' || typeof row.resourceId !== 'string' ||
            !row.resourceId || seen.has(row.resourceId) || !isRecord(row.view) ||
            row.view.resourceId !== row.resourceId || !emptyList(row.view.missing)) return false;
        seen.add(row.resourceId);
    }
    return !requested || requested.length === seen.size && requested.every(id => seen.has(id));
}

/** Interpret the full return value before any compact presentation can hide evidence. */
export function commandExitCode(command: string, result: unknown, context: CommandContext): ExitCode {
    const entry = asRecord(result);
    const cleared = (phase: string) => entry?.phase === phase && emptyList(entry.blocked);
    switch (command) {
        case 'goal run':
        case 'goal resume':
            return entry?.state === 'COMPLETED' ? 0 : context.aborted ? 130 : 2;
        case 'repo summary':
        case 'repo audit':
            return entry?.complete === true ? 0 : 2;
        case 'repo track':
            return entry?.observation === 'observed' && emptyList(entry.missing) ? 0 : 2;
        case 'repo refresh':
            return refreshComplete(result, context.resourceIds) ? 0 : 2;
        case 'repo inspect':
            // Keep the successful GitHub read result for older observers without status.
            return entry?.status === 'OBSERVED' || context.repositoryProvider === 'github' && entry?.status === undefined ? 0 : 1;
        case 'repo preview':
            return cleared('PREVIEWED') ? 0 : 2;
        case 'publication prepare':
        case 'publication prepare-contribution-summary':
        case 'effect prepare-integration':
            return cleared('RESERVED') ? 0 : 2;
        case 'repo apply':
        case 'repo reconcile':
        case 'publication dispatch':
        case 'publication reconcile':
        case 'effect dispatch':
        case 'effect reconcile':
            return cleared('CONFIRMED') ? 0 : 2;
        case 'change start':
        case 'change run':
        case 'change resume':
            return entry?.reviewReady === true ? 0 : 2;
        case 'change prepare':
            return entry?.phase === 'BASE_CAPTURED' ? 0 : 2;
        case 'change refresh-criteria':
            return cleared('BASE_CAPTURED') ? 0 : 2;
        case 'change replan':
            return changeReplanExitCode(result as ChangeView);
        case 'local prepare':
            return entry?.status === 'PASS' ? 0 : entry?.status === 'FAIL' ? 1 : 2;
        case 'local audit':
            return entry?.status === 'MATCH' ? 0 : 1;
        case 'local evidence':
            return entry?.status === 'CURRENT' ? 0 : 1;
    }

    // Repository resources and publications can carry a kind without being a work observation.
    if (command.startsWith('repo ') || command.startsWith('publication ')) return 0;
    if (!entry || !('kind' in entry)) return 0;
    return entry.status === 'succeeded' || entry.status === 'delivered' ? 0 : entry.status === 'failed' ? 1 : 2;
}
