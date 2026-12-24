import * as ai from 'ai';
import { EXPERIMENTAL_EMBEDDING_MODEL_MAX_INPUT_BYTES_PER_CALL as modelBytes } from '@ai-sdk/provider-utils';
import { diagnostic, withRetryClock } from './retry.mjs';

const registryMethods = ['languageModel', 'embeddingModel', 'imageModel', 'transcriptionModel', 'speechModel',
  'rerankingModel', 'videoModel', 'decisionModel', 'extractionModel', 'files', 'skills'];
const methods = ['languageModel', 'embeddingModel', 'imageModel', 'transcriptionModel', 'speechModel',
  'rerankingModel', 'videoModel', 'decisionModel', 'evaluationModel', 'extractionModel', 'files', 'skills'];

function registrySelect(create) {
  return ([separator, family, id]) => {
    const model = (provider, modelId) => ({ provider, modelId, specificationVersion: 'v4', doDecide() {}, doExtract() {} });
    const alpha = { specificationVersion: 'v4', ...Object.fromEntries(registryMethods.map(name => [name, (nameId = name) => model('primary', nameId)])) };
    alpha.languageModel = modelId => modelId === 'fast' ? model('alias', 'actual') : model('primary', modelId);
    const beta = { specificationVersion: 'v4' };
    const registry = create({ alpha, beta }, { separator });
    try {
      const { provider, modelId } = registry[registryMethods[family]](id);
      return [provider, modelId];
    } catch (error) {
      return { name: error.name, message: error.message, ...JSON.parse(JSON.stringify(error)) };
    }
  };
}

function providerResolve(create) {
  const model = (provider, modelId, specificationVersion = 'v4') => ({
    provider, modelId, specificationVersion, doEvaluate() {}, doExtract() {},
  });
  const fallback = (version, provider = 'fallback') => {
    if (!version) return undefined;
    const source = { specificationVersion: version };
    for (const name of methods) {
      if (name === 'decisionModel') continue;
      const method = name === 'embeddingModel' && version === 'v2' ? 'textEmbeddingModel' : name;
      source[method] = id => model(provider, id ?? name, version);
    }
    return source;
  };
  const source = ({ family, version, alias, legacy, backup, fallbackAlias }) => {
    const name = methods[family];
    const resource = name === 'files' || name === 'skills';
    const options = { fallbackProvider: fallback(backup) };
    if (fallbackAlias && options.fallbackProvider) {
      const provider = options.fallbackProvider;
      const method = name === 'decisionModel' ? 'evaluationModel' : name;
      if (typeof provider[method] === 'function') {
        const original = provider[method];
        provider[method] = function (id) {
          if (resource) return modelFor('fallback-alias', 'mapped-fallback');
          return id === 'alias' ? modelFor('fallback-alias', 'mapped-fallback') : original.call(this, id);
        };
      }
    }
    if (alias) {
      if (resource) options[name] = model('mapped', 'store');
      else {
        const key = name === 'decisionModel' || name === 'evaluationModel'
          ? legacy ? 'evaluationModels' : 'decisionModels' : name + 's';
        const target = version === 'default' ? 'default-model' : model('mapped', 'actual', version);
        options[key] = Object.fromEntries(['alias', 'constructor', '__proto__', 'a:b', ''].map(k => [k, target]));
        if (key === 'decisionModels') options.evaluationModels = { alias: model('legacy', 'wrong') };
      }
    }
    return ai.customProvider(options);
  };
  return input => {
    const { family, id, separator, provider } = input;
    const name = methods[family];
    const resource = name === 'files' || name === 'skills';
    const registry = create(Object.fromEntries([
      ['last', { specificationVersion: 'v4' }],
      ['12', fallback('v4')],
      ['9', fallback('v4')],
      ['__proto__', fallback('v4')],
      ['constructor', fallback('v4')],
      ['', fallback('v4')],
      ['work', source(input)],
    ]), separator === undefined ? undefined : { separator });
    const key = resource ? provider : provider + separator + id;
    try {
      const target = registry[name](key);
      return [target.provider, target.modelId];
    } catch (error) {
      return { ...JSON.parse(JSON.stringify(error)), name: error.name, message: error.message };
    }
  };
}

