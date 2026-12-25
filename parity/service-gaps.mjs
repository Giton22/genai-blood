import assert from 'node:assert/strict';
import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createXai } from '../bridge/node_modules/@ai-sdk/xai/dist/index.js';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGateway, GatewayError } from '@ai-sdk/gateway';
import { Experimental_DecisionMockModelV4, Experimental_ExtractionMockModelV4, MockEmbeddingModelV4, MockRerankingModelV4, MockSpeechModelV4, MockTranscriptionModelV4 } from 'ai/test';
import { tracingChannel } from 'node:diagnostics_channel';
import { withRetryClock } from './retry.mjs';
import { accountCases, accountReference, projectWebhook, webhookCases, webhookClockCases, webhookClockReference, webhookReference } from './account-jobs.mjs';
import { providerResultsCases, providerResultsReference } from './batch-results.mjs';
import { providerStartCases, providerStartReference } from './provider-batches.mjs';
import { gatewayLogin, numberTexts, oidcToken, plain, problem, withOidc, batchJobCases, batchJobReference, projectJob, videoJobCases, videoJobReference } from './provider-jobs.mjs';

const opt = value => value ?? null;

const telemetryModels = {
  chat: fetch => createOpenAI({ apiKey: 'test', fetch }).chat('demo'),
  responses: fetch => createOpenAI({ apiKey: 'test', fetch }).responses('demo'),
  anthropic: fetch => createAnthropic({ apiKey: 'test', fetch })('demo'),
  google: fetch => createGoogle({ apiKey: 'test', fetch })('demo'),
  compatible: fetch => createOpenAICompatible({
    name: 'compatible', apiKey: 'test', baseURL: 'https://example.test/v1', fetch,
  })('demo'),
};

async function recordSpans(run) {
  const events = [];
  const diagnostics = tracingChannel(ai.AI_SDK_TELEMETRY_TRACING_CHANNEL);
  const record = (context, phase) => {
    const { stepNumber, callId, operationId, provider, modelId, toolCall } = context.event;
    events.push(['trace', context.type, phase, opt(stepNumber), opt(callId), opt(operationId),
      opt(provider), opt(modelId), phase === 'finish' && context.error !== undefined,
      opt(toolCall?.toolCallId), opt(toolCall?.toolName)]);
  };
  const hooks = {
    start: context => record(context, 'start'),
    asyncEnd: context => record(context, 'finish'),
  };
  diagnostics.subscribe(hooks);
  let failed = false;
  try {
    await run(events);
  } catch {
    failed = true;
  } finally {
    // Stream spans end when their completion promises settle.
    for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
    diagnostics.unsubscribe(hooks);
  }
  return { events, failed };
}

// Parallel tools start and end in any order. Their rows are compared as a set per phase.
const projectTelemetry = value => ({ ...value, events: value.events.reduce((rows, row) => {
  const last = rows.at(-1);
  if (row[1] === 'executeTool' && last?.[0]?.[1] === 'executeTool' && last[0][2] === row[2]) {
    last.push(row);
    last.sort((a, b) => a[9] < b[9] ? -1 : 1);
  } else rows.push(row[1] === 'executeTool' ? [row] : row);
  return rows;
}, []) });

// The operations without steps have one span for all their attempts.
async function spanReference(input) {
  const fail = () => { throw new ai.APICallError({ message: 'busy', url: 'mock', requestBodyValues: {},
    statusCode: 500, isRetryable: true }); };
  let attempts = 0;
  const attempt = reply => { if (attempts++ < input.failures) fail(); return reply; };
  const common = { maxRetries: input.maxRetries, _internal: { generateCallId: () => 'call_fixed' } };
  const ids = { provider: 'mock', modelId: 'demo' };
  const run = {
    embed: () => ai.embed({ ...common, value: 'a', model: new MockEmbeddingModelV4({ ...ids,
      doEmbed: async () => attempt({ embeddings: input.empty ? [] : [[0.5]], warnings: [] }) }) }),
    embedMany: () => ai.embedMany({ ...common, values: input.values, model: new MockEmbeddingModelV4({ ...ids,
      maxEmbeddingsPerCall: 2, supportsParallelCalls: false,
      doEmbed: async ({ values }) => attempt({ embeddings: input.empty ? [] : values.map(() => [0.5]), warnings: [] }) }) }),
    rerank: () => ai.rerank({ ...common, query: 'q', documents: input.values, model: new MockRerankingModelV4({ ...ids,
      doRerank: async () => attempt({ ranking: [{ index: input.empty ? 9 : 0, relevanceScore: 0.5 }], warnings: [] }) }) }),
    generateSpeech: () => ai.generateSpeech({ ...common, text: 'hi', model: new MockSpeechModelV4({ ...ids,
      doGenerate: async () => attempt({ audio: new Uint8Array(input.empty ? [] : [1, 2, 3]), warnings: [],
        response: { timestamp: new Date(0), modelId: 'demo', headers: {} } }) }) }),
    transcribe: () => ai.transcribe({ ...common, audio: new Uint8Array([1, 2, 3]), model: new MockTranscriptionModelV4({ ...ids,
      doGenerate: async () => attempt({ text: input.empty ? '' : 'hi', segments: [], language: 'en', durationInSeconds: 1,
        warnings: [], response: { timestamp: new Date(0), modelId: 'demo', headers: {} } }) }) }),
    ...Object.fromEntries(['decide', 'evaluate'].map(name => [`experimental_${name}`, () => ai[`experimental_${name}`]({ ...common, state: 's',
      questions: { q: { type: 'boolean', instructions: 'i' } }, model: new Experimental_DecisionMockModelV4({ ...ids,
        doDecide: async () => attempt({ answers: input.empty ? {} : { q: { type: 'boolean', probability: 1 } }, warnings: [] }) }) })])),
    experimental_extract: () => ai.experimental_extract({ ...common, state: 's', fields: { q: { type: 'text' } },
      model: new Experimental_ExtractionMockModelV4({ ...ids,
        doExtract: async () => attempt({ answers: input.empty ? {} : { q: { type: 'text', value: 'a' } }, warnings: [] }) }) }),
  };
  let value;
  await withRetryClock(0, async () => { value = await recordSpans(run[input.operation]); });
  return value;
}

function spanCases() {
  const cases = [];
  for (const operation of ['embed', 'embedMany', 'rerank']) {
    for (const [failures, maxRetries] of [[0, 0], [0, 2], [1, 1], [2, 2], [1, 0], [3, 2]]) {
      for (const empty of [false, true]) {
        for (const values of operation === 'embed' ? [['a']] : [[], ['a'], ['a', 'b', 'c']]) {
          cases.push({ kind: 'span', operation, failures, maxRetries, empty, values });
        }
      }
    }
  }
  // The Backend host retries by itself. The span surrounds the complete operation.
  for (const operation of ['generateSpeech', 'transcribe', 'experimental_decide', 'experimental_evaluate', 'experimental_extract']) {
    for (const failures of [0, 1]) {
      for (const empty of [false, true]) cases.push({ kind: 'span', operation, failures, maxRetries: 0, empty, values: [] });
    }
  }
  return cases;
}

// Both sides receive the same HTTP replies. Aborting happens inside the named callback.
async function telemetryReference(input) {
  const abort = new AbortController();
  if (input.abort === 'start') abort.abort();
  let replies = 0;
  const fetch = async (_url, init) => {
    init.signal?.throwIfAborted();
    const reply = input.replies[replies++];
    if (input.abort === 'request') abort.abort();
    return new Response(reply.body, { status: reply.status, headers: {
      'content-type': input.stream && reply.status === 200 ? 'text/event-stream' : 'application/json' } });
  };
  let value;
  await withRetryClock(Date.parse('2026-01-01T00:00:00Z'), async () => {
    value = await recordSpans(async events => {
      const settings = {
        model: telemetryModels[input.provider](fetch), ...(input.messages ? { messages: input.messages } : { prompt: 'hi' }),
        maxRetries: input.maxRetries ?? 0,
        stopWhen: ai.isStepCount(input.limit ?? 20), abortSignal: abort.signal, toolCallConcurrency: input.concurrency ?? 1,
        _internal: { generateCallId: () => 'call_fixed' },
        ...(input.streamRetries && { streamRetries: input.streamRetries }),
        tools: { t: ai.tool({
          inputSchema: ai.jsonSchema({ type: 'object' }),
          execute: async () => {
            if (input.abort === 'tool') abort.abort();
            if (input.toolError) throw new Error('tool failed');
            return '42';
          },
        }) },
        onStepEnd: step => { events.push(['observe', step.stepNumber, step.finishReason,
          opt(step.usage.inputTokens), opt(step.usage.outputTokens), step.toolCalls.length]); },
      };
      if (input.stream) {
        const result = ai.streamText({ ...settings, onError: () => {} });
        await result.consumeStream({ onError: () => {} });
        await result.finishReason;
      } else await ai.generateText(settings);
    });
  });
  return value;
}

const telemetryUsage = { prompt_tokens: 2, completion_tokens: 1 };
const chatReply = message => ({ status: 200, body: JSON.stringify({
  choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: telemetryUsage }) });
const chatCall = (id, name = 't') => ({ id, type: 'function', function: { name, arguments: '{}' } });
const sse = rows => ({ status: 200, body: rows.map(row => `data: ${JSON.stringify(row)}\n\n`).join('') + 'data: [DONE]\n\n' });
const chatStream = (delta, finish) => sse([
  { choices: [{ index: 0, delta }] },
  { choices: [{ index: 0, delta: {}, finish_reason: finish }] },
  { choices: [], usage: telemetryUsage },
]);
const refusal = { status: 400, body: JSON.stringify({ error: { message: 'bad', type: 'invalid_request_error' } }) };
const overload = { status: 500, body: JSON.stringify({ error: { message: 'busy', type: 'server_error' } }) };

const providerReplies = {
  responses: [
    { status: 200, body: JSON.stringify({ id: 'r', created_at: 1, model: 'demo', status: 'completed',
      output: [{ type: 'message', id: 'm', role: 'assistant', status: 'completed',
        content: [{ type: 'output_text', text: 'done', annotations: [] }] }],
      usage: { input_tokens: 2, output_tokens: 1 } }) },
    sse([
      { type: 'response.created', response: { id: 'r', created_at: 1, model: 'demo' } },
      { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm' } },
      { type: 'response.output_text.delta', item_id: 'm', output_index: 0, content_index: 0, delta: 'done' },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm' } },
      { type: 'response.completed', response: { usage: { input_tokens: 2, output_tokens: 1 } } },
    ]),
  ],
  anthropic: [
    { status: 200, body: JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'demo',
      content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn', stop_sequence: null,
      usage: { input_tokens: 2, output_tokens: 1 } }) },
    sse([
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'demo', content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 2, output_tokens: 0 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]),
  ],
  google: [
    { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'done' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 } }) },
    sse([{ candidates: [{ content: { parts: [{ text: 'done' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 } }]),
  ],
  compatible: [chatReply({ content: 'done' }), chatStream({ content: 'done' }, 'stop')],
};

// Tool calls with approval answers in the prompt run before the first step.
function approvedMessages(ids, denied = [], missing = []) {
  return [{ role: 'user', content: 'hi' },
    { role: 'assistant', content: [...ids, ...denied, ...missing].flatMap(id => [
      { type: 'tool-call', toolCallId: id, toolName: 't', input: {} },
      ...(missing.includes(id) ? [] : [{ type: 'tool-approval-request', approvalId: `ask-${id}`, toolCallId: id }])]) },
    { role: 'tool', content: [...ids, ...denied].map(id => (
      { type: 'tool-approval-response', approvalId: `ask-${id}`, approved: !denied.includes(id) })) }];
}

function telemetryCases() {
  const cases = [];
  for (const stream of [false, true]) {
    const text = stream ? chatStream({ content: 'done' }, 'stop') : chatReply({ content: 'done' });
    const calls = (...items) => stream
      ? chatStream({ tool_calls: items.map((item, index) => ({ index, ...item })) }, 'tool_calls')
      : chatReply({ content: null, tool_calls: items });
    const once = calls(chatCall('a'));
    const add = (replies, fields = {}) => cases.push({ kind: 'telemetry', provider: 'chat', stream, replies, ...fields });
    add([text]);
    add([text], { limit: 1 });
    add([once, text]);
    add([once, text], { limit: 1 });
    add([once, text], { toolError: true });
    add([calls(chatCall('a'), chatCall('b')), text]);
    add([calls(chatCall('a'), chatCall('b')), text], { toolError: true });
    add([once, calls(chatCall('b')), text]);
    add([overload, text], { maxRetries: 1 });
    add([overload, overload, text], { maxRetries: 2 });
    add([once, overload, text], { maxRetries: 2 });
    add([overload, once, overload, text], { maxRetries: 1 });
    add([calls(chatCall('a'), chatCall('b')), text], { concurrency: 2 });
    add([calls(chatCall('a'), chatCall('b'), chatCall('c')), text], { concurrency: 3, toolError: true });
    for (const concurrency of [1, 2]) {
      const messages = approvedMessages(['a', 'b']);
      add([text], { messages, concurrency });
      add([text], { messages, concurrency, toolError: true });
      add([calls(chatCall('c')), text], { messages, concurrency });
      add([overload, text], { messages, concurrency, maxRetries: 1 });
    }
    add([text], { messages: approvedMessages(['a'], ['b']) });
    add([text], { messages: approvedMessages([], ['b']) });
    if (!stream) {
      add([refusal], { messages: approvedMessages(['a']) });
      add([text], { messages: approvedMessages(['a']), abort: 'start' });
      add([text], { messages: approvedMessages(['a']), abort: 'tool' });
      add([text], { messages: approvedMessages(['a'], [], ['b']) });
    }
    for (const [provider, replies] of Object.entries(providerReplies)) {
      add([replies[stream ? 1 : 0]], { provider });
      add([overload, replies[stream ? 1 : 0]], { provider, maxRetries: 1 });
    }
    if (stream) {
      const partial = sse([{ choices: [{ index: 0, delta: { content: 'do' } }] },
        { error: { message: 'busy', type: 'server_error', code: null, param: null } }]);
      const early = sse([{ error: { message: 'busy', type: 'server_error', code: null, param: null } }]);
      add([partial, text], { streamRetries: 1 });
      add([partial, overload, text], { streamRetries: 1, maxRetries: 1 });
      add([early, text], { maxRetries: 1 });
      // The SDK never ends the step span of a stream whose request fails or aborts.
      // Blood ends it, so those runs have no comparison here.
      continue;
    }
    add([{ status: 200, body: '{' }]);
    add([refusal]);
    add([overload, text]);
    add([overload, overload, overload], { maxRetries: 2 });
    add([overload, refusal], { maxRetries: 2 });
    add([once, refusal], { maxRetries: 2 });
    add([text], { abort: 'start' });
    add([text], { abort: 'start', limit: 1 });
    add([overload, text], { abort: 'request', maxRetries: 2 });
    add([once, text], { abort: 'tool' });
    add([once, text], { abort: 'tool', toolError: true });
  }
  return cases;
}

const headerLines = lines => Object.fromEntries(lines.map(line => {
  const at = line.indexOf(':');
  return [line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()];
}));

// The text of every number in a JSON body, which JSON.parse would hide: 3.0 is not what the SDK sends for 3.

// A text request names the client in its body, which the cause of a failure repeats.
const withoutClient = error => {
  const { 'user-agent': _agent, ...headers } = error.cause?.requestBodyValues?.headers ?? {};
  return { ...error, ...(error.cause?.requestBodyValues?.headers && { cause: { ...error.cause, requestBodyValues: { ...error.cause.requestBodyValues, headers } } }),
    ...(error.errors && { errors: error.errors.map(withoutClient), lastError: withoutClient(error.lastError) }) };
};

// Header lines and serialized bodies become objects. Every value stays as sent.
// As in the reference, the user agent (it names the runtime) and the clock time of a response are left out.
const projectBloodGateway = given => {
  if (!given.trace) return given;
  const value = given.error ? { ...given, error: withoutClient(withInfinity(given.error)) } : given;
  const trace = value.trace.map(entry => {
    if (!Array.isArray(entry.headers)) return entry;
    const { 'user-agent': _agent, ...headers } = headerLines(entry.headers);
    const body = JSON.parse(entry.body);
    if (body.headers) delete body.headers['user-agent'];
    return { ...entry, headers, body, numbers: numberTexts(entry.body) };
  });
  // The cause of an error is compared by its own units.
  if (value.error?.response && !value.error.name.startsWith('Gateway')) {
    const { cause: _cause, ...error } = value.error;
    return { ...value, trace, error: { ...error, response: { modelId: error.response.modelId } } };
  }
  // As in the reference, the clock times of image responses are left out.
  for (const field of ['result', 'error']) if (value[field]?.calls) {
    const untimed = ({ timestamp, ...response }) => { assert.ok(timestamp === undefined || !Number.isNaN(Date.parse(timestamp))); return response; };
    return { ...value, trace, [field]: { ...value[field], responses: value[field].responses.map(untimed), calls: value[field].calls.map(call => ({ ...call, response: untimed(call.response) })) } };
  }
  if (value.result?.response?.timestamp === undefined) return { ...value, trace };
  const { timestamp, ...response } = value.result.response;
  // The ID of a Gateway text response is new for each call.
  if (value.result.finishReason !== undefined) { assert.match(response.id, /./); delete response.id; }
  assert.ok(!Number.isNaN(Date.parse(timestamp)));
  return { ...value, trace, result: { ...value.result, response } };
};

const gatewayFailure = error => {
  if (ai.RetryError.isInstance(error)) {
    return { name: error.name, message: error.message, reason: error.reason,
      lastError: gatewayFailure(error.lastError), errors: error.errors.map(gatewayFailure) };
  }
  if (ai.InvalidResponseDataError.isInstance(error)) return { name: error.name, message: error.message, data: error.data };
  if (error.name === 'RetryableNoImageResultError') return { name: error.name, message: error.message };
  if (!GatewayError.isInstance(error)) {
    return { kind: error.name === 'AbortError' ? 'Cancelled' : ai.NoImageGeneratedError.isInstance(error) ? 'NoImage' : error.message };
  }
  return withInfinity(problem(error));
};

// JSON text such as 1e400 is Infinity, which JSON cannot write. Both sides name it.
const withInfinity = value => JSON.parse(JSON.stringify(value, (_key, item) => item === Infinity ? 'Infinity as a number' : item));

// JSON schemas come without a validator. This one checks what the fixtures use.
export const batchToolSet = tools => tools && Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, {
  ...tool, ...(tool.inputSchema && { inputSchema: ai.jsonSchema(tool.inputSchema, { validate: value =>
    value !== null && typeof value === 'object' && !Array.isArray(value) && (tool.inputSchema.required ?? []).every(key => key in value)
      ? { success: true, value } : { success: false, error: new Error('Input does not match the tool schema.') } }) }) }]));

// As output_fixture in the runner. A schema without a validator accepts every value.
export const batchOutput = ({ kind, schema, options, minItems, maxItems, name, description }) => {
  const base = { ...(name !== undefined && { name }), ...(description !== undefined && { description }) };
  if (kind === 'text') return ai.Output.text();
  if (kind === 'json') return ai.Output.json(base);
  if (kind === 'choice') return ai.Output.choice({ options, ...base });
  return kind === 'object' ? ai.Output.object({ schema: ai.jsonSchema(schema), ...base })
    : ai.Output.array({ element: ai.jsonSchema(schema), minItems, maxItems, ...base });
};

// A replaced authentication failure and the errors of the requests, with every field. The value is the provider or the requests.
const batchError = (error, requests) => {
  assert(ai.AISDKError.isInstance(error) || error.name === 'GatewayAuthenticationError', error);
  assert(error.cause === undefined, error);
  const { value } = error;
  return { ...error, name: error.name, message: error.message,
    ...(value !== undefined && { value: error.parameter === 'provider' ? value.provider : Array.isArray(value) ? requests : value }) };
};

const failureText = error => ({ name: error.name, message: error.message });

