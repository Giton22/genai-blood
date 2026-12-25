// Everything that generateText reports: each callback with its event and its place, the requests, the waits and the result.
import assert from 'node:assert/strict';
import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createGateway } from '@ai-sdk/gateway';
import { randoms } from './core-audit.mjs';
import { outputFixture } from './output.mjs';
import { withRetryClock } from './retry.mjs';
import { gatewayLogin, problem } from './provider-jobs.mjs';
export { gatewayLogin };

const wall = 1234, OriginalDate = Date;
class FixedDate extends OriginalDate {
  constructor(...args) { super(...(args.length ? args : [wall])); }
  static now() { return wall; }
}

/** A plain copy. Files keep their encoded form, and the ID of an approval names its call, because the SDK's ID is random. */
let sourceIds = new Map(), ids = 0;
const plain = value => JSON.parse(JSON.stringify(value, (_, item) => {
  if (item?.constructor?.name === 'DefaultGeneratedFile') return { base64: item.base64, mediaType: item.mediaType };
  if (/^generated-\d+$/.test(item?.approvalId)) return { ...item, approvalId: `approval-${item.toolCallId ?? item.toolCall.toolCallId}` };
  // OpenAI's adapter takes no ID generator, so its random source IDs get the numbers of the others.
  if (item?.type === 'source' && /^[A-Za-z0-9]{16}$/.test(item.id)) {
    if (!sourceIds.has(item.id)) sourceIds.set(item.id, `gemini-${ids++}`);
    return { ...item, id: sourceIds.get(item.id) };
  }
  return item;
}));
const agent = `ai/${ai.VERSION ?? '7.1.20'}`;

/** The tool set, the output specification and the timeouts are the application's own objects, so Blood's events leave them out. */
function event(name, { tools, output, timeout, headers, ...fields }) {
  if (name === 'onLanguageModelCallStart') fields.tools = tools;
  if (name === 'onStart') {
    // The SDK adds its own name to the user agent.
    const { 'user-agent': client, ...sent } = headers;
    assert.ok(client.endsWith(agent), client);
    const own = client.slice(0, -agent.length).trim();
    const given = { ...sent, ...(own && { 'user-agent': own }) };
    if (Object.keys(given).length) fields.headers = given;
  } else assert.equal(headers, undefined);
  if (name === 'onStepError') fields.error = problem(fields.error);
  return plain(fields);
}

/** Runs the same settings with a ToolLoopAgent. The call options hold a script for prepareCall. */
export function agentRun({ prompt, ...settings }, { call = {}, schema, prepare, fields }, method = 'generate') {
  return new ai.ToolLoopAgent({ ...settings, ...(schema && { callOptionsSchema: ai.jsonSchema({ type: 'object' }, { validate: value => value?.constructor === Object && ['undefined', 'string'].includes(typeof value.tone)
    ? { success: true, value: { tone: 'calm', ...value, tone: value.tone ?? 'calm' } } : { success: false, error: new Error('Call options do not match the schema.') } }) }),
    ...(prepare && { prepareCall: ({ messages, ...given }) => {
      const { echo, stopSteps, ...changes } = given.options?.script ?? {};
      // The script shows what the callback got in the instructions of the run.
      const seen = JSON.stringify([given.options ?? null, given.prompt ?? null, messages ?? null, given.maxOutputTokens ?? null, given.instructions ?? null]);
      return { ...given, messages, ...changes, ...(stopSteps && { stopWhen: ai.isStepCount(stopSteps) }), ...(echo && { instructions: seen }) };
    } }) })[method]({ ...fields, ...call });
}

const factories = { chat: createOpenAI, responses: createOpenAI, anthropic: createAnthropic, google: createGoogle, gateway: createGateway };
export const names = { chat: 'gpt-4.1-mini', responses: 'gpt-4.1-mini', anthropic: 'claude-sonnet-4-5', google: 'gemini-3-pro-preview', gateway: 'openai/gpt-5' };
export const direct = ['chat', 'responses', 'anthropic', 'google'];

