// Everything that streamText reports: its parts, each callback with its event, the requests, the waits and the result promises.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createGateway } from '@ai-sdk/gateway';
import { randoms } from './core-audit.mjs';
import { outputFixture } from './output.mjs';
import { withRetryClock } from './retry.mjs';
import { agentRun, answers, direct, downloads, gatewayRequest, names, onClock, textRows } from './text-result.mjs';
import { gatewayLogin, problem as failure } from './provider-jobs.mjs';

const wall = 1234, OriginalDate = Date;
class FixedDate extends OriginalDate {
  constructor(...args) { super(...(args.length ? args : [wall])); }
  static now() { return wall; }
}
const models = { ...names, compatible: 'demo' };
const factories = { chat: createOpenAI, responses: createOpenAI, anthropic: createAnthropic, google: createGoogle, gateway: createGateway,
  compatible: options => createOpenAICompatible({ name: 'test', baseURL: 'https://api.test/v1', ...options }) };

export const plain = value => value === undefined ? null : JSON.parse(JSON.stringify(value, (_, item) =>
  item?.constructor?.name?.startsWith('DefaultGeneratedFile') ? { base64: item.base64, mediaType: item.mediaType } : item));
export const problem = error => error?.name?.startsWith?.('Gateway') || error?.errors?.some(item => item?.name?.startsWith?.('Gateway')) ? failure(error) : !(error instanceof Error) ? error : ai.RetryError.isInstance(error)
  ? { ...error, name: error.name, message: error.message, errors: error.errors.map(problem), lastError: problem(error.lastError) }
  : { name: error.name, message: error.message, ...error, ...(error.cause instanceof Error && !(error.cause instanceof SyntaxError) && { cause: problem(error.cause) }) };

/** The tool set, the output specification and the timeouts are the application's own objects, so Blood's events leave them out. */
function event(name, { tools, output, timeout, headers, ...fields }) {
  if (name === 'onLanguageModelCallStart') fields.tools = tools;
  if (headers !== undefined) fields.headers = headers;
  if (name === 'onEnd' && output !== undefined) fields.output = output;
  if (name === 'onStepError') fields.error = problem(fields.error);
  if (name === 'onAbort') fields.reason = problem(fields.reason);
  return plain(fields);
}
// Blood's parts hold an error as JSON shows it, without its message. onError compares the message.
// The message of a syntax error is in the message of the error around it. Only the errors inside an error of the Gateway keep their messages there.
const inner = error => Object.fromEntries(Object.entries({ ...error }).map(([key, value]) => [key, value instanceof Error ? failure(value) : value]));
const shown = part => part.type !== 'error' ? part : part.error?.name?.startsWith?.('Gateway') ? { ...part, error: inner(part.error) }
  : part.error?.errors?.some(item => item?.name?.startsWith?.('Gateway')) ? { ...part, error: { ...part.error, errors: part.error.errors.map(inner), lastError: inner(part.error.lastError) } } : part;

const promised = ['text', 'reasoningText', 'reasoning', 'content', 'finishReason', 'rawFinishReason', 'usage', 'totalUsage', 'responseMessages', 'sources', 'files', 'toolCalls', 'staticToolCalls',
  'dynamicToolCalls', 'toolResults', 'staticToolResults', 'dynamicToolResults', 'warnings', 'request', 'response', 'providerMetadata', 'stoppedBy', 'steps', 'finalStep'];

/** Runs all work that does not wait for a timer or for the caller. */
export const settled = async () => { for (let i = 0; i < 4; i++) await new Promise(setImmediate); };
const reasonOf = ({ reason, name = 'Error' }) => typeof reason !== 'string' || name === '' ? reason : Object.assign(new Error(reason), { name });
/** One event at a time, as from a network, so that the SDK cannot read past an error before it handles it. */
const paced = body => { const events = body.split(/(?<=\n\n)/); return new ReadableStream({ async pull(out) { for (let i = 0; i < 4; i++) await new Promise(next => setImmediate(next)); if (events.length) out.enqueue(new TextEncoder().encode(events.shift())); else out.close(); } }, { highWaterMark: 0 }); };