async function batchCall(input, api, settings) {
  const { batch, requests, tools, webhookUrl, limit, cursor, trusted } = input.payload;
  const output = input.payload.output && batchOutput(input.payload.output);
  const base = { ...settings, provider: api, ...(input.providerOptions && { providerOptions: input.providerOptions }) };
  const plain = value => JSON.parse(JSON.stringify(value));
  try {
    if (input.operation === 'batch-start') {
      return { result: plain(await ai.experimental_startBatch({ ...base, webhookUrl, output, requests: requests.map(({ tools: set, ...request }) =>
        ({ ...request, ...(trusted && { allowSystemInMessages: true }), ...(set !== undefined && { tools: batchToolSet(set) }) })) })) };
    }
    if (input.operation === 'batch-status') return { result: plain(await ai.experimental_getBatchStatus({ ...base, batch })) };
    if (input.operation === 'batch-cancel') return { result: plain(await ai.experimental_cancelBatch({ ...base, batch })) };
    if (input.operation === 'batch-list') return { result: plain(await ai.experimental_listBatches({ ...base, limit, cursor })) };
  } catch (error) {
    if (GatewayError.isInstance(error) || ai.RetryError.isInstance(error) || error.name === 'AbortError') throw error;
    // Blood has no function that lists the batches of the Gateway.
    if (input.operation === 'batch-list') return { error: { kind: error.name === 'AI_UnsupportedFunctionalityError' ? 'Unsupported' : error.message, feature: error.functionality } };
    return { error: batchError(error, requests) };
  }
  const rows = [];
  try {
    for await (const row of ai.experimental_getBatchResults({ ...base, batch, output, tools: batchToolSet(tools) })) rows.push(plain(row));
  } catch (error) {
    if (error.name.startsWith('Gateway') && !GatewayError.isInstance(error)) return { error: batchError(error) };
    if (rows.length === 0 && (GatewayError.isInstance(error) || ai.RetryError.isInstance(error) || error.name === 'AbortError')) throw error;
    // A TypeError or RangeError is a crash of the reference and not an expected failure.
    assert(!(error instanceof TypeError || error instanceof RangeError), error);
    return { result: { rows, failure: failureText(error) } };
  }
  return { result: { rows } };
}

function gatewayBatchCases() {
  const cases = [];
  const batch = { version: 2, id: 'b1', provider: 'gateway.batch' };
  const add = (operation, payload, replies, fields = {}) => cases.push({ kind: 'gateway', operation: `batch-${operation}`,
    payload, replies: replies.map(reply => typeof reply === 'string' ? { status: 200, body: reply } : reply), ...fields });
  const failure = (status, type, extra) => ({ status, body: JSON.stringify({ error: { message: type, type }, generationId: 'gen-1' }), ...extra });
  const busy = failure(503, 'internal_server_error');
  const row = { type: 'text', id: 'r', model: 'openai/demo', prompt: 'Hi' };
  const started = JSON.stringify({ batchId: 'b1', status: 'pending', warnings: [] });
  const pending = JSON.stringify({ status: 'pending', requestCounts: { total: 1, pending: 1, completed: 0, failed: 0 } });
  const text = id => JSON.stringify({ type: 'text', id, status: 'succeeded', result: { content: [{ type: 'text', text: id }],
    finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 2 } } } });

  // The largest line of the results, in bytes, with and without a line end and with wide characters.
  for (const lines of [[text('a')], [text('é😀')], [text('a'), text('bb'), text('c')]]) for (const end of ['', '\n', '\r\n']) {
    const size = Math.max(...lines.map(line => Buffer.byteLength(line)));
    for (const maxLineBytes of [1, size - 1, size, size + 1, size + 2]) add('results', { batch }, [lines.join(end || '\n') + end], { maxLineBytes });
  }
  // Failures, retries, delays and aborts of every operation.
  const calls = { start: [{ requests: [row] }, started], status: [{ batch }, pending], cancel: [{ batch }, pending], results: [{ batch }, text('a')], list: [{}, pending] };
  for (const [operation, [payload, good]] of Object.entries(calls)) {
    for (const maxRetries of [undefined, 0, 1]) add(operation, payload, [busy, busy, good], { maxRetries });
    add(operation, payload, [{ ...busy, headers: { 'retry-after': '3' } }, good]);
    add(operation, payload, [busy, failure(400, 'invalid_request_error')]);
    for (const [status, type] of [[400, 'invalid_request_error'], [403, 'forbidden'], [404, 'model_not_found'], [429, 'rate_limit_exceeded'], [500, 'future_type']]) {
      add(operation, payload, [failure(status, type)], { maxRetries: 0 });
    }
    for (const network of ['refused', 'timeout']) add(operation, payload, [{ status: 0 }, { status: 0 }, good], { network });
    add(operation, payload, [{ status: 0 }, good], { network: 'aborted', abort: 'request' });
    for (const maxRetries of [undefined, 0]) {
      add(operation, payload, [good], { abort: 'request', maxRetries });
      for (const reply of [busy, failure(400, 'invalid_request_error')]) add(operation, payload, [reply, good], { abort: 'request', maxRetries });
    }
    add(operation, payload, [good], { baseURL: 'https://gateway.example.test/v1/', headers: ['X-Team: demo', 'ai-model-id: other', 'Authorization: Bearer second'] });
    if (operation !== 'results') for (const body of ['', '{', 'null', '[]', '{}', '{"status":"later"}']) add(operation, payload, [body], { maxRetries: 0 });
  }
  for (const gateway of [{ idempotencyKey: 'k1' }, { idempotencyKey: 'k1', tags: ['x'] }, { idempotencyKey: '' }, { tags: ['x'] }]) {
    add('start', { requests: [row] }, [busy], { providerOptions: { gateway, openai: { a: 1 } }, headers: ['idempotency-key: other'] });
  }

  // Tools of a batch, their order and choice, and conflicting definitions.
  const schema = { type: 'object', properties: { a: { type: 'number' } }, required: ['a'] };
  const start = (...requests) => add('start', { requests: requests.map((fields, index) => ({ ...row, id: `r${index}`, ...fields })) }, [started]);
  const plain = { inputSchema: schema };
  const rich = { description: 'Adds', inputSchema: schema, strict: true, inputExamples: [{ input: { a: 1 } }], providerOptions: { openai: { x: 1 } }, title: 'T', metadata: { m: 1 } };
  for (const tools of [{ t: plain }, { t: rich }, { t: { ...rich, type: 'dynamic' } }, { t: { ...plain, type: 'function', strict: false } }, { t: { ...plain, description: '' } },
    { t: { ...plain, strict: null, inputExamples: null, providerOptions: null } }, { b: plain, a: rich, 10: plain, 2: plain }, {}, null,
    { web: { type: 'provider', id: 'openai.web_search', args: { size: 'low' }, inputSchema: schema } }, { t: plain, web: { type: 'provider', id: 'x.y', args: {} } }]) {
    start({ tools });
    for (const toolChoice of ['auto', 'none', 'required', { type: 'tool', toolName: 't' }]) start({ tools, toolChoice });
  }
  for (const toolOrder of [[], ['b'], ['c', 'b', 'b', 'missing'], null]) start({ tools: { a: plain, c: plain, b: rich, Z: plain }, toolOrder });
  start({ tools: { t: plain } }, { tools: { t: plain, u: rich } });
  start({ tools: { t: plain } }, {}, { tools: { t: rich } });
  start({ tools: { t: plain } }, { tools: { t: { inputSchema: { required: ['a'], properties: schema.properties, type: 'object' } } } });
  start({ tools: { t: plain } }, { tools: { t: { inputSchema: { ...schema, required: [] } } } });

  // Prompts of every form, the instructions and the messages that need trust.
  const user = content => ({ role: 'user', content });
  const call = { type: 'tool-call', toolCallId: 'c', toolName: 't', input: { a: 1 } };
  const answered = { type: 'tool-result', toolCallId: 'c', toolName: 't', output: { type: 'json', value: { b: 2 } } };
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const prompts = [{ prompt: '' }, { prompt: 'a', system: 'S' }, { prompt: 'a', instructions: 'I' }, { prompt: 'a', instructions: 'I', system: 'S' },
    { prompt: 'a', instructions: null, system: 'S' }, { prompt: 'a', instructions: '' }, { prompt: null, messages: [user('b')] },
    { prompt: 'a', messages: [user('b')] }, { prompt: [user('p'), { role: 'assistant', content: 'q' }, user('r')] }, { prompt: [] }, { messages: [] },
    { prompt: 'a', instructions: { role: 'system', content: 'x', providerOptions: { openai: { y: 1 } } } },
    { prompt: 'a', instructions: [{ role: 'system', content: 'x' }, { role: 'system', content: 'y' }] }, { prompt: 'a', instructions: [] },
    { messages: [{ role: 'system', content: 'sys' }, user('b')] }, { messages: [user('b'), { role: 'system', content: 'sys', providerOptions: { p: { z: 1 } } }], instructions: 'I' },
    { messages: [{ role: 'robot', content: 'b' }] }, { messages: [{ ...user('b'), providerOptions: { p: { z: 1 } } }] },
    ...[[{ type: 'text', text: 'x', providerOptions: { p: { z: 1 } } }], [], [{ type: 'text', text: '' }], [{ type: 'image', image: png }],
      [{ type: 'image', image: `data:image/png;base64,${png}` }], [{ type: 'image', image: 'https://files.example.test/a.png' }],
      [{ type: 'image', image: 'https://files.example.test/a.png', mediaType: 'image/webp' }], [{ type: 'file', data: 'aGk=', mediaType: 'application/pdf', filename: 'a.pdf' }],
      [{ type: 'file', data: 'https://files.example.test/a.pdf', mediaType: 'application/pdf' }], [{ type: 'file', data: { type: 'url', url: 'http://files.example.test/a' }, mediaType: 'audio/wav' }],
      [{ type: 'file', data: { type: 'data', data: 'aGk=' }, mediaType: 'text/plain' }], [{ type: 'file', data: { type: 'text', text: 'hi' }, mediaType: 'text/plain' }],
      [{ type: 'file', data: { type: 'reference', reference: { gateway: 'f1' } }, mediaType: 'text/plain' }]].map(content => ({ messages: [user(content)] })),
    { messages: [user('a'), { role: 'assistant', content: [{ type: 'reasoning', text: 'r', providerOptions: { p: { s: 1 } } }, { type: 'text', text: '' }, { type: 'text', text: 'b' }, call] },
      { role: 'tool', content: [answered] }, user('c')] },
    { messages: [user('a'), { role: 'assistant', content: [call, { ...call, toolCallId: 'd' }] }, { role: 'tool', content: [answered] }, { role: 'tool', content: [{ ...answered, toolCallId: 'd' }] }] },
    { messages: [user('a'), { role: 'assistant', content: [call] }] }, { messages: [user('a'), { role: 'assistant', content: [call] }, user('b')] },
    { messages: [user('a'), { role: 'assistant', content: [call] }, { role: 'tool', content: [{ ...answered, output: { type: 'content', value: [{ type: 'text', text: 'x' },
      { type: 'file-data', data: 'aGk=', mediaType: 'image/png' }, { type: 'image-data', data: png, mediaType: 'image/png' },
        { type: 'image-url', url: 'https://files.example.test/a.png' }, { type: 'file-url', url: 'https://files.example.test/a.pdf' }, { type: 'file-id', fileId: 'f1' }] } }] }] },
    { messages: [user('a'), { role: 'assistant', content: [{ ...call, providerExecuted: true }, { ...answered, output: { type: 'text', value: 'x' } }, { type: 'text', text: 'done' }] }] }];
  const { prompt: _prompt, ...bare } = row;
  for (const fields of prompts) for (const trusted of [false, true]) add('start', { requests: [{ ...bare, ...fields }], trusted }, [started]);
  add('start', { requests: [row, { ...bare, id: 's', messages: [user('b')] }, { ...bare, id: 't', prompt: [] }] }, [started]);

  // Every call setting, its checks and their order.
  for (const fields of [{ maxOutputTokens: 5, temperature: 0.5, topP: 0.9, topK: 3, presencePenalty: 0.1, frequencyPenalty: -0.1, seed: -4, stopSequences: ['x'], reasoning: 'high',
    providerOptions: { openai: { x: 1 } } }, { maxOutputTokens: null, temperature: null, seed: null, stopSequences: null, reasoning: null }, { maxOutputTokens: 0 }, { maxOutputTokens: -1 },
    { maxOutputTokens: 1.5 }, { maxOutputTokens: '5' }, { seed: 1.5 }, { seed: 'x' }, { seed: 1.5, maxOutputTokens: 0 }, { seed: 1.5, messages: [], prompt: undefined },
    { temperature: 'warm', topK: 1.5 }, { headers: { a: 'b' }, maxRetries: 4 }]) start(fields);
  for (const name of ['maxOutputTokens', 'temperature', 'topP', 'topK', 'presencePenalty', 'frequencyPenalty', 'seed', 'stopSequences', 'reasoning', 'providerOptions', 'toolChoice', 'tools', 'toolOrder']) {
    start({ [name]: null }, { [name]: null, temperature: 0, reasoning: 'low' });
  }
  start({ stopSequences: [] }, { stopSequences: [''], topP: 1 });
  start({ maxOutputTokens: 0, tools: { t: plain } }, { tools: { t: rich } });
  start({}, { maxOutputTokens: 0 });
  start({}, { maxOutputTokens: 0, type: 'image' });

  // Refused lists of requests.
  add('start', { requests: [] }, [started]);
  for (const ids of [[''], [' '], ['a', 'a'], ['a', '', 'a'], ['a', 'b', 'a "q"', 'a "q"']]) start(...ids.map(id => ({ id })));
  start({ model: undefined });
  start({ model: null });
  start({ model: 'm/one' }, { model: 'm/two' }, { model: 'm/three' });
  start({ model: 'm/one' }, { model: undefined });
  for (const type of ['image', 'audio', undefined, null, 5]) {
    start({ type });
    start({}, { type });
    start({ type, model: 'm/two' }, {});
    start({ type }, { seed: 0.5 });
  }

  // Output formats of the start request.
  const formats = [{ kind: 'text' }, { kind: 'json' }, { kind: 'json', name: 'N', description: 'D' }, { kind: 'object', schema }, { kind: 'object', schema, name: 'N', description: '' },
    { kind: 'array', schema }, { kind: 'array', schema, minItems: 1, maxItems: 2, name: 'N' }, { kind: 'choice', options: ['x', 'y'] }];
  for (const output of formats) add('start', { requests: [row, { ...row, id: 's' }], output }, [started]);

  // The parsed output of each item, or the reason why there is none.
  const answer = (content, fields) => JSON.stringify({ type: 'text', id: 'x', status: 'succeeded', result: { content: content.map(text => ({ type: 'text', text })),
    finishReason: { unified: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, ...fields } });
  const texts = ['', '{', 'plain', 'null', '5', '{"a":1}', '{"b":1}', '[1]', '{"elements":[]}', '{"elements":[{"a":1}]}', '{"elements":[{"a":1},{"a":2},{"a":3}]}', '{"elements":5}',
    '{"result":"x"}', '{"result":"z"}', '{"result":5}', '{"__proto__":{"a":1}}'];
  for (const output of formats) {
    for (const value of texts) add('results', { batch, output }, [answer([value])]);
    for (const unified of ['length', 'tool-calls', 'content-filter', 'error', 'other']) {
      for (const content of [[], [''], ['{"a":1}']]) add('results', { batch, output }, [answer(content, { finishReason: { unified } })]);
    }
    for (const structuredOutputText of ['{"a":2}', '', null]) add('results', { batch, output }, [answer(['{"a":1}'], { structuredOutputText })]);
    add('results', { batch, output }, [[answer(['{"a"', ':1}']), JSON.stringify({ type: 'text', id: 'f', status: 'failed', error: { message: 'no' } }), text('z')].join('\n')]);
  }

  // A batch of another provider, and headers of one call.
  for (const operation of ['status', 'cancel', 'results']) {
    for (const provider of ['openai.batch', '', undefined, null]) add(operation, { batch: { ...batch, provider } }, [pending]);
  }
  for (const [operation, [payload, good]] of Object.entries(calls)) {
    if (operation === 'list') continue;
    for (const callHeaders of [['X-Demo: a'], ['AI-Model-Id: other', 'ai-o11y-region: other'], ['authorization: Bearer other', 'Idempotency-Key: h'], ['Content-Type: text/plain']]) {
      add(operation, payload, [good], { callHeaders, headers: ['x-demo: provider', 'x-team: t'], observability: { region: 'iad1' } });
    }
    for (const callHeaders of [['ai-gateway-auth-method: oidc'], ['Authorization: Bearer other']]) add(operation, payload, [failure(401, 'authentication_error')], { callHeaders, maxRetries: 0 });
    for (const production of [false, true]) for (const type of ['authentication_error', 'forbidden', 'future_type']) add(operation, payload, [failure(401, type)], { production });
    add(operation, payload, [failure(401, 'authentication_error'), good], { maxRetries: 1 });
    add(operation, payload, [busy, failure(401, 'authentication_error')], { maxRetries: 1 });
  }
  for (const gateway of [{ idempotencyKey: 'k1' }, {}]) add('start', { requests: [row] }, [started], { providerOptions: { gateway }, callHeaders: ['idempotency-key: other'] });

  // A damaged line keeps the rows before it.
  const results = (lines, payload = {}) => add('results', { batch, ...payload }, [lines.join('\n')], { maxRetries: 0 });
  for (const damage of ['{', '{"type":"text"', 'null', '5', '[]', '"x"', '{}', '{"type":"image","id":"a","status":"succeeded"}', '{"type":"text","id":5,"status":"later"}',
    '{"type":"text","id":"a"}', '{"type":"text","status":"failed"}', '{"id":"a","status":"failed"}', '{"type":"text","id":"a","status":"failed","__proto__":{"b":1}}']) {
    results([damage]);
    results([text('a'), damage]);
    results([text('a'), text('b'), '', damage, text('c')]);
  }
  const item = (content, id = 'x') => JSON.stringify({ type: 'text', id, status: 'succeeded', result: { content, finishReason: { unified: 'tool-calls' },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } } });
  const lost = { type: 'tool-result', toolCallId: 'z', toolName: 't', result: 1 };
  for (const content of [[lost], [{ type: 'text', text: 'x' }, lost], [{ type: 'tool-approval-request', approvalId: 'p', toolCallId: 'z' }]]) {
    results([text('a'), item(content), text('b')]);
  }
  add('results', { batch }, [text('a') + '\r\n' + text('b') + '\r\n']);
  add('results', { batch }, ['']);

  // Calls to the tools that the batch started with.
  const sets = [{ t: plain }, { t: rich }, { t: { ...rich, type: 'dynamic' } }, { u: plain }, {}, { t: { ...rich, type: 'provider', id: 'x.y', args: {} } },
    { t: { ...plain, type: 'provider', id: 'x.y', args: {}, supportsDeferredResults: true, metadata: { m: 1 } }, 9: plain }];
  const inputs = ['{"a":1}', '{"b":1}', '', ' ', '{x', '[1]', 'null'];
  const flags = [{}, { providerExecuted: true }, { providerExecuted: true, dynamic: true, providerMetadata: { p: { q: 1 } } }, { dynamic: true }];
  for (const tools of sets) {
    for (const flag of flags) for (const input of inputs) results([item([{ type: 'tool-call', toolCallId: 'c', toolName: 't', input, ...flag }])], { tools });
    const call = { type: 'tool-call', toolCallId: 'c', toolName: 't', input: '{"a":1}' };
    for (const extra of [{}, { isError: true, providerMetadata: { p: { q: 1 } } }]) {
      results([item([call, { type: 'tool-result', toolCallId: 'c', toolName: 't', result: { ok: 1 }, ...extra }])], { tools });
      results([text('a'), item([{ type: 'tool-result', toolCallId: 'c', toolName: 't', result: { ok: 1 }, dynamic: true, ...extra }])], { tools });
    }
  }
  return cases;
}