/** The address and the headers of a Gateway request. Both clients add their own names to the user agent of the call. */
export function gatewayRequest(url, headers) {
  const { 'user-agent': client, ...sent } = Object.fromEntries(new Headers(headers));
  return [String(url), sent, client.replace(/(^| )ai-sdk.*$/, '')];
}

/** Downloads that a case prescribes for the files of a reply: text, a failure or nothing. As over a network, the
 * answer never comes at once: a failure in the same turn would discard the parts that still wait in the SDK's streams. */
export const downloads = (files, note) => async requests => {
  for (const { url } of requests) note('fetch', String(url));
  for (let turn = 0; turn < 5; turn++) await new Promise(setImmediate);
  return requests.map(({ url }) => {
    const entry = files[url];
    if (entry?.fail) throw Object.assign(new Error(entry.fail.message), { name: entry.fail.name });
    return typeof entry === 'string' ? { data: new TextEncoder().encode(entry), mediaType: 'text/other' } : null;
  });
};

export async function textRun(text) {
  const input = JSON.parse(text), trace = ['run'], note = (kind, value) => trace.push([kind, plain(value)]);
  const checked = schema => ai.jsonSchema(schema, { validate: value => (schema.required ?? []).every(key => Object.hasOwn(value, key))
    ? { success: true, value } : { success: false, error: new Error('Input does not match the tool schema.') } });
  return withRetryClock(wall, async delays => {
    let sent = 0;
    ids = 0;
    globalThis.Date = FixedDate;
    sourceIds = new Map();
    // Tools read this clock for their own time.
    Object.defineProperty(performance, 'now', { configurable: true, value: () => 0 });
    try {
      const connect = name => factories[name]({ apiKey: 'synthetic', ...(name === 'gateway' && { ...input.gateway, ...(input.gateway?.key === '' && gatewayLogin(input.gateway)) }), generateId: () => `gemini-${ids++}`, fetch: async (url, init) => {
        for (const ms of delays.splice(0)) note('wait', ms);
        if (name === 'gateway') note('gateway', gatewayRequest(url, init.headers));
        note('post', JSON.parse(init.body));
        const { status = 200, body, headers } = input.replies[sent++];
        return new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });
      } });
      const model = name => { const provider = connect(name); return name === 'chat' ? provider.chat(names[name]) : name === 'responses' ? provider.responses(names[name]) : provider(names[name]); };
      const tools = input.order && Object.fromEntries(input.order.map(name => {
        const { hooks, approval, noExecute, output, broken, dynamic, schema, ...fields } = input.tools[name];
        return [name, (dynamic ? ai.dynamicTool : ai.tool)({ ...fields, inputSchema: checked(schema),
          ...(hooks && { onInputStart: ({ toolCallId, context }) => note('start', [name, toolCallId, context ?? null]), onInputAvailable: ({ toolCallId, context, input }) => note('available', [name, toolCallId, context ?? null, input]) }),
          ...(approval !== undefined && { needsApproval: approval === 'callback' ? (value, { toolCallId, context }) => { note('approval', [name, toolCallId, context ?? null, value]); return value.ask === true; } : approval }),
          ...(!noExecute && { execute: async (value, { toolCallId, context }) => { note('execute', [name, toolCallId, context ?? null, value]); if (broken !== undefined) throw broken; return output; } }) })];
      }));
      const callbacks = Object.fromEntries(['onStart', 'onStepStart', 'onLanguageModelCallStart', 'onLanguageModelCallEnd', 'onStepEnd', 'onStepError', 'onWarning', 'onEnd'].map(name =>
        [name, value => { trace.push([name, event(name, value)]); }]));
      const stops = input.stopWhen.map(({ steps, calls, text }) => steps ? ai.isStepCount(steps) : calls ? ai.hasToolCall(...calls) : text !== undefined ? ({ steps }) => steps.at(-1).text === text : ai.isLoopFinished());
      let result;
      try {
        const run = input.agent ? settings => agentRun(settings, { ...input.agent, fields: input.prompt }) : settings => ai.generateText({ ...settings, ...input.prompt });
        result = await run({ ...input.settings, model: model(input.provider), tools, ...(input.output && { output: outputFixture(input.output) }),
          ...(input.stopWhen.length && { stopWhen: stops.length === 1 ? stops[0] : stops }), toolCallConcurrency: 1, ...callbacks,
          ...(input.edits && { prepareStep: ({ stepNumber }) => { const { model: name, ...edit } = input.edits[stepNumber] ?? {}; return { ...edit, ...(name && { model: model(name) }) }; } }),
          ...(input.files && { experimental_download: downloads(input.files, note) }),
          _internal: { generateId: () => `generated-${sent}`, generateCallId: () => 'run-1', now: () => 0 } });
      } catch (error) {
        for (const ms of delays.splice(0)) note('wait', ms);
        trace.push(['failed', plain(problem(error))]);
        return trace;
      }
      const { text, reasoningText, finishReason, rawFinishReason, usage, responseMessages, sources, files, toolCalls, toolResults, warnings, request, response, providerMetadata, stoppedBy } = result;
      assert.deepEqual(plain(result.steps.at(-1)), plain(result.finalStep));
      note('result', { text, reasoningText, finishReason, rawFinishReason, usage, responseMessages, sources, files, toolCalls, toolResults, warnings, request, response, providerMetadata, stoppedBy,
        ...(input.output && { output: (() => { try { return result.output; } catch (error) { if (error.name !== 'AI_NoOutputGeneratedError') throw error; return 'nothing'; } })() }) });
      if (input.again) {
        input.replies[sent] = { body: input.again };
        const before = input.prompt.messages ?? [{ role: 'user', content: input.prompt.prompt }];
        try { note('again', (await ai.generateText({ model: model(input.provider), messages: [...before, ...responseMessages, { role: 'user', content: 'Again' }], maxRetries: 0 })).text); } catch (error) { note('again', error.name === 'AI_TypeValidationError' ? error.name : problem(error)); }
      }
      return trace;
    } finally { globalThis.Date = OriginalDate; delete performance.now; }
  });
}