/** `transforms` makes the experimental_transform of a run from the data in its input, and `wrap` gives the model its middleware. */
export async function streamRun(text, transforms, wrap = model => model) {
  const input = JSON.parse(text), trace = ['run'], note = (kind, value) => trace.push([kind, plain(value)]);
  // The caller aborts at the given turn of one place.
  const caller = new AbortController(), turns = {};
  const stop = () => input.abort.reason === undefined ? caller.abort() : caller.abort(reasonOf(input.abort));
  const due = place => { const turn = turns[place] = (turns[place] ?? -1) + 1; return input.abort?.at === place && turn === input.abort.turn; };
  const checked = schema => ai.jsonSchema(schema, { validate: value => (schema.required ?? []).every(key => Object.hasOwn(value, key))
    ? { success: true, value } : { success: false, error: new Error('Input does not match the tool schema.') } });
  return withRetryClock(wall, async delays => {
    let sent = 0, ids = 0;
    const waits = () => { for (const ms of delays.splice(0)) note('wait', ms); };
    const timer = globalThis.setTimeout;
    // An abort during a delay cancels its timer.
    if (input.abort) globalThis.setTimeout = (run, ms, ...args) => { if (!due('wait')) return timer(run, ms, ...args); delays.push(ms); queueMicrotask(stop); return 0; };
    globalThis.Date = FixedDate;
    // Tools read this clock for their own time.
    Object.defineProperty(performance, 'now', { configurable: true, value: () => 0 });
    try {
      const connect = name => factories[name]({ apiKey: 'synthetic', ...(name === 'gateway' && { ...input.gateway, ...(input.gateway?.key === '' && gatewayLogin(input.gateway)) }), generateId: () => `made-${ids++}`, fetch: async (url, init) => {
        waits();
        if (init.signal?.aborted) throw init.signal.reason;
        if (name === 'gateway') note('gateway', gatewayRequest(url, init.headers));
        note('post', JSON.parse(init.body));
        const { status = 200, body, headers } = input.replies[sent++];
        if (due('post')) { await settled(); stop(); throw init.signal.reason; }
        return new Response(status === 200 && due('rows') ? halted(body, init.signal) : input.paced && status === 200 ? paced(body) : body, { status, headers: { 'content-type': status === 200 ? 'text/event-stream' : 'application/json', ...headers } });
      } });
      const model = name => { const provider = connect(name); return wrap(name === 'chat' ? provider.chat(models[name]) : name === 'responses' ? provider.responses(models[name]) : provider(models[name]), input.middleware); };
      // The start of the reply arrives, and the caller aborts when it waits for the rest.
      const halted = (body, signal) => { const rows = body.split('\n\n'); let read = false; return new ReadableStream({ async pull(reply) {
        if (!read) { read = true; if (input.abort.rows) return reply.enqueue(new TextEncoder().encode(rows.slice(0, input.abort.rows).join('\n\n') + '\n\n')); }
        await settled(); stop(); reply.error(signal.reason);
      } }); };
      const tools = input.order && Object.fromEntries(input.order.map(name => {
        const { hooks, approval, noExecute, output, broken, dynamic, schema, yields, ...fields } = input.tools[name];
        return [name, (dynamic ? ai.dynamicTool : ai.tool)({ ...fields, inputSchema: checked(schema),
          ...(hooks && { onInputStart: ({ toolCallId, context }) => note('start', [name, toolCallId, context ?? null]), onInputDelta: ({ toolCallId, context, inputTextDelta }) => note('delta', [name, toolCallId, context ?? null, inputTextDelta]),
            onInputAvailable: ({ toolCallId, context, input }) => note('available', [name, toolCallId, context ?? null, input]) }),
          ...(approval !== undefined && { needsApproval: approval === 'callback' ? (value, { toolCallId, context }) => { note('approval', [name, toolCallId, context ?? null, value]); return value.ask === true; } : approval }),
          ...(!noExecute && { execute: yields ? async function* (value, { toolCallId, context }) { note('execute', [name, toolCallId, context ?? null, value]); if (due('execute')) { await settled(); stop(); } yield* yields; if (broken !== undefined) throw broken; }
            : async (value, { toolCallId, context }) => { note('execute', [name, toolCallId, context ?? null, value]); if (due('execute')) { await settled(); stop(); } if (broken !== undefined) throw broken; return output; } }) })];
      }));
      const callbacks = Object.fromEntries(['onStart', 'onStepStart', 'onLanguageModelCallStart', 'onLanguageModelCallEnd', 'onStepEnd', 'onStepError', 'onWarning', 'onEnd', 'onAbort'].map(name =>
        [name, async value => { waits(); trace.push([name, event(name, value)]); if (!due(name)) return; if (input.abort.late) await settled(); stop(); }]));
      const stops = input.stopWhen.map(({ steps, calls, text }) => steps ? ai.isStepCount(steps) : calls ? ai.hasToolCall(...calls) : text !== undefined ? ({ steps }) => steps.at(-1).text === text : ai.isLoopFinished());
      if (input.abort?.at === 'before') stop();
      const start = input.agent ? settings => agentRun(settings, { ...input.agent, fields: { ...input.prompt, abortSignal: settings.abortSignal } }, 'stream') : settings => ai.streamText({ ...settings, ...input.prompt });
      let run;
      try {
        run = await start({ ...input.settings, model: model(input.provider), tools, ...(input.output && { output: outputFixture(input.output) }),
          ...(input.stopWhen.length && { stopWhen: stops.length === 1 ? stops[0] : stops }), toolCallConcurrency: 1, ...callbacks, ...(input.abort && { abortSignal: caller.signal }),
          ...(!input.quiet && { onChunk: ({ chunk }) => note('chunk', shown(chunk)) }), onError: ({ error }) => { trace.push(['onError', plain(problem(error))]); if (input.recover) return { retry: true }; },
          ...(input.edits && { prepareStep: ({ stepNumber }) => { const { model: name, ...edit } = input.edits[stepNumber] ?? {}; return { ...edit, ...(name && { model: model(name) }) }; } }),
          ...(transforms && { experimental_transform: transforms(input.transforms, note) }),
          ...(input.files && { experimental_download: downloads(input.files, note) }),
          _internal: { generateId: () => `made-${ids++}`, generateCallId: () => 'run-1', now: () => 0 } });
        // As in the comparison of `generate`, the cause has its JSON form. The message holds its text.
      } catch (error) { note('failed', { ...error, name: error.name, message: error.message }); return trace; }
      // An event that cannot be read breaks the stream, and no result ever comes.
      try { for await (const part of run.fullStream) note('part', shown(part)); } catch (error) { note('broken', { ...error, name: error.name, message: error.message }); note('ended'); return trace; }
      // Whatever an aborted run still does after its stream counts too.
      if (input.abort) await settled();
      waits();
      if (input.partials) {
        for await (const value of run.partialOutputStream) note('partial', value);
        if (input.partials === 'elements') try { for await (const value of run.elementStream) note('element', value); } catch (error) { note('element', problem(error)); }
      }
      const result = {};
      for (const name of promised) {
        try { result[name] = plain(await run[name]); } catch (error) { result[name] = { rejected: plain(problem(error)) }; }
      }
      if (input.output) try { result.output = plain(await run.output); } catch (error) { result.output = { rejected: error?.name ?? null }; }
      // Blood's call fails instead of a promise for each property. Only responseMessages can name an error of the request instead of the reason.
      if (caller.signal.aborted && Object.values(result).every(value => value?.rejected !== undefined)) {
        assert.ok(Object.entries(result).every(([name, { rejected }]) => name === 'output' || name === 'responseMessages' || JSON.stringify(rejected) === JSON.stringify(plain(problem(caller.signal.reason)))));
        note('ended', 'Cancelled');
      } else note('result', result);
      return trace;
    } finally { globalThis.Date = OriginalDate; delete performance.now; }
  });
}

