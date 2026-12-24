import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

const types = ['AISDKError', 'LoadAPIKeyError', 'LoadSettingError', 'NoSuchModelError', 'NoSuchProviderError',
  'UnsupportedModelVersionError', 'TooManyEmbeddingValuesForCallError', 'InvalidArgumentError',
  'InvalidDataContentError', 'InvalidPromptError', 'InvalidMessageRoleError', 'InvalidStreamPartError', 'InvalidResponseDataError', 'DownloadError',
  'Experimental_DecisionRefusalError','Experimental_ExtractionRefusalError','Experimental_DecisionUnsupportedQuestionTypeError',
  'Experimental_EvaluationUnsupportedQuestionTypeError','Experimental_ExtractionUnsupportedFieldTypeError'];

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
  const failures = [];
  for (const message of [undefined, '', 'overridden']) {
    for (const data of ['', 'a"\nb🌺', null, false, 1, [], ['x', false, null], {z:1,a:2}, {type:'finish', finishReason:'stop'}]) {
      failures.push({class:'InvalidResponseDataError', message, data});
      if (message !== undefined) failures.push({class:'InvalidStreamPartError', message, chunk:data});
      for (const cause of causes) {
        failures.push({class:'InvalidDataContentError', message, content:data, ...cause});
        if (message !== undefined) failures.push({class:'InvalidPromptError', message, prompt:data, ...cause});
      }
    }
    for (const role of ['system', 'developer', '', "a'b"]) failures.push({class:'InvalidMessageRoleError', message, role});
    for (const status of [{}, {statusCode:0}, {statusText:''}, {statusCode:404,statusText:'Not Found'}]) {
      for (const cause of [...causes, {cause:['error',null,[1,2],{code:0}]}]) {
        failures.push({class:'DownloadError', url:'https://example.invalid/', message, ...status, ...cause});
      }
    }
  }
  compare('provider-error', failures, construct);
  const answers=[];
  for(const provider of ['', 'demo', '🌺 "']) for(const message of [undefined, '', 'overridden']) {
    const common={provider,modelId:'m\n"1',message};
    for(const ids of [[],['one'],['b','a','b'],['"','\t\n🌺','\\','\u0001']]) {
      answers.push({...common,class:'Experimental_DecisionRefusalError',questionIds:ids},
        {...common,class:'Experimental_ExtractionRefusalError',fieldIds:ids});
    }
    for(const [id,type] of [['',''],['abc','score'],['x"\n','😀']]) {
      for(const category of ['Decision','Evaluation']) {
        answers.push({...common,class:'Experimental_'+category+'UnsupportedQuestionTypeError',questionId:id,questionType:type});
      }
      answers.push({...common,class:'Experimental_ExtractionUnsupportedFieldTypeError',fieldId:id,fieldType:type});
    }
  }
  compare('provider-error',answers,construct);
}

export async function testPromptChecks(compareAsync) {
  const cases = [];
  const user = {role:'user', content:'Hello'};
  const system = {role:'system', content:'Instructions'};
  const other = {role:'developer', content:'test'};
  const tool = {role:'tool', content:[]};
  for (const allowSystemInMessages of [false,true]) {
    for (const instructions of [undefined, 'Use examples', system]) {
      for (const messages of [[],[user],[system],[other],[system,user],[user,system],[other,system],
        [user,other],[tool,user],[user,{role:'assistant',content:'Done'}]]) {
        cases.push({messages, instructions, allowSystemInMessages});
        cases.push({prompt:messages, instructions, allowSystemInMessages});
      }
      cases.push({prompt:'', instructions, allowSystemInMessages});
    }
  }
  await compareAsync('prompt-check',cases, async input => {
    const dispatched = new Error('stop at model boundary');
    const model = new MockLanguageModelV4({doGenerate:async () => { throw dispatched; }});
    try {
      await ai.generateText({...input, model, maxRetries:0});
      throw Error('expected validation or dispatch');
    } catch (error) {
      if (error === dispatched) return true;
      if (!ai.InvalidPromptError.isInstance(error) && !ai.InvalidMessageRoleError.isInstance(error)) throw error;
      return {...error, message:error.message};
    }
  });
}