/** One answer in the form of each provider. */
export const answers = {
  chat: ({ id, text, refusal, calls = [], links = [], finish, usage }) => ({ ...(id && { id, created: 1700000000 + id.length, model: 'gpt-answer' }), choices: [{ index: 0, message: { role: 'assistant', content: text ?? null, ...(refusal && { refusal }),
    ...(calls.length && { tool_calls: calls.map(({ id, name, args }) => ({ id, type: 'function', function: { name, arguments: args } })) }),
    ...(links.length && { annotations: links.map(url => ({ type: 'url_citation', url_citation: { start_index: 0, end_index: 1, url, title: 'T' } })) }) },
    finish_reason: finish === 'cut' ? 'length' : finish === 'blocked' ? 'content_filter' : finish === 'odd' ? 'other' : calls.length ? 'tool_calls' : 'stop' }],
    ...(usage && { usage: { prompt_tokens: usage[0], completion_tokens: usage[1], total_tokens: usage[0] + usage[1], prompt_tokens_details: { cached_tokens: usage[2] }, completion_tokens_details: { reasoning_tokens: usage[3] } } }) }),
  responses: ({ id, text, thought, calls = [], links = [], searched, finish, usage }) => ({ id: id ?? 'resp', created_at: 1700000000 + (id?.length ?? 0), model: 'gpt-answer', output: [
    ...(thought !== undefined ? [{ type: 'reasoning', id: 'rs1', summary: thought ? [{ type: 'summary_text', text: thought }] : [] }] : []),
    ...(searched ? [{ type: 'web_search_call', id: 'ws1', status: 'completed', action: { type: 'search', query: 'q', sources: [{ type: 'url', url: 'https://found.test' }] } }] : []),
    ...(text !== undefined ? [{ type: 'message', id: 'm1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: links.map(url => ({ type: 'url_citation', start_index: 0, end_index: 1, url, title: 'T' })) }] }] : []),
    ...calls.map(({ id, name, args }) => ({ type: 'function_call', id: `fc-${id}`, call_id: id, name, arguments: args, status: 'completed' })),
    ...(links.length > 1 ? [{ type: 'message', id: 'm2', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'End', annotations: [] }] }] : [])],
    ...(finish && { incomplete_details: { reason: finish === 'cut' ? 'max_output_tokens' : finish === 'blocked' ? 'content_filter' : 'other' } }),
    ...(usage && { usage: { input_tokens: usage[0], output_tokens: usage[1], total_tokens: usage[0] + usage[1], input_tokens_details: { cached_tokens: usage[2] }, output_tokens_details: { reasoning_tokens: usage[3] } } }) }),
  anthropic: ({ id, text, thought, calls = [], links = [], searched, finish, usage = [1, 1, 0] }) => ({ id: id ?? 'msg', type: 'message', role: 'assistant', model: 'claude-answer', content: [
    ...(thought !== undefined ? [{ type: 'thinking', thinking: thought, signature: 'sig' }] : []),
    ...(searched ? [{ type: 'server_tool_use', id: 'srv1', name: 'web_search', input: { query: 'q' } }, { type: 'web_search_tool_result', tool_use_id: 'srv1', content: [{ type: 'web_search_result', url: 'https://found.test', title: 'F', encrypted_content: 'x', page_age: null }] }] : []),
    ...(text !== undefined ? [{ type: 'text', text, ...(links.length && !searched && { citations: links.map(url => ({ type: 'web_search_result_location', url, title: 'T', cited_text: 'c', encrypted_index: 'i' })) }) }] : []),
    ...calls.map(({ id, name, args }) => ({ type: 'tool_use', id, name, input: JSON.parse(args) })), ...(links.length > 1 ? [{ type: 'text', text: 'End' }] : [])],
    stop_reason: finish === 'cut' ? 'max_tokens' : finish === 'blocked' ? 'refusal' : finish === 'odd' ? 'other' : calls.length ? 'tool_use' : 'end_turn', stop_sequence: null,
    usage: { input_tokens: usage[0], output_tokens: usage[1], cache_read_input_tokens: usage[2], cache_creation_input_tokens: 0 } }),
  google: ({ id, text, thought, calls = [], links = [], file, finish, usage }) => ({ ...(id && { responseId: id, modelVersion: 'gemini-answer' }), candidates: [{ content: { role: 'model', parts: [
    ...(thought ? [{ text: thought, thought: true }] : []), ...(text !== undefined ? [{ text }] : []), ...(file ? [{ inlineData: { mimeType: 'image/png', data: 'AAEC' } }] : []),
    ...calls.map(({ id, name, args }) => ({ functionCall: { id, name, args: JSON.parse(args) }, thoughtSignature: 'sig' }))] },
    finishReason: finish === 'cut' ? 'MAX_TOKENS' : finish === 'blocked' ? 'SAFETY' : finish === 'odd' ? 'OTHER' : 'STOP',
    ...(links.length && { groundingMetadata: { groundingChunks: links.map(uri => ({ web: { uri, title: 'T' } })) } }) }],
    ...(usage && { usageMetadata: { promptTokenCount: usage[0], candidatesTokenCount: usage[1], totalTokenCount: usage[0] + usage[1], cachedContentTokenCount: usage[2], thoughtsTokenCount: usage[3] } }) }),
  // The Gateway answers with the result of a V4 model. Its own response ID, time and model are not used.
  gateway: ({ id, text, refusal, thought, calls = [], links = [], searched, file, finish, usage }) => ({ content: [
    ...(thought !== undefined ? [{ type: 'reasoning', text: thought, providerMetadata: { anthropic: { signature: 'sig' } } }] : []),
    ...(searched ? [{ type: 'tool-call', toolCallId: `srv-${id}`, toolName: 'web_search', input: '{"query":"q"}', providerExecuted: true, dynamic: true },
      { type: 'tool-result', toolCallId: `srv-${id}`, toolName: 'web_search', result: { url: 'https://found.test' }, dynamic: true }] : []),
    ...links.slice(0, 1).map(url => ({ type: 'source', sourceType: 'url', id: 'link', url, title: 'T', providerMetadata: { openai: { at: 1 } } })),
    ...(text !== undefined ? [{ type: 'text', text, ...(id && { providerMetadata: { openai: { itemId: id } } }) }] : []),
    ...links.slice(1).map(url => ({ type: 'source', sourceType: 'url', id: 'link', url })), ...(refusal ? [{ type: 'custom', kind: 'openai.note', providerMetadata: { openai: { itemId: 'c1' } } }] : []),
    ...(file ? [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'AAEC' }, ...(id && { providerMetadata: { google: { thoughtSignature: 'sig' } } }) }] : []),
    ...calls.map(({ id, name, args }) => ({ type: 'tool-call', toolCallId: id, toolName: name, input: args, ...(args.includes('ask') && { providerMetadata: { google: { thoughtSignature: 'sig' } } }) }))],
    finishReason: { unified: finish === 'cut' ? 'length' : finish === 'blocked' ? 'content-filter' : finish === 'odd' ? 'other' : calls.length ? 'tool-calls' : 'stop', ...(finish !== 'odd' && { raw: finish ?? 'end' }) },
    usage: usage ? { inputTokens: { total: usage[0], noCache: usage[0] - usage[2], cacheRead: usage[2] }, outputTokens: { total: usage[1], text: usage[1], reasoning: usage[3] }, raw: { tokens: usage[0] } } : { inputTokens: {}, outputTokens: {} },
    ...(id && { response: { id, timestamp: '2020-01-01T00:00:00.000Z', modelId: 'not-used' }, providerMetadata: { gateway: { cost: '0.1', routing: { finalProvider: 'openai' } } } }),
    ...(finish === 'cut' ? {} : { warnings: finish === 'odd' ? [{ type: 'unsupported', feature: 'topK' }] : [] }) }),
};