// Vercel describes the deployment in the environment and the request in a global.
const requestContext = Symbol.for('@vercel/request-context');
export function withDeployment(about, run) {
  const names = { VERCEL_DEPLOYMENT_ID: about?.deploymentId, VERCEL_ENV: about?.environment,
    VERCEL_REGION: about?.region, VERCEL_PROJECT_ID: about?.projectId };
  const before = Object.keys(names).map(name => [name, process.env[name]]);
  const context = globalThis[requestContext];
  const set = (name, value) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  for (const [name, value] of Object.entries(names)) set(name, value);
  globalThis[requestContext] = { get: () => ({ headers: { 'x-vercel-id': about?.requestId } }) };
  return run().finally(() => {
    for (const [name, value] of before) set(name, value);
    if (context === undefined) delete globalThis[requestContext];
    else globalThis[requestContext] = context;
  });
}

const gatewayReference = input => withDeployment(input.observability, async () => {
  const before = process.env.NODE_ENV;
  if (input.production) process.env.NODE_ENV = 'production';
  try { return await withOidc(input.oidc, () => gatewayCall(input)); } finally {
    if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before;
  }
});

async function gatewayCall(input) {
  const trace = [];
  const abort = new AbortController();
  let index = 0, jobKey;
  const groups = [];
  const fetch = async (url, init) => {
    const headers = Object.fromEntries(new Headers(init.headers));
    // The user agent names the runtime, so it differs by design.
    delete headers['user-agent'];
    // The key is random, but every retry of one job must send the same one.
    if (headers['idempotency-key'] !== undefined) {
      assert.equal(headers['idempotency-key'], jobKey ??= headers['idempotency-key']);
      if (!input.operation.startsWith('batch-')) {
        assert.match(jobKey, /^aisdk_vid_\w+$/);
        headers['idempotency-key'] = 'aisdk_vid_token';
      }
    }
    const body = JSON.parse(init.body);
    if (input.operation === 'text') delete body.headers['user-agent'];
    trace.push({ url: String(url), headers, body, numbers: numberTexts(init.body) });
    const reply = input.replies[index++];
    if (input.together) {
      // The replies of a group come after its last request, so calls in turn never get one.
      const group = groups[Math.floor((index - 1) / input.together)] ??= Promise.withResolvers();
      if (index % input.together === 0 || index === input.replies.length) group.resolve();
      await group.promise;
    }
    if (input.abort === 'request') abort.abort();
    if (reply.status === 0) {
      // A fetch that is under way fails with the reason of the abort.
      if (input.network === 'aborted') throw init.signal.reason;
      throw new TypeError('fetch failed', { cause: Object.defineProperty(new Error(input.network === 'timeout' ? 'Request timed out' : 'transport failed'),
        // The code belongs to the network library of the runtime, so the JSON form of the error leaves it out.
        'code', { value: input.network === 'timeout' ? 'UND_ERR_HEADERS_TIMEOUT' : 'ECONNREFUSED' }) });
    }
    return new Response(reply.body, { status: reply.status, headers: { 'content-type': 'application/json', ...reply.headers } });
  };
  return withRetryClock(Date.parse('2026-01-01T00:00:00Z'), async timers => {
    const push = timers.push;
    timers.push = ms => { trace.push({ wait: ms }); return push.call(timers, ms); };
    try {
      const api = createGateway({ ...gatewayLogin(input), fetch, baseURL: input.baseURL,
        ...(input.maxLineBytes !== undefined && { batchResultDownloads: { maxLineBytes: input.maxLineBytes } }),
        headers: input.headers && Object.fromEntries(input.headers.map(line => {
          const at = line.indexOf(':');
          return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
        })) });
      const settings = { maxRetries: input.maxRetries, abortSignal: abort.signal, ...(input.callHeaders && {
        headers: Object.fromEntries(input.callHeaders.map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()])) }) };
      if (input.operation === 'embed') {
        const result = await ai.embedMany({ ...settings,
          model: api.embeddingModel('openai/demo'), values: ['one', 'two'], ...input.payload });
        if (!input.model) return { trace, result: result.embeddings };
        const { values, embeddings, usage, warnings, providerMetadata, responses } = result;
        return { trace, result: { values, embeddings, usage, warnings, providerMetadata, responses } };
      }
      if (input.operation === 'image' && input.model) {
        const untimed = ({ timestamp, ...response }) => { assert.ok(timestamp instanceof Date); return response; };
        let result;
        try { result = await ai.generateImage({ ...settings, model: api.image('openai/demo'), ...input.payload }); } catch (error) {
          if (!ai.NoImageGeneratedError.isInstance(error)) throw error;
          return { trace, error: JSON.parse(JSON.stringify({ name: error.name, message: error.message, responses: error.responses.map(untimed), calls: error.calls.map(call => ({ ...call, response: untimed(call.response) })) })) };
        }
        const file = ({ base64, mediaType, providerMetadata }) => ({ base64, mediaType, providerMetadata });
        return { trace, result: JSON.parse(JSON.stringify({ images: result.images.map(file), warnings: result.warnings, usage: result.usage, providerMetadata: result.providerMetadata,
          responses: result.responses.map(untimed), calls: result.calls.map(call => ({ ...call, images: call.images.map(file), response: untimed(call.response) })) })) };
      }
      if (input.operation === 'image') {
        const { image } = await ai.generateImage({ ...settings, model: api.image('openai/demo'), prompt: 'Hi' });
        return { trace, result: { data: image.base64, mediaType: image.mediaType } };
      }
      const plain = value => JSON.parse(JSON.stringify(value));
      if (input.operation === 'text') {
        const { tools, output, trusted, ...request } = input.payload;
        const spec = output && batchOutput(output);
        let result;
        try {
          result = await ai.generateText({ ...settings, ...request, model: api('openai/demo'), output: spec,
            ...(trusted && { allowSystemInMessages: true }), ...(tools && { tools: batchToolSet(tools) }), ...(input.providerOptions && { providerOptions: input.providerOptions }) });
        } catch (error) {
          if (GatewayError.isInstance(error) || ai.RetryError.isInstance(error) || error.name === 'AbortError') throw error;
          // The setup help of the SDK is a plain error with a Gateway name.
          assert(ai.AISDKError.isInstance(error) || ['GatewayAuthenticationError', 'GatewayError'].includes(error.name), error);
          const { cause: _cause, response, ...fields } = error;
          return { trace, error: plain({ ...fields, name: error.name, message: error.message, ...(response && { response: { modelId: response.modelId } }) }) };
        }
        const { content, text, finishReason, rawFinishReason, usage, response: { id, timestamp, modelId }, providerMetadata, warnings } = result;
        let parsed;
        // As in the batch results, a refused output is a field of the result.
        if (spec) try { parsed = { output: result.output }; } catch (error) { parsed = { outputError: { type: error.name, message: error.message } }; }
        return { trace, result: plain({ content, text, finishReason, rawFinishReason, usage, response: { id, timestamp, modelId }, providerMetadata, warnings, ...parsed }) };
      }
      if (input.operation === 'speech') {
        const { audio } = await ai.generateSpeech({ ...settings, model: api.speech('openai/demo'), ...input.payload });
        return { trace, result: { data: audio.base64, mediaType: audio.mediaType } };
      }
      if (input.operation === 'transcribe') {
        const { text } = await ai.transcribe({ ...settings, model: api.transcription('openai/demo'), audio: input.payload.data });
        return { trace, result: text };
      }
      if (['decision', 'evaluation', 'extraction'].includes(input.operation)) {
        const { answers, usage, warnings, providerMetadata } = input.operation === 'extraction'
          ? await ai.experimental_extract({ ...settings, model: api.extraction('openai/demo'), ...input.payload })
          : input.operation === 'decision' ? await ai.experimental_decide({ ...settings, model: api.decision('openai/demo'), ...input.payload })
            : await ai.experimental_evaluate({ ...settings, model: api.evaluation('openai/demo'), ...input.payload });
        return { trace, result: plain({ answers, usage, warnings, providerMetadata }) };
      }
      if (input.operation.startsWith('batch-')) return { trace, ...(await batchCall(input, api, settings)) };
      if (input.operation.startsWith('video')) {
        const model = api.video('openai/demo');
        const result = input.operation === 'video-status'
          ? await ai.experimental_getVideoStatus(model, { ...settings, ...input.payload })
          : input.operation === 'video-start' ? await ai.experimental_startVideo({ ...settings, model, ...input.payload })
          : await ai.experimental_generateVideo({ ...settings, model, ...input.payload });
        if (input.operation !== 'video') {
          assert.ok(result.response.timestamp instanceof Date);
          // videoJobCases compare the time.
          result.response.timestamp = '2026-01-01T00:00:00.000Z';
        }
        return { trace, result: input.operation !== 'video' ? JSON.parse(JSON.stringify(result))
          : { data: result.video.base64, mediaType: result.video.mediaType } };
      }
      const { ranking, originalDocuments, response, providerMetadata } = await ai.rerank({ ...settings,
        model: api.rerankingModel('openai/demo'), ...(input.payload ?? { query: 'q', documents: ['one', 'two'], topN: 1 }) });
      if (input.model) {
        return { trace, result: { originalDocuments, providerMetadata, response: { ...response, timestamp: undefined },
          ranking: ranking.map(({ originalIndex, score, document }) => ({ originalIndex, score, document })) } };
      }
      return { trace, result: ranking.map(entry => ({ index: entry.originalIndex, score: entry.score })) };
    } catch (error) {
      // The functions for batches, started videos and texts also report the text of an abort.
      if (error.name === 'AbortError' && /^(?:batch-|video-|text$)/.test(input.operation)) return { trace, error: { name: error.name, message: error.message } };
      return { trace, error: gatewayFailure(error) };
    }
  });
}

function gatewayCases() {
  const cases = [];
  const good = {
    embed: { status: 200, body: JSON.stringify({ embeddings: [[0.5], [0.25]], warnings: [] }) },
    rerank: { status: 200, body: JSON.stringify({ ranking: [{ index: 1, relevanceScore: 0.8 }], warnings: [] }) },
  };
  const failure = (status, type, extra) => ({ status, body: JSON.stringify({ error: { message: type, type }, ...extra }) });
  const bodies = [];
  for (const type of ['invalid_request_error', 'authentication_error', 'rate_limit_exceeded', 'model_not_found', 'not_found',
    'internal_server_error', 'failed_dependency', 'forbidden', 'access_policy_denied', 'future_type', null, undefined]) {
    bodies.push({ error: { message: 'm', type } }, { error: { message: 'm', type }, generationId: 'gen-1' });
  }
  const lists = { policyIds: ['p'], removedModels: ['m'], removedProviders: ['x'] };
  for (const type of ['model_not_found', 'forbidden', 'access_policy_denied', 'not_found']) {
    for (const param of [{ modelId: 'm1', extra: 1 }, { modelId: 5 }, { ruleId: 'r1' }, { ruleId: null }, lists, {},
      { ...lists, removedModels: null }, { ...lists, policyIds: [1] }, { policyIds: [] }, [], 'text', null]) {
      bodies.push({ error: { message: 'm', type, param } });
    }
  }
  for (const generationId of ['', null, true, false, 0, 5, 1.50, [], [1, null, 'a'], {}, { a: 1 }]) {
    bodies.push({ generationId }, { error: { message: 'm', type: 'forbidden' }, generationId });
  }
  for (const code of [42, 'E_BAD', null, true, []]) bodies.push({ error: { message: 'm', type: 'forbidden', code } });
  bodies.push({ error: { message: '', type: 'forbidden' } }, { error: { message: 5 } }, { error: { type: 'forbidden' } },
    { error: { message: 'm', type: 5 } }, { error: 'text' }, { error: null }, { error: [] }, {}, [], 'text', 5, null,
    '{"error":{"message":"m","type":"forbidden"},"__proto__":{"a":1}}',
    '{"error":{"message":"m","type":"forbidden","constructor":{"prototype":{}}},"generationId":"g"}',
    'oops', '{', '');
  const text = body => typeof body === 'string' && body !== 'text' ? body : JSON.stringify(body);

  const event = value => 'data: ' + JSON.stringify(value) + '\n\n';
  const clip = { type: 'result', videos: [{ type: 'base64', data: 'AAECAw==', mediaType: 'video/mp4' }] };
  const problem = (statusCode, extra) => ({ type: 'error', message: 'job failed', errorType: 'internal_server_error', statusCode, param: null, ...extra });
  const ready = {
    video: { status: 200, body: event(clip), headers: { 'content-type': 'text/event-stream' } },
    'video-start': { status: 200, body: JSON.stringify({ operation: { id: 'v' } }) },
    'video-status': { status: 200, body: JSON.stringify({ status: 'pending' }) },
  };
  for (const operation of ['video', 'video-start', 'video-status']) {
    const payload = operation === 'video-status' ? { operation: { id: 'v' } } : { prompt: 'Hi' };
    const add = (replies, fields = {}) => cases.push({ kind: 'gateway', operation, payload, replies, ...fields });
    const busy = failure(503, 'internal_server_error', { generationId: 'gen-5' });
    add([busy, busy, ready[operation]]);
    add([busy, busy, busy]);
    add([failure(400, 'invalid_request_error')]);
    add([{ ...busy, headers: { 'retry-after': '3' } }, ready[operation]]);
    add([{ status: 200, body: '' }], { maxRetries: 0 });
    add([busy, ready[operation]], { abort: 'request' });
    add([ready[operation]], { abort: 'request' });
    add([failure(400, 'invalid_request_error')], { abort: 'request' });
    for (const network of ['refused', 'timeout']) add([{ status: 0 }, ready[operation]], { network });
  }
  // Images, frames and references of a video call. URLs stay URLs.
  const film = (payload, operations = ['video', 'video-start']) => {
    for (const operation of operations) cases.push({ kind: 'gateway', operation, payload, replies: [ready[operation]], maxRetries: 0 });
  };
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAE=', jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAA=';
  const sources = [png, jpeg, 'R0lGODlhAQABAAAAACw=', 'JVBERi0xLjQKJcfsj6IKMSAwIG8=', 'AAAAGGZ0eXBtcDQyAAAAAG1wNDE=', 'GkXfo59ChoEBQveBAULygQRC84E=',
    'UklGRiQAAABBVkkgTElTVAAAAAA=', 'UklGRiQAAABXQVZFZm10IBAAAAA=', 'SUQzBAAAAAAAAP/7kGQAAAAAAAA=', 'AQID', '', 'https://example.invalid/a.png', 'http://example.invalid/a b.png',
    `data:image/webp;base64,${png}`, `data:;base64,${png}`, `data:base64,${jpeg}`, `data:text/plain,${jpeg}`, 'data:image/png;base64', 'data:,', '-_-_', ' AQ ID\n'];
  for (const source of sources) {
    film({ prompt: { image: source, text: 'Hi' } });
    film({ prompt: 'Hi', inputReferences: [source, { data: source }, { data: source, mediaType: 'image/x-demo' }] });
    for (const frameType of ['first_frame', 'last_frame']) film({ prompt: 'Hi', frameImages: [{ image: source, frameType }] });
  }
  const first = { image: jpeg, frameType: 'first_frame' }, last = { image: png, frameType: 'last_frame' };
  for (const prompt of ['Hi', '', { image: png }, { image: png, text: '' }, { text: 'Hi' }, { image: null, text: 'Hi' }]) {
    for (const frameImages of [undefined, [], [first], [last], [last, first], [first, { ...first, image: png }]]) {
      for (const inputReferences of [undefined, [], [png], [{ data: jpeg, mediaType: null }]]) {
        film({ prompt, frameImages, inputReferences, n: 2, seed: 1 }, ['video-start']);
      }
    }
  }

  // The first image, its reported or detected type, and replies without images.
  const picture = (fields, extra = {}) => cases.push({ kind: 'gateway', operation: 'image', payload: { prompt: 'Hi' },
    replies: Array(4).fill({ status: 200, body: JSON.stringify({ warnings: [], ...fields }) }), ...extra });
  const bytes = (...values) => Buffer.concat([Buffer.from(values), Buffer.alloc(16, 1)]).toString('base64');
  const ascii = text => [...Buffer.from(text, 'latin1')];
  const pictures = [bytes(137, 80, 78, 71), bytes(255, 216), bytes(255, 216, 255), bytes(...ascii('GIF87a')), bytes(...ascii('GIF89a')), bytes(...ascii('GIF8xx')),
    bytes(...ascii('RIFF1234WEBP')), bytes(...ascii('RIFF1234WAVE')), bytes(66, 77, 1, 1, 1, 1, 0, 0, 0, 0), bytes(66, 77, 1),
    bytes(73, 73, 42, 0), bytes(77, 77, 0, 42), bytes(0, 0, 0, 24, ...ascii('ftypavif')), bytes(0, 0, 0, 24, ...ascii('ftypheic')),
    bytes(0, 0, 0, 24, ...ascii('ftypmp42')), bytes(...ascii('%PDF')), bytes(...ascii('<svg')), 'AQ==', bytes(...ascii('ID3'))];
  for (const image of pictures) {
    picture({ images: [image] });
    for (const type of ['image/avif', '', null, 'application/octet-stream', 'text/plain', 'image/*', ' ', 'APPLICATION/OCTET-STREAM']) picture({ images: [image], mediaTypes: [type] });
  }
  for (const mediaTypes of [[], [null, 'image/gif'], ['image/webp', 'image/gif']]) picture({ images: [pictures[1], pictures[0]], mediaTypes });
  for (const mediaTypes of [null, 'image/gif', [5], [{}], {}]) picture({ images: [pictures[1]], mediaTypes }, { maxRetries: 0 });
  for (const isRetryable of [undefined, true, false]) for (const maxRetries of [undefined, 0, 1]) picture({ images: [], isRetryable }, { maxRetries });
  const blank = { status: 200, body: JSON.stringify({ images: [] }) }, final = { status: 200, body: JSON.stringify({ images: [], isRetryable: false }) };
  const down = failure(503, 'internal_server_error'), drawn = { status: 200, body: JSON.stringify({ images: [pictures[1]] }) };
  for (const replies of [[blank, drawn], [blank, final], [blank, down, drawn], [down, blank, drawn], [down, blank, blank], [blank, blank, down], [blank, failure(400, 'invalid_request_error')],
    [{ ...blank, headers: { 'retry-after': '3' } }, drawn]]) cases.push({ kind: 'gateway', operation: 'image', payload: { prompt: 'Hi' }, replies });
  for (const fields of [{}, { images: null }, { images: [5] }, { images: [null] }, { images: [pictures[0], 5] }, { images: {} }, { images: [pictures[0]], isRetryable: null },
    { images: [pictures[0]], isRetryable: 1 }, { images: [pictures[0]], warnings: null }, { images: [pictures[0]], warnings: [{ type: 'bad' }] },
    { images: [pictures[0]], warnings: [{ type: 'other', message: 'w' }] }, { images: [pictures[0]], usage: null }, { images: [pictures[0]], usage: { inputTokens: null } },
    { images: [pictures[0]], usage: { inputTokens: 'x' } }, { images: [pictures[0]], providerMetadata: null }, { images: [pictures[0]], providerMetadata: { a: 1 } },
    { images: [pictures[0]], providerMetadata: { a: { images: 'x' } } }, { images: [pictures[0]], providerMetadata: { a: { images: [{}] } } }]) picture(fields, { maxRetries: 0 });
  // A video job reports its failure as the first event of a successful response.
  const job = (replies, fields = {}) => cases.push({ kind: 'gateway', operation: 'video', payload: { prompt: 'Hi' },
    replies: replies.map(body => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, body })), ...fields });
  for (const status of [400, 401, 403, 404, 408, 409, 424, 429, 500, 503]) {
    for (const errorType of ['invalid_request_error', 'rate_limit_exceeded', 'model_not_found', 'forbidden', 'future_type']) {
      job([event(problem(status, { errorType }))], { maxRetries: 0 });
    }
    job([event(problem(status)), event(clip)]);
  }
  for (const extra of [{ param: { modelId: 'm1' } }, { param: 'x' }, { param: undefined }, { message: '' }, { message: 5 }, { message: undefined },
    { errorType: null }, { errorType: undefined }, { statusCode: '500' }, { statusCode: null }, { extra: 1 }]) job([event(problem(500, extra))], { maxRetries: 0 });
  job([event(problem(429)), event(problem(503)), event(problem(500))]);
  job([event(problem(500)) + event(clip)], { maxRetries: 0 });
  job([event(clip) + event(problem(500))]);
  job([': wait\n\n' + event(clip)]);
  job([event({ type: 'progress', value: 1 }) + event(clip)], { maxRetries: 0 });
  job(['data: {oops\n\n'], { maxRetries: 0 });
  job(['data: [DONE]\n\n'], { maxRetries: 0 });
  job(['event: x\ndata: ' + JSON.stringify(clip)], { maxRetries: 0 });
  job([event(clip).replaceAll('\n', '\r\n')]);

  for (const operation of ['embed', 'rerank']) {
    const add = (replies, fields = {}) => cases.push({ kind: 'gateway', operation, replies, ...fields });
    for (const body of bodies) add([{ status: 400, body: text(body) }], { maxRetries: 0 });
    for (const status of [301, 401, 403, 404, 408, 409, 424, 429, 500, 503, 599]) {
      add([failure(status, 'forbidden')], { maxRetries: 0 });
      add([failure(status, 'forbidden'), good[operation]]);
      add([{ status, body: 'oops' }, good[operation]]);
    }
    // A reply that the SDK cannot use is read as an error body.
    for (const body of ['', 'oops', '{', '{}', 'null', '[]', '{"embeddings":1,"ranking":1}',
      '{"embeddings":[1],"ranking":[1]}', '{"embeddings":[["a"],[1]],"ranking":[{"index":"0","relevanceScore":1}]}',
      '{"embeddings":[[null],[1]],"ranking":[{"index":0}]}', '{"generationId":"gen-3"}',
      JSON.stringify({ error: { message: 'late', type: 'rate_limit_exceeded' }, generationId: 'gen-2' })]) {
      add([{ status: 200, body }]);
    }
    for (const network of ['refused', 'timeout']) {
      add([{ status: 0 }], { network, maxRetries: 0 });
      add([{ status: 0 }, good[operation]], { network });
      add([{ status: 0 }, { status: 0 }], { network, maxRetries: 1 });
    }

    const busy = failure(503, 'internal_server_error', { generationId: 'gen-4' });
    for (const maxRetries of [undefined, 0, 1, 2, 3]) {
      add([busy, busy, busy, busy], { maxRetries });
      add([busy, failure(429, 'rate_limit_exceeded'), good[operation]], { maxRetries });
      add([busy, failure(400, 'invalid_request_error')], { maxRetries });
      add([busy, { status: 200, body: '{' }], { maxRetries });
    }
    for (const headers of [{ 'retry-after': '3' }, { 'retry-after': '0' }, { 'retry-after': '61' }, { 'retry-after': '-1' },
      { 'retry-after-ms': '150' }, { 'retry-after-ms': 'soon', 'retry-after': '4' }, { 'retry-after-ms': '70000' },
      { 'retry-after': 'Thu, 01 Jan 2026 00:00:05 GMT' }, { 'retry-after': 'never' }]) {
      add([{ ...busy, headers }, busy, good[operation]]);
    }
    add([busy, good[operation]], { abort: 'request' });
    add([{ status: 0 }, good[operation]], { network: 'aborted', abort: 'request' });

    for (const baseURL of ['https://example.test/api', 'https://example.test/api/', 'https://example.test/api///',
      'https://example.test', 'http://127.0.0.1:9/v4/ai']) add([good[operation]], { baseURL });
    for (const headers of [[], ['X-Test: yes'], ['X-Test: a:b'], ['Authorization: Bearer other'], ['authorization: Bearer other'],
      ['AI-MODEL-ID: other'], [`ai-${operation === 'embed' ? 'embedding' : 'reranking'}-model-specification-version: 3`],
      ['content-type: text/plain'], ['ai-gateway-protocol-version: 9'], ['X-A: 1', 'x-a: 2'], ['X-Empty:']]) {
      add([good[operation]], { headers });
    }
    for (const method of ['api-key', 'oidc', 'OIDC', 'other', '']) {
      add([failure(401, 'authentication_error')], { headers: [`ai-gateway-auth-method: ${method}`] });
    }
  }
  return cases;
}

