import {streamText} from 'ai';
import {withRetryClock, diagnostic} from './retry.mjs';
import {fixtureModel, ids} from './provider-http.mjs';

async function stream({provider,id,attempts,now,maxRetries}) {
  return withRetryClock(now, async delays => {
    const trace = ['stream'];
    let index = 0;
    const callbacks = [], errors = [];
    const model = fixtureModel(provider,id,async (url, init) => {
      for (const ms of delays.splice(0)) trace.push(['wait',Math.trunc(ms)]);
      trace.push(['post',{url,body:JSON.parse(init.body)}]);
      const row = attempts[index++];
      if (!row) throw Error('extra attempt');
      return new Response(row.body,row);
    });
    const output = streamText({model,prompt:'Hi',maxRetries,onError({error}) {
      callbacks.push(error);
    }});
    for await (const part of output.fullStream) {
      if (part.type === 'error') {
        errors.push(part.error);
        trace.push(['error',diagnostic(part.error)]);
      }
      if (part.type === 'text-delta') trace.push(['text',part.text]);
    }
    if (callbacks.length !== errors.length || callbacks.some((e,i)=>e !== errors[i])) throw Error('onError mismatch');
    if (!errors.length) trace.push(['headers',(await output.response).headers]);
    return trace;
  });
}

const sse = (...frames) => ({status:200,headers:{'content-type':'text/event-stream'},
  body:frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')});
const http = status => ({status,statusText:'Busy',body:'busy',headers:{'content-type':'text/plain'}});
const after = (row, headers) => ({...row,headers:{...row.headers,...headers}});
const chat = text => ({choices:[{index:0,delta:{content:text},finish_reason:text ? null : 'stop'}]});
const ok = sse(chat('ok'),chat(''));
const overloaded = {message:'Busy',type:'overloaded_error',code:503};
const anthropic = type => ({type:'error',error:{type,message:'Busy'}});
const google = (status,code=null) => ({error:{code,status,message:'Busy'}});
const responses = code => ({type:'error',sequence_number:1,code,message:'Busy',param:null});

export async function testStreamRetry(compareAsync) {
  const cases = [];
  for (const [provider,id] of Object.entries(ids)) {
    const add = (attempts,maxRetries) => cases.push({provider,id,now:Date.UTC(2026,2,1),attempts,maxRetries});
    const frame = ({chat:{error:overloaded},compatible:{error:overloaded},gemini:google('UNAVAILABLE',503),
      responses:responses('server_is_overloaded'),anthropic:anthropic('overloaded_error')})[provider];
    const busy = sse(frame);
    const limited = after(http(429),{'retry-after-ms':'15'});
    const delayed = after(busy,{'retry-after':'Sun, 01 Mar 2026 00:00:02 GMT'});
    add([busy],0);
    add([http(401)]);
    for (const a of [busy,limited]) for (const b of [http(500),delayed]) {
      add([a,b],1);
      add([a,b,busy]);
      add([a,b,http(500)]);
      add([a,b,http(401)]);
      if (provider === 'chat' || provider === 'compatible') add([a,b,ok]);
    }
    if (provider === 'chat' || provider === 'compatible') {
      add([sse(chat('partial'),frame)]);
      for (const code of ['insufficient_quota','invalid_request_error','429',403,503,'timeout','permission_denied',null])
        add([sse({error:{code,message:'Busy',type:'error'}}),ok]);
      for (const message of ['Overloaded','Service unavailable','Internal server error','not overloaded'])
        add([sse({error:{message}}),ok]);
    } else if (provider === 'gemini') {
      for (const status of ['UNAVAILABLE','INTERNAL','ABORTED','INVALID_ARGUMENT','NOT_FOUND','UNAUTHENTICATED',
        'UNIMPLEMENTED','CANCELLED','PERMISSION_DENIED','RESOURCE_EXHAUSTED','DEADLINE_EXCEEDED','OTHER'])
        add([sse(google(status)),http(401)]);
      add([sse({candidates:[{content:{role:'model',parts:[{text:'part'}]}}]},frame)]);
    } else if (provider === 'anthropic') {
      for (const type of ['rate_limit_error','api_error','authentication_error','invalid_request_error',
        'permission_error','not_found_error','request_too_large','billing_error','custom_error'])
        add([sse(anthropic(type)),http(401)]);
    } else {
      for (const code of ['invalid_request_error','insufficient_quota','server_error','timeout','rate_limit_exceeded'])
        add([sse(responses(code)),http(401)]);
    }
  }
  await compareAsync('retry-stream',cases,stream);
}
