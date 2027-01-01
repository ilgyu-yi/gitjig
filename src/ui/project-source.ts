import { lstat, realpath } from 'node:fs/promises';
import type { ProjectSourceIdentity } from '../shared/project-directory.js';
import { uiText, type UiLocale } from './i18n.js';
import { quoteText } from './inspection-text.js';

export const projectSourceUnavailableCode = 'PROJECT_SOURCE_UNAVAILABLE';

export { sameProjectDirectory, type ProjectSourceIdentity } from '../shared/project-directory.js';

export function suggestProjectId(name: string, projects: readonly { id: string }[]) {
    const base = name.replace(/[^A-Za-z0-9_-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'project';
    const taken = new Set(projects.map(project => project.id));
    let id = base, suffix = 2;
    while (taken.has(id)) id = base + '-' + suffix++;
    return id;
}

export function projectIdIssue(id: string, projects: readonly { id: string }[], locale: UiLocale) {
    if (!/^[A-Za-z0-9_-]{1,100}$/u.test(id)) return uiText(locale, 'project.idInvalid');
    if (projects.some(project => project.id === id)) return uiText(locale, 'project.idTaken', { id });
}

export class ProjectSourceError extends Error {
    readonly code = projectSourceUnavailableCode;
    constructor(source: string, locale: UiLocale, readonly reason: 'unavailable' | 'replaced') {
        super(uiText(locale, reason === 'replaced' ? 'project.sourceReplaced' : 'project.sourceUnavailable', { source: quoteText(source) }));
    }
}

/** Check only the directory. File content belongs to the later capture. */
export async function projectDirectory(source: string): Promise<ProjectSourceIdentity | undefined> {
    const identity = await lstat(source, { bigint: true }).catch(() => undefined);
    if (identity?.isDirectory() && await realpath(source).catch(() => undefined) === source)
        return identity;
}

export async function readProjectSource(source: string, locale: UiLocale, expected?: ProjectSourceIdentity) {
    const identity = await projectDirectory(source);
    if (!identity)
        throw new ProjectSourceError(source, locale, 'unavailable');
    if (expected && (identity.dev !== expected.dev || identity.ino !== expected.ino))
        throw new ProjectSourceError(source, locale, 'replaced');
    return identity;
}