const gatewayAbout = { deploymentId: 'dpl_1', environment: 'preview', region: 'fra1', requestId: 'fra1::demo-1', projectId: 'prj_1' };

// One generateText call through the Gateway.
function gatewayTextCases() {
  const cases = [];
  const response = { id: 'resp_1', timestamp: '2026-01-02T03:04:05.000Z', modelId: 'demo-1' };
  const answer = (content, fields = {}) => JSON.stringify({ content, finishReason: { unified: 'stop', raw: 'end' },
    usage: { inputTokens: { total: 3, noCache: 2, cacheRead: 1 }, outputTokens: { total: 5, text: 4, reasoning: 1 } }, response, warnings: [], ...fields });
  const hi = answer([{ type: 'text', text: 'Hi' }]);
  const add = (payload, replies = [hi], fields = {}) => cases.push({ kind: 'gateway', operation: 'text', payload,
    replies: replies.map(reply => typeof reply === 'string' ? { status: 200, body: reply } : reply), ...fields });
  const ask = { prompt: 'Hello' };
  const failure = (status, type, extra) => ({ status, body: JSON.stringify({ error: { message: type, type }, generationId: 'gen-1' }), ...extra });
  const busy = failure(503, 'internal_server_error');
  for (const settings of [{}, { maxOutputTokens: 5, temperature: 0.5, topP: 0.9, topK: 4, presencePenalty: 0.1, frequencyPenalty: 0.2, stopSequences: ['a', 'b'], seed: 7 },
    { temperature: 0 }, { stopSequences: [] }, { maxOutputTokens: 0 }, { maxOutputTokens: 1.5 }, { seed: 0.5 }, { reasoning: 'high' }, { reasoning: 'none' }, { instructions: 'Be brief' }]) add({ ...ask, ...settings });
  for (const messages of [[{ role: 'user', content: 'a' }], [{ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'file', data: 'aGk=', mediaType: 'image/png' }, { type: 'file', data: new URL('https://example.invalid/a.png'), mediaType: 'image/png' }] }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }],
    [{ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c', toolName: 't', input: { a: 1 } }] }, { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 't', output: { type: 'text', value: 'r' } }] }],
    [{ role: 'system', content: 's' }, { role: 'user', content: 'a' }], []]) for (const trusted of [undefined, true]) add({ messages, trusted });
  const schema = { type: 'object', properties: { a: { type: 'number' } }, required: ['a'] };
  const tools = { t: { description: 'T', inputSchema: schema }, u: { inputSchema: { type: 'object' }, strict: true } };
  for (const toolChoice of [undefined, 'auto', 'none', 'required', { type: 'tool', toolName: 't' }]) add({ ...ask, tools, toolChoice });
  for (const id of ['perplexity_search', 'exa_search', 'parallel_search', 'browserbase_fetch', 'browserbase_search', 'deepseek_fetch', 'deepseek_search', 'tako_contents', 'tako_search']) {
    for (const args of [{}, { maxResults: 3 }]) add({ ...ask, tools: { search: { type: 'provider', id: `gateway.${id}`, args, isProviderExecuted: true, inputSchema: { type: 'object' } } } });
  }
  const call = (fields = {}) => ({ type: 'tool-call', toolCallId: 'c', toolName: 't', input: '{"a":1}', ...fields });
  const calls = { finishReason: { unified: 'tool-calls', raw: 'tool_calls' } };
  add({ ...ask, tools }, [answer([call()], calls)]);
  add({ ...ask, tools }, [answer([{ type: 'text', text: 'x' }, call(), call({ toolCallId: 'd', toolName: 'u', input: '' })], calls)]);
  for (const wrong of [{ input: '{bad' }, { input: '{}' }, { toolName: 'other' }]) add({ ...ask, tools }, [answer([call(wrong)], calls)]);
  add({ ...ask }, [answer([call()], calls)]);
  add({ ...ask, tools }, [answer([call({ input: '{bad' }), { type: 'text', text: 'x' }, call({ toolCallId: 'd', toolName: 'u', input: '{}' })], calls)]);
  for (const toolChoice of ['none', 'required', { type: 'tool', toolName: 'u' }]) for (const unified of ['tool-calls', 'interrupted', 'stop']) add({ ...ask, tools, toolChoice }, [answer([call()], { finishReason: { unified, raw: 'x' } })]);
  const hosted = { search: { type: 'provider', id: 'gateway.exa_search', args: {}, isProviderExecuted: true, inputSchema: { type: 'object' } } };
  for (const isError of [undefined, true]) add({ ...ask, tools: hosted }, [answer([call({ toolName: 'search', input: '{}', providerExecuted: true }), { type: 'tool-result', toolCallId: 'c', toolName: 'search', result: { ok: 1 }, isError }, { type: 'text', text: 'x' }])]);
  for (const content of [[], [{ type: 'reasoning', text: 'r', providerMetadata: { p: { a: 1 } } }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }], [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'aGk=' } }],
    [{ type: 'source', sourceType: 'url', id: 's', url: 'https://example.invalid', title: 't' }]]) add(ask, [answer(content)]);
  for (const unified of ['stop', 'length', 'content-filter', 'tool-calls', 'error', 'other']) add(ask, [answer([{ type: 'text', text: 'a' }], { finishReason: { unified, raw: unified } })]);
  for (const fields of [{ providerMetadata: { gateway: { cost: '1' } } }, { warnings: [{ type: 'other', message: 'w' }] }, { usage: { inputTokens: { total: 1 }, outputTokens: {} } }, { usage: { inputTokens: {}, outputTokens: {} } },
    // Counts that are no whole numbers. Left out: a string, which the SDK joins to its sum (`'2'` becomes `'02'`).
    ...[1.5, 0, -1, 1e21, null].map(total => ({ usage: { inputTokens: { total, noCache: total, cacheRead: total }, outputTokens: { total, text: total, reasoning: total } } }))]) add(ask, [answer([{ type: 'text', text: 'a' }], fields)]);
  const formats = [{ kind: 'text' }, { kind: 'json' }, { kind: 'object', schema, name: 'n', description: 'd' }, { kind: 'array', schema: { type: 'number' } }, { kind: 'choice', options: ['x', 'y'] }];
  for (const output of formats) for (const text of ['Hi', '{"a":1}', '{"elements":[1,2]}', '{"result":"x"}', '']) {
    add({ ...ask, output }, [answer([{ type: 'text', text }])]);
    add({ ...ask, output }, [answer([{ type: 'text', text }], { finishReason: { unified: 'length', raw: 'l' } })]);
  }
  for (const maxRetries of [undefined, 0, 1]) add(ask, [busy, busy, hi], { maxRetries });
  add(ask, [{ ...busy, headers: { 'retry-after': '3' } }, hi]);
  add(ask, [busy, failure(400, 'invalid_request_error')]);
  for (const type of ['authentication_error', 'forbidden', 'model_not_found', 'rate_limit_exceeded', 'future_type']) for (const production of [undefined, true]) add(ask, [failure(type === 'authentication_error' ? 401 : 400, type)], { maxRetries: 0, production });
  for (const network of ['refused', 'timeout']) add(ask, [{ status: 0 }, { status: 0 }, hi], { network });
  for (const reply of [hi, busy]) add(ask, [reply, hi], { abort: 'request' });
  add(ask, [{ status: 0 }, hi], { network: 'aborted', abort: 'request' });
  for (const body of ['', '{']) add(ask, [body], { maxRetries: 0 });
  for (const login of [{ key: '' }, { key: '', oidc: oidcToken }, { oidc: oidcToken, team: 'team_1' }, { oidc: oidcToken, baseURL: 'https://gateway.example.test/v1/' }]) add(ask, [hi], login);
  add(ask, [hi], { headers: ['X-Team: demo', 'ai-language-model-id: other'], callHeaders: ['X-Call: 1', 'x-team: call'], observability: { deploymentId: 'd', environment: 'e', region: 'r', requestId: 'q', projectId: 'p' } });
  add(ask, [hi], { providerOptions: { gateway: { order: ['a'] } } });
  for (const providerOptions of [{ openai: { user: 'u' } }, {}]) add({ ...ask, providerOptions });
  return cases;
}

