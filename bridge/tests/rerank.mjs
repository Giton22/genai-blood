import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {rerank} from 'ai';
import {createCohere} from '@ai-sdk/cohere';
import {normalize} from './adapter-trace.mjs';

async function reference(input) {
  const trace=['rerank'];
  input.replies=[];
  const model=createCohere({apiKey:'synthetic',fetch:async(url,init)=>{
    const sent=JSON.parse(init.body),attempt=input.replies.length;
    trace.push(['post',{url,headers:Object.fromEntries(new Headers(init.headers)),body:sent}]);
    const status=attempt<input.failures?429:200;
    const body=JSON.stringify(status===429?{message:'busy',ignored:true}:input.reply);
    const reply={sent,attempt,body,status,statusText:status===429?'Busy':'OK',
      headers:{'content-type':'application/json','x-trace':'rank','retry-after-ms':'1'}};
    input.replies.push(reply);
    if(status===429 && attempt<input.maxRetries) trace.push(['wait',1]);
    return new Response(body,reply);
  }}).reranking('rerank-v4.0-pro');
  const log=name=>event=>trace.push([name,event]);
  try {
    const result=await rerank({...input,model,onStart:log('onStart'),onEnd:log('onEnd'),
      telemetry:{integrations:{onRerankStart:log('onRerankStart'),onRerankEnd:log('onRerankEnd'),onError:log('onError')}}});
    trace.push(['result',result],['rerankedDocuments',result.rerankedDocuments]);
  } catch (error) {
    const details={name:error.name,...error,message:error.message};
    if(error.name==='AI_RetryError') {
      details.errors=error.errors.map(e=>({...e,message:e.message}));
      details.lastError={...error.lastError,message:error.lastError.message};
    }
    trace.push(['error',details]);
  }
  return JSON.parse(JSON.stringify(trace));
}

export async function compareRerank(cwd,runner) {
  const cases=[];
  const rich={id:'r',extra:'raw',results:[
    {index:1,relevance_score:0.91,relevant_spans:[{start:1,end:3,score:0.8,unused:true}]},
    {index:0,relevance_score:0.75,relevant_spans:null},{index:1,relevance_score:0.1},
  ]};
  const options={maxTokensPerDoc:500,priority:3,relevantSpans:{threshold:0.55,maxSpans:2,ignored:true}};
  for (const documents of [[],['text','中'],[{name:'a',v:[true,null]},{name:'雪',line:'a\n"b"'}]]) {
    for(const settings of [undefined,{},options,{relevantSpans:{}}]) {
      const providerOptions=settings?{cohere:settings}:undefined;
      const add=extra=>cases.push({documents,query:'find',maxRetries:1,providerOptions,reply:rich,...extra});
      add({});
      add({topN:2,headers:{'X-Mode':' request ','User-Agent':'app'},runtimeContext:{work:'task'}});
      add({topN:0,reply:{results:[],id:null}});
      if(documents.length) {
        add({reply:{results:[{index:3,relevance_score:0.4}]}});
        add({reply:{results:[{index:-0.5,relevance_score:0.4}]}});
        add({failures:1,maxRetries:0});
        add({failures:1});
        add({failures:2});
      }
    }
  }
  const expected=[];
  const old=globalThis.AI_SDK_LOG_WARNINGS,DateImpl=globalThis.Date;
  try {
    globalThis.Date=class extends DateImpl { constructor(...args){ super(...(args.length?args:[0])); } };
    globalThis.AI_SDK_LOG_WARNINGS=false;
    for(const row of cases) expected.push(await reference(row));
  } finally { globalThis.AI_SDK_LOG_WARNINGS=old; globalThis.Date=DateImpl; }
  const result=execFileSync(runner,['native','provider-rerank'],{cwd,input:JSON.stringify(cases),
    encoding:'utf8',timeout:45000,maxBuffer:16*1024*1024});
  const actual=result.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(actual.length,cases.length);
  for(let i=0;i<cases.length;i++) assert.deepEqual(normalize(actual[i]),normalize(expected[i]),'Cohere reranking '+i);
  console.log('Matched',cases.length,'native Cohere reranking fixtures');
}
