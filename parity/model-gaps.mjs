import assert from 'node:assert/strict';
import * as ai from 'ai';
import { jsonSchema } from 'ai';
import { EXPERIMENTAL_EMBEDDING_MODEL_MAX_INPUT_BYTES_PER_CALL as bytes } from '@ai-sdk/provider-utils';
import { MockLanguageModelV3, MockLanguageModelV4 } from 'ai/test';
import { hostedTools } from './hosted.mjs';
import { outputFixture } from './output.mjs';
import { testCallSettings } from './call-settings.mjs';
import { testMediaGaps } from './media-gaps.mjs';
import { fixtureModel, ids } from './provider-http.mjs';
import { claude, events, google, responses } from './replay-agent.mjs';
import { settings, specs } from './objects.mjs';
import { outputModel } from './output-wire.mjs';
import { diagnostic, withRetryClock } from './retry.mjs';
import { sentHeaders } from './call-settings.mjs';
import { stream } from './tool-order.mjs';

const citySchema = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { city: { type: 'string' } },
  required: ['city'], additionalProperties: false };
const checkCity = value => value && Object.keys(value).join() === 'city' && typeof value.city === 'string'
  ? { success: true, value } : { success: false, error: new Error('Input does not match the tool schema.') };
const plainFile = part => part.file ? { ...part, file: { base64: part.file.base64, mediaType: part.file.mediaType } } : part;

/** The complete event trace of one call: prompt, request, parts, end event and result. */
// Provider tools with the metadata of the application.
const describedHosted = input => Object.fromEntries(Object.entries(hostedTools(input)).filter(([name]) => input.hosted[name].metadata)
  .map(([name, tool]) => [name, { ...tool, metadata: input.hosted[name].metadata }]));

async function modelCall(input) {
  const trace = ['call'];
  const controller = new AbortController();
  if (input.cancel) controller.abort();
  let index = 0, sample = 0;
  const model = fixtureModel(input.provider, input.id, async (url, init) => {
    init.signal?.throwIfAborted();
    trace.push(['headers', sentHeaders(init)], ['post', { url: String(url), body: JSON.parse(init.body) }]);
    const row = input.attempts[index++];
    assert.ok(row, 'extra attempt');
    return new Response(input.cancelAfter == null ? row.body : pulledBody(row.body, init.signal), row);
  });
  const { maxOutputTokens, temperature, topP, topK, presencePenalty, frequencyPenalty, stopSequences, seed, reasoning } = input;
  const choice = ['lookup', 'other'].includes(input.choice) ? { type: 'tool', toolName: input.choice } : input.choice;
  try {
    const result = await ai.experimental_streamLanguageModelCall({
      model, ...input.source, allowSystemInMessages: input.trusted, toolChoice: choice, includeRawChunks: input.raw,
      tools: input.tools || input.hosted ? {
        ...(input.tools ? { lookup: ai.tool({ inputSchema: jsonSchema(citySchema, { validate: checkCity }) }) } : {}), ...hostedTools(input), ...describedHosted(input),
      } : input.toolset && Object.fromEntries(input.toolset.map(({ name, dynamic, describe, ...rest }) =>
        [name, { ...rest, ...(dynamic ? { type: 'dynamic' } : {}), ...(describe ? { description: ({ context }) => 'for ' + (context?.user ?? 'nobody') } : {}), inputSchema: jsonSchema(citySchema, { validate: checkCity }) }])),
      toolOrder: input.toolOrder, toolsContext: input.toolsContext, headers: input.callHeaders, providerOptions: input.providerOptions, callId: input.callId,
      output: input.output ? outputFixture(input.output) : undefined,
      ...JSON.parse(JSON.stringify({ maxOutputTokens, temperature, topP, topK, presencePenalty, frequencyPenalty, stopSequences, seed, reasoning })),
      abortSignal: controller.signal,
      _internal: { generateId: () => 'generated', generateCallId: () => 'call', now: () => input.times ? input.times[sample++] ?? 1000 : ++sample * 4 },
      onStart: event => { trace.push(['prompt', JSON.parse(JSON.stringify(event))]); },
      onLanguageModelCallStart: event => { trace.push(['start', JSON.parse(JSON.stringify(event))]); },
      onLanguageModelCallEnd: event => { trace.push(['end', { ...event, content: event.content.map(plainFile) }]); },
      repairToolCall: async ({ toolCall, error, messages }) => {
        trace.push(['repair', [toolCall.toolCallId, error.name, messages.map(message => message.role)]]);
        if (toolCall.toolCallId === 'tear') throw new Error('repair failed');
        return toolCall.toolCallId === 'mend' ? { ...toolCall, toolName: 'lookup', input: '{"city":"Oslo"}' } : null;
      },
      refineToolInput: { lookup: value => {
        if (value.city === 'explode') throw new Error('refine failed');
        return value.city === 'refine' ? { city: 'Bergen' } : value;
      } },
    });
    let parts = 0;
    for await (const part of result.stream) {
      // Parts that were read before the abort can still arrive.
      if (controller.signal.aborted) continue;
      trace.push(['part', plainFile(part)]);
      if (++parts === input.cancelAfter) controller.abort();
    }
    trace.push(['result', { request: result.request, headers: result.response?.headers }]);
  } catch (error) {
    if (error.name === 'AbortError') trace.push(['cancelled', null]);
    else trace.push(['error', diagnostic(error)]);
  }
  return trace;
}

// A body that arrives event by event and breaks off when the request is aborted.
function pulledBody(text, signal) {
  const frames = text.split('\n\n').filter(Boolean);
  return new ReadableStream({
    async pull(controller) {
      await new Promise(resolve => setImmediate(resolve));
      if (signal?.aborted) controller.error(signal.reason);
      else if (frames.length) controller.enqueue(new TextEncoder().encode(frames.shift() + '\n\n'));
      else controller.close();
    },
  }, { highWaterMark: 0 });
}

// The provider makes random IDs for calls that only have an approval request.
function stableCallIds(trace) {
  const names = new Map();
  return JSON.parse(JSON.stringify(trace, (key, value) => {
    if ((key !== 'toolCallId' && key !== 'id') || !/^[a-zA-Z0-9]{16}$/.test(value)) return value;
    if (!names.has(value)) names.set(value, 'call-' + names.size);
    return names.get(value);
  }));
}

