import assert from 'node:assert/strict';
import {rerank,APICallError} from 'ai';
import {MockRerankingModelV4} from 'ai/test';
import {diagnostic,withRetryClock} from './retry.mjs';

async function reference(input) {
  return withRetryClock(0,async timers=>{
    const trace=['rerank'];
    const record = key=>event=>{
      for (const ms of timers.splice(0)) trace.push(['wait',ms]);
      trace.push([key,event]);
    };
    let attempts=0;
    const model=new MockRerankingModelV4({doRerank:async call=>{
      record('call')(call);
      if (attempts++ < input.failures) throw new APICallError({
        message:'busy',url:'mock',requestBodyValues:{},statusCode:429,responseHeaders:{'retry-after-ms':'17'},
      });
      return input.reply;
    }});
    try {
      const result=await rerank({...input,model,onStart:record('onStart'),onEnd:record('onEnd'),
        telemetry:{integrations:{onRerankStart:record('onRerankStart'),onRerankEnd:record('onRerankEnd'),onError:record('onError')}}});
      trace.push(['result',result],['rerankedDocuments',result.rerankedDocuments]);
    } catch (error) { trace.push(['error',{name:error.name,...diagnostic(error)}]); }
    return trace;
  });
}

function normalize(trace) {
  let id;
  for (const [,event] of trace.slice(1)) if (event.callId) {
    id??=event.callId;
    assert.match(id,/^call-[A-Za-z0-9]{24}$/);
    assert.equal(event.callId,id);
    event.callId='same';
  }
  return trace;
}

export async function testRerank(compare) {
  const cases=[];
  const rich={headers:{'X-Mode':'  demo  ','User-Agent':'app'},runtimeContext:{trace:'job'},
    providerOptions:{mock:{a:42}},topN:2};
  for (const documents of [[],['abc'],['a','b','中'],[{name:'🙂',x:[true]},{}]]) {
    const last=documents.length-1;
    const replies=[{ranking:[]},{ranking:[{index:last,relevanceScore:0.77},{index:0,relevanceScore:0.1},{index:last,relevanceScore:0}]},
      {ranking:[{index:0,relevanceScore:0.123}],warnings:[{type:'other',message:'warn'}],providerMetadata:{mock:{seen:1}},
        response:{id:'r',modelId:'selected',headers:{x:'ok'},body:{version:2},timestamp:new Date(100123),extra:1}}];
    for (const reply of replies) for (const options of [{},rich,{topN:0},{topN:100},{topN:-1},
      {failures:2},{failures:3},{failures:1,maxRetries:0}]) cases.push({documents,query:'q',reply,...options});
  }
  for(const index of [-1,0.2,3,200,'1',undefined,null]) cases.push({documents:['a','b','c'],query:'q',
    reply:{ranking:[{index:0,relevanceScore:1},{index,relevanceScore:0.1}]}});
  for(const maxRetries of [-1,0.2]) cases.push({documents:['a'],query:'x',maxRetries});
  const old=globalThis.AI_SDK_LOG_WARNINGS, DateImpl=globalThis.Date;
  try {
    globalThis.Date=class extends DateImpl { constructor(...args){ super(...(args.length?args:[0])); } };
    globalThis.AI_SDK_LOG_WARNINGS=false;
    await compare('rerank',cases,reference,normalize);
  } finally { globalThis.AI_SDK_LOG_WARNINGS=old; globalThis.Date=DateImpl; }
}