const modelFor = (provider, modelId, specificationVersion = 'v4') => ({
  provider, modelId, specificationVersion, doDecide() {}, doEvaluate() {}, doExtract() {},
});

function fallbackForDefault(version, provider, limited) {
  const model = modelFor;
  const source = { specificationVersion: version };
  for (const name of methods) {
    if (name === 'decisionModel') continue;
    if (limited && !['languageModel', 'embeddingModel', 'imageModel'].includes(name)) continue;
    const method = name === 'embeddingModel' && version === 'v2' ? 'textEmbeddingModel' : name;
    source[method] = id => model(provider, id ?? name, version);
  }
  return source;
}

function providerResolveCases() {
  const resolveCases = [];
  for (const family of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    for (const separator of [':', '😀', '::', '', '\u0000']) {
      for (const id of ['alias', 'a:b', '😀', 'constructor', '__proto__', '', 'unknown', 'alias😀extra', 'é']) {
        for (const provider of ['work', 'missing', '__proto__', 'constructor', '', '😀', 'work😀extra']) {
          for (const backup of [null, 'v4', undefined]) {
            const base = { family, provider, separator, version: 'v4', alias: true, id };
            if (backup !== undefined) base.backup = backup;
            resolveCases.push(base);
          }
        }
      }
    }
  }
  for (const input of [
    { family: 0, provider: 'work', separator: ':', version: 'default', alias: true, id: 'alias', backup: null, configured: true },
    { family: 0, provider: 'work', separator: ':😀', version: 'default', alias: true, id: 'alias', backup: 'v4', configured: true, limited: true },
    { family: 3, provider: 'work', separator: ':', version: 'default', alias: true, id: 'alias', backup: 'v4', configured: true, limited: true },
    { family: 7, provider: 'work', separator: ':', version: 'default', alias: true, id: 'alias', backup: 'v4', configured: true, limited: true },
  ]) resolveCases.push(input);
  return resolveCases;
}

