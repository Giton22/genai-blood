import { tracingChannel } from 'node:diagnostics_channel';
import assert from 'node:assert/strict';
import * as ai from 'ai';
import * as mocks from 'ai/test';
import { openai } from '@ai-sdk/openai';
import { anthropic } from '@ai-sdk/anthropic';
import { google as google_ } from '@ai-sdk/google';
import { withRetryClock } from './retry.mjs';
import { streamed as eventStream } from './stream-run.mjs';
import { claude, google, responses } from './replay-agent.mjs';
import { outputModel } from './output-wire.mjs';
import { specs } from './objects.mjs';
import { outputFixture } from './output.mjs';
import { layers, wrapped } from './claude-blocks.mjs';
import { changes, made, several, stopCases } from './stream-transform.mjs';


// The events that telemetry integrations receive: every payload, the order, which integrations get them, what the settings
// of the call leave out, and the spans around them.

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value, (_key, item) =>
  // The JSON of a generated file has its private field. Its public property is `base64`.
  item?.base64Data !== undefined || item?.uint8ArrayData !== undefined ? { base64: item.base64, mediaType: item.mediaType } :
  item instanceof Uint8Array || (item && item.type === 'Buffer') ? Buffer.from(item.data ?? item).toString('base64') : item));

function failure(error) {
  // A provider can report any value as an error.
  if (!(error instanceof Error || error?.name)) return plain(error);
  if (error.name === 'AbortError') return { name: error.name, message: error.message };
  assert(!(error instanceof TypeError || error instanceof RangeError), error);
  // The message of an answer that cannot be read has the text of its cause. Blood keeps the cause as JSON gives it.
  const { cause, errors, lastError, ...fields } = error;
  return plain({ ...fields, name: error.name, message: error.message, ...(cause !== undefined && { cause: error.name === 'AI_NoObjectGeneratedError' ? plain(cause) : failure(cause) }),
    ...(errors && { errors: errors.map(failure), lastError: failure(lastError) }) });
}

const names = ['onStart', 'onEmbedStart', 'onEmbedEnd', 'onRerankStart', 'onRerankEnd', 'experimental_onStreamTranscriptionStart',
  'experimental_onStreamTranscriptionEnd', 'onObjectStepStart', 'onObjectStepEnd', 'onStepStart', 'onStepEnd', 'onStepFinish', 'onStepError', 'onAbort',
  'onLanguageModelCallStart', 'onLanguageModelCallEnd', 'onToolExecutionStart', 'onToolExecutionEnd', 'onEnd', 'onError'];

/** Runs `call` with the integrations of the case and gives everything that they saw. */
async function observed(input, call) {
  const RealDate = globalThis.Date, realNow = globalThis.performance.now, registered = globalThis.AI_SDK_TELEMETRY_INTEGRATIONS;
  return withRetryClock(0, async timers => {
    // Only a request and a tool take time.
    const clock = { now: 0 }, timer = globalThis.setTimeout, limits = Object.values(typeof input.options?.timeout === 'number' ? { ms: input.options.timeout } : input.options?.timeout ?? {});
    // No call is slow enough for its time limit.
    globalThis.setTimeout = (fn, ms, ...rest) => limits.includes(ms) ? 0 : timer(fn, ms, ...rest);
    globalThis.performance.now = () => clock.now;
    globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [0])); } };
    const trace = ['telemetry'], controller = new AbortController();
    // The caller chooses the reason of an abort. This is the one that Blood names.
    const abort = { signal: controller.signal, abort: () => controller.abort(new DOMException('The operation was aborted.', 'AbortError')) };
    if (input.abort === 0) abort.abort();
    const record = (name, event) => {
      // JSON has nothing of an Error inside a tool output.
      if (event?.toolOutput?.error instanceof Error) event = { ...event, toolOutput: { ...event.toolOutput, error: failure(event.toolOutput.error) } };
      for (const ms of timers.splice(0)) trace.push(['wait', ms]);
      trace.push([name, plain(event?.error || event?.reason ? { ...event, ...(event.error && { error: failure(event.error) }), ...(event.reason && { reason: failure(event.reason) }) } : event)]);
    };
    // An integration that throws, or whose promise fails, is one that the call must survive.
    const integration = target => Object.fromEntries(names.map(name => [name, event => {
      record(`${target}:${name}`, event);
      if (input.broken?.includes(target)) throw new Error('integration failed');
      if (input.rejected?.includes(target)) return Promise.reject(new Error('integration failed'));
    }]));
    globalThis.AI_SDK_TELEMETRY_INTEGRATIONS = undefined;
    for (const target of input.registered ?? []) ai.registerTelemetry(integration(target));
    const own = input.integrations?.map(integration);
    const telemetry = { ...input.telemetry, ...(own && { integrations: input.single ? own[0] : own }) };
    const span = phase => ({ type, event: { callId, operationId, provider, modelId, toolCall }, error }) =>
      record('span', { type, phase, callId, operationId, provider, modelId, toolCallId: toolCall?.toolCallId, failed: phase === 'finish' && error !== undefined });
    const channel = tracingChannel(ai.AI_SDK_TELEMETRY_TRACING_CHANNEL), hooks = { start: span('start'), asyncEnd: span('finish') };
    channel.subscribe(hooks);
    let attempt = 0;
    const reply = () => {
      // Every provider passes the signal to its request.
      abort.signal.throwIfAborted();
      const next = input.model ? input.replies[Math.min(attempt++, input.replies.length - 1)] : input.replies[attempt++];
      record('call', attempt);
      clock.now += 7;
      if (input.abort === attempt) abort.abort();
      if (next?.failure) throw new ai.APICallError({ url: 'mock', requestBodyValues: {}, ...next.failure });
      return structuredClone(next);
    };
    try {
      record('result', await call({ reply, record, clock, abort, options: { ...input.options, ...(input.telemetry || own ? { telemetry } : {}), abortSignal: abort.signal } }));
    } catch (error) { record('failed', failure(error)); } finally { channel.unsubscribe(hooks); }
    return trace;
  }).finally(() => { globalThis.Date = RealDate; globalThis.performance.now = realNow; globalThis.AI_SDK_TELEMETRY_INTEGRATIONS = registered; });
}