function gatewayModelCases() {
  const cases = [];
  const reply = (body, headers) => ({ status: 200, body: JSON.stringify(body), ...(headers && { headers }) });
  const failure = (status, type, extra) => ({ status, body: JSON.stringify({ error: { message: type, type }, ...extra }) });
  const busy = failure(503, 'internal_server_error', { generationId: 'gen-5' });
  const add = (operation, payload, replies, fields) => cases.push({ kind: 'gateway', operation, payload, replies, ...fields });
  const both = (...args) => { for (const model of [false, true]) add(args[0], args[1], args[2], { ...args[3], model }); };
  const vectors = (from, to) => Array.from({ length: to - from }, (_, i) => [from + i + 0.5, 1]);
  const texts = count => Array.from({ length: count }, (_, i) => `v${i}`);
  const two = { embeddings: [[0.5], [0.25]], warnings: [] };

  for (const dimensions of [undefined, 1, 256, 3072]) both('embed', { values: ['one', 'two'], dimensions }, [reply(two)]);
  for (const sizes of [[2047], [2048], [2048, 1], [2048, 2048], [2048, 2048, 7]]) {
    const total = sizes.reduce((sum, size) => sum + size, 0);
    let from = 0;
    const replies = sizes.map(size => reply({ embeddings: vectors(from, from += size), usage: { tokens: size }, warnings: [] }));
    both('embed', { values: texts(total), maxParallelCalls: 1, dimensions: 2 }, replies);
    if (sizes.length === 1) continue;
    // The sum of counts that are no whole numbers, and of an unknown count.
    for (const counts of [[1.5, 2], [1.5, 0.5], [0.1, 0.2], [-1, 3], [1.5, null], [null, 1.5], [null, 2]]) {
      add('embed', { values: texts(total), maxParallelCalls: 1 }, replies.map((item, at) => {
        const body = JSON.parse(item.body), tokens = counts[at % 2];
        return reply({ ...body, usage: tokens === null ? null : { tokens } });
      }), { model: true });
    }
    both('embed', { values: texts(total), maxParallelCalls: 1 }, [replies[0], busy, ...replies.slice(1)]);
    // Calls at the same time: all of them, or groups of two.
    for (const maxParallelCalls of [undefined, 2, 5]) for (const counts of [[2, 3, 4], [0.1, 0.2, 0.3], [0.3, null, 0.1]]) for (const failed of [undefined, 0, 1]) {
      add('embed', { values: texts(total), maxParallelCalls }, replies.map((item, at) => at === failed ? failure(400, 'invalid_request_error')
        : reply({ ...JSON.parse(item.body), usage: counts[at] === null ? null : { tokens: counts[at] }, providerMetadata: { gateway: { at, [`call${at}`]: 1 } }, warnings: [{ type: 'other', message: `m${at}` }] }, { 'x-call': `${at}` })),
      { model: true, together: maxParallelCalls ?? replies.length });
    }
    both('embed', { values: texts(total), maxParallelCalls: 1 }, [replies[0], failure(400, 'invalid_request_error')]);
  }
  both('embed', { values: [] }, []);
  // A token count is any JSON number. Left out: -0.0, which JSON.stringify writes as 0.
  for (const tokens of ['1.5', '0', '-1', '2.0', '1e3', '1e21', '1e-7', '9007199254740993', '1e400', '"1"', 'null', '{}', 'true']) {
    add('embed', { values: ['one'] }, [{ status: 200, body: `{"embeddings":[[0.5]],"usage":{"tokens":${tokens}},"warnings":[]}` }], { model: true });
  }

  // Messages show an index as JavaScript prints the number, not as the reply writes it.
  // Left out: -0.0, which succeeds and which JSON.stringify writes as 0.
  for (const index of ['1e21', '1E+2', '2.50', '1e-7', '-1', '123456789012345678901234', '1.0', '1e400', '[2.0,null]', '"1e21"', 'null', 'true', '{}']) {
    add('rerank', { query: 'q', documents: ['one', 'two'] }, [{ status: 200, body: `{"ranking":[{"index":${index},"relevanceScore":1}],"warnings":[]}` }], { model: true });
  }

  const article = { title: 'one', text: 'first', nested: { a: [1, null] } };
  const ranking = (...rows) => ({ ranking: rows.map(([index, relevanceScore]) => ({ index, relevanceScore })), warnings: [] });
  for (const documents of [['one', 'two'], [article, { title: 'two' }], [{}, {}], [[1], ['a']]]) {
    for (const topN of [1, 2, undefined]) {
      add('rerank', { query: 'q', documents, topN }, [reply(ranking([1, 0.75], [0, 0.5]))], { model: true });
      if (topN !== undefined) add('rerank', { query: 'q', documents, topN }, [reply(ranking([1, 0.75]))]);
    }
  }

  // The model layers also report usage, warnings, metadata and responses.
  const warnings = [{ type: 'unsupported', feature: 'dimensions' }, { type: 'other', message: 'slow' }];
  for (const [operation, payload, body] of [['embed', { values: ['one', 'two'] }, two],
    ['rerank', { query: 'q', documents: ['one', 'two'] }, ranking([1, 0.75])]]) {
    const model = (replies, fields, extra) => add(operation, { ...payload, ...extra }, replies, { model: true, ...fields });
    for (const extra of [{ warnings }, { warnings: null }, { usage: { tokens: 3 } }, { usage: null }, { providerMetadata: { gateway: { cost: '0.1' } } },
      { providerMetadata: {} }, { other: 1 }]) model([reply({ ...body, ...extra }, { 'x-demo': 'a' })]);
    for (const providerOptions of [{}, { gateway: { order: ['openai'] } }, { openai: { user: 'u' }, gateway: {} }]) {
      model([reply(body)], {}, { providerOptions });
    }
    for (const headers of [{ 'X-Demo': 'a' }, { authorization: 'Bearer other' }, { 'ai-model-id': 'other' },
      { 'ai-o11y-region': 'other' }]) {
      model([reply(body)], {}, { headers });
      model([reply(body)], { observability: gatewayAbout }, { headers });
    }
    model([busy, busy, reply(body)]);
    model([busy, busy, busy]);
    model([busy], { maxRetries: 0 });
    model([busy, failure(400, 'invalid_request_error')]);
    model([failure(400, 'invalid_request_error')]);
    model([failure(404, 'model_not_found')]);
    model([failure(403, 'forbidden')]);
    model([{ ...busy, headers: { 'retry-after': '3' } }, reply(body)]);
    model([{ ...failure(429, 'rate_limit_exceeded'), headers: { 'retry-after-ms': '1500' } }, reply(body)]);
    for (const network of ['refused', 'timeout']) model([{ status: 0 }, reply(body)], { network });
    model([{ status: 0 }, { status: 0 }, { status: 0 }], { network: 'refused' });
    model([busy, reply(body)], { abort: 'request' });
    model([reply(body)], { abort: 'request' });
    model([{ status: 0 }, reply(body)], { network: 'aborted', abort: 'request' });
    for (const bad of [{}, { embeddings: 'x', ranking: 'x' }, { embeddings: [['x']], ranking: [{ index: 'x' }] },
      { ...body, warnings: 'x' }, { ...body, warnings: [{ type: 'future' }] }, { ...body, providerMetadata: 'x' }]) {
      model([reply(bad)], { maxRetries: 0 });
    }
    for (const bad of ['', 'oops', '[]', 'null']) model([{ status: 200, body: bad }], { maxRetries: 0 });
  }

  // The image layer: every request field, several images, files with a mask, usage and metadata.
  const png = 'iVBORw0KGgo=';
  const picture = (payload, body = { images: [png] }, fields = {}) => add('image', { prompt: 'Hi', ...payload }, [reply(body)], { model: true, maxRetries: 0, ...fields });
  for (const payload of [{}, { n: 1 }, { n: 3 }, { n: 20 }, { n: 5, maxImagesPerCall: 5 }, { size: '1024x1024' }, { aspectRatio: '16:9' }, { size: '', aspectRatio: '' }, { seed: 0 }, { seed: -7 }, { size: '1x1', aspectRatio: '1:1', seed: 5, n: 2 },
    { prompt: { text: 'Hi', images: [png] } }, { prompt: { text: 'Hi', images: [png, 'https://example.invalid/a.png'], mask: png } }, { prompt: { images: [`data:image/png;base64,${png}`] } },
    ...[{}, { gateway: { order: ['a'] } }, { gateway: { experimental_streamingImageDecoding: false } }, { gateway: { experimental_streamingImageDecoding: null, order: ['a'] }, openai: { quality: 'low' } }].map(providerOptions => ({ providerOptions })),
    ...[{ 'X-Demo': 'a' }, { authorization: 'Bearer other' }, { 'ai-model-id': 'other' }].map(headers => ({ headers }))]) picture(payload);
  for (const extra of [{ images: [png, png] }, { images: ['AAEC'] }, { mediaTypes: ['image/webp'] }, { mediaTypes: [null] }, { mediaTypes: [''] }, { mediaTypes: [] }, { mediaTypes: ['application/octet-stream'] }, { images: [png, 'AAEC'], mediaTypes: [null, 'image/avif'] },
    { warnings }, { usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } }, { usage: { inputTokens: 3, outputTokens: null } }, ...[1.5, 0, -1, 1e21, '2'].map(inputTokens => ({ usage: { inputTokens, outputTokens: 2, totalTokens: inputTokens } })), { usage: {} }, { providerMetadata: { gateway: { cost: '0.1', images: [{ a: 1 }, null] }, openai: { images: [] } } },
    { isRetryable: true }, { extra: 1 }, { images: [], isRetryable: false }]) picture({ n: 2 }, { images: [png], ...extra });
  for (const bad of [{}, { images: 'x' }, { images: [5] }, { images: [png], mediaTypes: 'x' }, { images: [png], mediaTypes: [5] }, { images: [png], warnings: null }, { images: [png], warnings: [{ type: 'future' }] }, { images: [png], usage: null },
    { images: [png], usage: { inputTokens: 'x' } }, { images: [png], isRetryable: 'x' }, { images: [png], providerMetadata: { a: 5 } }, { images: [png], providerMetadata: { a: { images: 5 } } }]) picture({}, bad);
  for (const type of ['authentication_error', 'invalid_request_error', 'forbidden']) add('image', { prompt: 'Hi' }, [failure(type === 'authentication_error' ? 401 : 400, type)], { model: true });
  for (const bad of ['', 'oops', '[]', 'null']) add('image', { prompt: 'Hi' }, [{ status: 200, body: bad }], { model: true, maxRetries: 0 });
  // Metadata of a provider without its images list makes generateImage fail with a TypeError, so it is left out.
  const drawn = reply({ images: [png] }), down = failure(503, 'internal_server_error');
  for (const replies of [[down, drawn], [{ ...down, headers: { 'retry-after': '3' } }, drawn], [{ ...failure(429, 'rate_limit_exceeded'), headers: { 'retry-after-ms': '1500' } }, drawn],
    [failure(500, 'internal_server_error'), down, drawn], [down, down, down], [down, failure(400, 'invalid_request_error')], [down, reply({ images: [] }), drawn], [reply({ images: [] }), down, drawn]]) {
    for (const maxRetries of [undefined, 0, 1]) add('image', { prompt: 'Hi' }, replies, { model: true, maxRetries });
    add('image', { prompt: 'Hi', n: 2 }, replies, { model: true });
  }
  // A reply without images is asked for again.
  add('image', { prompt: 'Hi', n: 2 }, [reply({ images: [] }), reply({ images: [png], usage: { totalTokens: 2 } })], { model: true });
  picture({}, { images: [png] }, { observability: gatewayAbout, headers: ['X-Host: h'], callHeaders: ['X-Call: c'], team: 't' });

  // Each operation sends the headers of its deployment.
  const abouts = [gatewayAbout, { region: 'fra1' }, { requestId: 'r' }, { deploymentId: '', environment: 'production' }];
  const ready = [
    ['embed', undefined, two], ['rerank', undefined, ranking([1, 0.75])],
    ['video-start', { prompt: 'Hi' }, { operation: { id: 'v' } }], ...[true, false, null].map(generateAudio => ['video-start', { prompt: 'Hi', generateAudio }, { operation: { id: 'v' } }]), ['video-status', { operation: { id: 'v' } }, { status: 'pending' }],
    ...['batch-status', 'batch-cancel', 'batch-results'].map(name => [name, { batch: { version: 1, provider: 'gateway.batch', id: 'b' } }, { status: 'pending' }]),
    ['batch-start', { requests: [{ type: 'text', id: 'r', model: 'openai/demo', prompt: 'Hi' }] }, { batchId: 'b', status: 'pending' }],
    ['image', { prompt: 'Hi' }, { images: ['iVBORw0KGgo='] }], ['speech', { text: 'Hi' }, { audio: 'SUQzBAAAAAAAAA==' }],
    ['transcribe', { data: 'SUQzBAAAAAAAAA==' }, { text: 'Hi' }],
    ...['decision', 'evaluation'].map(name => [name, { state: 'Ada', questions: { q: { type: 'boolean', instructions: 'Is it?' } } },
      { answers: { q: { type: 'boolean', probability: 1 } }, usage: { inputTokens: 3, outputTokens: 2 } }]),
    ['video', { prompt: 'Hi' }, `data: ${JSON.stringify({ type: 'result', videos: [{ type: 'base64', data: 'AAAAIGZ0eXBpc29t', mediaType: 'video/mp4' }], warnings: [] })}\n\n`],
    ['extraction', { state: 'Ada', fields: { q: { type: 'text', description: 'Name' } } }, { answers: { q: { type: 'text', candidates: [{ value: 'Ada', confidence: 1 }] } } }],
  ];
  const oneCall = [undefined, ['X-Demo: call', 'ai-o11y-region: call', 'AI-Model-Id: call', 'ai-image-model-specification-version: 1', 'Authorization: Bearer call'],
    ['ai-gateway-auth-method: oidc', 'content-type: text/plain']];
  // Each operation uses the same credentials.
  for (const login of [{ key: '' }, { key: '', oidc: oidcToken }, { oidc: oidcToken, team: 'team_1' }, { team: 'my-team', headers: ['X-Vercel-Ai-Gateway-Team: other'] }, { key: '', oidc: oidcToken, team: 't', baseURL: 'https://gateway.example.test/v1' }]) {
    for (const [operation, payload, body] of ready) {
      add(operation, payload, [typeof body === 'string' ? { status: 200, headers: { 'content-type': 'text/event-stream' }, body } : reply(body)], login);
      if (login.key !== '' || login.oidc) add(operation, payload, [{ status: 401, body: '{"error":{"message":"m","type":"authentication_error"}}' }], login);
    }
    for (const [operation, payload, body] of [['embed', { values: ['a', 'b'] }, two], ['rerank', { query: 'q', documents: ['a', 'b'] }, ranking([1, 0.75])]]) add(operation, payload, [reply(body)], { model: true, ...login });
  }
  for (const observability of abouts) {
    for (const callHeaders of oneCall) for (const [operation, payload, body] of ready) {
      const once = operation.startsWith('video') || operation.startsWith('batch') ? {} : { maxRetries: 0 };
      add(operation, payload, [typeof body === 'string' ? { status: 200, headers: { 'content-type': 'text/event-stream' }, body } : reply(body)], { observability, callHeaders });
      add(operation, payload, [typeof body === 'string' ? { status: 200, headers: { 'content-type': 'text/event-stream' }, body } : reply(body)], { observability, callHeaders, headers: ['ai-o11y-region: host', 'X-Demo: a'] });
      add(operation, payload, [{ status: 401, body: '{"error":{"message":"m","type":"authentication_error"}}' }], { observability, callHeaders, ...once });
    }
  }
  // Numbers of the reply in the text of an error, as String(number) writes them.
  for (const generationId of [1e20, 123456789012345680000, 1e21, 1.5e21, 123456789012345680000000, 1.7976931348623157e308,
    1e-5, 0.000001, 1.5e-6, 1e-7, 1.25e-7, 5e-324, -1e21, -1e-7, 0.1, 100, 12.5]) {
    add('embed', undefined, [{ status: 403, body: JSON.stringify({ error: { message: 'm', type: 'forbidden' }, generationId }) }], {});
  }
  return cases;
}

async function steeringReference(input) {
  const steering = ai.experimental_createSteering();
  // Calls and parts are separate lists: JavaScript scheduling alone decides how a reader and a request interleave.
  const calls = [], parts = [], outcomes = [], pending = [], seen = new Set();
  const add = entry => {
    const { id, text, content, providerOptions, queued, interrupt } = entry;
    const message = content === undefined ? text
      : { role: 'user', content, ...(providerOptions !== undefined && { providerOptions }) };
    const outcome = queued ? steering.queue(message, { id }) : steering.steer(message, { id, interrupt });
    // A repeated ID returns the first outcome, which is already recorded.
    if (!seen.has(id)) pending.push(outcome.then(value => { outcomes.push(value); }));
    seen.add(id);
  };
  const used = new Set();
  const caller = new AbortController();
  const arrive = (step, when) => (input.during ?? []).forEach((entry, index) => {
    if (entry.step !== step || entry.when !== when || used.has(index)) return;
    used.add(index);
    if (entry.abort) caller.abort(); else add(entry);
  });
  for (const entry of input.messages ?? []) add(entry);
  let replies = 0, current = 0;
  const fetch = async (_url, init) => {
    // The SDK still calls the model after an interrupt during prepareStep, with an aborted signal.
    init.signal?.throwIfAborted();
    calls.push({ request: JSON.parse(init.body) });
    const reply = input.replies[replies++];
    if (reply.status === 0) {
      arrive(current, 'request');
      init.signal.throwIfAborted();
      throw new DOMException('Aborted', 'AbortError');
    }
    return new Response(reply.body, { status: reply.status, headers: {
      'content-type': input.stream && reply.status === 200 ? 'text/event-stream' : 'application/json' } });
  };
  const texts = [], failed = [], added = [];
  const tools = input.tool && { lookup: ai.tool({ description: 'd', inputSchema: ai.jsonSchema({ type: 'object' }), ...(input.tool !== 'none' && { execute: async () => '42' }) }) };
  for (let run = 0; run < (input.reuse ? 2 : 1); run++) {
    const settings = {
      model: telemetryModels[input.provider](fetch), prompt: 'begin', maxRetries: 0,
      stopWhen: ai.isStepCount(input.limit ?? 1), experimental_steering: steering, abortSignal: caller.signal,
      ...(tools && { tools, ...(input.tool === 'approval' && { toolApproval: { lookup: 'user-approval' } }) }),
      prepareStep: ({ stepNumber, messages, experimental_steeringMessages: given }) => {
        current = stepNumber;
        if (given) calls.push({ added: given });
        calls.push({ prepare: stepNumber });
        arrive(stepNumber, 'prepare');
        return stepNumber === input.removeStep
          ? { messages: messages.filter(message => message.content !== input.removeText) } : {};
      },
      onStepEnd: ({ stepNumber }) => arrive(stepNumber, 'end'),
    };
    try {
      if (input.stream) {
        const result = ai.streamText({ ...settings, onError: () => {} });
        for await (const part of result.stream) parts.push(part.type === 'steering-message' ? part : part.type);
        texts.push(await result.text);
        added.push(...await result.steps);
      } else {
        const result = await ai.generateText(settings);
        texts.push(result.text);
        added.push(...result.steps);
      }
      failed.push(false);
    } catch {
      failed.push(true);
    }
  }
  await Promise.all(pending.splice(0));
  for (const entry of input.late ?? []) add(entry);
  await Promise.all(pending);
  // A cancelled Blood stream fails with Cancelled and has no abort part.
  return { calls, ...(!caller.signal.aborted && { parts }), texts, failed, steps: added.map(step => step.experimental_steeringMessages ?? []), outcomes };
}

// A message that arrives while the agent waits for a background tool ends the wait.
// It may ask for an interrupt, but no model call runs then, so none is made twice.
async function heldReference(input) {
  const steering = ai.experimental_createSteering();
  const bodies = [], outcomes = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const model = createAnthropic({ apiKey: 'synthetic', fetch: async (_url, init) => {
    init.signal?.throwIfAborted();
    const step = bodies.length;
    bodies.push(JSON.parse(init.body));
    if (step === 1) {
      setTimeout(() => input.messages.forEach(({ id, text, interrupt }) => {
        const outcome = steering.steer(text, { id, interrupt });
        outcomes.push(outcome);
      }), 25);
    }
    if (step === 2) release();
    const body = input.responses[step];
    return new Response(body, { headers: { 'content-type': input.stream ? 'text/event-stream' : 'application/json' } });
  } });
  const settings = { model: model('claude-new'), prompt: 'Hi', maxOutputTokens: 1024, maxRetries: 0, toolCallConcurrency: 1,
    experimental_steering: steering, stopWhen: ai.isStepCount(4), tools: {
      work: ai.tool({ inputSchema: ai.jsonSchema({ type: 'object' }), providerOptions: { anthropic: { async: true } },
        execute: async () => { await gate; return 'ok'; } }),
      wait: model.tools.wait_20261101({}),
    } };
  const result = input.stream ? ai.streamText(settings) : await ai.generateText(settings);
  if (input.stream) await result.consumeStream();
  const steps = await result.steps;
  return { bodies, texts: steps.map(step => step.text), calls: steps.map(step => step.toolCalls.map(call => call.toolCallId)),
    outcomes: await Promise.all(outcomes) };
}

// A repeated ID has one outcome in Blood. The SDK returns that same outcome for each send.
const projectHeld = value => ({ ...value, outcomes: value.outcomes.filter((entry, index) =>
  value.outcomes.findIndex(other => other.id === entry.id) === index) });

function heldCases() {
  const cases = [];
  const use = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
  const done = [{ type: 'text', text: 'done' }];
  const reply = (stream, content, index) => {
    const message = { type: 'message', role: 'assistant', id: `msg-${index}`, model: 'claude-new', stop_sequence: null,
      stop_reason: content.some(part => part.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } };
    if (!stream) return JSON.stringify({ ...message, content });
    const rows = [{ type: 'message_start', message: { ...message, content: [], stop_reason: null } }];
    content.forEach((part, at) => rows.push(
      { type: 'content_block_start', index: at, content_block: part.type === 'text' ? { type: 'text', text: '' } : { ...part, input: {} } },
      { type: 'content_block_delta', index: at, delta: part.type === 'text' ? { type: 'text_delta', text: part.text }
        : { type: 'input_json_delta', partial_json: JSON.stringify(part.input) } },
      { type: 'content_block_stop', index: at }));
    rows.push({ type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' });
    return rows.map(row => `event: ${row.type}\ndata: ${JSON.stringify(row)}\n\n`).join('');
  };
  const now = { id: 'm1', text: 'now', interrupt: true }, note = { id: 'm2', text: 'note' };
  for (const stream of [false, true]) {
    for (const turn of [[use('b', 'wait')], [], done, [use('b', 'wait', { timeout_seconds: 4 })]]) {
      for (const messages of [[now], [note], [now, note], [note, now], [now, { ...now, text: 'again' }], [now, { ...note, interrupt: true }]]) {
        cases.push({ kind: 'held', stream, messages,
          responses: [[use('a', 'work')], turn, [use('d', 'wait')], done].map((content, index) => reply(stream, content, index)) });
      }
    }
  }
  return cases;
}

function steeringCases() {
  const cases = [];
  const pixel = 'iVBORw0KGgo=';
  const contents = [
    { content: 'hello' }, { content: '' }, { content: [{ type: 'text', text: 'hello' }] },
    { content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] },
    { content: [{ type: 'file', mediaType: 'image/png', data: pixel }] },
    { content: [{ type: 'text', text: 'see' }, { type: 'image', image: pixel, mediaType: 'image/png' }] },
    { content: [{ type: 'file', mediaType: 'image/png', data: pixel }, { type: 'text', text: 'after' }] },
    { content: [{ type: 'file', mediaType: 'application/pdf', data: 'JVBERi0=', filename: 'a.pdf' }] },
    { content: 'hello', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } },
    { content: [{ type: 'text', text: 'hello', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } }] },
  ];
  const halt = { status: 0 };
  for (const stream of [false, true]) {
    const done = provider => provider === 'chat'
      ? (stream ? chatStream({ content: 'done' }, 'stop') : chatReply({ content: 'done' })) : providerReplies[provider][stream ? 1 : 0];
    const finish = reason => stream ? chatStream({ content: 'cut' }, reason)
      : { status: 200, body: JSON.stringify({ choices: [{ index: 0, message: { content: 'cut' }, finish_reason: reason }], usage: telemetryUsage }) };
    const add = (fields, provider = 'chat', replies = Array(6).fill(done(provider))) =>
      cases.push({ kind: 'steering', provider, stream, replies, ...fields });
    for (const provider of ['chat', 'responses', 'anthropic', 'google']) {
      for (const content of contents) {
        add({ messages: [{ id: 'a', ...content }] }, provider);
        add({ limit: 2, messages: [{ id: 'q', ...content, queued: true }] }, provider);
        add({ limit: 2, during: [{ when: 'end', step: 0, id: 'e', ...content }] }, provider);
      }
    }
    const [text, parts] = [{ id: 'a', text: 'first' }, { id: 'p', ...contents[3] }];
    for (const reason of ['stop', 'length', 'content_filter']) for (const limit of [1, 2, 3]) {
      add({ limit, messages: [text, parts, { id: 'q', text: 'later', queued: true }],
        late: [{ id: 'l', text: 'late' }, { id: 'm', text: 'late', queued: true }, { id: 'a', text: 'again' }, { id: 'n', ...contents[4], interrupt: true }] },
      'chat', [finish(reason), finish(reason), finish(reason)]);
    }
    for (const removeText of ['first', 'begin', 'none']) add({ messages: [text, parts], removeStep: 0, removeText });

    // Interrupts before the run and between steps only wait for the next step.
    const cut = { id: 'i', text: 'now', interrupt: true };
    add({ messages: [cut] });
    add({ limit: 2, messages: [{ ...cut, queued: true }] });
    for (const when of ['end', 'prepare']) for (const step of [0, 1]) for (const message of [cut, { ...cut, ...contents[5] }, { ...cut, interrupt: false }]) {
      add({ limit: 3, messages: [text, { id: 'q', text: 'later', queued: true }], during: [{ when, step, ...message }] });
    }
    add({ messages: [text], during: [{ when: 'prepare', step: 0, ...cut }, { when: 'prepare', step: 0, id: 'j', text: 'too' }] });
    add({ messages: [text], removeStep: 0, removeText: 'first', during: [{ when: 'prepare', step: 0, ...cut }] });
    add({ messages: [text], removeStep: 0, removeText: 'now', during: [{ when: 'prepare', step: 0, ...cut }] });
    // An interrupt stops the request in flight.
    for (const provider of ['chat', 'responses', 'anthropic', 'google']) {
      add({ messages: [text], during: [{ when: 'request', step: 0, ...cut }] }, provider, [halt, done(provider)]);
    }
    add({ limit: 2, messages: [text, parts], during: [{ when: 'request', step: 0, ...cut, ...contents[5] }, { when: 'end', step: 0, id: 'e', text: 'more' }] },
      'chat', [halt, done('chat'), done('chat')]);
    add({ limit: 2, during: [{ when: 'end', step: 0, id: 'e', text: 'more' }, { when: 'request', step: 1, ...cut }] },
      'chat', [done('chat'), halt, done('chat')]);
    // A caller abort ends the run, also when an interrupt arrives with it.
    for (const when of ['prepare', 'request', 'end']) for (const step of [0, 1]) for (const extra of [[], [{ when, step, ...cut }]]) {
      // A Blood stream does not poll for messages after an abort during prepare.
      if (stream && when === 'prepare' && extra.length) continue;
      const replies = Array(3).fill(done('chat'));
      if (when === 'request') replies.splice(step, 0, halt);
      add({ limit: 3, messages: [text, { id: 'q', text: 'later', queued: true }, { id: 'r', text: 'last', queued: true }],
        during: [...extra, { when, step, abort: true }], late: [{ id: 'l', text: 'late' }] }, 'chat', replies);
    }
    // The answers of tools go on without the messages that an abort dropped.
    for (const step of [0, 1]) for (const extra of [[], [{ when: 'end', step, ...cut }]]) {
      const use = id => stream ? chatStream({ tool_calls: [{ index: 0, ...chatCall(id, 'lookup') }] }, 'tool_calls') : chatReply({ content: null, tool_calls: [chatCall(id, 'lookup')] });
      add({ tool: 'run', limit: 4, messages: [text, { id: 'q', text: 'later', queued: true }], during: [...extra, { when: 'end', step, abort: true }],
        late: [{ id: 'l', text: 'late' }] }, 'chat', [use('c1'), use('c2'), done('chat'), done('chat')]);
    }
    // Messages wait for the results of the tools. A call without a result ends the run.
    for (const tool of ['run', 'none', 'approval']) for (const limit of [1, 2, 3, 5]) for (const during of [[], [{ when: 'end', step: 0, id: 'e', text: 'more' }], [{ when: 'end', step: 1, id: 'e', ...contents[3] }]]) {
      const use = id => stream ? chatStream({ tool_calls: [{ index: 0, ...chatCall(id, 'lookup') }] }, 'tool_calls') : chatReply({ content: null, tool_calls: [chatCall(id, 'lookup')] });
      add({ tool, limit, messages: [text, { id: 'q', text: 'later', queued: true }], during, late: [{ id: 'l', text: 'late' }] }, 'chat', [use('c1'), use('c2'), done('chat'), done('chat'), done('chat')]);
    }
    if (!stream) add({ messages: [text], reuse: true, late: [cut] });
    if (!stream) add({ limit: 2, messages: [{ id: 'q', text: 'later', queued: true }], late: [cut] }, 'chat', [refusal]);
  }
  return cases;
}