/** Options, prompts, prepared steps, stop conditions, retries and answers of generateText, together. */
export function textRows(count, seed = 41, starts = direct, models = direct) {
  const { next, pick, chance, some } = randoms(seed), maybe = (p, key, values) => chance(p) ? { [key]: pick(values) } : {}, rows = [];
  const settings = () => ({ ...maybe(0.25, 'temperature', [0, 0.5, 1]), ...maybe(0.15, 'topP', [0.5, 1]), ...maybe(0.1, 'topK', [1, 40]), ...maybe(0.2, 'maxOutputTokens', [64, 5000]), ...maybe(0.1, 'presencePenalty', [0, 0.25]),
    ...maybe(0.1, 'frequencyPenalty', [0, -0.5]), ...maybe(0.15, 'stopSequences', [['END'], ['a', 'b']]), ...maybe(0.15, 'seed', [0, 7]), ...maybe(0.1, 'reasoning', ['low', 'high', 'none', 'provider-default']) });
  const toolSettings = order => ({ ...maybe(0.3, 'toolChoice', ['auto', 'required', 'none', { type: 'tool', toolName: order[0] }]), ...(chance(0.2) && { activeTools: order.filter(() => chance(0.7)) }), ...(chance(0.2) && { toolOrder: [...order].reverse().filter(() => chance(0.8)) }) });
  const instructions = ['Be brief.', { role: 'system', content: 'Be kind.' }, { role: 'system', content: 'Cached.', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } }, [{ role: 'system', content: 'One.' }, { role: 'system', content: 'Two.' }]];
  const messages = [[{ role: 'user', content: 'Hi' }], [{ role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image', image: 'AAEC', mediaType: 'image/png' }] }],
    [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }, { role: 'user', content: [{ type: 'text', text: 'Go' }, { type: 'text', text: 'on' }] }],
    [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'old', toolName: 'work', input: { x: 1 } }] }, { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'old', toolName: 'work', output: { type: 'text', value: 'done' } }] }, { role: 'user', content: 'More' }]];
  const asked = approved => [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'old', toolName: 'work', input: { x: 1 } }, { type: 'tool-approval-request', approvalId: 'ask', toolCallId: 'old' }] },
    { role: 'tool', content: [{ type: 'tool-approval-response', approvalId: 'ask', approved, ...(chance(0.5) && { reason: 'r' }) }] }];
  for (let i = 0; i < count; i++) {
    const provider = pick(starts), order = chance(0.75) ? ['work', ...['other', '7'].filter(() => chance(0.4))] : undefined;
    const tools = order && Object.fromEntries(order.map(name => [name, { description: `Does ${name}`, schema: chance(0.3) ? { type: 'object', properties: { x: { type: 'number' } }, required: ['x'] } : { type: 'object', properties: {} }, output: pick(['ok', { a: 1 }, null, [1]]),
      ...maybe(0.3, 'dynamic', [true]), ...maybe(0.3, 'title', ['Title']), ...maybe(0.3, 'metadata', [{ m: 1 }]), ...maybe(0.3, 'hooks', [true]), ...maybe(0.2, 'approval', [true, false, 'callback']), ...maybe(0.1, 'noExecute', [true]), ...maybe(0.1, 'broken', ['broken', { code: 1 }]) }]));
    const output = chance(0.15) ? pick([{ kind: 'text' }, { kind: 'json' }, { kind: 'object', schema: { type: 'object', properties: { a: { type: 'number' } } } }, { kind: 'choice', options: ['yes', 'no'] }]) : undefined;
    const contexts = () => Object.fromEntries((order ?? []).filter(() => chance(0.5)).map(name => [name, pick([{ token: 't' }, 'text', 0])]));
    const edit = () => ({ ...settings(), ...(order && toolSettings(order)), // Middleware.prepare sets text, or blocks with their options.
      ...maybe(0.2, 'instructions', [instructions[0], ...instructions.slice(2)]), ...maybe(0.2, 'messages', messages), ...maybe(0.2, 'providerOptions', [{ openai: { user: 'step' } }, { anthropic: { sendReasoning: false } }]), ...(chance(0.2) && { runtimeContext: { step: true } }), ...(chance(0.2) && { toolsContext: contexts() }) });
    // The SDK makes the ID of one answer. Blood refuses a generator that repeats itself.
    const unnamed = pick([0, 1, 2, 3, 4, 5]);
    const switches = chance(0.25), edits = switches || chance(0.35) ? Object.fromEntries([0, 1, 2].filter(() => chance(0.6)).map(step => [step, { ...edit(), ...(switches && chance(0.7) && { model: pick(models) }) }])) : undefined;
    const answer = turn => {
      const used = edits?.[turn]?.model ?? provider;
      const calls = order && turn < 4 && chance(0.6) ? Array.from({ length: pick([1, 1, 2]) }, (_, n) => ({ id: `c${turn}${n}`, name: chance(0.95) ? pick(order) : 'unknown', args: pick(['{"x":1}', '{"x":2,"ask":true}', '{}']) })) : undefined;
      const text = output ? pick(['{"a":1}', '{"result":"yes"}', 'text']) : pick(['Done', '', 'So:', 'Größe']), usage = chance(0.8) ? [pick([0, 3, 100]), pick([0, 5]), pick([0, 2]), pick([0, 1])] : undefined;
      return JSON.stringify(answers[used]({ ...(turn !== unnamed && { id: `r${turn}` }), ...((!calls || chance(0.5)) && { text }), calls, usage, ...(chance(0.2) && { thought: pick(['Hm', 'Let me see']) }),
        ...(chance(0.2) && { links: pick([['https://a.test'], ['https://a.test', 'https://b.test']]) }), ...(!order && chance(0.2) && { searched: true }), ...(chance(0.15) && { file: true }), ...(chance(0.12) && { finish: pick(['cut', 'blocked', 'odd']) }) }));
    };
    const maxRetries = pick([0, 0, 1, 2]), replies = [];
    for (let turn = 0; turn < 6; turn++) {
      if (chance(0.06)) for (let n = 0; n < pick([1, 2, 3]); n++) replies.push({ status: pick([429, 500, 503, 400]), body: pick(['{"error":{"message":"Busy","type":"server_error"}}', 'broken']), ...(chance(0.3) && { headers: { 'retry-after-ms': '40' } }) });
      replies.push({ body: answer(turn), ...(chance(0.2) && { headers: { 'x-request-id': `q${turn}` } }) });
    }
    const approval = order && chance(0.12);
    const row = { provider, order, tools, output, replies, prompt: approval ? { messages: asked(chance(0.6)) } : chance(0.5) ? { prompt: 'Hi' } : { messages: pick(messages) },
      settings: { ...settings(), maxRetries, toolChoice: 'auto', ...(order && toolSettings(order)), ...maybe(0.3, 'instructions', instructions), ...maybe(0.2, 'providerOptions', [{ openai: { store: false } }, { anthropic: { sendReasoning: true } }]), ...maybe(0.15, 'headers', [{ 'x-test': '1' }, { 'x-test': '1', 'user-agent': 'app/1' }]),
        ...(chance(0.3) && { runtimeContext: { user: 'u' } }), ...(chance(0.3) && { toolsContext: contexts() }), ...(chance(0.3) && { include: { requestBody: chance(0.5), requestMessages: chance(0.5), responseBody: chance(0.5) } }) },
      stopWhen: chance(0.2) ? [] : pick([[{ steps: 2 }], [{ steps: 3 }], [{ steps: 5 }], [{ calls: ['other', 'work'] }], [{ steps: 4 }, { calls: ['other'] }], [{ text: 'So:' }, { steps: 4 }], [{}, { steps: 4 }], [{ steps: 1 }]]),
      edits, switches };
    // Calls without a result. The SDK looks for them after prepareStep, which can replace the messages.
    if (!approval && chance(0.05)) {
      const open = [asked()[0], { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'open', toolName: 'work', input: { x: 1 } }, { type: 'tool-call', toolCallId: 'open2', toolName: 'work', input: {} }] }];
      row.prompt = { messages: pick([open, [...open, { role: 'user', content: 'More' }], [...open, { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'open', toolName: 'work', output: { type: 'text', value: 'done' } }] }], order ? [...open, ...asked(true).slice(1)] : open]) };
      if (chance(0.6)) row.edits = { ...row.edits, 0: { ...row.edits?.[0], messages: pick([...messages, open]) } };
    }
    // The next call takes the messages of the run, for the first model. Blood's history also has the messages that prepareStep sets.
    if (chance(0.4) && !Object.values(row.edits ?? {}).some(edit => edit.messages)) row.again = JSON.stringify(answers[provider]({ id: 'next', text: 'Fine' }));
    rows.push(JSON.stringify(row));
  }
  return rows;
}