const id = { provider: 'mock', modelId: 'm' };
const dated = reply => ({ ...reply, response: { ...reply.response, timestamp: new Date(reply.response?.timestamp ?? 0) } });
const calls = {
  embed: ({ reply, options }, input) => ai.embed({ ...options, value: input.value, model: new mocks.MockEmbeddingModelV4({ ...id, doEmbed: async () => reply() }) }),
  embedMany: ({ reply, options }, input) => ai.embedMany({ ...options, values: input.values,
    model: new mocks.MockEmbeddingModelV4({ ...id, maxEmbeddingsPerCall: input.count ?? null, supportsParallelCalls: false, doEmbed: async () => reply() }) }),
  rerank: ({ reply, options }, input) => ai.rerank({ ...options, query: input.query, documents: input.documents,
    model: new mocks.MockRerankingModelV4({ ...id, doRerank: async () => reply() }) }),
  speech: async ({ reply, options }, input) => {
    const { audio: { base64, mediaType, format }, ...result } = await ai.generateSpeech({ ...options, text: input.text, model: new mocks.MockSpeechModelV4({ ...id, doGenerate: async () => dated(reply()) }) });
    return { ...result, audio: { base64, mediaType, format } };
  },
  transcribe: async ({ reply, record, options }, input) => {
    const model = new mocks.MockTranscriptionModelV4({ ...id, doGenerate: async () => dated(reply()) });
    if (input.native) model.doGenerateFromUrl = async () => { const next = reply(); return next && dated(next); };
    if (!input.url) return ai.transcribe({ ...options, model, audio: input.audio });
    const { fetch } = globalThis;
    globalThis.fetch = async () => {
      record('fetch', input.file.status ?? 200);
      return new Response(Buffer.from(input.file.audio ?? '', 'base64'), { status: input.file.status ?? 200, statusText: input.file.statusText, headers: input.file.type ? { 'content-type': input.file.type } : {} });
    };
    try { return await ai.transcribe({ ...options, model, audio: new URL(input.url) }); } finally { globalThis.fetch = fetch; }
  },
  streamTranscribe: async ({ reply, record, options }, input) => {
    const doStream = async ({ audio }) => {
      const { parts, response, broken } = reply();
      // The model reads all audio before it answers.
      for await (const _chunk of audio);
      return { response, stream: new ReadableStream({ pull(controller) {
        // A stream that breaks has delivered its earlier parts.
        if (parts.length > 0) controller.enqueue(parts.shift());
        else if (broken) controller.error(new ai.APICallError({ message: 'cut', url: 'mock', requestBodyValues: {}, statusCode: 429 })); else controller.close();
      } }, { highWaterMark: 0 }) };
    };
    const audio = new ReadableStream({ start(controller) { for (const chunk of input.chunks) controller.enqueue(typeof chunk === 'string' ? chunk : Uint8Array.from(chunk)); controller.close(); } });
    const result = ai.streamTranscription({ ...options, model: { specificationVersion: 'v4', ...id, doStream }, audio, inputAudioFormat: input.format, _internal: { currentDate: () => new Date(0) } });
    // The parts reach the caller before the call has ended.
    const ended = () => new Promise(resolve => setImmediate(resolve));
    try { for await (const part of result.fullStream) record('part', part); } catch (error) { await ended(); throw error; }
    await ended();
    const summary = {};
    for (const key of Object.keys(result)) if (!key.endsWith('Stream')) summary[key] = await result[key];
    return summary;
  },
};

// The models of the text and object calls are the real providers with a local fetch.
const provided = (context, input) => outputModel(input.model, async (_url, init) => {
  init.signal?.throwIfAborted();
  const { status = 200, json, frames } = context.reply();
  context.steer?.();
  // An abort during the request ends the body, as the fetch of Node does.
  const broken = init.signal?.aborted && new ReadableStream({ pull: controller => controller.error(init.signal.reason) });
  return new Response(broken || (frames ?? JSON.stringify(json)), { status, headers: { 'content-type': frames === undefined ? 'application/json' : 'text/event-stream', 'x-id': 'r1' } });
});

function objectOptions({ model: _model, spec, prompt }) {
  const output = spec.kind === 'json' ? 'no-schema' : spec.kind === 'choice' ? 'enum' : spec.kind;
  return { ...prompt, output, enum: spec.options, schemaName: spec.name, schemaDescription: spec.description, ...(spec.schema && { schema: ai.jsonSchema(spec.schema) }),
    _internal: { currentDate: () => new Date(0), now: () => 0 } };
}
calls.generateObject = async (context, input) => {
  const { object, finishReason } = await ai.generateObject({ ...context.options, ...objectOptions(input), model: provided(context, input) });
  return { object, finishReason };
};
calls.streamObject = async (context, input) => {
  const result = ai.streamObject({ ...context.options, ...objectOptions(input), model: provided(context, input), onError: () => {} });
  try { for await (const _part of result.fullStream); } catch { /* the events tell the error */ }
  for (const key of ['object', 'usage', 'warnings', 'request', 'response', 'providerMetadata', 'finishReason']) Promise.resolve(result[key]).catch(() => {});
  return 'ended';
};

// A tool of a text call, with a function that takes time, answers, fails or stops the run.
// Every tool of the provider packages by its ID.
const sample = { mcpServerName: 'a', serverLabel: 'a', serverUrl: 'https://a.example', vectorStoreIds: ['v'], maxNumResults: 1, displayWidthPx: 1, displayHeightPx: 1, name: 'n', url: 'https://a.example', fileSearchStoreNames: ['a'], ragCorpus: 'c' };
const factories = [openai, anthropic, google_].flatMap(provider => Object.values(provider.tools).map(tool => ({ tool, id: tool(sample).id })));

function textTool(name, { schema = { type: 'object' }, output, thrown, noExecute, hosted, approval, stops, outputSchema, ...fields }, { clock, abort, record }, together) {
  if (hosted) return factories.find(make => make.id === hosted.id).tool(hosted.args);
  // The schema of the SDK checks nothing by itself.
  const validate = value => !schema.required || typeof value.city === 'string' ? { success: true, value } : { success: false, error: new Error('Input does not match the tool schema.') };
  return { ...fields, inputSchema: ai.jsonSchema(schema, { validate }), ...(outputSchema && { outputSchema: ai.jsonSchema(outputSchema) }), ...(approval !== undefined && { needsApproval: approval }),
    ...(!noExecute && { execute: async () => {
      if (!together) {
        record('tool', name);
        clock.now += 5;
      }
      if (stops) abort.abort();
      if (thrown !== undefined) throw thrown;
      return output ?? null;
    } }) };
}

async function textOptions(context, input) {
  // A message that arrives while the model answers waits for the next step.
  let request = 0;
  const steering = input.steer && ai.experimental_createSteering();
  if (steering) context.steer = () => {
    const at = request++;
    input.steer.forEach(([step, text], index) => { if (step === at) steering.steer(text, { id: `s${index}` }); });
  };
  const { tools, spec, steps, prompt = { prompt: 'hello' } } = input;
  const output = spec && outputFixture(spec);
  // The event holds the promise of the response format. Its value is what JSON can carry.
  if (output) output.responseFormat = await output.responseFormat;
  return { ...context.options, ...prompt, ...(steering && { experimental_steering: steering }), model: wrapped(provided(context, input), input.middleware), ...(!input.together && { toolCallConcurrency: 1 }), ...(steps && { stopWhen: ai.isStepCount(steps) }), ...(output && { output }),
    ...(tools && { tools: Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, textTool(name, tool, context, input.together)])) }) };
}
calls.generateText = async (context, input) => {
  const options = await textOptions(context, input);
  let result;
  // The events tell the error. A Blood host sees only its kind.
  try { result = await ai.generateText(options); } catch (error) { failure(error); return 'failed'; }
  return { finishReason: result.finishReason, steps: result.steps.length };
};
calls.streamText = async (context, input) => {
  const result = ai.streamText({ ...await textOptions(context, input), ...(input.transforms && { experimental_transform: made(input.transforms, () => {}) }), onError: () => {} });
  try { for await (const _part of result.fullStream); } catch { /* the events tell the error */ }
  for (const key of ['text', 'steps', 'finishReason', 'usage', 'output', 'response', 'request', 'finalStep']) Promise.resolve(result[key]).catch(() => {});
  return 'ended';
};