// A run in which a local caller executes the tools that the caller settings give it.
async function callerRunReference(input) {
  const calls = [], parts = [];
  // The calls of one step take their turns, as in a run without parallel tools. A tool inside a caller does not wait.
  let last = Promise.resolve();
  const inTurn = async (options, run) => {
    if (options.inside) return run();
    const before = last;
    let done;
    last = new Promise(resolve => { done = resolve; });
    await before;
    try { return await run(); } finally { setTimeout(done); }
  };
  const make = name => ai.tool({ description: name, inputSchema: ai.jsonSchema({ type: 'object' }),
    execute: (value, options) => inTurn(options, async () => { calls.push({ run: name, input: value }); return { ran: name }; }) });
  const local = ai.experimental_toolCaller(make('local'), { type: 'local',
    bind: targets => ({ ...make('local'), description: 'calls ' + Object.entries(targets).map(([name, { providerOptions }]) => name + (providerOptions ? JSON.stringify(providerOptions) : '')), execute: (value, options) => inTurn(options, async () => {
      calls.push({ caller: 'local', targets: Object.entries(targets).map(([name, target]) => [name, target.providerOptions ?? null]) });
      if (!Object.hasOwn(targets, value.name ?? '')) throw new Error('no target');
      return { from: 'local', got: await targets[value.name].execute(value.input, { ...options, inside: true }) };
    }) }),
    ...(input.announce && { prepareModelMessage: targets => input.announce === 'text' ? 'sees ' + Object.keys(targets) : undefined }) });
  const remote = ai.experimental_toolCaller(make('remote'), { type: 'provider',
    prepareProviderOptions: () => ({ anthropic: { allowedCallers: ['code_execution_20260120'] } }) });
  let replies = 0;
  const fetch = async (_url, init) => {
    calls.push({ request: JSON.parse(init.body) });
    const reply = input.replies[replies++];
    return new Response(reply.body, { status: reply.status, headers: { 'content-type': input.stream ? 'text/event-stream' : 'application/json' } });
  };
  const settings = { model: telemetryModels[input.provider](fetch), prompt: input.prompt, maxRetries: 0, stopWhen: ai.isStepCount(input.limit),
    tools: { local, remote, hidden: make('hidden'), other: make('other') }, activeTools: input.active, experimental_toolCallers: input.callers };
  let result;
  if (input.stream) {
    result = ai.streamText({ ...settings, onError: () => {} });
    for await (const part of result.stream) parts.push(part.type);
  } else result = await ai.generateText(settings);
  const steps = (await result.steps).map(step => [step.text, step.content.filter(part => part.type === 'tool-result' || part.type === 'tool-error')
    .map(part => [part.type, part.toolName, part.output ?? null, part.type === 'tool-error' ? String(part.error) : null])]);
  return { steps, calls, parts };
}

function callerRunCases() {
  const cases = [], direct = 'AI_SDK_DIRECT_TOOL_CALL';
  const call = (id, name, value) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(value) } });
  const through = (id, name) => call(id, 'local', { name, input: { from: id } });
  const turns = {
    bound: [[through('a', 'hidden')]],
    twice: [[through('a', 'hidden')], [through('b', 'hidden')]],
    both: [[through('a', 'hidden'), through('b', 'other')]],
    refused: [[through('a', 'nobody')], [through('b', 'hidden')]],
    direct: [[call('a', 'hidden', { from: 'a' })]],
    mixed: [[call('a', 'other', { from: 'a' }), through('b', 'other')]],
    remote: [[call('a', 'remote', {})], [through('b', 'other')]],
  };
  const routes = [{ hidden: ['local'] }, { hidden: ['local'], other: ['local'] }, { hidden: ['local', direct] }, { hidden: ['remote', 'local'] },
    { hidden: ['local', 'remote'] }, { hidden: [] }, { hidden: ['remote'], other: [direct, 'local'] }, { hidden: ['local'], local: [direct] }, { local: [], hidden: ['local'] }, {}];
  for (const stream of [false, true]) for (const announce of [undefined, 'text', 'nothing']) for (const [name, script] of Object.entries(turns)) for (const callers of routes) {
    const replies = [...script.map(items => stream ? chatStream({ tool_calls: items.map((item, index) => ({ index, ...item })) }, 'tool_calls')
      : chatReply({ content: null, tool_calls: items })), stream ? chatStream({ content: 'done' }, 'stop') : chatReply({ content: 'done' })];
    const base = { kind: 'caller-run', provider: 'chat', stream, announce, callers, prompt: 'Hi', limit: 5, replies };
    cases.push(base);
    if (name !== 'twice') continue;
    cases.push({ ...base, prompt: 'sees hidden' }, { ...base, limit: 1 }, { ...base, active: ['local', 'hidden'] }, { ...base, active: ['local', 'other'] });
  }
  return cases;
}

async function batchResultsReference(input) {
  const fetch = async () => new Response(input.response.body, { headers: { 'content-type': 'application/x-ndjson' } });
  const rows = [];
  try {
    const results = ai.experimental_getBatchResults({ provider: createGateway({ apiKey: 'synthetic', fetch }), maxRetries: 0, batch: input.payload.batch });
    for await (const row of results) rows.push(row);
  } catch (error) {
    // Only failures that the SDK raises on purpose count as expected.
    assert.match(error.message, /^(Tool call .* not found|Invalid data content|Type validation failed|JSON parsing failed)/);
    return { failed: true };
  }
  return { rows };
}

function batchResultsCases() {
  const cases = [];
  const line = (content, extra = {}) => ({ type: 'text', id: 'r', status: 'succeeded', result: { content, finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, ...extra } });
  const add = (...lines) => cases.push({ kind: 'preview', provider: 'gateway', model: 'openai/demo', operation: 'batch-results',
    payload: { batch: { version: 2, id: 'b', provider: 'gateway.batch' } },
    response: { status: 200, body: lines.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join('\n') } });
  const call = (extra = {}) => ({ type: 'tool-call', toolCallId: 'c', toolName: 't', input: '{"a":1}', ...extra });
  const result = (extra = {}) => ({ type: 'tool-result', toolCallId: 'c', toolName: 't', result: { ok: 1 }, ...extra });
  const text = { type: 'text', text: 'x' };
  const metadata = { p: { q: 1 } };
  const inputs = ['{"a":1}', '', ' ', '{x', '[1]', '5', 'null', '"s"', '{"__proto__":1}', '{"a":{"constructor":{"prototype":1}}}', '{"é":"\u00e9"}'];
  const flags = [{}, { providerExecuted: true }, { dynamic: true }, { providerExecuted: true, dynamic: true }, { providerExecuted: false, dynamic: false }];
  for (const input of inputs) for (const flag of flags) add(line([call({ input, ...flag })]));
  for (const input of [{ a: 1 }, 5, null, undefined, true]) add(line([call({ input })]));
  for (const flag of flags) for (const extra of [{}, { isError: true }, { isError: false, providerMetadata: metadata }, { result: null, providerMetadata: null }, { preliminary: true, dynamic: true }]) {
    add(line([call({ ...flag, providerMetadata: metadata }), result(extra), text]));
    add(line([result(extra), call(flag)]));
  }
  add(line([call({ providerMetadata: null, title: 'T', extra: 1 })]));
  add(line([call({ toolCallId: undefined })]));
  add(line([call({ toolName: undefined })]));
  add(line([call(), call({ toolName: 'u', input: '{}' }), call({ toolCallId: 'd' })]));
  add(line([result()]));
  add(line([call(), result({ toolCallId: 'd' })]));
  add(line([call(), { type: 'tool-approval-request', approvalId: 'p', toolCallId: 'c' }]));
  add(line([{ type: 'tool-approval-request', approvalId: 'p', toolCallId: 'c' }]));
  add(line([{ type: 'source', sourceType: 'url', id: 's', url: 'https://example.invalid', title: 't', extra: 1 }, { type: 'custom', kind: 'a.b', providerMetadata: {} }]));
  for (const type of ['file', 'reasoning-file']) for (const data of ['aGk=', '', '!!', 5, [1], null]) for (const providerMetadata of [undefined, null, metadata]) {
    if (data === null) continue;
    add(line([{ type, mediaType: 'image/png', data: { type: 'data', data }, providerMetadata, extra: 1 }, text]));
  }
  add(line([{ type: 'file', data: { type: 'data', data: 'aGk=' } }]));
  add(line([{ type: 'later', a: 1 }, text, {}]));
  add(line([text], { warnings: [{ type: 'other' }], structuredOutputText: 'y', request: { body: 1 }, headers: {} }));
  const ended = (id, status) => ({ type: 'text', id, status });
  add(ended('a', 'expired'), line([call()]), ended('a', 'cancelled'), '', '  ', ended('z', 'failed'));
  add({ ...ended('i', 'succeeded'), type: 'image', result: { images: ['aGk='], warnings: [], response: {} } });
  add({ ...ended('', 'expired') });
  add({ id: 'r', status: 'expired' });
  return cases;
}

function projectBatchResults(value) {
  if (!Array.isArray(value)) return value;
  const rows = value.find(entry => entry[0] === 'result');
  return rows ? { rows: rows[1] } : { failed: true };
}

// The browser objects that AbstractRealtimeSession needs. Nothing leaves the process.
class ScriptedSocket {
  static OPEN = 1;
  static current;
  readyState = 1;
  bufferedAmount = 0;
  constructor(url, protocols) {
    ScriptedSocket.current = this;
    if (ScriptedSocket.told) ScriptedSocket.log.push({ open: url, protocols: protocols ?? [] });
  }
  send(data) { ScriptedSocket.log.push(JSON.parse(data)); }
  close() { this.readyState = 3; ScriptedSocket.log.push('close'); }
}

class ReferenceSession extends ai.Experimental_AbstractRealtimeSession {
  setState() {}
  get view() { return this.state; }
}

// A model whose events already have the form of the SDK, with the abilities of the case.
const scriptedRealtime = capabilities => ({ specificationVersion: 'v4', provider: 'mock', modelId: 'demo', capabilities,
  parseServerEvent: raw => raw, serializeClientEvent: event => event, buildSessionConfig: config => config,
  getWebSocketConfig: ({ url }) => ({ url }),
  getServerWebSocketConfig: async () => ({ url: 'wss://example.invalid/live', headers: { 'x-key': 'synthetic' } }) });

// Where the models of the providers expect a client secret.
const secretModels = {
  openai: createOpenAI({ apiKey: 'synthetic' }).experimental_realtime('gpt-realtime'), xai: createXai({ apiKey: 'synthetic' }).experimental_realtime('grok-voice'),
  google: createGoogle({ apiKey: 'synthetic' }).experimental_realtime('gemini-live'), gateway: createGateway({ apiKey: 'synthetic' }).experimental_realtime('openai/gpt-realtime'),
  team: createGateway({ apiKey: 'synthetic', teamIdOrSlug: 'my-team/ä?' }).experimental_realtime('openai/gpt-realtime') };

/** A realtime model of the Gateway from the settings of a case. */
const gatewayRealtime = ({ model, api, baseURL, headers, ...login }) => createGateway({ ...gatewayLogin(login), baseURL,
  headers: headers && Object.fromEntries(headers.map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()])) }).experimental_realtime(model, api && { api });

// A model for a case that chooses its connection. Its provider transport follows the steps.
function connectedModel(input, log, transport) {
  const model = scriptedRealtime(input.capabilities);
  model.getWebSocketConfig = input.secret === 'none' ? undefined : options => secretModels[input.secret ?? 'openai'].getWebSocketConfig(options);
  if (!input.unprovided) model.createTransport = callbacks => {
    transport.callbacks = callbacks;
    return {
      async connect({ api, sessionConfig }) { log.push({ join: api, ...(sessionConfig && { config: sessionConfig }) }); if (input.join) throw new Error(input.join); },
      async sendEvent(event, writable) { if (writable?.() === false) throw new Error('late'); if (transport.rejects) throw new Error(transport.rejects); log.push(JSON.parse(JSON.stringify(event))); },
      close() { log.push('leave'); return new Promise((resolve, reject) => { transport.settle = text => text === true ? resolve() : reject(new Error(text)); if (input.leave) reject(new Error(input.leave)); }); },
      async finish() {}, async stopCapture() {}, async startCapture() {}, stopPlayback() {}, async resumePlayback() {},
      dispose() { log.push('close'); },
    };
  };
  return model;
}

async function realtimeReference(input) {
  const saved = { WebSocket: globalThis.WebSocket, AudioContext: globalThis.AudioContext, fetch: globalThis.fetch };
  const sent = [], calls = [], errors = [], refused = [], views = [], returned = new Set();
  ScriptedSocket.log = sent;
  globalThis.WebSocket = ScriptedSocket;
  const source = { connect() {}, disconnect() {}, start() {}, stop() {} };
  globalThis.AudioContext = class {
    state = 'suspended'; currentTime = 0; destination = {};
    close() { return Promise.resolve(); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createBufferSource() { return { ...source }; }
    createBuffer(_channels, length) { return { duration: length / 24000, getChannelData: () => new Float32Array(length), copyToChannel() {} }; }
  };
  const transport = {};
  ScriptedSocket.told = input.api !== undefined;
  ScriptedSocket.current = undefined;
  globalThis.fetch = async (url, init) => {
    if (!input.api) return Response.json({ token: 'synthetic', url: 'wss://example.invalid/v1/realtime' });
    sent.push({ post: url, body: JSON.parse(init.body) });
    return new Response(input.setup?.body ?? JSON.stringify({ token: 'synthetic', url: 'wss://example.invalid/v1/realtime' }), { status: input.setup?.status ?? 200 });
  };
  const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve)); };
  // The time limits run out only in a step that waits for them.
  const limit = input.steps.some(step => step.timeout) ? { startupTimeoutMs: 60, closeTimeoutMs: 60 } : {};
  const session = new ReferenceSession({
    model: input.gateway ? gatewayRealtime(input.gateway) : input.api ? connectedModel(input, sent, transport) : input.capabilities ? scriptedRealtime({ connections: ['client-secret-websocket'], ...input.capabilities })
      : createOpenAI({ apiKey: 'synthetic' }).experimental_realtime('gpt-realtime'),
    api: input.api ?? { token: 'https://example.invalid/setup' }, sessionConfig: input.sessionConfig, maxEvents: input.maxEvents, ...limit,
    onToolCall: ({ toolCall }) => {
      calls.push(toolCall);
      const tool = input.tools?.[toolCall.toolName];
      if (tool?.fail !== undefined) throw new Error(tool.fail);
      return tool?.output;
    },
    // A refused command is also an error of the transport. It is the same object.
    onError: error => { errors.push(error); },
  });
  const connect = async () => {
    const before = ScriptedSocket.current;
    await session.connect({ capture: false });
    const socket = ScriptedSocket.current;
    if (input.fails && socket !== before) {
      socket.onerror();
      socket.onclose({ reason: '', wasClean: false, ...input.fails });
    } else socket?.onopen?.();
    await settle();
  };
  const view = () => views.push(plainJSON(session.view));
  try {
    await connect();
    view();
    for (const [index, step] of input.steps.entries()) {
      const broken = session.view.status === 'error';
      // The caller of a provider transport also gets its failures in onError.
      const refuse = error => { if (transport.rejects) return refused.push([index, 'ended']); returned.add(error); refused.push([index, error.message]); };
      try {
        const socket = ScriptedSocket.current;
        transport.rejects = step.rejects;
        if (transport.callbacks && ['server', 'fatal', 'closed', 'settled'].some(name => name in step)) {
          if (step.problem) transport.callbacks.onError(new Error(step.problem));
          if (step.fatal) transport.callbacks.onFatalError(new Error(step.fatal));
          else if (step.settled) transport.settle(step.settled);
          else if (step.closed) transport.callbacks.onClose(step.closed.reason ? new Error(step.closed.reason) : undefined);
          else await transport.callbacks.onEvent(step.server);
        } else
        if ('server' in step || 'raw' in step) socket?.onmessage?.({ data: step.raw ?? JSON.stringify(step.server) });
        else if (step.closed) socket?.onclose?.({ reason: '', wasClean: true, ...step.closed });
        else if (step.timeout) await new Promise(resolve => setTimeout(resolve, 90));
        // The promise of session-close ends with the session, in a later step.
        else if (step.event?.type === 'session-close') void session.sendEvent(step.event);
        else if (step.event) await session.sendEvent(step.event);
        else if ('text' in step) session.sendTextMessage(step.text);
        else if ('output' in step) session.addToolOutput(step.callId, step.output);
        else if ('modalities' in step) session.requestResponse({ modalities: step.modalities });
        else if (step.act === 'respond') session.requestResponse();
        else if (step.act === 'cancel') session.cancelResponse();
        else if (step.act === 'commit') session.commitAudio();
        else if (step.act === 'clear') session.clearAudioBuffer();
        else if (step.act === 'audio') session.sendAudio('AQI=');
        else if (step.act === 'close') session.disconnect();
        else if (step.act === 'finish') void session.close({ eventId: step.id });
        else await connect();
      } catch (error) {
        assert(!(error instanceof TypeError || error instanceof RangeError), error);
        refuse(error);
      }
      await settle();
      if (!broken && session.view.status === 'error') refused.push([index, 'ended']);
      view();
    }
    // dispose() closes the socket again, so copy the log first.
    return { sent: [...sent], views, calls, errors: errors.filter(error => !returned.has(error)).map(error => error.message), refused };
  } finally {
    session.dispose();
    Object.assign(globalThis, saved);
  }
}

const plainJSON = value => JSON.parse(JSON.stringify(value));