export async function testProviderGaps(compare, compareAsync) {
  const unicode = ['😀', 'é', '中', '\u0000', '::', ':', '/', '', '\n', '\\'];
  const ids = ['alpha:fast', 'alpha::fast', 'alpha/', 'alpha??fast', 'alpha:😀', '😀:fast',
    'alpha::', ':fast', 'alpha:constructor', 'alpha:__proto__', 'alpha:a:b:c', 'alpha:fast:extra',
    'α:β', 'alpha:😀:fast', 'alpha:é', '', 'alpha', ':', '😀', '__proto__:x', 'constructor:x'];
  for (const create of [ai.createProviderRegistry, ai.experimental_createProviderRegistry]) {
    const cases = [];
    for (const separator of unicode) for (let family = 0; family < registryMethods.length; family += 4) {
      for (const id of ids.filter(v => v.includes(separator)).concat(['alpha' + separator + 'fast', separator + 'fast', 'alpha' + separator])) {
        cases.push([separator, family, id]);
      }
    }
    for (const separator of [':', '::', '😀', 'é', '', '\u0000']) for (let family = 0; family < registryMethods.length; family++) {
      for (const id of ['alpha:fast', 'alpha' + separator + 'fast', 'alpha' + separator, 'alpha' + separator + 'a' + separator + 'b', 'missing' + separator + 'x', '']) {
        cases.push([separator, family, id]);
      }
    }
    compare('registry', cases, registrySelect(create));
  }

  const resolveCases = providerResolveCases();
  const previousWarn = globalThis.AI_SDK_LOG_WARNINGS;
  const originalDefault = globalThis.AI_SDK_DEFAULT_PROVIDER;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    for (const create of [ai.createProviderRegistry, ai.experimental_createProviderRegistry]) {
      const resolve = providerResolve(create);
      const plain = resolveCases.filter(input => !input.configured);
      compare('provider-resolve', plain, resolve);

      const configured = resolveCases.filter(input => input.configured);
      for (const limited of [false, true]) {
        const current = configured.filter(input => (input.limited ?? false) === limited);
        if (current.length === 0) continue;
        const defaults = fallbackForDefault('v4', 'configured', limited);
        globalThis.AI_SDK_DEFAULT_PROVIDER = defaults;
        compare('provider-resolve', current, input => {
          globalThis.AI_SDK_DEFAULT_PROVIDER = defaults;
          return resolve(input);
        });
      }
    }

    // Default-provider and fallback-provider aliases and fallback chains.
    const aliasCases = [];
    for (const family of [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11]) {
      for (const provider of ['work', 'missing']) {
        if (family !== 10 && family !== 11) {
          aliasCases.push({ family, provider, separator: ':', version: 'default', alias: true, id: 'alias', backup: 'v4', configured: true, defaultAlias: true });
          aliasCases.push({ family, provider, separator: ':', version: 'default', alias: true, id: 'unknown', backup: undefined, configured: true, defaultAlias: true });
          aliasCases.push({ family, provider, separator: ':', version: 'v4', alias: false, id: 'alias', backup: 'v4', fallbackAlias: true });
          aliasCases.push({ family, provider, separator: ':', version: 'v4', alias: false, id: 'unknown', backup: 'v4', fallbackAlias: true });
        } else {
          aliasCases.push({ family, provider, separator: ':', version: 'v4', alias: false, id: '', backup: 'v4', fallbackAlias: true });
        }
      }
    }
    for (const create of [ai.createProviderRegistry, ai.experimental_createProviderRegistry]) {
      const resolve = providerResolve(create);
      const defaults = fallbackForDefault('v4', 'configured', false);
      for (const family of [0, 1, 2, 3, 4, 5, 6, 7, 9]) {
        const method = family === 7 ? 'evaluationModel' : methods[family];
        const original = defaults[method];
        defaults[method] = function (id) {
          return id === 'default-model' ? modelFor('default-alias', 'mapped-default') : original.call(this, id);
        };
      }
      globalThis.AI_SDK_DEFAULT_PROVIDER = defaults;
      compare('provider-resolve', aliasCases, input => {
        globalThis.AI_SDK_DEFAULT_PROVIDER = input.configured ? defaults : undefined;
        if (!input.configured) delete globalThis.AI_SDK_DEFAULT_PROVIDER;
        return resolve(input);
      });
    }
  } finally {
    if (originalDefault === undefined) delete globalThis.AI_SDK_DEFAULT_PROVIDER;
    else globalThis.AI_SDK_DEFAULT_PROVIDER = originalDefault;
    if (previousWarn === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = previousWarn;
  }
  await testWrapperGaps(compareAsync);
  await testImageGaps(compareAsync);
}

const wrapFields = {
  languageModel: ['supportedUrls'],
  embeddingModel: ['maxEmbeddingsPerCall', 'supportsParallelCalls', 'maxInputBytesPerCall'],
  imageModel: ['maxImagesPerCall', 'supportsFileInputs', 'supportsMaskInputs'],
};
const wrapMethods = ['languageModel', 'embeddingModel', 'imageModel', 'transcriptionModel', 'speechModel',
  'rerankingModel', 'videoModel', 'decisionModel', 'evaluationModel', 'extractionModel', 'files', 'skills'];
const wrapBase = {
  languageModel: { supportedUrls: { 'image/*': [] } },
  imageModel: { maxImagesPerCall: 4, supportsFileInputs: true, supportsMaskInputs: false },
  embeddingModel: { maxEmbeddingsPerCall: 8, supportsParallelCalls: true, maxInputBytesPerCall: 123 },
};

function wrapMetadata(model, method) {
  const values = {};
  for (const key of wrapFields[method] ?? []) values[key] = model[key === 'maxInputBytesPerCall' ? modelBytes : key];
  return values;
}

function wrapChanges(changes) {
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
      provider: model.provider, model: model.modelId, capabilities: wrapMetadata(model, changeMethod), params,
    }),
  }));
}
let changeMethod = 'languageModel';

