import * as ai from 'ai';
import * as mocks from 'ai/test';
import { tracingChannel } from 'node:diagnostics_channel';
import { withRetryClock } from './retry.mjs';

const opt = value => value ?? null;

async function telemetryReference(input) {
  const behavior = input.behavior ?? 'ok';
  const callId = input.callId ?? 'call_fixed';
  const events = [];
  let failed = false;
  const run = async () => {
    const diagnostics = tracingChannel(ai.AI_SDK_TELEMETRY_TRACING_CHANNEL);
    const record = (context, phase) => {
      const event = context.event;
      events.push(['trace', context.type, phase, opt(event?.stepNumber), opt(event?.callId),
        opt(event?.operationId), opt(event?.provider), opt(event?.modelId)]);
    };
    const hooks = {
      start: context => record(context, 'start'),
      asyncEnd: context => record(context, 'finish'),
    };
    diagnostics.subscribe(hooks);
    try {
      let calls = 0;
      const model = new mocks.MockLanguageModelV4({
        provider: 'openai.chat', modelId: 'demo',
        doGenerate: async options => {
          if (behavior === 'abort') options.abortSignal?.throwIfAborted();
          if (behavior === 'error') throw new ai.APICallError({ message: 'boom', statusCode: 500, isRetryable: true });
          if (behavior === 'invalid') throw new Error('boom');
          if (behavior === 'retry' && calls++ === 0) {
            throw new ai.APICallError({ message: 'boom', statusCode: 500, isRetryable: true });
          }
          const hasResult = options.prompt.some(message => message.role === 'tool');
          if ((behavior === 'tool' || behavior === 'tool-error') && !hasResult) {
            return {
              content: [{ type: 'tool-call', toolCallId: 'c', toolName: 't', input: '{}' }],
              finishReason: { unified: 'tool-calls' }, warnings: [],
              usage: { inputTokens: { total: 2 }, outputTokens: { total: 1 } },
            };
          }
          return {
            content: [{ type: 'text', text: 'done' }],
            finishReason: { unified: 'stop' }, warnings: [],
            usage: { inputTokens: { total: 2 }, outputTokens: { total: 1 } },
          };
        },
      });
      await ai.generateText({
        model, prompt: 'hi', maxRetries: input.maxRetries ?? 0,
        stopWhen: ai.stepCountIs(input.limit ?? 20),
        _internal: { generateCallId: () => callId },
        ...(behavior === 'abort' && { abortSignal: AbortSignal.abort() }),
        tools: {
          t: {
            type: 'function', description: '', inputSchema: ai.jsonSchema({ type: 'object' }),
            execute: async () => {
              if (behavior === 'tool-error') throw new Error('tool failed');
              return '42';
            },
          },
        },
        ...(input.observe !== false && {
          onStepEnd: step => events.push(['observe', step.stepNumber, step.finishReason,
            opt(step.usage.inputTokens), opt(step.usage.outputTokens), step.toolCalls.length]),
        }),
      });
    } catch {
      failed = true;
    } finally {
      diagnostics.unsubscribe(hooks);
    }
  };
  if (behavior === 'retry') await withRetryClock(Date.parse('2026-01-01T00:00:00Z'), run);
  else await run();
  return { events, failed };
}

function telemetryCases() {
  const base = { kind: 'telemetry', callId: 'call_fixed' };
  return [
    { ...base, behavior: 'ok', observe: true, limit: 1 },
    { ...base, behavior: 'ok', observe: false, limit: 1 },
    { ...base, behavior: 'tool', observe: true, limit: 2 },
    { ...base, behavior: 'tool', observe: false, limit: 1 },
    { ...base, behavior: 'tool-error', observe: true, limit: 2 },
    { ...base, behavior: 'error', observe: true, limit: 1 },
    { ...base, behavior: 'invalid', observe: true, limit: 1 },
    { ...base, behavior: 'abort', observe: true, limit: 1 },
    { ...base, behavior: 'abort', observe: false, limit: 2 },
  ];
}

export async function testServiceGaps(compare, compareAsync) {
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await compareAsync('service-gap', telemetryCases(), telemetryReference);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}
