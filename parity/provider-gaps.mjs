import * as ai from 'ai';
import { EXPERIMENTAL_EMBEDDING_MODEL_MAX_INPUT_BYTES_PER_CALL as modelBytes } from '@ai-sdk/provider-utils';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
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
    const registry = input.direct ? { [name]: key => source(input)[name](key) } : create(Object.fromEntries([
      ['last', { specificationVersion: 'v4' }],
      ['12', fallback('v4')],
      ['9', fallback('v4')],
      ['__proto__', fallback('v4')],
      ['constructor', fallback('v4')],
      ['', fallback('v4')],
      ['work', source(input)],
    ]), separator === undefined ? undefined : { separator });
    const key = resource ? provider : input.direct ? id : provider + separator + id;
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
  // The custom provider itself, and names that every object inherits.
  for (let family = 0; family < 10; family++) for (const direct of [true, false]) {
    const base = { family, provider: 'work', separator: ':', alias: true, direct };
    for (const backup of [undefined, 'v4']) {
      for (const id of ['alias', 'toString', 'valueOf', 'unknown', '']) resolveCases.push({ ...base, version: 'v4', id, backup });
      for (const version of ['v1', 'v2', 'v3', 'v5']) resolveCases.push({ ...base, version, id: 'alias', backup });
      resolveCases.push({ ...base, version: 'v4', alias: false, id: 'alias', backup });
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

// A provider whose own factories throw for a model ID they do not know, as the SDK's providers do.
function refusingProvider({ version, has, model = 'v4' }) {
  const provider = { specificationVersion: version };
  if (has === 'absent') return provider;
  for (const name of methods.slice(0, 10)) {
    if (name === 'evaluationModel') continue;
    const key = name === 'embeddingModel' && version === 'v2' ? 'textEmbeddingModel' : name;
    provider[key] = id => {
      if (has === 'null') return null;
      if (has === 'known' && id === 'alias') return modelFor('raw', id, model);
      throw new ai.NoSuchModelError({ modelId: id, modelType: name });
    };
  }
  return provider;
}

function refusingResolve(create) {
  return input => {
    const { family, role, id } = input;
    const name = methods[family], provider = refusingProvider(input);
    try {
      if (role === 'wrap') {
        const target = ai.wrapProvider({ provider, languageModelMiddleware: [] })[name](id);
        return [target.provider, target.modelId];
      }
      globalThis.AI_SDK_DEFAULT_PROVIDER = provider;
      const work = role === 'entry' ? provider : ai.customProvider(role === 'fallback' ? { fallbackProvider: provider }
        : { [name === 'decisionModel' ? 'decisionModels' : name + 's']: { name: id } });
      const target = create({ work })[name](role === 'default' ? 'work:name' : 'work:' + id);
      return [target.provider, target.modelId];
    } catch (error) {
      return { ...JSON.parse(JSON.stringify(error)), name: error.name, message: error.message };
    }
  };
}

function refusingCases() {
  const cases = [];
  for (const [family, name] of methods.slice(0, 10).entries()) for (const version of ['v2', 'v3', 'v4']) {
    if (name === 'evaluationModel') continue;
    for (const has of ['known', 'none', 'absent']) for (const role of ['entry', 'fallback', 'default', 'wrap']) {
      // Every SDK provider has language, embedding and image factories, and wrapProvider returns only some methods.
      if (has === 'absent' && (family < 3 || role === 'wrap')) continue;
      if (role === 'wrap' && (family > 5 || (family === 5 && version === 'v2'))) continue;
      for (const id of ['alias', 'x', 'a:b', '']) cases.push({ family, version, has, role, id });
    }
  }
  // A model of another version than its provider, and a factory that gives null.
  for (const [family, name] of methods.slice(0, 10).entries()) {
    if (name === 'evaluationModel') continue;
    for (const role of ['entry', 'fallback', 'default']) {
      for (const model of ['v1', 'v2', 'v3', 'v5']) cases.push({ family, version: 'v4', has: 'known', role, id: 'alias', model });
      // Only these factories of a fallback or default provider may give null.
      // Left out: null for a video model in a registry, where the SDK reads a field of null and throws TypeError.
      if (role === 'entry' ? name !== 'videoModel' : family > 6) cases.push({ family, version: 'v4', has: 'null', role, id: 'x' });
    }
  }
  return cases;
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

    for (const create of [ai.createProviderRegistry, ai.experimental_createProviderRegistry]) {
      compare('provider-resolve', refusingCases(), refusingResolve(create));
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
  await testUploadDownloadGaps(compareAsync);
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

// Overrides that read the model they wrap.
const derivedOverrides = {
  overrideProvider: ({ model }) => model.provider + '/' + model.modelId,
  overrideModelId: ({ model }) => model.provider + ':' + model.modelId,
  overrideMaxImagesPerCall: ({ model }) => model.maxImagesPerCall === undefined ? undefined : model.maxImagesPerCall + 1,
  overrideSupportsFileInputs: ({ model }) => model.supportsMaskInputs,
  overrideSupportsMaskInputs: ({ model }) => model.supportsFileInputs,
  overrideMaxEmbeddingsPerCall: ({ model }) => model.maxEmbeddingsPerCall === undefined ? 5 : model.maxEmbeddingsPerCall + 1,
  overrideSupportsParallelCalls: ({ model }) => !model.supportsParallelCalls,
  overrideSupportedUrls: ({ model }) => ({ ...model.supportedUrls, [model.modelId]: [] }),
};

function wrapChanges(changes) {
  return changes.map(change => change.derived ? {
    specificationVersion: 'v4', ...derivedOverrides,
    transformParams: ({ model, params }) => ({
      provider: model.provider, model: model.modelId, capabilities: wrapMetadata(model, changeMethod), params,
    }),
  } : ({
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
    wrapped = wrapper({ model, middleware, ...(explicit ? { providerId: 'fixed', modelId: 'fixed-id' } : {}), ...input.ids });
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
  // One explicit ID or an empty one, and overrides that depend on the wrapped model.
  const derived = { derived: true };
  for (const [method, op] of methodOps) for (const initial of [wrapBase[method], {}]) {
    for (const changes of [[], [{}], [derived], [derived, derived], [{}, derived], [derived, {}], [derived, { providerOverride: 'p' }]]) {
      for (const ids of [{}, { providerId: 'fixed' }, { modelId: 'fixed-id' }, { providerId: '' }, { modelId: '' }, { providerId: '', modelId: 'm' }]) {
        cases.push({ mode: 'direct', method, version: 'v4', op, initial, changes, ids });
      }
      for (const mode of ['provider', 'createProviderRegistry']) cases.push({ mode, method, version: 'v4', op, initial, changes });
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

async function runUploadGap(input) {
  const trace = ['upload'];
  const provider = input.provider ?? 'openai';
  const filename = input.filename === null ? undefined : input.filename;
  const fetch = async (url, init = {}) => {
    const method = init.method ?? (init.body ? 'POST' : 'GET');
    const form = init.body instanceof FormData;
    const request = form ? new Request(url, init) : null;
    const headers = Object.fromEntries((form ? request.headers : new Headers(init.headers ?? {})).entries());
    let bodyBytes = Buffer.alloc(0);
    if (form) bodyBytes = Buffer.from(await request.arrayBuffer());
    else if (typeof init.body === 'string') bodyBytes = Buffer.from(init.body, 'utf8');
    else if (init.body != null) bodyBytes = Buffer.from(await new Response(init.body).arrayBuffer());
    trace.push(['request', { method, url: String(url), headers, body: bodyBytes.toString('base64') }]);
    const replyData = method === 'GET' ? (input.getReply ?? input.reply) : input.reply;
    return new Response(replyData?.body ?? '', {
      status: replyData?.status ?? 200,
      statusText: replyData?.statusText ?? '',
      headers: { 'content-type': 'application/json' },
    });
  };
  const api = provider === 'openai'
    ? createOpenAI({ apiKey: 'synthetic', fetch })
    : createAnthropic({ apiKey: 'synthetic', fetch });
  try {
    let result;
    if (input.op === 'skill') {
      result = await ai.uploadSkill({
        api,
        files: input.files.map(file => ({ path: file.path, data: { type: 'data', data: file.data } })),
        displayTitle: input.title,
      });
    } else {
      result = await ai.uploadFile({
        api,
        data: { type: 'data', data: input.data },
        mediaType: input.mediaType,
        filename,
        ...(input.settings === undefined ? {}
          : { providerOptions: { [provider]: input.settings } }),
      });
    }
    trace.push(['result', JSON.parse(JSON.stringify(result))]);
  } catch (error) {
    trace.push(['error', { name: error.name, message: error.message, ...JSON.parse(JSON.stringify(error)) }]);
  }
  return trace;
}

async function runDownloadGap(input) {
  const trace = ['download'];
  const fetch = async url => {
    trace.push(['fetch', String(url)]);
    const script = input.scripts?.[String(url)] ?? input.script ?? {};
    const headers = {};
    if (script.mime !== undefined && script.mime !== null) headers['content-type'] = script.mime;
    if (script.location !== undefined) headers.location = script.location;
    if (script.length !== undefined && script.length !== null) headers['content-length'] = String(script.length);
    const bytes = ReadableStream.from((script.chunks ?? []).map(chunk => Uint8Array.from(chunk)));
    return new Response([204, 205].includes(script.status) ? null : bytes, {
      status: script.status ?? 200,
      statusText: script.statusText ?? '',
      headers,
    });
  };
  const maxBytes = input.max === undefined || input.max === null ? undefined : input.max;
  const download = ai.createDownload({ maxBytes, fetch });
  try {
    if (input.mode === 'many') {
      const results = await download(input.requests.map(request => ({
        url: new URL(request.url), isUrlSupportedByModel: request.supported ?? false,
      })));
      trace.push(['result', results.map(result => result == null ? null
        : { data: Array.from(result.data), ...(result.mediaType !== undefined ? { mediaType: result.mediaType } : {}) })]);
    } else {
      const result = await download({ url: input.text ? input.url : new URL(input.url) });
      trace.push(['result', { data: Array.from(result.data),
        ...(result.mediaType !== undefined ? { mediaType: result.mediaType } : {}) }]);
    }
  } catch (error) {
    trace.push(['error', { ...error, message: error.message }]);
  }
  return trace;
}

function normalizeUploadTrace(trace) {
  if (!Array.isArray(trace) || (trace[0] !== 'upload' && trace[0] !== 'download')) return trace;
  return trace.map(entry => {
    if (!Array.isArray(entry)) return entry;
    const [kind, data] = entry;
    if (kind !== 'request' || data == null) return entry;
    const rawHeaders = data.headers;
    const headers = {};
    if (Array.isArray(rawHeaders)) {
      for (const header of rawHeaders) {
        const index = header.indexOf(':');
        if (index < 0) continue;
        headers[header.slice(0, index).trim().toLowerCase()] = header.slice(index + 1).trim();
      }
    } else {
      for (const [key, value] of Object.entries(rawHeaders ?? {})) headers[key.toLowerCase()] = String(value).trim();
    }
    delete headers['user-agent'];
    delete headers['content-length'];
    let body = Buffer.from(data.body ?? '', 'base64').toString('latin1');
    const contentType = headers['content-type'] ?? '';
    const match = /boundary=([^;]+)/.exec(contentType);
    if (match) {
      const boundary = match[1].trim().replace(/^"|"$/g, '');
      body = body.split('--' + boundary).join('--BOUNDARY');
      headers['content-type'] = 'multipart/form-data';
    }
    return ['request', { method: data.method, url: data.url, headers, body }];
  });
}

async function testUploadDownloadGaps(compareAsync) {
  const reply = (value, extra = {}) => ({ body: JSON.stringify(value), ...extra });
  const uploadCases = [];
  const fileBase = {
    kind: 'upload', op: 'file', provider: 'openai', filename: 'note.txt',
    mediaType: 'text/plain', data: Buffer.from([0, 1, 2, 255]).toString('base64'),
  };
  const openaiFileReplies = [
    { id: 'file-1' },
    { id: 'file-1', object: 'file', bytes: 4, created_at: 1700000000, filename: 'server.txt',
      purpose: 'assistants', status: 'processed', expires_at: 1700086400 },
    { id: 'file-1', filename: null, bytes: 0, created_at: 0, expires_at: 0, purpose: null },
    { id: 'file-1', filename: '', created_at: 1700000000.25, expires_at: -1 },
    { id: '', bytes: 4, created_at: 1700000000 },
  ];
  for (const body of openaiFileReplies) uploadCases.push({ ...fileBase, reply: reply(body) });
  for (const settings of [{}, { purpose: 'batch' }, { purpose: '' }, { purpose: 'vision', expiresAfter: 3600 },
    { expiresAfter: 1.5 }, { extra: true }]) {
    uploadCases.push({ ...fileBase, settings, reply: reply(openaiFileReplies[1]) });
  }
  for (const filename of [null, 'résumé "leaf".txt', 'a;b.txt']) {
    uploadCases.push({ ...fileBase, filename, reply: reply(openaiFileReplies[1]) });
  }
  const anthropicFileReplies = [
    { id: 'file-1' },
    { id: 'file-1', type: 'file', filename: 'server.pdf', mime_type: 'application/pdf', size_bytes: 4,
      created_at: '2024-01-02T03:04:05Z', downloadable: true, expires_at: '2024-01-03T04:05:06.789Z' },
    { id: 'file-1', filename: null, mime_type: null, size_bytes: null, created_at: null, expires_at: null },
    { id: 'file-1', filename: '', mime_type: '', size_bytes: 0,
      created_at: '2024-01-02T03:04:05+02:00', expires_at: '2024-01-03T04:05:06.123456Z' },
    { id: '', created_at: '2024-01-02T03:04:05Z' },
  ];
  for (const body of anthropicFileReplies) uploadCases.push({ ...fileBase, provider: 'anthropic', reply: reply(body) });
  uploadCases.push({ ...fileBase, provider: 'anthropic',
    reply: reply({ id: 'file-1', created_at: 'not-a-date', expires_at: '2030-13-40T99:99:99Z' }) });
  uploadCases.push({ ...fileBase, reply: reply({ id: 'file-1', created_at: null, expires_at: null,
    filename: null, bytes: null }) });
  uploadCases.push({ ...fileBase, settings: { expiresAfter: -1 }, reply: reply(openaiFileReplies[1]) });
  uploadCases.push({ ...fileBase, settings: { expiresAfter: 0 }, reply: reply(openaiFileReplies[1]) });
  for (const filename of [null, 'résumé "leaf".txt']) {
    uploadCases.push({ ...fileBase, provider: 'anthropic', filename, reply: reply(anthropicFileReplies[1]) });
  }
  const skillBase = {
    kind: 'upload', op: 'skill', provider: 'openai', title: 'My Skill',
    files: [{ path: 'SKILL.md', data: Buffer.from('hello').toString('base64') },
      { path: 'ref/notes.txt', data: Buffer.from([0, 255]).toString('base64') }],
  };
  const openaiSkillReplies = [
    { id: 'skill-1', created_at: 1700000000 },
    { id: 'skill-1', name: 'demo', description: 'desc', default_version: 'v1', latest_version: 'v2',
      created_at: 1700000000, updated_at: 1700000100 },
    { id: '', created_at: 0, name: '', description: '', default_version: '', latest_version: '',
      updated_at: 0 },
  ];
  for (const body of openaiSkillReplies) {
    for (const title of ['My Skill', '']) uploadCases.push({ ...skillBase, title, reply: reply(body) });
  }
  const anthropicSkillBase = { ...skillBase, provider: 'anthropic', title: 'My Skill' };
  const anthropicVersionReply = reply({ type: 'skill_version', skill_id: 'skill-1', name: 'versioned', description: 'version desc' });
  const anthropicSkillReplies = [
    { id: 'skill-1', display_title: 'Server Title', name: 'base', description: 'base desc', latest_version: '1.0',
      source: 'custom', created_at: '2024-01-02T03:04:05Z', updated_at: '2024-01-03T04:05:06.789Z' },
    { id: 'skill-1', latest_version: '', source: 'custom',
      created_at: '2024-01-02T03:04:05Z', updated_at: '2024-01-03T04:05:06.789Z' },
    { id: 'skill-1', display_title: null, name: null, description: null, latest_version: null,
      source: 'custom', created_at: '2024-01-02T03:04:05Z', updated_at: '2024-01-03T04:05:06.789Z' },
  ];
  for (const body of anthropicSkillReplies) {
    uploadCases.push({ ...anthropicSkillBase, reply: reply(body), getReply: anthropicVersionReply });
  }
  uploadCases.push({ ...anthropicSkillBase,
    reply: reply({ id: 'skill/ with space+plus', display_title: '', name: '',
      latest_version: 'v 1.0+build', source: 'custom',
      created_at: '2024-01-02T03:04:05Z', updated_at: '2024-01-03T04:05:06.789Z' }),
    getReply: reply({ type: 'skill_version', skill_id: 'skill/ with space+plus', name: 'v', description: '' }) });
  uploadCases.push({ ...anthropicSkillBase,
    reply: reply({ id: 'skill-1', source: 'custom',
      created_at: '2024-01-02T03:04:05Z', updated_at: '2024-01-03T04:05:06.789Z' }) });

  const downloadCases = [];
  const url = 'https://example.com/file.bin';
  const baseScript = { status: 200, statusText: 'OK', mime: 'application/octet-stream', chunks: [[0, 1, 2], [255]] };
  for (const max of [undefined, null, 0, 1, 2, 3, 4, 5]) {
    for (const script of [
      baseScript,
      { ...baseScript, mime: null },
      { ...baseScript, mime: '' },
      { ...baseScript, chunks: [] },
      { ...baseScript, chunks: [[], [0], []] },
    ]) {
      const input = { kind: 'download', mode: 'fetch', url, script };
      if (max !== undefined) input.max = max;
      downloadCases.push(input);
    }
  }
  for (const script of [
    { ...baseScript, status: 201, statusText: 'Created' },
    { ...baseScript, status: 299, statusText: 'Edge' },
    { ...baseScript, status: 300, statusText: 'Multiple', chunks: [] },
    { ...baseScript, status: 400, statusText: 'Bad', chunks: [[1]] },
    { ...baseScript, status: 500, statusText: '', chunks: [] },
  ]) downloadCases.push({ kind: 'download', mode: 'fetch', url, script });
  for (const length of [0, 2, 3, 4, 5, 10]) {
    downloadCases.push({ kind: 'download', mode: 'fetch', url, max: 4,
      script: { ...baseScript, length, chunks: [[0, 1], [2]] } });
  }
  for (const length of [2147483647, 2147483648, 2147483649, 4294967296]) for (const max of [undefined, null, 2147483649]) {
    downloadCases.push({ kind: 'download', mode: 'fetch', url, max, script: { ...baseScript, length } });
  }
  for (const status of [204, 205, 206]) downloadCases.push({ kind: 'download', mode: 'fetch', url, script: { ...baseScript, status, chunks: [] } });
  const refusedHosts = ['localhost', 'LOCALHOST', 'localhost.', 'a.localhost', 'printer.local', 'db.internal', 'x.internal.', 'local', 'notlocalhost', 'internal', 'local.example.com', 'user:pw@localhost',
    'localhost:8080', '0.0.0.0', '0.1.2.3', '10.0.0.1', '9.255.255.255', '11.0.0.1', '100.63.255.255', '100.64.0.1', '100.127.255.255', '100.128.0.0', '127.0.0.1', '127.1', '2130706433', '0x7f.1', '0177.0.0.1',
    '128.0.0.1', '169.254.169.254', '169.253.0.1', '172.15.0.1', '172.16.0.1', '172.31.255.255', '172.32.0.1', '192.0.0.1', '192.0.1.1', '192.0.2.1', '192.0.3.1', '192.167.0.1', '192.168.1.1', '192.168.1.1.',
    '198.17.0.1', '198.18.0.1', '198.19.0.1', '198.20.0.1', '198.51.100.1', '198.51.101.1', '203.0.113.9', '203.0.114.9', '223.255.255.255', '224.0.0.1', '255.255.255.255', '8.8.8.8', '1.2.3.4.example.com', '%31%32%37.0.0.1',
    '[::]', '[::1]', '[::2]', '[0:0:0:0:0:0:0:1]', '[::1]:8080', '[fc00::1]', '[fdff::]', '[fe00::1]', '[fe80::1]', '[febf::1]', '[fec0::1]', '[feff::1]', '[ff02::1]', '[2001:db8::1]', '[2001:0DB8::1]', '[2001:db9::1]',
    '[3fff::1]', '[3fff:0fff::1]', '[3fff:1000::1]', '[::ffff:127.0.0.1]', '[::ffff:8.8.8.8]', '[::ffff:7f00:1]', '[::127.0.0.1]', '[::8.8.8.8]', '[::ffff:0:10.0.0.1]', '[::ffff:0:8.8.8.8]', '[64:ff9b::10.0.0.1]', '[64:ff9b::8.8.8.8]',
    '[64:ff9b:1::10.0.0.1]', '[64:ff9b:1::8.8.8.8]', '[64:ff9b:1:2:3:4:10.0.0.1]', '[64:ff9b:2::10.0.0.1]', '[2606:4700:4700::1111]', '[2606:0:0:1:0:0:0:1]', '[1:0:0:2:0:0:3:4]', '[1:0:2:3:4:5:6:7]'];
  for (const host of refusedHosts) for (const start of ['https://', 'http://']) downloadCases.push({ kind: 'download', mode: 'fetch', url: `${start}${host}/a?b#c`, script: baseScript });
  for (const other of ['ftp://example.com/a', 'file:///etc/passwd', 'blob:x', 'javascript:1', 'data:text/plain,hi', 'HTTPS://EXAMPLE.com/a/../b', 'https://example.com']) {
    downloadCases.push({ kind: 'download', mode: 'fetch', url: other, script: baseScript });
  }
  const start = 'https://example.com/a/b?c=1#d';
  const hop = (location, status = 302) => ({ ...baseScript, status, location, chunks: [[9, 9, 9, 9]] });
  for (const status of [300, 301, 302, 303, 304, 305, 306, 307, 308, 200, 404]) for (const location of [undefined, '', 'https://example.org/n']) {
    if ([304].includes(status)) continue;
    downloadCases.push({ kind: 'download', mode: 'fetch', url: start, script: baseScript, scripts: { [start]: { ...hop(location, status), chunks: status === 200 ? [[1]] : [] } } });
  }
  for (const location of ['/x', 'x', './x', '../x', '../../x', '?q=2', '#e', '//example.org/z', '//localhost/z', 'http://example.com/a', 'https://127.0.0.1/', 'https://[::1]/', 'http://localhost/', 'ftp://example.com/', 'file:///a',
    'data:text/plain,hi', 'https://user:pw@example.org/', 'x y', 'a:b', 'https://EXAMPLE.org:443/q', '\\\\example.org\\z', '/\\localhost/z', 'x/./y/../z', '//example.org']) {
    downloadCases.push({ kind: 'download', mode: 'fetch', url: start, max: 4, script: baseScript, scripts: { [start]: hop(location) } });
  }
  for (const last of [9, 10, 11, 12]) {
    const scripts = Object.fromEntries(Array.from({ length: last }, (_, i) => [`https://example.com/${i}`, hop(`/${i + 1}`)]));
    downloadCases.push({ kind: 'download', mode: 'fetch', url: 'https://example.com/0', script: baseScript, scripts });
  }
  // The second relative location counts from the second address.
  for (const last of ['x', '/x', '?q', '../x']) downloadCases.push({ kind: 'download', mode: 'fetch', url: start, script: baseScript,
    scripts: { [start]: hop('https://example.org/dir/sub/n'), 'https://example.org/dir/sub/n': hop(last) } });
  for (const chunks of [[[1], [2, 3], [4]], [[1, 2, 3], [4, 5]], [[], [1], []]]) for (const max of [undefined, 3, 4]) {
    downloadCases.push({ kind: 'download', mode: 'fetch', url: start, max, script: { ...baseScript, chunks } });
  }
  // Text that is no address.
  for (const url of ['', 'example.com/a', '/a', 'http://', 'https://', 'http://[::1', 'https://a b/', 'http://%zz/', 'http://1.2.3.4.5:99999/']) {
    downloadCases.push({ kind: 'download', mode: 'fetch', text: true, url, script: baseScript });
  }
  downloadCases.push({ kind: 'download', mode: 'fetch', url: start, max: 2, script: baseScript, scripts: { [start]: hop('/big') } });
  downloadCases.push({ kind: 'download', mode: 'fetch', url: start, script: { ...baseScript, status: 404, statusText: 'Missing' }, scripts: { [start]: hop('/gone') } });
  downloadCases.push({ kind: 'download', mode: 'fetch', url: 'http://example.com/a', script: baseScript, scripts: { 'http://example.com/a': hop('https://example.com/a'), 'https://example.com/a': hop('http://example.com/a') } });
  downloadCases.push({ kind: 'download', mode: 'many', script: baseScript, scripts: {}, requests: [{ url: 'http://127.0.0.1/a', supported: true }, { url: 'https://example.com/ok' }, { url: 'http://127.0.0.1/a' }, { url: 'http://localhost/' }] });
  const manyBase = {
    kind: 'download', mode: 'many', max: 8,
    scripts: {
      'https://example.com/a': baseScript,
      'https://example.com/b': { ...baseScript, mime: 'text/plain', chunks: [[65]] },
    },
  };
  downloadCases.push({ ...manyBase, requests: [
    { url: 'https://example.com/a' },
    { url: 'https://example.com/b' },
    { url: 'https://example.com/a', supported: true },
  ] });
  downloadCases.push({ ...manyBase, scripts: {
    'https://example.com/a': { ...baseScript, status: 404, statusText: 'Missing', chunks: [] },
    'https://example.com/b': { ...baseScript, mime: 'text/plain', chunks: [[65]] },
    'https://example.com/c': baseScript,
  }, requests: [
    { url: 'https://example.com/a' },
    { url: 'https://example.com/b' },
    { url: 'https://example.com/c' },
  ] });
  downloadCases.push({ ...manyBase, scripts: {
    'https://example.com/a': baseScript,
    'https://example.com/b': { ...baseScript, status: 500, statusText: 'Fail', chunks: [] },
    'https://example.com/c': baseScript,
  }, requests: [
    { url: 'https://example.com/a' },
    { url: 'https://example.com/b' },
    { url: 'https://example.com/c' },
    { url: 'https://example.com/a', supported: true },
  ] });
  downloadCases.push({ ...manyBase, requests: [] });
  downloadCases.push({ ...manyBase, requests: [{ url: 'https://example.com/a', supported: true }] });
  downloadCases.push({ ...manyBase, scripts: {
    'https://example.com/pass': baseScript,
  }, requests: [
    { url: 'https://example.com/a', supported: true },
    { url: 'https://example.com/pass' },
  ] });

  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compareAsync('provider-gap', uploadCases, runUploadGap, normalizeUploadTrace);
    await compareAsync('provider-gap', downloadCases, runDownloadGap, normalizeUploadTrace);
  } finally {
    if (old === undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS = old;
  }
}