async function runWrapperGap(input) {
  const { mode, method, version, op, initial = {}, explicit = false } = input;
  changeMethod = method;
  const changes = input.changes ?? [];
  const languageChanges = input.languageChanges === undefined ? changes : input.languageChanges;
  const imageChanges = input.imageChanges === undefined ? changes : input.imageChanges;
  const invoke = op === 'stream' ? 'doStream' : op === 'embed' ? 'doEmbed' : 'doGenerate';
  const model = {
    specificationVersion: version, provider: 'raw', modelId: 'original', ...initial,
    [modelBytes]: initial.maxInputBytesPerCall,
    [invoke]: async params => params, doDecide() {}, doExtract() {},
  };
  const provider = { specificationVersion: version,
    ...Object.fromEntries(wrapMethods.map(key => [key, () => model])) };
  const resolveMiddleware = value => value === null ? null : wrapChanges(value);
  const language = resolveMiddleware(languageChanges);
  const image = resolveMiddleware(imageChanges);
  let wrapped;
  if (mode === 'direct') {
    const familyMiddleware = method === 'imageModel' ? imageChanges
      : method === 'languageModel' ? languageChanges : changes;
    const middleware = resolveMiddleware(familyMiddleware) ?? [];
    const wrapper = method === 'imageModel' ? ai.wrapImageModel
      : method === 'embeddingModel' ? ai.wrapEmbeddingModel : ai.wrapLanguageModel;
    wrapped = wrapper({ model, middleware, ...(explicit ? { providerId: 'fixed', modelId: 'fixed-id' } : {}) });
  } else if (mode === 'provider') {
    wrapped = ai.wrapProvider({
      provider,
      languageModelMiddleware: language ?? [],
      imageModelMiddleware: image,
    })[method]?.('alias');
  } else {
    const registry = ai[mode]({ work: provider }, {
      languageModelMiddleware: language,
      imageModelMiddleware: image,
    });
    const id = method === 'files' || method === 'skills' ? 'work' : 'work:alias';
    wrapped = registry[method](id);
  }
  if (!wrapped) return null;
  return [wrapped.provider, wrapped.modelId, wrapMetadata(wrapped, method),
    version === 'v4' && wrapFields[method] ? await wrapped[invoke]({}) : null];
}

async function testWrapperGaps(compareAsync) {
  const cases = [];
  const methodOps = [['languageModel', 'text'], ['languageModel', 'stream'], ['imageModel', 'image'],
    ['embeddingModel', 'embed']];
  const overrideChanges = [
    [],
    [{}],
    [{ providerOverride: '' }],
    [{ modelOverride: '' }],
    [{ providerOverride: 'p', modelOverride: 'm' }],
    [{ providerOverride: null, modelOverride: null }],
    [{ providerOverride: null }],
    [{ modelOverride: null }],
    [{ providerOverride: 'outer' }, { providerOverride: null }],
    [{ providerOverride: null }, { providerOverride: 'inner' }],
    [{ modelOverride: 'outer' }, { modelOverride: null }],
    [{ modelOverride: null }, { modelOverride: 'inner' }],
    [{ providerOverride: 'outer' }, { modelOverride: 'inner' }],
    [{ providerOverride: 'outer', maxImagesPerCall: 2 }, { providerOverride: 'inner', maxImagesPerCall: 3 }],
    [{ modelOverride: 'outer', maxEmbeddingsPerCall: 2, supportsParallelCalls: false },
      { modelOverride: 'inner', maxEmbeddingsPerCall: 3, supportsParallelCalls: true }],
    [{ providerOverride: 'a', modelOverride: 'b' }, { providerOverride: '', modelOverride: '' }],
  ];
  for (const [method, op] of methodOps) {
    for (const initial of [wrapBase[method], {}]) {
      for (const changes of overrideChanges) {
        for (const mode of ['direct', 'provider', 'createProviderRegistry', 'experimental_createProviderRegistry']) {
          const explicitList = mode === 'direct' ? [false, true] : [false];
          for (const explicit of explicitList) {
            cases.push({ mode, method, version: 'v4', op, initial, changes, explicit });
          }
        }
      }
    }
  }
  // Selective language/image middleware and null vs missing options.
  const selective = [
    { changes: [{ maxImagesPerCall: 2, maxEmbeddingsPerCall: 2 }], languageChanges: null, imageChanges: [{ maxImagesPerCall: 2 }] },
    { changes: [{ maxImagesPerCall: 2, maxEmbeddingsPerCall: 2 }], languageChanges: [{ supportedUrls: { 'video/*': [] } }], imageChanges: null },
    { changes: [{ maxImagesPerCall: 2, maxEmbeddingsPerCall: 2 }], languageChanges: [], imageChanges: [] },
    { changes: [{ maxImagesPerCall: 2 }], languageChanges: [{ supportedUrls: { 'video/*': [] } }, { supportedUrls: { 'audio/*': [] } }],
      imageChanges: [{ maxImagesPerCall: 1 }, { maxImagesPerCall: 2 }] },
    { changes: [{ maxImagesPerCall: 2 }], languageChanges: [{ providerOverride: 'lang', modelOverride: 'l', supportedUrls: { 'video/*': [] } }],
      imageChanges: [{ providerOverride: 'img', modelOverride: 'i', maxImagesPerCall: 3 }] },
  ];
  for (const [method, op] of methodOps) {
    for (const extra of selective) {
      for (const mode of ['provider', 'createProviderRegistry', 'experimental_createProviderRegistry']) {
        cases.push({ mode, method, version: 'v4', op, initial: wrapBase[method], explicit: false, ...extra });
      }
    }
  }
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('registry-wrap', cases, runWrapperGap);
  } finally {
    if (old === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = old;
  }
}

