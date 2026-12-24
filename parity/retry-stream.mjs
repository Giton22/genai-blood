import {streamText} from 'ai';
import {withRetryClock, diagnostic} from './retry.mjs';
import {fixtureModel, ids} from './provider-http.mjs';

async function stream({provider,id,attempts,now,maxRetries,streamRetries,detailed,extra}) {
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
    const output = streamText({model,prompt:'Hi',maxRetries,streamRetries,onError({error}) {
      callbacks.push(error);
      if (streamRetries !== undefined && ['AI_StreamProviderError','AI_InvalidResponseDataError','AI_JSONParseError'].includes(error.name))
        trace.push(['decision',diagnostic(error)]);
      if (extra) return {retry:true};
    }});
    for await (const part of output.fullStream) {
      if (part.type === 'error') {
        errors.push(part.error);
        trace.push(['error',{name:part.error.name,...diagnostic(part.error)}]);
      }
      if (detailed && ['text-start','text-end'].includes(part.type)) trace.push([part.type,null]);
      if (detailed && part.type === 'tool-input-delta') trace.push(['args',part.delta]);
      if (part.type === 'text-delta') trace.push(['text',part.text]);
    }
    if (!detailed && (callbacks.length !== errors.length || callbacks.some((e,i)=>e !== errors[i]))) throw Error('onError mismatch');
    if (!errors.length) {
      trace.push(['headers',(await output.response).headers]);
      if (detailed) {
        trace.push(['answer',await output.text]);
        for (const call of await output.toolCalls) trace.push(['call',call.toolCallId]);
      }
    }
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

/** OpenAI Chat only recognizes an error object that has a type, a code or a param. */
export async function testErrorObjects(compareAsync) {
  const cases = [];
  const plain = [{},{type:null},{type:''},{type:'x'},{code:null},{code:''},{code:'503'},{code:429},{code:200},{param:null},{param:'p'},{param:{a:1}},{extra:1},
    {type:null,code:null,param:null},{type:'invalid_request_error',extra:1},{code:'insufficient_quota'},{type:'insufficient_quota',code:null}];
  const role = {choices:[{index:0,delta:{role:'assistant',content:''},finish_reason:null}]};
  for (const provider of ['chat','compatible']) for (const fields of plain) for (const message of ['bad','','Overloaded']) {
    const frame = {error:{message,...fields}};
    for (const before of [[],[role],[chat('partial')]]) for (const after of [[],[chat('late'),chat('')]])
      for (const [maxRetries,streamRetries] of [[0],[undefined],[0,1]])
        cases.push({provider,id:ids[provider],now:Date.UTC(2026,2,1),attempts:[sse(...before,frame,...after),ok,ok],maxRetries,streamRetries,detailed:true});
  }
  for (let i = 0; i < cases.length; i += 200) await compareAsync('retry-stream',cases.slice(i,i+200),stream,replayTrace);
}

// Fetches and callbacks may run ahead of the public stream. Compare order
// within each interface without imposing cross-interface scheduling.
function replayTrace([, ...events]) {
  const request = ([event]) => ['decision','post','wait'].includes(event);
  return {requests:events.filter(request),stream:events.filter(e=>!request(e))};
}

export async function testStreamReplay(compareAsync) {
  const cases = [];
  const tool = id => ({choices:[{index:0,delta:{tool_calls:[{index:0,id,type:'function',
    function:{name:'lookup',arguments:'{}'}}]},finish_reason:null}]});
  const done = {choices:[{index:0,delta:{},finish_reason:'tool_calls'}]};
  const fail = {error:{message:'failure',type:'fatal',code:400}};
  const overloadedFrame = {error:overloaded};
  const partial = sse(chat('partial'),fail);
  const retryable = sse(chat('first'),overloadedFrame);
  const good = after(ok,{'x-source':'recovered'});
  const waiting = after(http(429),{'retry-after-ms':'12'});
  for (const provider of ['compatible','chat']) {
    function add(attempts,streamRetries,extra=false,maxRetries=1) {
      cases.push({provider,id:ids[provider],now:Date.UTC(2026,2,1),attempts,streamRetries,extra,maxRetries,detailed:true});
    }
    for (const limit of [undefined,0,1,2]) for (const extra of [false,true]) {
      for (const first of [partial,retryable,sse(tool('drop'),chat('hidden'),fail),
        sse(chat('shown'),tool('discard'),chat('later'),fail)]) {
        add([first,good],limit,extra);
        add([first,partial,partial,partial],limit,extra);
        add([first,sse(tool('kept'),chat('visible'),done)],limit,extra);
      }
      add([waiting,partial,waiting,good],limit,extra);
      add([partial,http(401)],limit,extra);
      add([partial,waiting,waiting],limit,extra);
      add([sse(overloadedFrame),sse(overloadedFrame),good],limit,extra);
      add([sse(fail),good],limit,extra);
      if (provider === 'compatible') add([sse(chat('no finish')),good],limit,extra);
    }
    add([after(partial,{'retry-after-ms':'17'}),partial,partial,good],2,true);
    add([waiting,partial,waiting,partial,waiting,good],2);
    add([partial,partial,partial,good],2,true,0);
    add([partial,partial,partial,good],2,false,0);
  }
  const malformed = {...ok,body:'data: {\n\n'};
  for (const provider of ['gemini','anthropic','responses']) {
    const googleText = (text,finishReason) =>
      ({candidates:[{content:{role:'model',parts:[{text}]},finishReason}]});
    const claudeText = text => [
      {type:'message_start',message:{id:'m1',usage:{input_tokens:1}}},
      {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
      {type:'content_block_delta',index:0,delta:{type:'text_delta',text}},
    ];
    const responsesText = text => [
      {type:'response.output_item.added',output_index:0,item:{type:'message',id:'m1',role:'assistant'}},
      {type:'response.output_text.delta',item_id:'m1',output_index:0,delta:text},
    ];
    const [abandoned,recovered] = ({
      gemini:[sse(googleText('abandoned'),google('UNAVAILABLE',503)),sse(googleText('kept','STOP'))],
      anthropic:[sse(...claudeText('abandoned'),anthropic('overloaded_error')),
        sse(...claudeText('kept'),{type:'content_block_stop',index:0},
          {type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:1}},{type:'message_stop'})],
      responses:[sse(...responsesText('abandoned'),responses('server_is_overloaded')),
        sse(...responsesText('kept'),{type:'response.output_item.done',output_index:0,
          item:{type:'message',id:'m1',role:'assistant',content:[]}},{type:'response.completed',response:{}})],
    })[provider];
    for (const streamRetries of [0,1,2]) for (const extra of [true,false]) {
      for (const attempts of [[abandoned,recovered],[abandoned,abandoned,recovered],
        [abandoned,waiting,recovered],[abandoned,http(401)],[malformed,recovered]]) {
        cases.push({provider,id:ids[provider],now:Date.UTC(2026,2,1),attempts,streamRetries,extra,maxRetries:1,detailed:true});
      }
    }
  }
  await compareAsync('retry-stream',cases,stream,replayTrace);
}