/**
 * The model call, the reader and the callbacks run independently in the SDK, so only the order within each is fixed.
 * IDs that the SDK makes at random get the number of their first place.
 */
export function streamView(trace) {
  const calls = ['onStart', 'onStepStart', 'onLanguageModelCallStart', 'onLanguageModelCallEnd', 'post', 'wait'], hooks = ['start', 'delta', 'available', 'approval', 'execute'];
  const groups = { calls: [], tools: [], stream: [], events: [], order: [], result: [], other: [] };
  for (const [kind, value] of trace.slice(1)) {
    groups[calls.includes(kind) ? 'calls' : hooks.includes(kind) ? 'tools' : kind === 'part' ? 'stream' : kind.startsWith('on') ? 'events' : kind === 'result' ? 'result' : 'other'].push([kind, value]);
    if (kind.startsWith('on')) groups.order.push(kind);
    // A step ends before the next one starts.
    if (kind === 'onStepEnd') groups.calls.push([kind]);
  }
  // onChunk gets each part of the stream, and also an error that a retry then hides.
  const seen = groups.other.filter(([kind]) => kind === 'chunk').map(([, value]) => ['part', value]);
  groups.other = groups.other.filter(([kind]) => kind !== 'chunk');
  if (seen.length) assert.deepEqual(seen.filter(([, part]) => part.type !== 'error'), groups.stream.filter(([, part]) => part.type !== 'error'));
  const made = new Map();
  const numbered = value => Array.isArray(value) ? value.map(numbered) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, numbered(value[key])]))
    : typeof value === 'string' && / part made-\d+ not found$/.test(value) ? value.replace(/made-\d+/, numbered)
    : typeof value === 'string' && /^(made-\d+|approval-c\d+|aitxt-[A-Za-z0-9]{24}|[A-Za-z0-9]{16}|call_?[A-Za-z0-9]{24})$/.test(value) ? made.get(value) ?? (made.set(value, `made-${made.size}`), made.get(value)) : value;
  return numbered(groups);
}

