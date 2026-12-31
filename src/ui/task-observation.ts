import type { Controller } from '../controller/controller.js';
import type { ConversationProgress } from '../controller/conversation-progress.js';
import type { ConversationView } from '../controller/interaction-types.js';
import { ControllerError } from '../controller/types.js';
import type { UiLocale } from './i18n.js';
import { currentOrdinaryWaitFailures, ordinaryDelegatedFailureText } from './recorded-delegated-result.js';
import { observeRecovery } from './recovery-navigation.js';
import { activeOrdinaryWaitBranches, isActiveTaskConversation, resumedWork, taskPresentation, type ManagedResume, type TaskPresentation } from './task-presentation.js';

type TaskReader = Pick<Controller,
    'listConversations' | 'conversationGoal' | 'getNativeHandle' | 'hasLiveChangeOperation' |
    'inspectChangeActivity' | 'inspectConversationWait' | 'inspectConversationProgress' |
    'inspectConversationInputStatus' | 'inspectConversationChangePreparation' | 'inspectRecordedDelegatedResults'
>;

export interface InputObservation {
    activeInputId: string | undefined;
    previewInputId: string | undefined;
    pending: ReturnType<TaskReader['inspectConversationInputStatus']>;
}

interface TaskDisplay {
    localeFor(id: string): UiLocale;
    isSelected(id: string): boolean;
    managed(id: string): boolean;
    resume(id: string): ManagedResume | undefined;
    inputState(id: string): {
        manualPending: boolean;
        startingInputId?: string | undefined;
        recentAcceptedInputId?: string;
    } | undefined;
    navigatorRequestLabel(view: ConversationView, locale: UiLocale, progress: () => ConversationProgress | undefined): string | undefined;
}

/** Capture once while the controller owns the submitted resume. An unrelated
 * linked resource must never acquire progress or a result from another work. */
export function captureManagedResume(controller: Pick<Controller, 'inspectConversationChangeOperation' |
    'isOrdinaryOwnerWork' | 'conversationChange' | 'inspectWork'>, view: ConversationView, changeId: string): ManagedResume | undefined {
    const { conversationId, workId, projectId, generation, directionRevision } = view;
    if (workId === changeId || controller.inspectConversationChangeOperation(conversationId)?.workId !== changeId) return;
    if (workId !== null) {
        if (!controller.isOrdinaryOwnerWork(conversationId, workId) || controller.conversationChange(conversationId).workId !== changeId) return;
        const work = controller.inspectWork(changeId);
        const source = work.source as { conversation: string; origin: { kind: string; conversationId: string } };
        if (work.projectId !== projectId || source.conversation !== conversationId ||
            source.origin.kind !== 'owner-conversation-change' || source.origin.conversationId !== conversationId) return;
    }
    return { conversationId, workId, projectId, generation, directionRevision, changeId };
}

export function readConversationGoal(controller: Pick<Controller, 'conversationGoal'>, id: string) {
    try {
        return { goal: controller.conversationGoal(id), unavailable: false };
    } catch (error) {
        if (!(error instanceof ControllerError) || error.code !== 'GOAL_RECORD_UNAVAILABLE') throw error;
        return { goal: null, unavailable: true };
    }
}

// Absence is also a sample. A second pane or locale must see the same result in this pass.
function sampleById<T>(read: (id: string) => T) {
    const samples = new Map<string, { value: T }>();
    return (id: string): T => {
        const previous = samples.get(id);
        if (previous) return previous.value;
        const value = read(id);
        samples.set(id, { value });
        return value;
    };
}

function indexRoster(roster: readonly ConversationView[]) {
    const byId = new Map<string, ConversationView>();
    const children = new Map<string, ConversationView[]>(), roles = new Map<string, ConversationView[]>();
    const activeRoleWorks = new Set<string>();
    function append(index: Map<string, ConversationView[]>, key: string, view: ConversationView) {
        const group = index.get(key);
        if (group) group.push(view);
        else index.set(key, [view]);
    }
    for (const view of roster) {
        byId.set(view.conversationId, view);
        if (view.archived || view.deleted) continue;
        if (view.parentId) append(children, view.parentId, view);
        if (view.workId && view.role) {
            append(roles, view.workId, view);
            if (isActiveTaskConversation(view)) activeRoleWorks.add(view.workId);
        }
    }
    return { byId, children, roles, activeRoleWorks };
}