function modelCallCases() {
  const cases = [];
  const a = { id: 'a', args: ['{"city":"Rome"}'] }, b = { id: 'b', args: ['{"city":', '"Rome"}'] };
  const reply = (status, body) => ({ status, statusText: 'Busy', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = { type: 'text', text: 'Hi' };
  for (const [provider, id] of Object.entries(ids)) {
    const add = (response, extra = {}) => cases.push({ provider, id, source: { prompt: 'Hi' }, tools: true, ...extra,
      attempts: [].concat(response) });
    const input = args => stream(provider, [{ id: 'bad', args: [args] }]);
    for (const tools of [false, true]) for (const raw of [false, true]) {
      add(stream(provider, ['one', 'two']), { tools, raw });
      add(stream(provider, []), { tools, raw });
    }
    for (const choice of [undefined, 'auto', 'none', 'required', 'lookup', 'other']) {
      for (const blocks of [['ok'], [a], ['before', a], [a, b], [a, 'after']]) add(stream(provider, blocks), { choice });
    }
    if (provider !== 'gemini') {
      for (const args of ['', '{}', '{"city":3}', '{"city":', '[]', 'null', '{"city":"refine"}', '{"city":"Rome","extra":1}'])
        for (const choice of [undefined, 'none']) add(input(args), { choice });
      add(stream(provider, [{ id: 'mend', args: ['{"city":3}'] }]));
    }
    // Without a declaration the call names an unknown tool.
    add(stream(provider, [a]), { tools: false });
    add(stream(provider, [a, b]), { tools: false, choice: 'required' });
    for (const kind of ['text', 'json', 'object', 'array', 'choice']) for (const answer of ['"yes"', '{"elements":["a"]}', '{bad'])
      add(stream(provider, [answer]), { output: { kind, ...(kind === 'choice' ? { options: ['yes', 'no'] } : {}) }, tools: false });
    add(stream(provider, ['ok']), { maxOutputTokens: 128, temperature: 0.5, seed: 7 });
    add(stream(provider, ['ok']), { topP: 0.8, presencePenalty: 0.25, frequencyPenalty: 0.75 });
    add(stream(provider, ['ok']), { cancel: true });
    const busy = { type: 'error', error: { message: 'busy', type: 'overloaded_error', code: 'x' } };
    for (const status of [400, 401, 429, 503]) add([reply(status, busy), stream(provider, ['again'])]);
    for (const source of [{ prompt: '' }, { prompt: [] }, { messages: [] }, { prompt: null, messages: [{ role: 'user', content: 'Hi' }] },
      { messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Hi' }] },
      { messages: [{ role: 'other', content: 'Hi' }] }]) add(stream(provider, ['ok']), { source });
    add(stream(provider, ['ok']), { trusted: true, source: { messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Hi' }] } });
    for (const key of ['system', 'instructions']) for (const value of ['Be brief', '', { role: 'system', content: 'One' },
      [{ role: 'system', content: 'One' }, { role: 'system', content: 'Two' }]])
      add(stream(provider, ['ok']), { source: { [key]: value, messages: [{ role: 'user', content: [text, { type: 'text', text: '' }, text] }] } });
    const call = { type: 'tool-call', toolCallId: 'c', toolName: 'lookup', input: { city: 'Rome' } };
    const history = output => ({ messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [text, call] },
      ...(output ? [{ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'lookup', output }] }] : [])] });
    add(stream(provider, ['ok']), { source: history() });
    add(stream(provider, ['ok']), { source: history({ type: 'json', value: { ok: true } }) });
    const data = 'iVBORw0KGgo=';
    add(stream(provider, ['ok']), { source: { messages: [{ role: 'user', content: [text, { type: 'image', image: data, mediaType: 'image/png' }] }] } });
    if (provider === 'anthropic' || provider === 'responses') for (const item of [
      { type: 'image-data', data, mediaType: 'image/png' }, { type: 'file-data', data: 'JVBERi0=', mediaType: 'application/pdf', filename: 'a.pdf' },
      { type: 'image-url', url: 'https://example.com/a.png' }, { type: 'file-url', url: 'https://example.com/a.pdf' },
      { type: 'file-url', url: 'https://example.com/a.png?b=1', mediaType: 'image/png' }, { type: 'image-file-id', fileId: 'f1' },
      { type: 'image-file-id', fileId: { openai: 'f1', anthropic: 'f2' } }, { type: 'file-id', fileId: 'f1' },
      { type: 'image-file-reference', providerReference: { openai: 'f1', anthropic: 'f2' } }, { type: 'file-reference', providerReference: { openai: 'f1', anthropic: 'f2' } },
      { type: 'file', mediaType: 'image/png', data: { type: 'data', data } }, { type: 'file', mediaType: 'image/png', data: { type: 'url', url: 'https://example.com/a.png' } },
    ]) for (const extra of [{}, { providerOptions: { [provider === 'responses' ? 'openai' : provider]: { note: 1 } } }])
      add(stream(provider, ['ok']), { source: history({ type: 'content', value: [{ type: 'text', text: 'see' }, { ...item, ...extra }] }) });
  }
  for (const [provider, id] of Object.entries(ids)) {
    const add = (blocks, extra = {}) => cases.push({ provider, id, source: { prompt: 'Hi' }, tools: true, ...extra, attempts: [stream(provider, blocks)] });
    const own = provider === 'gemini' ? 'google' : provider === 'anthropic' ? provider : 'openai';
    for (const callHeaders of [{}, { 'x-a': '1' }, { 'X-A': '  padded\t' }, { 'User-Agent': 'mine/1' }, { Authorization: 'Bearer own' }, { 'x-api-key': 'own' }, { 'x-a': null, 'x-b': '' }]) add(['ok'], { callHeaders });
    for (const extra of [{ topK: 3 }, { stopSequences: ['END', 'x'] }, { stopSequences: [] }, { stopSequences: [''] }, { reasoning: 'low' }, { reasoning: 'provider-default' }, { callId: 'mine' }, { callId: '' },
      { temperature: 0, topP: 0, maxOutputTokens: 1, seed: 0 }, { providerOptions: {} }, { providerOptions: { [own]: {} } },
      { providerOptions: own === 'openai' ? { openai: { user: 'u' } } : own === 'google' ? { google: { responseModalities: ['TEXT'] } } : { anthropic: { effort: 'low' } } }]) add(['ok'], extra);
    const named = (name, extra = {}) => ({ name, ...extra });
    const full = named('lookup', { title: 'Look up', metadata: { a: 1 }, description: 'Finds', strict: true, inputExamples: [{ input: { city: 'Rome' } }], providerOptions: { [own]: {} } });
    for (const toolset of [[full], [named('lookup', { dynamic: true })], [{ ...full, dynamic: true }], [named('lookup', { description: '', metadata: {} })], [named('b'), named('lookup', { title: '' }), named('a')]]) {
      const lookup = { id: 'a', args: ['{"city":"Rome"}'] };
      for (const toolOrder of [undefined, [], ['lookup'], ['b', 'a']]) add([lookup], { tools: false, toolset, toolOrder });
      for (const choice of ['none', 'required', 'other']) add(['ok', lookup], { tools: false, toolset, choice });
      if (provider !== 'gemini') for (const args of ['{"city":3}', '{"city":', '{"city":"explode"}', '{"city":"refine"}'])
        add([{ id: 'bad', args: [args] }], { tools: false, toolset });
    }
    if (provider !== 'gemini') add([{ id: 'mend', args: ['{'] }], { source: { system: 'Be brief', messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Yes?' }, { role: 'user', content: 'Go' }] } });
    for (const toolsContext of [undefined, {}, { lookup: { user: 'Ada' } }, { other: { user: 'Ada' } }]) add(['ok'], { tools: false, toolset: [named('lookup', { describe: true }), named('b')], toolsContext });
    if (provider !== 'gemini') for (const [id, args] of [['tear', '{"city":3}'], ['tear', '{'], ['tear', '{"city":"Rome"}'], ['tear', '{"city":"explode"}'], ['mend', '{"city":"explode"}'], ['mend', '']])
      add(['ok', { id, args: [args] }]);
    for (const cancelAfter of [1, 2, 3, 4, 5, 6]) add(['one', 'two', { id: 'a', args: ['{"city":"Rome"}'] }], { cancelAfter });
  }
  const failure = { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } };
  const chunk = (delta, finish_reason = null, extra = {}) => ({ id: 'r', created: 1700000000, model: 'served', choices: [{ index: 0, delta, finish_reason }], ...extra });
  const usage = { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 };
  const chatError = { error: { message: 'broken', type: 'server_error', code: 'x', param: null } };
  for (const provider of ['chat', 'compatible']) for (const raw of [false, true]) {
    const add = (frames, extra = {}) => cases.push({ provider, id: ids[provider], source: { prompt: 'Hi' }, tools: true, raw, ...extra, attempts: [events(frames)] });
    const body = [chunk({ content: 'a' }), chunk({ content: 'b' }), chunk({}, 'stop', { usage })];
    add(body);
    add([{ id: '', created: 0, model: '', choices: [] }, ...body]);
    add([{ choices: [] }, { id: null, model: 'only', choices: [] }, ...body]);
    add([chatError]);
    add([body[0], chatError, body[2]]);
    add([body[0], chatError]);
    add([body[0], { choices: 3 }, body[2]]);
    add(body.slice(0, 2));
    for (const reason of ['length', 'content_filter', 'tool_calls', 'custom'])
      for (const choice of [undefined, 'required']) add([body[0], chunk({}, reason, { usage })], { choice });
  }
  for (const raw of [false, true]) {
    const add = (provider, frames, extra = {}) => cases.push({ provider, id: ids[provider], source: { prompt: 'Hi' }, tools: true, raw, ...extra, attempts: [events(frames)] });
    const whole = claude(['one', { id: 'a', args: ['{"city":"Rome"}'] }]);
    for (const choice of [undefined, 'none', 'required']) {
      add('anthropic', whole.slice(0, 3), { choice });
      add('anthropic', whole.slice(0, -1), { choice });
      add('anthropic', [...whole.slice(0, 4), failure], { choice });
      add('anthropic', claude(['x'], { stop: 'max_tokens' }), { choice });
    }
    add('anthropic', [failure]);
    add('anthropic', []);
    const created = { type: 'response.created', response: { id: 'resp', created_at: 1700000000, model: 'served' } };
    const answer = responses(['one', { id: 'a', args: ['{"city":"Rome"}'] }]);
    const broken = { type: 'error', sequence_number: 1, code: 'x', message: 'bad', param: null };
    for (const choice of [undefined, 'none', 'required']) {
      add('responses', [created, ...answer], { choice });
      add('responses', [created, ...answer.slice(0, 3)], { choice });
      add('responses', [created, ...answer.slice(0, 3), broken], { choice });
      add('responses', [created, ...responses(['x'], { incomplete: 'max_output_tokens' })], { choice });
    }
    add('responses', [created, broken]);
    const named = google([{ text: 'one' }, { text: 'two' }], 'STOP', undefined, true);
    named[0].responseId = 'g1'; named[1].responseId = 'g2';
    add('gemini', named);
    add('gemini', google([{ text: 'plan', thought: true }, { text: 'say' }], 'MAX_TOKENS', undefined, true));
    add('gemini', google([{ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }, { text: 'see' }]), { choice: 'required' });
    add('gemini', [named[0]]);
    add('gemini', google([{ text: 'plan', thought: true, thoughtSignature: 'c2ln' }, { text: 'say', thoughtSignature: 'c2lo' }, { functionCall: { id: 'a', name: 'lookup', args: { city: 'Rome' } }, thoughtSignature: 'c2lp' }], 'STOP', undefined, true));
    const inlineData = { mimeType: 'image/png', data: 'iVBORw0KGgo=' };
    add('gemini', google([{ inlineData, thought: true }, { inlineData, thoughtSignature: 'c2ln' }, { text: 'see' }], 'STOP', undefined, true));
    const url = 'https://example.com/a', start_index = 0, end_index = 2;
    const cited = google([{ text: 'one' }, { text: 'two' }], 'STOP', undefined, true);
    for (const frame of cited) frame.candidates[0].groundingMetadata = { groundingChunks: [{ web: { uri: url, title: 'A' } }, { web: { uri: url + 'b' } },
      { retrievedContext: { uri: 'gs://bucket/a.pdf', title: 'Doc' } }, { retrievedContext: { text: 'x' } }] };
    add('gemini', cited);
    for (const choice of [undefined, 'none', 'required']) {
      add('chat', [chunk({ content: 'see' }), chunk({ annotations: [{ type: 'url_citation', url_citation: { url, title: 'A', start_index, end_index } }] }), chunk({}, 'stop')], { choice });
      const [added, said, ...close] = responses(['see']);
      add('responses', [created, added, said, ...[{ type: 'url_citation', url, title: 'A', start_index, end_index }, { type: 'file_citation', file_id: 'f', filename: 'a.pdf', index: 1 }]
        .map((annotation, annotation_index) => ({ type: 'response.output_text.annotation.added', item_id: 'msg_0', output_index: 0, content_index: 0, annotation_index, annotation })), ...close], { choice });
    }
    const block = (content_block, ...deltas) => [{ type: 'content_block_start', content_block },
      ...deltas.map(delta => ({ type: 'content_block_delta', delta })), { type: 'content_block_stop' }];
    const say = block({ type: 'text', text: '' }, { type: 'text_delta', text: 'Looking' });
    const think = block({ type: 'thinking', thinking: '' }, { type: 'thinking_delta', thinking: 'plan' }, { type: 'signature_delta', signature: 's' });
    // Each number is one reading of the clock: before the call, at each output and at the end.
    const words = (...list) => block({ type: 'text', text: '' }, ...list.map(text => ({ type: 'text_delta', text })));
    for (const times of [[3, 3, 3, 3, 3], [10, 10, 10, 10, 10], [0, 9, 10, 40, 41], [0, 5, 45, 50, 53, 73, 75, 85, 86, 90, 130, 131]])
      for (const list of [[], ['a'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']]) {
        const [start, ...end] = claude([]);
        add('anthropic', [start, ...(list.length ? words(...list) : []).map(event => ({ ...event, index: 0 })), ...end], { times });
      }
    const local = block({ type: 'tool_use', id: 'a', name: 'lookup', input: {} }, { type: 'input_json_delta', partial_json: '{"city":"Rome"}' });
    const search = [...block({ type: 'server_tool_use', id: 'ws', name: 'web_search', input: {} }, { type: 'input_json_delta', partial_json: '{"query":"x"}' }),
      ...block({ type: 'web_search_tool_result', tool_use_id: 'ws', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } })];
    const [head, ...tail] = claude([]);
    const numbered = list => { let index = -1; return list.flat().map(event => ({ ...event, index: event.type === 'content_block_start' ? ++index : index })); };
    const answers = is_error => [block({ type: 'mcp_tool_use', id: 'mc', name: 'echo', server_name: 'tools', input: { a: 1 } }), block({ type: 'mcp_tool_result', tool_use_id: 'mc', is_error, content: [{ type: 'text', text: 'hey' }] })];
    const metadata = { owner: 'me' }, web = { id: 'anthropic.web_search_20250305', args: {}, metadata };
    const found = block({ type: 'web_search_tool_result', tool_use_id: 'ws', content: [{ type: 'web_search_result', url, title: 'A', encrypted_content: 'e', page_age: null }] });
    const code = block({ type: 'server_tool_use', id: 'ce', name: 'code_execution', input: {} }, { type: 'input_json_delta', partial_json: '{"code":"1"}' });
    for (const choice of [undefined, 'none', 'required', 'other']) {
      const [start, ...end] = claude([]), put = (list, hosted) => add('anthropic', [start, ...numbered(list), ...end], { choice, hosted });
      for (const is_error of [false, true]) put([...answers(is_error), say]);
      put([search, say], { web_search: web });
      put([block({ type: 'server_tool_use', id: 'ws', name: 'web_search', input: {} }, { type: 'input_json_delta', partial_json: '{"query":"x"}' }), found, say], { web_search: web });
      put([code, say], { web_search: { ...web, id: 'anthropic.web_search_20260209' } });
      put([block({ type: 'text', text: '' }), say]);
      put([words('')]);
      put([words('', 'a', '', 'b', ''), local, words('')]);
      put([think, words('', '')]);
      for (const late of [{ type: 'text_delta', text: '' }, { type: 'text_delta', text: 'late' }, { type: 'thinking_delta', thinking: 'late' }]) for (const list of [[say], [think, say], [say, local]])
        add('anthropic', [start, ...numbered(list), { type: 'content_block_delta', index: 0, delta: late }, ...end], { choice });
      add('anthropic', [start, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        ...['', 'b', ''].flatMap(text => [1, 0].map(index => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } }))),
        { type: 'content_block_stop', index: 1 }, { type: 'content_block_stop', index: 0 }, ...end], { choice });
      // The start of a block gives its place, also when a later block has text first.
      add('anthropic', [start, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'second' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'first' } },
        { type: 'content_block_stop', index: 0 }, { type: 'content_block_stop', index: 1 }, ...end], { choice });
      put([block({ type: 'redacted_thinking', data: 'hidden' }), think, say]);
      const thought = { type: 'reasoning', id: 'rs', encrypted_content: null };
      add('responses', [created, { type: 'response.output_item.added', output_index: 0, item: thought }, { type: 'response.reasoning_summary_part.added', item_id: 'rs', summary_index: 0 },
        { type: 'response.reasoning_summary_text.delta', item_id: 'rs', summary_index: 0, delta: 'plan' },
        { type: 'response.output_item.done', output_index: 0, item: { ...thought, encrypted_content: 'secret', summary: [{ type: 'summary_text', text: 'plan' }] } }, ...responses(['see'])], { choice });
      add('gemini', google([{ inlineData, thought: true }, { inlineData }, { text: 'see' }], 'STOP', undefined, true), { choice });
      for (const provider of ['anthropic', 'responses', 'gemini', 'chat']) cases.push({ provider, id: ids[provider], tools: true, choice, topK: 3, presencePenalty: 0.5, seed: 3,
        source: { messages: [{ role: 'user', content: [{ type: 'image', image: 'iVBORw0KGgo=', mediaType: 'image/png' }] }] }, attempts: [stream(provider, ['ok'])] });
    }
    const wrong = block({ type: 'server_tool_use', id: 'wx', name: 'web_search', input: {} }, { type: 'input_json_delta', partial_json: '{"query":3}' });
    for (const list of [[wrong, say], [think, say], [search, say], [search, local], [local, search, say], [think, local, say]]) for (const choice of [undefined, 'none', 'required']) {
      let index = -1;
      const body = list.flat().map(event => ({ ...event, index: event.type === 'content_block_start' ? ++index : index }));
      add('anthropic', [head, ...body, ...tail], { choice, hosted: { web_search: { id: 'anthropic.web_search_20250305', args: {} } } });
    }
    const item = { type: 'mcp_approval_request', id: 'ar_1', server_label: 'srv', name: 'foo', arguments: '{"a":1}', approval_request_id: 'req_1' };
    const image = { type: 'image_generation_call', id: 'ig_1' }, part = data => ({ type: 'response.image_generation_call.partial_image', output_index: 0, item_id: 'ig_1', partial_image_b64: data });
    for (const choice of [undefined, 'none']) add('responses', [created, { type: 'response.output_item.added', output_index: 0, item: image }, part('P1'), part('P2'),
      { type: 'response.output_item.done', output_index: 0, item: { ...image, result: 'done' } }, ...responses([])], { choice, hosted: { image_generation: { id: 'openai.image_generation', args: {} } } });
    for (const choice of [undefined, 'none']) add('responses', [created, { type: 'response.output_item.added', output_index: 0, item: { type: item.type, id: item.id } },
      { type: 'response.output_item.done', output_index: 0, item }, ...responses([])], { choice, hosted: { mcp: { id: 'openai.mcp', args: { serverLabel: 'srv', serverUrl: 'https://example.com' } } } });
  }
  return cases;
}

