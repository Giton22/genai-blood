import * as ai from 'ai';
import {convertArrayToReadableStream} from 'ai/test';

function inputData(data) {
  if(data.type==='data' && Array.isArray(data.data)) return {...data,data:Uint8Array.from(data.data)};
  if(data.type==='url') return {...data,url:new URL(data.url)};
  return data;
}

function normalize(_,value) {
  return value instanceof Uint8Array?Array.from(value):value;
}

async function run({mode,version,op,params,result}) {
  const mock={
    specificationVersion:version,provider:'raw',modelId:'actual',
    doGenerate:async body=>({...result,request:{body}}),
    doStream:async body=>({...result,stream:convertArrayToReadableStream(result.stream),request:{body}}),
  };
  const provider={specificationVersion:version,languageModel:()=>mock};
  const key=op==='text'?'doGenerate':'doStream';
  const hook={
    specificationVersion:'v4',
    [op==='text'?'wrapGenerate':'wrapStream']:async args=>{
      const response=await args[key]();
      let output=response;
      if(op==='stream') {
        const stream=[];
        for await(const part of response.stream) stream.push(part);
        output={...response,stream};
      }
      return {model:args.model.modelId,params:args.params,result:output};
    },
  };
  const options={languageModelMiddleware:hook};
  let wrapped;
  if(mode==='direct') wrapped=ai.wrapLanguageModel({model:mock,middleware:hook});
  else if(mode==='provider') wrapped=ai.wrapProvider({provider,...options}).languageModel('actual');
  else {
    let work=provider;
    if(mode==='alias') work=ai.customProvider({languageModels:{short:mock}});
    if(mode==='fallback') work=ai.customProvider({fallbackProvider:provider});
    if(mode==='default') work=ai.customProvider({languageModels:{short:'actual'}});
    const registry=ai.createProviderRegistry({work},options);
    const previous=globalThis.AI_SDK_DEFAULT_PROVIDER;
    try {
      if(mode==='default') globalThis.AI_SDK_DEFAULT_PROVIDER=provider;
      wrapped=registry.languageModel(mode==='alias'||mode==='default'?'work:short':'work:actual');
    } finally {
      if(previous===undefined) delete globalThis.AI_SDK_DEFAULT_PROVIDER;
      else globalThis.AI_SDK_DEFAULT_PROVIDER=previous;
    }
  }
  const input=structuredClone(params);
  for(const message of input.prompt) {
    if(message.role==='system') continue;
    for(const part of message.content) {
      if(part.type==='file') part.data=inputData(part.data);
      if(part.output?.type==='content') {
        for(const child of part.output.value) if(child.type==='file') child.data=inputData(child.data);
      }
    }
  }
  return JSON.parse(JSON.stringify(await wrapped[key](input),normalize));
}

const options={example:{a:1}};
const files=[{type:'data',data:'AAH/'},{type:'data',data:[0,1,255]},{type:'data',data:[]},
  {type:'url',url:'https://example.test/a?b=c'},{type:'reference',reference:{example:'file_1'}},
  {type:'text',text:'☃'}].map((data,index)=>({type:'file',data,mediaType:'application/octet-stream',
    ...(index%2?{}:{filename:'über.bin',providerOptions:options})}));
const text={type:'text',text:'ok'};
const tool=(type,value)=>({type:'tool-result',toolCallId:'a',toolName:'make',providerOptions:options,
  output:{type,value,providerOptions:options}});
const prompts=[
  [],
  [{role:'system',content:'policy',providerOptions:options},{role:'user',content:[text,...files],providerOptions:options}],
  [{role:'assistant',content:[...files,tool('content',[text,...files]),tool('json',{success:true})]}],
  [{role:'tool',content:[tool('content',[text,...files,{type:'image-url',url:'https://example.test/'}]),
    tool('error-text','failed'),tool('content',[])]}],
];

function response(version,op,index) {
  const file={type:'file',mediaType:'image/png',providerMetadata:options,
    data:version==='v4'?{type:'data',data:'AAE='}:'AAE='};
  const finishReason=version==='v2'?['unknown','stop','length','tool-calls','content-filter','error','other'][index]:
    {unified:'stop',raw:'complete'};
  const usage=version==='v2'?[{inputTokens:16,outputTokens:5,cachedInputTokens:7,reasoningTokens:2,totalTokens:21},
    {},{totalTokens:0,reasoningTokens:0,cachedInputTokens:0},{totalTokens:null},{inputTokens:11},{outputTokens:0},
    {inputTokens:0,outputTokens:0,cachedInputTokens:null,reasoningTokens:null}][index]:
    {inputTokens:{total:9},outputTokens:{total:4},raw:{id:'untouched'}};
  const common={response:{id:'response'},providerMetadata:options};
  if(op==='text') return {...common,content:[text,file,{type:'reasoning',text:'why'}],usage,finishReason,warnings:[]};
  return {...common,stream:[{type:'stream-start',warnings:[]},file,{type:'text-delta',id:'s',delta:'abc'},
    {type:'raw',rawValue:{data:1}},{type:'finish',usage,finishReason,providerMetadata:options}]};
}

export async function testVersions(compare) {
  const cases=[];
  for(const mode of ['direct','provider','registry','alias','fallback','default']) {
    for(const version of ['v2','v3','v4']) for(const op of ['text','stream']) {
      for(const prompt of prompts) for(let index=0;index<(version==='v2'?7:1);index++) {
        cases.push({mode,version,op,params:{prompt,maxOutputTokens:19,providerOptions:options},
          result:response(version,op,index)});
      }
    }
  }
  const previous=globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS=false;
    await compare('versions',cases,run);
  } finally {
    if(previous===undefined) delete globalThis.AI_SDK_LOG_WARNINGS;
    else globalThis.AI_SDK_LOG_WARNINGS=previous;
  }
}