const reference = input => observed(input, context => calls[input.kind](context, input));

// The IDs of one call are random. An ID stays the same in all events of its call.
function project(rows) {
  // The SDK never ends the step span of a stream whose first request fails. Blood ends it.
  const open = rows.some(([name, event]) => name === 'span' && event.type === 'streamText');
  const trace = structuredClone(rows).filter(([name, event]) => !(open && name === 'span' && event.type === 'step' && event.failed));
  // An abort ends a stream of the SDK at once, while its request still settles. Blood settles the request first. So the
  // spans that close then have no order, and neither has the abort event of a stream that was aborted before its start.
  if (open && trace.some(([name]) => name.endsWith(':onAbort'))) {
    const last = trace.findLastIndex(([name]) => name === 'call'), late = [];
    // A tool that runs during the abort also settles: after the abort event in the SDK, before it in Blood.
    const running = trace.findLastIndex(([name]) => name === 'tool') > last;
    const loose = ([name], index) => index > last && (name === 'span' || ((last < 0 || running) && name.endsWith(':onAbort')) || (running && name.endsWith(':onToolExecutionEnd')));
    for (let index = trace.length - 1; index > 0; index--) if (loose(trace[index], index)) late.push(...trace.splice(index, 1));
    trace.push(...late.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  // Tools that run together start and end in mixed rows. The rows of each tool keep their order. In a serial step this changes nothing.
  const owner = ([name, event]) => name === 'span' ? event.toolCallId : /:onToolExecution(Start|End)$/.test(name) ? event.toolCall.toolCallId : undefined;
  for (let start = 0; start < trace.length; start++) {
    if (owner(trace[start]) === undefined) continue;
    let end = start;
    while (end < trace.length && owner(trace[end]) !== undefined) end++;
    const own = trace.slice(start, end), ids = [...new Set(own.map(owner))];
    trace.splice(start, end - start, ...ids.flatMap(id => own.filter(row => owner(row) === id)));
    start = end;
  }
  // A provider tool can hold a zod object, whose JSON is its private state. The caller reads the schema in the SDK.
  for (const [, event] of trace) for (const set of [event?.tools, event?.stepTools]) for (const tool of Object.values(set ?? {})) if (tool?.type === 'provider') { delete tool.inputSchema; delete tool.outputSchema; }
  const seen = new Map();
  const rename = value => {
    if (value === null || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      // Blood names an approval after its call.
      if (typeof item === 'string' && /^((call|aiobj|aitxt|msg)-[A-Za-z0-9]{24}|approval-c\d+)$/.test(item)) {
        if (!seen.has(item)) seen.set(item, `${key === 'approvalId' ? 'approval' : item.split('-')[0]}-${seen.size}`);
        value[key] = seen.get(item);
      } else if (key === 'id' && value.type === 'source' && /^([A-Za-z0-9]{16}|gemini-source-\d+)$/.test(item)) value[key] = 'source';
      else rename(item);
      if (key === 'callId' || key === 'embedCallId') assert.match(String(value[key]), /^(call|aiobj|aitxt)-\d+$/);
    }
  };
  rename(trace);
  return trace;
}

const busy = { failure: { message: 'busy', statusCode: 429, responseHeaders: { 'retry-after-ms': '17' } } };
const bad = { failure: { message: 'bad', statusCode: 400, requestBodyValues: { a: 1 }, responseBody: 'no' } };
const settings = [{ isEnabled: false }, { isEnabled: true }, { functionId: 'f' }, { functionId: '' }, { recordInputs: true, recordOutputs: true }, { recordInputs: false }, { recordOutputs: false },
  { recordInputs: false, recordOutputs: false, functionId: 'f' }];
const contexts = [{ includeRuntimeContext: { trace: true } }, { includeRuntimeContext: { trace: true, other: true, secret: false } }, { includeRuntimeContext: {} }];

/** Who gets the events: none, registered ones, those of the call, one alone, and ones that fail. */
export const audiences = [{}, { registered: ['a'] }, { registered: ['a', 'b'] }, { registered: ['a', 'b'], integrations: ['c'] }, { registered: ['a'], integrations: [] }, { integrations: ['c', 'd'] }, { integrations: ['c'], single: true },
  { registered: ['a', 'b'], broken: ['a'] }, { registered: ['a', 'b'], rejected: ['a'] }, { integrations: ['c', 'd', 'e'], broken: ['c'], rejected: ['d'] }, { registered: ['a'], integrations: ['a', 'a'] },
  { registered: ['a'], telemetry: { isEnabled: false } }, { integrations: ['c'], telemetry: { isEnabled: false } }];

function mediaCases() {
  const list = [];
  const rich = { headers: { 'X-Mode': '  demo ', 'User-Agent': 'app' }, providerOptions: { mock: { a: 42 } }, maxRetries: 1 };
  const context = { runtimeContext: { trace: 'job', secret: 's' } };
  const response = { timestamp: '2020-01-01T00:00:00.000Z', modelId: 'other', headers: { 'x-id': 'r1' }, body: { v: 2 } };
  const mp3 = 'SUQzBAAAAAAA', wav = 'UklGRiQAAABXQVZFZm10IA==';
  const kinds = {
    embed: { base: { value: 'hello' }, good: { embeddings: [[1, 2.5]], usage: { tokens: 3 }, warnings: [] }, own: context,
      replies: [{ embeddings: [[1]], usage: { tokens: 1 }, warnings: [{ type: 'other', message: 'w' }], providerMetadata: { mock: { b: 1 } }, response: { headers: { a: 'b' }, body: { v: 1 } } }, { embeddings: [], warnings: [] }], options: [{ dimensions: 2 }, context] },
    embedMany: { base: { values: ['a', 'bc', 'd'], count: 2 }, good: { embeddings: [[1], [2]], usage: { tokens: 3 }, warnings: [] }, more: [{ embeddings: [[3]], usage: { tokens: 1 }, warnings: [], providerMetadata: { mock: { b: 1 } } }], own: context,
      replies: [{ embeddings: [[1]], warnings: [] }], options: [{ dimensions: 2 }, context] },
    rerank: { base: { query: 'q', documents: ['x', 'y'] }, good: { ranking: [{ index: 1, relevanceScore: 0.9 }, { index: 0, relevanceScore: 0.1 }] }, own: context,
      replies: [{ ranking: [], warnings: [{ type: 'other', message: 'w' }], providerMetadata: { mock: { b: 1 } }, response: { id: 'r', modelId: 'other', timestamp: '2020-01-01T00:00:00.000Z', headers: { a: 'b' }, body: { v: 1 } } }, { ranking: [{ index: 5, relevanceScore: 1 }] }], options: [{ topN: 1 }, context] },
    speech: { base: { text: 'Hi there' }, good: { audio: mp3, warnings: [] },
      replies: [{ audio: wav, warnings: [{ type: 'other', message: 'w' }], usage: { inputTokens: 1 }, providerMetadata: { mock: { b: 1 } }, response }, { audio: 'AAEC', warnings: [], response: { headers: { 'Content-Type': 'audio/x-demo; a=b' } } }, { audio: 'AAE=', warnings: [] }, { audio: 'AA==', warnings: [] }, { audio: '', warnings: [], response }],
      options: [{ voice: 'alto', outputFormat: 'wav', instructions: 'slow', speed: 1.5, language: 'en' }, { outputFormat: 'pcm' }] },
    transcribe: { base: { audio: mp3 }, good: { text: 'hi', segments: [], warnings: [] },
      replies: [{ text: 'hi', segments: [{ text: 'hi', startSecond: 0, endSecond: 1 }], words: [{ text: 'hi', startSecond: 0, endSecond: 1 }], language: 'en', durationInSeconds: 1.5, usage: { seconds: 2 }, warnings: [{ type: 'other', message: 'w' }], providerMetadata: { mock: { b: 1 } }, response },
        { text: '', segments: [], warnings: [] }, { segments: [], warnings: [], response }], options: [{ timestampGranularities: ['word'] }, { timestampGranularities: [] }] },
    streamTranscribe: { base: { format: { type: 'audio/pcm', rate: 24000 }, chunks: [[1, 2, 3], 'AAEC', [4]] }, good: { parts: [{ type: 'transcript-delta', id: '1', delta: 'h' }, { type: 'finish', text: 'hi', segments: [] }] },
      replies: [{ parts: [{ type: 'stream-start', warnings: [{ type: 'other', message: 'w' }] }, { type: 'response-metadata', modelId: 'later', timestamp: '2021-01-01T00:00:00.000Z', headers: { z: '1' } },
        { type: 'finish', text: 'hi', segments: [{ text: 'hi', startSecond: 0, endSecond: 1 }], language: 'en', durationInSeconds: 2, usage: { seconds: 2 }, providerMetadata: { mock: { b: 1 } } }], response: { modelId: 'other', headers: { a: 'b' } } },
      { parts: [{ type: 'finish', text: '', segments: [] }] }, { parts: [] }, { parts: [{ type: 'error', error: 'odd' }] }, { parts: [{ type: 'transcript-delta', id: '1', delta: 'h' }], broken: true }, { parts: [{ type: 'finish', text: 'hi', segments: [] }], broken: true }], options: [{ includeRawChunks: true }] },
  };
  for (const [kind, { base, good, more = [], replies, options, own = {} }] of Object.entries(kinds)) {
    const add = fields => list.push({ kind, ...base, registered: ['a'], replies: [good, ...more], ...fields });
    const single = kind === 'streamTranscribe';
    const known = single ? (({ maxRetries: _none, ...rest }) => rest)(rich) : rich;
    for (const audience of audiences) for (const answer of [[good, ...more], [bad]]) add({ registered: undefined, ...audience, replies: answer });
    for (const fields of [{}, known, ...Object.entries(known).map(([key, value]) => ({ [key]: value })), ...options, { headers: {} }, { providerOptions: {} }, ...(single ? [] : [{ maxRetries: 0 }])]) add({ options: fields });
    for (const answer of replies) add({ replies: [answer] });
    for (const telemetry of [...settings, ...(own.runtimeContext ? contexts : [])]) for (const answer of [good, replies[0], bad]) {
      add({ telemetry, options: { ...known, ...own }, replies: [answer, ...more] });
      add({ telemetry, replies: [answer, ...more] });
    }
    if (!single) for (const answer of [[busy, good, ...more], [busy, busy, busy], [busy, bad]]) add({ replies: answer });
    for (const abort of single ? [0] : [0, 1]) for (const answer of [[good, ...more], ...(single ? [] : [[busy, good]])]) add({ abort, replies: answer });
  }
  // Audio at an address: read by the provider, by the default download, and both when the provider declines it.
  const { good } = kinds.transcribe, url = 'https://files.example.test/a.mp3', file = { audio: mp3, type: 'audio/mpeg' };
  for (const telemetry of [undefined, { recordInputs: false }, { recordOutputs: false }, { isEnabled: false }]) for (const fields of [{ file }, { file: { audio: wav } }, { file: { status: 404, statusText: 'Not Found' } }, { native: true, file }, { native: true, file, replies: [null, good] },
    { native: true, file: { status: 404, statusText: 'Not Found' }, replies: [null, good], options: { maxRetries: 0 } }, { native: true, file, replies: [bad] }, { file, replies: [bad] }, { native: true, file, replies: [busy, good] }, { native: true, file, abort: 0 }, { native: true, file, replies: [{ segments: [], warnings: [] }] }]) {
    list.push({ kind: 'transcribe', url, registered: ['a'], replies: [good], ...(telemetry && { telemetry }), ...fields });
  }
  return list;
}

const sse = rows => rows.map(row => `data: ${JSON.stringify(row)}\n\n`).join('');
const models = { chat: 'gpt-4.1-mini', responses: 'gpt-4.1-mini', anthropic: 'claude-sonnet-4-5', google: 'gemini-2.5-flash', compatible: 'demo', gateway: 'openai/gpt-5' };
// The reply of the Gateway is the result of a V4 model.
const v4 = (content, streamed, unified = 'stop') => {
  const json = { content, finishReason: { unified, raw: unified }, usage: { inputTokens: { total: 2 }, outputTokens: { total: 3 } }, warnings: [] };
  return streamed ? { frames: eventStream(JSON.stringify(json), 'gateway') } : { json };
};

/** One answer of a provider with the given text, as a JSON reply or as a stream. */
function answered(key, text, streamed, finish = 'stop') {
  const id = models[key], usage = { prompt_tokens: 2, completion_tokens: 3 };
  if (key === 'gateway') return v4([{ type: 'text', text }], streamed);
  if (streamed) {
    const chunks = [text.slice(0, 2), text.slice(2)].filter(Boolean);
    if (key === 'anthropic') return { frames: sse(claude(chunks)) };
    if (key === 'google') return { frames: sse(google(chunks.map(part => ({ text: part })))) };
    if (key === 'responses') return { frames: sse([{ type: 'response.created', response: { id: 'r', created_at: 123, model: id } }, ...responses(chunks)]) };
    return { frames: `${sse(chunks.map((content, i) => ({ id: 'c', created: 123, model: 'real', choices: [{ index: 0, delta: { content }, finish_reason: i === chunks.length - 1 ? finish : null }], ...(i === chunks.length - 1 && { usage }) })))}data: [DONE]\n\n` };
  }
  if (key === 'anthropic') return { json: { id: 'm', model: id, type: 'message', role: 'assistant', content: [{ type: 'thinking', thinking: 'A', signature: 'a' }, { type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 2, output_tokens: 3 } } };
  if (key === 'google') return { json: { candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 } } };
  if (key === 'responses') return { json: { id: 'resp', model: id, status: 'completed', created_at: 123, usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 }, output: [{ id: 'm1', type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }] } };
  return { json: { id: 'c', created: 123, model: 'real', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: finish }], usage } };
}

