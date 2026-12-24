import * as ai from 'ai';

const types = ['AISDKError', 'LoadAPIKeyError', 'LoadSettingError', 'NoSuchModelError', 'NoSuchProviderError',
  'UnsupportedModelVersionError', 'TooManyEmbeddingValuesForCallError', 'InvalidArgumentError'];

function construct(input) {
  const cause = input.exception ? new Error(input.exception.message) :
    input.nested !== undefined ? new ai.JSONParseError({text:'bad', cause:input.nested}) : input.cause;
  const error = new ai[input.class]({...input, cause});
  const fields = JSON.parse(JSON.stringify(error));
  const plain = {...fields, message:error.message};
  const checks = types.flatMap(key => [ai[key].isInstance(error), ai[key].isInstance(plain)]);
  return {error:plain, fields, text:String(error), checks, exact:error instanceof ai.UnsupportedModelVersionError};
}

const causes = [{}, {cause:null}, {cause:false}, {cause:{reason:'bad'}}, {cause:'bad'},
  {exception:{name:'Error', message:'broken'}}, {nested:'invalid'}];

export function testProviderErrors(compare) {
  const cases = [];
  for (const message of ['', 'bad key', '🌺\n"']) {
    for (const name of ['', 'Error', 'AI_NoSuchModelError']) for (const cause of causes) {
      cases.push({class:'AISDKError', name, message, ...cause});
    }
    for (const type of ['LoadAPIKeyError', 'LoadSettingError']) cases.push({class:type, message});
    cases.push({class:'InvalidArgumentError', message, parameter:'maxRetries', value:0});
  }
  for (const modelId of ['', 'a:b:c', '🌺 "']) {
    const provider = 'test';
    for (const modelType of ['languageModel','embeddingModel','imageModel','transcriptionModel','speechModel',
      'rerankingModel','videoModel','decisionModel','extractionModel','evaluationModel']) {
      for (const message of [undefined, '', 'overridden']) {
        for (const errorName of [undefined, '', 'Custom', 'AI_NoSuchProviderError']) {
          cases.push({class:'NoSuchModelError', modelId, modelType, message, errorName});
        }
        for (const availableProviders of [[], ['b','a'], ['a,1','a,1','']]) {
          cases.push({class:'NoSuchProviderError', modelId, modelType, providerId:'unknown', availableProviders, message});
        }
      }
    }
    for (const version of ['', 'v1', 'v4', 'v5']) {
      cases.push({class:'UnsupportedModelVersionError', provider, modelId, version});
    }
    for (const values of [[], ['x','y'], [null, {text:'test'}, false, [1,2]]]) {
      for (const maxEmbeddingsPerCall of [0,1,1000]) {
        cases.push({class:'TooManyEmbeddingValuesForCallError', provider, modelId, values, maxEmbeddingsPerCall});
      }
    }
  }
  compare('provider-error', cases, construct);
}