/** Runs that start with a Gateway model. A prepared step can choose the model of another provider. */
export async function testGatewayText(compare, count = 1200, seed = 83) {
  const rows = textRows(count, seed, ['gateway'], ['gateway', ...direct]);
  for (let i = 0; i < rows.length; i += 200) await compare('text-run', rows.slice(i, i + 200), textRun);
}

export async function testTextResults(compare, count = 1600, seed) {
  const rows = textRows(count, seed);
  for (let i = 0; i < rows.length; i += 200) await compare('text-run', rows.slice(i, i + 200), textRun);
}

/** Runs work with a clock that jumps to the next timer whenever all work waits. */
export async function onClock(run) {
  const timers = [], saved = { set: globalThis.setTimeout, clear: globalThis.clearTimeout, limit: AbortSignal.timeout };
  let time = 0, done = false;
  globalThis.setTimeout = (run, ms = 0) => { const timer = { at: time + ms, run }; timers.push(timer); return timer; };
  globalThis.clearTimeout = timer => { if (timers.includes(timer)) timers.splice(timers.indexOf(timer), 1); };
  AbortSignal.timeout = ms => { const caller = new AbortController(); setTimeout(() => caller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms); return caller.signal; };
  const work = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
  });
  try {
    const running = run({ now: () => time, work }).finally(() => { done = true; });
    running.catch(() => {});
    while (!done) {
      for (let i = 0; i < 12 && !done; i++) await new Promise(setImmediate);
      if (done || !timers.length) continue;
      const next = timers.reduce((first, timer) => timer.at < first.at ? timer : first);
      timers.splice(timers.indexOf(next), 1);
      time = Math.max(time, next.at);
      next.run();
    }
    return await running;
  } finally { globalThis.setTimeout = saved.set; globalThis.clearTimeout = saved.clear; AbortSignal.timeout = saved.limit; }
}