const cut = (text, parts) => { const chars = [...text], size = Math.max(1, Math.ceil(chars.length / parts)); return Array.from({ length: Math.ceil(chars.length / size) }, (_, i) => chars.slice(i * size, (i + 1) * size).join('')); };
export const sse = rows => rows.map(row => `data: ${JSON.stringify(row)}\n\n`).join('');

/** A buffered answer as the event stream of its provider. */
export function streamed(body, provider, pieces = 2) {
  const answer = JSON.parse(body);
  if (provider === 'google') {
    const { content, ...rest } = answer.candidates[0], { usageMetadata, ...head } = answer;
    const parts = content.parts.flatMap(part => part.text ? cut(part.text, pieces).map(text => ({ ...part, text })) : [part]);
    return sse([...parts.map(part => ({ ...head, candidates: [{ content: { role: 'model', parts: [part] } }] })), { ...head, candidates: [rest], ...(usageMetadata && { usageMetadata }) }]);
  }
  if (provider === 'anthropic') {
    const { content, stop_reason, usage, ...head } = answer, { output_tokens, ...asked } = usage;
    return sse([{ type: 'message_start', message: { ...head, content: [], stop_reason: null, usage: { ...asked, output_tokens: 1 } } }, ...content.flatMap((block, index) => {
      const empty = { text: { type: 'text', text: '' }, thinking: { type: 'thinking', thinking: '', signature: '' } }[block.type] ?? (block.input ? { ...block, input: {} } : block);
      const deltas = block.type === 'text' ? [...cut(block.text, pieces).map(text => ({ type: 'text_delta', text })), ...(block.citations ?? []).map(citation => ({ type: 'citations_delta', citation }))]
        : block.type === 'thinking' ? [...cut(block.thinking, pieces).map(thinking => ({ type: 'thinking_delta', thinking })), { type: 'signature_delta', signature: block.signature }]
        : block.input ? cut(JSON.stringify(block.input), pieces).map(partial_json => ({ type: 'input_json_delta', partial_json })) : [];
      return [{ type: 'content_block_start', index, content_block: empty }, ...deltas.map(delta => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index }];
    }), { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens } }, { type: 'message_stop' }]);
  }
  if (provider === 'responses') {
    const { output, usage, ...head } = answer, rows = [{ type: 'response.created', response: head }];
    output.forEach((item, output_index) => {
      const at = { item_id: item.id, output_index };
      if (item.type === 'message') {
        const [{ text, annotations }] = item.content;
        rows.push({ type: 'response.output_item.added', output_index, item: { ...item, content: [] } }, ...cut(text, pieces).map(delta => ({ type: 'response.output_text.delta', ...at, content_index: 0, delta })),
          ...annotations.map((annotation, annotation_index) => ({ type: 'response.output_text.annotation.added', ...at, content_index: 0, annotation_index, annotation })));
      } else if (item.type === 'reasoning') {
        rows.push({ type: 'response.output_item.added', output_index, item: { ...item, summary: [] } }, ...item.summary.flatMap(({ text }, summary_index) => [{ type: 'response.reasoning_summary_part.added', ...at, summary_index },
          ...cut(text, pieces).map(delta => ({ type: 'response.reasoning_summary_text.delta', ...at, summary_index, delta })), { type: 'response.reasoning_summary_part.done', ...at, summary_index }]));
      } else if (item.type === 'function_call') {
        rows.push({ type: 'response.output_item.added', output_index, item: { ...item, arguments: '', status: 'in_progress' } }, ...cut(item.arguments, pieces).map(delta => ({ type: 'response.function_call_arguments.delta', ...at, delta })));
      } else rows.push({ type: 'response.output_item.added', output_index, item: { ...item, status: 'in_progress' } });
      rows.push({ type: 'response.output_item.done', output_index, item });
    });
    return sse([...rows, { type: head.incomplete_details ? 'response.incomplete' : 'response.completed', response: { ...head, ...(usage && { usage }) } }]);
  }
  if (provider === 'gateway') {
    const { content, warnings, response, ...end } = answer, rows = warnings ? [{ type: 'stream-start', warnings }] : [];
    if (response) rows.push({ type: 'response-metadata', ...response });
    content.forEach((part, at) => {
      const id = part.toolCallId ?? String(at), { type, text, providerMetadata } = part, own = providerMetadata && { providerMetadata };
      if (type === 'text' || type === 'reasoning') rows.push({ type: `${type}-start`, id, ...(pieces === 1 && own) }, ...cut(text, pieces).map(delta => ({ type: `${type}-delta`, id, delta })), { type: `${type}-end`, id, ...(pieces !== 1 && own) });
      else if (type === 'tool-call' && !part.providerExecuted) rows.push({ type: 'tool-input-start', id, toolName: part.toolName, ...own }, ...cut(part.input, pieces).map(delta => ({ type: 'tool-input-delta', id, delta })), { type: 'tool-input-end', id }, part);
      else rows.push(part);
    });
    return sse([...rows, { type: 'finish', ...end }]);
  }
  const { choices: [{ message, finish_reason }], usage, ...head } = answer, row = (delta, end = null) => ({ ...head, choices: [{ index: 0, delta, finish_reason: end }] });
  return sse([row({ role: 'assistant', content: '' }), ...(message.reasoning_content ? cut(message.reasoning_content, pieces).map(text => row({ reasoning_content: text })) : []), ...(message.content ? cut(message.content, pieces).map(content => row({ content })) : []),
    ...(message.refusal ? [row({ refusal: message.refusal })] : []), ...(message.tool_calls ?? []).flatMap((call, index) => cut(call.function.arguments, pieces).map((text, n) => row({ tool_calls: [{ index, ...(n === 0 && { id: call.id, type: call.type }), function: { ...(n === 0 && { name: call.function.name }), arguments: text } }] }))),
    ...(message.annotations ? [row({ annotations: message.annotations })] : []), row({}, finish_reason), ...(usage ? [{ ...head, choices: [], usage }] : [])]) + 'data: [DONE]\n\n';
}

