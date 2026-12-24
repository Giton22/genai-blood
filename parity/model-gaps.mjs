import assert from 'node:assert/strict';
import * as ai from 'ai';
import { jsonSchema } from 'ai';
import { EXPERIMENTAL_EMBEDDING_MODEL_MAX_INPUT_BYTES_PER_CALL as bytes } from '@ai-sdk/provider-utils';
import { MockLanguageModelV3, MockLanguageModelV4 } from 'ai/test';
import { hostedTools } from './hosted.mjs';
import { outputFixture } from './output.mjs';
import { fixtureModel, ids } from './provider-http.mjs';
import { claude, events, google, responses } from './replay-agent.mjs';
import { diagnostic } from './retry.mjs';
import { stream } from './tool-order.mjs';

const citySchema = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { city: { type: 'string' } },
  required: ['city'], additionalProperties: false };
const checkCity = value => value && Object.keys(value).join() === 'city' && typeof value.city === 'string'
  ? { success: true, value } : { success: false, error: new Error('Input does not match the tool schema.') };
const plainFile = part => part.file ? { ...part, file: { base64: part.file.base64, mediaType: part.file.mediaType } } : part;

/** The complete event trace of one call: prompt, request, parts, end event and result. */
async function modelCall(input) {
  const trace = ['call'];
  const controller = new AbortController();
  if (input.cancel) controller.abort();
  let index = 0, sample = 0;
  const model = fixtureModel(input.provider, input.id, async (url, init) => {
    init.signal?.throwIfAborted();
    trace.push(['post', { url: String(url), body: JSON.parse(init.body) }]);
    const row = input.attempts[index++];
    assert.ok(row, 'extra attempt');
    return new Response(row.body, row);
  });
  const { maxOutputTokens, temperature, topP, presencePenalty, frequencyPenalty, seed } = input;
  const choice = ['lookup', 'other'].includes(input.choice) ? { type: 'tool', toolName: input.choice } : input.choice;
  try {
    const result = await ai.experimental_streamLanguageModelCall({
      model, ...input.source, allowSystemInMessages: input.trusted, toolChoice: choice, includeRawChunks: input.raw,
      tools: input.tools || input.hosted ? {
        ...(input.tools ? { lookup: ai.tool({ inputSchema: jsonSchema(citySchema, { validate: checkCity }) }) } : {}), ...hostedTools(input),
      } : undefined,
      output: input.output ? outputFixture(input.output) : undefined,
      maxOutputTokens, temperature, topP, presencePenalty, frequencyPenalty, seed,
      abortSignal: controller.signal,
      _internal: { generateId: () => 'generated', generateCallId: () => 'call', now: () => ++sample * 4 },
      onStart: event => { trace.push(['prompt', JSON.parse(JSON.stringify(event))]); },
      onLanguageModelCallEnd: ({ callId, ...event }) => {
        assert.equal(callId, 'call');
        trace.push(['end', { ...event, content: event.content.map(plainFile) }]);
      },
      repairToolCall: async ({ toolCall }) => {
        trace.push(['repair', toolCall.toolCallId]);
        return toolCall.toolCallId === 'mend' ? { ...toolCall, toolName: 'lookup', input: '{"city":"Oslo"}' } : null;
      },
      refineToolInput: { lookup: value => value.city === 'refine' ? { city: 'Bergen' } : value },
    });
    for await (const part of result.stream) trace.push(['part', plainFile(part)]);
    trace.push(['result', { request: result.request, headers: result.response?.headers }]);
  } catch (error) {
    if (error.name === 'AbortError') trace.push(['cancelled', null]);
    else trace.push(['error', diagnostic(error)]);
  }
  return trace;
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
    const block = (content_block, ...deltas) => [{ type: 'content_block_start', content_block },
      ...deltas.map(delta => ({ type: 'content_block_delta', delta })), { type: 'content_block_stop' }];
    const say = block({ type: 'text', text: '' }, { type: 'text_delta', text: 'Looking' });
    const think = block({ type: 'thinking', thinking: '' }, { type: 'thinking_delta', thinking: 'plan' }, { type: 'signature_delta', signature: 's' });
    const local = block({ type: 'tool_use', id: 'a', name: 'lookup', input: {} }, { type: 'input_json_delta', partial_json: '{"city":"Rome"}' });
    const search = [...block({ type: 'server_tool_use', id: 'ws', name: 'web_search', input: {} }, { type: 'input_json_delta', partial_json: '{"query":"x"}' }),
      ...block({ type: 'web_search_tool_result', tool_use_id: 'ws', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } })];
    const [head, ...tail] = claude([]);
    for (const list of [[think, say], [search, say], [search, local], [local, search, say], [think, local, say]]) for (const choice of [undefined, 'none', 'required']) {
      let index = -1;
      const body = list.flat().map(event => ({ ...event, index: event.type === 'content_block_start' ? ++index : index }));
      add('anthropic', [head, ...body, ...tail], { choice, hosted: { web_search: { id: 'anthropic.web_search_20250305', args: {} } } });
    }
    const item = { type: 'mcp_approval_request', id: 'ar_1', server_label: 'srv', name: 'foo', arguments: '{"a":1}', approval_request_id: 'req_1' };
    for (const choice of [undefined, 'none']) add('responses', [created, { type: 'response.output_item.added', output_index: 0, item: { type: item.type, id: item.id } },
      { type: 'response.output_item.done', output_index: 0, item }, ...responses([])], { choice, hosted: { mcp: { id: 'openai.mcp', args: { serverLabel: 'srv', serverUrl: 'https://example.com' } } } });
  }
  return cases;
}