const versionFields = {
  language: ['supportedUrls'],
  image: ['maxImagesPerCall', 'supportsFileInputs', 'supportsMaskInputs'],
  embedding: ['maxEmbeddingsPerCall', 'supportsParallelCalls', 'maxInputBytesPerCall'],
  transcription: [],
};
const versionMethods = { language: 'languageModel', image: 'imageModel', embedding: 'embeddingModel',
  transcription: 'transcriptionModel' };
const versionOps = { language: 'text', image: 'image', embedding: 'embed', transcription: 'transcribe' };

function versionMetadata(family, model) {
  const values = {};
  for (const key of versionFields[family]) {
    const value = model[key === 'maxInputBytesPerCall' ? bytes : key];
    if (value !== undefined) values[key] = value;
  }
  return values;
}

// Each layer records the model it wraps and the parameters it passes on.
async function traceLayer({ model, params, doStream, doGenerate, doEmbed }, call = doEmbed ?? doGenerate) {
  let result = await call();
  if (call === doStream) result = { ...result, stream: await Array.fromAsync(result.stream) };
  return { layer: model.modelId, provider: model.provider, params, result, ...(call === doStream ? { stream: result.stream } : {}) };
}

function versionHooks(changes, family, trace) {
  if (changes == null) return [];
  return changes.map(change => ({
    specificationVersion: 'v4',
    ...(Object.hasOwn(change, 'providerOverride')
      ? { overrideProvider: () => change.providerOverride }
      : { overrideProvider: ({ model }) => model.provider + '+' }),
    ...(Object.hasOwn(change, 'modelOverride')
      ? { overrideModelId: () => change.modelOverride }
      : { overrideModelId: ({ model }) => model.modelId + '!' }),
    ...Object.fromEntries(Object.entries(change)
      .filter(([key]) => key !== 'providerOverride' && key !== 'modelOverride')
      .map(([key, value]) => ['override' + key[0].toUpperCase() + key.slice(1), () => value ?? undefined])),
    transformParams: ({ model, params }) => ({
      ...params,
      snapshot: { provider: model.provider, model: model.modelId,
        capabilities: versionMetadata(family, model) },
    }),
    ...(trace ? { wrapGenerate: args => traceLayer(args), wrapEmbed: args => traceLayer(args),
      wrapStream: args => traceLayer(args, args.doStream) } : {}),
  }));
}

