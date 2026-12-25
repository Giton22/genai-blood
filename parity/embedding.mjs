import assert from 'node:assert/strict';
import {embed, embedMany, APICallError} from 'ai';
import {MockEmbeddingModelV4} from 'ai/test';
import {EXPERIMENTAL_EMBEDDING_MODEL_PROVIDER_OPTIONS_TRANSFORMER as transformKey} from '@ai-sdk/provider-utils';
import {diagnostic,withRetryClock} from './retry.mjs';

async function reference(input) {
  return withRetryClock(0,async timers=>{
    const trace = ['embed'];
    const record = (key,event) => {
      if (!input.parallel) {
        for (const ms of timers.splice(0)) trace.push(['wait',ms]);
        trace.push([key,event]);
      }
    };
    let attempts = 0;
    const model = new MockEmbeddingModelV4({
      maxEmbeddingsPerCall:input.count??null,maxInputBytesPerCall:input.bytes,supportsParallelCalls:!!input.parallel,
      doEmbed:async call=>{
        record('call',call);
        if (attempts++ < input.failures) throw new APICallError({
          message:'busy',url:'mock',requestBodyValues:{},statusCode:429,responseHeaders:{'retry-after-ms':'17'},
        });
        const embeddings = input.missing ? [] : call.values.map(v=>[Buffer.byteLength(v),-0.5]);
        if (input.extra) embeddings.push([42]);
        const first = call.values[0];
        const at = input.values?.indexOf(first) ?? 0;
        const tokens = input.counts ? input.counts[at] : call.values.reduce((n,v)=>n+Buffer.byteLength(v),0);
        if (input.vector) embeddings.fill(input.vector);
        if (input.metas) return {embeddings,usage:{tokens},providerMetadata:input.metas[at],warnings:input.warns?.[at],response:{body:{at}}};
        const providerMetadata = input.metaNull ? null
          : input.rich ? {mock:{latest:first,[first]:true,nested:{[first]:true}}} : undefined;
        const response = input.responseNull ? null : input.rich ? call : undefined;
        return {embeddings,usage:input.unknown?undefined:{tokens},providerMetadata,response,...(input.rich ? {
          warnings:[{type:'other',message:first}],
        } : {})};
      },
    });
    if ('version' in input) model.specificationVersion = input.version;
    if (input.transform) model[transformKey] = ({providerOptions,values,startIndex,endIndex})=>{
      const result = {source:providerOptions??null,start:startIndex,end:endIndex,length:values.length};
      record('transform',result);
      return result;
    };
    const handler = key=>event=>record(key,event);
    try {
      const result = await ('value' in input?embed:embedMany)({...input,model,
        onStart:handler('onStart'),onEnd:handler('onEnd'),
        telemetry:{integrations:{onEmbedStart:handler('onEmbedStart'),onEmbedEnd:handler('onEmbedEnd'),onError:handler('onError')}}});
      trace.push(['result',result]);
    } catch (error) { trace.push(['error',{name:error.name,...diagnostic(error)}]); }
    return trace;
  });
}

function normalize(trace) {
  const ids = new Map();
  for (const [,event] of trace.slice(1)) {
    for (const field of ['callId','embedCallId']) if (event[field]) {
      const id = event[field];
      assert.match(id,/^call-[A-Za-z0-9]{24}$/);
      if (!ids.has(id)) ids.set(id,ids.size);
      event[field]=ids.get(id);
    }
  }
  return trace;
}