const wire = body => { try { const row = JSON.parse(body); return Array.isArray(row.content) && row.finishReason ? 'gateway' : row.candidates ? 'google' : row.output ? 'responses' : row.type === 'message' ? 'anthropic' : row.choices ? 'chat' : undefined; } catch { return undefined; } };

/** The runs of generateText's comparison, with streamed answers. */
export function streamRows(count, seed, starts, models) {
  return textRows(count, seed, starts, models).map((text, at) => {
    const row = JSON.parse(text), pieces = 1 + at % 3;
    for (const reply of row.replies) { const provider = wire(reply.body); if (provider) reply.body = streamed(reply.body, provider, pieces); }
    if (row.settings.include) { const { responseBody, ...include } = row.settings.include; row.settings.include = { ...include, rawChunks: at % 4 === 0 }; }
    // The compatible adapter reads the frames of Chat Completions.
    if (row.provider === 'chat' && at % 2 === 0 && !row.edits) row.provider = 'compatible';
    // Object keys that look like numbers move to the front when the row is parsed, so order lists the tools.
    return JSON.stringify(row);
  });
}

export async function testStreamRuns(compare, count = 1200, seed = 73) {
  const rows = streamRows(count, seed);
  for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), streamRun, streamView);
}

export const gatewayStarts = [['gateway'], ['gateway', ...direct]];