function rawVersionModel(input, family) {
  const { version, initial = {}, result } = input;
  const raw = { specificationVersion: version, provider: 'raw', modelId: 'actual', ...initial };
  if (family === 'embedding' && initial.maxInputBytesPerCall !== undefined) {
    raw[bytes] = initial.maxInputBytesPerCall;
  }
  const op = input.op ?? versionOps[family];
  raw[op === 'stream' ? 'doStream' : family === 'embedding' ? 'doEmbed' : 'doGenerate'] = async params => ({
    ...result,
    ...(op === 'stream' ? { stream: ReadableStream.from(result.stream) } : {}),
    recorded: {
      endpoint: { provider: 'raw', model: 'actual', specificationVersion: version },
      operation: op,
      params: JSON.parse(JSON.stringify(params)),
    },
  });
  return raw;
}

async function versionCall(input) {
  const family = input.family ?? 'language';
  const { version, mode, changes = [], initial = {} } = input;
  const languageChanges = input.languageChanges === undefined ? changes : input.languageChanges;
  const imageChanges = input.imageChanges === undefined ? changes : input.imageChanges;
  const raw = rawVersionModel(input, family);
  const provider = {
    specificationVersion: version,
    languageModel: () => raw,
    imageModel: () => raw,
    embeddingModel: () => raw,
    textEmbeddingModel: () => raw,
    transcriptionModel: () => raw,
  };
  const languageHook = versionHooks(languageChanges, 'language', input.trace);
  const imageHook = versionHooks(imageChanges, 'image', input.trace);
  let wrapped;
  if (mode === 'direct') {
    const hooks = family === 'image' ? imageHook : family === 'language' ? languageHook
      : versionHooks(changes, family, input.trace);
    const wrapper = family === 'image' ? ai.wrapImageModel
      : family === 'embedding' ? ai.wrapEmbeddingModel : ai.wrapLanguageModel;
    wrapped = wrapper({ model: raw, middleware: hooks,
      ...(input.explicit ? { providerId: 'fixed', modelId: 'fixed-id' } : {}) });
  } else if (mode === 'provider') {
    wrapped = ai.wrapProvider({ provider, languageModelMiddleware: languageHook,
      imageModelMiddleware: imageHook })[versionMethods[family]]('alias');
  } else if (mode === 'registry' || mode === 'experimental') {
    const create = mode === 'registry' ? ai.createProviderRegistry : ai.experimental_createProviderRegistry;
    wrapped = create({ work: provider }, { languageModelMiddleware: languageHook,
      imageModelMiddleware: imageHook })[versionMethods[family]]('work:alias');
  } else if (mode === 'custom') {
    wrapped = ai.customProvider({ [versionMethods[family] + 's']: { alias: raw } })[versionMethods[family]]('alias');
  }
  const op = input.op ?? versionOps[family];
  const invoke = family === 'embedding' ? 'doEmbed' : op === 'stream' ? 'doStream' : 'doGenerate';
  const value = await wrapped[invoke](input.params ?? {});
  if (op === 'stream') value.stream = await Array.fromAsync(value.stream);
  return JSON.parse(JSON.stringify([wrapped.provider, wrapped.modelId,
    versionMetadata(family, wrapped), value]));
}

