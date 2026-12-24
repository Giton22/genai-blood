import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { jsonSchema } from 'ai';
import { EXPERIMENTAL_EMBEDDING_MODEL_MAX_INPUT_BYTES_PER_CALL as bytes } from '@ai-sdk/provider-utils';
import { MockLanguageModelV3, MockLanguageModelV4 } from 'ai/test';

function inputModel(input) {
  const api = createOpenAI({
    apiKey: 'synthetic',
    fetch: async (url, init) => {
      if (init?.signal?.aborted) {
        const error = new Error('This operation was aborted');
        error.name = 'AbortError';
        throw error;
      }
      input.__trace?.push(['request', { url: String(url), method: init?.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init?.headers)),
        body: init?.body == null ? null : JSON.parse(init.body) }]);
      const status = input.status ?? 200;
      return new Response(input.frames ?? '', {
        status,
        headers: { 'content-type': status >= 200 && status < 300 ? 'text/event-stream' : 'application/json' },
      });
    },
  });
  return input.key === 'responses' ? api.responses(input.id) : api.chat(input.id);
}

function sdkTools(names) {
  if (!names?.length) return undefined;
  const out = {};
  for (const name of names) {
    out[name] = {
      inputSchema: jsonSchema(name === 'weather'
        ? { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
        : { type: 'object' }),
    };
  }
  return out;
}

function sdkOutput(input) {
  if (!input.output) return undefined;
  const spec = input.output;
  if (spec.kind === 'text') return ai.Output.text();
  if (spec.kind === 'json') return ai.Output.json();
  if (spec.kind === 'choice') return ai.Output.choice({ options: spec.options });
  if (spec.kind === 'array') return ai.Output.array({ element: jsonSchema({ type: 'string' }) });
  return ai.Output.object({ schema: jsonSchema({ type: 'object' }) });
}

function sdkToolChoice(input) {
  switch (input.toolChoice) {
    case 'none': return 'none';
    case 'required': return 'required';
    case 'named': return { type: 'tool', toolName: input.toolName };
    default: return undefined;
  }
}

async function modelCall(input) {
  const trace = ['model-call'];
  input.__trace = trace;
  const onStart = ({ promptMessages, promptWarnings }) => trace.push(['start', {
    promptMessages: JSON.parse(JSON.stringify(promptMessages)), promptWarnings,
  }]);
  const controller = new AbortController();
  if (input.cancel === 'pre') controller.abort();
  try {
    const result = await ai.experimental_streamLanguageModelCall({
      model: inputModel(input),
      ...(input.source ?? {}),
      allowSystemInMessages: !!input.trusted,
      tools: sdkTools(input.toolNames),
      toolChoice: sdkToolChoice(input),
      output: sdkOutput(input),
      maxRetries: 0,
      ...(input.sampling ? { system: 'Be concise.', temperature: 0.5, topP: 0.8,
        maxOutputTokens: 128, presencePenalty: 0.25, frequencyPenalty: 0.75, seed: 7 } : {}),
      abortSignal: input.cancel ? controller.signal : undefined,
      onStart,
    });
    for await (const part of result.stream) trace.push(['part', JSON.parse(JSON.stringify(part))]);
    trace.push(['result', JSON.parse(JSON.stringify({ request: result.request, response: result.response ?? null }))]);
  } catch (error) {
    trace.push(['failed', { name: error?.name ?? 'Error', message: error?.message ?? String(error) }]);
  }
  delete input.__trace;
  return trace;
}

function projectRequest(value) {
  const headers = {};
  for (const [key, val] of Object.entries(value.headers ?? {})) {
    const lower = key.toLowerCase();
    if (['user-agent', 'content-length', 'connection', 'accept', 'accept-language', 'sec-fetch-mode',
      'accept-encoding'].includes(lower)) continue;
    headers[lower] = String(val);
  }
  return { url: value.url, method: value.method ?? 'POST', headers, body: value.body };
}

function project(trace) {
  if (!Array.isArray(trace) || trace[0] !== 'model-call') return trace;
  const requests = [];
  const parts = [];
  let warnings;
  let finish;
  let error;
  let meta = {};
  let bloodCalls;
  const sdkCalls = [];
  const contentTypes = new Set(['text-start', 'text-delta', 'text-end',
    'reasoning-start', 'reasoning-delta', 'reasoning-end', 'file', 'reasoning-file', 'error']);
  for (const [name, value] of trace.slice(1)) {
    if (name === 'request') requests.push(projectRequest(value));
    else if (name === 'start') warnings = value.promptWarnings;
    else if (name === 'part') {
      if (value.type === 'model-call-start') warnings = value.warnings;
      else if (value.type === 'model-call-response-metadata') meta = {
        responseId: value.id ?? null, responseModelId: value.modelId ?? null,
        responseTimestamp: typeof value.timestamp === 'string' ? value.timestamp : null,
      };
      else if (value.type === 'model-call-end') finish = {
        finishReason: value.finishReason,
        rawFinishReason: value.rawFinishReason ?? null,
        providerMetadata: value.providerMetadata ?? null,
        inputTokens: value.usage?.inputTokens ?? null,
        outputTokens: value.usage?.outputTokens ?? null,
      };
      else if (value.type === 'start-step') { /* streamText wrapper start */ }
      else if (value.type === 'finish-step') { /* streamText wrapper finish */ }
      else if (value.type === 'tool-call') {
        sdkCalls.push({ id: value.toolCallId, name: value.toolName, input: value.input });
      } else if (value.type === 'error') {
        const err = value.error;
        if (contentTypes.has('error')) parts.push({ type: 'error', name: err?.name ?? null });
      } else if (contentTypes.has(value.type)) parts.push(value);
    } else if (name === 'finish') {
      warnings = value.warnings;
      if (value.streamError) {
        error = value.streamError.name;
      } else {
        finish = {
          ...(finish ?? {}),
          finishReason: value.finish,
          rawFinishReason: value.rawFinishReason ?? null,
          providerMetadata: value.providerMetadata ?? null,
          inputTokens: value.inputTokens ?? null,
          outputTokens: value.outputTokens ?? null,
        };
        bloodCalls = (value.calls ?? []).map(call => {
          let input = call.arguments;
          try { input = JSON.parse(call.arguments); } catch {}
          return { id: call.id, name: call.name, input };
        });
        meta = {
          responseId: value.responseId ?? null,
          responseModelId: value.responseModelId ?? null,
          responseTimestamp: value.responseTimestamp ?? null,
        };
      }
    } else if (name === 'failed') error = typeof value === 'string' ? value : value.name;
    else if (name === 'stream-error') error = value.name;
    else if (name === 'streamError') error = value.name;
  }
  const calls = bloodCalls ?? sdkCalls;
  if (warnings === undefined) warnings = [];
  const result = { requests, parts, warnings, finish, calls, ...meta };
  if (error !== undefined) result.error = error;
  return result;
}

const sse = rows => rows.map(row => 'data: ' + (typeof row === 'string' ? row : JSON.stringify(row)) + '\n\n').join('');
const chat = (...rows) => sse([...rows, '[DONE]']);
const text = content => ({ id: 'c', created: 1, model: 'm', choices: [{ index: 0, delta: { content }, finish_reason: null }] });
const finish = (reason = 'stop', usage = { prompt_tokens: 2, completion_tokens: 1 }) =>
  ({ id: 'c', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: reason }], ...(usage ? { usage } : {}) });