/** One display pass across panes and the navigator. Actions must read current state independently. */
export function observeConversationTasks(controller: TaskReader, display: TaskDisplay, settledConversation?: string) {
    const roster = controller.listConversations();
    const { byId, children, roles, activeRoleWorks } = indexRoster(roster);
    const activity = sampleById(id => controller.inspectChangeActivity(id));
    const liveWork = sampleById(id => controller.hasLiveChangeOperation(id));
    const goals = sampleById(id => readConversationGoal(controller, id));
    const stages = sampleById(id => controller.inspectConversationProgress(id));
    const preparations = sampleById(id => controller.inspectConversationChangePreparation(id));
    const results = sampleById(id => observeRecovery(() => controller.inspectRecordedDelegatedResults(id)));
    const waits = new Map<string, ReturnType<TaskReader['inspectConversationWait']>>();
    const pendingInputs = new Map<string, InputObservation>();
    const summaries = new Map<string, TaskPresentation>();

    const change = (workId: string | null) => workId ? activity(workId) : undefined;
    const goalStatus = (view: ConversationView) => goals(view.conversationId);
    const recorded = (view: ConversationView) => results(view.conversationId);

    function readWait(id: string) {
        if (!waits.has(id)) waits.set(id, controller.inspectConversationWait(id));
        return waits.get(id);
    }

    function activeChildWorks(view: ConversationView) {
        const live = new Set<string>();
        for (const child of children.get(view.conversationId) ?? []) {
            if (child.state !== 'IDLE' || child.role || !child.workId || child.workId === view.workId) continue;
            if (liveWork(child.workId) || activeRoleWorks.has(child.workId)) live.add(child.workId);
        }
        return live;
    }

    // A recorded stage remains visible after its last operation has settled.
    function hasLiveChange(view: ConversationView) {
        return !!view.workId && liveWork(view.workId) || activeChildWorks(view).size > 0;
    }

    function progress(view: ConversationView) {
        if (view.state !== 'QUEUED' && view.state !== 'RUNNING' || display.inputState(view.conversationId)?.manualPending) return;
        return stages(view.conversationId);
    }

    function inputs(view: ConversationView): InputObservation {
        const id = view.conversationId;
        const prior = pendingInputs.get(id);
        if (prior) return prior;
        const cache = display.inputState(id);
        const activeInputId = progress(view)?.initialInputId ?? cache?.startingInputId;
        const previewInputId = cache?.recentAcceptedInputId ?? activeInputId;
        const pending = controller.inspectConversationInputStatus(id, activeInputId, previewInputId);
        const observation = { activeInputId, previewInputId, pending };
        pendingInputs.set(id, observation);
        return observation;
    }

    function summary(view: ConversationView, locale = display.localeFor(view.conversationId)) {
        const id = view.conversationId, key = id + ':' + locale;
        const prior = summaries.get(key);
        if (prior) return prior;

        const resume = id !== settledConversation ? display.resume(id) : undefined;
        const workId = resumedWork(view, resume) ?? view.workId;
        const related = new Map<string, ConversationView>();
        for (const child of children.get(id) ?? []) related.set(child.conversationId, child);
        for (const role of roles.get(workId ?? '') ?? []) related.set(role.conversationId, role);

        const wait = view.state === 'WAITING' ? readWait(id) : waits.get(id);
        const delegated = wait ? recorded(view) : undefined;
        const failure = wait ? currentOrdinaryWaitFailures(delegated, wait)[0] : undefined;
        const activeRelated = activeChildWorks(view);
        for (const active of activeOrdinaryWaitBranches(wait, byId, readWait, liveWork))
            activeRelated.add(active);
        const waitActivities = [];
        for (const target of wait?.targets ?? []) {
            const other = byId.get(target.conversationId);
            if (other) related.set(other.conversationId, other);
            for (const role of roles.get(target.workId ?? '') ?? []) related.set(role.conversationId, role);
            const targetActivity = change(target.workId);
            if (targetActivity) waitActivities.push(targetActivity);
        }

        const navigatorRequestLabel = display.navigatorRequestLabel(view, locale, () => progress(view));
        const managedPreparation = preparations(id);
        const goal = goalStatus(view).goal;
        const result = taskPresentation({
            view, roster: [...related.values()], changeActivity: change(workId), goal,
            pendingGoalInput: goal?.state === 'WAITING_INPUT' && view.state === 'IDLE' ? inputs(view).pending : undefined,
            wait, resume, waitActivities, activeChildWorks: activeRelated,
            managedPending: id !== settledConversation && display.managed(id),
            managedPreparation, showResultShortcut: display.isSelected(id), navigatorRequestLabel,
            ordinaryWaitFailureLabel: failure ? ordinaryDelegatedFailureText(failure, locale) : undefined,
            recordedDelegatedResults: delegated, roleNative: cid => controller.getNativeHandle(cid), locale,
        });
        summaries.set(key, result);
        return result;
    }

    return {
        roster, change, goalStatus, progress, inputs, summary, hasLiveChange, recorded,
        wait: (view: ConversationView) => waits.get(view.conversationId),
    };
}