const fileResult = version => ({
  content: [
    { type: 'text', text: 'ok' },
    { type: 'file', mediaType: 'image/png', data: 'AAE=' },
  ],
  finishReason: version === 'v2' ? 'stop' : { unified: 'stop', raw: 'stop' },
  usage: version === 'v2'
    ? { inputTokens: 2, outputTokens: 1, totalTokens: 3 }
    : { inputTokens: { total: 2 }, outputTokens: { total: 1 }, totalTokens: 3 },
  warnings: [],
  request: { body: { prompt: [], stream: false } },
  response: { id: 'r', modelId: 'actual', timestamp: '2024-01-01T00:00:00.000Z', headers: {} },
});

const failure = error => error instanceof Error ? { name: error.name, ...diagnostic(error) } : error;

// The SDK leaves its result promises open when a response stops without a finish part.
async function settled(promise) {
  let turns = 0;
  return Promise.race([promise, (async () => {
    while (turns++ < 20) await new Promise(resolve => setImmediate(resolve));
    return Promise.reject(new Error('unsettled'));
  })()]);
}

// Replies are taken in order. The provider's own user agent suffix names the JS runtime, so it is cut.
async function objectCall(input, partials) {
  const trace = ['object'];
  const stop = new AbortController();
  const abort = () => stop.abort(new DOMException('The operation was aborted.', 'AbortError'));
  if (input.abort === 'before') abort();
  let sent = 0;
  const model = outputModel(input, async (_, init) => {
    const headers = Object.fromEntries(new Headers(init.headers));
    headers['user-agent'] = headers['user-agent'].replace(/ ?ai-sdk-.*$/, '');
    if (!headers['user-agent']) delete headers['user-agent'];
    // An abort between two attempts ends the wait, so no second request starts.
    if (init.signal?.aborted && sent) trace.push(['late', sent]);
    init.signal?.throwIfAborted();
    const reply = input.replies[sent++];
    trace.push(['post', { headers, body: JSON.parse(init.body) }]);
    if (input.abort === `during-${sent}`) abort();
    init.signal?.throwIfAborted();
    const chunks = reply.body.split('\n\n').filter(Boolean).map(frame => new TextEncoder().encode(frame + '\n\n'));
    const body = !input.stream || reply.status ? reply.body : new ReadableStream({
      async pull(controller) {
        await new Promise(resolve => setImmediate(resolve));
        if (init.signal?.aborted) controller.error(init.signal.reason);
        else if (chunks.length) controller.enqueue(chunks.shift());
        else controller.close();
      },
    }, { highWaterMark: 0 });
    return new Response(body, { status: reply.status ?? 200, headers: reply.headers });
  });
  const config = {
    model, ...settings(input, trace), ...(input.messages ? { prompt: undefined, messages: input.messages } : {}), topK: input.topK, ...input.more, maxRetries: input.maxRetries, headers: input.callHeaders,
    experimental_download: input.remote ? async list => list.map(({ isUrlSupportedByModel }) =>
      isUrlSupportedByModel ? null : { data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), mediaType: 'image/png' }) : undefined,
    providerOptions: input.providerOptions, abortSignal: stop.signal,
    repairText: ({ text, error }) => {
      trace.push(['repair', [text, JSON.parse(JSON.stringify(error))]]);
      if (input.repairFails) throw new Error('repair failed');
      return input.repair ?? null;
    },
  };
  return withRetryClock(1234, async waits => {
    let elapsed = 0;
    config._internal = { ...config._internal, now: () => 100 + elapsed };
    const push = waits.push.bind(waits);
    waits.push = ms => {
      trace.push(['wait', ms]);
      elapsed += ms;
      if (input.abort === 'waiting') queueMicrotask(abort);
      return push(ms);
    };
    try {
      if (!input.stream) {
        trace.push(['result', await ai.generateObject(config)]);
        return trace;
      }
      const result = ai.streamObject({ ...config, onError: ({ error }) => {
        // A DOMException serializes to {}, which hides its name.
        trace.push(['onError', { error: error instanceof DOMException ? { name: error.name } : error }]);
      } });
      if (partials) {
        for await (const object of result.partialObjectStream) trace.push(['object', object]);
        return trace;
      }
      for await (const part of result.fullStream) {
        if (part.type === 'object') {
          trace.push(['object', part.object]);
          if (input.abort === 'object') abort();
        }
        if (part.type === 'text-delta') trace.push(['text-delta', part.textDelta]);
        if (part.type === 'finish') trace.push(['finish', { ...part, type: undefined }]);
        if (part.type === 'error') trace.push(['stream-error', failure(part.error)]);
      }
      const row = {};
      for (const key of ['object', 'finishReason', 'request', 'response', 'usage', 'warnings', 'providerMetadata']) row[key] = await settled(result[key]);
      trace.push(['result', row]);
      if (input.unsettled) throw new Error('settled');
    } catch (error) {
      // Such a call has no result to compare: the SDK's promises stay open.
      if (input.unsettled && error.message === 'unsettled') return trace;
      // Blood ends an aborted stream with Error.Cancelled, which has no text.
      trace.push(['result', { failed: input.stream && error.name === 'AbortError' ? { name: error.name } : failure(error) }]);
    }
    return trace;
  });
}

// A downloaded file is a byte array, which JSON would write as an object. Blood has its base64 text.
const plainBytes = value => value instanceof Uint8Array ? Buffer.from(value).toString('base64') : Array.isArray(value) ? value.map(plainBytes)
  : value && Object.getPrototypeOf(value) === Object.prototype ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainBytes(item)])) : value;

// The parts reader and the callbacks run independently, so only the order within each is fixed.
const objectParts = ['object', 'text-delta', 'finish', 'stream-error'];
const splitObjectTrace = trace => [trace.filter(([name]) => objectParts.includes(name)), trace.filter(([name]) => !objectParts.includes(name))];

const objectModels = [['chat', 'gpt-4.1-mini'], ['responses', 'gpt-4.1-mini'], ['anthropic', 'claude-sonnet-4-5'],
  ['compatible', 'demo'], ['google', 'gemini-2.5-flash']];

function objectRows(key, chunks) {
  if (key === 'anthropic') return claude(chunks);
  if (key === 'google') return google(chunks.map(text => ({ text })), 'STOP', undefined, true);
  if (key === 'responses') return [{ type: 'response.created', response: { id: 'r', created_at: 123, model: 'real' } }, ...responses(chunks)];
  return chunks.map((content, i) => ({ id: 'c', created: 123, model: 'real',
    choices: [{ index: 0, delta: { content }, finish_reason: i === chunks.length - 1 ? 'stop' : null }],
    ...(i === chunks.length - 1 ? { usage: { prompt_tokens: 2, completion_tokens: 3 } } : {}) }));
}

function objectBody(key, text) {
  if (key === 'anthropic') return { id: 'm', model: 'real', type: 'message', role: 'assistant', content: [{ type: 'text', text }],
    stop_reason: 'end_turn', usage: { input_tokens: 2, output_tokens: 3 } };
  if (key === 'google') return { candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }],
    usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 } };
  if (key === 'responses') return { id: 'resp', model: 'real', status: 'completed', created_at: 123,
    usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 },
    output: [{ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }] };
  return { id: 'c', created: 123, model: 'real', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 2, completion_tokens: 3 } };
}

