import {generateText} from 'ai';
import {createOpenAI} from '@ai-sdk/openai';
import {createOpenAICompatible} from '@ai-sdk/openai-compatible';
import {createAnthropic} from '@ai-sdk/anthropic';
import {createGoogleGenerativeAI} from '@ai-sdk/google';
import {withRetryClock, diagnostic} from './retry.mjs';
import fixtures from './fixtures.json' with {type:'json'};

export function fixtureModel(provider, id, fetch, compatible) {
  const options = {apiKey:'synthetic',fetch};
  switch (provider) {
    case 'chat': return createOpenAI(options).chat(id);
    case 'compatible': return createOpenAICompatible({...options,name:'test',baseURL:'https://example.invalid/v1',...compatible})(id);
    case 'responses': return createOpenAI(options)(id);
    case 'anthropic': return createAnthropic(options)(id);
    case 'gemini': return createGoogleGenerativeAI(options)(id);
  }
  throw Error(provider);
}

async function generate({provider,id,attempts,now,maxRetries,maxOutputTokens}) {
  return withRetryClock(now, async delays => {
    const trace = ['http'];
    let index = 0;
    const model = fixtureModel(provider,id,async (url, init) => {
      for (const ms of delays.splice(0)) trace.push(['wait',Math.trunc(ms)]);
      trace.push(['post',{url,body:JSON.parse(init.body)}]);
      const row = attempts[index++];
      if (!row) throw Error('extra attempt');
      return new Response(row.body,row);
    });
    try {
      const result = await generateText({model,prompt:'Hi',maxRetries,maxOutputTokens});
      trace.push(['text',result.text],['headers',result.response.headers]);
    } catch (error) {
      trace.push(['error',diagnostic(error)],['wire',JSON.parse(JSON.stringify(error))]);
    }
    return trace;
  });
}

export const ids = {chat:'gpt-4.1-mini', responses:'gpt-4.1-mini', compatible:'test',
  anthropic:'claude-sonnet-4-5', gemini:'gemini-2.5-flash'};

export async function testProviderHTTP(compareAsync) {
  const now = Date.parse('2026-03-01T10:00:00.250Z');
  const reply = (status,body,extra={}) => ({status,statusText:status===200?'OK':'Busy',
    headers:{'content-type':'application/json','x-trace':'fixture',...extra},
    body:typeof body==='string'?body:JSON.stringify(body)});
  const busy = {type:'error',extra:1,error:{message:'busy',type:'rate_limit',status:'RESOURCE_EXHAUSTED',code:429,other:1}};
  const cases = [];
  for (const [provider,id] of Object.entries(ids)) {
    const model = {provider,id,now};
    const fixture = fixtures.cases.find(row=> (row.provider??'chat')===(provider==='compatible'?'chat':provider));
    const success = reply(200,fixture.body);
    const rate = reply(429,busy,{'retry-after':'Sun, 01 Mar 2026 10:00:10 GMT'});
    const again = reply(503,'',{'retry-after-ms':'15'});
    const denied = reply(403,{error:{message:'bad key'}});
    for (const maxRetries of [undefined,0,1,2,4,11]) for (const maxOutputTokens of [undefined,1024]) {
      for (const attempts of [[success],[denied],[rate,success],[rate,again,success],[again,denied],
        [again,rate,again,denied],[rate,reply(200,'{bad')],[reply(200,'')]]) {
        cases.push({...model,maxRetries,maxOutputTokens,attempts});
      }
    }
    for (const details of [undefined,null,42,[{field:1}],{error_code:'bad',unsupported:['a','b'],extra:'discard'},
      {error_code:null,unsupported:null},{error_code:3,unsupported:[null]}]) {
      for (const fields of [{},{type:null,code:null,param:false},{message:1},{status:0},{code:'bad'},
        {code:false},{param:{a:1}},{message:'',type:'failure'}]) {
        cases.push({...model,attempts:[reply(400,{...busy,error:{...busy.error,details,...fields}})]});
      }
    }
    for (const body of ['','  ','{','bad','null','false','[]','{}','{"error":"text"}']) {
      cases.push({...model,attempts:[reply(400,body)]});
    }
  }
  await compareAsync('provider-http',cases,generate);
}

export async function testProviderResponses(compareAsync){
  const now=Date.parse('2026-03-01T10:00:00Z');
  const reply=(value,status=200)=>({status,statusText:status===503?'Busy':'OK',
    headers:{'content-type':'application/json','x-trace':'fixture'},body:JSON.stringify(value)});
  const transient=reply({error:{message:'unavailable'}},503);
  const error={message:'provider rejected',code:'rate_limit_exceeded',type:'rate_limit',param:null};
  const choice={index:0,message:{role:'assistant',content:'visible'},finish_reason:'stop'};
  const chat=[{choices:[]},{choices:[],id:'raw',unknown:1},{choices:null},{choices:[{}]},
    {choices:[{message:{content:'missing index'}}]},{choices:[choice,{}]},
    {choices:[{...choice,index:'0'}]},{choices:[{...choice,message:{content:5,role:'tool'}}]},
    {choices:[{...choice,message:{tool_calls:[{type:'other',function:{name:'lookup',arguments:{}}}]}}]},
    {choices:[choice],usage:{total_tokens:false}},{choices:[choice],created:'now'}];
  for(const [provider,id] of Object.entries(ids)){
    const cases=[];
    const success=reply(fixtures.cases.find(row=>(row.provider??'chat')===(provider==='compatible'?'chat':provider)).body);
    const bodies=[null,[],false,42,'wrong',{}, {error}, {error:{message:'bad'}},
      {model:'other',choices:[choice]},{candidates:[]},{output:[]},
      ...({
        chat,compatible:chat,
        responses:[{output:null},{output:[],error},{output:null,incomplete_details:{reason:'max_output_tokens'}},
          {output:[{type:'message',role:'assistant',id:'r',content:[{type:'output_text',text:4}]}]},
          {output:[{type:'unknown'}]},{output:[{type:'function_call',name:'broken'}]},
          {output:[],usage:{input_tokens:1}},{output:[],created_at:'now'},{output:[],id:null}],
        anthropic:[{type:'message',content:[]},{type:'message',content:[{type:'text',text:1}],usage:{}},
          {type:'message',content:[{type:'tool_use',name:'lookup'}],usage:{input_tokens:1,output_tokens:2}},
          {type:'message',content:[{type:'unknown'}],usage:{input_tokens:1,output_tokens:2}}],
        gemini:[{candidates:'bad'},{candidates:[{content:{parts:[{text:false}]}}]},
          {candidates:[{content:{role:'model',parts:[{text:0}],extra:'unused'}}]},
          {usageMetadata:{promptTokenCount:'2'}},{candidates:[{finishReason:false}]},
          {candidates:[{content:{parts:[{functionCall:{name:5,args:[]}}]}}]}],
      })[provider]];
    for(const body of bodies){
      for(const status of [200,201]){
        const row=reply(body,status);
        for(const attempts of [[row,success],[transient,row,success]]){
          cases.push({provider,id,now,maxRetries:2,attempts});
        }
      }
    }
    await compareAsync('provider-http',cases,generate);
  }
}

// Provider beta flags are compared when a fixture asks for them.
export function betaHeader(input,init){
  if(!(input.first??input).betas)return {};
  return {betas:new Headers(init.headers).get('anthropic-beta')??''};
}