const refused = { status: 400, json: { error: { message: 'unavailable', type: 'test', code: 'test', param: null } } };
const crowded = { ...refused, status: 429 };
const wide = { headers: { 'X-Mode': '  demo ', 'User-Agent': 'app' }, maxRetries: 1, temperature: 0.5, topP: 0.8, topK: 3, maxOutputTokens: 128, presencePenalty: 0.25, frequencyPenalty: 0.75, seed: 7 };

function objectCases() {
  const list = [], [json, choice, named, , array] = specs;
  for (const kind of ['generateObject', 'streamObject']) {
    const streamed = kind === 'streamObject';
    const add = (key, fields) => list.push({ kind, model: { key, id: models[key] }, spec: json, prompt: { prompt: 'hello' }, registered: ['a'], replies: [answered(key, '{"x":1}', streamed)], ...fields });
    for (const key of Object.keys(models)) {
      const reply = (text, finish) => answered(key, text, streamed, finish);
      add(key, {});
      for (const [spec, texts] of [[json, ['null', '{', '']], [choice, ['{"result":"cat"}', '{"result":"z"}']], [named, ['{"x":1}', '{"x":"no"}']], [array, ['{"elements":[1,2]}', '{"elements":3}']]]) for (const text of texts) add(key, { spec, replies: [reply(text)] });
      for (const telemetry of settings) for (const answer of [reply('{"x":1}'), refused]) add(key, { telemetry, spec: named, options: { ...wide, providerOptions: { openai: { user: 'u' } } }, prompt: { system: 'Be concise.', messages: [{ role: 'user', content: 'hello' }] }, replies: [answer, answer] });
      for (const replies of [[refused], [crowded, reply('{"x":1}')], [crowded, crowded, crowded], [crowded, refused]]) add(key, { replies });
      for (const abort of [0, 1]) for (const replies of [[reply('{"x":1}')], [crowded, reply('{"x":1}')]]) add(key, { abort, replies });
    }
    // An object call has no files, so it fetches none that a reply gives by an address.
    const word = { type: 'text', text: '{"x":1}' }, file = { type: 'file', mediaType: 'image/png', data: { type: 'url', url: 'https://a.test/a.png' } };
    for (const parts of [[word, file], [file, word], [file], [word, { ...file, type: 'reasoning-file' }]]) add('gateway', { replies: [v4(parts, streamed)] });
    const text = answered('chat', '{"x":1}', streamed);
    for (const audience of audiences) for (const answer of [text, refused]) add('chat', { registered: undefined, ...audience, replies: [answer] });
    for (const options of [{}, wide, ...Object.entries(wide).map(([key, value]) => ({ [key]: value })), { providerOptions: { openai: { user: 'u' } } }, { providerOptions: {} }, { headers: {} }]) add('chat', { options });
    for (const prompt of [{ messages: [] }, { messages: [{ role: 'x', content: 'no' }] }, { messages: [{ role: 'system', content: 'untrusted' }, { role: 'user', content: 'hi' }] }, { instructions: 'Extract', prompt: 'hi' }, { system: [{ role: 'system', content: 'One' }], prompt: [{ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'file', data: 'AAEC', mediaType: 'image/png' }] }] },
      { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'A', toolName: 'w', input: {} }] }, { role: 'user', content: 'b' }] }]) for (const telemetry of [undefined, { recordInputs: false }, { recordOutputs: false }]) add('chat', { prompt, ...(telemetry && { telemetry }) });
    if (streamed) for (const tail of ['', 'data: [DONE]\n\n', sse([{ error: { message: 'busy', code: 429 } }])]) for (const content of ['', '{"x":1}']) {
      add('chat', { replies: [{ frames: (content ? sse([{ choices: [{ index: 0, delta: { content }, finish_reason: null }] }]) : '') + tail }] });
    }
  }
  return list;
}