/** Runs that start with a Gateway model. A prepared step can choose the model of another provider. */
export async function testGatewayStreams(compare, count = 1200, seed = 89) {
  const rows = streamRows(count, seed, ...gatewayStarts);
  for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), streamRun, streamView);
}

const abortReasons = [{}, {}, {}, { reason: 'Closed' }, { reason: 'Left', name: 'Stop' }, { reason: 'gone', name: '' }, { reason: { code: 7 }, name: '' }, { reason: null, name: '' }];

/** An abort before the run, in a callback, during a request, a reply, a delay or a tool. Each run reaches its abort. */
export async function testStreamAborts(compare, count = 1200, seed = 89, runs = streamRows(count, seed), run = streamRun, view = streamView) {
  const { pick, chance } = randoms(seed), rows = [];
  for (const text of runs) {
    const row = JSON.parse(text), seen = {}, order = [], lags = [];
    // The run without an abort shows which places it has.
    let started = false;
    for (const [kind, part] of (await run(text)).slice(1)) {
      seen[kind] = (seen[kind] ?? 0) + 1; order.push(kind);
      if (kind === 'post') started = false; else if (part?.type === 'start-step') started = true; else if (kind === 'onLanguageModelCallEnd') lags.push(!started);
    }
    // Few runs answer saved approvals, which run their tools before the first step.
    const saved = order.includes('execute') && order.indexOf('execute') < order.indexOf('onStepStart') && chance(0.6);
    const at = saved ? pick(['execute', 'onStart']) : pick(['before', 'rows', 'rows', 'rows', 'execute', 'execute', 'wait', 'post', 'onStart', 'onStepStart', 'onLanguageModelCallStart', 'onLanguageModelCallEnd', 'onStepEnd', 'onStepEnd', 'onEnd']
      .filter(place => place === 'before' || place === 'rows' && seen.post && row.replies.slice(0, seen.post).some(({ status = 200 }) => status === 200) || seen[place]));
    const replies = row.replies.slice(0, seen.post).filter(({ status = 200 }) => status === 200);
    const turn = at === 'before' || saved ? 0 : pick([...Array(at === 'rows' ? replies.length : seen[at]).keys()]);
    // Transforms keep the start of an answer without content in the SDK's queues until this callback returns, so an abort there has no fixed place.
    if (run !== streamRun && at === 'onLanguageModelCallEnd' && lags[turn]) continue;
    // Only an abort that waits for the parts on their way has a fixed place among them.
    row.abort = { at, turn, late: at === 'onLanguageModelCallEnd' || chance(0.5), ...pick(abortReasons) };
    if (at === 'rows') {
      // Blood runs tools when the reply has ended, so these replies stop before a call is complete. The first frame of a search call completes it.
      const reply = replies[turn].body.split('\n\n').slice(0, -1), call = reply.findIndex(line => /tool_use|tool_calls|function_call|functionCall|_call"/.test(line));
      // Missing: an abort between message_stop of Claude and the end of its reply. The SDK then has already reported the end of the call.
      // A Chat answer ends with [DONE] in Blood and with its connection in the SDK, so no abort comes between them.
      const whole = /message_stop|\[DONE\]/.test(reply.at(-1)) ? 1 : 0;
      row.abort.rows = Math.floor((call < 0 ? reply.length - whole : call + /tool_use|"function_call"/.test(reply[call])) * pick([0, 0.3, 0.6, 1]));
    }
    rows.push(JSON.stringify(row));
  }
  for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), run, view);
}

