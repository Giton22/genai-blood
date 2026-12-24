import * as ai from 'ai';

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
}
