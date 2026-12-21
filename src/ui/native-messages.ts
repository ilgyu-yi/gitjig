import type { AgentSession } from '@earendil-works/pi-coding-agent';
type AgentMessage = AgentSession['messages'][number];
type ToolResultMessage = Extract<AgentMessage, { role: 'toolResult' }>;
import {
    UserMessageComponent, AssistantMessageComponent, ToolExecutionComponent, BashExecutionComponent, CustomMessageComponent,
    BranchSummaryMessageComponent, CompactionSummaryMessageComponent,
} from '@earendil-works/pi-coding-agent';
import type { ToolRenderers, TruncationResult } from '@earendil-works/pi-coding-agent';
import { Container, Text, TruncatedText, type TUI } from '@earendil-works/pi-tui';
import { uiText, type UiLocale } from './i18n.js';
// Conversation text is shown as text: terminal commands and other controls never reach the terminal. Display only.
import { displayLine, displayOutput, displayText } from './display-text.js';
import { escapeDisplayControls, escapeJsonControls } from './inspection-text.js';
import { nativeToolResultSummary } from './native-tool-result.js';
/** A display copy; the original message stays untouched for native context and history. */
function displayAssistant<T extends Extract<AgentMessage, { role: 'assistant' }>>(message: T): T {
    return {
        ...message,
        content: message.content.map(block => block.type === 'text' ? { ...block, text: displayText(block.text) }
            : block.type === 'thinking' ? { ...block, thinking: displayText(block.thinking) } : block),
        ...(typeof message.errorMessage === 'string' ? { errorMessage: displayText(message.errorMessage) } : {})
    };
}
/** A display copy of a custom message with its text content cleaned. */
function displayCustom<T extends Extract<AgentMessage, { role: 'custom' }>>(message: T): T {
    const content = message.content as unknown;
    return {
        ...message, customType: escapeDisplayControls(message.customType), content: typeof content === 'string' ? displayText(content)
            : Array.isArray(content)
                ? content.map(block => block && typeof block === 'object' && (block as { type?: unknown }).type === 'text' &&
                    typeof (block as { text?: unknown }).text === 'string'
                    ? { ...block, text: displayText((block as { text: string }).text) } : block)
                : content
    } as T;
}
const fileActions = {
    read: 'tool.read', write: 'tool.write', edit: 'tool.edit', bash: 'tool.shell', powershell: 'tool.shell',
    grep: 'tool.search', find: 'tool.find', ls: 'tool.list',
} as const;
const toolActions = {
    conversation_status: 'tool.conversationStatus',
    conversation_address: 'tool.conversationAddress',
    conversation_assign: 'tool.assign',
    conversation_acknowledge_input: 'tool.acknowledge',
    conversation_resume_assignment: 'tool.resume',
    conversation_report: 'tool.report',
    conversation_result: 'tool.result',
    conversation_integrate: 'tool.integrate',
    conversation_merge: 'tool.merge',
    conversation_publish: 'tool.publish',
    conversation_publish_contribution: 'tool.contribute',
    effect_inspect: 'tool.effectInspect',
    effect_reconcile: 'tool.effectReconcile',
    conversation_recover_assignment: 'tool.recover',
    conversation_cancel: 'tool.cancel',
    conversation_parent: 'tool.parent',
    conversation_wait: 'tool.wait',
    goal_status: 'tool.goalStatus',
    goal_progress: 'tool.goalProgress',
    goal_review: 'tool.goalReview',
} as const;
const goalReportReceipt = JSON.stringify({ recorded: true, provisional: true, completed: false });