/** A streamed run whose requests, rows, tools and callbacks take time. Each note has the time of its event. */
export const streamTimeoutRun = text => onClock(async ({ now, work }) => {
  const input = JSON.parse(text), notes = [], parts = [], note = (...row) => notes.push([...row, now()]), encoder = new TextEncoder();
  let sent = 0, busy = 0, ids = 0;
  const tools = { work: ai.tool({ inputSchema: ai.jsonSchema({ type: 'object' }), execute: async ({ ms }, { toolCallId, abortSignal }) => {
    const limit = input.tool ?? Infinity;
    note('tool', toolCallId);
    busy = now() + Math.min(ms, limit);
    await work(ms, abortSignal);
    return 'ok';
  } }) };
  const fetch = async (_, { signal }) => {
    if (signal?.aborted) throw signal.reason;
    note('post');
    const { ms, status = 200, body, rows = [], headers } = input.replies[sent++];
    await work(ms, signal);
    if (status !== 200) return new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });
    let at = 0;
    return new Response(new ReadableStream({ async pull(reply) {
      if (at === rows.length) return reply.close();
      const [wait, row] = rows[at++];
      try { if (wait) await work(wait, signal); reply.enqueue(encoder.encode(row)); } catch (error) { reply.error(error); }
    } }), { headers: { 'content-type': 'text/event-stream' } });
  };
  const provider = factories[input.provider]({ apiKey: 'synthetic', generateId: () => `made-${ids++}`, fetch }), model = names[input.provider] ?? 'demo';
  const callbacks = Object.fromEntries(['onStart', 'onStepStart', 'onLanguageModelCallStart', 'onLanguageModelCallEnd', 'onStepError', 'onEnd'].map(name => [name, () => note(name)]));
  const settings = { model: input.provider === 'chat' ? provider.chat(model) : input.provider === 'responses' ? provider.responses(model) : provider(model), tools, maxRetries: input.retries, timeout: input.timeout, stopWhen: ai.isStepCount(4),
    toolCallConcurrency: 1, ...callbacks, onError: () => note('onError'), prepareStep: async () => { busy = now() + input.ready; await work(input.ready); return {}; },
    onStepEnd: async ({ stepNumber }) => { note('onStepEnd', stepNumber); busy = now() + input.pause; await work(input.pause); },
    // A tool or a callback of Blood runs to its end, so the run notices its own limit then.
    onAbort: ({ steps, reason }) => notes.push(['onAbort', steps.length, plain(problem(reason)), Math.max(now(), busy)]) };
  const prepared = input.prepared !== undefined && { options: { script: { timeout: input.prepared } } };
  const run = input.agent ? await agentRun(settings, { prepare: true, fields: { prompt: 'Hi' }, call: { ...prepared, ...(input.call !== undefined && { timeout: input.call }) } }, 'stream') : ai.streamText({ ...settings, prompt: 'Hi' });
  for await (const part of run.fullStream) parts.push([part.type, ...(part.type === 'abort' ? [part.reason] : [now()]), ...(part.type === 'tool-error' ? [String(part.error)] : [])]);
  // A callback that the limit interrupted goes on after the stream, and the run may still report its next step.
  await work(Math.max(0, busy - now()));
  await settled();
  let last;
  try { last = ['done', await run.text, (await run.steps).length]; } catch (error) { last = ['failed', error.name]; }
  return { notes, parts, last };
});