/** One answer of a provider with texts and tool calls, such as `['a', { id: 'c1', name: 'w', input: {} }]`. */
function said(key, blocks, streamed, { refused: finish } = {}) {
  const id = models[key], tools = blocks.some(block => block.id), usage = { prompt_tokens: 2, completion_tokens: 3 };
  const text = blocks.filter(block => typeof block === 'string').join(''), made = blocks.filter(block => block.id), raw = call => call.raw ?? JSON.stringify(call.input ?? {});
  if (key === 'anthropic') {
    if (streamed) return { frames: sse(claude(blocks.map(block => block.id ? { ...block, args: [raw(block)] } : block))) };
    return { json: { id: 'm', model: id, type: 'message', role: 'assistant', stop_reason: tools ? 'tool_use' : 'end_turn', usage: { input_tokens: 2, output_tokens: 3 },
      content: blocks.map(block => block.id ? { type: 'tool_use', id: block.id, name: block.name, input: block.input ?? {} } : { type: 'text', text: block }) } };
  }
  if (key === 'google') {
    const parts = blocks.map(block => block.id ? { functionCall: { id: block.id, name: block.name, args: block.input ?? {} } } : { text: block });
    if (streamed) return { frames: sse(google(parts)) };
    return { json: { candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts } }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 } } };
  }
  if (key === 'responses') {
    if (streamed) return { frames: sse([{ type: 'response.created', response: { id: 'r', created_at: 123, model: id } }, ...responses(blocks.map(block => block.id ? { ...block, args: [raw(block)], final: raw(block) } : block))]) };
    return { json: { id: 'resp', model: id, status: 'completed', created_at: 123, usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 },
      output: blocks.map((block, i) => block.id ? { type: 'function_call', id: `fc_${block.id}`, call_id: block.id, name: block.name, arguments: raw(block) }
        : { id: `m${i}`, type: 'message', role: 'assistant', content: [{ type: 'output_text', text: block, annotations: [] }] }) } };
  }
  if (key === 'gateway') return v4(blocks.map(block => block.id ? { type: 'tool-call', toolCallId: block.id, toolName: block.name, input: raw(block) } : { type: 'text', text: block }), streamed, tools ? 'tool-calls' : 'stop');
  const reason = finish ?? (tools ? 'tool_calls' : 'stop'), tool_calls = made.map((call, index) => ({ ...(streamed && { index }), id: call.id, type: 'function', function: { name: call.name, arguments: raw(call) } }));
  if (!streamed) return { json: { id: 'c', created: 123, model: 'real', choices: [{ index: 0, message: { role: 'assistant', content: text || null, ...(tools && { tool_calls }) }, finish_reason: reason }], usage } };
  const deltas = [...(text ? [{ content: text }] : []), ...(tools ? [{ tool_calls }] : [])];
  return { frames: `${sse([...deltas.map(delta => ({ id: 'c', created: 123, model: 'real', choices: [{ index: 0, delta, finish_reason: null }] })), { id: 'c', created: 123, model: 'real', choices: [{ index: 0, delta: {}, finish_reason: reason }], usage }])}data: [DONE]\n\n` };
}