const versionFields = {
  language: ['supportedUrls'],
  image: ['maxImagesPerCall', 'supportsFileInputs', 'supportsMaskInputs'],
  embedding: ['maxEmbeddingsPerCall', 'supportsParallelCalls', 'maxInputBytesPerCall'],
};
const versionMethods = { language: 'languageModel', image: 'imageModel', embedding: 'embeddingModel' };

function versionMetadata(family, model) {
  const values = {};
  for (const key of versionFields[family]) {
    const value = model[key === 'maxInputBytesPerCall' ? bytes : key];
    if (value !== undefined) values[key] = value;
  }
  return values;
}

function versionHooks(changes, family) {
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
  }));
}

function rawVersionModel(input, family) {
  const { version, initial = {}, result } = input;
  const raw = { specificationVersion: version, provider: 'raw', modelId: 'actual', ...initial };
  if (family === 'embedding' && initial.maxInputBytesPerCall !== undefined) {
    raw[bytes] = initial.maxInputBytesPerCall;
  }
  const method = family === 'language' ? 'doGenerate' : family === 'embedding' ? 'doEmbed' : 'doGenerate';
  const op = input.op ?? (family === 'image' ? 'image' : family === 'embedding' ? 'embed' : 'text');
  raw[method] = async params => ({
    ...result,
    recorded: {
      endpoint: { provider: 'raw', model: 'actual', specificationVersion: version },
      operation: family === 'language' ? 'text' : op,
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
  };
  const languageHook = versionHooks(languageChanges, 'language');
  const imageHook = versionHooks(imageChanges, 'image');
  let wrapped;
  if (mode === 'direct') {
    const hooks = family === 'image' ? imageHook : family === 'language' ? languageHook
      : versionHooks(changes, family);
    const wrapper = family === 'image' ? ai.wrapImageModel
      : family === 'embedding' ? ai.wrapEmbeddingModel : ai.wrapLanguageModel;
    wrapped = wrapper({ model: raw, middleware: hooks,
      ...(input.explicit ? { providerId: 'fixed', modelId: 'fixed-id' } : {}) });
  } else if (mode === 'provider') {
    wrapped = ai.wrapProvider({ provider, languageModelMiddleware: languageHook,
      imageModelMiddleware: imageHook })[versionMethods[family]]?.('alias');
  } else if (mode === 'registry' || mode === 'experimental') {
    const create = mode === 'registry' ? ai.createProviderRegistry : ai.experimental_createProviderRegistry;
    wrapped = create({ work: provider }, { languageModelMiddleware: languageHook,
      imageModelMiddleware: imageHook })[versionMethods[family]]('work:alias');
  } else if (mode === 'custom') {
    const key = family === 'image' ? 'imageModels' : family === 'embedding' ? 'embeddingModels' : 'languageModels';
    wrapped = ai.customProvider({ [key]: { alias: raw } })[versionMethods[family]]('alias');
  }
  if (!wrapped) return null;
  const op = input.op ?? (family === 'image' ? 'image' : family === 'embedding' ? 'embed' : 'text');
  const invoke = family === 'image' ? 'doGenerate' : family === 'embedding' ? 'doEmbed' : (op === 'stream' ? 'doStream' : 'doGenerate');
  const value = await wrapped[invoke](input.params ?? {});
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

export async function testModelGaps(compare, compareAsync) {
  const calls = modelCallCases();
  for (let i = 0; i < calls.length; i += 80) await compareAsync('model-gaps', calls.slice(i, i + 80).map(row => ({ kind: 'model-call', ...row })), modelCall, stableCallIds);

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
    const model = new Model(options);
    const results = [];
    for (const param of input.calls) {
      try {
        const value = await model[method](param);
        results.push(value === undefined ? null : JSON.parse(JSON.stringify(value)));
      } catch (error) {
        results.push(reply?.mode === 'fail' ? 'error' : `${error.name}: ${error.message}`);
      }
    }
    const other = method === 'doGenerate' ? 'doStream' : 'doGenerate';
    const metadata = {
      provider: await model.provider, modelId: await model.modelId,
      specificationVersion: await model.specificationVersion, supportedUrls: await model.supportedUrls,
    };
    return JSON.parse(JSON.stringify({ results, calls: model[method + 'Calls'] ?? [],
      otherCalls: model[other + 'Calls'] ?? [], metadata, urls: await model.supportedUrls }));
  });
}