/** The requests, tools and steps of one case with the time of each. */
export const timeoutRun = text => onClock(async ({ now, work }) => {
  const input = JSON.parse(text), notes = [], note = (...row) => notes.push([...row, now()]);
  let sent = 0;
  const tools = { work: ai.tool({ inputSchema: ai.jsonSchema({ type: 'object' }), execute: async ({ ms }, { toolCallId }) => { note('tool', toolCallId); await work(ms); return 'ok'; } }) };
  const fetch = async (_, { signal }) => {
    note('post');
    const { ms, status = 200, body } = input.replies[sent++];
    await work(ms, signal);
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  };
  try {
    const prepared = input.prepared !== undefined && { options: { script: { timeout: input.prepared } } };
    const run = input.agent ? settings => agentRun(settings, { prepare: true, fields: { prompt: 'Hi' }, call: { ...prepared, ...(input.call !== undefined && { timeout: input.call }) } })
      : settings => ai.generateText({ ...settings, prompt: 'Hi' });
    const { text, steps } = await run({ model: createOpenAI({ apiKey: 'synthetic', fetch }).chat(names.chat), tools, maxRetries: input.retries, timeout: input.timeout, stopWhen: ai.isStepCount(4), toolCallConcurrency: 1,
      onWarning: ({ warnings, provider, model }) => note('warnings', warnings, provider, model), onStepEnd: async ({ stepNumber }) => { note('step', stepNumber); await work(input.pause); } });
    note('done', text, steps.length);
  } catch (error) { note('failed', error.name); }
  return notes;
});