// Answers with reasoning, sources and a file, whole and in parts.
function rich(key, streamed) {
  const usage = { prompt_tokens: 2, completion_tokens: 3, completion_tokens_details: { reasoning_tokens: 1 } };
  if (key === 'google') {
    const candidate = { index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'Hm', thought: true, thoughtSignature: 'sig' }, { text: 'Hello' }, { inlineData: { mimeType: 'image/png', data: 'AAEC' } }] },
      groundingMetadata: { groundingChunks: [{ web: { uri: 'https://a.example', title: 'A' } }] } }, body = { candidates: [candidate], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, thoughtsTokenCount: 1, totalTokenCount: 6 } };
    return streamed ? { frames: sse([body]) } : { json: body };
  }
  if (key === 'anthropic') {
    const usage = { input_tokens: 2, output_tokens: 3 }, message = { id: 'm', model: models[key], type: 'message', role: 'assistant' };
    const cited = { type: 'web_search_result_location', cited_text: 'x', url: 'https://a.example', title: 'A', encrypted_index: 'e' };
    if (!streamed) return { json: { ...message, stop_reason: 'end_turn', usage, content: [{ type: 'thinking', thinking: 'Hm', signature: 'sig' }, { type: 'redacted_thinking', data: 'r' }, { type: 'text', text: 'Hello', citations: [cited] }] } };
    const block = (index, content_block, ...deltas) => [{ type: 'content_block_start', index, content_block }, ...deltas.map(delta => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index }];
    return { frames: sse([{ type: 'message_start', message: { ...message, content: [], usage } }, ...block(0, { type: 'thinking', thinking: '' }, { type: 'thinking_delta', thinking: 'Hm' }, { type: 'signature_delta', signature: 'sig' }), ...block(1, { type: 'redacted_thinking', data: 'r' }),
      ...block(2, { type: 'text', text: '' }, { type: 'citations_delta', citation: cited }, { type: 'text_delta', text: 'Hello' }), { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage }, { type: 'message_stop' }]) };
  }
  if (key === 'responses') {
    const cited = { type: 'url_citation', start_index: 0, end_index: 1, url: 'https://a.example', title: 'A' }, base = { id: 'resp', model: models[key], created_at: 123 }, usage = { input_tokens: 2, output_tokens: 3, total_tokens: 5, output_tokens_details: { reasoning_tokens: 1 } };
    const thought = { type: 'reasoning', id: 'rs', summary: [{ type: 'summary_text', text: 'Hm' }], encrypted_content: null }, answer = { type: 'message', id: 'm0', role: 'assistant', content: [{ type: 'output_text', text: 'Hello', annotations: [cited] }] };
    if (!streamed) return { json: { ...base, status: 'completed', usage, output: [thought, answer] } };
    return { frames: sse([{ type: 'response.created', response: base }, { type: 'response.output_item.added', output_index: 0, item: { ...thought, summary: [] } }, { type: 'response.reasoning_summary_part.added', item_id: 'rs', summary_index: 0 }, { type: 'response.reasoning_summary_text.delta', item_id: 'rs', summary_index: 0, delta: 'Hm' },
      { type: 'response.reasoning_summary_part.done', item_id: 'rs', summary_index: 0 }, { type: 'response.output_item.done', output_index: 0, item: thought }, { type: 'response.output_item.added', output_index: 1, item: { ...answer, content: [] } }, { type: 'response.output_text.delta', item_id: 'm0', delta: 'Hello' },
      { type: 'response.output_text.annotation.added', item_id: 'm0', annotation: cited }, { type: 'response.output_item.done', output_index: 1, item: answer }, { type: 'response.completed', response: { ...base, usage } }]) };
  }
  if (key === 'gateway') return v4([{ type: 'reasoning', text: 'Hm', providerMetadata: { anthropic: { signature: 'sig' } } }, { type: 'source', sourceType: 'url', id: 's', url: 'https://a.example', title: 'A' }, { type: 'text', text: 'Hello' }, { type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'AAEC' } }], streamed);
  const extra = key === 'compatible' ? { reasoning_content: 'Hm' } : { annotations: [{ type: 'url_citation', url_citation: { url: 'https://a.example', title: 'A', start_index: 0, end_index: 1 } }] }, base = { id: 'c', created: 123, model: 'real' };
  if (!streamed) return { json: { ...base, choices: [{ index: 0, message: { role: 'assistant', content: 'Hello', ...extra }, finish_reason: 'stop' }], usage } };
  return { frames: `${sse([{ ...extra }, { content: 'Hel' }, { content: 'lo' }].map(delta => ({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })).concat({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage }))}data: [DONE]\n\n` };
}

const hidden = [{ recordInputs: false }, { recordOutputs: false }, { recordInputs: false, recordOutputs: false, functionId: 'f' }];
const kept = [undefined, {}, { w: { key: true } }, { w: { key: true, other: false }, z: { b: true } }, { other: { key: true } }];