// Every way to connect: what the application is asked, the address and the protocols of the socket, and each refusal.
function realtimeConnectionCases() {
  const cases = [], known = ['client-secret-websocket', 'server-websocket', 'provider'];
  const started = { server: { type: 'session-created', sessionId: 's' } }, live = { server: { type: 'session-started', sessionId: 's' } }, lifecycle = { startup: 'session-start', finalization: 'session-close' };
  const token = { token: 'https://example.invalid/setup' }, relay = { websocket: 'wss://relay.example/live' }, provider = { provider: '/api/voice' };
  const add = (api, fields = {}) => cases.push({ kind: 'realtime', api, steps: [started], ...fields, capabilities: { connections: known, ...fields.capabilities } });
  const sessionConfig = { instructions: 'Be brief', tools: [{ type: 'function', name: 'own', parameters: {} }] };
  for (const secret of [...Object.keys(secretModels), 'none']) for (const config of [undefined, {}, sessionConfig]) add(token, { secret, ...(config && { sessionConfig: config }) });
  // A token with spaces fits a query, but no subprotocol: a real WebSocket refuses it, and so does Blood.
  add(token, { secret: 'google', setup: { body: JSON.stringify({ token: ' t&ä ', url: 'wss://a.example/x' }) } });
  // The answer of the application.
  const good = { token: 't', url: 'wss://a.example/x' }, setup = (body, status) => add(token, { setup: { ...(body !== undefined && { body }), ...(status && { status }) }, sessionConfig });
  for (const status of [200, 201, 299, 300, 400, 401, 500, 503]) setup(undefined, status);
  for (const body of ['', '{', 'null', '[]', '{}', '"x"', '1', '{"__proto__":{"a":1},"token":"t","url":"wss://a.example"}']) setup(body);
  for (const change of [{}, { token: '' }, { token: ' ' }, { token: 1 }, { token: null }, { token: undefined }, { url: undefined }, { url: '' }, { url: 'https://a.example' }, { url: 'ws://a.example' }, { url: '/x' }, { url: 'wss://' }, { url: 'WSS://a.example' }, { url: 'wss://a.example/x#y' }, { url: ' wss://a.example' }, { url: 'wss:a.example' },
    { url: 'wss://a.example/a b' }, { url: 'wss://a.example:99999' }, { url: 5 }, { expiresAt: 1 }, { expiresAt: 0 }, { expiresAt: -1 }, { expiresAt: 1.5 }, { expiresAt: 9007199254740991 }, { expiresAt: 9007199254740992 }, { expiresAt: '1' }, { expiresAt: null }, { other: 1 },
    { tools: [] }, { tools: null }, { tools: {} }, { tools: [{ type: 'function', name: 'a', parameters: {} }] }, { tools: [{ type: 'function', name: 'a', description: 'd', parameters: { type: 'object' }, other: 1 }, { type: 'function', name: 'b', parameters: {} }] },
    { tools: [{ type: 'x', name: 'a', parameters: {} }] }, { tools: [{ type: 'function', name: '', parameters: {} }] }, { tools: [{ type: 'function', name: 'a' }] }, { tools: [{ type: 'function', name: 'a', parameters: null }] }, { tools: [{ type: 'function', name: 'a', parameters: [] }] }, { tools: [{ type: 'function', name: 'a', description: 1, parameters: {} }] }, { tools: [null] }]) setup(JSON.stringify({ ...good, ...change }));
  for (const tools of [[], [{ type: 'function', name: 'a', parameters: {} }]]) for (const capabilities of [{ conversation: 'continuous' }, { conversation: 'continuous', ...lifecycle }]) add(token, { capabilities, setup: { body: JSON.stringify({ ...good, tools }) }, steps: [capabilities.startup ? live : started] });
  // The addresses and the protocols of a relay.
  for (const websocket of ['wss://a.example', 'ws://a.example/x?y=1', 'WS://a.example', 'https://a.example', '', '/x', 'wss://', 'wss://a.example#', 'wss://a.example/#x', ' wss://a.example', 'wss:a.example', 'wss://a.example/a b', 'ws://[::1]:80/x', 'ws://a.example:x']) for (const conversation of [undefined, 'continuous']) add({ websocket }, { capabilities: { ...(conversation && { conversation }) } });
  for (const protocols of [[], ['a'], ['a', 'b.c']]) for (const config of [undefined, sessionConfig]) add({ ...relay, protocols }, { ...(config && { sessionConfig: config }) });
  // The connections of the model.
  for (const api of [token, relay, provider]) for (const connections of [null, [], ...known.map(name => [name]), known]) for (const transports of [undefined, [], ['websocket'], ['webrtc'], ['webrtc', 'websocket']]) for (const conversation of [undefined, 'continuous']) {
    add(api, { capabilities: { connections: connections ?? undefined, ...(transports && { transports }), ...(conversation && { conversation }) }, steps: [started, { act: 'connect' }] });
  }
  for (const api of [relay, provider]) add(api, { unprovided: true, capabilities: lifecycle, steps: [live] });
  // A socket that does not open, and one that ends early.
  for (const fails of [{ code: 1006 }, { code: 1015, reason: 'tls' }]) for (const capabilities of [{}, lifecycle]) for (const api of [token, relay]) add(api, { capabilities, fails, steps: [] });
  for (const api of [token, relay]) for (const steps of [[started, { closed: { code: 1000 } }], [{ closed: { code: 1000 } }], [started, { closed: { code: 1011, reason: 'busy' } }, { act: 'connect' }, started]]) add(api, { steps });
  // The transport of a provider.
  const say = (type, extra = {}, fields = {}) => ({ event: { type, ...extra }, ...fields }), done = { settled: true }, usage = { server: { type: 'session-usage', usage: { seconds: 1 } } };
  for (const capabilities of [{}, lifecycle, { conversation: 'continuous' }, { conversation: 'continuous', ...lifecycle }]) {
    const open = capabilities.startup ? live : started, run = (steps, fields) => add(provider, { capabilities, steps, ...fields });
    for (const config of [undefined, {}, sessionConfig]) run([open], { ...(config && { sessionConfig: config }) });
    run([open], { join: 'no access' });
    run([say('response-create'), open, say('response-create'), say('session-update', { config: { inputAudioFormat: { type: 'audio/pcm', rate: 8000 } } }), say('input-audio-mute'), say('input-audio-append', { audio: 'AQI=' }), say('input-audio-commit'), say('session-start', { config: {} })]);
    run([open, say('response-create', {}, { rejects: 'full' }), say('response-create', { eventId: 'a' }, { rejects: 'full' }), say('response-create', { eventId: 'a' })]);
    run([{ ...open, problem: 'slow' }, { ...usage, problem: 'late' }]);
    run([{ fatal: 'lost' }, { act: 'connect' }, open]);
    run([open, { fatal: 'lost' }, say('response-create')]);
    for (const closed of [{}, { reason: 'gone' }]) for (const steps of [[], [open]]) run([...steps, { closed }]);
    run([open, { act: 'finish' }, usage, say('response-create'), done, { act: 'connect' }, open]);
    run([{ act: 'finish' }, open, done]);
    run([open, say('session-close', { eventId: 'z' }), { act: 'finish' }, { settled: 'cleanup' }]);
    run([open, { act: 'finish' }], { leave: 'broken' });
    run([open, { act: 'finish' }, { timeout: true }, { act: 'connect' }]);
    run([{ timeout: true }]);
    run([open, { act: 'finish' }, { act: 'close' }]);
    run([open, { act: 'close' }]);
    run([open, { act: 'finish' }, { server: { type: 'session-closed', usage: { seconds: 2 } } }]);
    run([open, { server: { type: 'audio-delta', itemId: 'i', delta: 'AQI=' } }]);
  }
  // A session that failed stays in error when the caller also ends it, until it connects again.
  for (const act of ['close', 'finish']) for (const capabilities of [{}, lifecycle, { conversation: 'continuous', ...lifecycle }]) {
    const open = capabilities.startup ? live : started, after = [{ act }, { act }, { act: 'connect' }, open, { act }];
    for (const api of [token, relay]) for (const failure of [[{ timeout: true }], [open, { closed: { code: 1011, reason: 'busy' } }], [open, { raw: '{' }], [open, { closed: { code: 1000 } }]]) add(api, { capabilities, steps: [...failure, ...after] });
    add(token, { capabilities, setup: { status: 500 }, steps: [{ act }] });
    for (const failure of [[{ timeout: true }], [open, { fatal: 'lost' }], [open, { closed: { reason: 'gone' } }]]) add(provider, { capabilities, steps: [...failure, ...after] });
  }
  return cases;
}

// Message IDs hold a clock and random text in the SDK and a counter in Blood. So does the ID of a mute command.
const projectRealtime = value => ({ ...value,
  sent: value.sent.map(event => event.eventId === undefined ? event : { ...event, eventId: event.eventId.replace(/^([A-Za-z0-9]{16}|command-\d+)$/, 'generated') }),
  // Whether the browser records or plays is not part of a Blood session.
  views: value.views.map(({ isCapturing: _capturing, isPlaying: _playing, ...view }) => ({ ...view, messages: view.messages.map(message => ({ ...message,
    id: message.id.replace(/^user-(\d{13}|message-\d+)$/, 'user').replace(/^assistant-(\d{13}-\w+|message-\d+)$/, 'assistant') })) })) });

function realtimeCases() {
  const cases = [];
  const on = (type, extra = {}) => ({ server: { type, ...extra } });
  const ready = on('session.created', { session: { id: 's' } });
  const add = (...steps) => cases.push({ kind: 'realtime', steps: [ready, ...steps] });
  const words = (item, kind = 'output_text') => [on(`response.${kind}.delta`, { item_id: item, delta: 'Hel' }), on(`response.${kind}.delta`, { item_id: item, delta: 'lo' })];
  const done = (item, extra = {}) => on('response.output_text.done', { item_id: item, ...extra });
  const args = (id, delta) => on('response.function_call_arguments.delta', { call_id: id, delta });
  const call = (id, extra = {}) => on('response.function_call_arguments.done', { call_id: id, name: 'lookup', arguments: '{"a":1}', ...extra });
  const start = on('response.created', { response: { id: 'r' } }), end = on('response.done', { response: { id: 'r' } });
  const heard = (item, transcript = 'spoken') => on('conversation.item.input_audio_transcription.completed', { item_id: item, transcript });
  const committed = item => on('input_audio_buffer.committed', { item_id: item });

  // Text parts, their order and their final text.
  for (const finish of [[], [done('i')], [done('i', { text: 'Final' })], [done('i', { text: '' })], [done('i', { text: null })], [done('x', { text: 'no' })],
    [done('i', { text: 'a' }), done('i', { text: 'b' })], [done('i', { text: 'a' }), ...words('i')]]) add(start, ...words('i'), ...finish, end);
  add(start, ...words('i', 'output_audio_transcript'), on('response.output_audio_transcript.done', { item_id: 'i', transcript: 'Said' }), end);
  add(start, ...words('i'), ...words('j'), done('j'), done('i', { text: 'first' }), end, start, ...words('k'), end);
  add(...words('i'), start, on('response.output_text.delta', { item_id: 'i', delta: '!' }), done('i'));
  add(...words('i'), on('input_audio_buffer.speech_started', { item_id: 'u' }), ...words('j'));
  add(on('response.output_text.delta', { delta: 'x' }), on('response.output_text.delta', { delta: 'y' }), on('response.output_text.done', { text: 'z' }));
  add(on('response.output_text.delta', { item_id: 'i' }), on('response.output_text.delta', { item_id: 'i', delta: null }), done('i'));
  add(done('i', { text: 'none' }));

  // Speech can be transcribed after the answer started. It keeps its place.
  add(committed('u'), start, ...words('i'), heard('u'), end);
  add(start, ...words('i'), heard('u'), heard('u', 'again'), heard('v', ''), heard('w', null));
  add(committed('u'), committed('v'), ...words('i'), heard('v', 'second'), heard('u', 'first'));
  add({ text: 'typed' }, committed('u'), { text: 'more' }, heard('u'));
  add(on('conversation.item.input_audio_transcription.completed', { transcript: 'no item' }), on('input_audio_buffer.committed'), heard('u'));

  // Tool calls, bad arguments and the single follow-up response.
  const outputs = [{ ok: 1 }, 'text', '', null, 0, false, [1], { nested: { b: 'é' } }];
  for (const output of outputs) add(start, args('c', '{"a"'), args('c', ':1}'), call('c'), end, { callId: 'c', output });
  for (const text of ['', ' ', '{x', '[]', '5', 'null', '{"__proto__":1}', '{}', undefined, null]) add(start, args('c', 'x'), call('c', { arguments: text }), end, { callId: 'c', output: 1 });
  add(start, call('c'), { callId: 'c', output: 1 }, end);
  add(start, args('c', '{}'), args('d', '{}'), call('c'), call('d'), { callId: 'c', output: 1 }, end, { callId: 'd', output: 2 }, { callId: 'd', output: 3 });
  add(start, args('c', '{}'), call('c'), call('c', { name: 'other', arguments: '{"b":2}' }), end, { callId: 'c', output: 1 }, { callId: 'c', output: 2 });
  add(start, args('c', '{}'), ...words('i'), call('c'), args('d', '{}'), end, { callId: 'c', output: 1 }, ...words('i'), end);
  add(start, args('c', '{}'), call('c'), end, start, args('d', '{}'), call('d'), { callId: 'c', output: 1 }, end, { callId: 'd', output: 1 });
  add({ callId: 'zzz', output: 1 }, end);
  add(start, args('c', '{}'), end, { callId: 'c', output: 1 }, call('c'), end);

  // Errors from the server do not end the session. Invalid JSON does.
  add(on('error', { error: { message: 'boom', code: 'c' } }), on('error', { message: 'outer' }), on('error'), ...words('i'));
  add(start, ...words('i'), { raw: '{bad' }, { text: 'late' }, ...words('j'), { act: 'respond' });
  add({ raw: '' });
  add({ raw: '{"__proto__":1}' }, { callId: 'c', output: 1 });
  add(on('unrecognized'), on('session.updated'), on('conversation.item.added', { item: { id: 'x' } }));

  // Commands, and commands after the session closed.
  const commands = [{ text: 'hi' }, { text: '' }, { modalities: ['text'] }, { modalities: [] }, { act: 'respond' }, { act: 'cancel' }, { act: 'commit' }, { act: 'clear' }, { act: 'audio' }, { callId: 'c', output: 1 }];
  for (const command of commands) { add(command); add(...words('i'), { act: 'close' }, command); }
  add(...commands);
  // Messages and events stay after a reconnect. Open calls and text parts do not.
  add(start, ...words('i'), args('c', '{}'), call('c'), { act: 'close' }, { act: 'connect' }, ready, ...words('i'), { callId: 'c', output: 1 }, end);
  add({ act: 'connect' }, ...words('i'));
  add({ raw: '{bad' }, { act: 'connect' }, ready, ...words('i'));
  // The session is connected once the server created or updated it.
  const bare = (...steps) => cases.push({ kind: 'realtime', steps });
  const updated = on('session.updated', { session: { id: 's' } });
  bare();
  bare(updated, ready);
  bare(start, ...words('i'), end, ready);
  bare(on('error', { error: { message: 'boom' } }), updated);
  bare({ raw: '{bad' }, ready);
  bare({ act: 'close' }, { act: 'connect' }, updated, { act: 'close' });
  bare(ready, { act: 'close' }, { act: 'connect' }, start, ready);

  // The end of the socket, before and after the session is ready.
  const ends = [{ code: 1000 }, { code: 1000, wasClean: true, reason: 'bye' }, { code: 1001 }, { code: 1006, reason: '' }, { code: 1011, reason: 'server é' }, { code: 4000, reason: 'own' }];
  for (const closed of ends) { bare({ closed }, { text: 'late' }); add(...words('i'), { closed }, { text: 'late' }, { act: 'connect' }, ready); }
  bare({ timeout: true }, { text: 'late' });
  // The last events only.
  for (const maxEvents of [1, 2, 3]) cases.push({ kind: 'realtime', maxEvents, steps: [ready, ...words('i'), done('i'), end] });
  // Outputs that the handler returns, and handlers that give none or fail.
  for (const tool of [{ output: { ok: 1 } }, { output: null }, { output: '' }, {}, { fail: 'no access' }]) {
    const tools = { lookup: tool, other: { output: 2 } };
    cases.push({ kind: 'realtime', tools, steps: [ready, start, args('c', '{}'), call('c'), end] });
    cases.push({ kind: 'realtime', tools, steps: [ready, start, args('c', '{}'), args('d', '{}'), call('c'), call('d', { name: 'other' }), end, { callId: 'c', output: 5 }] });
    cases.push({ kind: 'realtime', tools, steps: [start, args('c', '{}'), call('c'), end, ready] });
  }

  // Models that start with session-start, end with session-close, or have no turns.
  const event = (type, extra = {}) => ({ server: { type, ...extra } });
  const send = (type, extra = {}) => ({ event: { type, ...extra } });
  const started = event('session-started', { sessionId: 's1', delegationMode: 'client' });
  const both = { startup: 'session-start', finalization: 'session-close' };
  const kinds = [{}, both, { startup: 'session-start' }, { finalization: 'session-close' }, { conversation: 'turn-based', ...both }, { conversation: 'continuous', ...both }, { conversation: 'continuous' }];
  const closed = event('session-closed', { sessionId: 's2', usage: { seconds: 4 }, reason: 'done' });
  for (const capabilities of kinds) {
    const live = (steps, extra = {}) => cases.push({ kind: 'realtime', capabilities, steps, ...extra });
    const open = capabilities.startup ? started : event('session-created', { sessionId: 's1' });
    live([started, send('response-create')]);
    live([event('session-created', { sessionId: 's' }), send('response-create'), started, send('response-create')]);
    live([event('session-updated'), send('session-start', { config: {} })]);
    live([event('session-started', { delegationMode: 'provider' }), send('response-create')]);
    live([send('response-create'), open, send('response-create'), send('context-append', { text: 'a', eventId: 'e1' }), send('session-start', { config: {} })]);
    // Usage, transcripts and delegations of the session, also after a reconnect.
    const heardOnce = event('transcript-fragment', { role: 'user', text: 'hi', id: 1 });
    const asked = event('delegation-created', { delegationId: 'd1', request: 'x' });
    live([open, heardOnce, heardOnce, asked, asked, event('delegation-created', { delegationId: 'd2' }), event('session-usage', { usage: { seconds: 1 } }), event('session-usage', { usage: { seconds: 2 } }),
      { act: 'close' }, { act: 'connect' }, open]);
    live([started, heardOnce, heardOnce, heardOnce, asked, event('delegation-created', { delegationId: 'd2' }), event('delegation-created', { delegationId: 'd1' })], { maxEvents: 2 });
    // Command IDs: once each, confirmed by the server or free after the send.
    const mute = (eventId, on = true) => send(on ? 'input-audio-mute' : 'input-audio-unmute', eventId ? { eventId } : {});
    const confirm = (clientEventId, extra = {}) => event('command-acknowledged', { clientEventId, ...extra });
    live([open, mute('m1'), confirm('m1'), mute('m2', false), confirm('m2'), mute('m1'), confirm('m1'), confirm('x'), confirm(undefined)]);
    live([open, mute('m1'), mute('m1'), event('error', { message: 'no', clientEventId: 'm1' }), mute('m1'), confirm('m1')]);
    live([open, mute(), mute(undefined, false), send('response-create', { eventId: 'r1' }), send('response-create', { eventId: 'r1' }), send('session-update', { config: {}, eventId: 'u1' }), confirm('u1')]);
    // The end: through the server, without an answer, and with events that still arrive.
    live([open, { act: 'finish' }, event('session-usage', { usage: { seconds: 3 } }), send('response-create'), { text: 'late' }, { callId: 'c', output: 1 }, { act: 'finish' }, closed, { text: 'late' }]);
    live([open, { act: 'finish', id: 'end' }, { act: 'connect' }, closed, { act: 'connect' }, open]);
    live([open, mute('m1'), { act: 'finish', id: 'm1' }, { act: 'finish' }, closed]);
    // 512 commands can wait for the server. One answer makes place for one more.
    if (!capabilities.finalization) live([open, ...Array.from({ length: 513 }, (_, i) => mute(`m${i}`)), confirm('m0'), mute('m513'), mute('m514')]);
    live([open, send('session-close', { eventId: 'z' }), closed]);
    live([open, closed, send('response-create')]);
    live([open, { act: 'finish' }, event('session-closed', { usage: { seconds: 0 } })]);
    live([{ act: 'finish' }, open]);
    live([open, { act: 'finish' }, { act: 'close' }]);
    live([open, heardOnce, { act: 'close' }]);
    for (const end of ends) { live([open, { act: 'finish' }, { closed: end }]); live([open, heardOnce, { closed: end }]); }
    live([open, { act: 'finish' }, event('error', { message: 'late' }), { raw: '{bad' }]);
    if (capabilities.finalization) live([open, { act: 'finish' }, { timeout: true }, { act: 'connect' }]);
    live([{ timeout: true }]);
    // Turns: text, tools and audio, which a continuous session refuses.
    live([open, { text: 'hi' }, { act: 'commit' }, { act: 'clear' }, { act: 'audio' }, { act: 'respond' }, { act: 'cancel' }]);
    live([open, event('response-created'), event('function-call-arguments-delta', { callId: 'c', delta: '{}' }), event('function-call-arguments-done', { callId: 'c', name: 'lookup', arguments: '{}' }), event('response-done'), { callId: 'c', output: 1 }],
      {});
    live([open, event('audio-delta', { itemId: 'i', delta: 'AQI=' }), event('text-delta', { itemId: 'i', delta: 'x' })]);
    // The audio formats of the first event, and later changes of them.
    for (const sessionConfig of [{ instructions: 'Be brief' }, { inputAudioFormat: { type: 'audio/pcm', rate: 16000 } }, { outputAudioFormat: { type: 'audio/pcm', rate: 48000 } }, { inputAudioFormat: { type: 'audio/pcm', rate: 16000 }, outputAudioFormat: { type: 'audio/pcm' } }]) {
      live([open, send('session-update', { config: { instructions: 'x' } }), send('session-update', { config: { inputAudioFormat: { type: 'audio/pcm' } } }), send('session-update', { config: { inputAudioFormat: { type: 'audio/pcm', rate: 24000 } } }),
        send('session-update', { config: { outputAudioFormat: { type: 'audio/pcmu' } } })], { sessionConfig });
    }
    for (const size of [131072, 131073]) live([open, send('context-append', { text: '.'.repeat(size - JSON.stringify({ type: 'context-append', text: '' }).length) })]);
  }
  return cases;
}