/** Bind results to preceding call occurrences before selecting their presentation. */
function pairToolResults(messages: readonly AgentMessage[]) {
    const pending = new Map<string, number[]>();
    const results = new Map<number, ToolResultMessage>();
    const unmatched = new Set<number>();
    let ordinal = 0;
    for (const [index, message] of messages.entries()) {
        if (message.role === 'assistant') {
            for (const call of message.content) {
                if (call.type !== 'toolCall') continue;
                const calls = pending.get(call.id) ?? [];
                calls.push(ordinal++);
                pending.set(call.id, calls);
            }
        } else if (message.role === 'toolResult') {
            const call = pending.get(message.toolCallId)?.shift();
            if (call === undefined) unmatched.add(index);
            else results.set(call, message);
        }
    }
    return { results, unmatched };
}

function isGoalReportReceipt(name: string, result: ToolResultMessage | undefined) {
    if ((name !== 'goal_progress' && name !== 'goal_review') || result?.toolName !== name || result.isError !== false)
        return false;
    const [block] = result.content;
    return result.content.length === 1 && block?.type === 'text' && block.text === goalReportReceipt;
}

export interface ToolExpansion {
    get(identity: string | object): boolean | undefined;
    set(identity: string | object, expanded: boolean): void;
}
/** Mount native message components from actual native state; no stored transcript. */
export function nativeMessageGroups(messages: readonly AgentMessage[], tui: TUI, cwd: string, expanded = false, hideThinking = false,
    userText?: (message: Extract<AgentMessage, { role: 'user' }>) => string | { hostText: string } | undefined,
    customText?: (message: Extract<AgentMessage, { role: 'custom' }>) => string | undefined,
    locale: UiLocale = 'en', toolExpansion?: ToolExpansion,
    toolIdentity?: (message: AgentMessage, ordinal: number) => string | undefined): {
        content: Container;
        groups: Container[];
        hasToolDetails: boolean;
    } {
    const content = new Container();
    const groups: Container[] = [];
    const { results, unmatched } = pairToolResults(messages);
    let callOrdinal = 0;
    let hasToolDetails = false;
    for (const [index, message] of messages.entries()) {
        const group = new Container();
        groups.push(group);
        content.addChild(group);
        switch (message.role) {
            case 'system':
                // Runtime instructions remain in native context/history, outside the conversation display.
                break;
            case 'user': {
                const text = userText?.(message) ?? (typeof message.content === 'string'
                    ? message.content
                    : message.content.map(c => c.type === 'text' ? c.text : '[Image input unavailable in this profile]').join('\n'));
                group.addChild(typeof text === 'string' ? new UserMessageComponent(displayText(text)) : new Text(text.hostText, 0, 0));
                break;
            }
            case 'assistant': {
                hasToolDetails ||= message.content.some(block => block.type === 'thinking' && !!block.thinking.trim());
                group.addChild(new AssistantMessageComponent(displayAssistant(message), hideThinking && !expanded, undefined,
                    uiText(locale, 'tool.thinkingFolded')));
                for (const [ordinal, call] of message.content.entries())
                    if (call.type === 'toolCall') {
                        const action = Object.hasOwn(toolActions, call.name) ? toolActions[call.name as keyof typeof toolActions] : undefined;
                        const fileAction = Object.hasOwn(fileActions, call.name) ? fileActions[call.name as keyof typeof fileActions] : undefined;
                        const identity = toolIdentity?.(message, ordinal) ?? call;
                        const callExpanded = toolExpansion?.get(identity) ?? toolExpansion?.get(call) ?? expanded;
                        const result = results.get(callOrdinal++);
                        const receipt = isGoalReportReceipt(call.name, result);
                        hasToolDetails = true;
                        const presentation: ToolRenderers = {
                            renderShell: 'self',
                            renderCall: (args, theme, context) => {
                                toolExpansion?.set(identity, context.expanded);
                                const name = escapeDisplayControls(call.name);
                                const title = action || fileAction ? uiText(locale, (action ?? fileAction)!) : name;
                                const summary = receipt && !context.isPartial && !context.isError
                                    ? title + ' · ' + uiText(locale, 'tool.goalReportRecorded') : title;
                                if (context.expanded)
                                    return new Text(theme.fg('toolTitle', theme.bold('▾ ' + name)) + '\n\n' +
                                        escapeJsonControls(JSON.stringify(args, null, 2) ?? 'undefined'),
                                        0, 0);
                                const argument = fileAction && args && typeof args === 'object'
                                    ? (args as Record<string, unknown>)[call.name === 'bash' || call.name === 'powershell' ? 'command' : 'path'] : undefined;
                                const lines = typeof argument === 'string' ? argument.split(/\r?\n/u, 2) : [];
                                const detail = lines.length ? escapeDisplayControls(lines[0]!).trim() + (lines.length > 1 ? ' …' : '') : '';
                                return new TruncatedText(theme.fg(context.isError ? 'error' : 'toolTitle', theme.bold('▸ ' + summary +
                                    (context.isError ? ' · ' + uiText(locale, 'tool.failed') : '') + (detail ? ' · ' + detail : ''))),
                                    0, 0);
                            },
                        };
                        const resultSummary = action ? nativeToolResultSummary(call, result, locale) : undefined;
                        const foldedResult = receipt || resultSummary !== undefined || fileAction &&
                            result?.toolName === call.name && result.isError === false && result.content.every(block => block.type === 'text');
                        if (foldedResult)
                            presentation.renderResult = ({ content }, options, theme, context) => {
                                if (!options.expanded && !options.isPartial && !context.isError)
                                    return resultSummary === undefined ? new Container() : new TruncatedText(theme.fg('toolOutput', resultSummary), 0, 0);
                                const text = content.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n');
                                return new Text(theme.fg(context.isError ? 'error' : 'toolOutput', displayText(text)), 0, 0);
                            };
                        const component = new ToolExecutionComponent(call.name, call.id, call.arguments,
                            { showImages: false }, presentation, tui, cwd);
                        component.setArgsComplete();
                        component.setExpanded(callExpanded);
                        if (result)
                            component.updateResult({ ...result });
                        group.addChild(component);
                    }
                break;
            }
            case 'toolResult': {
                // Rendering repeated IDs is separate from proof joins. Match only an
                // actual preceding call; no host execution or semantic certification.
                if (unmatched.has(index))
                    group.addChild(new Text(`Unmatched native tool result ${escapeDisplayControls(message.toolCallId)}`, 0, 0));
                break;
            }
            case 'bashExecution': {
                hasToolDetails = true;
                // Display copies only; the recorded command and output stay unchanged.
                const component = new BashExecutionComponent(displayText(message.command), tui, message.excludeFromContext);
                component.appendOutput(displayOutput(message.output));
                // Pi's history renderer passes this marker when only the truncated excerpt survives.
                const truncation = message.truncated ? { truncated: true } as TruncationResult : undefined;
                component.setComplete(message.exitCode, message.cancelled, truncation,
                    message.fullOutputPath && escapeDisplayControls(message.fullOutputPath),
                    message.fullOutputError && displayLine(message.fullOutputError));
                component.setExpanded(expanded);
                group.addChild(component);
                break;
            }
            case 'custom':
                if (message.display) {
                    // customText returns plain catalogue text with recorded identities; clean it as well.
                    const text = customText?.(message);
                    group.addChild(text === undefined ? new CustomMessageComponent(displayCustom(message)) : new Text(displayText(text), 0, 0));
                }
                break;
            case 'branchSummary':
            case 'compactionSummary': {
                hasToolDetails = true;
                const component = message.role === 'branchSummary'
                    ? new BranchSummaryMessageComponent({ ...message, summary: displayText(message.summary) })
                    : new CompactionSummaryMessageComponent({ ...message, summary: displayText(message.summary) });
                component.setExpanded(expanded);
                group.addChild(component);
                break;
            }
            default: group.addChild(new Text('Native message type unavailable in this presentation profile', 0, 0));
        }
    }
    return { content, groups, hasToolDetails };
}