function textCases() {
  const list = [], [json, choice, named] = specs;
  const w = { description: 'Weather', output: { sunny: true } }, z = { output: 'z' }, call = (id, name = 'w', input = { city: 'Rome' }) => ({ id, name, input });
  const asked = { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false };
  for (const kind of ['generateText', 'streamText']) {
    const streamed = kind === 'streamText';
    const add = (key, fields) => list.push({ kind, model: { key, id: models[key] }, registered: ['a'], replies: [said(key, ['Hello'], streamed)], ...fields });
    const reply = (key, ...blocks) => said(key, blocks, streamed);
    for (const key of Object.keys(models)) {
      const say = (...blocks) => reply(key, ...blocks);
      const run = { tools: { w, z }, steps: 5, replies: [say('Let me see.', call('c1')), say(call('c2'), call('c3', 'z')), say('Done')] };
      for (const fields of [{}, { steps: 5 }, run, { ...run, steps: 1 }, { ...run, steps: 2 }, { ...run, tools: { w: { ...w, thrown: 'broken' }, z } },
        { ...run, tools: { w: { ...w, noExecute: true }, z } }, { ...run, tools: { w: { ...w, approval: true }, z } }, { ...run, replies: [say(call('c1', 'unknown')), say('Done')] },
        { ...run, tools: { w: { ...w, schema: asked } }, replies: [say(call('c1', 'w', { town: 1 })), say('Done')] }]) add(key, fields);
      for (const telemetry of [undefined, ...hidden.slice(0, 2)]) add(key, { ...run, replies: [rich(key, streamed)], ...(telemetry && { telemetry }) });
      // Messages that arrive during a step, also during the last one.
      for (const steer of [[[0, 'Also Rome']], [[0, 'a'], [0, 'b'], [2, 'c']]]) for (const telemetry of [undefined, hidden[0]]) add(key, { ...run, steer, ...(telemetry && { telemetry }) });
      for (const telemetry of [...settings, ...contexts]) add(key, { ...run, telemetry, options: { ...wide, runtimeContext: { trace: 'job', secret: 's' }, providerOptions: { openai: { user: 'u' } } }, prompt: { system: 'Be concise.', messages: [{ role: 'user', content: 'hello' }] } });
      for (const replies of [[refused], [crowded, say('Hello')], [crowded, crowded, crowded], [crowded, refused], [run.replies[0], refused], [run.replies[0], crowded, say('Done')]]) {
        add(key, { ...run, replies });
        add(key, { ...run, replies, telemetry: hidden[2] });
      }
      for (const abort of [0, 1, 2]) for (const replies of [[say('Hello')], [crowded, say('Hello')], run.replies]) if (abort <= replies.length) add(key, { ...run, abort, replies });
    }
    const say = (...blocks) => reply('chat', ...blocks), one = [say(call('c1')), say('Done')];
    const run = { tools: { w, z }, steps: 5, replies: [say('Let me see.', call('c1')), say(call('c2'), call('c3', 'z')), say('Done')] };
    for (const audience of audiences) for (const fields of [run, { replies: [refused] }]) add('chat', { ...fields, registered: undefined, ...audience });
    // The context of the run and of its tools.
    const toolsContext = { w: { key: 'k', other: 'o' }, z: { b: 1 } };
    for (const includeToolsContext of kept) for (const tools of [{ w, z }, { w: { ...w, thrown: 'broken' }, z }]) add('chat', { ...run, tools, telemetry: { ...(includeToolsContext && { includeToolsContext }), includeRuntimeContext: { trace: true } }, options: { toolsContext, runtimeContext: { trace: 'job', secret: 's' } } });
    for (const replies of [[refused], [run.replies[0], refused]]) add('chat', { ...run, replies, telemetry: { includeToolsContext: { w: { key: true } }, includeRuntimeContext: { trace: true } }, options: { toolsContext, runtimeContext: { trace: 'job', secret: 's' } } });
    // Every setting that a start event repeats.
    const given = { activeTools: ['w'], toolOrder: ['z', 'w'], toolChoice: 'auto', stopSequences: ['END'], reasoning: 'low', timeout: 5000 };
    for (const options of [{}, wide, ...Object.entries(wide).map(([key, value]) => ({ [key]: value })), { providerOptions: { openai: { user: 'u' } } }, { providerOptions: {} }, { headers: {} }, given,
      ...Object.entries(given).map(([key, value]) => ({ [key]: value })), { activeTools: [] }, { toolChoice: 'none' }, { toolChoice: 'required' }, { toolChoice: { type: 'tool', toolName: 'w' } }, { stopSequences: [] }, { timeout: { totalMs: 5000, stepMs: 4000 } }]) {
      add('chat', { ...run, replies: one, options });
      if (Object.keys(options).length) for (const telemetry of hidden.slice(0, 2)) add('chat', { ...run, replies: one, options, telemetry });
    }
    // The tools as the caller described them.
    for (const fields of [{ title: 'T' }, { description: '' }, { strict: true }, { metadata: { a: 1 } }, { providerOptions: { openai: { a: 1 } } }, { inputExamples: [{ input: { city: 'Rome' } }] }, { outputSchema: { type: 'object' } }, { schema: asked },
      { output: null }, { output: 'text' }, { output: [1] }, { thrown: { code: 7 } }, { thrown: 'broken' }]) for (const telemetry of [undefined, ...hidden.slice(0, 2)]) add('chat', { steps: 3, tools: { w: { ...w, ...fields } }, replies: one, ...(telemetry && { telemetry }) });
    // Calls that no tool answers, that break the choice or the schema, and several calls of one step.
    for (const toolChoice of ['none', 'required', { type: 'tool', toolName: 'z' }]) for (const replies of [one, [say('Hello')]]) add('chat', { ...run, replies, options: { toolChoice } });
    for (const tools of [{ w, z: { ...z, thrown: 'broken' } }, { w: { ...w, thrown: 'broken' }, z }, { w: { ...w, approval: true }, z }, { w: { ...w, noExecute: true }, z }, { w: { ...w, stops: true }, z }]) for (const together of [false, true]) {
      // A failure ends first in the SDK, so the order of the results is only the same if it is the first tool.
      if (together && (tools.w.stops || tools.z.thrown)) continue;
      add('chat', { ...run, tools, replies: [say('Hm', call('c1'), call('c2', 'z')), say('Done')], ...(together && { together }) });
    }
    add('chat', { ...run, tools: { w: { ...w, schema: asked } }, replies: [say({ ...call('c1'), raw: '{"city":' }), say('Done')] });
    add('chat', { replies: [said('chat', ['Hello'], streamed, { refused: 'length' })] });
    add('chat', { replies: [said('chat', ['Hello'], streamed, { refused: 'content_filter' })] });
    // Tools of the providers, some of them with credentials that no integration may read.
    const secrets = [{ domain: 'a.example', name: 'KEY', value: 'secret' }], network = { type: 'allowlist', allowedDomains: ['a.example'], domainSecrets: secrets };
    for (const [key, id, args] of [['responses', 'openai.mcp', { serverLabel: 'a', serverUrl: 'https://a.example', authorization: 'secret', headers: { 'X-Key': 'secret', Other: 's' } }], ['responses', 'openai.mcp', { serverLabel: 'a', serverUrl: 'https://a.example' }],
      ['responses', 'openai.code_interpreter', { container: { fileIds: ['f'], networkPolicy: network } }], ['responses', 'openai.code_interpreter', { container: 'c' }], ['responses', 'openai.code_interpreter', {}],
      ['responses', 'openai.shell', { environment: { type: 'containerAuto', networkPolicy: network } }], ['responses', 'openai.shell', { environment: { type: 'containerReference', containerId: 'c' } }], ['responses', 'openai.web_search', {}], ['responses', 'openai.local_shell', {}],
      ['google', 'google.google_search', {}], ['google', 'google.code_execution', {}], ['google', 'google.mcp_server', { name: 'n', url: 'https://a.example', headers: { Authorization: 'secret' } }],
      ['anthropic', 'anthropic.web_search_20250305', { maxUses: 1 }], ['anthropic', 'anthropic.code_execution_20250522', {}], ['anthropic', 'anthropic.code_execution_20250825', {}], ['anthropic', 'anthropic.bash_20250124', {}], ['anthropic', 'anthropic.memory_20250818', {}]]) {
      const own = (...blocks) => reply(key, ...blocks), tools = { h: { hosted: { id, args } }, w };
      for (const replies of [[own(call('c1')), own('Done')], [refused]]) for (const include of [undefined, { requestBody: true, requestMessages: true, ...(!streamed && { responseBody: true }) }]) add(key, { steps: 3, tools, replies, ...(include && { options: { include } }) });
    }
    // Credentials among the options of a provider and in the body of its request.
    for (const [key, providerOptions] of [['anthropic', { anthropic: { mcpServers: [{ type: 'url', name: 'a', url: 'https://a.example', authorizationToken: 'secret' }, { type: 'url', name: 'b', url: 'https://b.example' }] } }],
      ['chat', { gateway: { byok: { openai: [{ apiKey: 'secret', nested: { list: ['secret', 1, null] } }] }, only: ['openai'] } }],
      // The body of a Gateway request repeats both kinds.
      ...[{ gateway: { byok: { openai: [{ apiKey: 'secret', nested: { list: ['secret', 1, null] } }] }, only: ['openai'] } }, { anthropic: { mcpServers: [{ type: 'url', name: 'a', url: 'https://a.example', authorizationToken: 'secret' }] } },
        { gateway: { byok: { anthropic: [{ apiKey: 'secret' }] } }, anthropic: { mcpServers: [{ type: 'url', name: 'a', url: 'https://a.example', authorizationToken: 'secret' }, { type: 'url', name: 'b', url: 'https://b.example' }] } }].map(given => ['gateway', given])]) {
      for (const replies of [[reply(key, call('c1')), reply(key, 'Done')], [refused]]) for (const include of [undefined, { requestBody: true }]) add(key, { ...run, replies, options: { providerOptions, ...(include && { include }) } });
    }
    // Structured output.
    for (const spec of [{ kind: 'text' }, json, choice, named]) for (const text of ['{"x":1}', '{"result":"cat"}', '{', '']) for (const telemetry of [undefined, ...hidden.slice(0, 2)]) add('chat', { spec, replies: [say(text)], ...(telemetry && { telemetry }) });
    add('chat', { spec: named, ...run, replies: [say(call('c1')), say('{"x":1}')] });
    // Every form of a prompt, also the ones that no model accepts.
    const file = { type: 'file', data: 'AAEC', mediaType: 'image/png' };
    for (const prompt of [{ messages: [] }, { messages: [{ role: 'x', content: 'no' }] }, { messages: [{ role: 'system', content: 'untrusted' }, { role: 'user', content: 'hi' }] }, { instructions: 'Extract', prompt: 'hi' }, { system: [{ role: 'system', content: 'One' }, { role: 'system', content: 'Two', providerOptions: { openai: { a: 1 } } }], prompt: 'hi' },
      { prompt: [{ role: 'user', content: [{ type: 'text', text: 'a' }, file] }] }, { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'text', text: 'b' }, { type: 'tool-call', toolCallId: 'A', toolName: 'w', input: {} }] }, { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'A', toolName: 'w', output: { type: 'text', value: 'r' } }] }, { role: 'user', content: 'c' }] },
      { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'A', toolName: 'w', input: {} }] }, { role: 'user', content: 'b' }] }]) {
      for (const telemetry of [undefined, ...hidden.slice(0, 2)]) for (const fields of [{}, run]) add('chat', { ...fields, prompt, ...(telemetry && { telemetry }) });
    }
    // A prompt that the model refuses before it sends a request.
    for (const key of ['chat', 'responses']) for (const telemetry of [undefined, hidden[2]]) for (const fields of [{}, run]) add(key, { ...fields, replies: [], prompt: { system: 'Look.', messages: [{ role: 'user', content: [{ type: 'file', data: 'AAEC', mediaType: 'video/mp4' }] }] }, ...(telemetry && { telemetry }) });
    // Decisions of a user that come with the prompt.
    const approve = (...rows) => ({ messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: rows.flatMap(([id, name]) => [{ type: 'tool-call', toolCallId: id, toolName: name, input: { city: 'Rome' } }, { type: 'tool-approval-request', approvalId: `ap-${id}`, toolCallId: id }]) },
      { role: 'tool', content: rows.map(([id, , approved]) => ({ type: 'tool-approval-response', approvalId: `ap-${id}`, approved, ...(!approved && { reason: 'no' }) })) }] });
    for (const prompt of [approve(['A', 'w', true]), approve(['A', 'w', false]), approve(['A', 'w', true], ['B', 'z', false]), approve(['A', 'w', true], ['B', 'z', true])]) for (const tools of [{ w: { ...w, approval: true }, z: { ...z, approval: true } }, { w: { ...w, approval: true, thrown: 'broken' }, z: { ...z, approval: true } }]) {
      for (const replies of [[say('Done')], [say(call('c1')), say('Done')], [refused]]) add('chat', { prompt, tools, steps: 5, replies});
    }
    if (streamed) for (const tail of ['', 'data: [DONE]\n\n', sse([{ error: { message: 'busy', code: 429 } }])]) for (const content of ['', 'He']) for (const first of [[], [say(call('c1'))]]) {
      add('chat', { ...run, replies: [...first, { frames: (content ? sse([{ choices: [{ index: 0, delta: { content }, finish_reason: null }] }]) : '') + tail }] });
    }
  }
  return list;
}

