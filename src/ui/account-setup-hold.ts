import { isDeepStrictEqual } from 'node:util';
import type { Controller } from '../controller/controller.js';
import { chooseUiItem, type UiChoiceHost } from './choices.js';
import { conversationDisplayIdentity } from './chrome.js';
import { translator, type UiLocale } from './i18n.js';

type AccountSetupController = Pick<Controller, 'inspectApplicationMutationBlocker' | 'inspectConversation' | 'conversationGoal'>;
type MutationBlocker = NonNullable<ReturnType<Controller['inspectApplicationMutationBlocker']>>;
type HeldConversation = {
    blocker: Extract<MutationBlocker, { kind: 'conversation' }>;
    identity: string;
    goal: Pick<NonNullable<ReturnType<Controller['conversationGoal']>>, 'goalId' | 'revision' | 'state'> | undefined;
};
export type AccountSetupHold =
    | { kind: 'eligible' }
    | { kind: 'unavailable' }
    | ({ kind: 'blocked' } & (HeldConversation | { blocker: Exclude<MutationBlocker, { kind: 'conversation' }> }));

/** Read current account configuration authority without preparing an authentication operation. */
export function inspectAccountSetupHold(controller: AccountSetupController): AccountSetupHold {
    try {
        const blocker = controller.inspectApplicationMutationBlocker();
        if (!blocker) return { kind: 'eligible' };
        if (blocker.kind !== 'conversation') return { kind: 'blocked', blocker: { ...blocker } };
        const view = controller.inspectConversation(blocker.conversationId);
        if (view.archived || view.deleted || view.conversationId !== blocker.conversationId ||
            view.generation !== blocker.generation || view.directionRevision !== blocker.directionRevision ||
            view.projectId !== blocker.projectId || view.workId !== blocker.workId)
            return { kind: 'unavailable' };
        const goal = controller.conversationGoal(blocker.conversationId);
        return {
            kind: 'blocked', blocker: { ...blocker }, identity: conversationDisplayIdentity(view),
            goal: goal && !['COMPLETED', 'CANCELLED'].includes(goal.state)
                ? { goalId: goal.goalId, revision: goal.revision, state: goal.state } : undefined,
        };
    } catch {
        return { kind: 'unavailable' };
    }
}

export function accountSetupHoldGuidance(hold: AccountSetupHold, locale: UiLocale, goalSetup = false): string[] {
    if (hold.kind === 'eligible') return [];
    const t = translator(locale);
    const title = t('delegated.accountSetupHeld');
    if (hold.kind === 'unavailable') return [title, t('account.holdUnavailable')];
    if (!('identity' in hold)) return [title, t(`delegated.accountBlocker.${hold.blocker.kind}`)];
    const ordinary = `delegated.accountBlocker.${hold.blocker.next}` as const;
    const issue = !goalRecovery(hold) ? ordinary : !goalSetup ? 'account.holdGoal' :
        hold.blocker.next === 'readiness' ? 'account.holdGoalSetup' : ordinary;
    return [title, t(issue, { conversation: hold.identity })];
}

function goalRecovery(hold: HeldConversation): boolean {
    return !!hold.goal && (hold.blocker.next === 'inputs' || hold.blocker.next === 'readiness');
}

interface AccountSetupHoldHost extends UiChoiceHost {
    controller: AccountSetupController;
    assertSource(): void;
    goalSetup?: boolean;
    activate(target: string): Promise<unknown>;
    execute(command: string, target: string): Promise<unknown>;
    notice?(text: string): void;
}

/** True means that this account command must stop, even if a later read finds the hold gone. */
export async function reviewAccountSetupHold(host: AccountSetupHoldHost, originalTarget: string, locale: UiLocale, reviewOnly = false): Promise<boolean> {
    host.assertSource();
    let hold = inspectAccountSetupHold(host.controller);
    if (hold.kind === 'eligible') {
        if (reviewOnly) host.notice?.(translator(locale)('account.holdChanged'));
        return reviewOnly;
    }
    const t = translator(locale);
    while (hold.kind !== 'eligible') {
        const conversation = 'identity' in hold ? hold : undefined;
        const foreign = conversation && conversation.blocker.conversationId !== originalTarget;
        const next = conversation?.blocker.next;
        const goalSetup = !!host.goalSetup && !foreign;
        const command = !conversation || foreign ? undefined :
            next === 'reclaim' || next === 'role-reclaim' ? '/reclaim' :
                !goalSetup && goalRecovery(conversation) ? '/goal' :
                    next === 'inputs' ? '/inputs' : goalSetup ? undefined : '/ready';
        const label = foreign ? t('delegated.openAccountBlocker') :
            command === '/reclaim' ? '/reclaim' : command === '/goal' ? t('error.goal') :
                command === '/inputs' ? t('error.inputs') : command === '/ready' ? t('error.ready') : undefined;
        const action = await chooseUiItem(host, accountSetupHoldGuidance(hold, locale, goalSetup).join('\n'), [
            { value: 'back', label: t('input.recoveryBack') },
            ...(hold.kind === 'unavailable' ? [{ value: 'refresh', label: t('error.refreshProjectRecovery') }] : []),
            ...(label ? [{ value: 'open', label }] : []),
        ]);
        if (!action || action === 'back') return true;
        host.assertSource();
        const latest = inspectAccountSetupHold(host.controller);
        if (action === 'refresh' || !isDeepStrictEqual(hold, latest)) {
            hold = latest;
            continue;
        }
        if (foreign && conversation) await host.activate(conversation.blocker.conversationId);
        else if (command) await host.execute(command, originalTarget);
        return true;
    }
    host.notice?.(t('account.holdChanged'));
    return true;
}
