import * as ai from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

const types = ['NoSuchToolError','JSONParseError','InvalidToolInputError','ToolCallRepairError','ToolChoiceViolationError','TypeValidationError'];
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
  if (input.previous) {
    const {value,context,previous,same} = input;
    const original = new ai.TypeValidationError({value:same ? value : structuredClone(previous.value),cause,context:previous.context});
    return serialize(ai.TypeValidationError.wrap({value,context,cause:original}));
  }
  if (input.wrap) return serialize(ai.TypeValidationError.wrap({...input,cause}));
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

  const validation = [];
  const contexts = [undefined,{}, {field:''},{field:'input'}, {entityName:'work'}, {entityId:'id'},
    {field:'input',entityName:'work',entityId:'id'}, {field:'input',entityName:'work',entityId:'id',extra:true}];
  for (const value of [null,false,42,'你好',[],{bad:true}]) for (const context of contexts) {
    const test = {type:'TypeValidationError',value,context};
    for (const cause of [{},{cause:'invalid'},{cause:null},{cause:{kind:'invalid'}},{nested:'bad'},
      {exception:{name:'RangeError',message:'out of bounds'}}]) {
      for (const wrap of [true,false]) validation.push({...test,...cause,wrap});
    }
    for (const previousContext of contexts) {
      for (const same of [true,false]) validation.push({...test,cause:'bad',same,previous:{value,context:previousContext}});
      validation.push({...test,cause:'bad',previous:{value:'different',context:previousContext}});
    }
  }
  compare('tool-error',validation,construct);

  const actual = [];
  for (const toolChoice of choices) for (const finishReason of ['stop','length','error','content-filter','tool-calls','interrupted','other']) {
    for (const content of [[text],[{type:'reasoning',text:'think'},text],[call('work','id')],[call('other','id')],
      [call('other','1'),call('work','2')],[text,call('work','1'),call('other','2')]]) {
      actual.push({type:types[4],toolChoice,finishReason,content});
    }
  }
  await compareAsync('tool-error',actual,actualChoice);

  const {parseJSON} = await import('@ai-sdk/provider-utils');
  const syntax = new Set(["{","[","{\"a\":","{\"a\":42,","{\"a\":7","{\"a\"","[1","[]x","-","00","-00","-s","1.","1e","1e+","1..","\"test","\"a\\","\"\\w\"","\"\\uQQQQ\"","\"foo\n\"","[2,]","NaN","undefined","Infinity","[object Object]","true ","falsey","nul"," n ","not valid json abcdefghijklmnopqrstuvwxyz","{\"somethinglong\": what}","[\"a\",   invalid]","{\"a\":   }","[{}[1]]","{\"🌺\":t]","{\"a\":true, }","{ 1","{\"a\": {\"b\":20} ","[1,","[ 1,}","{\"a\": [1 2]}","  a","  n","[01]"]);
  const valid = ['true','false','null','"line\\n🌺"', '-12.314e+42', '["ok",{"nested":true}]','{"a":1,"b":2}'];
  for (const text of valid) {
    for (let i=0;i<text.length;i++) {
      if (text.charCodeAt(i)>=0xdc00 && text.charCodeAt(i)<=0xdfff) continue;
      syntax.add(text.slice(0,i));
    }
  }
  for (const prefix of ['', ' \r\n', '[0,', '{"a":', '{"🌺":\r\n\t']) {
    for (const value of ['not json','falsey','true','"bad\\u123q"','1..','-e','1e-','[1,]',']','}', '0x10','01','{bad}','{"k":true','{"k":42,}', 'false','null']) {
      syntax.add(prefix+value);
    }
  }
  syntax.add('{"__proto__":{}}');
  syntax.add('{"ok":[{"constructor":{"prototype":false}}]}');
  await compareAsync('tool-error',[...syntax],async text=>{
    try { return await parseJSON({text}); }
    catch (error) {
      if (!ai.JSONParseError.isInstance(error)) throw error;
      return {...error,message:error.message};
    }
  });
}