// Integrations receive the answer after the text middleware, and the steps as the stream transforms leave them. With `parts` the application of Blood reads the parts of the stream.
function changedCases() {
  const list = [], w = { description: 'Weather', output: { sunny: true } }, z = { output: 'z' }, call = (id, name = 'w') => ({ id, name, input: { city: 'Rome' } });
  const transforms = [...changes, ...several.filter(rules => !JSON.stringify(rules).includes('"ms":') || JSON.stringify(rules).includes('"ms":null'))];
  for (const key of Object.keys(models)) {
    const say = (...blocks) => said(key, blocks, true), add = fields => list.push({ kind: 'streamText', model: { key, id: models[key] }, registered: ['a'], tools: { w, z }, steps: 5, ...((fields.transforms || list.length % 2) && { parts: true }), ...fields });
    const thought = [say('<think>why</think>Let me see.', call('c1')), say(call('c2'), call('c3', 'z')), say('```json\n{"x":1}\n```')];
    for (const middleware of [[], ...layers]) {
      for (const replies of [thought, [rich(key, true)], [say('open <think>never closed')], [say('<think>only</think>')], [say('')], [refused], [crowded, say('<think>a</think>b')], [thought[0], refused]]) {
        for (const telemetry of [undefined, hidden[1]]) add({ middleware, replies, ...(telemetry && { telemetry }) });
      }
      add({ middleware, spec: specs[0], replies: [say('<think>why</think>{"x":1}')] });
      add({ middleware, replies: thought, transforms: changes[1] });
    }
    for (const rules of transforms) {
      add({ transforms: rules, replies: [say('Let me see.', call('c1')), say('Done')] });
      add({ transforms: rules, replies: [rich(key, true)], telemetry: { includeRuntimeContext: { trace: true } }, options: { runtimeContext: { trace: 'job', secret: 's' } } });
    }
    for (const { provider, transforms: rules, replies } of stopCases()) if (provider === key && !JSON.stringify(rules).includes('"ms":')) add({ tools: { work: w }, transforms: rules, replies: replies.map(({ body }) => ({ frames: body })) });
    for (const rules of [changes[0], changes[10], changes[14]]) for (const replies of [[refused], [say(call('c1')), refused]]) add({ transforms: rules, replies });
  }
  return list;
}

export async function testTelemetryChanges(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('telemetry-events', changedCases(), reference, project);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = old; }
}

export async function testTelemetryText(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('telemetry-events', textCases(), reference, project);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = old; }
}

export async function testTelemetryObjects(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('telemetry-events', objectCases(), reference, project);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = old; }
}

export async function testTelemetryMedia(compareAsync) {
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('telemetry-events', mediaCases(), reference, project);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = old; }
}
