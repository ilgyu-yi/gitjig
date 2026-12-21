import { generateUnifiedPatch } from '@earendil-works/pi-coding-agent';
import type { Controller } from '../controller/controller.js';
import type { ChangeResultView } from '../controller/change-types.js';
import type { RetainedChangeFileSide } from '../controller/retained-change-file.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { showInspectionText, type ReviewPageHost } from './exact-review.js';
import { translator, type UiLocale } from './i18n.js';
import { quoteText } from './inspection-text.js';

export function hasResultFileComparison(result: ChangeResultView) {
    return result.changes.availability === 'recorded' && result.changes.entries.length > 0 &&
        !!result.provenance.baseVersion && !!result.candidate && result.provenance.candidateVersion === result.candidate.versionId;
}

export async function inspectResultFiles(host: UiChoiceHost & ReviewPageHost, controller: Controller, result: ChangeResultView,
    fresh: () => void, locale: UiLocale) {
    const { baseVersion, candidateVersion } = result.provenance;
    if (!baseVersion || !candidateVersion || !hasResultFileComparison(result)) return;
    const t = translator(locale);
    const side = (entry: RetainedChangeFileSide) => {
        switch (entry.kind) {
            case 'file': return t('result.fileRegular', { mode: entry.mode.toString(8).padStart(4, '0'), bytes: entry.bytes });
            case 'link': return t('result.fileLink', { target: quoteText(entry.target) });
            case 'directory': return t('result.fileDirectory');
            case 'absent': return t('result.fileAbsent');
        }
    };
    const groups = new Map<string, string[]>();
    for (const entry of result.changes.entries) {
        const kind = t(`result.path.${entry.kind}`);
        const kinds = groups.get(entry.path);
        if (kinds) kinds.push(kind);
        else groups.set(entry.path, [kind]);
    }
    const entries = Array.from(groups, ([path, kinds]) => ({
        value: 'file:' + path, path, label: quoteText(path) + ' · ' + kinds.join(' · '),
    }));
    const title = [t('result.fileChanges'), t('result.fileChangeScope'),
    ...(result.changes.omitted ? [t('result.fileOmitted', { count: result.changes.omitted })] : [])].join('\n');
    const choices = [{ value: 'back', label: t('result.returnToResult') }, ...entries];
    let previous: string | undefined;
    while (true) {
        fresh();
        const chosen = await chooseUiItem(host, title, choices, previous);
        fresh();
        const selected = entries.find(entry => entry.value === chosen);
        if (!selected) return;
        previous = selected.value;
        const relative = selected.path;
        const path = quoteText(relative);
        const scope = t('result.fileComparisonScope', { base: baseVersion, candidate: candidateVersion });
        const comparison = await controller.inspectRetainedChangeFile({ workId: result.workId, baseVersion, candidateVersion, path: relative })
            .catch(() => undefined);
        fresh();
        if (!comparison) {
            await showInspectionText(host, t('result.fileUnavailable'), [path, scope, t('result.fileUnavailableBody')].join('\n\n'),
                fresh, t('review.only'), locale);
            continue;
        }
        const { before, after, content } = comparison;
        const heading = [path, t('result.fileBefore', { value: side(before) }), t('result.fileAfter', { value: side(after) }), scope].join('\n');
        let details: string;
        if (content.kind === 'text') {
            let escaped = false;
            const patch = generateUnifiedPatch(path, content.before, content.after).split('\n')
                .map((line, index) => index < 2 ? line : line.replace(
                    /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff⟨]/gu, character => {
                        escaped = true;
                        return character === '⟨' ? '⟨⟨' : '⟨U+' + character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '⟩';
                    })).join('\n');
            details = escaped ? patch + '\n' + t('result.fileEscapes') : patch;
        } else {
            details = t(content.kind === 'binary' ? 'result.fileBinary' : content.kind === 'limit' ? 'result.fileLimit' : 'result.fileMetadataOnly');
        }
        await showInspectionText(host, t('result.fileComparison'), heading + '\n\n' + details, fresh, t('review.only'), locale);
    }
}
