import * as ai from 'ai';

const types = ['EmptyResponseBodyError','NoContentGeneratedError','NoOutputGeneratedError','NoObjectGeneratedError',
  'NoImageGeneratedError','NoVideoGeneratedError','NoSpeechGeneratedError','NoTranscriptGeneratedError','NoTranslationGeneratedError','APICallError','StreamProviderError','UnsupportedFunctionalityError','NoSuchProviderReferenceError'];

function construct(input) {
  const cause = input.exception ? new Error(input.exception.message) :
    input.nested !== undefined ? new ai.JSONParseError({text:'bad',cause:input.nested}) : input.cause;
  const error = new ai[input.class]({...input,cause});
  const plain = JSON.parse(JSON.stringify({...error,message:error.message}));
  const checks = types.flatMap(key=>[ai[key].isInstance(error),ai[key].isInstance(plain)]);
  const legacy = ai.NoVideoGeneratedError.isNoVideoGeneratedError(error);
  const out = {error:plain,text:error.toString(),checks,legacy};
  if (input.class==='NoVideoGeneratedError') {
    error.stack = input.stack;
    out.json = JSON.parse(JSON.stringify(error));
  }
  return out;
}

export function testResponseErrors(compare) {
  const response = {id:'r',modelId:'fixture',timestamp:'2026-01-01T00:00:00.000Z',headers:{content:'demo'}};
  const contexts = [{},{responses:[],calls:[],text:'',usage:{},stack:'fixture stack'},
    {calls:[{request:{body:'example'},response}],responses:[response,response],response,
      text:'bad',usage:{inputTokens:9,outputTokens:4},finishReason:'stop',stack:'stack with 🌺'},
    {response,responses:[response],finishReason:'length',text:'{"incomplete":'}];
  const cases = [];
  for (const type of types.slice(0,9)) for (const context of contexts) for (const message of [undefined,'','custom message']) {
    for (const cause of [{},{cause:'failed'},{cause:null},{cause:false},{cause:{code:409}},
      {exception:{name:'Error',message:'bad'}},{nested:'bad input'}]) {
      cases.push({class:type,message,...cause,...context});
    }
  }
  compare('response-error',cases,construct);
  const retry = [];
  for (const type of types.slice(9,11)) for (const statusCode of [undefined,0,200,400,408,409,429,499,500,502,600]) {
    for (const isRetryable of [undefined,false,true]) for (const message of ['','bad']) {
      for (const cause of [{},{cause:null},{cause:{error:true}},{exception:{name:'Error',message:'bad'}},{nested:'bad'}]) {
        for (const fields of [{},{type:'quota',data:{limit:3},code:'busy',responseBody:'text',responseHeaders:{'retry-after':'2'}},
          {type:'limit',code:0,data:false,requestBodyValues:{inputs:[1]}}]) {
          retry.push({class:type,message,url:'https://fixture.invalid',statusCode,isRetryable,...cause,...fields});
        }
      }
    }
  }
  compare('response-error',retry,construct);
  const files = [];
  for (const type of types.slice(11)) for (const message of [undefined,'','custom']) {
    for (const provider of ['demo','', 'provider 🌺', "a'b"]) for (const reference of [{},{a:'id'}, {z:'id',b:'other'}]) {
      files.push({class:type,provider,reference,functionality:provider,message});
    }
  }
  compare('response-error',files,construct);
}
