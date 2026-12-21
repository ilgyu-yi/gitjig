import { openWorkRecovery, chooseRecoveryEntry, type RecoveryNavigation } from './recovery-navigation.js';
import type { Controller } from '../controller/controller.js';
import { showExactInspection, showReviewAction, type ReviewPageHost } from './exact-review.js';
import type { MergeView } from '../controller/merge-types.js';
import { mergeRecordedFacts } from './merge-browser.js';
import { captureDeliveryWork } from './result-delivery.js';
import { quoteIdentity } from './inspection-text.js';
import { showMergeReview } from './merge-review.js';
import { translator, type UiLocale } from './i18n.js';
import { mergeWorkPicker } from './merge-work-picker.js';
import { chooseUiItem, type UiChoice, type UiChoiceHost } from './choices.js';
import { sameJson } from '../shared/values.js';
interface Host extends RecoveryNavigation, ReviewPageHost, UiChoiceHost {
    locale?: UiLocale;
    guard(): void;
    choose(title: string, rows: string[]): Promise<string | undefined>;
    prepare(context: ReturnType<Controller['inspectOwnerMergePreparation']>, fresh: () => void): Promise<MergeView | undefined>;
}
/** Select an original or explicitly prepare from its continued source publication. */
export async function browseFirstOwnerMerge(host: Host, c: Controller, target: Extract<ReturnType<Controller['inspectMergeTarget']>, { state: 'RETAINED' }>) {
    const { targetId, configuration } = target;
    const locale = host.locale ?? 'en';
    const t = translator(locale);
    const selectWork = mergeWorkPicker(host, c, targetId, 'merge.work.prepare');
    async function recoverOriginals(workId: string, retained: ReturnType<Controller['listOwnerMergeOriginals']>) {
        const fresh = () => {
            host.guard();
            if (!sameJson(c.listOwnerMergeOriginals(workId, targetId), retained))
                throw Error('Original merges changed; reopen first preparation');
        };
        for (const original of retained.originals)
            await showExactInspection(host, 'Original PR merge retained · history and recovery', original, fresh, 'no native request', locale);
        return chooseRecoveryEntry(host, fresh, retained.originals.map(original => ({
            command: '/repo merge ' + original.operationId,
            label: 'Open this retained PR merge recovery',
        })));
    }
    async function publication(workId: string) {
        let cursor: string | undefined;
        const previous: (string | undefined)[] = [];
        while (true) {
            host.guard();
            const page = c.listOwnerMergePublications(workId, targetId, { limit: 25, ...cursor ? { before: cursor } : {} });
            const items: UiChoice[] = page.publications.map(row => ({
                value: 'publication:' + row.operationId,
                label: [t(row.state === 'RECORDED' ? 'merge.publication.recorded' : 'merge.publication.held'),
                row.headCommit, JSON.stringify(row.recordedPhase).replace(/\p{Bidi_Control}/gu, ''), row.operationId].filter(Boolean).join(' · '),
            }));
            if (page.nextCursor)
                items.push({ value: 'older', label: t('merge.publication.older') });
            if (previous.length)
                items.push({ value: 'newer', label: t('merge.publication.newer') });
            items.push({ value: 'back', label: t('merge.record.back') });
            const pick = await chooseUiItem(host, t('merge.publication.title') + '\n' + t('integration.field.work') + ' · ' + workId, items);
            host.guard();
            if (!pick || pick === 'back')
                return;
            if (pick === 'older' && page.nextCursor) {
                previous.push(cursor);
                cursor = page.nextCursor;
                continue;
            }
            if (pick === 'newer' && previous.length) {
                cursor = previous.pop();
                continue;
            }
            return page.publications.find(row => pick === 'publication:' + row.operationId)!;
        }
    }
    while (true) {
        const work = await selectWork();
        if (typeof work === 'string')
            return work;
        if (!work)
            return false;
        let retained = c.listOwnerMergeOriginals(work.workId, targetId);
        let selectedBranch: Awaited<ReturnType<typeof publication>>;
        let preparation: ReturnType<Controller['inspectOwnerMergePreparation']> | undefined;
        if (retained.continuationPublicationId) {
            const next = await chooseUiItem(host, t('merge.successor.title'), [
                { value: 'back', label: t('merge.record.back') },
                { value: 'original', label: t('merge.successor.original') },
                { value: 'successor', label: t('merge.successor.review') },
            ]);
            host.guard();
            if (!sameJson(c.listOwnerMergeOriginals(work.workId, targetId), retained))
                throw Error('Original handoff or continued publication changed');
            if (!next || next === 'back')
                continue;
            if (next === 'successor') {
                preparation = c.inspectOwnerMergePreparation(work.workId, targetId, retained.continuationPublicationId);
                selectedBranch = preparation.recordedBranch ?? undefined;
            }
        } else if (!retained.originals.length) {
            if (c.inspectMergeDelegation(work.workId, targetId).fingerprint !== work.fingerprint)
                throw Error(t('merge.work.changed'));
            selectedBranch = await publication(work.workId);
            if (!selectedBranch)
                continue;
            retained = c.listOwnerMergeOriginals(work.workId, targetId);
            if (!retained.originals.length) {
                preparation = c.inspectOwnerMergePreparation(work.workId, targetId, selectedBranch.operationId);
                if (preparation.originals.length && !preparation.precedingHandoffId) {
                    retained = c.listOwnerMergeOriginals(work.workId, targetId);
                    preparation = undefined;
                }
            }
        }
        if (retained.originals.length && !preparation) {
            const outcome = await recoverOriginals(work.workId, retained);
            if (outcome)
                return outcome;
            continue;
        }
        if (!preparation)
            continue;
        const context = preparation;
        if (context.delegation.fingerprint !== work.fingerprint)
            throw Error(t('merge.work.changed'));
        const { recordedBranch, ...reviewContext } = context;
        if (!sameJson(recordedBranch, selectedBranch))
            throw Error(t('merge.publication.changed'));
        const fresh = () => {
            host.guard();
            if (c.inspectOwnerMergePreparation(work.workId, targetId, context.branchOperationId).fingerprint !== context.fingerprint)
                throw Error('Original owner preparation context changed; review this work and publication again');
        };
        if (!sameJson(context.delegation.target, target))
            throw Error('Original PR target changed; reopen its first preparation');
        const scope = context.precedingHandoffId
            ? 'Prepare a successor to this handoff for the exact renewed publication. It uses another operation under the existing grant and one execution unit. An authorized maintainer merges separately on GitHub.'
            : 'Read current procedure and native eligibility for this exact published candidate, then retain one original handoff under its existing finite grant. This may spend one original execution unit. An authorized maintainer merges separately on GitHub. Any admitted original remains the recovery identity on failure.';
        const { repository, identity } = configuration;
        const reviewed = await showMergeReview(host, locale, 'first', {
            repository, pullNumber: identity.pullNumber, baseRef: identity.baseRef,
            ...(context.published ? { headCommit: context.published.headCommit } : {}),
        }, { scope, ...reviewContext, execution: context.allowances.find(row => row.kind === 'execution') ?? null }, fresh);
        if (!reviewed)
            continue;
        if (!context.eligible) {
            const outcome = await openWorkRecovery(host, work.workId, fresh);
            if (outcome)
                return outcome;
            continue;
        }
        const proceed = context.precedingHandoffId ? t('merge.successor.prepare') : 'Prepare this original PR merge';
        const decision = await host.choose(context.precedingHandoffId
            ? t('merge.successor.confirm')
            : 'Confirm first PR merge preparation',
            ['Back without preparation', proceed]);
        fresh();
        if (!decision || decision === 'Back without preparation')
            continue;
        if (decision !== proceed)
            throw Error('Unknown owner merge preparation decision');
        const result = await host.prepare(context, fresh);
        host.guard();
        if (result !== undefined) {
            const changed = () => Error(t('merge.firstOutcomeChanged') + ' · ' + quoteIdentity(result.operationId));
            if (result.workId !== work.workId || result.targetId !== targetId) throw changed();
            const read = () => c.inspectRetainedMerge(result.operationId), original = read();
            if (original.operationId !== result.operationId || original.workId !== work.workId || original.targetId !== targetId) throw changed();
            if (original.state !== 'RETAINED') {
                await host.show(t('merge.record.unavailable'), JSON.stringify(original, null, 2));
                host.guard();
                return true;
            }
            const custody = captureDeliveryWork(c, work.workId, locale);
            const title = t('merge.firstOutcomeTitle'),
                body = [
                    t('merge.record.title',
                        {
                            repository: original.repository.owner + '/' + original.repository.repository, pull: original.pullNumber,
                            base: quoteIdentity(original.baseRef)
                        }),
                    ...mergeRecordedFacts(original.view, locale),
                    ...(original.view.ownerHandoff ? [original.view.ownerHandoff.url] : []),
                ].join('\n\n');
            let open = false;
            if (host.navigate) open = await showReviewAction(host, title, body, t('merge.firstOutcomeOpen'));
            else await host.show(title, body);
            host.guard();
            if (open) {
                custody.assertCurrent();
                if (!sameJson(read(), original)) throw changed();
                const outcome = await host.navigate!('/repo operation ' + result.operationId + ' ' + work.workId);
                if (outcome !== 'cancelled') return outcome;
            }
            return true;
        }
    }
}