function objectCallCases() {
  const cases = [];
  const answer = (key, stream, text, extra = {}) => ({ headers: { 'content-type': stream ? 'text/event-stream' : 'application/json', 'x-test': 'ok' },
    body: stream ? events(objectRows(key, [text.slice(0, 3), text.slice(3)])).body : JSON.stringify(objectBody(key, text)), ...extra });
  const rejected = (status, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ error: { message: 'unavailable', type: 'test', code: 'test', param: null } }) });
  const spec = { kind: 'object', schema: { type: 'object', properties: { x: { type: 'number' } } } };
  const good = '{"x":1}';
  const own = { chat: { openai: { user: 'u', reasoningEffort: 'low', strictJsonSchema: false } }, responses: { openai: { user: 'u', textVerbosity: 'low', strictJsonSchema: false } },
    anthropic: { anthropic: { effort: 'low', sendReasoning: false } }, compatible: { test: { user: 'u', extra: 1 } }, google: { google: { responseModalities: ['TEXT'], structuredOutputs: false } } };
  for (const [key, id] of objectModels) for (const stream of [false, true]) {
    const add = (replies, extra = {}) => cases.push({ op: 'object-call', ...spec, key, id, stream, replies, ...extra });
    const ok = answer(key, stream, good);
    for (const callHeaders of [undefined, {}, { 'x-a': '1' }, { 'X-A': '  padded\t' }, { Authorization: 'Bearer own' }, { authorization: 'Bearer lower' },
      { 'User-Agent': 'mine/1' }, { 'user-agent': '' }, { 'x-a': '1', 'X-A': '2' }, { 'Content-Type': 'text/x' }, { 'content-type': 'text/y' },
      { 'x-a': null, 'x-b': '' }, { Authorization: null }, { authorization: null }, { 'x-api-key': 'own' }, { 'x-api-key': null }, { 'x-goog-api-key': 'own' }]) add([ok], { callHeaders });
    for (const providerOptions of [{}, null, own[key], { unknown: { a: 1 } }]) for (const sampling of [false, true]) add([ok], { providerOptions, sampling, topK: sampling ? 3 : undefined });
    // The events leave these settings out, but the request has them.
    for (const more of [{ stopSequences: ['END'] }, { stopSequences: [] }, { reasoning: 'low' }, { reasoning: 'none' }, { reasoning: 'provider-default' }]) add([ok], { more });
    if (stream) {
      // Reasoning is not part of the object, and a later response part without an ID keeps the earlier one.
      const rows = objectRows(key, ['{"x"', ':1', '}']);
      const blocks = (index, ...list) => [{ type: 'content_block_start', index, content_block: list[0] }, ...list.slice(1).map(delta => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index }];
      const [start, ...rest] = claude([]);
      add([{ ...ok, body: events({ chat: rows, google: google([{ text: 'plan', thought: true }, { text: good }], 'STOP', undefined, true),
        compatible: [{ ...rows[0], choices: [{ index: 0, delta: { reasoning_content: 'plan' }, finish_reason: null }] }, ...rows],
        anthropic: [start, ...blocks(0, { type: 'thinking', thinking: '' }, { type: 'thinking_delta', thinking: 'plan' }), ...blocks(1, { type: 'text', text: '' }, { type: 'text_delta', text: good }), ...rest],
        responses: [rows[0], { type: 'response.output_item.added', output_index: 9, item: { type: 'reasoning', id: 'rs' } },
          { type: 'response.reasoning_summary_text.delta', item_id: 'rs', summary_index: 0, delta: 'plan' },
          { type: 'response.output_item.done', output_index: 9, item: { type: 'reasoning', id: 'rs', summary: [{ type: 'summary_text', text: 'plan' }] } }, ...rows.slice(1)] }[key]).body }]);
      if (key === 'google') for (const ids of [['g1', 'g1', 'g1'], ['g1'], [undefined, 'g2'], ['g1', 'g2', 'g3']])
        add([{ ...ok, body: events(rows.map((row, i) => ({ ...row, responseId: ids[i] }))).body }]);
      if (key === 'chat' || key === 'compatible') for (const gone of [['id'], ['model'], ['id', 'model', 'created']])
        add([{ ...ok, body: events(rows.map(row => Object.fromEntries(Object.entries(row).filter(([name]) => !gone.includes(name))))).body }]);
    }
    for (const result of ['yes', 'maybe', 'ye', 'x', '']) add([answer(key, stream, JSON.stringify({ result }))], { kind: 'choice', schema: undefined, options: ['yes', 'no', 'yet'] });
    // A choice that starts well and then fits no option any more.
    if (stream) for (const pieces of [['{"result":"y', 'x', '"}'], ['{"result":"y', 'e', 'x', 's"}']])
      add([{ ...ok, body: events(objectRows(key, pieces)).body }], { kind: 'choice', schema: undefined, options: ['yes', 'no', 'yet'] });
    // The definitions of an element schema move to the top of the array schema.
    for (const more of [{ definitions: { size: { type: 'number' } } }, { $defs: { size: { type: 'number' } } }, { definitions: {}, $defs: { a: true } }]) {
      add([answer(key, stream, '{"elements":[{"x":1}]}')], { kind: 'array', schema: { ...spec.schema, ...more } });
    }
    if (stream) {
      // The reading goes on after an error part. Each error is reported, and the first one decides the result.
      const rows = objectRows(key, ['{"x"', ':1', '}']), head = key === 'responses' ? 2 : 1;
      const wrong = { chat: message => ({ error: { message, code: 400 } }), compatible: message => ({ error: { message, code: 400 } }),
        anthropic: message => ({ type: 'error', error: { type: 'overloaded_error', message } }),
        responses: message => ({ type: 'error', sequence_number: 1, code: 'x', message, param: null }), google: message => ({ candidates: message }) }[key];
      for (const at of [0, head, rows.length - 1, rows.length]) for (const list of [[wrong('first')], [wrong('first'), wrong('second')]])
        for (const repair of [undefined, good]) add([{ ...ok, body: events([...rows.slice(0, at), ...list, ...rows.slice(at)]).body }, ok], { repair });
      add([{ ...ok, body: events([rows[0], wrong('first'), ...rows.slice(1, -1), wrong('second'), ...rows.slice(-1)]).body }, ok]);
    }
    for (const repair of [undefined, good]) {
      add([answer(key, stream, '')], { repair });
      if (stream) {
        add([{ ...ok, body: events(key === 'google' ? [{ candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [] } }] }] : objectRows(key, [])).body }], { repair });
        continue;
      }
      const body = objectBody(key, good);
      const say = text => key === 'google' ? { text } : key === 'responses' ? { type: 'output_text', text, annotations: [] } : { type: 'text', text };
      const parts = { anthropic: [body, 'content'], google: [body.candidates?.[0].content, 'parts'], responses: [body.output?.[0], 'content'] }[key];
      if (!parts) {
        for (const content of [null, undefined]) { body.choices[0].message.content = content; add([{ ...ok, body: JSON.stringify(body) }], { repair }); }
        continue;
      }
      const [target, name] = parts;
      const reasoned = { anthropic: [{ type: 'thinking', thinking: 'plan', signature: 's' }, { type: 'redacted_thinking', data: 'x' }, { type: 'thinking', thinking: 'more', signature: 't' }],
        google: [{ text: 'plan', thought: true }, { text: 'more', thought: true }] }[key];
      for (const list of [[], [say(''), say('')], [say(''), say(good)], [say('{"x":'), say('2}')], ...(reasoned ? [reasoned, [...reasoned, say('')], [...reasoned, say(good)]] : [])]) {
        target[name] = list;
        add([{ ...ok, body: JSON.stringify(body) }], { repair });
      }
      if (key !== 'responses') continue;
      const message = { ...body.output[0], content: [say(good)] };
      const thought = { type: 'reasoning', id: 'rs', summary: [{ type: 'summary_text', text: 'plan' }, { type: 'summary_text', text: 'more' }] };
      for (const output of [[], [thought], [thought, message], [{ ...thought, summary: [] }, message], [{ ...message, content: [{ type: 'refusal', refusal: 'no' }] }], [{ ...message, content: [{ type: 'refusal', refusal: '' }] }]])
        add([{ ...ok, body: JSON.stringify({ ...body, output }) }], { repair });
    }
    // Unlike text calls, objects do not report deprecated prompt content.
    for (const type of ['image', 'file']) for (const topK of [undefined, 3]) {
      add([ok], { messages: [{ role: 'user', content: [{ type: 'text', text: 'Look' }, { type, [type === 'image' ? 'image' : 'data']: 'iVBORw0KGgo=', mediaType: 'image/png' }] }], topK });
    }
    // The model reads some URLs itself. The others are downloaded before the call.
    for (const [url, mediaType] of [['https://files.test/a.png', 'image/png'], ['http://files.test/a.png', 'image/png'], ['https://youtube.com/watch?v=a', 'video/mp4'], ['https://files.test/a.pdf', 'application/pdf']]) {
      add([ok], { remote: { png: true, mime: 'image/png' }, messages: [{ role: 'user', content: [{ type: 'file', data: url, mediaType }] }] });
    }
    // An uploaded file of a tool result has an ID for each provider.
    for (const fileId of ['f1', { openai: 'f1', anthropic: 'f2', google: 'f3', demo: 'f4' }]) {
      add([ok], { messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c', toolName: 'lookup', input: {} }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'lookup', output: { type: 'content', value: [{ type: 'image-file-id', fileId }] } }] }] });
    }
    // Providers that get a result as JSON text see its fields in the caller's order.
    for (const item of [{ text: 'a', type: 'text' }, { mediaType: 'image', type: 'file', data: { reference: { openai: 'f1', anthropic: 'f2', google: 'f3', demo: 'f4' }, type: 'reference' } },
      { type: 'file', filename: 'a.png', data: { type: 'data', data: 'aGk=' }, mediaType: 'image/png' }, { type: 'file-data', filename: 'a.pdf', mediaType: 'application/pdf', data: 'aGk=' },
      { type: 'image-data', mediaType: 'image/png', data: 'aGk=' }, { type: 'custom', providerOptions: { openai: {} } },
      { type: 'file-data', mediaType: 'text/plain', data: 'aGk=' }, { type: 'file', mediaType: 'text/plain', data: { type: 'text', text: 'hi' } }, { type: 'custom', other: 1, providerOptions: { anthropic: { type: 'tool-reference', toolName: 'lookup' } } }]) {
      add([ok], { messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c', toolName: 'lookup', input: {} }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'lookup', output: { type: 'content', value: [item] } }] }] });
    }
    for (const reference of [{ openai: 'f1', anthropic: 'f2', google: 'https://files.test/f3', mock: 'f4', demo: 'f5' }, { other: 'f6' }]) {
      add([ok], { messages: [{ role: 'user', content: [{ type: 'file', data: { type: 'reference', reference }, mediaType: 'image/png' }] }] });
    }
    if (key === 'anthropic') {
      for (const anthropicBeta of [undefined, ['opt'], ['opt', 'user-a']]) {
        for (const name of ['anthropic-beta', 'Anthropic-Beta']) for (const value of ['user-a', ' User-A , user-b,,user-a', '']) {
          add([ok], { callHeaders: { [name]: value }, ...(anthropicBeta ? { providerOptions: { anthropic: { anthropicBeta } } } : {}) });
        }
      }
    }
    for (const replies of [[rejected(429), ok], [rejected(503), rejected(500), ok], [rejected(429), rejected(429), rejected(429)],
      [rejected(400)], [rejected(401)], [rejected(429, { 'retry-after': '7' }), ok], [rejected(429, { 'retry-after-ms': '30' }), rejected(400)]]) {
      for (const maxRetries of [undefined, 0, 1, 3]) {
        const count = Math.min(replies.length, (maxRetries ?? 2) + 1);
        add([...replies, ...(replies.at(-1).status === 429 ? [ok] : [])].slice(0, Math.max(count, 1) + 1), { maxRetries, callHeaders: { 'x-a': '1' } });
      }
    }
    for (const text of ['{"x":', 'null', '{"x":2', 'words']) for (const extra of [{}, { repair: good }, { repair: '{' }, { repair: '' }, { repairFails: true }]) {
      add([answer(key, stream, text)], extra);
      add([answer(key, stream, text)], { ...extra, kind: 'array', schema: { type: 'number' } });
    }
    for (const abort of ['before', 'during-1', 'waiting', 'during-2']) add([rejected(429), ok], { abort });
    if (stream) for (const kind of ['object', 'array', 'json']) {
      const text = kind === 'array' ? '{"elements":[1,22,333]}' : '{"x":123,"y":[1,2]}';
      const shape = kind === 'array' ? { kind, schema: { type: 'number' } } : kind === 'json' ? { kind, schema: undefined } : {};
      const rows = objectRows(key, [...text]);
      add([{ ...ok, body: events(rows).body }], { ...shape, abort: 'object' });
      for (const keep of [0, 1, Math.floor(rows.length / 2), rows.length - 1]) {
        for (const tail of ['', 'data: [DONE]\n\n', 'data: {"broken\n\n']) {
          // These APIs never send [DONE], and Blood reads it as a broken frame there.
          if (tail.includes('DONE') && ['responses', 'anthropic', 'google'].includes(key)) continue;
          const open = key === 'anthropic' && keep < 2 && !tail;
          add([{ ...ok, body: (keep ? events(rows.slice(0, keep)).body : '') + tail }], { ...shape, ...(open ? { unsettled: true } : {}) });
        }
      }
    }
  }
  return cases;
}

// Measure waits with Node's own timers: it replaces a delay it cannot hold with 1 ms.
async function smoothWaits({ chunks, delayInMs }) {
  const trace = ['pace'];
  const start = globalThis.setTimeout;
  let now = 0;
  globalThis.setTimeout = (fn, ms, ...args) => {
    const timer = start(() => {}, ms);
    const wait = timer._idleTimeout;
    clearTimeout(timer);
    // Let the reader take what was written before the wait.
    setImmediate(() => { now += wait; fn(...args); });
    return timer;
  };
  try {
    const transform = ai.smoothStream({ delayInMs })({ tools: {} });
    for await (const part of ReadableStream.from(chunks).pipeThrough(transform)) trace.push(['write', [now, part]]);
  } finally { globalThis.setTimeout = start; }
  trace.push(['time', now]);
  return trace;
}

export async function testModelGaps(compare, compareAsync) {
  const calls = modelCallCases();
  for (let i = 0; i < calls.length; i += 80) await compareAsync('model-gaps', calls.slice(i, i + 80).map(row => ({ kind: 'model-call', ...row })), modelCall, stableCallIds);

  const objects = objectCallCases();
  for (let i = 0; i < objects.length; i += 80) await compareAsync('model-gaps', objects.slice(i, i + 80), async input => plainBytes(await objectCall(input)), splitObjectTrace);
  // The stream of partial objects alone.
  const snapshots = objects.filter(({ stream, abort, replies }) => stream && !abort && replies.length === 1);
  await compareAsync('model-gaps', snapshots, input => objectCall(input, true), trace => trace.filter(([name]) => name === 'object'));

  await testMediaGaps(compareAsync);
  await testCallSettings(compareAsync);

  const words = [{ type: 'text-start', id: 'a' }, { type: 'text-delta', id: 'a', text: 'one two ' },
    { type: 'reasoning-delta', id: 'b', text: 'three four' }, { type: 'text-end', id: 'a' }];
  await compareAsync('smooth-live', [undefined, null, 1, 2147483646, 2147483647, 2147483648, 4294967296, 4294967297, Number.MAX_SAFE_INTEGER]
    .map(delayInMs => ({ mode: 'word', chunks: words, delayInMs })), smoothWaits);

  const versionCases = [];
  const initialByFamily = {
    language: { supportedUrls: { 'image/*': [] } },
    image: { maxImagesPerCall: 4, supportsFileInputs: true, supportsMaskInputs: false },
    embedding: { maxEmbeddingsPerCall: 8, supportsParallelCalls: true, maxInputBytesPerCall: 123 },
  };
  const paramByFamily = {
    language: { prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxOutputTokens: 10 },
    image: { prompt: 'a cat', n: 1 },
    embedding: { values: ['x'] },
  };
  const resultByFamily = {
    language: version => fileResult(version),
    image: () => ({ images: ['AAE='], warnings: [] }),
    embedding: () => ({ embeddings: [[1, 2]], usage: { tokens: 1 }, warnings: [] }),
  };
  const versions = ['v2', 'v3', 'v4'];
  for (const family of ['language', 'image', 'embedding']) {
    for (const version of versions) {
      for (const mode of ['direct', 'provider', 'registry', 'experimental', 'custom']) {
        for (const changeSet of [[], [{}], [{ providerOverride: 'p', modelOverride: 'm' }]]) {
          if (mode === 'custom' && changeSet.length) continue;
          versionCases.push({
            kind: 'version-call', family, version, mode, changes: changeSet,
            initial: initialByFamily[family], params: paramByFamily[family],
            result: resultByFamily[family](version),
          });
          if (mode === 'direct' && changeSet.length) {
            versionCases.push({
              kind: 'version-call', family, version, mode, changes: changeSet, explicit: true,
              initial: initialByFamily[family], params: paramByFamily[family],
              result: resultByFamily[family](version),
            });
            versionCases.push({
              kind: 'version-call', family, version, mode, changes: changeSet,
              initial: {}, params: paramByFamily[family],
              result: resultByFamily[family](version),
            });
          }
        }
      }
      for (const changes of [
        [{ providerOverride: '', modelOverride: '' }],
        [{ providerOverride: null, modelOverride: null }],
        [{ providerOverride: 'outer', maxImagesPerCall: 2 }, { providerOverride: 'inner', maxImagesPerCall: 3 }],
        [{ modelOverride: 'outer', maxEmbeddingsPerCall: 2, supportsParallelCalls: false },
          { modelOverride: 'inner', maxEmbeddingsPerCall: 3, supportsParallelCalls: true }],
      ]) {
        for (const mode of ['direct', 'provider', 'registry']) {
          versionCases.push({
            kind: 'version-call', family, version, mode, changes,
            initial: initialByFamily[family], params: paramByFamily[family],
            result: resultByFamily[family](version),
          });
        }
      }
    }
  }
  const capabilities = {
    language: [{ supportedUrls: { 'video/*': [] } }, { supportedUrls: null }, { supportedUrls: {} }],
    image: [{ maxImagesPerCall: 0, supportsFileInputs: false, supportsMaskInputs: true },
      { maxImagesPerCall: null, supportsFileInputs: null, supportsMaskInputs: null }],
    embedding: [{ maxEmbeddingsPerCall: 0, supportsParallelCalls: false, maxInputBytesPerCall: 42 },
      { maxEmbeddingsPerCall: null, supportsParallelCalls: null, maxInputBytesPerCall: null }],
  };
  const filePrompt = [
    { role: 'system', content: 'policy' },
    { role: 'user', content: [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'AAE=' } }] },
  ];
  for (const version of versions) {
    for (const family of ['language', 'image', 'embedding']) {
      for (const op of family === 'language' ? ['text', 'stream'] : [versionOps[family]]) {
        const result = op === 'stream' ? { stream: [{ type: 'stream-start', warnings: [] },
          { type: 'file', mediaType: 'image/png', data: version === 'v4' ? { type: 'data', data: 'AAE=' } : 'AAE=' },
          { type: 'finish', finishReason: fileResult(version).finishReason, usage: fileResult(version).usage }] }
          : resultByFamily[family](version);
        const base = { kind: 'version-call', family, version, op, result,
          params: family === 'language' ? { prompt: filePrompt } : paramByFamily[family] };
        const [first, second] = capabilities[family];
        for (const changes of [...capabilities[family].map(row => [row]), [first, second], [second, first],
          [{ providerOverride: 'outer' }, { modelOverride: 'middle' }, {}]]) {
          for (const initial of [initialByFamily[family], {}]) for (const mode of ['direct', 'provider', 'registry']) {
            versionCases.push({ ...base, mode, initial, changes, trace: true });
            if (mode === 'direct') versionCases.push({ ...base, mode, initial, changes, trace: true, explicit: true });
          }
        }
      }
    }
    for (const timestampGranularities of [undefined, null, [], ['word'], ['word', 'segment']]) {
      for (const warnings of [[], [{ type: 'other', message: 'kept' }]]) {
        for (const mode of ['provider', 'registry', 'experimental', 'custom']) {
          versionCases.push({ kind: 'version-call', family: 'transcription', version, mode, initial: {}, changes: [{}],
            params: { audio: 'AAE=', mediaType: 'audio/wav', ...(timestampGranularities === undefined ? {} : { timestampGranularities }),
              providerOptions: { raw: { a: 1 } } },
            result: { text: 'hi', segments: [], language: 'en', warnings, response: { modelId: 'actual' } } });
        }
      }
    }
  }

  const oldWarnings = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('model-gaps', versionCases, versionCall);
  } finally {
    if (oldWarnings === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = oldWarnings;
  }

  const mockCases = [];
  for (const version of ['v3', 'v4']) {
    for (const method of ['doGenerate', 'doStream']) {
      for (const extra of [{ provider: '' }, { modelId: '' }, { provider: 'custom.provider', modelId: 'model 🌍' },
        { supportedUrls: null }, { supportedUrls: { 'image/*': ['https'] } }]) {
        for (const reply of [
          { mode: 'fixed', value: null },
          { mode: 'fixed', value: false },
          { mode: 'fixed', value: 0 },
          { mode: 'fixed', value: '' },
          { mode: 'fixed', value: { ok: true } },
          { mode: 'fixed', value: true },
          { mode: 'sequence', values: [0, 'two'] },
          { mode: 'echo' },
          { mode: 'fail' },
        ]) {
          mockCases.push({ kind: 'mock-gap', op: 'mock', version, method, calls: ['one', null, 0, false, '', { a: 1 }],
            ...extra, reply });
        }
      }
      // Each method keeps its own calls and its own place in a sequence.
      for (const reply of [undefined, { mode: 'sequence', values: [] }, { mode: 'sequence', values: ['a', 'b', 'c'] }, { mode: 'fixed', value: 'x' }, { mode: 'fail' }])
        for (const otherValues of [undefined, [], ['o1', 'o2']]) mockCases.push({ kind: 'mock-gap', op: 'mock', version, method, calls: ['one', 2, null], alternate: true, ...(otherValues ? { otherValues } : {}), ...(reply ? { reply } : {}) });
      for (const reply of [undefined, { mode: 'wrap' }, { mode: 'fail' }]) {
        mockCases.push({ kind: 'mock-gap', op: 'mock', version, method, calls: ['one'], ...(reply ? { reply } : {}) });
      }
    }
  }
  await compareAsync('model-gaps', mockCases, async input => {
    const Model = input.version === 'v3' ? MockLanguageModelV3 : MockLanguageModelV4;
    const options = {};
    if ('provider' in input) options.provider = input.provider;
    if ('modelId' in input) options.modelId = input.modelId;
    if ('supportedUrls' in input) options.supportedUrls = input.supportedUrls;
    const method = input.method;
    const reply = input.reply;
    if (reply?.mode === 'fixed') {
      options[method] = Array.isArray(reply.value) ? () => reply.value : reply.value;
    } else if (reply?.mode === 'sequence') options[method] = reply.values;
    else if (reply?.mode === 'echo') options[method] = value => value;
    else if (reply?.mode === 'wrap') options[method] = value => ({ wrapped: value });
    else if (reply?.mode === 'fail') options[method] = () => { throw new Error('test'); };
    const other = method === 'doGenerate' ? 'doStream' : 'doGenerate';
    if (input.otherValues) options[other] = input.otherValues;
    const model = new Model(options);
    const results = [];
    for (const param of input.calls) {
      for (const name of input.alternate ? [method, other] : [method]) {
        try {
          const value = await model[name](param);
          results.push(value === undefined ? null : JSON.parse(JSON.stringify(value)));
        } catch (error) {
          results.push(reply?.mode === 'fail' && name === method ? 'error' : `${error.name}: ${error.message}`);
        }
      }
    }
    const metadata = {
      provider: await model.provider, modelId: await model.modelId,
      specificationVersion: await model.specificationVersion, supportedUrls: await model.supportedUrls,
    };
    return JSON.parse(JSON.stringify({ results, calls: model[method + 'Calls'] ?? [],
      otherCalls: model[other + 'Calls'] ?? [], metadata, urls: await model.supportedUrls }));
  });
}