// The real experimental_connectRealtime over a socket that plays the steps of a case.
async function connectReference(input) {
  const socket = [], reads = [];
  const caller = new AbortController();
  if (input.open === 'aborted') caller.abort();
  let current;
  class PlayedSocket {
    constructor(url, _protocols, { headers }) {
      current = this;
      // The user agent names the runtime, so it differs by design.
      const { 'user-agent': _agent, ...sent } = headers;
      socket.push({ url, headers: sent });
      setImmediate(() => {
        if (input.open === 'error') { this.onerror({}); this.onclose({ code: 1006 }); }
        else if (input.open === 'close') this.onclose(input.end);
        else if (input.open === 'abort') caller.abort();
        else this.onopen({});
      });
    }
    send(text) {
      socket.push(JSON.parse(text));
      // A model with session-close ends after the answer of the server.
      if (JSON.parse(text).type === 'session-close') this.end();
    }
    close(code) {
      socket.push(`close ${code}`);
      this.end();
    }
    end() {
      if (this.ending) return;
      this.ending = true;
      setImmediate(() => {
        for (const message of input.closing?.messages ?? []) this.onmessage({ data: JSON.stringify(message) });
        if (!input.closing?.never) this.onclose({ code: input.closing?.code, reason: input.closing?.reason });
      });
    }
  }
  const model = input.gateway ? gatewayRealtime(input.gateway) : input.capabilities ? scriptedRealtime(input.capabilities) : createOpenAI({ apiKey: 'synthetic' }).experimental_realtime('gpt-realtime');
  let connection;
  try {
    connection = await ai.experimental_connectRealtime({ model, webSocket: PlayedSocket, abortSignal: caller.signal,
      ...(input.sessionConfig !== undefined && { sessionConfig: input.sessionConfig }),
      ...(input.transcription && { intent: 'transcription' }) });
  } catch (error) {
    return { socket, reads, error: failureText(error) };
  }
  const events = connection.events[Symbol.asyncIterator]();
  for (const step of input.steps) {
    if (step.send) {
      await connection.send(step.send).catch(error => { reads.push(failureText(error)); });
      continue;
    }
    if (step.act === 'abort') caller.abort();
    else if (step.act === 'close') await connection.close({ timeoutMs: input.closing?.never ? 30 : 15_000 });
    else if (step.act === 'stop') await events.return();
    else if (step.closed) current.onclose(step.closed);
    else if ('raw' in step || 'server' in step) current.onmessage({ data: step.raw ?? JSON.stringify(step.server) });
    for (let i = 0; i < (step.reads ?? 1); i++) {
      try {
        const { done, value } = await events.next();
        reads.push(done ? 'done' : value);
      } catch (error) { reads.push(failureText(error)); }
    }
  }
  return { socket, reads };
}

const projectConnect = value => ({ ...value, socket: value.socket.map(entry => !Array.isArray(entry.headers) ? entry
  : { ...entry, headers: headerLines(entry.headers) }) });

// The two routes of the Gateway as experimental_connectRealtime uses them: address, headers, every event in both directions.
function gatewayConnectCases() {
  const cases = [], live = { model: 'openai/gpt-live-1' }, turns = { model: 'openai/gpt-realtime' };
  const add = (gateway, steps, fields) => cases.push({ kind: 'connect', open: 'open', gateway, steps, sessionConfig: false, ...fields });
  const started = { server: { type: 'session-started', sessionId: 's', delegationMode: 'client' } };
  for (const model of ['openai/gpt-realtime', 'openai/gpt-live-1', 'openai/gpt-live-1.1', 'openai/gpt-live-1.2', 'openai/gpt-live-2', "a b/ü+&'()*~!"]) for (const api of [undefined, 'live', 'realtime'])
    for (const transcription of [false, true]) add({ model, api }, [started], { transcription, sessionConfig: {} });
  for (const login of [{ key: '' }, { key: '', oidc: oidcToken }, { oidc: oidcToken }, { team: 'team_1' }, { headers: ['X-A: 1', 'authorization: Bearer own', 'Content-Type: text/x'] }, { baseURL: 'https://example.invalid/v4/ai/' }, { baseURL: 'http://localhost:9/v4/ai' }])
    for (const { model } of [live, turns]) add({ model, ...login }, [started], { sessionConfig: {} });

  const pcm = rate => ({ type: 'audio/pcm', rate }), message = extra => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'a' }], ...extra });
  const options = [null, {}, 'x', [], { gateway: {} }, { gateway: { order: ['a'] } }, { gateway: 'x' }, { gateway: null }, { openai: null }, { openai: [] }, { other: {} }, { other: null }, { openai: { extra: 1 } }, { openai: { delegation: null } }, { openai: { extra: 1 }, other: {} },
    ...[{ type: 'client' }, { type: 'provider' }, {}, 'client', { type: 'client', extra: 1 }].map(delegation => ({ openai: { delegation } })), ...['low', 'medium', 'high', 'none', 1, null].map(speechEagerness => ({ openai: { speechEagerness } })),
    ...[true, false, 'yes', null].map(store => ({ openai: { store } })), ...[{ id: 'v' }, { id: '' }, {}, 'v', { id: 1 }, { id: 'v', extra: 1 }, null].map(voice => ({ openai: { voice } })),
    ...[[], [message()], [message({ role: 'developer' })], [message({ role: 'assistant' })], [message({ role: 'assistant', content: [{ type: 'text', text: 'a' }] })], [message({ role: 'assistant', content: [{ type: 'output_text', text: 'a' }] })], [message({ role: 'system' })],
      [message({ content: [] })], [message({ content: 'a' })], [message({ content: [{ type: 'input_text', text: 'a' }, { type: 'input_text', text: 'b' }] })], [message({ content: [{ type: 'input_text', text: 1 }] })], [message({ content: [{ type: 'input_text', text: 'a', extra: 1 }] })],
      [message({ extra: 1 })], [message({ type: 'item' })], ['x'], 'x', null, {}, Array(128).fill(message()), Array(129).fill(message()), [message(), {}]].map(input => ({ openai: { input } }))];
  const configs = [{}, { instructions: 'Be short', voice: 'v' }, { instructions: null, voice: '' }, ...['outputModalities', 'inputAudioTranscription', 'turnDetection', 'tools', 'extra'].flatMap(key => [{ [key]: null }, { [key]: [] }]),
    { outputModalities: ['text'], providerOptions: 'x' }, { providerOptions: 'x', inputAudioFormat: pcm(1) }, ...options.map(providerOptions => ({ providerOptions })),
    ...[null, pcm(16000), pcm(24000), pcm(8000), pcm(22050.5), pcm(undefined), { type: 'audio/pcma', rate: 8000 }, { type: 'audio/pcmu', rate: 8000 }, { type: 'audio/pcmu', rate: 16000 }, { type: 'audio/pcmu' }, { type: 'audio/opus', rate: 24000 }]
      .flatMap(format => [{ inputAudioFormat: format }, { outputAudioFormat: format }, { inputAudioFormat: format, outputAudioFormat: format }, { inputAudioFormat: format, outputAudioFormat: pcm(16000) }, { inputAudioFormat: pcm(24000), outputAudioFormat: format }])];
  for (const gateway of [live, turns]) {
    for (const sessionConfig of configs) {
      add(gateway, [started], { sessionConfig });
      add(gateway, [{ send: { type: 'session-start', config: sessionConfig, eventId: 'e' } }]);
    }
    const events = [...['session-close', 'input-audio-mute', 'input-audio-unmute'].map(type => ({ type, extra: 1 })), { type: 'input-audio-append', audio: 'AQI=', extra: 1 }, { type: 'input-audio-append' },
      ...['session-update', 'input-audio-commit', 'input-audio-clear', 'conversation-item-create', 'conversation-item-truncate', 'response-create', 'response-cancel', 'input-video-append', 'other'].map(type => ({ type, config: {} })),
      ...[undefined, null, {}, 'x', { openai: {} }, { openai: null }, { openai: { extra: 1 } }, { gateway: {} }, ...['commentary', 'instructions', 'thinking', 'other', null, 1].map(channel => ({ openai: { channel } }))]
        .flatMap(providerOptions => [{ type: 'context-append', content: 'c', delegationId: 'd', providerOptions, extra: 1 }, { type: 'context-append', content: [{ type: 'text', text: 'c' }], providerOptions }])];
    for (const event of events) for (const eventId of [undefined, null, 'e1', '']) add(gateway, [{ send: { ...event, eventId } }]);
    for (const event of events.slice(0, 6)) add(gateway, [{ send: event }], { transcription: true });
    const frames = [null, 7, 'x', [], {}, { type: 5 }, { type: 'error' }, { type: 'error', message: 'm', code: 'c' }, { type: 'error', raw: null }, { type: 'error', raw: { a: 1 } }, { type: 'other', a: 1 }, { type: 'audio-chunk', audio: 'AQI=' }, started.server];
    // An empty list has no event, so nothing is read for it.
    for (const server of frames) add(gateway, Array.isArray(server) && gateway === turns ? [{ server, reads: 0 }, started] : [{ server }]);
    for (const list of [[started.server], [started.server, { type: 'other' }, 7], [[], 1]]) add(gateway, [{ server: list, reads: gateway === turns ? list.length : 1 }, started, { act: 'close', reads: 2 }]);
  }
  return cases;
}

// Browser sessions with a client secret of the Gateway.
function gatewaySessionCases() {
  const cases = [], started = { server: { type: 'session-started', sessionId: 's', delegationMode: 'client' } };
  const created = { server: { type: 'session-created', sessionId: 's' } }, usage = { server: { type: 'session-closed', reason: 'client-close', usage: { inputTokens: 1 } } };
  const add = (gateway, steps, sessionConfig) => cases.push({ kind: 'realtime', api: { token: 'https://example.invalid/setup' }, gateway, steps, sessionConfig });
  // A team header holds visible ASCII in Blood, so the other name is for a browser, which has no login.
  for (const [team, key] of [[undefined], ['team_1'], ['a?>~>>>/b'], ['my-team/ä?', ''], ['']]) {
    const live = { model: 'openai/gpt-live-1', team, key }, turns = { model: 'openai/gpt-realtime', team, key };
    for (const config of [undefined, {}, { instructions: 'Be short' }, { voice: 'v', inputAudioFormat: { type: 'audio/pcm', rate: 16000 } }, { tools: [] }, { outputAudioFormat: { type: 'audio/pcm', rate: 16000 } }]) {
      add(live, [started, { act: 'audio' }, { event: { type: 'input-audio-mute' } }, { act: 'finish' }, usage], config);
      add(turns, [created, { text: 'Hi' }, { act: 'audio' }, { act: 'commit' }, { act: 'respond' }, { act: 'cancel' }, { act: 'close' }], config);
    }
    for (const step of [{ text: 'Hi' }, { act: 'respond' }, { act: 'cancel' }, { act: 'commit' }, { act: 'clear' }, { event: { type: 'session-update', config: { instructions: 'x' } } }, { event: { type: 'context-append', content: 'c' } },
      { event: { type: 'context-append', content: 'c', providerOptions: { other: 1 } } }, { server: { type: 'error', message: 'm' } }, { server: { type: 5 } }, { server: null }, { raw: '{bad' }]) {
      add(live, [started, step, { act: 'close' }]);
      // The SDK reads a field of null here and ends with a TypeError.
      if (step.server !== null) add(turns, [created, step, { act: 'close' }]);
    }
  }
  return cases;
}

function connectCases() {
  const cases = [];
  const add = (steps, fields = {}) => cases.push({ kind: 'connect', open: 'open', steps, ...fields });
  const on = (type, extra = {}) => ({ server: { type, ...extra } });
  const ready = on('session.created', { session: { id: 's' } });
  const delta = on('response.output_text.delta', { item_id: 'i', delta: 'Hi' });
  const say = { send: { type: 'response-create' } };
  const again = { act: 'read' };
  // Opening: the startup event, the intent and every failure before the socket is open.
  for (const transcription of [false, true]) {
    for (const sessionConfig of [undefined, false, {}, { instructions: 'Be short' }, { voice: 'alloy', outputModalities: ['text'] }]) {
      add([ready, say, delta], { sessionConfig, transcription });
    }
  }
  // Each setting that a transcription session refuses, also as null, in the first and in later events.
  for (const [key, value] of Object.entries({ instructions: '', voice: 'alloy', outputModalities: [], outputAudioFormat: { type: 'audio/pcm', rate: 24000 },
    outputAudioTranscription: {}, tools: [], toolChoice: 'auto', turnDetection: { type: 'disabled' } })) {
    for (const sessionConfig of [{ [key]: value }, { [key]: null }, { [key]: value, tools: [], voice: 'b' }]) {
      add([ready, say], { sessionConfig, transcription: true });
      add([ready, { send: { type: 'session-update', config: sessionConfig } }, say], { transcription: true });
    }
  }
  const ends = [{ code: 1000 }, { code: 1005 }, { code: 1001 }, { code: 1006 }, { code: 1006, reason: 'lost' }, { code: 1011, reason: 'server: failed' },
    { code: 1008, reason: '' }, { code: 3000, reason: 'expired é' }, { code: 4001 }, {}, { reason: 'no code' }];
  for (const open of ['error', 'abort', 'aborted']) add([], { open });
  for (const end of ends) add([], { open: 'close', end });
  // Ends of an open connection. A failure stays, and nothing can be sent any more.
  for (const closed of ends) {
    add([{ closed }, again, say]);
    add([ready, delta, { closed }, again]);
    // After a close by the client, every code is a normal end.
    add([ready, { act: 'close', reads: 2 }, say, { act: 'close' }], { closing: closed });
    add([ready, { act: 'close', reads: 4 }], { closing: { ...closed, messages: [delta.server, { type: 'response.done', response: { id: 'r' } }] } });
  }
  add([ready, { act: 'close', reads: 3 }, say], { closing: { never: true, messages: [delta.server] } });
  add([ready, { act: 'close', reads: 2 }], { closing: { never: true } });
  for (const raw of ['{bad', '', '{"__proto__":1}']) add([ready, { raw }, again, say]);
  add([ready, delta, { act: 'abort' }, again, say]);
  add([{ act: 'abort' }, { act: 'close' }]);
  add([ready, { act: 'close' }, { act: 'abort' }], { closing: { code: 1000 } });
  add([ready, { act: 'stop' }, again, say], { closing: { code: 1000 } });
  add([ready, { closed: { code: 1000 } }, { act: 'stop' }, { act: 'close' }]);
  add([ready, on('error', { error: { message: 'boom' } }), on('unrecognized'), delta]);
  // Models with another first event, and with an end that the server confirms.
  for (const capabilities of [{}, { startup: 'session-start' }, { finalization: 'session-close' }, { startup: 'session-start', finalization: 'session-close', connections: ['server-websocket'] }]) {
    const own = (steps, extra = {}) => add(steps, { capabilities, ...extra });
    const last = { type: 'session-closed', usage: { seconds: 4 }, reason: 'done' };
    for (const sessionConfig of [undefined, false, {}, { voice: 'a', turnDetection: null }]) own([on('session-started', { sessionId: 's' }), { send: { type: 'response-create', options: { modalities: ['text'] } } }, on('own', { nested: { type: 1 } })], { sessionConfig });
    for (const closed of ends) {
      own([{ act: 'close', reads: 3 }, say], { closing: { ...closed, messages: [last] } });
      own([{ closed }, { act: 'close' }]);
    }
    own([{ act: 'close', reads: 3 }], { closing: { never: true, messages: [last] } });
    own([{ act: 'stop' }, again], { closing: { code: 1000 } });
    own([{ act: 'abort' }, again]);
  }
  return cases;
}

export async function testServiceGaps(compare, compareAsync) {
  const logging = globalThis.AI_SDK_LOG_WARNINGS;
  globalThis.AI_SDK_LOG_WARNINGS = false;
  try {
    await compareAsync('service-gap', telemetryCases(), telemetryReference, projectTelemetry);
    await compareAsync('service-gap', spanCases(), spanReference);
    await compareAsync('service-gap', gatewayCases(), gatewayReference, projectBloodGateway);
    await compareAsync('service-gap', gatewayTextCases(), gatewayReference, projectBloodGateway);
    await compareAsync('service-gap', gatewayModelCases(), gatewayReference, projectBloodGateway);
    await compareAsync('service-gap', gatewayBatchCases(), gatewayReference, projectBloodGateway);
    await compareAsync('service-gap', batchJobCases(), batchJobReference, projectJob);
    await compareAsync('service-gap', providerStartCases(), providerStartReference, projectJob);
    await compareAsync('service-gap', providerResultsCases(), providerResultsReference, projectJob);
    await compareAsync('webhook-full', webhookCases(), webhookReference, projectWebhook);
    await compareAsync('service-gap', webhookClockCases(), webhookClockReference);
    await compareAsync('service-gap', accountCases(), accountReference, projectJob);
    await compareAsync('service-gap', videoJobCases(), videoJobReference, projectJob);
    await compareAsync('service-gap', steeringCases(), steeringReference);
    await compareAsync('service-gap', callerRunCases(), callerRunReference);
    await compareAsync('service-gap', heldCases(), heldReference, projectHeld);
    await compareAsync('service-gap', realtimeCases(), realtimeReference, projectRealtime);
    await compareAsync('service-gap', realtimeConnectionCases(), realtimeReference, projectRealtime);
    await compareAsync('service-gap', connectCases(), connectReference, projectConnect);
    await compareAsync('service-gap', gatewayConnectCases(), input => withOidc(input.gateway.oidc, () => connectReference(input)), projectConnect);
    await compareAsync('service-gap', gatewaySessionCases(), realtimeReference, projectRealtime);
    await compareAsync('experimental', batchResultsCases(), batchResultsReference, projectBatchResults);
  } finally {
    if (logging === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = logging;
  }
}