/** The limits of a run and of a step during requests, retry delays, tools and callbacks. */
export async function testTextTimeouts(compare, count = 1200, seed = 61) {
  const { pick, chance } = randoms(seed), rows = [];
  for (let i = 0; i < count; i++) {
    const replies = [], limit = () => pick([50, 100, 250, 1000, 2000, 2100, 5000, 9000]), total = limit();
    for (let turn = 0; turn < 6; turn++) {
      while (chance(0.2)) replies.push({ ms: pick([0, 40, 100]), status: pick([500, 503, 400]), body: '{"error":{"message":"Busy","type":"server_error"}}' });
      const calls = chance(0.6) ? Array.from({ length: pick([1, 2]) }, (_, n) => ({ id: `c${turn}${n}`, name: 'work', args: JSON.stringify({ ms: pick([0, 10, 60, 100, 900]) }) })) : [];
      replies.push({ ms: pick([0, 10, 50, 100, 240, 1000]), body: JSON.stringify(answers.chat({ id: `r${turn}`, text: 'Done', calls, usage: [1, 1, 0, 0] })) });
    }
    rows.push(JSON.stringify({ retries: pick([0, 1, 2]), pause: pick([0, 0, 20, 100]), replies, timeout: chance(0.15) ? undefined : chance(0.25) ? total
      : { ...(chance(0.6) && { totalMs: total }), ...(chance(0.6) && { stepMs: limit() }), ...(chance(0.15) && { firstChunkMs: 10 }), ...(chance(0.15) && { chunkMs: 10 }) } }));
  }
  for (let i = 0; i < rows.length; i += 200) await compare('text-timeout', rows.slice(i, i + 200), timeoutRun);
}