export async function testEmbeddings(compare) {
  const cases = [];
  const options = {dimensions:3,headers:{'X-Mode':'  demo  ','User-Agent':'app'},runtimeContext:{trace:'job'},
    providerOptions:{mock:{a:42}},rich:true};
  for (const value of ['','hé','🧊']) for (const settings of [{},options,{unknown:true},{missing:true},{extra:true},{failures:2},{failures:3}])
    cases.push({value,...settings});
  for (const values of [[],[''],['a','b','中','🙂','longer than a batch','','z'],['中','a','🙂'],['longer than a batch']]) {
    for (const count of [undefined,1,3,200]) for (const bytes of [undefined,1,4,8]) {
      for (const settings of [{},{...options,transform:true},{unknown:true,rich:true,transform:true}])
        cases.push({values,count,bytes,...settings});
      for (const maxParallelCalls of [undefined,-1,0,1,2,7])
        cases.push({values,count,bytes,parallel:true,maxParallelCalls,...options,transform:true});
    }
  }
  for (const dimensions of [0,null,-1,1.5,'1',true,1,1000]) {
    cases.push({value:'x',dimensions},{values:['x'],dimensions});
  }
  for (const settings of [{count:0},{bytes:0},{maxRetries:-1},{maxRetries:0.1},{maxParallelCalls:0},
    {missing:true},{extra:true},{failures:1,maxRetries:0},{failures:2,maxRetries:1},{failures:2}]) {
    cases.push({values:['x','y'],...settings},{values:['z'],count:2,transform:true,...settings});
  }
  for (const dimensions of [9007199254740992,1e19,1e21,Number.MAX_VALUE]) {
    cases.push({value:'x',dimensions},{values:['x'],dimensions});
  }
  for (const settings of [
    {providerOptions:null},{runtimeContext:null},{headers:null},
    {providerOptions:null,runtimeContext:null,headers:null},{maxRetries:null},
  ]) {
    cases.push({value:'x',...settings});
    cases.push({values:['a','b'],count:1,...settings,transform:true});
  }
  for (const headers of [{},{'x-a':'1','X-A':'2'},{a:'',b:null}]) {
    cases.push({value:'x',headers});
    cases.push({values:['a','b'],count:1,headers,transform:true});
  }
  for (const maxParallelCalls of [null,0.1,1.5,-0.5,'2',2,9007199254740992]) {
    cases.push({values:['a','b','c'],count:1,parallel:true,maxParallelCalls,transform:true,rich:true});
  }
  for (const settings of [{metaNull:true},{responseNull:true},{metaNull:true,responseNull:true},
    {metaNull:true,rich:true},{responseNull:true,rich:true}]) {
    cases.push({value:'x',...settings});
    cases.push({values:['a','b'],count:1,transform:true,...settings});
    cases.push({values:['a','b'],...settings});
  }
  const metas = [
    [{a:{x:1}},{b:{y:1}},{a:{x:2,z:1}}], [undefined,{a:{x:1}},undefined], [{},{a:{x:1}},{}], [{},{},{}], [{a:{}},{a:{x:null}},{a:{}}],
    [{a:{n:{p:1}}},{a:{n:{q:1}}},{a:{n:[1]}}], [null,{a:{x:1}},null], [{b:{x:1},a:{x:1}},{a:{y:1}},{c:{x:1}}], [{constructor:{x:1}},{constructor:{y:1}},{toString:{x:1}}],
    [{a:null},{a:{x:1}},{a:null}], [{a:{x:1}},{a:null},undefined],
  ];
  const warning = message=>[{type:'other',message}];
  for (const row of metas) for (const count of [1,undefined]) for (const parallel of [false,true]) {
    cases.push({values:['a','b','c'],count,parallel,metas:row,absent:row.map(meta=>meta===undefined),warns:[warning('1'),undefined,warning('3')]});
  }
  for (const row of metas) cases.push({value:'x',metas:row,absent:row.map(meta=>meta===undefined)});
  for (const vector of [[],[0],[1e21,1e-7,0.1,-1.5],[9007199254740993,5e-324],[0.30000000000000004,123456789.125]]) {
    cases.push({value:'x',vector},{values:['a','b'],vector},{values:['a','b'],count:1,vector});
  }
  // Token counts are numbers. Every call adds its own, also when it is a fraction or below zero.
  for (const counts of [[1.5,2,3],[0.1,0.2,0.3],[0.5,0.5,1],[2,0.25,4],[-1,3,0.5],[1e21,1,1],[1e-7,0,0],[9007199254740991,1.5,0]]) {
    cases.push({value:'x',counts});
    for (const settings of [{},{count:1},{count:2},{count:1,parallel:true}]) cases.push({values:['a','b','c'],counts,...settings});
  }
  for (const version of ['v1','v2','v3','v4','v5','']) for (const settings of [{},{dimensions:0},{maxRetries:-1}]) {
    cases.push({value:'x',version,...settings},{values:['a','b'],count:1,version,...settings});
  }
  // A reply without an embedding fails inside the retries, so an earlier attempt changes the error.
  for (const settings of [{missing:true},{extra:true}]) for (const failures of [1,2]) for (const maxRetries of [1,2,3]) {
    cases.push({value:'x',failures,maxRetries,...settings},{values:['a','b'],count:1,failures,maxRetries,...settings},
      {values:['a','b'],failures,maxRetries,...settings});
  }
  const old = globalThis.AI_SDK_LOG_WARNINGS;
  try {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    await compare('embedding',cases,reference,normalize);
  } finally { globalThis.AI_SDK_LOG_WARNINGS = old; }
}
