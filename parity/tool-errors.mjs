import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

const types = ['NoSuchToolError','JSONParseError','InvalidToolInputError','ToolCallRepairError','ToolChoiceViolationError'];
function serialize(error) {
  const plain = JSON.parse(JSON.stringify({...error,message:error.message}));
  const checks = types.flatMap(key=>[ai[key].isInstance(error),ai[key].isInstance(plain)]);
  return {error:plain,text:error.toString(),checks};
}

function construct(input) {
  const {type,text,toolName,exception,nested,message} = input;
  const cause = input.custom ? Object.assign(new Error(),input.custom) :
    exception ? (exception.name==='RangeError' ? new RangeError(exception.message) : new Error(exception.message)) :
    nested!==undefined ? new ai.JSONParseError({text:'bad',cause:nested}) : input.cause;
  const originalError = nested!==undefined ? new ai.InvalidToolInputError({toolName,toolInput:text,cause}) :
    new ai.NoSuchToolError({toolName,availableTools:['work']});
  return serialize(new ai[type]({...input,cause,originalError,toolInput:text,provider:'host',modelId:'model',message}));
}

const call = (toolName,toolCallId)=>({type:'tool-call',toolName,toolCallId,input:'{}'});
const text = {type:'text',text:'Hi'};
const choices = [{type:'auto'},{type:'required'},{type:'none'},{type:'tool',toolName:'work'}];
async function actualChoice({toolChoice,content,finishReason}) {
  const model = new MockLanguageModelV4({provider:'host',modelId:'model',doGenerate:async()=>({
    content,finishReason:{unified:finishReason,raw:finishReason},usage:{inputTokens:{},outputTokens:{}},warnings:[],
  })});
  const tool = ai.tool({inputSchema:ai.jsonSchema({type:'object'})});
  try {
    await ai.generateText({model,prompt:'Hi',tools:{work:tool,other:tool},toolChoice:toolChoice.type==='tool'?toolChoice:toolChoice.type});
    return null;
  } catch (error) {
    if (!ai.ToolChoiceViolationError.isInstance(error)) throw error;
    return serialize(error);
  }
}

export async function testToolErrors(compare,compareAsync) {
  const cases = [];
  for (const toolName of ['','work',"can't\nwork",'中文','constructor']) for (const message of [undefined,'','custom']) {
    for (const availableTools of [undefined,[],['one'],['one','two']]) {
      cases.push({type:types[0],toolName,availableTools,message});
    }
    for (const original of [{},{cause:'failed'},{cause:null},{cause:false},{cause:{id:5}},
      {cause:[1,2]},{exception:{name:'Error',message:'bad'}},{exception:{name:'RangeError',message:''}},
      {custom:{name:'',message:'problem'}},{custom:{name:'Error',message:'bad',code:5}},{nested:'reason'}]) {
      for (const type of types.slice(1,4)) cases.push({type,toolName,text:'{"x":\n',message,...original});
    }
    for (const toolChoice of choices.slice(1)) {
      cases.push({type:types[4],toolChoice,message,finishReason:'stop',content:toolChoice.type==='none'?[call('work','id')]:[text]});
    }
  }
  compare('tool-error',cases,construct);

  const actual = [];
  for (const toolChoice of choices) for (const finishReason of ['stop','length','error','content-filter','tool-calls','interrupted','other']) {
    for (const content of [[text],[{type:'reasoning',text:'think'},text],[call('work','id')],[call('other','id')],
      [call('other','1'),call('work','2')],[text,call('work','1'),call('other','2')]]) {
      actual.push({type:types[4],toolChoice,finishReason,content});
    }
  }
  await compareAsync('tool-error',actual,actualChoice);
}
