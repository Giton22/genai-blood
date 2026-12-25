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
    if('version' in input)model.specificationVersion=input.version;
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
  const reply={ranking:[{index:0,relevanceScore:1},{index:1,relevanceScore:0.2}]};
  for(const settings of [
    {providerOptions:null},{runtimeContext:null},{headers:null},
    {providerOptions:null,runtimeContext:null,headers:null},{topN:null},
    {topN:1.5},{topN:-0.5},{topN:'2'},{maxRetries:null},
    {documents:[],maxRetries:-1},{documents:[],maxRetries:0.2},
    {reply:{...reply,providerMetadata:null}},{reply:{...reply,providerMetadata:{}}},
    {reply:{...reply,warnings:null}},{reply:{ranking:[],providerMetadata:null}},
    {documents:[],reply:{ranking:[],providerMetadata:null}},
  ]) cases.push({documents:['a','b','c'],query:'q',reply,...settings});
  for(const index of [[],[1,2],{},true,false,{a:1},2.0,1e21]) cases.push({documents:['a','b','c'],query:'q',
    reply:{ranking:[{index,relevanceScore:1}]}});
  for(const documents of [['a',{x:1}],[{x:1},'a'],[1,2],[null,{x:1}],[true,false],[[],{}],['a',null]])
    cases.push({documents,query:'q',reply:{ranking:documents.length?[{index:0,relevanceScore:0.5}]:[]}});
  for(const response of [{modelId:null},{modelId:5},{id:null},{id:0},{timestamp:null},{timestamp:0},
    {timestamp:'2020-01-01T00:00:00.000Z'},{headers:null},{headers:{}},{body:null},{body:false}])
    cases.push({documents:['a','b','c'],query:'q',reply:{...reply,response}});
  for(const version of ['v1','v2','v3','v4','v5',''])for(const settings of [{},{documents:[]},{maxRetries:-1}])
    cases.push({documents:['a','b','c'],query:'q',reply,version,...settings});
  for(const failures of [1,2])for(const maxRetries of [1,2,3])
    cases.push({documents:['a'],query:'q',reply:{ranking:[{index:5,relevanceScore:1}]},failures,maxRetries});
  const old=globalThis.AI_SDK_LOG_WARNINGS, DateImpl=globalThis.Date;
  try {
    globalThis.Date=class extends DateImpl { constructor(...args){ super(...(args.length?args:[0])); } };
    globalThis.AI_SDK_LOG_WARNINGS=false;
    await compare('rerank',cases,reference,normalize);
  } finally { globalThis.AI_SDK_LOG_WARNINGS=old; globalThis.Date=DateImpl; }
}