const toolCall = (id, name, args, first = false) => ({
  id: 'c', created: 1, model: 'm',
  choices: [{ index: 0, finish_reason: null, delta: { tool_calls: [{ index: 0, ...(first ? { id, type: 'function' } : {}), function: { name: first ? name : undefined, arguments: args } }] } }],
});
const toolFrames = (name = 'weather', args = '{"city":"Paris"}') => {
  const parts = JSON.stringify(args);
  return chat(
    toolCall('call_1', name, '', true),
    toolCall('call_1', name, args.slice(0, 5)),
    toolCall('call_1', name, args.slice(5)),
    finish('tool_calls', { prompt_tokens: 3, completion_tokens: 2 }),
  );
};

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
  const common = { kind: 'model-call', key: 'chat', id: 'gpt-4.1-mini', source: { prompt: 'hello' } };
  const cases = [
    { ...common, frames: chat(text('Hello'), text(' world'), finish()) },
    { ...common, frames: toolFrames(), toolNames: ['weather'] },
    { ...common, frames: toolFrames(), toolNames: ['other'] },
    { ...common, frames: toolFrames('weather', '{"city":'), toolNames: ['weather'] },
    { ...common, frames: toolFrames(), toolNames: ['weather', 'other'], toolChoice: 'named', toolName: 'weather' },
    { ...common, frames: chat(text('Hi'), { id: 'c', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], error: { message: 'bad frame', type: 'invalid_request_error', code: 'x' } }) },
    { ...common, frames: '{"error":{"message":"invalid key","type":"invalid_request_error"}}', status: 401 },
    { ...common, frames: chat(text('never')), cancel: 'pre' },
    { ...common, frames: chat(text('Be brief answer')), sampling: true },
    { ...common, source: { instructions: 'Be brief', messages: [
      { role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'text', text: ' second' }] },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'again' },
    ] }, frames: chat(text('ok'), finish()) },
  ];
  await compareAsync('model-gaps', cases, modelCall, project);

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