/** The limits of a streamed run: total, step, first output, output and tool. */
export async function testStreamTimeouts(compare, count = 1200, seed = 97, agents = 0.25) {
  const { pick, chance } = randoms(seed), rows = [];
  for (let i = 0; i < count; i++) {
    // Limits end with 5 and all other times with 0, so a limit never passes together with an event.
    const provider = pick(['chat', 'responses', 'anthropic', 'google', 'compatible']), limit = () => pick([55, 105, 255, 1005, 2005, 2105, 5005]), agent = chance(agents), tool = agent ? undefined : pick([undefined, undefined, 65, 105]), replies = [];
    for (let turn = 0; turn < 6; turn++) {
      while (chance(0.15)) replies.push({ ms: pick([0, 40, 100]), status: pick([500, 503, 400]), body: '{"error":{"message":"Busy","type":"server_error"}}' });
      const calls = chance(0.5) ? Array.from({ length: pick([1, 2]) }, (_, n) => ({ id: `c${turn}${n}`, name: 'work', args: JSON.stringify({ ms: pick([0, 10, 60, 100, 900]) }) })) : [];
      const body = answers[provider === 'compatible' ? 'chat' : provider]({ id: `r${turn}`, text: pick(['Done now', 'Some more words', '']), calls, usage: [1, 1, 0, 0] });
      const lines = streamed(JSON.stringify(body), provider === 'compatible' ? 'chat' : provider, pick([1, 3])).split('\n\n').slice(0, -1), first = lines.findIndex(line => /tool_use|tool_calls|function_call|functionCall/.test(line));
      // Blood runs tools when the reply has ended, so nothing waits after the first call.
      // Missing: a wait after Claude's message_stop. The SDK reports the end of the call before it, and no limit for output runs.
      replies.push({ ms: pick([0, 0, 10, 50, 100, 240]), rows: lines.map((line, at) => [first >= 0 && at > first ? 0 : pick([0, 0, 10, 60, 120, 240]), `${line}\n\n`]) });
    }
    const blind = chance(0.2), limits = () => ({ ...(chance(0.4) && { totalMs: limit() }), ...(chance(0.4) && { stepMs: limit() }), ...(!blind && chance(0.4) && { firstChunkMs: pick([55, 105, 255]) }), ...(!blind && chance(0.4) && { chunkMs: pick([55, 105, 205]) }),
      ...(tool && (chance(0.5) ? { toolMs: tool } : { tools: { workMs: tool } })) });
    rows.push(JSON.stringify({ provider, retries: pick([0, 1, 2]), ready: pick([0, 0, 20]), pause: pick([0, 0, 20, 100]), replies, blind, ...(tool && { tool }), timeout: chance(0.05) ? undefined : chance(0.1) && !tool ? limit() : limits(),
      ...(agent && { agent, ...(chance(0.4) && { prepared: limits() }), ...(chance(0.4) && { call: chance(0.3) ? limit() : limits() }) }) }));
  }
  for (let i = 0; i < rows.length; i += 200) await compare('stream-timeout', rows.slice(i, i + 200), streamTimeoutRun);
}

const broken = { chat: { error: { message: 'Overloaded', type: 'server_error' } }, anthropic: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
  responses: { type: 'error', sequence_number: 9, error: { type: 'server_error', code: 'server_is_overloaded', message: 'Overloaded', param: null } }, google: { error: { code: 503, message: 'Overloaded', status: 'UNAVAILABLE' } } };

/**
 * Attempts that a provider error ends, with streamRetries and with a retry that onError asks for.
 * Missing: an error of Claude after message_stop. The SDK then has already reported the end of the model call.
 */
export async function testStreamRetries(compare, count = 1200, seed = 103) {
  const { pick, chance } = randoms(seed), rows = streamRows(count, seed).map(text => {
    const row = JSON.parse(text);
    row.replies = row.replies.flatMap(reply => {
      const family = reply.body.includes('"candidates"') ? 'google' : reply.body.includes('message_start') ? 'anthropic' : reply.body.includes('response.created') ? 'responses' : 'chat';
      const tries = reply.status ? 0 : pick([0, 0, 1, 1, 2, 3]);
      return [...Array.from({ length: tries }, () => {
        const lines = reply.body.split('\n\n').slice(0, -1), kept = lines.slice(0, Math.floor(lines.length * pick([0, 0.2, 0.5, 0.8, 1])) - (family === 'chat' || family === 'anthropic' ? 1 : 0));
        return { ...reply, body: [...kept, `data: ${JSON.stringify(broken[family])}`, ...(chance(0.2) ? lines.slice(kept.length) : [])].join('\n\n') + '\n\n' };
      }), reply];
    });
    if (chance(0.8)) row.settings.streamRetries = pick([0, 1, 2]);
    if (chance(0.5)) row.recover = true;
    // Waiting for onChunk lets the SDK read ahead, so that even an attempt that is replaced can report its end.
    row.quiet = true;
    return JSON.stringify(row);
  });
  for (let i = 0; i < rows.length; i += 200) await compare('stream-run', rows.slice(i, i + 200), streamRun, streamView);
}