const imageFile = ({ base64, mediaType, providerMetadata }) => ({ base64, mediaType, providerMetadata });
const imageData = value => Array.isArray(value) ? Uint8Array.from(value) : value;
const imageInline = value => value?.type === 'file'
  ? { ...value, data: Buffer.from(value.data).toString('base64') } : value;

async function imageReference(input) {
  return withRetryClock(0, async timers => {
    const trace = ['image'];
    let calls = 0;
    const model = {
      modelId: 'image-1', provider: 'mock', specificationVersion: 'v4',
      maxImagesPerCall: input.dynamic ? async function ({ modelId }) {
        trace.push(['limit', modelId]); return input.limit;
      } : input.limit,
      async doGenerate(call) {
        const request = { ...call, files: call.files?.map(imageInline), mask: imageInline(call.mask) };
        const group = input.trace ? 0 : calls;
        const attempt = input.trace ? calls : 0;
        calls++;
        if (input.trace) {
          for (const ms of timers.splice(0)) trace.push(['wait', ms]);
          trace.push(['call', request]);
        }
        const result = input.groups[group][attempt];
        if (result.error) throw new ai.APICallError({ message: 'busy', ...result.error });
        return { ...result, images: result.images.map(imageData), response: { request, group, attempt } };
      },
    };
    const prompt = typeof input.prompt === 'string' ? input.prompt :
      { ...input.prompt, images: input.prompt.images.map(imageData), mask: imageData(input.prompt.mask) };
    try {
      const result = await ai.generateImage({ ...input, prompt, model });
      trace.push(['first', result.image.base64]);
      trace.push(['result', { ...result, images: result.images.map(imageFile),
        calls: result.calls.map(call => ({ ...call, images: call.images.map(imageFile) })) }]);
    } catch (error) {
      trace.push(['error', { name: error.name, ...diagnostic(error) }]);
    }
    return trace;
  });
}

