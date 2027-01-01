import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/compat';
import { settledRoot, scriptedWorkflowContextWindow, withAssignedReports } from './effect-fixture.mjs';
import { toolReceipt } from './assignment-steps-fixture.mjs';
import { withPublicationProject } from './publication-runtime-fixture.mjs';

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

test('publication judgment in a delegated project sees the original owner text', { timeout: 180_000 }, () =>
    withPublicationProject({ bootstrap: true }, async ({ c, server, source, targetId }) => {
        let sawOwnerRaw = false, judgmentCount = 0;
        const turns = new Map(), model = withAssignedReports({
            provider: 'publication-nested-fixture', modelId: 'fixture', definition: {
                api: 'publication-nested-api', apiKey: 'fixture-only', baseUrl: 'http://unused.invalid', models: [{
                    id: 'fixture',
                    name: 'fixture',
                    reasoning: false,
                    input: ['text'],
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                    contextWindow: scriptedWorkflowContextWindow,
                    maxTokens: 20000
                }], streamSimple(m, context) {
                    const first = context.messages.find(m => m.role === 'user'),
                        text = first.content.filter(x => x.type === 'text').map(x => x.text).join(''),
                        role = text.match(/assigned (\w+) task/)?.[1],
                        turn = turns.get(text) ?? 0;
                    turns.set(text, turn + 1);
                    let tool, result;
                    if (role) {
                        const b = JSON.parse(text.split('\n')[1]);
                        judgmentCount++;
                        sawOwnerRaw = b.context.originalSourceChain.some(s => s.origin.kind.startsWith('owner-') && s.raw.includes('OWNER_ROOT_CONSTRAINT_917'));
                        result = JSON.stringify({
                            version: 1,
                            summary: 'Inspect actual owner constraints, agent assignment and final scoped payload',
                            findings: [],
                            assessedScope: b.requiredScope,
                            decisions: [],
                            inputDecisions: b.context.sourceInputChain.filter(i => i.data.effectHold).map(i => ({
                                inputId: i.input_id,
                                directionRevision: i.revision,
                                impact: 'explanation',
                                reason: 'Actual child instructions preserve the supplied owner constraints',
                                requirementIds: ['publication-intent']
                            })),
                            payloadDecision: {
                                payloadHash: b.context.payloadHash,
                                sourceFingerprint: b.context.sourceFingerprint,
                                verdict: sawOwnerRaw ? 'fit' : 'needs-owner-scope',
                                reason: sawOwnerRaw ? 'Exact original owner raw constraint is actually supplied' : 'Root source is unavailable'
                            }
                        });
                    }
                    else if (text.includes('OWNER_ROOT_CONSTRAINT_917')) {
                        if (turn === 0) tool = {
                            name: 'conversation_assign',
                            arguments: {
                                projectId: 'P',
                                instructions: 'Create a limited unreviewed bootstrap issue; retain all original owner constraints',
                                operation: 'investigate',
                                resultDependency: true
                            }
                        }; else if (turn === 1) tool = { name: 'conversation_wait', arguments: { resultHandles: [toolReceipt(context, 'conversation_assign').assignmentId] } }; else result = 'Original owner task has the retained child result';
                    }
                    else {
                        if (turn === 0) tool = {
                            name: 'conversation_publish',
                            arguments: {
                                targetId,
                                action: {
                                    kind: 'create-issue',
                                    title: 'Nested unreviewed bootstrap',
                                    body: 'Limited bootstrap; does not claim code review or landing'
                                }
                            }
                        }; else if (turn === 1) tool = { name: 'conversation_wait', arguments: { resultHandles: [toolReceipt(context, 'conversation_publish').assignmentId] } }; else result = 'Nested publication actual result retained';
                    }
                    const stream = createAssistantMessageEventStream();
                    queueMicrotask(() => {
                        const msg = {
                            role: 'assistant',
                            content: tool ? [{ type: 'toolCall', id: 'tool-' + turn, name: tool.name, arguments: tool.arguments }] : [{ type: 'text', text: result }],
                            api: m.api,
                            provider: m.provider,
                            model: m.id,
                            usage,
                            stopReason: tool ? 'toolUse' : 'stop',
                            timestamp: Date.now()
                        };
                        stream.push({ type: 'done', reason: msg.stopReason, message: msg });
                        stream.end(msg);
                    });
                    return stream;
                }
            }
        });
        const p = c.createConversation();
        await c.queueConversationInput({
            conversationId: p.conversationId,
            expectedGeneration: 0,
            text: 'OWNER_ROOT_CONSTRAINT_917: delegate the bootstrap issue, preserve the explicit unreviewed status and never claim landing',
            mode: 'idle'
        });
        const initial = await c.runConversation({ conversationId: p.conversationId, model });
        assert.equal(initial.status, 'waiting');
        await c.ordinaryCore.drain();
        assert.ok(settledRoot(c, p.conversationId, initial.workId, 2), 'The parent must settle after the child reports.');
        assert.equal(sawOwnerRaw, true);
        assert.equal(judgmentCount, 1);
        assert.equal(server.rows.length, 1);
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_operations').n, 1);
        assert.equal(c.store.one('SELECT COUNT(*) AS n FROM effect_delegations').n, 1);
        assert.equal(await fs.readFile(path.join(source, 'source.txt'), 'utf8'), 'ordinary investigation input');
    }));
