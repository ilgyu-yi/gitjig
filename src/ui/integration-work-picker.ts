import type { Controller } from '../controller/controller.js';
import type { UiChoiceHost } from './choices.js';
import type { RecoveryNavigation } from './recovery-navigation.js';

interface Host extends RecoveryNavigation, UiChoiceHost {
    guard(): void;
}

/** Keep the current page while the caller reviews a work or returns from recovery. */
export function integrationWorkPicker(host: Host, controller: Controller, targetId: string, purpose: 'prepare' | 'delegate') {
    const title = purpose === 'delegate' ? 'Integration delegation' : 'First integration';
    const newer: (string | undefined)[] = [];
    let before: string | undefined;
    return async () => {
        while (true) {
            const page = controller.listIntegrationDelegationWorks(targetId, { limit: 25, ...before ? { before } : {} });
            const labels = page.works.map(work => {
                const label = `${work.recordedPhase} · ${work.workId}`;
                if (purpose === 'prepare') return label;
                return (work.eligible ? 'Owner work · ' : 'Held work · ') + label;
            });
            const start = !labels.length && !before && host.navigate ? 'Review a new managed change · /change start' : undefined;
            const choice = await host.choose(title + (labels.length ? ' · select original owner work' : ' · no retained work; use /change start'),
                [...labels, ...start ? [start] : [], ...page.nextCursor ? ['Older work'] : [],
                ...newer.length ? ['Newer work'] : [], 'Refresh work list', 'Back']);
            host.guard();
            if (!choice || choice === 'Back') return;
            if (choice === start && host.navigate) return host.navigate('/change start');
            if (choice === 'Refresh work list') continue;
            if (choice === 'Older work' && page.nextCursor) {
                newer.push(before);
                before = page.nextCursor;
                continue;
            }
            if (choice === 'Newer work' && newer.length) {
                before = newer.pop();
                continue;
            }
            const selected = page.works[labels.indexOf(choice)];
            if (!selected)
                throw Error(purpose === 'delegate' ? 'Unknown original delegation work' : 'Unknown first integration work');
            return selected;
        }
    };
}