async function testImageGaps(compareAsync) {
  const simple = { images: ['AAE='], warnings: [] };
  const cases = [];
  const base = { prompt: 'test', groups: [[simple]] };
  // Options passed to the model, including explicit nulls and unusual seeds.
  const optionExtras = [
    { size: null }, { size: '' }, { size: '1024x1024' }, { size: 123 }, { size: true },
    { aspectRatio: null }, { aspectRatio: '' }, { aspectRatio: '16:9' }, { aspectRatio: 1 },
    { seed: null }, { seed: 0 }, { seed: -5 }, { seed: 1.5 }, { seed: 9007199254740992 },
    { seed: 1e20 }, { seed: '5' }, { seed: true },
    { maxImagesPerCall: null }, { maxImagesPerCall: 1.5 },
    { maxImagesPerCall: -1 }, { maxImagesPerCall: 0 }, { n: null },
    { size: null, aspectRatio: null, seed: null },
    { headers: null }, { headers: {} },
    { providerOptions: null }, { providerOptions: {} },
    { n: 2, maxRetries: 0, groups: [[simple], [simple]] },
  ];
  for (const extra of optionExtras) cases.push({ ...base, ...extra });
  // Prompt mask truthiness and data URL forms.
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  for (const mask of [null, '', false, 0, true, [], {}, 'data:image/png;base64,AP8=']) {
    cases.push({ ...base, prompt: { text: 'test', images: [[137, 80, 78, 71]], mask } });
  }
  for (const image of ['data:,AAE=', 'data:image/png;charset=utf-8;base64,AAE=',
    'data:image/png;base64,AAE=,extra', 'data:image/png', 'data:;base64,',
    'data:IMAGE/PNG;base64,AAE=', 'data:image/png;base64,AAEC', 'http', 'https://x.invalid/a']) {
    cases.push({ ...base, prompt: { text: 'test', images: [image] } });
  }
  // Result media type detection boundaries, ID3 prefix offsets and explicit values.
  const base64 = bytes => Buffer.from(bytes).toString('base64');
  const signatures = [png, [255, 216], [71, 73, 70, 56, 55, 97], [66, 77, 1, 2, 3, 4, 0, 0, 0, 0],
    [0, 0, 0, 28, 102, 116, 121, 112, 97, 118, 105, 102], [0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99]];
  for (const offset of [131073, 131084]) {
    const payload = new Array(Math.max(0, offset - 10)).fill(0);
    for (const tail of [[255, 216, 0]]) {
      const header = [73, 68, 51, 3, 0, 0, ((offset - 10) >> 21) & 127, ((offset - 10) >> 14) & 127,
        ((offset - 10) >> 7) & 127, (offset - 10) & 127];
      const bytes = [...header, ...payload, ...tail];
      cases.push({ ...base, groups: [[{ images: [bytes], warnings: [] }]] });
      cases.push({ ...base, groups: [[{ images: [base64(bytes)], warnings: [] }]] });
    }
  }
  for (const image of ['AAE=', 'no!', base64(png), 'AAE', '/9g=', ' iVBORw0KGgo=']) {
    cases.push({ ...base, groups: [[{ images: [image], mediaTypes: [''], warnings: [] }]] });
  }
  for (const mediaTypes of [undefined, [], ['image/custom'], ['application/octet-stream'],
    ['', null, 'image/gif'], [5]]) {
    cases.push({ ...base, groups: [[{ images: ['AAE=', base64([255, 216])], mediaTypes, warnings: [] }]] });
  }
  // Provider metadata merging: gateway arrays/costs and non-gateway shapes.
  const costStrings = ['0', '00', '1', '1.00', '1.20', '0.005', '.5', '5.', '-1', '1.2.3', ' 1', '1e2',
    '999999999999999999999999999999.9999', '0.000000000000000000000001', '0001.20'];
  for (const first of costStrings) for (const second of costStrings) {
    const group = images => ({ images, warnings: [], providerMetadata: {
      gateway: { cost: first, images: [], extra: 'keep' },
    } });
    cases.push({ ...base, groups: [[group(['AAE=']), { ...group(['/9g=']),
      providerMetadata: { gateway: { cost: second, images: [{ id: 1 }], extra: 'new', other: 2 } } }]] });
  }
  for (const metadata of [
    { custom: { images: [{ id: 1 }, { id: 2 }], extra: true } },
    { custom: { images: [{ id: 1 }], extra: true }, gateway: { images: [{ x: 1 }], cost: '1.0' } },
    Object.fromEntries([['__proto__', { images: [{ id: 'proto' }] }],
      ['constructor', { images: [{ id: 'ctor' }] }], ['toString', { images: [{ id: 'str' }] }]]),
    { '': { images: [null, { id: 'empty' }, [], 5] } },
  ]) {
    cases.push({ ...base, groups: [[{ ...simple, providerMetadata: metadata }], [{ ...simple, providerMetadata: metadata }]] });
  }
  // Usage accumulation variants.
  for (const usage of [{ inputTokens: 1.5 }, { inputTokens: -2, outputTokens: 5 },
    { totalTokens: 9007199254740992 }, { inputTokens: null, outputTokens: 3 },
    { inputTokens: 1, outputTokens: 2, totalTokens: 999 }]) {
    cases.push({ ...base, groups: [[{ ...simple, usage }], [{ ...simple, usage }]] });
  }
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('image', cases, imageReference);
  } finally {
    if (old === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = old;
  }
}
